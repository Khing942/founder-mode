// Street life: the city's people going somewhere. Pedestrians walk the sidewalks to real doors (offices in
// the morning commute, food at lunch, bars in the evening, then home), go in for a while and come back out,
// and cross at the corners: on the walk signal where there's one (small signals on the corners, which the
// cars obey too), when the road is clear elsewhere. Crowds thin and fill by the hour and the district
// (people.ts busyness), and some stand about outside the doors where people gather at the hour (a café's
// morning line, the lunch rush, bars in the evening). The regulars: joggers on the Butler Trail, the Panhandle and
// Trinity Greenway, dog walkers, cyclists in the bike lanes on Lyft bikes and their own, buskers with a crowd,
// tourists taking pictures, techies on laptops outside cafés, Off the Grid food trucks with a queue, and
// delivery robots.
// Everyone steps aside for the player, and path searches are rationed per frame so crowds stay cheap.

import { type Actor, facingOf, followPath, moveActor, say } from '../engine/actors'
import { hex, type Pix } from '../engine/art/pix'
import { type Segment, TC } from '../engine/ground'
import { hash01, hashStr } from '../engine/math'
import { findPath } from '../engine/path'
import type { Extra } from '../engine/render'
import { Cell, type GameMap, type NpcSpawn, TILE } from '../engine/types'
import type { Building, City } from '../worlds/sf/city'
import { ll } from '../worlds/sf/geo'
import { streetExit } from '../worlds/sf/maps'
import { objectKind } from '../worlds/sf/objects'
import { busiest, busyness, chunkDoors, gatheringAt } from '../worlds/sf/people'
import { type Anchor, anchorOf, anchors, BIKE_ROUTES, DOWNTOWN, JOG_ROUTES, regularOut, trucksOut } from '../worlds/sf/streetlife'
import { PACE } from './pace'
import { type Junction, RoadGraph } from './traffic'
import { at, makeRun, nearestS, type Run } from './transit'

/** What the game gives street life. */
export interface LifeHost {
  me: Actor
  map: GameMap
  regionHere(): City | undefined
  /** Traffic's road graph around the view (null when zoomed out too far for traffic). */
  graph(): RoadGraph | null
  /** Vehicles on the road, for crossing where there's no signal. */
  cars(): Iterable<{ x: number; y: number; v: number }>
  hour(): number
  view(): { x: number; y: number; w: number; h: number }
  /** Whether a crowd person is talking with the player (they stop for it). */
  busy(a: Actor): boolean
}

type Mode = 'trip' | 'linger' | 'enter' | 'inside' | 'route' | 'roam' | 'still' | 'idle'

interface Life {
  mode: Mode
  /** This person's own number (0..1), for who's out at a given hour, and an integer seed for their other draws. */
  h: number
  seed: number
  /** The regular's spot (worlds/sf/streetlife.ts anchors), or null. */
  anchor: Anchor | null
  /** A trip's door: where to stand, and which way the door is. */
  tx: number
  ty: number
  fx: number
  fy: number
  /** Going to stand at a door where people gather (people.ts GATHER) rather than straight in: its key. */
  gather?: string
  /** Inside until (performance.now() ms); -1 while on the way to a door. */
  until: number
  /** Seconds to wait before doing anything else. */
  wait: number
  stuck: number
  /** Seconds at the curb waiting to cross. */
  curb: number
  /** Where a still person stands (px). */
  hx: number
  hy: number
  /** On a route: which, how far along, which way, its stretch, and the sideways offset (now, wanted, next check). */
  run?: Run
  s?: number
  way?: 1 | -1
  lo?: number
  hi?: number
  off?: number
  offFor?: number
  offAt?: number
  /** A dog trotting behind (dog walkers). */
  dog?: { x: number; y: number; dir: 1 | 2; walk: number; v: number }
  /** A tourist's next photo. */
  shotAt?: number
}

interface Signal {
  j: Junction
  /** The junction's main axis (radians, the widest street's): each head and light is for going along it, or across. */
  axis: number
  light: Light
  heads: { x: number; y: number; along: boolean }[]
}

/** An actuated light: it changes only when the other way has someone waiting, after a minimum green and a clearance. */
interface Light {
  /** Which way has green: 0 along the main axis, 1 across. */
  green: 0 | 1
  since: number
  /** A change under way: the green ends at this time (the flashing hand), or 0. */
  ends: number
  /** When someone (a car at the line, a person at the curb) last waited for each way, ms. */
  want: [number, number]
}

const PATHS_PER_FRAME = 3
/** Minimum greens (the main street's longer), and the clearance before a change, ms. */
const MAIN_GREEN = 8000
const SIDE_GREEN = 4000
const CLEAR = 2500
const JOG_SPEED = 5.4 * PACE
const BIKE_SPEED = 9.5 * PACE
const JOG_STYLES = new Set(['path', 'pedestrian', 'bikeway', 'street', 'arterial', 'boulevard', 'alley'])
const BIKE_STYLES = new Set(['street', 'arterial', 'boulevard', 'bikeway'])
const CAR_STYLES = new Set(['street', 'arterial', 'boulevard', 'alley', 'highway', 'bridge'])

/** Where people head by the hour: kinds of building, and whether towards downtown (+1) or away (-1). */
const WANT = {
  commute: { kinds: new Set(['office', 'startup_loft', 'coworking', 'accelerator', 'vc_firm', 'law_firm', 'bank', 'cafe', 'bakery', 'station', 'transit_center']), downtown: 1 },
  lunch: { kinds: new Set(['restaurant', 'cafe', 'taqueria', 'bodega', 'bakery', 'market', 'market_hall', 'boba', 'dessert']), downtown: 0 },
  home: { kinds: new Set(['house', 'apartments', 'supermarket', 'gym', 'yoga', 'climbing', 'bar', 'laundromat']), downtown: -1 },
  night: { kinds: new Set(['bar', 'night_club', 'restaurant', 'theater', 'cinema', 'venue', 'taqueria', 'dessert']), downtown: 0 },
  late: { kinds: new Set(['house', 'apartments', 'hotel']), downtown: -1 },
  day: { kinds: new Set(['cafe', 'shop', 'clothing', 'bookstore', 'restaurant', 'supermarket', 'bakery', 'gym', 'pharmacy', 'salon', 'museum', 'library', 'boba', 'electronics', 'hardware']), downtown: 0 },
} as const

function wants(hour: number): { kinds: ReadonlySet<string>; downtown: number } {
  if (hour >= 7 && hour < 10) return WANT.commute
  if (hour >= 11.5 && hour < 14) return WANT.lunch
  if (hour >= 17 && hour < 19) return WANT.home
  if (hour >= 19) return WANT.night
  return WANT.day
}

