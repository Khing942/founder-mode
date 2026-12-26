// Builds a region: the ground (Dallas's streets, parks and water from dallas.ts), landmarks at their
// spots, compact lots along every block frontage (each one a place: a home, a real business,
// an office tower), stations, and the props that make a street a street. Pure and seeded: the page
// and the server build the same city, so a building id is the same everywhere.

import { type GroundDef, MAT, type Mat, type RoadFeature, TC, VectorGround } from '../../engine/ground'
import { hash, hash01, hashStr, inPoly, rng, type Rng, segDist } from '../../engine/math'
import { Cell, type Door, type MapLabel, type Placed, TILE } from '../../engine/types'
import { type BuildingLook, type BuildingStyle, facadeHeight } from './art/buildings'
import { billboardFor } from './art/billboards' // signs:
import { footColors } from './art/footprints'
import { landmark } from './art/landmarks'
import { ON_WALK } from './art/street-props' // lm:
import { landmarkClaims, type LmFit, lmKeep, lmRestore } from './landmarks-data' // lm:
import { type Area, type District, districtIn, DISTRICTS, type OsmBuilding, type OsmPoi } from './geo'
import { dallasSpec } from './dallas'
import { objectKind } from './objects'
import type { FootCat } from './mapdata/schema'
import { BIG_TECH, type Character, PLACES, type PlaceKind, placeKind } from './places'

export interface Building {
  id: string
  /** The outdoor map it stands on ('sf', 'peninsula'). */
  map: string
  x: number
  y: number
  w: number
  d: number
  door: { x: number; y: number } | null
  kind: string
  name: string
  district: string
  tier: number
  floors: number
  look?: BuildingLook
  landmark?: string
  solid: boolean
  interior: string | null
  people: readonly (readonly [string, number])[]
  sells: readonly string[]
  tags: readonly string[]
  /** The company inside an office, if it is a named one. */
  company?: { name: string; industry: string; blurb?: string }
  hours?: readonly [number, number]
  /** Which side its door is on: the street it faces. */
  face?: 'S' | 'N' | 'E' | 'W'
  /** Other businesses inside, each a Building of its own (id `${id}~${n}`) sharing this door. */
  tenants?: string[]
  /** For a tenant: the building it is in. */
  parent?: string
  /** For homes: luxury, standard, run-down SRO or the cheaper outskirts. */
  housing?: 'luxury' | 'standard' | 'sketchy' | 'outskirts'
  /** Street address ("2145 Mission St") when it has one. */
  address?: string
  /** How hard it is to break into: 0 (an open gate) .. 5 (a bank, a tech HQ, a tower's lobby). */
  security?: number
  /** People live here: its front door (a house) or its unit doors (apartments) can be knocked on. */
  residential?: boolean
  /** A way in besides the front door: the tile to stand on outside a back door, or outside a side window. */
  backDoor?: { x: number; y: number }
  window?: { x: number; y: number }
  /** A business that closes: after hours (see `hours`, or 8pm to 7am for offices) it is dark and locked. */
  afterHours?: boolean
  /** A real footprint (footprint source): its outline, tile coordinates, clockwise on screen, at its true angle. */
  poly?: Float32Array
  /** Courtyards inside the outline (footprint source). */
  holes?: Float32Array[]
  /** Roof height, metres (footprint source). */
  hm?: number
  /** What OpenStreetMap calls the building (footprint source). */
  fcat?: FootCat
}

export interface Station {
  id: string
  name: string
  line: 'bart' | 'caltrain' | 'ferry' | 'cable' | 'muni'
  /** Where the entrance (or dock) is, and where you appear when you arrive. */
  x: number
  y: number
  exit: { x: number; y: number }
  /** A station that is a building (DART rail): its id. */
  building?: string
  /** Every line that stops here (Butler Trail: DART Rail and DART). */
  lines?: readonly Station['line'][]
}

export interface City {
  /** The outdoor map's id ('sf', 'peninsula'). */
  id: string
  name: string
  spec: RegionSpec
  districtAt(x: number, y: number): District | undefined
  ground: VectorGround
  cells: Uint8Array
  w: number
  h: number
  buildings: Building[]
  /** Every building and every business inside one, by id. */
  byId: Map<string, Building>
  props: Placed[]
  doors: Door[]
  stations: Station[]
  spawn: { x: number; y: number }
  /** Which building occupies each tile (index+1), 0 for none. */
  owner: Int32Array
  /** Street, park and neighbourhood names to draw on the map. */
  labels: MapLabel[]
  /** How long building it took, ms, by stage. */
  timings: Record<string, number>
}

/** A place the region puts at a fixed spot (tile coordinates of its centre). */
export interface FixedPlace {
  id: string
  kind: string
  name: string
  landmark?: string
  at: [number, number]
  foot?: [number, number]
  people?: [string, number][]
  interior?: string
  floors?: number
  sells?: string[]
  tags?: string[]
  company?: string
  /** For a company that isn't one of the city's tech names. */
  industry?: string
  /** Exterior style for a fixed place without a landmark sprite. */
  style?: BuildingStyle
  solid?: boolean
  /** A landmark at its true spot: its solid tiles and door (landmarks-data.ts). */
  lm?: LmFit // lm:
  /** Its real street address, where it's public. */
  address?: string
  /** Its real wall colour, where it's famous for one. */
  color?: string
  /** Its real opening hours (founder-spots.ts). */
  hours?: readonly [number, number] // lm:
  /** Its name claims only the OpenStreetMap place it stands for, not the chain's other branches (founder and main-street spots). */
  local?: boolean // lm:
}

export interface Stop {
  id: string
  name: string
  line: Station['line']
  at: [number, number]
  /** DART rail stops: the building that is the station. */
  building?: string
  /** An underground station (an entrance on the sidewalk) or a stop on the street. */
  subway?: boolean
  lines?: Station['line'][]
}

/** Puts a prop near a tile: kind, x, y, footprint, variant, solid. */
/** Puts a prop at the nearest free spot to tile (x, y) (its top-left); `park` keeps it on park ground with a walkable ring round it. */
export type Near = (kind: string, x: number, y: number, fw?: number, fh?: number, variant?: number, solid?: boolean, park?: boolean) => void

/** Everything that makes one outdoor region: its shape, streets, neighbourhoods and fixed places. */
export interface RegionSpec {
  id: string
  name: string
  /** Building ids start with this (b12_40), so regions never share one. */
  prefix: string
  w: number
  h: number
  land: readonly (readonly number[])[]
  areas: readonly Area[]
  roads: readonly RoadFeature[]
  districts: readonly District[]
  fixed: readonly FixedPlace[]
  stops: readonly Stop[]
  /** A street grid: spacing and offset, in tiles (hand-drawn regions). */
  grid: { gx: number; gy: number; ox: number; oy: number } | null
  seed: string
  swimReach?: number
  /** Ground height, for hill shading and sea cliffs. */
  elevation?: GroundDef['elevation']
  /** Roads with only beach and dunes on their ocean (west) side: nothing is built there. */
  coastRoads?: RegExp
  spawnStation: string
  /** Streets lined with palms instead of street trees. */
  palms?: readonly string[]
  /** Named props: sea lions, bison, park signs. */
  spots?(near: Near): void
  /** Extra weight for a place kind in a district (Uptown's VC firms). */
  kindBoost?(district: District | undefined, kind: string): number
  /** The neighbourhood at a tile, when the districts' rects aren't enough. */
  districtAt?(x: number, y: number): District | undefined
  /** District ground per cell, for the ground painter. */
  baseGrid?: { mats: Uint8Array; w: number; scale: number }
  /** Real businesses and named buildings to put in the lots (empty lots get homes and offices). */
  pois?: readonly OsmPoi[]
  named?: readonly OsmBuilding[]
  /** Where its buildings come from; absent: procedural lots along every block frontage. */
  buildings?: BuildingSource
}

/** Where a region's buildings come from: Dallas's real footprints, or procedural frontage lots. */
export type BuildingSourceId = 'footprints' | 'lots'

/** A source of buildings: it fills the region's free land after the landmarks and stations are in. */
export interface BuildingSource {
  id: BuildingSourceId
  /** Puts every building in (ctx.take); returns the businesses inside other buildings. */
  build(ctx: SourceCtx): Building[]
}

/** What a building source works with. */
export interface SourceCtx {
  spec: RegionSpec
  W: number
  H: number
  seed: number
  ground: VectorGround
  /** Placement classes per tile (C_FREE, C_WALK...). */
  cls: Uint8Array
  cells: Uint8Array
  owner: Int32Array
  buildings: Building[]
  districtAt(x: number, y: number): District | undefined
  /** Fixed places without a landmark (named offices, VC firms): the source puts each in the building at its spot. */
  fixed: readonly FixedPlace[]
  /** Names already standing as landmarks. */
  claimed: ReadonlySet<string>
  /** Adds a building and claims its tiles: its rectangle, or `tiles` (indices y * W + x). */
  take(b: Building, tiles?: ArrayLike<number>): void
}

let sfSource: BuildingSourceId = 'footprints'

/** Switches Dallas between real footprints and procedural lots (to compare them); the city rebuilds on next use. */
export function setBuildingSource(id: BuildingSourceId): void {
  if (id === sfSource) return
  sfSource = id
  sfSpec = undefined
  built.delete('sf')
}

// Fixed places live in dallas.ts (DALLAS_FIXED).

const shortened = new Map<string, string>()

/** Shortens a street name the way signs do: "Main Street" -> "Main St". */
export function shortStreet(name: string): string {
  const hit = shortened.get(name)
  if (hit !== undefined) return hit
  const out = name
    .replace(/Street/g, 'St')
    .replace(/Avenue/g, 'Ave')
    .replace(/Boulevard/g, 'Blvd')
    .replace(/Drive/g, 'Dr')
    .replace(/Place/g, 'Pl')
    .replace(/Terrace/g, 'Ter')
    .replace(/Lane/g, 'Ln')
    .replace(/Road/g, 'Rd')
    .replace(/Court/g, 'Ct')
    .replace(/Doctor/g, 'Dr')
  if (shortened.size < 20000) shortened.set(name, out)
  return out
}



const rectPts = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1]

/** Calls fn for every tile whose centre is inside a polygon (tile coordinates), scanline by scanline. */
export function forTilesIn(pts: readonly number[], W: number, H: number, fn: (x: number, y: number) => void): void {
  const n = pts.length / 2
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < n; i++) {
    minY = Math.min(minY, pts[i * 2 + 1]!)
    maxY = Math.max(maxY, pts[i * 2 + 1]!)
  }
  const xs: number[] = []
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(H - 1, Math.ceil(maxY)); y++) {
    const py = y + 0.5
    xs.length = 0
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = pts[i * 2 + 1]!
      const yj = pts[j * 2 + 1]!
      if (yi > py !== yj > py) xs.push(pts[i * 2]! + ((py - yi) / (yj - yi)) * (pts[j * 2]! - pts[i * 2]!))
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.ceil(xs[k]! - 0.5)); x <= Math.min(W - 1, Math.floor(xs[k + 1]! - 0.5)); x++) fn(x, y)
  }
}

export function polyArea(pts: readonly number[]): number {
  let a = 0
  const n = pts.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) a += (pts[j * 2]! + pts[i * 2]!) * (pts[j * 2 + 1]! - pts[i * 2 + 1]!)
  return Math.abs(a / 2)
}

