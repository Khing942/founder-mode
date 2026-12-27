// The game on the page: loads maps, moves the player and everyone around them, finds what's in
// front of you to talk to or use, rides scooters, buses, Waymos and trains, drives cars, and draws it all.
// Movement runs on a fixed 120 Hz step (drawn in between steps); traffic, police, peers and the
// sidewalk's scooters live in ./traffic, ./police, ./peers and ./drive. Money and stats live on the
// server; this file asks for them through `net`.

import { menuOf } from '../worlds/sf/cuisines'
import { type Actor, blocked, facingOf, followPath, hillSpeed, makeActor, moveActor, say, tileOf } from '../engine/actors'
import { Input } from '../engine/input'
import { hash01, hashStr, money as formatMoney } from '../engine/math'
import { findPath } from '../engine/path'
import { type Extra, MAP_ZOOM, Renderer, ZOOM_MAX, ZOOM_MIN } from '../engine/render'
import { Cell, DIRS, type Dir, type Door, type GameMap, type NpcSpawn, type Placed, TILE, cellAt } from '../engine/types'
import { drizzle, fogLevel, isOpen, worldTime } from '../shared/clock'
import type { CrimeKind, CrimeView, FtaPush } from '../shared/fta'
import type { Company, Player, Target } from '../shared/model'
import type { ServerMsg } from '../shared/protocol'
import { buildCity, type Building, type City } from '../worlds/sf/city'
import { allStations, buildingById, districtIdByName, regionFor } from '../worlds/sf/regions'
import { CARS, itemDef, TRANSIT } from '../worlds/sf/items'
import { FLEET } from '../worlds/sf/art/fleet'
import { buildingDrawable, drawablesFor, entryOptions, getMap, type MapContext, streetExit, type UnitState } from '../worlds/sf/maps'
import type { NpcProfile } from '../worlds/sf/npcs'
import { objectKind } from '../worlds/sf/objects'
import { ambientLine, type Bias, crowdDistrict, crowdIn, npcFromKey, roomEmployer } from '../worlds/sf/people'
import { currentStep } from '../worlds/sf/story'
import { unitDirectory } from '../worlds/sf/units'
import { decorClick, decorMove, drawDecor, rotateDecor } from './decor'
import { Drive, type RideState } from './drive'
import { Fx } from './fx'
import { PACE } from './pace'
import { StreetLife } from './streetlife'
import { Transit } from './transit'
import { net } from './net'
import { Peers } from './peers'
import { onChase, Police } from './police'
import { Traffic } from './traffic'
import { getUi, introOn, setUi, toast, uiBusy } from './store'
import { drawPin, PIN_COLOR, type PinKind } from './ui/pins'
import { spotIndoors, spotOutdoors, trackSpot } from './where'
import { entryUi } from './ui/EntryPicker'
import { baseFor, facingFor, vehicleSprite } from './vehicle'
import { play } from './interact' // play:
import { perkSpeed } from './perks'

interface NpcData {
  spawn: NpcSpawn
  profile?: NpcProfile
  homeX: number
  homeY: number
  next: number
  talking?: boolean
}

export interface Interaction {
  label: string
  run: () => void
  /** A building door: opens only when the player presses E. */
  enter?: boolean
}

/** Labels that start with a verb read on after "Park and…" / "Get out and…". */
/** The generic meals a restaurant's own dishes replace on its menu (its drinks and snacks stay). */
const DINER_MEALS = new Set(['burrito', 'tacos', 'lunch_bowl', 'dinner', 'ramen', 'pizza_slice'])

const VERBS = new Set(['Talk', 'Interrupt', 'Wave', 'Enter', 'Knock', 'Take', 'Crack', 'Use', 'Sit', 'Nap', 'Lie', 'Buy', 'Look', 'Read', 'Play', 'Bang', 'Work', 'Hold', 'Make', 'Board', 'Call', 'Check', 'Place', 'Sell', 'Put', 'Join', 'Help', 'Open', 'Pick', 'Cold', 'Ride', 'Hop', 'Drive', 'Break'])

const BUILDING_WORK = new Set(['cafe', 'coworking', 'hacker_house', 'office', 'startup_loft', 'library', 'bookstore', 'accelerator'])
/** The fixed simulation step, seconds. */
const STEP = 1 / 120
/** Walking and sprinting, tiles a second. */
const WALK = TRANSIT.walk.speed * PACE
const SPRINT = TRANSIT.walk.run * PACE

/** What a stranger is doing, for the start of a conversation with them. */
const ACTIVITY_LINE: Record<string, string> = {
  jog: 'You are out for a run.',
  dog: 'You are walking your dog.',
  bike: 'You are cycling and stopped at the side of the road.',
  perform: 'You are busking, playing guitar for tips on the street.',
  watch: 'You stopped to listen to a street musician.',
  tourist: 'You are a tourist taking photos of the sights.',
  laptop: 'You are working on your laptop at a table outside a café.',
  queue: 'You are in line at a food truck at Off the Grid.',
  picnic: 'You are having a picnic in the park.',
}

