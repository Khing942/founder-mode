// Finding places for FTA: real landmarks by latitude and longitude (run clubs, Midnight Runners
// stops), buildings by name or kind ("Bennett’s Coffee", "a cafe", "a VC firm"), who sells an item, and
// an open tile near a point. Everything goes through the city's own lookups and geo.ts's ll(),
// so it follows the map when the map changes.

import { Cell } from '../src/engine/types'
import type { PlaceRef } from '../src/shared/fta'
import { type Building, buildCity } from '../src/worlds/sf/city'
import { DISTRICTS } from '../src/worlds/sf/geo'
import { doorOf } from './fta-core'
import { standable } from './kit'

/** Real places, [name, tile x, tile y] (Dallas). */
export const LANDMARKS: Record<string, [string, number, number]> = {
  zilker_park: ['Klyde Warren Park', 104, 105],
  barton_springs: ['White Rock Lake', 196, 76],
  butler_park: ['Dallas Arboretum', 194, 54],
  auditorium_shores: ['Trinity Greenway', 78, 146],
  capitol: ['Old Red Courthouse', 112, 120],
  ut_tower: ['Reunion Tower', 104, 128],
  ut_mall: ['SMU Main Quad', 98, 68],
  congress_bridge: ['Trinity River Bridge', 72, 138],
  south_congress: ['Bishop Avenue', 42, 153],
  rainey: ['Bishop Arts', 40, 151],
  east_sixth: ['Elm Street', 160, 108],
  moody_center: ['American Airlines Center', 78, 104],
  franklin: ['Pecan Lodge', 158, 110],
  domain: ['Legacy West', 192, 26],
  mueller_lake: ['Pioneer Plaza', 139, 124],
  republic_square: ['Dallas Farmers Market', 141, 131],
  city_hall: ['Dallas City Hall', 114, 130],
  hall_of_justice: ['Frank Crowley Courts Building', 116, 133],
  continental_club: ['Club Dada', 160, 112],
  mount_bonnell: ['Trinity Skyline Overlook', 76, 134],
  lady_bird_lake: ['White Rock Lake', 200, 76],
  plaza_saltillo: ['Lower Greenville', 168, 72],
  disch_falk: ['Cotton Bowl Stadium', 198, 116],
  zilker_clubhouse: ['The Rustic', 96, 106],
  ferry_building: ['Dallas City Hall', 114, 130],
  deepellum: ['Deep Ellum', 158, 108],
  uptown: ['Uptown', 88, 106],
  northpark: ['NorthPark', 100, 34],
  bishop_arts: ['Bishop Arts', 42, 152],
  white_rock: ['White Rock Lake', 200, 76],
  fair_park: ['Fair Park', 198, 116],
  love_field: ['Love Field', 20, 118],
  legacy_west: ['Legacy West', 190, 28],
  trinity_grove: ['Trinity Grove', 86, 150],
}

/** An open, unbuilt tile near (x, y), so a crowd or a walker never stands inside a wall. */
/** The nearest open street tile someone can walk away from (never a sealed pocket in a building's shape). */
export function snapOpen(x: number, y: number): [number, number] {
  const t = standable(x, y, 'sf')
  return [t.x, t.y]
}

const landmarks = new Map<string, PlaceRef>()

export function landmark(id: string): PlaceRef {
  const hit = landmarks.get(id)
  if (hit) return { ...hit }
  const [name, lx, ly] = LANDMARKS[id] ?? LANDMARKS.ferry_building!
  const b = buildingNamed(name)
  const [x, y] = b ? [0, 0] : snapOpen(lx, ly)
  const ref: PlaceRef = b ? refOf(b) : { name, kind: 'landmark', map: 'sf', x, y }
  landmarks.set(id, ref)
  return { ...ref }
}

export function refOf(b: Building): PlaceRef {
  const [x, y] = doorOf(b)
  return { name: b.name, kind: b.kind, map: 'sf', x, y, building: b.id }
}

