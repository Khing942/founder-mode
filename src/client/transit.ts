// Transit you can see and ride: DART buses on their lines, DART trains on their track, cable cars on
// Main Street and Elm Street, ferries across the bay, and DART Rail and Metro trains pulling into station platforms.
//
// Each line (worlds/sf/transit.ts) is routed once, in the background, along the streets, the track or the
// water, into a path per direction (Metro lines split where they go underground). Vehicles run each path on
// a timetable; only the ones near the view exist, and they follow traffic's rules: queue behind whatever is
// ahead, never move into another vehicle or the player, wait at their stops. At a stop (or beside a stopped
// vehicle) F opens the line: pick a stop and ride there at the line's speed while the city scrolls past, or
// skip ahead for nothing extra.

import { type Actor, blocked, makeActor, say } from '../engine/actors'
import type { Look } from '../engine/art/people'
import type { Segment } from '../engine/ground'
import { TC } from '../engine/ground'
import { Cell, type GameMap, TILE } from '../engine/types'
import type { City } from '../worlds/sf/city'
import { allStations } from '../worlds/sf/regions'
import { ALL_LINES, type LineStop, stopTile, type TransitLine } from '../worlds/sf/transit'
import { net } from './net'
import { PACE } from './pace'
import { setUi, toast } from './store'
import { type Junction, RoadGraph } from './traffic'
import { baseFor, facingFor, footprint } from './vehicle'

/** A line routed into paths: per direction, one or more runs (a Metro line breaks at its tunnels). */
export interface Built {
  line: TransitLine
  /** dirs[0]: first stop to last; dirs[1]: back. */
  dirs: [Run[], Run[]]
}

export interface Run {
  pts: Float32Array
  cum: Float32Array
  len: number
  /** Stops along this run: distance, the line's stop index, name, where to stand (tiles), and a bus's lane there (at the kerb). */
  stops: { s: number; idx: number; name: string; x: number; y: number; lane?: number }[]
  /** The lane at each point (px right of the line): traffic's lane where it shares a street, else the middle. */
  lanes?: Float32Array
  /** Its ends are the line's real ends (turn round there) or tunnel mouths and the map's edge (vanish). */
  startEnd: boolean
  endEnd: boolean
}

export interface TransitVehicle extends Actor {
  b: Built
  /** Which way along the line (0: to the last stop). */
  way: 0 | 1
  run: number
  s: number
  v: number
  dwell: number
  served: number
  fade: number
  leaving: boolean
  len: number
  wid: number
  lane: number
  kind: string
  key: string
  stuck: number
  /** Where its timetable puts it, as an offset along the run (null once it has turned round off its timetable). */
  sched: number | null
  /** The junction it's holding, if any. */
  holding: Junction | null
  /** What it's waiting for, when it's waiting (for debugging, as traffic's cars). */
  why: string
}

export interface LineOption {
  line: string
  dir: 0 | 1
  run: number
  /** Index into the run's stops where you get on. */
  from: number
  /** A vehicle standing here to get into (its id). */
  vehicle?: string
}

export interface TransitHost {
  me: Actor
  map: GameMap
  regionHere(): City | undefined
  /** Vehicles from traffic, parked cars and the player's own: transit must not drive into them. */
  others(): Iterable<{ x: number; y: number; heading?: number; h?: number; len: number; wid: number }>
  /** A traffic car in the way for too long: ask traffic to clear it. */
  clearTraffic(x: number, y: number): void
  /** Traffic's road graph (its junctions are held while a vehicle crosses). */
  graph(): RoadGraph | null
  /** People out on foot (they're stopped for when they're crossing in front). */
  people(): Iterable<Actor>
  view(): { x: number; y: number; w: number; h: number }
  shake?(px: number): void
}

const KIND: Record<string, string> = { bus: 'muni', metro: 'lrv', cable: 'cable_car', ferry: 'ferry' }
const SPACING: Record<string, number> = { bus: 70, metro: 90, cable: 40, ferry: 260 }
const GAP = 0.5 * TILE
const DWELL = 3
/** The timetable's pace against a line's top speed (time at stops and lights). */
const SCHEDULE = 0.55
/** Car styles: where a line shares the street, it keeps to traffic's lane. */
const CAR_STREETS = new Set(['street', 'arterial', 'boulevard', 'alley'])

// Scratch.
const Q = { x: 0, y: 0, h: 0, i: 0 }

/** The point and heading at distance s along a run (lane: px to the right of travel), into Q. */
export function at(r: Run, s: number, lane: number, hint = 0): typeof Q {
  const n = r.cum.length - 1
  let i = Math.max(0, Math.min(n - 1, hint))
  while (i > 0 && r.cum[i]! > s) i--
  while (i < n - 1 && r.cum[i + 1]! < s) i++
  const ax = r.pts[i * 2]!
  const ay = r.pts[i * 2 + 1]!
  const bx = r.pts[i * 2 + 2]!
  const by = r.pts[i * 2 + 3]!
  const l = r.cum[i + 1]! - r.cum[i]! || 1
  const t = Math.max(0, Math.min(1, (s - r.cum[i]!) / l))
  const fx = (bx - ax) / l
  const fy = (by - ay) / l
  // Off the line, the lane bends round a corner along both pieces' directions (as traffic's does), so it never jumps there.
  let ux = fx
  let uy = fy
  if (lane) {
    const B = Math.min(16, l / 2)
    const toEnd = r.cum[i + 1]! - s
    const fromStart = s - r.cum[i]!
    let j = -1
    let w = 0
    if (toEnd < B && i + 1 < n) ((j = i + 1), (w = 0.5 * (1 - toEnd / B)))
    else if (fromStart < B && i > 0) ((j = i - 1), (w = 0.5 * (1 - fromStart / B)))
    if (j >= 0) {
      const lj = r.cum[j + 1]! - r.cum[j]! || 1
      ux = fx * (1 - w) + ((r.pts[j * 2 + 2]! - r.pts[j * 2]!) / lj) * w
      uy = fy * (1 - w) + ((r.pts[j * 2 + 3]! - r.pts[j * 2 + 1]!) / lj) * w
      const ul = Math.hypot(ux, uy) || 1
      ux /= ul
      uy /= ul
    }
  }
  Q.x = ax + (bx - ax) * t - uy * lane
  Q.y = ay + (by - ay) * t + ux * lane
  Q.h = Math.atan2(fy, fx)
  Q.i = i
  return Q
}