export class StreetLife {
  private life = new WeakMap<Actor, Life>()
  private budget = 0
  private chars = new Map<number, string | undefined>()
  private gatherings = new Map<string, number[]>()
  private routes = new Map<string, Run | null>()
  private routeQueue: string[] = []
  private robots: { x: number; y: number; path: [number, number][] | null; dir: number; walk: number; wait: number }[] = []
  private signals: Signal[] = []
  private byJunction = new Map<Junction, Signal>()
  private lights = new Map<number, Light>()
  private graphSeen: RoadGraph | null = null
  /** Road tiles pedestrians may cross on (the crosswalks round junctions); any road when there's no graph. */
  private crossing = new Set<number>()
  private anyRoad = true
  private trucks: { x: number; y: number; v: number }[] | null = null
  private truckTiles = new Set<number>()
  private flashes: { x: number; y: number; t: number }[] = []
  private extraList: Extra[] = []
  private extraPool: Extra[] = []

  constructor(private host: LifeHost) {}

  // ---------------------------------------------------------------- every frame

  /** Signals and crossings follow traffic's road graph; routes build one a frame; robots move; path searches are rationed. */
  update(dt: number, now: number): void {
    this.budget = PATHS_PER_FRAME
    if (!this.host.map.outdoor) {
      this.robots.length = 0
      return
    }
    const g = this.host.graph()
    if (g !== this.graphSeen) this.rebuild(g)
    this.stepLights(performance.now())
    if (this.routeQueue.length) this.buildRoute(this.routeQueue.shift()!)
    this.moveRobots(dt)
    while (this.flashes.length && now - this.flashes[0]!.t > 260) this.flashes.shift()
  }

  /** Moves one crowd person outdoors; false hands them back to the game's own wandering. */
  think(a: Actor, s: NpcSpawn, dt: number, now: number): boolean {
    const city = this.host.regionHere()
    if (!this.host.map.outdoor || !city || !s.key.startsWith('c|')) return false
    let L = this.life.get(a)
    if (!L) {
      L = this.start(a, s, city, now)
      this.life.set(a, L)
    }
    if (this.host.busy(a) || (a.fallen && a.fallen > now)) {
      a.hidden = false
      a.alpha = undefined
      return false
    }
    const hour = this.host.hour()
    const out = L.anchor ? regularOut(L.anchor.kind, hour) : this.outAt(L, city, s.key, hour)
    // Pairs chatting and park runners keep the game's own ways; out of hours they've gone home.
    if (L.mode === 'idle') {
      a.hidden = !out
      return !out
    }
    if (L.anchor || L.mode === 'roam') {
      a.hidden = !out
      if (!out) return true
    }
    if (a.alpha !== undefined && a.alpha < 1 && L.mode !== 'enter') a.alpha = Math.min(1, a.alpha + dt * 2.5)
    switch (L.mode) {
      case 'inside':
        a.moving = false
        if (now > L.until) {
          if (!out) L.until = now + 15000 + L.h * 20000
          else {
            // Back out of the door onto the sidewalk.
            a.hidden = false
            a.alpha = 0
            L.mode = 'trip'
            L.wait = 0.4
            a.path = undefined
          }
        }
        return true
      case 'linger':
        // In the morning line at a café, the lunch rush, a bar's smokers: a while outside, then in.
        a.moving = false
        if (now > L.until || !out) {
          a.dir = facingOf(L.fx, L.fy, a.dir)
          L.mode = 'enter'
        }
        return true
      case 'enter':
        a.moving = false
        a.alpha = Math.max(0, (a.alpha ?? 1) - dt * 3)
        if (a.alpha <= 0) {
          a.hidden = true
          a.alpha = undefined
          L.mode = 'inside'
          // A while inside, then out again; off home, they stay in till they're out again.
          L.until = now + (out ? 8000 + L.h * 25000 : 30000)
        }
        return true
      case 'route':
        this.route(a, L, dt, now)
        return true
      case 'roam':
        this.roam(a, s, L, dt, now, city)
        return true
      case 'still':
        this.still(a, s, L, dt, now)
        return true
      default:
        this.trip(a, s, L, dt, now, city, out)
        return true
    }
  }

  private start(a: Actor, s: NpcSpawn, city: City, now: number): Life {
    const ai = anchorOf(s.key)
    const anchor = ai >= 0 ? (anchors(city).list[ai] ?? null) : null
    const seed = hashStr(s.key)
    const h = hash01(seed, 77)
    const L: Life = { mode: 'trip', h, seed, anchor, tx: 0, ty: 0, fx: 0, fy: 0, until: 0, wait: h * 3, stuck: 0, curb: 0, hx: a.x, hy: a.y }
    const k = s.activity
    if (anchor?.kind === 'jog' || anchor?.kind === 'bike') {
      L.mode = 'route'
      L.way = hash01(seed, 5) < 0.5 ? 1 : -1
      a.ghost = true
      if (anchor.kind === 'bike') {
        a.ride = 'lyft'
        // About half on Bay Wheels, the rest on their own road bikes.
        a.rideVariant = hash01(seed, 6) < 0.45 ? 0 : 1 + Math.floor(hash01(seed, 7) * 3)
      }
      this.wantRoute(`${anchor.kind}${anchor.route}`)
    } else if (k === 'dog') {
      L.mode = 'roam'
      L.dog = { x: a.x - 20, y: a.y + 4, dir: 2, walk: 0, v: 0 }
    } else if (anchor || k === 'picnic') {
      L.mode = 'still'
      if (k === 'laptop' || k === 'picnic') a.pose = 'sit'
      L.shotAt = now + 2000 + h * 8000
      if (anchor?.kind === 'queue') this.joinQueue(a, s, L, anchor, city)
    } else if (s.partner || k === 'jog') L.mode = 'idle'
    else if (!this.outAt(L, city, s.key, this.host.hour())) {
      // Not out at this hour: indoors until they are.
      L.mode = 'inside'
      a.hidden = true
      L.until = now + h * 20000
    }
    return L
  }

  /** In line at one of the spot's trucks: the i-th person is at truck i mod n, that many back from its window. */
  private joinQueue(a: Actor, s: NpcSpawn, L: Life, an: Anchor, city: City): void {
    const trucks = this.truckSpots(city).filter((t) => Math.abs(t.x - an.x) < 12 && Math.abs(t.y - an.y) < 12)
    if (!trucks.length) return
    const i = Number(/\.(\d+)$/.exec(s.key)?.[1] ?? 0)
    const t = trucks[i % trucks.length]!
    const tx = t.x + 1
    const ty = t.y + 3 + Math.floor(i / trucks.length)
    if (!this.walkable(city, tx, ty)) return
    a.x = L.hx = tx * TILE + 16
    a.y = L.hy = ty * TILE + 20
  }

