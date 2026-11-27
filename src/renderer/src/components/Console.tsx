import { useEffect, useRef } from 'react'
import type { GameLogLine } from '@shared/types'
import { Icon } from './Icon'

interface ConsoleProps {
  logs: GameLogLine[]
  open: boolean
  onToggle: () => void
  onClear: () => void
}

export function Console({ logs, open, onToggle, onClear }: ConsoleProps): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = el.scrollHeight
  }, [logs, open])

  return (
    <section className={`console ${open ? 'open' : ''}`}>
      <header className="console-head">
        <button className="console-title" onClick={onToggle}>
          <span className={`dot ${open ? 'live' : ''}`} />
          Konsola
          <span className="console-count">{logs.length}</span>
        </button>
        <div className="console-actions">
          <button className="link-btn" onClick={onClear} disabled={logs.length === 0}>
            Wyczyść
          </button>
          <button className="icon-btn small" onClick={onToggle} aria-label="Zwiń konsolę">
            <Icon name="chevron" size={16} />
          </button>
        </div>
      </header>
      {open && (
        <div className="console-body" ref={ref}>
          {logs.length === 0 ? (
            <div className="console-empty">Tu pojawią się logi gry i launchera.</div>
          ) : (
            logs.map((line, index) => (
              <div key={index} className={`log-line ${line.stream}`}>
                <span className="log-src">{line.stream === 'stderr' ? '!' : line.stream === 'launcher' ? '»' : ' '}</span>
                {line.line}
              </div>
            ))
          )}
        </div>
      )}
    </section>
  )
}
