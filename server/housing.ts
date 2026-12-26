// Zillow from the server's side: every building with homes (or office suites) for rent as one
// listing, its units under it, and the facts a renter weighs: the commute and what rides cost,
// the nearest station, how safe and how loud the block is, amenities, and a few pros and cons in
// plain words. Facts that never change are worked out once per building; free units, the
// commute (it depends on where your office is) and the pros and cons are worked out per request.

import { hash01, hashStr, money } from '../src/engine/math'
import { MAT } from '../src/engine/ground'
import type { Company, Player } from '../src/shared/model'
import { unitSizeName } from '../src/shared/text'
import { buildCity, type Building } from '../src/worlds/sf/city'
import { TRANSIT } from '../src/worlds/sf/items'
import { hackerHouseBlurb } from '../src/worlds/sf/places'
import { allStations, buildingById, districtIdByName } from '../src/worlds/sf/regions'
import { homeTier } from '../src/worlds/sf/sim'
import { type UnitInfo, unitDirectory } from '../src/worlds/sf/units'
import type { World } from './world'

/** A Waymo fare for a distance in tiles (a tile is 8 m). */
export function waymoFare(tiles: number): { fare: number; minutes: number; miles: number } {
  const miles = (tiles * 8) / 1609
  return { fare: Math.round(Math.max(TRANSIT.waymo.min, TRANSIT.waymo.base + TRANSIT.waymo.perMile * miles) * 100) / 100, minutes: Math.round(3 + miles * 3), miles: Math.round(miles * 10) / 10 }
}

export interface HomeUnit {
  id: string
  label: string
  size: string
  /** The size as everyone says it (text.ts unitSizeName): the landlord uses the same words. */
  sizeName: string
  /** Bedrooms: 0 is a studio or a room. */
  beds: number
  /** Beds (homes) or desks (offices). */
  cap: number
  floor: number
  rent: number
  free: boolean
  mine?: boolean
  occupant?: string
}

export interface HomeListing {
  id: string
  kind: 'home' | 'office'
  /** What the building is (apartments, hacker_house, office...), so a hacker house can say so. */
  buildingKind: string
  /** A hacker house's line: what it's known for. */
  blurb?: string
  name: string
  address?: string
  district: string
  tier: string
  /** The street door, in tiles. */
  x: number
  y: number
  floors: number
  priceMin: number
  priceMax: number
  free: number
  total: number
  /** Bedroom counts (homes) or desk counts (offices) among the free units. */
  beds: number[]
  units: HomeUnit[]
  commute: { to: 'office' | 'downtown'; minutes: number; fare: number }
  transit: { name: string; line: string; walk: number } | null
  safety: 'safe' | 'ok' | 'rough'
  noise: 'quiet' | 'normal' | 'loud'
  amenities: string[]
  pros: string[]
  cons: string[]
  /** Days since it was listed (for "newest"). */
  listed: number
  /** How good a deal it is overall: pros minus cons, by weight (for "best"). */
  score: number
}

const BEDROOMS: Record<string, number> = { studio: 0, one_bed: 1, two_bed: 2, penthouse: 3 }
const SKETCHY = ['cedar crest', 'south dallas', 'fair park', 'love field']
const PARK = new Set<number>([MAT.grass, MAT.lawn, MAT.forest, MAT.garden, MAT.fairway, MAT.flowers, MAT.turf, MAT.scrub])
const CAFE_KINDS = new Set(['cafe', 'bakery', 'boba', 'dessert'])

interface Static {
  b: Building
  units: UnitInfo[]
  transit: HomeListing['transit']
  safety: HomeListing['safety']
  noise: HomeListing['noise']
  park: boolean
  cafes: number
  amenities: string[]
}

let index: { home: Map<string, UnitInfo[]>; office: Map<string, UnitInfo[]> } | null = null
const statics = new Map<string, Static>()
let cafeGrid: Map<string, number> | null = null
const CELL = 24

