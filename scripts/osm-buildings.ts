// Turns OpenStreetMap building footprints of San Francisco (Overpass JSON, `out geom` of
// way[building] and relation[building], fetched in tiles) into src/worlds/sf/mapdata/footprints.ts:
// every building's outline, height, levels, roof shape, kind, name and street address, quantised to
// a metre in the game's projection and delta-encoded (mapdata/codec.ts). The input files are data
// only; nothing in them is run.
//
//   bun scripts/osm-buildings.ts <dir>   (dir holds b_<row>_<col>.json tiles)
//
// The stream, per building (decoded by src/worlds/sf/footprints.ts):
//   head    uint: bit 0 parallelogram (three corners stored, the fourth implied), bit 1 address,
//           bits 2-4 FOOT_CATS index 0-6, or 7: an extended head follows
//   ext     uint (if 7): bits 0-3 FOOT_CATS index, bits 4-6 ROOF_SHAPES index, bit 7 name, bit 8 courtyards
//   height  uint: metres * 2, plus 1 when levels follow;  levels  uint (if flagged)
//   outline points (each a delta from the stream's last point), clockwise on screen
//   courtyards  uint count, then each as points (if ext bit 8)
//   name    uint index into FOOT_NAMES (if ext bit 7)
//   address uint street: its place in a move-to-front list of the last 48 streets, or the list's length and then
//           its FOOT_NAMES index for a new one; int house number, a delta from the last on that street
// OSM data is © OpenStreetMap contributors, available under the Open Database License.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Writer } from '../src/worlds/sf/mapdata/codec'
import { LAT0, LAT1, ll, LON0, LON1, Q } from '../src/worlds/sf/mapdata/projection'
import { FOOT_CATS, type FootCat, ROOF_SHAPES, type RoofShape } from '../src/worlds/sf/mapdata/schema'

const dir = process.argv[2]
if (!dir) {
  console.error('usage: bun scripts/osm-buildings.ts <dir with b_*.json>')
  process.exit(1)
}
const OUT = join(import.meta.dir, '../src/worlds/sf/mapdata/footprints.ts')

type Tags = Record<string, string>
interface LatLon {
  lat: number
  lon: number
}
interface El {
  type: 'way' | 'relation'
  id: number
  geometry?: LatLon[]
  members?: { type: string; role: string; geometry?: LatLon[] }[]
  tags?: Tags
}
type Pt = [number, number]

const q = (p: LatLon): Pt => {
  const [x, y] = ll(p.lat, p.lon)
  return [Math.round(x * Q), Math.round(y * Q)]
}

// ---------------------------------------------------------------- tags

const CAT: Record<string, FootCat> = {
  house: 'house', detached: 'house', semidetached_house: 'house', terrace: 'house', bungalow: 'house', cabin: 'house', farm: 'house',
  residential: 'residential', apartments: 'residential', dormitory: 'residential', condominium: 'residential', flats: 'residential', mixed_use: 'residential',
  commercial: 'commercial', retail: 'commercial', supermarket: 'commercial', kiosk: 'commercial', restaurant: 'commercial', mall: 'commercial',
  office: 'office',
  industrial: 'industrial', warehouse: 'industrial', manufacture: 'industrial', factory: 'industrial', storage_tank: 'industrial', silo: 'industrial', data_center: 'industrial', brewery: 'industrial',
  garage: 'garage', garages: 'garage', parking: 'garage', carport: 'roof',
  civic: 'civic', public: 'civic', government: 'civic', fire_station: 'civic', police: 'civic', museum: 'civic', library: 'civic', stadium: 'civic', sports_centre: 'civic', sports_hall: 'civic', community_centre: 'civic', theatre: 'civic', courthouse: 'civic', prison: 'civic', toilets: 'shed',
  school: 'school', university: 'school', college: 'school', kindergarten: 'school',
  church: 'church', chapel: 'church', cathedral: 'church', mosque: 'church', synagogue: 'church', temple: 'church', religious: 'church', monastery: 'church', shrine: 'church',
  hospital: 'hospital', clinic: 'hospital',
  hotel: 'hotel', motel: 'hotel',
  construction: 'construction',
  roof: 'roof', canopy: 'roof', pavilion: 'roof', bridge: 'roof',
  shed: 'shed', hut: 'shed', greenhouse: 'shed', container: 'shed', service: 'shed', bunker: 'shed', ruins: 'shed', static_caravan: 'shed', boathouse: 'shed', stable: 'shed', barn: 'shed', guardhouse: 'shed', transformer_tower: 'shed', water_tower: 'industrial',
  train_station: 'transport', transportation: 'transport', hangar: 'transport',
}

