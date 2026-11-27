import AdmZip from 'adm-zip'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type {
  AssetIndexFile,
  DownloadInfo,
  InstallProgress,
  VersionJson
} from '../../shared/types'
import type { LauncherPaths } from '../paths'
import { downloadToFile, fetchJson, mapLimit } from '../http'
import { archBits, defaultFeatures, isAllowed, osName } from './rules'

export interface ResolvedLibrary {
  name: string
  artifact?: DownloadInfo
  native?: DownloadInfo & { classifier: string }
  extract: boolean
  exclude?: string[]
}

export function mavenPath(name: string, classifierOverride?: string): string {
  const [coords, extRaw] = name.split('@')
  const ext = extRaw || 'jar'
  const parts = coords.split(':')
  const group = parts[0]
  const artifact = parts[1]
  const version = parts[2]
  const classifier = classifierOverride ?? parts[3]
  const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`
}

export function resolveLibraries(json: VersionJson, features = defaultFeatures()): ResolvedLibrary[] {
  const result: ResolvedLibrary[] = []
  const os = osName()

  for (const lib of json.libraries ?? []) {
    if (!isAllowed(lib.rules, features)) continue
    const entry: ResolvedLibrary = { name: lib.name, extract: false, exclude: lib.extract?.exclude }

    if (lib.downloads?.artifact) {
      entry.artifact = {
        path: lib.downloads.artifact.path ?? mavenPath(lib.name),
        url: lib.downloads.artifact.url,
        sha1: lib.downloads.artifact.sha1,
        size: lib.downloads.artifact.size
      }
    } else if (!lib.natives && !lib.downloads?.classifiers) {
      const rel = mavenPath(lib.name)
      entry.artifact = { path: rel, url: (lib.url ?? 'https://libraries.minecraft.net/') + rel }
    }

    if (lib.natives) {
      const classifier = (lib.natives[os] ?? '').replace('${arch}', archBits())
      if (classifier) {
        const known = lib.downloads?.classifiers?.[classifier]
        entry.native = known
          ? { ...known, path: known.path ?? mavenPath(lib.name, classifier), classifier }
          : {
              url: (lib.url ?? 'https://libraries.minecraft.net/') + mavenPath(lib.name, classifier),
              path: mavenPath(lib.name, classifier),
              classifier
            }
        entry.extract = true
      }
    } else if (/:natives-/.test(lib.name)) {
      entry.extract = true
    }

    result.push(entry)
  }
  return result
}

/** Newer versions (26.x+) expect natives inside <natives_directory>/java. */
export function nativesSubdir(json: VersionJson): string {
  const jvm = json.arguments?.jvm ?? []
  const strings: string[] = []
  for (const entry of jvm) {
    if (typeof entry === 'string') strings.push(entry)
    else if (Array.isArray(entry.value)) strings.push(...entry.value)
    else strings.push(entry.value)
  }
  return strings.some((s) => s.includes('${natives_directory}/java')) ? 'java' : ''
}

function safeJoin(base: string, entryName: string): string | null {
  const target = path.resolve(base, entryName)
  const normalizedBase = path.resolve(base) + path.sep
  return target.startsWith(normalizedBase) ? target : null
}

export async function extractJar(jarFile: string, destDir: string, exclude?: string[]): Promise<void> {
  const zip = new AdmZip(jarFile)
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue
    const name = entry.entryName
    if (name.startsWith('META-INF/')) continue
    if (exclude?.some((ex) => name.startsWith(ex))) continue
    const target = safeJoin(destDir, name)
    if (!target) continue
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.writeFile(target, entry.getData())
  }
}

export interface InstallEvents {
  progress: (p: InstallProgress) => void
  log?: (line: string) => void
  signal?: AbortSignal
}

function throttled(fn: () => void, ms = 150): () => void {
  let last = 0
  return () => {
    const now = Date.now()
    if (now - last >= ms) {
      last = now
      fn()
    }
  }
}

export async function isInstalled(paths: LauncherPaths, versionId: string): Promise<boolean> {
  const dir = path.join(paths.versions, versionId)
  try {
    await fsp.access(path.join(dir, `${versionId}.jar`))
    await fsp.access(path.join(dir, '.installed'))
    return true
  } catch {
    return false
  }
}

export async function listInstalled(paths: LauncherPaths): Promise<string[]> {
  try {
    const entries = await fsp.readdir(paths.versions, { withFileTypes: true })
    const result: string[] = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (await isInstalled(paths, entry.name)) result.push(entry.name)
    }
    return result
  } catch {
    return []
  }
}

export async function installVersion(
  paths: LauncherPaths,
  versionId: string,
  url: string,
  events: InstallEvents
): Promise<VersionJson> {
  const vdir = path.join(paths.versions, versionId)
  const jsonFile = path.join(vdir, `${versionId}.json`)
  await fsp.mkdir(vdir, { recursive: true })

  events.progress({ versionId, phase: 'meta', label: 'Pobieranie metadanych wersji…', done: 0, total: 1 })
  const json = await fetchJson<VersionJson>(url)
  await fsp.writeFile(jsonFile, JSON.stringify(json, null, 2))
  events.progress({ versionId, phase: 'meta', label: 'Metadane wersji gotowe', done: 1, total: 1 })

  // client jar
  const client = json.downloads?.client
  const jarFile = path.join(vdir, `${versionId}.jar`)
  if (client) {
    let clientBytes = 0
    const report = throttled(() =>
      events.progress({
        versionId,
        phase: 'client',
        label: 'Pobieranie client.jar…',
        done: clientBytes,
        total: client.size ?? clientBytes,
        bytesDone: clientBytes,
        bytesTotal: client.size
      })
    )
    events.progress({
      versionId,
      phase: 'client',
      label: 'Pobieranie client.jar…',
      done: 0,
      total: client.size ?? 1,
      bytesTotal: client.size
    })
    await downloadToFile(client.url, jarFile, {
      sha1: client.sha1,
      size: client.size,
      signal: events.signal,
      onProgress: (bytes) => {
        clientBytes = bytes
        report()
      }
    })
    events.progress({
      versionId,
      phase: 'client',
      label: 'client.jar pobrany',
      done: client.size ?? clientBytes,
      total: client.size ?? clientBytes,
      bytesDone: client.size ?? clientBytes,
      bytesTotal: client.size
    })
  }

  // libraries + natives
  const libs = resolveLibraries(json)
  const nativesRoot = path.join(vdir, 'natives')
  const nativesDir = path.join(nativesRoot, nativesSubdir(json))
  await fsp.rm(nativesRoot, { recursive: true, force: true })
  await fsp.mkdir(nativesDir, { recursive: true })

  const libBytesTotal = libs.reduce(
    (sum, lib) => sum + (lib.artifact?.size ?? 0) + (lib.native?.size ?? 0),
    0
  )
  let libDone = 0
  let libBytes = 0
  const emitLibs = (): void =>
    events.progress({
      versionId,
      phase: 'libraries',
      label: `Pobieranie bibliotek (${libDone}/${libs.length})…`,
      done: libDone,
      total: libs.length,
      bytesDone: libBytes,
      bytesTotal: libBytesTotal
    })
  emitLibs()

  await mapLimit(libs, 6, async (lib) => {
    if (events.signal?.aborted) throw new Error('Cancelled')
    for (const dl of [lib.artifact, lib.native]) {
      if (!dl?.path) continue
      await downloadToFile(dl.url, path.join(paths.libraries, dl.path), {
        sha1: dl.sha1,
        size: dl.size,
        signal: events.signal
      })
    }
    if (lib.extract) {
      const rel = lib.native?.path ?? lib.artifact?.path
      if (rel) {
        await extractJar(path.join(paths.libraries, rel), nativesDir, lib.exclude)
      }
    }
    libDone++
    libBytes += (lib.artifact?.size ?? 0) + (lib.native?.size ?? 0)
    emitLibs()
  })

  // assets
  if (json.assetIndex) {
    const ref = json.assetIndex
    const indexFile = path.join(paths.assets, 'indexes', `${ref.id}.json`)
    events.progress({
      versionId,
      phase: 'assets',
      label: 'Pobieranie indeksu assetów…',
      done: 0,
      total: 1
    })
    await downloadToFile(ref.url, indexFile, {
      sha1: ref.sha1,
      size: ref.size,
      signal: events.signal
    })

    const index = JSON.parse(await fsp.readFile(indexFile, 'utf8')) as AssetIndexFile
    const entries = Object.entries(index.objects)
    const unique = new Map<string, { hash: string; size: number }>()
    for (const [, obj] of entries) unique.set(obj.hash, obj)
    const list = [...unique.values()]
    const totalBytes = list.reduce((sum, obj) => sum + obj.size, 0)
    let done = 0
    let bytes = 0

    const emitAssets = (): void =>
      events.progress({
        versionId,
        phase: 'assets',
        label: `Pobieranie assetów (${done}/${list.length})…`,
        done,
        total: list.length,
        bytesDone: bytes,
        bytesTotal: totalBytes
      })
    emitAssets()

    await mapLimit(list, 8, async (obj) => {
      if (events.signal?.aborted) throw new Error('Cancelled')
      const sub = obj.hash.slice(0, 2)
      await downloadToFile(
        `https://resources.download.minecraft.net/${sub}/${obj.hash}`,
        path.join(paths.assets, 'objects', sub, obj.hash),
        { size: obj.size, signal: events.signal }
      )
      done++
      bytes += obj.size
      if (done % 5 === 0 || done === list.length) emitAssets()
    })

    const gameDir = path.join(paths.instances, versionId)

    if (index.virtual) {
      const virtualDir = path.join(paths.assets, 'virtual', ref.id)
      await fsp.mkdir(virtualDir, { recursive: true })
      for (const [name, obj] of entries) {
        const src = path.join(paths.assets, 'objects', obj.hash.slice(0, 2), obj.hash)
        const dst = path.join(virtualDir, name)
        try {
          const stat = await fsp.stat(dst)
          if (stat.size === obj.size) continue
        } catch {
          // missing — copy below
        }
        await fsp.mkdir(path.dirname(dst), { recursive: true })
        await fsp.copyFile(src, dst)
      }
    }

    if (index.map_to_resources) {
      const resourcesDir = path.join(gameDir, 'resources')
      await fsp.mkdir(resourcesDir, { recursive: true })
      for (const [name, obj] of entries) {
        const src = path.join(paths.assets, 'objects', obj.hash.slice(0, 2), obj.hash)
        const dst = path.join(resourcesDir, name)
        try {
          const stat = await fsp.stat(dst)
          if (stat.size === obj.size) continue
        } catch {
          // missing — copy below
        }
        await fsp.mkdir(path.dirname(dst), { recursive: true })
        await fsp.copyFile(src, dst)
      }
    }
  }

  // logging config
  if (json.logging?.client) {
    const file = json.logging.client.file
    await downloadToFile(file.url, path.join(paths.assets, 'log_configs', file.id), {
      sha1: file.sha1,
      size: file.size,
      signal: events.signal
    })
  }

  await fsp.writeFile(
    path.join(vdir, '.installed'),
    JSON.stringify({ id: versionId, installedAt: new Date().toISOString() })
  )
  events.progress({ versionId, phase: 'done', label: 'Instalacja zakończona', done: 1, total: 1 })
  return json
}

export function hasClientJar(paths: LauncherPaths, versionId: string): boolean {
  return fs.existsSync(path.join(paths.versions, versionId, `${versionId}.jar`))
}