/** Rentable units grouped by building, homes and offices apart (built once). */
function units(): NonNullable<typeof index> {
  if (index) return index
  const home = new Map<string, UnitInfo[]>()
  const office = new Map<string, UnitInfo[]>()
  for (const u of unitDirectory().values()) {
    const into = u.kind === 'office' ? office : home
    let list = into.get(u.building)
    if (!list) into.set(u.building, (list = []))
    list.push(u)
  }
  index = { home, office }
  return index
}

function cafesNear(x: number, y: number): number {
  if (!cafeGrid) {
    cafeGrid = new Map()
    for (const b of buildCity().byId.values()) {
      if (!CAFE_KINDS.has(b.kind) || !b.door) continue
      const k = `${Math.floor(b.door.x / CELL)}|${Math.floor(b.door.y / CELL)}`
      cafeGrid.set(k, (cafeGrid.get(k) ?? 0) + 1)
    }
  }
  const cx = Math.floor(x / CELL)
  const cy = Math.floor(y / CELL)
  let n = 0
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += cafeGrid.get(`${cx + dx}|${cy + dy}`) ?? 0
  return n
}

/** What never changes about a building: transit, safety, noise, parks, cafés, amenities. */
function staticOf(b: Building, list: UnitInfo[], kind: 'home' | 'office'): Static {
  const hit = statics.get(b.id)
  if (hit) return hit
  const city = buildCity()
  const g = city.ground
  const x = b.door!.x
  const y = b.door!.y
  let transit: Static['transit'] = null
  let best = Infinity
  for (const st of allStations()) {
    if (st.region !== b.map || (st.line !== 'bart' && st.line !== 'muni' && st.line !== 'caltrain')) continue
    const d = Math.hypot(st.x - x, st.y - y)
    if (d < best) {
      best = d
      transit = { name: st.name, line: st.line === 'bart' ? 'DART Rail' : st.line === 'caltrain' ? 'DART Red Line' : 'DART', walk: Math.max(1, Math.round((d * 8) / 80)) }
    }
  }
  // Parks and freeways from the ground itself: rings of samples around the door.
  let park = false
  let freeway = false
  for (const r of [4, 9, 16]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      const tx = Math.round(x + Math.cos(a) * r)
      const ty = Math.round(y + Math.sin(a) * r)
      if (!park && PARK.has(g.tileMat(tx, ty) as number)) park = true
      if (!freeway && r <= 9 && g.roadOfTile(tx, ty)?.style === 'highway') freeway = true
    }
  }
  const district = b.district.toLowerCase()
  const housing = kind === 'home' ? homeTier(b, list[0]?.rent ?? 0) : b.tier >= 4 ? 'luxury' : b.tier <= 1 ? 'sketchy' : 'standard'
  const safety: Static['safety'] = housing === 'sketchy' || SKETCHY.some((s) => district.includes(s)) ? 'rough' : housing === 'luxury' || (b.security ?? 0) >= 4 ? 'safe' : 'ok'
  const noise: Static['noise'] = freeway ? 'loud' : housing === 'outskirts' || (b.floors <= 3 && b.tier <= 3 && !SKETCHY.some((s) => district.includes(s))) ? 'quiet' : 'normal'
  const cafes = cafesNear(x, y)
  const amenities: string[] = []
  const tall = b.floors >= 10 || (housing === 'luxury' && b.floors >= 6)
  if (kind === 'office') {
    if (b.tier >= 3) amenities.push('Reception')
    amenities.push('Kitchen')
    if (b.tier >= 3) amenities.push('Bike room')
    if (tall) amenities.push('Views')
    if (b.floors >= 4) amenities.push('Elevator')
  } else if (housing === 'luxury') {
    amenities.push('Doorman', 'Gym', 'In-unit laundry')
    if (b.floors >= 5) amenities.push('Roof deck')
  } else if (housing === 'sketchy') {
    amenities.push('Furnished room', 'Shared bath')
  } else {
    if (b.floors >= 4) amenities.push('Elevator')
    amenities.push(b.floors >= 3 ? 'Shared laundry' : 'Laundry')
    if (housing === 'outskirts' || b.floors <= 2) amenities.push('Parking')
  }
  if (tall && kind === 'home') amenities.push('Views')
  if (park) amenities.push('Near a park')
  if (cafes >= 2) amenities.push('Cafés nearby')
  const s: Static = { b, units: list, transit, safety, noise, park, cafes, amenities }
  statics.set(b.id, s)
  return s
}

