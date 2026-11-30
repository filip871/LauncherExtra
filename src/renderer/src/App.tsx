import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AppState,
  GameLogLine,
  InstallProgress,
  JoinServer,
  ModLoader,
  ModLoaderVersion,
  ServerStatus,
  UpdateInfo,
  VersionInfo
} from '@shared/types'
import { VersionList, type VersionFilter } from './components/VersionList'
import { AccountsModal } from './components/AccountsModal'
import { SettingsModal } from './components/SettingsModal'
import { Console } from './components/Console'
import { ModsPanel } from './components/ModsPanel'
import { SkinPanel } from './components/SkinPanel'
import { EnginePanel } from './components/EnginePanel'
import { Icon } from './components/Icon'

const errorText = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '')
}

const dateFmt = new Intl.DateTimeFormat('pl-PL', { day: '2-digit', month: 'long', year: 'numeric' })

const fmtDate = (iso?: string): string => {
  if (!iso) return '—'
  try {
    return dateFmt.format(new Date(iso))
  } catch {
    return '—'
  }
}

const fmtBytes = (bytes?: number): string => {
  if (!bytes) return '0 MB'
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`
}

const typeLabel = (type: string): string => {
  if (type === 'release') return 'Release'
  if (type === 'snapshot') return 'Snapshot'
  if (type === 'old_beta') return 'Beta'
  if (type === 'old_alpha') return 'Alpha'
  return type
}

function versionAtLeast(id: string, major: number, minor: number): boolean {
  const match = /^(\d+)\.(\d+)/.exec(id)
  if (!match) return true
  const a = Number(match[1])
  const b = Number(match[2])
  return a > major || (a === major && b >= minor)
}

function isRecent(id: string): boolean {
  const release = /^(\d+)\.(\d+)/.exec(id)
  if (release) return versionAtLeast(id, 1, 21)
  const snapshot = /^(\d{2})w/.exec(id)
  if (snapshot) return Number(snapshot[1]) >= 24
  return true
}

function progressMeta(progress: InstallProgress): string {
  if (progress.phase === 'assets') {
    return `${progress.done}/${progress.total} plików · ${fmtBytes(progress.bytesDone)} / ${fmtBytes(progress.bytesTotal)}`
  }
  if (progress.phase === 'client') {
    return `${fmtBytes(progress.bytesDone)} / ${fmtBytes(progress.bytesTotal)}`
  }
  if (progress.phase === 'libraries') return `${progress.done}/${progress.total} bibliotek`
  if (progress.phase === 'java') return `${progress.done}/${progress.total} plików Javy`
  return ''
}

export default function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [versions, setVersions] = useState<VersionInfo[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<VersionFilter>('release')
  const [only121, setOnly121] = useState(true)
  const [progress, setProgress] = useState<InstallProgress | null>(null)
  const [logs, setLogs] = useState<GameLogLine[]>([])
  const [running, setRunning] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [modal, setModal] = useState<'accounts' | 'settings' | null>(null)
  const [showConsole, setShowConsole] = useState(true)
  const [contentTab, setContentTab] = useState<'play' | 'mods' | 'skins' | 'engine'>('play')
  const [loader, setLoader] = useState<ModLoader>('vanilla')
  const [loaderVersion, setLoaderVersion] = useState('')
  const [loaderVersions, setLoaderVersions] = useState<ModLoaderVersion[]>([])
  const [server, setServer] = useState<ServerStatus | null>(null)
  const [serverLoading, setServerLoading] = useState(false)
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const lastExitRef = useRef<{ versionId: string; at: number } | null>(null)

  const refreshVersions = useCallback(async (force = false): Promise<void> => {
    try {
      setVersions(await window.api.listVersions(force))
    } catch (err) {
      setError(errorText(err))
    }
  }, [])

  const refreshServer = useCallback(async (): Promise<void> => {
    setServerLoading(true)
    try {
      setServer(await window.api.getServerStatus('mc.extralandia.pl'))
    } catch (err) {
      setServer({
        online: false,
        host: 'mc.extralandia.pl',
        port: 25565,
        error: errorText(err)
      })
    } finally {
      setServerLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshServer()
    const timer = window.setInterval(() => void refreshServer(), 60_000)
    return () => window.clearInterval(timer)
  }, [refreshServer])

  useEffect(() => {
    void window.api
      .checkUpdates()
      .then((info) => {
        if (info.available) setUpdate(info)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const next = await window.api.getState()
        if (cancelled) return
        setState(next)
        await refreshVersions(false)
      } catch (err) {
        if (!cancelled) setError(errorText(err))
      }
    })()

    const offProgress = window.api.onProgress((payload) => setProgress(payload))
    const offLog = window.api.onLog((line) => {
      setLogs((prev) => [...prev.slice(-399), line])
    })
    const offExit = window.api.onExit((exit) => {
      lastExitRef.current = { versionId: exit.versionId, at: Date.now() }
      setRunning((current) => (current === exit.versionId ? null : current))
      setLogs((prev) => [
        ...prev.slice(-399),
        {
          versionId: exit.versionId,
          stream: 'launcher',
          line: `Gra zakończona (kod ${exit.code ?? '?'}).`
        }
      ])
    })
    const offMsDone = window.api.onMsDone((next) => {
      setState(next)
      setError(null)
    })
    const offMsError = window.api.onMsError((message) => setError(message))

    return () => {
      cancelled = true
      offProgress()
      offLog()
      offExit()
      offMsDone()
      offMsError()
    }
  }, [refreshVersions])

  useEffect(() => {
    if (!versions.length) return
    setSelectedId((current) => current || versions.find((v) => v.type === 'release')?.id || versions[0].id)
  }, [versions])

  useEffect(() => {
    if (progress?.phase !== 'done') return
    const timer = window.setTimeout(() => setProgress(null), 1500)
    return () => window.clearTimeout(timer)
  }, [progress])

  useEffect(() => {
    if (state?.settings.loader) setLoader(state.settings.loader)
    if (state?.settings.loaderVersion) setLoaderVersion(state.settings.loaderVersion)
  }, [state?.settings.loader, state?.settings.loaderVersion])

  useEffect(() => {
    if (!selectedId || loader === 'vanilla') { setLoaderVersions([]); setLoaderVersion(''); return }
    let cancelled = false
    window.api.listLoaderVersions(selectedId, loader).then((list) => {
      if (cancelled) return
      setLoaderVersions(list)
      setLoaderVersion((cur) => (list.some((v) => v.version === cur) ? cur : (list.find((v) => v.stable)?.version ?? list[0]?.version ?? '')))
    }).catch(() => { if (!cancelled) { setLoaderVersions([]); setLoaderVersion('') } })
    return () => { cancelled = true }
  }, [selectedId, loader])

  const selected = versions.find((version) => version.id === selectedId) ?? null
  const account = state?.accounts.find((item) => item.id === state.selectedAccountId) ?? null
  const loaderSupported = loader === 'vanilla' || loader === 'fabric' || loader === 'quilt'

  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase()
    let list = versions
    if (filter === 'installed') list = list.filter((version) => version.installed)
    else if (filter !== 'all') list = list.filter((version) => version.type === filter)
    if (only121) list = list.filter((version) => isRecent(version.id))
    if (search) list = list.filter((version) => version.id.toLowerCase().includes(search))
    return list.slice(0, 400)
  }, [versions, filter, only121, query])

  const activeProgress = progress && selected && progress.versionId === selected.id ? progress : null
  const percent = activeProgress
    ? activeProgress.phase === 'launch' || activeProgress.phase === 'done'
      ? 100
      : activeProgress.total > 0
        ? Math.min(100, Math.round((activeProgress.done / activeProgress.total) * 100))
        : 0
    : 0

  const launch = useCallback(async (joinServer?: JoinServer): Promise<void> => {
    if (!state || !selected) return
    if (!account) {
      setModal('accounts')
      return
    }
    if (busy || running === selected.id) return

    const startedAt = Date.now()
    setBusy(true)
    setError(null)
    setShowConsole(true)
    setLogs((prev) => [
      ...prev.slice(-399),
      { versionId: selected.id, stream: 'launcher', line: `Uruchamianie ${selected.id}…` }
    ])

    try {
      await window.api.saveSettings({ loader, loaderVersion }).catch(() => {})
      await window.api.launch(selected.id, account.id, loader, loaderVersion, joinServer)
      const lastExit = lastExitRef.current
      if (!(lastExit && lastExit.versionId === selected.id && lastExit.at >= startedAt)) {
        setRunning(selected.id)
      }
      setVersions((prev) =>
        prev.map((version) => (version.id === selected.id ? { ...version, installed: true } : version))
      )
    } catch (err) {
      const message = errorText(err)
      setError(message === 'Cancelled' ? 'Anulowano pobieranie.' : message)
      setLogs((prev) => [
        ...prev.slice(-399),
        { versionId: selected.id, stream: 'launcher', line: `Błąd: ${message}` }
      ])
    } finally {
      setBusy(false)
    }
  }, [state, selected, account, busy, running, loader, loaderVersion])

  const playLabel = !account
    ? 'DODAJ KONTO'
    : !loaderSupported
      ? 'SILNIK WKRÓTCE'
      : loader !== 'vanilla' && !loaderVersion
        ? 'WYBIERZ LOADER'
        : running === selected?.id
          ? 'GRA DZIAŁA'
          : busy
            ? 'PRZYGOTOWYWANIE…'
            : selected?.installed
              ? 'GRAJ'
              : 'ZAINSTALUJ I GRAJ'

  if (!state) {
    return (
      <div className="splash">
        <div className="brand-logo big">E</div>
        <p>Uruchamianie ExtraLauncher…</p>
        {error && <div className="inline-error">{error}</div>}
      </div>
    )
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-text">
            <strong>ExtraLauncher</strong>
            <span>od twórcy ExtraLandia</span>
          </div>
        </div>

        <div className="topbar-actions">
          <button className="account-chip" onClick={() => setModal('accounts')}>
            <span className={`avatar ${account?.type ?? 'none'}`}>
              {account ? account.name.slice(0, 1).toUpperCase() : '?'}
            </span>
            <span className="account-meta">
              <strong>{account?.name ?? 'Brak konta'}</strong>
              <small>
                {account
                  ? account.type === 'microsoft'
                    ? 'Microsoft / Premium'
                    : 'Offline / Non-premium'
                  : 'Kliknij, aby dodać konto'}
              </small>
            </span>
            <Icon name="chevron" size={15} />
          </button>
          <button className="icon-btn" onClick={() => setModal('settings')} title="Ustawienia">
            <Icon name="settings" size={19} />
          </button>
        </div>
      </header>

      <div className="layout">
        <VersionList
          versions={filtered}
          selectedId={selectedId}
          onSelect={setSelectedId}
          query={query}
          onQuery={setQuery}
          filter={filter}
          onFilter={setFilter}
          only121={only121}
          onOnly121={setOnly121}
          onRefresh={() => void refreshVersions(true)}
          rootPath={state.paths.root}
          onOpenFolder={() => void window.api.openFolder('root')}
        />

        <main className="content">
          {selected ? (
            <>
              {update?.available && (
                <div className="update-banner">
                  <div className="update-banner-text">
                    <strong>Dostępna aktualizacja {update.latestVersion}</strong>
                    <span>
                      Masz {update.currentVersion}. {update.notes ? update.notes : 'Pobierz najnowszą wersję ExtraLauncher.'}
                    </span>
                  </div>
                  <div className="update-banner-actions">
                    {update.url && (
                      <button className="btn small" onClick={() => void window.api.openUpdateUrl(update.url!)}>
                        <Icon name="download" size={15} /> Pobierz
                      </button>
                    )}
                    <button className="icon-btn small" onClick={() => setUpdate(null)} aria-label="Zamknij">
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                </div>
              )}
              <div className="content-tabs">
                <button className={`pill ${contentTab === 'play' ? 'active' : ''}`} onClick={() => setContentTab('play')}>Gra</button>
                <button className={`pill ${contentTab === 'mods' ? 'active' : ''}`} onClick={() => setContentTab('mods')}>Modyfikacje</button>
                <button className={`pill ${contentTab === 'skins' ? 'active' : ''}`} onClick={() => setContentTab('skins')}>Skiny</button>
                <button className={`pill ${contentTab === 'engine' ? 'active' : ''}`} onClick={() => setContentTab('engine')}>ExtraEngine</button>
              </div>

              {contentTab === 'engine' ? (
                <EnginePanel />
              ) : contentTab === 'mods' ? (
                <ModsPanel versionId={selected.id} loader={loader} />
              ) : contentTab === 'skins' ? (
                <SkinPanel
                  versionId={selected.id}
                  loader={loader}
                  accountId={account?.id ?? null}
                  username={account?.name ?? null}
                />
              ) : (<>
              <section className="hero">
                <div className="hero-glow" />
                <div className="hero-grid-art" aria-hidden="true">
                  <span /><span /><span /><span /><span /><span /><span /><span /><span />
                </div>
                <div className="hero-badges">
                  <span className={`badge ${selected.type}`}>{typeLabel(selected.type)}</span>
                  {selected.installed && (
                    <span className="badge ok">
                      <Icon name="check" size={12} /> Zainstalowana
                    </span>
                  )}
                  {running === selected.id && (
                    <span className="badge live">
                      <span className="dot live" /> Gra działa
                    </span>
                  )}
                </div>

                <h1>{selected.id}</h1>
                <p className="hero-sub">
                  Wydano {fmtDate(selected.releaseTime)} · Java dobierana automatycznie · instancja{' '}
                  <code>instances\{selected.id}</code>
                </p>
                <p className="hero-sub">
                  Serwer ExtraLandia: <code>mc.extralandia.pl</code> · Producent kanału YouTube: <strong>SBM ZIEMNIUG</strong>
                </p>

                <div className="loader-row">
                  <label className="field-label">Silnik</label>
                  <div className="loader-controls">
                    <select value={loader} onChange={(e) => { setLoader(e.target.value as ModLoader); setLoaderVersion('') }}>
                      <option value="vanilla">Vanilla</option>
                      <option value="fabric">Fabric</option>
                      <option value="quilt">Quilt</option>
                      <option value="forge">Forge (wkrótce)</option>
                      <option value="neoforge">NeoForge (wkrótce)</option>
                    </select>
                    {loader !== 'vanilla' && (
                      <select value={loaderVersion} onChange={(e) => setLoaderVersion(e.target.value)} disabled={loaderVersions.length === 0}>
                        {loaderVersions.length === 0
                          ? <option value="">Brak wersji / nieobsługiwane</option>
                          : loaderVersions.map((v) => <option key={v.version} value={v.version}>{v.version}{v.stable ? '' : ' (beta)'}</option>)}
                      </select>
                    )}
                  </div>
                </div>

                <div className="hero-actions">
                  <button
                    className="play-btn"
                    disabled={busy || running === selected.id || !loaderSupported || (loader !== 'vanilla' && !loaderVersion)}
                    onClick={() => void launch()}
                  >
                    {busy ? (
                      <span className="spinner" />
                    ) : (
                      <Icon name={!account ? 'plus' : running === selected.id ? 'stop' : 'play'} size={20} />
                    )}
                    {playLabel}
                  </button>

                  {running === selected.id && (
                    <button
                      className="btn ghost"
                      onClick={() => void window.api.killGame(selected.id)}
                    >
                      <Icon name="stop" size={15} /> Zamknij grę
                    </button>
                  )}
                </div>

                {!account && <p className="hint">Dodaj konto offline lub Microsoft, aby zagrać.</p>}
                {account && !loaderSupported && <p className="hint">Forge/NeoForge będą dodane w kolejnej aktualizacji. Na razie działają Vanilla, Fabric i Quilt.</p>}
                {account && loaderSupported && loader !== 'vanilla' && !loaderVersion && <p className="hint">Wybierz wersję loadera, aby uruchomić grę z modem.</p>}
              </section>

              <section className={`server-card ${server?.online ? 'online' : ''}`}>
                <div className="server-main">
                  <div className="server-head">
                    {server?.favicon ? (
                      <img className="server-favicon" src={server.favicon} alt="Ikona serwera" />
                    ) : (
                      <span className="server-favicon placeholder">E</span>
                    )}
                    <div className="server-head-text">
                      <h3>Serwer ExtraLandia</h3>
                      <p className="server-address">
                        <code>mc.extralandia.pl</code>
                        <span
                          className={`server-dot ${serverLoading ? 'loading' : server?.online ? 'online' : 'offline'}`}
                        />
                        <span>{serverLoading ? 'Sprawdzanie…' : server?.online ? 'Online' : 'Offline'}</span>
                      </p>
                    </div>
                  </div>
                  <p className="server-motd">{server?.motd ?? server?.error ?? 'Brak danych o serwerze.'}</p>
                  <div className="server-stats">
                    <span className="server-stat">
                      <strong>{server?.players?.online ?? '—'}</strong>
                      <span>/ {server?.players?.max ?? '—'} graczy</span>
                    </span>
                    <span className="server-stat">{server?.version ?? 'Nieznana wersja'}</span>
                    {server?.ping != null && <span className="server-stat">{server.ping} ms</span>}
                    <span className="server-stat">
                      {server?.host ?? 'mc.extralandia.pl'}:{server?.port ?? 25565}
                    </span>
                  </div>
                </div>
                <div className="server-actions">
                  <button
                    className="btn ghost small"
                    onClick={() => void refreshServer()}
                    disabled={serverLoading}
                  >
                    <Icon name="refresh" size={15} /> Odśwież
                  </button>
                  <button
                    className="btn"
                    disabled={busy || running === selected.id}
                    onClick={() =>
                      void launch({
                        host: server?.online ? server.host : 'mc.extralandia.pl',
                        port: server?.online ? server.port : 25565
                      })
                    }
                    title="Uruchom grę i dołącz do serwera ExtraLandia"
                  >
                    <Icon name="play" size={16} /> Dołącz
                  </button>
                </div>
              </section>

              {activeProgress && (
                <section className="progress-card">
                  <div className="progress-head">
                    <span>{activeProgress.label}</span>
                    <span>{percent}%</span>
                  </div>
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${percent}%` }} />
                  </div>
                  <div className="progress-foot">
                    <span>{progressMeta(activeProgress)}</span>
                    {['meta', 'client', 'libraries', 'assets'].includes(activeProgress.phase) && (
                      <button
                        className="link-btn"
                        onClick={() => void window.api.cancelInstall(activeProgress.versionId)}
                      >
                        Anuluj
                      </button>
                    )}
                  </div>
                </section>
              )}

              <div className="grid">
                <section className="panel">
                  <h3>Instancja</h3>
                  <div className="kv">
                    <span>Folder instancji</span>
                    <code title={`${state.paths.instances}\\${selected.id}`}>
                      {state.paths.instances}\{selected.id}
                    </code>
                  </div>
                  <div className="kv">
                    <span>Pamięć RAM</span>
                    <code>{(state.settings.memoryMb / 1024).toFixed(1)} GB</code>
                  </div>
                  <div className="row-btns">
                    <button
                      className="btn ghost small"
                      onClick={() => void window.api.openFolder('instance', selected.id)}
                    >
                      <Icon name="folder" size={15} /> Otwórz folder
                    </button>
                    <button
                      className="btn ghost small"
                      onClick={() => void window.api.openFolder('logs')}
                    >
                      <Icon name="folder" size={15} /> Logi
                    </button>
                    <button className="btn ghost small" onClick={() => setModal('settings')}>
                      <Icon name="settings" size={15} /> Ustawienia
                    </button>
                  </div>
                </section>

                <section className="panel">
                  <h3>Konto</h3>
                  <div className="account-summary">
                    <span className={`avatar ${account?.type ?? 'none'}`}>
                      {account ? account.name.slice(0, 1).toUpperCase() : '?'}
                    </span>
                    <div>
                      <strong>{account?.name ?? 'Brak konta'}</strong>
                      <small>
                        {account
                          ? account.type === 'microsoft'
                            ? 'Premium — pełny dostęp do serwerów online'
                            : 'Offline — singleplayer i serwery offline'
                          : 'Dodaj konto, aby uruchomić grę'}
                      </small>
                    </div>
                  </div>
                  <button className="btn ghost small" onClick={() => setModal('accounts')}>
                    <Icon name="user" size={15} /> Zarządzaj kontami
                  </button>
                </section>
              </div>

              <Console
                logs={logs}
                open={showConsole}
                onToggle={() => setShowConsole((value) => !value)}
                onClear={() => setLogs([])}
              />
              </>)}
            </>
          ) : (
            <div className="empty-state">
              <div className="brand-logo big">E</div>
              <h2>Ładowanie listy wersji…</h2>
              <p>Jeśli to trwa zbyt długo, sprawdź połączenie z internetem i kliknij odśwież.</p>
            </div>
          )}
        </main>
      </div>

      {modal === 'accounts' && (
        <AccountsModal
          state={state}
          onClose={() => setModal(null)}
          onState={(next) => setState(next)}
        />
      )}

      {modal === 'settings' && (
        <SettingsModal state={state} onClose={() => setModal(null)} onState={(next) => setState(next)} />
      )}

      {error && (
        <div className="toast" onClick={() => setError(null)} role="alert">
          <Icon name="shield" size={17} />
          <span>{error}</span>
          <button className="icon-btn small" onClick={() => setError(null)} aria-label="Zamknij">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
