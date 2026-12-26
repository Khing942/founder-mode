// The landmarks, checked by eye, and their outlines, refreshed from OpenStreetMap.
//
//   bun scripts/landmarks-check.ts [filter] [--out <dir>]
//       Renders every landmark (or those whose id contains `filter`, or one of its comma-separated parts) in its real surroundings at the
//       game's default zoom (0.55) and at 1.0, one PNG each, plus contact.png with all of them, and
//       prints what doesn't fit: footprints on a street, doors that open onto water or a wall.
//   bun scripts/landmarks-check.ts extract <osm dir>
//       Rewrites the outline block in src/worlds/sf/landmarks-data.ts from an Overpass `out geom`
//       dump (landmarks.json and areas.json in <osm dir>; © OpenStreetMap contributors, ODbL).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Pix, rgb } from '../src/engine/art/pix'
import { TILE } from '../src/engine/types'
import { encodePng } from './png'

const args = process.argv.slice(2)

// ---------------------------------------------------------------- extract

/** Outline key -> [file, element] ('w123' or 'r456'). */
const SOURCES: Record<string, [string, string]> = {
  transamerica: ['landmarks', 'w24222973'],
  // From the building footprints (scripts/osm-buildings.ts's tiles, in <osm dir>/buildings/).
  the_landing: ['buildings/b_1_3', 'w1034697188'],
  caltrain_station: ['buildings/b_2_2', 'w28295229'],
  salesforce_tower: ['landmarks', 'w431972186'],
  fremont181: ['landmarks', 'w445566153'],
  transit_center: ['landmarks', 'w542375290'],
  millennium: ['landmarks', 'w72963089'],
  ca555: ['landmarks', 'w288511106'],
  emb1: ['landmarks', 'w32612608'],
  emb2: ['landmarks', 'w32612520'],
  emb3: ['landmarks', 'w32612538'],
  emb4: ['landmarks', 'w616812910'],
  hyatt: ['landmarks', 'w28319370'],
  ferry: ['landmarks', 'w558731934'],
  ferry_b: ['landmarks', 'w421576637'],
  ferry_c: ['landmarks', 'w69707606'],
  ferry_d: ['landmarks', 'w69707607'],
  ferry_e: ['landmarks', 'w23623549'],
  ferry_f: ['landmarks', 'w661723971'],
  ferry_g: ['landmarks', 'w661723973'],
  pier15: ['landmarks', 'w25478444'],
  pier17: ['landmarks', 'w25489458'],
  pier39: ['landmarks', 'w199829618'],
  pier70: ['landmarks', 'w257341252'],
  cruise: ['landmarks', 'w262476981'],
  coit: ['landmarks', 'w28824850'],
  city_hall: ['landmarks', 'r7261820'],
  opera: ['landmarks', 'w32865161'],
  veterans: ['landmarks', 'w32865757'],
  davies: ['landmarks', 'w32865746'],
  bill_graham: ['landmarks', 'w25759141'],
  asian_art: ['landmarks', 'w24588037'],
  market_square: ['landmarks', 'w35111960'],
  frontier: ['landmarks', 'w332516921'],
  hall_of_justice: ['landmarks', 'w103383865'],
  moscone_w: ['landmarks', 'w24306412'],
  moscone_n: ['landmarks', 'w109141774'],
  moscone_s: ['landmarks', 'w109141776'],
  moscone_ball: ['landmarks', 'w288716387'],
  metreon: ['landmarks', 'w24307421'],
  sfmoma: ['landmarks', 'w41692824'],
  ybca: ['landmarks', 'w24563077'],
  ybca_gallery: ['landmarks', 'w24563073'],
  macys: ['landmarks', 'w32863633'],
  hallidie: ['landmarks', 'w151195286'],
  grace: ['landmarks', 'w32946942'],
  fairmont: ['landmarks', 'r16217497'],
  st_mary: ['landmarks', 'r7814696'],
  mission_basilica: ['landmarks', 'w256442760'],
  mission_old: ['landmarks', 'w256442765'],
  castro: ['landmarks', 'w1206216224'],
  chase: ['landmarks', 'w579646390'],
  uber1: ['landmarks', 'w1047709621'],
  uber2: ['landmarks', 'w1047709622'],
  uber3: ['landmarks', 'w1410182008'],
  uber4: ['landmarks', 'w1410183655'],
  palace: ['landmarks', 'w288371295'],
  fort_point: ['landmarks', 'r5504536'],
  de_young: ['landmarks', 'r1652482'],
  cal_academy: ['landmarks', 'w28695389'],
  conservatory: ['landmarks', 'w30675038'],
  tea_garden: ['landmarks', 'w30900516'],
  spreckels_temple: ['landmarks', 'w30896932'],
  legion: ['landmarks', 'r21115818'],
  cliff_house: ['landmarks', 'w168942988'],
  camera_obscura: ['landmarks', 'w168942987'],
  sutro_baths: ['landmarks', 'w32776564'],
  sutro_tower: ['landmarks', 'r3829019'],
  dutch_windmill: ['landmarks', 'w287921407'],
  murphy_windmill: ['landmarks', 'w287927026'],
  ghirardelli: ['landmarks', 'w27104863'],
  bay_bridge: ['landmarks', 'w1011568818'],
  alcatraz: ['areas', 'r20197830'],
  civic_plaza: ['areas', 'w284764947'],
  emb_plaza: ['areas', 'w27146063'],
  union_square: ['areas', 'w25278818'],
  salesforce_park: ['areas', 'r8524888'],
  yb_gardens: ['areas', 'w28842443'],
  south_park: ['areas', 'w24052083'],
  patricias_green: ['areas', 'w28015862'],
  dolores_park: ['areas', 'w23871270'],
  alamo_square: ['areas', 'w745183964'],
  pioneer_park: ['areas', 'w224941774'],
  sue_bierman: ['areas', 'r13790250'],
  rincon_park: ['areas', 'w32862802'],
}

