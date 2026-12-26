// Getting around: Lime scooters and Bay Wheels bikes parked on the sidewalks (free: F to hop on, F to hop
// off), cars parked at the kerb and stopped in traffic (hold G at the door to break in), the car you own
// (parked where you left it; the Tesla app brings it to you), riding inside a Waymo, Zoox or Cybercab
// (F next to one), DART buses (board at a stop, ride, get off at any stop) and cable cars. Also the loose
// things on the sidewalk you can shove around, and what happens when a car you drive hits something.

import { type Actor, blocked, HALF_W, makeActor, say } from '../engine/actors'
import type { Look } from '../engine/art/people'
import type { Input } from '../engine/input'
import { hash01, hashStr } from '../engine/math'
import type { Extra } from '../engine/render'
import { TC } from '../engine/ground'
import { Cell, type Dir, type GameMap, type Placed, TILE } from '../engine/types'
import type { CrimeKind } from '../shared/fta'
import type { Player } from '../shared/model'
import { FLEET } from '../worlds/sf/art/fleet'
import type { City } from '../worlds/sf/city'
import { CARS, TRANSIT } from '../worlds/sf/items'
import { objectKind } from '../worlds/sf/objects'
import { net } from './net'
import { PACE } from './pace'
import { kerbParking } from './parking'
import { type CarBody, type CarControls, fits, forwardSpeed, type Impact, type Loose, makeCar, pushLoose, shove, stepCar, stepLoose, unstick } from './physics'
import type { Fx } from './fx'
import { toast } from './store'
import type { Car, Traffic } from './traffic'
import { baseFor, facingFor, footprint, parkedSprite } from './vehicle'

/** What the game gives this module. */
export interface DriveHost {
  me: Actor
  map: GameMap
  player: Player
  traffic: Traffic
  input: Input
  /** Crowd people nearby (they leap out of the way, or get knocked down). */
  people(): Iterable<Actor>
  regionHere(): City | undefined
  shake(px: number): void
  /** Something hurt the player (severity 0..1). */
  hurt(severity: number, cause: string, inCar: boolean): void
  /** The player did something illegal here; the game works out who saw it. */
  crime(kind: CrimeKind, x: number, y: number): void
  /** Police cars: solid things the player's car can hit. */
  policeBodies(): Iterable<CarBody>
  fx: Fx
  /** Freezes the action for a moment so a big hit lands. */
  hitStop(ms: number): void
  /** Bus and cable car stops (once the lines are routed): parked cars keep clear of them. */
  transit?: { signsNear(x: number, y: number, r: number, out: { x: number; y: number }[]): void }
}

export interface VehicleAction {
  label: string
  run: () => void
  /** Distance to the vehicle, px. */
  d: number
  /** Only a reminder (the break-in is held G, not F). */
  hint?: boolean
}

export type RideState =
  | null
  | { kind: 'micro'; id: 'lime' | 'lyft' | 'ebike' }
  | { kind: 'car'; model: string; own: boolean; stolen: boolean; variant: number }
  | { kind: 'passenger'; car: Car; vehicle: string; leaving: boolean }

interface ParkedMicro {
  id: string
  kind: 'lime' | 'lyft'
  x: number
  y: number
  dir: Dir
  chunk: number
  /** Left here by the player: it stays put while chunks come and go. */
  kept?: boolean
}

export interface ParkedCar extends Actor {
  model: string
  h: number
  own: boolean
  chunk: number
  len: number
  wid: number
  health: number
}

/** Seconds of holding G to get into a locked car. */
const BREAK_IN_S = 1
/** Within this many px of a vehicle's side to use it. */
const REACH = 1.4 * TILE
const CHUNK = 16
const LOOSE_KINDS = new Set(['trash_can', 'newspaper_box', 'traffic_cone'])
const HIDE = new Set(['o|lemon_scooter|0', 'o|trash_can|0', 'o|newspaper_box|0', 'o|traffic_cone|0'])

export class Drive {
  ride: RideState = null
  /** The car the player is driving. */
  car: CarBody | null = null
  readonly micro: ParkedMicro[] = []
  readonly parked: ParkedCar[] = []
  readonly loose: Loose[] = []
  /** 0..1 while breaking into a car. */
  steal = 0
  private stealTarget: Car | ParkedCar | null = null
  private chunks = new Set<number>()
  private propIndex: Map<number, Placed[]> | null = null
  private impact: Impact = { speed: 0, x: 0, y: 0 }
  private ctl: CarControls = { throttle: 0, steer: 0, handbrake: false }
  private crashCool = 0
  private knocked = new Map<string, number>()
  private extrasList: Extra[] = []
  private extraPool: Extra[] = []
  private lastPark = 0

  constructor(
    private host: DriveHost,
    private look: Look,
  ) {}

  /** Hides the static props this module draws and moves itself (scooters, trash cans). */
  hides(key: string): boolean {
    return HIDE.has(key)
  }

  /** Forget everything on the old map. */
  leaveMap(): void {
    if (this.ride?.kind === 'car') this.exitCar(true)
    if (this.ride) this.endRide(true)
    // Scooters you parked wait outside for you.
    if (this.host.map.outdoor) this.keptByMap.set(this.host.map.id, this.micro.filter((m) => m.kept))
    this.restored = ''
    this.micro.length = 0
    this.parked.length = 0
    this.loose.length = 0
    this.chunks.clear()
    this.steal = 0
    this.stealTarget = null
  }

  // ---------------------------------------------------------------- the world around the view

  /** Loads parked things for the chunks around the view and drops far ones. Cheap when nothing changed. */
  private keptByMap = new Map<string, ParkedMicro[]>()
  private restored = ''

