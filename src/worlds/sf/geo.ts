// Dallas's neighbourhoods and ground helpers. The city itself is hand-drawn in dallas.ts (one tile
// is 8 m, 220 x 180 tiles); the older OpenStreetMap-based helpers below stay only because other
// modules import them.

import { MAT, type AreaFeature, type Mat, narrowBox, type RoadFeature } from '../../engine/ground'
import { Reader } from './mapdata/codec'
import * as OSM from './mapdata/osm'
import { LAT0, LON0, MAP_H, MAP_W, Q, ll, unll } from './mapdata/projection'
import { AREA_CATS, type AreaCat, BUILDING_CATS, PATH_CATS, POI_KINDS, type PoiKind, ROAD_BRIDGE, ROAD_CLASSES, ROAD_ONEWAY, ROAD_RAISED, type RoadClass, STATION_LINES } from './mapdata/schema'
import { DALLAS_DISTRICTS } from './dallas'
import { naturalGround } from './terrain'

export { LAT0, LON0, MAP_H, MAP_W, ll, unll }

/** Parks, beaches, plazas and water, painted in order (later wins). */
export interface Area extends AreaFeature {
  name?: string
  /** Generated streets (the Peninsula's grid) are cut where they would cross this area. */
  noStreets?: boolean
  /** Props to scatter: trees by kind and density per tile. */
  trees?: { kinds: string[]; density: number }
  /** What OpenStreetMap calls it. */
  cat?: AreaCat
}

export interface District {
  id: string
  name: string
  /** Rough outline (tile rect) for regions drawn by hand (the Peninsula); Dallas uses `at`. */
  rect: readonly [number, number, number, number]
  /** Street grid spacing for hand-drawn regions. */
  grid: readonly [number, number]
  /** What gets built and how it looks. */
  character: 'residential' | 'mixed' | 'downtown' | 'soma' | 'industrial' | 'port' | 'park' | 'waterfront' | 'campus'
  styles: readonly string[]
  /** 1 (cheap) .. 5 (very expensive): rents, NPC wealth, shop prices. */
  tier: number
  /** Storeys. */
  floors: readonly [number, number]
  /** Commercial streets inside this district (names of roads). */
  corridors?: readonly string[]
  /** Which industries' people you meet here more often. */
  industries?: readonly string[]
  palette?: readonly string[]
  /** Centre, in tiles (Dallas: the nearest centre owns a tile). */
  at?: readonly [number, number]
  /** Housing: run-down SROs, the cheaper outskirts, or ordinary. */
  housing?: 'sketchy' | 'outskirts' | 'standard' | 'luxury'
}

// ---------------------------------------------------------------- decoded OpenStreetMap data

export interface OsmRoad {
  cls: RoadClass
  name: string
  bridge: boolean
  raised: boolean
  oneway: boolean
  pts: number[]
}
export interface OsmArea {
  cat: AreaCat
  name: string
  pts: number[]
}
export interface OsmLine {
  kind: string
  name: string
  pts: number[]
}
export interface OsmStation {
  line: (typeof STATION_LINES)[number]
  name: string
  x: number
  y: number
}
export interface OsmPoi {
  kind: PoiKind
  name: string
  x: number
  y: number
}
export interface OsmBuilding {
  cat: (typeof BUILDING_CATS)[number]
  name: string
  levels: number
  x: number
  y: number
}
export interface OsmData {
  land: number[][]
  areas: OsmArea[]
  roads: OsmRoad[]
  paths: OsmLine[]
  rails: OsmLine[]
  stations: OsmStation[]
  pois: OsmPoi[]
  buildings: OsmBuilding[]
}

let decoded: OsmData | undefined

