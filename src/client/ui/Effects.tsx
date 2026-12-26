// Effects that make a moment land, drawn over everything and never in the way (no clicks, no keys,
// each gone within two seconds). Money in: coins and bills burst from you and fly into the cash
// counter, which rolls up with a ping per coin, under a big "+$2,400" and why. Bigger money, bigger
// effect: confetti for a raise, the whole screen for a closed round or an IPO. Money out: a small red
// "−$775 Rent and bills" by the counter. Signed customers, hires, level-ups and finished goals get
// their own. The server says why money moved (`money` pushes); a change it didn't explain shows
// unlabelled, once it's clear none is coming.
import { useEffect, useRef, useState } from 'react'
import { pixToDataUrl } from '../../engine/art/canvas'
import { hex, Pix } from '../../engine/art/pix'
import type { CheerKind, FtaPush, MoneyTier } from '../../shared/fta'
import { levelOf, SKILLS } from '../../shared/model'
import { cheerChime, coinPing, spendBlip } from '../fx'
import { money } from '../game'
import { getUi, type UiState, useUi } from '../store'
import { game } from './GameView'
import { icon } from './icons'
import { getPlay } from './play/state'

type Effect = { kind: 'money'; delta: number; reason?: string; tier?: MoneyTier } | { kind: 'cheer'; cheer: CheerKind; title: string; sub?: string; amount?: number }

let play: ((e: Effect) => void) | null = null
const pending: Effect[] = []

const run = (e: Effect) => (play ? play(e) : pending.length < 12 && pending.push(e))

/** The server's money and cheer pushes (main.tsx routes them here). */
export function effectFromPush(f: FtaPush): void {
  if (f.k === 'money') {
    explain(f.delta)
    run({ kind: 'money', delta: f.delta, reason: f.reason, tier: f.tier })
  } else if (f.k === 'cheer') run({ kind: 'cheer', cheer: f.kind, title: f.title, sub: f.sub, amount: f.amount })
}

/** A goal done (the server's `reward`): confetti and a fanfare behind its card. */
export const celebrateGoal = (title: string) => run({ kind: 'cheer', cheer: 'objective', title })

// ---------------------------------------------------------------- unexplained cash changes

let observed = 0
let explained = 0
let settle: ReturnType<typeof setTimeout> | null = null

function explain(delta: number): void {
  explained += delta
  arm()
}

/** Cash the server added on its own clock (the money game's revenue): counted, never popped as a coin. */
export const explainCash = (delta: number): void => explain(delta)

function arm(): void {
  if (settle) clearTimeout(settle)
  settle = setTimeout(() => {
    settle = null
    const rest = Math.round(observed - explained)
    observed = explained = 0
    if (Math.abs(rest) >= 25) run({ kind: 'money', delta: rest })
  }, 900)
}

// ---------------------------------------------------------------- art

const quiet = () => getPlay().muted
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

let billUrl = ''
/** A green banknote, 14 x 8. */
function bill(): string {
  if (billUrl) return billUrl
  const rows = ['KKKKKKKKKKKKKK', 'KGGGGGGGGGGGGK', 'KGgGGGWWGGGgGK', 'KGGGGWggWGGGGK', 'KGGGGWggWGGGGK', 'KGgGGGWWGGGgGK', 'KGGGGGGGGGGGGK', 'KKKKKKKKKKKKKK']
  const pal: Record<string, string> = { K: '#1c3a22', G: '#7ad36b', g: '#3f9a4a', W: '#e8f8d8' }
  const p = new Pix(14, 8)
  rows.forEach((r, y) => [...r].forEach((ch, x) => pal[ch] && p.set(x, y, hex(pal[ch]!))))
  return (billUrl = pixToDataUrl(p, 3))
}

const CONFETTI = ['#ff9a4d', '#5fd6a4', '#ff6b8a', '#8ecbff', '#c49aff', '#ffffff', '#ff9a3a']