type LL = { lat: number; lon: number }
interface Member {
  type: string
  role: string
  geometry?: LL[]
}
interface El {
  type: string
  id: number
  geometry?: LL[]
  members?: Member[]
  tags?: Record<string, string>
}

const LON0 = -122.5175
const LAT0 = 37.834
const tx = (p: LL) => ((p.lon - LON0) * 88010) / 8
const ty = (p: LL) => ((LAT0 - p.lat) * 111000) / 8

/** Joins member ways into closed rings. */
function rings(ways: LL[][]): LL[][] {
  const out: LL[][] = []
  const left = ways.map((w) => w.slice())
  const same = (a: LL, b: LL) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9
  while (left.length) {
    let ring = left.shift()!
    for (let guard = 0; guard < 400 && !same(ring[0]!, ring[ring.length - 1]!); guard++) {
      const end = ring[ring.length - 1]!
      const i = left.findIndex((w) => same(w[0]!, end) || same(w[w.length - 1]!, end))
      if (i < 0) break
      const w = left.splice(i, 1)[0]!
      ring = ring.concat(same(w[0]!, end) ? w.slice(1) : w.slice(0, -1).reverse())
    }
    out.push(ring)
  }
  return out
}

/** Douglas-Peucker in tile space; a closed ring is split at its farthest point first. */
function simplify(pts: LL[], eps: number): LL[] {
  if (pts.length < 4) return pts
  const first = pts[0]!
  const last = pts[pts.length - 1]!
  if (Math.abs(first.lat - last.lat) < 1e-9 && Math.abs(first.lon - last.lon) < 1e-9) {
    let k = 1
    for (let i = 1; i < pts.length - 1; i++) if (Math.hypot(tx(pts[i]!) - tx(first), ty(pts[i]!) - ty(first)) > Math.hypot(tx(pts[k]!) - tx(first), ty(pts[k]!) - ty(first))) k = i
    return [...simplifyOpen(pts.slice(0, k + 1), eps).slice(0, -1), ...simplifyOpen(pts.slice(k), eps)]
  }
  return simplifyOpen(pts, eps)
}

