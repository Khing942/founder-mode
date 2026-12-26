// The street-play overlays, mounted once over the game (GameView): the lockpick, window, safe and
// jimmy minigames, what you're carrying, the gig timer, the focus group, a find's story, Midnight
// Runners and the alarm. A door's rows live in the door's picker (EntryPicker); gigs are listed
// in the DoorDash app's Dash tab.
import { introduce } from '../intros'
import { useEffect, useRef, useState } from 'react'
import { money } from '../../game'
import { net } from '../../net'
import { heist } from '../../heist'
import { Choices, useDrafts } from '../apps/kit'
import { midnightRunners } from '../../runners'
import { touchCopy, useUi } from '../../store'
import { gigs, quitGig } from './gigs'
import { sfx } from './sound'
import { type Minigame, setMuted, setPlay, usePlay } from './state'
import { HEIST_STEPS, type HeistStep, lockArc, lockPins } from '../../../shared/play'
import './play.css'

export function PlayLayer() {
  // The chips step aside while an app, a card or a conversation is open.
  const covered = useUi((s) => !!(s.phone || s.panel || s.dialog || s.neg))
  // Your first break-in opens the heist board: say so then.
  const brokeIn = usePlay((s) => (s.view?.lockXp ?? 0) > 0 || (s.view?.lockLevel ?? 1) > 1)
  useEffect(() => {
    if (brokeIn) introduce('heists')
  }, [brokeIn])
  return (
    <>
      <Alarm />
      <MiniGame />
      {!covered && (
        <>
          <Carry />
          <GigHud />
          <HeistHud />
          <Runners />
          <Found />
        </>
      )}
      <Con />
      <Focus />
    </>
  )
}

// ---------------------------------------------------------------- minigames

function MiniGame() {
  const g = usePlay((s) => s.game)
  if (!g) return null
  return (
    <div className="pl-game-wrap">
      <div className="pl-game box">{g.kind === 'lock' ? <Lock g={g} /> : g.kind === 'window' ? <Window g={g} /> : g.kind === 'safe' ? <Safe g={g} /> : <Jimmy g={g} />}</div>
    </div>
  )
}

