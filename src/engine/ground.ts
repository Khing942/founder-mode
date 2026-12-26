// Outdoor ground from vector shapes, built for city-sized maps (thousands of tiles a side). A world
// describes land, water, parks and plazas as polygons and streets, paths and tracks as polylines
// with widths. Areas are rasterised onto a 16 px grid (with a little noise so edges look hand-drawn);
// streets stay analytic so diagonals, curbs and crosswalks stay crisp, found through a bucket grid.
// Each tile also gets a class (road, sidewalk, path, track, water, land) for walkability and for
// placing buildings, and any region can be painted per pixel at full or reduced resolution.

import { type Color, type Pix, hex, mix, rgb, shade } from './art/pix'
import { clamp, hash, noise2 } from './math'
import { Cell, type GroundPainter, TILE } from './types'

export const MAT = {
  water: 0,
  sand: 1,
  grass: 2,
  lawn: 3,
  dry: 4,
  forest: 5,
  dirt: 6,
  plaza: 7,
  sidewalk: 8,
  asphalt: 9,
  yard: 10,
  rail: 11,
  pier: 12,
  court: 13,
  rock: 14,
  garden: 15,
  brick: 16,
  turf: 17,
  rubber: 18,
  concrete: 19,
  marsh: 20,
  flowers: 21,
  scrub: 22,
  fairway: 23,
  backyard: 24,
  /** A sandstone bluff's face (Fort Funston, Baker Beach). */
  bluff: 25,
} as const
export type Mat = (typeof MAT)[keyof typeof MAT]

/** Raster value for land no area covers: the base grid says what it is. */
const BASE = 255

/** A filled polygon in tile coordinates ([x0, y0, x1, y1, ...]), painted in list order. */
export interface AreaFeature {
  pts: readonly number[]
  mat: Mat
  /** Paint only over land (a park stops at the shore). */
  onLand?: boolean
  /**
   * Exact straight edges (a pier deck, a seawall), with the deck's face and pilings where it drops
   * to the water: no hand-drawn wobble. Painted after every other area.
   */
  crisp?: boolean
  /** Lines painted on a crisp area along its long axis: a tennis or a basketball court. */
  lines?: 'tennis' | 'basketball'
}

/** A crisp area in map pixels: its outline, bounding box and (for courts) its long axis. */
interface Crisp {
  pts: Float64Array
  mat: Mat
  /** Laid over the water (a deck), so it gets a kerb where it meets it. */
  deck: boolean
  x0: number
  y0: number
  x1: number
  y1: number
  lines?: 'tennis' | 'basketball'
  box?: { cx: number; cy: number; ux: number; uy: number; hl: number; hw: number }
}

/** The narrowest box round a polygon: centre, unit axis along its length, half length and half width. */
export function narrowBox(pts: ArrayLike<number>): NonNullable<Crisp['box']> {
  let best = { cx: 0, cy: 0, ux: 1, uy: 0, hl: 0, hw: 0 }
  let area = Infinity
  for (let deg = 0; deg < 180; deg++) {
    const c = Math.cos((deg * Math.PI) / 180)
    const s = Math.sin((deg * Math.PI) / 180)
    let u0 = Infinity
    let u1 = -Infinity
    let v0 = Infinity
    let v1 = -Infinity
    for (let i = 0; i < pts.length; i += 2) {
      const u = pts[i]! * c + pts[i + 1]! * s
      const v = -pts[i]! * s + pts[i + 1]! * c
      u0 = Math.min(u0, u)
      u1 = Math.max(u1, u)
      v0 = Math.min(v0, v)
      v1 = Math.max(v1, v)
    }
    if ((u1 - u0) * (v1 - v0) >= area - 1e-6) continue
    area = (u1 - u0) * (v1 - v0)
    const cu = (u0 + u1) / 2
    const cv = (v0 + v1) / 2
    const long = u1 - u0 >= v1 - v0
    best = { cx: cu * c - cv * s, cy: cu * s + cv * c, ux: long ? c : -s, uy: long ? s : c, hl: Math.max(u1 - u0, v1 - v0) / 2, hw: Math.min(u1 - u0, v1 - v0) / 2 }
  }
  return best
}

const LINE = hex('#eef0ea')

/** A court's colour at a point `u` px along its axis and `v` across from its centre, in a box of half length `hl`, half width `hw`. */
function court(kind: 'tennis' | 'basketball', u: number, v: number, hl: number, hw: number): Color {
  const au = Math.abs(u)
  const av = Math.abs(v)
  const on = (d: number) => Math.abs(d) < 0.7
  if (kind === 'tennis') {
    // 23.77 m by 10.97 m, the net across the middle.
    const L = Math.min(hl - 3, (hw - 3) * 2.167)
    const W = L / 2.167
    if (au < 1.5 && av <= W + 3) return av > W + 1.5 ? hex('#3a3e3c') : au < 0.5 ? LINE : hex('#2a302e')
    const inside = au <= L + 0.7 && av <= W + 0.7
    if (inside && (on(au - L) || on(av - W) || (on(av - W * 0.75) && au <= L) || (on(au - L * 0.5385) && av <= W * 0.75) || (on(v) && au <= L * 0.5385) || (on(v) && au > L - 2.5))) return LINE
    return inside ? hex('#5b9a6c') : hex('#3f7656')
  }
  // 28 m by 15 m: keys, the centre circle, three-point arcs, backboards and rims.
  const L = Math.min(hl - 3, (hw - 3) * 1.867)
  const W = L / 1.867
  const m = L / 14
  const inside = au <= L + 0.7 && av <= W + 0.7
  if (!inside) return hex('#5d6970')
  const hoop = L - 1.575 * m
  const dh = Math.hypot(au - hoop, v)
  if (Math.abs(au - (L - 1.2 * m)) < 1 && av <= 0.9 * m) return LINE
  if (Math.abs(dh - Math.max(2, 0.3 * m)) < 0.8) return hex('#e8682a')
  const key = au >= L - 5.8 * m && av <= 2.45 * m
  if (on(au - L) || on(av - W) || on(u) || on(Math.hypot(u, v) - 1.8 * m)) return LINE
  if ((key && (on(av - 2.45 * m) || on(au - (L - 5.8 * m)))) || (au < L - 5.8 * m && on(Math.hypot(au - (L - 5.8 * m), v) - 1.8 * m))) return LINE
  if ((av <= 6.6 * m && on(dh - 6.75 * m) && au <= hoop) || (on(av - 6.6 * m) && au > hoop - 1.41 * m)) return LINE
  return key ? hex('#a8543c') : hex('#4d6f8c')
}

export type RoadStyle = 'street' | 'arterial' | 'boulevard' | 'path' | 'highway' | 'bridge' | 'rail' | 'alley' | 'bikeway' | 'pedestrian'

/** A street, path or track along a polyline in tile coordinates. */
export interface RoadFeature {
  pts: readonly number[]
  /** Width of the paved surface, tiles. */
  w: number
  /** Width of the sidewalk on each side, tiles. */
  walk: number
  style: RoadStyle
  name?: string
  /** Paint cable car tracks or light rail in the roadway. */
  tracks?: boolean
  /** Finer kind: 'motorway', 'residential', 'footway', 'steps', 'cycleway', 'track', 'light_rail', 'tram'... */
  kind?: string
  /** Drawn over lower roads: raised freeways and bridges. */
  z?: number
  /**
   * Raised on a viaduct or a bridge: the deck's height over the ground, px. Its side, the columns
   * under it and its shadow show below it; where it touches down on a road that isn't raised it
   * ramps to the ground.
   */
  deck?: number
  /** A bridge's steel truss along the deck's side (its colour); a viaduct's side is concrete. */
  truss?: string
  /** One carriageway of a divided road, or a one-way street: no centre line. */
  oneway?: boolean
}

/** Which surface draws over which: streets, then freeways, and raised decks over both. */
const level = (r: RoadFeature) => (r.z ?? 0) + (r.deck ? 4 : 0)

export interface GroundDef {
  w: number
  h: number
  /** Polygons of land (everything else is water). */
  land: readonly (readonly number[])[]
  areas: readonly AreaFeature[]
  roads: readonly RoadFeature[]
  /** Material for land no area covers. */
  base: Mat
  /** Optional per-region base material: one per `scale` x `scale` tiles, row-major, `w` wide. */
  baseGrid?: { mats: Uint8Array; w: number; scale: number }
  seed: number
  /** Water further than this many tiles from land is too deep to swim in. */
  swimReach?: number
  /** Height of the land in metres, one value per `scale` x `scale` tiles: hill shading and contours. */
  elevation?: { data: Float32Array; w: number; h: number; scale: number }
}

/** What a tile is, for walking and building. */
export const TC = { land: 0, road: 1, walk: 2, path: 3, rail: 4, water: 5 } as const
/** Junctions whose crosswalks are painted as rainbows (tile centre and radius), filled in by the world. */
export const RAINBOW_CROSSINGS: { x: number; y: number; r: number }[] = [] // lm:
const RAINBOW = ['#e0402a', '#f08a2a', '#f2d23a', '#3a9a4a', '#2a6ac8', '#7a3a9a'].map((c) => hex(c))
const rainbowAt = (x: number, y: number) => RAINBOW_CROSSINGS.some((c) => Math.abs(x / TILE - c.x) < c.r && Math.abs(y / TILE - c.y) < c.r)

const CELL = 16 // px per raster cell
const PER_TILE = TILE / CELL
const BUCKET = 8 // tiles per road bucket
/** How far a crisp area's face drops to the water, px (the face, then the pilings). */
const FACE = 5
const PILES = 4
/**
 * Raised decks. The deck is drawn where the road is; the ground under it shows below its south
 * edge (the 3/4 view): the deck's side, then the shaded ground and its columns, then its shadow,
 * cast down and to the right (the light is from the upper left).
 */
const DECK = {
  /** The side's depth, px: a concrete girder, or a bridge's truss. */
  side: 6,
  truss: 10,
  /** The shadow's offset per pixel of height, and its soft edge (px). */
  shadowX: 0.75,
  shadowY: 1.45,
  soft: 5,
  /** Columns: how far apart along the road, px, and half their width. */
  pier: 96,
  pierHalf: 3.5,
  /** Ends that touch down ramp over this much of the road (px, at most). */
  ramp: 6 * TILE,
} as const
/** How far below its edge a deck's shadow reaches, per pixel of its height. */
const DECK_DROP = Math.hypot(DECK.shadowX, DECK.shadowY)
const DRIVE =new Set<RoadStyle>(['street', 'arterial', 'boulevard', 'highway', 'bridge', 'alley'])
/** The streets traffic drives: the big ones (the rest stay calm). */
const TRAFFIC = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary'])

export interface RoadHit {
  road: RoadFeature
  /** Distance from the centre line, px (signed: left negative). */
  off: number
  /** Distance along the road, px. */
  along: number
  /** Distance to the nearest crossing on this segment, px, and that road's half width. */
  cross: number
  crossHalf: number
  /** In the rounded end of a road (past its first or last point). */
  end?: boolean
}

export interface Segment {
  ax: number
  ay: number
  bx: number
  by: number
  len: number
  road: RoadFeature
}

/** Building roofs for zoomed-out painting: who owns each tile (index + 1) and their colours. */
export interface Roofs {
  owner: Int32Array
  roof: Uint32Array
  wall: Uint32Array
}

