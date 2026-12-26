// Anonymous save controls: shows the local save status, exports a backup file, copies the save,
// and imports a backup to replace the current founder or restore one at the title screen.
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { downloadSave, playerTag, readSaveFile, saveAsText, saveFileName, useSaveStatus } from '../save'
import { useUi } from '../store'
import { copyText } from './Share'

function SaveDialog({ onClose }: { onClose: () => void }) {
  const status = useSaveStatus()
  const error = useUi((s) => s.error)
  const me = useUi((s) => s.me)
  const company = useUi((s) => s.company)
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const tag = playerTag()
  const saved = status.savedAt ? new Date(status.savedAt).toLocaleString() : null

  const say = (text: string, isBad = false) => {
    setMsg(text)
    setBad(isBad)
  }

  const exportSave = async () => {
    if (busy) return
    setBusy(true)
    say('Preparing your save…')
    try {
      const text = await saveAsText()
      if (!text) say('There is no save yet. Create a founder first, or play a moment.', true)
      else {
        downloadSave(text)
        say(`Backup downloaded: ${saveFileName()}`)
      }
    } finally {
      setBusy(false)
    }
  }

  const copySave = async () => {
    if (busy) return
    setBusy(true)
    try {
      const text = await saveAsText()
      if (!text) say('There is no save yet. Create a founder first, or play a moment.', true)
      else {
        const ok = await copyText(text)
        say(ok ? 'Save copied to the clipboard. Paste it somewhere safe.' : 'Copy failed. Use Download save instead.', !ok)
      }
    } finally {
      setBusy(false)
    }
  }

  const importSave = async (file: File | null) => {
    if (!file || busy) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await readSaveFile(file)
      say(r.msg, !r.ok)
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return createPortal(
    <div className="modal-wrap tip-wrap" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="box tip-box save-box" role="dialog" aria-modal="true" aria-label="Save and load" onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Save &amp; load</h2>
          <span className="muted small grow">No sign-in</span>
          <button className="x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <p className="tip-note">
          Your progress saves by itself on this device. The game keeps only an anonymous ID in a first-party cookie; the save itself stays in this browser’s storage. No login, password or email.
        </p>
        <div className="save-info">
          <div className="row wrap">
            <span className={`save-dot${status.savedAt ? ' on' : ''}`} />
            <b>{saved ? `Saved ${saved}` : me ? 'Saving…' : 'No saved founder on this device yet'}</b>
          </div>
          {me && (
            <span className="muted small">
              {me.name}
              {company ? ` · ${company.name}` : ''} · {status.source === 'server' ? 'full backup' : 'device copy'}
            </span>
          )}
          <span className="muted small">
            Anonymous ID: <code className="save-id">{tag}</code>
          </span>
        </div>
        {status.notice && <p className="tip-bad">{status.notice}</p>}
        {error && !msg && <p className="tip-bad">{error}</p>}
        <div className="save-actions">
          <button className="btn small" disabled={busy || (!me && !status.savedAt)} onClick={() => void exportSave()}>
            Download save
          </button>
          <button className="btn ghost small" disabled={busy || (!me && !status.savedAt)} onClick={() => void copySave()}>
            Copy save
          </button>
          <button className="btn ghost small" disabled={busy} onClick={() => input.current?.click()}>
            Import save
          </button>
          <input
            ref={input}
            type="file"
            accept="application/json,.json"
            className="save-file"
            onChange={(e) => void importSave(e.target.files?.[0] ?? null)}
          />
        </div>
        {msg && <p className={bad ? 'tip-bad' : 'tip-done'}>{msg}</p>}
        <p className="muted small">
          Import a backup to replace {me ? `${me.name}’s` : 'the current'} progress. Keep the file private: it contains your game, not your identity.
        </p>
      </div>
    </div>,
    document.body,
  )
}

export function SaveButton({ className = 'btn ghost small', label = 'Save' }: { className?: string; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && <SaveDialog onClose={() => setOpen(false)} />}
    </>
  )
}
