import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { EngineInfo } from '../shared/types'

const ENGINE_VERSION = '0.2.0'
let child: ChildProcess | null = null
let lastError = ''
let exitHandler: (() => void) | null = null

export function setEngineExitHandler(handler: () => void): void {
  exitHandler = handler
}

function engineCandidates(): string[] {
  const root = app.getAppPath()
  return [
    path.join(process.resourcesPath, 'engine', 'extra-engine.exe'),
    path.join(root, 'engines', 'extra-engine', 'target', 'release', 'extra-engine.exe'),
    path.join(root, '..', 'engines', 'extra-engine', 'target', 'release', 'extra-engine.exe'),
    path.join(root, '..', '..', 'engines', 'extra-engine', 'target', 'release', 'extra-engine.exe')
  ]
}

export function enginePath(): string | null {
  for (const candidate of engineCandidates()) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

export function engineInfo(): EngineInfo {
  const exe = enginePath()
  return {
    available: Boolean(exe),
    running: Boolean(child && child.exitCode === null && !child.killed),
    version: ENGINE_VERSION,
    path: exe ?? '',
    error: lastError || undefined
  }
}

export async function launchEngine(): Promise<EngineInfo> {
  const current = engineInfo()
  if (current.running) return current

  const exe = enginePath()
  if (!exe) {
    throw new Error(
      'Nie znaleziono extra-engine.exe. Zbuduj silnik: cd engines\\extra-engine i uruchom cargo build --release.'
    )
  }

  lastError = ''
  child = spawn(exe, [], {
    cwd: path.dirname(exe),
    stdio: 'ignore',
    windowsHide: false
  })
  child.on('error', (err) => {
    lastError = err.message
    child = null
    exitHandler?.()
  })
  child.on('exit', () => {
    child = null
    exitHandler?.()
  })
  child.unref()
  return engineInfo()
}

export function killEngine(): EngineInfo {
  if (child && child.exitCode === null) {
    child.kill()
  }
  child = null
  return engineInfo()
}
