import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import type { ModLoader, SkinPreset, SkinState } from '../shared/types'
import type { LauncherPaths } from './paths'
import { downloadToFile } from './http'
import { getModVersions } from './mods'
import { MOJANG_SKINS } from './mojangSkinData'

const LIBRARY_VERSION = '1'
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

type Rgba = [number, number, number, number]

function color(hex: string, alpha = 255): Rgba {
  const clean = hex.replace('#', '')
  const value = clean.length === 3 ? clean.split('').map((part) => part + part).join('') : clean
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
    alpha
  ]
}

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c >>> 0
}

function crc32(buffer: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0)
  return Buffer.concat([length, typeBuffer, data, crc])
}

function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

class SkinCanvas {
  private readonly data = Buffer.alloc(64 * 64 * 4)

  set(x: number, y: number, value: Rgba): void {
    if (x < 0 || y < 0 || x >= 64 || y >= 64) return
    const index = (y * 64 + x) * 4
    this.data[index] = value[0]
    this.data[index + 1] = value[1]
    this.data[index + 2] = value[2]
    this.data[index + 3] = value[3]
  }

  rect(x: number, y: number, width: number, height: number, value: Rgba): void {
    for (let py = y; py < y + height; py++) {
      for (let px = x; px < x + width; px++) this.set(px, py, value)
    }
  }

  png(): Buffer {
    return encodePng(64, 64, this.data)
  }
}

interface Palette {
  skin: string
  skinDark: string
  hair: string
  hairDark: string
  shirt: string
  shirtDark: string
  pants: string
  pantsDark: string
  shoes: string
  accent: string
  eye: string
  mouth: string
  sleeve?: string
  sleeveDark?: string
  leg?: string
  legDark?: string
}

type SkinStyle = 'human' | 'creeper' | 'ninja' | 'robot' | 'knight' | 'slime' | 'panda' | 'enderman'

interface PresetSpec {
  id: string
  name: string
  style: SkinStyle
  palette: Palette
  longSleeve?: boolean
}

const PRESETS: PresetSpec[] = [
  {
    id: 'extra',
    name: 'Extra',
    style: 'human',
    longSleeve: true,
    palette: {
      skin: '#d8a07a',
      skinDark: '#b97f5c',
      hair: '#2b2118',
      hairDark: '#1c1510',
      shirt: '#0f8f8a',
      shirtDark: '#0a6b68',
      pants: '#1d2b3a',
      pantsDark: '#141e29',
      shoes: '#0b1118',
      accent: '#5eead4',
      eye: '#0b3b3a',
      mouth: '#8a4f3d'
    }
  },
  {
    id: 'creeper',
    name: 'Creeper',
    style: 'creeper',
    palette: {
      skin: '#5bbf3a',
      skinDark: '#3f9a26',
      hair: '#5bbf3a',
      hairDark: '#3f9a26',
      shirt: '#5bbf3a',
      shirtDark: '#3f9a26',
      pants: '#4aa82f',
      pantsDark: '#337a1f',
      shoes: '#2b6619',
      accent: '#7ddc55',
      eye: '#111111',
      mouth: '#111111'
    }
  },
  {
    id: 'ninja',
    name: 'Ninja',
    style: 'ninja',
    longSleeve: true,
    palette: {
      skin: '#d8a07a',
      skinDark: '#b97f5c',
      hair: '#111318',
      hairDark: '#08090c',
      shirt: '#161a22',
      shirtDark: '#0d1016',
      pants: '#1b2029',
      pantsDark: '#10141b',
      shoes: '#07090c',
      accent: '#e11d48',
      eye: '#e2e8f0',
      mouth: '#7a4433'
    }
  },
  {
    id: 'robot',
    name: 'Robot',
    style: 'robot',
    longSleeve: true,
    palette: {
      skin: '#9aa7b4',
      skinDark: '#6b7785',
      hair: '#9aa7b4',
      hairDark: '#6b7785',
      shirt: '#7d8b99',
      shirtDark: '#5a6673',
      pants: '#3c4652',
      pantsDark: '#2a323b',
      shoes: '#1f252c',
      accent: '#22d3ee',
      eye: '#22d3ee',
      mouth: '#1f252c'
    }
  },
  {
    id: 'knight',
    name: 'Złoty rycerz',
    style: 'knight',
    longSleeve: true,
    palette: {
      skin: '#e8b84a',
      skinDark: '#c08f2a',
      hair: '#e8b84a',
      hairDark: '#c08f2a',
      shirt: '#d9a63a',
      shirtDark: '#a87a20',
      pants: '#b8862a',
      pantsDark: '#8a6218',
      shoes: '#6b4a12',
      accent: '#fff3c4',
      eye: '#3b2a08',
      mouth: '#6b4a12'
    }
  },
  {
    id: 'slime',
    name: 'Slime',
    style: 'slime',
    palette: {
      skin: '#6fcf4a',
      skinDark: '#4fa832',
      hair: '#6fcf4a',
      hairDark: '#4fa832',
      shirt: '#5bbf3a',
      shirtDark: '#3f9a26',
      pants: '#4aa82f',
      pantsDark: '#337a1f',
      shoes: '#2b6619',
      accent: '#a3e87a',
      eye: '#1f4a12',
      mouth: '#1f4a12'
    }
  },
  {
    id: 'panda',
    name: 'Panda',
    style: 'panda',
    longSleeve: true,
    palette: {
      skin: '#f4f4f4',
      skinDark: '#d8d8d8',
      hair: '#111111',
      hairDark: '#000000',
      shirt: '#f4f4f4',
      shirtDark: '#d8d8d8',
      pants: '#111111',
      pantsDark: '#000000',
      shoes: '#000000',
      accent: '#111111',
      eye: '#111111',
      mouth: '#111111',
      sleeve: '#111111',
      sleeveDark: '#000000',
      leg: '#111111',
      legDark: '#000000'
    }
  },
  {
    id: 'enderman',
    name: 'Enderman',
    style: 'enderman',
    longSleeve: true,
    palette: {
      skin: '#0c0c12',
      skinDark: '#07070b',
      hair: '#0c0c12',
      hairDark: '#07070b',
      shirt: '#0c0c12',
      shirtDark: '#07070b',
      pants: '#0c0c12',
      pantsDark: '#07070b',
      shoes: '#050508',
      accent: '#a855f7',
      eye: '#c084fc',
      mouth: '#1a1a22'
    }
  }
]

