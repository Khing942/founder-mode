// Where you are, as the HUD says it: the most specific name for the tile you stand on (a landmark
// you're at, else the park or plaza you're in, else the street) with the neighbourhood, and a calm
// title when you walk into a new park, landmark or neighbourhood. Every lookup is O(1) by tile: the
// road under you, the neighbourhood grid, and a grid of named places (parks, plazas, gardens and
// the landmarks people know) painted once per region, two tiles a cell.
import { useSyncExternalStore } from 'react'
import type { GameMap } from '../engine/types'
import { type City, PLACE_NAMES, shortStreet } from '../worlds/sf/city'
import type { Area } from '../worlds/sf/geo'
import { buildingById } from '../worlds/sf/regions'

/** Tiles per cell of the named-place grid. */
const CELL = 2
/** Area kinds worth naming, and the ones big enough for a title when you walk in. */
const NAMED = new Set(['park', 'garden', 'plaza', 'beach', 'playground', 'dogpark', 'stadium', 'cemetery', 'golf', 'water', 'island', 'wood'])
const TITLED = new Set(['park', 'garden', 'plaza', 'beach', 'stadium', 'cemetery', 'golf', 'island'])
/** Landmarks that aren't a place you visit (a company's offices) stay off the line outdoors. */
const QUIET_KINDS = new Set(['office'])
/** How far around a landmark's footprint you're "at" it, tiles. */
const HALO = 2

interface Place {
  name: string
  /** Shown as a title when you walk in. */
  titled: boolean
}

interface PlaceGrid {
  w: number
  h: number
  /** Index+1 into places, 0 for none. */
  cells: Uint16Array
  places: Place[]
}

const grids = new Map<string, PlaceGrid>()

/** Polygon area in tiles², for "smaller wins" when named places nest. */
function polyArea(pts: readonly number[]): number {
  let a = 0
  const n = pts.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) a += (pts[j * 2]! + pts[i * 2]!) * (pts[j * 2 + 1]! - pts[i * 2 + 1]!)
  return Math.abs(a / 2)
}

/** Fills every grid cell whose centre is inside the polygon (scanline, even-odd). */
function fillPoly(g: PlaceGrid, pts: readonly number[], v: number): void {
  const n = pts.length / 2
  let y0 = Infinity
  let y1 = -Infinity
  for (let i = 0; i < n; i++) {
    y0 = Math.min(y0, pts[i * 2 + 1]!)
    y1 = Math.max(y1, pts[i * 2 + 1]!)
  }
  const xs: number[] = []
  for (let cy = Math.max(0, Math.floor(y0 / CELL)); cy <= Math.min(g.h - 1, Math.floor(y1 / CELL)); cy++) {
    const y = (cy + 0.5) * CELL
    xs.length = 0
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ay = pts[j * 2 + 1]!
      const by = pts[i * 2 + 1]!
      if (ay > y === by > y) continue
      const ax = pts[j * 2]!
      xs.push(ax + ((y - ay) / (by - ay)) * (pts[i * 2]! - ax))
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil(xs[k]! / CELL - 0.5))
      const c1 = Math.min(g.w - 1, Math.floor(xs[k + 1]! / CELL - 0.5))
      for (let cx = c0; cx <= c1; cx++) g.cells[cy * g.w + cx] = v
    }
  }
}

function gridFor(city: City): PlaceGrid {
  const hit = grids.get(city.id)
  if (hit) return hit
  const g: PlaceGrid = { w: Math.ceil(city.w / CELL), h: Math.ceil(city.h / CELL), cells: new Uint16Array(Math.ceil(city.w / CELL) * Math.ceil(city.h / CELL)), places: [] }
  // Biggest first, so a garden inside a park keeps its own name.
  const areas = (city.ground.def.areas as readonly Area[]).filter((a) => a.name && a.cat && NAMED.has(a.cat)).map((a) => ({ a, size: polyArea(a.pts) }))
  areas.sort((x, y) => y.size - x.size)
  for (const { a, size } of areas) {
    if (g.places.length >= 65000) break
    g.places.push({ name: PLACE_NAMES[a.name!] ?? a.name!, titled: TITLED.has(a.cat!) && size >= 60 })
    fillPoly(g, a.pts, g.places.length)
  }
  // Landmarks you can stand at (not company offices): their footprint and a step around it.
  for (const b of city.buildings) {
    if (!b.landmark || !b.name || QUIET_KINDS.has(b.kind)) continue
    g.places.push({ name: b.name, titled: true })
    const v = g.places.length
    for (let cy = Math.max(0, Math.floor((b.y - HALO) / CELL)); cy <= Math.min(g.h - 1, Math.floor((b.y + b.d + HALO - 1) / CELL)); cy++)
      for (let cx = Math.max(0, Math.floor((b.x - HALO) / CELL)); cx <= Math.min(g.w - 1, Math.floor((b.x + b.w + HALO - 1) / CELL)); cx++) g.cells[cy * g.w + cx] = v
  }
  grids.set(city.id, g)
  return g
}