  /** Whether an ordinary stranger is out at this hour: their own number under the share of the district's busiest hour it has now. */
  private outAt(L: Life, city: City, key: string, hour: number): boolean {
    const ch = this.charOf(city, key) ?? 'residential'
    return L.h * busiest(ch) < busyness(ch, hour)
  }

  private charOf(city: City, key: string): string | undefined {
    const [, , , cx, cy] = key.split('|')
    const k = Number(cy) * 4096 + Number(cx)
    if (!this.chars.has(k)) this.chars.set(k, city.districtAt(Number(cx) * 16 + 8, Number(cy) * 16 + 8)?.character)
    return this.chars.get(k)
  }

  // ---------------------------------------------------------------- pedestrians

  /** An errand: pick a door, walk there on the sidewalks, cross at the corners, go in. */
  private trip(a: Actor, s: NpcSpawn, L: Life, dt: number, now: number, city: City, out: boolean): void {
    if (L.wait > 0) {
      L.wait -= dt
      a.moving = false
      return
    }
    if (!a.path?.length) {
      a.moving = false
      const ax = Math.floor(a.x / TILE)
      const ay = Math.floor(a.y / TILE)
      if (L.until < 0 && Math.abs(ax - L.tx) <= 1 && Math.abs(ay - L.ty) <= 1) {
        // There: face the door and go in (or stand about outside it a while, where people gather).
        a.dir = facingOf(L.fx, L.fy, a.dir)
        if (L.gather) {
          L.mode = 'linger'
          L.until = now + 15000 + hash01(L.seed, now | 0) * 30000
          this.gathered(L.gather, now).push(L.until)
          L.gather = undefined
          return
        }
        L.mode = 'enter'
        L.until = 0
        return
      }
      if (this.budget <= 0) return
      this.budget--
      this.plan(a, s, L, now, city, out)
      return
    }
    // At the curb: wait for the walk signal, or for a gap in the traffic.
    const [nx, ny] = a.path[0]!
    const here = city.ground.tileClass(Math.floor(a.x / TILE), Math.floor((a.y - 4) / TILE))
    if (here !== TC.road && city.ground.tileClass(nx, ny) === TC.road && !this.mayCross(a, nx, ny, L, dt)) {
      a.moving = false
      a.dir = facingOf(nx * TILE + 16 - a.x, ny * TILE + 20 - a.y, a.dir)
      return
    }
    L.curb = 0
    this.sidestep(a, dt)
    const x0 = a.x
    const y0 = a.y
    followPath(this.host.map, a, dt)
    if (Math.abs(a.x - x0) + Math.abs(a.y - y0) < 0.05) {
      L.stuck += dt
      if (L.stuck > 2.5) {
        a.path = undefined
        L.stuck = 0
        L.wait = 0.5
      }
    } else L.stuck = 0
  }

  /** Chooses a door by the hour (towards downtown in the morning, away in the evening) and a sidewalk path to it. */
  private plan(a: Actor, s: NpcSpawn, L: Life, now: number, city: City, out: boolean): void {
    const x0 = Math.floor(a.x / TILE)
    const y0 = Math.floor(a.y / TILE)
    const hour = this.host.hour()
    // Not out any more: home (or a hotel), and in for the day.
    const w = out ? wants(hour) : WANT.late
    const seed = hashStr(s.key) ^ Math.floor(now / 997)
    // Some of those out join a gathering at a door nearby: a café's morning line, the lunch rush, a bar in the evening.
    if (out && hash01(L.seed, Math.floor(hour), 9) < 0.35 && this.planGathering(a, L, city, hour, now, x0, y0, seed)) return
    let best: Building | null = null
    let bestScore = -Infinity
    for (let k = 0; k < 24; k++) {
      const tx = x0 + Math.round((hash01(seed, k, 1) - 0.5) * 56)
      const ty = y0 + Math.round((hash01(seed, k, 2) - 0.5) * 56)
      if (tx < 0 || ty < 0 || tx >= city.w || ty >= city.h) continue
      const o = city.owner[ty * city.w + tx]!
      const b = o ? city.buildings[o - 1] : undefined
      if (!b?.door || (b.hours && !openAt(b.hours, hour))) continue
      const dist = Math.hypot(b.door.x - x0, b.door.y - y0)
      if (dist < 5) continue
      let score = (w.kinds.has(b.kind) ? 30 : 0) - dist * 0.35 + hash01(seed, k, 3) * 12
      if (w.downtown) score += w.downtown * (Math.hypot(x0 - DOWNTOWN.x, y0 - DOWNTOWN.y) - Math.hypot(b.door.x - DOWNTOWN.x, b.door.y - DOWNTOWN.y)) * 0.8
      if (score > bestScore) ((bestScore = score), (best = b))
    }
    if (!best?.door) {
      L.wait = 1.5
      return
    }
    const e = streetExit(best)
    const path = findPath(this.host.map, x0, y0, e.x, e.y, { maxNodes: 1600, passable: (x, y) => this.walkable(city, x, y) })
    if (!path?.length) {
      L.wait = 1 + hash01(seed, 7) * 2
      return
    }
    a.path = path
    a.speed = (2.4 + L.h * 1.2) * PACE
    L.tx = e.x
    L.ty = e.y
    L.fx = best.door.x - e.x
    L.fy = best.door.y - e.y
    L.until = -1
  }