function catOf(t: Tags): FootCat {
  const b = t.building ?? 'yes'
  if (t.construction || b === 'construction' || t['building:construction']) return 'construction'
  const direct = CAT[b]
  if (direct) return direct
  const use = t['building:use']
  if (use && CAT[use]) return CAT[use]!
  if (t.amenity === 'place_of_worship') return 'church'
  if (t.amenity === 'school' || t.amenity === 'university' || t.amenity === 'college') return 'school'
  if (t.amenity === 'hospital') return 'hospital'
  if (t.tourism === 'hotel') return 'hotel'
  if (t.shop || t.amenity === 'restaurant' || t.amenity === 'cafe') return 'commercial'
  if (t.office) return 'office'
  return 'yes'
}

const ROOF: Record<string, RoofShape> = { flat: 'flat', gabled: 'gabled', hipped: 'hipped', half_hipped: 'hipped', pyramidal: 'pyramidal', dome: 'dome', onion: 'dome', skillion: 'skillion', gambrel: 'other', mansard: 'other', round: 'other', saltbox: 'gabled' }

/** Metres from an OSM length: "12", "12.5 m", "40'", "40 ft", "12'6\"". */
function metres(s: string | undefined): number {
  if (!s) return 0
  const t = s.trim().toLowerCase()
  const ft = t.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in))?$/)
  if (ft) return (Number(ft[1]) + Number(ft[2] ?? 0) / 12) * 0.3048
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(?:m|metres|meters)?$/)
  return m ? Number(m[1]) : 0
}

// ---------------------------------------------------------------- geometry

function signedArea(pts: Pt[]): number {
  let a = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j]![0] * pts[i]![1] - pts[i]![0] * pts[j]![1]
  return a / 2
}

/** Douglas-Peucker on a closed ring (stored units), then drops near-collinear corners and repeats. */
function simplifyRing(ring: Pt[], tol: number): Pt[] {
  let pts = ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1]![0] || p[1] !== ring[i - 1]![1])
  if (pts.length > 1 && pts[0]![0] === pts[pts.length - 1]![0] && pts[0]![1] === pts[pts.length - 1]![1]) pts.pop()
  if (pts.length < 4) return pts
  // Split at the vertex farthest from the first so both halves are open polylines.
  let far = 1
  let fd = -1
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i]![0] - pts[0]![0], pts[i]![1] - pts[0]![1])
    if (d > fd) ((fd = d), (far = i))
  }
  const dp = (line: Pt[]): Pt[] => {
    const keep = new Uint8Array(line.length)
    keep[0] = keep[line.length - 1] = 1
    const stack: [number, number][] = [[0, line.length - 1]]
    while (stack.length) {
      const [a, b] = stack.pop()!
      const [ax, ay] = line[a]!
      const [bx, by] = line[b]!
      const len = Math.hypot(bx - ax, by - ay)
      let best = -1
      let bestD = tol
      for (let i = a + 1; i < b; i++) {
        const [px, py] = line[i]!
        const d = len < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs((bx - ax) * (ay - py) - (by - ay) * (ax - px)) / len
        if (d > bestD) ((bestD = d), (best = i))
      }
      if (best >= 0) {
        keep[best] = 1
        stack.push([a, best], [best, b])
      }
    }
    return line.filter((_, i) => keep[i])
  }
  const a = dp(pts.slice(0, far + 1))
  const b = dp([...pts.slice(far), pts[0]!])
  let out = [...a.slice(0, -1), ...b.slice(0, -1)]
  // Corners that barely turn (left by the split point) go too.
  for (let changed = true; changed && out.length > 3; ) {
    changed = false
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const p = out[(i + out.length - 1) % out.length]!
      const c = out[i]!
      const n = out[(i + 1) % out.length]!
      const len = Math.hypot(n[0] - p[0], n[1] - p[1])
      const d = len < 1e-9 ? 0 : Math.abs((n[0] - p[0]) * (p[1] - c[1]) - (n[1] - p[1]) * (p[0] - c[0])) / len
      if (d <= tol * 0.6 || (c[0] === n[0] && c[1] === n[1])) {
        out.splice(i, 1)
        changed = true
        i--
      }
    }
  }
  return out
}

