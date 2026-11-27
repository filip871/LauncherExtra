import type { VersionInfo } from '@shared/types'
import { Icon } from './Icon'

export type VersionFilter = 'release' | 'snapshot' | 'installed' | 'all'

const FILTERS: Array<{ id: VersionFilter; label: string }> = [
  { id: 'release', label: 'Release' },
  { id: 'snapshot', label: 'Snapshoty' },
  { id: 'installed', label: 'Zainstalowane' },
  { id: 'all', label: 'Wszystkie' }
]

const shortDate = (iso: string): string => {
  try {
    return new Intl.DateTimeFormat('pl-PL', { day: '2-digit', month: 'short' }).format(new Date(iso))
  } catch {
    return ''
  }
}

interface VersionListProps {
  versions: VersionInfo[]
  selectedId: string
  onSelect: (id: string) => void
  query: string
  onQuery: (value: string) => void
  filter: VersionFilter
  onFilter: (value: VersionFilter) => void
  only121: boolean
  onOnly121: (value: boolean) => void
  onRefresh: () => void
  rootPath: string
  onOpenFolder: () => void
}

export function VersionList({
  versions,
  selectedId,
  onSelect,
  query,
  onQuery,
  filter,
  onFilter,
  only121,
  onOnly121,
  onRefresh,
  rootPath,
  onOpenFolder
}: VersionListProps): JSX.Element {
  return (
    <aside className="sidebar">
      <div className="search">
        <Icon name="search" size={16} />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          placeholder="Szukaj wersji (np. 26.3)"
          spellCheck={false}
        />
        {query && (
          <button className="clear-search" onClick={() => onQuery('')} aria-label="Wyczyść">
            <Icon name="close" size={14} />
          </button>
        )}
      </div>

      <div className="filters">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            className={`pill ${filter === item.id ? 'active' : ''}`}
            onClick={() => onFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="range-row">
        <label className="switch">
          <input type="checkbox" checked={only121} onChange={(event) => onOnly121(event.target.checked)} />
          <span className="switch-track">
            <span className="switch-thumb" />
          </span>
          Tylko 1.21+
        </label>
        <div className="range-actions">
          <span className="count">{versions.length}</span>
          <button className="icon-btn small" onClick={onRefresh} title="Odśwież listę wersji">
            <Icon name="refresh" size={15} />
          </button>
        </div>
      </div>

      <div className="version-scroll">
        {versions.length === 0 ? (
          <div className="list-empty">Brak wersji do wyświetlenia.</div>
        ) : (
          versions.map((version) => (
            <button
              key={version.id}
              className={`version-row ${selectedId === version.id ? 'active' : ''}`}
              onClick={() => onSelect(version.id)}
              title={version.releaseTime ? `Wydano: ${new Date(version.releaseTime).toLocaleString('pl-PL')}` : version.id}
            >
              <span className={`type-dot ${version.type}`} />
              <span className="version-name">{version.id}</span>
              <span className="version-side">
                {version.installed ? (
                  <span className="installed-mark" title="Zainstalowana">
                    <Icon name="check" size={14} />
                  </span>
                ) : (
                  <span className="date">{shortDate(version.releaseTime)}</span>
                )}
              </span>
            </button>
          ))
        )}
      </div>

      <footer className="sidebar-foot">
        <span className="path" title={rootPath}>
          {rootPath}
        </span>
        <button className="icon-btn small" onClick={onOpenFolder} title="Otwórz folder danych">
          <Icon name="folder" size={15} />
        </button>
      </footer>
    </aside>
  )
}