export function makeRun(pts: number[]): Run | null {
  // Drop repeated points.
  const xs: number[] = []
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const n = xs.length
    if (n && Math.hypot(pts[i]! - xs[n - 2]!, pts[i + 1]! - xs[n - 1]!) < 1) continue
    xs.push(pts[i]!, pts[i + 1]!)
  }
  if (xs.length < 4) return null
  const p = new Float32Array(xs)
  const cum = new Float32Array(xs.length / 2)
  for (let i = 1; i < cum.length; i++) cum[i] = cum[i - 1]! + Math.hypot(p[i * 2]! - p[i * 2 - 2]!, p[i * 2 + 1]! - p[i * 2 - 1]!)
  return { pts: p, cum, len: cum[cum.length - 1]!, stops: [], startEnd: true, endEnd: true }
}

/** Distance along a run of the point nearest (x, y) px. */
export function nearestS(r: Run, x: number, y: number): { s: number; d: number } {
  let best = { s: 0, d: Infinity }
  for (let i = 0; i + 1 < r.cum.length; i++) {
    const ax = r.pts[i * 2]!
    const ay = r.pts[i * 2 + 1]!
    const dx = r.pts[i * 2 + 2]! - ax
    const dy = r.pts[i * 2 + 3]! - ay
    const l2 = dx * dx + dy * dy || 1
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2))
    const d = Math.hypot(ax + dx * t - x, ay + dy * t - y)
    if (d < best.d) best = { s: r.cum[i]! + t * Math.sqrt(l2), d }
  }
  return best
}

/** Rotated-rectangle overlap (as traffic's), grown by pad px. */
function overlaps(ax: number, ay: number, ah: number, al: number, aw: number, bx: number, by: number, bh: number, bl: number, bw: number, pad: number): boolean {
  const dx = bx - ax
  const dy = by - ay
  const ra = Math.hypot(al, aw) / 2 + pad
  const rb = Math.hypot(bl, bw) / 2
  if (dx * dx + dy * dy > (ra + rb) * (ra + rb)) return false
  const ac = Math.cos(ah)
  const as = Math.sin(ah)
  const bc = Math.cos(bh)
  const bs = Math.sin(bh)
  const axes = AXES
  axes[0] = ac
  axes[1] = as
  axes[2] = -as
  axes[3] = ac
  axes[4] = bc
  axes[5] = bs
  axes[6] = -bs
  axes[7] = bc
  for (let i = 0; i < 8; i += 2) {
    const ux = axes[i]!
    const uy = axes[i + 1]!
    const ea = (Math.abs(ac * ux + as * uy) * al) / 2 + (Math.abs(-as * ux + ac * uy) * aw) / 2 + pad
    const eb = (Math.abs(bc * ux + bs * uy) * bl) / 2 + (Math.abs(-bs * ux + bc * uy) * bw) / 2
    if (Math.abs(dx * ux + dy * uy) > ea + eb) return false
  }
  return true
}

const AXES = new Float64Array(8)
const CLIP: [number, number] = [0, 0]

export class Transit {
  built: Built[] = []
  vehicles: TransitVehicle[] = []
  private building = false
  private actorList: Actor[] = []
  /** The player's ride, if they're on one. */
  ride: { b: Built; dir: 0 | 1; run: number; s: number; v: number; to: number; toName: string; waited: number; kind: string; lane: number } | null = null
  /** Trains in a station room. */
  private platform: Actor | null = null

  constructor(
    private host: TransitHost,
    private look: Look,
  ) {}

  /** Routes every line (once, a little after the city loads, so it never holds up a frame you're playing). */
  ensureBuilt(): void {
    if (this.building || this.built.length) return
    const city = this.host.regionHere()
    if (!city || city.id !== 'sf') return
    this.building = true
    setTimeout(() => {
      const t0 = performance.now()
      this.built = buildLines(city)
      console.info(`[transit] ${this.built.length} lines routed in ${Math.round(performance.now() - t0)} ms`)
    }, 1500)
  }

  // ---------------------------------------------------------------- the vehicles