/** The city's OpenStreetMap data in tile coordinates, decoded once. */
export function osm(): OsmData {
  if (decoded) return decoded
  const names = ['', ...OSM.NAMES.split('|')]
  const tiles = (pts: number[]) => {
    for (let i = 0; i < pts.length; i++) pts[i]! /= Q
    return pts
  }
  const land: number[][] = []
  for (const r = new Reader(OSM.LAND); !r.done; ) land.push(tiles(r.points()))
  const areas: OsmArea[] = []
  for (const r = new Reader(OSM.AREAS); !r.done; ) {
    const cat = AREA_CATS[r.uint()]!
    const name = names[r.uint()]!
    areas.push({ cat, name, pts: tiles(r.points()) })
  }
  const roads: OsmRoad[] = []
  for (const r = new Reader(OSM.ROADS); !r.done; ) {
    const cls = ROAD_CLASSES[r.uint()]!
    const name = names[r.uint()]!
    const flags = r.uint()
    roads.push({ cls, name, bridge: !!(flags & ROAD_BRIDGE), raised: !!(flags & ROAD_RAISED), oneway: !!(flags & ROAD_ONEWAY), pts: tiles(r.points()) })
  }
  const paths: OsmLine[] = []
  for (const r = new Reader(OSM.PATHS); !r.done; ) {
    const kind = PATH_CATS[r.uint()]!
    const name = names[r.uint()]!
    paths.push({ kind, name, pts: tiles(r.points()) })
  }
  const rails: OsmLine[] = []
  for (const r = new Reader(OSM.RAILS); !r.done; ) rails.push({ kind: ['rail', 'light_rail', 'tram'][r.uint()]!, name: '', pts: tiles(r.points()) })
  const stations: OsmStation[] = []
  for (const r = new Reader(OSM.STATIONS); !r.done; ) {
    const line = STATION_LINES[r.uint()]!
    const name = names[r.uint()]!
    const [x, y] = r.point()
    stations.push({ line, name, x: x / Q, y: y / Q })
  }
  const pois: OsmPoi[] = []
  for (const r = new Reader(OSM.POIS); !r.done; ) {
    const kind = POI_KINDS[r.uint()]!
    const name = names[r.uint()]!
    const [x, y] = r.point()
    pois.push({ kind, name, x: x / Q, y: y / Q })
  }
  const buildings: OsmBuilding[] = []
  for (const r = new Reader(OSM.NAMED); !r.done; ) {
    const cat = BUILDING_CATS[r.uint()]!
    const name = names[r.uint()]!
    const levels = r.uint()
    const [x, y] = r.point()
    buildings.push({ cat, name, levels, x: x / Q, y: y / Q })
  }
  decoded = { land, areas, roads, paths, rails, stations, pois, buildings }
  return decoded
}

// ---------------------------------------------------------------- streets

/** How each class of street is drawn: pavement and sidewalk widths in tiles (one tile is 8 m). */
const STREET: Record<RoadClass, { style: RoadFeature['style']; w: number; walk: number }> = {
  motorway: { style: 'highway', w: 2.4, walk: 0 },
  trunk: { style: 'highway', w: 2.1, walk: 0.3 },
  primary: { style: 'boulevard', w: 2.5, walk: 0.7 },
  secondary: { style: 'arterial', w: 2.3, walk: 0.65 },
  tertiary: { style: 'street', w: 2, walk: 0.6 },
  residential: { style: 'street', w: 1.6, walk: 0.55 },
  living: { style: 'alley', w: 1.05, walk: 0.3 },
  service: { style: 'alley', w: 1.05, walk: 0.25 },
  pedestrian: { style: 'pedestrian', w: 1.4, walk: 0 },
  link: { style: 'highway', w: 1.35, walk: 0 },
}
/** Boulevards wider than their class. */
const WIDE: Record<string, number> = { 'Main Street': 3.6, 'Van Ness Avenue': 3.2, 'The Butler Trail': 3, '19th Avenue': 3, 'Geary Boulevard': 3, 'Sunset Boulevard': 2.8, 'Great Highway': 2.6, 'Park North Dallas Boulevard': 2.8, 'Cesar Chavez Street': 3, 'King Street': 2.8, 'Octavia Boulevard': 2.8, 'Doctor Carlton B Goodlett Place': 2.4 }
/** Streets with cable car or streetcar tracks down the middle. */
const TRACKS = new Set(['Powell Street', 'California Street', 'Hyde Street', 'Mason Street', 'Jackson Street', 'Washington Street'])
/**
 * How high bridges stand over what they cross, px (the art's scale is about 4.5 px a metre, squeezed
 * so a deck doesn't hide the block beside it): the bridges over the bay, freeway viaducts, their
 * ramps, and streets that bridge a freeway or a creek.
 */