/** Joins a relation's member ways into closed rings by shared end points. */
function rings(parts: LatLon[][]): LatLon[][] {
  const key = (p: LatLon) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`
  const open = parts.filter((p) => p.length >= 2).map((p) => p.slice())
  const out: LatLon[][] = []
  while (open.length) {
    const r = open.shift()!
    for (let grew = true; grew && key(r[0]!) !== key(r[r.length - 1]!); ) {
      grew = false
      for (let i = 0; i < open.length; i++) {
        const o = open[i]!
        const end = key(r[r.length - 1]!)
        if (key(o[0]!) === end) r.push(...o.slice(1))
        else if (key(o[o.length - 1]!) === end) r.push(...o.slice(0, -1).reverse())
        else continue
        open.splice(i, 1)
        grew = true
        break
      }
    }
    if (key(r[0]!) === key(r[r.length - 1]!) && r.length >= 4) out.push(r)
  }
  return out
}

// ---------------------------------------------------------------- read

interface Foot {
  cat: number
  roof: number
  h: number
  lv: number
  outer: Pt[]
  holes: Pt[][]
  name: string
  num: number
  street: string
  cx: number
  cy: number
}

const seen = new Set<string>()
const feet: Foot[] = []
const stats = { ways: 0, relations: 0, outside: 0, tiny: 0, underground: 0, dup: 0, height: 0, levels: 0, named: 0, addressed: 0, holes: 0, para: 0 }
const files = readdirSync(dir).filter((f) => /^b_\d+_\d+\.json$/.test(f))
if (!files.length) throw new Error(`no b_*.json in ${dir}`)
for (const f of files.sort()) {
  const els = (JSON.parse(readFileSync(join(dir, f), 'utf8')) as { elements: El[] }).elements
  for (const e of els) {
    const k = `${e.type}${e.id}`
    if (seen.has(k)) {
      stats.dup++
      continue
    }
    seen.add(k)
    const t = e.tags ?? {}
    if (!t.building || t.building === 'no') continue
    if (t.location === 'underground' || t['building:levels:underground'] && !t['building:levels'] || Number(t.layer) < 0) {
      stats.underground++
      continue
    }
    let outers: LatLon[][] = []
    let inners: LatLon[][] = []
    if (e.type === 'way' && e.geometry) {
      stats.ways++
      outers = [e.geometry]
    } else if (e.type === 'relation' && e.members) {
      stats.relations++
      outers = rings(e.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => m.geometry!))
      inners = rings(e.members.filter((m) => m.type === 'way' && m.role === 'inner' && m.geometry).map((m) => m.geometry!))
    }
    for (const o of outers) {
      let outer = simplifyRing(o.map(q), 1.0 * (Q / 8))
      if (outer.length < 3) continue
      if (signedArea(outer) < 0) outer.reverse()
      const area = signedArea(outer)
      if (area < 14) {
        stats.tiny++
        continue
      }
      let cx = 0
      let cy = 0
      for (const [x, y] of outer) ((cx += x), (cy += y))
      cx /= outer.length
      cy /= outer.length
      const [lat, lon] = [LAT0 - cy / Q / (111000 / 8), LON0 + cx / Q / (88010 / 8)]
      if (lat < LAT1 - 0.002 || lat > LAT0 + 0.002 || lon < LON0 - 0.002 || lon > LON1 + 0.002) {
        stats.outside++
        continue
      }
      const holes: Pt[][] = []
      for (const i of inners) {
        const h = simplifyRing(i.map(q), 0.55 * (Q / 8))
        if (h.length < 3) continue
        if (signedArea(h) > 0) h.reverse()
        if (-signedArea(h) < 10) continue
        // Only courtyards inside this outer ring.
        const [hx, hy] = h[0]!
        let inside = false
        for (let a = 0, b = outer.length - 1; a < outer.length; b = a++) {
          const [ax, ay] = outer[a]!
          const [bx, by] = outer[b]!
          if (ay > hy !== by > hy && hx < ax + ((hy - ay) / (by - ay)) * (bx - ax)) inside = !inside
        }
        if (inside) holes.push(h)
      }
      const h = metres(t.height) || metres(t['building:height'])
      const lv = Math.round(Number(t['building:levels']) || 0)
      if (h) stats.height++
      if (lv) stats.levels++
      const name = (t.name ?? '').replace(/[|\n\r]/g, '/').trim()
      const num = Number.parseInt(t['addr:housenumber'] ?? '', 10)
      const street = (t['addr:street'] ?? '').replace(/[|\n\r]/g, '/').trim()
      if (name) stats.named++
      if (num > 0 && street) stats.addressed++
      if (holes.length) stats.holes++
      feet.push({
        cat: FOOT_CATS.indexOf(catOf(t)),
        roof: ROOF_SHAPES.indexOf(ROOF[t['roof:shape'] ?? ''] ?? 'flat'),
        h: Math.min(400, Math.round(h)),
        lv: Math.min(120, Math.max(0, lv)),
        outer,
        holes,
        name,
        num: num > 0 && street ? num : 0,
        street: num > 0 && street ? street : '',
        cx,
        cy,
      })
    }
  }
}

// ---------------------------------------------------------------- write

/** Hilbert index of a point on a 2^16 grid (stored units / 16), so neighbours sit together. */
function hilbert(x: number, y: number): number {
  let xi = Math.max(0, Math.min(65535, Math.floor(x / 16)))
  let yi = Math.max(0, Math.min(65535, Math.floor(y / 16)))
  let d = 0
  for (let s = 32768; s > 0; s >>= 1) {
    const rx = (xi & s) > 0 ? 1 : 0
    const ry = (yi & s) > 0 ? 1 : 0
    d += s * s * ((3 * rx) ^ ry)
    if (ry === 0) {
      if (rx === 1) {
        xi = 65535 - xi
        yi = 65535 - yi
      }
      ;[xi, yi] = [yi, xi]
    }
  }
  return d
}
feet.sort((a, b) => hilbert(a.cx, a.cy) - hilbert(b.cx, b.cy))

const names: string[] = []
const nameIdx = new Map<string, number>()
const nameId = (s: string) => {
  let i = nameIdx.get(s)
  if (i === undefined) {
    i = names.push(s) - 1
    nameIdx.set(s, i)
  }
  return i
}
// Most-used strings first, so their indices are short.
const uses = new Map<string, number>()
for (const f of feet) for (const s of [f.name, f.street]) if (s) uses.set(s, (uses.get(s) ?? 0) + 1)
for (const [s] of [...uses].sort((a, b) => b[1] - a[1])) nameId(s)

const w = new Writer()
let lx = 0
let ly = 0
/** Streets remembered for addresses (mirrored by the decoder). */
const MTF = 48
const mtf: string[] = []
const lastNum = new Map<string, number>()
for (const f of feet) {
  // Rotate the outline so it starts nearest the stream's last point (a shorter first delta).
  const n = f.outer.length
  let s0 = 0
  for (let i = 1; i < n; i++) if (Math.abs(f.outer[i]![0] - lx) + Math.abs(f.outer[i]![1] - ly) < Math.abs(f.outer[s0]![0] - lx) + Math.abs(f.outer[s0]![1] - ly)) s0 = i
  const ring = [...f.outer.slice(s0), ...f.outer.slice(0, s0)]
  const para = n === 4 && Math.abs(ring[0]![0] + ring[2]![0] - ring[1]![0] - ring[3]![0]) <= 1 && Math.abs(ring[0]![1] + ring[2]![1] - ring[1]![1] - ring[3]![1]) <= 1
  if (para) stats.para++
  const ext = f.cat > 6 || f.roof || f.name || f.holes.length
  w.uint((para ? 1 : 0) | ((f.num ? 1 : 0) << 1) | ((ext ? 7 : f.cat) << 2))
  if (ext) w.uint(f.cat | (f.roof << 4) | ((f.name ? 1 : 0) << 7) | ((f.holes.length ? 1 : 0) << 8))
  w.uint(f.h * 2 + (f.lv ? 1 : 0))
  if (f.lv) w.uint(f.lv)
  const stored = para ? ring.slice(0, 3) : ring
  w.points(stored)
  if (f.holes.length) {
    w.uint(f.holes.length)
    for (const h of f.holes) w.points(h)
  }
  if (f.name) w.uint(nameId(f.name))
  if (f.num) {
    const k = mtf.indexOf(f.street)
    if (k >= 0) {
      w.uint(k)
      mtf.splice(k, 1)
    } else w.uint(mtf.length).uint(nameId(f.street))
    mtf.unshift(f.street)
    if (mtf.length > MTF) mtf.pop()
    w.int(f.num - (lastNum.get(f.street) ?? 0))
    lastNum.set(f.street, f.num)
  }
  const last = f.holes.length ? f.holes[f.holes.length - 1]! : stored
  ;[lx, ly] = last[last.length - 1]!
}
const data = w.toString()
const out = `// Generated by scripts/osm-buildings.ts from OpenStreetMap data. Do not edit by hand.
// © OpenStreetMap contributors. Available under the Open Database License (ODbL): see README.md here.
/* eslint-disable */
export const FOOT_NAMES = ${JSON.stringify(names.join('|'))}
export const FOOT = ${JSON.stringify(data)}
`
writeFileSync(OUT, out)
console.log(stats)
console.log(`${feet.length} footprints, ${names.length} names, ${(out.length / 1e6).toFixed(2)} MB -> ${OUT}`)
const cats: Record<string, number> = {}
for (const f of feet) cats[FOOT_CATS[f.cat]!] = (cats[FOOT_CATS[f.cat]!] ?? 0) + 1
console.log(cats)