  /** Heads for a door near (x0, y0) where people gather at this hour and that isn't full yet; false if none. */
  private planGathering(a: Actor, L: Life, city: City, hour: number, now: number, x0: number, y0: number, seed: number): boolean {
    const cx = Math.floor(x0 / 16)
    const cy = Math.floor(y0 / 16)
    let best: { x: number; y: number } | null = null
    let bestScore = -Infinity
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const ch = city.districtAt((cx + dx) * 16 + 8, (cy + dy) * 16 + 8)?.character ?? 'residential'
        for (const door of chunkDoors(city, cx + dx, cy + dy)) {
          const rule = gatheringAt(door.kind, ch, hour)
          if (!rule || this.gathered(`${door.x},${door.y}`, now).length >= rule.n) continue
          const dist = Math.hypot(door.x - x0, door.y - y0)
          const score = -dist + hash01(seed, door.x, door.y) * 10
          if (dist > 4 && score > bestScore) ((bestScore = score), (best = door))
        }
      }
    if (!best) return false
    // A free bit of sidewalk beside the door.
    let spot: [number, number] | null = null
    for (let k = 0; k < 10 && !spot; k++) {
      const x = best.x + Math.round((hash01(seed, k, 4) - 0.5) * 4)
      const y = best.y + Math.round(hash01(seed, k, 5) * 3) - 1
      if ((x !== best.x || y !== best.y) && !city.owner[y * city.w + x] && city.ground.tileClass(x, y) !== TC.road && this.walkable(city, x, y)) spot = [x, y]
    }
    if (!spot) return false
    const path = findPath(this.host.map, x0, y0, spot[0], spot[1], { maxNodes: 1600, passable: (x, y) => this.walkable(city, x, y) })
    if (!path?.length) return false
    a.path = path
    a.speed = (2.4 + L.h * 1.2) * PACE
    L.tx = spot[0]
    L.ty = spot[1]
    L.fx = best.x - spot[0]
    L.fy = best.y - spot[1]
    L.until = -1
    L.gather = `${best.x},${best.y}`
    return true
  }

  /** Who's standing at a gathering door: when each of them goes in (kept only while they're there). */
  private gathered(key: string, now: number): number[] {
    let l = this.gatherings.get(key)
    if (!l) {
      if (this.gatherings.size > 2000) this.gatherings.clear()
      this.gatherings.set(key, (l = []))
    }
    for (let i = l.length - 1; i >= 0; i--) if (l[i]! < now) l.splice(i, 1)
    return l
  }

  /** Sidewalks, paths, plazas and parks; road only on a crosswalk at a junction; never under a food truck. */
  private walkable(city: City, x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= city.w || y >= city.h) return false
    const i = y * city.w + x
    if (this.host.map.cells[i] !== Cell.Open || this.truckTiles.has(i)) return false
    const c = city.ground.tileClass(x, y)
    if (c === TC.water) return false
    if (c === TC.road) return this.anyRoad || this.crossing.has(i)
    return true
  }

  /** Whether a pedestrian may step off the curb onto (nx, ny) now. */
  private mayCross(a: Actor, nx: number, ny: number, L: Life, dt: number): boolean {
    const px = nx * TILE + 16
    const py = ny * TILE + 16
    const sig = this.signalNear(px, py)
    L.curb += dt
    if (sig) {
      const dir = Math.atan2(py + 4 - a.y, px - a.x)
      if (this.walkFor(sig, dir) === 'walk' || L.curb > 40) return true
      // Pressing the button.
      sig.light.want[wayOf(sig, dir)] = performance.now()
      return false
    }
    // No signal: when nothing is coming (and never forever).
    if (L.curb > 7) return true
    for (const c of this.host.cars()) if (c.v > 1.5 * TILE && Math.abs(c.x - px) < 6 * TILE && Math.abs(c.y - py) < 6 * TILE) return false
    return true
  }

  /** Never in the player's way: a step to the side when they're just ahead. */
  private sidestep(a: Actor, dt: number): void {
    const me = this.host.me
    const dx = me.x - a.x
    const dy = me.y - a.y
    if (Math.abs(dx) > 44 || Math.abs(dy) > 44) return
    const p = a.path?.[0]
    if (!p) return
    const fx = p[0] * TILE + 16 - a.x
    const fy = p[1] * TILE + 20 - a.y
    const l = Math.hypot(fx, fy) || 1
    const along = (dx * fx + dy * fy) / l
    const side = (dx * -fy + dy * fx) / l
    if (along > -4 && along < 40 && Math.abs(side) < 18) {
      const k = (side >= 0 ? -1 : 1) * 70 * dt
      const was = a.moving
      moveActor(this.host.map, a, (-fy / l) * k, (fx / l) * k)
      a.moving = was
    }
  }

  // ---------------------------------------------------------------- joggers and cyclists

  private wantRoute(id: string): void {
    if (!this.routes.has(id) && !this.routeQueue.includes(id)) this.routeQueue.push(id)
  }

  /** Routes one running or cycling route along the real paths and streets (one a frame, the first time it's needed). */
  private buildRoute(id: string): void {
    const city = this.host.regionHere()
    if (!city) return
    const bike = id.startsWith('bike')
    const wps = (bike ? BIKE_ROUTES : JOG_ROUTES)[Number(id.replace(/\D+/g, ''))]
    if (!wps) return void this.routes.set(id, null)
    const pts = wps.map(([lat, lon]) => ll(lat, lon))
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const [x, y] of pts) ((x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y)))
    x0 -= 14
    y0 -= 14
    x1 += 14
    y1 += 14
    const styles = bike ? BIKE_STYLES : JOG_STYLES
    const segs: Segment[] = []
    for (const r of city.ground.def.roads) {
      if (!styles.has(r.style) || r.kind === 'steps') continue
      for (let i = 0; i + 3 < r.pts.length; i += 2) {
        const ax = r.pts[i]!
        const ay = r.pts[i + 1]!
        const bx = r.pts[i + 2]!
        const by = r.pts[i + 3]!
        if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue
        const len = Math.hypot(bx - ax, by - ay) * TILE
        if (len > 0.5) segs.push({ ax: ax * TILE, ay: ay * TILE, bx: bx * TILE, by: by * TILE, len, road: r })
      }
    }
    const g = RoadGraph.build(segs, ((x0 + x1) / 2) * TILE, ((y0 + y1) / 2) * TILE, ((x1 - x0) / 2) * TILE, ((y1 - y0) / 2) * TILE, styles)
    const out: number[] = []
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i]!
      const [bx, by] = pts[i + 1]!
      const leg = g.route(ax * TILE, ay * TILE, bx * TILE, by * TILE, { reach: 10 * TILE })
      if (leg) for (const v of leg) out.push(v)
      else out.push(bx * TILE, by * TILE)
    }
    this.routes.set(id, makeRun(out))
  }

  /** Runs or rides up and down a stretch of the route on the right: the sidewalk or path for runners, the bike lane by the curb for cyclists. */
  private route(a: Actor, L: Life, dt: number, now: number): void {
    const an = L.anchor!
    const id = `${an.kind}${an.route}`
    const run = this.routes.get(id)
    if (!run) {
      // Not routed yet (or no route): out of sight till then.
      a.hidden = true
      if (run === undefined) this.wantRoute(id)
      return
    }
    const bike = an.kind === 'bike'
    if (!L.run) {
      L.run = run
      const s0 = nearestS(run, a.x, a.y).s
      const half = (bike ? 150 : 90) * TILE
      L.s = s0
      L.lo = Math.max(0, s0 - half)
      L.hi = Math.min(run.len, s0 + half)
      L.off = 0
      L.offFor = 0
      L.offAt = 0
    }
    const speed = (bike ? BIKE_SPEED : JOG_SPEED) * TILE * (0.9 + L.h * 0.2)
    let sNow = L.s! + L.way! * speed * dt
    if (sNow > L.hi!) ((sNow = L.hi!), (L.way = -1))
    if (sNow < L.lo!) ((sNow = L.lo!), (L.way = 1))
    L.s = sNow
    const q = at(run, sNow, 0)
    const cx = q.x
    const cy = q.y
    const h = q.h
    // Which side: what's under the centre line (checked a few times a second).
    if (now > L.offAt!) {
      L.offAt = now + 300
      const road = this.host.regionHere()?.ground.roadAt(cx, cy)?.road
      const w = road?.w ?? 0
      const car = road ? CAR_STYLES.has(road.style) : false
      L.offFor = bike ? (car ? Math.max(0.4, w / 2 - 0.55) * TILE : 0) : car ? (w / 2 + 0.75) * TILE : 0
    }
    L.off! += (L.offFor! - L.off!) * Math.min(1, dt * 3)
    // Past the player with room to spare.
    const me = this.host.me
    let lane = L.way! * L.off!
    const px = cx - Math.sin(h) * lane
    const py = cy + Math.cos(h) * lane
    if (Math.abs(me.x - px) < 40 && Math.abs(me.y - py) < 40) {
      const side = (me.x - px) * -Math.sin(h) + (me.y - py) * Math.cos(h)
      lane += side > 0 ? -22 : 22
      if (bike && !a.bubble && hash01(L.seed, now | 0) < 0.03) say(a, '*ding ding*', now, 1.2)
    }
    const nx = cx - Math.sin(h) * lane
    const ny = cy + Math.cos(h) * lane
    const moved = Math.hypot(nx - a.x, ny - a.y)
    a.x = nx
    a.y = ny
    if (moved > 0.01) a.dir = facingOf(Math.cos(h) * L.way!, Math.sin(h) * L.way!, a.dir)
    a.walk += moved / (7 * TILE)
    a.moving = true
  }

  // ---------------------------------------------------------------- dog walkers

  /** Ambles about the park, the dog trotting after. */
  private roam(a: Actor, s: NpcSpawn, L: Life, dt: number, now: number, city: City): void {
    const d = L.dog!
    if (!a.path?.length) {
      a.moving = false
      if (L.wait > 0) L.wait -= dt
      else if (this.budget > 0) {
        this.budget--
        const r = Math.max(3, s.range ?? 6)
        const seed = hashStr(s.key) ^ Math.floor(now / 1009)
        const tx = s.x + Math.round((hash01(seed, 1) - 0.5) * 2 * r)
        const ty = s.y + Math.round((hash01(seed, 2) - 0.5) * 2 * r)
        const path = findPath(this.host.map, Math.floor(a.x / TILE), Math.floor(a.y / TILE), tx, ty, { maxNodes: 400, passable: (x, y) => this.walkable(city, x, y) && city.ground.tileClass(x, y) !== TC.road })
        if (path?.length) {
          a.path = path
          a.speed = 2.2 * PACE
        }
        L.wait = 2 + hash01(seed, 3) * 5
      }
    } else {
      this.sidestep(a, dt)
      followPath(this.host.map, a, dt)
    }
    // The dog: a lead's length behind, a little to the side.
    const bx = a.x + (a.dir === 1 ? 20 : a.dir === 2 ? -20 : 12)
    const by = a.y + (a.dir === 0 ? -10 : a.dir === 3 ? 10 : 4)
    const ddx = bx - d.x
    const ddy = by - d.y
    const dd = Math.hypot(ddx, ddy)
    d.v = dd > 5 ? Math.min(dd * 4, 7 * TILE * PACE) : 0
    if (dd > 0.5 && d.v) {
      const step = Math.min(dd, d.v * dt)
      d.x += (ddx / dd) * step
      d.y += (ddy / dd) * step
      if (Math.abs(ddx) > 2) d.dir = ddx > 0 ? 2 : 1
    }
    d.walk += (d.v * dt) / TILE
    if (!a.bubble && hash01(L.seed, Math.floor(now / 7000)) < 0.08 && hash01(L.seed, now | 0) < 0.004) say(a, hash01(L.seed, now | 0, 1) < 0.5 ? 'Good boy!' : 'Leave it!', now, 2)
  }

  // ---------------------------------------------------------------- people staying put

  /** A busker playing, a crowd listening, tourists taking pictures, a queue at the trucks, a techie on a laptop. */
  private still(a: Actor, s: NpcSpawn, L: Life, dt: number, now: number): void {
    const an = L.anchor
    const k = s.activity
    // Nudged aside: back to their spot once the way's clear.
    const me = this.host.me
    const away = Math.hypot(a.x - L.hx, a.y - L.hy)
    if (away > 3 && Math.hypot(me.x - L.hx, me.y - L.hy) > 40) {
      const step = Math.min(away, 1.6 * TILE * dt)
      moveActor(this.host.map, a, ((L.hx - a.x) / away) * step, ((L.hy - a.y) / away) * step)
      a.moving = true
      if (k === 'laptop') a.pose = 'walk'
      return
    }
    a.moving = false
    if (k === 'laptop' || k === 'picnic') a.pose = 'sit'
    const tick = hash01(L.seed, Math.floor(now / 2600))
    if (k === 'perform') {
      a.dir = 0
      if (!a.bubble || a.bubble.until < now) say(a, tick < 0.4 ? '♪ ~ ♫ ~ ♪' : tick < 0.7 ? '♫ ~ ♪' : 'Tips appreciated! ♪', now, 2.4)
    } else if (k === 'watch' && an) {
      a.dir = facingOf(an.x * TILE + 16 - a.x, an.y * TILE + 20 - a.y, a.dir)
      if (!a.bubble && tick < 0.04 && hash01(L.seed, now | 0) < 0.02) say(a, '*claps*', now, 1.5)
    } else if (k === 'tourist' && an) {
      a.dir = an.face ?? 0
      if (now > L.shotAt!) {
        L.shotAt = now + 5000 + hash01(L.seed, now | 0) * 9000
        say(a, '*click*', now, 0.8)
        this.flashes.push({ x: a.x + (a.dir === 1 ? -8 : a.dir === 2 ? 8 : 0), y: a.y - 30, t: now })
      }
    } else if (k === 'laptop') {
      a.dir = 0
      if (!a.bubble && tick < 0.03 && hash01(L.seed, now | 0) < 0.01) say(a, tick < 0.015 ? 'Shipping it.' : 'LGTM.', now, 2)
    } else if (k === 'queue') a.dir = 3
  }

  // ---------------------------------------------------------------- signals, crosswalks, cars

  /** Whether a car heading this way may enter a junction now (always, where there's no signal). */
  green(j: Junction, head: number): boolean {
    const sig = this.byJunction.get(j)
    if (!sig) return true
    const way = wayOf(sig, head)
    if (way === sig.light.green) return true
    sig.light.want[way] = performance.now()
    return false
  }

  /** The walk signal for going this way: walk while the cars going the same way have green, a flashing hand while it's changing, else a steady hand. */
  private walkFor(sig: Signal, dir: number): 'walk' | 'flash' | 'stop' {
    const l = sig.light
    return wayOf(sig, dir) !== l.green ? 'stop' : l.ends ? 'flash' : 'walk'
  }

  /** Each light: a change starts once the other way has someone waiting and this green has run its minimum. */
  private stepLights(now: number): void {
    for (const s of this.signals) {
      const l = s.light
      const other = l.green === 0 ? 1 : 0
      if (l.ends) {
        if (now >= l.ends) {
          l.green = other
          l.since = now
          l.ends = 0
        }
      } else if (now - l.want[other] < 800 && now - l.since > (l.green === 0 ? MAIN_GREEN : SIDE_GREEN)) l.ends = now + CLEAR
    }
  }

  private signalNear(x: number, y: number): Signal | null {
    for (const s of this.signals) if (Math.abs(s.j.x - x) < s.j.r + 2.5 * TILE && Math.abs(s.j.y - y) < s.j.r + 2.5 * TILE) return s
    return null
  }

  /** Crosswalks round every junction in traffic's graph; signals (a head on each corner) where main streets meet. */
  private rebuild(g: RoadGraph | null): void {
    this.graphSeen = g
    this.signals.length = 0
    this.byJunction.clear()
    this.crossing.clear()
    this.anyRoad = !g
    const city = this.host.regionHere()
    if (!g || !city) return
    const groups = new Map<Junction, { ends: number; big: number; axis: number; axisW: number }>()
    for (const n of g.nodes) {
      if (!n.j) continue
      let gr = groups.get(n.j)
      if (!gr) groups.set(n.j, (gr = { ends: 0, big: 0, axis: 0, axisW: -1 }))
      for (const end of n.ends) {
        gr.ends++
        const st = end.e.road.style
        if (st === 'arterial' || st === 'boulevard' || end.e.bus) gr.big++
        // The widest street sets the axis.
        const w = end.e.road.w ?? 1
        if (w > gr.axisW) {
          const p = end.e.pts
          const m = p.length
          gr.axis = end.sign > 0 ? Math.atan2(p[3]! - p[1]!, p[2]! - p[0]!) : Math.atan2(p[m - 3]! - p[m - 1]!, p[m - 4]! - p[m - 2]!)
          gr.axisW = w
        }
      }
    }
    for (const [j, gr] of groups) {
      if (gr.ends < 3) continue
      const ca = Math.cos(gr.axis)
      const sa = Math.sin(gr.axis)
      // The crosswalks: a square ring of road just outside the junction's box.
      const inner = j.r - 0.2 * TILE
      const outer = j.r + 1.7 * TILE
      const R = Math.ceil(outer / TILE) + 1
      const cx = Math.floor(j.x / TILE)
      const cy = Math.floor(j.y / TILE)
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const x = cx + dx
          const y = cy + dy
          if (x < 0 || y < 0 || x >= city.w || y >= city.h || city.ground.tileClass(x, y) !== TC.road) continue
          const rx = x * TILE + 16 - j.x
          const ry = y * TILE + 16 - j.y
          const m = Math.max(Math.abs(rx * ca + ry * sa), Math.abs(-rx * sa + ry * ca))
          if (m >= inner && m <= outer) this.crossing.add(y * city.w + x)
        }
      if (gr.big < 2) continue
      // The light keeps its state when traffic's graph is rebuilt round the view (keyed by where it is).
      const key = Math.round(j.y / (2 * TILE)) * 4096 + Math.round(j.x / (2 * TILE))
      let light = this.lights.get(key)
      if (!light) {
        const h = hash01(key, 3)
        light = { green: h < 0.5 ? 0 : 1, since: performance.now() - h * MAIN_GREEN, ends: 0, want: [0, 0] }
        if (this.lights.size > 4000) this.lights.clear()
        this.lights.set(key, light)
      }
      const sig: Signal = { j, axis: gr.axis, light, heads: [] }
      const off = j.r + 1.1 * TILE
      for (const [su, sv, along] of [[1, 1, true], [-1, 1, false], [-1, -1, true], [1, -1, false]] as const) {
        const spot = sidewalkNear(city, j.x + (ca * su - sa * sv) * off, j.y + (sa * su + ca * sv) * off)
        if (spot && !sig.heads.some((hd) => hd.x === spot[0] && hd.y === spot[1])) sig.heads.push({ x: spot[0], y: spot[1], along })
      }
      if (!sig.heads.length) continue
      this.signals.push(sig)
      this.byJunction.set(j, sig)
    }
  }

  // ---------------------------------------------------------------- delivery robots

  private moveRobots(dt: number): void {
    const city = this.host.regionHere()
    if (!city || city.id !== 'sf') return
    const v = this.host.view()
    const want = Math.min(4, Math.round((v.w * v.h) / (TILE * TILE * 700)))
    for (let i = this.robots.length - 1; i >= 0; i--) {
      const r = this.robots[i]!
      if (r.x < v.x - 10 * TILE || r.x > v.x + v.w + 10 * TILE || r.y < v.y - 10 * TILE || r.y > v.y + v.h + 10 * TILE) this.robots.splice(i, 1)
    }
    if (this.robots.length < want && Math.random() < 0.05) {
      // A new one rolls out somewhere in the busy districts.
      const tx = Math.floor((v.x + Math.random() * v.w) / TILE)
      const ty = Math.floor((v.y + Math.random() * v.h) / TILE)
      const ch = city.districtAt(tx, ty)?.character
      if ((ch === 'soma' || ch === 'mixed' || ch === 'downtown' || ch === 'campus') && city.ground.tileClass(tx, ty) === TC.walk && this.walkable(city, tx, ty))
        this.robots.push({ x: tx * TILE + 16, y: ty * TILE + 20, path: null, dir: 0, walk: 0, wait: 0.5 })
    }
    const me = this.host.me
    for (const r of this.robots) {
      if (r.wait > 0) {
        r.wait -= dt
        continue
      }
      if (!r.path?.length) {
        if (this.budget <= 0) continue
        this.budget--
        const gx = Math.floor(r.x / TILE) + Math.round((Math.random() - 0.5) * 36)
        const gy = Math.floor(r.y / TILE) + Math.round((Math.random() - 0.5) * 36)
        r.path = findPath(this.host.map, Math.floor(r.x / TILE), Math.floor(r.y / TILE), gx, gy, { maxNodes: 900, passable: (x, y) => this.walkable(city, x, y) && city.ground.tileClass(x, y) !== TC.path })
        r.wait = r.path?.length ? 0 : 1.5
        continue
      }
      // They stop for people (the player especially) and wait for them to pass.
      if (Math.abs(me.x - r.x) < 34 && Math.abs(me.y - r.y) < 30) continue
      const [px, py] = r.path[0]!
      const gx = px * TILE + 16
      const gy = py * TILE + 20
      const dx = gx - r.x
      const dy = gy - r.y
      const d = Math.hypot(dx, dy)
      const step = 2.2 * TILE * PACE * dt
      if (d <= step) {
        r.x = gx
        r.y = gy
        r.path.shift()
        if (!r.path.length) r.wait = 2 + Math.random() * 5
      } else {
        r.x += (dx / d) * step
        r.y += (dy / d) * step
        r.walk += dt
        r.dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 2 : 1) : dy > 0 ? 0 : 3
      }
    }
  }

  // ---------------------------------------------------------------- food trucks

  /** Off the Grid: three trucks in a row at each spot, on open ground. */
  private truckSpots(city: City): { x: number; y: number; v: number }[] {
    if (this.trucks) return this.trucks
    const out: { x: number; y: number; v: number }[] = []
    const tiles = new Set<number>()
    // Room for a 3x2 truck (and a tile round it) on open ground, off the road and the water.
    const fits = (x: number, y: number) => {
      for (let dy = -1; dy < 3; dy++)
        for (let dx = -1; dx < 4; dx++) {
          const k = (y + dy) * city.w + x + dx
          if (tiles.has(k)) return false
          if (dy < 0 || dy > 1 || dx < 0 || dx > 2) continue
          const c = city.ground.tileClass(x + dx, y + dy)
          if (city.cells[k] !== Cell.Open || city.owner[k] || c === TC.water || c === TC.road) return false
        }
      return true
    }
    anchors(city).list.forEach((an, ai) => {
      if (an.kind !== 'queue') return
      for (let i = 0; i < 3; i++) {
        let spot: [number, number] | null = null
        for (const dy of [0, -1, 1, -2, 2, -3, 3])
          for (const dx of [0, -1, 1, -2, 2, -3, 3]) if (!spot && fits(an.x - 5 + i * 4 + dx, an.y - 1 + dy)) spot = [an.x - 5 + i * 4 + dx, an.y - 1 + dy]
        if (!spot) continue
        const [x, y] = spot
        out.push({ x, y, v: (ai + i) % 4 })
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 3; dx++) tiles.add((y + dy) * city.w + x + dx)
      }
    })
    this.trucks = out
    this.truckTiles = tiles
    return out
  }

  /** The player on foot can't walk through a parked food truck. */
  pushOnFoot(me: Actor): void {
    const city = this.host.regionHere()
    if (!city || city.id !== 'sf' || !this.host.map.outdoor || !trucksOut(this.host.hour())) return
    for (const t of this.truckSpots(city)) {
      const x0 = t.x * TILE - 6
      const x1 = (t.x + 3) * TILE + 6
      const y0 = t.y * TILE + 0.6 * TILE
      const y1 = (t.y + 2) * TILE + 4
      if (me.x <= x0 || me.x >= x1 || me.y <= y0 || me.y >= y1) continue
      const l = me.x - x0
      const r = x1 - me.x
      const u = me.y - y0
      const d = y1 - me.y
      const m = Math.min(l, r, u, d)
      if (m === l) me.x = x0
      else if (m === r) me.x = x1
      else if (m === u) me.y = y0
      else me.y = y1
    }
  }

  // ---------------------------------------------------------------- drawing

  /** Dogs, robots, food trucks, props (a busker's guitar and case, a camera, a café table) and walk signals. */
  extras(npcs: Iterable<Actor>, now: number): readonly Extra[] {
    const out = this.extraList
    out.length = 0
    const city = this.host.regionHere()
    if (!this.host.map.outdoor || !city) return out
    let n = 0
    const next = (key: string, w: number, h: number, x: number, y: number, base: number, paint: (p: Pix) => void) => {
      let e = this.extraPool[n]
      if (!e) {
        e = { key, x, y, w, h, base, paint }
        this.extraPool.push(e)
      }
      n++
      e.key = key
      e.w = w
      e.h = h
      e.x = x
      e.y = y
      e.base = base
      e.paint = paint
      e.alpha = undefined
      e.tipped = false
      out.push(e)
    }
    const dogK = objectKind('dog')
    for (const a of npcs) {
      const L = this.life.get(a)
      if (!L || a.hidden) continue
      if (L.dog && dogK) {
        const d = L.dog
        const v = hashStr(a.id) % 4
        const frame = d.v > 0 ? Math.floor(d.walk * 3) % 2 : 0
        next(`o|dog|${v}#${frame}|${d.dir}`, dogK.size[0], dogK.size[1], d.x - dogK.size[0] / 2, d.y - dogK.size[1] + 4, d.y, dogPainter(v, frame, d.dir === 1))
      }
      if (L.mode !== 'still' || !L.anchor) continue
      const k = L.anchor.kind
      if (k === 'perform') {
        next('sl|guitar', 16, 14, a.x - 9, a.y - 26, a.y + 1, paintGuitar)
        next('sl|case', 22, 10, a.x - 11, a.y + 10, a.y + 14, paintCase)
      } else if (k === 'tourist' && a.dir !== 3) {
        next('sl|camera', 7, 5, a.x + (a.dir === 1 ? -9 : a.dir === 2 ? 3 : -3), a.y - 31, a.y + 1, paintCamera)
      } else if (k === 'laptop' && Math.hypot(a.x - L.hx, a.y - L.hy) < 4) {
        next('sl|chair', 16, 18, a.x - 8, a.y - 16, a.y - 2, paintChair)
        next('sl|table', 22, 22, a.x - 11, a.y - 8, a.y + 14, paintTable)
      }
    }
    const robotK = objectKind('delivery_robot')
    if (robotK)
      for (const r of this.robots) {
        const frame = Math.floor(r.walk * 4) % 2
        next(`o|delivery_robot|0#${frame}`, robotK.size[0], robotK.size[1], r.x - robotK.size[0] / 2, r.y - robotK.size[1] + 4, r.y, objPainter('delivery_robot', frame, 0))
      }
    const truckK = objectKind('food_truck')
    if (truckK && city.id === 'sf' && trucksOut(this.host.hour()))
      for (const t of this.truckSpots(city)) {
        const base = (t.y + 2) * TILE
        next(`o|food_truck|${t.v}`, truckK.size[0], truckK.size[1], t.x * TILE + (3 * TILE - truckK.size[0]) / 2, base - truckK.size[1], base, objPainter('food_truck', 0, t.v))
      }
    // Walk signals: a walking figure, a flashing hand, or a steady hand.
    const t = now / 1000
    const v = this.host.view()
    const blink = Math.floor(t * 2) % 2 === 0
    for (const s of this.signals) {
      if (s.j.x < v.x - 120 || s.j.x > v.x + v.w + 120 || s.j.y < v.y - 120 || s.j.y > v.y + v.h + 120) continue
      for (const hd of s.heads) {
        const st = this.walkFor(s, hd.along ? s.axis : s.axis + Math.PI / 2)
        const show = st === 'walk' ? 'walk' : st === 'flash' && !blink ? 'off' : 'stop'
        next(`sl|signal|${show}`, 10, 30, hd.x - 5, hd.y - 30, hd.y, show === 'walk' ? paintWalk : show === 'off' ? paintOff : paintStop)
      }
    }
    return out
  }

  /** Tourists' camera flashes, over the world. */
  overlay(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number, now: number): void {
    for (const f of this.flashes) {
      const k = 1 - (now - f.t) / 260
      if (k <= 0) continue
      const x = sx(f.x)
      const y = sy(f.y)
      const r = 16 * z
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, `rgba(255,255,255,${k})`)
      g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = g
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
    }
  }

  /** For the perf readout: signals and crosswalk tiles around the view, robots, routes ready. */
  stats(): { signals: number; crossings: number; robots: number; routes: number } {
    return { signals: this.signals.length, crossings: this.crossing.size, robots: this.robots.length, routes: [...this.routes.values()].filter(Boolean).length }
  }
}