/**
 * The city's buildings never change after it's built, so lookups go through indexes made once:
 * by kind, by what they sell and by name. A lookup used to filter all of them (66,000) and sort.
 */
let index: { all: Building[]; kind: Map<string, Building[]>; sells: Map<string, Building[]>; norm: Map<string, Building[]> } | null = null
function places(): NonNullable<typeof index> {
  if (index) return index
  const all = buildCity().buildings.filter((b) => b.map === 'sf')
  const kind = new Map<string, Building[]>()
  const sells = new Map<string, Building[]>()
  const byNorm = new Map<string, Building[]>()
  const add = <K,>(m: Map<K, Building[]>, k: K, b: Building) => {
    const list = m.get(k)
    if (list) list.push(b)
    else m.set(k, [b])
  }
  for (const b of all) {
    add(kind, b.kind, b)
    for (const item of b.sells) add(sells, item, b)
    add(byNorm, norm(b.name), b)
  }
  index = { all, kind, sells, norm: byNorm }
  return index
}

const sfBuildings = () => places().all

/** A building by its exact name (case aside), through the name index. */
function buildingNamed(name: string): Building | undefined {
  const n = name.toLowerCase()
  return places().norm.get(norm(name))?.find((b) => b.name.toLowerCase() === n)
}

/** The `skip`-th nearest of a list to a point (the nearest by a single scan when skip is 0). */
function nearestIn(list: readonly Building[], x: number, y: number, skip = 0): Building | undefined {
  if (!list.length) return undefined
  if (skip <= 0) {
    let best = list[0]!
    let bd = dist(best, x, y)
    for (let i = 1; i < list.length; i++) {
      const d = dist(list[i]!, x, y)
      if (d < bd) (best = list[i]!), (bd = d)
    }
    return best
  }
  return [...list].sort((a, b) => dist(a, x, y) - dist(b, x, y))[Math.min(skip, list.length - 1)]
}

const dist = (b: Building, x: number, y: number) => {
  const [bx, by] = doorOf(b)
  return Math.hypot(bx - x, by - y)
}

/** The nearest building of one of these kinds. `skip` picks the n-th nearest, for variety. */
export function nearestOfKind(kinds: readonly string[], x: number, y: number, skip = 0): PlaceRef | null {
  const idx = places().kind
  const list = kinds.length === 1 ? (idx.get(kinds[0]!) ?? []) : kinds.flatMap((k) => idx.get(k) ?? [])
  const b = nearestIn(list, x, y, skip)
  return b ? refOf(b) : null
}

/** The nearest shop that sells an item. */
export function sellerOf(item: string, x: number, y: number): PlaceRef | null {
  const b = nearestIn(places().sells.get(item) ?? [], x, y)
  return b ? refOf(b) : null
}