/** Grid streets for hand-drawn regions, cut where they would cross parks, water, landmarks or run beside a named road. */
function gridStreets(spec: RegionSpec, ground: VectorGround, nobuild: Uint8Array, reserved: number[][]): RoadFeature[] {
  const out: RoadFeature[] = []
  if (!spec.grid) return out
  const { gx: GX, gy: GY, ox: OX, oy: OY } = spec.grid
  const districtAt = (x: number, y: number) => districtIn(spec.districts, x, y)
  const named: [number, number, number, number, number, number][] = []
  for (const r of spec.roads)
    for (let i = 0; i + 3 < r.pts.length; i += 2) {
      const [ax, ay, bx, by] = [r.pts[i]!, r.pts[i + 1]!, r.pts[i + 2]!, r.pts[i + 3]!]
      const len = Math.hypot(bx - ax, by - ay) || 1
      named.push([ax, ay, bx, by, (bx - ax) / len, (by - ay) / len])
    }
  const inRect = (x: number, y: number, r: number[]) => x >= r[0]! && x <= r[2]! && y >= r[1]! && y <= r[5]!
  const ok = (x: number, y: number, dx: number, dy: number) => {
    const tx = Math.floor(x)
    const ty = Math.floor(y)
    if (tx < 0 || ty < 0 || tx >= spec.w || ty >= spec.h) return false
    if (ground.tileClass(tx, ty) === TC.water || nobuild[ty * spec.w + tx]) return false
    for (const r of reserved) if (inRect(x, y, r)) return false
    for (const [ax, ay, bx, by, ux, uy] of named) {
      if (Math.abs(ux * dx + uy * dy) < 0.85) continue
      if (segDist(x, y, ax, ay, bx, by)[0] < 6.5) return false
    }
    return true
  }
  const emit = (pts: [number, number][], alley: boolean) => {
    if (pts.length < 2) return
    const [a, b] = [pts[0]!, pts[pts.length - 1]!]
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 5) return
    out.push({ style: alley ? 'alley' : 'street', w: alley ? 1.5 : 2, walk: alley ? 0.3 : 0.7, pts: [a[0], a[1], b[0], b[1]] })
  }
  for (let k = 0; OY + k * GY < spec.h; k++) {
    const y = OY + k * GY
    let run: [number, number][] = []
    let alley = false
    for (let x = 0; x <= spec.w; x += 0.5) {
      const d = districtAt(x, y)
      const thisAlley = !!d && (d.character === 'downtown' || d.character === 'soma' || d.character === 'campus') && k % 2 === 1
      if (ok(x, y, 1, 0) && (run.length === 0 || thisAlley === alley)) {
        if (run.length === 0) alley = thisAlley
        run.push([x, y])
      } else {
        emit(run, alley)
        run = ok(x, y, 1, 0) ? [[x, y]] : []
        alley = thisAlley
      }
    }
    emit(run, alley)
  }
  for (let k = 0; OX + k * GX < spec.w; k++) {
    const x = OX + k * GX
    let run: [number, number][] = []
    for (let y = 0; y <= spec.h; y += 0.5) {
      if (ok(x, y, 0, 1)) run.push([x, y])
      else {
        emit(run, false)
        run = []
      }
    }
    emit(run, false)
  }
  return out
}

/** Where a footprint fits, nearest to (x, y). */
function placeNear(fits: (x: number, y: number) => boolean, x: number, y: number, radius = 10): [number, number] | null {
  for (let r = 0; r <= radius; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        if (fits(x + dx, y + dy)) return [x + dx, y + dy]
      }
  return null
}

// Tile classes for placement.
export const C_FREE = 0
export const C_ROAD = 1
export const C_WALK = 2
export const C_WATER = 3
export const C_PARK = 4
export const C_BUILT = 5
export const C_TRACK = 6
export const C_KEEP = 7
export const C_PATH = 8
/** A front garden or a side passage: walkable, kept free of buildings. */
export const C_YARD = 9

/** Areas nothing gets built on (parks, beaches, water, sports fields); small lawns and gardens can be built over. */
const BLOCKING = new Set(['park', 'wood', 'scrub', 'sand', 'beach', 'water', 'wetland', 'golf', 'pitch', 'playground', 'dogpark', 'cemetery', 'stadium', 'plaza', 'island'])

const GENERIC = new Set(['house', 'apartments', 'hacker_house', 'office', 'startup_loft', 'factory', 'shipping'])

interface Lot {
  x: number
  y: number
  w: number
  d: number
  face: 'S' | 'N' | 'E' | 'W'
  door: { x: number; y: number }
  district: District | undefined
  street: string
  /** Distance along its street, tiles (for the house number). */
  along: number
  side: number
  floors: number
  b?: Building
  poi?: OsmPoi
  named?: OsmBuilding
  tenants: OsmPoi[]
}

const built = new Map<string, City>()

/** Rows a standard sprite's roof reaches above its lot, for a building this tall. */
export const roofRows = (floors: number) => Math.max(0, Math.ceil((facadeHeight({ floors } as BuildingLook) - 16) / 32))

/** A north-facing building short enough to hang from its lot's top edge (so it never covers the street). */
export const topAligned = (b: Building) => b.face === 'N' && roofRows(b.floors) <= b.d - 2

/** Kinds that stand alone: no other businesses inside, and a height of their own. */
export const ALONE = new Set(['church', 'school', 'fire_station', 'police', 'gas_station', 'museum', 'library'])
export const MAX_FLOORS: Record<string, number> = { church: 3, house: 3, school: 4, fire_station: 3, gas_station: 1, police: 4, auto_repair: 2, laundromat: 4 }