/** Whether a place with these opening hours is open at this hour (hours may run past midnight). */
function openAt(hours: readonly [number, number], hour: number): boolean {
  const [o, c] = hours
  return c > 24 ? hour >= o || hour < c - 24 : hour >= o && hour < c
}

/** The nearest free sidewalk tile to a point (px), as the spot a pole stands on (px), or null. */
function sidewalkNear(city: City, px: number, py: number): [number, number] | null {
  const tx = Math.floor(px / TILE)
  const ty = Math.floor(py / TILE)
  for (let r = 0; r <= 2; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = tx + dx
        const y = ty + dy
        const c = city.ground.tileClass(x, y)
        if ((c === TC.walk || c === TC.path) && city.cells[y * city.w + x] === Cell.Open && !city.owner[y * city.w + x]) return [x * TILE + 16, y * TILE + 26]
      }
  return null
}

// ---------------------------------------------------------------- little sprites

const painters = new Map<string, (p: Pix) => void>()
function objPainter(kind: string, frame: number, variant: number): (p: Pix) => void {
  const key = `${kind}|${frame}|${variant}`
  let f = painters.get(key)
  if (!f) {
    const k = objectKind(kind)!
    f = (p) => k.paint(p, frame, variant)
    painters.set(key, f)
  }
  return f
}