const KIND_WORDS: [RegExp, string[]][] = [
  [/coffee|cafe|café|latte|espresso|cortado/, ['cafe']],
  [/boba|tea/, ['boba', 'cafe']],
  [/taco|burrito|taqueria/, ['taqueria']],
  [/bakery|bread|croissant|pecan lodge/, ['bakery']],
  [/restaurant|lunch|dinner|food/, ['restaurant', 'taqueria']],
  [/\bbar\b|drinks|beer|pub/, ['bar']],
  [/night ?club|club night/, ['night_club']],
  [/grocer|safeway|trader|whole foods|supermarket/, ['grocery']],
  [/bodega|convenience|corner store/, ['bodega']],
  [/apple|electronics|laptop|computer|pear/, ['pear_store']],
  [/furniture|desk|chair|ikea/, ['furniture']],
  [/pharmacy|walgreens|cvs/, ['pharmacy']],
  [/book/, ['bookstore']],
  [/bike shop|bicycle/, ['bike_shop']],
  [/gym|workout/, ['gym']],
  [/climb/, ['climbing']],
  [/yoga/, ['yoga']],
  [/\bvc\b|venture|investor|fund\b|sand hill/, ['vc_firm']],
  [/law|lawyer|legal|attorney/, ['law_firm']],
  [/bank|mercury|loan/, ['bank']],
  [/cowork|wework/, ['coworking']],
  [/hacker house/, ['hacker_house']],
  [/startup|loft/, ['startup_loft']],
  [/agency/, ['agency']],
  [/recruit/, ['recruiter']],
  [/factory|manufactur|machine shop/, ['factory']],
  [/port|shipping|freight|dock/, ['shipping']],
  [/fish|seafood|crab/, ['fish_market']],
  [/clinic|doctor/, ['clinic']],
  [/hospital|\ber\b/, ['hospital']],
  [/hotel/, ['hotel']],
  [/city hall|permit|procurement|government|mayor|capitol/, ['city_hall', 'government']],
  [/court|justice|jail/, ['courthouse']],
  [/y ?combinator|\byc\b|capital factory|accelerator/, ['accelerator']],
  [/conference|expo|convention/, ['expo']],
  [/apartment|home|house/, ['apartments', 'house']],
  [/office|hq|headquarters/, ['office']],
]

function districtRef(d: (typeof DISTRICTS)[number]): PlaceRef {
  const [cx, cy] = d.at ?? [(d.rect[0] + d.rect[2]) / 2, (d.rect[1] + d.rect[3]) / 2]
  const [sx, sy] = snapOpen(cx, cy)
  return { name: d.name, kind: 'district', map: 'sf', x: sx, y: sy }
}

const norm = (t: string) => t.toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}' &-]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(the|a|an|some|any)\s+/, '')

/**
 * A place from what someone typed. Full names win over fragments: an exact building or landmark,
 * then the longest landmark, neighbourhood or building name the words contain ("Potrero Hill" is
 * the neighbourhood, never a shop called "Hill"), then a kind of place ("a cafe").
 */
export function findPlace(query: string, x: number, y: number): PlaceRef | null {
  const q = norm(query)
  if (!q) return null
  const buildings = sfBuildings()
  for (const [id, [name]] of Object.entries(LANDMARKS)) if (norm(name) === q || q === id) return landmark(id)
  const hood = DISTRICTS.find((d) => norm(d.name) === q)
  if (hood) return districtRef(hood)
  const exact = nearestIn(places().norm.get(q) ?? [], x, y)
  if (exact) return refOf(exact)
  // "a cafe", "coffee", "some bar": the nearest of that kind, not a shop with the word in its name.
  if (q.split(' ').length <= 2)
    for (const [re, kinds] of KIND_WORDS)
      if (re.test(q)) {
        const hit = nearestOfKind(kinds, x, y)
        if (hit) return hit
      }
  let best: { score: number; ref: () => PlaceRef | null } | null = null
  const offer = (score: number, ref: () => PlaceRef | null) => {
    if (!best || score > best.score) best = { score, ref }
  }
  for (const [id, [name]] of Object.entries(LANDMARKS)) {
    const n = norm(name)
    if (q.includes(n)) offer(n.length * 3 + 2, () => landmark(id))
    else if (q.length >= 4 && n.includes(q)) offer(q.length * 2 + 2, () => landmark(id))
  }
  for (const d of DISTRICTS) {
    const n = norm(d.name)
    if (n.length < 3 || !q.includes(n)) continue
    offer(n.length * 3 + 1, () => districtRef(d))
  }
  const near = [...buildings].sort((a, b) => dist(a, x, y) - dist(b, x, y))
  for (const b of near) {
    const n = norm(b.name)
    if (n.length < 4) continue
    // The building's whole name in the query (and most of the query), or the query inside the name.
    if (q.includes(n) && n.length >= Math.max(6, q.length * 0.5)) offer(n.length * 3, () => refOf(b))
    else if (q.length >= 4 && n.includes(q)) offer(q.length * 2, () => refOf(b))
  }
  if (best) {
    const hit = (best as { ref: () => PlaceRef | null }).ref()
    if (hit) return hit
  }
  const kind = nearestOfKind([q.replace(/\s+/g, '_')], x, y)
  if (kind) return kind
  for (const [re, kinds] of KIND_WORDS)
    if (re.test(q)) {
      const hit = nearestOfKind(kinds, x, y)
      if (hit) return hit
    }
  return null
}