function drawHead(canvas: SkinCanvas, palette: Palette, hair: boolean): void {
  const skin = color(palette.skin)
  const skinDark = color(palette.skinDark)
  canvas.rect(8, 0, 8, 8, skin)
  canvas.rect(16, 0, 8, 8, skinDark)
  canvas.rect(0, 8, 8, 8, skinDark)
  canvas.rect(8, 8, 8, 8, skin)
  canvas.rect(16, 8, 8, 8, skinDark)
  canvas.rect(24, 8, 8, 8, skinDark)

  if (!hair) return
  const hairColor = color(palette.hair)
  const hairDark = color(palette.hairDark)
  canvas.rect(8, 0, 8, 8, hairColor)
  canvas.rect(0, 8, 8, 8, hairDark)
  canvas.rect(16, 8, 8, 8, hairColor)
  canvas.rect(24, 8, 8, 8, hairDark)
  canvas.rect(8, 8, 8, 3, hairColor)
  canvas.rect(8, 8, 1, 5, hairColor)
  canvas.rect(15, 8, 1, 5, hairColor)
}

function drawBody(canvas: SkinCanvas, palette: Palette, accent: boolean): void {
  const shirt = color(palette.shirt)
  const shirtDark = color(palette.shirtDark)
  canvas.rect(20, 16, 8, 4, shirt)
  canvas.rect(28, 16, 8, 4, shirtDark)
  canvas.rect(16, 20, 4, 12, shirtDark)
  canvas.rect(20, 20, 8, 12, shirt)
  canvas.rect(28, 20, 4, 12, shirtDark)
  canvas.rect(32, 20, 8, 12, shirtDark)
  if (accent) {
    canvas.rect(20, 23, 8, 1, color(palette.accent))
    canvas.rect(23, 24, 1, 6, shirtDark)
  }
}

