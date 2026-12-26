// DPD after the player. When the server's crime reply or push says patrol, chase or drones, cruisers
// come from the spots it names and drive the streets towards you (straight at you once they're close),
// and drones fly straight in with a searchlight. Each sees you if you're close enough and no building is in
// the way. Stay out of sight for the pursuit's escapeMs and the page tells the server you got away; let a
// cruiser pull up beside you while you're slow, or a drone hold you in its light, and you're arrested.
// A siren plays at a moderate volume (mutable); the HUD reads the chase through getChase()/onChase().

import { type Actor, makeActor } from '../engine/actors'
import type { Look } from '../engine/art/people'
import { Cell, type GameMap, TILE } from '../engine/types'
import type { CrimeView, Pursuit } from '../shared/fta'
import { net } from './net'
import { PACE } from './pace'
import { type CarBody, type CarControls, forwardSpeed, type Impact, makeCar, shove, stepCar, unstick } from './physics'
import { toast } from './store'
import type { RoadGraph } from './traffic'
import { baseFor, facingFor, footprint } from './vehicle'

export interface ChaseState {
  /** What DPD sent (null: nobody's after you). */
  level: 'patrol' | 'chase' | 'drones' | null
  /** A unit can see you right now. */
  seen: boolean
  /** How long you've been out of sight, and how long you need, ms. */
  hiddenMs: number
  escapeMs: number
  /** Cruisers and drones on you. */
  units: number
  /** 0..1: how close they are to arresting you. */
  caught: number
}

const IDLE: ChaseState = { level: null, seen: false, hiddenMs: 0, escapeMs: 0, units: 0, caught: 0 }
let chase: ChaseState = IDLE
const subs = new Set<(c: ChaseState) => void>()

/** The chase as the HUD should show it. */
export const getChase = (): ChaseState => chase
/** Called whenever the chase changes (at most a few times a second). */
export function onChase(fn: (c: ChaseState) => void): () => void {
  subs.add(fn)
  return () => subs.delete(fn)
}
function setChase(c: ChaseState): void {
  const p = chase
  if (p.level === c.level && p.seen === c.seen && p.units === c.units && Math.abs(p.caught - c.caught) < 0.04 && Math.abs(p.hiddenMs - c.hiddenMs) < 200 && p.escapeMs === c.escapeMs) return
  chase = c
  for (const s of subs) s(c)
}

const MUTE_KEY = 'fta.sirenMuted'
/** Whether the siren is muted (for the Settings app). */
export function sirenMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}
export function setSirenMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
  } catch {
    /* storage blocked */
  }
  siren.setMuted(muted)
}

interface Cruiser {
  id: string
  kind: 'police'
  body: CarBody
  a: Actor
  route: number[] | null
  ri: number
  routedAt: number
  stuck: number
  reverse: number
  leaving: boolean
}

interface Drone {
  id: string
  kind: 'drone'
  x: number
  y: number
  a: Actor
  leaving: boolean
}

export interface PoliceHost {
  me: Actor
  map: GameMap
  graph(): RoadGraph | null
  /** The player's speed, px/s. */
  speed(): number
  view(): { x: number; y: number; w: number; h: number }
  /** Caught: the game ends any ride (the server warps the player to jail). */
  arrested(): void
}

const CAR_SIGHT = 15 * TILE
const DRONE_SIGHT = 12 * TILE
const LIGHT_R = 2.4 * TILE
const DRONE_SPEED = 13 * TILE * PACE
const BOX_S = 1.5
const LIGHT_S = 3.5
/** Nobody is caught in a chase's first seconds: time to react and run. */
const GRACE_MS = 6000

