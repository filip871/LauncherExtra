import type { MsCodeInfo } from '../../shared/types'
import { fetchJson, HttpError, sleep, USER_AGENT } from '../http'

const SCOPE = 'XboxLive.signin offline_access'
const DEVICE_CODE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode'
const TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token'

export class AuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

interface DeviceCodeResponse {
  device_code: string
  user_code: string
  verification_uri: string
  expires_in: number
  interval: number
  message: string
}

interface TokenResponse {
  access_token: string
  refresh_token: string
  expires_in: number
}

interface XblResponse {
  Token: string
  DisplayClaims: { xui: Array<{ uhs: string; xid?: string }> }
}

export interface MinecraftSession {
  accessToken: string
  refreshToken: string
  expiresAt: number
  profile: { id: string; name: string }
  xuid?: string
}

export async function beginDeviceLogin(
  clientId: string
): Promise<MsCodeInfo & { deviceCode: string; interval: number }> {
  const res = await fetchJson<DeviceCodeResponse>(DEVICE_CODE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: clientId, scope: SCOPE }).toString()
  })
  return {
    deviceCode: res.device_code,
    userCode: res.user_code,
    verificationUri: res.verification_uri,
    expiresIn: res.expires_in,
    interval: res.interval
  }
}

export async function waitForDeviceLogin(
  clientId: string,
  deviceCode: string,
  interval: number,
  expiresIn: number,
  signal?: AbortSignal
): Promise<TokenResponse> {
  const deadline = Date.now() + expiresIn * 1000
  let wait = Math.max(interval || 5, 2)

  while (Date.now() < deadline) {
    await sleep(wait * 1000, signal)
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': USER_AGENT
      },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId,
        device_code: deviceCode
      }).toString(),
      signal
    })
    const body = (await res.json()) as Record<string, string>
    if (res.ok) return body as unknown as TokenResponse
    if (body.error === 'authorization_pending') continue
    if (body.error === 'slow_down') {
      wait += 5
      continue
    }
    if (body.error === 'expired_token') throw new AuthError('Kod logowania wygasł — spróbuj ponownie.')
    if (body.error === 'access_denied') throw new AuthError('Logowanie zostało anulowane.')
    throw new AuthError(body.error_description || body.error || 'Nieznany błąd logowania Microsoft.')
  }
  throw new AuthError('Kod logowania wygasł — spróbuj ponownie.')
}

async function xboxLive(msAccessToken: string): Promise<{ token: string; uhs: string; xuid?: string }> {
  const res = await fetchJson<XblResponse>('https://user.auth.xboxlive.com/user/authenticate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: {
        AuthMethod: 'RPS',
        SiteName: 'user.auth.xboxlive.com',
        RpsTicket: `d=${msAccessToken}`
      },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT'
    })
  })
  const xui = res.DisplayClaims.xui[0]
  return { token: res.Token, uhs: xui.uhs, xuid: xui.xid }
}

const XSTS_ERRORS: Record<number, string> = {
  2148916233:
    'To konto Microsoft nie ma konta Xbox. Utwórz je na xbox.com (darmowe), a potem spróbuj ponownie.',
  2148916235: 'Xbox Live nie jest dostępny w Twoim regionie.',
  2148916236: 'To konto wymaga weryfikacji (wiek/region). Zaloguj się na xbox.com.',
  2148916237: 'To konto wymaga weryfikacji (wiek/region). Zaloguj się na xbox.com.',
  2148916238:
    'Konto dziecka — musi zostać dodane do rodziny Microsoft Family, aby korzystać z Minecrafta.'
}

async function xsts(token: string): Promise<{ token: string; uhs: string }> {
  const res = await fetch('https://xsts.auth.xboxlive.com/xsts/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT },
    body: JSON.stringify({
      Properties: { SandboxId: 'RETAIL', UserTokens: [token] },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT'
    })
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { XErr?: number }
    const message = body.XErr ? XSTS_ERRORS[body.XErr] : undefined
    throw new AuthError(message ?? `Błąd autoryzacji Xbox Live (${body.XErr ?? res.status}).`)
  }
  const data = (await res.json()) as XblResponse
  return { token: data.Token, uhs: data.DisplayClaims.xui[0].uhs }
}

async function minecraftLogin(
  xstsToken: string,
  uhs: string
): Promise<{ accessToken: string; expiresIn: number }> {
  const res = await fetchJson<{ access_token: string; expires_in: number }>(
    'https://api.minecraftservices.com/authentication/login_with_xbox',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ identityToken: `XBL3.0 x=${uhs};${xstsToken}` })
    }
  )
  return { accessToken: res.access_token, expiresIn: res.expires_in }
}

async function minecraftProfile(accessToken: string): Promise<{ id: string; name: string }> {
  const res = await fetch('https://api.minecraftservices.com/minecraft/profile', {
    headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': USER_AGENT }
  })
  if (res.status === 404) {
    throw new AuthError('To konto nie posiada licencji Minecraft: Java Edition.')
  }
  if (!res.ok) {
    throw new AuthError(`Nie udało się pobrać profilu Minecraft (HTTP ${res.status}).`)
  }
  const profile = (await res.json()) as { id: string; name: string }
  return { id: profile.id, name: profile.name }
}

export async function completeLogin(msAccessToken: string, refreshToken: string): Promise<MinecraftSession> {
  const xbl = await xboxLive(msAccessToken)
  const xs = await xsts(xbl.token)
  const mc = await minecraftLogin(xs.token, xs.uhs)
  const profile = await minecraftProfile(mc.accessToken)
  return {
    accessToken: mc.accessToken,
    refreshToken,
    expiresAt: Date.now() + Math.max(60, mc.expiresIn - 120) * 1000,
    profile,
    xuid: xbl.xuid
  }
}

export async function refreshLogin(clientId: string, refreshToken: string): Promise<MinecraftSession> {
  let res: Response
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': USER_AGENT
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: refreshToken,
        scope: SCOPE
      }).toString()
    })
  } catch (err) {
    throw new AuthError(`Brak połączenia z Microsoft: ${err instanceof Error ? err.message : err}`)
  }

  const body = (await res.json().catch(() => ({}))) as Record<string, string>
  if (!res.ok) {
    if (body.error === 'invalid_grant') {
      throw new AuthError('Sesja Microsoft wygasła — zaloguj się ponownie.')
    }
    throw new AuthError(body.error_description || 'Nie udało się odświeżyć tokenu Microsoft.')
  }
  return completeLogin(body.access_token, body.refresh_token || refreshToken)
}

export function isAuthError(err: unknown): err is AuthError {
  return err instanceof AuthError || err instanceof HttpError
}
