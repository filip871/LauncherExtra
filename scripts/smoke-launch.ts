import fs from 'node:fs'
import { prepareLaunch } from '../src/main/launch'
import { launchGame, killGame } from '../src/main/game'
import { makePaths } from '../src/main/paths'
import { offlineUuid } from '../src/main/auth/offline'

const VERSION = '26.3'
const ROOT = 'D:\\MinecraftLauncher\\data'

async function main(): Promise<void> {
  const paths = makePaths(ROOT)
  const prepared = await prepareLaunch({
    paths,
    settings: { gameRoot: ROOT, memoryMb: 4096, javaPath: '', msClientId: '',
    loader: 'vanilla',
    loaderVersion: '',
    updateUrl: '',
    optimizeJvm: true },
    versionId: VERSION,
    account: {
      name: 'TestPlayer',
      uuid: offlineUuid('TestPlayer'),
      accessToken: '0',
      type: 'offline'
    }
  })

  console.log('Java:', prepared.javaPath)
  console.log('Uruchamiam grę na 45 s...')

  let exitCode: number | null | undefined
  const important: string[] = []

  launchGame(
    prepared,
    (line) => {
      if (/error|exception|failed|crash|lwjgl|openal|setting user|starting|backend|render|sound|created/i.test(line.line)) {
        important.push(`[${line.stream}] ${line.line}`)
      }
    },
    (exit) => {
      exitCode = exit.code
      console.log('Proces zakończony, kod:', exit.code)
    }
  )

  await new Promise((resolve) => setTimeout(resolve, 45000))

  if (exitCode === undefined) {
    console.log('Gra nadal działa — zamykam (test).')
    killGame(VERSION)
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }

  console.log('\n--- WAŻNE LINIE ---')
  console.log(important.slice(0, 60).join('\n'))

  if (fs.existsSync(prepared.logFile)) {
    const lines = fs.readFileSync(prepared.logFile, 'utf8').trim().split(/\r?\n/)
    console.log('\n--- OSTATNIE 25 LINII LOGU ---')
    console.log(lines.slice(-25).join('\n'))
  }

  console.log('\nWynik:', exitCode === undefined || exitCode === 0 ? 'GRA WYSTARTOWAŁA' : `KOD ${exitCode}`)
}

main().catch((err) => {
  console.error('SMOKE FAILED:', err)
  process.exit(1)
})