/** The dog art faces right; facing left it's painted, then mirrored. */
function dogPainter(variant: number, frame: number, left: boolean): (p: Pix) => void {
  const key = `dog|${variant}|${frame}|${left ? 1 : 0}`
  let f = painters.get(key)
  if (!f) {
    const k = objectKind('dog')!
    f = (p) => {
      if (!left) return k.paint(p, frame, variant)
      const q = new (p.constructor as new (w: number, h: number) => Pix)(p.w, p.h)
      k.paint(q, frame, variant)
      p.blit(q, 0, 0, true)
    }
    painters.set(key, f)
  }
  return f
}

const INK = hex('#1c1626')
const POLE = hex('#55585f')
const BOX = hex('#24262c')
const WHITE = hex('#f4f4ee')
const ORANGE = hex('#ff8a2a')

function signalHead(p: Pix): void {
  p.rect(4, 9, 2, 21, POLE)
  p.rect(0, 0, 10, 10, INK)
  p.rect(1, 1, 8, 8, BOX)
}
function paintWalk(p: Pix): void {
  signalHead(p)
  p.set(5, 2, WHITE)
  p.rect(4, 3, 2, 3, WHITE)
  p.set(3, 4, WHITE)
  p.set(6, 4, WHITE)
  p.set(3, 7, WHITE)
  p.set(4, 6, WHITE)
  p.set(5, 6, WHITE)
  p.set(6, 7, WHITE)
}
function paintStop(p: Pix): void {
  signalHead(p)
  p.rect(3, 4, 4, 4, ORANGE)
  for (const x of [3, 4, 5, 6]) p.set(x, 3, ORANGE)
  p.set(2, 5, ORANGE)
}
function paintOff(p: Pix): void {
  signalHead(p)
}

