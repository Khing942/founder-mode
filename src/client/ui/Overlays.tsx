// Moments that take the screen: time skipped (a spinning clock, the results ticking in), a reward,
// a new objective. The hospital and jail cards. The landing tutorial. Toasts and fades.
import { useEffect, useLayoutEffect, useState } from 'react'
import { money } from '../game'
import { net } from '../net'
import { answerConfirm, dropMoment, getUi, introOn, type Moment, setUi, touchCopy, useUi } from '../store'
import { openApp, untilLabel, useAct } from './act'
import { cashOf } from './Hud'
import { icon } from './icons'
import { openTycoon, useTycoonView } from './Tycoon'
import type { TycoonView } from '../../shared/tycoon'

export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => net.now())
  useEffect(() => {
    const t = setInterval(() => setNow(net.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

export function Moments() {
  const head = useUi((s) => s.moments[0] ?? null)
  if (!head) return null
  if (head.kind === 'skip') return <SkipMoment key={head.id} m={head} />
  if (head.kind === 'reward') return <RewardMoment key={head.id} m={head} />
  return <ObjectiveMoment key={head.id} m={head} />
}

const SKIP_TITLE: Record<string, (h: number) => string> = {
  work: (h) => `Worked a ${h}-hour shift`,
  build: (h) => `Built for ${h} hours`,
  hospital: (h) => `${h} hours in hospital`,
  jail: (h) => `${h} hours in a cell`,
  court: (h) => `${h} hours until court`,
  wait: (h) => `${h} hours later`,
}

function SkipMoment({ m }: { m: Extract<Moment, { kind: 'skip' }> }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    const step = setInterval(() => setShown((n) => n + 1), 260)
    const end = setTimeout(() => dropMoment(m.id), 1700 + Math.min(m.lines.length, 6) * 260)
    return () => {
      clearInterval(step)
      clearTimeout(end)
    }
  }, [m.id, m.lines.length])
  const turns = Math.max(2, Math.min(12, Math.round(m.hours / 2)))
  return (
    <div className="moment-wrap" onClick={() => dropMoment(m.id)}>
      <div className="skip-card">
        <div className="clock-face" style={{ ['--turns' as string]: turns }}>
          <i className="hand hour" />
          <i className="hand minute" />
          <b />
        </div>
        <h2>{(SKIP_TITLE[m.activity] ?? SKIP_TITLE.wait!)(m.hours)}</h2>
        <div className="skip-lines">
          {m.lines.slice(0, 6).map((l, i) => (
            <div key={i} className={`skip-line${i < shown ? ' in' : ''}${l.startsWith('−') || l.startsWith('-') ? ' bad' : l.startsWith('+') ? ' good' : ''}`}>
              {l}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function RewardMoment({ m }: { m: Extract<Moment, { kind: 'reward' }> }) {
  useEffect(() => {
    // A system's first appearance stays long enough to read its line.
    const t = setTimeout(() => dropMoment(m.id), m.intro ? 6500 : 3000)
    return () => clearTimeout(t)
  }, [m.id])
  return (
    <div className={`reward${m.intro ? ' intro' : ''}`} onClick={() => dropMoment(m.id)}>
      {!m.intro && <div className="burst" />}
      <img className="pix star" src={icon(m.intro ? 'alert' : 'star', 4)} alt="" />
      <div className="reward-body">
        <b>{m.title}</b>
        {m.lines.slice(0, 4).map((l, i) => (
          <span key={i} style={{ animationDelay: `${0.15 + i * 0.12}s` }}>
            {l}
          </span>
        ))}
      </div>
    </div>
  )
}

function ObjectiveMoment({ m }: { m: Extract<Moment, { kind: 'objective' }> }) {
  useEffect(() => {
    const t = setTimeout(() => dropMoment(m.id), 2800)
    return () => clearTimeout(t)
  }, [m.id])
  return (
    <div className="moment-wrap objective-take" onClick={() => dropMoment(m.id)}>
      <div className="take-card">
        <span className="take-kicker">
          {m.kicker ?? `New objective · ${m.index + 1}/${m.total}`}
        </span>
        <h1>{m.title}</h1>
        <p>{m.how}</p>
        {m.reward && <span className="obj-reward big">{m.reward}</span>}
      </div>
    </div>
  )
}

/** In hospital: the bill, the time left, and a way out. */
export function HospitalCard() {
  const h = useUi((s) => s.me?.hospital ?? null)
  const insured = useUi((s) => !!s.me?.insurance.health)
  const now = useNow()
  const [busy, run] = useAct()
  if (!h) return null
  const total = Math.max(1, h.until - h.admitted)
  const done = Math.min(1, Math.max(0, (now - h.admitted) / total))
  return (
    <div className="lock-wrap">
      <div className="box lock-card">
        <img className="pix lock-icon" src={icon('debt', 5)} alt="" />
        <h2>{h.name}</h2>
        <p>
          You {h.reason}. Bill {money(h.bill)}
          {h.paid < h.bill ? `: you paid ${money(h.paid)}, the rest is covered or owed.` : '.'}
        </p>
        <div className="lock-progress">
          <i style={{ width: `${done * 100}%` }} />
        </div>
        <span className="muted">Discharged {untilLabel(h.until)}</span>
        <div className="row center">
          <button className="btn" disabled={busy} onClick={() => void run('skip', { activity: 'hospital' }, true)}>
            Fast-forward
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => void run('hospital_leave')}>
            Check out now
          </button>
          {!insured && (
            <button className="btn ghost" onClick={() => openApp('oscar')}>
              Get Oscar
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Busted: a few minutes in a cell (bail only for stays from before fines), and the fine to contest. */
export function JailCard() {
  const jail = useUi((s) => s.fta.crime?.jail ?? null)
  const old = useUi((s) => s.me?.jail ?? null)
  const cs = useUi((s) => s.fta.crime?.case ?? null)
  const cash = useUi((s) => cashOf(s.hud))
  const phone = useUi((s) => s.phone)
  useNow()
  const [busy, run] = useAct()
  if ((!jail && !old) || phone) return null
  const charge = jail?.charge ?? old!.charge
  const bail = jail?.bail ?? old!.bail
  const until = jail?.releaseAt ?? old!.until
  return (
    <div className="lock-wrap jail">
      <div className="box lock-card">
        <div className="bars-art" />
        <h2>Hall of Justice</h2>
        <p>Booked for {charge}.</p>
        <span className="muted">Released {untilLabel(until)}</span>
        {cs && cs.status !== 'closed' && <span className="muted">{cs.bailPaid ? `Fined ${money(cs.bailPaid)}: contest it in court and it comes back if you win.` : `Charges: ${cs.charges.join(', ')}.`}</span>}
        <div className="row center">
          {bail > 0 && bail < 1e9 && (
            <button className="btn" disabled={busy || cash < bail} onClick={() => void run(jail ? 'post_bail' : 'bail')}>
              Post bail {money(bail)}
            </button>
          )}
          {jail && (
            <button className="btn ghost" disabled={busy} onClick={() => void run('jail_wait', {}, true)}>
              Wait it out
            </button>
          )}
          {cs && cs.status !== 'closed' && (
            <button className="btn ghost" onClick={() => openApp('court')}>
              Court
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

interface TourStep {
  at: string | null
  title: string
  text: string
  touch?: string
  /** A step that waits for the player to do it (the tour moves on by itself). */
  until?: (v: TycoonView | null) => boolean
}

/** The first minute: what the game is, what each number means, and the first money made, one spotlight at a time. */
const TUTORIAL: TourStep[] = [
  { at: null, title: 'Make as much money as you can', text: 'You land in Dallas with nothing but an idea. Sell it to people, spend what you make on things that make every sale bigger, and become the richest founder in the city.' },
  { at: 'ty-cash', title: 'Your cash', text: 'You start with $0. Everything you buy comes out of this.' },
  { at: 'ty-site', title: 'First, something to sell', text: 'Tap "Build my website". It’s free and takes one tap.', until: (v) => !!v?.site },
  { at: 'ty-rate', title: 'What a sale brings', text: 'Each sale earns about this much. A better home, a better office, engineers and the product all make it bigger.' },
  { at: 'ty-sell', title: 'Sell to people', text: 'Walk up to anyone and press F, then pick what to say: one line always fits them best. Offices pay the most. A place gets tired of you, so keep moving: Go takes you somewhere fresh.' },
  { at: 'objective', title: 'One goal at a time', text: 'Your next goal is always up here, and a glowing ring shows where to tap. First: make a sale.' },
  { at: null, title: 'Then go', text: 'WASD to walk, Shift to sprint, F to talk.', touch: 'Drag the stick to walk, the big button to talk.' },
]
/** Bumped when the tour changes, so everyone sees the new one once. */
const TUT_KEY = 'fta.tutorial.money'

/** Starts the landing tutorial once per browser, after the screen is clear. */
export function useTutorialStart(): void {
  // Only on a clear screen: no card, app, panel, deal or conversation in the way.
  const ready = useUi((s) => !!s.me && !introOn(s) && !s.moments.length && !s.me.hospital && !s.phone && !s.panel && !s.neg && !s.dialog)
  useEffect(() => {
    if (!ready) return
    let done = false
    try {
      done = localStorage.getItem(TUT_KEY) === '1'
    } catch {
      /* storage blocked */
    }
    if (!done) {
      const t = setTimeout(() => {
        if (getUi().tutorial !== null) return
        openTycoon(true)
        setUi({ tutorial: 0 })
      }, 600)
      return () => clearTimeout(t)
    }
  }, [ready])
}

function endTutorial(): void {
  setUi({ tutorial: null })
  try {
    localStorage.setItem(TUT_KEY, '1')
  } catch {
    /* storage blocked */
  }
}

export function replayTutorial(): void {
  openTycoon(true)
  setUi({ tutorial: 0, phone: null })
}

export function Tutorial() {
  const step = useUi((s) => s.tutorial)
  // An app or a panel opened mid-tour: step aside until it's closed.
  const covered = useUi((s) => !!(s.phone || s.panel || s.neg || s.dialog))
  const touch = useUi((s) => s.touch)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const v = useTycoonView()
  const t = step === null ? null : TUTORIAL[step]
  const next = () => step !== null && (step + 1 >= TUTORIAL.length ? endTutorial() : setUi({ tutorial: step + 1 }))
  // A step the player does themselves (build the site): the tour moves on once it's done.
  const waiting = !!t?.until && !t.until(v)
  useEffect(() => {
    if (step !== null && t?.until && t.until(v)) next()
  }, [step, v?.site])
  useLayoutEffect(() => {
    if (!t?.at) return setRect(null)
    const find = () => {
      const el = document.querySelector(`[data-tut="${t.at}"]`) ?? (t.at === 'company' ? document.querySelector('[data-tut="vitals"]') : null)
      setRect(el ? el.getBoundingClientRect() : null)
    }
    find()
    // Panel controls appear and move (the site card turns into the live one): keep finding it.
    const id = setInterval(find, 400)
    window.addEventListener('resize', find)
    return () => {
      clearInterval(id)
      window.removeEventListener('resize', find)
    }
  }, [t?.at])
  useEffect(() => {
    if (step === null) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Enter') next()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [step])
  if (step === null || !t || covered) return null
  // The bubble sits below targets in the top half, above those in the bottom half, always on screen.
  const w = Math.min(340, window.innerWidth - 24)
  let style: React.CSSProperties = { left: '50%', top: '42%', width: w, transform: 'translate(-50%, -50%)' }
  let arrow = ''
  if (rect) {
    const below = rect.top + rect.height / 2 < window.innerHeight / 2
    const cx = Math.min(window.innerWidth - w / 2 - 12, Math.max(w / 2 + 12, rect.left + rect.width / 2))
    style = below ? { left: cx, top: rect.bottom + 18, width: w, transform: 'translateX(-50%)' } : { left: cx, top: rect.top - 18, width: w, transform: 'translate(-50%, -100%)' }
    arrow = below ? 'up' : 'down'
  }
  return (
    <>
      {rect ? <div className="tut-ring" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }} /> : <div className="tut-dim" />}
      <div className={`box tut ${arrow}`} style={style}>
        <span className="muted small">
          {step + 1}/{TUTORIAL.length}
        </span>
        <b>{t.title}</b>
        <p>{touch && t.touch ? t.touch : touchCopy(t.text)}</p>
        <div className="row">
          {waiting ? (
            <span className="small gold">Tap the highlighted button</span>
          ) : (
            <button className="btn small" onClick={next}>
              {step + 1 >= TUTORIAL.length ? 'Play' : 'Next'}
            </button>
          )}
          <button className="btn ghost small" onClick={endTutorial}>
            Skip
          </button>
        </div>
      </div>
    </>
  )
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts)
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`box toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  )
}

export function Fade() {
  const fade = useUi((s) => s.fade)
  if (!fade) return null
  return <div className="fade">{fade}</div>
}

/** A question in the game's own style, with what it costs, instead of the browser's confirm. */
export function ConfirmCard() {
  const ask = useUi((s) => s.ask)
  useEffect(() => {
    if (!ask) return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        answerConfirm(true)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [ask])
  if (!ask) return null
  return (
    <div className="modal-wrap confirm-wrap" onPointerDown={(e) => e.target === e.currentTarget && answerConfirm(false)}>
      <div className="box confirm-card">
        <h2>{ask.title}</h2>
        {ask.lines.length > 0 && (
          <ul className="confirm-lines">
            {ask.lines.map((l, i) => (
              <li key={i} className={/^(costs|bills|severance)|−|-\$/i.test(l) ? 'bad' : /^wages|\+/.test(l) ? 'good' : /stops early/.test(l) ? 'warn' : ''}>
                {l}
              </li>
            ))}
          </ul>
        )}
        <div className="row">
          <button className={`btn big grow${ask.danger ? ' red' : ''}`} onClick={() => answerConfirm(true)} autoFocus>
            {ask.cta}
          </button>
          <button className="btn ghost big" onClick={() => answerConfirm(false)}>
            Not now
          </button>
        </div>
      </div>
    </div>
  )
}