export class Police {
  cruisers: Cruiser[] = []
  drones: Drone[] = []
  private level: ChaseState['level'] = null
  private escapeMs = 0
  private hiddenMs = 0
  private seen = false
  private lastSeen = { x: 0, y: 0 }
  private box = 0
  private light = 0
  private sightAt = 0
  private evading = 0
  private arresting = false
  private startedAt = 0
  /** They've seen you, or reached where it happened: only then does losing them start to count. */
  private engaged = false
  private ctl: CarControls = { throttle: 0, steer: 0, handbrake: false }
  private impact: Impact = { speed: 0, x: 0, y: 0 }
  private actorList: Actor[] = []
  private bodyList: CarBody[] = []

  constructor(
    private host: PoliceHost,
    private look: Look,
  ) {}

  /** A crime reply or push: start, escalate or end the chase. */
  apply(crime: CrimeView | null | undefined): void {
    const p = crime?.pursuit
    if (!p || (p.response !== 'patrol' && p.response !== 'chase' && p.response !== 'drones')) {
      if (this.level) this.standDown()
      return
    }
    const fresh = !this.level
    this.level = p.response
    this.escapeMs = p.escapeMs
    if (fresh) {
      this.hiddenMs = 0
      this.box = 0
      this.light = 0
      this.startedAt = performance.now()
      this.engaged = false
      // They know where it happened.
      const me = this.host.me
      this.lastSeen = p.last.map === this.host.map.id ? { x: p.last.x * TILE + TILE / 2, y: p.last.y * TILE + TILE / 2 } : { x: me.x, y: me.y }
    }
    this.spawn(p)
  }

  private spawn(p: Pursuit): void {
    if (!this.host.map.outdoor) return
    const me = this.host.me
    for (const u of p.units) {
      if (this.cruisers.some((c) => c.id === u.id) || this.drones.some((d) => d.id === u.id)) continue
      let x = u.x * TILE + TILE / 2
      let y = u.y * TILE + TILE / 2
      // Units appear off screen, on a street.
      const v = this.host.view()
      const onScreen = x > v.x && x < v.x + v.w && y > v.y && y < v.y + v.h
      if (u.kind === 'drone') {
        if (onScreen) {
          const a = Math.atan2(y - me.y, x - me.x)
          x = me.x + Math.cos(a) * (v.w / 2 + 3 * TILE)
          y = me.y + Math.sin(a) * (v.h / 2 + 3 * TILE)
        }
        const a = makeActor(u.id, 'DPD drone', this.look, x, y)
        a.ride = 'drone'
        a.ghost = true
        a.heading = 0
        a.baseOff = 4000
        a.data = { siren: true }
        this.drones.push({ id: u.id, kind: 'drone', x, y, a, leaving: false })
        continue
      }
      const g = this.host.graph()
      // On screen: start from just past the view's edge in the same direction from the player.
      if (onScreen) {
        const a = Math.atan2(y - me.y, x - me.x)
        x = me.x + Math.cos(a) * (v.w / 2 + 4 * TILE)
        y = me.y + Math.sin(a) * (v.h / 2 + 4 * TILE)
      }
      const spot = g ? this.offScreenNode(g, x, y, true) : null
      if (spot) {
        x = spot.x
        y = spot.y
      }
      const [len, wid] = footprint('police')
      const body = makeCar(x, y, Math.atan2(me.y - y, me.x - x), len, wid, 26 * TILE * PACE)
      unstick(body, this.host.map)
      const a = makeActor(u.id, 'DPD', this.look, x, y)
      a.ride = 'police'
      a.ghost = true
      a.heading = body.h
      a.data = { siren: true, headlights: true }
      this.cruisers.push({ id: u.id, kind: 'police', body, a, route: null, ri: 0, routedAt: 0, stuck: 0, reverse: 0, leaving: false })
    }
  }

