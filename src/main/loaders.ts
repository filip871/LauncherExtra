import fsp from 'node:fs/promises'
import path from 'node:path'
import type { ModLoader, ModLoaderVersion, VersionJson } from '../shared/types'
import { fetchJson, downloadToFile, mapLimit } from './http'
import type { LauncherPaths } from './paths'
import { extractJar, nativesSubdir, resolveLibraries } from './mojang/install'

const FABRIC_META = 'https://meta.fabricmc.net/v2'
const QUILT_META = 'https://meta.quiltmc.org/v3'

export function isModded(loader: ModLoader): boolean {
  return loader !== 'vanilla'
}

export function derivedVersionId(gameVersion: string, loader: ModLoader, loaderVersion: string): string {
  return `${loader}-${loaderVersion}-${gameVersion}`
}

export async function listLoaderVersions(gameVersion: string, loader: ModLoader): Promise<ModLoaderVersion[]> {
  if (loader === 'vanilla') return [{ loader: 'vanilla', version: gameVersion, stable: true }]
  if (loader === 'fabric') {
    const data = await fetchJson<Array<{ loader: { version: string; stable: boolean } }>>(`${FABRIC_META}/versions/loader/${encodeURIComponent(gameVersion)}`)
    return (data ?? []).slice(0, 30).map((e) => ({ loader: 'fabric', version: e.loader.version, stable: e.loader.stable }))
  }
  if (loader === 'quilt') {
    const data = await fetchJson<Array<{ loader: { version: string } }>>(`${QUILT_META}/versions/loader/${encodeURIComponent(gameVersion)}`)
    return (data ?? []).slice(0, 30).map((e) => ({ loader: 'quilt', version: e.loader.version, stable: true }))
  }
  // Forge/NeoForge - not auto-installed in this MVP
  return []
}

async function fetchLoaderProfile(gameVersion: string, loader: ModLoader, loaderVersion: string): Promise<any> {
  if (loader === 'fabric') {
    return fetchJson(`${FABRIC_META}/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`)
  }
  if (loader === 'quilt') {
    return fetchJson(`${QUILT_META}/versions/loader/${encodeURIComponent(gameVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`)
  }
  throw new Error(`Silnik ${loader} nie jest jeszcze obsługiwany automatycznie.`)
}

function mergeStringArgs(base: any[], extra: any[]): any[] {
  const out = [...extra, ...base]
  // dedupe simple string flags that shouldn't repeat
  const seen = new Set<string>()
  return out.filter((a) => {
    if (typeof a !== 'string') return true
    // keep duplicates for pairs like -cp, but remove exact dup of main class-ish? No, keep all strings.
    const key = `s:${a}`
    if (seen.has(key) && a.startsWith('-Dfabric.') === false) return true
    seen.add(key)
    return true
  })
}

function mergeVersionJson(vanilla: VersionJson, profile: any): VersionJson {
  const merged: any = structuredClone(vanilla)
  merged.id = profile.id ?? merged.id
  merged.mainClass = profile.mainClass ?? merged.mainClass
  merged.inheritsFrom = profile.inheritsFrom ?? vanilla.id

  // libraries: loader libs first, then vanilla libs, dedupe by name
  const seenNames = new Set<string>()
  const libs: any[] = []
  for (const lib of [...(profile.libraries ?? []), ...(vanilla.libraries ?? [])]) {
    const name = lib?.name
    if (!name) continue
    if (seenNames.has(name)) continue
    seenNames.add(name)
    libs.push(lib)
  }
  merged.libraries = libs

  const vArgs = vanilla.arguments ?? { game: [], jvm: [] }
  const pArgs = profile.arguments ?? { game: [], jvm: [] }
  merged.arguments = {
    game: [...(pArgs.game ?? []), ...(vArgs.game ?? [])],
    jvm: [...(pArgs.jvm ?? []), ...(vArgs.jvm ?? [])]
  }
  // keep vanilla assetIndex, downloads, javaVersion, logging
  return merged as VersionJson
}