// ---------------------------------------------------------------- street routes

let grid: { w: number; h: number; open: Uint8Array; comp: Int32Array; g: Float32Array; prev: Int32Array; stamp: Uint32Array; run: number } | null = null

function routeGrid() {
  if (grid) return grid
  const city = buildCity()
  const open = new Uint8Array(city.w * city.h)
  for (let i = 0; i < open.length; i++) open[i] = city.cells[i] === Cell.Open && !city.owner[i] ? 1 : 0
  for (const d of city.doors) open[d.y * city.w + d.x] = 0
  const n = city.w * city.h
  // Which connected stretch of street each open tile is on (islands, sealed courtyards): a route
  // between two stretches doesn't exist, and is answered without searching the whole city.
  const comp = new Int32Array(n)
  const queue = new Int32Array(n)
  let label = 0
  for (let i = 0; i < n; i++) {
    if (!open[i] || comp[i]) continue
    label++
    let head = 0
    let tail = 0
    queue[tail++] = i
    comp[i] = label
    while (head < tail) {
      const c = queue[head++]!
      const cx = c % city.w
      if (cx > 0 && open[c - 1] && !comp[c - 1]) (comp[c - 1] = label), (queue[tail++] = c - 1)
      if (cx < city.w - 1 && open[c + 1] && !comp[c + 1]) (comp[c + 1] = label), (queue[tail++] = c + 1)
      if (c >= city.w && open[c - city.w] && !comp[c - city.w]) (comp[c - city.w] = label), (queue[tail++] = c - city.w)
      if (c + city.w < n && open[c + city.w] && !comp[c + city.w]) (comp[c + city.w] = label), (queue[tail++] = c + city.w)
    }
  }
  grid = { w: city.w, h: city.h, open, comp, g: new Float32Array(n), prev: new Int32Array(n), stamp: new Uint32Array(n), run: 0 }
  return grid
}

/** Builds the route grid and the place indexes up front (at startup, never inside a tick). */
export function warmPlaces(): void {
  routeGrid()
  places()
  for (const id of Object.keys(LANDMARKS)) landmark(id)
}

/** Route searching allowed per tick (ms): past it, a budgeted caller waits for the next tick. */
const ROUTE_MS_PER_TICK = 3
let routeSpent = 0
let routeWindow = 0

/** The world's tick starts a new route budget (and a second without ticks starts one anyway). */
export function resetRouteBudget(): void {
  routeSpent = 0
  routeWindow = performance.now()
}

const routes = new Map<string, { pts: [number, number][]; len: number } | null>()

type Route = { pts: [number, number][]; len: number }

/** One A* search: its own open set; the shared g/prev/stamp arrays belong to it while `run` is current. */
interface Search {
  key: string
  start: number
  goal: number
  gx: number
  gy: number
  run: number
  heapF: Float32Array
  heapN: Int32Array
  size: number
  expanded: number
  /** When it last searched: one nobody carries on is dropped. */
  touched: number
  /** Nodes it may expand before giving up. */
  max: number
}

/** The budgeted search that is part way through (one at a time: they share the grid's arrays). */
let pending: Search | null = null

const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]] as const
const MAX_EXPANDED = 1_500_000
/**
 * A search the tick spreads out gives up sooner (about 17 ticks): a far detour (Klyde Warren Park by
 * the Bay Bridge) then goes by Waymo without a street path rather than hold up everyone's routes.
 */