/** Animation time in seconds while mounted. */
function useClock(): number {
  const [t, setT] = useState(0)
  useEffect(() => {
    let raf = 0
    const t0 = performance.now()
    const tick = () => {
      setT((performance.now() - t0) / 1000)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return t
}

function useKeys(on: boolean, fn: (e: KeyboardEvent) => void): void {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!on) return
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return
      ref.current(e)
      e.stopPropagation()
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [on])
}

/** Space, F or Enter does the move (E is the inventory's). */
const isAct = (e: KeyboardEvent) => e.code === 'Space' || e.code === 'KeyF' || e.key === 'Enter'

/** A needle sweeps the dial; press when it's in the gold arc to set each pin. Three misses and the pick breaks. */
function Lock({ g }: { g: Extract<Minigame, { kind: 'lock' }> }) {
  const t = useClock()
  const pins = lockPins(g.security)
  const arc = lockArc(g.security, g.level)
  const [set, setSet] = useState(0)
  const [misses, setMisses] = useState(0)
  const [target, setTarget] = useState(0.35)
  const [flash, setFlash] = useState('')
  const speed = 0.55 + g.security * 0.12 + set * 0.08
  const pos = (t * speed) % 1
  const hit = () => {
    const d = Math.min(Math.abs(pos - target), 1 - Math.abs(pos - target))
    if (d <= arc / 2) {
      sfx.pin()
      const n = set + 1
      setSet(n)
      setFlash('hit')
      setTarget((target + 0.31 + Math.random() * 0.4) % 1)
      if (n >= pins) setTimeout(() => g.done(1), 250)
    } else {
      sfx.miss()
      const m = misses + 1
      setMisses(m)
      setFlash('miss')
      if (m >= 3) setTimeout(() => g.done(set / pins), 250)
    }
  }
  useKeys(true, (e) => {
    if (e.key === 'Escape') g.done(-1)
    else if (isAct(e) && !e.repeat) hit()
  })
  const R = 70
  const a0 = (target - arc / 2) * Math.PI * 2 - Math.PI / 2
  const a1 = (target + arc / 2) * Math.PI * 2 - Math.PI / 2
  const na = pos * Math.PI * 2 - Math.PI / 2
  return (
    <div className="pl-mini" onPointerDown={hit}>
      <b>Pick the lock</b>
      <svg width="180" height="180" viewBox="-90 -90 180 180" className={`pl-dial ${flash}`} onAnimationEnd={() => setFlash('')}>
        <circle r={R} fill="#122522" stroke="#0b1a17" strokeWidth="8" />
        <path d={`M ${Math.cos(a0) * R} ${Math.sin(a0) * R} A ${R} ${R} 0 0 1 ${Math.cos(a1) * R} ${Math.sin(a1) * R}`} stroke="#ffd34a" strokeWidth="12" fill="none" />
        <line x1="0" y1="0" x2={Math.cos(na) * (R - 4)} y2={Math.sin(na) * (R - 4)} stroke="#fff6e9" strokeWidth="4" />
        <circle r="8" fill="#2b554f" />
      </svg>
      <div className="pl-pins">
        {Array.from({ length: pins }, (_, i) => (
          <i key={i} className={i < set ? 'on' : ''} />
        ))}
      </div>
      <span className="muted small">{touchCopy(`Space when the needle is in gold · picks left ${3 - misses}`)}</span>
    </div>
  )
}

/** Slide the window up: press when the marker is in the green band, twice, before it slams. */
function Window({ g }: { g: Extract<Minigame, { kind: 'window' }> }) {
  const t = useClock()
  const [ups, setUps] = useState(0)
  const [tries, setTries] = useState(0)
  const need = 2 + (g.security >= 3 ? 1 : 0)
  const band = Math.max(0.12, 0.26 - g.security * 0.04)
  const pos = 0.5 + 0.5 * Math.sin(t * (2.2 + g.security * 0.35 + ups * 0.4))
  const center = 0.5
  const hit = () => {
    if (Math.abs(pos - center) <= band / 2) {
      sfx.pin()
      const n = ups + 1
      setUps(n)
      if (n >= need) setTimeout(() => g.done(1), 200)
    } else {
      sfx.miss()
      const m = tries + 1
      setTries(m)
      if (m >= 3) setTimeout(() => g.done(ups / need), 200)
    }
  }
  useKeys(true, (e) => {
    if (e.key === 'Escape') g.done(-1)
    else if (isAct(e) && !e.repeat) hit()
  })
  return (
    <div className="pl-mini" onPointerDown={hit}>
      <b>Slide the window up</b>
      <div className="pl-window">
        <div className="pl-sash" style={{ height: `${70 - (ups / need) * 60}%` }} />
      </div>
      <div className="pl-bar">
        <i className="band" style={{ left: `${(center - band / 2) * 100}%`, width: `${band * 100}%` }} />
        <i className="mark" style={{ left: `${pos * 100}%` }} />
      </div>
      <span className="muted small">{touchCopy(`Space in the green · slips left ${3 - tries}`)}</span>
    </div>
  )
}

const HEX = '0123456789ABCDEF'

/** The safe's keypad cycles; press when it shows the digit the sniffer read off the wires. */
function Safe({ g }: { g: Extract<Minigame, { kind: 'safe' }> }) {
  const t = useClock()
  const [code] = useState(() => Array.from({ length: g.rounds }, () => HEX[Math.floor(Math.random() * 16)]!))
  const [got, setGot] = useState(0)
  const [errs, setErrs] = useState(0)
  const shown = HEX[Math.floor(t * (5 + got * 1.2)) % 16]!
  const hit = () => {
    if (shown === code[got]) {
      sfx.pin()
      const n = got + 1
      setGot(n)
      if (n >= code.length) setTimeout(() => g.done(1), 250)
    } else {
      sfx.miss()
      const m = errs + 1
      setErrs(m)
      if (m >= 3) setTimeout(() => g.done(got / code.length), 250)
    }
  }
  useKeys(true, (e) => {
    if (e.key === 'Escape') g.done(-1)
    else if (isAct(e) && !e.repeat) hit()
  })
  return (
    <div className="pl-mini pl-term" onPointerDown={hit}>
      <b>Crack the safe</b>
      <div className="pl-code">
        {code.map((c, i) => (
          <span key={i} className={i < got ? 'ok' : i === got ? 'now' : ''}>
            {i < got ? c : i === got ? c : '·'}
          </span>
        ))}
      </div>
      <div className="pl-keypad">{shown}</div>
      <span className="muted small">{touchCopy(`Space when the keypad shows the green digit · errors left ${3 - errs}`)}</span>
    </div>
  )
}

/** Hold Space to lean on the crowbar until the door gives. */
function Jimmy({ g }: { g: Extract<Minigame, { kind: 'jimmy' }> }) {
  const [p, setP] = useState(0)
  const held = useRef(false)
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const tick = () => {
      const now = performance.now()
      const dt = (now - last) / 1000
      last = now
      setP((v) => {
        const n = Math.max(0, Math.min(1, v + (held.current ? dt / g.secs : -dt / (g.secs * 2))))
        if (n >= 1 && v < 1) setTimeout(() => g.done(1), 100)
        return n
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const up = (e: KeyboardEvent) => {
      if (isAct(e)) held.current = false
    }
    window.addEventListener('keyup', up)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keyup', up)
    }
  }, [g])
  useKeys(true, (e) => {
    if (e.key === 'Escape') g.done(-1)
    else if (isAct(e)) held.current = true
  })
  return (
    <div className="pl-mini" onPointerDown={() => (held.current = true)} onPointerUp={() => (held.current = false)} onPointerLeave={() => (held.current = false)} onPointerCancel={() => (held.current = false)}>
      <b>Jimmy the back door</b>
      <div className="pl-bar big">
        <i className="fill" style={{ width: `${p * 100}%` }} />
      </div>
      <span className="muted small">{touchCopy('Hold Space to pry')}</span>
    </div>
  )
}

// ---------------------------------------------------------------- carrying, gigs, finds

function Carry() {
  const c = usePlay((s) => s.carry)
  if (!c || c.gig) return null
  return (
    <div className="pl-chip-bar box">
      Carrying <b>{c.name}</b> · slower · <kbd>F</kbd> put down
    </div>
  )
}

function GigHud() {
  const gig = usePlay((s) => s.view?.gig ?? null)
  const streak = usePlay((s) => s.view?.streak ?? 0)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!gig) return
    const id = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(id)
  }, [gig])
  if (!gig) return null
  const left = Math.max(0, Math.round((gig.deadline - net.now()) / 1000))
  const total = (gig.deadline - gig.startedAt) / 1000
  const next = gig.kind === 'flyer' ? `${gig.stops.length - gig.done.length} doors left` : gig.kind === 'focus' ? (gig.done.length ? 'In session' : `Go to ${gig.stops[0]!.name}`) : gig.done.length ? `Drop at ${gig.stops[1]!.name}` : `${gig.kind === 'dash' ? 'Pick up at' : 'Lift it at'} ${gig.stops[0]!.name}`
  const tip = left > 0 ? Math.round(gig.tipMax * Math.min(1, (left / total) * 2)) : 0
  return (
    <div className="pl-gig box">
      <div className="pl-gig-top">
        <b>{gig.title}</b>
        <span className={left < 15 ? 'bad' : ''}>{left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'late'}</span>
      </div>
      <div className="small">{next}</div>
      <div className="small muted">
        {money(gig.pay)}
        {gig.tipMax ? ` + ${money(tip)} tip` : ''}
        {streak ? ` · streak ×${streak + 1} (+${Math.min(50, streak * 10)}%)` : ''} ·{' '}
        <button className="pl-link" onClick={() => void quitGig()}>
          drop it
        </button>
      </div>
    </div>
  )
}

