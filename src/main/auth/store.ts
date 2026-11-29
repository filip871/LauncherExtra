import fs from 'node:fs'
import path from 'node:path'
import { app, safeStorage } from 'electron'
import type { Account, AppState, Settings } from '../../shared/types'

export interface AppConfig {
  settings: Settings
  accounts: Account[]
  selectedAccountId: string | null
}

export function appHome(): string {
  if (process.env.EXTRALAUNCHER_HOME) return process.env.EXTRALAUNCHER_HOME
  if (process.platform === 'win32' && fs.existsSync('D:\\')) return 'D:\\MinecraftLauncher'
  return path.join(app.getPath('userData'), 'ExtraLauncher')
}

function configFile(): string {
  return path.join(appHome(), 'config.json')
}

let cached: AppConfig | null = null

export function defaultSettings(): Settings {
  return {
    gameRoot: path.join(appHome(), 'data'),
    memoryMb: 4096,
    javaPath: '',
    msClientId: '',
    loader: 'vanilla',
    loaderVersion: '',
    updateUrl: '',
    optimizeJvm: true
  }
}

export function getConfig(): AppConfig {
  if (cached) return cached
  try {
    const raw = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as Partial<AppConfig>
    cached = {
      settings: { ...defaultSettings(), ...(raw.settings ?? {}) },
      accounts: Array.isArray(raw.accounts) ? raw.accounts : [],
      selectedAccountId: raw.selectedAccountId ?? null
    }
  } catch {
    cached = { settings: defaultSettings(), accounts: [], selectedAccountId: null }
  }
  if (cached.selectedAccountId && !cached.accounts.some((a) => a.id === cached!.selectedAccountId)) {
    cached.selectedAccountId = null
  }
  return cached
}

export function saveConfig(): void {
  if (!cached) return
  fs.mkdirSync(path.dirname(configFile()), { recursive: true })
  const tmp = `${configFile()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(cached, null, 2))
  fs.renameSync(tmp, configFile())
}

export function encryptSecret(value: string): string {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return `enc:${safeStorage.encryptString(value).toString('base64')}`
    }
  } catch {
    // fall back to base64 below
  }
  return `b64:${Buffer.from(value, 'utf8').toString('base64')}`
}

export function decryptSecret(value: string | undefined): string | null {
  if (!value) return null
  try {
    if (value.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'))
    }
    if (value.startsWith('b64:')) {
      return Buffer.from(value.slice(4), 'base64').toString('utf8')
    }
    return value
  } catch {
    return null
  }
}

export function appState(): AppState {
  const cfg = getConfig()
  return {
    settings: cfg.settings,
    accounts: cfg.accounts,
    selectedAccountId: cfg.selectedAccountId,
    appVersion: app.getVersion(),
    home: appHome(),
    paths: {
      root: cfg.settings.gameRoot,
      instances: path.join(cfg.settings.gameRoot, 'instances'),
      logs: path.join(cfg.settings.gameRoot, 'logs')
    }
  }
}