  update(dt: number, now: number, view: { x: number; y: number; w: number; h: number }): void {
    const map = this.host.map
    if (!map.outdoor) return
    if (this.restored !== map.id) {
      this.restored = map.id
      for (const m of this.keptByMap.get(map.id) ?? []) if (!this.micro.includes(m)) this.micro.push(m)
    }
    const city = this.host.regionHere()
    if (!city) return
    const span = CHUNK * TILE
    const x0 = Math.floor((view.x - 6 * TILE) / span)
    const x1 = Math.floor((view.x + view.w + 6 * TILE) / span)
    const y0 = Math.floor((view.y - 6 * TILE) / span)
    const y1 = Math.floor((view.y + view.h + 6 * TILE) / span)
    let changed = false
    for (const k of this.chunks) {
      const cx = k % 1000
      const cy = Math.floor(k / 1000)
      if (cx < x0 - 1 || cx > x1 + 1 || cy < y0 - 1 || cy > y1 + 1) {
        this.chunks.delete(k)
        changed = true
      }
    }
    if (changed) this.dropUnloaded()
    for (let cy = y0; cy <= y1; cy++)
      for (let cx = x0; cx <= x1; cx++) {
        if (cx < 0 || cy < 0) continue
        const k = cy * 1000 + cx
        if (this.chunks.has(k)) continue
        this.chunks.add(k)
        this.loadChunk(city, cx, cy, k)
      }
    stepLoose(this.loose, dt, map)
    if (now - this.guaranteeAt > 1500) {
      this.guaranteeAt = now
      this.nearbyGuarantee()
    }
    // The owned car, where it was left.
    this.placeOwnCar(now)
    // A hurt engine smokes.
    this.smokeT -= dt
    if (this.smokeT <= 0) {
      this.smokeT = 0.22
      const b = this.car
      if (b && b.health < 50) {
        const fx = Math.cos(b.h)
        const fy = Math.sin(b.h)
        this.host.fx.smoke(b.x + fx * b.len * 0.38, b.y + fy * b.len * 0.38 - 10, b.health < 25 ? 1.3 : 0.9, b.health < 25 ? '#4a4850' : '#9a98a0')
      }
      for (const p of this.parked) if (p.health < 40 && Math.random() < 0.3) this.host.fx.smoke(p.x, p.y - 12, 0.8, '#6a6870')
    }
  }
  private smokeT = 0

  /** Scuffs and dents on a battered car (the one you drive and any you've hit), drawn over the sprite. */
  drawDamage(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number): void {
    const one = (x: number, y: number, h: number, len: number, wid: number, health: number, seed: number) => {
      if (health >= 75) return
      const n = Math.min(7, Math.ceil((75 - health) / 10))
      const c = Math.cos(h)
      const s = Math.sin(h)
      for (let i = 0; i < n; i++) {
        const a = (hash01(seed, i) - 0.5) * len * 0.85
        const w = (hash01(seed, i, 1) - 0.5) * wid * 0.8
        const px = x + c * a - s * w
        const py = y + s * a + c * w - 10
        const r = Math.max(1, Math.round((2 + hash01(seed, i, 2) * 3) * z))
        ctx.fillStyle = i % 3 === 0 ? 'rgba(20, 18, 24, 0.7)' : 'rgba(70, 66, 76, 0.65)'
        ctx.fillRect(sx(px) - r, sy(py) - r, r * 2, Math.max(1, Math.round(r * 1.4)))
      }
    }
    const b = this.car
    if (b) one(b.x, b.y, b.h, b.len, b.wid, b.health, 7)
    for (const p of this.parked) if (p.health < 75) one(p.x, p.y, p.h, p.len, p.wid, p.health, hashStr(p.id))
  }

  private dropUnloaded(): void {
    const keep = (c: number) => this.chunks.has(c)
    filterInPlace(this.micro, (m) => !!m.kept || keep(m.chunk))
    filterInPlace(this.parked, (p) => p.own || keep(p.chunk))
    filterInPlace(this.loose, (l) => keep(Number(l.id.split('|')[1])))
  }