export class VectorGround implements GroundPainter {
  readonly w: number
  readonly h: number
  /** Area material per 16 px cell (BASE: the base grid's material). */
  readonly raster: Uint8Array
  readonly rw: number
  readonly rh: number
  /** Base material per tile. */
  readonly baseMat: Uint8Array
  /** Tiles from each water tile to land (capped at 255). */
  readonly depth: Uint8Array
  /** Tile class (TC) and the road that set it (-1 for none). */
  readonly tcls: Uint8Array
  readonly troad: Int32Array
  readonly def: GroundDef
  roofs: Roofs | null = null
  // Crisp areas: their outlines, which road buckets they touch, and what each raster cell held before them.
  private readonly crisp: Crisp[] = []
  private crispBucket: Uint8Array | null = null
  private readonly crispLists = new Map<number, number[]>()
  private readonly crispUnder = new Map<number, number>()
  // Segments, struct-of-arrays, in px.
  private readonly sax: Float32Array
  private readonly say: Float32Array
  private readonly sbx: Float32Array
  private readonly sby: Float32Array
  private readonly slen: Float32Array
  private readonly sstart: Float32Array
  private readonly sroad: Int32Array
  private readonly scap: Uint8Array
  private readonly nseg: number
  // Crossings per segment (CSR): distance along and the other road's half width, px.
  private cstart!: Int32Array
  private cat!: Float32Array
  private chalf!: Float32Array
  // Segments per bucket (CSR).
  private readonly bw: number
  private readonly bh: number
  private bstart!: Int32Array
  private bseg!: Int32Array
  private readonly nearBuf = new Int32Array(256)
  private readonly pavedBuf = new Int32Array(8)
  private readonly pavedLvl = new Int8Array(8)
  private trafficSegs: Segment[] | null = null
  private driveSegs: Segment[] | null = null
  // Raised decks, per road: length, and how far each end ramps down to the ground (0: it meets another deck), px.
  private readonly dlen: Float32Array
  private readonly dramp0: Float32Array
  private readonly dramp1: Float32Array

  constructor(def: GroundDef) {
    this.def = def
    this.w = def.w
    this.h = def.h
    this.rw = def.w * PER_TILE
    this.rh = def.h * PER_TILE
    this.raster = new Uint8Array(this.rw * this.rh) // 0 = water
    for (const poly of def.land) this.fill(poly, BASE as Mat)
    for (const a of def.areas) if (!a.crisp) this.fill(a.pts, a.mat, a.onLand)
    for (const a of def.areas) if (a.crisp) this.addCrisp(a)
    this.baseMat = new Uint8Array(this.w * this.h).fill(def.base)
    const bg = def.baseGrid
    if (bg)
      for (let ty = 0; ty < this.h; ty++) {
        const row = Math.floor(ty / bg.scale) * bg.w
        for (let tx = 0; tx < this.w; tx++) this.baseMat[ty * this.w + tx] = bg.mats[row + Math.floor(tx / bg.scale)] ?? def.base
      }
    // Segments.
    let n = 0
    for (const r of def.roads) n += Math.max(0, r.pts.length / 2 - 1)
    this.sax = new Float32Array(n)
    this.say = new Float32Array(n)
    this.sbx = new Float32Array(n)
    this.sby = new Float32Array(n)
    this.slen = new Float32Array(n)
    this.sstart = new Float32Array(n)
    this.sroad = new Int32Array(n)
    this.scap = new Uint8Array(n)
    let si = 0
    def.roads.forEach((r, ri) => {
      let start = 0
      for (let i = 0; i + 3 < r.pts.length; i += 2) {
        const ax = r.pts[i]! * TILE
        const ay = r.pts[i + 1]! * TILE
        const bx = r.pts[i + 2]! * TILE
        const by = r.pts[i + 3]! * TILE
        const len = Math.hypot(bx - ax, by - ay)
        if (len < 0.5) continue
        this.sax[si] = ax
        this.say[si] = ay
        this.sbx[si] = bx
        this.sby[si] = by
        this.slen[si] = len
        this.sstart[si] = start
        this.sroad[si] = ri
        const closed = r.pts[0] === r.pts[r.pts.length - 2] && r.pts[1] === r.pts[r.pts.length - 1]
        this.scap[si] = closed ? 0 : (i === 0 ? 1 : 0) | (i + 4 >= r.pts.length ? 2 : 0)
        start += len
        si++
      }
    })
    this.nseg = si
    this.bw = Math.ceil(def.w / BUCKET)
    this.bh = Math.ceil(def.h / BUCKET)
    this.index()
    this.roundJoins()
    this.findCrossings()
    this.dlen = new Float32Array(def.roads.length)
    this.dramp0 = new Float32Array(def.roads.length)
    this.dramp1 = new Float32Array(def.roads.length)
    this.ramps()
    this.tcls = new Uint8Array(this.w * this.h)
    this.troad = new Int32Array(this.w * this.h).fill(-1)
    this.classify()
    this.depth = this.waterDepth()
    if (def.elevation) this.terrain(def.elevation)
  }

  /** Fills a crisp area onto the raster (so tiles classify by it) and keeps its exact outline for painting. */
  private addCrisp(a: AreaFeature): void {
    const k = this.crisp.length
    const pts = new Float64Array(a.pts.length)
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (let i = 0; i < a.pts.length; i += 2) {
      pts[i] = a.pts[i]! * TILE
      pts[i + 1] = a.pts[i + 1]! * TILE
      x0 = Math.min(x0, pts[i]!)
      x1 = Math.max(x1, pts[i]!)
      y0 = Math.min(y0, pts[i + 1]!)
      y1 = Math.max(y1, pts[i + 1]!)
    }
    this.crisp.push({ pts, mat: a.mat, deck: !a.onLand, x0, y0, x1, y1, lines: a.lines, box: a.lines ? narrowBox(pts) : undefined })
    // Remember what the cells held before (the wobbly ground around it still shows that).
    const pad = CELL * 2
    for (let cy = Math.max(0, Math.floor((y0 - pad) / CELL)); cy <= Math.min(this.rh - 1, Math.floor((y1 + pad) / CELL)); cy++)
      for (let cx = Math.max(0, Math.floor((x0 - pad) / CELL)); cx <= Math.min(this.rw - 1, Math.floor((x1 + pad) / CELL)); cx++) {
        const i = cy * this.rw + cx
        if (!this.crispUnder.has(i)) this.crispUnder.set(i, this.raster[i]!)
      }
    this.fill(a.pts, a.mat, a.onLand)
    const bw = Math.ceil(this.w / BUCKET)
    this.crispBucket ??= new Uint8Array(bw * Math.ceil(this.h / BUCKET))
    const reach = pad + FACE + PILES
    for (let by = Math.max(0, Math.floor((y0 - reach) / TILE / BUCKET)); by <= Math.floor((y1 + reach) / TILE / BUCKET); by++)
      for (let bx = Math.max(0, Math.floor((x0 - reach) / TILE / BUCKET)); bx <= Math.floor((x1 + reach) / TILE / BUCKET); bx++) {
        if (bx >= bw || by * bw + bx >= this.crispBucket.length) continue
        const b = by * bw + bx
        this.crispBucket[b] = 1
        const list = this.crispLists.get(b)
        if (list) list.push(k)
        else this.crispLists.set(b, [k])
      }
  }

  /** The crisp areas near a map pixel, or null. */
  private crispNear(px: number, py: number): number[] | null {
    if (!this.crispBucket) return null
    const bx = Math.floor(px / TILE / BUCKET)
    const by = Math.floor(py / TILE / BUCKET)
    const bw = Math.ceil(this.w / BUCKET)
    if (bx < 0 || by < 0 || bx >= bw || !this.crispBucket[by * bw + bx]) return null
    return this.crispLists.get(by * bw + bx) ?? null
  }