/** Downtown, for a founder without an office yet: Montgomery St. */
function downtown(): { x: number; y: number } {
  const st = allStations().find((x) => x.id === 'montgomery')
  return st ? { x: st.x, y: st.y } : { x: buildCity().w / 2, y: buildCity().h / 2 }
}

function officeDoor(c: Company | null): { x: number; y: number } | null {
  const b = c?.office ? buildingById(c.office.split(':')[1]!) : undefined
  return b?.door ? { x: b.door.x, y: b.door.y } : null
}

/** One building as a listing. `all` includes taken units (the detail sheet). */
function listing(w: World, p: Player, c: Company | null, s: Static, kind: 'home' | 'office', all: boolean, to: { x: number; y: number; office: boolean }, day: number, match: (u: HomeUnit) => boolean = () => true, light = false): HomeListing {
  const b = s.b
  const units: HomeUnit[] = []
  for (const u of s.units) {
    const st = w.units.get(u.id)
    const free = !u.npc && !st?.tenant
    const mine = !!st?.tenant && (st.tenant.id === p.id || (!!st.tenant.companyId && st.tenant.companyId === c?.id))
    if (!all && !free) continue
    units.push({ id: u.id, label: u.label, size: u.size, sizeName: unitSizeName(u), beds: kind === 'office' ? u.capacity : (BEDROOMS[u.size] ?? 0), cap: u.capacity, floor: u.floor, rent: u.rent, free, mine: mine || undefined, occupant: free ? undefined : u.npc ? u.occupant : (st?.tenant?.company ?? st?.tenant?.name) })
  }
  // Prices and beds follow the free units that fit the search, when there's a search.
  const open = units.filter((u) => u.free)
  const fits = open.filter(match)
  const priced = fits.length ? fits : open.length ? open : units
  const priceMin = priced.length ? Math.min(...priced.map((u) => u.rent)) : 0
  const priceMax = priced.length ? Math.max(...priced.map((u) => u.rent)) : 0
  const ride = waymoFare(Math.hypot(b.door!.x - to.x, b.door!.y - to.y))
  const commute = { to: to.office ? ('office' as const) : ('downtown' as const), minutes: ride.minutes, fare: ride.fare }
  const where = to.office ? 'the office' : 'downtown'
  const pros: [number, string][] = []
  const cons: [number, string][] = []
  if (kind === 'home' && priceMin && priceMin < 1500) pros.push([3, 'Cheap for Dallas'])
  if (commute.minutes <= 7) pros.push([3, `Short ride to ${where}`])
  if (s.transit && s.transit.walk <= 4) pros.push([2, `${s.transit.line} ${s.transit.walk} min walk`])
  if (s.safety === 'safe') pros.push([2, kind === 'home' && s.amenities.includes('Doorman') ? 'Doorman, safe block' : 'Safe block'])
  if (s.noise === 'quiet') pros.push([1, 'Quiet street'])
  if (s.park) pros.push([1, 'Near a park'])
  if (s.cafes >= 3) pros.push([1, 'Cafés downstairs'])
  if (s.amenities.includes('Views')) pros.push([1, 'Views up top'])
  if (kind === 'office' && open.some((u) => u.cap >= 14)) pros.push([2, 'Room to grow'])
  if (open.length >= 6) pros.push([1, `${open.length} units free`])
  if (commute.fare >= 20) cons.push([3, `Far: ~${money(commute.fare)} rides to ${where}`])
  if (s.safety === 'rough') cons.push([3, 'Rough block'])
  if (s.noise === 'loud') cons.push([2, 'Freeway noise'])
  if (priceMin >= (kind === 'office' ? 20_000 : 4500)) cons.push([2, 'Pricey'])
  if (!s.transit || s.transit.walk > 12) cons.push([2, 'No transit close'])
  if (s.amenities.includes('Shared bath')) cons.push([1, 'Shared bathroom'])
  if (open.length === 1) cons.push([1, 'Last one free'])
  if (kind === 'home' && b.floors <= 1) cons.push([1, 'Street level'])
  const top = (list: [number, string][]) => list.sort((a, z) => z[0] - a[0]).slice(0, 3).map(([, t]) => t)
  const weigh = (list: [number, string][]) => list.reduce((n, [v]) => n + v, 0)
  return {
    id: b.id,
    kind,
    buildingKind: b.kind,
    blurb: b.kind === 'hacker_house' ? hackerHouseBlurb(b.id) : undefined,
    name: b.name || b.address || 'Building',
    address: b.address && b.address !== b.name ? b.address : undefined,
    district: b.district,
    tier: kind === 'home' ? homeTier(b, priceMin) : b.tier >= 4 ? 'luxury' : b.tier <= 1 ? 'sketchy' : 'standard',
    x: b.door!.x,
    y: b.door!.y,
    floors: b.floors,
    priceMin,
    priceMax,
    free: open.length,
    total: s.units.length,
    // A light listing (ranking every building) carries the numbers only; the rows shown get the rest.
    beds: light ? [] : [...new Set((fits.length ? fits : open).map((u) => u.beds))].sort((a, z) => a - z),
    units: light ? [] : all ? units : (fits.length ? fits : open).sort((a, z) => a.rent - z.rent).slice(0, 8),
    commute,
    transit: s.transit,
    safety: s.safety,
    noise: s.noise,
    amenities: s.amenities,
    pros: light ? [] : top(pros),
    cons: light ? [] : top(cons),
    listed: Math.floor(hash01(hashStr(`${b.id}|${Math.floor(day / 7)}`)) * 21),
    score: weigh(pros) - weigh(cons),
  }
}

