// The flight in: a window seat over Dallas. Challenge 1 is your idea (typed, or one tap):
// the AI names the company, picks its type, critiques it in a line and sets three challenges.
// Then an optional call with Uncle Ray, who may wire up to $500 (every answer one tap, or your own
// words), and the landing.
import { useEffect, useMemo, useRef, useState } from 'react'
import { pixToCanvas, pixToDataUrl } from '../../engine/art/canvas'
import { type Look, paintPortrait } from '../../engine/art/people'
import { Pix } from '../../engine/art/pix'
import type { Challenge, IdeaCard } from '../../shared/model'
import { paintWindowSeat, WINDOW_SEAT } from '../../worlds/sf/art/fleet'
import { archetypeOf } from '../../worlds/sf/archetypes'
import { money } from '../game'
import { net } from '../net'
import { toast, useUi } from '../store'
import { Choices } from './apps/kit'
import { cityView, overview } from './cityview'
import { Objective } from './Hud'

type Step = 'idea' | 'reveal' | 'uncle' | 'land'

const UNCLE_TURNS = 10
const UNCLE_LOOK: Look = { skin: 1, hair: 'sidepart', hairColor: 6, top: 'shirt', topColor: '#e7c34b', bottom: 'chinos', bottomColor: '#c8b48a', shoes: 'loafers', shoeColor: '#5a3a22', hat: 'cap', hatColor: '#f2f0ea', glasses: 'square', extras: ['watch'], build: 2 }

interface IdeaResult {
  model?: string | null
  idea: IdeaCard
  archetype: { id: string; name: string; blurb: string }
  challenges: Challenge[]
}

interface UncleReply {
  model?: string | null
  reply: string
  conviction: number
  done: boolean
  /** He ended the call over nonsense: nothing wired. */
  hungUp?: boolean
  wired: number
  turnsLeft: number
  /** What the founder can tap next. */
  choices?: string[]
}

export function Flight() {
  const me = useUi((s) => s.me)
  const hud = useUi((s) => s.hud)
  const phase = me?.intro.phase ?? 'flight'
  const [step, setStep] = useState<Step>(() => (phase === 'flight' ? 'idea' : phase === 'uncle' ? 'reveal' : 'land'))
  const [result, setResult] = useState<IdeaResult | null>(null)
  const [landing, setLanding] = useState(false)
  const land = async () => {
    setLanding(true)
    await new Promise((r) => setTimeout(r, 2300))
    const r = await net.act('land')
    if (!r.ok && r.msg) toast(r.msg, 'bad')
    setTimeout(() => setLanding(false), 1500)
  }
  if (!me) return null
  const idea = result?.idea ?? me.intro.idea
  return (
    <div className={`flight${landing ? ' landing' : ''}`}>
      <WindowSeat landing={landing} />
      {hud && (
        <div className="flight-top">
          <Objective hud={hud} compact />
        </div>
      )}
      <div className="flight-side">
        {step === 'idea' && (
          <IdeaStep
            onDone={(r) => {
              setResult(r)
              setStep('reveal')
            }}
          />
        )}
        {step === 'reveal' && idea && <Reveal idea={idea} onUncle={() => setStep('uncle')} onSkip={() => setStep('land')} />}
        {step === 'uncle' && <Uncle onLand={() => void land()} />}
        {step === 'land' && <LandStep wired={me.intro.uncle?.wired ?? 0} name={idea?.name ?? ''} onLand={() => void land()} busy={landing} />}
      </div>
      {landing && <div className="touchdown">Welcome to Dallas</div>}
    </div>
  )
}