/** A busker's acoustic guitar, held across the body. */
function paintGuitar(p: Pix): void {
  const neck = hex('#5a3a1e')
  p.line(9, 4, 15, 0, neck)
  p.line(9, 5, 15, 1, neck)
  p.ellipse(6, 8, 5, 4, INK)
  p.ellipse(6, 8, 4, 3, hex('#c8873a'))
  p.disc(6, 8, 1, INK)
  p.set(14, 0, INK)
}
/** The open guitar case for tips, a few coins and a bill in it. */
function paintCase(p: Pix): void {
  p.rect(0, 1, 22, 8, INK)
  p.rect(1, 2, 20, 6, hex('#7a1f2b'))
  p.set(6, 4, hex('#ffd34a'))
  p.set(9, 5, hex('#ffd34a'))
  p.rect(13, 3, 4, 2, hex('#7ab86a'))
}
function paintCamera(p: Pix): void {
  p.rect(0, 1, 7, 4, INK)
  p.rect(1, 2, 5, 2, hex('#3a3c44'))
  p.set(3, 2, hex('#9ad0ff'))
  p.rect(1, 0, 2, 1, INK)
}
/** A café's metal chair (behind its sitter) and a little round table with a laptop, lid towards us. */
function paintChair(p: Pix): void {
  const m = hex('#3a3d46')
  p.rect(3, 0, 10, 2, m)
  p.vline(3, 0, 12, m)
  p.vline(12, 0, 12, m)
  p.rect(2, 11, 12, 2, m)
  p.vline(3, 12, 17, m)
  p.vline(12, 12, 17, m)
}
function paintTable(p: Pix): void {
  const m = hex('#3a3d46')
  p.ellipse(11, 7, 10, 3, INK)
  p.ellipse(11, 7, 9, 2, hex('#d8d4c8'))
  p.vline(11, 9, 20, m)
  p.rect(7, 20, 9, 2, m)
  p.rect(6, 0, 10, 7, INK)
  p.rect(7, 1, 8, 5, hex('#c4c8d0'))
  p.set(11, 3, hex('#ffffff'))
}

/** Which way a heading goes through a signal: 0 along its main axis, 1 across. */
function wayOf(sig: Signal, head: number): 0 | 1 {
  return Math.abs(Math.cos(head - sig.axis)) >= Math.SQRT1_2 ? 0 : 1
}
