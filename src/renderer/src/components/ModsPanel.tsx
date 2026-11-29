import { useEffect, useState } from 'react'
import type { InstalledMod, ModLoader, ModProject } from '@shared/types'
import { Icon } from './Icon'

const fmtDownloads = (n: number): string => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

const LOADER_LABELS: Record<ModLoader, string> = {
  vanilla: 'Vanilla',
  fabric: 'Fabric',
  quilt: 'Quilt',
  forge: 'Forge',
  neoforge: 'NeoForge'
}

interface Props {
  versionId: string
  loader: ModLoader
}

export function ModsPanel({ versionId, loader }: Props): JSX.Element {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [hits, setHits] = useState<ModProject[]>([])
  const [total, setTotal] = useState(0)
  const [installed, setInstalled] = useState<InstalledMod[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tab, setTab] = useState<'browse' | 'installed'>('browse')
  const [perfBusy, setPerfBusy] = useState(false)
  const [perfMsg, setPerfMsg] = useState<string | null>(null)

  const refreshInstalled = async (): Promise<void> => {
    try { setInstalled(await window.api.listInstalledMods(versionId)) } catch { /* ignore */ }
  }

  useEffect(() => { void refreshInstalled() }, [versionId])

  const doSearch = async (q?: string): Promise<void> => {
    setSearching(true)
    setErr(null)
    try {
      const res = await window.api.searchMods(q ?? query, versionId, loader, 0)
      setHits(res.hits)
      setTotal(res.total)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setSearching(false)
    }
  }

  useEffect(() => { void doSearch('') }, [versionId, loader])

  const install = async (project: ModProject): Promise<void> => {
    setBusy(project.id)
    setErr(null)
    try {
      await window.api.installMod(versionId, project.id, versionId, loader)
      await refreshInstalled()
      setTab('installed')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const toggle = async (mod: InstalledMod): Promise<void> => {
    try {
      await window.api.toggleMod(versionId, mod.fileName, !mod.enabled)
      await refreshInstalled()
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }

  const remove = async (mod: InstalledMod): Promise<void> => {
    if (!window.confirm(`Usunąć mod "${mod.fileName}"?`)) return
    try { await window.api.removeMod(versionId, mod.fileName); await refreshInstalled() }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
  }

  const installPerf = async (): Promise<void> => {
    setPerfBusy(true)
    setErr(null)
    setPerfMsg(null)
    try {
      const res = await window.api.installPerformanceMods(versionId, loader)
      const parts: string[] = []
      if (res.installed.length) parts.push(`Zainstalowano: ${res.installed.join(', ')}`)
      if (res.skipped.length) parts.push(`Pominięto: ${res.skipped.join(', ')}`)
      if (res.errors.length) parts.push(`Błędy: ${res.errors.join('; ')}`)
      setPerfMsg(parts.join(' • ') || 'Brak zmian.')
      await refreshInstalled()
      if (res.installed.length > 0) setTab('installed')
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setPerfBusy(false)
    }
  }

  return (
    <section className="panel mods-panel">
      <div className="mods-head">
        <div>
          <h3>Modyfikacje</h3>
          <p className="muted small">Modrinth • {LOADER_LABELS[loader]} • {versionId}</p>
        </div>
        <div className="mods-head-actions">
          {(loader === 'fabric' || loader === 'quilt') && (
            <button className="btn small" disabled={perfBusy} onClick={() => void installPerf()} title="Instaluje Sodium, Lithium, FerriteCore, ImmediatelyFast, Entity Culling, ModernFix (jeśli dostępne)">
              {perfBusy ? <span className="spinner" /> : <Icon name="download" size={14} />}
              Mody FPS
            </button>
          )}
          <button className={`pill ${tab === 'browse' ? 'active' : ''}`} onClick={() => setTab('browse')}>Przeglądaj</button>
          <button className={`pill ${tab === 'installed' ? 'active' : ''}`} onClick={() => setTab('installed')}>Zainstalowane ({installed.length})</button>
          <button className="icon-btn small" onClick={() => void window.api.openFolder('mods', versionId)} title="Otwórz folder mods">
            <Icon name="folder" size={15} />
          </button>
        </div>
      </div>

      {loader === 'vanilla' && (
        <div className="inline-error" style={{ borderColor: 'rgba(251,191,36,.35)', background: 'rgba(251,191,36,.08)', color: '#fde68a' }}>
          Wybierz silnik Fabric lub Quilt, aby mody działały w grze. Możesz przeglądać i pobierać mody już teraz.
        </div>
      )}

      {tab === 'browse' && (
        <>
          <div className="mods-search">
            <div className="search" style={{ flex: 1 }}>
              <Icon name="search" size={16} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Szukaj modów (np. Sodium, Iris, JEI…)" onKeyDown={(e) => e.key === 'Enter' && void doSearch()} />
            </div>
            <button className="btn small" onClick={() => void doSearch()} disabled={searching}>
              {searching ? <span className="spinner" /> : <Icon name="search" size={14} />} Szukaj
            </button>
          </div>
          <div className="muted small">{total > 0 ? `Znaleziono ${total.toLocaleString('pl-PL')} modów` : 'Popularne mody'}</div>
          <div className="mods-list">
            {hits.map((m) => (
              <div key={m.id} className="mod-card">
                {m.iconUrl ? <img className="mod-icon" src={m.iconUrl} alt="" /> : <div className="mod-icon placeholder">M</div>}
                <div className="mod-body">
                  <div className="mod-title-row">
                    <strong>{m.title}</strong>
                    <span className="muted small">przez {m.author}</span>
                  </div>
                  <p className="muted small mod-desc">{m.description}</p>
                  <div className="mod-meta">
                    <span>⬇ {fmtDownloads(m.downloads)}</span>
                    {m.categories.slice(0, 3).map((c) => <span key={c} className="mod-tag">{c}</span>)}
                  </div>
                </div>
                <button className="btn small" disabled={busy === m.id} onClick={() => void install(m)}>
                  {busy === m.id ? <span className="spinner" /> : <Icon name="download" size={14} />} Zainstaluj
                </button>
              </div>
            ))}
            {!searching && hits.length === 0 && <div className="muted small">Brak wyników.</div>}
          </div>
        </>
      )}

      {tab === 'installed' && (
        <div className="mods-list">
          {installed.length === 0 ? (
            <div className="muted small">Brak zainstalowanych modów w tej instancji.</div>
          ) : installed.map((m) => (
            <div key={m.fileName} className={`mod-card installed ${m.enabled ? '' : 'disabled'}`}>
              <div className="mod-icon placeholder"><Icon name={m.enabled ? 'check' : 'close'} size={16} /></div>
              <div className="mod-body">
                <strong>{m.fileName.replace(/\.jar(\.disabled)?$/i, '')}</strong>
                <span className="muted small">{(m.size / 1024 / 1024).toFixed(2)} MB • {m.enabled ? 'Włączony' : 'Wyłączony'}</span>
              </div>
              <div className="row-btns">
                <button className="btn ghost small" onClick={() => void toggle(m)}>{m.enabled ? 'Wyłącz' : 'Włącz'}</button>
                <button className="icon-btn small danger" onClick={() => void remove(m)} title="Usuń"><Icon name="trash" size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      {perfMsg && <div className="skin-msg">{perfMsg}</div>}
      {err && <div className="inline-error">{err}</div>}
    </section>
  )
}
