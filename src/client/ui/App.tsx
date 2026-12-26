import { useEffect, useMemo, useState } from 'react'
import { pixToDataUrl } from '../../engine/art/canvas'
import { HAIR_COLORS, type Look, paintPerson, randomLook, SKIN } from '../../engine/art/people'
import { hex, mix, Pix } from '../../engine/art/pix'
import { net } from '../net'
import { askConfirm, setUi, useUi } from '../store'
import { GameView } from './GameView'
import { AmbientPlayer } from './Ambient'
import { ConfirmCard } from './Overlays'
import { TipButton } from './Tip'
import { ShareButton } from './Share'
import { SaveButton } from './SaveDialog'
import { forgetSaveFor, useSaveStatus } from '../save'

export function App() {
  const screen = useUi((s) => s.screen)
  return (
    <>
      <AmbientPlayer />
      {screen === 'game' ? <GameView /> : <Title loading={screen === 'loading'} />}
      <ConfirmCard />
    </>
  )
}

export function Sprite({ look, size = 64, dir = 0, frame = 0 }: { look: Look; size?: number; dir?: number; frame?: number }) {
  const url = useMemo(() => {
    const p = new Pix(32, 48)
    paintPerson(p, look, dir, frame)
    return pixToDataUrl(p, 2)
  }, [look, dir, frame])
  return <img src={url} width={size} height={(size * 48) / 32} className="pix" alt="" />
}

/** Our own title mark: chunky pixel letters, a gold face and a deep red extrusion. */
export function Logo({ small }: { small?: boolean }) {
  return (
    <div className={`fta-logo${small ? ' small' : ''}`}>
      <span className="fta-mark">FM</span>
      <span className="fta-sub">Founder Mode</span>
    </div>
  )
}