/** The cabin window with the city sliding by below; zooms in as you land. */
function WindowSeat({ landing }: { landing: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const land = useRef({ on: false, at: 0 })
  useEffect(() => {
    land.current = { on: landing, at: performance.now() }
  }, [landing])
  useEffect(() => {
    const c = ref.current!
    const ctx = c.getContext('2d')!
    const frames = [0, 1].map((f) => {
      const p = new Pix(WINDOW_SEAT.w, WINDOW_SEAT.h)
      paintWindowSeat(p, f)
      return pixToCanvas(p) as CanvasImageSource
    })
    const ov = overview()
    const t0 = performance.now()
    let raf = 0
    const draw = (now: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const W = c.clientWidth
      const H = c.clientHeight
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
        c.width = Math.round(W * dpr)
        c.height = Math.round(H * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const s = Math.max(W / WINDOW_SEAT.w, H / WINDOW_SEAT.h)
      // Keep the window in the left half of wide screens, the card on the right.
      const ox = Math.min((W - WINDOW_SEAT.w * s) / 2, W * 0.42 - WINDOW_SEAT.pane.cx * s)
      const oy = (H - WINDOW_SEAT.h * s) / 2
      const { cx, cy, rx, ry } = WINDOW_SEAT.pane
      // A frame's timestamp can come from just before this effect ran.
      const t = Math.max(0, now - t0) / 1000
      const l = land.current.on ? Math.min(1, (now - land.current.at) / 2200) : 0
      // North-west to south-east over the city, and back: the long way round to DAL.
      const k = 0.5 - 0.5 * Math.cos((t / 160) * Math.PI * 2)
      ctx.fillStyle = '#0d1020'
      ctx.fillRect(0, 0, W, H)
      cityView(ctx, ox + (cx - rx - 2) * s, oy + (cy - ry - 2) * s, (rx * 2 + 4) * s, (ry * 2 + 4) * s, { cx: ov.w * (0.22 + 0.5 * k), cy: ov.h * (0.15 + 0.62 * k), across: ov.w * 0.34 * (1 - l * 0.75), t, haze: 1 - l })
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(frames[Math.floor(t * WINDOW_SEAT.fps) % WINDOW_SEAT.frames]!, ox, oy, WINDOW_SEAT.w * s, WINDOW_SEAT.h * s)
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])
  return <canvas ref={ref} className="window-seat" />
}

/** Places to look for an idea: a tap shows a question to think about and fills in a ready idea to pitch or rewrite. */
const SPARKS: [string, string, string][] = [
  ['AI agents', 'What job do you wish software would just do for you?', 'An AI agent that answers support email for small online shops'],
  ['Defense', 'What does the military still do with clipboards?', 'Drones that inspect military bases for broken fences and gear'],
  ['GovTech', 'Who in Dallas wastes hours on city paperwork?', 'Permits online in a day for Dallas restaurants and contractors'],
  ['Climate', 'What in your building burns energy for no reason?', 'Smart thermostats that cut heating bills in old Dallas apartment buildings'],
  ['Fintech', 'Which small business is always waiting to get paid?', 'Instant payouts for small businesses waiting on unpaid invoices'],
  ['Devtools', 'What part of shipping code makes engineers sigh?', 'A bot that finds and fixes flaky tests for small engineering teams'],
  ['Robotics', 'What job is dull, dirty or dangerous?', 'Robots that restock shelves overnight for grocery stores'],
  ['Drones', 'What’s hard to see from the ground?', 'Drone roof inspections for landlords and insurers'],
  ['VR / AR', 'What would you understand better if you could stand inside it?', 'VR apartment tours so renters can see a place before they move'],
  ['Health', 'Why does seeing a doctor take three weeks?', 'Same-day video visits with a doctor for people without one'],
  ['Bio', 'What experiment takes a lab months to run?', 'Cloud lab that runs biology experiments for startups by the hour'],
  ['Education', 'What did school never teach you that you needed?', 'An AI tutor that teaches high schoolers to code'],
  ['Legal', 'What contract does everyone sign without reading?', 'Plain-English contract review for freelancers in one click'],
  ['Real estate', 'Why is finding an apartment in Dallas so painful?', 'An app that matches Dallas renters with landlords before listings go live'],
  ['Food', 'What do restaurants throw away every night?', 'Selling restaurants’ unsold food at half price before closing'],
  ['Logistics', 'Where do packages get stuck?', 'Same-hour delivery for local shops across Dallas'],
  ['Creator tools', 'What do creators still do by hand every day?', 'Auto-editing short videos for creators from their long streams'],
  ['Gaming', 'What would you play every lunch break?', 'Five-minute multiplayer games for lunch breaks at work'],
  ['Security', 'What would a hacker find first at your last job?', 'A security scanner that finds leaked passwords for small companies'],
  ['HR', 'What about hiring still needs a person to chase it?', 'An AI recruiter that screens and schedules candidates for startups'],
  ['Insurance', 'Which claim takes way too long to pay out?', 'Insurance claims paid in a day for renters'],
  ['Energy', 'Who would buy power if it were cheap at 2 AM?', 'Home batteries that sell power back to the grid at peak hours'],
  ['Space', 'What changes if a launch costs a tenth?', 'Rideshare launches for small satellites'],
  ['Hardware', 'What gadget do you keep wishing existed?', 'A smart lock that lets dog walkers in only when they’re booked'],
  ['Marketplaces', 'Who has something people would pay for, and no way to sell it?', 'A marketplace for renting out unused parking spots in Dallas'],
  ['Consumer social', 'Who do you wish you could meet in this city?', 'An app to meet people in your neighbourhood through run clubs'],
  ['Dating', 'Why do first dates still feel like job interviews?', 'Dating app where first dates are group dinners with friends'],
  ['Travel', 'What’s the worst hour of every trip?', 'Skip-the-line airport security booking for travellers'],
  ['Pets', 'What do dog owners in Dallas stress about?', 'On-demand dog walking with live GPS for busy Dallas owners'],
  ['Fitness', 'What stops people from showing up?', 'A fitness app that pays you to show up to the gym'],
  ['Crypto', 'Which payment is still slow across borders?', 'Cheap stablecoin payments for freelancers paid from abroad'],
  ['Services', 'What would a business pay you to just handle?', 'A bookkeeping service for restaurants that runs itself'],
  ['Transit', 'What’s broken about getting across town?', 'An app that books the fastest mix of DART, DART Rail and scooters'],
  ['Retail', 'Why do shops still guess what to stock?', 'AI that tells shops what to stock each week'],
  ['Parenting', 'What does every new parent google at 3 AM?', 'A shared calendar and chat that helps parents plan childcare'],
  ['Music', 'What do musicians still do over email?', 'Contracts and payments for musicians booking gigs'],
  ['Nonprofits', 'Which good cause runs on spreadsheets?', 'Donor management software for small nonprofits'],
  ['Manufacturing', 'What part is always on backorder?', 'A marketplace that finds spare factory capacity for hardware startups'],
]

function IdeaStep({ onDone }: { onDone: (r: IdeaResult) => void }) {
  const [text, setText] = useState('')
  const [spark, setSpark] = useState<[string, string, string] | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [busy, setBusy] = useState(false)
  const [tip, setTip] = useState(0)
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => setTip((n) => n + 1), 1400)
    return () => clearInterval(t)
  }, [busy])
  const pitch = async (args: Record<string, unknown>) => {
    setBusy(true)
    const r = await net.act('idea', args)
    setBusy(false)
    if (!r.ok) return toast(r.msg ?? 'Try again.', 'bad')
    onDone(r.data as IdeaResult)
  }
  if (busy)
    return (
      <div className="box flight-card thinking">
        <span className="kicker">Challenge 1</span>
        <h2 className="typing">{['Sizing up the market', 'Finding your first customers', 'Naming the company', 'Filing in Delaware'][tip % 4]}</h2>
        <div className="scan" />
      </div>
    )
  return (
    <div className="box flight-card">
      <span className="kicker">Seat 14C · 20 min to DAL</span>
      <h1>What are you building?</h1>
      {spark && (
        <div className="spark-q">
          <span className="tag">{spark[0]}</span> {spark[1]}
        </div>
      )}
      <textarea
        ref={box}
        className="field"
        rows={3}
        maxLength={600}
        placeholder={spark ? 'Your answer is your idea: who it’s for and what it does.' : 'Who it’s for and what it does.'}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && text.trim().length >= 8) {
            e.preventDefault()
            void pitch({ text })
          }
        }}
        autoFocus
      />
      <button className="btn big" disabled={text.trim().length < 8} onClick={() => void pitch({ text })}>
        Pitch it
      </button>
      <span className="muted">Stuck? Tap a space for a ready idea (rewrite it if you like):</span>
      <div className="sparks">
        {SPARKS.map((sp) => (
          <button
            key={sp[0]}
            className={`chip${spark?.[0] === sp[0] ? ' on' : ''}`}
            onClick={() => {
              setSpark(sp)
              setText(sp[2])
              box.current?.focus()
            }}
          >
            {sp[0]}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The idea's verdict, revealed a beat at a time. */
function Reveal({ idea, onUncle, onSkip }: { idea: IdeaCard; onUncle: () => void; onSkip: () => void }) {
  const a = archetypeOf(idea.archetype)
  const [beat, setBeat] = useState(0)
  const [typed, setTyped] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setBeat((b) => b + 1), 450)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (beat < 3) return
    const t = setInterval(() => setTyped((n) => (n >= idea.critique.length ? n : n + 2)), 18)
    return () => clearInterval(t)
  }, [beat >= 3, idea.critique])
  const skip = async () => {
    setBusy(true)
    const r = await net.act('uncle', { skip: true })
    setBusy(false)
    if (!r.ok && r.msg) toast(r.msg, 'bad')
    onSkip()
  }
  return (
    <div className="box flight-card reveal">
      <span className="kicker">Founded at 35,000 ft</span>
      <h1 className="co-reveal">{idea.name}</h1>
      <div className={`beat${beat >= 1 ? ' in' : ''}`}>
        <span className="tag big">{a.name}</span>
        <span className="muted"> {a.blurb}</span>
      </div>
      <div className={`beat score-row${beat >= 2 ? ' in' : ''}`}>
        <span>Idea score</span>
        <span className="score-bar">
          <i style={{ width: beat >= 2 ? `${idea.score}%` : 0 }} />
        </span>
        <b>{idea.score}</b>
      </div>
      <blockquote className={`critique beat${beat >= 3 ? ' in' : ''}`}>
        “{idea.critique.slice(0, typed)}”
      </blockquote>
      <div className={`beat${beat >= 4 ? ' in' : ''}`}>
        <h3>How you make money</h3>
        <span className="muted">Sell it to people in the city: walk up, pick what to say. Every sale buys a better home, office and team, and those make every sale bigger.</span>
      </div>
      <div className={`row beat${beat >= 7 ? ' in' : ''}`}>
        <button className="btn big" onClick={onUncle}>
          Call Uncle Ray
        </button>
        <button className="btn ghost" disabled={busy} onClick={() => void skip()}>
          Skip, land
        </button>
      </div>
      <span className={`muted small beat${beat >= 7 ? ' in' : ''}`}>He’s rich, skeptical, and might wire you up to $500.</span>
    </div>
  )
}