export interface HomesQuery {
  kind: 'home' | 'office'
  tier?: string
  /** Most rent a month for at least one free unit. */
  max?: number
  /** Fewest bedrooms (homes) or desks (offices). */
  beds?: number
  hood?: string
  /** Longest ride to the office (or downtown), minutes. */
  commute?: number
  bbox?: [number, number, number, number]
  sort?: 'best' | 'price' | 'commute' | 'newest'
  limit?: number
}

/** Buildings with something free, filtered and sorted. */
/**
 * Answers already worked out: the same query toward the same office (or downtown) on the same day
 * gives the same rows until a lease starts or ends anywhere (`noteLease`).
 */
const answers = new Map<string, { leases: number; out: { buildings: HomeListing[]; total: number } }>()
let leases = 0

/** Each building's free units (not lived in, not rented), kept until one of its leases changes. */
const freeUnits = new Map<string, UnitInfo[]>()
function freeIn(w: World, id: string, list: UnitInfo[]): UnitInfo[] {
  let free = freeUnits.get(id)
  if (!free) freeUnits.set(id, (free = list.filter((u) => !u.npc && !w.units.get(u.id)?.tenant)))
  return free
}

/**
 * Unfiltered light rows (numbers only) per kind and commute target for a day: a plain search ranks
 * these instead of working every building out again. A lease change drops that building's row.
 */
const lightTables = new Map<string, { day: number; rows: Map<string, HomeListing> }>()

/** A unit was rented or vacated: cached listings, and that building's free units and rows, are stale. */
export function noteLease(unitId?: string): void {
  leases++
  const b = unitId?.split(':')[1]
  if (b) {
    freeUnits.delete(b)
    for (const t of lightTables.values()) t.rows.delete(b)
  } else {
    freeUnits.clear()
    lightTables.clear()
  }
}

/** Works out every building's facts up front (once, at startup) so the first search isn't slow. */
export function warmHousing(): void {
  for (const kind of ['home', 'office'] as const)
    for (const [id, list] of units()[kind]) {
      const b = buildingById(id)
      if (b?.door && b.map === 'sf') staticOf(b, list, kind)
    }
}