export const DECK_PX = { bay: 46, freeway: 30, ramp: 26, street: 14 }
/** The bay's bridges carry a steel truss along the deck, in their own colours. */
const TRUSS: Record<string, string> = { 'Trinity River Bridge': '#c0362c', 'Dwight D. Eisenhower Highway': '#8d969e' }
const STREET_BRIDGE = new Set<RoadClass>(['primary', 'secondary', 'tertiary', 'residential'])
/** The Main Street's deck, for the piece of it the data leaves out. */
export const GOLDEN_GATE_DECK: Pick<RoadFeature, 'deck' | 'truss'> = { deck: DECK_PX.bay, truss: TRUSS['Trinity River Bridge'] }

/** A raised road's deck height and side, or none for a road on the ground (or a bridge too short to see). */
function deckOf(r: OsmRoad): Pick<RoadFeature, 'deck' | 'truss'> {
  if (!r.bridge) return {}
  const truss = TRUSS[r.name]
  if (truss) return { deck: DECK_PX.bay, truss }
  if (r.cls === 'motorway' || r.cls === 'trunk') return { deck: DECK_PX.freeway }
  if (r.cls === 'link') return { deck: DECK_PX.ramp }
  let len = 0
  for (let i = 0; i + 3 < r.pts.length; i += 2) len += Math.hypot(r.pts[i + 2]! - r.pts[i]!, r.pts[i + 3]! - r.pts[i + 1]!)
  return STREET_BRIDGE.has(r.cls) && len >= 2.5 ? { deck: DECK_PX.street } : {}
}

/** Every street, freeway, path and track as the ground draws them. */
export function sfRoads(): RoadFeature[] {
  const d = osm()
  const out: RoadFeature[] = []
  const divided = dividedCarriageways(d.roads)
  for (const r of d.roads) {
    const s = STREET[r.cls]
    let style = s.style
    let w = WIDE[r.name] ?? s.w
    // One half of a divided road: narrower, so the pair reads as one road with a median.
    if (divided.has(r)) w = Math.max(1.2, w * 0.58)
    const walk = s.walk
    if (r.bridge && (r.cls === 'motorway' || r.cls === 'trunk')) style = 'bridge'
    if (r.name === 'Trinity River Bridge') w = 1.6
    const z = r.raised || (r.bridge && style === 'highway') ? 1 : r.cls === 'motorway' || r.cls === 'link' ? 1 : 0
    out.push({ pts: r.pts, w, walk: style === 'bridge' ? 0.25 : walk, style, name: r.name || undefined, kind: r.cls, z, ...deckOf(r), tracks: TRACKS.has(r.name) || undefined, oneway: r.oneway || undefined })
  }
  for (const p of d.paths) {
    const w = p.kind === 'track' ? 0.6 : p.kind === 'steps' ? 0.45 : 0.5
    out.push({ pts: p.pts, w, walk: 0, style: p.kind === 'cycleway' ? 'bikeway' : 'path', name: p.name || undefined, kind: p.kind })
  }
  for (const r of d.rails) out.push({ pts: r.pts, w: r.kind === 'rail' ? 1 : 0.5, walk: 0, style: 'rail', kind: r.kind, name: r.kind === 'rail' ? 'DART Red Line' : 'DART' })
  return out
}

/** One-way chains that run beside another one-way chain of the same name: the halves of a divided road. */
function dividedCarriageways(roads: readonly OsmRoad[]): Set<OsmRoad> {
  const byName = new Map<string, OsmRoad[]>()
  for (const r of roads) if (r.oneway && r.name && r.cls !== 'residential' && r.cls !== 'service') (byName.get(r.name) ?? byName.set(r.name, []).get(r.name)!).push(r)
  const out = new Set<OsmRoad>()
  const near = (x: number, y: number, o: OsmRoad) => {
    for (let i = 0; i + 3 < o.pts.length; i += 2) {
      const ax = o.pts[i]!
      const ay = o.pts[i + 1]!
      const dx = o.pts[i + 2]! - ax
      const dy = o.pts[i + 3]! - ay
      const l2 = dx * dx + dy * dy
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
      if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < 3.5) return true
    }
    return false
  }
  for (const list of byName.values()) {
    if (list.length < 2) continue
    for (const r of list) {
      const n = r.pts.length / 2
      const k = Math.floor(n / 2)
      const x = n % 2 ? r.pts[k * 2]! : (r.pts[(k - 1) * 2]! + r.pts[k * 2]!) / 2
      const y = n % 2 ? r.pts[k * 2 + 1]! : (r.pts[(k - 1) * 2 + 1]! + r.pts[k * 2 + 1]!) / 2
      if (list.some((o) => o !== r && near(x, y, o))) out.add(r)
    }
  }
  return out
}