export async function ensureModdedVersion(opts: {
  paths: LauncherPaths
  gameVersion: string
  loader: ModLoader
  loaderVersion: string
  signal?: AbortSignal
  log?: (line: string) => void
}): Promise<string> {
  const { paths, gameVersion, loader, loaderVersion } = opts
  if (loader === 'vanilla') return gameVersion
  if (loader !== 'fabric' && loader !== 'quilt') {
    throw new Error(`Silnik ${loader} nie jest jeszcze obsługiwany automatycznie. Na razie dostępne: Vanilla, Fabric, Quilt.`)
  }

  const id = derivedVersionId(gameVersion, loader, loaderVersion)
  const vdir = path.join(paths.versions, id)
  await fsp.mkdir(vdir, { recursive: true })

  // ensure vanilla json exists
  const vanillaJsonPath = path.join(paths.versions, gameVersion, `${gameVersion}.json`)
  let vanilla: VersionJson
  try {
    vanilla = JSON.parse(await fsp.readFile(vanillaJsonPath, 'utf8'))
  } catch {
    throw new Error(`Brak zainstalowanej wersji bazowej ${gameVersion}. Najpierw zainstaluj/uruchom wersję vanilla.`)
  }

  opts.log?.(`Pobieranie profilu ${loader} ${loaderVersion}…`)
  const profile = await fetchLoaderProfile(gameVersion, loader, loaderVersion)
  const merged = mergeVersionJson(vanilla, profile)
  merged.id = id

  await fsp.writeFile(path.join(vdir, `${id}.json`), JSON.stringify(merged, null, 2))

  // ensure client jar - copy/hardlink from vanilla
  const vanillaJar = path.join(paths.versions, gameVersion, `${gameVersion}.jar`)
  const targetJar = path.join(vdir, `${id}.jar`)
  try {
    await fsp.access(targetJar)
  } catch {
    try {
      await fsp.link(vanillaJar, targetJar)
    } catch {
      await fsp.copyFile(vanillaJar, targetJar)
    }
  }

  // install loader libraries
  const libs = resolveLibraries(merged)
  opts.log?.(`Sprawdzanie bibliotek ${loader} (${libs.length})…`)
  await mapLimit(libs, 6, async (lib) => {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    for (const dl of [lib.artifact, lib.native]) {
      if (!dl?.path) continue
      const dest = path.join(paths.libraries, dl.path)
      try { await fsp.access(dest); continue } catch {}
      const url = dl.url || (dl.path.startsWith('org/quiltmc/') ? `https://maven.quiltmc.org/repository/release/${dl.path}` : `https://maven.fabricmc.net/${dl.path}`)
      // fallback to standard maven repos if needed
      try {
        await downloadToFile(url, dest, { sha1: dl.sha1, size: dl.size, signal: opts.signal })
      } catch (e) {
        const fallback = dl.url || `https://libraries.minecraft.net/${dl.path}`
        if (fallback !== url) {
          await downloadToFile(fallback, dest, { sha1: dl.sha1, size: dl.size, signal: opts.signal })
        } else {
          throw e
        }
      }
    }
  })

  // natives
  const nativesRoot = path.join(vdir, 'natives')
  const nativesDir = path.join(nativesRoot, nativesSubdir(merged))
  await fsp.rm(nativesRoot, { recursive: true, force: true })
  await fsp.mkdir(nativesDir, { recursive: true })
  for (const lib of libs) {
    if (!lib.extract) continue
    const rel = lib.native?.path ?? lib.artifact?.path
    if (!rel) continue
    const jar = path.join(paths.libraries, rel)
    try { await extractJar(jar, nativesDir, lib.exclude) } catch { /* ignore bad native */ }
  }

  await fsp.writeFile(path.join(vdir, '.installed'), JSON.stringify({ id, loader, loaderVersion, base: gameVersion, installedAt: new Date().toISOString() }))
  opts.log?.(`${loader} ${loaderVersion} gotowy.`)
  return id
}
