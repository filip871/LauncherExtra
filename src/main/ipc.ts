import fsp from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, dialog, ipcMain, shell, type OpenDialogOptions } from 'electron'
import type { Account, InstallProgress, JoinServer, Settings, VersionInfo } from '../shared/types'
import { ensurePaths, makePaths, type LauncherPaths } from './paths'
import { appState, decryptSecret, encryptSecret, getConfig, saveConfig } from './auth/store'
import { loadManifest } from './mojang/manifest'
import { installVersion, isInstalled, listInstalled } from './mojang/install'
import { prepareLaunch, type LaunchAccount } from './launch'
import { isRunning, killGame, launchGame } from './game'
import { offlineUuid } from './auth/offline'
import {
  beginDeviceLogin,
  completeLogin,
  refreshLogin,
  waitForDeviceLogin,
  type MinecraftSession
} from './auth/microsoft'
import { listJava } from './java'
import { ensureModdedVersion, isModded, listLoaderVersions } from './loaders'
import {
  getModVersions,
  installModFromProject,
  installPerformanceMods,
  listInstalledMods,
  removeMod,
  searchMods,
  toggleMod
} from './mods'
import { getServerStatus } from './serverStatus'
import {
  applySkinToInstance,
  clearSkin,
  ensureSkinForLaunch,
  getSkinState,
  importCustomSkin,
  selectSkin
} from './skins'
import { checkForUpdates, openUpdateUrl } from './updater'
import { engineInfo, killEngine, launchEngine, setEngineExitHandler } from './engine'

