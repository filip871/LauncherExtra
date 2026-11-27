import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { JavaInfo } from '../shared/types'
import { downloadToFile, fetchJson, mapLimit } from './http'

const exec = promisify(execFile)

const RUNTIME_INDEX_URL =
  'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json'

interface RuntimeIndex {
  [platform: string]: {
    [component: string]: Array<{
      manifest: { url: string; sha1: string; size: number }
      version: { name: string }
    }>
  }
}

interface RuntimeManifest {
  files: Record<
    string,
    {
      type: string
      executable?: boolean
      downloads?: { raw?: { url: string; sha1: string; size: number } }
    }
  >
}

export function platformKey(): string {
  if (process.platform === 'win32') return process.arch === 'arm64' ? 'windows-arm64' : 'windows-x64'
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-os-arm64' : 'mac-os'
  return 'linux'
}

function javaBinary(dir: string): string {
  return path.join(dir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
}

export async function probeJava(javaPath: string, source: string): Promise<JavaInfo | null> {
  try {
    const { stderr } = await exec(javaPath, ['-XshowSettings:properties', '-version'], {
      timeout: 10000,
      windowsHide: true
    })
    const version = /java\.version = ([\d._]+)/.exec(stderr)?.[1]
    if (!version) return null
    const major = version.startsWith('1.') ? Number(version.split('.')[1]) : Number(version.split('.')[0])
    if (!Number.isFinite(major)) return null
    return { path: javaPath, version, major, source }
  } catch {
    return null
  }
}

async function findOnPath(): Promise<string | null> {
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
    const { stdout } = await exec(cmd, ['java'], { windowsHide: true })
    const first = stdout.split(/\r?\n/).find((line) => line.trim())
    return first?.trim() ?? null
  } catch {
    return null
  }
}

const WINDOWS_JAVA_BASES = [
  'C:\\Program Files\\Java',
  'C:\\Program Files\\Eclipse Adoptium',
  'C:\\Program Files\\Microsoft',
  'C:\\Program Files\\Zulu',
  'C:\\Program Files\\Amazon Corretto',
  'C:\\Program Files\\BellSoft',
  'C:\\Program Files\\Semeru',
  'C:\\Program Files\\JetBrains'
]

async function scanJavaBases(bases: string[]): Promise<string[]> {
  const found: string[] = []
  for (const base of bases) {
    const direct = javaBinary(base)
    if (fs.existsSync(direct)) found.push(direct)
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(base, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const candidate = javaBinary(path.join(base, entry.name))
      if (fs.existsSync(candidate)) found.push(candidate)
    }
  }
  return found
}

async function scanRuntime(runtimeRoot: string): Promise<Array<{ path: string; source: string }>> {
  const result: Array<{ path: string; source: string }> = []
  let components: fs.Dirent[]
  try {
    components = await fsp.readdir(runtimeRoot, { withFileTypes: true })
  } catch {
    return result
  }
  for (const component of components) {
    if (!component.isDirectory()) continue
    const platform = path.join(runtimeRoot, component.name, platformKey())
    const binary = javaBinary(platform)
    if (fs.existsSync(binary)) result.push({ path: binary, source: component.name })
  }
  return result
}

export async function listJava(runtimeRoot?: string): Promise<JavaInfo[]> {
  const candidates: Array<{ path: string; source: string }> = []
  if (process.env.JAVA_HOME) {
    candidates.push({ path: javaBinary(process.env.JAVA_HOME), source: 'JAVA_HOME' })
  }
  const onPath = await findOnPath()
  if (onPath) candidates.push({ path: onPath, source: 'PATH' })
  if (process.platform === 'win32') {
    for (const p of await scanJavaBases(WINDOWS_JAVA_BASES)) {
      candidates.push({ path: p, source: 'system' })
    }
  }
  if (runtimeRoot) {
    for (const r of await scanRuntime(runtimeRoot)) candidates.push(r)
  }

  const seen = new Set<string>()
  const infos: JavaInfo[] = []
  for (const candidate of candidates) {
    const key = path.resolve(candidate.path).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    if (!fs.existsSync(candidate.path)) continue
    const info = await probeJava(candidate.path, candidate.source)
    if (info) infos.push(info)
  }
  return infos.sort((a, b) => b.major - a.major)
}