  update(dt: number, now: number): void {
    const map = this.host.map
    if (!map.outdoor) {
      this.vehicles.length = 0
      this.updatePlatform(dt, now)
      return
    }
    this.platform = null
    this.ensureBuilt()
    if (!this.built.length) return
    const v = this.host.view()
    const t = now / 1000
    // Who should be near the view by the timetable.
    const pad = 8 * TILE
    for (const b of this.built) {
      const spacing = SPACING[b.line.mode]! * TILE
      for (const dir of [0, 1] as const)
        b.dirs[dir].forEach((r, ri) => {
          const n = Math.max(1, Math.round(r.len / spacing))
          const gap = r.len / n
          const phase = (hashStr(b.line.id) % 1000) / 1000
          for (let k = 0; k < n; k++) {
            const key = `${b.line.id}|${dir}|${ri}|${k}`
            if (this.vehicles.some((x) => x.key === key) || this.ride?.b === b) continue
            const s = (((t * b.line.speed * PACE * TILE * SCHEDULE + k * gap + phase * gap) % r.len) + r.len) % r.len
            const p = at(r, s, 0, 0)
            if (p.x < v.x - pad || p.x > v.x + v.w + pad || p.y < v.y - pad || p.y > v.y + v.h + pad) continue
            // Appear just out of sight (or anywhere when the view first fills).
            const inside = p.x > v.x && p.x < v.x + v.w && p.y > v.y && p.y < v.y + v.h
            if (inside && this.vehicles.length > 0) continue
            this.spawn(b, dir, ri, s, key, k * gap + phase * gap)
          }
        })
    }
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const tv = this.vehicles[i]!
      this.drive(tv, dt, now)
      const far = 22 * TILE
      const out = tv.x < v.x - far || tv.x > v.x + v.w + far || tv.y < v.y - far || tv.y > v.y + v.h + far
      if (out || (tv.leaving && tv.fade <= 0)) this.vehicles.splice(i, 1)
    }
  }

  private spawn(b: Built, dir: 0 | 1, run: number, s: number, key: string, sched: number): void {
    const kind = KIND[b.line.mode]!
    const [len, wid] = footprint(kind)
    const r = b.dirs[dir][run]!
    const lane = r.lanes?.[at(r, s, 0).i] ?? 0
    const p = at(r, s, lane)
    for (const o of this.vehicles) if (overlaps(p.x, p.y, p.h, len, wid, o.x, o.y, o.heading ?? 0, o.len, o.wid, TILE)) return
    for (const o of this.host.others()) if (overlaps(p.x, p.y, p.h, len, wid, o.x, o.y, o.heading ?? o.h ?? 0, o.len, o.wid, TILE)) return
    const tv = makeActor(`tv|${key}`, '', this.look, p.x, p.y) as TransitVehicle
    Object.assign(tv, { b, way: dir, run, s, v: b.line.speed * PACE * TILE * 0.5, dwell: 0, served: -1, fade: 0, leaving: false, len, wid, lane, kind, key, stuck: 0, sched, holding: null, why: '' })
    tv.ride = kind
    tv.rideVariant = b.line.sign
    tv.ghost = true
    tv.heading = p.h
    tv.dir = facingFor(p.h, 0)
    tv.baseOff = baseFor(p.h, len)
    tv.alpha = 0
    tv.tag = undefined
    this.vehicles.push(tv)
  }

  private drive(tv: TransitVehicle, dt: number, now: number): void {
    const r = tv.b.dirs[tv.way][tv.run]!
    const cruise = tv.b.line.speed * PACE * TILE
    // Its timetable: running early it eases off and waits longer at stops, so vehicles on a line never bunch.
    const pace = cruise * SCHEDULE
    let early = 0
    if (tv.sched !== null) {
      const due = ((((now / 1000) * pace + tv.sched) % r.len) + r.len) % r.len
      early = tv.s - due
      if (early > r.len / 2) early -= r.len
      if (early < -r.len / 2) early += r.len
    }
    let limit = tv.leaving ? 0 : early > 2 * TILE ? cruise * 0.7 : cruise
    tv.why = ''
    let laneWant = r.lanes?.[at(r, tv.s, 0).i] ?? 0
    // The next stop: slow, pull in to the kerb (buses), stop, wait (longer if the player is standing there or it's early).
    for (const st of r.stops) {
      if (st.idx === tv.served || st.s < tv.s - 4) {
        if (st.idx === tv.served && st.lane !== undefined && tv.s - st.s < 2.5 * TILE) laneWant = st.lane
        continue
      }
      const to = st.s - tv.s
      if (st.lane !== undefined && to < 8 * TILE) laneWant = st.lane
      if (to < 10 * TILE) limit = Math.min(limit, Math.sqrt(2 * 10 * TILE * Math.max(0, to)))
      if (to < 6 && tv.v < 0.5 * TILE) {
        tv.served = st.idx
        tv.dwell = DWELL + (early > 0 ? Math.min(tv.kind === 'muni' || tv.kind === 'ferry' ? 10 : 4, early / pace) : 0)
        const me = this.host.me
        if (Math.hypot(me.x - st.x * TILE, me.y - st.y * TILE) < 3 * TILE) tv.dwell = Math.max(tv.dwell, 7)
      }
      break
    }
    // The end of the run: turn round at a real end; vanish into a tunnel or off the map.
    const toEnd = r.len - tv.s
    if (toEnd < 10 * TILE) limit = Math.min(limit, Math.sqrt(2 * 10 * TILE * Math.max(0, toEnd - 4)))
    if (toEnd < 6 && tv.v < 0.5 * TILE && tv.dwell <= 0) {
      if (!r.endEnd) tv.leaving = true
      else {
        // Turn round onto the other direction's run that starts here.
        const back = tv.b.dirs[tv.way ? 0 : 1]
        const end = at(r, r.len, 0)
        let best = -1
        let bd = Infinity
        back.forEach((o, i) => {
          const d = Math.hypot(o.pts[0]! - end.x, o.pts[1]! - end.y)
          if (d < bd) ((bd = d), (best = i))
        })
        if (best >= 0 && bd < 12 * TILE) {
          tv.way = tv.way ? 0 : 1
          tv.run = best
          tv.s = 0
          tv.served = -1
          tv.dwell = 4
          tv.key = `${tv.key}~`
          tv.sched = null
          // Moves onto the new run next step (checked like any other move).
          return
        } else tv.leaving = true
      }
    }
    // Whatever is ahead in its path: queue behind it.
    const fx = Math.cos(tv.heading ?? 0)
    const fy = Math.sin(tv.heading ?? 0)
    const look = tv.len / 2 + 5 * TILE
    const ahead = (ox: number, oy: number, oh: number, ol: number, ow: number) => {
      const rx = ox - tv.x
      const ry = oy - tv.y
      const along = rx * fx + ry * fy
      if (along <= 0 || along > look + ol / 2) return
      if (Math.abs(rx * -fy + ry * fx) > (tv.wid + ow) / 2) return
      // Oncoming on its left: passing (lines' own vehicles squeeze by on narrow streets).
      if (Math.cos(oh - (tv.heading ?? 0)) < -0.6 && rx * -fy + ry * fx < (ol === tv.len || ow === tv.wid ? 0 : -4)) return
      const gap = along - (tv.len + ol) / 2 - GAP
      const l = gap <= 0 ? 0 : Math.sqrt(2 * 10 * TILE * gap)
      if (l < limit) ((limit = l), (tv.why = 'queue'))
    }
    for (const o of this.vehicles) if (o !== tv) ahead(o.x, o.y, o.heading ?? 0, o.len, o.wid)
    for (const o of this.host.others()) ahead(o.x, o.y, o.heading ?? o.h ?? 0, o.len, o.wid)
    this.crossJunction(tv, r, now, (l) => {
      if (l < limit) ((limit = l), (tv.why = 'junction'))
    })
    // People crossing in front.
    const city = this.host.regionHere()
    if (city && tv.kind !== 'ferry')
      for (const a of this.host.people()) {
        const rx = a.x - tv.x
        const ry = a.y - tv.y
        const along = rx * fx + ry * fy
        if (along <= 0 || along > look || Math.abs(rx * -fy + ry * fx) > tv.wid / 2 + 6) continue
        if (city.ground.tileClass(Math.floor(a.x / TILE), Math.floor((a.y - 4) / TILE)) !== TC.road) continue
        const gap = along - tv.len / 2 - 10
        const l = gap <= 0 ? 0 : Math.sqrt(2 * 10 * TILE * gap)
        if (l < limit) ((limit = l), (tv.why = 'people'))
      }
    const me = this.host.me
    // The player in the road ahead (waiting on the sidewalk at a stop is no reason to stop short).
    const meTile = city?.ground.tileClass(Math.floor(me.x / TILE), Math.floor((me.y - 4) / TILE))
    if (!this.ride && !me.hidden && (tv.kind === 'ferry' || meTile === TC.road || meTile === TC.rail)) {
      const rx = me.x - tv.x
      const ry = me.y - tv.y
      const along = rx * fx + ry * fy
      if (along > 0 && along < look && Math.abs(rx * -fy + ry * fx) < tv.wid / 2 + 8) {
        limit = 0
        tv.why = 'player'
        if (!tv.bubble && tv.stuck > 1.5) say(tv, tv.kind === 'cable_car' ? '*clang clang*' : tv.kind === 'ferry' ? '*horn*' : '*ding ding*', now, 1.5)
      }
    }
    if (tv.dwell > 0) {
      tv.dwell -= dt
      limit = 0
      tv.why = 'stop'
    }
    tv.v = tv.v < limit ? Math.min(limit, tv.v + 5 * TILE * dt) : Math.max(limit, tv.v - 14 * TILE * dt)
    const ns = Math.min(r.len, tv.s + tv.v * dt)
    // Easing across to its lane (the kerb at a stop), mostly while it's moving.
    const lane0 = tv.lane
    const sway = (0.15 + Math.min(1, tv.v / (2 * TILE))) * 1.3 * TILE * dt
    const lane = lane0 + Math.max(-sway, Math.min(sway, laneWant - lane0))
    let p = at(r, ns, lane)
    let h = tv.heading ?? p.h
    let diff = p.h - h
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    h += diff * Math.min(1, dt * 6)
    // Never into anything.
    const blocked = (px: number, py: number) => {
      for (const o of this.vehicles) {
        if (o === tv) continue
        // Another line's vehicle coming the other way, well over on its left: they pass, a little tight.
        if (Math.cos((o.heading ?? 0) - h) < -0.7 && (o.x - px) * -Math.sin(h) + (o.y - py) * Math.cos(h) < -tv.wid * 0.5) continue
        if (overlaps(px, py, h, tv.len, tv.wid, o.x, o.y, o.heading ?? 0, o.len, o.wid, 2) && !overlaps(tv.x, tv.y, tv.heading ?? 0, tv.len, tv.wid, o.x, o.y, o.heading ?? 0, o.len, o.wid, 2)) return true
      }
      for (const o of this.host.others()) if (overlaps(px, py, h, tv.len, tv.wid, o.x, o.y, o.heading ?? o.h ?? 0, o.len, o.wid, 2) && !overlaps(tv.x, tv.y, tv.heading ?? 0, tv.len, tv.wid, o.x, o.y, o.heading ?? o.h ?? 0, o.len, o.wid, 2)) return true
      return !this.ride && !me.hidden && circle(px, py, h, tv.len, tv.wid, me.x, me.y, 12) && !circle(tv.x, tv.y, tv.heading ?? 0, tv.len, tv.wid, me.x, me.y, 12)
    }
    let hit = false
    if (ns !== tv.s || lane !== lane0 || Math.abs(diff) > 0.001) {
      hit = blocked(p.x, p.y)
      // Something at the kerb (a parked car): carry on in its lane instead.
      if (hit && lane !== lane0) {
        p = at(r, ns, lane0)
        hit = blocked(p.x, p.y)
        if (!hit) tv.lane = lane0
      } else if (!hit) tv.lane = lane
    }
    // Nose to nose with the other direction (a narrow street, a single track, a contraflow lane): both ease to their right to pass.
    if (tv.v < 0.3 * TILE && tv.dwell <= 0 && tv.stuck > 1.5) {
      if (this.vehicles.some((o) => o !== tv && Math.cos((o.heading ?? 0) - h) < -0.7 && Math.hypot(o.x - tv.x, o.y - tv.y) < (o.len + tv.len) / 2 + TILE)) {
        const q = at(r, tv.s, lane0 + 3)
        if (lane0 < laneWant + tv.wid && !blocked(q.x, q.y)) {
          tv.lane = lane0 + 3
          tv.x = q.x
          tv.y = q.y
        }
      }
    }
    if (hit) {
      tv.v = 0
      tv.why = 'hit'
      tv.stuck += dt
      // A car parked across a bus's path for long: traffic clears it.
      if (tv.stuck > 3) this.host.clearTraffic(p.x, p.y)
    } else {
      tv.s = ns
      tv.x = p.x
      tv.y = p.y
      tv.heading = h
      tv.stuck = tv.v < 0.2 * TILE && tv.dwell <= 0 ? tv.stuck + dt : 0
    }
    tv.moving = tv.v > 4
    tv.fade = tv.leaving ? tv.fade - dt * 2 : Math.min(1, tv.fade + dt * 2)
    tv.alpha = Math.max(0, tv.fade)
    tv.dir = facingFor(tv.heading ?? 0, tv.dir)
    tv.baseOff = baseFor(tv.heading ?? 0, tv.len)
  }

  actors(): readonly Actor[] {
    const out = this.actorList
    out.length = 0
    for (const v of this.vehicles) out.push(v)
    if (this.platform) out.push(this.platform)
    return out
  }

  // ---------------------------------------------------------------- stops and boarding

  /** Stop signs near (x, y) for the renderer (bus and cable car stops; Metro stops have their own). */
  signsNear(x: number, y: number, r: number, out: { x: number; y: number }[]): void {
    out.length = 0
    for (const b of this.built) {
      if (b.line.mode !== 'bus' && b.line.mode !== 'cable') continue
      for (const runs of b.dirs)
        for (const run of runs)
          for (const st of run.stops) {
            const sx = st.x * TILE
            const sy = st.y * TILE
            if (Math.abs(sx - x) < r && Math.abs(sy - y) < r && !out.some((o) => Math.abs(o.x - sx) < 20 && Math.abs(o.y - sy) < 20)) out.push({ x: sx, y: sy })
          }
    }
  }

  /** Every line you could take from where you stand (a stop within reach), nearest first. */
  optionsHere(): LineOption[] {
    const me = this.host.me
    const out: (LineOption & { d: number })[] = []
    for (const b of this.built)
      for (const dir of [0, 1] as const)
        b.dirs[dir].forEach((run, ri) =>
          run.stops.forEach((st, si) => {
            if (si === run.stops.length - 1) return
            const d = Math.hypot(st.x * TILE - me.x, st.y * TILE - me.y)
            if (d < (b.line.mode === 'ferry' ? 4 : 2.4) * TILE) out.push({ line: b.line.id, dir, run: ri, from: si, d })
          }),
        )
    out.sort((a, b) => a.d - b.d)
    return out
  }

  /** A stopped line vehicle you're standing beside. */
  vehicleHere(): TransitVehicle | null {
    const me = this.host.me
    for (const tv of this.vehicles) {
      if (tv.v > TILE || tv.fade < 0.6) continue
      const h = tv.heading ?? 0
      const rx = me.x - tv.x
      const ry = me.y - tv.y
      const along = Math.max(0, Math.abs(rx * Math.cos(h) + ry * Math.sin(h)) - tv.len / 2)
      const side = Math.max(0, Math.abs(-rx * Math.sin(h) + ry * Math.cos(h)) - tv.wid / 2)
      // Beside it, or anywhere at the stop it's standing at (from the sidewalk too).
      const st = tv.dwell > 0 ? tv.b.dirs[tv.way][tv.run]?.stops.find((x) => x.idx === tv.served) : undefined
      if (Math.hypot(along, side) < 2.2 * TILE || (st && Math.hypot(me.x - st.x * TILE, me.y - st.y * TILE) < 2.6 * TILE)) return tv
    }
    return null
  }

  private jIndex: { g: RoadGraph | null; cells: Map<number, Junction[]> } = { g: null, cells: new Map() }

  /** The junction of traffic's graph covering (x, y) (within `extra` px of its box). */
  private junctionAt(x: number, y: number, extra: number): Junction | null {
    const g = this.host.graph()
    if (!g) return null
    if (this.jIndex.g !== g) {
      const cells = new Map<number, Junction[]>()
      const seen = new Set<Junction>()
      for (const n of g.nodes) {
        if (!n.j || seen.has(n.j)) continue
        seen.add(n.j)
        const k = Math.floor(n.j.y / (8 * TILE)) * 4096 + Math.floor(n.j.x / (8 * TILE))
        const l = cells.get(k)
        if (l) l.push(n.j)
        else cells.set(k, [n.j])
      }
      this.jIndex = { g, cells }
    }
    const cx = Math.floor(x / (8 * TILE))
    const cy = Math.floor(y / (8 * TILE))
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) for (const j of this.jIndex.cells.get((cy + dy) * 4096 + cx + dx) ?? []) if (Math.hypot(j.x - x, j.y - y) < j.r + extra) return j
    return null
  }

  /**
   * Crossing a junction: wait for cars already crossing its way to clear, then hold it (traffic across waits)
   * until through. Standing at a stop it holds nothing, so cross traffic keeps moving.
   */
  private crossJunction(tv: TransitVehicle, r: Run, now: number, cap: (limit: number) => void): void {
    if (tv.kind === 'ferry') return
    const front = at(r, Math.min(r.len, tv.s + tv.len / 2 + 1.2 * TILE), 0)
    let j = this.junctionAt(front.x, front.y, 0.5 * TILE)
    const held = tv.holding
    if (!j && held && Math.hypot(tv.x - held.x, tv.y - held.y) < held.r + tv.len / 2 + TILE) j = held
    const inside = !!j && Math.hypot(tv.x - j.x, tv.y - j.y) < j.r + tv.len / 2 - 4
    // Only while it's on its way through: standing short of the box (at a stop, in a queue) it holds nothing.
    if (!j || (!inside && (tv.dwell > 0 || tv.v < 0.3 * TILE))) {
      tv.holding = null
      return
    }
    const head = tv.heading ?? front.h
    if (tv.holding !== j) {
      // Cars crossing its way, or another line's vehicle holding it across.
      const other = j.held !== undefined && j.held > now && j.heldBy !== tv && crosses(head, j.heldHead ?? 0)
      if (!inside && (other || j.occ.some((o) => now - o.at < 4000 && o.car.holding === j && crosses(head, o.head)))) {
        const gap = Math.hypot(j.x - tv.x, j.y - tv.y) - j.r - tv.len / 2 - 0.5 * TILE
        cap(gap <= 0 ? 0 : Math.sqrt(2 * 10 * TILE * gap))
        return
      }
      tv.holding = j
    }
    j.held = now + 400
    j.heldHead = head
    j.heldBy = tv
  }

  /** What F does here: the line(s) at this stop, or the vehicle standing beside you. */
  action(): { label: string; run: () => void; d: number } | null {
    if (!this.built.length || !this.host.map.outdoor) return null
    const tv = this.vehicleHere()
    if (tv) {
      const r = tv.b.dirs[tv.way][tv.run]!
      const next = r.stops.findIndex((s) => s.s >= tv.s - 8)
      const from = Math.max(0, next < 0 ? r.stops.length - 1 : next)
      return { label: `Board the ${tv.b.line.name} to ${tv.b.line.dest[tv.way]}`, run: () => setUi({ panel: { kind: 'line', options: [{ line: tv.b.line.id, dir: tv.way, run: tv.run, from, vehicle: tv.id }] } }), d: 0 }
    }
    const opts = this.optionsHere()
    if (!opts.length) return null
    const first = this.built.find((b) => b.line.id === opts[0]!.line)!
    const more = new Set(opts.map((o) => o.line)).size - 1
    const l = first.line
    const what = l.mode === 'ferry' ? `Take the ferry to ${l.dest[opts[0]!.dir]}` : l.mode === 'cable' ? `Hop on the ${l.name} cable car` : `Take the ${l.name} to ${l.dest[opts[0]!.dir]}`
    return { label: `${what}${more ? ` (+${more} more)` : ''}`, run: () => setUi({ panel: { kind: 'line', options: opts.map((o) => ({ line: o.line, dir: o.dir, run: o.run, from: o.from })) } }), d: 0 }
  }

  /** Line options at a station (a Metro stop, a ferry dock), for its own panel. */
  optionsAtStation(id: string): LineOption[] {
    const out: LineOption[] = []
    for (const b of this.built)
      for (const dir of [0, 1] as const)
        b.dirs[dir].forEach((run, ri) =>
          run.stops.forEach((st, si) => {
            const s = b.line.stops[st.idx]
            if (si < run.stops.length - 1 && s && typeof s.at === 'string' && s.at === id) out.push({ line: b.line.id, dir, run: ri, from: si })
          }),
        )
    return out
  }

  /** The route and stops of an option (for the line panel's map and list). */
  describe(o: LineOption): { b: Built; run: Run } | null {
    const b = this.built.find((x) => x.line.id === o.line)
    const run = b?.dirs[o.dir][o.run]
    return b && run ? { b, run } : null
  }

  // ---------------------------------------------------------------- riding

  /** Pays and gets on: ride from the option's stop to stop `to` (an index into the run's stops). */
  async board(o: LineOption, to: number): Promise<boolean> {
    const d = this.describe(o)
    if (!d) return false
    const { b, run } = d
    const dest = run.stops[to]
    const from = run.stops[o.from]
    if (!dest || !from) return false
    const mode = b.line.mode === 'cable' ? 'cable' : b.line.mode === 'ferry' ? 'ferry' : 'muni'
    const r = await net.act('fare', { mode, to: b.line.id === 'alcatraz' ? 'alcatraz' : dest.name })
    if (!r.ok) {
      if (r.msg) toast(r.msg, 'bad')
      return false
    }
    // Get into the vehicle that's here (it leaves the timetable), or the one that just pulled in.
    let s = from.s
    const tv = o.vehicle ? this.vehicles.find((v) => v.id === o.vehicle) : null
    if (tv) {
      s = tv.s
      this.vehicles.splice(this.vehicles.indexOf(tv), 1)
    }
    const kind = KIND[b.line.mode]!
    this.ride = { b, dir: o.dir, run: o.run, s, v: 0, to: dest.s, toName: dest.name, waited: 0, kind, lane: run.lanes?.[at(run, s, 0).i] ?? 0 }
    const me = this.host.me
    me.ride = kind
    me.rideVariant = b.line.sign
    me.ghost = true
    me.path = undefined
    setUi({ panel: null, transitRide: { line: b.line.name, to: dest.name } })
    toast(`${b.line.name} to ${dest.name}. ${r.msg ?? ''}`.trim(), 'info')
    return true
  }

  /** One fixed step of the ride: along the line, stopping for whatever is ahead, at the line's speed. */
  stepRide(dt: number): void {
    const rd = this.ride
    if (!rd) return
    const run = rd.b.dirs[rd.dir][rd.run]!
    const me = this.host.me
    const cruise = rd.b.line.speed * PACE * TILE
    const to = rd.to - rd.s
    let limit = Math.min(cruise, Math.sqrt(2 * 10 * TILE * Math.max(0, to)) + 0.5 * TILE)
    const [len, wid] = footprint(rd.kind)
    const fx = Math.cos(me.heading ?? 0)
    const fy = Math.sin(me.heading ?? 0)
    let blocker: { x: number; y: number } | null = null
    for (const o of this.host.others()) {
      const rx = o.x - me.x
      const ry = o.y - me.y
      const along = rx * fx + ry * fy
      if (along <= 0 || along > len / 2 + 4 * TILE + o.len / 2) continue
      if (Math.abs(rx * -fy + ry * fx) > (wid + o.wid) / 2) continue
      if (Math.cos((o.heading ?? o.h ?? 0) - (me.heading ?? 0)) < -0.6 && rx * -fy + ry * fx < -4) continue
      const gap = along - (len + o.len) / 2 - GAP
      if (gap < 3 * TILE) blocker = o
      limit = Math.min(limit, gap <= 0 ? 0 : Math.sqrt(2 * 10 * TILE * gap))
    }
    for (const o of this.vehicles) {
      const rx = o.x - me.x
      const ry = o.y - me.y
      const along = rx * fx + ry * fy
      if (along > 0 && along < len / 2 + 4 * TILE + o.len / 2 && Math.abs(rx * -fy + ry * fx) < (wid + o.wid) / 2) limit = Math.min(limit, Math.max(0, along - (len + o.len) / 2 - GAP) * 2)
    }
    if (limit < 0.3 * TILE) {
      rd.waited += dt
      // Something parked in the way for a while: traffic moves it.
      if (blocker && rd.waited > 2.5) {
        this.host.clearTraffic(blocker.x, blocker.y)
        rd.waited = 0
      }
    } else rd.waited = 0
    rd.v = rd.v < limit ? Math.min(limit, rd.v + 5 * TILE * dt) : Math.max(limit, rd.v - 14 * TILE * dt)
    rd.s = Math.min(rd.to, rd.s + rd.v * dt)
    // In its lane, at the kerb for the last stretch to your stop.
    const kerb = run.stops.find((st) => Math.abs(st.s - rd.to) < 1)?.lane
    const want = kerb !== undefined && rd.to - rd.s < 8 * TILE ? kerb : (run.lanes?.[at(run, rd.s, 0).i] ?? 0)
    rd.lane += Math.max(-1.3 * TILE * dt, Math.min(1.3 * TILE * dt, want - rd.lane))
    const p = at(run, rd.s, rd.lane)
    me.x = p.x
    me.y = p.y
    let h = me.heading ?? p.h
    let diff = p.h - h
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    h += diff * Math.min(1, dt * 6)
    me.heading = h
    me.dir = facingFor(h, me.dir)
    me.baseOff = baseFor(h, len)
    me.moving = rd.v > 4
    if (rd.to - rd.s < 2) this.arrive()
  }

  /** Straight to the stop, for nothing extra. */
  skip(): void {
    const rd = this.ride
    if (!rd) return
    rd.s = rd.to
    this.arrive()
  }

  private arrive(): void {
    const rd = this.ride
    if (!rd) return
    const run = rd.b.dirs[rd.dir][rd.run]!
    const st = run.stops.find((s) => Math.abs(s.s - rd.to) < 2)
    this.ride = null
    const me = this.host.me
    me.ride = null
    me.ghost = false
    me.heading = undefined
    me.baseOff = undefined
    me.moving = false
    setUi({ transitRide: null })
    const line = rd.b.line
    // An off-map ferry: the trip itself, then back to where you started.
    if (line.offMap && st && st.idx === line.stops.length - 1) {
      setUi({ fade: `${line.name}: a few hours across the bay. The boat brings you back to the Dallas Farmers Market.` })
      setTimeout(() => {
        setUi({ fade: null })
        const start = run.stops[0]
        if (start) this.standAt(start.x, start.y)
      }, 2600)
      return
    }
    if (st) this.standAt(st.x, st.y)
    toast(`Arrived: ${rd.toName}.`, 'good')
  }

  /** Off at a stop: on the sidewalk (or dock) next to it. */
  private standAt(tx: number, ty: number): void {
    const me = this.host.me
    const city = this.host.regionHere()
    const map = this.host.map
    const probe = { ...me, ghost: false, ride: null }
    let best: [number, number] | null = null
    let bd = Infinity
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const x = Math.floor(tx) + dx
        const y = Math.floor(ty) + dy
        const c = city?.ground.tileClass(x, y)
        if (c === TC.road || c === TC.water) continue
        const px = x * TILE + TILE / 2
        const py = y * TILE + TILE / 2 + 4
        const d = Math.hypot(px - tx * TILE, py - ty * TILE)
        if (d < bd && !blocked(map, probe, px, py)) ((bd = d), (best = [px, py]))
      }
    if (best) {
      me.x = best[0]
      me.y = best[1]
    }
  }

  /** Off the ride now (a warp, a map change): put down where you are. */
  cancel(): void {
    if (!this.ride) return
    this.ride = null
    const me = this.host.me
    me.ride = null
    me.ghost = false
    me.heading = undefined
    me.baseOff = undefined
    setUi({ transitRide: null })
  }

  /** The ride as a solid for traffic (the bus you're on). */
  rideBody(): { x: number; y: number; h: number; len: number; wid: number } | null {
    if (!this.ride) return null
    const me = this.host.me
    const [len, wid] = footprint(this.ride.kind)
    return { x: me.x, y: me.y, h: me.heading ?? 0, len, wid }
  }

  // ---------------------------------------------------------------- trains in stations

  /** A DART Rail or Metro train sliding into the station room, stopping, and pulling out (every ~50 s). */
  private updatePlatform(_dt: number, now: number): void {
    const map = this.host.map
    const lines = (map.data?.lines as string[] | undefined) ?? []
    if (!map.id.startsWith('station:') || !(lines.includes('bart') || lines.includes('muni'))) {
      this.platform = null
      return
    }
    const kind = lines.includes('bart') ? 'bart_train' : 'lrv'
    if (!this.platform || this.platform.ride !== kind) {
      const a = makeActor('platform-train', '', this.look, -400, 3 * TILE + 16)
      a.ride = kind
      a.rideVariant = 0
      a.ghost = true
      a.heading = Math.PI
      a.dir = 1
      a.baseOff = 30
      this.platform = a
    }
    const a = this.platform
    const W = map.w * TILE
    const T = 50
    const t = ((now / 1000) % T) / T
    const [len] = footprint(kind)
    // 0-.1 coming in (slowing), .1-.28 standing, .28-.38 pulling out, then gone.
    const stopX = W / 2
    let x: number
    if (t < 0.1) {
      const k = t / 0.1
      x = W + len - (W + len - stopX) * (1 - (1 - k) * (1 - k))
    } else if (t < 0.28) x = stopX
    else if (t < 0.38) {
      const k = (t - 0.28) / 0.1
      x = stopX - (stopX + len) * k * k
    } else x = -len * 2
    a.moving = t < 0.1 || (t > 0.28 && t < 0.38)
    a.x = x
    a.alpha = x < -len || x > W + len ? 0 : 1
    // Out of the tunnel mouths in the walls: only the part inside the room shows.
    a.clip = CLIP
    CLIP[0] = TILE
    CLIP[1] = W - TILE
  }
}