  /** The last crisp area (in paint order) holding a map pixel, or -1. */
  private crispHit(list: readonly number[], px: number, py: number): number {
    let hit = -1
    for (const k of list) {
      const c = this.crisp[k]!
      if (px < c.x0 || px > c.x1 || py < c.y0 || py > c.y1) continue
      const p = c.pts
      let inside = false
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const yi = p[i + 1]!
        const yj = p[j + 1]!
        if (yi > py !== yj > py && px < p[i]! + ((py - yi) / (yj - yi)) * (p[j]! - p[i]!)) inside = !inside
      }
      if (inside && k > hit) hit = k
    }
    return hit
  }

  /** Scanline-fills a tile-space polygon onto the raster. */
  private fill(pts: readonly number[], mat: Mat, onLand = false): void {
    const n = pts.length / 2
    let minY = Infinity
    let maxY = -Infinity
    for (let i = 0; i < n; i++) {
      minY = Math.min(minY, pts[i * 2 + 1]!)
      maxY = Math.max(maxY, pts[i * 2 + 1]!)
    }
    const y0 = Math.max(0, Math.floor(minY * PER_TILE))
    const y1 = Math.min(this.rh - 1, Math.ceil(maxY * PER_TILE))
    const xs: number[] = []
    for (let cy = y0; cy <= y1; cy++) {
      const py = (cy + 0.5) / PER_TILE
      xs.length = 0
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = pts[i * 2 + 1]!
        const yj = pts[j * 2 + 1]!
        if (yi > py !== yj > py) xs.push(pts[i * 2]! + ((py - yi) / (yj - yi)) * (pts[j * 2]! - pts[i * 2]!))
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(0, Math.round(xs[k]! * PER_TILE))
        const b = Math.min(this.rw, Math.round(xs[k + 1]! * PER_TILE))
        if (a >= b) continue
        const row = cy * this.rw
        if (!onLand) this.raster.fill(mat, row + a, row + b)
        else for (let i = row + a; i < row + b; i++) if (this.raster[i] !== MAT.water) this.raster[i] = mat
      }
    }
  }

  /** Reach of a road from its centre line, tiles: pavement plus sidewalk, and a deck's side and shadow below it. */
  private reach(r: RoadFeature): number {
    return r.w / 2 + r.walk + (r.deck ? (r.deck * DECK_DROP + DECK.soft) / TILE : 0)
  }

  /**
   * Which end of each raised road ramps down to the ground: one that no other deck carries on from
   * (a deck just past its end), so twin carriageways that end side by side both come down.
   */
  private ramps(): void {
    const roads = this.def.roads
    for (let s = 0; s < this.nseg; s++) {
      const ri = this.sroad[s]!
      this.dlen[ri] = Math.max(this.dlen[ri]!, this.sstart[s]! + this.slen[s]!)
    }
    const held = (ri: number, ex: number, ey: number, fx: number, fy: number) => {
      // A point a little past the end (tiles), away from the road.
      const d = Math.hypot(ex - fx, ey - fy) || 1
      const px = (ex + ((ex - fx) / d) * 0.75) * TILE
      const py = (ey + ((ey - fy) / d) * 0.75) * TILE
      const tx = Math.floor(px / TILE)
      const ty = Math.floor(py / TILE)
      if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return true
      const b = Math.floor(ty / BUCKET) * this.bw + Math.floor(tx / BUCKET)
      for (let k = this.bstart[b]!; k < this.bstart[b + 1]!; k++) {
        const o = this.bseg[k]!
        const or = roads[this.sroad[o]!]!
        if (this.sroad[o] !== ri && or.deck && this.dist(o, px, py) <= (or.w / 2 + or.walk) * TILE) return true
      }
      return false
    }
    roads.forEach((r, ri) => {
      const p = r.pts
      const n = p.length
      if (!r.deck || n < 4 || (p[0] === p[n - 2] && p[1] === p[n - 1])) return
      const ramp = clamp(this.dlen[ri]! * 0.35, TILE, DECK.ramp)
      if (!held(ri, p[0]!, p[1]!, p[2]!, p[3]!)) this.dramp0[ri] = ramp
      if (!held(ri, p[n - 2]!, p[n - 1]!, p[n - 4]!, p[n - 3]!)) this.dramp1[ri] = ramp
    })
  }

  /** How high a road's deck stands `along` px from its start: 0 off decks, lower where it ramps down. */
  private deckAt(ri: number, along: number): number {
    const h = this.def.roads[ri]!.deck ?? 0
    if (h <= 0) return 0
    let k = 1
    const a = this.dramp0[ri]!
    const b = this.dramp1[ri]!
    if (a > 0) k = Math.min(k, along / a)
    if (b > 0) k = Math.min(k, (this.dlen[ri]! - along) / b)
    return k <= 0 ? 0 : h * k * k * (3 - 2 * k)
  }

  private index(): void {
    const nb = this.bw * this.bh
    const count = new Int32Array(nb + 1)
    const visit = (fn: (b: number, s: number) => void) => {
      for (let s = 0; s < this.nseg; s++) {
        const r = this.def.roads[this.sroad[s]!]!
        const pad = (this.reach(r) + 1) * TILE
        const x0 = Math.max(0, Math.floor((Math.min(this.sax[s]!, this.sbx[s]!) - pad) / TILE / BUCKET))
        const x1 = Math.min(this.bw - 1, Math.floor((Math.max(this.sax[s]!, this.sbx[s]!) + pad) / TILE / BUCKET))
        const y0 = Math.max(0, Math.floor((Math.min(this.say[s]!, this.sby[s]!) - pad) / TILE / BUCKET))
        const y1 = Math.min(this.bh - 1, Math.floor((Math.max(this.say[s]!, this.sby[s]!) + pad) / TILE / BUCKET))
        // Only buckets the capsule can reach.
        const half = (BUCKET * TILE) / 2
        const lim = pad + half * 1.42
        for (let by = y0; by <= y1; by++)
          for (let bx = x0; bx <= x1; bx++) {
            const cx = bx * BUCKET * TILE + half
            const cy = by * BUCKET * TILE + half
            if (this.dist(s, cx, cy) > lim) continue
            fn(by * this.bw + bx, s)
          }
      }
    }
    visit((b) => count[b + 1]!++)
    for (let i = 0; i < nb; i++) count[i + 1]! += count[i]!
    this.bstart = count.slice()
    this.bseg = new Int32Array(count[nb]!)
    const fillAt = count.slice()
    visit((b, s) => (this.bseg[fillAt[b]!++] = s))
  }

  /**
   * A road ends square only at a real dead end. Where it ends on (or runs into) another street, a
   * ramp or the next piece of a street that changes name, its end is round, so bends don't notch.
   */
  private roundJoins(): void {
    const roads = this.def.roads
    const flat = (r: RoadFeature) => r.style === 'rail' || r.style === 'path' || r.style === 'bikeway'
    for (let s = 0; s < this.nseg; s++) {
      const cap = this.scap[s]!
      if (!cap) continue
      const r = roads[this.sroad[s]!]!
      if (flat(r)) continue
      for (const end of [1, 2]) {
        if (!(cap & end)) continue
        const px = end === 1 ? this.sax[s]! : this.sbx[s]!
        const py = end === 1 ? this.say[s]! : this.sby[s]!
        const tx = Math.floor(px / TILE)
        const ty = Math.floor(py / TILE)
        if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) continue
        const b = Math.floor(ty / BUCKET) * this.bw + Math.floor(tx / BUCKET)
        for (let k = this.bstart[b]!; k < this.bstart[b + 1]!; k++) {
          const o = this.bseg[k]!
          if (this.sroad[o] === this.sroad[s]) continue
          const or = roads[this.sroad[o]!]!
          if (flat(or)) continue
          if (this.dist(o, px, py) <= (or.w / 2) * TILE + 4) {
            this.scap[s] = this.scap[s]! & ~end
            break
          }
        }
      }
    }
  }

  /** Distance from a point to segment s, px (ignoring square ends). */
  private dist(s: number, px: number, py: number): number {
    const ax = this.sax[s]!
    const ay = this.say[s]!
    const dx = this.sbx[s]! - ax
    const dy = this.sby[s]! - ay
    const l2 = dx * dx + dy * dy
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const x = ax + dx * t - px
    const y = ay + dy * t - py
    return Math.sqrt(x * x + y * y)
  }

  private findCrossings(): void {
    const lists: number[][] = []
    const seen = new Set<number>()
    const roads = this.def.roads
    const flat = (r: RoadFeature) => r.style === 'rail' || r.style === 'path' || r.style === 'bikeway'
    for (let b = 0; b < this.bw * this.bh; b++) {
      const s0 = this.bstart[b]!
      const s1 = this.bstart[b + 1]!
      for (let i = s0; i < s1; i++)
        for (let j = i + 1; j < s1; j++) {
          let a = this.bseg[i]!
          let c = this.bseg[j]!
          if (this.sroad[a] === this.sroad[c]) continue
          if (a > c) [a, c] = [c, a]
          const key = a * this.nseg + c
          if (seen.has(key)) continue
          seen.add(key)
          const ra = roads[this.sroad[a]!]!
          const rc = roads[this.sroad[c]!]!
          if (flat(ra) || flat(rc) || level(ra) !== level(rc)) continue
          const hit = this.intersect(a, c, (rc.w / 2) * TILE + 6, (ra.w / 2) * TILE + 6)
          if (!hit) continue
          ;(lists[a] ??= []).push(hit[0] * this.slen[a]!, (rc.w / 2) * TILE)
          ;(lists[c] ??= []).push(hit[1] * this.slen[c]!, (ra.w / 2) * TILE)
        }
    }
    this.cstart = new Int32Array(this.nseg + 1)
    for (let s = 0; s < this.nseg; s++) this.cstart[s + 1] = this.cstart[s]! + (lists[s]?.length ?? 0) / 2
    this.cat = new Float32Array(this.cstart[this.nseg]!)
    this.chalf = new Float32Array(this.cstart[this.nseg]!)
    for (let s = 0; s < this.nseg; s++) {
      const l = lists[s]
      if (!l) continue
      for (let k = 0; k < l.length / 2; k++) {
        this.cat[this.cstart[s]! + k] = l[k * 2]!
        this.chalf[this.cstart[s]! + k] = l[k * 2 + 1]!
      }
    }
  }

  /** Where segments a and c cross (fractions along each), letting ends overshoot by `ea`/`ec` px (T-junctions). */
  private intersect(a: number, c: number, ea: number, ec: number): [number, number] | null {
    const dx1 = this.sbx[a]! - this.sax[a]!
    const dy1 = this.sby[a]! - this.say[a]!
    const dx2 = this.sbx[c]! - this.sax[c]!
    const dy2 = this.sby[c]! - this.say[c]!
    const den = dx1 * dy2 - dy1 * dx2
    if (Math.abs(den) < 1e-6) return null
    const ox = this.sax[c]! - this.sax[a]!
    const oy = this.say[c]! - this.say[a]!
    const t = (ox * dy2 - oy * dx2) / den
    const u = (ox * dy1 - oy * dx1) / den
    const ta = ea / this.slen[a]!
    const tc = ec / this.slen[c]!
    if (t < -ta || t > 1 + ta || u < -tc || u > 1 + tc) return null
    return [clamp(t, 0, 1), clamp(u, 0, 1)]
  }

  /** Tile classes: every segment's capsule, scanned row by row; the strongest claim on a tile wins. */
  private classify(): void {
    const { w, h, tcls, troad } = this
    const prio = new Uint8Array(w * h)
    const roads = this.def.roads
    for (let s = 0; s < this.nseg; s++) {
      const r = roads[this.sroad[s]!]!
      const ax = this.sax[s]! / TILE
      const ay = this.say[s]! / TILE
      const bx = this.sbx[s]! / TILE
      const by = this.sby[s]! / TILE
      const half = r.w / 2
      let cls: number
      let inner: number
      let outer: number
      let pIn: number
      let pOut = 0
      if (r.style === 'rail') {
        cls = TC.rail
        inner = Math.max(half, 0.45)
        outer = inner
        pIn = 40
      } else if (r.style === 'path' || r.style === 'bikeway') {
        cls = TC.path
        inner = Math.max(half, 0.45)
        outer = inner
        pIn = 20
      } else {
        cls = TC.road
        inner = Math.max(half, 0.5)
        outer = half + r.walk + 0.1
        pIn = 50 + (r.z ?? 0) * 10 + Math.min(9, Math.round(r.w * 2))
        pOut = 30
      }
      const dx = bx - ax
      const dy = by - ay
      const len = Math.hypot(dx, dy)
      const R = outer
      const ty0 = Math.max(0, Math.floor(Math.min(ay, by) - R - 0.5))
      const ty1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + R))
      for (let ty = ty0; ty <= ty1; ty++) {
        const yc = ty + 0.5
        // The capsule's span on this row: the end discs and the band between them.
        let lo = Infinity
        let hi = -Infinity
        // Both end discs, unrolled: this runs for every row of every segment.
        const ea = R * R - (yc - ay) * (yc - ay)
        if (ea >= 0) {
          const q = Math.sqrt(ea)
          lo = Math.min(lo, ax - q)
          hi = Math.max(hi, ax + q)
        }
        const eb = R * R - (yc - by) * (yc - by)
        if (eb >= 0) {
          const q = Math.sqrt(eb)
          lo = Math.min(lo, bx - q)
          hi = Math.max(hi, bx + q)
        }
        if (len > 1e-6) {
          // |cross| <= R*len and 0 <= dot <= len^2, each linear in x.
          let blo = -Infinity
          let bhi = Infinity
          const c1 = -(yc - ay) * dx - ax * dy // cross = dy*x + c1
          if (Math.abs(dy) < 1e-9) {
            if (Math.abs(c1) > R * len) blo = Infinity
          } else {
            const x1 = (-R * len - c1) / dy
            const x2 = (R * len - c1) / dy
            blo = Math.max(blo, Math.min(x1, x2))
            bhi = Math.min(bhi, Math.max(x1, x2))
          }
          const c2 = (yc - ay) * dy - ax * dx // dot = dx*x + c2
          if (Math.abs(dx) < 1e-9) {
            if (c2 < 0 || c2 > len * len) blo = Infinity
          } else {
            const x1 = -c2 / dx
            const x2 = (len * len - c2) / dx
            blo = Math.max(blo, Math.min(x1, x2))
            bhi = Math.min(bhi, Math.max(x1, x2))
          }
          if (blo <= bhi) {
            lo = Math.min(lo, blo)
            hi = Math.max(hi, bhi)
          }
        }
        if (lo > hi) continue
        const tx0 = Math.max(0, Math.floor(lo))
        const tx1 = Math.min(w - 1, Math.floor(hi))
        for (let tx = tx0; tx <= tx1; tx++) {
          const d = this.dist(s, (tx + 0.5) * TILE, yc * TILE) / TILE
          let p = 0
          let c = 0
          if (d <= inner) {
            p = pIn
            c = cls
          } else if (d <= outer && pOut) {
            p = pOut
            c = TC.walk
          } else continue
          const i = ty * w + tx
          if (p > prio[i]!) {
            prio[i] = p
            tcls[i] = c
            troad[i] = this.sroad[s]!
          }
        }
      }
    }
    // Water where no road claimed it.
    const { rw, raster } = this
    for (let ty = 0; ty < h; ty++)
      for (let tx = 0; tx < w; tx++) {
        const i = ty * w + tx
        if (tcls[i] === TC.land && raster[(ty * PER_TILE + 1) * rw + tx * PER_TILE + 1] === MAT.water) tcls[i] = TC.water
      }
  }

  /** Two-pass chamfer distance, in tiles, from water tiles to the nearest land tile. */
  private waterDepth(): Uint8Array {
    const { w, h, raster, rw } = this
    const d = new Uint8Array(w * h)
    for (let ty = 0; ty < h; ty++)
      for (let tx = 0; tx < w; tx++) d[ty * w + tx] = raster[(ty * PER_TILE + 1) * rw + tx * PER_TILE + 1] === MAT.water ? 255 : 0
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (!d[i]) continue
        let v = d[i]!
        if (x > 0) v = Math.min(v, d[i - 1]! + 1)
        if (y > 0) v = Math.min(v, d[i - w]! + 1)
        if (x > 0 && y > 0) v = Math.min(v, d[i - w - 1]! + 1)
        if (x < w - 1 && y > 0) v = Math.min(v, d[i - w + 1]! + 1)
        d[i] = v
      }
    for (let y = h - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x
        if (!d[i]) continue
        let v = d[i]!
        if (x < w - 1) v = Math.min(v, d[i + 1]! + 1)
        if (y < h - 1) v = Math.min(v, d[i + w]! + 1)
        if (x < w - 1 && y < h - 1) v = Math.min(v, d[i + w + 1]! + 1)
        if (x > 0 && y < h - 1) v = Math.min(v, d[i + w - 1]! + 1)
        d[i] = v
      }
    return d
  }

  // ---------------------------------------------------------------- queries

  private seg(s: number): Segment {
    return { ax: this.sax[s]!, ay: this.say[s]!, bx: this.sbx[s]!, by: this.sby[s]!, len: this.slen[s]!, road: this.def.roads[this.sroad[s]!]! }
  }

  /**
   * The straight pieces of the streets traffic drives (freeways, arterials and collectors), px, in
   * road order. Small streets stay calm; segmentsIn() has every driveable piece near a spot.
   */
  segments(): Segment[] {
    if (!this.trafficSegs) {
      const out: Segment[] = []
      for (let s = 0; s < this.nseg; s++) {
        const r = this.def.roads[this.sroad[s]!]!
        if (DRIVE.has(r.style) && (!r.kind || TRAFFIC.has(r.kind))) out.push(this.seg(s))
      }
      this.trafficSegs = out
    }
    return this.trafficSegs
  }

  /** Every driveable straight piece (px), in road order. */
  allSegments(): Segment[] {
    if (!this.driveSegs) {
      const out: Segment[] = []
      for (let s = 0; s < this.nseg; s++) if (DRIVE.has(this.def.roads[this.sroad[s]!]!.style)) out.push(this.seg(s))
      this.driveSegs = out
    }
    return this.driveSegs
  }

  /** Driveable pieces touching a rectangle of the map, px. */
  segmentsIn(x0: number, y0: number, x1: number, y1: number): Segment[] {
    const out: Segment[] = []
    const seen = new Set<number>()
    const bx0 = Math.max(0, Math.floor(x0 / TILE / BUCKET))
    const bx1 = Math.min(this.bw - 1, Math.floor(x1 / TILE / BUCKET))
    const by0 = Math.max(0, Math.floor(y0 / TILE / BUCKET))
    const by1 = Math.min(this.bh - 1, Math.floor(y1 / TILE / BUCKET))
    for (let by = by0; by <= by1; by++)
      for (let bx = bx0; bx <= bx1; bx++) {
        const b = by * this.bw + bx
        for (let k = this.bstart[b]!; k < this.bstart[b + 1]!; k++) {
          const s = this.bseg[k]!
          if (seen.has(s) || !DRIVE.has(this.def.roads[this.sroad[s]!]!.style)) continue
          seen.add(s)
          out.push(this.seg(s))
        }
      }
    return out
  }

  /** Segments whose reach can touch tile (tx, ty), into nearBuf; returns how many. */
  private near(tx: number, ty: number): number {
    if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return 0
    const b = Math.floor(ty / BUCKET) * this.bw + Math.floor(tx / BUCKET)
    const cx = (tx + 0.5) * TILE
    const cy = (ty + 0.5) * TILE
    let n = 0
    for (let k = this.bstart[b]!; k < this.bstart[b + 1]! && n < this.nearBuf.length; k++) {
      const s = this.bseg[k]!
      const r = this.def.roads[this.sroad[s]!]!
      if (this.dist(s, cx, cy) <= (this.reach(r) + 0.75) * TILE) this.nearBuf[n++] = s
    }
    return n
  }

  /** The road surface under a map pixel, if any (the topmost, then widest, wins). */
  roadAt(px: number, py: number): RoadHit | null {
    const n = this.near(Math.floor(px / TILE), Math.floor(py / TILE))
    let best: RoadHit | null = null
    let bestScore = Infinity
    for (let k = 0; k < n; k++) {
      const s = this.nearBuf[k]!
      const road = this.def.roads[this.sroad[s]!]!
      const hit = this.hitOn(s, px, py)
      if (!hit) continue
      const d = Math.abs(hit.off)
      if (d > (road.w / 2 + road.walk) * TILE) continue
      const onPave = d <= (road.w / 2) * TILE
      const score = (onPave ? 0 : 1000) - (road.z ?? 0) * 100 - road.w * 10 + (road.style === 'path' || road.style === 'rail' || road.style === 'bikeway' ? 500 : 0) + d * 0.01
      if (score < bestScore) {
        bestScore = score
        best = hit
      }
    }
    return best
  }

  /** Where a pixel sits relative to segment s: offset, distance along, nearest crossing. Null past a square end. */
  private hitOn(s: number, px: number, py: number): RoadHit | null {
    const ax = this.sax[s]!
    const ay = this.say[s]!
    const dx = this.sbx[s]! - ax
    const dy = this.sby[s]! - ay
    const len = this.slen[s]!
    const raw = ((px - ax) * dx + (py - ay) * dy) / (len * len)
    const cap = this.scap[s]!
    if ((cap & 1 && raw < 0) || (cap & 2 && raw > 1)) return null
    const t = raw < 0 ? 0 : raw > 1 ? 1 : raw
    const x = ax + dx * t - px
    const y = ay + dy * t - py
    const d = Math.sqrt(x * x + y * y)
    const crossSign = dx * (py - ay) - dy * (px - ax)
    let cd = Infinity
    let ch = 0
    for (let k = this.cstart[s]!; k < this.cstart[s + 1]!; k++) {
      const dd = Math.abs(t * len - this.cat[k]!)
      if (dd < cd) {
        cd = dd
        ch = this.chalf[k]!
      }
    }
    const first = this.sstart[s] === 0
    const last = s + 1 >= this.nseg || this.sroad[s + 1] !== this.sroad[s]
    return { road: this.def.roads[this.sroad[s]!]!, off: crossSign < 0 ? -d : d, along: this.sstart[s]! + t * len, cross: cd, crossHalf: ch, end: (raw < 0 && first) || (raw > 1 && last) }
  }

  /** Raster material at a map pixel, with a little positional noise so area edges look organic. */
  areaAt(px: number, py: number): Mat {
    const near = this.crispNear(px, py)
    if (near) {
      const k = this.crispHit(near, px, py)
      if (k >= 0) return this.crisp[k]!.mat
    }
    const j = hash(px >> 3, py >> 3, this.def.seed)
    const jx = ((j & 15) - 7.5) * 0.9
    const jy = (((j >> 4) & 15) - 7.5) * 0.9
    const cx = clamp(Math.floor((px + jx) / CELL), 0, this.rw - 1)
    const cy = clamp(Math.floor((py + jy) / CELL), 0, this.rh - 1)
    const m = near ? ((this.crispUnder.get(cy * this.rw + cx) ?? this.raster[cy * this.rw + cx]!) as number) : this.raster[cy * this.rw + cx]!
    if (m !== BASE) return m as Mat
    const tx = clamp(Math.floor(px / TILE), 0, this.w - 1)
    const ty = clamp(Math.floor(py / TILE), 0, this.h - 1)
    return this.baseMat[ty * this.w + tx] as Mat
  }

  /** Water depth at a pixel, tiles to land, smoothed between tile centres. */
  depthAt(px: number, py: number): number {
    const fx = px / TILE - 0.5
    const fy = py / TILE - 0.5
    const x0 = clamp(Math.floor(fx), 0, this.w - 1)
    const y0 = clamp(Math.floor(fy), 0, this.h - 1)
    const x1 = Math.min(this.w - 1, x0 + 1)
    const y1 = Math.min(this.h - 1, y0 + 1)
    const tx = clamp(fx - x0, 0, 1)
    const ty = clamp(fy - y0, 0, 1)
    const d = this.depth
    const a = d[y0 * this.w + x0]!
    const b = d[y0 * this.w + x1]!
    const c = d[y1 * this.w + x0]!
    const e = d[y1 * this.w + x1]!
    return (a + (b - a) * tx) * (1 - ty) + (c + (e - c) * tx) * ty
  }

  /** Walkability per tile: water by depth, everything else open (objects add solids later). */
  cells(): Uint8Array {
    const out = new Uint8Array(this.w * this.h)
    const reach = this.def.swimReach ?? 5
    for (let i = 0; i < out.length; i++) if (this.tcls[i] === TC.water) out[i] = this.depth[i]! > reach ? Cell.Deep : Cell.Swim
    return out
  }

  tileClass(tx: number, ty: number): number {
    if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return TC.water
    return this.tcls[ty * this.w + tx]!
  }

  /** The road whose pavement or sidewalk covers a tile. */
  roadOfTile(tx: number, ty: number): RoadFeature | undefined {
    if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return undefined
    const r = this.troad[ty * this.w + tx]!
    return r >= 0 ? this.def.roads[r] : undefined
  }

  /** The material a tile's centre shows (for placement decisions). */
  tileMat(tx: number, ty: number): Mat | 'road' | 'walk' {
    const c = this.tileClass(tx, ty)
    if (c === TC.road) return 'road'
    if (c === TC.walk || c === TC.path) return 'walk'
    if (c === TC.rail) return MAT.rail
    if (c === TC.water) return MAT.water
    const m = this.raster[(ty * PER_TILE + 1) * this.rw + tx * PER_TILE + 1]!
    return (m === BASE ? this.baseMat[ty * this.w + tx]! : m) as Mat
  }

  animated(px: number, py: number, w: number, h: number): boolean {
    for (let y = Math.floor(py / CELL); y < Math.ceil((py + h) / CELL); y += 2)
      for (let x = Math.floor(px / CELL); x < Math.ceil((px + w) / CELL); x += 2) {
        if (x < 0 || y < 0 || x >= this.rw || y >= this.rh) return true
        if (this.raster[y * this.rw + x] === MAT.water) return true
      }
    return false
  }

  // ---------------------------------------------------------------- painting

  paint(p: Pix, px0: number, py0: number, frame: number): void {
    this.paintScaled(p, px0, py0, 1, frame, false)
  }

  /**
   * Paints `p` so each of its pixels is `step` x `step` map pixels, from map pixel (px0, py0).
   * With `roofs`, buildings show as flat roofs (the zoomed-out view).
   */
  paintScaled(p: Pix, px0: number, py0: number, step: number, frame: number, roofs: boolean): void {
    const seed = this.def.seed
    const tpx = TILE / step // output pixels per tile
    const tx0 = Math.floor(px0 / TILE)
    const ty0 = Math.floor(py0 / TILE)
    const tx1 = Math.ceil((px0 + p.w * step) / TILE)
    const ty1 = Math.ceil((py0 + p.h * step) / TILE)
    const data = p.data
    const off = step / 2
    const rf = roofs ? this.roofs : null
    for (let ty = ty0; ty < ty1; ty++)
      for (let tx = tx0; tx < tx1; tx++) {
        const ox0 = Math.max(0, Math.round((tx * TILE - px0) / step))
        const oy0 = Math.max(0, Math.round((ty * TILE - py0) / step))
        const ox1 = Math.min(p.w, ox0 + tpx)
        const oy1 = Math.min(p.h, oy0 + tpx)
        if (ox1 <= ox0 || oy1 <= oy0) continue
        if (rf && tx >= 0 && ty >= 0 && tx < this.w && ty < this.h) {
          const o = rf.owner[ty * this.w + tx]!
          if (o) {
            this.paintRoofTile(data, p.w, ox0, oy0, ox1, oy1, tx, ty, o - 1, rf)
            continue
          }
        }
        const n = this.near(tx, ty)
        const walk = this.walkTile(tx, ty)
        // Hill light at the tile's corners, blended across it (the light changes slowly).
        const hills = this.light !== null && this.tileClass(tx, ty) !== TC.water
        const x0 = tx * TILE
        const y0 = ty * TILE
        const l00 = hills ? this.lightAt(x0, y0) : 1
        const l10 = hills ? this.lightAt(x0 + TILE, y0) : 1
        const l01 = hills ? this.lightAt(x0, y0 + TILE) : 1
        const l11 = hills ? this.lightAt(x0 + TILE, y0 + TILE) : 1
        const flat = Math.abs(l00 - 1) < 0.005 && Math.abs(l10 - 1) < 0.005 && Math.abs(l01 - 1) < 0.005 && Math.abs(l11 - 1) < 0.005
        for (let oy = oy0; oy < oy1; oy++) {
          const gy = py0 + oy * step + off
          const fy = (gy - y0) / TILE
          const la = l00 + (l01 - l00) * fy
          const lb = l10 + (l11 - l10) * fy
          for (let ox = ox0; ox < ox1; ox++) {
            const gx = px0 + ox * step + off
            const c = n ? this.sample(gx, gy, n, frame, seed, walk) : this.areaColor(gx, gy, frame, seed)
            data[oy * p.w + ox] = flat ? c : lit(c, shadeBand(la + (lb - la) * ((gx - x0) / TILE), gx, gy))
          }
        }
      }
  }

  private paintRoofTile(data: Uint32Array, pw: number, ox0: number, oy0: number, ox1: number, oy1: number, tx: number, ty: number, b: number, rf: Roofs): void {
    const own = (x: number, y: number) => x >= 0 && y >= 0 && x < this.w && y < this.h && rf.owner[y * this.w + x] === b + 1
    const south = !own(tx, ty + 1)
    const north = !own(tx, ty - 1)
    const west = !own(tx - 1, ty)
    const east = !own(tx + 1, ty)
    // Roofs take the hill's light too, so the hills still read when the map is all rooftops.
    const l = this.light ? 1 + (this.lightAt((tx + 0.5) * TILE, (ty + 0.5) * TILE) - 1) * 0.8 : 1
    const roof = lit(rf.roof[b]!, l)
    const wall = lit(rf.wall[b]!, l)
    const hi = shade(roof, 1.12)
    const dark = shade(roof, 0.78)
    const n = oy1 - oy0
    for (let oy = oy0; oy < oy1; oy++) {
      const fy = (oy - oy0) / n
      for (let ox = ox0; ox < ox1; ox++) {
        const fx = (ox - ox0) / (ox1 - ox0)
        let c = roof
        if (south && fy > 0.62) c = wall
        else if ((north && fy < 0.1) || (west && fx < 0.1)) c = hi
        else if (east && fx > 0.9) c = dark
        data[oy * pw + ox] = c
      }
    }
  }

  /** The colour of one map pixel (for overviews and minimaps). */
  colorAt(x: number, y: number, frame = 0): Color {
    const tx = Math.floor(x / TILE)
    const ty = Math.floor(y / TILE)
    const n = this.near(tx, ty)
    return n ? this.sample(x, y, n, frame, this.def.seed, this.walkTile(tx, ty)) : this.areaColor(x, y, frame, this.def.seed)
  }

  /** A sidewalk tile of a street with sidewalks: paved right up to the building line. */
  private walkTile(tx: number, ty: number): boolean {
    if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return false
    const i = ty * this.w + tx
    const ri = this.troad[i]!
    if (this.tcls[i] !== TC.walk || this.def.roads[ri]!.walk <= 0 || this.def.roads[ri]!.deck) return false
    // Only beside straight north-south or east-west streets: a curve or a diagonal keeps its
    // smooth sidewalk edge instead of a staircase of paving.
    const n = this.near(tx, ty)
    const cx = (tx + 0.5) * TILE
    const cy = (ty + 0.5) * TILE
    let best = -1
    let bestD = Infinity
    for (let k = 0; k < n; k++) {
      const s = this.nearBuf[k]!
      if (this.sroad[s] !== ri) continue
      const d = this.dist(s, cx, cy)
      if (d < bestD) ((bestD = d), (best = s))
    }
    if (best < 0) return false
    const ux = Math.abs(this.sbx[best]! - this.sax[best]!) / this.slen[best]!
    return ux > 0.97 || ux < 0.243
  }

  /** One flat colour per tile: 'aerial' (the game's own colours) or 'map' (a road map). */
  tileColor(tx: number, ty: number, style: 'aerial' | 'map'): Color {
    const i = ty * this.w + tx
    const rf = this.roofs
    const o = rf ? rf.owner[i]! : 0
    const c = this.tcls[i]!
    if (c === TC.water) return style === 'map' ? MAP_WATER : water(this.depth[i]!, tx * 3, ty * 3, 0, false)
    // Hill shading on everything but water, softer on the paper map.
    const l = this.light ? this.lightAt((tx + 0.5) * TILE, (ty + 0.5) * TILE) : 1
    if (o) return style === 'map' ? lit(MAP_BUILDING, 1 + (l - 1) * 0.7) : lit(rf!.roof[o - 1]!, l)
    if (style === 'map') {
      const k = 1 + (l - 1) * 0.7
      if (c === TC.road) {
        const r = this.def.roads[this.troad[i]!]!
        return lit(r.kind === 'motorway' || r.kind === 'trunk' ? MAP_FREEWAY : r.style === 'boulevard' || r.style === 'arterial' ? MAP_ARTERIAL : MAP_ROAD, k)
      }
      if (c === TC.rail) return MAP_RAIL
      if (c === TC.path) return lit(MAP_PATH, k)
      return lit(MAP_MAT[this.tileMat(tx, ty) as number] ?? MAP_LAND, k)
    }
    if (c === TC.road) return lit(this.def.roads[this.troad[i]!]!.style === 'highway' ? ASPHALT_HW : ASPHALT, l)
    if (c === TC.walk) return lit(SIDEWALK, l)
    if (c === TC.path) return lit(PATH_DIRT, l)
    if (c === TC.rail) return BALLAST
    const m = this.tileMat(tx, ty) as Mat
    const avg = AVG[m] ?? AVG[MAT.lawn]!
    return lit(shade(avg, 0.95 + (hash(tx, ty, 5) & 15) / 150), l)
  }

  private areaColor(x: number, y: number, frame: number, seed: number): Color {
    const mat = this.areaAt(x, y)
    if (mat === MAT.water) {
      const near = this.crispNear(x, y)
      if (near) {
        // Below a deck's south edge: its face, then the pilings standing in the water.
        let under = false
        for (const k of near) {
          const c = this.crisp[k]!
          if (x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1 + FACE + PILES) under = true
        }
        for (let k = 1; under && k <= FACE + PILES; k++) {
          const hit = this.crispHit(near, x, y - k)
          if (hit < 0) continue
          const top = this.crisp[hit]!.mat
          if (k <= FACE) return k === FACE ? shade(AVG[top]!, 0.42) : x % 24 === 0 ? shade(AVG[top]!, 0.5) : shade(AVG[top]!, k === 1 ? 0.72 : 0.62)
          if (x % 12 < 2) return k === FACE + 1 ? hex('#2a2622') : hex('#3c3630')
          return shade(water(this.depthAt(x, y), x, y, frame, false), k === FACE + 1 ? 0.7 : 0.85)
        }
        // Foam along its other edges.
        const land = (px: number, py: number) => this.areaAt(px, py) !== MAT.water
        return water(this.depthAt(x, y), x, y, frame, land(x - 5, y - 5) || land(x + 5, y - 5) || land(x - 5, y + 5) || land(x + 5, y + 5))
      }
      // Foam where the water meets land.
      const r = this.raster
      const rw = this.rw
      const cx0 = clamp(Math.floor((x - 5) / CELL), 0, rw - 1)
      const cx1 = clamp(Math.floor((x + 5) / CELL), 0, rw - 1)
      const cy0 = clamp(Math.floor((y - 5) / CELL), 0, this.rh - 1)
      const cy1 = clamp(Math.floor((y + 5) / CELL), 0, this.rh - 1)
      const shore = r[cy0 * rw + cx0] !== 0 || r[cy0 * rw + cx1] !== 0 || r[cy1 * rw + cx0] !== 0 || r[cy1 * rw + cx1] !== 0
      return water(this.depthAt(x, y), x, y, frame, shore)
    }
    const near = this.crispNear(x, y)
    const hit = near ? this.crispHit(near, x, y) : -1
    const cr = hit >= 0 ? this.crisp[hit]! : null
    if (cr?.lines && cr.box) {
      const b = cr.box
      const dx = x + 0.5 - b.cx
      const dy = y + 0.5 - b.cy
      return court(cr.lines, dx * b.ux + dy * b.uy, -dx * b.uy + dy * b.ux, b.hl, b.hw)
    }
    let c = material(mat, x, y, seed, this.big(x, y))
    // A deck's edge over the water: a dark lip, then a lit kerb.
    if (cr?.deck) {
      const wet = (px: number, py: number) => this.areaAt(px, py) === MAT.water
      if (wet(x, y + 1) || wet(x + 1, y) || wet(x - 1, y) || wet(x, y - 1)) return shade(c, 0.62)
      if (wet(x, y + 3) || wet(x + 3, y) || wet(x - 3, y) || wet(x, y - 3)) return shade(c, 1.12)
    }
    // Dune grass on the sand that stands above the beach.
    if (mat === MAT.sand && this.elev && noise2(x / 6, y / 6, 21) > 0.74 && this.heightAt(x, y) > 7.5 + noise2(x / 23, y / 23, 25) * 4) c = speckle(hex('#9a9a55'), hash(x, y, 22), 0.25)
    const k = NATURAL.has(mat) ? this.contour(x, y) : 1
    return k !== 1 ? shade(c, k) : c
  }

  // Terrain: light per elevation cell (1 is flat) and the gradient (metres per metre, east then south).
  private elev: { data: Float32Array; w: number; h: number; cell: number } | null = null
  private light: Float32Array | null = null
  private grad: Float32Array | null = null

  /**
   * Hill shading from the elevation grid (light from the north-west, as on paper maps), and cliffs:
   * where a hill meets the sea the shore is bare rock (Lands End, Fort Funston, Sea Cliff).
   */
  private terrain(e: NonNullable<GroundDef['elevation']>): void {
    const cell = e.scale * TILE
    this.elev = { data: e.data, w: e.w, h: e.h, cell }
    const light = new Float32Array(e.w * e.h)
    const grad = new Float32Array(e.w * e.h * 2)
    const at = (x: number, y: number) => e.data[Math.max(0, Math.min(e.h - 1, y)) * e.w + Math.max(0, Math.min(e.w - 1, x))]!
    const metresPerCell = e.scale * 8
    for (let y = 0; y < e.h; y++)
      for (let x = 0; x < e.w; x++) {
        const dx = (at(x + 1, y) - at(x - 1, y)) / (2 * metresPerCell)
        const dy = (at(x, y + 1) - at(x, y - 1)) / (2 * metresPerCell)
        // Facing the light (north-west) is brighter, facing away darker (more so: the hills read by their shade).
        const lit = (dx + dy) * 0.7071
        light[y * e.w + x] = 1 + Math.tanh(lit * 6) * (lit > 0 ? 0.16 : 0.27)
        grad[(y * e.w + x) * 2] = dx
        grad[(y * e.w + x) * 2 + 1] = dy
      }
    this.light = light
    this.grad = grad
    // Cliffs: where high ground meets the open sea (not a park's lake) the shore is bare rock,
    // with a few rocks standing off it in the surf.
    const { rw, rh, raster, w, h, tcls } = this
    const sea = new Uint8Array(w * h)
    const stack = new Int32Array(w * h)
    let top = 0
    const visit = (i: number) => {
      if (sea[i] || tcls[i] !== TC.water) return
      sea[i] = 1
      stack[top++] = i
    }
    for (let x = 0; x < w; x++) (visit(x), visit((h - 1) * w + x))
    for (let y = 0; y < h; y++) (visit(y * w), visit(y * w + w - 1))
    while (top) {
      const i = stack[--top]!
      const x = i % w
      if (x > 0) visit(i - 1)
      if (x < w - 1) visit(i + 1)
      if (i >= w) visit(i - w)
      if (i < (h - 1) * w) visit(i + w)
    }
    const seaCell = (j: number) => raster[j] === MAT.water && sea[((j / rw / PER_TILE) | 0) * w + (((j % rw) / PER_TILE) | 0)] === 1
    // Land within a few cells of the open sea, layer by layer inland (only tiles on the coast are looked at).
    let layer: number[] = []
    const seen = new Uint8Array(rw * rh)
    for (let ty = 1; ty < h - 1; ty++)
      for (let tx = 1; tx < w - 1; tx++) {
        const t = ty * w + tx
        if (sea[t] || !(sea[t - 1] || sea[t + 1] || sea[t - w] || sea[t + w])) continue
        for (let k = 0; k < PER_TILE * PER_TILE; k++) {
          const i = (ty * PER_TILE + ((k / PER_TILE) | 0)) * rw + tx * PER_TILE + (k % PER_TILE)
          if (raster[i] === MAT.water || seen[i]) continue
          if (seaCell(i - 1) || seaCell(i + 1) || seaCell(i - rw) || seaCell(i + rw)) {
            layer.push(i)
            seen[i] = 1
          }
        }
      }
    const bare = new Set<number>([BASE, MAT.grass, MAT.scrub, MAT.lawn, MAT.forest, MAT.dry])
    const stacks: number[] = []
    for (let d = 0; d < 8 && layer.length; d++) {
      const next: number[] = []
      for (const i of layer) {
        const cx = i % rw
        const cy = (i / rw) | 0
        const z = this.heightAt((cx + 0.5) * CELL, (cy + 0.5) * CELL)
        if (z > 14) {
          const jitter = hash(cx, cy, 41) & 1
          const m = raster[i]!
          // Rock straight from the water on the headlands; behind a beach, the bluff's face (dunes are lower).
          if (bare.has(m) && d <= 2 + jitter) raster[i] = MAT.rock
          else if (m === MAT.sand && z > 25 && d >= 4 + jitter && d <= 6 + jitter) raster[i] = MAT.bluff
          if (d === 0 && bare.has(m))
            for (const j of [i - 1, i + 1, i - rw, i + rw, i - 2, i + 2, i - 2 * rw, i + 2 * rw])
              if (j >= 0 && j < raster.length && seaCell(j) && (hash(j % rw, (j / rw) | 0, 43) & 31) === 0) stacks.push(j)
        }
        for (let k = 0; k < 4; k++) {
          const j = k === 0 ? i - 1 : k === 1 ? i + 1 : k === 2 ? i - rw : i + rw
          if (j < 0 || j >= raster.length || seen[j] || raster[j] === MAT.water) continue
          seen[j] = 1
          next.push(j)
        }
      }
      layer = next
    }
    for (const j of stacks) raster[j] = MAT.rock
  }

  /** Ground height at a map pixel, metres. */
  heightAt(px: number, py: number): number {
    const e = this.elev
    if (!e) return 0
    const fx = px / e.cell - 0.5
    const fy = py / e.cell - 0.5
    const x0 = Math.max(0, Math.min(e.w - 1, Math.floor(fx)))
    const y0 = Math.max(0, Math.min(e.h - 1, Math.floor(fy)))
    const x1 = Math.min(e.w - 1, x0 + 1)
    const y1 = Math.min(e.h - 1, y0 + 1)
    const tx = Math.max(0, Math.min(1, fx - x0))
    const ty = Math.max(0, Math.min(1, fy - y0))
    const d = e.data
    return (d[y0 * e.w + x0]! * (1 - tx) + d[y0 * e.w + x1]! * tx) * (1 - ty) + (d[y1 * e.w + x0]! * (1 - tx) + d[y1 * e.w + x1]! * tx) * ty
  }

  /** How lit the ground is at a map pixel (1 on the flat). */
  private lightAt(px: number, py: number): number {
    const e = this.elev
    const l = this.light
    if (!e || !l) return 1
    const fx = px / e.cell - 0.5
    const fy = py / e.cell - 0.5
    const x0 = Math.max(0, Math.min(e.w - 1, Math.floor(fx)))
    const y0 = Math.max(0, Math.min(e.h - 1, Math.floor(fy)))
    const x1 = Math.min(e.w - 1, x0 + 1)
    const y1 = Math.min(e.h - 1, y0 + 1)
    const tx = Math.max(0, Math.min(1, fx - x0))
    const ty = Math.max(0, Math.min(1, fy - y0))
    return (l[y0 * e.w + x0]! * (1 - tx) + l[y0 * e.w + x1]! * tx) * (1 - ty) + (l[y1 * e.w + x0]! * (1 - tx) + l[y1 * e.w + x1]! * tx) * ty
  }

  /**
   * Relief on open ground (parks, hills): the hill light once more, and contours every 5 m (firmer
   * every 25 m) drawn as the step of a terrace whatever the slope: where the slope faces the viewer
   * (south) a dark face under a lit lip, where it faces away a faint line. The bands between them are
   * a shade apart, so a hill reads as ground stacked up. How much to shade the pixel (1: not at all).
   */
  private contour(px: number, py: number): number {
    const e = this.elev
    const g = this.grad
    if (!e || !g) return 1
    const i = (clamp(Math.floor(py / e.cell), 0, e.h - 1) * e.w + clamp(Math.floor(px / e.cell), 0, e.w - 1)) * 2
    const gx = g[i]!
    const gy = g[i + 1]!
    const grade = Math.sqrt(gx * gx + gy * gy)
    if (grade < 0.03) return 1
    const h = this.heightAt(px, py)
    if (h < 9) return 1
    const l = this.lightAt(px, py)
    const k = shadeBand(1 + (l - 1) * (l < 1 ? 0.45 : 0.2), px, py)
    // Metres per pixel up the slope; pixels to the contour above and below.
    const s = grade * (8 / TILE)
    const up = (CONTOUR - (h % CONTOUR)) / s
    const down = (h % CONTOUR) / s
    const south = clamp(-gy / grade, 0, 1)
    const firm = (h + CONTOUR - (h % CONTOUR)) % (CONTOUR * 5) < 1
    if (up < 1.4 + south * 2 + (firm ? 1 : 0)) return k * ((firm ? 0.8 : 0.88) - south * 0.12)
    if (south > 0.3 && down < 1) return k * 1.1
    return k * (Math.floor(h / CONTOUR) & 1 ? 1.03 : 0.98)
  }

  /** How steeply segment s's road climbs at a map pixel, rise over run (either way). */
  private climb(s: number, px: number, py: number): number {
    if (!this.elev) return 0
    const ux = ((this.sbx[s]! - this.sax[s]!) / this.slen[s]!) * 16
    const uy = ((this.sby[s]! - this.say[s]!) / this.slen[s]!) * 16
    return Math.abs(this.heightAt(px + ux, py + uy) - this.heightAt(px - ux, py - uy)) / ((32 * 8) / TILE)
  }

  private readonly nkey = new Int32Array(4096).fill(-1)
  private readonly nval = new Float32Array(4096)

  /** Large-scale variation of the ground, computed once per 8 px block (a small direct-mapped cache). */
  private big(x: number, y: number): number {
    const bx = x >> 3
    const by = y >> 3
    const id = by * 8192 + bx
    const k = (bx & 63) | ((by & 63) << 6)
    if (this.nkey[k] === id) return this.nval[k]!
    const v = noise2((bx * 8 + 4) / 64, (by * 8 + 4) / 64, this.def.seed + 1)
    this.nkey[k] = id
    this.nval[k] = v
    return v
  }

  /**
   * One pixel among nearby roads: the topmost pavement (a raised deck's walkway and parapets
   * included), else a sidewalk, a track, a path, or the ground; then, below a raised deck, its side,
   * columns and shadow over whatever is under it.
   */
  private sample(gx: number, gy: number, n: number, frame: number, seed: number, walkTile = false): Color {
    const roads = this.def.roads
    let pave = -1
    let paveScore = -Infinity
    let paveD = 0
    let paveLvl = 0
    let paveH = 0
    // Every pavement this pixel is on: where roads overlap (junctions, ramps merging, divided roads
    // touching, hairpins) the most interior one draws, and nobody's edge or lane lines show.
    let pavedN = 0
    const paved = this.pavedBuf
    const pavedLvl = this.pavedLvl
    let walkOut = Infinity
    let walkSeg = -1
    let rail = -1
    let railD = Infinity
    let path = -1
    let pathD = 0
    // Raised decks: the nearest side hanging above this pixel, and the darkest shadow over it.
    let side = -1
    let sideK = Infinity
    let sideH = 0
    let sideAlong = 0
    let sideNx = 0
    let sideDisc = false
    let shadow = 0
    for (let k = 0; k < n; k++) {
      const s = this.nearBuf[k]!
      const r = roads[this.sroad[s]!]!
      const ax = this.sax[s]!
      const ay = this.say[s]!
      const dx = this.sbx[s]! - ax
      const dy = this.sby[s]! - ay
      const len = this.slen[s]!
      const raw = ((gx - ax) * dx + (gy - ay) * dy) / (len * len)
      const cap = this.scap[s]!
      const past = (cap & 1 && raw < 0) || (cap & 2 && raw > 1)
      if (past && !r.deck) continue
      const t = raw < 0 ? 0 : raw > 1 ? 1 : raw
      const ex = ax + dx * t - gx
      const ey = ay + dy * t - gy
      const d = Math.sqrt(ex * ex + ey * ey)
      const half = r.w * 16
      let lvl = r.z ?? 0
      let top = half
      let hp = 0
      if (r.deck) {
        const ri = this.sroad[s]!
        const dh = half + r.walk * TILE
        hp = this.deckAt(ri, this.sstart[s]! + t * len)
        // Up on the deck, its walkway is its surface too; where it has ramped down it meets the street as one.
        if (hp >= 2) {
          lvl = level(r)
          top = dh
        }
        if (d > dh) {
          // Its side hangs straight down the screen from its south edge, as deep as the deck is high there.
          let nx = -dy / len
          let ny = dx / len
          if (ny < 0) {
            nx = -nx
            ny = -ny
          }
          if (ny > 0.05) {
            const kk = ((gx - ax) * nx + (gy - ay) * ny - dh) / ny
            if (kk > 0 && kk < sideK) {
              const tq = ((gx - ax) * dx + (gy - kk - ay) * dy) / len
              if (tq >= (cap & 1 ? 0 : -1) && tq <= len + (cap & 2 ? 0 : 1)) {
                const along = this.sstart[s]! + (tq < 0 ? 0 : tq > len ? len : tq)
                const hq = this.deckAt(ri, along)
                if (kk <= hq) {
                  side = s
                  sideK = kk
                  sideH = hq
                  sideAlong = along
                  sideNx = nx
                  sideDisc = false
                }
              }
            }
          }
          // Round joins: the side under each joined end's disc, so bends don't notch.
          for (let e = 1; e <= 2; e++) {
            if (cap & e) continue
            const cx = e === 1 ? ax : ax + dx
            const ox = gx - cx
            if (ox <= -dh || ox >= dh) continue
            const kk = gy - (e === 1 ? ay : ay + dy) - Math.sqrt(dh * dh - ox * ox)
            if (kk <= 0 || kk >= sideK) continue
            const along = this.sstart[s]! + (e === 1 ? 0 : len)
            const hq = this.deckAt(ri, along)
            if (kk > hq) continue
            side = s
            sideK = kk
            sideH = hq
            sideAlong = along
            sideNx = nx
            sideDisc = true
          }
          // Its shadow, cast down and to the right by its height.
          if (hp > 1) {
            const e = dh - this.dist(s, gx - hp * DECK.shadowX, gy - hp * DECK.shadowY)
            if (e > 0) shadow = Math.max(shadow, e >= DECK.soft ? 1 : e / DECK.soft)
          }
        }
        if (past) continue
      }
      if (r.style === 'rail') {
        if (d <= half && d < railD) {
          rail = s
          railD = d
        }
      } else if (r.style === 'path' || r.style === 'bikeway') {
        if (d <= half && path < 0) {
          path = s
          pathD = d
        }
      } else if (d <= top) {
        const score = lvl * 100000 + (top - d)
        if (pavedN < paved.length) {
          pavedLvl[pavedN] = lvl
          paved[pavedN++] = s
        }
        if (score > paveScore) {
          paveScore = score
          pave = s
          paveD = d
          paveLvl = lvl
          paveH = hp
        }
      } else if (r.walk > 0 && d <= half + r.walk * TILE) {
        const out = d - half
        if (out < walkOut) {
          walkOut = out
          walkSeg = s
        }
      }
    }
    const h = hash(gx, gy, 77)
    let junction = false
    for (let k = 0; k < pavedN && !junction; k++) {
      const o = paved[k]!
      if (o === pave || pavedLvl[k] !== paveLvl) continue
      // The next or previous piece of the same street is a bend, not a junction.
      junction = this.sroad[o] !== this.sroad[pave] || Math.abs(o - pave) > 1
    }
    if (pave >= 0 && paveLvl >= 4) {
      // Up on a deck: its parapets along the outer edges, its walkway, its roadway.
      const r = roads[this.sroad[pave]!]!
      const half = r.w * 16
      const o = half + r.walk * TILE - paveD
      if (paveH >= 4 && o < 3 && !junction) return o < 1 ? PARAPET_EDGE : o < 2 ? speckle(PARAPET, h, 0.05) : PARAPET_IN
      // A bridge's sidewalk; a viaduct's concrete shoulder.
      if (paveD > half) return r.truss || paveH < 4 ? this.walkColor(pave, paveD - half, gx, gy, h) : paveD - half < 1 ? CURB : speckle(SHOULDER, h, 0.05)
    }
    const c = this.base(gx, gy, frame, seed, walkTile, pave, paveD, junction, walkSeg, walkOut, rail, railD, path, pathD, h)
    if (pave >= 0 && paveLvl >= 4) return c
    if (side >= 0) return this.deckSide(side, sideK, sideH, sideAlong, sideNx, sideDisc, gx, gy, c, h)
    // The shadow's soft edge, dithered.
    if (shadow > 0 && shadow > BAYER[((gy & 3) << 2) | (gx & 3)]!) return mix(shade(c, DECK_SHADE), UNDER, 0.12)
    return c
  }

  /** What a pixel shows on the ground: the pavement, a sidewalk, a track, a path, or the land. */
  private base(gx: number, gy: number, frame: number, seed: number, walkTile: boolean, pave: number, paveD: number, junction: boolean, walkSeg: number, walkOut: number, rail: number, railD: number, path: number, pathD: number, h: number): Color {
    const roads = this.def.roads
    if (pave >= 0) {
      const hit = this.hitOn(pave, gx, gy)!
      const st = hit.road.style
      let c = this.paveColor(hit, paveD, h, gx, gy, junction, st === 'street' || st === 'arterial' || st === 'boulevard' || st === 'alley' ? this.climb(pave, gx, gy) : 0)
      if (rail >= 0) {
        // Rails set into the street.
        const rr = roads[this.sroad[rail]!]!
        if (rr.kind !== 'rail') {
          const o = Math.abs(railD - 5)
          if (o < 1) c = STEEL
          else if (o < 1.8) c = shade(c, 0.82)
        } else c = this.railColor(rail, gx, gy, railD, h)
      }
      return c
    }
    if (walkSeg >= 0) return this.walkColor(walkSeg, walkOut, gx, gy, h)
    if (walkTile && path < 0 && rail < 0) return gx % 12 < 1 || gy % 12 < 1 ? SEAM : speckle(SIDEWALK, h, 0.06)
    if (rail >= 0) return this.railColor(rail, gx, gy, railD, h)
    if (path >= 0) {
      const r = roads[this.sroad[path]!]!
      const half = r.w * 16
      if (pathD > half - 1.2) return mix(this.areaColor(gx, gy, frame, seed), PATH_EDGE, 0.5)
      if (r.style === 'bikeway' || r.kind === 'cycleway') return pathD < 0.8 ? rgb(236, 236, 226) : speckle(BIKE, h, 0.08)
      if (r.kind === 'steps') {
        const along = this.hitOn(path, gx, gy)?.along ?? 0
        return Math.floor(along) % 6 < 1 ? STEP_EDGE : speckle(STEP, h, 0.08)
      }
      const under = this.areaAt(gx, gy)
      const green = under === MAT.grass || under === MAT.lawn || under === MAT.forest || under === MAT.dry || under === MAT.scrub || under === MAT.sand || under === MAT.fairway
      return green ? speckle(PATH_DIRT, h, 0.12) : speckle(PAVING, h, 0.07)
    }
    return this.areaColor(gx, gy, frame, seed)
  }

  /** A sidewalk `out` px from the kerb of segment s's road; on the steepest blocks it climbs in steps. */
  private walkColor(s: number, out: number, gx: number, gy: number, h: number): Color {
    if (out < 2) return out < 1 ? CURB : CURB_TOP
    const along = this.hitOn(s, gx, gy)?.along ?? 0
    if (this.elev && this.climb(s, gx, gy) > 0.22) {
      const a = Math.floor(along) % 7
      if (a === 0) return shade(SIDEWALK, 0.74)
      if (a === 1) return shade(SIDEWALK, 1.08)
      return speckle(SIDEWALK, h, 0.06)
    }
    if (Math.floor(along) % 12 === 0 || Math.floor(out) % 12 === 0) return SEAM
    if ((h & 2047) === 7) return GUM
    return speckle(SIDEWALK, h, 0.06)
  }

  /**
   * Under segment s's deck, `k` px below its south edge (where it stands `hgt` px high, `along` px
   * along its road): its side (concrete, or a bridge's truss) lit by which way it faces (`nx`), then
   * the ground in its shade (colour `c`) and its columns, which stand on open ground.
   */
  private deckSide(s: number, k: number, hgt: number, along: number, nx: number, disc: boolean, gx: number, gy: number, c: Color, h: number): Color {
    const r = this.def.roads[this.sroad[s]!]!
    const depth = Math.min(r.truss ? DECK.truss : DECK.side, hgt)
    // Facing west, toward the light, is brighter.
    const light = 0.94 - 0.18 * nx
    if (k <= depth) {
      if (r.truss) {
        const st = shade(trussColor(r.truss), light)
        if (k <= 1) return shade(st, 1.18)
        if (k > depth - 1) return shade(st, 0.62)
        if (k <= 2 || k > depth - 2) return st
        // A Warren truss: verticals and diagonals, the shaded water showing through.
        const u = ((Math.floor(along) % 18) + 18) % 18
        const v = (k / depth) * 18
        if (u < 1.5 || Math.abs(u - v) < 1.4 || Math.abs(18 - u - v) < 1.4) return shade(st, 0.86)
        return mix(shade(c, 0.5), UNDER, 0.25)
      }
      const cc = shade(CONCRETE, light)
      if (k <= 1) return shade(cc, 1.12)
      if (k > depth - 1) return shade(cc, 0.58)
      if (Math.floor(along) % 64 < 1) return shade(cc, 0.8)
      return speckle(cc, h, 0.05)
    }
    if (!disc) {
      const ux = (this.sbx[s]! - this.sax[s]!) / this.slen[s]!
      const off = (along - Math.round(along / DECK.pier) * DECK.pier) * ux
      if (Math.abs(ux) > 0.3 && Math.abs(off) < DECK.pierHalf) {
        // Its foot: never in the water, on a track or in a street.
        const ftx = Math.floor(gx / TILE)
        const fty = Math.floor((gy - k + hgt) / TILE)
        const ft = this.tileClass(ftx, fty)
        if (ft !== TC.water && ft !== TC.rail && (ft !== TC.road || this.roadOfTile(ftx, fty)?.deck)) {
          const col = off < -1.5 ? PIER_LIT : off < 1.5 ? PIER : PIER_DARK
          if (k <= depth + 2) return shade(col, 0.7)
          if (k > hgt - 1.5) return shade(c, 0.4)
          return col
        }
      }
    }
    return mix(shade(c, 0.52), UNDER, 0.2)
  }

  private railColor(s: number, gx: number, gy: number, d: number, h: number): Color {
    const along = Math.floor(this.hitOn(s, gx, gy)?.along ?? 0)
    if (Math.abs(d - 5) < 1) return STEEL
    if (Math.abs(d - 5) < 1.8) return hex('#6f7378')
    if (d < 8 && along % 6 < 2) return TIE
    return speckle(BALLAST, h, 0.3)
  }

  /** A road's pavement `d` px from its centre line; `climb` is how steep it is there (rise over run). */
  private paveColor(hit: RoadHit, d: number, h: number, x: number, y: number, junction = false, climb = 0): Color {
    const road = hit.road
    const half = road.w * 16
    if (road.style === 'pedestrian') {
      const row = Math.floor(y / 6)
      if (y % 6 === 0 || (x + (row % 2) * 6) % 12 === 0) return hex('#a29888')
      return speckle(hex('#c4b9a6'), h, 0.06)
    }
    if (road.kind === 'brick') {
      // Red brick laid in a running bond (Elm Street's crooked block). lm:
      const row = Math.floor(y / 4)
      if (d > half - 1.5) return hex('#6a3428')
      return y % 4 === 0 || (x + (row % 2) * 4) % 8 === 0 ? hex('#7e3e30') : speckle(hex('#a8543e'), h, 0.1)
    }
    if (road.style === 'bridge' && road.name === 'Trinity River Bridge' && d > half - 3) return hex('#c0362c')
    const hw = road.style === 'highway' || road.style === 'bridge'
    let c = speckle(hw ? ASPHALT_HW : ASPHALT, h, 0.1)
    if (noise2(x / 23, y / 23, 5) > 0.82) c = shade(c, 0.92) // patches
    if (d > half - 2) return mix(c, rgb(30, 30, 34), (road.z ?? 0) > 0 ? 0.6 : 0.35) // gutter, or a raised deck's edge
    if (junction || hit.end) return c
    // The steepest blocks are grooved across for grip, the way Dallas paves them.
    if (climb > 0.12 && hit.cross >= hit.crossHalf) {
      const t = Math.min(1, (climb - 0.12) / 0.12)
      const a = Math.floor(hit.along) % 6
      if (a === 0) c = shade(c, 1 - 0.13 * t)
      else if (a === 1) c = shade(c, 1 + 0.07 * t)
    }
    const toCross = hit.cross - hit.crossHalf
    if (!hw && toCross > 1 && toCross < 22 && rainbowAt(x, y)) return RAINBOW[Math.max(0, Math.min(5, Math.floor(((hit.off + half) / (2 * half)) * 6)))]! // lm: rainbow crosswalks
    if (!hw && road.style !== 'alley' && toCross > 2 && toCross < 13 && Math.floor(d + half) % 6 < 3) return hex('#e9e6dc')
    if (hit.cross < hit.crossHalf) return c // inside the intersection: no lines
    if (road.tracks) {
      const t = Math.abs(d - 5)
      if (t < 1) return STEEL
      if (t < 1.8) return shade(c, 0.85)
    }
    if (hw) {
      if (road.kind !== 'link' && Math.abs(d - half + 5) < 1) return hex('#e0b83a')
      if (road.w >= 2 && Math.abs((d % 14) - 7) < 0.7 && d < half - 6 && Math.floor(hit.along / 12) % 2 === 0) return hex('#d9d6cc')
    } else if (road.style === 'arterial' || road.style === 'boulevard') {
      if (!road.oneway && d < 1.6 && d > 0.4) return hex('#e0b83a') // double yellow (one-way carriageways have none)
      if (road.w >= 2.2 && Math.abs(d - half / 2) < 0.7 && Math.floor(hit.along / 12) % 2 === 0) return hex('#d9d6cc')
    } else if (road.style === 'street' && road.w >= 1.8 && d < 0.8 && Math.floor(hit.along / 12) % 2 === 0) return hex('#cfc9b8')
    if (road.name === 'Bishop Avenue' && d > half - 9 && d < half - 3) return hex('#3f8f5a') // green bike lane
    return c
  }
}

