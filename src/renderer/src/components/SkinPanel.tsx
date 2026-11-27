import { useCallback, useEffect, useState } from 'react'
import type { ModLoader, SkinState } from '@shared/types'
import { Icon } from './Icon'

const errorText = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '')
}

interface Props {
  versionId: string
  loader: ModLoader
  accountId: string | null
  username: string | null
}

interface SkinPart {
  x: number
  y: number
  w: number
  h: number
  left: number
  top: number
}

// Widok z przodu: głowa, tułów, ramiona i nogi (układ skinów 64×64).
const PARTS: SkinPart[] = [
  { x: 20, y: 20, w: 8, h: 12, left: 4, top: 8 },
  { x: 44, y: 20, w: 4, h: 12, left: 0, top: 8 },
  { x: 36, y: 52, w: 4, h: 12, left: 12, top: 8 },
  { x: 4, y: 20, w: 4, h: 12, left: 4, top: 20 },
  { x: 20, y: 52, w: 4, h: 12, left: 8, top: 20 },
  { x: 8, y: 8, w: 8, h: 8, left: 4, top: 0 }
]

function SkinFigure({ src, unit }: { src: string; unit: number }): JSX.Element {
  return (
    <div className="skin-figure" style={{ width: 16 * unit, height: 32 * unit }}>
      {PARTS.map((part, index) => (
        <span
          key={index}
          className="skin-part"
          style={{
            left: part.left * unit,
            top: part.top * unit,
            width: part.w * unit,
            height: part.h * unit,
            backgroundImage: `url("${src}")`,
            backgroundSize: `${64 * unit}px ${64 * unit}px`,
            backgroundPosition: `${-part.x * unit}px ${-part.y * unit}px`
          }}
        />
      ))}
    </div>
  )
}

