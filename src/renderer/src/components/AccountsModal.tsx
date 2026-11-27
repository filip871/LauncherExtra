import { useEffect, useState } from 'react'
import type { AppState, MsCodeInfo } from '@shared/types'
import { Modal } from './Modal'
import { Icon } from './Icon'

const errorText = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '')
}

interface AccountsModalProps {
  state: AppState
  onClose: () => void
  onState: (state: AppState) => void
}

export function AccountsModal({ state, onClose, onState }: AccountsModalProps): JSX.Element {
  const [nick, setNick] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [code, setCode] = useState<MsCodeInfo | null>(null)
  const [clientId, setClientId] = useState(state.settings.msClientId)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const offDone = window.api.onMsDone((next) => {
      setCode(null)
      setBusy(false)
      setErr(null)
      onState(next)
    })
    const offErr = window.api.onMsError((message) => {
      setCode(null)
      setBusy(false)
      setErr(message)
    })
    return () => {
      offDone()
      offErr()
    }
  }, [onState])

  const addOffline = async (): Promise<void> => {
    setErr(null)
    setBusy(true)
    try {
      onState(await window.api.addOfflineAccount(nick))
      setNick('')
    } catch (error) {
      setErr(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  const select = async (id: string): Promise<void> => {
    try {
      onState(await window.api.selectAccount(id))
    } catch (error) {
      setErr(errorText(error))
    }
  }

  const remove = async (id: string, name: string): Promise<void> => {
    if (!window.confirm(`Usunąć konto „${name}”?`)) return
    try {
      onState(await window.api.removeAccount(id))
    } catch (error) {
      setErr(errorText(error))
    }
  }

  const saveClientId = async (): Promise<void> => {
    setErr(null)
    try {
      onState(await window.api.saveSettings({ msClientId: clientId }))
    } catch (error) {
      setErr(errorText(error))
    }
  }

  const startMicrosoft = async (): Promise<void> => {
    setErr(null)
    setBusy(true)
    try {
      setCode(await window.api.msStart())
    } catch (error) {
      setErr(errorText(error))
      setBusy(false)
    }
  }

  const cancelMicrosoft = async (): Promise<void> => {
    await window.api.msCancel()
    setCode(null)
    setBusy(false)
  }

  const copyCode = async (): Promise<void> => {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code.userCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <Modal
      title="Konta"
      subtitle="Wybierz konto, którego launcher ma używać przy uruchamianiu gry."
      onClose={onClose}
      width={620}
    >
      <section className="modal-section">
        <h3>Twoje konta</h3>
        {state.accounts.length === 0 ? (
          <p className="muted">Nie masz jeszcze żadnego konta. Dodaj poniżej.</p>
        ) : (
          <div className="account-list">
            {state.accounts.map((account) => (
              <button
                key={account.id}
                className={`account-row ${state.selectedAccountId === account.id ? 'active' : ''}`}
                onClick={() => void select(account.id)}
              >
                <span className={`avatar ${account.type}`}>{account.name.slice(0, 1).toUpperCase()}</span>
                <span className="account-row-main">
                  <strong>{account.name}</strong>
                  <small>{account.type === 'microsoft' ? 'Microsoft / Premium' : 'Offline / Non-premium'}</small>
                </span>
                {state.selectedAccountId === account.id && (
                  <span className="selected-tag">
                    <Icon name="check" size={13} /> wybrane
                  </span>
                )}
                <span
                  className="icon-btn small danger"
                  role="button"
                  tabIndex={0}
                  title="Usuń konto"
                  onClick={(event) => {
                    event.stopPropagation()
                    void remove(account.id, account.name)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.stopPropagation()
                      void remove(account.id, account.name)
                    }
                  }}
                >
                  <Icon name="trash" size={15} />
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="modal-section">
        <h3>Dodaj konto offline</h3>
        <p className="muted small">
          Non-premium: działa w singleplayer i na serwerach z <code>online-mode=false</code>. Nick musi mieć
          3–16 znaków (litery, cyfry, podkreślenia).
        </p>
        <div className="inline-form">
          <input
            value={nick}
            maxLength={16}
            onChange={(event) => setNick(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && nick.trim().length >= 3) void addOffline()
            }}
            placeholder="np. Steve"
            spellCheck={false}
          />
          <button className="btn" disabled={busy || nick.trim().length < 3} onClick={() => void addOffline()}>
            <Icon name="plus" size={16} /> Dodaj
          </button>
        </div>
      </section>

      <section className="modal-section">
        <h3>Konto Microsoft (premium)</h3>
        <p className="muted small">
          Logowanie przez kod urządzenia (bez hasła w launcherze). Wymaga jednorazowego Client ID własnej
          aplikacji w Azure — darmowe.
        </p>

        <div className="inline-form">
          <input
            value={clientId}
            onChange={(event) => setClientId(event.target.value.trim())}
            placeholder="Application (client) ID"
            spellCheck={false}
          />
          <button
            className="btn ghost"
            disabled={!clientId || clientId === state.settings.msClientId}
            onClick={() => void saveClientId()}
          >
            Zapisz
          </button>
        </div>

        <details className="help">
          <summary>Jak zdobyć Client ID? (2 minuty)</summary>
          <ol>
            <li>
              Wejdź na{' '}
              <button
                className="link-btn"
                onClick={() =>
                  void window.api.openExternal(
                    'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade'
                  )
                }
              >
                portal Azure → App registrations
              </button>{' '}
              i kliknij <b>New registration</b>.
            </li>
            <li>Nazwa dowolna, typ kont: <b>Personal Microsoft accounts only</b>.</li>
            <li>
              W <b>Authentication</b> dodaj platformę <b>Mobile and desktop applications</b> i włącz{' '}
              <b>Allow public client flows</b>.
            </li>
            <li>
              Skopiuj <b>Application (client) ID</b> z zakładki Overview i wklej powyżej.
            </li>
          </ol>
        </details>

        {!code ? (
          <button
            className="btn ms-btn"
            disabled={!state.settings.msClientId || busy}
            onClick={() => void startMicrosoft()}
          >
            {busy ? <span className="spinner" /> : <Icon name="shield" size={17} />}
            Zaloguj przez Microsoft
          </button>
        ) : (
          <div className="device-code">
            <div className="device-code-head">
              <span>Wpisz ten kod na stronie logowania:</span>
              <button
                className="link-btn"
                onClick={() => void window.api.openExternal(code.verificationUri)}
              >
                Otwórz stronę <Icon name="external" size={13} />
              </button>
            </div>
            <div className="code-row">
              <code className="big-code">{code.userCode}</code>
              <button className="icon-btn" onClick={() => void copyCode()} title="Kopiuj kod">
                <Icon name={copied ? 'check' : 'copy'} size={16} />
              </button>
            </div>
            <p className="muted small">
              Kod wygasa po {Math.round(code.expiresIn / 60)} min. Launcher czeka na potwierdzenie…
            </p>
            <button className="btn ghost" onClick={() => void cancelMicrosoft()}>
              Anuluj logowanie
            </button>
          </div>
        )}
      </section>

      {err && <div className="inline-error">{err}</div>}
    </Modal>
  )
}
