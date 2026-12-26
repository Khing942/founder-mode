// Austin's buildings as they really stand: every OpenStreetMap footprint (footprints.ts) on its
// real lot, at its real angle, cut back to the sidewalk wherever the game's street is a little wider
// than the real one, so every building meets its street flush and the only gaps are real ones.
// Businesses come only from real OpenStreetMap places, each in the building that holds it; a
// building with none is a home, an office or a plain building, named by its real address. Land with
// nothing built on it in reality stays empty.

import { hash, hash01 } from '../../engine/math'
import { Cell } from '../../engine/types'
import { ALONE, type Building, type BuildingSource, C_BUILT, C_FREE, C_KEEP, C_PARK, C_PATH, C_ROAD, C_WALK, C_YARD, type FixedPlace, HEIGHT, industryOf, LUXURY, MAX_FLOORS, shortStreet, type SourceCtx, tenantBuilding } from './city'
import { type Footprints, footprints } from './footprints'
import { shopHours } from './main-streets' // lm:
import type { District, OsmPoi } from './geo'
import type { FootCat } from './mapdata/schema'
import { FOOT_CATS } from './mapdata/schema'
import { BIG_TECH, PLACES, type PlaceKind, placeKind } from './places'
import { GRID, type Seg, type StreetIndex, streetIndex } from './streets'

export const footprintSource: BuildingSource = { id: 'footprints', build }

// ---------------------------------------------------------------- cutting footprints back to the streets

/** Keeps the part of ring `src` where side * (distance from the line through a along u) >= half, into `out` (Sutherland-Hodgman). */
function clipLine(src: number[], out: number[], s: Seg, side: number): void {
  out.length = 0
  const n = src.length / 2
  const f = (x: number, y: number) => side * ((x - s.ax) * s.uy - (y - s.ay) * s.ux) - s.half
  for (let i = 0; i < n; i++) {
    const ax = src[i * 2]!
    const ay = src[i * 2 + 1]!
    const j = i + 1 === n ? 0 : i + 1
    const bx = src[j * 2]!
    const by = src[j * 2 + 1]!
    const fa = f(ax, ay)
    const fb = f(bx, by)
    if (fa >= 0) out.push(ax, ay)
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb)
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t)
    }
  }
}

let clipA: number[] = []
let clipB: number[] = []

/**
 * Cuts a footprint back to the edge of every street it reaches into, parallel to that street.
 * Returns a scratch array, valid until the next call.
 */
function clipToStreets(src: ArrayLike<number>, index: StreetIndex, stamp: number): number[] {
  let pts = clipA
  pts.length = 0
  for (let i = 0; i < src.length; i++) pts.push(src[i]!)
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]!)
    x1 = Math.max(x1, pts[i]!)
    y0 = Math.min(y0, pts[i + 1]!)
    y1 = Math.max(y1, pts[i + 1]!)
  }
  for (let cy = Math.max(0, Math.floor(y0 / GRID)); cy <= Math.floor(y1 / GRID); cy++)
    for (let cx = Math.max(0, Math.floor(x0 / GRID)); cx <= Math.floor(x1 / GRID); cx++) {
      const list = index.cells.get(cy * index.cols + cx)
      if (!list) continue
      for (const s of list) {
        if (s.seen === stamp || pts.length < 6) continue
        s.seen = stamp
        let tmin = Infinity
        let tmax = -Infinity
        let dmin = Infinity
        let dmax = -Infinity
        let cxs = 0
        let cys = 0
        const n = pts.length / 2
        for (let i = 0; i < pts.length; i += 2) {
          const px = pts[i]! - s.ax
          const py = pts[i + 1]! - s.ay
          const t = px * s.ux + py * s.uy
          const d = px * s.uy - py * s.ux
          tmin = Math.min(tmin, t)
          tmax = Math.max(tmax, t)
          dmin = Math.min(dmin, d)
          dmax = Math.max(dmax, d)
          cxs += pts[i]!
          cys += pts[i + 1]!
        }
        if (dmin >= s.half || dmax <= -s.half) continue
        // Only where the footprint runs alongside this piece of street, not past its end.
        const overlap = Math.min(tmax, s.len) - Math.max(tmin, 0)
        if (overlap < Math.min(0.75, 0.3 * (tmax - tmin))) continue
        const dc = (cxs / n - s.ax) * s.uy - (cys / n - s.ay) * s.ux
        const side = dc > 0 || (dc === 0 && dmax > -dmin) ? 1 : -1
        const out = pts === clipA ? clipB : clipA
        clipLine(pts, out, s, side)
        pts = out
      }
    }
  return pts
}

