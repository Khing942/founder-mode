import { useEffect, useRef, useState } from 'react'
import { Game, wornLook } from '../game'
import { net } from '../net'
import { steal as quickTheft } from '../steal'
import { getUi, introOn, lockedIn, setUi, useUi } from '../store'
import { AppPanel } from './apps'
import { NegotiationPanel } from './apps/negotiate'
import { Dialog } from './Dialog'
import { Effects } from './Effects'
import { EntryPicker } from './EntryPicker'
import { Flight } from './Flight'
import { DecorBar } from './Furnish'
import { Hotbar, Inventory } from './Hotbar'
import { Hud, Prompt } from './Hud'
import { pressAction, useGameKeys } from './keys'
import { cardHere } from './places'
import { Fade, HospitalCard, JailCard, Moments, Toasts, Tutorial, useTutorialStart } from './Overlays'
import { Panels } from './Panels'
import { usePlaceWatch } from './PlaceCard'
import { PlayLayer } from './play/PlayLayer' // play:
import { Spotlight, Tycoon, useTycoonOpen } from './Tycoon'

export let game: Game | null = null

export function GameView() {
  const ref = useRef<HTMLCanvasElement>(null)
  const me = useUi((s) => s.me)
  const flying = useUi((s) => introOn(s))
  const locked = useUi((s) => lockedIn(s))
  const touch = useUi((s) => s.touch)
  const phone = useUi((s) => s.mobile)
  const connected = useUi((s) => s.connected)
  const tyOpen = useTycoonOpen()
  useGameKeys()
  useTutorialStart()
  usePlaceWatch()
  useEffect(() => {
    if (!ref.current) return
    const g = new Game(ref.current)
    game = g
    // For scripted play-testing and debugging from the console.
    ;(window as unknown as { pixelworld: unknown }).pixelworld = { game: g, net, getUi, setUi }
    const st = getUi()
    if (st.me) {
      g.start(st.me, st.company)
      g.me.look = wornLook(st.me)
    }
    return () => {
      g.stop()
      game = null
    }
  }, [me?.id])
  return (
    <div className={`game${touch ? ' touch' : ''}${phone ? ' phone' : ''}${tyOpen && !flying ? ' ty-open' : ''}`}>
      <canvas ref={ref} className="world" />
      {flying ? (
        <Flight />
      ) : (
        <>
          <Hud />
          <Tycoon />
          <Spotlight />
          <Prompt />
          <DecorBar />
          <Hotbar />
          <Chat />
          {touch && <Touch />}
          <Panels />
          <EntryPicker />
          <Dialog />
          {locked && (
            <>
              <HospitalCard />
              <JailCard />
            </>
          )}
          <Inventory />
          <AppPanel />
          <NegotiationPanel />
          <Tutorial />
          <Moments />
        </>
      )}
      {!connected && <div className="box reconnecting">Reconnecting…</div>}
      <Toasts />
      {!flying && <Effects />}
      {!flying && <PlayLayer />} {/* play: minigames, carrying, gigs, finds, Midnight Runners */}
      <Fade />
    </div>
  )
}

const cap = (w: string) => w[0]!.toUpperCase() + w.slice(1)

/** A prompt's verb for the action button: "Talk to Ravi" → "Talk", "Get off at the next stop" → "Get off". */
function verbOf(prompt: string): string {
  const w = prompt.match(/[A-Za-z]+/g) ?? []
  if (!w[0]) return 'Use'
  // "Ask to pull over" → "Pull over"
  if (/^ask$/i.test(w[0]) && /^to$/i.test(w[1] ?? '') && w[2]) return w[3] && /^(off|on|out|in|up|over)$/i.test(w[3]) ? `${cap(w[2])} ${w[3]}` : cap(w[2])
  return w[1] && /^(off|on|out|in|up|over)$/i.test(w[1]) ? `${w[0]} ${w[1]}` : w[0].slice(0, 8)
}

