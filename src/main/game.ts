import fs from 'node:fs'
import { spawn, type ChildProcess } from 'node:child_process'
import type { GameExit, GameLogLine } from '../shared/types'

export interface PreparedLaunch {
  versionId: string
  runId?: string
  javaPath: string
  args: string[]
  cwd: string
  logFile: string
  warnings: string[]
}

const running = new Map<string, ChildProcess>()

export function isRunning(versionId: string): boolean {
  if (running.has(versionId)) return true
  for (const key of running.keys()) {
    if (key === versionId || key.endsWith(`-${versionId}`) || key.startsWith(`${versionId}-`)) return true
  }
  return false
}

export function launchGame(
  prepared: PreparedLaunch,
  onLog: (line: GameLogLine) => void,
  onExit: (exit: GameExit) => void
): void {
  const key = prepared.runId ?? prepared.versionId
  const log = fs.createWriteStream(prepared.logFile, { flags: 'a' })
  log.write(`\n=== ExtraLauncher: ${prepared.versionId} @ ${new Date().toISOString()} ===\n`)
  log.write(`Java: ${prepared.javaPath}\n`)
  log.write(`Args: ${prepared.args.join(' ')}\n\n`)

  const child = spawn(prepared.javaPath, prepared.args, {
    cwd: prepared.cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  running.set(key, child)

  const pipe = (stream: NodeJS.ReadableStream | null, name: 'stdout' | 'stderr'): void => {
    let buffer = ''
    stream?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        log.write(`${line}\n`)
        onLog({ versionId: prepared.versionId, stream: name, line })
      }
    })
  }
  pipe(child.stdout, 'stdout')
  pipe(child.stderr, 'stderr')

  child.on('error', (err) => {
    log.write(`SPAWN ERROR: ${err.message}\n`)
    log.end()
    running.delete(key)
    onLog({
      versionId: prepared.versionId,
      stream: 'launcher',
      line: `Nie udało się uruchomić Javy: ${err.message}`
    })
    onExit({ versionId: prepared.versionId, code: -1 })
  })

  child.on('close', (code) => {
    log.write(`\n=== EXIT ${code ?? '?'} ===\n`)
    log.end()
    running.delete(key)
    onExit({ versionId: prepared.versionId, code })
  })
}

export function killGame(versionId: string): void {
  const direct = running.get(versionId)
  if (direct && !direct.killed) { direct.kill(); return }
  for (const [key, child] of running.entries()) {
    if (key.includes(versionId) && !child.killed) child.kill()
  }
}

export function killAllGames(): void {
  for (const child of running.values()) {
    if (!child.killed) child.kill()
  }
}