const MAX_EXPANDED_BUDGETED = 500_000

function beginSearch(key: string, start: number, goal: number, gx: number, gy: number, max = MAX_EXPANDED): Search {
  const G = routeGrid()
  const run = ++G.run
  const s: Search = { key, start, goal, gx, gy, run, heapF: new Float32Array(4096), heapN: new Int32Array(4096), size: 0, expanded: 0, touched: performance.now(), max }
  G.stamp[start] = run
  G.g[start] = 0
  G.prev[start] = start
  push(s, heuristic(s, start), start)
  return s
}

function heuristic(s: Search, i: number): number {
  const w = routeGrid().w
  const dx = Math.abs((i % w) - s.gx)
  const dy = Math.abs(Math.floor(i / w) - s.gy)
  return Math.max(dx, dy) + 0.414 * Math.min(dx, dy)
}

function push(s: Search, f: number, node: number): void {
  if (s.size === s.heapF.length) {
    const nf = new Float32Array(s.size * 2)
    nf.set(s.heapF)
    s.heapF = nf
    const nn = new Int32Array(s.size * 2)
    nn.set(s.heapN)
    s.heapN = nn
  }
  const { heapF, heapN } = s
  let i = s.size++
  while (i > 0) {
    const p = (i - 1) >> 1
    if (heapF[p]! <= f) break
    heapF[i] = heapF[p]!
    heapN[i] = heapN[p]!
    i = p
  }
  heapF[i] = f
  heapN[i] = node
}

function pop(s: Search): number {
  const { heapF, heapN } = s
  const top = heapN[0]!
  const lf = heapF[--s.size]!
  const ln = heapN[s.size]!
  let i = 0
  for (;;) {
    let c = i * 2 + 1
    if (c >= s.size) break
    if (c + 1 < s.size && heapF[c + 1]! < heapF[c]!) c++
    if (heapF[c]! >= lf) break
    heapF[i] = heapF[c]!
    heapN[i] = heapN[c]!
    i = c
  }
  heapF[i] = lf
  heapN[i] = ln
  return top
}

/**
 * Runs a search until it reaches the goal, runs out of open tiles or nodes (null), or passes
 * `deadline` (undefined: call again to carry on).
 */
function advance(s: Search, deadline: number): Route | null | undefined {
  const { w, h, open, g, prev, stamp } = routeGrid()
  while (s.size && s.expanded < s.max) {
    if ((s.expanded & 255) === 0 && performance.now() > deadline) return undefined
    s.expanded++
    const cur = pop(s)
    if (cur === s.goal) return pathOf(s)
    const cx = cur % w
    const cy = Math.floor(cur / w)
    const gc = g[cur]!
    for (const [dx, dy, cost] of DIRS) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const ni = ny * w + nx
      if (!open[ni]) continue
      if (dx && dy && (!open[cy * w + nx] || !open[ny * w + cx])) continue
      const ng = gc + cost
      if (stamp[ni] === s.run && g[ni]! <= ng) continue
      stamp[ni] = s.run
      g[ni] = ng
      prev[ni] = cur
      push(s, ng + heuristic(s, ni) * 1.4, ni)
    }
  }
  return null
}

/** The found path's corners and length. */
function pathOf(s: Search): Route {
  const { w, prev } = routeGrid()
  const raw: [number, number][] = []
  for (let k = s.goal; ; k = prev[k]!) {
    raw.push([k % w, Math.floor(k / w)])
    if (k === s.start || raw.length > 20_000) break
  }
  raw.reverse()
  const pts: [number, number][] = [raw[0]!]
  for (let i = 1; i < raw.length - 1; i++) {
    const [px, py] = raw[i - 1]!
    const [cx, cy] = raw[i]!
    const [nx, ny] = raw[i + 1]!
    if (cx - px !== nx - cx || cy - py !== ny - cy) pts.push(raw[i]!)
  }
  if (raw.length > 1) pts.push(raw[raw.length - 1]!)
  let len = 0
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1])
  return { pts, len }
}