function circle(x: number, y: number, h: number, l: number, w: number, cx: number, cy: number, r: number): boolean {
  const c = Math.cos(h)
  const s = Math.sin(h)
  const rx = cx - x
  const ry = cy - y
  const u = Math.max(-l / 2, Math.min(l / 2, rx * c + ry * s))
  const v = Math.max(-w / 2, Math.min(w / 2, -rx * s + ry * c))
  const px = x + c * u - s * v - cx
  const py = y + s * u + c * v - cy
  return px * px + py * py < r * r
}

function hashStr(s: string): number {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0
  return Math.abs(h)
}

// ---------------------------------------------------------------- routing the lines

/** Routes every line: buses on the streets, Metro on its track, cable cars on theirs, ferries over the water. */
export function buildLines(city: City): Built[] {
  const g = city.ground
  const stations = new Map(allStations().map((s) => [s.id, { x: s.x + 0.5, y: s.y + 0.5 }]))
  const station = (id: string) => stations.get(id)
  const streets = RoadGraph.build(g.allSegments().filter((s) => s.road.style !== 'alley'), 0, 0, 1e9, 1e9)
  const railSegs: Segment[] = []
  for (const r of g.def.roads) {
    if (!(r.style === 'rail' && (r.kind === 'light_rail' || r.kind === 'tram'))) continue
    for (let i = 0; i + 3 < r.pts.length; i += 2) {
      const ax = r.pts[i]! * TILE
      const ay = r.pts[i + 1]! * TILE
      const bx = r.pts[i + 2]! * TILE
      const by = r.pts[i + 3]! * TILE
      const len = Math.hypot(bx - ax, by - ay)
      if (len > 0.5) railSegs.push({ ax, ay, bx, by, len, road: r })
    }
  }
  const rails = RoadGraph.build(railSegs, 0, 0, 1e9, 1e9, new Set(['rail']))
  const cable = RoadGraph.build(
    g.allSegments().filter((s) => s.road.tracks),
    0,
    0,
    1e9,
    1e9,
  )
  const out: Built[] = []
  for (const line of ALL_LINES) {
    const pts = line.stops.map((s) => stopTile(s, station))
    const b: Built = { line, dirs: [[], []] }
    for (const dir of [0, 1] as const) {
      const order = line.stops.map((_, i) => i)
      if (dir) order.reverse()
      let cur: number[] = []
      let curStops: number[] = []
      const flush = (endsAtLineEnd: boolean, startsAtLineEnd: boolean) => {
        const run = cur.length >= 4 ? makeRun(cur) : null
        if (run && curStops.length >= 2) {
          run.startEnd = startsAtLineEnd
          run.endEnd = endsAtLineEnd
          if (line.mode !== 'ferry') run.lanes = lanesOf(run, g, footprint(KIND[line.mode]!)[1] / 2)
          for (const idx of curStops) {
            const p = pts[idx]
            const stop = line.stops[idx]!
            if (!p) {
              // Off the map (a ferry's far end): its stop is the run's end.
              run.stops.push({ s: run.len, idx, name: stop.name, x: run.pts[run.pts.length - 2]! / TILE, y: run.pts[run.pts.length - 1]! / TILE })
              continue
            }
            const n = nearestS(run, p.x * TILE, p.y * TILE)
            // Where to stand: on the sidewalk at the kerb on the vehicle's right for buses and cable cars (buses pull
            // in beside it); the station itself otherwise.
            let sx = p.x
            let sy = p.y
            let ss = n.s
            let lane: number | undefined
            if (line.mode === 'bus' || line.mode === 'cable') {
              const k = kerbStop(run, n.s, city)
              if (k) {
                ss = k.s
                sx = k.x
                sy = k.y
                if (line.mode === 'bus') lane = Math.max(run.lanes?.[at(run, k.s, 0).i] ?? 0, k.edge - footprint('muni')[1] / 2 - 6)
              }
            }
            run.stops.push({ s: ss, idx, name: stop.name, x: sx, y: sy, lane })
          }
          run.stops.sort((a, c) => a.s - c.s)
          b.dirs[dir].push(run)
        }
        cur = []
        curStops = []
      }
      let runStartsAtEnd = true
      for (let k = 0; k + 1 < order.length; k++) {
        const ia = order[k]!
        const ib = order[k + 1]!
        const a = pts[ia]
        const c = pts[ib]
        let leg: number[] | null = null
        if (line.mode === 'ferry') {
          const water = (line as { water?: readonly (readonly [number, number])[] }).water ?? []
          const ws = dir ? [...water].reverse() : water
          leg = []
          if (a) leg.push(a.x * TILE, a.y * TILE)
          for (const [x, y] of ws) leg.push(x * TILE, y * TILE)
          if (c) leg.push(c.x * TILE, c.y * TILE)
        } else if (a && c) {
          const graph = line.mode === 'metro' ? rails : line.mode === 'cable' ? cable : streets
          leg = graph.route(a.x * TILE, a.y * TILE, c.x * TILE, c.y * TILE, { oneway: line.mode === 'bus', reach: 8 * TILE })
          if (!leg && line.mode === 'bus') leg = graph.route(a.x * TILE, a.y * TILE, c.x * TILE, c.y * TILE, { reach: 8 * TILE })
          // The map's cable tracks have gaps (lower Powell, upper Mason): the street itself, then.
          if (!leg && line.mode === 'cable') leg = streets.route(a.x * TILE, a.y * TILE, c.x * TILE, c.y * TILE, { reach: 8 * TILE })
          // A leg far longer than the crow flies means the track isn't there (a tunnel): break the line.
          if (leg) {
            let L = 0
            let px = a.x * TILE
            let py = a.y * TILE
            for (let i = 0; i < leg.length; i += 2) {
              L += Math.hypot(leg[i]! - px, leg[i + 1]! - py)
              px = leg[i]!
              py = leg[i + 1]!
            }
            if (L > Math.hypot(c.x - a.x, c.y - a.y) * TILE * 2.6 + 40 * TILE) leg = null
          }
        }
        if (!leg) {
          flush(false, runStartsAtEnd)
          runStartsAtEnd = false
          continue
        }
        if (!cur.length && a) {
          // Start at the stop's point on the route.
          cur.push(leg[0]!, leg[1]!)
        }
        for (let i = 0; i < leg.length; i++) cur.push(leg[i]!)
        if (!curStops.length) curStops.push(ia)
        curStops.push(ib)
      }
      flush(true, runStartsAtEnd)
    }
    if (b.dirs[0].length || b.dirs[1].length) out.push(b)
  }
  return out
}