/** Builds (once) and returns a region. */
export function buildRegion(spec: RegionSpec): City {
  const hit = built.get(spec.id)
  if (hit) return hit
  const timings: Record<string, number> = {}
  let clock = performance.now()
  const lap = (name: string) => {
    const now = performance.now()
    timings[name] = Math.round(now - clock)
    clock = now
  }
  const seed = hashStr(spec.seed)
  const W = spec.w
  const H = spec.h
  const districtAt = spec.districtAt ?? ((x: number, y: number) => districtIn(spec.districts, x, y))

  // 1. Where no lot is laid out: parks, beaches, fields, water; and `banned`, where no invented
  // building goes even beside a street: beach and dunes, sand, islands in park lakes. (Real
  // footprints follow the map: Strawberry Hill's pavilion and Fort Funston's buildings stand.)
  const nobuild = new Uint8Array(W * H)
  const banned = new Uint8Array(W * H)
  for (const a of spec.areas) {
    const blocks = a.cat ? BLOCKING.has(a.cat) || ((a.cat === 'grass' || a.cat === 'garden') && polyArea(a.pts) > 220) : !!a.noStreets
    if (blocks) forTilesIn(a.pts, W, H, (x, y) => (nobuild[y * W + x] = 1))
    // Islands in a park's lake (Strawberry Hill) get no invented building.
    if (a.cat === 'island') forTilesIn(a.pts, W, H, (x, y) => (banned[y * W + x] = 1))
  }
  // Nothing on the ocean side of a coast road (the Great Highway): only beach and dunes are there.
  if (spec.coastRoads) {
    const edge = new Float32Array(H).fill(-1)
    for (const r of spec.roads) {
      if (!r.name || !spec.coastRoads.test(r.name)) continue
      for (let i = 0; i + 3 < r.pts.length; i += 2) {
        const [ax, ay, bx, by] = [r.pts[i]!, r.pts[i + 1]!, r.pts[i + 2]!, r.pts[i + 3]!]
        const n = Math.ceil(Math.abs(by - ay) * 2) + 1
        for (let k = 0; k <= n; k++) {
          const y = Math.floor(ay + ((by - ay) * k) / n)
          const x = ax + ((bx - ax) * k) / n
          if (y >= 0 && y < H && (edge[y]! < 0 || x < edge[y]!)) edge[y] = x
        }
      }
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < edge[y]! - 1; x++) banned[y * W + x] = 1
  }
  // 2. Landmark footprints, so the grid streets avoid them.
  const fixedNames0 = new Set([...spec.fixed.map((f) => f.company ?? f.name), ...landmarkClaims()]) // lm:
  // With a building source, only landmarks stand on their own; the rest move into real buildings.
  const ownFixed = spec.buildings ? spec.fixed.filter((f) => f.lm) : [...spec.fixed, ...namedTowers(spec.named ?? [], fixedNames0)]
  const fixedFoot = ownFixed.map((f) => {
    const lm = f.landmark ? landmark(f.landmark) : undefined
    const foot = f.foot ?? (lm ? [lm.foot[0], lm.foot[1]] : [6, 5])
    return { f, foot: foot as [number, number], x: Math.round(f.at[0] - foot[0] / 2), y: Math.round(f.at[1] - foot[1] / 2) }
  })
  const reserved = fixedFoot.filter((f) => f.f.solid !== false && f.f.landmark).map((f) => rectPts(f.x - 1, f.y - 1, f.x + f.foot[0] + 1, f.y + f.foot[1] + 1))
  lap('areas')
  // 3. The ground: named roads (and, for hand-drawn regions, a grid cut around everything).
  const def = { w: W, h: H, land: spec.land, areas: spec.areas, roads: spec.roads, base: MAT.lawn as Mat, baseGrid: spec.baseGrid, seed, swimReach: spec.swimReach ?? 6, elevation: spec.elevation }
  let ground: VectorGround
  if (spec.grid) {
    const districtAreas = spec.districts
      .slice()
      .reverse()
      .map((d) => ({ pts: rectPts(d.rect[0], d.rect[1], d.rect[2], d.rect[3]), mat: groundOf(d.character), onLand: true }))
    const pre = new VectorGround({ ...def, areas: [...districtAreas, ...spec.areas] })
    ground = new VectorGround({ ...def, areas: [...districtAreas, ...spec.areas], roads: [...spec.roads, ...gridStreets(spec, pre, nobuild, reserved)] })
  } else ground = new VectorGround(def)
  lap('ground')
  // Nor on sand anywhere, mapped as a beach or not.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ground.tileMat(x, y) === MAT.sand) banned[y * W + x] = 1
  for (let i = 0; i < W * H; i++) if (banned[i]) nobuild[i] = 1
  const cells = ground.cells()
  const cls = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const c = ground.tcls[i]!
    cls[i] = c === TC.road ? C_ROAD : c === TC.walk ? C_WALK : c === TC.path ? C_PATH : c === TC.water ? C_WATER : c === TC.rail ? C_TRACK : nobuild[i] ? C_PARK : C_FREE
  }
  const streetOf = (x: number, y: number) => ground.roadOfTile(x, y)?.name ?? ''

  const buildings: Building[] = []
  const owner = new Int32Array(W * H)
  const take = (b: Building, tiles?: ArrayLike<number>) => {
    buildings.push(b)
    if (tiles) {
      for (let k = 0; k < tiles.length; k++) {
        const i = tiles[k]!
        owner[i] = buildings.length
        if (b.solid) {
          cls[i] = C_BUILT
          cells[i] = Cell.Solid
        }
      }
      if (b.door) cells[b.door.y * W + b.door.x] = Cell.Open
      return
    }
    for (let y = b.y; y < b.y + b.d; y++)
      for (let x = b.x; x < b.x + b.w; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue
        owner[y * W + x] = buildings.length
        if (b.solid) {
          cls[y * W + x] = C_BUILT
          cells[y * W + x] = Cell.Solid
        }
      }
    if (b.door) cells[b.door.y * W + b.door.x] = Cell.Open
  }

  // 4. Fixed places at their real spots.
  for (const { f, foot, x, y } of fixedFoot) {
    const lm = f.landmark ? landmark(f.landmark) : undefined
    const solid = f.solid ?? lm?.solid ?? true
    const hasDoor = solid && (!f.landmark || lm?.door !== null)
    const okFront = (c: number | undefined) => c === C_ROAD || c === C_WALK || (!!lm && (c === C_PARK || c === C_PATH))
    /** The side the door can open onto at (fx, fy), and the door tile; null if none. */
    const doorAt = (fx: number, fy: number): { face: Building['face']; x: number; y: number } | null => {
      const col = f.landmark ? (lm?.door ?? Math.floor(foot[0] / 2)) : Math.floor(foot[0] / 2)
      const row = Math.floor(foot[1] / 2)
      const at = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= W || yy >= H ? undefined : cls[yy * W + xx])
      if (okFront(at(fx + col, fy + foot[1]))) return { face: 'S', x: fx + col, y: fy + foot[1] - 1 }
      if (okFront(at(fx + foot[0], fy + row))) return { face: 'E', x: fx + foot[0] - 1, y: fy + row }
      if (okFront(at(fx - 1, fy + row))) return { face: 'W', x: fx, y: fy + row }
      if (okFront(at(fx + col, fy - 1))) return { face: 'N', x: fx + col, y: fy }
      return null
    }
    const fits = (fx: number, fy: number) => {
      for (let yy = fy; yy < fy + foot[1]; yy++)
        for (let xx = fx; xx < fx + foot[0]; xx++) {
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) return false
          const c = cls[yy * W + xx]!
          if (solid ? c !== C_FREE && c !== C_PARK && !(lm && c === C_PATH) : c === C_BUILT) return false
        }
      return !hasDoor || !!doorAt(fx, fy)
    }
    const spot = f.lm ? [x, y] : solid ? placeNear(fits, x, y, 40) : [x, y] // lm:
    if (!spot) continue
    const door = f.lm ? f.lm.door : hasDoor ? doorAt(spot[0], spot[1]) : null // lm:
    const district = districtAt(spot[0] + foot[0] / 2, spot[1] + foot[1] / 2)
    const company = f.company ? (BIG_TECH.find((c) => c.name === f.company) ?? { name: f.company, industry: f.industry ?? 'saas', blurb: undefined }) : undefined
    const pk = PLACES.find((p) => p.id === f.kind)
    const b: Building = {
      id: f.id,
      map: spec.id,
      x: spot[0],
      y: spot[1],
      w: foot[0],
      d: foot[1],
      door: door ? { x: door.x, y: door.y } : null,
      kind: f.kind,
      name: f.name,
      district: district?.name ?? spec.name,
      tier: district?.tier ?? 3,
      floors: f.floors ?? 1,
      landmark: f.landmark,
      solid,
      interior: f.interior ?? pk?.interior ?? (f.kind === 'office' ? 'office_lobby' : null),
      people: f.people ?? pk?.people ?? [['employee', 3]],
      sells: f.sells ?? pk?.sells ?? [],
      tags: f.tags ?? pk?.tags ?? (f.kind === 'office' ? ['tenants', 'lease_office'] : []),
      company: company ? { name: company.name, industry: company.industry, blurb: company.blurb } : undefined,
      face: door?.face ?? 'S',
    }
    if (f.id.startsWith('n_')) {
      // A named tower or complex: homes with rents to match, or offices.
      if (f.kind === 'apartments') b.housing = LUXURY.some((n) => f.name.startsWith(n)) ? 'luxury' : (district?.housing ?? 'standard')
      b.address = undefined
    }
    if (f.address) b.address = f.address
    if (f.hours) b.hours = f.hours // lm:
    if (!f.landmark) b.look = lookFor(b, district, rng(hashStr(f.id)), [f.style ?? 'glass'])
    if (f.color && b.look) b.look.color = f.color
    const keep = f.lm ? lmKeep(cells, cls, W, b) : null // lm:
    take(b)
    if (f.lm) lmRestore(f.lm, keep!, b, buildings.length, W, cells, owner, cls, ground.tcls, C_BUILT) // lm:
    if (b.door) {
      const o = b.face === 'E' ? [1, 0] : b.face === 'W' ? [-1, 0] : b.face === 'N' ? [0, -1] : [0, 1]
      keepClear(cls, W, H, b.door.x + o[0]!, b.door.y + o[1]!)
    }
  }
  lap('landmarks')

  // 5. Stations: an entrance on the sidewalk (or a stop sign, or a dock).
  const stations: Station[] = []
  const props: Placed[] = []
  const propTaken = new Uint8Array(W * H)
  const putProp = (kind: string, x: number, y: number, solid = true, variant = 0, data?: Record<string, unknown>) => {
    const k = objectKind(kind)
    const [fw, fh] = k ? k.foot : [1, 1]
    for (let yy = y; yy < y + fh; yy++)
      for (let xx = x; xx < x + fw; xx++) {
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) return false
        if (propTaken[yy * W + xx]) return false
      }
    for (let yy = y; yy < y + fh; yy++)
      for (let xx = x; xx < x + fw; xx++) {
        propTaken[yy * W + xx] = 1
        if (solid) cells[yy * W + xx] = Cell.Solid
      }
    props.push({ kind, x, y, variant, data })
    return true
  }
  const manual: { x: number; y: number; s: Station }[] = []
  for (const s of spec.stops) {
    const [sx, sy] = [Math.round(s.at[0]), Math.round(s.at[1])]
    const lines = s.lines ?? [s.line]
    if (s.building) {
      const b = buildings.find((bb) => bb.id === s.building)
      const exit = b?.door ? { x: b.door.x, y: b.door.y + 1 } : { x: sx, y: sy }
      stations.push({ id: s.id, name: s.name, line: s.line, x: exit.x, y: exit.y - 1, exit, building: b?.id, lines })
      continue
    }
    if (s.line === 'ferry') {
      const spot = placeNear((x, y) => (cls[y * W + x] === C_WALK || cls[y * W + x] === C_PATH || cls[y * W + x] === C_FREE || cls[y * W + x] === C_PARK) && [[0, 1], [1, 0], [0, -1], [-1, 0]].some(([dx, dy]) => cls[(y + dy!) * W + x + dx!] === C_WATER), sx, sy, 16)
      if (!spot) continue
      stations.push({ id: s.id, name: s.name, line: 'ferry', x: spot[0], y: spot[1], exit: { x: spot[0], y: spot[1] }, lines })
      putProp('buoy', spot[0], spot[1], false, 0, { station: s.id })
      continue
    }
    if (s.subway || s.line === 'caltrain') {
      // A 2x2 entrance on free ground with the sidewalk just below.
      const spot = placeNear(
        (x, y) => {
          for (let yy = y; yy < y + 2; yy++) for (let xx = x; xx < x + 2; xx++) if (cls[yy * W + xx] !== C_FREE && cls[yy * W + xx] !== C_PARK) return false
          return cls[(y + 2) * W + x] === C_WALK && cls[(y + 2) * W + x + 1] === C_WALK
        },
        sx,
        sy - 2,
        14,
      )
      if (!spot) continue
      putProp('bart_entrance', spot[0], spot[1], true, s.line === 'caltrain' ? 2 : s.line === 'muni' ? 1 : 0, { station: s.id })
      cells[(spot[1] + 1) * W + spot[0]] = Cell.Open
      cells[(spot[1] + 1) * W + spot[0] + 1] = Cell.Open
      for (let yy = spot[1]; yy < spot[1] + 2; yy++) for (let xx = spot[0]; xx < spot[0] + 2; xx++) cls[yy * W + xx] = C_BUILT
      stations.push({ id: s.id, name: s.name, line: s.line, x: spot[0], y: spot[1] + 1, exit: { x: spot[0], y: spot[1] + 2 }, lines })
      continue
    }
    // A DART bus stop on the street: a sign on the sidewalk; you board by using it.
    const spot = placeNear((x, y) => cls[y * W + x] === C_WALK && !propTaken[y * W + x], sx, sy, 8)
    if (!spot) continue
    putProp('muni_stop_sign', spot[0], spot[1], false, 0, { station: s.id })
    stations.push({ id: s.id, name: s.name, line: s.line, x: spot[0], y: spot[1], exit: { x: spot[0], y: spot[1] }, lines })
    manual.push({ x: spot[0], y: spot[1], s: stations[stations.length - 1]! })
  }
  lap('stations')

  // 6. Lots along every frontage: march along each street's sidewalk on both sides.
  const lots: Lot[] = []
  const lotAt = new Int32Array(W * H) // lot index + 1
  const free = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && cls[y * W + x] === C_FREE
  const front = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false
    const c = cls[y * W + x]
    return c === C_WALK || c === C_ROAD || c === C_KEEP
  }
  /** Whether a standard sprite's roof (`ext` rows above) would cover a street (a sidewalk is fine). */
  const roofClear = (x0: number, x1: number, y0: number, ext: number) => {
    for (let y = y0 - ext; y < y0; y++)
      for (let x = x0; x <= x1; x++) {
        if (y < 0) return false
        const c = cls[y * W + x]
        if (c === C_ROAD || c === C_TRACK) return false
      }
    return true
  }
  const sizeFor = (d: District | undefined, r: Rng): [number, number, number] => {
    const c = d?.character ?? 'residential'
    const fl = d?.floors ?? [1, 3]
    // Most buildings are low; a few are towers.
    const floors = Math.round(fl[0] + (fl[1] - fl[0]) * Math.pow(r(), 2.2))
    if (c === 'downtown') return [r.int(4, 7), r.int(5, 8), floors]
    if (c === 'soma' || c === 'industrial' || c === 'port') return [r.int(4, 7), r.int(5, 7), floors]
    if (c === 'campus') return [r.int(5, 8), r.int(5, 7), floors]
    if (c === 'mixed' || c === 'waterfront') return [r.int(2, 4), r.int(4, 6), floors]
    if (c === 'park') return [r.int(3, 4), r.int(3, 5), floors]
    if (detached(d)) return [r.int(3, 5), r.int(5, 6), floors]
    // Rows vary: the odd taller flat building or a wider double lot among the houses.
    const tall = r.chance(0.15) ? 1 : 0
    const wide = r.chance(0.12) ? r.int(1, 2) : 0
    return d?.styles.includes('sunset') ? [2 + wide, r.int(4, 5), floors + tall] : [r.int(2, 3) + wide, r.int(4, 5), floors + tall]
  }
  const tryLot = (tx: number, ty: number, face: Lot['face'], ux: number, uy: number, road: RoadFeature, along: number, side: number, minD = 3): number => {
    const district = districtAt(tx, ty)
    const r = rng(hash(tx, ty, seed))
    let [L, D, floors] = sizeFor(district, r)
    const downtown = district?.character === 'downtown'
    const homey = district?.character === 'residential' || district?.character === 'mixed'
    // Some houses sit back behind a front garden.
    const setback = homey && !detached(district) && minD === 3 && r.chance(0.16) ? 1 : 0
    const ax = face === 'W' ? tx + setback : face === 'E' ? tx - setback : tx
    const ay = face === 'N' ? ty + setback : face === 'S' ? ty - setback : ty
    for (; D >= minD; D--)
      for (let l = L; l >= 2; l--) {
        let x0: number
        let y0: number
        let w: number
        let h: number
        if (face === 'N' || face === 'S') {
          w = l
          h = D
          x0 = ux >= 0 ? ax : ax - l + 1
          y0 = face === 'S' ? ay - D + 1 : ay
        } else {
          w = D
          h = l
          y0 = uy >= 0 ? ay : ay - l + 1
          x0 = face === 'W' ? ax : ax - D + 1
        }
        let ok = true
        for (let y = y0; y < y0 + h && ok; y++) for (let x = x0; x < x0 + w && ok; x++) if (!free(x, y)) ok = false
        if (!ok) continue
        // The door: on the side facing the street, next to the sidewalk.
        let door: { x: number; y: number } | null = null
        const cands: [number, number, number, number][] = []
        if (face === 'S') for (let k = 0; k < w; k++) cands.push([x0 + ((Math.floor(w / 2) + k) % w), y0 + h - 1, 0, 1])
        else if (face === 'N') for (let k = 0; k < w; k++) cands.push([x0 + ((Math.floor(w / 2) + k) % w), y0, 0, -1])
        else for (let k = 0; k < h; k++) cands.push([face === 'W' ? x0 : x0 + w - 1, y0 + h - 1 - k, face === 'W' ? -1 : 1, 0])
        for (const [dx, dy, ox, oy] of cands)
          if (setback ? free(dx + ox, dy + oy) && front(dx + ox * 2, dy + oy * 2) : front(dx + ox, dy + oy)) {
            door = { x: dx, y: dy }
            break
          }
        if (!door) continue
        if (setback) {
          // The whole front garden must be there too.
          let yard = true
          if (face === 'N' || face === 'S') for (let x = x0; x < x0 + w && yard; x++) yard = free(x, face === 'S' ? y0 + h : y0 - 1)
          else for (let y = y0; y < y0 + h && yard; y++) yard = free(face === 'W' ? x0 - 1 : x0 + w, y)
          if (!yard) continue
        }
        // Keep roofs off the street: shorter buildings where the block is shallow.
        let fl = floors
        const extOf = (n: number) => Math.max(0, Math.ceil((facadeHeight({ floors: n } as BuildingLook) - 16) / 32))
        if (face === 'N') {
          while (fl > 1 && extOf(fl) > h - 2) fl--
        } else if (!(downtown && fl >= 12)) {
          while (fl > 1 && !roofClear(x0, x0 + w - 1, y0, extOf(fl))) fl--
          if (!roofClear(x0, x0 + w - 1, y0, extOf(fl))) continue
        }
        const lot: Lot = { x: x0, y: y0, w, d: h, face, door, district, street: road.name ?? '', along, side, floors: fl, tenants: [] }
        const li = lots.push(lot)
        for (let y = y0; y < y0 + h; y++)
          for (let x = x0; x < x0 + w; x++) {
            cls[y * W + x] = C_BUILT
            lotAt[y * W + x] = li
          }
        const mark = (x: number, y: number) => free(x, y) && (cls[y * W + x] = C_YARD)
        if (setback) {
          if (face === 'N' || face === 'S') for (let x = x0; x < x0 + w; x++) mark(x, face === 'S' ? y0 + h : y0 - 1)
          else for (let y = y0; y < y0 + h; y++) mark(face === 'W' ? x0 - 1 : x0 + w, y)
        }
        // Now and then a narrow passage to the backyards between two buildings.
        if (homey && !detached(district) && minD === 3 && r.chance(0.07)) {
          if (face === 'N' || face === 'S') for (let y = y0; y < y0 + h; y++) mark(ux >= 0 ? x0 + w : x0 - 1, y)
          else for (let x = x0; x < x0 + w; x++) mark(x, uy >= 0 ? y0 + h : y0 - 1)
        }
        return face === 'N' || face === 'S' ? w : h
      }
    return 0
  }
  for (const road of spec.buildings ? [] : ground.def.roads) {
    if (road.walk <= 0 || road.style === 'path' || road.style === 'rail' || road.style === 'bikeway' || road.style === 'highway' || road.style === 'bridge') continue
    let along = 0
    for (let i = 0; i + 3 < road.pts.length; i += 2) {
      const ax = road.pts[i]!
      const ay = road.pts[i + 1]!
      const bx = road.pts[i + 2]!
      const by = road.pts[i + 3]!
      const len = Math.hypot(bx - ax, by - ay)
      if (len < 1) continue
      const ux = (bx - ax) / len
      const uy = (by - ay) / len
      for (const side of [1, -1]) {
        const nx = -uy * side
        const ny = ux * side
        const face: Lot['face'] = Math.abs(ny) >= Math.abs(nx) ? (ny > 0 ? 'N' : 'S') : nx > 0 ? 'W' : 'E'
        const off = road.w / 2 + road.walk + 0.85
        for (let t = 0; t < len; ) {
          const tx = Math.floor(ax + ux * t + nx * off)
          const ty = Math.floor(ay + uy * t + ny * off)
          const step = free(tx, ty) ? tryLot(tx, ty, face, ux, uy, road, along + t, side) : 0
          // Big houses stand apart, with a side yard.
          const yard = step > 0 && detached(districtAt(tx, ty)) ? 1.5 : 0
          t += step > 0 ? Math.max(1, step / Math.max(Math.abs(face === 'N' || face === 'S' ? ux : uy), 0.5)) - 0.5 + yard : 1
        }
      }
      along += len
    }
  }
  // Then every stretch of frontage still empty gets a smaller building facing the street it touches.
  for (let y = 1; y < (spec.buildings ? 0 : H - 1); y++)
    for (let x = 1; x < W - 1; x++) {
      if (!free(x, y)) continue
      const face: Lot['face'] | null = front(x, y + 1) ? 'S' : front(x, y - 1) ? 'N' : front(x - 1, y) ? 'W' : front(x + 1, y) ? 'E' : null
      if (!face || detached(districtAt(x, y))) continue
      const [ox, oy] = face === 'S' ? [0, 1] : face === 'N' ? [0, -1] : face === 'W' ? [-1, 0] : [1, 0]
      const road = ground.roadOfTile(x + ox, y + oy)
      if (!road || road.walk <= 0) continue
      tryLot(x, y, face, 1, 1, road, Math.hypot(x - road.pts[0]!, y - road.pts[1]!), face === 'S' || face === 'W' ? 1 : -1, 2)
    }
  // Downtown, in the Deep Ellum and in the industrial blocks, buildings grow into the block (deeper, then
  // wider) until the block is built out; every one keeps its street door.
  const dense = (c: string | undefined) => c === 'downtown' || c === 'soma' || c === 'campus' || c === 'industrial' || c === 'port'
  const grow = (li: number, dir: 'up' | 'down' | 'left' | 'right'): boolean => {
    const lot = lots[li - 1]!
    if ((dir === 'up' || dir === 'down' ? lot.d : lot.w) >= 14) return false
    const ext = Math.max(0, Math.ceil((facadeHeight({ floors: lot.floors } as BuildingLook) - 16) / 32))
    const row = dir === 'up' ? lot.y - 1 : dir === 'down' ? lot.y + lot.d : -1
    const col = dir === 'left' ? lot.x - 1 : dir === 'right' ? lot.x + lot.w : -1
    if (row >= 0) {
      for (let x = lot.x; x < lot.x + lot.w; x++) if (!free(x, row)) return false
      if (lot.face !== 'N' && dir === 'up' && lot.floors < 4 && !roofClear(lot.x, lot.x + lot.w - 1, row, ext)) return false
      for (let x = lot.x; x < lot.x + lot.w; x++) ((cls[row * W + x] = C_BUILT), (lotAt[row * W + x] = li))
      if (dir === 'up') lot.y--
      lot.d++
    } else {
      for (let y = lot.y; y < lot.y + lot.d; y++) if (!free(col, y)) return false
      if (lot.face !== 'N' && lot.floors < 4 && !roofClear(col, col, lot.y, ext)) return false
      for (let y = lot.y; y < lot.y + lot.d; y++) ((cls[y * W + col] = C_BUILT), (lotAt[y * W + col] = li))
      if (dir === 'left') lot.x--
      lot.w++
    }
    return true
  }
  // Away from the street first, then sideways, a step per lot per round so neighbours share fairly.
  const away = { S: 'up', N: 'down', W: 'right', E: 'left' } as const
  const sideways = { S: ['left', 'right'], N: ['left', 'right'], W: ['up', 'down'], E: ['up', 'down'] } as const
  for (let round = 0; round < 12; round++) {
    let grew = false
    for (let li = 1; li <= lots.length; li++) {
      const lot = lots[li - 1]!
      if (!dense(lot.district?.character)) continue
      if (grow(li, away[lot.face])) grew = true
      else if (round >= 4) for (const d of sideways[lot.face]) if (grow(li, d)) grew = true
    }
    if (!grew && round >= 4) break
  }
  lap('lots')

  // 7. Who is in each lot: named buildings and real businesses where they really are.
  const lotNear = (x: number, y: number, radius: number, ok: (l: Lot) => boolean): Lot | undefined => {
    const cx = Math.floor(x)
    const cy = Math.floor(y)
    for (let r = 0; r <= radius; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
          const xx = cx + dx
          const yy = cy + dy
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
          const li = lotAt[yy * W + xx]!
          if (li && ok(lots[li - 1]!)) return lots[li - 1]
        }
    return undefined
  }
  const fixedNames = new Set([...buildings.map((b) => b.company?.name ?? b.name), ...landmarkClaims()]) // lm:
  for (const n of spec.named ?? []) {
    if (fixedNames.has(n.name) || n.cat === 'station') continue
    const lot = lotNear(n.x, n.y, 8, (l) => !l.named)
    if (lot) lot.named = n
  }
  const capacity = (l: Lot) => Math.max(1, Math.min(8, Math.floor((l.w * l.d) / 5)))
  for (const p of spec.pois ?? []) {
    if (p.kind === 'bike_dock' || p.kind === 'accelerator' || p.kind === 'city_hall' || fixedNames.has(p.name)) continue
    const lot = lotNear(p.x, p.y, 6, (l) => !l.poi || (!ALONE.has(l.poi.kind) && !ALONE.has(p.kind) && l.tenants.length + 1 < capacity(l)))
    if (!lot) continue
    if (!lot.poi) lot.poi = p
    else lot.tenants.push(p)
  }
  lap('businesses')

  // 8. A building on every lot.
  const tenants: Building[] = []
  for (const lot of lots) {
    const b = lotBuilding(spec, lot, seed)
    take(b)
    keepClear(cls, W, H, lot.door.x + (lot.face === 'W' ? -1 : lot.face === 'E' ? 1 : 0), lot.door.y + (lot.face === 'S' ? 1 : lot.face === 'N' ? -1 : 0))
    if (lot.tenants.length) {
      b.tenants = []
      lot.tenants.forEach((p, i) => {
        const t = tenantBuilding(b, p, i)
        b.tenants!.push(t.id)
        tenants.push(t)
      })
    }
  }
  if (spec.buildings) {
    const claimed = new Set([...buildings.map((b) => b.company?.name ?? b.name), ...landmarkClaims()]) // lm:
    const fixed = spec.fixed.filter((f) => !f.lm)
    tenants.push(...spec.buildings.build({ spec, W, H, seed, ground, cls, cells, owner, buildings, districtAt, fixed, claimed, take }))
  }
  lap('buildings')

  // 9. What a break-in or a knock needs to know about each building.
  for (const b of buildings) annotate(b, cls, W, H)
  const byIdx = new Map(buildings.map((b) => [b.id, b]))
  for (const t of tenants) Object.assign(t, securityOf(t), { residential: false, backDoor: byIdx.get(t.parent!)?.backDoor, window: byIdx.get(t.parent!)?.window })
  lap('interiors')

  // 9b. Along diagonal and curved streets the lots step back from the sidewalk in a staircase:
  // pave the leftover corners out to the building fronts, so buildings don't float on lawns.
  const paved = new Uint8Array(W * H)
  for (let ring = 1; ring <= 3; ring++)
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x
        if (cls[i] !== C_FREE || paved[i]) continue
        let street = false
        let building = false
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const c = cls[i + dy * W + dx]
            if (c === C_WALK || c === C_ROAD || c === C_KEEP || (paved[i + dy * W + dx] && paved[i + dy * W + dx]! < ring)) street = true
            if (c === C_BUILT) building = true
          }
        if (!street || !building) continue
        const d = districtAt(x, y)
        if (detached(d) || d?.character === 'park') continue
        paved[i] = ring
        ground.baseMat[i] = MAT.sidewalk
      }
  lap('forecourts')

  // 10. Props.
  scatterProps(spec, ground, cls, cells, owner, propTaken, putProp, seed, W, H, districtAt, streetOf)
  for (let i = 0; i < cls.length; i++) if (cls[i] === C_KEEP) cls[i] = C_WALK
  lap('props')

  // 11. Doors, and only doors you can walk to.
  const spawn = stations.find((s) => s.id === spec.spawnStation)?.exit ?? { x: Math.floor(W / 2), y: Math.floor(H / 2) }
  const seen = reachable(cells, W, H, spawn.x, spawn.y)
  const doors: Door[] = []
  for (const b of buildings) {
    if (!b.door) continue
    if (!seen[b.door.y * W + b.door.x] && b.id !== 'alcatraz') {
      // An island lot or a dead end: it stays standing, closed.
      cells[b.door.y * W + b.door.x] = Cell.Solid
      b.door = null
      continue
    }
    // Homes are knocked on (their interior is there for invitations and break-ins); the rest you walk into.
    const knock = !b.interior || b.kind === 'house'
    doors.push({ x: b.door.x, y: b.door.y, to: b.interior ? `b:${b.id}:0` : '', tx: 0, ty: 0, kind: knock ? 'knock' : 'door', label: b.name || b.address || undefined, data: { building: b.id } })
  }
  // Back doors and windows only where you can walk to them from the street (not a sealed courtyard).
  const parents = new Map<string, Building>()
  for (const b of buildings) {
    if (b.backDoor && !seen[b.backDoor.y * W + b.backDoor.x]) b.backDoor = undefined
    if (b.window && !seen[b.window.y * W + b.window.x]) b.window = undefined
    parents.set(b.id, b)
  }
  for (const t of tenants) {
    const p = parents.get(t.parent!)
    t.backDoor = p?.backDoor
    t.window = p?.window
  }
  for (const s of stations) {
    if (s.building || s.line === 'ferry') continue
    const label = `${s.name} ${s.line === 'bart' ? 'DART Rail' : s.line === 'caltrain' ? 'DART Rail' : 'DART Bus'}`
    const data = { station: s.id, line: s.line, manual: !manual.some((m) => m.s === s) ? undefined : true }
    if (data.manual) doors.push({ x: s.x, y: s.y, to: `station:${s.id}`, tx: 0, ty: 0, kind: 'station', label, data })
    else for (const dx of [0, 1]) doors.push({ x: s.x + dx, y: s.y, to: `station:${s.id}`, tx: 0, ty: 0, kind: 'station', label, data })
  }
  lap('doors')

  const byId = new Map<string, Building>()
  for (const b of buildings) byId.set(b.id, b)
  for (const t of tenants) byId.set(t.id, t)
  const region: City = {
    id: spec.id,
    name: spec.name,
    spec,
    districtAt,
    ground,
    cells,
    w: W,
    h: H,
    buildings,
    byId,
    props,
    doors,
    stations,
    spawn,
    owner,
    labels: mapLabels(spec, ground, buildings, districtAt),
    timings,
  }
  ground.roofs = roofsOf(region)
  lap('labels')
  built.set(spec.id, region)
  return region
}