export class Game {
  readonly renderer: Renderer
  readonly input: Input
  me!: Actor
  player!: Player
  company: Company | null = null
  map!: GameMap
  private npcs = new Map<string, Actor>()
  /** Other players nearby, interpolated from the server's batches. */
  readonly peers = new Peers()
  readonly units = new Map<string, UnitState>()
  private chunks = new Set<string>()
  private objAt = new Map<number, Placed>()
  private last = performance.now()
  private lastSent = 0
  private lastSentKey = ''
  private lastDoor = -1
  private running = false
  /** A Waymo hailed from the phone driving you somewhere. */
  private hail: { path: [number, number][]; i: number; then: () => void } | null = null
  private sitting: Placed | null = null
  private workTimer: ReturnType<typeof setInterval> | null = null
  private swimSince = 0
  target: { x: number; y: number; label: string; story?: boolean } | null = null
  private stepTick = 0
  private crowdTick = 0
  private ambientTick = 0
  /** Robotaxis, DART buses and cable cars driving past. */
  traffic!: Traffic
  /** Scooters, bikes and cars: riding, driving, stealing, and the loose things on the sidewalk. */
  drive!: Drive
  /** DPD when they're after you. */
  police!: Police
  /** Sparks, smoke and skid marks. */
  readonly fx = new Fx()
  /** DART, Metro, cable cars and ferries: on their lines, and rideable. */
  transit!: Transit
  life!: StreetLife
  private extraList: Extra[] = []
  private othersList: { x: number; y: number; heading?: number; h?: number; len: number; wid: number }[] = []
  /** Seconds left of a hit-stop (a big crash freezes the action for a beat). */
  private freeze = 0
  // The fixed step: leftover time, and where the player was before the last step (for drawing in between).
  private acc = 0
  private prevX = 0
  private prevY = 0
  /** Smoothed velocity of what the camera follows, px/s, and the camera's lookahead. */
  private vel = { x: 0, y: 0 }
  private look = { x: 0, y: 0 }
  private camFrom = { x: 0, y: 0 }
  private shakeAmt = 0
  /** Knocked back by a car: velocity px/s. */
  private fling = { x: 0, y: 0 }
  /** The last spot outdoors (tiles), for worldPos() while inside. */
  private lastOutdoor: { x: number; y: number; map?: string } | null = null
  private actorList: Actor[] = []
  private stops: { x: number; y: number }[] = []
  private stopsAt = 0
  private fpsLog = { frames: 0, since: 0, worst: 0, ms: 0, fps: 0 }

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas)
    this.input = new Input()
    this.renderer.vehicleSprite = (a) => vehicleSprite(a, performance.now())
    this.renderer.hidden = (d) => this.map?.outdoor === true && this.drive?.hides(d.key) === true
    this.renderer.overlay = (ctx, sx, sy, z) => this.overlay(ctx, sx, sy, z)
    this.renderer.underlay = (ctx, sx, sy, z) => this.fx.drawUnder(ctx, sx, sy, z)
    const tapAt = (x: number, y: number) => {
      const [mx, my] = this.renderer.screenToMap(x, y)
      if (decorClick(this, mx, my)) return
      if (play.click(mx, my)) return // play: an employee in the street opens their Slack
      this.clickTo(Math.floor(mx / TILE), Math.floor(my / TILE))
    }
    // ui: a finger walks on release, and only after a short one-finger tap (a pinch or a drag never walks).
    let tap: { id: number; x: number; y: number; t: number; multi: boolean } | null = null
    canvas.addEventListener('pointerdown', (e) => {
      if (uiBusy()) return
      if (e.pointerType === 'touch') {
        if (tap) tap.multi = true
        else tap = { id: e.pointerId, x: e.offsetX, y: e.offsetY, t: performance.now(), multi: false }
        return
      }
      tapAt(e.offsetX, e.offsetY)
    })
    canvas.addEventListener('pointerup', (e) => {
      const t = tap
      if (!t || e.pointerId !== t.id) return
      tap = null
      if (!t.multi && !uiBusy() && Math.hypot(e.offsetX - t.x, e.offsetY - t.y) < 14 && performance.now() - t.t < 500) tapAt(e.offsetX, e.offsetY)
    })
    canvas.addEventListener('pointercancel', () => (tap = null))
    canvas.addEventListener('pointermove', (e) => {
      if (!getUi().decor) return
      const [mx, my] = this.renderer.screenToMap(e.offsetX, e.offsetY)
      decorMove(mx, my)
    })
    window.addEventListener('resize', () => this.renderer.resize())
    this.bindZoom(canvas)
    net.on((m) => this.onMessage(m))
    play.attach(this) // play:
  }

  get ctx(): MapContext {
    return { unit: (id) => this.units.get(id), day: worldTime(net.now()).day }
  }

  get bias(): Bias {
    return { owner: this.player.companyId ?? this.player.id, industries: this.company?.thesis.industries ?? [] }
  }

  /** What the player is riding or driving (null on foot). */
  get rideState(): RideState {
    return this.drive?.ride ?? null
  }

  start(p: Player, c: Company | null): void {
    this.player = p
    this.company = c
    this.me = makeActor(p.id, p.name, p.look, p.pos.x, p.pos.y)
    this.me.swims = true
    this.me.tag = p.name
    this.me.tagColor = '#ffe9a8'
    this.me.player = true
    this.traffic = new Traffic(p.look)
    this.traffic.onHit = (_car, speed, dx, dy) => this.hitByCar(speed, dx, dy)
    this.drive = new Drive(this, p.look)
    const game = this
    this.police = new Police(
      {
        me: this.me,
        get map() {
          return game.map
        },
        graph: () => this.traffic.graph,
        speed: () => Math.hypot(this.vel.x, this.vel.y),
        view: () => this.view(),
        arrested: () => this.endAllRides(),
      },
      p.look,
    )
    onChase((c) => setUi({ chase: c.level ? c : null }))
    this.transit = new Transit(
      {
        me: this.me,
        get map() {
          return game.map
        },
        regionHere: () => this.regionHere(),
        others: () => this.othersList,
        clearTraffic: (x, y) => {
          const c = this.traffic.near(x, y, 3 * TILE)
          if (c && !c.carrying) c.leaving = true
        },
        graph: () => this.traffic.graph,
        people: () => this.people(),
        view: () => this.view(),
      },
      p.look,
    )
    this.life = new StreetLife({
      me: this.me,
      get map() {
        return game.map
      },
      regionHere: () => this.regionHere(),
      graph: () => this.traffic.graph,
      cars: function* () {
        yield* game.traffic.cars
        yield* game.transit.vehicles
      },
      hour: () => worldTime(net.now()).hour,
      view: () => this.view(),
      busy: (a) => !!(a.data as unknown as NpcData | undefined)?.talking,
    })
    this.traffic.signal = (j, head) => this.life.green(j, head)
    this.renderer.resize()
    this.enter(p.pos.map, p.pos.x, p.pos.y)
    if (!this.running) {
      this.running = true
      requestAnimationFrame(this.frame)
    }
  }

  stop(): void {
    this.running = false
    this.stopWork()
    this.police?.clear()
  }

  // ---------------------------------------------------------------- server messages

  private onMessage(m: ServerMsg): void {
    if (!this.player) return
    switch (m.t) {
      case 'me': {
        const lookChanged = JSON.stringify(m.me.look) !== JSON.stringify(this.player.look) || m.me.wearing.join() !== this.player.wearing.join()
        this.player = m.me
        if (lookChanged) this.me.look = wornLook(m.me)
        break
      }
      case 'co':
        this.company = m.company
        break
      case 'peer':
        this.peers.card(m)
        break
      case 'pv':
        this.peers.ingest(m, this.map?.id ?? '')
        break
      case 'chat': {
        // Over the speaker's head whatever the channel, if they're on screen; longer lines stay longer.
        const a = m.from === this.player.id ? this.me : this.peers.actors.get(m.from)
        if (a) say(a, m.text, performance.now(), Math.min(10, 4 + m.text.length / 12))
        break
      }
      case 'unit':
        this.units.set(m.unit.id, m.unit)
        if (this.map && (this.map.id === m.unit.id || this.map.id.startsWith(`b:${m.unit.id.split(':')[1]}:`))) this.reload()
        break
      case 'warp':
        // A ride you paid for is news; an arrest or an ambulance is bad news.
        // ui: landing is good news.
        toast(m.why, /arrest|ambulance|DPD|jail|custody|warrant|kicked|caught|hospital/i.test(m.why) ? 'bad' : /^welcome/i.test(m.why) ? 'good' : 'info')
        this.endAllRides()
        this.enter(m.map, m.x, m.y)
        break
      case 'fta': {
        const f = m.m as FtaPush
        if (f.k === 'crime') this.police.apply(f.crime)
        else if (f.k === 'state') this.police.apply(f.s.crime)
        break
      }
    }
  }

  // ---------------------------------------------------------------- maps

  private reload(): void {
    const x = this.me.x
    const y = this.me.y
    this.enter(this.map.id, x, y, true)
  }

  enter(id: string, x?: number, y?: number, keepNpcs = false): void {
    const map = getMap(id, this.ctx)
    if (!map) {
      toast(`Can't go there (${id}).`, 'bad')
      return
    }
    this.stopWork()
    this.sitting = null
    this.me.pose = 'walk'
    if (this.hail) {
      // Arriving somewhere else ends the ride.
      this.hail = null
      this.me.ride = null
      this.me.ghost = false
      this.me.moving = false
      setUi({ ride: null })
    }
    const changed = this.map?.id !== map.id
    if (changed && this.map) {
      if (this.drive.ride || this.transit.ride) this.endAllRides()
      this.drive.leaveMap()
      this.fx.clear()
      this.peers.clear()
      if (map.outdoor && this.map.outdoor) this.police.clear()
    }
    this.map = map
    this.renderer.setMap(map, drawablesFor(map))
    this.applyZoom()
    entryUi.close()
    entryUi.setExit(map.outdoor ? null : this.exitButton(map))
    if (x === undefined || y === undefined) {
      x = map.spawn.x * TILE + TILE / 2
      y = map.spawn.y * TILE + TILE / 2 + 4
    }
    this.me.x = x
    this.me.y = y
    this.prevX = x
    this.prevY = y
    this.me.path = undefined
    this.me.fallen = undefined
    this.fling.x = this.fling.y = 0
    this.lastDoor = this.tileIndex(this.me)
    if (!keepNpcs) {
      this.npcs.clear()
      this.chunks.clear()
    }
    this.objAt.clear()
    for (const o of map.objects) {
      const k = objectKind(o.kind)
      if (!k) continue
      const wall = !!o.data?.wall || !!k.tags?.includes('wall')
      for (let yy = o.y; yy < o.y + (wall ? 1 : k.foot[1]); yy++) for (let xx = o.x; xx < o.x + k.foot[0]; xx++) this.objAt.set(yy * map.w + xx, o)
    }
    if (!map.outdoor && !keepNpcs) for (const s of map.npcs ?? []) this.spawnNpc(s)
    if (map.outdoor) this.updateCrowd(true)
    // Units' furniture: ask for the building's units once.
    const b = this.buildingHere()
    if (b && !keepNpcs) {
      void net.act('units', { building: b.id }).then((r) => {
        if (!r.ok || !Array.isArray(r.data)) return
        let changed = false
        for (const u of r.data as UnitState[]) {
          if (JSON.stringify(this.units.get(u.id) ?? { id: u.id, furniture: [] }) !== JSON.stringify(u)) changed = true
          this.units.set(u.id, u)
        }
        if (changed && this.map.id === map.id) this.reload()
      })
    }
    this.look.x = this.look.y = 0
    this.vel.x = this.vel.y = 0
    this.renderer.follow(this.me.x, this.me.y, -1)
    const district = map.outdoor ? this.regionHere()?.districtAt(this.me.x / TILE, this.me.y / TILE)?.name ?? this.map.name : map.area ?? map.name
    setUi({ area: district })
    this.sendPos(true)
    if (map.data?.event && !keepNpcs) {
      toast(`${map.data.event} is happening here right now.`, 'good')
      void net.act('event', { id: String(map.data.event) })
    }
  }

  buildingHere(): Building | undefined {
    const id = this.map?.id ?? ''
    if (id.startsWith('b:') || id.startsWith('u:') || id.startsWith('s:')) return buildingById(id.split(':')[1]!)
    return undefined
  }

  /** The outdoor region the player is in (or whose building they're inside). */
  regionHere() {
    return regionFor(this.map?.outdoor ? this.map.id : (this.map?.world?.map ?? 'sf'))
  }

  // ui: the people on this map, for place cards that start a conversation.
  npcsHere(): Actor[] {
    return [...this.npcs.values()]
  }

  /** Other players on this map (play: witnesses to a break-in). */
  peersHere(): Actor[] {
    return [...this.peers.actors.values()]
  }

  private tileIndex(a: Actor): number {
    const [tx, ty] = tileOf(a)
    return ty * this.map.w + tx
  }

  // ---------------------------------------------------------------- people

  private spawnNpc(s: NpcSpawn): void {
    if (this.npcs.has(s.key)) return
    const look = this.profileOf(s).look
    const a = makeActor(s.key, '', look, s.x * TILE + TILE / 2, s.y * TILE + TILE / 2 + 4)
    a.dir = (s.dir ?? 0) as Dir
    a.speed = (s.activity === 'jog' ? 5.6 : 2.2 + hash01(hashStr(s.key)) * 1.2) * PACE
    if (s.activity === 'sit' || s.activity === 'chat') a.pose = s.activity === 'sit' || (!this.map.outdoor && s.still) ? 'sit' : 'walk'
    if (s.still && !this.map.outdoor && s.activity !== 'sit') a.pose = 'walk'
    const data: NpcData = { spawn: s, homeX: s.x, homeY: s.y, next: performance.now() + 1000 + hash01(hashStr(s.key), 1) * 5000 }
    a.data = data as unknown as Record<string, unknown>
    if (s.activity === 'dog') a.tag = undefined
    this.npcs.set(s.key, a)
  }

  profileOf(s: NpcSpawn): NpcProfile {
    const pp = play.profile(s.key) // play: people from LinkedIn, X, runs, knocks and events
    if (pp) return pp
    const a = this.npcs.get(s.key)
    const d = a?.data as NpcData | undefined
    if (d?.profile) return d.profile
    const b = this.buildingHere()
    const unit = this.map?.id.startsWith('s:') ? unitDirectory().get(this.map.id) : undefined
    const role = s.role ?? 'customer'
    const work = roomEmployer(role, b, unit)
    const district = s.key.startsWith('c|') ? crowdDistrict(this.regionHere()!, s.key) : b ? districtIdByName(b.district) : undefined
    const scouted = s.key.startsWith('x|') ? this.player.scouting.find((x) => x.key === s.key) : undefined
    const prof = npcFromKey(s.key, this.bias, {
      role: s.role ?? 'customer',
      district,
      employer: work.employer,
      employerIndustry: work.employerIndustry,
      scouted: scouted ? { key: scouted.key, title: scouted.desc.split('|')[0]!, industry: scouted.desc.split('|')[1]!, map: scouted.map, x: scouted.x, y: scouted.y } : undefined,
    })
    if (d) d.profile = prof
    return prof
  }

  /** Strangers on the streets in view (and a chunk beyond), by 16-tile chunk. */
  private updateCrowd(force = false): void {
    const t = worldTime(net.now())
    const v = this.view()
    // Zoomed far out the map shows no people: keep the crowd to about a street view's worth.
    const k = Math.min(1, this.renderer.cssZoom / MAP_ZOOM)
    const hw = (v.w / 2) * k
    const hh = (v.h / 2) * k
    const mx = v.x + v.w / 2
    const my = v.y + v.h / 2
    const span = 16 * TILE
    const cx0 = Math.floor((mx - hw) / span) - 1
    const cx1 = Math.floor((mx + hw) / span) + 1
    const cy0 = Math.floor((my - hh) / span) - 1
    const cy1 = Math.floor((my + hh) / span) + 1
    const want = new Set<string>()
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) want.add(`${cx},${cy},${t.day}`)
    if (!force) {
      let all = true
      for (const key of want)
        if (!this.chunks.has(key)) {
          all = false
          break
        }
      if (all && this.chunks.size === want.size) return
    }
    for (const key of this.chunks)
      if (!want.has(key)) {
        this.chunks.delete(key)
        const [kx, ky] = key.split(',')
        for (const [id, a] of this.npcs) if (id.startsWith('c|') && id.split('|')[3] === kx && id.split('|')[4] === ky && !(a.data as unknown as NpcData).talking) this.npcs.delete(id)
      }
    const city = this.regionHere()!
    for (const key of want) {
      if (this.chunks.has(key)) continue
      this.chunks.add(key)
      const [kx, ky] = key.split(',').map(Number) as [number, number]
      for (const s of crowdIn(city, this.bias, t.day, kx, ky)) this.spawnNpc(s)
    }
    // People the player asked the city to find, standing where they were said to be.
    for (const sc of this.player.scouting)
      if (sc.map === this.map.id && sc.until >= t.day) this.spawnNpc({ key: sc.key, x: Math.floor(sc.x / TILE), y: Math.floor(sc.y / TILE), role: 'executive', still: true, dir: 0 })
  }

  private thinkNpc(a: Actor, dt: number, now: number): void {
    const d = a.data as unknown as NpcData
    if (d.talking || (a.fallen && a.fallen > now)) {
      a.moving = false
      return
    }
    if (followPath(this.map, a, dt)) return
    a.moving = false
    if (now < d.next) return
    d.next = now + 2500 + hash01(hashStr(a.id), now | 0) * 6000
    const s = d.spawn
    if (s.partner) {
      if (hash01(hashStr(a.id), now / 7000) < 0.25) say(a, hash01(hashStr(a.id), now) < 0.5 ? overheard(a.id, now) : '…', now, 3)
      return
    }
    if (s.still || !s.range) return
    const r = s.range
    for (let tries = 0; tries < 4; tries++) {
      const tx = d.homeX + Math.round((hash01(hashStr(a.id), now + tries) - 0.5) * 2 * r)
      const ty = d.homeY + Math.round((hash01(hashStr(a.id), now - tries) - 0.5) * 2 * r)
      if (cellAt(this.map, tx, ty) !== Cell.Open) continue
      const [ax, ay] = tileOf(a)
      const path = findPath(this.map, ax, ay, tx, ty, { maxNodes: 250 })
      if (path?.length) {
        a.path = path
        break
      }
    }
  }

  // ---------------------------------------------------------------- the frame

  private frame = (t: number) => {
    if (!this.running) return
    const dt = Math.min(0.1, (t - this.last) / 1000)
    this.last = t
    try {
      const t0 = performance.now()
      this.update(dt, t)
      this.draw(t, dt)
      this.measure(t, performance.now() - t0)
    } catch (e) {
      console.error(e)
    }
    requestAnimationFrame(this.frame)
  }

  /** Frame time and rate over the last second (window.pixelworld.game.perf()). */
  private measure(now: number, ms: number): void {
    const f = this.fpsLog
    f.frames++
    f.ms += ms
    f.worst = Math.max(f.worst, ms)
    if (now - f.since >= 1000) {
      f.fps = (f.frames * 1000) / (now - f.since)
      this.perfLast = { fps: Math.round(f.fps), avgMs: +(f.ms / f.frames).toFixed(2), worstMs: +f.worst.toFixed(2), npcs: this.npcs.size, cars: this.traffic.cars.length, peers: this.peers.actors.size, graphMs: +this.traffic.buildMs.toFixed(2) }
      f.frames = 0
      f.ms = 0
      f.worst = 0
      f.since = now
    }
  }
  private perfLast = { fps: 0, avgMs: 0, worstMs: 0, npcs: 0, cars: 0, peers: 0, graphMs: 0 }
  perf(): typeof this.perfLast {
    return this.perfLast
  }

  private update(dt: number, now: number): void {
    const busy = uiBusy()
    this.input.enabled = !busy
    const me = this.me
    // A hit-stop: everything holds still for a beat (the camera still shakes).
    if (this.freeze > 0) {
      this.freeze -= dt
      this.shakeAmt = Math.max(0, this.shakeAmt - dt * 6)
      return
    }
    this.fx.update(dt)
    // Movement: fixed steps, so speed and collisions don't depend on the frame rate.
    this.acc = Math.min(this.acc + dt, 0.1)
    while (this.acc >= STEP) {
      this.prevX = me.x
      this.prevY = me.y
      this.fixedStep(STEP, now, busy)
      this.acc -= STEP
    }
    this.life.update(dt, now)
    for (const a of this.npcs.values()) if (!this.life.think(a, (a.data as unknown as NpcData).spawn, dt, now)) this.thinkNpc(a, dt, now)
    this.updateTraffic(dt, now)
    this.drive.updatePassenger()
    this.peers.update(dt, now)
    this.police.update(dt, now)
    if (this.map.outdoor) {
      this.drive.update(dt, now, this.view())
      if (now - this.stopsAt > 400) {
        this.stopsAt = now
        const v = this.view()
        this.transit.signsNear(v.x + v.w / 2, v.y + v.h / 2, Math.max(v.w, v.h) * 0.75, this.stops)
      }
    } else this.stops.length = 0
    this.transit.update(dt, now)
    this.drive.updateSteal(dt, !busy && this.input.held('KeyG'))
    // The camera's view of where things are heading.
    const vk = 1 - Math.exp(-dt * 6)
    const fx = dt > 0 ? (me.x - this.camFrom.x) / dt : 0
    const fy = dt > 0 ? (me.y - this.camFrom.y) / dt : 0
    if (Math.hypot(fx, fy) < 60 * TILE) {
      this.vel.x += (fx - this.vel.x) * vk
      this.vel.y += (fy - this.vel.y) * vk
    }
    this.camFrom.x = me.x
    this.camFrom.y = me.y
    // F is the UI's (keys.ts calls interact()); Space is the handbrake while driving.
    if (!busy && this.input.took('Enter')) this.interact()
    if (!busy && this.input.took('Space') && !this.drive.ride) this.interact()
    if (!busy && this.input.took('KeyP', 'Tab')) setUi({ phone: 'home' })
    if (!busy && this.input.took('KeyM')) setUi({ phone: 'map' })
    if (!busy && this.input.took('KeyT')) setUi({ chatOpen: true })
    if (!busy && this.input.took('KeyV')) void this.toggleOwnVehicle()
    if (!busy && getUi().decor && this.input.took('KeyR')) rotateDecor()
    if (this.input.took('Equal', 'NumpadAdd')) this.zoom(-3)
    if (this.input.took('Minus', 'NumpadSubtract')) this.zoom(3)
    play.update(dt, now) // play:
    this.sendPos(false)
    if (now - this.stepTick > 400) {
      this.stepTick = now
      this.refreshHud()
      this.measureHud()
    }
    if (this.map.outdoor && now - this.crowdTick > 500) {
      this.crowdTick = now
      this.updateCrowd()
      this.lastOutdoor = { x: me.x / TILE, y: me.y / TILE, map: this.map.id } // ui: which outdoor map
    }
    if (this.map.outdoor && now - this.ambientTick > 900) {
      this.ambientTick = now
      // Strangers you brush past say something.
      for (const a of this.npcs.values())
        if (!a.hidden && Math.hypot(a.x - me.x, a.y - me.y) < 24 && !a.bubble && hash01(hashStr(a.id), now) < 0.2) say(a, overheard(a.id, now), now, 3)
    }
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 18)
  }

  /** One fixed step of the player: walking, riding, driving, or being knocked back. */
  private fixedStep(dt: number, now: number, busy: boolean): void {
    const me = this.me
    const ride = this.drive.ride
    if (this.hail) this.stepHail(dt)
    else if (this.transit.ride) return this.transit.stepRide(dt)
    else if (ride?.kind === 'car') this.drive.fixed(dt, now)
    else if (ride?.kind === 'passenger') return
    else if (this.fling.x || this.fling.y) {
      // Sent flying by a car.
      moveActor(this.map, me, this.fling.x * dt, this.fling.y * dt)
      const f = Math.exp(-6 * dt)
      this.fling.x *= f
      this.fling.y *= f
      if (Math.hypot(this.fling.x, this.fling.y) < 20) this.fling.x = this.fling.y = 0
      me.moving = false
    } else if (me.fallen && me.fallen > now) me.moving = false
    else if (!busy) this.movePlayer(dt)
    else me.moving = false
    if (ride?.kind !== 'car' && !this.hail) this.checkDoor(dt, busy)
  }

  /** The visible part of the map, px. */
  view(): { x: number; y: number; w: number; h: number } {
    const r = this.renderer
    return { x: r.cam.x, y: r.cam.y, w: r.viewW, h: r.viewH }
  }

  /** Zoom in CSS pixels per art pixel, kept apart for the outdoors and indoors. */
  private outdoorZoom = 0.55
  private indoorZoom = 1

  /** Zooms out (d > 0) or in (d < 0); 3 is one press of + or -. */
  zoom(d: number): void {
    const f = Math.pow(1.18, -d / 3)
    if (this.map?.outdoor) this.outdoorZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.outdoorZoom * f))
    else this.indoorZoom = Math.max(0.6, Math.min(1.6, this.indoorZoom * f))
    this.applyZoom()
  }

  private applyZoom(): void {
    if (this.map?.outdoor) this.renderer.setZoom(this.outdoorZoom)
    else this.renderer.setZoom(this.indoorZoom, 0.6, 1.6)
    this.renderer.resize()
  }

  /** Mouse wheel and two-finger pinch. */
  private bindZoom(canvas: HTMLCanvasElement): void {
    canvas.addEventListener(
      'wheel',
      (e) => {
        if (uiBusy()) return
        e.preventDefault()
        this.zoom(Math.max(-3, Math.min(3, e.deltaY / 40)))
      },
      { passive: false },
    )
    const touches = new Map<number, { x: number; y: number }>()
    let pinch = 0
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!touches.has(e.pointerId)) return
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touches.size !== 2) return
      const [a, b] = [...touches.values()]
      const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y)
      if (pinch) this.zoom(-Math.log(dist / pinch) / Math.log(1.18) * 3)
      pinch = dist
    })
    const up = (e: PointerEvent) => {
      touches.delete(e.pointerId)
      if (touches.size < 2) pinch = 0
    }
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
  }

  private movePlayer(dt: number): void {
    const inp = this.input.state()
    const me = this.me
    if (this.sitting && (inp.dx || inp.dy)) this.standUp()
    if (this.sitting) return
    if (entryUi.get().picker) {
      me.moving = false
      return
    }
    // Walking and sprinting are scaled by PACE (one tile is 8 m); scooters and bikes are faster.
    const micro = this.drive.microSpeed()
    const sprinting = !micro && inp.run && me.pose !== 'swim' && (inp.dx !== 0 || inp.dy !== 0)
    let speed = micro || (sprinting ? SPRINT : WALK)
    if (me.pose === 'swim') speed = 2.4 * PACE
    // Slower climbing a hill, faster coming down, along the way you're heading (or to the next step of a walk).
    const next = me.path?.[0]
    const [hx, hy] = inp.dx || inp.dy ? [inp.dx, inp.dy] : next ? [next[0] * TILE + TILE / 2 - me.x, next[1] * TILE + TILE / 2 + 4 - me.y] : [0, 0]
    if (me.pose !== 'swim') speed *= hillSpeed(this.map, me.x, me.y, hx, hy, !!micro)
    speed *= play.speedMul() // play: carrying furniture
    if (!micro && me.pose !== 'swim') speed *= perkSpeed() // the money game's shoes and trainer
    // The touch stick is analog: a small push walks slower, a full push walks at normal speed.
    if (inp.amount !== undefined) speed *= Math.max(0.55, Math.min(1, inp.amount))
    let vx = 0
    let vy = 0
    if (inp.dx || inp.dy) {
      me.path = undefined
      const len = Math.hypot(inp.dx, inp.dy)
      const step = speed * TILE * dt
      vx = (inp.dx / len) * speed * TILE
      vy = (inp.dy / len) * speed * TILE
      me.dir = facingOf(inp.dx, inp.dy, me.dir)
      me.moving = moveActor(this.map, me, (inp.dx / len) * step, (inp.dy / len) * step)
      if (this.workTimer) this.stopWork()
    } else if (me.path?.length) {
      me.speed = speed
      const x0 = me.x
      const y0 = me.y
      followPath(this.map, me, dt)
      vx = (me.x - x0) / dt
      vy = (me.y - y0) / dt
    } else me.moving = false
    if (me.moving || vx || vy) {
      this.drive.pushOnFoot(me, vx, vy)
      this.life.pushOnFoot(me)
    }
    if (me.moving && !micro) this.shove(vx, vy)
    if (me.pose === 'swim') {
      if (!this.swimSince) {
        this.swimSince = performance.now()
        toast('Brr. The bay is cold. A long swim counts as a workout.', 'info')
      } else if (performance.now() - this.swimSince > 20_000) {
        this.swimSince = performance.now()
        void net.act('exercise', { kind: 'swim' })
      }
    } else this.swimSince = 0
  }

  /** Walking into people nudges them aside. */
  private shove(vx: number, vy: number): void {
    const me = this.me
    for (const a of this.npcs.values()) {
      const dx = a.x - me.x
      const dy = a.y - me.y
      if (a.hidden || Math.abs(dx) > 18 || Math.abs(dy) > 12) continue
      const d = Math.hypot(dx, dy * 1.5) || 1
      if (d >= 16) continue
      const push = (16 - d) * 0.6
      const nx = dx / d
      const ny = dy / d
      const was = a.moving
      moveActor(this.map, a, nx * push + vx * 0.002, ny * push + vy * 0.002)
      a.moving = was
      if (!a.bubble && hash01(hashStr(a.id), performance.now() | 0) < 0.02) say(a, 'Excuse you.', performance.now(), 2)
    }
  }

  private clickTo(tx: number, ty: number): void {
    if (this.hail || this.sitting || this.drive.ride?.kind === 'car' || this.drive.ride?.kind === 'passenger') return
    // Clicking someone or something nearby uses it.
    const near = Math.hypot(tx * TILE + 16 - this.me.x, ty * TILE + 16 - this.me.y) < TILE * 1.8
    if (near) {
      const it = this.interactionAt(tx, ty)
      if (it && !it.enter) {
        it.run()
        return
      }
    }
    const [sx, sy] = tileOf(this.me)
    const path = findPath(this.map, sx, sy, tx, ty, { maxNodes: 6000, swim: true })
    if (path) this.me.path = smoothPath(this.map, this.me, path)
  }

  /**
   * Doors. Indoors, walking onto the way out leaves. Outdoors a building opens only when the player
   * presses E at its door: walking into it, or clicking it, never enters on its own.
   */
  private checkDoor(_dt: number, _busy: boolean): void {
    const [tx, ty] = tileOf(this.me)
    if (!this.map.outdoor) {
      const idx = ty * this.map.w + tx
      if (idx === this.lastDoor) return
      this.lastDoor = idx
      const door = doorAt(this.map, tx, ty)
      if (!door || door.kind === 'knock' || door.data?.manual) return
      this.useDoor(door)
    }
  }
  /** E at a door outside: enter the building you stand in or face. Returns true when it entered. */
  enterDoor(): boolean {
    if (!this.map.outdoor || this.drive.ride || entryUi.get().picker) return false
    const usable = (d: Door | undefined) => !!d && d.kind !== 'knock' && !d.data?.manual
    const [tx, ty] = tileOf(this.me)
    const [fx, fy] = this.facing()
    const door = doorAt(this.map, tx, ty) ?? doorAt(this.map, fx, fy)
    if (!usable(door)) return false
    this.useDoor(door!)
    return true
  }

  /** Steps back out onto the sidewalk in front of a building's door. */
  private stepOut(b: Building | undefined): void {
    if (!b?.door || !this.map.outdoor) return
    const out = streetExit(b)
    this.me.x = out.x * TILE + TILE / 2
    this.me.y = out.y * TILE + TILE / 2 + 4
    this.lastDoor = this.tileIndex(this.me)
  }

  /** Indoors: the always-visible way back to the street. */
  private exitButton(map: GameMap): { label: string; run: () => void } | null {
    const exit = map.data?.exit as { x: number; y: number } | undefined
    if (!exit || !map.world) return null
    return { label: 'Exit to street', run: () => this.exitToStreet() }
  }

  /** Leaves any building, station or unit for the sidewalk outside. */
  exitToStreet(): void {
    if (this.map.outdoor) return
    if (this.player.jail) {
      toast(custody(this.player.jail), 'bad')
      return
    }
    const exit = this.map.data?.exit as { x: number; y: number } | undefined
    const world = this.map.world
    if (!exit || !world) return
    setUi({ panel: null })
    this.enter(world.map, exit.x * TILE + TILE / 2, exit.y * TILE + TILE / 2 + 4)
  }

  /** Goes straight to a place inside a building: its lobby, a business, a floor, a home or an office. */
  private goInside(to: string): void {
    entryUi.close()
    if (to.startsWith('u:') || to.startsWith('s:')) {
      const info = unitDirectory().get(to)
      const st = this.units.get(to)
      if (info?.npc && info.kind !== 'office') return toast(`${info.occupant ?? 'Someone'} lives there.`, 'info')
      this.enter(to)
      if (!st?.tenant) setUi({ panel: { kind: 'unit', unit: to } })
      return
    }
    const t = buildingById(to.split(':')[1]!)
    if (t?.hours && !isOpen(t.hours, worldTime(net.now()).hour)) return toast(`${t.name} is closed. Open ${fmtHour(t.hours[0])}–${fmtHour(t.hours[1] % 24)}.`, 'info')
    this.enter(to)
  }

  useDoor(door: Door): void {
    if (play.useDoor(door)) return // play: closed businesses are locked (their card opens)
    if (this.player.jail && (door.to === 'sf' || door.kind === 'exit')) {
      toast(custody(this.player.jail), 'bad')
      this.me.y -= 12
      return
    }
    if (this.drive.ride && door.kind !== 'exit') this.endAllRides()
    if (door.data?.rideshare) {
      setUi({ panel: { kind: 'rideshare' } })
      this.me.y -= 10
      return
    }
    if (door.to === 'station:sfo_bart') {
      setUi({ panel: { kind: 'transit', line: 'bart', from: 'sfo' } })
      this.me.y += 10
      return
    }
    // A DART stop on the street: its lines run right here (or the whole network, if none do).
    if (door.kind === 'station' && door.data?.line === 'muni' && door.data?.manual) {
      const opts = this.transit.optionsAtStation(String(door.data.station))
      setUi({ panel: opts.length ? { kind: 'line', options: opts } : { kind: 'transit', line: 'muni', from: String(door.data.station) } })
      return
    }
    const b = door.data?.building ? buildingById(String(door.data.building)) : undefined
    // A building with more than one place inside: choose where to go.
    const options = b && door.kind === 'door' && this.map.outdoor ? entryOptions(b, this.ctx, { id: this.player.id, companyId: this.player.companyId }) : []
    if (b && options.length) {
      this.me.moving = false
      entryUi.open({
        title: b.name || b.address || 'Building',
        subtitle: [b.address && b.address !== b.name ? b.address : '', b.district].filter(Boolean).join(' · '),
        options,
        rows: play.doorRows(b), // play: knock and the ways in, under the places inside
        go: (to) => this.goInside(to),
        close: () => {
          entryUi.close()
          this.stepOut(b)
        },
      })
      return
    }
    if (b && b.hours && !isOpen(b.hours, worldTime(net.now()).hour)) {
      toast(`${b.name} is closed. Open ${fmtHour(b.hours[0])}–${fmtHour(b.hours[1] % 24)}.`, 'info')
      this.stepOut(b)
      return
    }
    // Going back out to a hallway: appear outside the unit's door.
    const fromUnit = this.map.id.startsWith('u:') || this.map.id.startsWith('s:')
    if (regionFor(door.to)) this.enter(door.to, door.tx * TILE + TILE / 2, door.ty * TILE + TILE / 2 + 4)
    else if (fromUnit) {
      const hall = getMap(door.to, this.ctx)
      const back = hall?.doors.find((d) => d.to === this.map.id)
      this.enter(door.to, back ? back.x * TILE + 16 : undefined, back ? (back.y + 1) * TILE + 20 : undefined)
    } else if (door.to.startsWith('u:') || door.to.startsWith('s:')) {
      const info = unitDirectory().get(door.to)
      const st = this.units.get(door.to)
      if (info?.npc && info.kind !== 'office') {
        this.me.y += 14
        void this.knockUnit(door, info.occupant ?? 'the neighbours')
        return
      }
      this.enter(door.to)
      if (!st?.tenant) setUi({ panel: { kind: 'unit', unit: door.to } })
    } else if (door.to) this.enter(door.to)
  }

  // ---------------------------------------------------------------- what's in front of you

  private facing(): [number, number] {
    const [tx, ty] = tileOf(this.me)
    const [dx, dy] = DIRS[this.me.dir]!
    return [tx + dx!, ty + dy!]
  }

  /** The thing the player would use: someone to talk to, an object, a door to knock on. */
  currentInteraction(): Interaction | null {
    // On a line: skip ahead to your stop.
    const tr = this.transit.ride
    if (tr) return { label: `Skip to ${tr.toName}`, run: () => this.skipRide() }
    // Riding or driving: the vehicle's own action (get off, get out).
    const v = this.drive.action()
    const ride = this.drive.ride
    if (ride?.kind === 'passenger') return v
    // At a DART or cable car stop, or beside a stopped bus or train: take the line.
    const line = !ride ? this.transit.action() : null
    if (line) {
      // ui: a door you're facing wins over the bus waiting at the stop behind you.
      const near = this.nearestInteraction()
      return near && near.d < 28 && /^(Enter|Knock)/.test(near.it.label) ? near.it : line
    }
    const pi = play.interaction() // play: knocking, break-ins, loot, carrying, finds, gigs, runners
    if (ride && v) {
      // Still show what's in front of you: one press parks (or gets out) and does it.
      const near = pi ? { it: pi } : this.nearestInteraction()
      if (!near) return v
      const verb = ride.kind === 'car' ? 'Get out' : 'Park'
      const first = near.it.label.split(' ')[0] ?? ''
      const label = VERBS.has(first) ? `${verb} and ${near.it.label[0]!.toLowerCase()}${near.it.label.slice(1)}` : `${verb} → ${near.it.label}`
      return { label, run: () => this.leaveRide() && near.it.run() }
    }
    if (pi) return pi
    // Otherwise the nearest thing: a vehicle you're standing at, someone in front of you, a door or an object.
    const near = this.nearestInteraction()
    if (v && !v.hint && (!near || v.d < near.d)) return v
    return near?.it ?? v ?? play.wayIn() // play: back doors and windows come last
  }

  /** Someone to talk to, an object or a door, and how far it is (px). */
  private nearestInteraction(): { it: Interaction; d: number } | null {
    // People first: anyone a step in front.
    const [fx, fy] = this.facing()
    let best: Actor | null = null
    let bestD = 44
    const ahead = { x: this.me.x + DIRS[this.me.dir]![0]! * 20, y: this.me.y + DIRS[this.me.dir]![1]! * 20 }
    for (const a of this.npcs.values()) {
      if (a.hidden) continue
      const d = Math.hypot(a.x - ahead.x, a.y - ahead.y)
      if (d < bestD) {
        bestD = d
        best = a
      }
    }
    if (best) {
      const a = best
      const d = a.data as unknown as NpcData
      const prof = this.profileOf(d.spawn)
      const known = this.player.contacts.some((c) => c.key === a.id)
      const partner = d.spawn.partner ? this.npcs.get(d.spawn.partner) : undefined
      return { it: { label: partner ? `Interrupt ${known ? prof.name.split(' ')[0] : 'their conversation'}` : `Talk to ${known ? prof.name : 'this person'}`, run: () => this.openDialog(a) }, d: Math.hypot(a.x - this.me.x, a.y - this.me.y) }
    }
    for (const a of this.peers.actors.values())
      if (!a.ride && Math.hypot(a.x - ahead.x, a.y - ahead.y) < 40) return { it: { label: `Wave at ${a.name}`, run: () => this.wave(a) }, d: Math.hypot(a.x - this.me.x, a.y - this.me.y) }
    const front = this.interactionAt(fx, fy)
    if (front) return { it: front, d: TILE }
    const here = this.interactionAt(...tileOf(this.me))
    return here ? { it: here, d: TILE / 2 } : null
  }

  private interactionAt(tx: number, ty: number): Interaction | null {
    const o = this.objAt.get(ty * this.map.w + tx) ?? (this.map.outdoor ? undefined : this.objAt.get((ty - 1) * this.map.w + tx))
    if (o) {
      const it = this.objectUse(o)
      if (it) return it
    }
    const door = doorAt(this.map, tx, ty)
    if (door?.kind === 'knock') return play.knockAt(door) ?? { label: 'Knock on the door', run: () => this.knock(door) } // play: a house's door card
    if (door && (door.kind === 'door' || door.kind === 'station')) return { label: door.label ? `Enter ${door.label}` : 'Enter', enter: true, run: () => this.useDoor(door) }
    return null
  }

  private objectUse(o: Placed): Interaction | null {
    const k = objectKind(o.kind)
    if (!k) return null
    const b = this.buildingHere()
    const name = k.name
    if (o.data?.forRent) return { label: 'Read the "For rent" sign', run: () => setUi({ panel: { kind: 'unit', unit: this.map.id } }) }
    if (o.data?.elevator || o.kind === 'elevator')
      return { label: 'Call the elevator', run: () => setUi({ panel: { kind: 'elevator', building: b?.id ?? '', floors: Number(this.map.data?.floors ?? 1), current: Number(this.map.data?.floor ?? 0) } }) }
    if (o.data?.station) {
      const st = allStations().find((x) => x.id === o.data!.station)
      if (st?.line === 'ferry') {
        const opts = this.transit.optionsAtStation(st.id)
        return { label: `Take the ferry from ${st.name}`, run: () => setUi({ panel: opts.length ? { kind: 'line', options: opts } : { kind: 'transit', line: 'ferry', from: st.id } }) }
      }
      return null
    }
    switch (k.use) {
      case 'sit':
      case 'work':
      case 'computer':
        return { label: k.use === 'sit' ? `Sit (${name})` : `Use the ${name.toLowerCase()}`, run: () => this.sit(o) }
      case 'eat':
        return { label: `Sit at the ${name.toLowerCase()}`, run: () => this.sit(o) }
      case 'sleep':
        return { label: o.kind === 'jail_cot' ? 'Lie down' : 'Nap', run: () => this.nap(o.kind === 'hospital_bed' ? 'hospital' : 'bed') }
      case 'cook':
        return { label: `Use the ${name.toLowerCase()}`, run: () => this.eatHome() }
      case 'shop':
        return { label: o.kind === 'car_display' ? 'Look at the car' : 'Buy something', run: () => this.openShop() }
      case 'exercise':
        return { label: `Work out (${name.toLowerCase()})`, run: () => this.exercise(b?.kind === 'climbing' ? 'climb' : b?.kind === 'yoga' ? 'yoga' : 'gym') }
      case 'swim':
        return { label: 'Cold plunge', run: () => this.exercise('cold_plunge') }
      case 'read':
        return { label: 'Read for a while', run: () => void net.act('read').then(report) }
      case 'plan':
        return { label: this.company ? 'Hold a planning meeting' : 'Plan my company', run: () => setUi({ panel: this.company ? { kind: 'meeting' } : { kind: 'plan' } }) }
      case 'play':
        return { label: o.kind === 'gong' ? 'Bang the sales gong' : `Play (${name.toLowerCase()})`, run: () => void net.act('play', { kind: o.kind }).then(report) }
      case 'look':
        return { label: `Look (${name.toLowerCase()})`, run: () => say(this.me, lookLine(o.kind), performance.now(), 4) }
      case 'call':
        return { label: 'Make a call', run: () => setUi({ phone: 'contacts' }) }
      case 'transit':
        if (o.kind === 'stairs_up' || o.kind === 'stairs_down') return { label: o.kind === 'stairs_up' ? 'Go upstairs' : 'Go downstairs', run: () => this.stairs(o.kind === 'stairs_up' ? 1 : -1) }
        if (o.kind === 'ticket_machine' || o.kind === 'bus_shelter') return { label: o.kind === 'bus_shelter' ? 'Check the DART sign' : 'Buy a ticket', run: () => (o.kind === 'bus_shelter' ? say(this.me, 'Next 38 Geary: 27 minutes. Classic.', performance.now(), 4) : this.openTransit()) }
        return null
      case 'board':
        return { label: 'Board the train', run: () => this.openTransit() }
      case 'ride':
        // ui: the prompt adds the key itself; the label is only what it does.
        return this.map.outdoor ? { label: o.kind === 'bike_dock' ? 'Take a Bay Wheels bike (free)' : 'Hop on the Lime (free)', run: () => this.drive.startMicro(o.kind === 'bike_dock' ? 'lyft' : 'lime') } : null
      default:
        return null
    }
  }

  interact(): void {
    if (this.hail) return
    if (this.sitting) {
      this.openSitMenu()
      return
    }
    const it = this.currentInteraction()
    if (it && !it.enter) it.run()
  }

  // ---------------------------------------------------------------- doing things

  private sit(o: Placed): void {
    const k = objectKind(o.kind)!
    this.sitting = o
    this.me.path = undefined
    this.me.x = o.x * TILE + (k.foot[0] * TILE) / 2
    this.me.y = o.y * TILE + TILE / 2 + 6
    this.me.pose = k.use === 'sit' || k.use === 'eat' ? 'sit' : 'walk'
    if (k.use === 'work' || k.use === 'computer') {
      // Screens face the room: sit behind the desk, facing out.
      if (cellAt(this.map, o.x, o.y - 1) === Cell.Open || this.objAt.get((o.y - 1) * this.map.w + o.x)?.kind.includes('chair')) this.me.y = (o.y - 1) * TILE + TILE / 2 + 6
      this.me.pose = 'sit'
      this.me.dir = 0
    } else if (k.use !== 'sit') this.me.dir = 3
    this.openSitMenu()
  }

  private standUp(): void {
    this.sitting = null
    this.me.pose = 'walk'
    this.me.y += 14
    this.stopWork()
  }

  private openSitMenu(): void {
    const o = this.sitting
    if (!o) return
    const k = objectKind(o.kind)!
    const b = this.buildingHere()
    const options: { label: string; action: string }[] = []
    const canWork = k.use === 'work' || k.use === 'computer' || (b && BUILDING_WORK.has(b.kind)) || this.map.id === this.player.home || this.map.id === this.company?.office || !!this.company?.extraOffices?.includes(this.map.id) || this.map.id.startsWith('u:')
    if (!this.company) options.push({ label: 'Plan my company', action: 'plan' })
    if (this.company && canWork) options.push({ label: 'Work on product', action: 'work' })
    if (this.company && canWork) options.push({ label: 'Hold a planning meeting', action: 'meeting' })
    if (b?.sells.length) options.push({ label: 'Order something', action: 'shop' })
    if (k.id === 'bench') options.push({ label: 'Nap here', action: 'nap' })
    options.push({ label: 'Stand up', action: 'stand' })
    setUi({ panel: { kind: 'sit', title: b?.name ?? k.name, options } })
  }

  sitAction(action: string): void {
    setUi({ panel: null })
    if (action === 'plan') setUi({ panel: { kind: 'plan' } })
    else if (action === 'meeting') setUi({ panel: { kind: 'meeting' } })
    else if (action === 'work') this.startWork()
    else if (action === 'shop') this.openShop()
    else if (action === 'nap') this.nap('bench')
    else if (action === 'stand') this.standUp()
  }

  startWork(): void {
    if (!this.company) return
    this.stopWork()
    const tick = async () => {
      const r = await net.act('work', {})
      if (!r.ok) {
        if (r.msg && !r.msg.startsWith('Keep')) {
          toast(r.msg, 'bad')
          this.stopWork()
        }
        return
      }
      const d = r.data as { progress: number; needed: number; version: number }
      setUi({ work: { active: true, ...d } })
      say(this.me, workLine(this.company), performance.now(), 2.5)
    }
    setUi({ work: { active: true, progress: this.company.product.progress, needed: this.company.product.needed, version: this.company.product.version } })
    void tick()
    this.workTimer = setInterval(tick, 12_500)
  }

  stopWork(): void {
    if (this.workTimer) clearInterval(this.workTimer)
    this.workTimer = null
    if (getUi().work) setUi({ work: null })
  }

  private async nap(where: string): Promise<void> {
    setUi({ fade: where === 'bench' ? 'You doze off on the bench…' : 'Zzz…' })
    await new Promise((r) => setTimeout(r, 2200))
    const r = await net.act('rest', { where })
    setUi({ fade: null })
    report(r)
  }

  private async eatHome(): Promise<void> {
    report(await net.act('eat_home'))
  }

  private async exercise(kind: string): Promise<void> {
    setUi({ fade: kind === 'cold_plunge' ? 'Two minutes in ice water…' : 'Working out…' })
    await new Promise((r) => setTimeout(r, 1500))
    const r = await net.act('exercise', { kind })
    setUi({ fade: null })
    report(r)
  }

  openShop(): void {
    const b = this.buildingHere()
    let items = b?.sells.slice() ?? []
    if (this.map.id === 'sfo') items = ['latte', 'drip', 'croissant', 'sandwich', 'energy_drink', 'snacks']
    if (b?.kind === 'furniture') {
      // Furniture is the same catalogue in the store and on the phone, delivered to your inventory.
      setUi({ panel: { kind: 'furnish', shop: 'ikea' } })
      return
    }
    if (!items.length) {
      toast('Nothing for sale here.', 'info')
      return
    }
    // ui: a restaurant's own dishes come first, by the names it gives them (its drinks and sides after).
    const menu = b ? menuOf(b) : null
    const dishes = menu?.map(([id, name]) => [id, name] as [string, string])
    setUi({ panel: { kind: 'shop', title: b?.name ?? 'Shop', items: menu ? items.filter((id) => itemDef(id)?.kind !== 'food' || !DINER_MEALS.has(id)) : items, dishes } })
  }

  private stairs(dir: number): void {
    const b = this.buildingHere()
    if (!b) return
    const floor = Number(this.map.data?.floor ?? 0) + dir
    if (floor < 0) return
    if (floor >= Math.max(2, b.floors)) {
      toast('That’s the roof. The door is alarmed.', 'info')
      return
    }
    this.enter(`b:${b.id}:${floor}`)
  }

  goFloor(floor: number): void {
    const b = this.buildingHere()
    setUi({ panel: null })
    if (!b) return
    this.enter(`b:${b.id}:${floor}`)
  }

  openTransit(): void {
    const here = this.buildingHere()
    const caltrain = allStations().find((st) => st.building && st.building === here?.id)
    const line = caltrain ? 'caltrain' : String(this.map.data?.line ?? 'bart')
    const from = caltrain?.id ?? String(this.map.data?.station ?? (this.map.id === 'sfo' ? 'sfo' : 'caltrain'))
    setUi({ panel: { kind: 'transit', line: line === 'caltrain' ? 'caltrain' : line === 'muni' ? 'muni' : 'bart', from } })
  }

  async travel(line: 'bart' | 'caltrain' | 'ferry' | 'muni', from: string, to: string): Promise<void> {
    const order = ['sfo', 'balboa', 'glenpark', '24th', '16th', 'civic', 'powell', 'montgomery', 'embarcadero']
    const stops = Math.abs(order.indexOf(from) - order.indexOf(to))
    const r = await net.act('fare', { mode: line, from, to, stops })
    if (!r.ok) return report(r)
    setUi({ panel: null, fade: line === 'bart' ? 'Riding DART Rail… (the screech is normal)' : line === 'caltrain' ? 'Riding the Red Line up to North Dallas…' : line === 'muni' ? 'Riding DART…' : 'Crossing the bay…' })
    await new Promise((res) => setTimeout(res, 2600))
    setUi({ fade: null })
    if (to === 'sfo') return this.enter('sfo')
    const st = allStations().find((s) => s.id === to)
    if (!st) return this.enter('sf')
    if (st.line === 'bart') this.enter(`station:${to}`)
    else if (st.building) this.enter(`b:${st.building}:0`)
    else this.enter(st.region, st.exit.x * TILE + 16, st.exit.y * TILE + 20)
    toast(`Arrived: ${st.name}. ${money(Number((r.data as { fare: number }).fare))}`, 'info')
  }

  /** Off whatever you're riding or driving (the UI's "end ride"). */
  endRide(): void {
    if (this.drive.ride?.kind === 'car') this.drive.exitCar()
    else this.drive.endRide()
    setUi({ ride: null })
  }

  /** Off a scooter (parked on the sidewalk) or out of a car; false if there's no room to get out. */
  private leaveRide(): boolean {
    const r = this.drive.ride
    if (r?.kind === 'car') return this.drive.exitCar()
    if (r?.kind === 'micro') this.drive.endRide(true)
    setUi({ ride: null })
    return true
  }

  /** Every ride ends now (a door, a warp, an arrest). */
  /** Straight to your stop on the line you're riding (it costs nothing extra). */
  skipRide(): void {
    this.transit.skip()
  }

  endAllRides(): void {
    this.transit.cancel()
    if (this.drive.ride?.kind === 'car') this.drive.exitCar(true)
    else if (this.drive.ride) this.drive.endRide(true)
    this.me.hidden = false
    this.me.ghost = false
    this.me.ride = null
    setUi({ ride: null })
  }

  /** The Tesla app: your car comes to you (for the phone). */
  summonCar(): Promise<boolean> {
    return this.drive.summon()
  }

  /** V: your own car (get in if it's here, otherwise it drives over) or your own e-bike. */
  private async toggleOwnVehicle(): Promise<void> {
    if (!this.map.outdoor) return
    const r = this.drive.ride
    if (r?.kind === 'car') return void this.drive.exitCar()
    if (r) return this.drive.endRide()
    if (this.player.car) {
      const own = this.drive.parked.find((c) => c.own)
      if (own && Math.hypot(own.x - this.me.x, own.y - this.me.y) < 3 * TILE) return this.drive.action()?.run()
      await this.drive.summon()
      return
    }
    if (this.player.vehicle === 'ebike') return this.drive.startMicro('ebike')
    toast('You don’t own a vehicle. Lime scooters and Bay Wheels bikes are free on every block.', 'info')
  }

  /** A Waymo picks you up and drives you to (tx, ty) along the streets. */
  async waymore(tx: number, ty: number, label: string): Promise<void> {
    setUi({ phone: null, panel: null })
    if (this.hail) {
      toast('You’re already in a Waymo.', 'info')
      return
    }
    if (!this.map.outdoor) {
      toast('Step outside first: Waymos pick up at the curb.', 'info')
      return
    }
    this.endAllRides()
    const [sx, sy] = tileOf(this.me)
    const path = roadPath(this.map, this.regionHere()!, sx, sy, tx, ty)
    if (!path) return toast('No route there.', 'bad')
    const r = await net.act('fare', { mode: 'waymore', tiles: path.length })
    if (!r.ok) return report(r)
    toast(`Your Waymo is here. ${money(Number((r.data as { fare: number }).fare))} to ${label}.`, 'good')
    this.me.ride = 'waymo'
    this.me.ghost = true
    this.me.heading = undefined
    this.hail = {
      path,
      i: 0,
      then: () => {
        this.me.ride = null
        this.me.ghost = false
        this.me.heading = undefined
        this.me.baseOff = undefined
        setUi({ ride: null })
        toast(`Arrived at ${label}. Rate your ride: ★★★★★`, 'info')
      },
    }
    setUi({ ride: 'waymo' })
  }

  private stepHail(dt: number): void {
    const d = this.hail!
    let step = 26 * TILE * PACE * dt
    while (step > 0 && d.i < d.path.length) {
      const [tx, ty] = d.path[d.i]!
      const gx = tx * TILE + 16
      const gy = ty * TILE + 20
      const dx = gx - this.me.x
      const dy = gy - this.me.y
      const dist = Math.hypot(dx, dy)
      if (dist <= step) {
        this.me.x = gx
        this.me.y = gy
        step -= dist
        d.i++
      } else {
        this.me.x += (dx / dist) * step
        this.me.y += (dy / dist) * step
        // Turn smoothly towards where it's going.
        const want = Math.atan2(dy, dx)
        let h = this.me.heading ?? want
        let diff = want - h
        while (diff > Math.PI) diff -= Math.PI * 2
        while (diff < -Math.PI) diff += Math.PI * 2
        h += diff * Math.min(1, dt * 7)
        this.me.heading = h
        this.me.dir = facingFor(h, this.me.dir)
        this.me.baseOff = baseFor(h, 66)
        step = 0
      }
    }
    this.me.moving = true
    if (d.i >= d.path.length) {
      this.hail = null
      this.me.moving = false
      this.lastDoor = this.tileIndex(this.me)
      d.then()
    }
  }

  /** A car hit the player on foot: thrown back, a stagger, a jolt, and it hurts. */
  private hitByCar(speed: number, dx: number, dy: number): void {
    const now = performance.now()
    if (this.drive.ride || (this.me.fallen && this.me.fallen > now)) return
    const k = Math.min(1, speed / (12 * TILE))
    this.fling.x = dx * (6 + 10 * k) * TILE
    this.fling.y = dy * (6 + 10 * k) * TILE
    // A light knock staggers you; a real hit puts you on the ground for a moment.
    if (k < 0.45) this.me.wobble = now + 600
    else this.me.fallen = now + 500 + 700 * k
    this.me.path = undefined
    this.shake(4 + 8 * k)
    this.fx.crash(this.me.x, this.me.y - 10, speed * 0.4, '#d8d6dc')
    if (k > 0.5) this.hitStop(60 + 60 * k)
    void net.act('hurt', { severity: Math.max(0.15, k), cause: 'hit' }).then((r) => report(r))
    toast('A car hit you. Watch the street.', 'bad')
  }

  /** Freezes the action for a moment (ms) so a big hit lands. */
  hitStop(ms: number): void {
    this.freeze = Math.max(this.freeze, Math.min(0.2, ms / 1000))
  }

  /** Shakes the camera (px of map, decays quickly). */
  shake(px: number): void {
    this.shakeAmt = Math.min(14, Math.max(this.shakeAmt, px))
  }

  /** Something hurt the player (the server decides how much). */
  hurt(severity: number, cause: string, inCar: boolean): void {
    void net.act('hurt', { severity, cause, car: inCar }).then((r) => {
      if (r.msg) toast(r.msg, 'bad')
    })
  }

  /** Who'd see something at (x, y) within `tiles`: strangers and other players, and whether a cop does. */
  witnessesAt(x: number, y: number, tiles = 12): { count: number; police: boolean } {
    let count = 0
    let police = false
    const r = tiles * TILE
    for (const a of this.npcs.values()) {
      const d = Math.hypot(a.x - x, a.y - y)
      if (d > r || a.hidden || (a.fallen && a.fallen > performance.now())) continue
      count++
      if (d < Math.min(r, 9 * TILE) && (a.data as unknown as NpcData)?.spawn?.role === 'officer') police = true
    }
    for (const a of this.peers.actors.values()) if (Math.hypot(a.x - x, a.y - y) < r) count++
    return { count, police: police || this.police.sees(x, y) }
  }

  /** The player did something illegal at (x, y): count who saw it and tell the server. */
  crime(kind: CrimeKind, x: number, y: number): void {
    const seen = this.witnessesAt(x, y)
    const witnesses = seen.count
    const police = seen.police
    // Riding a robotaxi without paying only matters if a cop sees it.
    if (kind === 'board_car' && !police) return
    // A stolen car's model, so the market's chop shop knows what it's buying.
    const ride = this.drive.ride
    const model = kind === 'car_theft' && ride?.kind === 'car' ? ride.model : undefined
    void net.act('crime', { kind, witnesses, police, model }).then((r) => {
      const d = r.data as { response?: string; crime?: CrimeView } | undefined
      if (d?.crime) this.police.apply(d.crime)
      if (r.msg && d?.response && d.response !== 'none') toast(r.msg, d.response === 'notice' ? 'info' : 'bad')
    })
  }

  /** Crowd people (for the driving module). */
  *people(): Iterable<Actor> {
    for (const a of this.npcs.values()) if (!a.hidden) yield a
  }

  /** Police cruisers' bodies (for the driving module). */
  policeBodies(): Iterable<import('./physics').CarBody> {
    return this.police.bodies()
  }

  private async knock(door: Door): Promise<void> {
    const b = door.data?.building ? buildingById(String(door.data.building)) : undefined
    const [tx, ty] = [door.x, door.y + 1]
    const key = `c|${this.bias.owner}|${worldTime(net.now()).day}|${Math.floor(tx / 16)}|${Math.floor(ty / 16)}|h${b?.id ?? tx}`
    const h = hash01(hashStr(key))
    if (h < 0.25) {
      say(this.me, h < 0.12 ? '*knock knock* … nobody home.' : '*knock knock* … a dog barks. Nobody comes.', performance.now(), 3)
      return
    }
    const spawn: NpcSpawn = { key, x: tx, y: ty, dir: 0, still: true, role: 'resident' }
    this.spawnNpc(spawn)
    const a = this.npcs.get(key)!
    a.y = (door.y + 1) * TILE + 2
    a.dir = 0
    this.me.dir = 3
    say(a, 'Yes? Can I help you?', performance.now(), 3)
    this.openDialog(a, `Standing at the front door of their home in ${b?.district ?? 'the city'}. The player knocked; you answered.`)
  }

  /** Knocking on an apartment someone lives in: they open the door into the hallway. */
  private async knockUnit(door: Door, who: string): Promise<void> {
    const key = `${this.map.id}#k${door.x}`
    const h = hash01(hashStr(`${key}|${worldTime(net.now()).day}`))
    if (h < 0.3) {
      say(this.me, `*knock knock* … nobody's home at the ${who.replace(' household', 's')}.`, performance.now(), 3)
      return
    }
    const spawn: NpcSpawn = { key, x: door.x, y: door.y + 1, dir: 0, still: true, role: 'resident' }
    this.map.npcs = [...(this.map.npcs ?? []).filter((n) => n.key !== key), spawn]
    this.spawnNpc(spawn)
    const a = this.npcs.get(key)!
    this.me.dir = 3
    say(a, 'Hi? Can I help you?', performance.now(), 3)
    this.openDialog(a, `Standing in the doorway of your apartment; a stranger from the hallway knocked.`)
  }

  private wave(a: Actor): void {
    net.send({ t: 'chat', ch: 'local', text: `👋 Hey ${a.name}!` })
    say(this.me, `Hey ${a.name}!`, performance.now(), 3)
  }

  openDialog(a: Actor, situationOverride?: string): void {
    const d = a.data as unknown as NpcData
    d.talking = true
    a.path = undefined
    a.moving = false
    // Face each other.
    const dx = this.me.x - a.x
    const dy = this.me.y - a.y
    if (d.spawn.activity !== 'sit' || this.map.outdoor) a.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0
    const prof = this.profileOf(d.spawn)
    const partner = d.spawn.partner ? this.npcs.get(d.spawn.partner) : undefined
    const b = this.buildingHere()
    const place = this.map.outdoor ? `${this.regionHere()?.districtAt(this.me.x / TILE, this.me.y / TILE)?.name ?? this.map.name} (outdoors)` : `${this.map.area ?? this.map.name}${b ? `, ${b.district}` : ''}`
    const t = worldTime(net.now())
    const act = d.spawn.activity
    const situation =
      situationOverride ??
      `${t.label}. ${partner ? 'You are in the middle of a conversation.' : act && ACTIVITY_LINE[act] ? ACTIVITY_LINE[act] : act === 'phone' ? 'You were looking at your phone.' : act === 'sit' ? 'You are sitting down.' : d.spawn.role === 'barista' || d.spawn.role === 'clerk' || d.spawn.role === 'bartender' ? 'You are working behind the counter.' : 'You are going about your day.'}${this.map.data?.event ? ` There's an event here: ${this.map.data.event}.` : ''}`
    const met = this.player.contacts.some((c) => c.key === a.id)
    const known = met || a.id.startsWith('rv|') // fta: rival founders are public figures: named, but you haven't met
    const co = this.company
    const choices = [
      met ? 'Good to see you again!' : known ? `Hi ${prof.name.split(' ')[0]}, big fan of what you're building.` : 'Hi! Who are you?',
      ...(partner ? ['Sorry to interrupt — what are you two talking about?'] : []),
      co ? `Can I tell you about ${co.name}?` : 'I just moved here to start a company.',
      'Do you invest in startups?',
      co ? `Want to join ${co.name}?` : 'Any advice for a new founder?',
    ].slice(0, 4)
    const first = partner ? '(They stop talking and look at you.)' : met ? `${prof.name.split(' ')[0]} recognizes you.` : '(They look up.)'
    if (!getUi().ai) {
      setUi({ dialog: { key: a.id, partner: partner?.id, npc: prof, place, situation, turns: [{ who: 'npc', text: first }], choices, busy: false, known } })
      return
    }
    // With a model connected, they speak first, in character, about where you are and who you are.
    setUi({ dialog: { key: a.id, partner: partner?.id, npc: prof, place, situation, turns: [{ who: 'npc', text: first }], choices: [], busy: true, known } })
    void net.act('talk', { npc: a.id, partner: partner?.id, open: true, place, situation }).then((r) => {
      const cur = getUi().dialog
      if (!cur || cur.key !== a.id || cur.turns.length > 1) return
      const res = r.data as { reply?: string; choices?: string[]; mood?: string; interest?: number; trust?: number; model?: string | null } | undefined
      if (!r.ok || !res?.reply) {
        setUi({ dialog: { ...cur, busy: false, choices } })
        return
      }
      say(a, res.reply, performance.now(), 5)
      // ui: `model` shows which model wrote the reply.
      setUi({ dialog: { ...cur, busy: false, turns: [{ who: 'npc', text: res.reply }], choices: res.choices?.length ? res.choices : choices, mood: res.mood, interest: res.interest, trust: res.trust, model: res.model } })
    })
  }

  closeDialog(): void {
    const d = getUi().dialog
    if (d) {
      const a = this.npcs.get(d.key)
      if (a) (a.data as unknown as NpcData).talking = false
    }
    setUi({ dialog: null })
  }

  async say(text: string): Promise<void> {
    const d = getUi().dialog
    if (!d || d.busy || !text.trim()) return
    setUi({ dialog: { ...d, busy: true, turns: [...d.turns, { who: 'player', text }], choices: [] } })
    say(this.me, text, performance.now(), 3)
    const r = await net.act('talk', { npc: d.key, partner: d.partner, text, place: d.place, situation: d.situation })
    const cur = getUi().dialog
    if (!cur || cur.key !== d.key) return
    if (!r.ok) {
      setUi({ dialog: { ...cur, busy: false, turns: [...cur.turns, { who: 'system', text: r.msg ?? 'They didn’t hear you.' }], choices: d.choices } })
      return
    }
    const res = r.data as { reply: string; choices: string[]; mood: string; interest: number; trust: number; note?: string; deal?: { kind: string }; kicked?: boolean; ended?: boolean; liedAbout?: string | null; asksEvidence?: boolean; model?: string | null }
    const a = this.npcs.get(d.key)
    if (a) say(a, res.reply, performance.now(), 5)
    const turns = [...cur.turns, { who: 'npc' as const, text: res.reply }]
    if (res.note) turns.push({ who: 'system', text: res.note })
    if (res.deal) turns.push({ who: 'system', text: dealLine(res.deal.kind) })
    // ui: `evidence` lets the dialog offer a way to show proof.
    setUi({ dialog: { ...cur, busy: false, turns, choices: res.choices?.length ? res.choices : ['Tell me more.', 'Thanks, see you around!'], mood: res.mood, interest: res.interest, trust: res.trust, known: true, evidence: !!res.asksEvidence, model: res.model } })
    if (res.kicked) {
      this.closeDialog()
      const b = this.buildingHere()
      if (b?.door) this.enter('sf', b.door.x * TILE + 16, (b.door.y + 1) * TILE + 20)
    } else if (res.ended) {
      // They walked away: their last word stays up a moment, then the conversation closes.
      setUi({ dialog: { ...getUi().dialog!, choices: [] } })
      setTimeout(() => getUi().dialog?.key === d.key && this.closeDialog(), 1800)
    }
  }

  // ---------------------------------------------------------------- HUD and network

  private refreshHud(): void {
    const t = worldTime(net.now())
    // Where you stand, as specific as it gets ("Bishop Arts Ave · Mission"); a new park or neighbourhood gets a title.
    const region = this.map.outdoor ? this.regionHere() : undefined
    const spot = region ? spotOutdoors(region, Math.floor(this.me.x / TILE), Math.floor(this.me.y / TILE)) : null
    if (spot && !introOn()) trackSpot(spot)
    const area = spot ? spot.line : this.map.outdoor ? this.map.name : spotIndoors(this.map)
    const it = uiBusy() || this.hail ? null : this.sitting ? 'Sitting — E for options, move to stand' : this.currentInteraction()?.label ?? null
    const r = this.drive.ride
    const b = this.drive.car
    const car = r?.kind === 'car' && b ? { name: CARS[r.model]?.name.replace('Tesla ', '') ?? FLEET[r.model as 'waymo']?.name ?? 'Car', health: Math.round(b.health), mph: Math.round((Math.hypot(b.vx, b.vy) / TILE) * 3.4) } : null
    const cur = getUi().car
    setUi({ clock: t.label, area, prompt: it, ride: this.hail ? 'waymo' : r ? (r.kind === 'micro' ? r.id : r.kind === 'car' ? r.model : r.vehicle) : null, car: car && cur && cur.name === car.name && cur.health === car.health && cur.mph === car.mph ? cur : car })
    this.target = this.computeTarget()
  }

  /** Where the page's HUD sits over the canvas, so speech bubbles stay out from under it. */
  private measureHud(): void {
    const c = this.renderer.canvas
    const box = c.getBoundingClientRect()
    const k = c.width / Math.max(1, c.clientWidth)
    const out: { x: number; y: number; w: number; h: number }[] = []
    for (const el of document.querySelectorAll('.objective, .hud-left, .hud-right, .minimap, .hotbar-wrap, .prompt-stack, .chat')) {
      const r = el.getBoundingClientRect()
      if (r.width && r.height) out.push({ x: (r.left - box.left) * k, y: (r.top - box.top) * k, w: r.width * k, h: r.height * k })
    }
    this.renderer.keepOut = out
  }

  /** Our position to the server: at most 15 times a second, and only when something changed. */
  private sendPos(force: boolean): void {
    const now = performance.now()
    const me = this.me
    const ride = this.hail ? 'waymo' : me.ride
    const key = `${this.map.id}|${Math.round(me.x)}|${Math.round(me.y)}|${me.dir}|${me.pose}|${ride}|${me.moving}`
    if (!force && (key === this.lastSentKey || now - this.lastSent < 70)) return
    this.lastSent = now
    this.lastSentKey = key
    net.send({ t: 'pos', map: this.map.id, x: me.x, y: me.y, dir: me.dir, pose: me.pose, ride, moving: me.moving })
  }

  /** Where the arrow points: the story meeting you are heading to, else the story's next place, or the way out. */
  private computeTarget(): { x: number; y: number; label: string; story?: boolean } | null {
    const ui = getUi()
    const guide = ui.guide ? ui.hud?.missions.find((m) => m.id === ui.guide && m.available) : undefined
    const gb = guide ? buildingById(guide.place.building) : undefined
    const { step } = currentStep(this.player, this.company)
    const tgt: Target | null | undefined = gb && guide ? { building: gb.id, label: `${guide.personName} · ${gb.name}` } : step.target?.(this.player, this.company)
    if (!tgt) return null
    const story = !!gb
    const city = this.regionHere() ?? buildCity()
    if (tgt.map === 'sfo' && this.map.id === 'sfo') {
      const d = this.map.doors.find((x) => x.to === 'station:sfo_bart')
      return d ? { x: d.x * TILE + 16, y: d.y * TILE + 16, label: 'DART Rail' } : null
    }
    let b: Building | undefined
    if (tgt.building) b = buildingById(tgt.building)
    else if (tgt.map && (tgt.map.startsWith('u:') || tgt.map.startsWith('s:'))) {
      if (this.map.id === tgt.map) return null
      b = buildingById(tgt.map.split(':')[1]!)
    } else if (tgt.kind || tgt.tag) {
      const here = this.worldPos()
      let bestD = Infinity
      for (const x of city.buildings) {
        if (!x.door) continue
        if (tgt.kind && x.kind !== tgt.kind) continue
        if (tgt.tag && !x.tags.includes(tgt.tag)) continue
        const dd = Math.hypot(x.door.x - here.x, x.door.y - here.y)
        if (dd < bestD) {
          bestD = dd
          b = x
        }
      }
    }
    if (!b?.door) return null
    if (b.map !== city.id) {
      // The goal is in the other region: head for the DART Red Line.
      const st = city.stations.find((s) => s.line === 'caltrain' && s.building)
      const sb = st?.building ? buildingById(st.building) : undefined
      if (!sb?.door) return null
      b = sb
    }
    if (this.map.outdoor && b.door) {
      const label = story && b.id === (gb?.id ?? '') ? (tgt.label ?? b.name) : b.name
      return { x: b.door.x * TILE + 16, y: b.door.y * TILE + 16, label, story }
    }
    // Inside somewhere else: point at the exit.
    if (this.buildingHere()?.id === b.id) return null
    const exit = this.map.doors.find((d) => d.kind === 'exit') ?? this.map.objects.find((o) => o.data?.elevator)
    return exit ? { x: exit.x * TILE + 16, y: exit.y * TILE + 16, label: 'Exit', story } : null
  }

  /** The player's position in the city, even indoors. */
  worldPos(): { x: number; y: number } {
    if (this.map.outdoor) return { x: this.me.x / TILE, y: this.me.y / TILE }
    if (this.map.world) return { x: this.map.world.x, y: this.map.world.y }
    if (this.lastOutdoor) return { x: this.lastOutdoor.x, y: this.lastOutdoor.y }
    const c = buildCity()
    return { x: c.spawn.x, y: c.spawn.y }
  }

  /** ui: worldPos() and the outdoor map it is on ('sf' or 'peninsula'), so the Peninsula is never read as city tiles. */
  worldSpot(): { map: string; x: number; y: number } {
    if (this.map.outdoor) return { map: this.map.id, x: this.me.x / TILE, y: this.me.y / TILE }
    if (this.map.world) return { map: this.map.world.map, x: this.map.world.x, y: this.map.world.y }
    if (this.lastOutdoor) return { map: this.lastOutdoor.map ?? 'sf', x: this.lastOutdoor.x, y: this.lastOutdoor.y }
    const c = buildCity()
    return { map: 'sf', x: c.spawn.x, y: c.spawn.y }
  }

  private draw(now: number, dt: number): void {
    const t = worldTime(net.now())
    const outdoor = this.map.outdoor
    // Always day outdoors; a dim room (a club, a bar) is only a shade darker than a bright one.
    const dark = outdoor ? 0 : Math.min(0.15, (1 - (this.map.light ?? 1)) * 0.9)
    // The fog comes in off the Pacific over Dallas; the Peninsula's valley stays sunny.
    const fx = this.map.id === 'sf' ? this.me.x / TILE : 1500
    const fog = outdoor ? fogLevel(t.day, t.hour, fx) : 0
    const rain = outdoor ? drizzle(t.day, t.hour, fx) : 0
    const me = this.me
    // Draw the player between the last two fixed steps (unless they just jumped somewhere).
    const sx = me.x
    const sy = me.y
    const a = this.acc / STEP
    if (Math.abs(sx - this.prevX) < 48 && Math.abs(sy - this.prevY) < 48) {
      me.x = this.prevX + (sx - this.prevX) * a
      me.y = this.prevY + (sy - this.prevY) * a
    }
    // Camera: smooth follow with a little lookahead in the direction of travel (more at speed).
    const fast = this.drive.ride?.kind === 'car' || this.drive.ride?.kind === 'passenger' || !!this.hail
    const lead = fast ? 0.45 : 0.22
    const cap = (fast ? 9 : 3) * TILE
    let lx = this.vel.x * lead
    let ly = this.vel.y * lead
    const ll = Math.hypot(lx, ly)
    if (ll > cap) {
      lx *= cap / ll
      ly *= cap / ll
    }
    const lk = 1 - Math.exp(-dt * 2.5)
    this.look.x += (lx - this.look.x) * lk
    this.look.y += (ly - this.look.y) * lk
    this.renderer.follow(me.x + this.look.x, me.y + this.look.y, dt)
    const sh = this.shakeAmt
    this.renderer.shake.x = sh ? (Math.random() - 0.5) * 2 * sh : 0
    this.renderer.shake.y = sh ? (Math.random() - 0.5) * 2 * sh : 0
    const actors = this.actorList
    actors.length = 0
    for (const c of this.traffic.cars) actors.push(c)
    for (const n of this.npcs.values()) actors.push(n)
    for (const p of this.peers.actors.values()) actors.push(p)
    for (const p of this.drive.parked) actors.push(p)
    for (const u of this.police.actors()) actors.push(u)
    for (const t of this.transit.actors()) actors.push(t)
    for (const p of play.actors()) actors.push(p) // play: employees, runners, event crowds, residents, guards
    actors.push(me)
    if (!me.data) me.data = {}
    me.data.lamp = dark > 0.5
    me.data.headlights = dark > 0.4
    this.renderer.draw(actors, now, { dark, fog, rain, time: now / 1000 }, me, outdoor ? this.extras(now) : [])
    me.x = sx
    me.y = sy
    if (outdoor) this.drawHqs()
    if (outdoor) this.drawHackerHouses()
    if (outdoor) this.drawMine(now)
    this.drawTarget(now)
    play.draw(now) // play:
  }

  /** Drawn over the world: police lights and searchlights, the break-in bar, a damaged car's health. */
  /** What the renderer draws among the people outdoors: parked scooters and stop signs, then street life's. */
  private extras(now: number): readonly Extra[] {
    const a = this.drive.extras(this.stops)
    const b = this.life.extras(this.npcs.values(), now)
    const c = play.extras() // play: the market's tents
    if (!b.length && !c.length) return a
    const out = this.extraList
    out.length = 0
    for (const e of a) out.push(e)
    for (const e of b) out.push(e)
    for (const e of c) out.push(e)
    return out
  }

  private overlay(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number): void {
    const now = performance.now()
    this.drive.drawDamage(ctx, sx, sy, z)
    this.fx.draw(ctx, sx, sy, z)
    this.police.overlay(ctx, sx, sy, z, now)
    this.life.overlay(ctx, sx, sy, z, now)
    const dpr = this.renderer.canvas.width / this.renderer.canvas.clientWidth
    const bar = (x: number, y: number, v: number, color: string) => {
      const w = 40 * dpr
      const h = 6 * dpr
      ctx.fillStyle = 'rgba(16, 14, 24, 0.75)'
      ctx.fillRect(x - w / 2 - dpr, y - dpr, w + 2 * dpr, h + 2 * dpr)
      ctx.fillStyle = color
      ctx.fillRect(x - w / 2, y, w * Math.max(0, Math.min(1, v)), h)
    }
    if (!this.map.outdoor) this.drawWayOut(ctx, sx, sy, dpr, now)
    drawDecor(this, ctx, sx, sy, z)
    if (this.drive.steal > 0) bar(sx(this.me.x), sy(this.me.y - 64), this.drive.steal, '#ff9a4d')
    const car = this.drive.car
    if (car && car.health < 100) bar(sx(car.x), sy(car.y - car.len * 0.6 - 20), car.health / 100, car.health > 50 ? '#7ad36b' : car.health > 20 ? '#ffb347' : '#ff5a5a')
  }

  /** Indoors, the way out can't be missed: a lit EXIT sign over every exit with where it goes, and
   * upstairs a sign on the elevator and the stairs down. */
  private drawWayOut(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, dpr: number, now: number): void {
    const glow = 0.55 + 0.45 * Math.sin(now / 320)
    const plate = (x: number, y: number, text: string) => {
      ctx.font = `700 ${Math.round(12 * dpr)}px "Pixelify Sans", monospace`
      const w = ctx.measureText(text).width + 26 * dpr
      const h = 18 * dpr
      ctx.shadowColor = `rgba(90, 255, 150, ${0.5 + glow * 0.4})`
      ctx.shadowBlur = 14 * dpr
      ctx.fillStyle = '#16823f'
      ctx.fillRect(Math.round(x - w / 2), Math.round(y - h), Math.round(w), Math.round(h))
      ctx.shadowBlur = 0
      ctx.strokeStyle = '#0b2a17'
      ctx.lineWidth = 2 * dpr
      ctx.strokeRect(Math.round(x - w / 2), Math.round(y - h), Math.round(w), Math.round(h))
      ctx.fillStyle = '#eafff0'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x - 5 * dpr, y - h / 2 + dpr)
      // A down arrow after the word.
      const ax = x + w / 2 - 10 * dpr
      const ay = y - h / 2
      ctx.beginPath()
      ctx.moveTo(ax - 4 * dpr, ay - 2 * dpr)
      ctx.lineTo(ax + 4 * dpr, ay - 2 * dpr)
      ctx.lineTo(ax, ay + 4 * dpr)
      ctx.closePath()
      ctx.fill()
    }
    ctx.save()
    for (const d of this.map.doors) {
      if (d.kind !== 'exit') continue
      const x = sx(d.x * TILE + TILE / 2)
      const top = sy(d.y * TILE)
      // The sign hangs over the doorway; where it leads sits just below it, outside the room.
      plate(x, top - 6 * dpr, 'EXIT')
      ctx.font = `600 ${Math.round(12 * dpr)}px "Pixelify Sans", monospace`
      const label = d.label ?? 'Exit'
      const lw = ctx.measureText(label).width + 12 * dpr
      const ly = sy((d.y + 1) * TILE) + 4 * dpr
      ctx.fillStyle = 'rgba(16, 14, 24, 0.85)'
      ctx.fillRect(Math.round(x - lw / 2), Math.round(ly), Math.round(lw), Math.round(18 * dpr))
      ctx.fillStyle = '#c8ffd8'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, x, ly + 9 * dpr + dpr)
    }
    // Upstairs: the elevator and the stairs are the way down.
    if (Number(this.map.data?.floor ?? 0) > 0)
      for (const o of this.map.objects) {
        if (!o.data?.elevator && o.kind !== 'stairs_down') continue
        plate(sx(o.x * TILE + TILE), o.data?.elevator ? sy(0) + 20 * dpr : sy(o.y * TILE) - 4 * dpr, o.data?.elevator ? 'ELEVATOR TO STREET' : 'STAIRS DOWN')
      }
    ctx.restore()
  }

  private updateTraffic(dt: number, now: number): void {
    const region = this.map.outdoor ? this.regionHere() : undefined
    const onFoot = !this.drive.ride && !this.hail && this.map.outdoor
    this.walker.x = this.me.x
    this.walker.y = this.me.y
    this.walker.moving = this.me.moving
    // Everything else on the road traffic must not drive into: your car, police, parked cars.
    const solids = this.solids
    solids.length = 0
    if (this.drive.car) solids.push(this.drive.car)
    for (const b of this.police.bodies()) solids.push(b)
    for (const p of this.drive.parked) solids.push(p)
    // Buses, trains and cable cars on their lines (and the one you're riding).
    for (const t of this.transit.vehicles) solids.push({ x: t.x, y: t.y, h: t.heading ?? 0, len: t.len, wid: t.wid })
    const rb = this.transit.rideBody()
    if (rb) solids.push(rb)
    // And what transit must not drive into: traffic, parked cars, your car, police.
    const others = this.othersList
    others.length = 0
    for (const c of this.traffic.cars) if (c.fade > 0.2) others.push(c)
    for (const sld of solids) if (!this.transit.vehicles.some((t) => t.x === sld.x && t.y === sld.y) && sld !== rb) others.push(sld)
    this.traffic.update(dt, now, {
      region: region && { id: region.id, segmentsIn: (x0, y0, x1, y1) => region.ground.segmentsIn(x0, y0, x1, y1) },
      tileClass: region && ((tx, ty) => region.ground.tileClass(tx, ty)),
      solids,
      view: this.view(),
      player: onFoot ? this.walker : null,
      people: this.npcs.values(),
      zoom: this.renderer.cssZoom,
    })
  }

  /** The player on foot as traffic sees them: something it brakes for, and can hit. */
  private walker = { x: 0, y: 0, hittable: true, moving: false }
  private solids: { x: number; y: number; h: number; len: number; wid: number }[] = []

  /** Each hacker house and the top of its sprite (map px), where its label sits. */
  private hackerHouses: { b: Building; top: number }[] | null = null

  /** The city's hacker houses say so over their roofs: HACKER HOUSE, then the house's name. */
  private drawHackerHouses(): void {
    this.hackerHouses ??= buildCity()
      .buildings.filter((b) => b.kind === 'hacker_house')
      .map((b) => ({ b, top: buildingDrawable(b)?.y ?? b.y * TILE }))
    const c = this.renderer.canvas
    const ctx = c.getContext('2d')!
    const dpr = c.width / c.clientWidth
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const { b, top } of this.hackerHouses) {
      if (b.map !== this.map.id) continue
      const [sx, sy] = this.renderer.mapToScreen((b.x + b.w / 2) * TILE, top)
      const x = sx * dpr
      const y = sy * dpr - 12 * dpr
      if (x < -200 || y < -40 || x > c.width + 200 || y > c.height + 40) continue
      ctx.font = `700 ${Math.round(12 * dpr)}px "Pixelify Sans", monospace`
      const w = Math.max(ctx.measureText(b.name).width, 80 * dpr) + 16 * dpr
      const h = 30 * dpr
      ctx.fillStyle = '#122522'
      ctx.fillRect(x - w / 2 - 2 * dpr, y - h / 2 - 2 * dpr, w + 4 * dpr, h + 4 * dpr)
      ctx.fillStyle = '#2f7f8a'
      ctx.fillRect(x - w / 2, y - h / 2, w, h)
      ctx.fillStyle = '#f2e6ff'
      ctx.fillText(b.name, x, y + 6 * dpr)
      ctx.font = `700 ${Math.round(9 * dpr)}px "Pixelify Sans", monospace`
      ctx.fillStyle = '#ff9a4d'
      ctx.fillText('HACKER HOUSE', x, y - 7 * dpr)
    }
    ctx.restore()
  }

  /** The leaderboard's top companies, written over the buildings their offices are in. */
  private drawHqs(): void {
    const board = getUi().board.slice(0, 10)
    if (!board.length) return
    const c = this.renderer.canvas
    const ctx = c.getContext('2d')!
    const dpr = c.width / c.clientWidth
    ctx.save()
    ctx.font = `600 ${Math.round(12 * dpr)}px "Pixelify Sans", monospace`
    ctx.textAlign = 'center'
    board.forEach((row, i) => {
      if (!row.office) return
      const b = buildingById(row.office.split(':')[1]!)
      if (!b || b.map !== this.map.id) return
      const [sx, sy] = this.renderer.mapToScreen((b.x + b.w / 2) * TILE, b.y * TILE)
      const x = sx * dpr
      const y = sy * dpr
      if (x < -200 || y < -40 || x > c.width + 200 || y > c.height + 40) return
      const label = `#${i + 1} ${row.name}`
      const w = ctx.measureText(label).width + 14 * dpr
      ctx.fillStyle = '#122522'
      ctx.fillRect(x - w / 2 - 2 * dpr, y - 20 * dpr, w + 4 * dpr, 20 * dpr)
      ctx.fillStyle = i === 0 ? '#ff9a4d' : '#c65f2a'
      ctx.fillRect(x - w / 2, y - 18 * dpr, w, 16 * dpr)
      ctx.fillStyle = '#122522'
      ctx.fillText(label, x, y - 6 * dpr)
    })
    ctx.restore()
  }

  /** Your home and office from the street: a plate on the door and, when you're near, a pin bobbing over it. */
  private drawMine(now: number): void {
    const co = this.company
    const mine: [PinKind, string, string | null | undefined][] = [['home', 'Your home', this.player?.home], ['office', 'Your office', co?.office], ...(co?.extraOffices ?? []).map((id): [PinKind, string, string] => ['office', 'Your office', id])]
    const c = this.renderer.canvas
    const ctx = c.getContext('2d')!
    const dpr = c.width / c.clientWidth
    const tx = this.me.x / TILE
    const ty = this.me.y / TILE
    for (const [kind, label, unit] of mine) {
      if (!unit) continue
      const b = buildingById(unit.split(':')[1]!)
      if (!b?.door || b.map !== this.map.id) continue
      const [sx, sy] = this.renderer.mapToScreen(b.door.x * TILE + 16, b.door.y * TILE)
      const x = sx * dpr
      const y = sy * dpr
      if (x < -80 || y < -140 || x > c.width + 80 || y > c.height + 40) continue
      ctx.save()
      ctx.font = `700 ${Math.round(11 * dpr)}px "Pixelify Sans", monospace`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const w = ctx.measureText(label).width + 12 * dpr
      const h = 16 * dpr
      const top = y - h - 2 * dpr
      ctx.fillStyle = '#0b1a17'
      ctx.fillRect(x - w / 2 - 2 * dpr, top - 2 * dpr, w + 4 * dpr, h + 4 * dpr)
      ctx.fillStyle = PIN_COLOR[kind]
      ctx.fillRect(x - w / 2, top, w, h)
      ctx.fillStyle = kind === 'office' ? '#ffffff' : '#0b1a17'
      ctx.fillText(label, x, top + h / 2 + dpr)
      ctx.restore()
      // The pin only nearby; and the objective's arrow already marks the door it points at.
      const tg = this.target
      if (Math.hypot(b.door.x - tx, b.door.y - ty) > 48 || (tg && Math.abs(tg.x - (b.door.x * TILE + 16)) < 1 && Math.abs(tg.y - (b.door.y * TILE + 16)) < 1)) continue
      drawPin(ctx, kind, x, top - 6 * dpr + Math.sin(now / 260) * 3 * dpr, 1.6 * dpr)
    }
  }

  private drawTarget(now: number): void {
    const tg = this.target
    if (!tg) return
    const c = this.renderer.canvas
    const ctx = c.getContext('2d')!
    const dpr = c.width / c.clientWidth
    const [sx, sy] = this.renderer.mapToScreen(tg.x, tg.y)
    const x = sx * dpr
    const y = sy * dpr
    const pad = 40 * dpr
    const onScreen = x > pad && y > pad && x < c.width - pad && y < c.height - pad
    const col = tg.story ? '#ffd166' : '#ff9a4d'
    ctx.save()
    if (onScreen) {
      const bob = Math.sin(now / 200) * 5 * dpr
      ctx.fillStyle = col
      ctx.strokeStyle = '#1c1626'
      ctx.lineWidth = 2 * dpr
      ctx.beginPath()
      ctx.moveTo(x, y - 30 * dpr + bob)
      ctx.lineTo(x - 10 * dpr, y - 48 * dpr + bob)
      ctx.lineTo(x + 10 * dpr, y - 48 * dpr + bob)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      if (tg.story) {
        const label = tg.label.length > 26 ? `${tg.label.slice(0, 25)}…` : tg.label
        ctx.font = `700 ${Math.round(11 * dpr)}px "Pixelify Sans", monospace`
        ctx.textAlign = 'center'
        ctx.fillStyle = '#fff'
        ctx.strokeStyle = '#1c1626'
        ctx.lineWidth = 3 * dpr
        ctx.strokeText(label, x, y - 58 * dpr + bob)
        ctx.fillText(label, x, y - 58 * dpr + bob)
      }
    } else {
      const cx = c.width / 2
      const cy = c.height / 2
      const ang = Math.atan2(y - cy, x - cx)
      const r = Math.min(c.width, c.height) / 2 - pad
      const ex = cx + Math.cos(ang) * r
      const ey = cy + Math.sin(ang) * r
      ctx.translate(ex, ey)
      ctx.rotate(ang)
      ctx.fillStyle = col
      ctx.strokeStyle = '#1c1626'
      ctx.lineWidth = 2 * dpr
      ctx.beginPath()
      ctx.moveTo(16 * dpr, 0)
      ctx.lineTo(-8 * dpr, -11 * dpr)
      ctx.lineTo(-8 * dpr, 11 * dpr)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.rotate(-ang)
      ctx.font = `${Math.round(11 * dpr)}px "Pixelify Sans", monospace`
      ctx.textAlign = 'center'
      ctx.fillStyle = '#fff'
      ctx.strokeStyle = '#1c1626'
      ctx.lineWidth = 3 * dpr
      const label = tg.label.length > 26 ? `${tg.label.slice(0, 25)}…` : tg.label
      ctx.strokeText(label, 0, -18 * dpr)
      ctx.fillText(label, 0, -18 * dpr)
    }
    ctx.restore()
  }
}

