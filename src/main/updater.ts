import { app, shell } from 'electron'
import type { UpdateInfo } from '../shared/types'
import { USER_AGENT } from './http'

interface LatestJson {
  version?: string
  url?: string
  notes?: string
}

function normalizeVersion(value: string): number[] {
  return String(value)
    .trim()
    .replace(/^v/i, '')
    .split(/[.-]/)
    .map((part) => {
      const n = Number.parseInt(part, 10)
      return Number.isFinite(n) ? n : 0
    })
}

function isNewer(latest: string, current: string): boolean {
  const a = normalizeVersion(latest)
  const b = normalizeVersion(current)
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i++) {
    const left = a[i] ?? 0
    const right = b[i] ?? 0
    if (left > right) return true
    if (left < right) return false
  }
  return false
}

function resolveUrl(url: string, base: string): string {
  try {
    return new URL(url, base).toString()
  } catch {
    return url
  }
}

export async function checkForUpdates(updateUrl: string): Promise<UpdateInfo> {
  const currentVersion = app.getVersion()
  const source = String(updateUrl ?? '').trim()
  if (!source) {
    return { available: false, currentVersion }
  }

  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    const res = await fetch(source, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    }).finally(() => clearTimeout(timer))

    if (!res.ok) {
      return { available: false, currentVersion, error: `HTTP ${res.status}` }
    }

    const data = (await res.json()) as LatestJson
    const latestVersion = String(data.version ?? '').trim()
    if (!latestVersion) {
      return { available: false, currentVersion, error: 'Brak pola version w latest.json.' }
    }

    const available = isNewer(latestVersion, currentVersion)
    const url = data.url ? resolveUrl(String(data.url), source) : undefined
    const notes = data.notes ? String(data.notes) : undefined
    return { available, currentVersion, latestVersion, url, notes }
  } catch (err) {
    return {
      available: false,
      currentVersion,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function openUpdateUrl(url: string): Promise<void> {
  const target = String(url ?? '').trim()
  if (!/^https?:\/\//i.test(target)) return
  await shell.openExternal(target)
}