function ringArea(pts: ArrayLike<number>): number {
  let a = 0
  const n = pts.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) a += pts[j * 2]! * pts[i * 2 + 1]! - pts[i * 2]! * pts[j * 2 + 1]!
  return a / 2
}

function inRing(p: ArrayLike<number>, x: number, y: number): boolean {
  let c = false
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const yi = p[i + 1]!
    const yj = p[j + 1]!
    if (yi > y !== yj > y && x < p[i]! + ((y - yi) / (yj - yi)) * (p[j]! - p[i]!)) c = !c
  }
  return c
}

// ---------------------------------------------------------------- what a building is

/** Metres when OpenStreetMap has no height: by kind and neighbourhood. */
function defaultHeight(cat: FootCat, d: District | undefined): number {
  const c = d?.character ?? 'residential'
  switch (cat) {
    case 'house':
      return 8.5
    case 'residential':
      return Math.max(9, ((d?.floors[0] ?? 2) + (d?.floors[1] ?? 4)) * 1.7)
    case 'commercial':
      return c === 'downtown' ? 18 : 7.5
    case 'office':
      return c === 'downtown' ? 30 : 14
    case 'industrial':
    case 'transport':
      return 8
    case 'garage':
      return 3.5
    case 'civic':
    case 'school':
      return 11
    case 'church':
      return 13
    case 'hospital':
    case 'hotel':
      return 18
    case 'construction':
      return 2.5
    case 'roof':
      return 4.5
    case 'shed':
      return 3
    default:
      return c === 'downtown' ? 24 : c === 'soma' || c === 'campus' ? 12 : c === 'industrial' || c === 'port' ? 7 : c === 'mixed' ? 10 : 8.5
  }
}

/**
 * A home's height, lifted where OpenStreetMap's is implausibly low for its neighbourhood (many
 * measured heights are to the eaves, so a Sunset house over its garage came out a storey short):
 * at least its neighbourhood's usual storeys, a garage or raised entry under them and a parapet.
 * Sheds and small backyard buildings keep theirs.
 */
function plausibleHeight(cat: FootCat, d: District | undefined, hm: number, area: number, fi: number): number {
  if (cat !== 'house' && cat !== 'residential' && cat !== 'yes') return hm
  const c = d?.character
  if (c !== 'residential' && c !== 'mixed') return hm
  // A home's footprint: from a narrow row house (about 1.2 tiles) to a big apartment block.
  if (area < 1.1 || area > 14) return hm
  const raised = d?.styles?.some((s) => s === 'victorian' || s === 'edwardian') ?? false
  const usual = (d?.floors[0] ?? 2) * 3.2 + (raised ? 3.4 : 2.2)
  if (hm >= usual * 0.85) return hm
  return usual * (0.96 + (hash(fi, 71) % 13) / 100)
}

/** Outbuildings, canopies and building sites: no way in, nobody inside. */
const BARE = new Set<FootCat>(['garage', 'shed', 'roof', 'construction', 'transport'])

/** The kind of a building with no real business in it, from what OpenStreetMap calls it and where it is. */
function plainKind(cat: FootCat, d: District | undefined, area: number, floors: number, name: string, h: number, park: boolean): string {
  const c = d?.character ?? 'residential'
  if (BARE.has(cat)) return 'annex'
  switch (cat) {
    case 'house':
      return area > 4 || floors >= 4 ? 'apartments' : 'house'
    case 'residential':
      return area < 2.2 && floors <= 3 ? 'house' : 'apartments'
    case 'commercial':
    case 'office':
      return 'office'
    case 'industrial':
      return c === 'port' ? 'shipping' : 'factory'
    case 'civic':
      return 'government'
    case 'school':
      return /universit|college|ucsf|campus/i.test(name) ? 'university' : 'school'
    case 'church':
      return 'church'
    case 'hospital':
      return area > 12 ? 'hospital' : 'clinic'
    case 'hotel':
      return d?.housing === 'sketchy' ? 'apartments' : 'hotel'
  }
  // OpenStreetMap only says "a building": guess from the neighbourhood and its size (in a park: its restroom, clubhouse or shed).
  if (c === 'park' || park) return 'annex'
  if (c === 'port') return 'shipping'
  if (c === 'downtown') return floors >= 4 || area > 6 ? 'office' : 'office'
  if (c === 'industrial') return area > 6 ? 'factory' : area < 2.5 ? 'house' : 'apartments'
  if (c === 'soma' || c === 'campus') {
    if (area < 2) return 'house'
    const r = hash01(Math.round(area * 10), floors, Math.round(h))
    return floors >= 6 ? (r < 0.45 ? 'apartments' : 'office') : r < 0.3 ? 'startup_loft' : r < 0.65 ? 'office' : 'apartments'
  }
  if (area > 5 || floors >= 4) return 'apartments'
  return area < 2.6 && floors <= 3 ? 'house' : 'apartments'
}