const doorIndex = new WeakMap<GameMap, Map<number, Door>>()
/** The door on a tile (indexed once per map: the city has tens of thousands). */
function doorAt(map: GameMap, tx: number, ty: number): Door | undefined {
  let idx = doorIndex.get(map)
  if (!idx) {
    idx = new Map()
    for (const d of map.doors) if (!idx.has(d.y * map.w + d.x)) idx.set(d.y * map.w + d.x, d)
    doorIndex.set(map, idx)
  }
  return idx.get(ty * map.w + tx)
}

/** Cuts a tile path's corners where a straight walk is clear, so clicking to walk looks natural. */
function smoothPath(map: GameMap, a: Actor, path: [number, number][]): [number, number][] {
  if (path.length < 3) return path
  const out: [number, number][] = []
  const probe = { ...a, ghost: false, ride: null }
  let fromX = a.x
  let fromY = a.y
  let i = 0
  while (i < path.length) {
    // The furthest point (up to 12 ahead) reachable in a straight line.
    let j = Math.min(path.length - 1, i + 12)
    for (; j > i; j--) {
      const gx = path[j]![0] * TILE + TILE / 2
      const gy = path[j]![1] * TILE + TILE / 2 + 4
      if (straight(map, probe, fromX, fromY, gx, gy)) break
    }
    out.push(path[j]!)
    fromX = path[j]![0] * TILE + TILE / 2
    fromY = path[j]![1] * TILE + TILE / 2 + 4
    i = j + 1
  }
  return out
}

