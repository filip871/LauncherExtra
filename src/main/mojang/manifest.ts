import fsp from 'node:fs/promises'
import path from 'node:path'
import type { VersionManifest } from '../../shared/types'
import { fetchJson } from '../http'

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const MAX_AGE_MS = 30 * 60 * 1000

export async function loadManifest(cacheFile: string, force = false): Promise<VersionManifest> {
  if (!force) {
    try {
      const stat = await fsp.stat(cacheFile)
      if (Date.now() - stat.mtimeMs < MAX_AGE_MS) {
        return JSON.parse(await fsp.readFile(cacheFile, 'utf8')) as VersionManifest
      }
    } catch {
      // ignore — fetch below
    }
  }

  try {
    const manifest = await fetchJson<VersionManifest>(MANIFEST_URL)
    await fsp.mkdir(path.dirname(cacheFile), { recursive: true })
    await fsp.writeFile(cacheFile, JSON.stringify(manifest))
    return manifest
  } catch (err) {
    try {
      return JSON.parse(await fsp.readFile(cacheFile, 'utf8')) as VersionManifest
    } catch {
      throw err
    }
  }
}