const speckle = (c: Color, h: number, amount: number) => shade(c, 1 + (((h >>> 8) & 255) / 255 - 0.5) * amount)

/** Brightens or darkens a colour by hill light, keeping alpha. */
/** A 4 x 4 ordered dither, 0..1. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16)
/** Hill light in flat bands, dithered where one meets the next, the way a painted map shades its slopes. */
const BAND = 0.055
function shadeBand(l: number, x: number, y: number): number {
  return 1 + BAND * Math.floor((l - 1) / BAND + BAYER[((y & 3) << 2) | (x & 3)]!)
}

function lit(c: Color, l: number): Color {
  const k = (v: number) => Math.max(0, Math.min(255, Math.round(v * l)))
  return ((c & 0xff000000) | (k((c >>> 16) & 255) << 16) | (k((c >>> 8) & 255) << 8) | k(c & 255)) >>> 0
}

/** Metres between contours. */
const CONTOUR = 5
/** Ground that shows contour lines: grass, woods and scrub, not sand, pavement or gardens' beds. */
const NATURAL = new Set<number>([MAT.grass, MAT.lawn, MAT.forest, MAT.scrub, MAT.dry, MAT.fairway])

const ASPHALT = hex('#4b4c52')
const ASPHALT_HW = hex('#55565d')
const SIDEWALK = hex('#cdc7bb')
const CURB = hex('#8d8a84')
const CURB_TOP = hex('#e2ddd2')
const SEAM = hex('#b2ac9f')
const GUM = hex('#9f998c')
const STEEL = hex('#cfd3d8')
const TIE = hex('#6b4d35')
const BALLAST = hex('#7a756e')
const PATH_DIRT = hex('#c2a173')
const PATH_EDGE = hex('#9c8a68')
const PAVING = hex('#bdb5a6')
const BIKE = hex('#4f6b4a')
const STEP = hex('#b8b0a0')
const STEP_EDGE = hex('#7e776a')
const CONCRETE = hex('#bdb7ab')
const PARAPET = hex('#dcd7cb')
const PARAPET_EDGE = hex('#5d5952')
const PARAPET_IN = hex('#8c877e')
const SHOULDER = hex('#9e9a92')
const PIER = hex('#b3ada2')
const PIER_LIT = hex('#d2ccc0')
const PIER_DARK = hex('#8a857c')
/** The cool dark of the ground under a deck, and how dark a deck's shadow is. */
const UNDER = rgb(22, 26, 42)
const DECK_SHADE = 0.66
const trussColors = new Map<string, Color>()
const trussColor = (c: string) => trussColors.get(c) ?? trussColors.set(c, hex(c)).get(c)!

