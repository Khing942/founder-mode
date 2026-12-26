// Turns OpenStreetMap extracts of San Francisco (Overpass JSON, `out geom` / `out center`) into the
// compact data the game builds the city from: src/worlds/sf/mapdata/osm.ts. The input files are data
// only; nothing in them is run.
//
//   bun scripts/osm-sf.ts <dir>   (dir holds roads.json coast.json areas.json paths.json transit.json
//                                  pois_amenity.json pois_shop.json pois_other.json named_buildings.json)
//
// Coordinates become eighths of a tile (about a metre) in the game's projection, simplified, sorted
// so neighbours sit together, and delta-encoded (mapdata/codec.ts). OSM data is © OpenStreetMap
// contributors, available under the Open Database License.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Writer } from '../src/worlds/sf/mapdata/codec'
import { LAT0, LAT1, ll, LON0, LON1, MAP_H, MAP_W, Q } from '../src/worlds/sf/mapdata/projection'
import { AREA_CATS, BUILDING_CATS, PATH_CATS, POI_KINDS, ROAD_CLASSES, STATION_LINES } from '../src/worlds/sf/mapdata/schema'

const dir = process.argv[2]
if (!dir) {
  console.error('usage: bun scripts/osm-sf.ts <osm dir>')
  process.exit(1)
}
const OUT = join(import.meta.dir, '../src/worlds/sf/mapdata/osm.ts')

type Tags = Record<string, string>
interface LatLon {
  lat: number
  lon: number
}
interface El {
  type: 'node' | 'way' | 'relation'
  id: number
  lat?: number
  lon?: number
  center?: LatLon
  nodes?: number[]
  geometry?: LatLon[]
  members?: { type: string; role: string; geometry?: LatLon[] }[]
  tags?: Tags
}
const load = (name: string): El[] => (JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as { elements: El[] }).elements

type Pt = [number, number]
/** Stored units (eighths of a tile). */
const q = (p: LatLon): Pt => {
  const [x, y] = ll(p.lat, p.lon)
  return [Math.round(x * Q), Math.round(y * Q)]
}
const inBox = (p: LatLon, pad = 0.004) => p.lat > LAT1 - pad && p.lat < LAT0 + pad && p.lon > LON0 - pad && p.lon < LON1 + pad

/** Douglas-Peucker on stored units. */
function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const [ax, ay] = pts[a]!
    const [bx, by] = pts[b]!
    const dx = bx - ax
    const dy = by - ay
    const len = Math.hypot(dx, dy)
    let best = -1
    let bestD = tol
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i]!
      const d = len < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs(dx * (ay - py) - dy * (ax - px)) / len
      if (d > bestD) {
        bestD = d
        best = i
      }
    }
    if (best >= 0) {
      keep[best] = 1
      stack.push([a, best], [best, b])
    }
  }
  const out = pts.filter((_, i) => keep[i])
  // Drop repeats left by rounding.
  return out.filter((p, i) => i === 0 || p[0] !== out[i - 1]![0] || p[1] !== out[i - 1]![1])
}

const lengthOf = (pts: Pt[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) : 0), 0)
function polyArea(pts: Pt[]): number {
  let a = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j]![0] + pts[i]![0]) * (pts[j]![1] - pts[i]![1])
  return Math.abs(a / 2)
}

/** Sorts items so nearby ones are adjacent (Morton order of a point), keeping deltas small. */
function spatialSort<T>(items: T[], at: (t: T) => Pt): T[] {
  const morton = (x: number, y: number) => {
    let m = 0
    const xi = Math.max(0, Math.min(65535, x >> 6))
    const yi = Math.max(0, Math.min(65535, y >> 6))
    for (let b = 0; b < 16; b++) m += (((xi >> b) & 1) * 2 ** (2 * b)) + (((yi >> b) & 1) * 2 ** (2 * b + 1))
    return m
  }
  return items.map((t) => ({ t, k: morton(...at(t)) })).sort((a, b) => a.k - b.k).map((e) => e.t)
}

// ---------------------------------------------------------------- names

const names: string[] = []
const nameIdx = new Map<string, number>()
function nameId(s: string | undefined): number {
  if (!s) return 0
  const clean = s.replace(/[|\n\r]/g, '/').trim()
  let i = nameIdx.get(clean)
  if (i === undefined) {
    i = names.push(clean)
    nameIdx.set(clean, i)
  }
  return i
}

