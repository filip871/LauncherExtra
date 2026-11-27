import fs from 'node:fs'
import path from 'node:path'

export interface LauncherPaths {
  root: string
  versions: string
  libraries: string
  assets: string
  instances: string
  runtime: string
  logs: string
  cache: string
  skins: string
}

export function makePaths(root: string): LauncherPaths {
  return {
    root,
    versions: path.join(root, 'versions'),
    libraries: path.join(root, 'libraries'),
    assets: path.join(root, 'assets'),
    instances: path.join(root, 'instances'),
    runtime: path.join(root, 'runtime'),
    logs: path.join(root, 'logs'),
    cache: path.join(root, 'cache'),
    skins: path.join(root, 'skins')
  }
}

export function ensurePaths(p: LauncherPaths): void {
  const dirs = [
    p.root,
    p.versions,
    p.libraries,
    p.assets,
    p.instances,
    p.runtime,
    p.logs,
    p.cache,
    p.skins,
    path.join(p.assets, 'indexes'),
    path.join(p.assets, 'objects'),
    path.join(p.assets, 'log_configs')
  ]
  for (const dir of dirs) fs.mkdirSync(dir, { recursive: true })
}