const MAP_LAND = hex('#f1efe9')
const MAP_WATER = hex('#9fc9e8')
const MAP_ROAD = hex('#ffffff')
const MAP_ARTERIAL = hex('#fce7a0')
const MAP_FREEWAY = hex('#f6b04e')
const MAP_RAIL = hex('#b9b9bd')
const MAP_PATH = hex('#e7dfcf')
const MAP_BUILDING = hex('#dcd8d0')
const MAP_MAT: Record<number, Color> = {
  [MAT.grass]: hex('#c4e3b5'),
  [MAT.lawn]: hex('#c8e6b8'),
  [MAT.forest]: hex('#a9d39a'),
  [MAT.scrub]: hex('#cfe0b4'),
  [MAT.dry]: hex('#dfe5c0'),
  [MAT.fairway]: hex('#bfe2ae'),
  [MAT.garden]: hex('#c8e6b8'),
  [MAT.flowers]: hex('#c8e6b8'),
  [MAT.turf]: hex('#b9e0aa'),
  [MAT.sand]: hex('#f5e9c6'),
  [MAT.marsh]: hex('#c5dcc6'),
  [MAT.plaza]: hex('#e8e4dc'),
  [MAT.brick]: hex('#e8e4dc'),
  [MAT.backyard]: hex('#e6ebdc'),
  [MAT.bluff]: hex('#e8d2a8'),
}

