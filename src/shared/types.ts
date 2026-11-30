export interface VersionManifestLatest {
  release: string
  snapshot: string
}

export interface RawVersion {
  id: string
  type: string
  url: string
  time: string
  releaseTime: string
  sha1?: string
  complianceLevel?: number
}

export interface VersionManifest {
  latest: VersionManifestLatest
  versions: RawVersion[]
}

export interface VersionInfo extends RawVersion {
  installed: boolean
}

export interface Rule {
  action: 'allow' | 'deny'
  os?: { name?: string; arch?: string; version?: string }
  features?: Record<string, boolean>
}

export interface DownloadInfo {
  path?: string
  sha1?: string
  size?: number
  url: string
}

export interface Library {
  name: string
  url?: string
  rules?: Rule[]
  natives?: Record<string, string>
  extract?: { exclude?: string[] }
  downloads?: {
    artifact?: DownloadInfo
    classifiers?: Record<string, DownloadInfo>
  }
}

export interface AssetIndexRef {
  id: string
  sha1: string
  size: number
  totalSize?: number
  url: string
}

export interface VersionJson {
  id: string
  type: string
  mainClass: string
  assets: string
  assetIndex?: AssetIndexRef
  downloads?: { client?: DownloadInfo; server?: DownloadInfo }
  javaVersion?: { component: string; majorVersion: number }
  libraries: Library[]
  arguments?: {
    game: Array<string | { rules?: Rule[]; value: string | string[] }>
    jvm: Array<string | { rules?: Rule[]; value: string | string[] }>
  }
  minecraftArguments?: string
  logging?: {
    client?: {
      argument: string
      file: { id: string; sha1: string; size: number; url: string }
    }
  }
  releaseTime?: string
  time?: string
  complianceLevel?: number
  minimumLauncherVersion?: number
}

export interface AssetIndexFile {
  objects: Record<string, { hash: string; size: number }>
  virtual?: boolean
  map_to_resources?: boolean
}

export type AccountType = 'offline' | 'microsoft'

export interface Account {
  id: string
  type: AccountType
  name: string
  uuid: string
  xuid?: string
  /** Encrypted Microsoft refresh token (safeStorage / base64). */
  refreshTokenEnc?: string
}

export interface Settings {
  gameRoot: string
  memoryMb: number
  javaPath: string
  msClientId: string
  width?: number
  height?: number
  loader: ModLoader
  loaderVersion: string
  updateUrl: string
  optimizeJvm: boolean
}

export interface AppState {
  settings: Settings
  accounts: Account[]
  selectedAccountId: string | null
  appVersion: string
  home: string
  paths: { root: string; instances: string; logs: string }
}

export type ModLoader = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge'

export interface ModLoaderVersion {
  loader: ModLoader
  version: string
  stable?: boolean
}

export interface ModProject {
  id: string
  slug: string
  title: string
  description: string
  author: string
  downloads: number
  iconUrl?: string
  categories: string[]
}

export interface ModFile {
  url: string
  filename: string
  primary: boolean
  size: number
}

export interface ModVersion {
  id: string
  name: string
  versionNumber: string
  gameVersions: string[]
  loaders: string[]
  files: ModFile[]
}

export interface InstalledMod {
  fileName: string
  path: string
  size: number
  enabled: boolean
}

export interface PerformanceModsResult {
  installed: string[]
  skipped: string[]
  errors: string[]
}

export type InstallPhase = 'meta' | 'client' | 'libraries' | 'assets' | 'java' | 'launch' | 'mods' | 'done'

export interface InstallProgress {
  versionId: string
  phase: InstallPhase
  label: string
  done: number
  total: number
  bytesDone?: number
  bytesTotal?: number
}

export interface GameLogLine {
  versionId: string
  stream: 'stdout' | 'stderr' | 'launcher'
  line: string
}

export interface GameExit {
  versionId: string
  code: number | null
}

export interface EngineInfo {
  available: boolean
  running: boolean
  version: string
  path: string
  error?: string
}

export interface JavaInfo {
  path: string
  version: string
  major: number
  source: string
}

export interface MsCodeInfo {
  userCode: string
  verificationUri: string
  expiresIn: number
}

export interface ServerStatus {
  online: boolean
  host: string
  port: number
  version?: string
  protocol?: number
  players?: {
    online: number
    max: number
    sample?: Array<{ name: string; id: string }>
  }
  motd?: string
  favicon?: string
  ping?: number
  error?: string
}

export interface JoinServer {
  host: string
  port?: number
}

export interface UpdateInfo {
  available: boolean
  currentVersion: string
  latestVersion?: string
  url?: string
  notes?: string
  error?: string
}

export interface SkinPreset {
  id: string
  name: string
  dataUrl: string
  model: 'classic' | 'slim'
  custom?: boolean
  source?: 'mojang' | 'local'
}

export interface SkinState {
  presets: SkinPreset[]
  selected: SkinPreset | null
  custom: SkinPreset | null
}