function Title({ loading }: { loading: boolean }) {
  const chars = useUi((s) => s.chars)
  const online = useUi((s) => s.online)
  const connected = useUi((s) => s.connected)
  // The new-founder form when there's nobody yet, or when asked for; the list once it arrives.
  const [asked, setCreating] = useState(false)
  const creating = asked || chars.length === 0
  const saveNotice = useSaveStatus().notice
  return (
    <div className="title">
      <Skyline />
      <div className="title-grid">
        <div className="title-left">
          <Logo />
          <span className="title-tag">
            Dallas · {online} founder{online === 1 ? '' : 's'} online
            {!connected && !loading ? ' · reconnecting…' : ''}
          </span>
        </div>
        <div className="box title-card scroll">
          {saveNotice && !loading && <p className="tip-bad">{saveNotice}</p>}
          {loading ? (
            <div className="muted">Connecting to Dallas…</div>
          ) : creating ? (
            <Creator onCancel={chars.length ? () => setCreating(false) : undefined} />
          ) : (
            <>
              <div className="row between">
                <h2>Your founders</h2>
                <button className="btn ghost small" onClick={() => setCreating(true)}>
                  New founder
                </button>
              </div>
              <div className="chars">
                {chars.map((c) => (
                  <div key={c.id} className="char" onClick={() => net.send({ t: 'select', id: c.id })}>
                    <Sprite look={c.look} size={40} />
                    <div className="col tight grow">
                      <b>{c.name}</b>
                      <span className="muted small">{c.company ?? 'No company yet'}</span>
                    </div>
                    <span className="btn small">Play</span>
                    <button
                      className="x small"
                      title="Delete this founder"
                      onClick={async (e) => {
                        e.stopPropagation()
                        if (await askConfirm({ title: `Delete ${c.name}?`, lines: ['Their home is given up', ...(c.company ? [`${c.company} closes if nobody else runs it`] : []), 'This can’t be undone'], cta: 'Delete', danger: true })) {
                          forgetSaveFor(c.id)
                          net.send({ t: 'delete', id: c.id })
                        }
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      <footer className="osm">
        <span>Map data © OpenStreetMap contributors</span>
        <SaveButton className="btn ghost small osm-tip" />
        <TipButton className="btn ghost small osm-tip" />
        <ShareButton className="btn ghost small osm-tip" />
      </footer>
    </div>
  )
}

const OUTFITS = ['#1f2228', '#2f3b52', '#f2f0ea', '#8c1f2b', '#d9833c', '#e7c34b', '#4f7d4a', '#3e6fb0', '#6b4b8a', '#d47aa0']
const FIRST = ['Maya', 'Leo', 'Priya', 'Sam', 'Ava', 'Kai', 'Noor', 'Diego', 'Mei', 'Theo', 'Zara', 'Omar', 'Iris', 'Jun', 'Lena', 'Ravi', 'Tess', 'Ezra', 'Ines', 'Miles']
const LAST = ['Chen', 'Okafor', 'Patel', 'Rivera', 'Kim', 'Novak', 'Haddad', 'Silva', 'Park', 'Reyes', 'Singh', 'Moreau', 'Tanaka', 'Bauer', 'Costa', 'Adeyemi']
const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)]!
const randomName = () => `${pick(FIRST)} ${pick(LAST)}`
/** A random founder with visible hair: the creator has no hairstyle picker, so bald or shaved starts look broken. */
const newLook = (): Look => {
  const l = randomLook(String(Math.random()), { tech: 0.8 })
  const hair = ['bald', 'none', 'shaved'].includes(l.hair) ? pick(['short', 'long', 'bun', 'curly', 'bob', 'braids'] as const) : l.hair
  return { ...l, hair, hat: 'none', extras: [] }
}

function Creator({ onCancel }: { onCancel?: () => void }) {
  const [look, setLook] = useState<Look>(newLook)
  const [name, setName] = useState(randomName)
  const [dir, setDir] = useState(0)
  const error = useUi((s) => s.error)
  const set = (patch: Partial<Look>) => setLook((l) => ({ ...l, ...patch }))
  useEffect(() => {
    const t = setInterval(() => setDir((d) => (d + 1) % 4), 1400)
    return () => clearInterval(t)
  }, [])
  const create = () => {
    setUi({ error: null })
    net.send({ t: 'create', name: name.trim(), look })
  }
  return (
    <div className="creator">
      <div className="creator-preview">
        <Sprite look={look} size={112} dir={dir} />
        <button className="btn ghost small" onClick={() => setLook(newLook())}>
          Randomize look
        </button>
      </div>
      <div className="col">
        <label className="opt name-opt">
          <span>Name</span>
          <input className="field big" maxLength={18} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim().length >= 2 && create()} />
        </label>
        <div className="opt">
          <span>Skin</span>
          <div className="swatches">
            {SKIN.map((c, i) => (
              <button key={c} className={`sw${look.skin === i ? ' on' : ''}`} style={{ background: c }} onClick={() => set({ skin: i })} aria-label={`Skin ${i + 1}`} />
            ))}
          </div>
        </div>
        <div className="opt">
          <span>Hair</span>
          <div className="swatches">
            {HAIR_COLORS.slice(0, 8).map((c, i) => (
              <button key={c} className={`sw${look.hairColor === i ? ' on' : ''}`} style={{ background: c }} onClick={() => set({ hairColor: i })} aria-label={`Hair color ${i + 1}`} />
            ))}
          </div>
        </div>
        <div className="opt">
          <span>Outfit</span>
          <div className="swatches">
            {OUTFITS.map((c) => (
              <button key={c} className={`sw${look.topColor === c ? ' on' : ''}`} style={{ background: c }} onClick={() => set({ topColor: c })} aria-label="Outfit color" />
            ))}
          </div>
        </div>
        {error && <div className="bad">{error}</div>}
        <button className="btn big board-btn" disabled={name.trim().length < 2} onClick={create}>
          Board the flight
        </button>
        <div className="row">
          <span className="muted small grow">You fly into DAL with nothing but an idea.</span>
          {onCancel && (
            <button className="btn ghost small" onClick={onCancel}>
              Back
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Dallas on a clear day behind the title: the bridge, the pyramid, the tower, the fog. */
function Skyline() {
  const url = useMemo(() => {
    const W = 384
    const H = 216
    const p = new Pix(W, H)
    // Sky: a warm Dallas sunrise, teal high up and coral at the horizon.
    const stops = [hex('#2f8a8f'), hex('#5fb3ae'), hex('#f0b98a'), hex('#ff9f6e'), hex('#ffd9a8')]
    for (let y = 0; y < 156; y++) {
      const t = (y / 156) * (stops.length - 1)
      const i = Math.min(stops.length - 2, Math.floor(t))
      const f = t - i + (((y * 7) % 3) - 1) * 0.04
      p.rect(0, y, W, 1, mix(stops[i]!, stops[i + 1]!, Math.max(0, Math.min(1, f))))
    }
    p.disc(318, 110, 20, hex('#ffe8b0'))
    p.disc(318, 110, 16, hex('#fff6d8'))
    const hill = (y: number, c: number, seed: number, amp: number) => {
      for (let x = 0; x < W; x++) {
        const h = y + Math.round(Math.sin(x / 31 + seed) * amp + Math.sin(x / 9 + seed * 2) * 2)
        p.rect(x, h, 1, H - h, c)
      }
    }
    hill(150, hex('#356a5e'), 1, 8)
    hill(156, hex('#2a574c'), 2, 3)
    // Downtown Dallas: the skyline, Old Red Courthouse dome and the Reunion Tower.
    const blocks = [214, 234, 250, 262, 276, 286, 300, 316, 330, 344, 362, 376]
    blocks.forEach((x, i) => {
      const h = 30 + ((i * 41) % 40)
      p.rect(x, 160 - h, 13, h + 40, i % 2 ? hex('#d8cbb4') : hex('#a9c0bd'))
      p.rect(x, 160 - h, 2, h + 40, i % 2 ? hex('#eadfc9') : hex('#c4d6d3'))
      for (let wy = 160 - h + 4; wy < 156; wy += 5) for (let wx = x + 3; wx < x + 11; wx += 4) p.rect(wx, wy, 2, 2, (wx * 13 + wy * 7) % 5 < 2 ? hex('#ffd9a8') : hex('#4f8683'))
    })
    // Bank of America Plaza: glass with a stepped crown.
    p.rect(292, 62, 16, 98, hex('#9fc4c8'))
    p.rect(294, 56, 12, 6, hex('#b9d6d8'))
    p.rect(296, 51, 8, 5, hex('#cfe4e5'))
    // Reunion Tower: tall slim tower.
    p.rect(266, 48, 10, 112, hex('#bfd0cf'))
    p.rect(268, 48, 2, 112, hex('#e6efee'))
    // Old Red Courthouse: pink granite with a dome topped by a star.
    p.rect(188, 132, 42, 28, hex('#dfae8c'))
    p.rect(188, 132, 42, 3, hex('#efc7a8'))
    p.ellipse(209, 128, 15, 12, hex('#e6b896'))
    p.rect(208, 108, 2, 8, hex('#8f6a52'))
    p.set(208, 107, hex('#ffd98a'))
    p.set(209, 107, hex('#ffd98a'))
    // Trinity River Bridge: low arches over White Rock Lake.
    const stone = hex('#d9c7a3')
    const shade = hex('#b39a72')
    p.rect(0, 140, 178, 4, stone)
    for (const cx of [36, 86, 136]) {
      for (let dx = -22; dx <= 22; dx++) {
        const y = 144 + Math.round((1 - (dx / 22) ** 2) * 10)
        p.rect(cx + dx, y, 1, 160 - y, shade)
      }
    }
    p.rect(0, 143, 178, 1, shade)
    // The bats come out at dusk.
    for (const [bx, by] of [[54, 128], [62, 124], [70, 129], [96, 126], [104, 131], [150, 127]]) {
      p.set(bx, by, hex('#3a3138'))
      p.set(bx - 1, by - 1, hex('#3a3138'))
      p.set(bx + 1, by - 1, hex('#3a3138'))
    }
    // White Rock Lake, with the morning haze.
    p.rect(0, 160, W, H - 160, hex('#1f5c63'))
    for (let y = 162; y < H; y += 3) for (let x = (y * 5) % 11; x < W; x += 11) p.rect(x, y, 4, 1, hex('#3f8a8f'))
    for (let i = 0; i < 9; i++) p.ellipse(20 + i * 44, 151 + (i % 3) * 3, 40, 6, hex('#ffe6c4', 120))
    return pixToDataUrl(p, 1)
  }, [])
  return <img className="title-sky pix" src={url} alt="" />
}