/** Water by depth (tiles to land) with moving highlights and foam at the shore. */
export function water(depth: number, x: number, y: number, frame: number, shore = false): Color {
  const h = hash(x >> 1, y >> 1, 9)
  if (shore && depth < 1.2) {
    const f = (x + y * 2 + frame * 5) % 13
    return f < 4 ? hex('#e8f1f0') : hex('#7fb7b8')
  }
  const t = clamp(depth / 5, 0, 1)
  let c = mix(hex('#5ea3a8'), hex('#2d5d7c'), t)
  c = mix(c, hex('#24476a'), clamp((depth - 5) / 25, 0, 1))
  const wave = Math.sin(x * 0.11 + y * 0.05 + frame * 1.57) + Math.sin(y * 0.19 - x * 0.03 - frame * 1.1)
  if (wave > 1.75 && (h & 3) !== 0) c = shade(c, 1.18)
  else if (wave < -1.7) c = shade(c, 0.93)
  return c
}

/** Procedural colour of a material at a map pixel. */
export function material(mat: Mat, x: number, y: number, seed = 0, bigNoise?: number): Color {
  const h = hash(x, y, seed)
  const r = (h & 1023) / 1023
  const big = bigNoise ?? noise2(x / 64, y / 64, seed + mat)
  switch (mat) {
    case MAT.grass:
    case MAT.lawn:
    case MAT.fairway: {
      const base = mat === MAT.grass ? hex('#5e9a45') : mat === MAT.fairway ? hex('#6fb04e') : hex('#73a74f')
      let c = shade(base, 0.92 + big * 0.16)
      if (mat === MAT.fairway && Math.floor((x + y) / 48) % 2) c = shade(c, 1.04)
      if (r < 0.09) c = shade(c, 1.15)
      else if (r > 0.93) c = shade(c, 0.85)
      if (mat === MAT.grass && r > 0.9985) c = (h >> 12) & 1 ? hex('#f4f1e4') : hex('#e9cf4a')
      return c
    }
    case MAT.backyard: {
      // Back gardens behind the houses: lawn and beds.
      let c = shade(hex('#6f9f4c'), 0.92 + big * 0.1)
      if (r > 0.95) c = hex('#5a8a40')
      else if (r < 0.04) c = shade(c, 1.1)
      return c
    }
    case MAT.flowers: {
      // Beds in bloom, planted in rows: each run of a row one colour (tulips, roses, dahlias).
      const row = Math.floor(y / 7)
      if (y % 7 < 5 && r > 0.2) {
        const drift = noise2(x / 26, row * 0.7, seed + 17)
        return shade([hex('#e3506e'), hex('#f2c63b'), hex('#f4f1e4'), hex('#9a6bd8'), hex('#f08a3a')][Math.floor(drift * 5) % 5]!, 0.88 + r * 0.16)
      }
      return shade(hex('#4f8a3d'), 0.9 + big * 0.2)
    }
    case MAT.dry: {
      let c = shade(hex('#c4a55d'), 0.9 + big * 0.2)
      if ((x + (h & 3)) % 5 === 0 && r < 0.5) c = hex('#a88a46')
      if (r > 0.97) c = hex('#8e9a56')
      return c
    }
    case MAT.scrub: {
      let c = shade(hex('#7d8a4f'), 0.85 + big * 0.3)
      if (noise2(x / 9, y / 9, seed + 9) > 0.62) c = shade(hex('#56693a'), 0.9 + r * 0.2)
      else if (r > 0.96) c = hex('#a89a5a')
      return c
    }
    case MAT.forest: {
      // Forest floor: drifts of needles and leaf litter, patches of fern and ivy.
      const duff = noise2(x / 11, y / 11, seed + 13)
      let c = duff > 0.7 ? shade(hex('#55573a'), 0.85 + big * 0.25) : duff < 0.28 ? shade(hex('#40593a'), 0.9 + big * 0.2) : shade(hex('#4a5e37'), 0.85 + big * 0.25)
      if (r < 0.07) c = hex('#6e5a3c')
      else if (r > 0.95) c = hex('#5f7a45')
      return c
    }
    case MAT.dirt:
      return r > 0.95 ? hex('#9e7f57') : speckle(hex('#bf9c6c'), h, 0.12)
    case MAT.sand: {
      let c = shade(hex('#e6d3a3'), 0.95 + big * 0.08)
      // Wind ripples, wavy across the beach.
      const rip = Math.sin((y + noise2(x / 30, y / 30, seed + 4) * 18) * 0.55 + x * 0.08)
      if (rip > 0.84) c = shade(c, 0.9)
      else if (rip < -0.9) c = shade(c, 1.04)
      if (r > 0.94) c = hex('#cfb886')
      else if (r < 0.04) c = hex('#f5ead0')
      return c
    }
    case MAT.plaza: {
      const row = Math.floor(y / 8)
      const bx = (x + (row % 2) * 8) % 16
      if (y % 8 === 0 || bx === 0) return hex('#9b9284')
      return speckle(hex('#bdb3a3'), h, 0.08)
    }
    case MAT.brick: {
      const row = Math.floor(y / 8)
      const bx = (x + (row % 2) * 8) % 16
      if (y % 8 === 0 || bx === 0) return hex('#8a5444')
      return speckle(hex('#a8634c'), h, 0.12)
    }
    case MAT.sidewalk:
      if (x % 12 === 0 || y % 12 === 0) return hex('#b2ac9f')
      return speckle(hex('#cdc7bb'), h, 0.06)
    case MAT.asphalt:
      return speckle(hex('#4b4c52'), h, 0.1)
    case MAT.yard:
      return speckle(shade(hex('#bfb7a6'), 0.96 + big * 0.08), h, 0.07)
    case MAT.concrete:
      if (x % 64 === 0 || y % 64 === 0) return hex('#a7a296')
      return speckle(hex('#c2bdb2'), h, 0.05)
    case MAT.pier: {
      if (y % 8 === 0) return hex('#5c4530')
      if ((x + Math.floor(y / 8) * 37) % 64 === 0) return hex('#6b5238')
      return speckle(hex('#9b7955'), h, 0.12)
    }
    case MAT.court:
      if (x % 96 === 4 || y % 64 === 4) return hex('#eef0ea')
      return speckle(hex('#4f8a63'), h, 0.05)
    case MAT.turf:
      return shade(hex('#4fa553'), Math.floor(x / 32) % 2 ? 1.04 : 0.97)
    case MAT.rubber:
      return speckle(hex('#c35a3c'), h, 0.12)
    case MAT.rock: {
      let c = shade(hex('#8d877e'), 0.85 + big * 0.3)
      if (noise2(x / 6, y / 6, 3) > 0.78) c = shade(c, 0.75)
      // Bedding lines and cracks in the cliff, and ice plant clinging on.
      const band = (y + Math.floor(noise2(x / 14, y / 30, 5) * 7)) % 9
      if (band === 0) c = shade(c, 0.8)
      else if (band === 1) c = shade(c, 1.07)
      const moss = noise2(x / 5, y / 5, 8)
      if (moss > 0.86) c = r > 0.85 ? hex('#a65468') : hex('#6f8a4c')
      return speckle(c, h, 0.12)
    }
    case MAT.bluff: {
      // Tan sandstone, banded by its layers, cut by gullies, with ice plant on the ledges.
      let c = shade(hex('#b5884f'), 0.88 + big * 0.2)
      const band = (y + Math.floor(noise2(x / 18, y / 40, 6) * 8)) % 7
      if (band === 0) c = shade(c, 0.78)
      else if (band <= 2) c = shade(hex('#cda36a'), 0.92 + big * 0.12)
      if (noise2(x / 3, y / 11, 9) > 0.8) c = shade(c, 0.8)
      if (noise2(x / 6, y / 6, 10) > 0.87) c = r > 0.8 ? hex('#a65468') : hex('#7a8a4c')
      return speckle(c, h, 0.08)
    }
    case MAT.garden:
      return r > 0.85 ? hex('#5d8a40') : speckle(hex('#6b503a'), h, 0.15)
    case MAT.marsh: {
      // Tidal channels winding through pickleweed, with mud banks.
      const ch = Math.abs(noise2(x / 46, y / 46, seed + 31) - 0.5) + Math.abs(noise2(x / 13, y / 13, seed + 33) - 0.5) * 0.04
      if (ch < 0.035) return shade(hex('#5f8f94'), 0.92 + big * 0.12 + (r > 0.92 ? 0.1 : 0))
      if (ch < 0.05) return speckle(hex('#8f8a5a'), h, 0.1)
      return r > 0.8 ? hex('#6f9a8a') : speckle(hex('#7a8a4a'), h, 0.15)
    }
    case MAT.rail:
      return speckle(hex('#7a756e'), h, 0.3)
    default:
      return hex('#ff00ff')
  }
}