function Focus() {
  const f = usePlay((s) => s.focus)
  const [answers, setAnswers] = useState<string[]>([])
  const [, tick] = useState(0)
  useEffect(() => {
    if (!f) return setAnswers([])
    const id = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(id)
  }, [f])
  const q = f?.questions[answers.length]?.split('|')
  const wait = f ? Math.max(0, Math.ceil((f.until - net.now()) / 1000)) : 0
  useKeys(!!f, (e) => {
    const n = Number(e.key)
    if (q && n >= 1 && n < q.length) setAnswers([...answers, q[n]!])
    else if (!q && !wait && isAct(e)) void gigs.answer(answers)
  })
  if (!f) return null
  return (
    <div className="pl-card box" role="dialog" aria-label="Focus group">
      <div className="pl-card-head">
        <b>Focus group</b>
        <span className="muted">Question {Math.min(3, answers.length + 1)} of 3</span>
      </div>
      {q ? (
        <>
          <div className="pl-q">{q[0]}</div>
          {q.slice(1).map((a, i) => (
            <button key={a} className="pl-row" onClick={() => setAnswers([...answers, a])}>
              <kbd>{i + 1}</kbd>
              <span className="pl-row-main">
                <b>{a}</b>
              </span>
            </button>
          ))}
        </>
      ) : (
        <button className="btn green" disabled={wait > 0} onClick={() => void gigs.answer(answers)}>
          {wait > 0 ? `The moderator wraps up… ${wait}s` : 'Collect your pay'}
        </button>
      )}
    </div>
  )
}

