// A set piece on screen: who you're talking to, what they've said, answers to tap or a box to
// answer in (with Demo Day's two-minute clock), the choices of a decision, and the verdict with
// what it paid.
import { useEffect, useState } from 'react'
import type { DepthView, LiveView } from '../../shared/depth'
import { net } from '../net'
import { setUi, toast, useUi } from '../store'
import { Thread } from './apps/kit'
import { Thumb, thumbs } from './thumbs'

/** Opens a scene where you stand (the server checks the place) and shows it. */
export async function openScene(id: string, meeting?: string): Promise<void> {
  const r = await net.act('scene_open', { id, meeting })
  if (!r.ok) return toast(r.msg ?? 'Not now.', 'bad')
  setUi({ scene: (r.data as { live: LiveView }).live, panel: { kind: 'scene' }, phone: null })
}

/** Asks for the set pieces again (after founding, or when an app opens). */
export async function refreshDepth(): Promise<void> {
  const r = await net.act('depth')
  if (r.ok) setUi({ depth: r.data as DepthView })
}

export function ScenePanel() {
  const L = useUi((s) => s.scene)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => net.now())
  const ticking = !!L?.deadline && !L.result
  useEffect(() => {
    if (!ticking) return
    const t = setInterval(() => setNow(net.now()), 250)
    return () => clearInterval(t)
  }, [ticking])
  if (!L) return null
  const first = L.person.name.split(' ')[0]
  const close = () => {
    void net.act('scene_leave')
    setUi({ panel: null, scene: null })
    void refreshDepth()
  }
  const run = async (a: string, args: Record<string, unknown>) => {
    setBusy(true)
    const r = await net.act(a, args)
    setBusy(false)
    if (!r.ok) return toast(r.msg ?? 'That didn’t land.', 'bad')
    setUi({ scene: (r.data as { live: LiveView }).live })
  }
  const left = L.deadline ? Math.max(0, Math.ceil((L.deadline - now) / 1000)) : null
  const res = L.result
  return (
    <div className="modal-wrap" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="box modal scene" onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{L.title}</h2>
          <button className="x" onClick={close}>
            ×
          </button>
        </div>
        <div className="row scene-who">
          <Thumb spec={thumbs.face(L.person.look, L.person.name)} w={52} h={52} />
          <div className="col tight grow">
            <b>{L.person.name}</b>
            <span className="muted small">{L.person.title}</span>
          </div>
          {left !== null && !res && <span className={`scene-clock${left <= 20 ? ' low' : ''}`}>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>}
        </div>
        <Thread
          lines={L.lines.map((l) => ({ mine: l.who === 'you', name: l.who === 'them' ? first : undefined, text: l.text }))}
          busy={busy}
          typing={`${first} is thinking`}
          placeholder={L.turnsLeft > 1 ? `Your answer (${L.turnsLeft} left)` : 'Your answer'}
          onSend={(text) => void run('scene_say', { text })}
          disabled={!!res || !!L.choices}
          options={L.replies ?? []}
          footer={
            <>
              {L.choices && (
                <div className="col tight scene-choices">
                  {L.choices.map((label, i) => (
                    <button key={label} className="btn" disabled={busy} onClick={() => void run('scene_choose', { i })}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {res && (
                <div className={`scene-verdict ${res.passed ? 'good' : 'bad'}`}>
                  <b>{L.decision ? 'Decided' : res.passed ? `Passed · ${res.score}/100` : `Not this time · ${res.score}/100`}</b>
                  {res.lines.map((l) => (
                    <span key={l}>{l}</span>
                  ))}
                  <button className="btn small" onClick={close}>
                    Done
                  </button>
                </div>
              )}
            </>
          }
        />
      </div>
    </div>
  )
}