// ---------------------------------------------------------------- the source

/** Shared empty lists (a building with nothing to sell holds no array of its own). */
const NONE: readonly never[] = []
const KNOCK: readonly string[] = ['knock']

/** A growable typed array. */
class Pool<T extends Float32Array | Int32Array> {
  n = 0
  constructor(public a: T) {}
  push(v: number): void {
    if (this.n === this.a.length) {
      const next = new (this.a.constructor as { new (n: number): T })(this.a.length * 2)
      next.set(this.a)
      this.a = next
    }
    this.a[this.n++] = v
  }
}

/** Collects the tiles whose centres are inside a ring (scanlines), into `out`; calls `ok` to filter. */
function scanTiles(pts: readonly number[], W: number, H: number, ok: (k: number) => void): void {
  const n = pts.length / 2
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < n; i++) ((minY = Math.min(minY, pts[i * 2 + 1]!)), (maxY = Math.max(maxY, pts[i * 2 + 1]!)))
  const xs = scanXs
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
      for (let x = Math.max(0, Math.ceil(xs[k]! - 0.5)); x <= Math.min(W - 1, Math.floor(xs[k + 1]! - 0.5)); x++) ok(y * W + x)
  }
}
const scanXs: number[] = []

/** Sample lines across each tile row when measuring how much of a tile an outline covers. */
const LINES = 4
let rowCover = new Float32Array(256)

/** Calls `add` with every tile an outline covers and the share of it covered (0..1; courtyards in `rings` are left out). */
function coverTiles(rings: readonly ArrayLike<number>[], W: number, H: number, add: (k: number, share: number) => void): void {
  const out = rings[0]!
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < out.length; i += 2) ((minX = Math.min(minX, out[i]!)), (maxX = Math.max(maxX, out[i]!)), (minY = Math.min(minY, out[i + 1]!)), (maxY = Math.max(maxY, out[i + 1]!)))
  const x0 = Math.max(0, Math.floor(minX))
  const x1 = Math.min(W - 1, Math.floor(maxX))
  if (x1 < x0) return
  const n = x1 - x0 + 1
  if (rowCover.length < n) rowCover = new Float32Array(n * 2)
  const xs = scanXs
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(H - 1, Math.floor(maxY)); y++) {
    rowCover.fill(0, 0, n)
    for (let s = 0; s < LINES; s++) {
      const py = y + (s + 0.5) / LINES
      xs.length = 0
      for (const r of rings) {
        const m = r.length / 2
        for (let i = 0, j = m - 1; i < m; j = i++) {
          const yi = r[i * 2 + 1]!
          const yj = r[j * 2 + 1]!
          if (yi > py !== yj > py) xs.push(r[i * 2]! + ((py - yi) / (yj - yi)) * (r[j * 2]! - r[i * 2]!))
        }
      }
      // A few crossings: insertion sort.
      for (let i = 1; i < xs.length; i++) {
        const v = xs[i]!
        let j = i - 1
        for (; j >= 0 && xs[j]! > v; j--) xs[j + 1] = xs[j]!
        xs[j + 1] = v
      }
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const a = Math.max(xs[k]!, x0)
        const b = Math.min(xs[k + 1]!, x1 + 1)
        for (let x = Math.floor(a); x < b; x++) rowCover[x - x0]! += (Math.min(b, x + 1) - Math.max(a, x)) / LINES
      }
    }
    for (let i = 0; i < n; i++) if (rowCover[i]! > 0) add(y * W + x0 + i, rowCover[i]!)
  }
}