/** Neighbourhoods of detached houses with side yards and hedges (Highland Park, Sea Cliff...). */
const detached = (d: District | undefined) => !!d?.styles.includes('mansion')

const SECURITY: Record<string, number> = {
  house: 1, hacker_house: 1, apartments: 2, cafe: 2, restaurant: 2, taqueria: 1, bar: 2, boba: 1, bakery: 1, dessert: 1, bodega: 2, salon: 1, laundromat: 1, shop: 2, clothing: 3,
  bookstore: 2, bike_shop: 2, furniture: 2, electronics: 3, apple_store: 4, supermarket: 3, grocery: 2, pharmacy: 3, dispensary: 4, hardware: 2, gas_station: 2,
  office: 3, startup_loft: 2, coworking: 2, agency: 3, recruiter: 3, real_estate: 2, law_firm: 4, vc_firm: 4, accelerator: 3, bank: 5, exchange: 5,
  factory: 2, shipping: 2, auto_repair: 2, dealership: 3, fish_market: 1, hotel: 3, gym: 2, climbing: 2, yoga: 1, night_club: 2, theater: 2, cinema: 2,
  museum: 4, school: 2, university: 2, library: 2, church: 1, clinic: 3, hospital: 3, police: 5, fire_station: 3, city_hall: 5, courthouse: 5, government: 4,
  community_center: 1, post_office: 3, market: 1, market_hall: 2,
}
/** Never closes. */
const ALWAYS_OPEN = new Set(['hospital', 'police', 'fire_station', 'hotel', 'gas_station', 'station', 'transit_center', 'viewpoint', 'bridge', 'gate'])
const HOMES = new Set(['house', 'apartments', 'hacker_house'])

