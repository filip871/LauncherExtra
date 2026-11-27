import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const USER_AGENT = 'ExtraLauncher/1.2.3'

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'HttpError'
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'))
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = (): void => {
      cleanup()
      reject(new Error('Cancelled'))
    }
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function fetchJson<T>(url: string, init: RequestInit = {}, retries = 2): Promise<T> {
  let last: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, ...(init.headers ?? {}) },
        signal: init.signal ?? AbortSignal.timeout(30000)
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new HttpError(
          res.status,
          `HTTP ${res.status} ${res.statusText} — ${url}${text ? `\n${text.slice(0, 300)}` : ''}`
        )
      }
      return (await res.json()) as T
    } catch (err) {
      last = err
      if (err instanceof HttpError && err.status < 500 && err.status !== 429) throw err
      if (attempt < retries) await sleep(700 * (attempt + 1))
    }
  }
  throw last
}

export interface DownloadOptions {
  sha1?: string
  size?: number
  signal?: AbortSignal
  onProgress?: (bytes: number) => void
  retries?: number
}

export function sha1File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1')
    fs.createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

async function upToDate(file: string, opts: DownloadOptions): Promise<boolean> {
  try {
    const stat = await fsp.stat(file)
    if (!stat.isFile()) return false
    if (opts.size != null && stat.size !== opts.size) return false
    if (opts.sha1) return (await sha1File(file)) === opts.sha1.toLowerCase()
    return true
  } catch {
    return false
  }
}

export async function downloadToFile(url: string, dest: string, opts: DownloadOptions = {}): Promise<void> {
  if (await upToDate(dest, opts)) return
  const retries = opts.retries ?? 3
  let lastErr: unknown

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    const tmp = `${dest}.part`
    try {
      await fsp.mkdir(path.dirname(dest), { recursive: true })
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: opts.signal })
      if (!res.ok || !res.body) throw new HttpError(res.status, `HTTP ${res.status} — ${url}`)

      let received = 0
      const counter = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          received += chunk.length
          opts.onProgress?.(received)
          cb(null, chunk)
        }
      })
      await pipeline(Readable.fromWeb(res.body as never), counter, fs.createWriteStream(tmp))

      if (opts.size != null && received !== opts.size) {
        throw new Error(`Nieprawidłowy rozmiar pliku (${received} ≠ ${opts.size}): ${url}`)
      }
      if (opts.sha1) {
        const actual = await sha1File(tmp)
        if (actual !== opts.sha1.toLowerCase()) throw new Error(`SHA1 nie zgadza się: ${url}`)
      }
      await fsp.rename(tmp, dest)
      return
    } catch (err) {
      lastErr = err
      await fsp.rm(tmp, { force: true }).catch(() => {})
      if (opts.signal?.aborted) throw new Error('Cancelled')
      if (attempt < retries) await sleep(800 * (attempt + 1), opts.signal)
    }
  }
  throw lastErr
}

export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (true) {
      const index = next++
      if (index >= items.length) return
      results[index] = await fn(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}