  private loadChunk(city: City, cx: number, cy: number, k: number): void {
    const g = city.ground
    const x0 = cx * CHUNK * TILE
    const y0 = cy * CHUNK * TILE
    const x1 = x0 + CHUNK * TILE
    const y1 = y0 + CHUNK * TILE
    const inChunk = (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1
    const segs = g.segmentsIn(x0, y0, x1, y1)
    let n = 0
    const addMicro = (x: number, y: number, kind: 'lime' | 'lyft', dir: Dir) => {
      if (!this.sidewalk(city, x, y)) return false
      // Side by side, never on top of each other (a bike is 50 px long).
      for (const m of this.micro) if (Math.abs(m.x - x) < 30 && Math.abs(m.y - y) < 14) return false
      this.micro.push({ id: `m|${k}|${n++}`, kind, x, y, dir, chunk: k })
      return true
    }
    for (const s of segs) {
      const style = s.road.style
      if (style === 'highway' || style === 'bridge' || style === 'alley') continue
      const ux = (s.bx - s.ax) / s.len
      const uy = (s.by - s.ay) / s.len
      const along: Dir = Math.abs(ux) > Math.abs(uy) ? (ux > 0 ? 2 : 1) : uy > 0 ? 0 : 3
      const kerb = (s.road.w / 2) * TILE
      const walk = kerb + (s.road.walk / 2) * TILE
      // Every few tiles along each side of the street: a Lime or a Bay Wheels bike, often.
      const step = 5 * TILE
      const slots = Math.floor(s.len / step)
      for (let i = 0; i < slots; i++) {
        const t = (i + 0.5) * step
        const px = s.ax + ux * t
        const py = s.ay + uy * t
        if (!inChunk(px, py)) continue
        for (let side = -1; side <= 1; side += 2) {
          const h = hash01(Math.round(px), Math.round(py), side + 7)
          const nx = -uy * side
          const ny = ux * side
          if (h < 0.34) addMicro(px + nx * walk, py + ny * walk, hash01(Math.round(px), side, 3) < 0.62 ? 'lime' : 'lyft', along)
        }
      }
      // Corners: a little cluster where streets meet.
      for (let end = 0; end < 2; end++) {
        const ex = end ? s.bx : s.ax
        const ey = end ? s.by : s.ay
        if (!inChunk(ex, ey) || hash01(Math.round(ex), Math.round(ey), 11) > 0.3) continue
        const back = end ? -1 : 1
        const side = hash01(Math.round(ex), 13) < 0.5 ? 1 : -1
        for (let j = 0; j < 2; j++) addMicro(ex + ux * back * (kerb + (1.2 + j * 0.9) * TILE) - uy * side * walk, ey + uy * back * (kerb + (1.2 + j * 0.9) * TILE) + ux * side * walk, j ? 'lyft' : 'lime', along)
      }
    }
    // Cars at the kerb (parking.ts: how many by neighbourhood, and what they keep clear of).
    const stops: { x: number; y: number }[] = []
    this.host.transit?.signsNear((x0 + x1) / 2, (y0 + y1) / 2, CHUNK * TILE, stops)
    for (const c of kerbParking(city, this.host.map, x0, y0, x1, y1, stops)) {
      if (this.parked.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < p.len)) continue
      this.parked.push(this.makeParked(`pc|${k}|${n++}`, c.model, c.x, c.y, c.h, false, k, c.variant))
    }
    // Stations: a row of them by every DART Rail and DART entrance.
    for (const st of city.stations) {
      if (!inChunk(st.exit.x * TILE, st.exit.y * TILE)) continue
      const sx = st.exit.x * TILE + TILE / 2
      const sy = st.exit.y * TILE + TILE / 2
      for (let j = 0; j < 5; j++) {
        const a = (j / 5) * Math.PI * 2 + 0.4
        addMicro(sx + Math.cos(a) * (1.4 + (j % 2)) * TILE, sy + Math.sin(a) * (1.4 + (j % 2)) * TILE, j % 2 ? 'lyft' : 'lime', 0)
      }
    }
    // Parks: a few by the paths.
    for (let j = 0; j < 6; j++) {
      const tx = cx * CHUNK + Math.floor(hash01(cx, cy, j) * CHUNK)
      const ty = cy * CHUNK + Math.floor(hash01(cy, cx, j + 40) * CHUNK)
      if (g.tileClass(tx, ty) === TC.path && hash01(tx, ty, 5) < 0.5) addMicro(tx * TILE + TILE / 2, ty * TILE + TILE / 2 + 6, hash01(tx, ty) < 0.5 ? 'lime' : 'lyft', 0)
    }
    // The city's own scooters, trash cans and newspaper boxes in this chunk become things you can move.
    for (const o of this.propsIn(city, cx, cy)) {
      const x = o.x * TILE + TILE / 2
      const y = o.y * TILE + TILE - 4
      if (o.kind === 'lemon_scooter') addMicro(x, y, 'lime', 0)
      else if (o.kind === 'bike_dock') for (let i = 0; i < 3; i++) addMicro(x + (i * 28 - 18), y + 6, 'lyft', 0)
      else if (LOOSE_KINDS.has(o.kind)) this.loose.push({ id: `l|${k}|${n++}`, kind: o.kind, x, y, vx: 0, vy: 0, r: o.kind === 'traffic_cone' ? 6 : 9, tipped: false, homeX: x, homeY: y, moved: false })
    }
  }

  /** A sidewalk or park path (never the road, never inside a building or a wall). */
  private sidewalk(city: City, x: number, y: number): boolean {
    const tx = Math.floor(x / TILE)
    const ty = Math.floor(y / TILE)
    if (tx < 0 || ty < 0 || tx >= city.w || ty >= city.h) return false
    const i = ty * city.w + tx
    if (this.host.map.cells[i] !== Cell.Open || city.owner[i]) return false
    const c = city.ground.tileClass(tx, ty)
    if (c !== TC.walk && c !== TC.path) return false
    // The tile is sidewalk, but the point itself must be off every road's pavement (corners are round).
    const hit = city.ground.roadAt(x, y)
    return !hit || hit.road.style === 'path' || hit.road.style === 'pedestrian' || hit.road.style === 'bikeway' || Math.abs(hit.off) > (hit.road.w / 2) * TILE + 6
  }

