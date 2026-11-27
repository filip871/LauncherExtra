import net from 'node:net'
import { resolveSrv } from 'node:dns/promises'
import type { ServerStatus } from '../shared/types'

const DEFAULT_PORT = 25565
const MAX_RESPONSE = 2 * 1024 * 1024

function writeVarInt(value: number): Buffer {
  const bytes: number[] = []
  let v = value >>> 0
  do {
    let byte = v & 0x7f
    v >>>= 7
    if (v !== 0) byte |= 0x80
    bytes.push(byte)
  } while (v !== 0)
  return Buffer.from(bytes)
}

function readVarInt(buffer: Buffer, offset: number): { value: number; length: number } {
  let value = 0
  let length = 0
  let byte = 0
  do {
    if (offset + length >= buffer.length) throw new Error('Niepełny VarInt.')
    byte = buffer[offset + length]
    value |= (byte & 0x7f) << (7 * length)
    length++
    if (length > 5) throw new Error('VarInt jest zbyt duży.')
  } while ((byte & 0x80) !== 0)
  return { value, length }
}

function writeString(value: string): Buffer {
  const data = Buffer.from(value, 'utf8')
  return Buffer.concat([writeVarInt(data.length), data])
}

function handshakePacket(host: string, port: number): Buffer {
  const portBuffer = Buffer.alloc(2)
  portBuffer.writeUInt16BE(port, 0)
  const body = Buffer.concat([
    writeVarInt(0x00),
    writeVarInt(47),
    writeString(host),
    portBuffer,
    writeVarInt(1)
  ])
  return Buffer.concat([writeVarInt(body.length), body])
}

function chatText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(chatText).join('')
  if (!value || typeof value !== 'object') return ''
  const node = value as Record<string, unknown>
  let text = ''
  if (typeof node.text === 'string') text += node.text
  if (typeof node.translate === 'string') text += node.translate
  if (Array.isArray(node.extra)) text += node.extra.map(chatText).join('')
  return text
}

function flattenMotd(value: unknown): string {
  return chatText(value)
    .replace(/§[0-9a-fk-or]/gi, '')
    .replace(/\r/g, '')
    .trim()
}

async function resolveAddress(host: string, port?: number): Promise<{ host: string; port: number }> {
  if (port) return { host, port }
  try {
    const records = await resolveSrv(`_minecraft._tcp.${host}`)
    if (records.length > 0) {
      const record = [...records].sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0]
      return { host: record.name, port: record.port }
    }
  } catch {
    // Brak rekordu SRV — używamy domyślnego portu.
  }
  return { host, port: DEFAULT_PORT }
}

interface RawStatus {
  version?: { name?: string; protocol?: number }
  players?: {
    online?: number
    max?: number
    sample?: Array<{ name?: string; id?: string }>
  }
  description?: unknown
  favicon?: string
}

export async function getServerStatus(rawHost: string, rawPort?: number): Promise<ServerStatus> {
  const host = String(rawHost || 'mc.extralandia.pl').trim()
  const requestedPort = rawPort && Number.isFinite(rawPort) ? Number(rawPort) : undefined
  const started = Date.now()

  let target: { host: string; port: number }
  try {
    target = await resolveAddress(host, requestedPort)
  } catch {
    target = { host, port: requestedPort ?? DEFAULT_PORT }
  }

  return new Promise((resolve) => {
    let settled = false
    let timer: NodeJS.Timeout | null = null
    let buffer = Buffer.alloc(0)

    const socket = net.createConnection({ host: target.host, port: target.port })

    const finish = (status: ServerStatus): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      socket.destroy()
      resolve(status)
    }

    timer = setTimeout(() => {
      finish({
        online: false,
        host: target.host,
        port: target.port,
        error: 'Przekroczono czas oczekiwania na odpowiedź serwera.'
      })
    }, 6000)

    socket.on('connect', () => {
      socket.write(Buffer.concat([handshakePacket(target.host, target.port), Buffer.from([0x01, 0x00])]))
    })

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      if (buffer.length > MAX_RESPONSE) {
        finish({ online: false, host: target.host, port: target.port, error: 'Odpowiedź serwera jest zbyt duża.' })
        return
      }

      try {
        const frame = readVarInt(buffer, 0)
        if (buffer.length < frame.length + frame.value) return

        const packet = buffer.subarray(frame.length, frame.length + frame.value)
        const packetId = readVarInt(packet, 0)
        if (packetId.value !== 0x00) return

        const jsonLength = readVarInt(packet, packetId.length)
        const jsonStart = packetId.length + jsonLength.length
        const json = packet.subarray(jsonStart, jsonStart + jsonLength.value).toString('utf8')
        const data = JSON.parse(json) as RawStatus

        finish({
          online: true,
          host: target.host,
          port: target.port,
          version: data.version?.name,
          protocol: data.version?.protocol,
          players: data.players
            ? {
                online: Number(data.players.online ?? 0),
                max: Number(data.players.max ?? 0),
                sample: Array.isArray(data.players.sample)
                  ? data.players.sample
                      .filter((item) => item && typeof item.name === 'string')
                      .map((item) => ({ name: item.name as string, id: String(item.id ?? '') }))
                  : undefined
              }
            : undefined,
          motd: flattenMotd(data.description) || 'Serwer online',
          favicon: typeof data.favicon === 'string' ? data.favicon : undefined,
          ping: Date.now() - started
        })
      } catch {
        // Czekamy na kolejny fragment odpowiedzi.
      }
    })

    socket.on('error', (err) => {
      finish({ online: false, host: target.host, port: target.port, error: err.message })
    })

    socket.on('close', () => {
      finish({ online: false, host: target.host, port: target.port, error: 'Serwer zamknął połączenie.' })
    })
  })
}
