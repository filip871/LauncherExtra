import { useEffect, useState } from 'react'
import type { AppState, JavaInfo, UpdateInfo } from '@shared/types'
import { Modal } from './Modal'
import { Icon } from './Icon'

const errorText = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/i, '')
}

interface SettingsModalProps {
  state: AppState
  onClose: () => void
  onState: (state: AppState) => void
}

export function SettingsModal({ state, onClose, onState }: SettingsModalProps): JSX.Element {
  const [memory, setMemory] = useState(state.settings.memoryMb)
  const [javaPath, setJavaPath] = useState(state.settings.javaPath)
  const [clientId, setClientId] = useState(state.settings.msClientId)
  const [updateUrl, setUpdateUrl] = useState(state.settings.updateUrl ?? '')
  const [optimizeJvm, setOptimizeJvm] = useState(state.settings.optimizeJvm !== false)
  const [java, setJava] = useState<JavaInfo[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api
      .listJava()
      .then((list) => {
        if (!cancelled) setJava(list)
      })
      .catch(() => {
        if (!cancelled) setJava([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  const save = async (): Promise<void> => {
    setSaving(true)
    setErr(null)
    try {
      onState(
        await window.api.saveSettings({
          memoryMb: memory,
          javaPath,
          msClientId: clientId,
          updateUrl,
          optimizeJvm
        })
      )
      onClose()
    } catch (error) {
      setErr(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  const checkUpdate = async (): Promise<void> => {
    setCheckingUpdate(true)
    setUpdateInfo(null)
    try {
      const next = await window.api.saveSettings({ updateUrl })
      onState(next)
      setUpdateInfo(await window.api.checkUpdates())
    } catch (error) {
      setUpdateInfo({
        available: false,
        currentVersion: state.appVersion,
        error: errorText(error)
      })
    } finally {
      setCheckingUpdate(false)
    }
  }

  const manualJavaMissing = javaPath && !java.some((item) => item.path === javaPath)

  return (
    <Modal
      title="Ustawienia"
      subtitle="Pamięć, Java i logowanie Microsoft."
      onClose={onClose}
      width={620}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Anuluj
          </button>
          <button className="btn" disabled={saving} onClick={() => void save()}>
            {saving ? <span className="spinner" /> : <Icon name="check" size={16} />}
            Zapisz ustawienia
          </button>
        </>
      }
    >
      <section className="modal-section">
        <h3>
          <Icon name="cpu" size={16} /> Pamięć RAM
        </h3>
        <div className="slider-row">
          <input
            type="range"
            min={1024}
            max={16384}
            step={512}
            value={memory}
            onChange={(event) => setMemory(Number(event.target.value))}
          />
          <span className="slider-value">{(memory / 1024).toFixed(1)} GB</span>
        </div>
        <p className="muted small">
          Zalecane 4 GB dla 1.21–26.3. Więcej pamięci = szybsze ładowanie, ale zostaw co najmniej 4 GB dla
          systemu.
        </p>
        <label className="check-row">
          <input
            type="checkbox"
            checked={optimizeJvm}
            onChange={(event) => setOptimizeJvm(event.target.checked)}
          />
          <span>Optymalizuj JVM (G1GC) dla większej liczby FPS</span>
        </label>
      </section>

      <section className="modal-section">
        <h3>Java</h3>
        <select value={javaPath} onChange={(event) => setJavaPath(event.target.value)}>
          <option value="">Automatycznie (zalecane)</option>
          {manualJavaMissing && <option value={javaPath}>{javaPath}</option>}
          {java.map((item) => (
            <option key={item.path} value={item.path}>
              Java {item.major} — {item.version} ({item.source})
            </option>
          ))}
        </select>
        <p className="muted small">
          Launcher dobiera Javę do wersji gry i w razie potrzeby sam pobiera oficjalną Javę Mojang (21 lub 25).
          {java.length > 0 && ` Wykryto ${java.length} instalacji Javy.`}
        </p>
      </section>

      <section className="modal-section">
        <h3>Microsoft (premium)</h3>
        <label className="field-label" htmlFor="ms-client-id">
          Application (client) ID
        </label>
        <input
          id="ms-client-id"
          value={clientId}
          onChange={(event) => setClientId(event.target.value.trim())}
          placeholder="np. 00000000-0000-0000-0000-000000000000"
          spellCheck={false}
        />
        <p className="muted small">
          Potrzebne tylko do kont premium. Instrukcja rejestracji jest w oknie „Konta”. Offline działa bez
          tego.
        </p>
      </section>

      <section className="modal-section">
        <h3>Aktualizacje</h3>
        <label className="field-label" htmlFor="update-url">
          URL pliku latest.json
        </label>
        <input
          id="update-url"
          value={updateUrl}
          onChange={(event) => setUpdateUrl(event.target.value.trim())}
          placeholder="https://twoja-strona/latest.json"
          spellCheck={false}
        />
        <p className="muted small">
          Launcher sprawdzi ten plik przy starcie. Plik powinien zawierać pola <code>version</code>,{' '}
          <code>url</code> i opcjonalnie <code>notes</code>.
        </p>
        <div className="row-btns">
          <button className="btn ghost small" disabled={checkingUpdate} onClick={() => void checkUpdate()}>
            {checkingUpdate ? <span className="spinner dark" /> : <Icon name="refresh" size={15} />}
            Sprawdź teraz
          </button>
          {updateInfo?.available && updateInfo.url && (
            <button
              className="btn small"
              onClick={() => void window.api.openUpdateUrl(updateInfo.url!)}
            >
              <Icon name="download" size={15} /> Pobierz {updateInfo.latestVersion}
            </button>
          )}
        </div>
        {updateInfo && (
          <p className={`muted small ${updateInfo.available ? 'skin-msg' : ''}`}>
            {updateInfo.error
              ? `Błąd sprawdzania: ${updateInfo.error}`
              : updateInfo.available
                ? `Dostępna aktualizacja: ${updateInfo.latestVersion} (masz ${updateInfo.currentVersion}).`
                : `Masz najnowszą wersję (${updateInfo.currentVersion}).`}
          </p>
        )}
      </section>

      <section className="modal-section">
        <h3>Dane launchera</h3>
        <div className="kv">
          <span>Folder gry</span>
          <code title={state.paths.root}>{state.paths.root}</code>
        </div>
        <div className="row-btns">
          <button className="btn ghost small" onClick={() => void window.api.openFolder('root')}>
            <Icon name="folder" size={15} /> Otwórz folder
          </button>
          <button className="btn ghost small" onClick={() => void window.api.openFolder('logs')}>
            <Icon name="folder" size={15} /> Logi
          </button>
        </div>
      </section>

      {err && <div className="inline-error">{err}</div>}
    </Modal>
  )
}
