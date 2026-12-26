// The Hacker app's terminal puzzles, one per kind of target, each a few seconds of play with real
// feedback: crack a smart lock's PIN (hits and near misses), replay a badge reader's frame, overflow
// a kiosk's buffer, catch a Wi-Fi network's handshakes, and talk your way through a rival's staging
// server one quiet command at a time. Game-abstract: no real technique. The score (0..1) goes with
// the free-text approach the model judges; a solved puzzle makes the hack likelier and quieter.
import { touchCopy } from '../../store'
import { useEffect, useMemo, useRef, useState } from 'react'
import { sfx } from './sound'

export type PuzzleKind = 'pin' | 'badge' | 'overflow' | 'handshake' | 'staging'

/** Which puzzle a target gets (none for a con: that's all talk). */
export const PUZZLE_OF: Record<string, PuzzleKind | undefined> = {
  smart_lock: 'pin',
  badge_access: 'badge',
  parking_kiosk: 'overflow',
  atm_kiosk: 'overflow',
  office_wifi: 'handshake',
  waymo_spoof: 'handshake',
  competitor_db: 'staging',
}

const HEX = '0123456789ABCDEF'
const hex = (n: number) => Array.from({ length: n }, () => HEX[Math.floor(Math.random() * 16)]!).join('')

function useTick(ms: number): number {
  const [t, setT] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setT((n) => n + 1), ms)
    return () => clearInterval(id)
  }, [ms])
  return t
}

/** Space (or a click) does the move while a puzzle is focused. */
function useSpace(fn: () => void, on = true): void {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!on) return
    const h = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || (e.target as HTMLElement)?.closest?.('input, textarea')) return
      e.preventDefault()
      ref.current()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [on])
}

export function HackPuzzle({ kind, security, onDone }: { kind: PuzzleKind; security: number; onDone: (score: number) => void }) {
  const [score, setScore] = useState<number | null>(null)
  const done = (s: number) => {
    const v = Math.max(0, Math.min(1, s))
    setScore(v)
    onDone(v)
    if (v >= 0.99) sfx.open()
    else sfx.miss()
  }
  return (
    <div className="hack-puzzle">
      {score === null ? (
        kind === 'pin' ? (
          <Pin security={security} done={done} />
        ) : kind === 'badge' ? (
          <Badge security={security} done={done} />
        ) : kind === 'overflow' ? (
          <Overflow security={security} done={done} />
        ) : kind === 'handshake' ? (
          <Handshake security={security} done={done} />
        ) : (
          <Staging done={done} />
        )
      ) : (
        <div className={`hp-result ${score >= 0.99 ? 'ok' : 'meh'}`} ref={(el) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}>
          {score >= 0.99 ? '> exploit ready: clean' : score >= 0.5 ? `> exploit ready: shaky (${Math.round(score * 100)}%)` : '> no clean way in: you’ll have to wing it'}
          <button className="pl-link" onClick={() => setScore(null)}>
            retry
          </button>
        </div>
      )}
    </div>
  )
}

