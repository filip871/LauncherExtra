import fsp from 'node:fs/promises'
import fs from 'node:fs'
import path from 'node:path'
import type { AssetIndexFile, Settings, VersionJson } from '../shared/types'
import type { LauncherPaths } from './paths'
import { resolveLibraries } from './mojang/install'
import { defaultFeatures, isAllowed } from './mojang/rules'
import { resolveJava, type RuntimeProgress } from './java'
import type { PreparedLaunch } from './game'

export interface LaunchAccount {
  name: string
  uuid: string
  accessToken: string
  type: 'offline' | 'microsoft'
  xuid?: string
}

export const LAUNCHER_NAME = 'ExtraLauncher'
export const LAUNCHER_VERSION = '1.2.4'

export async function prepareLaunch(opts: {
  paths: LauncherPaths
  settings: Settings
  versionId: string
  account: LaunchAccount
  instanceId?: string
  joinServer?: { host: string; port?: number }
  onJavaProgress?: (p: RuntimeProgress) => void
  signal?: AbortSignal
}): Promise<PreparedLaunch> {
  const { paths, settings, versionId, account } = opts
  const instanceId = opts.instanceId ?? versionId
  const vdir = path.join(paths.versions, versionId)
  const json = JSON.parse(
    await fsp.readFile(path.join(vdir, `${versionId}.json`), 'utf8')
  ) as VersionJson

  const clientJar = path.join(vdir, `${versionId}.jar`)
  await fsp.access(clientJar)

  const features = defaultFeatures(settings)
  const libs = resolveLibraries(json, features)
  const classpath = [
    clientJar,
    ...libs
      .map((lib) => lib.artifact?.path)
      .filter((p): p is string => Boolean(p))
      .map((p) => path.join(paths.libraries, p))
  ]

  const nativesDir = path.join(vdir, 'natives')
  await fsp.mkdir(nativesDir, { recursive: true })
  for (const sub of ['java', 'jna', 'lwjgl', 'netty']) {
    await fsp.mkdir(path.join(nativesDir, sub), { recursive: true })
  }
  const gameDir = path.join(paths.instances, instanceId)
  await fsp.mkdir(gameDir, { recursive: true })
  await fsp.mkdir(path.join(gameDir, 'mods'), { recursive: true })

  const indexId = json.assetIndex?.id ?? json.assets ?? 'legacy'
  let assetsRoot = paths.assets
  try {
    const index = JSON.parse(
      await fsp.readFile(path.join(paths.assets, 'indexes', `${indexId}.json`), 'utf8')
    ) as AssetIndexFile
    if (index.virtual) assetsRoot = path.join(paths.assets, 'virtual', indexId)
  } catch {
    // non-virtual or missing index
  }

  const { java, warning } = await resolveJava({
    preferred: settings.javaPath || undefined,
    component: json.javaVersion?.component,
    major: json.javaVersion?.majorVersion,
    runtimeRoot: paths.runtime,
    onProgress: opts.onJavaProgress,
    signal: opts.signal
  })

  const placeholders: Record<string, string> = {
    auth_player_name: account.name,
    version_name: versionId,
    game_directory: gameDir,
    assets_root: assetsRoot,
    game_assets: assetsRoot,
    assets_index_name: indexId,
    auth_uuid: account.uuid.replace(/-/g, ''),
    auth_access_token: account.accessToken,
    auth_session: account.accessToken,
    clientid: settings.msClientId || '0',
    auth_xuid: account.xuid ?? '0',
    user_type: account.type === 'microsoft' ? 'msa' : 'legacy',
    version_type: json.type,
    user_properties: '{}',
    natives_directory: nativesDir,
    launcher_name: LAUNCHER_NAME,
    launcher_version: LAUNCHER_VERSION,
    classpath: classpath.join(path.delimiter),
    classpath_separator: path.delimiter,
    library_directory: paths.libraries,
    resolution_width: String(settings.width ?? 854),
    resolution_height: String(settings.height ?? 480)
  }

  const replace = (value: string): string =>
    value.replace(/\$\{([a-z_]+)\}/g, (match, key: string) => placeholders[key] ?? match)

  const jvmArgs: string[] = [
    `-Xmx${settings.memoryMb}M`,
    `-Xms${Math.min(512, Math.max(256, Math.floor(settings.memoryMb / 4)))}M`
  ]
  if (settings.optimizeJvm !== false) {
    jvmArgs.push(
      '-XX:+UseG1GC',
      '-XX:+UnlockExperimentalVMOptions',
      '-XX:G1NewSizePercent=20',
      '-XX:G1ReservePercent=20',
      '-XX:MaxGCPauseMillis=50',
      '-XX:G1HeapRegionSize=32M',
      '-XX:+DisableExplicitGC',
      '-XX:+ParallelRefProcEnabled'
    )
  }

  if (json.logging?.client) {
    const logConfig = path.join(paths.assets, 'log_configs', json.logging.client.file.id)
    if (fs.existsSync(logConfig)) {
      jvmArgs.push(json.logging.client.argument.replace('${path}', logConfig))
    }
  }

  jvmArgs.push(
    `-Dminecraft.launcher.brand=${LAUNCHER_NAME}`,
    `-Dminecraft.launcher.version=${LAUNCHER_VERSION}`
  )

  if (json.arguments?.jvm) {
    for (const entry of json.arguments.jvm) {
      if (typeof entry === 'string') {
        jvmArgs.push(replace(entry))
      } else if (isAllowed(entry.rules, features)) {
        const values = Array.isArray(entry.value) ? entry.value : [entry.value]
        for (const value of values) jvmArgs.push(replace(value))
      }
    }
  } else {
    jvmArgs.push(`-Djava.library.path=${nativesDir}`, '-cp', classpath.join(path.delimiter))
  }

  const gameArgs: string[] = []
  if (json.arguments?.game) {
    for (const entry of json.arguments.game) {
      if (typeof entry === 'string') {
        gameArgs.push(replace(entry))
      } else if (isAllowed(entry.rules, features)) {
        const values = Array.isArray(entry.value) ? entry.value : [entry.value]
        for (const value of values) gameArgs.push(replace(value))
      }
    }
  } else if (json.minecraftArguments) {
    for (const token of json.minecraftArguments.split(/\s+/)) gameArgs.push(replace(token))
  }

  if (opts.joinServer?.host) {
    gameArgs.push('--server', opts.joinServer.host)
    gameArgs.push('--port', String(opts.joinServer.port ?? 25565))
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const logFile = path.join(paths.logs, `${versionId}-${timestamp}.log`)

  const warnings: string[] = []
  if (warning) warnings.push(warning)

  return {
    versionId,
    javaPath: java.path,
    args: [...jvmArgs, json.mainClass, ...gameArgs],
    cwd: gameDir,
    logFile,
    warnings
  }
}