/** How hard a place is to get into, whether people live there, and whether it closes after hours. */
function securityOf(b: Building): Pick<Building, 'security' | 'afterHours'> {
  let sec = SECURITY[b.kind] ?? 2
  if (b.company && BIG_TECH.some((c) => c.name === b.company!.name)) sec = 5
  else if (b.company) sec = Math.max(sec, 3)
  if (b.floors >= 20) sec = Math.max(sec, 4)
  if (b.housing === 'luxury') sec = Math.max(sec, 4)
  if (b.housing === 'sketchy') sec = Math.min(sec, 1)
  if (b.landmark && b.kind !== 'bridge' && b.kind !== 'gate') sec = Math.max(sec, 4)
  return { security: Math.max(0, Math.min(5, sec)), afterHours: !HOMES.has(b.kind) && !ALWAYS_OPEN.has(b.kind) && b.kind !== 'annex' }
}

/** Security and the ways in besides the front door: a back door to the yard behind, a side window. */
function annotate(b: Building, cls: Uint8Array, W: number, H: number): void {
  Object.assign(b, securityOf(b))
  b.residential = HOMES.has(b.kind)
  if (!b.solid || !b.door || b.poly) return
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && (cls[y * W + x] === C_FREE || cls[y * W + x] === C_PARK || cls[y * W + x] === C_WALK || cls[y * W + x] === C_PATH || cls[y * W + x] === C_KEEP || cls[y * W + x] === C_YARD)
  const f = b.face ?? 'S'
  // The back: the side opposite the street, at the door's column or row.
  const back: [number, number] = f === 'S' ? [b.door.x, b.y - 1] : f === 'N' ? [b.door.x, b.y + b.d] : f === 'W' ? [b.x + b.w, b.door.y] : [b.x - 1, b.door.y]
  if (open(back[0], back[1])) b.backDoor = { x: back[0], y: back[1] }
  // A window on either side wall.
  const sides: [number, number][] = f === 'S' || f === 'N' ? [[b.x - 1, b.y + Math.floor(b.d / 2)], [b.x + b.w, b.y + Math.floor(b.d / 2)]] : [[b.x + Math.floor(b.w / 2), b.y - 1], [b.x + Math.floor(b.w / 2), b.y + b.d]]
  for (const [x, y] of sides)
    if (open(x, y)) {
      b.window = { x, y }
      break
    }
}

export function keepClear(cls: Uint8Array, W: number, H: number, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return
  if (cls[y * W + x] === C_FREE || cls[y * W + x] === C_WALK) cls[y * W + x] = C_KEEP
}

function reachable(cells: Uint8Array, W: number, H: number, sx: number, sy: number): Uint8Array {
  const seen = new Uint8Array(W * H)
  const stack = new Int32Array(W * H)
  let n = 0
  const start = sy * W + sx
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) return seen
  seen[start] = 1
  stack[n++] = start
  while (n) {
    const i = stack[--n]!
    const x = i % W
    if (x > 0 && !seen[i - 1] && cells[i - 1] === Cell.Open) ((seen[i - 1] = 1), (stack[n++] = i - 1))
    if (x < W - 1 && !seen[i + 1] && cells[i + 1] === Cell.Open) ((seen[i + 1] = 1), (stack[n++] = i + 1))
    if (i >= W && !seen[i - W] && cells[i - W] === Cell.Open) ((seen[i - W] = 1), (stack[n++] = i - W))
    if (i < W * (H - 1) && !seen[i + W] && cells[i + W] === Cell.Open) ((seen[i + W] = 1), (stack[n++] = i + W))
  }
  return seen
}

/** The ground of a hand-drawn region's district. */
function groundOf(c: Character): Mat {
  if (c === 'downtown' || c === 'soma' || c === 'campus') return MAT.concrete
  if (c === 'industrial' || c === 'port') return MAT.yard
  return MAT.lawn
}

/** A street address for a lot: numbers climb along the street, odd on one side and even on the other. */
function addressOf(lot: Lot): string | undefined {
  if (!lot.street) return undefined
  const n = 100 + Math.floor((lot.along * 8) / 28) * 2 + (lot.side > 0 ? 1 : 0)
  return `${n} ${shortStreet(lot.street)}`
}

const POI_STYLE: Record<string, BuildingStyle[]> = {
  supermarket: ['glass', 'storefront'],
  hospital: ['glass', 'stone'],
  university: ['stone', 'glass'],
  school: ['stone'],
  church: ['stone'],
  hotel: ['stone', 'tower'],
  office: ['glass', 'stone', 'warehouse'],
  government: ['stone'],
  police: ['stone'],
  fire_station: ['stone'],
  theater: ['stone'],
  museum: ['stone'],
}