export function SkinPanel({ versionId, loader, accountId, username }: Props): JSX.Element {
  const [state, setState] = useState<SkinState | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setState(await window.api.getSkins(accountId ?? ''))
      setError(null)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [accountId])

  useEffect(() => {
    setMessage(null)
    void load()
  }, [load])

  const select = async (skinId: string): Promise<void> => {
    if (!accountId || busy) return
    setBusy(`select:${skinId}`)
    setError(null)
    setMessage(null)
    try {
      setState(await window.api.selectSkin(accountId, skinId))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const upload = async (): Promise<void> => {
    if (!accountId || busy) return
    setBusy('upload')
    setError(null)
    setMessage(null)
    try {
      const next = await window.api.uploadSkin(accountId)
      if (next) setState(next)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const clear = async (): Promise<void> => {
    if (!accountId || busy) return
    setBusy('clear')
    setError(null)
    setMessage(null)
    try {
      setState(await window.api.clearSkin(accountId))
      setMessage('Przywrócono domyślny skin konta.')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const apply = async (): Promise<void> => {
    if (!accountId || busy) return
    setBusy('apply')
    setError(null)
    setMessage(null)
    try {
      setMessage(await window.api.applySkin(versionId, accountId, loader))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const selected = state?.selected ?? null
  const presets = state?.presets ?? []
  const custom = state?.custom ?? null
  const localPresets = presets.filter((preset) => preset.source !== 'mojang')
  const mojangPresets = presets.filter((preset) => preset.source === 'mojang')
  const modded = loader === 'fabric' || loader === 'quilt'
  const canPick = Boolean(accountId)
  const canApply = Boolean(accountId && selected && modded)

  return (
    <section className="skin-panel">
      <div className="skin-layout">
        <aside className="panel skin-preview-card">
          <h3>Podgląd postaci</h3>
          <div className="skin-preview">
            {selected ? (
              <SkinFigure src={selected.dataUrl} unit={7} />
            ) : (
              <div className="skin-preview-empty">
                <span>?</span>
                <small>{loading ? 'Ładowanie…' : 'Nie wybrano skina'}</small>
              </div>
            )}
          </div>

          <div className="skin-preview-meta">
            <strong>{selected?.name ?? 'Brak skina'}</strong>
            <small>{username ? `Konto: ${username}` : 'Brak wybranego konta'}</small>
          </div>

          <div className="skin-actions">
            <button
              className="btn"
              disabled={!canApply || Boolean(busy)}
              onClick={() => void apply()}
              title={!modded ? 'Zmiana skina w grze wymaga Fabric lub Quilt' : undefined}
            >
              {busy === 'apply' ? <span className="spinner" /> : <Icon name="check" size={16} />}
              Zastosuj w instancji
            </button>
            <button
              className="btn ghost small"
              disabled={!canPick || !selected || Boolean(busy)}
              onClick={() => void clear()}
            >
              <Icon name="trash" size={15} /> Przywróć domyślny
            </button>
          </div>

          {!modded && (
            <p className="skin-note warn">
              Skin w grze działa tylko na Fabric lub Quilt. Wybierz silnik w zakładce „Gra”.
            </p>
          )}
          {!accountId && <p className="skin-note warn">Dodaj konto, aby wybrać skin.</p>}
          {message && <p className="skin-msg">{message}</p>}
          {error && <p className="skin-msg error">{error}</p>}
        </aside>

        <div className="panel skin-library">
          <div className="skin-library-head">
            <div>
              <h3>Biblioteka skinów</h3>
              <p className="skin-note">
                Wybierz skin i uruchom grę z Fabric/Quilt — launcher sam zainstaluje CustomSkinLoader
                i podmieni teksturę Twojej postaci.
              </p>
            </div>
            <button
              className="btn ghost small"
              disabled={!canPick || Boolean(busy)}
              onClick={() => void upload()}
            >
              {busy === 'upload' ? <span className="spinner dark" /> : <Icon name="download" size={15} />}
              Wgraj własny PNG
            </button>
          </div>

          {loading && !state ? (
            <p className="skin-note">Ładowanie biblioteki skinów…</p>
          ) : (
            <>
              {(custom || localPresets.length > 0) && (
                <div className="skin-section">
                  <div className="skin-section-title">Gotowe skiny ExtraLauncher</div>
                  <div className="skin-grid">
                    {custom && (
                      <button
                        className={`skin-card ${selected?.id === 'custom' ? 'selected' : ''}`}
                        disabled={!canPick || Boolean(busy)}
                        onClick={() => void select('custom')}
                      >
                        <SkinFigure src={custom.dataUrl} unit={3} />
                        <strong>Własny</strong>
                        <span className="skin-tag">Twój plik</span>
                      </button>
                    )}
                    {localPresets.map((preset) => (
                      <button
                        key={preset.id}
                        className={`skin-card ${selected?.id === preset.id ? 'selected' : ''}`}
                        disabled={!canPick || Boolean(busy)}
                        onClick={() => void select(preset.id)}
                      >
                        <SkinFigure src={preset.dataUrl} unit={3} />
                        <strong>{preset.name}</strong>
                        <span className="skin-tag">Gotowy</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {mojangPresets.length > 0 && (
                <div className="skin-section">
                  <div className="skin-section-title">Oficjalne skiny Mojang</div>
                  <div className="skin-grid">
                    {mojangPresets.map((preset) => (
                      <button
                        key={preset.id}
                        className={`skin-card ${selected?.id === preset.id ? 'selected' : ''}`}
                        disabled={!canPick || Boolean(busy)}
                        onClick={() => void select(preset.id)}
                      >
                        <SkinFigure src={preset.dataUrl} unit={3} />
                        <strong>{preset.name}</strong>
                        <span className="skin-tag mojang">Mojang</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <p className="skin-note">
            Wymagany format własnego skina: PNG 64×64 px (układ klasyczny lub slim). Skin jest przypisany
            do konta i automatycznie aplikowany przy każdym starcie modowanej instancji.
          </p>
        </div>
      </div>
    </section>
  )
}
