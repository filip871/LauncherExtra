import { contextBridge, ipcRenderer } from 'electron'
import type { LauncherApi } from '../shared/api'
import type { AppState, EngineInfo, GameExit, GameLogLine, InstallProgress, MsCodeInfo } from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: LauncherApi = {
  getState: () => ipcRenderer.invoke('app:state'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  listVersions: (force) => ipcRenderer.invoke('versions:list', force),
  launch: (versionId, accountId, loader, loaderVersion, joinServer) =>
    ipcRenderer.invoke('game:launch', versionId, accountId, loader, loaderVersion, joinServer),
  listLoaderVersions: (gameVersion, loader) => ipcRenderer.invoke('mods:loader-versions', gameVersion, loader),
  getServerStatus: (host, port) => ipcRenderer.invoke('server:status', host, port),
  getSkins: (accountId) => ipcRenderer.invoke('skins:state', accountId),
  selectSkin: (accountId, skinId) => ipcRenderer.invoke('skins:select', accountId, skinId),
  uploadSkin: (accountId) => ipcRenderer.invoke('skins:upload', accountId),
  clearSkin: (accountId) => ipcRenderer.invoke('skins:clear', accountId),
  applySkin: (versionId, accountId, loader) => ipcRenderer.invoke('skins:apply', versionId, accountId, loader),
  searchMods: (query, gameVersion, loader, offset) => ipcRenderer.invoke('mods:search', query, gameVersion, loader, offset),
  getModVersions: (projectId, gameVersion, loader) => ipcRenderer.invoke('mods:versions', projectId, gameVersion, loader),
  installMod: (versionId, projectId, gameVersion, loader) => ipcRenderer.invoke('mods:install', versionId, projectId, gameVersion, loader),
  listInstalledMods: (versionId) => ipcRenderer.invoke('mods:list', versionId),
  toggleMod: (versionId, fileName, enabled) => ipcRenderer.invoke('mods:toggle', versionId, fileName, enabled),
  removeMod: (versionId, fileName) => ipcRenderer.invoke('mods:remove', versionId, fileName),
  installPerformanceMods: (versionId, loader) => ipcRenderer.invoke('mods:install-performance', versionId, loader),
  cancelInstall: (versionId) => ipcRenderer.invoke('install:cancel', versionId),
  killGame: (versionId) => ipcRenderer.invoke('game:kill', versionId),
  addOfflineAccount: (name) => ipcRenderer.invoke('accounts:add-offline', name),
  removeAccount: (id) => ipcRenderer.invoke('accounts:remove', id),
  selectAccount: (id) => ipcRenderer.invoke('accounts:select', id),
  msStart: (): Promise<MsCodeInfo> => ipcRenderer.invoke('auth:ms-start'),
  msCancel: () => ipcRenderer.invoke('auth:ms-cancel'),
  listJava: () => ipcRenderer.invoke('java:list'),
  openFolder: (which, versionId) => ipcRenderer.invoke('shell:open', which, versionId),
  openExternal: (url) => ipcRenderer.invoke('shell:external', url),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  openUpdateUrl: (url) => ipcRenderer.invoke('updates:open', url),
  getEngineInfo: () => ipcRenderer.invoke('engine:info'),
  launchEngine: () => ipcRenderer.invoke('engine:launch'),
  killEngine: () => ipcRenderer.invoke('engine:kill'),
  onEngineState: (cb) => subscribe<EngineInfo>('engine:state', cb),
  onProgress: (cb) => subscribe<InstallProgress>('install:progress', cb),
  onLog: (cb) => subscribe<GameLogLine>('game:log', cb),
  onExit: (cb) => subscribe<GameExit>('game:exit', cb),
  onMsDone: (cb) => subscribe<AppState>('auth:ms-done', cb),
  onMsError: (cb) => subscribe<string>('auth:ms-error', cb)
}

contextBridge.exposeInMainWorld('api', api)