function drawArm(canvas: SkinCanvas, side: 'right' | 'left', palette: Palette, longSleeve: boolean): void {
  const sleeve = color(palette.sleeve ?? palette.shirt)
  const sleeveDark = color(palette.sleeveDark ?? palette.shirtDark)
  const skin = color(palette.skin)
  const skinDark = color(palette.skinDark)

  const parts =
    side === 'right'
      ? { top: [44, 16], bottom: [48, 16], right: [40, 20], front: [44, 20], left: [48, 20], back: [52, 20] }
      : { top: [36, 48], bottom: [40, 48], right: [32, 52], front: [36, 52], left: [40, 52], back: [44, 52] }

  canvas.rect(parts.top[0], parts.top[1], 4, 4, sleeve)
  canvas.rect(parts.bottom[0], parts.bottom[1], 4, 4, longSleeve ? sleeveDark : skinDark)

  const faces: Array<[number, number, boolean]> = [
    [parts.right[0], parts.right[1], true],
    [parts.front[0], parts.front[1], false],
    [parts.left[0], parts.left[1], true],
    [parts.back[0], parts.back[1], true]
  ]
  for (const [x, y, dark] of faces) {
    canvas.rect(x, y, 4, longSleeve ? 12 : 4, dark ? sleeveDark : sleeve)
    if (!longSleeve) canvas.rect(x, y + 4, 4, 8, dark ? skinDark : skin)
  }
}

function drawLeg(canvas: SkinCanvas, side: 'right' | 'left', palette: Palette): void {
  const pants = color(palette.leg ?? palette.pants)
  const pantsDark = color(palette.legDark ?? palette.pantsDark)
  const shoes = color(palette.shoes)

  const parts =
    side === 'right'
      ? { top: [4, 16], bottom: [8, 16], right: [0, 20], front: [4, 20], left: [8, 20], back: [12, 20] }
      : { top: [20, 48], bottom: [24, 48], right: [16, 52], front: [20, 52], left: [24, 52], back: [28, 52] }

  canvas.rect(parts.top[0], parts.top[1], 4, 4, pants)
  canvas.rect(parts.bottom[0], parts.bottom[1], 4, 4, shoes)

  const faces: Array<[number, number, boolean]> = [
    [parts.right[0], parts.right[1], true],
    [parts.front[0], parts.front[1], false],
    [parts.left[0], parts.left[1], true],
    [parts.back[0], parts.back[1], true]
  ]
  for (const [x, y, dark] of faces) {
    canvas.rect(x, y, 4, 8, dark ? pantsDark : pants)
    canvas.rect(x, y + 8, 4, 4, shoes)
  }
}

function drawBase(canvas: SkinCanvas, spec: PresetSpec): void {
  const palette = spec.palette
  const hair = !['creeper', 'slime', 'robot', 'enderman'].includes(spec.style)
  const accent = !['creeper', 'slime', 'enderman', 'panda'].includes(spec.style)
  drawHead(canvas, palette, hair)
  drawBody(canvas, palette, accent)
  drawArm(canvas, 'right', palette, Boolean(spec.longSleeve))
  drawArm(canvas, 'left', palette, Boolean(spec.longSleeve))
  drawLeg(canvas, 'right', palette)
  drawLeg(canvas, 'left', palette)
}