function build(ctx: SourceCtx): Building[] {
  const { W, H, cls, cells, owner, ground, buildings, districtAt, spec } = ctx
  const fp = footprints()
  const index = streetIndex(ground.def.roads, W, H)
  const prefix = spec.prefix

  // Biggest first, so a footprint drawn twice in OpenStreetMap (or a part inside a whole) yields.
  const areaOf = new Float32Array(fp.n)
  for (let i = 0; i < fp.n; i++) areaOf[i] = ringArea(fp.xy.subarray(fp.off[i]! * 2, fp.off[i + 1]! * 2))
  const order = new Int32Array(fp.n)
  for (let i = 0; i < fp.n; i++) order[i] = i
  order.sort((a, b) => areaOf[b]! - areaOf[a]! || a - b)

  // Every footprint that stands: its outline (cut back to the streets) and tiles, in shared pools.
  const taken = new Uint8Array(W * H)
  const polys = new Pool(new Float32Array(fp.xy.length + 4096))
  const tiles = new Pool(new Int32Array(1 << 20))
  const sFoot: number[] = []
  const sPoly: number[] = []
  const sTile: number[] = []
  const sArea: number[] = []
  const sCx: number[] = []
  const sCy: number[] = []
  let inside = 0
  let built = 0
  let onLandmark = 0
  let holes: Float32Array[] | undefined
  const visit = (k: number) => {
    const x = k % W
    const y = (k - x) / W
    if (holes?.some((h) => inRing(h, x + 0.5, y + 0.5))) return
    inside++
    const c = cls[k]!
    if (c === C_BUILT || taken[k]) {
      built++
      // Built before any footprint: a landmark (or a station entrance).
      if (!taken[k]) onLandmark++
    } else if (c === C_FREE || c === C_PARK || c === C_YARD) tiles.push(k)
  }
  /** Whether any tile the outline's box touches belongs to a landmark (for slivers with no tile of their own). */
  const touchesLandmark = (poly: readonly number[]) => {
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (let k = 0; k < poly.length; k += 2) ((x0 = Math.min(x0, poly[k]!)), (x1 = Math.max(x1, poly[k]!)), (y0 = Math.min(y0, poly[k + 1]!)), (y1 = Math.max(y1, poly[k + 1]!)))
    for (let y = Math.floor(y0); y <= Math.floor(y1); y++)
      for (let x = Math.floor(x0); x <= Math.floor(x1); x++) if (cls[y * W + x] === C_BUILT && !taken[y * W + x]) return true
    return false
  }
  for (let oi = 0; oi < order.length; oi++) {
    const i = order[oi]!
    const raw = fp.xy.subarray(fp.off[i]! * 2, fp.off[i + 1]! * 2)
    let x0 = Infinity
    let y0 = Infinity
    for (let k = 0; k < raw.length; k += 2) ((x0 = Math.min(x0, raw[k]!)), (y0 = Math.min(y0, raw[k + 1]!)))
    if (x0 < 1 || y0 < 1 || x0 >= W - 1 || y0 >= H - 1) continue
    const poly = clipToStreets(raw, index, oi)
    if (poly.length < 6) continue
    const area = ringArea(poly)
    if (area < 0.3) continue
    holes = fp.holes.get(i)
    const t0 = tiles.n
    inside = 0
    built = 0
    onLandmark = 0
    scanTiles(poly, W, H, visit)
    // Mostly inside a bigger footprint, or partly inside a landmark: that one stands for it.
    if ((inside && (built / inside > 0.45 || onLandmark / inside > 0.15)) || (!inside && touchesLandmark(poly))) {
      tiles.n = t0
      continue
    }
    let cx = 0
    let cy = 0
    for (let k = 0; k < poly.length; k += 2) ((cx += poly[k]!), (cy += poly[k + 1]!))
    cx /= poly.length / 2
    cy /= poly.length / 2
    const ci = Math.floor(cy) * W + Math.floor(cx)
    if (tiles.n === t0 && (cls[ci] === C_BUILT || taken[ci])) continue
    for (let k = t0; k < tiles.n; k++) taken[tiles.a[k]!] = 1
    sFoot.push(i)
    sPoly.push(polys.n, poly.length)
    for (const v of poly) polys.push(v)
    sTile.push(t0, tiles.n - t0)
    sArea.push(area)
    sCx.push(cx)
    sCy.push(cy)
  }

  // Keep only what the outlines use (the buildings' views share this one buffer).
  polys.a = polys.a.slice(0, polys.n)
  // Each footprint becomes a building: positional ids from its first tile, so they never collide.
  const usedIds = new Set(buildings.map((b) => b.id))
  const made: Building[] = []
  const spotTiles: Int32Array[] = []
  /** Each one's index in `buildings` plus one (its mark in `owner`). */
  const slot: number[] = []
  const inPark = new Set<Building>()
  for (let si = 0; si < sFoot.length; si++) {
    const fi = sFoot[si]!
    const t = tiles.a.subarray(sTile[si * 2]!, sTile[si * 2]! + sTile[si * 2 + 1]!)
    t.sort()
    const poly = polys.a.subarray(sPoly[si * 2]!, sPoly[si * 2]! + sPoly[si * 2 + 1]!)
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    if (t.length)
      for (const k of t) {
        const x = k % W
        const y = (k - x) / W
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
    else
      for (let k = 0; k < poly.length; k += 2) {
        x0 = Math.min(x0, Math.floor(poly[k]!))
        x1 = Math.max(x1, Math.floor(poly[k]!))
        y0 = Math.min(y0, Math.floor(poly[k + 1]!))
        y1 = Math.max(y1, Math.floor(poly[k + 1]!))
      }
    const first = t[0]
    let id = first !== undefined ? `${prefix}${first % W}_${Math.floor(first / W)}` : `${prefix}f${Math.round(sCx[si]! * 4)}_${Math.round(sCy[si]! * 4)}`
    while (usedIds.has(id)) id += '_'
    usedIds.add(id)
    const district = districtAt(sCx[si]!, sCy[si]!)
    const cat = FOOT_CATS[fp.cat[fi]!]!
    const lv = fp.lv[fi]!
    const hm = plausibleHeight(cat, district, fp.h[fi]! || (lv ? lv * 3.4 + 1.2 : defaultHeight(cat, district)), sArea[si]!, fi)
    const floors = Math.max(1, Math.min(120, lv || Math.round(hm / 3.2)))
    const b: Building = {
      id,
      map: spec.id,
      x: x0,
      y: y0,
      w: x1 - x0 + 1,
      d: y1 - y0 + 1,
      door: null,
      kind: 'annex',
      name: '',
      district: district?.name ?? spec.name,
      tier: district?.tier ?? 3,
      floors,
      solid: t.length > 0 && cat !== 'roof',
      interior: null,
      people: NONE,
      sells: NONE,
      tags: NONE,
      poly,
      hm,
      fcat: cat,
    }
    // Standing in a park: a small one there is the park's own building.
    if (t.length && t.length <= 8) {
      let n = 0
      for (const k of t) if (cls[k] === C_PARK) n++
      if (n * 2 > t.length) inPark.add(b)
    }
    const hl = fp.holes.get(fi)
    if (hl) b.holes = hl
    if (fp.num[fi]) b.address = `${fp.num[fi]} ${shortStreet(fp.names[fp.street[fi]!]!)}`
    ctx.take(b, b.solid ? t : NONE)
    slot.push(buildings.length)
    // A canopy claims its tiles without walls, so nothing else is built under it.
    if (!b.solid) for (const k of t) owner[k] = buildings.length
    made.push(b)
    spotTiles.push(t)
  }

  // Doors: on the frontage, the middle of the side that faces the street the building fronts most.
  const streetName = new Map<Building, string>()
  for (let mi = 0; mi < made.length; mi++) {
    const b = made[mi]!
    if (!b.solid || BARE.has(b.fcat!)) continue
    const door = frontDoor(spotTiles[mi]!, owner, W, H, cls, ground.troad)
    if (!door) continue
    b.door = { x: door.x, y: door.y }
    b.face = door.face
    cells[door.y * W + door.x] = Cell.Open
    const road = ground.def.roads[door.road]
    if (road?.name) streetName.set(b, road.name)
    const o = door.face === 'E' ? [1, 0] : door.face === 'W' ? [-1, 0] : door.face === 'N' ? [0, -1] : [0, 1]
    const kx = door.x + o[0]!
    const ky = door.y + o[1]!
    if (cls[ky * W + kx] === C_FREE || cls[ky * W + kx] === C_WALK) cls[ky * W + kx] = C_KEEP
  }

  // Named offices and VC firms move into the real building at their address.
  const at = (x: number, y: number): Building | undefined => {
    if (x < 0 || y < 0 || x >= W || y >= H) return undefined
    const o = owner[Math.floor(y) * W + Math.floor(x)]!
    return o ? buildings[o - 1] : undefined
  }
  const near = (x: number, y: number, radius: number, ok: (b: Building) => boolean): Building | undefined => {
    const hit = at(x, y)
    if (hit && ok(hit)) return hit
    let best: Building | undefined
    let bestD = Infinity
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const b = at(x + dx, y + dy)
        if (!b || !ok(b)) continue
        const d = dx * dx + dy * dy
        if (d < bestD) ((bestD = d), (best = b))
      }
    return best
  }
  const real = (b: Building) => !!b.poly && !!b.door
  const fixedIn = new Set<Building>()
  for (const f of ctx.fixed) {
    const b = near(f.at[0], f.at[1], 8, (c) => real(c) && !fixedIn.has(c))
    if (!b) continue
    fixedIn.add(b)
    usedIds.delete(b.id)
    applyFixed(b, f)
  }

  // Real businesses, each in the building that holds it (or the nearest with a door).
  const primary = new Map<Building, OsmPoi>()
  const extra = new Map<Building, OsmPoi[]>()
  const capacity = (b: Building) => Math.max(1, Math.min(24, Math.floor((b.w * b.d) / 4)))
  const claimed = new Set([...ctx.claimed, ...ctx.fixed.filter((f) => !f.local).map((f) => f.company ?? f.name)])
  // lm: a founder or main-street spot claims only its own place, not every branch of the chain
  const local = new Map<string, [number, number][]>()
  for (const f of ctx.fixed) if (f.local) local.set(f.name, [...(local.get(f.name) ?? []), f.at])
  const mine = (p: OsmPoi) => !!local.get(p.name)?.some(([x, y]) => Math.hypot(x - p.x, y - p.y) < 6)
  for (const p of spec.pois ?? []) {
    if (p.kind === 'bike_dock' || p.kind === 'accelerator' || p.kind === 'city_hall' || claimed.has(p.name) || mine(p)) continue
    let b = near(p.x, p.y, 3, (c) => real(c) && (!fixedIn.has(c) || (extra.get(c)?.length ?? 0) + 1 < capacity(c)))
    if (!b) continue
    // lm: a storefront that already has its shop: the one beside it, if it has none, takes this one (rather than losing it)
    if ((primary.has(b) || fixedIn.has(b)) && capacity(b) <= 2) b = near(p.x, p.y, 2, (c) => real(c) && !fixedIn.has(c) && !primary.has(c) && capacity(c) <= 2) ?? b
    const first = primary.get(b)
    if (!first && !fixedIn.has(b)) {
      primary.set(b, p)
      continue
    }
    const list = extra.get(b) ?? []
    if (list.length + 1 >= capacity(b) || (first && (ALONE.has(first.kind) || ALONE.has(p.kind)))) continue
    list.push(p)
    extra.set(b, list)
  }

  // What each one is.
  for (let mi = 0; mi < made.length; mi++) {
    const b = made[mi]!
    if (fixedIn.has(b)) continue
    settle(b, sFoot[mi]!, sArea[mi]!, primary.get(b), districtAt(sCx[mi]!, sCy[mi]!), streetName.get(b), fp, inPark.has(b))
    // Outbuildings in a park and the like have no way in after all.
    if (b.kind === 'annex' && b.door) {
      cells[b.door.y * W + b.door.x] = Cell.Solid
      b.door = null
    }
  }
  // Named homes and towers keep their name's id (n_the_landing), as the rest of the game expects.
  for (const b of made) {
    if (fixedIn.has(b) || !b.name || b.name === b.address || !(b.kind === 'apartments' || (b.kind === 'office' && b.floors >= 6))) continue
    const id = `n_${b.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`
    if (usedIds.has(id)) continue
    usedIds.add(id)
    b.id = id
  }
  // Walls by area, not only by tile centre: a tile mostly under buildings is solid too, given to the
  // one covering most of it, so nobody walks into a house or between row houses whose outlines
  // straddle tile edges (a narrow one may hold no tile centre at all). Doors, what businesses are and
  // the ids are settled above from the centres alone, so they stay where they were.
  const cover = new Uint8Array(W * H)
  const coverTop = new Uint8Array(W * H)
  const coverBy = new Int32Array(W * H)
  for (let mi = 0; mi < made.length; mi++) {
    const b = made[mi]!
    if (b.fcat === 'roof') continue
    coverTiles(b.holes ? [b.poly!, ...b.holes] : [b.poly!], W, H, (k, share) => {
      const c = cls[k]
      if (taken[k] || (c !== C_FREE && c !== C_PARK && c !== C_YARD)) return
      const q = Math.round(share * 255)
      cover[k] = Math.min(255, cover[k]! + q)
      if (q > coverTop[k]!) ((coverTop[k] = q), (coverBy[k] = mi + 1))
    })
  }
  const more = new Map<number, number[]>()
  for (let k = 0; k < W * H; k++) {
    if (cover[k]! < 128) continue
    const mi = coverBy[k]! - 1
    const list = more.get(mi)
    if (list) list.push(k)
    else more.set(mi, [k])
  }
  for (const [mi, list] of more) {
    const b = made[mi]!
    for (const k of list) {
      owner[k] = slot[mi]!
      cls[k] = C_BUILT
      cells[k] = Cell.Solid
    }
    b.solid = true
    const all = new Int32Array(spotTiles[mi]!.length + list.length)
    all.set(spotTiles[mi]!)
    all.set(list, spotTiles[mi]!.length)
    spotTiles[mi] = all.sort()
  }

  // Then the businesses inside others, and the ways in besides the front door.
  const tenants: Building[] = []
  const doors = new Set<number>()
  for (const b of made) if (b.door) doors.add(b.door.y * W + b.door.x)
  for (let mi = 0; mi < made.length; mi++) {
    const b = made[mi]!
    const list = extra.get(b)
    if (list?.length && b.door) {
      b.tenants = []
      list.forEach((p, k) => {
        const t = tenantBuilding(b, p, k)
        b.tenants!.push(t.id)
        tenants.push(t)
      })
    }
    waysIn(b, spotTiles[mi]!, owner, W, H, cls, doors)
  }
  return tenants
}