  /** The nearest sidewalk spot to (x, y) within a few tiles where a scooter can stand, or null. */
  private sidewalkNear(x: number, y: number): { x: number; y: number } | null {
    const city = this.host.regionHere()
    if (!city) return null
    if (this.sidewalk(city, x, y) && !this.micro.some((m) => Math.abs(m.x - x) < 26 && Math.abs(m.y - y) < 12)) return { x, y }
    const tx0 = Math.floor(x / TILE)
    const ty0 = Math.floor(y / TILE)
    let best: { x: number; y: number } | null = null
    let bd = Infinity
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const px = (tx0 + dx) * TILE + TILE / 2
        const py = (ty0 + dy) * TILE + TILE / 2 + 6
        const d = Math.hypot(px - x, py - y)
        if (d >= bd || !this.sidewalk(city, px, py)) continue
        if (this.micro.some((m) => Math.abs(m.x - px) < 26 && Math.abs(m.y - py) < 12)) continue
        bd = d
        best = { x: px, y: py }
      }
    return best
  }

  /** Always a scooter or bike within a short walk: put one on the nearest sidewalk if there isn't. */
  private nearbyGuarantee(): void {
    const me = this.host.me
    const city = this.host.regionHere()
    if (!city || this.ride) return
    for (const m of this.micro) if (Math.abs(m.x - me.x) < 7 * TILE && Math.abs(m.y - me.y) < 7 * TILE) return
    const tx0 = Math.floor(me.x / TILE)
    const ty0 = Math.floor(me.y / TILE)
    for (let r = 3; r <= 7; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
          const x = (tx0 + dx) * TILE + TILE / 2
          const y = (ty0 + dy) * TILE + TILE / 2 + 6
          if (!this.sidewalk(city, x, y)) continue
          this.micro.push({ id: `m|near|${tx0 + dx},${ty0 + dy}`, kind: hash01(tx0 + dx, ty0 + dy) < 0.6 ? 'lime' : 'lyft', x, y, dir: 0, chunk: this.chunkOf(x, y) })
          return
        }
  }
  private guaranteeAt = 0

  private propsIn(city: City, cx: number, cy: number): readonly Placed[] {
    if (!this.propIndex) {
      this.propIndex = new Map()
      for (const o of city.props) {
        if (o.kind !== 'lemon_scooter' && o.kind !== 'bike_dock' && !LOOSE_KINDS.has(o.kind)) continue
        const k = Math.floor(o.y / CHUNK) * 1000 + Math.floor(o.x / CHUNK)
        const l = this.propIndex.get(k)
        if (l) l.push(o)
        else this.propIndex.set(k, [o])
      }
    }
    return this.propIndex.get(cy * 1000 + cx) ?? []
  }

  private makeParked(id: string, model: string, x: number, y: number, h: number, own: boolean, chunk: number, variant: number): ParkedCar {
    const [len, wid] = footprint(model)
    const a = makeActor(id, '', this.look, x, y) as ParkedCar
    Object.assign(a, { model, h, own, chunk, len, wid, health: 100 })
    a.ride = model
    a.rideVariant = variant
    a.heading = h
    a.dir = facingFor(h, 0)
    a.baseOff = baseFor(h, len)
    a.ghost = true
    if (own) {
      a.tag = 'Your car'
      a.tagColor = '#ffe9a8'
    }
    return a
  }

  /** Puts the player's own car where the server says it's parked (or takes it away). */
  private placeOwnCar(now: number): void {
    if (now - this.lastPark < 500) return
    this.lastPark = now
    const p = this.host.player
    const own = this.parked.find((c) => c.own)
    const driving = this.ride?.kind === 'car' && this.ride.own
    const at = p.car?.parked
    if (!p.car || driving || !at || at.map !== this.host.map.id) {
      if (own) filterInPlace(this.parked, (c) => !c.own)
      return
    }
    if (own && Math.hypot(own.x - at.x, own.y - at.y) < 2) return
    if (own) filterInPlace(this.parked, (c) => !c.own)
    const city = this.host.regionHere()
    // Line it up with the street it's on.
    let h = 0
    const near = city?.ground.roadAt(at.x, at.y)
    if (near) {
      const seg = city!.ground.segmentsIn(at.x - 8, at.y - 8, at.x + 8, at.y + 8).find((s) => s.road === near.road)
      if (seg) h = Math.atan2(seg.by - seg.ay, seg.bx - seg.ax)
    }
    const car = this.makeParked(`own|${p.id}`, p.car.model, at.x, at.y, h, true, -1, 0)
    car.health = 100 - p.car.damage
    this.parked.push(car)
  }

  /** The Tesla app: your car drives itself to the kerb next to you. */
  async summon(): Promise<boolean> {
    const p = this.host.player
    if (!p.car) {
      toast('You don’t own a car. Buy one in the Tesla app.', 'info')
      return false
    }
    if (!this.host.map.outdoor) {
      toast('Step outside first: your car meets you at the kerb.', 'info')
      return false
    }
    const spot = this.kerbNear(this.host.me.x, this.host.me.y, p.car.model)
    if (!spot) {
      toast('No room for your car here. Try a wider street.', 'bad')
      return false
    }
    const r = await net.act('car_park', { map: this.host.map.id, x: spot.x, y: spot.y })
    if (!r.ok) {
      if (r.msg) toast(r.msg, 'bad')
      return false
    }
    if (p.car) p.car.parked = { map: this.host.map.id, x: Math.round(spot.x), y: Math.round(spot.y) }
    this.lastPark = 0
    toast('Your car pulled up at the kerb.', 'good')
    return true
  }

  /** A kerbside spot near (x, y) where a car fits. */
  private kerbNear(x: number, y: number, model: string): { x: number; y: number; h: number } | null {
    const city = this.host.regionHere()
    if (!city) return null
    const [len, wid] = footprint(model)
    const segs = city.ground.segmentsIn(x - 8 * TILE, y - 8 * TILE, x + 8 * TILE, y + 8 * TILE)
    let best: { x: number; y: number; h: number; d: number } | null = null
    for (const s of segs) {
      if (s.road.style === 'highway' || s.road.style === 'bridge') continue
      const ux = (s.bx - s.ax) / s.len
      const uy = (s.by - s.ay) / s.len
      const t = Math.max(len, Math.min(s.len - len, (x - s.ax) * ux + (y - s.ay) * uy))
      for (const side of [1, -1]) {
        const off = (s.road.w / 2) * TILE * 0.55
        const px = s.ax + ux * t - uy * side * off
        const py = s.ay + uy * t + ux * side * off
        const h = Math.atan2(uy * side, ux * side)
        const d = Math.hypot(px - x, py - y)
        if (best && d >= best.d) continue
        if (!fits(this.host.map, px, py, h, len, wid)) continue
        best = { x: px, y: py, h, d }
      }
    }
    return best
  }

  // ---------------------------------------------------------------- what F and G do here

  /** The vehicle action available right now, for the HUD prompt and the F key. */
  /**
   * The vehicle action here, for the HUD prompt (which shows the F key itself) and F: `d` is how far the
   * thing is (px) so the game can pick the nearest of everything; `hint` marks the break-in reminder.
   */
  action(): VehicleAction | null {
    const r = this.ride
    const me = this.host.me
    if (r?.kind === 'micro') return { label: `Hop off the ${r.id === 'lime' ? 'Lime' : r.id === 'lyft' ? 'bike' : 'e-bike'}`, run: () => this.endRide(), d: 0 }
    if (r?.kind === 'car') return { label: 'Get out', run: () => void this.exitCar(), d: 0 }
    if (r?.kind === 'passenger') return { label: 'Ask to pull over', run: () => this.leavePassenger(), d: 0 }
    if (!this.host.map.outdoor) return null
    // Your own car first.
    const own = this.parked.find((c) => c.own && Math.hypot(c.x - me.x, c.y - me.y) < c.len / 2 + REACH)
    if (own) return { label: `Drive your ${CARS[own.model]?.name ?? 'car'}`, run: () => this.enterParked(own, true), d: Math.max(0, Math.hypot(own.x - me.x, own.y - me.y) - own.len / 2) }
    const m = this.nearestMicro()
    const t = this.host.traffic.near(me.x, me.y, REACH, (c) => c.kind !== 'police' && !c.carrying && c.v < 6 * TILE)
    // Whichever is closer: a scooter at your feet, or the side of a car you're standing at.
    const md = m ? Math.hypot(m.x - me.x, m.y - me.y) : Infinity
    const td = t ? Math.max(0, Math.hypot(t.x - me.x, t.y - me.y) - Math.max(t.wid, t.len) / 2) : Infinity
    if (m && md <= td) return { label: `Hop on the ${m.kind === 'lime' ? 'Lime' : 'Bay Wheels bike'} (free)`, run: () => this.hopOn(m), d: md }
    if (t) {
      return { label: `Ride in the ${FLEET[t.kind as 'waymo']?.name ?? 'robotaxi'} · hold G to take it`, run: () => void this.board(t), d: td }
    }
    const pc = this.nearestParked()
    if (pc) return { label: `Break into the ${CARS[pc.model]?.name.replace('Tesla ', '') ?? FLEET[pc.model as 'waymo']?.name ?? 'car'} (hold G)`, run: () => toast('Hold G next to the car to break in.', 'info'), d: Math.max(0, Math.hypot(pc.x - me.x, pc.y - me.y) - pc.len / 2), hint: true }
    return null
  }

  private nearestMicro(): ParkedMicro | null {
    const me = this.host.me
    let best: ParkedMicro | null = null
    let bd = REACH
    for (const m of this.micro) {
      const d = Math.hypot(m.x - me.x, m.y - me.y)
      if (d < bd) {
        bd = d
        best = m
      }
    }
    return best
  }

  private nearestParked(): ParkedCar | null {
    const me = this.host.me
    let best: ParkedCar | null = null
    let bd = Infinity
    for (const c of this.parked) {
      if (c.own) continue
      const d = Math.hypot(c.x - me.x, c.y - me.y) - c.len / 2
      if (d < REACH && d < bd) {
        bd = d
        best = c
      }
    }
    return best
  }

  /** Holding G: break into the nearest stopped or parked car. Call every frame with whether G is held. */
  updateSteal(dt: number, held: boolean): void {
    if (!held || this.ride || !this.host.map.outdoor) {
      this.steal = 0
      this.stealTarget = null
      return
    }
    const me = this.host.me
    const target: Car | ParkedCar | null =
      this.stealTarget && Math.hypot(this.stealTarget.x - me.x, this.stealTarget.y - me.y) < this.stealTarget.len / 2 + REACH * 1.2
        ? this.stealTarget
        : (this.host.traffic.near(me.x, me.y, REACH, (c) => c.kind !== 'police' && c.v < 1.2 * TILE) ?? this.nearestParked())
    if (!target) {
      this.steal = 0
      return
    }
    if ('e' in target && target.v > 1.2 * TILE) {
      this.steal = 0
      return
    }
    if (target !== this.stealTarget) this.steal = 0
    this.stealTarget = target
    if ('e' in target) target.bumped = performance.now() + 600
    this.steal = Math.min(1, this.steal + dt / BREAK_IN_S)
    if (this.steal >= 1) {
      const t = target
      this.steal = 0
      this.stealTarget = null
      if ('e' in t) {
        this.host.traffic.remove(t)
        this.startCar(t.kind, t.x, t.y, t.heading ?? 0, false, true, t.rideVariant ?? 0, 100)
      } else {
        filterInPlace(this.parked, (c) => c !== t)
        this.startCar(t.model, t.x, t.y, t.h, false, true, t.rideVariant ?? 0, t.health)
      }
      this.host.crime('car_theft', me.x, me.y)
      toast('You’re in. Drive: WASD, Space for the handbrake, F to get out.', 'good')
    }
  }

  // ---------------------------------------------------------------- Lime and Bay Wheels

  private hopOn(m: ParkedMicro): void {
    filterInPlace(this.micro, (x) => x !== m)
    this.ride = { kind: 'micro', id: m.kind }
    this.host.me.ride = m.kind
    this.host.me.path = undefined
    void net.act('fare', { mode: m.kind === 'lime' ? 'scooter' : 'bike' })
  }

  /** Rides a Lime or bike that isn't parked here (a dock's bike, your own e-bike). */
  startMicro(id: 'lime' | 'lyft' | 'ebike'): void {
    if (this.ride || !this.host.map.outdoor) return
    this.ride = { kind: 'micro', id }
    this.host.me.ride = id === 'ebike' ? 'lyft' : id
    this.host.me.path = undefined
  }

  /** Speed while riding something with the walking controls, tiles per second (0: not riding one). */
  microSpeed(): number {
    const r = this.ride
    if (r?.kind !== 'micro') return 0
    return (r.id === 'lime' ? TRANSIT.scooter.speed : r.id === 'lyft' ? TRANSIT.bike.speed : TRANSIT.ebike.speed) * PACE
  }

  /** Ends a Lime/bike ride (parking it where you are) or a passenger ride. */
  endRide(silent = false): void {
    const r = this.ride
    const me = this.host.me
    if (r?.kind === 'micro') {
      if (r.id !== 'ebike' && this.host.map.outdoor) {
        // Parked on the sidewalk (never the road), and it stays exactly there.
        const spot = this.sidewalkNear(me.x, me.y) ?? { x: me.x, y: me.y }
        this.micro.push({ id: `m|left|${Math.random().toString(36).slice(2, 7)}`, kind: r.id, x: spot.x, y: spot.y, dir: me.dir, chunk: this.chunkOf(spot.x, spot.y), kept: true })
        const kept = this.micro.filter((m) => m.kept)
        if (kept.length > 12) filterInPlace(this.micro, (m) => m !== kept[0])
      }
      this.ride = null
      me.ride = null
      if (!silent) toast(r.id === 'ebike' ? 'E-bike locked.' : 'Parked. Lime and Bay Wheels are free here.', 'info')
      return
    }
    if (r?.kind === 'passenger') {
      r.car.carrying = false
      r.car.pullOver = false
      this.ride = null
      me.ride = null
      me.hidden = false
      me.ghost = false
    }
  }

  private chunkOf(x: number, y: number): number {
    return Math.floor(y / TILE / CHUNK) * 1000 + Math.floor(x / TILE / CHUNK)
  }

  // ---------------------------------------------------------------- riding inside

  private board(car: Car): void {
    const kind = car.kind
    toast(`You slip into the ${FLEET[kind as 'waymo']?.name ?? 'car'}. It drives on. F to get out.`, 'info')
    // Riding without paying: only a crime if a cop sees it.
    this.host.crime('board_car', car.x, car.y)
    if (!this.host.traffic.cars.includes(car)) return
    car.carrying = true
    car.pullOver = false
    this.ride = { kind: 'passenger', car, vehicle: kind, leaving: false }
    const me = this.host.me
    me.hidden = true
    me.ghost = true
    me.ride = kind
    me.path = undefined
  }

  private leavePassenger(): void {
    const r = this.ride
    if (r?.kind !== 'passenger') return
    r.leaving = true
    if (r.car.v < 1.5 * TILE) this.stepOff()
    else r.car.pullOver = true
  }

  /** Off the vehicle onto the kerb side (or anywhere free nearby). */
  private stepOff(): void {
    const r = this.ride
    if (r?.kind !== 'passenger') return
    const car = r.car
    const me = this.host.me
    const h = car.heading ?? 0
    // Dropped on the sidewalk, never in the roadway.
    const spot = this.kerbSpot(car.x, car.y) ?? this.freeBeside(car.x, car.y, h, car.wid / 2 + 14, car.len)
    this.endRide(true)
    if (spot) {
      me.x = spot[0]
      me.y = spot[1]
    }
  }

  /** Keeps a passenger with their vehicle; gets them off when it stops where they asked. */
  updatePassenger(): void {
    const r = this.ride
    if (r?.kind !== 'passenger') return
    const car = r.car
    const me = this.host.me
    if (!this.host.traffic.cars.includes(car)) {
      // It drove off the streets we know: let them out where it was.
      this.stepOff()
      return
    }
    me.x = car.x
    me.y = car.y
    me.heading = car.heading
    me.dir = car.dir
    me.moving = car.moving
    if (r.leaving && car.v < 0.6 * TILE) this.stepOff()
  }

  // ---------------------------------------------------------------- driving

  private enterParked(c: ParkedCar, own: boolean): void {
    filterInPlace(this.parked, (x) => x !== c)
    this.startCar(c.model, c.x, c.y, c.h, own, false, c.rideVariant ?? 0, own ? 100 - (this.host.player.car?.damage ?? 0) : c.health)
  }

  private startCar(model: string, x: number, y: number, h: number, own: boolean, stolen: boolean, variant: number, health: number): void {
    const [len, wid] = footprint(model)
    const top = (CARS[model]?.speed ?? 26) * TILE * PACE
    this.car = makeCar(x, y, h, len, wid, top)
    this.car.health = health
    unstick(this.car, this.host.map)
    this.ride = { kind: 'car', model, own, stolen, variant }
    const me = this.host.me
    me.ride = model
    me.rideVariant = variant
    me.path = undefined
    me.ghost = true
    me.pose = 'walk'
    this.syncMe()
  }

  /** Out of the car, onto the sidewalk by the driver's door. */
  exitCar(silent = false): boolean {
    const r = this.ride
    const b = this.car
    if (r?.kind !== 'car' || !b) return false
    const me = this.host.me
    const spot = this.kerbSpot(b.x, b.y) ?? this.freeBeside(b.x, b.y, b.h, b.wid / 2 + 14, b.len)
    if (!spot && !silent) {
      toast('No room to open the door here.', 'bad')
      return false
    }
    // The car stays where you left it.
    const left = this.makeParked(r.own ? `own|${this.host.player.id}` : `pc|left|${Math.random().toString(36).slice(2, 7)}`, r.model, b.x, b.y, b.h, r.own, this.chunkOf(b.x, b.y), r.variant)
    left.health = b.health
    this.parked.push(left)
    this.car = null
    this.ride = null
    me.ride = null
    me.ghost = false
    me.heading = undefined
    me.baseOff = undefined
    if (spot) {
      me.x = spot[0]
      me.y = spot[1]
    }
    if (r.own && this.host.map.outdoor) {
      const p = this.host.player
      if (p.car) p.car.parked = { map: this.host.map.id, x: Math.round(b.x), y: Math.round(b.y) }
      void net.act('car_park', { map: this.host.map.id, x: b.x, y: b.y })
    }
    return true
  }

  /** The nearest walkable sidewalk spot within a few tiles of (x, y), or null. */
  private kerbSpot(x: number, y: number): [number, number] | null {
    const city = this.host.regionHere()
    if (!city) return null
    const probe = { ...this.host.me, ghost: false, ride: null }
    const tx0 = Math.floor(x / TILE)
    const ty0 = Math.floor(y / TILE)
    let best: [number, number] | null = null
    let bd = Infinity
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const tx = tx0 + dx
        const ty = ty0 + dy
        if (city.ground.tileClass(tx, ty) !== TC.walk) continue
        const px = tx * TILE + TILE / 2
        const py = ty * TILE + TILE / 2 + 4
        const d = Math.hypot(px - x, py - y)
        if (d >= bd || blocked(this.host.map, probe, px, py)) continue
        bd = d
        best = [px, py]
      }
    return best
  }

  /** A walkable spot just beside a vehicle (driver's side first), or null. */
  private freeBeside(x: number, y: number, h: number, off: number, len: number): [number, number] | null {
    const c = Math.cos(h)
    const s = Math.sin(h)
    const probe = { ...this.host.me, ghost: false, ride: null }
    for (const along of [0, -len * 0.3, len * 0.3, -len * 0.6]) for (const side of [1, -1]) {
      const px = x + c * along + s * off * side
      const py = y + s * along - c * off * side
      if (!blocked(this.host.map, probe, px, py)) return [px, py]
    }
    return null
  }

  /** One fixed physics step of the player's car: controls, the grid, other cars, loose things, people. */
  fixed(dt: number, now: number): void {
    const b = this.car
    const r = this.ride
    if (!b || r?.kind !== 'car') return
    const inp = this.host.input
    const st = inp.state()
    const ctl = this.ctl
    ctl.throttle = st.dy < 0 ? 1 : st.dy > 0 ? -1 : 0
    ctl.steer = st.dx
    ctl.handbrake = inp.held('Space')
    if (b.health <= 0) {
      ctl.throttle = 0
      ctl.steer = 0
    }
    const map = this.host.map
    const hit = stepCar(b, ctl, dt, map, this.impact)
    let crash = hit.speed
    let hx = hit.x
    let hy = hit.y
    // Other cars: traffic doesn't budge much; it stops and complains.
    for (const t of this.host.traffic.cars) {
      if (t.fade < 0.5 || Math.abs(t.x - b.x) > 160 || Math.abs(t.y - b.y) > 160) continue
      const tb = OTHER
      tb.x = t.x
      tb.y = t.y
      tb.h = t.heading ?? 0
      tb.len = t.len
      tb.wid = t.wid
      tb.vx = Math.cos(tb.h) * t.v
      tb.vy = Math.sin(tb.h) * t.v
      const c = shove(b, tb, false)
      if (c > 0) {
        if (c > crash) {
          crash = c
          hx = (b.x + t.x) / 2
          hy = (b.y + t.y) / 2
        }
        b.spin += (Math.random() - 0.5) * (c / TILE) * 0.3
        t.v = 0
        t.bumped = now + 2500
        if (c > 3 * TILE && !t.bubble) say(t, '*collision detected*', now, 2)
      }
    }
    for (const p of this.parked) {
      if (Math.abs(p.x - b.x) > 160 || Math.abs(p.y - b.y) > 160) continue
      const pb = OTHER
      pb.x = p.x
      pb.y = p.y
      pb.h = p.h
      pb.len = p.len
      pb.wid = p.wid
      pb.vx = 0
      pb.vy = 0
      const c = shove(b, pb, false)
      if (c > 0) {
        if (c > crash) {
          crash = c
          hx = (b.x + p.x) / 2
          hy = (b.y + p.y) / 2
        }
        b.spin += (Math.random() - 0.5) * (c / TILE) * 0.3
        p.health = Math.max(0, p.health - c / TILE)
      }
    }
    for (const pb of this.host.policeBodies()) {
      if (Math.abs(pb.x - b.x) > 160 || Math.abs(pb.y - b.y) > 160) continue
      const c = shove(b, pb, true)
      if (c > crash) {
        crash = c
        hx = (b.x + pb.x) / 2
        hy = (b.y + pb.y) / 2
      }
    }
    // Trash cans fly.
    const sp = Math.hypot(b.vx, b.vy)
    const fx = Math.cos(b.h)
    const fy = Math.sin(b.h)
    const thump = pushLoose(this.loose, b.x + fx * b.len * 0.35, b.y + fy * b.len * 0.35, b.wid / 2, b.vx, b.vy, 3 * TILE)
    if (thump > 6 * TILE) {
      b.vx *= 0.92
      b.vy *= 0.92
      this.host.shake(2)
    }
    // People: they leap clear if they can; if not, they're knocked flat.
    for (const a of this.host.people()) {
      if (a.fallen && a.fallen > now) continue
      const rx = a.x - b.x
      const ry = a.y - b.y
      if (Math.abs(rx) > 6 * TILE || Math.abs(ry) > 6 * TILE) continue
      const along = rx * fx + ry * fy
      const side = -rx * fy + ry * fx
      const fwd = forwardSpeed(b)
      const ahead = fwd >= 0 ? along : -along
      if (Math.abs(side) < b.wid / 2 + 10 && Math.abs(along) < b.len / 2 + 6 && sp > 3 * TILE) {
        this.knockDown(a, b, now)
        continue
      }
      if (sp > 5 * TILE && ahead > 0 && ahead < b.len / 2 + (sp / TILE) * 9 && Math.abs(side) < b.wid / 2 + 22) this.leap(a, side >= 0 ? 1 : -1, fx, fy, now)
    }
    // Tyres squeal and leave marks when the car slides or brakes hard.
    const lat = -b.vx * Math.sin(b.h) + b.vy * Math.cos(b.h)
    if (Math.abs(lat) > 3 * TILE || (ctl.handbrake && sp > 5 * TILE) || (ctl.throttle < 0 && forwardSpeed(b) > 9 * TILE)) this.host.fx.skid(b.x, b.y, b.h, b.len, b.wid, now)
    // Crashes: sparks, bits of car, smoke, a crunch, a jolt that stops time for a beat; dents; a hard one hurts.
    this.crashCool -= dt
    if (crash > 4 * TILE && this.crashCool <= 0) {
      this.crashCool = 0.35
      const k = Math.min(1, crash / (22 * TILE))
      const dmg = (crash / TILE - 3) * 1.6
      b.health = Math.max(0, b.health - dmg)
      this.host.fx.crash(hx, hy, crash, BODY[r.model] ?? '#c8c8d0')
      this.host.shake(3 + 11 * k)
      if (crash > 7 * TILE) this.host.hitStop(50 + 110 * k)
      if (crash > 11 * TILE) this.host.hurt(Math.min(1, (crash / TILE - 9) / 18), 'crash', r.own)
      if (b.health <= 0) toast('The car is wrecked. F to get out.', 'bad')
    }
    this.syncMe()
  }

  private syncMe(): void {
    const b = this.car!
    const me = this.host.me
    me.x = b.x
    me.y = b.y
    me.heading = b.h
    me.dir = facingFor(b.h, me.dir)
    me.baseOff = baseFor(b.h, b.len)
    me.moving = Math.hypot(b.vx, b.vy) > 6
    me.walk = 0
  }

  private leap(a: Actor, side: number, fx: number, fy: number, now: number): void {
    const d = a.data as { leapUntil?: number } | undefined
    if (d?.leapUntil && d.leapUntil > now) return
    if (a.data) (a.data as Record<string, unknown>).leapUntil = now + 450
    // A quick sideways hop out of the lane.
    const map = this.host.map
    const lx = -fy * side
    const ly = fx * side
    for (let i = 0; i < 6; i++) {
      const nx = a.x + lx * 7
      const ny = a.y + ly * 7
      if (blocked(map, a, nx, ny)) break
      a.x = nx
      a.y = ny
    }
    a.path = undefined
    if (!a.bubble || a.bubble.until < now) say(a, hash01(hashStr(a.id), now | 0) < 0.5 ? 'Whoa!' : '!!', now, 1.2)
  }

  private knockDown(a: Actor, b: CarBody, now: number): void {
    a.fallen = now + 2400
    a.path = undefined
    a.moving = false
    const map = this.host.map
    const sp = Math.hypot(b.vx, b.vy) || 1
    // Tossed along the car's path, then back on their feet, angry.
    for (let i = 0; i < 8; i++) {
      const nx = a.x + (b.vx / sp) * 6
      const ny = a.y + (b.vy / sp) * 6
      if (blocked(map, a, nx, ny)) break
      a.x = nx
      a.y = ny
    }
    b.vx *= 0.8
    b.vy *= 0.8
    this.host.shake(3)
    const last = this.knocked.get(a.id) ?? 0
    setTimeout(() => say(a, ANGRY[Math.floor(hash01(hashStr(a.id), now | 0) * ANGRY.length)]!, performance.now(), 3), 2400)
    if (now - last > 10_000) {
      this.knocked.set(a.id, now)
      this.host.crime('mischief', a.x, a.y)
    }
  }

  // ---------------------------------------------------------------- walking among things

  /** The player on foot shoves loose things and can't walk through cars. */
  pushOnFoot(me: Actor, vx: number, vy: number): void {
    pushLoose(this.loose, me.x, me.y, HALF_W, vx, vy, 9 * TILE)
    // Parked cars are solid; traffic stops for you and never boxes you in.
    for (const p of this.parked) this.pushOut(me, p.x, p.y, p.h, p.len, p.wid)
  }

  /** Moves a walker out of a car's footprint (along the shorter way out, if that way is free). */
  private pushOut(me: Actor, x: number, y: number, h: number, len: number, wid: number): void {
    const rx = me.x - x
    const ry = me.y - y
    if (Math.abs(rx) > len || Math.abs(ry) > len) return
    const c = Math.cos(h)
    const s = Math.sin(h)
    const along = rx * c + ry * s
    const side = -rx * s + ry * c
    const hl = len / 2 + HALF_W
    const hw = wid / 2 + 5
    if (Math.abs(along) >= hl || Math.abs(side) >= hw) return
    const outA = hl - Math.abs(along)
    const outS = hw - Math.abs(side)
    let dx: number
    let dy: number
    if (outS < outA) {
      const k = Math.sign(side || 1) * outS
      dx = -s * k
      dy = c * k
    } else {
      const k = Math.sign(along || 1) * outA
      dx = c * k
      dy = s * k
    }
    if (!blocked(this.host.map, me, me.x + dx, me.y + dy)) {
      me.x += dx
      me.y += dy
    }
  }

  // ---------------------------------------------------------------- drawing

  /** Parked scooters and bikes, loose things and DART stop signs, for the renderer (reused objects). */
  extras(stops: readonly { x: number; y: number }[]): readonly Extra[] {
    const out = this.extrasList
    out.length = 0
    let n = 0
    const next = () => {
      let e = this.extraPool[n]
      if (!e) {
        e = { key: '', x: 0, y: 0, w: 0, h: 0, base: 0, paint: () => {} }
        this.extraPool.push(e)
      }
      n++
      e.alpha = undefined
      e.tipped = false
      out.push(e)
      return e
    }
    for (const m of this.micro) {
      const sp = parkedSprite(m.kind, m.dir)
      const e = next()
      e.key = sp.key
      e.w = sp.w
      e.h = sp.h
      e.x = m.x - sp.w / 2
      e.y = m.y - sp.h + 4
      e.base = m.y
      e.paint = sp.paint
    }
    for (const l of this.loose) {
      const k = objectKind(l.kind)
      if (!k) continue
      const e = next()
      e.key = `o|${l.kind}|0`
      e.w = k.size[0]
      e.h = k.size[1]
      e.x = l.x - k.size[0] / 2
      e.y = l.y - k.size[1] + 4
      e.base = l.y
      e.paint = paintObj(l.kind)
      e.tipped = l.tipped
    }
    const sign = objectKind('muni_stop_sign')
    if (sign)
      for (const s of stops) {
        const e = next()
        e.key = 'o|muni_stop_sign|0'
        e.w = sign.size[0]
        e.h = sign.size[1]
        e.x = s.x - sign.size[0] / 2
        e.y = s.y - sign.size[1] + 6
        e.base = s.y + 2
        e.paint = paintObj('muni_stop_sign')
      }
    return out
  }
}

const painters = new Map<string, (p: import('../engine/art/pix').Pix) => void>()
function paintObj(kind: string): (p: import('../engine/art/pix').Pix) => void {
  let f = painters.get(kind)
  if (!f) {
    const k = objectKind(kind)!
    f = (p) => k.paint(p, 0, 0)
    painters.set(kind, f)
  }
  return f
}

/** Body colours for debris. */
const BODY: Record<string, string> = { waymo: '#ecebe8', zoox: '#e6e2d8', cybercab: '#b9bcc4', police: '#1e1e24', model3: '#e8e8ec', modely: '#e8e8ec', cybertruck: '#b9bcc4', prius: '#c0c4ca' }

/** Scratch body for whatever the player's car is tested against. */
const OTHER = { x: 0, y: 0, h: 0, len: 0, wid: 0, vx: 0, vy: 0 }

const ANGRY = ['Hey! Watch it!', 'Are you kidding me?!', 'I’m calling the cops!', 'Learn to drive!', 'My oat latte!', 'Unbelievable.']

function filterInPlace<T>(a: T[], keep: (x: T) => boolean): void {
  let j = 0
  for (let i = 0; i < a.length; i++) if (keep(a[i]!)) a[j++] = a[i]!
  a.length = j
}