function Found() {
  const f = usePlay((s) => s.found)
  const p = usePlay((s) => s.paid)
  useEffect(() => {
    if (f?.found === 1) introduce('finds')
  }, [f?.found])
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setTimeout(() => tick((n) => n + 1), 6000)
    return () => clearTimeout(id)
  }, [f, p])
  const now = Date.now()
  return (
    <>
      {f && now - f.at < 6000 && (
        <div className="pl-found box">
          <div className="pl-found-n">
            Discovered {f.found}/{f.total}
          </div>
          <b>{f.name}</b>
          <div className="small">{f.line}</div>
          {f.reward && <div className="small good">{f.reward}</div>}
        </div>
      )}
      {p && now - p.at < 5000 && (
        <div className="pl-found box paid">
          <b>{p.title}</b>
          <div className="small good">{p.lines.join(' · ')}</div>
        </div>
      )}
    </>
  )
}

function Runners() {
  const mr = usePlay((s) => s.mr)
  const muted = usePlay((s) => s.muted)
  if (!mr || (!mr.near && !mr.joined)) return null
  return (
    <div className="pl-mr box">
      <b>Midnight Runners</b>
      <span className="small">{mr.line}</span>
      {mr.joined ? (
        <span className="small good">
          Running · {mr.checkins}/{mr.stops} stops ·{' '}
          <button className="pl-link" onClick={() => void midnightRunners.leave()}>
            leave
          </button>
        </span>
      ) : (
        <button className="pl-link small" onClick={() => void midnightRunners.join()}>
          <kbd>F</kbd> join the pack
        </button>
      )}
      <button className="pl-link small" onClick={() => setMuted(!muted)}>
        {muted ? '🔇 music off' : '🔊 music on'}
      </button>
    </div>
  )
}

function Alarm() {
  const on = usePlay((s) => s.alarm)
  return on ? <div className="pl-alarm" /> : null
}


const STEP_TITLE: Record<HeistStep, string> = { case: 'Case it from the street', badge: 'Get a badge (Hacker app, or a bar)', in: 'Swipe in after 5pm', grab: 'Grab the prize', out: 'Get out' }

/** The caper in progress: its steps, ticked off, and the time left. */
function HeistHud() {
  const h = usePlay((s) => s.view?.heist ?? null)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!h) return
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [h])
  if (!h) return null
  const at = HEIST_STEPS.indexOf(h.step)
  const left = Math.max(0, Math.round((h.deadline - net.now()) / 1000))
  return (
    <div className="pl-gig pl-heist box">
      <div className="pl-gig-top">
        <b>The {h.name} job</b>
        <span className={left < 60 ? 'bad' : ''}>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}</span>
      </div>
      {HEIST_STEPS.map((st, i) => (
        <div key={st} className={`small heist-step${i < at ? ' done' : i === at ? ' now' : ''}`}>
          {i < at ? '✓' : i === at ? '▸' : '·'} {STEP_TITLE[st]}
        </div>
      ))}
      <div className="small muted">
        {h.prize.name} ·{' '}
        <button className="pl-link" onClick={() => void net.act('heist_quit')}>
          walk away
        </button>
      </div>
    </div>
  )
}

/** The con at the bar: one line (tapped, or your own) to someone who has a badge. */
function Con() {
  const con = usePlay((s) => s.con)
  const [line, setLine] = useState('')
  const [busy, setBusy] = useState(false)
  const lines = useDrafts(con ? 'con' : null)
  useKeys(!!con, (e) => {
    if (e.key === 'Escape') setPlay({ con: null })
  })
  if (!con) return null
  const say = async (text: string) => {
    if (text.trim().length < 12 || busy) return
    setBusy(true)
    await heist.con(text.trim())
    setBusy(false)
    setLine('')
  }
  const send = () => say(line)
  return (
    <div className="pl-card box" role="dialog" aria-label="The con">
      <div className="pl-card-head">
        <b>Someone from {con.name}, two drinks in</b>
        <span className="muted">Their badge is clipped to their belt. Get them to lend it.</span>
      </div>
      <Choices
        options={lines}
        busy={busy}
        onPick={say}
        other={
          <>
            <textarea className="pl-con" rows={2} value={line} autoFocus placeholder="“Hey, I think I left my laptop charger in your lobby…”" onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), void send())} />
            <button className="btn green" disabled={busy || line.trim().length < 12} onClick={() => void send()}>
              {busy ? 'They’re thinking…' : 'Say it'}
            </button>
          </>
        }
      />
      <div className="row">
        <button className="btn ghost" onClick={() => setPlay({ con: null })}>
          Leave them be
        </button>
      </div>
    </div>
  )
}