/** The building on a lot: a real business or named building where there is one, else a home or an office. */
function lotBuilding(spec: RegionSpec, lot: Lot, seed: number): Building {
  const id = `${spec.prefix}${lot.x}_${lot.y}`
  const r = rng(hashStr(id) ^ seed)
  const district = lot.district
  const address = addressOf(lot)
  const corridor = !!district?.corridors?.includes(lot.street)
  let kind: PlaceKind
  let name: string
  let floors = lot.floors
  let company: Building['company']
  let housing: Building['housing'] = district?.housing
  const named = lot.named
  const poi = lot.poi
  if (named && (named.cat === 'housing' || LUXURY.some((n) => named.name.startsWith(n)) || (named.cat === 'hotel' && district?.housing === 'sketchy'))) {
    kind = placeKind('apartments')
    name = named.name
    housing = LUXURY.some((n) => named.name.startsWith(n)) ? 'luxury' : named.cat === 'hotel' ? 'sketchy' : (district?.housing ?? 'standard')
    floors = Math.max(floors, named.levels || (housing === 'luxury' ? 12 : 5))
  } else if (poi) {
    kind = placeKind(poi.kind === 'hotel' && district?.housing === 'sketchy' ? 'apartments' : poi.kind)
    name = poi.name
    if (kind.id === 'apartments') housing = 'sketchy'
    if (poi.kind === 'office') company = { name: poi.name, industry: industryOf(poi.name, district), blurb: undefined }
    if (named) {
      floors = Math.max(floors, named.levels)
      if (named.cat === 'office' && poi.kind !== 'office') name = poi.name
    }
  } else if (named) {
    const k = named.cat === 'hotel' ? 'hotel' : named.cat === 'hospital' ? 'hospital' : named.cat === 'school' ? (/universit|college/i.test(named.name) ? 'university' : 'school') : named.cat === 'church' ? 'church' : named.cat === 'civic' ? 'government' : named.cat === 'industrial' ? 'factory' : named.cat === 'retail' ? 'shop' : 'office'
    kind = placeKind(k)
    name = named.name
    floors = Math.max(floors, named.levels || floors)
    if (k === 'office' && !/^\d/.test(named.name)) company = undefined
  } else {
    kind = chooseKind(spec, r, district, corridor)
    // Hacker houses are the city's real ones (fixed places); their weight stays so other lots keep their kinds.
    if (kind.id === 'hacker_house') kind = placeKind('house')
    // No invented names: a lot with no real business or named building is known by its address.
    name = kind.id === 'house' ? '' : (address ?? '') // real:
  }
  if (kind.floors) floors = Math.max(floors, Math.min(kind.floors[1], Math.max(kind.floors[0], floors)))
  if (MAX_FLOORS[kind.id]) floors = Math.min(floors, MAX_FLOORS[kind.id]!)
  floors = Math.max(1, Math.min(floors, 70))
  // A north-facing lot keeps its roof off the street, unless it is a real tower.
  if (lot.face === 'N' && !(named && named.levels >= 8)) while (floors > 1 && roofRows(floors) > lot.d - 2) floors--
  const b: Building = {
    id,
    map: spec.id,
    x: lot.x,
    y: lot.y,
    w: lot.w,
    d: lot.d,
    door: lot.door,
    kind: kind.id,
    name,
    district: district?.name ?? spec.name,
    tier: district?.tier ?? 3,
    floors,
    solid: true,
    interior: kind.interior,
    people: kind.people,
    sells: kind.sells ?? [],
    tags: kind.tags ?? (kind.id === 'house' ? ['knock'] : []),
    hours: kind.hours,
    face: lot.face,
    address,
  }
  if (company) b.company = company
  if (kind.id === 'apartments' || kind.id === 'hacker_house' || (kind.id === 'house' && housing === 'luxury')) b.housing = housing ?? 'standard'
  b.look = undefined
  return b
}

/** Real apartment towers and complexes, and office towers, placed on their own big lots at their real spots. */
function namedTowers(named: readonly OsmBuilding[], skip: Set<string>): FixedPlace[] {
  const out: FixedPlace[] = []
  const seen = new Set<string>()
  for (const n of named) {
    const lux = LUXURY.some((l) => n.name.startsWith(l))
    const home = n.cat === 'housing' || lux
    if (skip.has(n.name) || seen.has(n.name)) continue
    if (!(home ? n.levels >= 6 || lux : (n.cat === 'office' || n.cat === 'other') && n.levels >= 15)) continue
    seen.add(n.name)
    const floors = HEIGHT[n.name] ?? Math.max(n.levels, lux ? 8 : 6)
    const foot: [number, number] = floors >= 20 ? [6, 6] : floors >= 10 ? [5, 5] : [6, 4]
    out.push({ id: `n_${n.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`, kind: home ? 'apartments' : 'office', name: n.name, at: [n.x, n.y], foot, floors, style: floors >= 12 ? 'tower' : home ? 'apartment' : 'glass' })
  }
  return out
}

/** Tall buildings the map knows by name (height overrides for real footprints). */
export const HEIGHT: Record<string, number> = { 'Bank of America Plaza': 72, 'AT&T': 37, 'Comerica Bank Tower': 60, 'Fountain Place': 63, 'Trammell Crow Center': 50 }

/** Named luxury towers and complexes: rents to match. */
export const LUXURY = ['The Residences at the Ritz-Carlton', 'The Katy', 'The Kirby', 'The Stoneleigh', 'The Adolphus', 'The Statler', 'The InterContinental', 'The Thompson', 'The McKinney', 'The Taylor']

export function industryOf(name: string, d: District | undefined): string {
  if (/ai\b|labs?\b|intelligence|robot/i.test(name)) return 'ai'
  if (/bank|capital|financ|pay|fund/i.test(name)) return 'fintech'
  if (/health|medical|bio|thera/i.test(name)) return 'health'
  if (/design|studio/i.test(name)) return 'design'
  if (/law|legal|llp/i.test(name)) return 'law'
  return d?.industries?.[0] ?? 'saas'
}

/** A business inside another building: its own place, sharing the building's door. */
export function tenantBuilding(b: Building, p: OsmPoi, i: number): Building {
  const kind = placeKind(p.kind === 'hotel' ? 'shop' : p.kind)
  return {
    id: `${b.id}~${i}`,
    map: b.map,
    x: b.x,
    y: b.y,
    w: b.w,
    d: b.d,
    door: b.door,
    kind: kind.id,
    name: p.name,
    district: b.district,
    tier: b.tier,
    floors: 1,
    solid: true,
    interior: kind.interior ?? 'office_floor',
    people: kind.people,
    sells: kind.sells ?? [],
    tags: (kind.tags ?? []).filter((t) => !t.startsWith('lease')),
            hours: kind.hours,
    company: p.kind === 'office' ? { name: p.name, industry: 'saas' } : undefined,
    face: b.face,
    parent: b.id,
  }
}

const kindLists = new Map<string, [PlaceKind, number][]>()

function chooseKind(spec: RegionSpec, r: Rng, d: District | undefined, corridor: boolean): PlaceKind {
  const key = `${spec.id}|${d?.id ?? ''}|${corridor ? 1 : 0}`
  let list = kindLists.get(key)
  if (!list) {
    list = kindWeights(spec, d, corridor)
    kindLists.set(key, list)
  }
  return list.length ? r.weighted(list) : placeKind('house')
}

function kindWeights(spec: RegionSpec, d: District | undefined, corridor: boolean): [PlaceKind, number][] {
  const c: Character = d?.character ?? 'residential'
  const list: [PlaceKind, number][] = []
  const real = !!spec.pois
  for (const p of PLACES) {
    if (real && !GENERIC.has(p.id)) continue
    let w = p.where[c] ?? 0
    if (p.corridor) w = corridor ? w * 3 : w * 0.6
    else if (corridor && (p.id === 'house' || p.id === 'apartments')) w *= real ? 1 : 0.3
    if (real && corridor && p.id === 'house') w *= 0.2
    if (real && p.id === 'hacker_house') w *= 0.15
    w += spec.kindBoost?.(d, p.id) ?? 0
    if (w > 0) list.push([p, w])
  }
  return list
}

function scatterProps(
  spec: RegionSpec,
  ground: VectorGround,
  cls: Uint8Array,
  cells: Uint8Array,
  owner: Int32Array,
  taken: Uint8Array,
  put: (kind: string, x: number, y: number, solid?: boolean, variant?: number, data?: Record<string, unknown>) => boolean,
  seed: number,
  W: number,
  H: number,
  districtAt: (x: number, y: number) => District | undefined,
  streetOf: (x: number, y: number) => string,
): void {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 9 : cls[y * W + x]!)
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && cells[y * W + x] === Cell.Open && !owner[y * W + x]
  /** A walkable ring round a footprint: nothing solid, built or wet touches it, so it never closes a way through. */
  const ringClear = (x: number, y: number, fw: number, fh: number) => {
    for (let yy = y - 1; yy <= y + fh; yy++)
      for (let xx = x - 1; xx <= x + fw; xx++) if ((yy < y || yy >= y + fh || xx < x || xx >= x + fw) && (!open(xx, yy) || taken[yy * W + xx])) return false
    return true
  }
  // Named spots first (the parks' play structures, courts' furniture, monuments), so the trees grow round them.
  const near: Near = (kind, x, y, fw = 1, fh = 1, variant = 0, solid = true, park = false) => {
    const onWalk = ON_WALK.has(kind) // lm: crab stands and parklets stand on the sidewalk
    const afloat = AFLOAT.has(kind)
    const spot = placeNear((px, py) => {
      for (let yy = py; yy < py + fh; yy++)
        for (let xx = px; xx < px + fw; xx++) {
          const c = at(xx, yy)
          if (afloat ? c !== C_WATER : onWalk ? c !== C_WALK : park ? c !== C_PARK : c !== C_FREE && c !== C_PARK) return false
          if (taken[yy * W + xx]) return false
        }
      return !park || ringClear(px, py, fw, fh)
    }, Math.round(x), Math.round(y), park ? 4 : 10)
    if (spot) put(kind, spot[0], spot[1], solid, variant)
  }
  spec.spots?.(near)
  // Every playground gets its equipment, biggest pieces first, each with a walkable ring round it.
  for (const area of spec.areas) if (area.cat === 'playground') furnishPlayground(area.pts, W, H, open, at, taken, ringClear, put)
  // Park trees and furniture, area by area.
  for (const area of spec.areas) {
    if (!area.trees && !area.name) continue
    forTilesIn(area.pts, W, H, (x, y) => {
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return
      const c = at(x, y)
      if ((c !== C_PARK && c !== C_FREE) || owner[y * W + x] || cells[y * W + x] !== Cell.Open) return
      const h = hash01(x, y, seed)
      const m = ground.tileMat(x, y)
      if (m === 'road' || m === 'walk' || m === MAT.water) return
      if (area.trees && h < area.trees.density && !OPEN_GROUND.has(m as number)) {
        const kinds = area.trees.kinds
        const kind = kinds[Math.floor(hash01(x, y, 7) * kinds.length)]!
        put(kind, x, y, kind !== 'tall_grass', Math.floor(h * 1000))
      } else if (m === MAT.lawn || m === MAT.grass) {
        if (h > 0.996) put('bench', x, y, true, 0)
        else if (h > 0.993) put('picnic_table', x, y)
        else if (h > 0.99) put('flower_bed', x, y, false, Math.floor(h * 100))
      } else if (m === MAT.dry && h > 0.93) put('tall_grass', x, y, false, 0)
      else if (m === MAT.plaza && h > 0.985) put('bench', x, y, true, 1)
      else if (m === MAT.sand && area.name === 'Ocean Beach' && h > 0.997) put('bonfire_ring', x, y)
    })
  }
  // Street furniture along sidewalks: trees, lamps, hydrants, scooters, bins. Never solid: the
  // sidewalk is one tile wide.
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      if (at(x, y) !== C_WALK) continue
      const h = hash01(x, y, seed + 1)
      if (h > 0.16) continue
      if (at(x, y - 1) === C_KEEP || at(x, y + 1) === C_KEEP || at(x - 1, y) === C_KEEP || at(x + 1, y) === C_KEEP) continue
      // Only beside the curb (a road tile next to it), and never on a bridge or freeway deck.
      if (at(x - 1, y) !== C_ROAD && at(x + 1, y) !== C_ROAD && at(x, y - 1) !== C_ROAD && at(x, y + 1) !== C_ROAD) continue
      const deck = (r: RoadFeature | undefined) => r?.style === 'bridge' || r?.style === 'highway'
      if (deck(ground.roadOfTile(x, y)) || deck(ground.roadOfTile(x - 1, y)) || deck(ground.roadOfTile(x + 1, y)) || deck(ground.roadOfTile(x, y - 1)) || deck(ground.roadOfTile(x, y + 1))) continue
      const district = districtAt(x, y)
      const c = district?.character
      const leafy = c !== 'industrial' && c !== 'port'
      const treeRate = c === 'residential' ? 0.11 : c === 'mixed' || c === 'campus' ? 0.08 : leafy ? 0.05 : 0.02
      if (h < treeRate) {
        const palm = !!spec.palms?.includes(streetOf(x, y))
        put(palm ? 'tree_palm' : 'tree_street', x, y, false, Math.floor(h * 997))
      } else if (h < treeRate + 0.02) put('lamp_post', x, y, false)
      else if (h < treeRate + 0.026 && c !== 'park') put('lemon_scooter', x, y, false)
      else if (h < treeRate + 0.03) put('fire_hydrant', x, y, false, Math.floor(h * 1000))
      else if (h < treeRate + 0.034) put('trash_can', x, y, false)
      else if (h < treeRate + 0.036 && (c === 'mixed' || c === 'downtown')) put('newspaper_box', x, y, false)
      else if (h < treeRate + 0.038 && c === 'soma') put('delivery_robot', x, y, false)
      else if (h < treeRate + 0.041 && (c === 'downtown' || c === 'mixed' || c === 'soma')) put('parking_meter', x, y, false)
    }
  // Front gardens: a shrub or a flower bed beside the path.
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      if (at(x, y) !== C_YARD) continue
      const h = hash01(x, y, seed + 8)
      const doorNext = owner[(y - 1) * W + x] || owner[(y + 1) * W + x] || owner[y * W + x - 1] || owner[y * W + x + 1]
      if (!doorNext || h > 0.3) continue
      if (cells[(y - 1) * W + x] === Cell.Open && cells[(y + 1) * W + x] === Cell.Open && cells[y * W + x - 1] === Cell.Open && cells[y * W + x + 1] === Cell.Open) continue
      put(h < 0.12 ? 'flower_bed' : 'bush', x, y, false, Math.floor(h * 100))
    }
  // Hedges along the side yards of the big houses.
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      if (at(x, y) !== C_FREE || !detached(districtAt(x, y))) continue
      if (at(x, y + 1) !== C_WALK && at(x, y - 1) !== C_WALK && at(x - 1, y) !== C_WALK && at(x + 1, y) !== C_WALK) continue
      if (hash01(x, y, seed + 5) < 0.75) put(hash01(x, y, seed + 6) < 0.8 ? 'hedge' : 'bush', x, y, false)
    }
  // Bay Wheels docks where they really are, on the sidewalk.
  for (const p of spec.pois ?? []) {
    if (p.kind !== 'bike_dock') continue
    const spot = placeNear((x, y) => at(x, y) === C_WALK && at(x + 1, y) === C_WALK && at(x + 2, y) === C_WALK, Math.round(p.x), Math.round(p.y), 4)
    if (spot) put('bike_dock', spot[0], spot[1], false)
  }
}