const SIDES = [[0, 1, 'S'], [1, 0, 'E'], [-1, 0, 'W'], [0, -1, 'N']] as const

/** The door: a footprint tile beside the sidewalk, in the middle of the frontage on the street it faces most. */
function frontDoor(tiles: ArrayLike<number>, owner: Int32Array, W: number, H: number, cls: Uint8Array, troad: Int32Array): { x: number; y: number; face: 'S' | 'N' | 'E' | 'W'; road: number } | null {
  if (!tiles.length) return null
  const me = owner[tiles[0]!]!
  // Candidates in scratch arrays: tile, side (index into SIDES), road, weight.
  let n = 0
  for (let ti = 0; ti < tiles.length; ti++) {
    const k = tiles[ti]!
    const x = k % W
    const y = (k - x) / W
    for (let si = 0; si < 4; si++) {
      const nx = x + SIDES[si]![0]
      const ny = y + SIDES[si]![1]
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
      const j = ny * W + nx
      if (owner[j] === me) continue
      const c = cls[j]
      if (c !== C_WALK && c !== C_ROAD && c !== C_KEEP && c !== C_PATH) continue
      if (n === candTile.length) break
      candTile[n] = k
      candSide[n] = si
      candRoad[n] = troad[j]!
      candWeight[n] = (c === C_WALK || c === C_KEEP ? 2 : 1) + (si === 0 ? 0.5 : 0)
      n++
    }
  }
  if (!n) return null
  // The street with the longest frontage (sidewalks count double), then its side, then its middle tile.
  let road = candRoad[0]!
  let best = -1
  for (let a = 0; a < n; a++) {
    let v = 0
    for (let b = 0; b < n; b++) if (candRoad[b] === candRoad[a]) v += candWeight[b]!
    if (v > best) ((best = v), (road = candRoad[a]!))
  }
  const per = [0, 0, 0, 0]
  for (let a = 0; a < n; a++) if (candRoad[a] === road) per[candSide[a]!]!++
  let side = 0
  for (let si = 1; si < 4; si++) if (per[si]! > per[side]!) side = si
  let m = 0
  for (let a = 0; a < n; a++) if (candRoad[a] === road && candSide[a] === side) candTile[m++] = candTile[a]!
  const row = candTile.subarray(0, m).sort()
  // Rows are sorted by tile index: along x for a north or south side, along y for east or west.
  const k = row[Math.floor((m - 1) / 2)]!
  const x = k % W
  return { x, y: (k - x) / W, face: SIDES[side]![2], road }
}
const candTile = new Int32Array(4096)
const candSide = new Uint8Array(4096)
const candRoad = new Int32Array(4096)
const candWeight = new Float32Array(4096)