/** The named place (park, plaza, landmark) at a tile, if any. */
export function placeAt(city: City, tx: number, ty: number): Place | undefined {
  const g = gridFor(city)
  const cx = Math.floor(tx / CELL)
  const cy = Math.floor(ty / CELL)
  if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h) return undefined
  const v = g.cells[cy * g.w + cx]!
  return v ? g.places[v - 1] : undefined
}

const RING: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [1, 1], [-1, 1], [1, -1], [-1, -1]]


/** The street under (or right beside) a tile. */
export function streetAt(city: City, tx: number, ty: number): string | undefined {
  for (const [dx, dy] of RING) {
    const name = city.ground.roadOfTile(tx + dx, ty + dy)?.name
    if (name) return shortStreet(name)
  }
  return undefined
}

export interface Spot {
  /** "Bishop Arts Ave · Mission". */
  line: string
  /** The name a title would show, and its key; null where nothing's named but the neighbourhood. */
  name: string
  sub: string
  key: string
  titled: boolean
}

const join = (a: string | undefined, b: string | undefined) => (a && b && a !== b ? `${a} · ${b}` : (a ?? b ?? ''))

/** Where a tile is in a region: the most specific name, then the neighbourhood. */
export function spotOutdoors(city: City, tx: number, ty: number): Spot {
  const hood = city.districtAt(tx, ty)?.name ?? city.name
  const place = placeAt(city, tx, ty)
  const street = streetAt(city, tx, ty)
  const region = city.id === 'sf' ? 'Dallas' : city.name
  if (place) return { line: join(place.name, hood), name: place.name, sub: place.name === hood ? region : hood, key: `p:${place.name}`, titled: place.titled }
  return { line: join(street, hood), name: hood, sub: region, key: `d:${hood}`, titled: true }
}

/** Where you are inside: the building and unit, with the neighbourhood. */
export function spotIndoors(map: GameMap): string {
  const area = map.area ?? map.name
  const id = typeof map.data?.building === 'string' ? map.data.building : undefined
  const hood = id ? buildingById(id)?.district : undefined
  return hood && !area.includes(hood) ? `${area} · ${hood}` : area
}

// ---------------------------------------------------------------- the area title

export interface AreaTitle {
  id: number
  name: string
  sub: string
}

let title: AreaTitle | null = null
const subs = new Set<() => void>()
let titleId = 1
/** The spot the last samples agreed on, the one being confirmed, and when each key last had a title. */
let confirmed = ''
let candidate = ''
let candidateN = 0
const shownAt = new Map<string, number>()
/** The spot you're confirmed to be on outdoors (its key: `p:<place>` or `d:<neighbourhood>`). */
export const spotKey = () => confirmed // lm: place cards for parks and plazas
/** Samples a new spot must hold before it counts (at ~2.5 a second), and how long a title stays away once shown. */
const HOLD = 2
const REPEAT_MS = 90_000

function setTitle(t: AreaTitle | null): void {
  title = t
  for (const s of subs) s()
}

/** Feeds the spot you're on outdoors; a new park, landmark or neighbourhood held for a moment gets a title. */
export function trackSpot(spot: Spot | null, now = Date.now()): void {
  if (!spot) {
    candidate = ''
    candidateN = 0
    return
  }
  if (spot.key === confirmed) {
    candidate = ''
    candidateN = 0
    return
  }
  if (spot.key !== candidate) {
    candidate = spot.key
    candidateN = 1
    return
  }
  if (++candidateN < HOLD) return
  const was = confirmed
  confirmed = spot.key
  candidate = ''
  candidateN = 0
  // Stepping out of a park back onto the street of the same neighbourhood isn't news.
  if (!spot.titled || (spot.key.startsWith('d:') && was.startsWith('p:') && shownAt.has(spot.key))) return
  const last = shownAt.get(spot.key) ?? -Infinity
  if (now - last < REPEAT_MS) return
  shownAt.set(spot.key, now)
  if (spot.key.startsWith('p:')) shownAt.set(`d:${spot.sub}`, now)
  setTitle({ id: titleId++, name: spot.name, sub: spot.sub })
  const id = titleId - 1
  setTimeout(() => title?.id === id && setTitle(null), 3200)
}

export function useAreaTitle(): AreaTitle | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    () => title,
  )
}