/** Moored boats: they go on the water by the spot, never up on the lawn or the pier. */
const AFLOAT = new Set(['boat_fishing', 'sailboat_moored'])

/** What a playground of so many free tiles has, biggest first: [kind, width, height, solid]. */
const PLAY_KITS: [number, [string, number, number, boolean][]][] = [
  [44, [['play_tower', 3, 2, true], ['swings', 3, 1, true], ['climbing_net', 2, 2, true], ['slide_tower', 2, 2, true], ['sandpit', 2, 2, false], ['spinner', 2, 1, true], ['bench', 2, 1, true]]],
  [26, [['play_tower', 3, 2, true], ['swings', 3, 1, true], ['sandpit', 2, 2, false], ['spinner', 2, 1, true], ['bench', 2, 1, true]]],
  [14, [['slide_tower', 2, 2, true], ['swings', 3, 1, true], ['spinner', 2, 1, true]]],
  [8, [['slide_tower', 2, 2, true], ['spinner', 2, 1, true], ['spring_rider', 1, 1, true]]],
  [1, [['spring_rider', 1, 1, true], ['spring_rider', 1, 1, true]]],
]

/**
 * Lays out a playground's equipment inside its outline: each piece at the free spot nearest its
 * own point (the middle, then out toward the corners), never touching another or anything solid.
 * A playground whose equipment was placed by hand is left as it is.
 */
function furnishPlayground(
  pts: readonly number[],
  W: number,
  H: number,
  open: (x: number, y: number) => boolean,
  at: (x: number, y: number) => number,
  taken: Uint8Array,
  ringClear: (x: number, y: number, fw: number, fh: number) => boolean,
  put: (kind: string, x: number, y: number, solid?: boolean, variant?: number) => boolean,
): void {
  const inside = new Set<number>()
  let used = 0
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  forTilesIn(pts, W, H, (x, y) => {
    if (taken[y * W + x]) used++
    if (!open(x, y) || taken[y * W + x] || (at(x, y) !== C_PARK && at(x, y) !== C_FREE)) return
    inside.add(y * W + x)
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
  })
  if (used * 2.5 > used + inside.size || !inside.size) return
  const kit = PLAY_KITS.find(([n]) => inside.size >= n)![1]
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const aims = [[0, 0], [-0.3, -0.3], [0.3, 0.3], [0.3, -0.3], [-0.3, 0.3], [0, 0.4], [0, -0.4]]
  const seed = hash(Math.round(cx), Math.round(cy), 77)
  kit.forEach(([kind, fw, fh, solid], i) => {
    const [ax, ay] = aims[i % aims.length]!
    const tx = cx + ax * (x1 - x0)
    const ty = cy + ay * (y1 - y0)
    let best = -1
    let bestD = Infinity
    for (const t of inside) {
      const x = t % W
      const y = (t / W) | 0
      const d = Math.hypot(x + fw / 2 - 0.5 - tx, y + fh / 2 - 0.5 - ty)
      if (d >= bestD) continue
      let fits = true
      for (let yy = y; yy < y + fh && fits; yy++) for (let xx = x; xx < x + fw; xx++) if (!inside.has(yy * W + xx) || taken[yy * W + xx]) fits = false
      if (fits && ringClear(x, y, fw, fh)) ((best = t), (bestD = d))
    }
    if (best >= 0) put(kind, best % W, (best / W) | 0, solid, (seed >> i) & 7)
  })
}

/** Official park names shortened to the ones people say (the HUD and the map's labels). */
export const PLACE_NAMES: Record<string, string> = { 'Klyde Warren Park': 'Klyde Warren Park', 'White Rock Lake': 'White Rock Lake', 'White Rock Park': 'White Rock Park', 'Trinity River': 'Trinity River', 'Dallas Arboretum': 'Dallas Arboretum', 'Fair Park': 'Fair Park', 'SMU Main Quad': 'SMU Main Quad', 'Lake Cliff Park': 'Lake Cliff Park', 'Bachman Lake Park': 'Bachman Lake Park' }

/** Tiles between one street's names along it, by rank: about every other block, so one is nearly always on screen. */
const LABEL_EVERY = [0, 30, 26, 30]
/** Natural places named on the map, and the smallest of each (tiles²). */
const LABELLED_AREAS: Partial<Record<string, number>> = { park: 400, golf: 600, beach: 400, water: 300, wood: 600, garden: 150, plaza: 100, cemetery: 600 }
/** Landmark kinds that are a business or a home rather than a sight: named only close in. */
const MINOR_PLACES = new Set(['cafe', 'bar', 'bakery', 'restaurant', 'bookstore', 'chocolate', 'shop', 'shops', 'house', 'apartments', 'gate', 'office', 'church', 'hotel'])

/**
 * Street names along the streets (mid-block, about every other block), park and plaza names (repeated
 * across the big parks), landmarks, and neighbourhoods (at their centres, and repeated across them for close in).
 */
function mapLabels(spec: RegionSpec, ground: VectorGround, buildings: readonly Building[], districtAt: (x: number, y: number) => District | undefined): MapLabel[] {
  const out: MapLabel[] = []
  const byName = new Map<string, { x: number; y: number }[]>()
  const segs: { ax: number; ay: number; dx: number; dy: number; len: number; s0: number; r0: number; r1: number }[] = []
  for (const road of ground.def.roads) {
    if (!road.name || road.style === 'rail' || road.style === 'path' || road.style === 'bikeway') continue
    const rank = road.style === 'highway' || road.style === 'bridge' || road.style === 'boulevard' ? 1 : road.style === 'arterial' || road.kind === 'tertiary' ? 2 : 3
    const text = shortStreet(road.name)
    const every = LABEL_EVERY[rank]!
    const placed = byName.get(text) ?? []
    byName.set(text, placed)
    // The road's pieces, each with the straight run it belongs to (pieces turning less than ~8° join a run).
    segs.length = 0
    let along = 0
    for (let i = 0; i + 3 < road.pts.length; i += 2) {
      const ax = road.pts[i]!
      const ay = road.pts[i + 1]!
      const len = Math.hypot(road.pts[i + 2]! - ax, road.pts[i + 3]! - ay)
      if (len < 0.01) continue
      const dx = (road.pts[i + 2]! - ax) / len
      const dy = (road.pts[i + 3]! - ay) / len
      const prev = segs[segs.length - 1]
      const r0 = prev && prev.dx * dx + prev.dy * dy > 0.99 ? prev.r0 : along
      segs.push({ ax, ay, dx, dy, len, s0: along, r0, r1: 0 })
      along += len
    }
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i]!
      const next = segs[i + 1]
      s.r1 = next && next.r0 === s.r0 ? next.r1 : s.s0 + s.len
    }
    // Mid-block where the pieces are blocks; evenly spaced along long straight pieces.
    let last = -Infinity
    for (const s of segs) {
      const k = Math.max(1, Math.round(s.len / every))
      for (let j = 0; j < k; j++) {
        const t = ((j + 0.5) / k) * s.len
        const at = s.s0 + t
        if (at - last < every * 0.7) continue
        const room = 2 * Math.min(at - s.r0, s.r1 - at)
        if (room < 6) continue
        const x = s.ax + s.dx * t
        const y = s.ay + s.dy * t
        if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < every * 0.7)) continue
        let angle = Math.atan2(s.dy, s.dx)
        if (angle > Math.PI / 2) angle -= Math.PI
        if (angle < -Math.PI / 2) angle += Math.PI
        out.push({ text, x: x * TILE, y: y * TILE, angle, rank, room: room * TILE, kind: 'street' })
        placed.push({ x, y })
        last = at
      }
    }
  }
  // Parks, beaches, lakes and plazas: at the middle, and across the big ones for close in.
  for (const a of spec.areas) {
    const min = a.cat ? LABELLED_AREAS[a.cat] : undefined
    if (!a.name || min === undefined) continue
    const area = polyArea(a.pts)
    if (area < min) continue
    const text = PLACE_NAMES[a.name] ?? a.name
    let cx = 0
    let cy = 0
    const n = a.pts.length / 2
    for (let i = 0; i < n; i++) ((cx += a.pts[i * 2]!), (cy += a.pts[i * 2 + 1]!))
    cx /= n
    cy /= n
    out.push({ text, x: cx * TILE, y: cy * TILE, angle: 0, rank: area > 8000 ? 1 : 3, room: 0, kind: 'park' })
    if (area < 3000) continue
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (let i = 0; i < n; i++) ((x0 = Math.min(x0, a.pts[i * 2]!)), (x1 = Math.max(x1, a.pts[i * 2]!)), (y0 = Math.min(y0, a.pts[i * 2 + 1]!)), (y1 = Math.max(y1, a.pts[i * 2 + 1]!)))
    const reps: [number, number][] = [[cx, cy]]
    for (let y = y0 + 24; y < y1 - 12; y += 48)
      for (let x = x0 + 30; x < x1 - 12; x += 60) {
        if (!inPoly(x, y, a.pts) || reps.some(([px, py]) => Math.hypot(px - x, py - y) < 40)) continue
        reps.push([x, y])
        out.push({ text, x: x * TILE, y: y * TILE, angle: 0, rank: 3, room: 0, kind: 'park' })
      }
  }
  const have = new Set(out.map((l) => l.text))
  // Landmarks and the places founders know, over their footprints (once each; bridges and streets already have names).
  for (const b of buildings) {
    if (!b.name || !b.landmark || b.kind === 'annex' || b.kind === 'bridge') continue
    const text = b.name.replace(/ (sign|gate)$/, '')
    if (have.has(text) || have.has(shortStreet(text))) continue
    have.add(text)
    const minor = !b.landmark || (MINOR_PLACES.has(b.kind) && b.floors < 30)
    out.push({ text, x: (b.x + b.w / 2) * TILE, y: (b.y + b.d / 2) * TILE, angle: 0, rank: minor ? 3 : 1, room: 0, kind: 'place' })
  }
  // Neighbourhoods: at the centre, and on a lattice across each one, well inside it and on land.
  const centres = new Map<string, [number, number][]>()
  for (const d of spec.districts) {
    const at = d.at ?? [(d.rect[0] + d.rect[2]) / 2, (d.rect[1] + d.rect[3]) / 2]
    centres.set(d.name, [[at[0], at[1]]])
    out.push({ text: d.name, x: at[0] * TILE, y: at[1] * TILE, angle: 0, rank: 0, room: 0, kind: 'hood' })
  }
  for (let y = 28; y < spec.h; y += 56)
    for (let x = 28; x < spec.w; x += 56) {
      const d = districtAt(x, y)
      const near = d && centres.get(d.name)
      if (!d || !near || d.character === 'park' || ground.depthAt(x * TILE, y * TILE) > 0) continue
      if (districtAt(x - 18, y) !== d || districtAt(x + 18, y) !== d || districtAt(x, y - 18) !== d || districtAt(x, y + 18) !== d) continue
      if (near.some(([px, py]) => Math.hypot(px - x, py - y) < 44)) continue
      near.push([x, y])
      out.push({ text: d.name, x: x * TILE, y: y * TILE, angle: 0, rank: 1, room: 0, kind: 'hood' })
    }
  return out
}