/**
 * A back door onto the yard or alley behind, and a side window, from the tiles around the footprint,
 * both away from the front door: the back door is the open tile behind farthest from it, the window
 * the side-wall tile farthest from it, two tiles or more (or, for a row house with no gap at the
 * sides, a spot on the back wall apart from the back door). Never on another building's door.
 */
function waysIn(b: Building, tiles: ArrayLike<number>, owner: Int32Array, W: number, H: number, cls: Uint8Array, doors: Set<number>): void {
  if (!b.door || !b.solid || !tiles.length) return
  const me = owner[tiles[0]!]!
  const open = (k: number) => {
    const c = cls[k]
    return c === C_FREE || c === C_PARK || c === C_WALK || c === C_PATH || c === C_KEEP || c === C_YARD
  }
  const f = b.face ?? 'S'
  const [fx, fy] = f === 'S' ? [0, 1] : f === 'N' ? [0, -1] : f === 'E' ? [1, 0] : [-1, 0]
  let back: { x: number; y: number; s: number } | undefined
  let side: { x: number; y: number; s: number } | undefined
  const rear: { x: number; y: number }[] = []
  for (let ti = 0; ti < tiles.length; ti++) {
    const k = tiles[ti]!
    const x = k % W
    const y = (k - x) / W
    for (const [dx, dy] of SIDES) {
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
      const j = ny * W + nx
      if (owner[j] === me || !open(j) || doors.has(j) || (dx === fx && dy === fy)) continue
      const dist = Math.abs(nx - b.door.x) + Math.abs(ny - b.door.y)
      if (dx === -fx && dy === -fy) {
        rear.push({ x: nx, y: ny })
        if (!back || dist > back.s) back = { x: nx, y: ny, s: dist }
      } else if (dist >= 2 && (!side || dist > side.s)) side = { x: nx, y: ny, s: dist }
    }
  }
  if (back) b.backDoor = { x: back.x, y: back.y }
  if (side) b.window = { x: side.x, y: side.y }
  else if (back) {
    // A back window, two tiles or more from the back door.
    let best: { x: number; y: number } | undefined
    let far = 1
    for (const r of rear) {
      const d = Math.abs(r.x - back.x) + Math.abs(r.y - back.y)
      if (d > far && Math.abs(r.x - b.door.x) + Math.abs(r.y - b.door.y) >= 2) ((far = d), (best = r))
    }
    if (best) b.window = best
  }
}