  /** A graph node near (x, y), moved off screen if it's on screen. */
  private offScreenNode(g: RoadGraph, x: number, y: number, onScreen: boolean): { x: number; y: number } | null {
    const v = this.host.view()
    let best: { x: number; y: number } | null = null
    let bd = Infinity
    for (const n of g.nodes) {
      const vis = n.x > v.x - TILE && n.x < v.x + v.w + TILE && n.y > v.y - TILE && n.y < v.y + v.h + TILE
      if ((vis && onScreen) || n.ends.length < 2) continue
      // Not on top of another cruiser.
      let taken = false
      for (const c of this.cruisers) if (Math.abs(c.body.x - n.x) < 3 * TILE && Math.abs(c.body.y - n.y) < 3 * TILE) taken = true
      if (taken) continue
      const d = Math.hypot(n.x - x, n.y - y)
      if (d < bd) {
        bd = d
        best = n
      }
    }
    return best
  }

  /** The chase is over (lost them, or the server says so): units drive and fly off. */
  private standDown(): void {
    this.level = null
    for (const c of this.cruisers) {
      c.leaving = true
      c.a.data = { ...c.a.data, siren: false }
    }
    for (const d of this.drones) d.leaving = true
    this.hiddenMs = 0
    this.box = 0
    this.light = 0
    setChase(IDLE)
  }

  /** Everything gone at once (a new map, jail). */
  clear(): void {
    this.cruisers.length = 0
    this.drones.length = 0
    this.level = null
    this.arresting = false
    setChase(IDLE)
    siren.stop()
  }

  get active(): boolean {
    return !!this.level
  }

  /** Whether any unit can see the point right now. */
  sees(x: number, y: number): boolean {
    if (!this.host.map.outdoor) return false
    for (const c of this.cruisers) if (!c.leaving && Math.hypot(c.body.x - x, c.body.y - y) < CAR_SIGHT && clearLine(this.host.map, c.body.x, c.body.y, x, y)) return true
    for (const d of this.drones) if (!d.leaving && Math.hypot(d.x - x, d.y - y) < DRONE_SIGHT) return true
    return false
  }

  update(dt: number, now: number): void {
    const me = this.host.me
    const outdoor = this.host.map.outdoor
    if (outdoor) {
      for (const c of this.cruisers) this.driveCruiser(c, dt, now)
      for (let i = 0; i < this.drones.length; i++) this.flyDrone(this.drones[i]!, i, dt, now)
      // Units that stood down leave once they're out of sight.
      const v = this.host.view()
      const out = (x: number, y: number) => x < v.x - 6 * TILE || x > v.x + v.w + 6 * TILE || y < v.y - 6 * TILE || y > v.y + v.h + 6 * TILE
      this.cruisers = this.cruisers.filter((c) => !(c.leaving && (out(c.body.x, c.body.y) || now - c.routedAt > 15_000)))
      this.drones = this.drones.filter((d) => !(d.leaving && out(d.x, d.y)))
    }
    siren.update(this.nearest(), this.level !== null && outdoor)
    if (!this.level) return
    // Who can see the player (checked a few times a second; buildings block cruisers' view).
    if (now - this.sightAt > 180) {
      this.sightAt = now
      this.seen = this.sees(me.x, me.y)
      if (this.seen) {
        this.lastSeen = { x: me.x, y: me.y }
        this.engaged = true
      }
      for (const c of this.cruisers) if (!c.leaving && Math.hypot(c.body.x - this.lastSeen.x, c.body.y - this.lastSeen.y) < 8 * TILE) this.engaged = true
      for (const d of this.drones) if (!d.leaving && Math.hypot(d.x - this.lastSeen.x, d.y - this.lastSeen.y) < 6 * TILE) this.engaged = true
    }
    if (this.seen) this.hiddenMs = 0
    else if (this.engaged || !outdoor) this.hiddenMs += dt * 1000
    // Caught: a cruiser beside you while you're slow, or a drone's light on you for a few seconds.
    let close = false
    const speed = this.host.speed()
    const grace = now - this.startedAt < GRACE_MS
    if (outdoor && !grace) {
      // A catch: a cruiser pulled up beside you while you're all but stopped, or a drone holding you in its
      // light while you're slow. Driving away fast never counts.
      for (const c of this.cruisers) if (!c.leaving && speed < 2 * TILE && Math.hypot(c.body.x - me.x, c.body.y - me.y) < c.body.len / 2 + 1.4 * TILE) close = true
      let lit = false
      for (const d of this.drones) if (!d.leaving && speed < 6 * TILE && Math.hypot(d.x - me.x, d.y - me.y) < LIGHT_R) lit = true
      this.box = close ? this.box + dt : Math.max(0, this.box - dt * 0.7)
      this.light = lit ? this.light + dt : Math.max(0, this.light - dt * 0.5)
    }
    const caught = Math.min(1, Math.max(this.box / BOX_S, this.light / LIGHT_S))
    if (caught >= 1 && !this.arresting) {
      this.arresting = true
      void net.act('arrested').then((r) => {
        this.arresting = false
        if (r.ok) {
          this.clear()
          this.host.arrested()
          if (r.msg) toast(r.msg, 'bad')
        } else this.box = this.light = 0
      })
    }
    // Out of sight long enough: tell the server.
    if (this.hiddenMs >= this.escapeMs && now > this.evading) {
      this.evading = now + 2000
      void net.act('evade').then((r) => {
        if (r.ok) {
          this.standDown()
          if (r.msg) toast(r.msg, 'good')
        }
      })
    }
    setChase({ level: this.level, seen: this.seen, hiddenMs: Math.round(this.hiddenMs), escapeMs: this.escapeMs, units: this.cruisers.length + this.drones.length, caught })
  }