/** Ground kept clear of trees: fields, courts, beds in bloom, beaches, rock, marsh and the bison's meadow. */
const OPEN_GROUND = new Set<number>([MAT.turf, MAT.rubber, MAT.court, MAT.flowers, MAT.sand, MAT.rock, MAT.bluff, MAT.marsh, MAT.plaza, MAT.dry, MAT.dirt])

const ROOF_TONES = ['#a8a196', '#958e85', '#b9b2a6', '#8c857e', '#c4beb3', '#9b8f84', '#7f7a76']

/** Roof and wall colours for the zoomed-out map. */
function roofsOf(city: City): { owner: Int32Array; roof: Uint32Array; wall: Uint32Array } {
  const n = city.buildings.length
  const roof = new Uint32Array(n)
  const wall = new Uint32Array(n)
  city.buildings.forEach((b, i) => {
    if (b.poly) {
      const c = footColors(b)
      roof[i] = c.roof
      wall[i] = c.wall
      return
    }
    const h = hashStr(b.id)
    const d = city.districtAt(b.x, b.y)
    const pal = d?.palette ?? ['#c9c2b0']
    const lm = !!b.landmark
    roof[i] = hexColor(lm ? '#e2dccb' : b.floors > 10 ? '#9aa6b2' : ROOF_TONES[h % ROOF_TONES.length]!)
    wall[i] = hexColor(pal[(h >>> 8) % pal.length]!)
  })
  return { owner: city.owner, roof, wall }
}

function hexColor(s: string): number {
  const n = parseInt(s.slice(1, 7), 16)
  return ((255 << 24) | ((n & 255) << 16) | (((n >> 8) & 255) << 8) | ((n >> 16) & 255)) >>> 0
}

/** A building's look (style, colours, sign), made on first use. */
export function lookOf(b: Building, city?: City): BuildingLook | undefined {
  if (b.look || b.landmark) return b.look
  const district = city?.districtAt(b.x, b.y) ?? DISTRICTS.find((d) => d.name === b.district)
  const pk = PLACES.find((p) => p.id === b.kind)
  b.look = lookFor(b, district, rng(hashStr(b.id)), POI_STYLE[b.kind] ?? pk?.styles)
  if (city) b.look.billboard = billboardFor(b, district?.id, (x, y) => { const r = city.ground.roadOfTile(x, y); return r?.name === 'King Street' ? r.name : r?.kind }) // signs:
  return b.look
}

const HOME_STYLES = new Set<string>(['victorian', 'edwardian', 'sunset', 'marina', 'mansion', 'cottage', 'modern_house', 'apartment', 'chinatown'])
const ROOFS_DARK = ['#5e5a5c', '#6b6560', '#5a5048', '#4e525a']
const ROOFS_FLAT = ['#9c968c', '#8e8a84', '#a8a296', '#85827c']
/** Flat roofs are a patchwork in real life: tar, gravel, white membrane, a decked one. */
const ROOFS_MIXED = ['#b9b2a6', '#7d7872', '#c8c2b8', '#9a8f84', '#6f6b68', '#a39a8c', '#8a8178']
const TRIMS = ['#f2efe6', '#ece4d2', '#f6f2e8', '#e8e0cc']

/** Mixes two '#rrggbb' colours. */
function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1, 7), 16)
  const pb = parseInt(b.slice(1, 7), 16)
  const ch = (s: number) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * t)
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}

/**
 * A building's look. Neighbours on one stretch of street share a rhythm: a base colour, a roof and
 * a trim, with a few accent houses; the neighbourhood decides the architecture.
 */
function lookFor(b: Building, district: District | undefined, r: Rng, kindStyles?: readonly BuildingStyle[]): BuildingLook {
  const dStyles = (district?.styles ?? ['edwardian']) as BuildingStyle[]
  let style: BuildingStyle
  if (b.kind === 'house') {
    const homes = dStyles.filter((s) => HOME_STYLES.has(s) && s !== 'apartment' && s !== 'chinatown')
    style = r.pick(homes.length ? homes : ['edwardian'])
  } else if (b.kind === 'apartments' && b.floors >= 8) style = r.pick(['glass', 'tower', 'apartment'])
  else if (kindStyles?.length) {
    const matches = dStyles.filter((s) => kindStyles.includes(s))
    style = matches.length ? r.pick(matches) : kindStyles[0]!
  } else if (b.kind === 'office') style = r.pick(dStyles.filter((s) => s === 'tower' || s === 'glass' || s === 'stone' || s === 'warehouse').concat(['glass'])) as BuildingStyle
  else style = r.pick(dStyles)
  if (style === 'tower' && b.floors < 8) style = 'glass'
  if (style === 'mansion' && b.w < 3) style = 'edwardian'
  // The street's rhythm: one base colour, roof and trim per stretch of street, and some accents.
  const palette = district?.palette ?? ['#c9c2b0']
  const stretch = rng(hashStr(`${district?.id}|${b.address?.replace(/^\d+ /, '') ?? b.y}|${Math.floor((b.face === 'E' || b.face === 'W' ? b.y : b.x) / 20)}`))
  const base = stretch.pick(palette)
  const accentChance = style === 'victorian' ? 0.6 : style === 'sunset' || style === 'cottage' ? 0.45 : 0.3
  const color = r.chance(accentChance) ? r.pick(palette) : mixHex(base, r.chance(0.5) ? '#ffffff' : '#000000', r() * 0.08)
  const flat = style === 'sunset' || style === 'apartment' || style === 'sro' || style === 'warehouse' || style === 'glass' || style === 'tower' || style === 'storefront' || style === 'modern_house' || style === 'stone'
  const roof = style === 'marina' ? undefined : flat ? (r.chance(0.55) ? stretch.pick(ROOFS_FLAT) : r.pick(ROOFS_MIXED)) : r.chance(0.8) ? stretch.pick(ROOFS_DARK) : r.pick(ROOFS_DARK)
  const pk = PLACES.find((p) => p.id === b.kind)
  // A north-facing lot draws its roof over the whole footprint (the facade faces the block behind).
  let d = b.d
  if (topAligned(b)) d = Math.max(2, b.d - Math.round((facadeHeight({ floors: b.floors } as BuildingLook) - 16) / 32))
  // An office tower with no named tenant shows its street address, the way real lobbies do.
  const signText = pk?.sign || b.company || style === 'sro' ? (b.company ? b.company.name.toUpperCase() : (b.name || 'HOTEL').toUpperCase()) : (b.kind === 'office' || b.kind === 'startup_loft') && b.address ? b.address.toUpperCase() : undefined
  return {
    style,
    w: b.w,
    d,
    floors: b.floors,
    color,
    trim: r.chance(0.85) ? stretch.pick(TRIMS) : r.pick(['#3a3a44', '#d8c8a8', '#2f4a3a']),
    roof,
    door: b.face === 'S' && b.door ? b.door.x - b.x : Math.floor(b.w / 2),
    sign: signText ? signText.slice(0, Math.max(4, b.w * 7)) : b.name && b.name !== b.address ? b.name.toUpperCase() : '', // real: '' keeps painters from inventing a name
    banner: b.kind === 'hacker_house' ? 'HACKER HOUSE' : undefined,
    awning: pk?.awnings ? r.pick(pk.awnings) : undefined,
    shop: !!pk && pk.id !== 'house' && pk.id !== 'apartments' && pk.id !== 'office' && pk.id !== 'hacker_house' && pk.id !== 'annex',
    mural: (district?.id === 'bishoparts' || district?.id === 'deepellum') && r.chance(0.12),
    garage: style === 'sunset' || (style === 'marina' && r.chance(0.6)) || (style === 'cottage' && b.w >= 2 && r.chance(0.4)),
    seed: hashStr(b.id),
    kind: b.kind, // signs:
    title: b.company?.name ?? (b.name && b.name !== b.address ? b.name : undefined), // signs:
  }
}

let sfSpec: RegionSpec | undefined

/** Dallas, Texas. */
export function sfSpecOf(): RegionSpec {
  return (sfSpec ??= dallasSpec())
}

/** Dallas (the city's outdoor region, id 'sf'). */
export function buildCity(): City {
  const hit = built.get('sf')
  if (hit) return hit
  const t = performance.now()
  const spec = sfSpecOf()
  const data = Math.round(performance.now() - t)
  const c = buildRegion(spec)
  c.timings = { data, ...c.timings }
  return c
}

/** The building at a tile, if any. */
export function buildingAt(city: City, x: number, y: number): Building | undefined {
  if (x < 0 || y < 0 || x >= city.w || y >= city.h) return undefined
  const i = city.owner[y * city.w + x]!
  return i ? city.buildings[i - 1] : undefined
}

/** Buildings and businesses of a kind ('cafe', 'hospital'...), nearest first to a tile. */
export function placesOfKind(city: City, kind: string, near?: { x: number; y: number }, limit = 20): Building[] {
  const list: Building[] = []
  for (const b of city.byId.values()) if (b.kind === kind && b.door) list.push(b)
  if (near) list.sort((a, b) => Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y))
  return list.slice(0, limit)
}

/** Finds a building or business by (part of) its name: "La Casita Bakeshop", "La La Land Kind Cafe". */
export function findPlace(city: City, query: string, near?: { x: number; y: number }): Building[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const out: Building[] = []
  for (const b of city.byId.values()) if (b.name && b.door && b.name.toLowerCase().includes(q)) out.push(b)
  out.sort((a, b) => (a.name.toLowerCase().startsWith(q) ? 0 : 1) - (b.name.toLowerCase().startsWith(q) ? 0 : 1) || (near ? Math.hypot(a.x - near.x, a.y - near.y) - Math.hypot(b.x - near.x, b.y - near.y) : 0))
  return out.slice(0, 30)
}