/** A fixed place (a named office, a VC firm) in the real building at its address. */
function applyFixed(b: Building, f: FixedPlace): void {
  const pk = PLACES.find((p) => p.id === f.kind)
  const company = f.company ? (BIG_TECH.find((c) => c.name === f.company) ?? { name: f.company, industry: f.industry ?? 'saas', blurb: undefined }) : undefined
  b.id = f.id
  b.kind = f.kind
  b.name = f.name
  b.interior = f.interior ?? pk?.interior ?? (f.kind === 'office' ? 'office_lobby' : null)
  b.people = f.people ?? pk?.people ?? [['employee', 3]]
  b.sells = f.sells ?? pk?.sells ?? []
  b.tags = f.tags ?? pk?.tags ?? (f.kind === 'office' ? ['tenants', 'lease_office'] : [])
  b.floors = Math.max(b.floors, Math.min(f.floors ?? 1, b.floors + 2))
  if (f.address) b.address = f.address
  if (f.hours) b.hours = f.hours // lm: founder spots' real hours
  if (company) b.company = { name: company.name, industry: company.industry, blurb: company.blurb }
}

/** A building's kind, name and storeys: its real business if it has one, else what it is. */
function settle(b: Building, fi: number, area: number, poi: OsmPoi | undefined, d: District | undefined, street: string | undefined, fp: Footprints, park: boolean): void {
  const osmName = fp.name[fi]! >= 0 ? fp.names[fp.name[fi]!]! : ''
  const cat = b.fcat!
  const lux = !!osmName && LUXURY.some((n) => osmName.startsWith(n))
  let kind: PlaceKind
  let name = ''
  let housing: Building['housing'] = d?.housing
  let company: Building['company']
  if (osmName && (lux || ((cat === 'residential' || cat === 'house') && b.floors >= 3))) {
    kind = placeKind('apartments')
    name = osmName
    housing = lux ? 'luxury' : (d?.housing ?? 'standard')
    b.floors = Math.max(b.floors, HEIGHT[osmName] ?? 0)
  } else if (poi) {
    kind = placeKind(poi.kind === 'hotel' && d?.housing === 'sketchy' ? 'apartments' : poi.kind)
    name = poi.name
    if (kind.id === 'apartments') housing = 'sketchy'
    if (poi.kind === 'office') company = { name: poi.name, industry: industryOf(poi.name, d), blurb: undefined }
  } else {
    const k = plainKind(cat, d, area, b.floors, osmName, b.hm ?? 0, park)
    kind = placeKind(k)
    // No real name: an address (or its street) names it, never an invented one.
    if (!b.address && street) b.address = shortStreet(street)
    name = osmName || (kind.id === 'house' || kind.id === 'annex' ? '' : (b.address ?? ''))
    if (kind.id === 'annex' && cat === 'construction') name = 'Construction site'
  }
  if (MAX_FLOORS[kind.id]) b.floors = Math.min(b.floors, Math.max(MAX_FLOORS[kind.id]!, Math.round((b.hm ?? 0) / 3.4)))
  b.kind = kind.id
  b.name = name
  b.interior = kind.id === 'annex' ? null : kind.interior
  b.people = kind.people
  b.sells = kind.sells ?? NONE
  b.tags = kind.tags ?? (kind.id === 'house' ? KNOCK : NONE)
  b.hours = (poi && shopHours(poi.name, poi.x, poi.y)) || kind.hours // lm: real hours on the main streets
  if (company) b.company = company
  if (kind.id === 'apartments' || kind.id === 'hacker_house') b.housing = housing ?? 'standard'
}