export function listHomes(w: World, p: Player, c: Company | null, q: HomesQuery, day: number): { buildings: HomeListing[]; total: number } {
  const office = officeDoor(c)
  const key = JSON.stringify([q, office?.x, office?.y, day])
  const hit = answers.get(key)
  if (hit && hit.leases === leases) return hit.out
  const out = searchHomes(w, p, c, q, day)
  answers.set(key, { leases, out })
  if (answers.size > 60) answers.delete(answers.keys().next().value!)
  return out
}

function searchHomes(w: World, p: Player, c: Company | null, q: HomesQuery, day: number): { buildings: HomeListing[]; total: number } {
  const groups = units()[q.kind]
  const office = officeDoor(c)
  const to = office ? { ...office, office: true } : { ...downtown(), office: false }
  const hood = q.hood?.toLowerCase()
  const out: HomeListing[] = []
  const match = (u: HomeUnit) => (!q.max || u.rent <= q.max) && (q.beds === undefined || u.beds >= q.beds)
  // No price or bed filter: the day's light rows toward this target can be reused.
  const plain = !q.max && q.beds === undefined
  const tableKey = `${q.kind}|${to.x},${to.y}`
  let table = lightTables.get(tableKey)
  if (plain && table?.day !== day) {
    lightTables.set(tableKey, (table = { day, rows: new Map() }))
    // A table is a light row per building (a few MB): keep downtown's and a few offices'.
    if (lightTables.size > 6) lightTables.delete(lightTables.keys().next().value!)
  }
  for (const [id, list] of groups) {
    const b = buildingById(id)
    if (!b?.door || b.map !== 'sf') continue
    if (q.bbox && (b.door.x < q.bbox[0] || b.door.y < q.bbox[1] || b.door.x > q.bbox[2] || b.door.y > q.bbox[3])) continue
    if (hood && !b.district.toLowerCase().includes(hood)) continue
    // Cheap checks first: anything free at all, under the price, with the beds.
    if (!freeIn(w, id, list).some((u) => (!q.max || u.rent <= q.max) && (q.beds === undefined || (q.kind === 'office' ? u.capacity : (BEDROOMS[u.size] ?? 0)) >= q.beds))) continue
    let l = plain ? table!.rows.get(id) : undefined
    if (!l) {
      l = listing(w, p, c, staticOf(b, list, q.kind), q.kind, false, to, day, match, true)
      if (plain) table!.rows.set(id, l)
    }
    if (q.tier && l.tier !== q.tier) continue
    if (q.commute && l.commute.minutes > q.commute) continue
    out.push(l)
  }
  const sort = q.sort ?? 'best'
  out.sort((a, z) => (sort === 'commute' ? a.commute.minutes - z.commute.minutes : sort === 'newest' ? a.listed - z.listed : sort === 'best' ? z.score - a.score : 0) || a.priceMin - z.priceMin)
  const limit = Math.max(1, Math.min(200, q.limit ?? 80))
  // Ranked on numbers; only the rows returned are written out in full (units, pros and cons).
  const byTier = sort === 'price' && !q.tier
  // Shared-house rooms may be pushed down (one row in four), so keep a few spare rows for them.
  const rows = varied(dedupe(out, byTier ? Infinity : limit * 4), limit, byTier, q.kind).map((l) => {
    const b = buildingById(l.id)!
    return listing(w, p, c, staticOf(b, groups.get(l.id)!, q.kind), q.kind, false, to, day, match)
  })
  return { buildings: rows, total: out.length }
}

/**
 * One row per complex: lots of the same building (same name, same neighbourhood) list once, the
 * best first. Stops after `cap` rows (the caller only shows the top).
 */
