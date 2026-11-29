import fsp from 'node:fs/promises'
import path from 'node:path'
import type {
  InstalledMod,
  ModLoader,
  ModProject,
  ModVersion,
  PerformanceModsResult
} from '../shared/types'
import { downloadToFile, fetchJson } from './http'
import type { LauncherPaths } from './paths'

const MODRINTH = 'https://api.modrinth.com/v2'

interface MrSearchHit {
  project_id: string
  slug: string
  title: string
  description: string
  author: string
  downloads: number
  icon_url?: string
  categories?: string[]
}

interface MrSearchRes {
  hits: MrSearchHit[]
  total_hits: number
}

interface MrVersionFile {
  url: string
  filename: string
  primary: boolean
  size: number
}

interface MrVersion {
  id: string
  name: string
  version_number: string
  game_versions: string[]
  loaders: string[]
  files: MrVersionFile[]
}

function modrinthLoader(loader: ModLoader): string | null {
  if (loader === 'fabric' || loader === 'quilt' || loader === 'forge' || loader === 'neoforge') return loader
  return null
}

export async function searchMods(
  query: string,
  gameVersion: string,
  loader: ModLoader,
  offset = 0
): Promise<{ hits: ModProject[]; total: number }> {
  const facets: string[][] = [['project_type:mod']]
  if (gameVersion) facets.push([`versions:${gameVersion}`])
  const ml = modrinthLoader(loader)
  if (ml) facets.push([`categories:${ml}`])

  const params = new URLSearchParams({
    query: query || '',
    limit: '20',
    offset: String(Math.max(0, offset)),
    facets: JSON.stringify(facets),
    index: query ? 'relevance' : 'downloads'
  })
  const data = await fetchJson<MrSearchRes>(`${MODRINTH}/search?${params.toString()}`)
  return {
    total: data.total_hits ?? 0,
    hits: (data.hits ?? []).map((h) => ({
      id: h.project_id,
      slug: h.slug,
      title: h.title,
      description: h.description,
      author: h.author,
      downloads: h.downloads,
      iconUrl: h.icon_url,
      categories: h.categories ?? []
    }))
  }
}

export async function getModVersions(
  projectId: string,
  gameVersion: string,
  loader: ModLoader
): Promise<ModVersion[]> {
  const params = new URLSearchParams()
  if (gameVersion) params.set('game_versions', JSON.stringify([gameVersion]))
  const ml = modrinthLoader(loader)
  if (ml) params.set('loaders', JSON.stringify([ml]))
  const url = `${MODRINTH}/project/${encodeURIComponent(projectId)}/version?${params.toString()}`
  const data = await fetchJson<MrVersion[]>(url)
  return (data ?? []).map((v) => ({
    id: v.id,
    name: v.name,
    versionNumber: v.version_number,
    gameVersions: v.game_versions ?? [],
    loaders: v.loaders ?? [],
    files: (v.files ?? []).map((f) => ({ url: f.url, filename: f.filename, primary: f.primary, size: f.size }))
  }))
}

function modsDir(paths: LauncherPaths, versionId: string): string {
  return path.join(paths.instances, versionId, 'mods')
}

export async function listInstalledMods(paths: LauncherPaths, versionId: string): Promise<InstalledMod[]> {
  const dir = modsDir(paths, versionId)
  await fsp.mkdir(dir, { recursive: true })
  const entries = await fsp.readdir(dir, { withFileTypes: true })
  const mods: InstalledMod[] = []
  for (const e of entries) {
    if (!e.isFile()) continue
    const lower = e.name.toLowerCase()
    if (!lower.endsWith('.jar') && !lower.endsWith('.jar.disabled')) continue
    const full = path.join(dir, e.name)
    const st = await fsp.stat(full)
    const enabled = lower.endsWith('.jar')
    mods.push({ fileName: e.name, path: full, size: st.size, enabled })
  }
  mods.sort((a, b) => a.fileName.localeCompare(b.fileName))
  return mods
}

export async function installModFromProject(
  paths: LauncherPaths,
  versionId: string,
  projectId: string,
  gameVersion: string,
  loader: ModLoader
): Promise<InstalledMod> {
  const versions = await getModVersions(projectId, gameVersion, loader)
  if (versions.length === 0) throw new Error('Nie znaleziono wersji moda dla tej wersji gry/silnika.')
  const ver = versions[0]
  const file = ver.files.find((f) => f.primary) ?? ver.files[0]
  if (!file) throw new Error('Mod nie ma pliku do pobrania.')
  const dir = modsDir(paths, versionId)
  await fsp.mkdir(dir, { recursive: true })
  const dest = path.join(dir, file.filename)
  await downloadToFile(file.url, dest, { size: file.size })
  const st = await fsp.stat(dest)
  return { fileName: file.filename, path: dest, size: st.size, enabled: true }
}

export async function toggleMod(paths: LauncherPaths, versionId: string, fileName: string, enabled: boolean): Promise<void> {
  const dir = modsDir(paths, versionId)
  const from = path.join(dir, fileName)
  const base = fileName.replace(/\.disabled$/i, '')
  const to = path.join(dir, enabled ? base : `${base}.disabled`)
  if (from === to) return
  await fsp.rename(from, to).catch(async () => {
    // if source missing, ignore
    try { await fsp.access(to) } catch { throw new Error('Nie znaleziono pliku moda.') }
  })
}

export async function removeMod(paths: LauncherPaths, versionId: string, fileName: string): Promise<void> {
  const dir = modsDir(paths, versionId)
  const target = path.join(dir, fileName)
  await fsp.unlink(target)
}

const PERF_MODS: Array<{ id: string; label: string }> = [
  { id: 'sodium', label: 'Sodium' },
  { id: 'lithium', label: 'Lithium' },
  { id: 'ferrite-core', label: 'FerriteCore' },
  { id: 'immediatelyfast', label: 'ImmediatelyFast' },
  { id: 'entityculling', label: 'Entity Culling' },
  { id: 'modernfix', label: 'ModernFix' }
]

export async function installPerformanceMods(
  paths: LauncherPaths,
  versionId: string,
  loader: ModLoader,
  log?: (line: string) => void
): Promise<PerformanceModsResult> {
  if (loader !== 'fabric' && loader !== 'quilt') {
    throw new Error('Mody wydajnościowe są dostępne automatycznie dla Fabric lub Quilt.')
  }

  const result: PerformanceModsResult = { installed: [], skipped: [], errors: [] }
  const installed = await listInstalledMods(paths, versionId)
  const installedNames = installed.map((mod) => mod.fileName.toLowerCase())

  for (const mod of PERF_MODS) {
    try {
      const already = installedNames.some((name) => name.includes(mod.id.replace(/-/g, '')))
      if (already) {
        result.skipped.push(`${mod.label} (już zainstalowany)`)
        continue
      }
      log?.(`Instalowanie moda FPS: ${mod.label}…`)
      await installModFromProject(paths, versionId, mod.id, versionId, loader)
      result.installed.push(mod.label)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (/Nie znaleziono wersji moda/i.test(message)) {
        result.skipped.push(`${mod.label} (brak wersji dla tej konfiguracji)`)
      } else {
        result.errors.push(`${mod.label}: ${message}`)
      }
    }
  }

  return result
}