function drawDetails(canvas: SkinCanvas, spec: PresetSpec): void {
  const palette = spec.palette
  switch (spec.style) {
    case 'human': {
      canvas.rect(9, 12, 1, 1, color(palette.eye))
      canvas.rect(13, 12, 1, 1, color(palette.eye))
      canvas.rect(11, 14, 2, 1, color(palette.mouth))
      break
    }
    case 'creeper': {
      const black = color('#111111')
      canvas.rect(9, 10, 2, 2, black)
      canvas.rect(13, 10, 2, 2, black)
      canvas.rect(10, 13, 4, 2, black)
      canvas.rect(10, 15, 1, 1, black)
      canvas.rect(13, 15, 1, 1, black)
      break
    }
    case 'ninja': {
      const black = color('#08090c')
      const red = color(palette.accent)
      const eye = color(palette.eye)
      canvas.rect(8, 11, 8, 1, red)
      canvas.rect(8, 13, 8, 3, black)
      canvas.rect(9, 12, 1, 1, eye)
      canvas.rect(13, 12, 1, 1, eye)
      canvas.rect(20, 25, 8, 1, red)
      canvas.rect(20, 20, 8, 1, red)
      break
    }
    case 'robot': {
      const dark = color('#111820')
      const cyan = color(palette.accent)
      canvas.rect(8, 10, 8, 4, dark)
      canvas.rect(9, 11, 6, 1, cyan)
      canvas.rect(10, 15, 4, 1, dark)
      canvas.rect(23, 23, 2, 2, cyan)
      canvas.rect(22, 26, 4, 1, dark)
      break
    }
    case 'knight': {
      const gold = color(palette.hair)
      const goldDark = color(palette.hairDark)
      const skin = color(palette.skin)
      canvas.rect(8, 0, 8, 8, gold)
      canvas.rect(0, 8, 8, 8, goldDark)
      canvas.rect(16, 8, 8, 8, gold)
      canvas.rect(24, 8, 8, 8, goldDark)
      canvas.rect(8, 8, 8, 2, gold)
      canvas.rect(8, 8, 1, 8, gold)
      canvas.rect(15, 8, 1, 8, gold)
      canvas.rect(9, 10, 6, 6, skin)
      canvas.rect(8, 9, 8, 1, goldDark)
      canvas.rect(9, 12, 1, 1, color(palette.eye))
      canvas.rect(13, 12, 1, 1, color(palette.eye))
      canvas.rect(11, 14, 2, 1, color(palette.mouth))
      break
    }
    case 'slime': {
      const dark = color(palette.eye)
      canvas.rect(9, 12, 2, 2, dark)
      canvas.rect(13, 12, 2, 2, dark)
      canvas.rect(10, 15, 4, 1, dark)
      canvas.rect(22, 21, 2, 2, color(palette.accent))
      canvas.rect(26, 27, 2, 1, color(palette.accent))
      break
    }
    case 'panda': {
      const black = color('#111111')
      const white = color('#ffffff')
      canvas.rect(8, 0, 3, 3, black)
      canvas.rect(13, 0, 3, 3, black)
      canvas.rect(0, 8, 3, 3, black)
      canvas.rect(16, 8, 3, 3, black)
      canvas.rect(8, 11, 3, 3, black)
      canvas.rect(13, 11, 3, 3, black)
      canvas.rect(9, 12, 1, 1, white)
      canvas.rect(14, 12, 1, 1, white)
      canvas.rect(11, 14, 2, 1, black)
      canvas.rect(11, 15, 1, 1, black)
      canvas.rect(20, 22, 8, 2, black)
      break
    }
    case 'enderman': {
      const purple = color(palette.eye)
      canvas.rect(9, 12, 2, 2, purple)
      canvas.rect(13, 12, 2, 2, purple)
      break
    }
  }
}

function libraryDir(paths: LauncherPaths): string {
  return path.join(paths.skins, 'library')
}

function customDir(paths: LauncherPaths): string {
  return path.join(paths.skins, 'custom')
}

function selectionFile(paths: LauncherPaths): string {
  return path.join(paths.skins, 'selected.json')
}

function accountKey(accountId: string): string {
  return accountId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default'
}

function customSkinFile(paths: LauncherPaths, accountId: string): string {
  return path.join(customDir(paths), `${accountKey(accountId)}.png`)
}

async function exists(file: string): Promise<boolean> {
  try {
    await fsp.access(file)
    return true
  } catch {
    return false
  }
}

async function ensureLibrary(paths: LauncherPaths): Promise<void> {
  const dir = libraryDir(paths)
  await fsp.mkdir(dir, { recursive: true })
  const versionFile = path.join(dir, '.version')
  let regenerate = true
  try {
    regenerate = (await fsp.readFile(versionFile, 'utf8')).trim() !== LIBRARY_VERSION
  } catch {
    regenerate = true
  }
  if (!regenerate) return

  for (const spec of PRESETS) {
    const canvas = new SkinCanvas()
    drawBase(canvas, spec)
    drawDetails(canvas, spec)
    await fsp.writeFile(path.join(dir, `${spec.id}.png`), canvas.png())
  }
  await fsp.writeFile(versionFile, LIBRARY_VERSION, 'utf8')
}

async function dataUrl(file: string): Promise<string> {
  const buffer = await fsp.readFile(file)
  return `data:image/png;base64,${buffer.toString('base64')}`
}