  private nearest(): number {
    const me = this.host.me
    let d = Infinity
    for (const c of this.cruisers) if (!c.leaving) d = Math.min(d, Math.hypot(c.body.x - me.x, c.body.y - me.y))
    for (const dr of this.drones) if (!dr.leaving) d = Math.min(d, Math.hypot(dr.x - me.x, dr.y - me.y))
    return d
  }

  private driveCruiser(c: Cruiser, dt: number, now: number): void {
    const b = c.body
    const me = this.host.me
    const target = c.leaving ? { x: b.x + Math.cos(b.h) * 400, y: b.y + Math.sin(b.h) * 400 } : this.seen ? me : this.lastSeen
    const dist = Math.hypot(target.x - b.x, target.y - b.y)
    // Close and in sight: straight at you. Otherwise follow the streets.
    let gx = target.x
    let gy = target.y
    const direct = !c.leaving && this.seen && dist < 7 * TILE && clearLine(this.host.map, b.x, b.y, me.x, me.y)
    if (!direct && !c.leaving) {
      if (!c.route || now - c.routedAt > 700) {
        c.route = this.host.graph()?.route(b.x, b.y, target.x, target.y) ?? null
        c.ri = 0
        c.routedAt = now
      }
      const r = c.route
      if (r) {
        while (c.ri < r.length - 2 && Math.hypot(r[c.ri]! - b.x, r[c.ri + 1]! - b.y) < 1.8 * TILE) c.ri += 2
        gx = r[c.ri]!
        gy = r[c.ri + 1]!
      }
    }
    if (c.leaving) c.routedAt = c.routedAt || now
    const want = Math.atan2(gy - b.y, gx - b.x)
    let diff = want - b.h
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    const ctl = this.ctl
    const fwd = forwardSpeed(b)
    ctl.handbrake = false
    if (c.reverse > 0) {
      c.reverse -= dt
      ctl.throttle = -1
      ctl.steer = -Math.sign(diff)
    } else {
      ctl.steer = Math.max(-1, Math.min(1, diff * 2.4))
      ctl.throttle = Math.abs(diff) < 0.9 ? 1 : 0.35
      // Ease off for a sharp corner coming up, and pull up beside the player instead of ramming them.
      if (Math.abs(diff) > 0.6 && fwd > 12 * TILE) ctl.throttle = -0.4
      if (!c.leaving && dist < 2.4 * TILE + b.len / 2) ctl.throttle = fwd > 2 * TILE ? -1 : 0
      // Stuck against something: back up and try again.
      if (ctl.throttle > 0 && Math.abs(fwd) < 0.8 * TILE) c.stuck += dt
      else c.stuck = Math.max(0, c.stuck - dt)
      if (c.stuck > 1.1) {
        c.stuck = 0
        c.reverse = 0.8
      }
    }
    // Two substeps keep it out of walls at speed; cruisers don't drive through each other.
    for (let i = 0; i < 2; i++) stepCar(b, ctl, dt / 2, this.host.map, this.impact)
    for (const o of this.cruisers) if (o !== c && Math.abs(o.body.x - b.x) < 120 && Math.abs(o.body.y - b.y) < 120) shove(b, o.body, true)
    const a = c.a
    a.x = b.x
    a.y = b.y
    a.heading = b.h
    a.dir = facingFor(b.h, a.dir)
    a.baseOff = baseFor(b.h, b.len)
    a.moving = Math.abs(fwd) > 6
    // Hopelessly far: DPD sends the next car from a closer corner.
    if (!c.leaving && dist > 70 * TILE) {
      const g = this.host.graph()
      const spot = g && this.offScreenNode(g, me.x + (b.x - me.x) * 0.4, me.y + (b.y - me.y) * 0.4, true)
      if (spot) {
        b.x = spot.x
        b.y = spot.y
        b.vx = b.vy = 0
        unstick(b, this.host.map)
      }
    }
  }