// ---------------------------------------------------------------- parks and water

const AREA_MAT: Record<AreaCat, Mat> = {
  park: MAT.grass,
  garden: MAT.lawn,
  grass: MAT.lawn,
  wood: MAT.forest,
  scrub: MAT.scrub,
  sand: MAT.sand,
  beach: MAT.sand,
  water: MAT.water,
  wetland: MAT.marsh,
  golf: MAT.fairway,
  pitch: MAT.turf,
  playground: MAT.rubber,
  dogpark: MAT.dirt,
  cemetery: MAT.lawn,
  stadium: MAT.turf,
  plaza: MAT.plaza,
  island: MAT.grass,
}
const TREES: Partial<Record<AreaCat, { kinds: string[]; density: number }>> = {
  park: { kinds: ['tree_street', 'tree_cypress', 'tree_eucalyptus', 'tree_pine'], density: 0.035 },
  wood: { kinds: ['tree_eucalyptus', 'tree_cypress', 'tree_pine', 'tree_redwood'], density: 0.22 },
  scrub: { kinds: ['tree_cypress', 'tall_grass'], density: 0.04 },
  garden: { kinds: ['tree_street', 'tree_blossom'], density: 0.03 },
  golf: { kinds: ['tree_cypress', 'tree_pine'], density: 0.015 },
  cemetery: { kinds: ['tree_cypress'], density: 0.05 },
  island: { kinds: ['tree_eucalyptus', 'tree_cypress', 'tree_pine'], density: 0.25 },
}

/** Every park, garden, beach, plaza and lake. */
export function sfAreas(): Area[] {
  // A reservoir with courts on its roof (George Sterling Park's, on the Elm Street Reservoir) is covered: no water shows.
  const pitches = osm().areas.filter((a) => a.cat === 'pitch').map((a) => centreOf(a.pts))
  const covered = (a: { cat: AreaCat; pts: readonly number[] }) => a.cat === 'water' && pitches.filter(([x, y]) => inPoly(a.pts, x, y)).length >= 2
  return osm().areas.filter((a) => !covered(a)).map((a) => {
    let trees = TREES[a.cat]
    // The big parks (Klyde Warren Park, McLaren, Klyde Warren Park's lawns) are mostly woods.
    if (a.cat === 'park' && areaOf(a.pts) > 6000) trees = { kinds: ['tree_eucalyptus', 'tree_cypress', 'tree_pine', 'tree_redwood', 'tree_street'], density: 0.09 }
    // Flower gardens bloom: the tulips under the Dutch windmill, the rose and dahlia gardens.
    let mat = a.cat === 'garden' && /tulip|rose|dahlia|flower/i.test(a.name) ? MAT.flowers : AREA_MAT[a.cat]
    const wild = naturalGround(a.cat, a.name, a.pts)
    if (wild) {
      mat = wild.mat
      trees = wild.trees ?? trees
    }
    // A lawn the map names a playground (South Park's) is one.
    const cat = (a.cat === 'grass' || a.cat === 'garden') && /playground|play area/i.test(a.name) ? 'playground' : a.cat
    if (cat === 'playground') mat = MAT.rubber
    const court = a.cat === 'pitch' ? courtOf(a.pts, a.name) : undefined
    if (court) mat = court === 'skate' ? MAT.concrete : MAT.court
    const lines = court === 'tennis' || court === 'basketball' ? court : undefined
    return { pts: a.pts, mat, onLand: a.cat !== 'water' && a.cat !== 'island', name: a.name || undefined, trees, noStreets: a.cat !== 'plaza', crisp: !!court || undefined, lines, cat }
  })
}

