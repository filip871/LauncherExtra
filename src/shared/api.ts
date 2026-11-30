import type {
  AppState,
  EngineInfo,
  GameExit,
  GameLogLine,
  InstalledMod,
  InstallProgress,
  JavaInfo,
  JoinServer,
  ModLoader,
  ModLoaderVersion,
  ModProject,
  ModVersion,
  MsCodeInfo,
  PerformanceModsResult,
  ServerStatus,
  Settings,
  SkinState,
  UpdateInfo,
  VersionInfo
} from './types'

export interface LauncherApi {
  getState(): Promise<AppState>
  saveSettings(patch: Partial<Settings>): Promise<AppState>
  listVersions(force?: boolean): Promise<VersionInfo[]>
  launch(
    versionId: string,
    accountId: string,
    loader?: ModLoader,
    loaderVersion?: string,
    joinServer?: JoinServer
  ): Promise<void>
  listLoaderVersions(gameVersion: string, loader: ModLoader): Promise<ModLoaderVersion[]>
  getServerStatus(host: string, port?: number): Promise<ServerStatus>
  getSkins(accountId: string): Promise<SkinState>
  selectSkin(accountId: string, skinId: string): Promise<SkinState>
  uploadSkin(accountId: string): Promise<SkinState | null>
  clearSkin(accountId: string): Promise<SkinState>
  applySkin(versionId: string, accountId: string, loader: ModLoader): Promise<string>
  searchMods(query: string, gameVersion: string, loader: ModLoader, offset?: number): Promise<{ hits: ModProject[]; total: number }>
  getModVersions(projectId: string, gameVersion: string, loader: ModLoader): Promise<ModVersion[]>
  installMod(versionId: string, projectId: string, gameVersion: string, loader: ModLoader): Promise<InstalledMod>
  listInstalledMods(versionId: string): Promise<InstalledMod[]>
  toggleMod(versionId: string, fileName: string, enabled: boolean): Promise<void>
  removeMod(versionId: string, fileName: string): Promise<void>
  installPerformanceMods(versionId: string, loader: ModLoader): Promise<PerformanceModsResult>
  cancelInstall(versionId: string): Promise<void>
  killGame(versionId: string): Promise<void>
  addOfflineAccount(name: string): Promise<AppState>
  removeAccount(id: string): Promise<AppState>
  selectAccount(id: string): Promise<AppState>
  msStart(): Promise<MsCodeInfo>
  msCancel(): Promise<void>
  listJava(): Promise<JavaInfo[]>
  openFolder(
    which: 'root' | 'instances' | 'instance' | 'logs' | 'version' | 'mods',
    versionId?: string
  ): Promise<void>
  openExternal(url: string): Promise<void>
  checkUpdates(): Promise<UpdateInfo>
  openUpdateUrl(url: string): Promise<void>
  getEngineInfo(): Promise<EngineInfo>
  launchEngine(): Promise<EngineInfo>
  killEngine(): Promise<EngineInfo>
  onEngineState(cb: (info: EngineInfo) => void): () => void
  onProgress(cb: (p: InstallProgress) => void): () => void
  onLog(cb: (l: GameLogLine) => void): () => void
  onExit(cb: (e: GameExit) => void): () => void
  onMsDone(cb: (s: AppState) => void): () => void
  onMsError(cb: (message: string) => void): () => void
}

declare global {
  interface Window {
    api: LauncherApi
  }
}