/** "+$2,400": exact under a million, short above. */
const amount = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n) < 1e6 ? `$${Math.round(Math.abs(n)).toLocaleString('en-US')}` : money(Math.abs(n))}`

/** How big a money moment is: 0 (pocket change) .. 3 (a round, an IPO). */
function size(delta: number, tier?: MoneyTier): 0 | 1 | 2 | 3 {
  if (tier === 'round' || tier === 'ipo' || delta >= 1_000_000) return 3
  if (tier === 'raise' || delta >= 10_000) return 2
  if (delta >= 500) return 1
  return 0
}

// ---------------------------------------------------------------- the layer

export function Effects() {
  const layer = useRef<HTMLDivElement>(null)
  useCashWatch()
  useLevelWatch()
  useEffect(() => {
    const el = layer.current
    if (!el) return
    const fx = new Layer(el)
    play = (e) => fx.show(e)
    for (const e of pending.splice(0)) fx.show(e)
    return () => {
      play = null
      fx.stop()
    }
  }, [])
  return <div className="fx-layer" ref={layer} aria-hidden="true" />
}

class Layer {
  private texts: { el: HTMLElement; at: number }[] = []
  private waiting: Effect[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  private pings = 0
  private pingAt = 0

  constructor(private root: HTMLElement) {}

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.root.replaceChildren()
  }

  /** Plays now, or after a moment that has the screen (time skipped, a new objective) passes. */
  show(e: Effect): void {
    if (!this.busy()) return this.play(e)
    this.waiting.push(e)
    if (this.timer) return
    const t0 = performance.now()
    this.timer = setInterval(() => {
      if (this.busy() && performance.now() - t0 < 5000) return
      clearInterval(this.timer!)
      this.timer = null
      for (const w of this.waiting.splice(0)) this.play(w)
    }, 200)
  }

  private busy(): boolean {
    const s = getUi()
    return s.moments.some((m) => m.kind !== 'reward') || !!s.fade
  }

  private play(e: Effect): void {
    if (this.root.childElementCount > 260) return
    if (e.kind === 'money') return e.delta > 0 ? this.gain(e.delta, e.reason, e.tier) : this.spend(e.delta, e.reason)
    if (e.cheer === 'deal') return this.deal(e.title, e.sub, e.amount)
    if (e.cheer === 'objective') return this.goal()
    this.badge(e.cheer, e.title, e.sub)
  }

  // ---------------------------------------------------------------- money

  private gain(delta: number, reason: string | undefined, tier: MoneyTier | undefined): void {
    const big = size(delta, tier)
    const from = this.source()
    const to = this.counter()
    if (to && !reduced()) {
      const coins = [4, 9, 16, 24][big]!
      const bills = [0, 2, 6, 10][big]!
      for (let i = 0; i < coins + bills; i++) this.fly(i < coins ? icon('cash', 2) : bill(), from, to, i, coins + bills, i >= coins)
    }
    if (big >= 2) this.confetti(big === 3 ? 90 : 44, big === 3)
    if (big === 3) this.takeover(tier === 'ipo' ? 'You’re public' : tier === 'round' ? 'Round closed' : 'Big money', delta, reason)
    else this.text(amount(delta), reason, from, ['s0', 's1', 's2'][big]!, 'gain')
    if (!quiet()) (big >= 2 ? cheerChime(big === 3 ? 3 : 2) : big === 1 ? cheerChime(1) : coinPing(0))
  }

  private spend(delta: number, reason: string | undefined): void {
    const to = this.counter()
    const r = to?.getBoundingClientRect()
    const at = r ? { x: r.left + r.width / 2, y: r.bottom + 6 } : { x: innerWidth / 2, y: 90 }
    const el = this.add('div', `fx-spend${Math.abs(delta) < 20 ? ' tiny' : ''}`)
    el.textContent = `${amount(delta)}${reason ? ` ${reason}` : ''}`
    el.style.left = `${Math.round(at.x)}px`
    el.style.top = `${Math.round(at.y + this.stackBelow() * 22)}px`
    this.texts.push({ el, at: performance.now() })
    this.done(el.animate([{ opacity: 0, transform: 'translate(-50%, -4px)' }, { opacity: 1, transform: 'translate(-50%, 0)', offset: 0.12 }, { opacity: 1, transform: 'translate(-50%, 8px)', offset: 0.75 }, { opacity: 0, transform: 'translate(-50%, 14px)' }], { duration: 1600, easing: 'ease-out' }), el)
    to?.classList.add('cash-out')
    setTimeout(() => to?.classList.remove('cash-out'), 350)
    if (Math.abs(delta) >= 250 && !quiet()) spendBlip()
  }

  /** One coin or bill: out from the source in a burst, then into the counter. */
  private fly(src: string, from: { x: number; y: number }, to: HTMLElement, i: number, n: number, paper: boolean): void {
    const el = this.add('img', paper ? 'fx-bill pix' : 'fx-coin pix') as HTMLImageElement
    el.src = src
    const r = to.getBoundingClientRect()
    const tx = r.left + Math.min(r.width, 60) / 2 - from.x
    const ty = r.top + r.height / 2 - from.y
    const ang = (i / n) * Math.PI * 2 + Math.random() * 0.6
    const burst = 40 + Math.random() * 60
    const bx = Math.cos(ang) * burst
    const by = Math.sin(ang) * burst * 0.7 - 30
    const spin = paper ? (Math.random() - 0.5) * 540 : 0
    el.style.left = `${Math.round(from.x)}px`
    el.style.top = `${Math.round(from.y)}px`
    const delay = i * (420 / Math.max(1, n))
    const a = el.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 },
        { transform: `translate(calc(-50% + ${bx}px), calc(-50% + ${by}px)) scale(1.15) rotate(${spin / 3}deg)`, opacity: 1, offset: 0.32 },
        { transform: `translate(calc(-50% + ${bx * 0.6 + tx * 0.4}px), calc(-50% + ${by * 0.4 + ty * 0.5 - 40}px)) scale(1) rotate(${(spin * 2) / 3}deg)`, opacity: 1, offset: 0.6 },
        { transform: `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px)) scale(0.55) rotate(${spin}deg)`, opacity: 0.9 },
      ],
      { duration: 900 + Math.random() * 200, delay, easing: 'cubic-bezier(.3,.1,.6,1)', fill: 'backwards' },
    )
    a.onfinish = () => {
      el.remove()
      this.land(to)
    }
  }

  private land(to: HTMLElement): void {
    to.classList.remove('cash-hit')
    void to.offsetWidth
    to.classList.add('cash-hit')
    const now = performance.now()
    if (now - this.pingAt > 700) this.pings = 0
    if (now - this.pingAt > 55 && this.pings < 8 && !quiet()) {
      coinPing(this.pings++)
      this.pingAt = now
    }
  }

  // ---------------------------------------------------------------- cheers

  private deal(title: string, who: string | undefined, monthly: number | undefined): void {
    const from = this.source()
    const stamp = this.add('div', 'fx-stamp')
    stamp.textContent = 'DEAL'
    stamp.style.left = `${Math.round(from.x)}px`
    stamp.style.top = `${Math.round(from.y - 120)}px`
    this.done(stamp.animate([{ transform: 'translate(-50%, -50%) rotate(-14deg) scale(2.4)', opacity: 0 }, { transform: 'translate(-50%, -50%) rotate(-8deg) scale(0.92)', opacity: 1, offset: 0.16 }, { transform: 'translate(-50%, -50%) rotate(-8deg) scale(1)', opacity: 1, offset: 0.24 }, { transform: 'translate(-50%, -50%) rotate(-8deg) scale(1)', opacity: 1, offset: 0.8 }, { transform: 'translate(-50%, -50%) rotate(-8deg) scale(1.1)', opacity: 0 }], { duration: 1900, easing: 'ease-out' }), stamp)
    if (!reduced()) for (let i = 0; i < 10; i++) this.pop(icon('cash', 2), from, i, 10)
    this.text(monthly ? `${amount(monthly)}/mo` : title, monthly ? `${title}${who ? `: ${who}` : ''}` : who, from, monthly && monthly >= 5_000 ? 's2' : 's1', 'gain', 40)
    if (!quiet()) cheerChime(2)
  }

  private badge(kind: CheerKind, title: string, sub: string | undefined): void {
    const el = this.add('div', `fx-badge ${kind}`)
    const img = document.createElement('img')
    img.className = 'pix'
    img.src = icon(kind === 'hire' ? 'team' : 'star', 4)
    const body = document.createElement('div')
    const b = document.createElement('b')
    b.textContent = kind === 'level' ? 'Level up' : 'Hired'
    const t = document.createElement('span')
    t.textContent = sub ? `${title} · ${sub}` : title
    body.append(b, t)
    el.append(img, body)
    // On a phone, below the HUD's rows (objective, company, rings, minimap).
    const top = document.documentElement.classList.contains('phone') ? 230 : 120
    el.style.top = `${top + this.stackBelow() * 64}px`
    this.texts.push({ el, at: performance.now() })
    this.done(el.animate([{ transform: 'translate(-50%, -20px) scale(0.6)', opacity: 0 }, { transform: 'translate(-50%, 0) scale(1.08)', opacity: 1, offset: 0.14 }, { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.22 }, { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.82 }, { transform: 'translate(-50%, -12px) scale(0.96)', opacity: 0 }], { duration: 2000, easing: 'ease-out' }), el)
    const r = el.getBoundingClientRect()
    if (!reduced()) this.sparkle({ x: r.left + 30, y: r.top + r.height / 2 }, kind === 'level' ? '#ff9a4d' : '#8ecbff')
    if (!quiet()) cheerChime(kind === 'level' ? 2 : 1)
  }

  private goal(): void {
    this.confetti(50, false)
    if (!quiet()) cheerChime(2)
  }

  // ---------------------------------------------------------------- pieces

  private takeover(title: string, delta: number, reason: string | undefined): void {
    const el = this.add('div', 'fx-takeover')
    const k = document.createElement('span')
    k.className = 'fx-kicker'
    k.textContent = title
    const n = document.createElement('b')
    n.textContent = amount(delta)
    el.append(k, n)
    if (reason) {
      const r = document.createElement('span')
      r.className = 'fx-why'
      r.textContent = reason
      el.append(r)
    }
    this.done(el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.78 }, { opacity: 0 }], { duration: 2000, easing: 'ease-out' }), el)
    n.animate([{ transform: 'scale(0.3)' }, { transform: 'scale(1.12)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 650, easing: 'cubic-bezier(.2,.9,.3,1.3)' })
  }

  /** A big number rising from where it happened, with the reason under it. */
  private text(big: string, why: string | undefined, at: { x: number; y: number }, cls: string, tone: 'gain', lift = 0): void {
    const el = this.add('div', `fx-amount ${cls} ${tone}`)
    const b = document.createElement('b')
    b.textContent = big
    el.append(b)
    if (why) {
      const s = document.createElement('span')
      s.textContent = why
      el.append(s)
    }
    const y = at.y - 70 - lift - this.stackAbove() * 46
    el.style.left = `${Math.round(at.x)}px`
    el.style.top = `${Math.round(y)}px`
    this.texts.push({ el, at: performance.now() })
    this.done(el.animate([{ opacity: 0, transform: 'translate(-50%, 10px) scale(0.6)' }, { opacity: 1, transform: 'translate(-50%, -6px) scale(1.12)', offset: 0.14 }, { opacity: 1, transform: 'translate(-50%, -14px) scale(1)', offset: 0.26 }, { opacity: 1, transform: 'translate(-50%, -34px) scale(1)', offset: 0.8 }, { opacity: 0, transform: 'translate(-50%, -48px) scale(0.98)' }], { duration: 1900, easing: 'ease-out' }), el)
  }

  /** Coins that burst out and fade where they are (a deal is monthly revenue, not cash yet). */
  private pop(src: string, from: { x: number; y: number }, i: number, n: number): void {
    const el = this.add('img', 'fx-coin pix') as HTMLImageElement
    el.src = src
    el.style.left = `${Math.round(from.x)}px`
    el.style.top = `${Math.round(from.y - 30)}px`
    const ang = (i / n) * Math.PI * 2
    const d = 50 + Math.random() * 40
    this.done(el.animate([{ transform: 'translate(-50%, -50%) scale(0.4)', opacity: 0 }, { transform: `translate(calc(-50% + ${Math.cos(ang) * d}px), calc(-50% + ${Math.sin(ang) * d - 20}px)) scale(1.1)`, opacity: 1, offset: 0.4 }, { transform: `translate(calc(-50% + ${Math.cos(ang) * d * 1.2}px), calc(-50% + ${Math.sin(ang) * d + 30}px)) scale(0.8)`, opacity: 0 }], { duration: 1000, delay: i * 20, easing: 'ease-out', fill: 'backwards' }), el)
  }

  private sparkle(at: { x: number; y: number }, color: string): void {
    for (let i = 0; i < 12; i++) {
      const el = this.add('i', 'fx-spark')
      el.style.background = color
      el.style.color = color
      el.style.left = `${Math.round(at.x)}px`
      el.style.top = `${Math.round(at.y)}px`
      const ang = (i / 12) * Math.PI * 2
      const d = 26 + Math.random() * 26
      this.done(el.animate([{ transform: 'translate(-50%, -50%) scale(1)', opacity: 1 }, { transform: `translate(calc(-50% + ${Math.cos(ang) * d}px), calc(-50% + ${Math.sin(ang) * d}px)) scale(0.3)`, opacity: 0 }], { duration: 600 + Math.random() * 200, easing: 'ease-out' }), el)
    }
  }

  private confetti(n: number, rain: boolean): void {
    if (reduced()) return
    const w = innerWidth
    for (let i = 0; i < n; i++) {
      const el = this.add('i', 'fx-confetti')
      el.style.background = CONFETTI[i % CONFETTI.length]!
      const x = rain ? Math.random() * w : w / 2 + (Math.random() - 0.5) * 160
      const y = rain ? -20 : innerHeight * 0.32
      el.style.left = `${Math.round(x)}px`
      el.style.top = `${Math.round(y)}px`
      const dx = rain ? (Math.random() - 0.5) * 160 : (Math.random() - 0.5) * w * 0.7
      const up = rain ? 0 : -(120 + Math.random() * 180)
      const fall = rain ? innerHeight * (0.6 + Math.random() * 0.5) : 220 + Math.random() * 260
      const rot = (Math.random() - 0.5) * 900
      this.done(el.animate([{ transform: 'translate(0, 0) rotate(0deg)', opacity: 1 }, { transform: `translate(${dx * 0.6}px, ${up}px) rotate(${rot / 2}deg)`, opacity: 1, offset: rain ? 0.2 : 0.35 }, { transform: `translate(${dx}px, ${up + fall}px) rotate(${rot}deg)`, opacity: 0 }], { duration: 1400 + Math.random() * 600, delay: Math.random() * (rain ? 400 : 120), easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'backwards' }), el)
    }
  }

  // ---------------------------------------------------------------- helpers

  private add(tag: string, cls: string): HTMLElement {
    const el = document.createElement(tag)
    el.className = cls
    this.root.append(el)
    return el
  }

  private done(a: Animation, el: HTMLElement): void {
    a.onfinish = () => {
      el.remove()
      this.texts = this.texts.filter((t) => t.el !== el)
    }
  }

  /** How many big numbers are still rising, so a new one stacks above them. */
  private stackAbove(): number {
    const now = performance.now()
    return this.texts.filter((t) => now - t.at < 900 && t.el.classList.contains('fx-amount')).length
  }

  private stackBelow(): number {
    const now = performance.now()
    return this.texts.filter((t) => now - t.at < 700 && !t.el.classList.contains('fx-amount')).length
  }

  /** You on screen (the middle of it, when the canvas can't say). */
  private source(): { x: number; y: number } {
    const g = game
    if (g?.me && g.map) {
      const [x, y] = g.renderer.mapToScreen(g.me.x, g.me.y - 28)
      const r = g.renderer.canvas.getBoundingClientRect()
      const sx = r.left + x
      const sy = r.top + y
      if (sx > 40 && sy > 80 && sx < innerWidth - 40 && sy < innerHeight - 40) return { x: sx, y: sy }
    }
    return { x: innerWidth / 2, y: innerHeight / 2 }
  }

  /** The HUD's cash counter the coins fly into: the company line's, else the one over the hotbar. */
  private counter(): HTMLElement | null {
    for (const el of document.querySelectorAll<HTMLElement>('[data-cash]')) if (el.offsetParent && el.getBoundingClientRect().width > 0) return el
    return null
  }
}

// ---------------------------------------------------------------- watchers

// The company's cash arrives two ways (the company itself, and the HUD with the player); whichever
// changed last is current.
let seenCo: number | null = null
let seenHud: number | null = null
let latest = 0
function pickCash(s: UiState): number {
  const a = s.company?.cash ?? null
  const b = s.hud?.company?.cash ?? null
  if (a !== seenCo) {
    seenCo = a
    if (a !== null) latest = a
  }
  if (b !== seenHud) {
    seenHud = b
    if (b !== null) latest = b
  }
  if (a === null && b === null) latest = 0
  return latest
}

/** The company's cash, as fresh as the server has sent it. */
export const useCash = (): number => useUi(pickCash)

/** Watches the cash for changes the server didn't explain. */
function useCashWatch(): void {
  const raw = useCash()
  const has = useUi((s) => !!(s.company || s.hud?.company))
  const cash = has ? Math.round(raw) : null
  const co = useUi((s) => s.me?.companyId ?? null)
  const last = useRef<{ co: string | null; cash: number | null }>({ co, cash })
  useEffect(() => {
    const was = last.current
    last.current = { co, cash }
    if (was.co !== co || was.cash === null || cash === null || cash === was.cash) return
    observed += cash - was.cash
    arm()
  }, [cash, co])
}

/** A skill crossing a level: its own badge. */
function useLevelWatch(): void {
  const xp = useUi((s) => s.me?.xp ?? null)
  const id = useUi((s) => s.me?.id ?? null)
  const last = useRef<{ id: string | null; levels: number[] | null }>({ id, levels: null })
  useEffect(() => {
    const levels = xp ? SKILLS.map((k) => levelOf(xp[k] ?? 0)) : null
    const was = last.current
    last.current = { id, levels }
    if (!levels || !was.levels || was.id !== id) return
    SKILLS.forEach((k, i) => {
      if (levels[i]! > was.levels![i]!) run({ kind: 'cheer', cheer: 'level', title: `${k.charAt(0).toUpperCase()}${k.slice(1)} ${levels[i]}` })
    })
  }, [xp, id])
}

/** The cash counter: rolls to a new balance (up after the coins start landing), never jumps. */
export function RollingMoney({ value, className }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value)
  const [dir, setDir] = useState<'' | 'up' | 'down'>('')
  const cur = useRef(value)
  useEffect(() => {
    const start = cur.current
    if (Math.round(start) === Math.round(value)) {
      cur.current = value
      setShown(value)
      return
    }
    const up = value > start
    const delay = up && !reduced() ? 420 : 0
    const dur = up ? 900 : 450
    const t0 = performance.now() + delay
    let raf = 0
    setDir(up ? 'up' : 'down')
    const step = (now: number) => {
      const k = Math.max(0, Math.min(1, (now - t0) / dur))
      const v = k >= 1 ? value : start + (value - start) * (1 - Math.pow(1 - k, 3))
      cur.current = v
      setShown(k >= 1 ? value : Math.round(v))
      if (k < 1) raf = requestAnimationFrame(step)
      else setDir('')
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return (
    <span className={`${className ?? ''}${dir ? ` roll-${dir}` : ''}`} data-cash>
      {money(shown)}
    </span>
  )
}
