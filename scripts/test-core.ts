import fs from 'node:fs'
import path from 'node:path'
import { loadManifest } from '../src/main/mojang/manifest'
import {
  installVersion,
  isInstalled,
  nativesSubdir,
  resolveLibraries
} from '../src/main/mojang/install'
import { prepareLaunch } from '../src/main/launch'
import { ensurePaths, makePaths } from '../src/main/paths'
import { offlineUuid } from '../src/main/auth/offline'
import type { VersionJson } from '../src/shared/types'

async function main(): Promise<void> {
  const root = process.env.TEST_ROOT || 'D:\\MinecraftLauncher\\data'
  const versionId = process.argv[2] || '26.3'
  const paths = makePaths(root)
  ensurePaths(paths)

  const manifest = await loadManifest(path.join(paths.root, 'version_manifest_v2.json'))
  console.log('Manifest latest:', manifest.latest, '| total:', manifest.versions.length)
  const releases = manifest.versions.filter((v) => v.type === 'release').map((v) => v.id)
  console.log('Releases od 1.21:', releases.filter((id) => /^(26|1\.2[1-9])/.test(id)).join(', '))

  const entry = manifest.versions.find((v) => v.id === versionId)
  if (!entry) throw new Error(`Brak wersji ${versionId} w manifeście`)

  const json = (await (await fetch(entry.url)).json()) as VersionJson
  console.log(`\n== ${json.id} ==`)
  console.log('Java:', json.javaVersion, '| natives subdir:', JSON.stringify(nativesSubdir(json)))
  const libs = resolveLibraries(json)
  console.log(
    'Biblioteki (Windows):',
    libs.length,
    '| z natives:',
    libs.filter((lib) => lib.extract).length,
    '| classpath:',
    libs.filter((lib) => lib.artifact).length
  )
  console.log('Asset index:', json.assetIndex?.id, '| ~', Math.round((json.assetIndex?.totalSize ?? 0) / 1024 / 1024), 'MB')

  if (process.env.SKIP_INSTALL === '1') {
    console.log('\nSKIP_INSTALL=1 — pomijam pobieranie.')
    return
  }

  if (!(await isInstalled(paths, versionId))) {
    console.log('\nInstalacja...')
    const started = Date.now()
    let lastReport = 0
    await installVersion(paths, versionId, entry.url, {
      progress: (progress) => {
        const now = Date.now()
        if (now - lastReport > 3000 || progress.phase === 'done') {
          lastReport = now
          const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0
          console.log(`[${progress.phase}] ${progress.label} — ${pct}%`)
        }
      }
    })
    console.log(`Zainstalowano w ${Math.round((Date.now() - started) / 1000)} s`)
  } else {
    console.log('\nWersja już zainstalowana.')
  }

  const natives = path.join(paths.versions, versionId, 'natives', nativesSubdir(json))
  const nativeFiles = fs.existsSync(natives) ? fs.readdirSync(natives) : []
  console.log('Pliki natives:', nativeFiles.length, nativeFiles.slice(0, 6))

  console.log('\nBudowanie komendy startowej (bez uruchamiania)...')
  const prepared = await prepareLaunch({
    paths,
    settings: { gameRoot: root, memoryMb: 4096, javaPath: '', msClientId: '',
    loader: 'vanilla',
    loaderVersion: '',
    updateUrl: '',
    optimizeJvm: true },
    versionId,
    account: {
      name: 'TestPlayer',
      uuid: offlineUuid('TestPlayer'),
      accessToken: '0',
      type: 'offline'
    },
    onJavaProgress: (progress) => console.log(`[java] ${progress.label}`)
  })

  console.log('Java:', prepared.javaPath)
  console.log('Argów:', prepared.args.length, '| ostrzeżenia:', prepared.warnings)
  console.log('Library path:', prepared.args.find((arg) => arg.startsWith('-Djava.library.path=')))
  console.log('Classpath entries:', prepared.args[prepared.args.indexOf('-cp') + 1]?.split(';').length)
  console.log('Log:', prepared.logFile)
  console.log('\nOK — rdzeń launchera działa.')
}

main().catch((err) => {
  console.error('TEST FAILED:', err)
  process.exit(1)
})