function simplifyOpen(pts: LL[], eps: number): LL[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const ax = tx(pts[a]!)
    const ay = ty(pts[a]!)
    const dx = tx(pts[b]!) - ax
    const dy = ty(pts[b]!) - ay
    const L = Math.hypot(dx, dy) || 1e-9
    let best = -1
    let bi = -1
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((tx(pts[i]!) - ax) * dy - (ty(pts[i]!) - ay) * dx) / L
      if (d > best) ((best = d), (bi = i))
    }
    if (best > eps) {
      keep[bi] = 1
      stack.push([a, bi], [bi, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

function ringText(r: LL[]): string {
  const pts = simplify(r, 0.1)
  if (pts.length > 2 && Math.abs(pts[0]!.lat - pts[pts.length - 1]!.lat) < 1e-9 && Math.abs(pts[0]!.lon - pts[pts.length - 1]!.lon) < 1e-9) pts.pop()
  return `[${pts.map((p) => `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`).join(', ')}]`
}

function extract(dir: string): void {
  const load = (f: string): El[] => (JSON.parse(readFileSync(join(dir, `${f}.json`), 'utf8')) as { elements: El[] }).elements
  const files: Record<string, Map<string, El>> = {}
  for (const f of new Set(Object.values(SOURCES).map((s) => s[0]))) files[f] = new Map(load(f).map((e) => [`${e.type[0]}${e.id}`, e]))
  const lines: string[] = []
  for (const [key, [file, id]] of Object.entries(SOURCES)) {
    const e = files[file]!.get(id)
    if (!e) throw new Error(`${key}: ${id} not in ${file}.json`)
    let outer: LL[][]
    let inner: LL[][] = []
    if (e.type === 'way') outer = [e.geometry!]
    else {
      outer = rings(e.members!.filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry!))
      inner = rings(e.members!.filter((m) => m.role === 'inner' && m.geometry).map((m) => m.geometry!))
    }
    // Courtyards smaller than a tile and a half disappear at 8 m a tile.
    const big = (r: LL[]) => Math.abs(areaOf(r)) > 1.5
    const parts = [...outer.map((r) => ({ r, hole: false })), ...inner.filter(big).map((r) => ({ r, hole: true }))]
    lines.push(`  ${key}: [${parts.map((p) => (p.hole ? `{ hole: ${ringText(p.r)} }` : ringText(p.r))).join(', ')}],`)
  }
  // Every pier: closed outlines as they are, open ones (docks) as a deck a tile wide.
  const piers: string[] = []
  for (const e of load('landmarks')) {
    if (e.tags?.man_made !== 'pier' || !e.geometry) continue
    const g = e.geometry
    const closed = g.length > 3 && Math.abs(g[0]!.lat - g[g.length - 1]!.lat) < 1e-9 && Math.abs(g[0]!.lon - g[g.length - 1]!.lon) < 1e-9
    if (!closed) piers.push(`  { line: ${ringText(g)} },`)
    else if (Math.abs(areaOf(g)) > 2) piers.push(`  { ring: ${ringText(g)} },`)
  }
  const path = join(import.meta.dir, '../src/worlds/sf/landmarks-data.ts')
  const src = readFileSync(path, 'utf8')
  const block = `// <outlines> (generated: bun scripts/landmarks-check.ts extract <osm dir>)\nexport const OUTLINES = {\n${lines.join('\n')}\n} satisfies Record<string, Outline>\n\n/** Every pier and dock on the waterfront. */\nexport const PIERS: { ring?: number[]; line?: number[] }[] = [\n${piers.join('\n')}\n]\n// </outlines>`
  const out = src.replace(/\/\/ <outlines>[\s\S]*\/\/ <\/outlines>/, block)
  if (out === src && !src.includes(block)) throw new Error('no outline block in landmarks-data.ts')
  writeFileSync(path, out)
  console.log(`${lines.length} outlines, ${piers.length} piers`)
}

function areaOf(r: LL[]): number {
  let a = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (tx(r[j]!) + tx(r[i]!)) * (ty(r[j]!) - ty(r[i]!))
  return a / 2
}

if (args[0] === 'extract') {
  extract(args[1] ?? '.')
  process.exit(0)
}

// ---------------------------------------------------------------- render

/** Shrinks a Pix by area-averaging (what the browser's smoothing does at zoom < 1). */
function downscale(src: Pix, k: number): Pix {
  const w = Math.max(1, Math.round(src.w * k))
  const h = Math.max(1, Math.round(src.h * k))
  const out = new Pix(w, h)
  const s = 1 / k
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let yy = Math.floor(y * s); yy < Math.min(src.h, Math.floor((y + 1) * s)); yy++)
        for (let xx = Math.floor(x * s); xx < Math.min(src.w, Math.floor((x + 1) * s)); xx++) {
          const c = src.data[yy * src.w + xx]!
          r += c & 255
          g += (c >>> 8) & 255
          b += (c >>> 16) & 255
          n++
        }
      if (n) out.data[y * w + x] = rgb(r / n, g / n, b / n)
    }
  return out
}