function straight(map: GameMap, probe: Actor, x0: number, y0: number, x1: number, y1: number): boolean {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 8)
  for (let k = 1; k <= n; k++) if (blocked(map, probe, x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n)) return false
  return true
}

/** Stops on a line, [id, name], for the transit panel (DART and ferries come from the map). */
export function transitStops(line: 'muni' | 'ferry'): [string, string][] {
  return allStations()
    .filter((s) => s.line === line || s.lines?.includes(line))
    .map((s): [string, string] => [s.id, s.id === 'alcatraz_dock' ? `${s.name} ($45 tour)` : s.name])
    .sort((a, b) => a[1].localeCompare(b[1]))
}

/** Breadth-first search along streets and sidewalks (cars stay on the road). */
function roadPath(map: GameMap, city: City, sx: number, sy: number, tx: number, ty: number): [number, number][] | null {
  const { w, h } = map
  const ok = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && map.cells[y * w + x] === Cell.Open
  // Start and end on the nearest road tiles.
  const near = (x: number, y: number): [number, number] | null => {
    for (let r = 0; r < 12; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const m = city.ground.tileMat(x + dx, y + dy)
          if ((m === 'road' || m === 'walk') && ok(x + dx, y + dy)) return [x + dx, y + dy]
        }
    return null
  }
  const a = near(sx, sy)
  const b = near(tx, ty)
  if (!a || !b) return null
  const prev = new Int32Array(w * h).fill(-1)
  const q = new Int32Array(w * h)
  let head = 0
  let tail = 0
  const start = a[1] * w + a[0]
  const goal = b[1] * w + b[0]
  prev[start] = start
  q[tail++] = start
  while (head < tail) {
    const cur = q[head++]!
    if (cur === goal) break
    const cx = cur % w
    const cy = (cur / w) | 0
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const ni = ny * w + nx
      if (prev[ni] !== -1) continue
      const m = city.ground.tileMat(nx, ny)
      if (m !== 'road' && m !== 'walk') continue
      prev[ni] = cur
      q[tail++] = ni
    }
  }
  if (prev[goal] === -1) return null
  const out: [number, number][] = []
  for (let k = goal; k !== start; k = prev[k]!) out.push([k % w, (k / w) | 0])
  out.reverse()
  // Smooth: keep corners only.
  return out.filter((_, i) => i === out.length - 1 || i % 2 === 0)
}