function centreOf(pts: readonly number[]): [number, number] {
  let x = 0
  let y = 0
  for (let i = 0; i < pts.length; i += 2) ((x += pts[i]!), (y += pts[i + 1]!))
  return [x / (pts.length / 2), y / (pts.length / 2)]
}

function inPoly(pts: readonly number[], x: number, y: number): boolean {
  let hit = false
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const yi = pts[i + 1]!
    const yj = pts[j + 1]!
    if (yi > y !== yj > y && x < pts[i]! + ((y - yi) / (yj - yi)) * (pts[j]! - pts[i]!)) hit = !hit
  }
  return hit
}

/**
 * What a pitch is, from its shape (the data keeps no sport): a long narrow court is tennis, a
 * squatter one basketball; skate parks are concrete. Fields stay grass.
 */
function courtOf(pts: readonly number[], name: string): 'tennis' | 'basketball' | 'skate' | undefined {
  if (/skate/i.test(name)) return 'skate'
  const b = narrowBox(pts)
  const s = b.hw * 2
  const l = b.hl * 2
  if (s >= 1 && s <= 2.4 && l / s >= 1.85 && l <= 4.6) return 'tennis'
  if (s >= 1.5 && s <= 3.4 && l / s >= 1.35 && l <= 6) return 'basketball'
  return undefined
}

function areaOf(pts: readonly number[]): number {
  let a = 0
  const n = pts.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) a += (pts[j * 2]! + pts[i * 2]!) * (pts[j * 2 + 1]! - pts[i * 2 + 1]!)
  return Math.abs(a / 2)
}

// ---------------------------------------------------------------- neighbourhoods

// The neighbourhoods are Dallas's, drawn by hand in dallas.ts. The older helpers below
// (sfAreas, sfRoads, osm, ll) are kept only because other modules import them.
export const DISTRICTS: District[] = DALLAS_DISTRICTS

/** The neighbourhood at a tile: the first rect that holds it, else the nearest one. */
export function districtIn(list: readonly District[], x: number, y: number): District | undefined {
  const inside = list.find((d) => x >= d.rect[0] && x < d.rect[2] && y >= d.rect[1] && y < d.rect[3])
  if (inside) return inside
  let best: District | undefined
  let bestD = 14
  for (const d of list) {
    const dx = Math.max(d.rect[0] - x, 0, x - d.rect[2])
    const dy = Math.max(d.rect[1] - y, 0, y - d.rect[3])
    const dist = Math.hypot(dx, dy)
    if (dist < bestD) {
      bestD = dist
      best = d
    }
  }
  return best
}

/** The neighbourhood at a tile (Dallas's street grid: every tile is inside one district rect). */
export function districtAt(x: number, y: number): District | undefined {
  return districtIn(DISTRICTS, x, y)
}

/** The ground of a neighbourhood: lawn in leafy places, concrete downtown, yards in the hills. */
export function districtGround(d: District | undefined): Mat {
  const c = d?.character ?? 'residential'
  if (c === 'downtown' || c === 'soma' || c === 'campus') return MAT.concrete
  if (c === 'industrial' || c === 'port') return MAT.yard
  if (c === 'park') return MAT.lawn
  if (c === 'waterfront') return MAT.concrete
  return MAT.backyard
}

/** The district ground as a grid (8-tile cells), for the ground painter. */
export function districtGroundGrid(): { mats: Uint8Array; w: number; scale: number } {
  const GRID = 8
  const W = Math.max(...DISTRICTS.map((d) => d.rect[2]))
  const H = Math.max(...DISTRICTS.map((d) => d.rect[3]))
  const w = Math.ceil(W / GRID)
  const h = Math.ceil(H / GRID)
  const mats = new Uint8Array(w * h)
  for (let gy = 0; gy < h; gy++) for (let gx = 0; gx < w; gx++) mats[gy * w + gx] = districtGround(districtAt(gx * GRID + GRID / 2, gy * GRID + GRID / 2))
  return { mats, w, scale: GRID }
}

export const isWaterMat = (m: Mat) => m === MAT.water