// ---------------------------------------------------------------- land

/** Stitches open ways that share end nodes into longer chains (and closed rings). */
/** Whether a chain ending in direction (ax, ay) can carry on into one starting in direction (bx, by): no hairpins. */
function smoothTurn(a: Pt[], b: Pt[]): boolean {
  if (a.length < 2 || b.length < 2) return true
  const [a0, a1] = [a[a.length - 2]!, a[a.length - 1]!]
  const [b0, b1] = [b[0]!, b[1]!]
  const ax = a1[0] - a0[0]
  const ay = a1[1] - a0[1]
  const bx = b1[0] - b0[0]
  const by = b1[1] - b0[1]
  const l = Math.hypot(ax, ay) * Math.hypot(bx, by)
  return !l || (ax * bx + ay * by) / l > -0.2
}

function stitch<T extends { nodes: number[]; pts: Pt[] }>(ways: T[], canReverse: boolean | ((w: T) => boolean), same: (a: T, b: T) => boolean = () => true, smooth = false): T[] {
  const mayReverse = (w: T) => (typeof canReverse === 'function' ? canReverse(w) : canReverse)
  const turnOk = (a: Pt[], b: Pt[]) => !smooth || smoothTurn(a, b)
  const rev = (pts: Pt[]) => pts.slice().reverse()
  const out: T[] = []
  const byStart = new Map<number, T[]>()
  const byEnd = new Map<number, T[]>()
  const add = (m: Map<number, T[]>, k: number, w: T) => (m.get(k) ?? m.set(k, []).get(k)!).push(w)
  const remove = (m: Map<number, T[]>, k: number, w: T) => {
    const l = m.get(k)
    if (!l) return
    const i = l.indexOf(w)
    if (i >= 0) l.splice(i, 1)
  }
  const live = new Set<T>()
  for (const w of ways) {
    live.add(w)
    add(byStart, w.nodes[0]!, w)
    add(byEnd, w.nodes[w.nodes.length - 1]!, w)
  }
  const reverse = (w: T) => {
    remove(byStart, w.nodes[0]!, w)
    remove(byEnd, w.nodes[w.nodes.length - 1]!, w)
    w.nodes.reverse()
    w.pts.reverse()
    add(byStart, w.nodes[0]!, w)
    add(byEnd, w.nodes[w.nodes.length - 1]!, w)
  }
  const take = (o: T) => {
    live.delete(o)
    remove(byStart, o.nodes[0]!, o)
    remove(byEnd, o.nodes[o.nodes.length - 1]!, o)
  }
  for (const w of ways) {
    if (!live.has(w)) continue
    take(w)
    // Grow forward from the end, then backward from the start.
    for (;;) {
      const end = w.nodes[w.nodes.length - 1]!
      if (end === w.nodes[0]) break
      let next = (byStart.get(end) ?? []).find((o) => live.has(o) && same(w, o) && turnOk(w.pts, o.pts))
      if (!next) {
        next = (byEnd.get(end) ?? []).find((o) => live.has(o) && mayReverse(o) && same(w, o) && turnOk(w.pts, rev(o.pts)))
        if (next) reverse(next)
      }
      if (!next) break
      take(next)
      w.nodes.push(...next.nodes.slice(1))
      w.pts.push(...next.pts.slice(1))
    }
    for (;;) {
      const start = w.nodes[0]!
      if (start === w.nodes[w.nodes.length - 1]) break
      let prev = (byEnd.get(start) ?? []).find((o) => live.has(o) && same(w, o) && turnOk(o.pts, w.pts))
      if (!prev) {
        prev = (byStart.get(start) ?? []).find((o) => live.has(o) && mayReverse(o) && same(w, o) && turnOk(rev(o.pts), w.pts))
        if (prev) reverse(prev)
      }
      if (!prev) break
      take(prev)
      w.nodes.unshift(...prev.nodes.slice(0, -1))
      w.pts.unshift(...prev.pts.slice(0, -1))
    }
    out.push(w)
  }
  return out
}