function Uncle({ onLand }: { onLand: () => void }) {
  const me = useUi((s) => s.me)!
  const u = me.intro.uncle
  const [text, setText] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [last, setLast] = useState<UncleReply | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const portrait = useMemo(() => pixToDataUrl(paintPortrait(UNCLE_LOOK), 4), [])
  const turns = u?.turns ?? []
  const conviction = last?.conviction ?? u?.conviction ?? 30
  const done = last?.done ?? u?.done ?? false
  const wired = last?.wired ?? u?.wired ?? 0
  const left = last?.turnsLeft ?? UNCLE_TURNS - turns.filter((t) => t.who === 'player').length
  const [opening, setOpening] = useState<string[] | null>(null)
  const choices = last?.choices ?? (u?.choices?.length ? u.choices : opening)
  useEffect(() => {
    logRef.current?.scrollTo(0, 1e6)
  }, [turns.length, pending])
  // The first answers to tap, before he has said anything back.
  useEffect(() => {
    if (done || u?.choices?.length) return
    void net.act('uncle', { peek: true }).then((r) => setOpening(r.ok ? ((r.data as { choices?: string[] }).choices ?? []) : []))
  }, [])
  const send = async (args: Record<string, unknown>, said?: string) => {
    setPending(said ?? '…')
    setText('')
    const r = await net.act('uncle', args)
    setPending(null)
    if (!r.ok) return toast(r.msg ?? 'The call dropped.', 'bad')
    setLast(r.data as UncleReply)
  }
  return (
    <div className="box flight-card uncle">
      <div className="uncle-head">
        <img className="portrait pix" src={portrait} alt="" />
        <div className="col tight">
          <b className="nm">Uncle Ray</b>
          <span className="muted">Highland Park · retired sales VP</span>
        </div>
        <div className="conviction">
          <span>Conviction</span>
          <span className="conv-bar">
            <i style={{ width: `${conviction}%` }} className={conviction >= 35 ? 'warm' : ''} />
            <em style={{ left: '35%' }} title="Below this he wires nothing" />
          </span>
          <b>{Math.round(conviction)}</b>
        </div>
      </div>
      <div className="uncle-log scroll" ref={logRef}>
        <div className="bubble them">Kid! Your mom says you’re starting a company. Who pays you, and why?</div>
        {turns.map((t, i) => (
          <div key={i} className={`bubble ${t.who === 'player' ? 'me' : 'them'}`}>
            {t.text}
          </div>
        ))}
        {pending && (
          <>
            {pending !== '…' && <div className="bubble me">{pending}</div>}
            <div className="bubble them typing">Ray is typing</div>
          </>
        )}
      </div>
      {done ? (
        <div className={`wire ${wired ? 'yes' : 'no'}`}>
          <b>{wired ? `+${money(wired)} wired` : (last?.hungUp ?? u?.hungUp) ? 'He hung up.' : 'No wire.'}</b>
          <span className="muted">{wired ? 'It’s in the company account. Make him proud.' : 'No wire. Your first sale will be your first dollar. Prove him wrong.'}</span>
          <button className="btn big" onClick={onLand}>
            Land at DAL
          </button>
        </div>
      ) : (
        <>
          <Choices
            options={choices}
            busy={!!pending}
            onPick={(c) => send({ text: c }, c)}
            other={
              <div className="row">
                <input
                  className="field grow"
                  placeholder="Make your case…"
                  value={text}
                  maxLength={600}
                  disabled={!!pending}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && text.trim()) void send({ text }, text)
                  }}
                  autoFocus
                />
                <button className="btn" disabled={!!pending || !text.trim()} onClick={() => void send({ text }, text)}>
                  Send
                </button>
              </div>
            }
          />
          <div className="row">
            <span className="muted grow">
              {left} message{left === 1 ? '' : 's'} left · wires up to $500
            </span>
            <button className="btn ghost small" disabled={!!pending || !turns.length} onClick={() => void send({ done: true })}>
              Ask for the money
            </button>
            <button className="btn ghost small" disabled={!!pending} onClick={() => void send({ skip: true }).then(onLand)}>
              Skip
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function LandStep({ wired, name, onLand, busy }: { wired: number; name: string; onLand: () => void; busy: boolean }) {
  return (
    <div className="box flight-card">
      <span className="kicker">Final approach</span>
      <h1>{name || 'Dallas'}</h1>
      {wired > 0 && <div className="wire yes">+{money(wired)} from Uncle Ray</div>}
      <span className="muted">Seatbelts on. The fog is in.</span>
      <button className="btn big" disabled={busy} onClick={onLand}>
        Land at DAL
      </button>
    </div>
  )
}
