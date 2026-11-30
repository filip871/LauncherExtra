import { useCallback, useEffect, useState } from 'react'
import type { EngineInfo } from '@shared/types'
import { Icon } from './Icon'

const errorText = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '')
}

export function EnginePanel(): JSX.Element {
  const [info, setInfo] = useState<EngineInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setInfo(await window.api.getEngineInfo())
    } catch (err) {
      setError(errorText(err))
    }
  }, [])

  useEffect(() => {
    void refresh()
    return window.api.onEngineState((next) => {
      setInfo(next)
      setBusy(false)
    })
  }, [refresh])

  const launch = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setInfo(await window.api.launchEngine())
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const stop = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      setInfo(await window.api.killEngine())
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const running = Boolean(info?.running)

  return (
    <section className="panel engine-panel">
      <div className="engine-head">
        <div className="engine-logo">
          <Icon name="cpu" size={30} />
        </div>
        <div className="engine-title">
          <span className="engine-kicker">Nowość · silnik eksperymentalny</span>
          <h2>
            ExtraEngine <span>v{info?.version ?? '0.1.0'}</span>
          </h2>
          <p>
            Własny silnik 3D pisany w Rust z rendererem wgpu. Ma zapis świata (seed),
            streaming chunków, dzień/noc, hotbar, więcej bloków i fizykę gracza.
            Działa lokalnie, bez Javy — nadal rozwijany w stronę pełnego Minecrafta.
          </p>
        </div>
        <span className={`engine-status ${running ? 'live' : info?.available ? 'ready' : 'off'}`}>
          <span className="dot" />
          {running ? 'Silnik działa' : info?.available ? 'Gotowy do startu' : 'Brak builda'}
        </span>
      </div>

      <div className="engine-stats">
        <div className="engine-stat">
          <strong>wgpu</strong>
          <span>DirectX 12 / Vulkan</span>
        </div>
        <div className="engine-stat">
          <strong>Zapis</strong>
          <span>świat + seed + chunki</span>
        </div>
        <div className="engine-stat">
          <strong>Dzień/Noc</strong>
          <span>cykl czasu i oświetlenie</span>
        </div>
        <div className="engine-stat">
          <strong>Rust</strong>
          <span>bez Javy i bez przeglądarki</span>
        </div>
      </div>

      <div className="engine-actions">
        <button className="btn" disabled={busy || running || !info?.available} onClick={() => void launch()}>
          {busy ? <span className="spinner" /> : <Icon name={running ? 'stop' : 'play'} size={17} />}
          {running ? 'Silnik uruchomiony' : 'Uruchom ExtraEngine'}
        </button>
        {running && (
          <button className="btn ghost" disabled={busy} onClick={() => void stop()}>
            <Icon name="stop" size={15} /> Zamknij silnik
          </button>
        )}
        <button className="btn ghost small" onClick={() => void refresh()} title="Odśwież status silnika">
          <Icon name="refresh" size={15} /> Odśwież
        </button>
      </div>

      {!info?.available && (
        <div className="engine-build">
          <strong>Silnik nie jest jeszcze zbudowany.</strong>
          <span>Zbuduj go raz, a launcher będzie go uruchamiał jednym kliknięciem:</span>
          <code>cd engines\extra-engine{'\n'}cargo build --release</code>
        </div>
      )}

      {info?.path && <p className="engine-path">Plik silnika: <code>{info.path}</code></p>}
      {error && <div className="inline-error">{error}</div>}

      <div className="engine-grid">
        <div className="engine-card">
          <h4>Sterowanie</h4>
          <ul>
            <li><strong>WASD</strong> — ruch</li>
            <li><strong>Spacja</strong> — skok</li>
            <li><strong>Shift / Ctrl</strong> — skradanie / sprint</li>
            <li><strong>Mysz</strong> — rozglądanie</li>
            <li><strong>LPM / PPM</strong> — niszczenie / stawianie</li>
            <li><strong>1–9</strong> — wybór bloku</li>
            <li><strong>F11</strong> — pełny ekran, <strong>Esc</strong> — kursor</li>
          </ul>
        </div>
        <div className="engine-card">
          <h4>Co już działa</h4>
          <ul>
            <li>proceduralny teren, drzewa, rudy, woda, śnieg,</li>
            <li>zapis/odczyt świata, seed, streaming chunków,</li>
            <li>dzień/noc, hotbar, niszczenie i stawianie bloków,</li>
            <li>fizyka: grawitacja, kolizje, skok, sprint, skradanie,</li>
            <li>oświetlenie kierunkowe, mgła i niebo.</li>
          </ul>
        </div>
        <div className="engine-card">
          <h4>Następne kroki</h4>
          <ul>
            <li>zapis i wczytywanie świata,</li>
            <li>protokół Minecraft Java i multiplayer,</li>
            <li>więcej bloków, biomów i craftingu,</li>
            <li>dźwięk i interfejs w grze.</li>
          </ul>
        </div>
      </div>
    </section>
  )
}