const coast = load('coast')
const coastWays = coast.filter((e) => e.type === 'way' && e.geometry).map((e) => ({ nodes: e.nodes!.slice(), pts: e.geometry!.map(q) }))
const chains = stitch(coastWays, false)
const land: Pt[][] = []
for (const c of chains) {
  const closed = c.nodes[0] === c.nodes[c.nodes.length - 1]
  const inside = c.pts.some(([x, y]) => x >= 0 && y >= 0 && x <= MAP_W * Q && y <= MAP_H * Q)
  if (!inside) continue
  if (closed) {
    land.push(simplify(c.pts, 6))
    continue
  }
  // The mainland: both ends lie south of the map. Close it along the south, well below the edge.
  const [sx, sy] = c.pts[0]!
  const [ex, ey] = c.pts[c.pts.length - 1]!
  const south = MAP_H * Q + 400
  if (sy > MAP_H * Q && ey > MAP_H * Q) {
    land.push(simplify([...c.pts, [ex, Math.max(ey, south)], [sx, Math.max(sy, south)]], 6))
  }
}
// Keep the mainland (the biggest) and every island that reaches into the map.
land.sort((a, b) => polyArea(b) - polyArea(a))
const bbox = land.map((r) => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))])
function inRing(x: number, y: number, r: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!
    const [xj, yj] = r[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
const onLand = ([x, y]: Pt) => land.some((r, i) => x >= bbox[i]![0]! && y >= bbox[i]![1]! && x <= bbox[i]![2]! && y <= bbox[i]![3]! && inRing(x, y, r))
/** Whether a line touches San Francisco's land (Marin's trails and roads don't). */
const touchesLand = (pts: Pt[]) => [pts[0]!, pts[pts.length >> 1]!, pts[pts.length - 1]!].some(onLand)

// ---------------------------------------------------------------- areas

function areaCat(t: Tags): number {
  const k = (s: string) => AREA_CATS.indexOf(s as (typeof AREA_CATS)[number])
  if (t.leisure === 'golf_course') return k('golf')
  if (t.leisure === 'park' || t.leisure === 'common' || t.landuse === 'recreation_ground' || t.landuse === 'village_green' || t.leisure === 'nature_reserve') return k('park')
  if (t.leisure === 'garden') return k('garden')
  if (t.landuse === 'grass' || t.landuse === 'meadow' || t.natural === 'grassland') return k('grass')
  if (t.natural === 'wood' || t.landuse === 'forest') return k('wood')
  if (t.natural === 'scrub' || t.natural === 'heath') return k('scrub')
  if (t.natural === 'beach') return k('beach')
  if (t.natural === 'sand') return k('sand')
  if (t.natural === 'water') return k('water')
  if (t.natural === 'wetland') return k('wetland')
  if (t.leisure === 'pitch' || t.leisure === 'track') return k('pitch')
  if (t.leisure === 'playground') return k('playground')
  if (t.leisure === 'dog_park') return k('dogpark')
  if (t.landuse === 'cemetery') return k('cemetery')
  if (t.leisure === 'stadium') return k('stadium')
  if (t.leisure === 'fishing') return -1
  return -1
}

interface Area {
  cat: number
  name: number
  pts: Pt[]
}
const areas: Area[] = []
const islands: Area[] = []
for (const e of load('areas')) {
  const t = e.tags ?? {}
  const cat = areaCat(t)
  if (cat < 0) continue
  const rings: Pt[][] = []
  if (e.type === 'way' && e.geometry) rings.push(e.geometry.map(q))
  else if (e.type === 'relation' && e.members) {
    const parts = e.members.filter((m) => m.role !== 'inner' && m.geometry?.length).map((m, i) => ({ nodes: [] as number[], pts: m.geometry!.map(q), i }))
    // Members carry no node ids here: stitch by matching end coordinates.
    const key = (p: Pt) => p[0] * 1e6 + p[1]
    for (const p of parts) p.nodes = p.pts.map(key)
    for (const ring of stitch(parts, true)) rings.push(ring.pts)
    // Islands in a lake (Strawberry Hill in Stow Lake) are land again.
    if (cat === AREA_CATS.indexOf('water')) {
      const inner = e.members.filter((m) => m.role === 'inner' && m.geometry?.length).map((m) => ({ nodes: m.geometry!.map(q).map((p) => p[0] * 1e6 + p[1]), pts: m.geometry!.map(q) }))
      for (const ring of stitch(inner, true)) if (ring.pts.length > 3) islands.push({ cat: AREA_CATS.indexOf('island'), name: 0, pts: simplify(ring.pts, 3) })
    }
  }
  for (const r of rings) {
    if (r.length < 3) continue
    if (!r.some((p) => p[0] > -200 && p[1] > -200 && p[0] < MAP_W * Q + 200 && p[1] < MAP_H * Q + 200)) continue
    const s = simplify(r, cat === AREA_CATS.indexOf('water') ? 3 : 4)
    if (s.length < 3) continue
    const a = polyArea(s) / (Q * Q) // tiles
    if (a < 3) continue
    areas.push({ cat, name: nameId(t.name), pts: s })
  }
}
// Paint order: big parks under small gardens; water on top.
const PRIORITY: Record<string, number> = { park: 0, golf: 1, cemetery: 1, wood: 2, scrub: 2, grass: 3, sand: 3, beach: 3, stadium: 3, garden: 4, dogpark: 5, pitch: 5, playground: 6, wetland: 7, water: 8 }
areas.sort((a, b) => PRIORITY[AREA_CATS[a.cat]!]! - PRIORITY[AREA_CATS[b.cat]!]! || polyArea(b.pts) - polyArea(a.pts))
areas.push(...islands)
// Plazas: pedestrian areas mapped as highway=pedestrian + area=yes (handled with roads below).

// ---------------------------------------------------------------- roads

function roadClass(t: Tags): number {
  const h = t.highway ?? ''
  const k = (s: string) => ROAD_CLASSES.indexOf(s as (typeof ROAD_CLASSES)[number])
  if (h === 'motorway' || h === 'trunk') return k(h)
  if (h.endsWith('_link')) return k('link')
  if (h === 'primary' || h === 'secondary' || h === 'tertiary') return k(h)
  if (h === 'residential' || h === 'unclassified') return k('residential')
  if (h === 'living_street') return k('living')
  if (h === 'pedestrian') return k('pedestrian')
  if (h === 'service') {
    if (!t.name) return -1
    if (t.service === 'parking_aisle' || t.service === 'driveway' || t.service === 'drive-through') return -1
    return k('service')
  }
  return -1
}

interface Way {
  cls: number
  name: number
  flags: number
  nodes: number[]
  pts: Pt[]
}
const roads: Way[] = []
for (const e of load('roads')) {
  const t = e.tags ?? {}
  if (!e.geometry || !e.nodes) continue
  if (t.tunnel && t.tunnel !== 'no') continue
  if (t.area === 'yes') {
    if (t.highway === 'pedestrian' && e.nodes[0] === e.nodes[e.nodes.length - 1]) {
      const s = simplify(e.geometry.map(q), 3)
      if (s.length >= 3) areas.push({ cat: AREA_CATS.indexOf('plaza'), name: nameId(t.name), pts: s })
    }
    continue
  }
  const cls = roadClass(t)
  if (cls < 0) continue
  if (!e.geometry.some((p) => inBox(p))) continue
  if (!(t.bridge && t.bridge !== 'no') && !touchesLand(e.geometry.map(q))) continue
  const layer = Number(t.layer ?? 0)
  const flags = (t.bridge && t.bridge !== 'no' ? 1 : 0) | (t.oneway === 'yes' || t.oneway === '-1' ? 2 : 0) | (layer > 0 ? 4 : 0)
  roads.push({ cls, name: nameId(t.name), flags, nodes: e.nodes.slice(), pts: e.geometry.map(q) })
}
/** Drops sharp zigzags: a vertex that doubles back on a short leg (mapping noise at junctions). */
function despike(pts: Pt[]): Pt[] {
  let out = pts
  for (let pass = 0; pass < 3; pass++) {
    const keep: Pt[] = [out[0]!]
    for (let i = 1; i < out.length - 1; i++) {
      const [px, py] = keep[keep.length - 1]!
      const [x, y] = out[i]!
      const [nx, ny] = out[i + 1]!
      const l1 = Math.hypot(x - px, y - py)
      const l2 = Math.hypot(nx - x, ny - y)
      const cos = l1 && l2 ? ((x - px) * (nx - x) + (y - py) * (ny - y)) / (l1 * l2) : 1
      if (cos < -0.5 && Math.min(l1, l2) < 20) continue
      keep.push(out[i]!)
    }
    if (out.length > 1) keep.push(out[out.length - 1]!)
    if (keep.length === out.length) break
    out = keep
  }
  return out
}

// One chain per street: ways join end to end, never doubling back (a divided road's two
// carriageways stay two chains), and one-way carriageways are never flipped.
const SERVICE = ROAD_CLASSES.indexOf('service')
const LINK = ROAD_CLASSES.indexOf('link')
const roadChains = stitch(roads, (w) => !(w.flags & 2), (a, b) => a.cls === b.cls && a.name === b.name && (a.flags & 1) === (b.flags & 1), true)
  .map((w) => ({ ...w, pts: despike(simplify(w.pts, 3)) }))
  // Named service roads that loop round a parking lot or stop after a few metres are clutter.
  .filter((w) => w.cls !== SERVICE || (w.nodes[0] !== w.nodes[w.nodes.length - 1] && lengthOf(w.pts) > 50))
  // Ramp stubs a few metres long (left over where a ramp splits) draw as little islands.
  .filter((w) => w.cls !== LINK || lengthOf(w.pts) > 40)

// ---------------------------------------------------------------- paths

function pathCat(t: Tags): number {
  const h = t.highway ?? ''
  const k = (s: string) => PATH_CATS.indexOf(s as (typeof PATH_CATS)[number])
  if (t.footway === 'traffic_island' || t.footway === 'crosswalk' || t.footway === 'access_aisle' || t.footway === 'sidewalk') return -1
  if (h === 'steps') return k('steps')
  if (h === 'cycleway') return k('cycleway')
  if (h === 'track' || h === 'bridleway') return k('track')
  if (h === 'footway' || h === 'path') return k('footway')
  return -1
}
const pathWays: Way[] = []
for (const e of load('paths')) {
  const t = e.tags ?? {}
  if (!e.geometry || !e.nodes) continue
  if (t.tunnel && t.tunnel !== 'no') continue
  const cat = pathCat(t)
  if (cat < 0 || !e.geometry.some((p) => inBox(p, 0))) continue
  if (!touchesLand(e.geometry.map(q))) continue
  pathWays.push({ cls: cat, name: nameId(t.name), flags: 0, nodes: e.nodes.slice(), pts: e.geometry.map(q) })
}
const paths = stitch(pathWays, true, (a, b) => a.cls === b.cls && a.name === b.name)
  .map((w) => ({ ...w, pts: simplify(w.pts, 4) }))
  .filter((w) => lengthOf(w.pts) > 15)

// ---------------------------------------------------------------- transit

const transit = load('transit')
const rails: Way[] = []
for (const e of transit) {
  if (e.type !== 'way' || !e.geometry || !e.nodes) continue
  const t = e.tags ?? {}
  if (t.tunnel && t.tunnel !== 'no') continue
  if (t.service === 'yard' || t.service === 'siding' || t.service === 'crossover') continue
  const r = t.railway
  const cat = r === 'rail' ? 0 : r === 'light_rail' ? 1 : r === 'tram' ? 2 : -1
  if (cat < 0 || !e.geometry.some((p) => inBox(p, 0))) continue
  rails.push({ cls: cat, name: 0, flags: 0, nodes: e.nodes.slice(), pts: e.geometry.map(q) })
}
const railChains = stitch(rails, true, (a, b) => a.cls === b.cls).map((w) => ({ ...w, pts: simplify(w.pts, 3) }))

interface Station {
  line: number
  name: number
  at: Pt
}
const stations: Station[] = []
const addStation = (line: (typeof STATION_LINES)[number], name: string, p: LatLon) => {
  const at = q(p)
  const li = STATION_LINES.indexOf(line)
  if (stations.some((s) => s.line === li && Math.hypot(s.at[0] - at[0], s.at[1] - at[1]) < 200)) return
  stations.push({ line: li, name: nameId(name), at })
}
const nodes = transit.filter((e) => e.type === 'node' && e.lat !== undefined) as (El & LatLon)[]
for (const e of nodes) {
  const t = e.tags ?? {}
  if (!inBox(e, 0)) continue
  const net = `${t.network ?? ''} ${t.operator ?? ''}`
  if (t.railway === 'station' && /BART|Bay Area Rapid/.test(net)) addStation('bart', t.name ?? '', e)
}
for (const e of nodes) {
  const t = e.tags ?? {}
  if (!inBox(e, 0)) continue
  const net = `${t.network ?? ''} ${t.operator ?? ''}`
  if (t.railway === 'station' && /Caltrain|Peninsula Corridor/.test(net)) addStation('caltrain', (t.name ?? '').replace(/^San Francisco /, ''), e)
  else if (t.railway === 'station' && /Muni|Municipal/.test(net)) addStation('muni', t.name ?? '', e)
}
for (const e of nodes) {
  const t = e.tags ?? {}
  if (t.amenity !== 'ferry_terminal' || !inBox(e, 0)) continue
  let name = t.name ?? ''
  if (!name) name = e.lat > 37.79 && e.lat < 37.8 && e.lon > -122.395 && e.lon < -122.389 ? 'Ferry Building' : ''
  if (!name) continue
  name = name.replace('San Francisco Pier 48.5 (Chase Center Ferry Terminal)', 'Chase Center').replace(' Ferry Terminal', '').replace(/^Ferry Alcatraz$/, 'Pier 33 Alcatraz Landing').replace(/^Pier 41 Gate \d$/, 'Pier 41')
  addStation('ferry', name, e)
}

// ---------------------------------------------------------------- businesses

const has = (s: string | undefined, re: RegExp) => !!s && re.test(s)
function poiKind(t: Tags): string | null {
  const a = t.amenity
  const s = t.shop
  const o = t.office
  const n = t.name ?? ''
  const cuisine = t.cuisine ?? ''
  if (o === 'startup_incubator' || o === 'incubator') return 'accelerator'
  if (a === 'coworking_space' || o === 'coworking') return 'coworking'
  if (a === 'cafe' || s === 'coffee' || a === 'cafe;bakery') return has(n, /boba|tea\b|teahouse|milk tea/i) ? 'boba' : 'cafe'
  if (s === 'tea') return has(n, /boba|bubble|milk/i) ? 'boba' : 'cafe'
  if (a === 'restaurant' || a === 'fast_food' || a === 'food_court' || a === 'bar;restaurant') {
    if (/mexican|taco|burrito/.test(cuisine) || has(n, /taqueria|taco|burrito/i)) return 'taqueria'
    return 'restaurant'
  }
  if (a === 'ice_cream' || s === 'confectionery' || s === 'chocolate') return 'dessert'
  if (s === 'bakery' || s === 'pastry') return 'bakery'
  if (a === 'bar' || a === 'pub' || a === 'biergarten' || a === 'bar;cafe' || a === 'lounge' || a === 'hookah_lounge') return 'bar'
  if (a === 'nightclub' || a === 'stripclub' || a === 'karaoke_box') return 'night_club'
  if (a === 'bank' || a === 'credit_union' || a === 'money_transfer' || o === 'financial' || o === 'financial_advisor') return a === 'bank' || a === 'credit_union' ? 'bank' : 'office'
  if (a === 'pharmacy' || s === 'chemist') return 'pharmacy'
  if (a === 'hospital' || t.healthcare === 'hospital') return 'hospital'
  if (a === 'clinic' || a === 'doctors' || a === 'dentist' || (t.healthcare && t.healthcare !== 'hospital') || a === 'veterinary') return 'clinic'
  if (a === 'police') return 'police'
  if (a === 'fire_station') return 'fire_station'
  if (a === 'townhall') return 'city_hall'
  if (a === 'courthouse') return 'courthouse'
  if (a === 'library') return 'library'
  if (a === 'university' || a === 'college') return 'university'
  if (a === 'school' || a === 'kindergarten' || a === 'prep_school' || a === 'language_school' || a === 'music_school') return 'school'
  if (a === 'place_of_worship') return 'church'
  if (a === 'theatre' || a === 'arts_centre' || a === 'concert_hall' || a === 'music_venue' || a === 'events_venue' || a === 'events_centre') return 'theater'
  if (a === 'cinema') return 'cinema'
  if (a === 'post_office') return 'post_office'
  if (a === 'fuel') return 'gas_station'
  if (a === 'marketplace') return 'market'
  if (a === 'community_centre' || a === 'social_centre' || a === 'social_facility') return 'community_center'
  if (s === 'supermarket' || s === 'grocery' || s === 'greengrocer' || s === 'department_store' && has(n, /target/i)) return 'supermarket'
  if (s === 'convenience' || s === 'alcohol' || s === 'deli' || s === 'tobacco' || s === 'general' || s === 'variety_store' || s === 'beverages' || s === 'wine' || s === 'kiosk') return 'bodega'
  if (s === 'books') return 'bookstore'
  if (s === 'bicycle') return 'bike_shop'
  if (s === 'electronics' || s === 'mobile_phone' || s === 'computer' || s === 'hifi' || s === 'camera' || s === 'video_games' || s === 'games') return has(n, /^Apple\b/) ? 'apple_store' : 'electronics'
  if (s === 'furniture' || s === 'interior_decoration' || s === 'bed' || s === 'houseware' || s === 'kitchen' || s === 'lighting' || s === 'carpet') return 'furniture'
  if (s === 'car' || s === 'motorcycle') return 'dealership'
  if (s === 'car_repair' || s === 'car_parts' || s === 'tyres') return 'auto_repair'
  if (s === 'hairdresser' || s === 'beauty' || s === 'massage' || s === 'tattoo' || s === 'cosmetics' || s === 'perfumery' || a === 'spa') return 'salon'
  if (s === 'laundry' || s === 'dry_cleaning') return 'laundromat'
  if (s === 'hardware' || s === 'doityourself' || s === 'paint' || s === 'trade' || s === 'building_supply') return 'hardware'
  if (s === 'cannabis') return 'dispensary'
  if (s === 'clothes' || s === 'shoes' || s === 'jewelry' || s === 'bag' || s === 'fashion_accessories' || s === 'boutique' || s === 'watches' || s === 'second_hand' || s === 'outdoor' || s === 'sports' || s === 'department_store' || s === 'mall') return 'clothing'
  if (s) return 'shop'
  if (t.leisure === 'fitness_centre' || t.leisure === 'sports_centre' || t.leisure === 'swimming_pool' || a === 'dojo') {
    if (has(n, /yoga|pilates|barre/i)) return 'yoga'
    if (has(n, /climb|boulder|crag|mission cliffs|touchstone/i)) return 'climbing'
    return 'gym'
  }
  if (t.tourism === 'hotel' || t.tourism === 'motel' || t.tourism === 'hostel' || t.tourism === 'guest_house') return 'hotel'
  if (t.tourism === 'museum' || t.tourism === 'gallery' || t.tourism === 'aquarium') return 'museum'
  if (o === 'lawyer' || o === 'notary' || o === 'bail_bond_agent') return 'law_firm'
  if (o === 'estate_agent' || o === 'property_management') return 'real_estate'
  if (o === 'advertising_agency' || o === 'graphic_design') return 'agency'
  if (o === 'employment_agency') return 'recruiter'
  if (o === 'government' || o === 'diplomatic') return 'government'
  if (o) return 'office'
  return null
}

interface Poi {
  kind: number
  name: number
  at: Pt
}
const pois: Poi[] = []
const seenPoi = new Set<string>()
for (const f of ['pois_amenity', 'pois_shop', 'pois_other']) {
  for (const e of load(f)) {
    const t = e.tags ?? {}
    if (!t.name) continue
    const p = e.type === 'node' ? (e as unknown as LatLon) : e.center
    if (!p || !inBox(p, 0)) continue
    if (t.amenity === 'bicycle_rental') {
      pois.push({ kind: POI_KINDS.indexOf('bike_dock'), name: 0, at: q(p) })
      continue
    }
    const kind = poiKind(t)
    if (!kind) continue
    const k = `${t.name}|${Math.round(p.lat * 4000)}|${Math.round(p.lon * 4000)}`
    if (seenPoi.has(k)) continue
    seenPoi.add(k)
    const ki = POI_KINDS.indexOf(kind as (typeof POI_KINDS)[number])
    if (ki < 0) throw new Error(`unknown poi kind ${kind}`)
    pois.push({ kind: ki, name: nameId(t.name), at: q(p) })
  }
}

// ---------------------------------------------------------------- named buildings

function buildingCat(t: Tags): number {
  const b = t.building ?? 'yes'
  const n = t.name ?? ''
  const k = (s: string) => BUILDING_CATS.indexOf(s as (typeof BUILDING_CATS)[number])
  if (['apartments', 'residential', 'condominium', 'dormitory', 'house', 'terrace'].includes(b)) return k('housing')
  if (b === 'mixed_use' || b === 'apartments;commercial;yes') return k('housing')
  if (b === 'office' || b === 'commercial') return k('office')
  if (b === 'hotel' || b === 'motel' || b === 'hostel') return k('hotel')
  if (b === 'hospital') return k('hospital')
  if (['school', 'university', 'college', 'kindergarten'].includes(b)) return k('school')
  if (['church', 'cathedral', 'temple', 'synagogue', 'chapel', 'pagoda', 'monastery'].includes(b)) return k('church')
  if (['museum', 'theatre', 'civic', 'government', 'public', 'library', 'fire_station', 'conservatory'].includes(b)) return k('civic')
  if (b === 'retail') return k('retail')
  if (['industrial', 'warehouse', 'factory', 'depot', 'hangar', 'storage', 'data_center'].includes(b)) return k('industrial')
  if (['train_station', 'transportation', 'terminal'].includes(b)) return k('station')
  if (/apartments|residences|lofts|condominiums|\bflats\b|tower apartments|housing/i.test(n)) return k('housing')
  if (/hotel|\binn\b/i.test(n)) return k('hotel')
  if (/school|academy|university|college|hall$/i.test(n)) return k('school')
  if (/church|cathedral|temple|synagogue/i.test(n)) return k('church')
  return k('other')
}
interface Named {
  cat: number
  name: number
  levels: number
  at: Pt
}
const named: Named[] = []
for (const e of load('named_buildings')) {
  const t = e.tags ?? {}
  if (!t.name || !e.center || !inBox(e.center, 0)) continue
  if (['roof', 'shed', 'toilets', 'carousel', 'ship', 'bunker', 'no', 'ruins', 'construction', 'tomb', 'container', 'staircase'].includes(t.building ?? '')) continue
  const lv = Number(t['building:levels'] ?? (t.height ? Number(t.height) / 3.5 : 0)) || 0
  named.push({ cat: buildingCat(t), name: nameId(t.name), levels: Math.max(0, Math.min(99, Math.round(lv))), at: q(e.center) })
}

// ---------------------------------------------------------------- write

const first = (p: { pts: Pt[] }) => p.pts[0]!
const enc = {
  land: new Writer(),
  areas: new Writer(),
  roads: new Writer(),
  paths: new Writer(),
  rails: new Writer(),
  stations: new Writer(),
  pois: new Writer(),
  named: new Writer(),
}
for (const ring of land) enc.land.points(ring)
for (const a of areas) enc.areas.uint(a.cat).uint(a.name).points(a.pts)
for (const r of spatialSort(roadChains, first)) enc.roads.uint(r.cls).uint(r.name).uint(r.flags).points(r.pts)
for (const p of spatialSort(paths, first)) enc.paths.uint(p.cls).uint(p.name).points(p.pts)
for (const r of spatialSort(railChains, first)) enc.rails.uint(r.cls).points(r.pts)
for (const s of stations) enc.stations.uint(s.line).uint(s.name).point(...s.at)
for (const p of spatialSort(pois, (p) => p.at)) enc.pois.uint(p.kind).uint(p.name).point(...p.at)
for (const b of spatialSort(named, (b) => b.at)) enc.named.uint(b.cat).uint(b.name).uint(b.levels).point(...b.at)

const lines = [
  '// Generated by scripts/osm-sf.ts from OpenStreetMap data. Do not edit by hand.',
  '// © OpenStreetMap contributors. Available under the Open Database License (ODbL): see README.md here.',
  '/* eslint-disable */',
  `export const NAMES = ${JSON.stringify(names.join('|'))}`,
  ...Object.entries(enc).map(([k, w]) => `export const ${k.toUpperCase()} = ${JSON.stringify(w.toString())}`),
  '',
]
writeFileSync(OUT, lines.join('\n'))
const size = (s: string) => `${(s.length / 1024).toFixed(0)} KB`
console.log(`land ${land.length} rings (${size(enc.land.toString())}), areas ${areas.length} (${size(enc.areas.toString())}), roads ${roadChains.length} chains from ${roads.length} ways (${size(enc.roads.toString())}), paths ${paths.length} (${size(enc.paths.toString())}), rails ${railChains.length} (${size(enc.rails.toString())}), stations ${stations.length}, pois ${pois.length} (${size(enc.pois.toString())}), named buildings ${named.length} (${size(enc.named.toString())}), names ${names.length} (${size(names.join('|'))})`)
console.log(`wrote ${OUT}: ${size(lines.join('\n'))}`)