/** Smart lock: four digits; each guess says how many are in place and how many are elsewhere. */
function Pin({ security, done }: { security: number; done: (s: number) => void }) {
  const secret = useMemo(() => Array.from({ length: 4 }, () => Math.floor(Math.random() * 10)).join(''), [])
  const tries = Math.max(5, 9 - security)
  const [guess, setGuess] = useState('')
  const [log, setLog] = useState<{ g: string; hit: number; near: number }[]>([])
  const submit = () => {
    if (guess.length !== 4) return
    let hit = 0
    const rest: string[] = []
    const left: string[] = []
    for (let i = 0; i < 4; i++) {
      if (guess[i] === secret[i]) hit++
      else {
        rest.push(secret[i]!)
        left.push(guess[i]!)
      }
    }
    let near = 0
    for (const d of left) {
      const k = rest.indexOf(d)
      if (k >= 0) ((near += 1), rest.splice(k, 1))
    }
    const next = [...log, { g: guess, hit, near }]
    setLog(next)
    setGuess('')
    if (hit === 4) return done(1 - (next.length - 1) * 0.06)
    if (next.length >= tries) done(0.2)
    else hit ? sfx.pin() : sfx.miss()
  }
  return (
    <div className="hp">
      <span className="hp-title">smart-lock :: pin oracle ({tries - log.length} tries)</span>
      {log.map((l, i) => (
        <span key={i} className="hp-line">
          {l.g} → {'●'.repeat(l.hit)}
          {'○'.repeat(l.near)}
          {'·'.repeat(4 - l.hit - l.near)} {l.hit} in place, {l.near} elsewhere
        </span>
      ))}
      <div className="row">
        <input className="hp-input" inputMode="numeric" maxLength={4} value={guess} placeholder="0000" onChange={(e) => setGuess(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown={(e) => e.key === 'Enter' && submit()} />
        <button className="btn small" onClick={submit} disabled={guess.length !== 4}>
          Try
        </button>
      </div>
    </div>
  )
}

/** Badge reader: frames stream past; replay the one that matches the captured frame, three times. */
function Badge({ security, done }: { security: number; done: (s: number) => void }) {
  const target = useMemo(() => hex(4), [])
  const t = useTick(Math.max(260, 520 - security * 40))
  const [hits, setHits] = useState(0)
  const [miss, setMiss] = useState(0)
  // Every third-ish frame is the target, so it comes round often but not always.
  const frame = useMemo(() => (Math.random() < 0.3 ? target : hex(4)), [t, target])
  const press = () => {
    if (frame === target) {
      sfx.pin()
      const n = hits + 1
      setHits(n)
      if (n >= 3) done(1 - miss * 0.15)
    } else {
      sfx.miss()
      const m = miss + 1
      setMiss(m)
      if (m >= 4) done(hits / 3)
    }
  }
  useSpace(press)
  return (
    <div className="hp" onPointerDown={press}>
      <span className="hp-title">badge-reader :: replay · captured frame {target}</span>
      <span className={`hp-frame${frame === target ? ' match' : ''}`}>{frame}</span>
      <span className="hp-line">
        {touchCopy(`replayed ${hits}/3 · rejected ${miss}/4 · Space when it matches`)}
      </span>
    </div>
  )
}

/** Kiosk: the buffer fills and drains; stop it in the green band three times. */
function Overflow({ security, done }: { security: number; done: (s: number) => void }) {
  const t = useTick(30)
  const [hits, setHits] = useState(0)
  const [miss, setMiss] = useState(0)
  const band = Math.max(8, 20 - security * 1.5)
  const lo = 70
  const level = 50 + 50 * Math.sin((t * (0.07 + hits * 0.015 + security * 0.004)))
  const press = () => {
    if (level >= lo && level <= lo + band) {
      sfx.pin()
      const n = hits + 1
      setHits(n)
      if (n >= 3) done(1 - miss * 0.12)
    } else {
      sfx.miss()
      const m = miss + 1
      setMiss(m)
      if (m >= 4) done(hits / 3)
    }
  }
  useSpace(press)
  return (
    <div className="hp" onPointerDown={press}>
      <span className="hp-title">kiosk :: buffer {Math.round(level)}%</span>
      <div className="hp-bar">
        <i className="band" style={{ left: `${lo}%`, width: `${band}%` }} />
        <i className="fill" style={{ width: `${level}%` }} />
      </div>
      <span className="hp-line">
        {touchCopy(`overflows ${hits}/3 · crashes ${miss}/4 · Space in the green`)}
      </span>
    </div>
  )
}

/** Wi-Fi: packets scroll by; catch the ones tagged with the target network, four of them. */
function Handshake({ security, done }: { security: number; done: (s: number) => void }) {
  const nets = useMemo(() => ['CAFE-GUEST', 'xfinitywifi', 'WeWork', 'Bennett’s Coffee', 'NETGEAR42', 'Google Starbucks'], [])
  const target = useMemo(() => nets[Math.floor(Math.random() * nets.length)]!, [nets])
  const t = useTick(Math.max(300, 600 - security * 40))
  const [got, setGot] = useState(0)
  const [bad, setBad] = useState(0)
  const pkt = useMemo(() => (Math.random() < 0.35 ? target : nets[Math.floor(Math.random() * nets.length)]!), [t, target, nets])
  const press = () => {
    if (pkt === target) {
      sfx.pin()
      const n = got + 1
      setGot(n)
      if (n >= 4) done(1 - bad * 0.12)
    } else {
      sfx.miss()
      const m = bad + 1
      setBad(m)
      if (m >= 4) done(got / 4)
    }
  }
  useSpace(press)
  return (
    <div className="hp" onPointerDown={press}>
      <span className="hp-title">wifi :: sniff · target “{target}”</span>
      <span className={`hp-frame${pkt === target ? ' match' : ''}`}>EAPOL ← {pkt}</span>
      <span className="hp-line">
        {touchCopy(`handshakes ${got}/4 · wrong ${bad}/4 · Space on the target`)}
      </span>
    </div>
  )
}

const STAGING: [string, [string, boolean][]][] = [
  ['Find their staging box', [['Read their public changelog for hints', true], ['Ping every address they own', false], ['Email the CEO asking', false]]],
  ['Get a foothold', [['Use the demo account from their docs', true], ['Hammer the login page', false], ['Mail them a USB stick', false]]],
  ['Look around quietly', [['List what’s there and touch nothing', true], ['Delete the logs', false], ['Restart the server', false]]],
  ['Leave with the data', [['Copy one export file and log out', true], ['Download everything at once', false], ['Leave a funny note', false]]],
]

/** A rival's staging server: four choices, the quiet one each time. */
function Staging({ done }: { done: (s: number) => void }) {
  const steps = useMemo(() => STAGING.map(([q, opts]) => [q, [...opts].sort(() => Math.random() - 0.5)] as const), [])
  const [i, setI] = useState(0)
  const [right, setRight] = useState(0)
  const [log, setLog] = useState<string[]>([])
  const pick = (ok: boolean, label: string) => {
    const r = right + (ok ? 1 : 0)
    setRight(r)
    setLog([...log, `${ok ? '✓' : '✗'} ${label}${ok ? '' : ' (their monitoring twitches)'}`])
    ok ? sfx.pin() : sfx.miss()
    if (i + 1 >= steps.length) done(r / steps.length)
    else setI(i + 1)
  }
  const [q, opts] = steps[i]!
  return (
    <div className="hp">
      <span className="hp-title">
        rival-staging :: step {i + 1}/4 · {q}
      </span>
      {log.map((l, k) => (
        <span key={k} className="hp-line">
          {l}
        </span>
      ))}
      {opts.map(([label, ok]) => (
        <button key={label} className="hp-opt" onClick={() => pick(ok, label)}>
          {label}
        </button>
      ))}
    </div>
  )
}