/**
 * Touch: a thumb stick (bottom left; it centres where your thumb lands), the action button that
 * says what it does, Run (a toggle), and chat. Tap the street to walk there; pinch to zoom.
 */
function Touch() {
  const zone = useRef<HTMLDivElement>(null)
  const base = useRef<HTMLDivElement>(null)
  const knob = useRef<HTMLElement>(null)
  const prompt = useUi((s) => s.prompt)
  useUi((s) => s.area)
  const card = !prompt ? cardHere() : null
  const chatOpen = useUi((s) => s.chatOpen)
  const [run, setRun] = useState(false)
  useEffect(() => {
    const el = zone.current!
    let R = 46
    let id: number | null = null
    let cx = 0
    let cy = 0
    const place = (x: number, y: number) => {
      if (base.current) base.current.style.transform = `translate(${x - R}px, ${y - R}px)`
    }
    // Analog stick: a small push walks slowly, a full push walks normally and auto-runs near the edge.
    const move = (e: PointerEvent) => {
      const dx = (e.clientX - cx) / R
      const dy = (e.clientY - cy) / R
      const dist = Math.hypot(dx, dy)
      const dead = 0.16
      const mag = Math.max(0, Math.min(1, (dist - dead) / (0.82 - dead)))
      const ux = dist > 0.0001 ? dx / dist : 0
      const uy = dist > 0.0001 ? dy / dist : 0
      if (game) game.input.stick = { x: ux * mag, y: uy * mag }
      if (knob.current) knob.current.style.transform = `translate(${ux * mag * R * 0.58}px, ${uy * mag * R * 0.58}px)`
    }
    const down = (e: PointerEvent) => {
      if (id !== null) return
      e.preventDefault()
      id = e.pointerId
      el.setPointerCapture(e.pointerId)
      const r = el.getBoundingClientRect()
      const size = base.current?.getBoundingClientRect().width ?? 92
      R = size / 2
      cx = e.clientX
      cy = e.clientY
      place(cx - r.left, cy - r.top)
      el.classList.add('held')
      move(e)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      id = null
      if (game) game.input.stick = { x: 0, y: 0 }
      if (knob.current) knob.current.style.transform = ''
      if (base.current) base.current.style.transform = ''
      el.classList.remove('held')
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', (e) => e.pointerId === id && move(e))
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    return () => {
      if (game) game.input.stick = { x: 0, y: 0 }
    }
  }, [])
  useEffect(() => {
    if (game) game.input.sprint = run
    return () => {
      if (game) game.input.sprint = false
    }
  }, [run])
  // The keyboard's held keys: G breaks into the car (or takes the robotaxi, or pockets something off a shelf) in front of you; Space is the handbrake.
  const driving = useUi((s) => !!s.car)
  const steal = prompt && /hold G/i.test(prompt) ? (/take it/i.test(prompt) ? 'Take it' : /to steal/i.test(prompt) ? 'Steal' : 'Break in') : null
  // A parked car's only move is the hold: the action button has nothing of its own to do there.
  const holdOnly = steal === 'Break in'
  const label = prompt && !holdOnly ? verbOf(prompt) : card ? 'Do' : 'Use'
  return (
    <>
      <div className="stick-zone" ref={zone}>
        <div className="joystick" ref={base}>
          <i ref={knob} />
        </div>
      </div>
      <div className="touch-pad">
        <button className={`tbtn chat-btn${chatOpen ? ' on' : ''}`} aria-label="Chat" onClick={() => (document.querySelector('[data-chat]') as HTMLInputElement | null)?.focus()}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M4 5h16v11H9l-5 4z" fill="currentColor" />
          </svg>
        </button>
        <button className={`tbtn run-btn${run ? ' on' : ''}`} aria-pressed={run} onClick={() => setRun(!run)}>
          Run
        </button>
        {steal && <HoldButton code="KeyG" label={steal} progress={() => Math.max(game?.drive.steal ?? 0, quickTheft.progress())} />}
        {driving && !steal && <HoldButton code="Space" label="Brake" />}
        <button className={`action-btn${(prompt && !holdOnly) || card ? ' ready' : ''}`} onClick={() => pressAction()}>
          <b>{label}</b>
        </button>
      </div>
    </>
  )
}

/** Holds a key down while pressed (the keyboard's "hold G"), with a ring for how far along it is. */
function HoldButton({ code, label, progress }: { code: string; label: string; progress?: () => number }) {
  const [on, setOn] = useState(false)
  const [p, setP] = useState(0)
  useEffect(() => {
    if (!on || !progress) return
    let raf = 0
    const tick = () => {
      setP(progress())
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      setP(0)
    }
  }, [on])
  // Let go of the key when the button goes away (the car is yours, or you walked off).
  useEffect(() => () => void game?.input.touchHeld.delete(code), [code])
  const up = () => {
    game?.input.touchHeld.delete(code)
    setOn(false)
  }
  return (
    <button
      className={`tbtn hold-btn${on ? ' on' : ''}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        game?.input.touchHeld.add(code)
        setOn(true)
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
    >
      {progress && (
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="16" className="ring-bg" />
          {p > 0 && <circle cx="18" cy="18" r="16" className="ring-v" pathLength="100" strokeDasharray={`${Math.round(p * 100)} 100`} transform="rotate(-90 18 18)" />}
        </svg>
      )}
      <b>{label}</b>
      <small>Hold</small>
    </button>
  )
}

/** Said in one tap to everyone nearby: the lines people say most. */
const QUICK_LINES = ['Hi!', 'Want to invest?', 'Hiring!', 'Nice car!', "Let's team up!"]

/**
 * Player chat, bottom left: the last few lines always showing (fading as they age), quick lines to say in
 * one tap, and the box (T). Open, it shows the last 30 lines and the channels.
 */
function Chat() {
  const chat = useUi((s) => s.chat)
  const open = useUi((s) => s.chatOpen)
  const touch = useUi((s) => s.touch)
  const myId = useUi((s) => s.me?.id)
  const [ch, setCh] = useState<'local' | 'global' | 'team'>('local')
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  useEffect(() => {
    log.current?.scrollTo(0, 1e6)
  }, [chat.length, open])
  const send = () => {
    if (text.trim()) net.send({ t: 'chat', ch, text })
    setText('')
    setUi({ chatOpen: false })
    input.current?.blur()
  }
  const lines = chat.slice(open ? -30 : touch ? -2 : -6)
  return (
    <div className={`chat${open ? ' open' : ''}`}>
      {(open || lines.length > 0) && (
        <div className="chat-log scroll" ref={log}>
          {chat.length === 0 && <span className="muted">Everyone nearby hears local chat.</span>}
          {lines.map((c) => (
            <div key={`${c.at}|${c.from}|${c.text}`} className={`chat-line ch-${c.ch}${c.from === myId ? ' mine' : ''}`}>
              <b>{c.name}</b> {c.ch !== 'local' && <span className="muted">[{c.ch}]</span>} {c.text}
            </div>
          ))}
        </div>
      )}
      {open && (
        <div className="chat-quick">
          {QUICK_LINES.map((q) => (
            <button key={q} className="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => net.send({ t: 'chat', ch: 'local', text: q })}>
              {q}
            </button>
          ))}
        </div>
      )}
      <div className="row">
        {open && (
          <div className="chat-tabs">
            {(['local', 'global', 'team'] as const).map((c) => (
              <button key={c} className={`chip${ch === c ? ' on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => setCh(c)}>
                {c}
              </button>
            ))}
          </div>
        )}
        <input
          ref={input}
          data-chat="1"
          className="field grow"
          placeholder={open ? `Say something (${ch})…` : 'T to chat'}
          maxLength={240}
          value={text}
          onFocus={() => setUi({ chatOpen: true })}
          onBlur={() => setUi({ chatOpen: false })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') send()
            if (e.key === 'Escape') {
              setText('')
              input.current?.blur()
            }
          }}
        />
      </div>
    </div>
  )
}