  private flyDrone(d: Drone, i: number, dt: number, now: number): void {
    const me = this.host.me
    // Each drone keeps its own spot around you, so their lights overlap without stacking.
    const ang = i * 2.1
    const ox = i ? Math.cos(ang) * 1.3 * TILE : 0
    const oy = i ? Math.sin(ang) * 1.3 * TILE : 0
    const tx = d.leaving ? d.x + (d.x - me.x) : (this.seen ? me.x : this.lastSeen.x) + ox
    const ty = d.leaving ? d.y + (d.y - me.y) : (this.seen ? me.y : this.lastSeen.y) + oy
    const dx = tx - d.x
    const dy = ty - d.y
    const dist = Math.hypot(dx, dy)
    // Searching: circle the last place they saw you.
    let vx = 0
    let vy = 0
    if (!this.seen && !d.leaving && dist < 2 * TILE) {
      const a = now / 900 + d.id.length
      vx = Math.cos(a) * DRONE_SPEED * 0.4
      vy = Math.sin(a) * DRONE_SPEED * 0.4
    } else if (dist > 2) {
      const sp = Math.min(DRONE_SPEED * (d.leaving ? 1.4 : 1), dist / dt)
      vx = (dx / dist) * sp
      vy = (dy / dist) * sp
    }
    d.x += vx * dt
    d.y += vy * dt
    const a = d.a
    a.x = d.x
    a.y = d.y - 26
    if (Math.hypot(vx, vy) > 10) a.heading = Math.atan2(vy, vx)
    a.dir = facingFor(a.heading ?? 0, a.dir)
    a.moving = true
  }

  /** Cruisers and drones to draw. */
  actors(): readonly Actor[] {
    const out = this.actorList
    out.length = 0
    for (const c of this.cruisers) out.push(c.a)
    for (const d of this.drones) out.push(d.a)
    return out
  }

  /** Cruiser bodies the player's car can crash into. */
  bodies(): readonly CarBody[] {
    const out = this.bodyList
    out.length = 0
    for (const c of this.cruisers) out.push(c.body)
    return out
  }