export interface RuntimeProgress {
  label: string
  done: number
  total: number
}

export async function ensureMojangRuntime(
  component: string,
  runtimeRoot: string,
  onProgress?: (p: RuntimeProgress) => void,
  signal?: AbortSignal
): Promise<string | null> {
  const platform = platformKey()
  const targetDir = path.join(runtimeRoot, component, platform)
  const javaExe = javaBinary(targetDir)
  if (fs.existsSync(javaExe)) return javaExe

  onProgress?.({ label: 'Pobieranie indeksu Javy Mojang…', done: 0, total: 1 })
  const index = await fetchJson<RuntimeIndex>(RUNTIME_INDEX_URL)
  const entry = index[platform]?.[component]?.[0]
  if (!entry) return null

  const manifest = await fetchJson<RuntimeManifest>(entry.manifest.url)
  const files = Object.entries(manifest.files).filter(
    ([, file]) => file.type === 'file' && file.downloads?.raw
  )

  let done = 0
  const report = (): void =>
    onProgress?.({
      label: `Pobieranie Javy ${entry.version?.name ?? component} (${done}/${files.length})…`,
      done,
      total: files.length
    })
  report()

  await mapLimit(files, 6, async ([rel, file]) => {
    if (signal?.aborted) throw new Error('Cancelled')
    const raw = file.downloads!.raw!
    const dest = path.join(targetDir, ...rel.split('/'))
    await downloadToFile(raw.url, dest, { sha1: raw.sha1, size: raw.size, signal })
    if (process.platform !== 'win32' && file.executable) {
      await fsp.chmod(dest, 0o755).catch(() => {})
    }
    done++
    if (done % 5 === 0 || done === files.length) report()
  })

  if (!fs.existsSync(javaExe)) return null
  await fsp.writeFile(path.join(targetDir, '.installed'), entry.manifest.sha1)
  return javaExe
}

export interface JavaSelection {
  java: JavaInfo
  warning?: string
  downloaded?: boolean
}

export async function resolveJava(opts: {
  preferred?: string
  component?: string
  major?: number
  runtimeRoot: string
  onProgress?: (p: RuntimeProgress) => void
  signal?: AbortSignal
}): Promise<JavaSelection> {
  const { preferred, component, major, runtimeRoot, onProgress, signal } = opts

  if (preferred) {
    const info = await probeJava(preferred, 'wybrana ręcznie')
    if (info) {
      const warning =
        major && info.major !== major
          ? `Wybrana Java ${info.major} może nie pasować do tej wersji (wymagana Java ${major}).`
          : undefined
      return { java: info, warning }
    }
  }

  const installed = await listJava(runtimeRoot)

  if (major) {
    const exact = installed.find((j) => j.major === major)
    if (exact) return { java: exact }
  }

  if (component) {
    const existing = installed.find((j) => j.source === component)
    if (existing) return { java: existing }
    try {
      const downloadedPath = await ensureMojangRuntime(component, runtimeRoot, onProgress, signal)
      if (downloadedPath) {
        const info = await probeJava(downloadedPath, component)
        if (info) return { java: info, downloaded: true }
      }
    } catch (err) {
      if (signal?.aborted) throw err
      // fall through to system Java below
    }
  }

  if (major) {
    const newer = installed.filter((j) => j.major >= major).sort((a, b) => a.major - b.major)[0]
    if (newer) {
      return {
        java: newer,
        warning: `Wykryto Javę ${newer.major}, a ta wersja wymaga Javy ${major}. Gra może się nie uruchomić.`
      }
    }
  }

  const fallback = installed[0]
  if (!fallback) {
    throw new Error(
      'Nie znaleziono żadnej Javy. Zainstaluj Javę 21 lub 25 albo wskaż ścieżkę do Javy w ustawieniach.'
    )
  }
  return {
    java: fallback,
    warning: major
      ? `Wymagana jest Java ${major}, a najnowsza wykryta to ${fallback.major}. Gra może się nie uruchomić.`
      : undefined
  }
}