const sessions = new Map<string, MinecraftSession>()
const installs = new Map<string, AbortController>()
let msAbort: AbortController | null = null

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  const send = (channel: string, payload: unknown): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  setEngineExitHandler(() => send('engine:state', engineInfo()))

  const paths = (): LauncherPaths => {
    const p = makePaths(getConfig().settings.gameRoot)
    ensurePaths(p)
    return p
  }

  const manifestFor = (p: LauncherPaths, force = false) =>
    loadManifest(path.join(p.root, 'version_manifest_v2.json'), force)

  async function runInstall(
    p: LauncherPaths,
    versionId: string,
    url: string
  ): Promise<void> {
    if (installs.has(versionId)) throw new Error('Instalacja tej wersji już trwa.')
    const controller = new AbortController()
    installs.set(versionId, controller)
    try {
      await installVersion(p, versionId, url, {
        signal: controller.signal,
        progress: (progress) => send('install:progress', progress),
        log: (line) => send('game:log', { versionId, stream: 'launcher', line })
      })
    } finally {
      installs.delete(versionId)
    }
  }

  async function resolveAuth(account: Account): Promise<LaunchAccount> {
    if (account.type === 'offline') {
      return {
        name: account.name,
        uuid: account.uuid,
        accessToken: '0',
        type: 'offline'
      }
    }

    const cfg = getConfig()
    const clientId = cfg.settings.msClientId
    if (!clientId) throw new Error('Brak Client ID Microsoft — uzupełnij go w ustawieniach.')

    const cached = sessions.get(account.id)
    if (cached && cached.expiresAt > Date.now() + 120_000) {
      return {
        name: cached.profile.name,
        uuid: cached.profile.id,
        accessToken: cached.accessToken,
        type: 'microsoft',
        xuid: cached.xuid
      }
    }

    const refreshToken = decryptSecret(account.refreshTokenEnc)
    if (!refreshToken) throw new Error('Sesja Microsoft wygasła — zaloguj się ponownie.')

    const session = await refreshLogin(clientId, refreshToken)
    sessions.set(account.id, session)
    account.refreshTokenEnc = encryptSecret(session.refreshToken)
    account.name = session.profile.name
    account.uuid = session.profile.id
    account.xuid = session.xuid
    saveConfig()

    return {
      name: session.profile.name,
      uuid: session.profile.id,
      accessToken: session.accessToken,
      type: 'microsoft',
      xuid: session.xuid
    }
  }

  ipcMain.handle('app:state', () => appState())

  ipcMain.handle('settings:save', (_event, patch: Partial<Settings>) => {
    const cfg = getConfig()
    cfg.settings = { ...cfg.settings, ...patch }
    cfg.settings.memoryMb = Math.min(32768, Math.max(1024, Math.round(cfg.settings.memoryMb)))
    cfg.settings.msClientId = (cfg.settings.msClientId ?? '').trim()
    cfg.settings.javaPath = (cfg.settings.javaPath ?? '').trim()
    cfg.settings.updateUrl = (cfg.settings.updateUrl ?? '').trim()
    if (cfg.settings.updateUrl && !/^https?:\/\//i.test(cfg.settings.updateUrl)) {
      cfg.settings.updateUrl = ''
    }
    ensurePaths(makePaths(cfg.settings.gameRoot))
    saveConfig()
    return appState()
  })

  ipcMain.handle('versions:list', async (_event, force?: boolean): Promise<VersionInfo[]> => {
    const p = paths()
    const manifest = await manifestFor(p, Boolean(force))
    const installed = new Set(await listInstalled(p))
    return manifest.versions.map((version) => ({
      ...version,
      installed: installed.has(version.id)
    }))
  })

  ipcMain.handle('game:launch', async (_event, versionId: string, accountId: string, loader?: any, loaderVersion?: string, joinServer?: JoinServer) => {
    const cfg = getConfig()
    const p = paths()
    const account = cfg.accounts.find((a) => a.id === accountId)
    if (!account) throw new Error('Najpierw wybierz konto.')
    const loaderId = (loader || cfg.settings.loader || 'vanilla') as 'vanilla'|'fabric'|'quilt'|'forge'|'neoforge'
    const lVer = String(loaderVersion ?? cfg.settings.loaderVersion ?? '')
    const runId = isModded(loaderId) ? `${loaderId}-${lVer}-${versionId}` : versionId
    if (isRunning(runId) || isRunning(versionId)) throw new Error('Ta wersja już działa.')

    // ensure base vanilla installed
    if (!(await isInstalled(p, versionId))) {
      const manifest = await manifestFor(p)
      const entry = manifest.versions.find((v) => v.id === versionId)
      if (!entry) throw new Error('Nie znaleziono tej wersji w manifeście Mojang.')
      await runInstall(p, versionId, entry.url)
    }

    let launchVersionId = versionId
    if (isModded(loaderId)) {
      if (!lVer) throw new Error('Wybierz wersję silnika (loadera).')
      send('install:progress', { versionId, phase: 'mods', label: `Przygotowywanie ${loaderId}…`, done: 0, total: 1 })
      launchVersionId = await ensureModdedVersion({
        paths: p,
        gameVersion: versionId,
        loader: loaderId,
        loaderVersion: lVer,
        log: (line) => send('game:log', { versionId, stream: 'launcher', line })
      })
      send('install:progress', { versionId, phase: 'mods', label: `${loaderId} gotowy`, done: 1, total: 1 })
    }

    const auth = await resolveAuth(account)

    if (isModded(loaderId)) {
      try {
        const applied = await ensureSkinForLaunch({
          paths: p,
          versionId,
          accountId: account.id,
          username: auth.name,
          loader: loaderId,
          log: (line) => send('game:log', { versionId, stream: 'launcher', line })
        })
        if (applied) {
          send('game:log', {
            versionId,
            stream: 'launcher',
            line: 'Zastosowano lokalny skin (CustomSkinLoader).'
          })
        }
      } catch (err) {
        send('game:log', {
          versionId,
          stream: 'launcher',
          line: `Skin: ${err instanceof Error ? err.message : String(err)}`
        })
      }
    }

    const prepared = await prepareLaunch({
      paths: p,
      settings: cfg.settings,
      versionId: launchVersionId,
      instanceId: versionId,
      account: auth,
      joinServer,
      onJavaProgress: (progress) => {
        const payload: InstallProgress = {
          versionId,
          phase: 'java',
          label: progress.label,
          done: progress.done,
          total: progress.total
        }
        send('install:progress', payload)
      }
    })
    prepared.runId = isModded(loaderId) ? launchVersionId : versionId

    for (const warning of prepared.warnings) {
      send('game:log', { versionId, stream: 'launcher', line: warning })
    }
    send('install:progress', {
      versionId,
      phase: 'launch',
      label: 'Uruchamianie gry…',
      done: 1,
      total: 1
    })

    launchGame(
      prepared,
      (line) => send('game:log', { ...line, versionId }),
      (exit) => send('game:exit', { ...exit, versionId })
    )
  })

  ipcMain.handle('install:cancel', (_event, versionId: string) => {
    installs.get(versionId)?.abort()
  })

  ipcMain.handle('game:kill', (_event, versionId: string) => {
    killGame(versionId)
  })

  ipcMain.handle('accounts:add-offline', (_event, rawName: string) => {
    const name = String(rawName ?? '').trim()
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
      throw new Error('Nick musi mieć 3–16 znaków: litery, cyfry lub podkreślenia.')
    }
    const cfg = getConfig()
    const id = `offline:${name.toLowerCase()}`
    if (!cfg.accounts.some((a) => a.id === id)) {
      cfg.accounts.push({ id, type: 'offline', name, uuid: offlineUuid(name) })
      cfg.selectedAccountId = id
      saveConfig()
    }
    return appState()
  })

  ipcMain.handle('accounts:remove', (_event, id: string) => {
    const cfg = getConfig()
    cfg.accounts = cfg.accounts.filter((a) => a.id !== id)
    if (cfg.selectedAccountId === id) cfg.selectedAccountId = cfg.accounts[0]?.id ?? null
    sessions.delete(id)
    saveConfig()
    return appState()
  })

  ipcMain.handle('accounts:select', (_event, id: string) => {
    const cfg = getConfig()
    if (cfg.accounts.some((a) => a.id === id)) {
      cfg.selectedAccountId = id
      saveConfig()
    }
    return appState()
  })

  ipcMain.handle('auth:ms-start', async () => {
    const cfg = getConfig()
    const clientId = cfg.settings.msClientId
    if (!clientId) throw new Error('Najpierw wpisz Client ID aplikacji Microsoft w ustawieniach.')

    msAbort?.abort()
    const controller = new AbortController()
    msAbort = controller
    const info = await beginDeviceLogin(clientId)

    void (async () => {
      try {
        const tokens = await waitForDeviceLogin(
          clientId,
          info.deviceCode,
          info.interval,
          info.expiresIn,
          controller.signal
        )
        const session = await completeLogin(tokens.access_token, tokens.refresh_token)
        const id = `ms:${session.profile.id}`
        const account: Account = {
          id,
          type: 'microsoft',
          name: session.profile.name,
          uuid: session.profile.id,
          xuid: session.xuid,
          refreshTokenEnc: encryptSecret(session.refreshToken)
        }
        const current = getConfig()
        const index = current.accounts.findIndex((a) => a.id === id)
        if (index >= 0) current.accounts[index] = account
        else current.accounts.push(account)
        current.selectedAccountId = id
        saveConfig()
        sessions.set(id, session)
        send('auth:ms-done', appState())
      } catch (err) {
        if (controller.signal.aborted) return
        send('auth:ms-error', err instanceof Error ? err.message : String(err))
      } finally {
        if (msAbort === controller) msAbort = null
      }
    })()

    return {
      userCode: info.userCode,
      verificationUri: info.verificationUri,
      expiresIn: info.expiresIn
    }
  })

  ipcMain.handle('auth:ms-cancel', () => {
    msAbort?.abort()
    msAbort = null
  })

  ipcMain.handle('java:list', async () => {
    const p = paths()
    return listJava(p.runtime)
  })

  ipcMain.handle('mods:loader-versions', async (_event, gameVersion: string, loader: any) => {
    return listLoaderVersions(gameVersion, loader)
  })

  ipcMain.handle('mods:search', async (_event, query: string, gameVersion: string, loader: any, offset?: number) => {
    return searchMods(query || '', gameVersion, loader, offset ?? 0)
  })

  ipcMain.handle('mods:versions', async (_event, projectId: string, gameVersion: string, loader: any) => {
    return getModVersions(projectId, gameVersion, loader)
  })

  ipcMain.handle('mods:install', async (_event, versionId: string, projectId: string, gameVersion: string, loader: any) => {
    const p = paths()
    send('game:log', { versionId, stream: 'launcher', line: `Pobieranie moda z Modrinth…` })
    const mod = await installModFromProject(p, versionId, projectId, gameVersion, loader)
    send('game:log', { versionId, stream: 'launcher', line: `Zainstalowano mod: ${mod.fileName}` })
    return mod
  })

  ipcMain.handle('mods:list', async (_event, versionId: string) => {
    return listInstalledMods(paths(), versionId)
  })

  ipcMain.handle('mods:toggle', async (_event, versionId: string, fileName: string, enabled: boolean) => {
    await toggleMod(paths(), versionId, fileName, enabled)
  })

  ipcMain.handle('mods:remove', async (_event, versionId: string, fileName: string) => {
    await removeMod(paths(), versionId, fileName)
  })

  ipcMain.handle('mods:install-performance', async (_event, versionId: string, loader: any) => {
    return installPerformanceMods(paths(), String(versionId), loader, (line) =>
      send('game:log', { versionId: String(versionId), stream: 'launcher', line })
    )
  })

  ipcMain.handle('server:status', async (_event, host: string, port?: number) => {
    return getServerStatus(String(host || 'mc.extralandia.pl'), port ? Number(port) : undefined)
  })

  ipcMain.handle('skins:state', async (_event, accountId: string) => {
    return getSkinState(paths(), String(accountId ?? ''))
  })

  ipcMain.handle('skins:select', async (_event, accountId: string, skinId: string) => {
    return selectSkin(paths(), String(accountId ?? ''), String(skinId ?? ''))
  })

  ipcMain.handle('skins:upload', async (_event, accountId: string) => {
    const options: OpenDialogOptions = {
      title: 'Wybierz skin Minecraft (PNG 64×64)',
      filters: [{ name: 'Skin PNG', extensions: ['png'] }],
      properties: ['openFile']
    }
    const win = getWindow()
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    return importCustomSkin(paths(), String(accountId ?? ''), result.filePaths[0])
  })

  ipcMain.handle('skins:clear', async (_event, accountId: string) => {
    return clearSkin(paths(), String(accountId ?? ''))
  })

  ipcMain.handle('skins:apply', async (_event, versionId: string, accountId: string, loader: any) => {
    const account = getConfig().accounts.find((item) => item.id === accountId)
    if (!account) throw new Error('Nie znaleziono konta.')
    return applySkinToInstance({
      paths: paths(),
      versionId,
      accountId,
      username: account.name,
      loader,
      log: (line) => send('game:log', { versionId, stream: 'launcher', line })
    })
  })

  ipcMain.handle('shell:open', async (_event, which: string, versionId?: string) => {
    const p = paths()
    let target = p.root
    if (which === 'instances') target = p.instances
    else if (which === 'instance' && versionId) target = path.join(p.instances, versionId)
    else if (which === 'mods' && versionId) target = path.join(p.instances, versionId, 'mods')
    else if (which === 'logs') target = p.logs
    else if (which === 'version' && versionId) target = path.join(p.versions, versionId)
    await fsp.mkdir(target, { recursive: true }).catch(() => {})
    await shell.openPath(target)
  })

  ipcMain.handle('shell:external', (_event, url: string) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
  })

  ipcMain.handle('updates:check', async () => {
    const cfg = getConfig()
    return checkForUpdates(cfg.settings.updateUrl)
  })

  ipcMain.handle('updates:open', async (_event, url: string) => {
    await openUpdateUrl(url)
  })

  ipcMain.handle('engine:info', () => engineInfo())

  ipcMain.handle('engine:launch', async () => {
    const info = await launchEngine()
    send('engine:state', info)
    return info
  })

  ipcMain.handle('engine:kill', () => {
    const info = killEngine()
    send('engine:state', info)
    return info
  })
}