function dedupe(list: HomeListing[], cap = Infinity): HomeListing[] {
  const seen = new Set<string>()
  const out: HomeListing[] = []
  for (const l of list) {
    if (out.length >= cap) break
    const key = `${l.name.toLowerCase()}|${l.district}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(l)
  }
  return out
}

/**
 * Keeps the list's order but never lets shared-house rooms crowd out apartments (at most one row in
 * four), and, sorted by price with no tier picked, takes the tiers in turn so the named complexes
 * show next to the cheap rooms.
 */
function varied(list: HomeListing[], limit: number, byTier: boolean, kind: 'home' | 'office'): HomeListing[] {
  if (kind === 'office') return list.slice(0, limit)
  const room = (l: HomeListing) => buildingById(l.id)?.kind === 'hacker_house'
  let pool = list
  if (byTier) {
    const tiers = new Map<string, HomeListing[]>()
    for (const l of list) {
      const t = tiers.get(l.tier)
      if (t) t.push(l)
      else tiers.set(l.tier, [l])
    }
    const queues = [...tiers.values()]
    pool = []
    for (let i = 0; pool.length < list.length; i++) for (const q of queues) if (q[i]) pool.push(q[i]!)
  }
  const out: HomeListing[] = []
  const later: HomeListing[] = []
  let rooms = 0
  for (const l of pool) {
    if (out.length >= limit) break
    if (room(l) && rooms + 1 > Math.ceil((out.length + 1) / 4)) {
      later.push(l)
      continue
    }
    if (room(l)) rooms++
    out.push(l)
  }
  return [...out, ...later].slice(0, limit)
}

/** How far "near you" reaches for Move in now, in tiles (about 2.5 km). */
const NEAR_HOME = 320

/**
 * Move in now: the best free home the company can afford (the dearest whose month's deposit leaves
 * two thirds of the cash) near where you are, or near downtown off the map; failing that, the best
 * anywhere; failing that, the cheapest place going. Null only when nothing at all is free.
 */
export function pickHome(w: World, near: { map: string; x: number; y: number } | null, cash: number): UnitInfo | null {
  const at = near ?? { map: 'sf', ...downtown() }
  const budget = Math.max(0, cash) / 3
  let best: UnitInfo | null = null
  let bestNear: UnitInfo | null = null
  let cheapest: UnitInfo | null = null
  for (const [id, list] of units().home) {
    const b = buildingById(id)
    if (!b?.door) continue
    const close = b.map === at.map && Math.hypot(b.door.x - at.x, b.door.y - at.y) <= NEAR_HOME
    for (const u of freeIn(w, id, list)) {
      if (!cheapest || u.rent < cheapest.rent) cheapest = u
      if (u.rent > budget) continue
      if (!best || u.rent > best.rent) best = u
      if (close && (!bestNear || u.rent > bestNear.rent)) bestNear = u
    }
  }
  return bestNear ?? best ?? cheapest
}

/**
 * A free unit for a step of the money game's home or office ladder: in `district`, at `rank` (0 the
 * cheapest .. 1 the dearest) of what's free there; anywhere when that neighbourhood has nothing free.
 */
export function ladderUnit(w: World, kind: 'home' | 'office', district: string, rank: number): UnitInfo | null {
  const pick = (here: boolean) => {
    const free: UnitInfo[] = []
    for (const [id, list] of units()[kind]) {
      const b = buildingById(id)
      if (!b?.door || b.map !== 'sf' || (here && districtIdByName(b.district) !== district)) continue
      free.push(...freeIn(w, id, list))
    }
    if (!free.length) return null
    free.sort((x, y) => x.rent - y.rent)
    return free[Math.min(free.length - 1, Math.round(rank * (free.length - 1)))]!
  }
  return pick(true) ?? pick(false)
}

/** One building with every unit, taken ones too. */
export function homeDetail(w: World, p: Player, c: Company | null, id: string, day: number): HomeListing | null {
  const b = buildingById(id)
  if (!b?.door) return null
  const idx = units()
  const kind = idx.home.has(id) ? 'home' : idx.office.has(id) ? 'office' : null
  if (!kind) return null
  const office = officeDoor(c)
  const to = office ? { ...office, office: true } : { ...downtown(), office: false }
  return listing(w, p, c, staticOf(b, idx[kind].get(id)!, kind), kind, true, to, day)
}