async function readSelection(paths: LauncherPaths): Promise<Record<string, string>> {
  try {
    const raw = JSON.parse(await fsp.readFile(selectionFile(paths), 'utf8')) as Record<string, string>
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

async function writeSelection(paths: LauncherPaths, selection: Record<string, string>): Promise<void> {
  await fsp.mkdir(paths.skins, { recursive: true })
  const file = selectionFile(paths)
  const tmp = `${file}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(selection, null, 2), 'utf8')
  await fsp.rename(tmp, file)
}

export async function getSkinState(paths: LauncherPaths, accountId: string): Promise<SkinState> {
  await ensureLibrary(paths)
  const presets: SkinPreset[] = []
  for (const spec of PRESETS) {
    const file = path.join(libraryDir(paths), `${spec.id}.png`)
    if (!(await exists(file))) continue
    presets.push({
      id: spec.id,
      name: spec.name,
      dataUrl: await dataUrl(file),
      model: 'classic',
      source: 'local'
    })
  }
  for (const skin of MOJANG_SKINS) {
    presets.push({
      id: skin.id,
      name: skin.name,
      dataUrl: skin.dataUrl,
      model: skin.model,
      source: 'mojang'
    })
  }

  let custom: SkinPreset | null = null
  const customFile = customSkinFile(paths, accountId)
  if (accountId && (await exists(customFile))) {
    custom = {
      id: 'custom',
      name: 'Własny skin',
      dataUrl: await dataUrl(customFile),
      model: 'classic',
      custom: true
    }
  }

  const selection = await readSelection(paths)
  const selectedId = accountId ? selection[accountId] : undefined
  let selected: SkinPreset | null = null
  if (selectedId === 'custom') selected = custom
  else if (selectedId?.startsWith('preset:')) {
    selected = presets.find((preset) => preset.id === selectedId.slice(7)) ?? null
  }

  return { presets, selected, custom }
}

export async function selectSkin(
  paths: LauncherPaths,
  accountId: string,
  skinId: string
): Promise<SkinState> {
  if (!accountId) throw new Error('Najpierw wybierz konto.')
  if (skinId === 'custom') {
    if (!(await exists(customSkinFile(paths, accountId)))) throw new Error('Nie wgrano jeszcze własnego skina.')
  } else if (
    !PRESETS.some((preset) => preset.id === skinId) &&
    !MOJANG_SKINS.some((skin) => skin.id === skinId)
  ) {
    throw new Error('Nie znaleziono wybranego skina.')
  }

  const selection = await readSelection(paths)
  selection[accountId] = skinId === 'custom' ? 'custom' : `preset:${skinId}`
  await writeSelection(paths, selection)
  return getSkinState(paths, accountId)
}

export async function importCustomSkin(
  paths: LauncherPaths,
  accountId: string,
  sourceFile: string
): Promise<SkinState> {
  if (!accountId) throw new Error('Najpierw wybierz konto.')
  const buffer = await fsp.readFile(sourceFile)
  if (buffer.length > 5 * 1024 * 1024) throw new Error('Plik skina jest zbyt duży (maks. 5 MB).')
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('To nie jest poprawny plik PNG.')
  }
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') {
    throw new Error('Nieprawidłowy nagłówek PNG.')
  }
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (width !== 64 || height !== 64) {
    throw new Error(`Skin musi mieć 64×64 px (wybrano ${width}×${height}).`)
  }

  await fsp.mkdir(customDir(paths), { recursive: true })
  await fsp.writeFile(customSkinFile(paths, accountId), buffer)
  return selectSkin(paths, accountId, 'custom')
}

export async function clearSkin(paths: LauncherPaths, accountId: string): Promise<SkinState> {
  if (!accountId) throw new Error('Najpierw wybierz konto.')
  const selection = await readSelection(paths)
  delete selection[accountId]
  await writeSelection(paths, selection)
  return getSkinState(paths, accountId)
}

async function mojangSkinFile(paths: LauncherPaths, skinId: string): Promise<string | null> {
  const skin = MOJANG_SKINS.find((item) => item.id === skinId)
  if (!skin) return null
  const dir = path.join(paths.skins, 'mojang')
  await fsp.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${skinId}.png`)
  if (!(await exists(file))) {
    const base64 = skin.dataUrl.replace(/^data:image\/png;base64,/, '')
    await fsp.writeFile(file, Buffer.from(base64, 'base64'))
  }
  return file
}

export async function getSelectedSkinFile(paths: LauncherPaths, accountId: string): Promise<string | null> {
  if (!accountId) return null
  const selection = await readSelection(paths)
  const selected = selection[accountId]
  if (selected === 'custom') {
    const file = customSkinFile(paths, accountId)
    return (await exists(file)) ? file : null
  }
  if (selected?.startsWith('preset:')) {
    const id = selected.slice(7)
    const mojangFile = await mojangSkinFile(paths, id)
    if (mojangFile) return mojangFile
    const file = path.join(libraryDir(paths), `${id}.png`)
    return (await exists(file)) ? file : null
  }
  return null
}

async function ensureCslMod(
  paths: LauncherPaths,
  versionId: string,
  loader: ModLoader,
  log?: (line: string) => void
): Promise<void> {
  const modsDir = path.join(paths.instances, versionId, 'mods')
  await fsp.mkdir(modsDir, { recursive: true })
  const entries = await fsp.readdir(modsDir)
  const disabled = entries.find((name) => /^CustomSkinLoader.*\.jar\.disabled$/i.test(name))
  if (disabled) {
    await fsp.rename(path.join(modsDir, disabled), path.join(modsDir, disabled.replace(/\.disabled$/i, '')))
    return
  }
  if (entries.some((name) => /^CustomSkinLoader.*\.jar$/i.test(name))) return

  log?.('Instalowanie CustomSkinLoader (skiny lokalne)…')
  let versions = await getModVersions('customskinloader', versionId, loader)
  if (versions.length === 0 && loader === 'quilt') {
    versions = await getModVersions('customskinloader', versionId, 'fabric')
  }
  const version = versions[0]
  if (!version) throw new Error('Nie znaleziono CustomSkinLoader dla tej wersji gry/silnika.')
  const file = version.files.find((item) => item.primary) ?? version.files[0]
  if (!file) throw new Error('CustomSkinLoader nie ma pliku do pobrania.')
  const destination = path.join(modsDir, file.filename)
  await downloadToFile(file.url, destination, { size: file.size })
  log?.(`Zainstalowano ${file.filename}`)
}

async function writeCslConfig(cslDir: string): Promise<void> {
  const config = {
    version: '15.1',
    buildNumber: 0,
    loadlist: [
      {
        name: 'LocalSkin',
        type: 'Legacy',
        checkPNG: true,
        skin: 'LocalSkin/skins/{USERNAME}.png',
        model: 'auto',
        cape: 'LocalSkin/capes/{USERNAME}.png',
        elytra: 'LocalSkin/elytras/{USERNAME}.png'
      },
      {
        name: 'Mojang',
        type: 'MojangAPI'
      }
    ],
    enableTransparentSkin: true,
    forceLoadAllTextures: false,
    enableCape: true,
    threadPoolSize: 8,
    enableLogStdOut: false,
    cacheExpiry: 30,
    forceUpdateSkull: false,
    enableLocalProfileCache: false,
    enableCacheAutoClean: false,
    forceDisableCache: false
  }
  await fsp.mkdir(cslDir, { recursive: true })
  await fsp.writeFile(path.join(cslDir, 'CustomSkinLoader.json'), JSON.stringify(config, null, 2), 'utf8')
}

export interface ApplySkinOptions {
  paths: LauncherPaths
  versionId: string
  accountId: string
  username: string
  loader: ModLoader
  log?: (line: string) => void
}

export async function applySkinToInstance(options: ApplySkinOptions): Promise<string> {
  const { paths, versionId, accountId, username, loader, log } = options
  if (loader !== 'fabric' && loader !== 'quilt') {
    throw new Error('Skiny lokalne wymagają silnika Fabric lub Quilt.')
  }

  const cslDir = path.join(paths.instances, versionId, 'CustomSkinLoader')
  const localSkinDir = path.join(cslDir, 'LocalSkin', 'skins')
  const localSkinFile = path.join(localSkinDir, `${username}.png`)
  const selected = await getSelectedSkinFile(paths, accountId)

  if (!selected) {
    await fsp.rm(localSkinFile, { force: true }).catch(() => {})
    return 'Usunięto lokalny skin z tej instancji.'
  }

  await ensureCslMod(paths, versionId, loader, log)
  await fsp.mkdir(localSkinDir, { recursive: true })
  await fsp.mkdir(path.join(cslDir, 'LocalSkin', 'capes'), { recursive: true })
  await fsp.mkdir(path.join(cslDir, 'LocalSkin', 'elytras'), { recursive: true })
  await writeCslConfig(cslDir)
  await fsp.copyFile(selected, localSkinFile)
  return `Skin "${path.basename(selected)}" został zastosowany w instancji ${versionId}.`
}

export async function ensureSkinForLaunch(options: ApplySkinOptions): Promise<boolean> {
  if (options.loader !== 'fabric' && options.loader !== 'quilt') return false
  const selected = await getSelectedSkinFile(options.paths, options.accountId)
  if (!selected) {
    const stale = path.join(
      options.paths.instances,
      options.versionId,
      'CustomSkinLoader',
      'LocalSkin',
      'skins',
      `${options.username}.png`
    )
    await fsp.rm(stale, { force: true }).catch(() => {})
    return false
  }
  await applySkinToInstance(options)
  return true
}