async function render(filter: string, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const { buildCity } = await import('../src/worlds/sf/city')
  const { drawMapRegion } = await import('../src/worlds/sf/preview')
  const { landmarkGeoms } = await import('../src/worlds/sf/landmarks-data')
  const { landmark } = await import('../src/worlds/sf/art/landmarks')
  const city = buildCity()
  const { w: W, h: H } = city
  const tc = city.ground.tcls
  // Reachability from the BART exit, for the door check.
  const seen = new Uint8Array(W * H)
  const stack = [city.spawn.y * W + city.spawn.x]
  seen[stack[0]!] = 1
  while (stack.length) {
    const i = stack.pop()!
    for (const j of [i + 1, i - 1, i + W, i - W]) {
      if (j < 0 || j >= W * H || seen[j] || city.cells[j] !== 0) continue
      seen[j] = 1
      stack.push(j)
    }
  }
  const sheet: { name: string; pix: Pix }[] = []
  const problems: string[] = []
  const CLS = ['land', 'road', 'walk', 'path', 'rail', 'water']
  for (const g of landmarkGeoms()) {
    const id = g.def.id
    if (filter && !filter.split(',').some((f) => id.includes(f))) continue
    const b = city.byId.get(id)
    const lm = landmark(id)
    if (!b || !lm) {
      problems.push(`${id}: not placed`)
      continue
    }
    // What's wrong with where it stands.
    let onRoad = 0
    for (let y = 0; y < g.d; y++) for (let x = 0; x < g.w; x++) if (g.mask[y * g.w + x] && tc[(g.y0 + y) * W + g.x0 + x] === 1) onRoad++
    if (onRoad) problems.push(`${id}: ${onRoad} footprint tiles on a road`)
    if (b.door) {
      const f = b.face ?? 'S'
      const ox = b.door.x + (f === 'E' ? 1 : f === 'W' ? -1 : 0)
      const oy = b.door.y + (f === 'S' ? 1 : f === 'N' ? -1 : 0)
      const out = tc[oy * W + ox]!
      if (out === 5 || city.cells[oy * W + ox] !== 0) problems.push(`${id}: door opens onto ${CLS[out]} (cell ${city.cells[oy * W + ox]})`)
      if (!seen[b.door.y * W + b.door.x] && id !== 'alcatraz') problems.push(`${id}: door can't be reached on foot`)
    } else if (g.def.door) problems.push(`${id}: lost its door`)
    if (b.x !== g.x0 || b.y !== g.y0) problems.push(`${id}: moved to ${b.x},${b.y} from ${g.x0},${g.y0}`)
    if (g.def.line) continue
    // The landmark in its surroundings: its sprite plus a margin of city around it.
    const up = Math.ceil((lm.size[1] - g.d * TILE) / TILE)
    const m = Math.max(6, Math.min(16, Math.round(Math.max(g.w, g.d) * 0.45)))
    const x0 = g.x0 - m
    const y0 = g.y0 - up - Math.round(m / 2)
    const pw = g.w + m * 2
    const ph = g.d + up + Math.round(m * 1.5)
    const full = new Pix(pw * TILE, ph * TILE)
    drawMapRegion(city, full, x0, y0)
    writeFileSync(join(dir, `${id}-1.0.png`), encodePng(full))
    const small = downscale(full, 0.55)
    writeFileSync(join(dir, `${id}-0.55.png`), encodePng(small))
    sheet.push({ name: id, pix: small })
  }
  // The bridges: one view of each whole span set at 0.55.
  if (!filter || 'bridges'.includes(filter) || filter === 'gg' || filter === 'bb') {
    const { GG, BB } = await import('../src/worlds/sf/landmarks-data')
    for (const [name, B, pad] of [['golden_gate', GG, 30], ['bay_bridge', BB, 30]] as const) {
      const xs = [B.a[0], B.b[0]]
      const ys = [B.a[1], B.b[1]]
      const x0 = Math.floor(Math.min(...xs)) - pad
      const y0 = Math.floor(Math.min(...ys)) - pad - 20
      const pw = Math.ceil(Math.max(...xs)) + pad - x0
      const ph = Math.ceil(Math.max(...ys)) + pad - y0
      const p = new Pix(Math.round((pw * TILE) / 4), Math.round((ph * TILE) / 4))
      drawMapRegion(city, p, x0, y0, 4)
      writeFileSync(join(dir, `${name}-0.25.png`), encodePng(p))
      // And a tower up close.
      const tw = B.towers[0]!
      const tx = B.a[0] + (B.b[0] - B.a[0]) * tw
      const ty = B.a[1] + (B.b[1] - B.a[1]) * tw
      const full = new Pix(40 * TILE, 50 * TILE)
      drawMapRegion(city, full, Math.round(tx - 20), Math.round(ty - 32))
      writeFileSync(join(dir, `${name}-tower-1.0.png`), encodePng(full))
      sheet.push({ name: `${name} tower`, pix: downscale(full, 0.55) })
    }
  }
  // The contact sheet: every view at 0.55, shrunk to fit a cell, with its name.
  if (sheet.length) {
    const C = 300
    const cols = Math.min(6, sheet.length)
    const rows = Math.ceil(sheet.length / cols)
    const out = new Pix(cols * C, rows * (C + 10)).fill(rgb(24, 22, 30))
    sheet.forEach(({ name, pix }, i) => {
      const k = Math.min(1, (C - 4) / pix.w, (C - 4) / pix.h)
      const t = downscale(pix, k)
      const ox = (i % cols) * C + Math.round((C - t.w) / 2)
      const oy = Math.floor(i / cols) * (C + 10) + 10 + Math.round((C - t.h) / 2)
      out.blit(t, ox, oy)
      out.text(name, (i % cols) * C + 4, Math.floor(i / cols) * (C + 10) + 2, rgb(230, 226, 214))
    })
    writeFileSync(join(dir, 'contact.png'), encodePng(out))
  }
  console.log(`${sheet.length} views in ${dir}`)
  for (const p of problems) console.log(`  ! ${p}`)
}

{
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1]! : '/tmp/fta-landmarks'
  const filter = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out') ?? ''
  await render(filter, out)
}