  /** Drones' searchlights and the cruisers' light bars, drawn over the world. */
  overlay(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number, now: number): void {
    for (const d of this.drones) {
      const gx = sx(d.x)
      const gy = sy(d.y)
      const r = LIGHT_R * z
      // A faint beam from the drone, and a soft pool of light on the ground with a crisp rim.
      ctx.fillStyle = 'rgba(255, 248, 205, 0.10)'
      ctx.beginPath()
      ctx.moveTo(gx - 3 * z, sy(d.y - 40))
      ctx.lineTo(gx + 3 * z, sy(d.y - 40))
      ctx.lineTo(gx + r, gy)
      ctx.lineTo(gx - r, gy)
      ctx.closePath()
      ctx.fill()
      ctx.save()
      ctx.translate(gx, gy)
      ctx.scale(1, 0.55)
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r)
      g.addColorStop(0, 'rgba(255, 250, 215, 0.30)')
      g.addColorStop(1, 'rgba(255, 250, 215, 0.06)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
      ctx.strokeStyle = 'rgba(255, 246, 190, 0.55)'
      ctx.lineWidth = Math.max(1, 1.5 * z)
      ctx.beginPath()
      ctx.ellipse(gx, gy, r, r * 0.55, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
    if (!this.level) return
    const flash = Math.floor(now / 160) % 2
    for (const c of this.cruisers) {
      if (c.leaving) continue
      const x = sx(c.body.x)
      const y = sy(c.body.y - 20)
      const g = ctx.createRadialGradient(x, y, 0, x, y, 60 * z)
      g.addColorStop(0, flash ? 'rgba(255, 60, 60, 0.35)' : 'rgba(70, 110, 255, 0.35)')
      g.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.globalCompositeOperation = 'lighter'
      ctx.fillStyle = g
      ctx.fillRect(x - 60 * z, y - 60 * z, 120 * z, 120 * z)
      ctx.globalCompositeOperation = 'source-over'
    }
  }
}

/** Whether nothing solid lies on the straight line between two points (tile steps). */
export function clearLine(map: GameMap, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0
  const dy = y1 - y0
  const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (TILE / 2))
  for (let i = 1; i < n; i++) {
    const tx = Math.floor((x0 + (dx * i) / n) / TILE)
    const ty = Math.floor((y0 + (dy * i) / n) / TILE)
    if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return false
    if (map.cells[ty * map.w + tx] === Cell.Solid) return false
  }
  return true
}

/** The siren: a two-tone wail from WebAudio, louder as units close in, at a moderate volume. */
class Siren {
  private ctx: AudioContext | null = null
  private osc: OscillatorNode | null = null
  private gain: GainNode | null = null
  private muted = sirenMuted()
  private on = false

  setMuted(m: boolean): void {
    this.muted = m
    if (m) this.stop()
  }

  stop(): void {
    if (this.gain && this.ctx) this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1)
    this.on = false
  }

  update(dist: number, active: boolean): void {
    if (!active || this.muted || !isFinite(dist)) {
      if (this.on) this.stop()
      return
    }
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!AC) return
        this.ctx = new AC()
        const osc = this.ctx.createOscillator()
        osc.type = 'triangle'
        const filter = this.ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = 1800
        const gain = this.ctx.createGain()
        gain.gain.value = 0
        osc.connect(filter)
        filter.connect(gain)
        gain.connect(this.ctx.destination)
        osc.start()
        this.osc = osc
        this.gain = gain
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      const t = this.ctx.currentTime
      // Wail: up and down every 1.6 s.
      const phase = (t % 1.6) / 1.6
      const f = 640 + 520 * (phase < 0.5 ? phase * 2 : 2 - phase * 2)
      this.osc!.frequency.setTargetAtTime(f, t, 0.05)
      const near = Math.max(0.15, Math.min(1, 1 - (dist / TILE - 6) / 40))
      this.gain!.gain.setTargetAtTime(0.05 * near, t, 0.2)
      this.on = true
    } catch {
      /* no audio */
    }
  }
}

const siren = new Siren()