/** Each material's average colour, for one-colour-per-tile overviews. */
const AVG: Color[] = (() => {
  const out: Color[] = []
  for (const m of Object.values(MAT)) {
    let r = 0
    let g = 0
    let b = 0
    for (let i = 0; i < 64; i++) {
      const c = material(m as Mat, (i * 37) % 97, (i * 53) % 89)
      r += c & 255
      g += (c >>> 8) & 255
      b += (c >>> 16) & 255
    }
    out[m] = rgb(r / 64, g / 64, b / 64)
  }
  return out
})()

/** A plain painted floor for indoor maps: a material per tile. */
export class TileGround implements GroundPainter {
  constructor(
    readonly w: number,
    readonly h: number,
    readonly tiles: Uint8Array,
    readonly paintTile: (p: Pix, id: number, tx: number, ty: number, ox: number, oy: number) => void,
  ) {}
  animated(): boolean {
    return false
  }
  paint(p: Pix, px0: number, py0: number): void {
    for (let ty = 0; ty < p.h / TILE; ty++)
      for (let tx = 0; tx < p.w / TILE; tx++) {
        const gx = px0 / TILE + tx
        const gy = py0 / TILE + ty
        if (gx < 0 || gy < 0 || gx >= this.w || gy >= this.h) continue
        this.paintTile(p, this.tiles[gy * this.w + gx]!, gx, gy, tx * TILE, ty * TILE)
      }
  }
}
