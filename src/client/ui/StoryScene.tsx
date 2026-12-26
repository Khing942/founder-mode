// A chapter story meeting on screen: the named character, where they are, their pitch, the
// decision, and what the decision changed. Choices go to the server, which saves them in story flags.
import { useEffect, useState } from 'react'
import type { StoryLive } from '../../shared/storylines'
import { net } from '../net'
import { NONE, setUi, toast, useUi } from '../store'
import { Thread } from './apps/kit'
import { game } from './GameView'
import { Thumb, thumbs } from './thumbs'

/** Opens a story meeting at the place where it happens (the server checks the place and chapter). */
export async function openStory(id: string): Promise<void> {
  const r = await net.act('story_open', { id })
  if (!r.ok) return toast(r.msg ?? 'Not now.', 'bad')
  setUi({ story: (r.data as { live: StoryLive }).live, panel: { kind: 'story' }, phone: null })
}

export function StoryPanel() {
  const L = useUi((s) => s.story)
  const [busy, setBusy] = useState(false)
  if (!L) return null
  const first = L.person.name.split(' ')[0]
  const close = () => {
    void net.act('story_leave')
    setUi({ panel: null, story: null })
  }
  const pick = async (i: number) => {
    if (busy) return
    setBusy(true)
    const r = await net.act('story_choose', { id: L.event, i })
    setBusy(false)
    if (!r.ok) return toast(r.msg ?? 'That didn’t land.', 'bad')
    setUi({ story: (r.data as { live: StoryLive }).live })
  }
  const res = L.result
  return (
    <div className="modal-wrap" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="box modal scene story-scene" onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{L.title}</h2>
          <button className="x" onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <div className="row scene-who">
          <Thumb spec={thumbs.face(L.person.look, L.person.name)} w={52} h={52} />
          <div className="col tight grow">
            <b>{L.person.name}</b>
            <span className="muted small">
              {L.person.title} · {L.place}
            </span>
          </div>
          <span className="story-tag">{L.kind === 'character' ? `Chapter ${L.chapter} · Character` : `Chapter ${L.chapter} · Side story`}</span>
        </div>
        <Thread
          lines={L.lines.map((l) => ({ mine: l.who === 'you', name: l.who === 'them' ? first : undefined, text: l.text }))}
          busy={busy}
          typing={`${first} is thinking`}
          placeholder="Choose below"
          onSend={() => {}}
          disabled={!!res || !!L.choices}
          options={[]}
          footer={
            <>
              {L.choices && (
                <div className="col tight scene-choices">
                  {L.choices.map((c, i) => (
                    <button key={c.id} className="btn" disabled={busy} onClick={() => void pick(i)}>
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
              {res && (
                <div className="scene-verdict good">
                  <b>Decision saved</b>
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

/** A button to start an available story meeting when you are inside its building. */
export function StoryHere() {
  const missions = useUi((s) => s.hud?.missions ?? NONE)
  const [mapId, setMapId] = useState(() => game?.map?.id ?? '')
  useEffect(() => {
    const t = setInterval(() => setMapId(game?.map?.id ?? ''), 300)
    return () => clearInterval(t)
  }, [])
  const building = mapId.startsWith('b:') ? mapId.split(':')[1]! : ''
  const here = missions.filter((m) => m.available && m.place.building === building)
  if (!here.length) return null
  return (
    <div className="story-here">
      {here.map((m) => (
        <button key={m.id} className={`story-meet ${m.kind}`} onClick={() => void openStory(m.id)}>
          <b>{m.kind === 'character' ? 'Story meeting' : 'Side story'}</b>
          <span>
            Meet {m.personName} · {m.title}
          </span>
        </button>
      ))}
    </div>
  )
}