/** Stops of a line in order with their spots, for maps (even before routing finishes). */
export function lineStops(line: TransitLine): { name: string; x: number; y: number }[] {
  const stations = new Map(allStations().map((s) => [s.id, { x: s.x, y: s.y }]))
  return line.stops.map((s: LineStop) => ({ name: s.name, ...(stopTile(s, (id) => stations.get(id)) ?? { x: NaN, y: NaN }) })).filter((s) => !Number.isNaN(s.x))
}

export const isTransitKind = (k: string) => k === 'muni' || k === 'lrv' || k === 'cable_car' || k === 'ferry'

/** Whether two headings cross (rather than run the same way or straight at each other). */
function crosses(a: number, b: number): boolean {
  let d = Math.abs(a - b) % (Math.PI * 2)
  if (d > Math.PI) d = Math.PI * 2 - d
  return d > 0.5 && d < Math.PI - 0.5
}

/**
 * The lane at each point of a run: where it shares a street with cars, traffic's own lane (laneOf in traffic.ts),
 * but always clear of the other direction's vehicles on a two-way street (or running against a one-way's flow);
 * otherwise the middle.
 */
function lanesOf(run: Run, g: City['ground'], half: number): Float32Array {
  const n = run.cum.length
  const out = new Float32Array(n)
  for (let i = 0; i + 1 < n; i++) {
    const ax = run.pts[i * 2]!
    const ay = run.pts[i * 2 + 1]!
    const bx = run.pts[i * 2 + 2]!
    const by = run.pts[i * 2 + 3]!
    const hit = g.roadAt((ax + bx) / 2, (ay + by) / 2)
    const road = hit?.road
    if (!road || !CAR_STREETS.has(road.style) || Math.abs(hit.off) > 0.6 * TILE) continue
    const clear = half + 3
    if (!road.oneway) out[i] = Math.max(12, (road.w * TILE) / 4, clear)
    else {
      // With the flow, the middle like the cars; against it (a contraflow lane), to the right.
      const a = g.roadAt(ax + (bx - ax) * 0.25, ay + (by - ay) * 0.25)
      const b = g.roadAt(ax + (bx - ax) * 0.75, ay + (by - ay) * 0.75)
      out[i] = a && b && a.road === road && b.road === road && b.along < a.along ? clear : 0
    }
  }
  if (n > 1) out[n - 1] = out[n - 2]!
  return out
}