// ui: one money format, the server's (engine/math.ts).
export const money = formatMoney

export function report(r: { ok: boolean; msg?: string }): void {
  if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
}

/** The player's look with what they're wearing on top. */
export function wornLook(p: Player): Player['look'] {
  const look = { ...p.look, extras: [...(p.look.extras ?? [])] }
  for (const id of p.wearing) {
    const patch = itemDef(id)?.wear?.patch
    if (!patch) continue
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'extras') look.extras = [...new Set([...(look.extras ?? []), ...(v as string[])])] as typeof look.extras
      else (look as Record<string, unknown>)[k] = v
    }
  }
  return look
}

/** Why you can't walk out of jail: bail you can pay, or (busted, or a sentence) a short wait. */
function custody(j: { charge: string; bail: number }): string {
  return `You're in custody: ${j.charge}. ${j.bail > 0 && j.bail < 1e9 ? `Pay bail (${money(j.bail)}) from your phone, or argue your case before the judge.` : 'Wait it out: it won’t be long.'}`
}

function fmtHour(h: number): string {
  const hh = h % 24
  return `${hh % 12 === 0 ? 12 : hh % 12}${hh < 12 ? 'am' : 'pm'}`
}

// ui: offers show in the dialog itself, and in Gmail.
function dealLine(kind: string): string {
  return kind === 'invest' ? 'Investment offer: accept it below.' : kind === 'buy' ? 'They want to buy: accept it below.' : kind === 'hire' ? 'They want to join: accept it below.' : kind === 'job' ? 'Job offer: accept it below.' : 'New offer: accept it below.'
}

function workLine(c: Company | null): string {
  const lines = ['*typing furiously*', 'git push --force', 'Fixing one bug, making two.', 'Just one more feature…', 'Shipping it.', 'Why does this work?', 'Refactoring.', `Building ${c?.name ?? 'the thing'}…`]
  return lines[Math.floor(Math.random() * lines.length)]!
}

function lookLine(kind: string): string {
  const lines: Record<string, string> = {
    telescope: 'Through the fog: the bridge, the bats, a Waymo stuck on Elm Street.',
    tv_stand: 'A founder podcast is on. They are discussing founder podcasts.',
    monitor_wall: 'A dashboard. Every line goes up and to the right. Suspicious.',
    aquarium: 'The fish seem calm. You envy them.',
    expo_booth: '"AI-native, cloud-first, agentic." The booth person stares into the distance.',
  }
  return lines[kind] ?? 'You take a good look.'
}

/** Something a stranger says out loud: the model's lines for this moment when there are any. */
function overheard(id: string, now: number): string {
  const lines = getUi().chatter
  const h = hash01(hashStr(id), now | 0)
  if (lines.length && h < 0.85) return lines[Math.floor(hash01(hashStr(id), (now | 0) + 1) * lines.length)]!
  return ambientLine(id, now | 0)
}