function remember(key: string, out: Route | null): Route | null {
  routes.set(key, out)
  if (routes.size > 2000) routes.delete(routes.keys().next().value!)
  return out
}

/**
 * The way along streets and sidewalks from a to b (A*, 8-way, never through a building or a
 * door), as its corners and its length in tiles. Null when there's no way: two separate stretches
 * of street (an island) are known without searching.
 *
 * `budgeted` (the world's tick): searches at most this tick's route budget and returns undefined
 * when it needs more time; calling again on a later tick carries the same search on. Only one
 * budgeted search runs at a time; others get undefined until it's done.
 */
export function streetRoute(a: [number, number], b: [number, number], budgeted = false): Route | null | undefined {
  const G = routeGrid()
  const [sx, sy] = snapOpen(a[0], a[1])
  const [gx, gy] = snapOpen(b[0], b[1])
  const key = `${sx},${sy}|${gx},${gy}`
  if (routes.has(key)) return routes.get(key)!
  const start = sy * G.w + sx
  const goal = gy * G.w + gx
  if (!G.comp[start] || G.comp[start] !== G.comp[goal]) return remember(key, null)
  if (!budgeted) {
    // A search now reuses the shared arrays: any budgeted one part way through starts over.
    pending = null
    return remember(key, advance(beginSearch(key, start, goal, gx, gy), Infinity) ?? null)
  }
  const began = performance.now()
  if (began - routeWindow > 1_000) resetRouteBudget()
  // Someone else's search is part way through: wait, unless nobody has carried it on lately.
  if (pending && pending.run === G.run && pending.key !== key && began - pending.touched < 2_500) return undefined
  const left = ROUTE_MS_PER_TICK - routeSpent
  if (left <= 0) return undefined
  if (!pending || pending.run !== G.run || pending.key !== key) pending = beginSearch(key, start, goal, gx, gy, MAX_EXPANDED_BUDGETED)
  pending.touched = began
  const out = advance(pending, began + left)
  routeSpent += performance.now() - began
  if (out === undefined) return undefined
  pending = null
  return remember(key, out)
}

/** Where to find someone in a role: investors at VC firms, engineers at coworking spaces... */
export function placeForRole(role: string, industries: readonly string[], x: number, y: number, skip = 0): PlaceRef | null {
  const r = role.toLowerCase()
  const kinds =
    /invest|vc|angel|partner/.test(r) ? ['vc_firm', 'accelerator']
    : /engineer|developer|designer|hacker/.test(r) ? ['coworking', 'startup_loft', 'hacker_house', 'cafe']
    : /city|government|official|procure/.test(r) ? ['city_hall']
    : /lawyer|counsel/.test(r) ? ['law_firm']
    : /restaurant|chef|owner/.test(r) ? ['restaurant', 'taqueria', 'cafe']
    : /fisher|captain|port|dispatcher|logistics/.test(r) ? ['shipping', 'fish_market']
    : /doctor|nurse|clinic/.test(r) ? ['clinic', 'hospital']
    : null
  if (kinds) return nearestOfKind(kinds, x, y, skip)
  // A business buyer: an office in a neighbourhood whose industries match the company's market.
  const want = DISTRICTS.filter((d) => (d.industries ?? []).some((i) => industries.includes(i)))
  const offices = sfBuildings().filter((b) => ['office', 'startup_loft', 'coworking', 'factory', 'shipping', 'restaurant', 'clinic'].includes(b.kind) && (!want.length || want.some((d) => d.name === b.district)))
  offices.sort((a, b) => dist(a, x, y) - dist(b, x, y))
  const b = offices[Math.min(skip, offices.length - 1)]
  return b ? refOf(b) : nearestOfKind(['office'], x, y, skip)
}