/**
 * A stop's kerb: from the line at distance s, out to the right to the first free sidewalk tile. Where the line
 * crosses or turns at a junction there, a little before or after it (a near- or far-side stop). The spot to stand (tiles), how
 * far the sidewalk's edge is from the line (px), and the s it's at.
 */
function kerbStop(run: Run, s0: number, city: City): { s: number; edge: number; x: number; y: number } | null {
  for (const k of [0, -2, 2, -4, 4, -6, 6]) {
    const s = Math.max(0, Math.min(run.len, s0 + k * TILE))
    // Not on a turn (a bus at the kerb there would swing over the corner).
    const h0 = at(run, Math.max(0, s - 1.5 * TILE), 0).h
    let dh = Math.abs(at(run, Math.min(run.len, s + 1.5 * TILE), 0).h - h0) % (Math.PI * 2)
    if (dh > Math.PI) dh = Math.PI * 2 - dh
    if (dh > 0.25) continue
    const q = at(run, s, 0)
    const qx = q.x
    const qy = q.y
    const nx = -Math.sin(q.h)
    const ny = Math.cos(q.h)
    for (let d = 8; d < 6 * TILE; d += 4) {
      const x = qx + nx * d
      const y = qy + ny * d
      const tx = Math.floor(x / TILE)
      const ty = Math.floor(y / TILE)
      const c = city.ground.tileClass(tx, ty)
      if (c === TC.road) continue
      const i = ty * city.w + tx
      if ((c !== TC.walk && c !== TC.path) || city.cells[i] !== Cell.Open || city.owner[i]) break
      // A sidewalk, not a traffic island in a big junction: no road again just beyond, and the spot is on it.
      let island = false
      for (let e = 4; e <= 1.5 * TILE && !island; e += 4) island = city.ground.tileClass(Math.floor((x + nx * e) / TILE), Math.floor((y + ny * e) / TILE)) === TC.road
      const fx = x + nx * 0.45 * TILE
      const fy = y + ny * 0.45 * TILE
      const fc = city.ground.tileClass(Math.floor(fx / TILE), Math.floor(fy / TILE))
      if (island || (fc !== TC.walk && fc !== TC.path)) break
      return { s, edge: d, x: fx / TILE, y: fy / TILE }
    }
  }
  return null
}
