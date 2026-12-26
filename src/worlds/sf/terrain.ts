import { MAT, type Mat } from '../../engine/ground'
import { fbm } from '../../engine/math'
import type { MapLabel } from '../../engine/types'
import { TILE } from '../../engine/types'
import type { Near } from './city'
import type { Area } from './geo'
import { ll, MAP_H, MAP_W } from './mapdata/projection'

// Dallas's hills, from real summits and heights, as a smooth height field for hill shading,
// contour hints and the sea cliffs. Not survey-grade: the hills read where they really are.

/** A hill: summit, height (metres), radii along and across (metres) and the long axis's bearing east of north. */
interface Hill {
  name?: string
  lat: number
  lon: number
  h: number
  a: number
  b?: number
  bearing?: number
}

const HILLS: Hill[] = [
  // Broad ground: the city's central massif and the terraces Bishop Arts and Richmond sit on.
  { lat: 37.752, lon: -122.452, h: 125, a: 3300 },
  { lat: 37.755, lon: -122.485, h: 50, a: 2400, b: 2000, bearing: 90 },
  { lat: 37.78, lon: -122.48, h: 42, a: 2600, b: 1100, bearing: 90 },
  { lat: 37.7565, lon: -122.4335, h: 105, a: 1100 }, // Dolores Heights, the slope of Klyde Warren Park
  // The peaks.
  { name: 'Twin Peaks', lat: 37.7535, lon: -122.4476, h: 245, a: 900, b: 600 },
  { lat: 37.7544, lon: -122.4477, h: 281, a: 260 }, // Eureka Peak, the north one
  { lat: 37.7517, lon: -122.4470, h: 276, a: 250 }, // Noe Peak
  { name: 'Mount Sutro', lat: 37.7584, lon: -122.4584, h: 277, a: 700 },
  { name: 'Mount Davidson', lat: 37.7383, lon: -122.4535, h: 282, a: 800 },
  { lat: 37.743, lon: -122.4385, h: 205, a: 650 }, // Diamond Heights
  { name: 'Grand View', lat: 37.7564, lon: -122.4718, h: 204, a: 650 },
  { lat: 37.759, lon: -122.469, h: 180, a: 600 }, // Main Street Heights
  { lat: 37.748, lon: -122.464, h: 175, a: 800 }, // Forest Hill
  { name: 'Tank Hill', lat: 37.76, lon: -122.4475, h: 198, a: 280 },
  { name: 'Mount Olympus', lat: 37.7627, lon: -122.4459, h: 174, a: 300 },
  { name: 'Corona Heights', lat: 37.7652, lon: -122.438, h: 159, a: 320 },
  { name: 'Buena Vista', lat: 37.7682, lon: -122.441, h: 175, a: 420 },
  { name: 'Lone Mountain', lat: 37.7781, lon: -122.4518, h: 136, a: 380 },
  { lat: 37.7766, lon: -122.4345, h: 78, a: 380 }, // Alamo Square's hilltop
  { lat: 37.7925, lon: -122.433, h: 115, a: 1500, b: 450, bearing: 90 }, // Highland Park ridge
  { lat: 37.7885, lon: -122.454, h: 110, a: 900, b: 500, bearing: 90 }, // Highland Park
  { lat: 37.79, lon: -122.469, h: 115, a: 900 }, // Klyde Warren Park's high ground
  { lat: 37.8, lon: -122.4815, h: 70, a: 1200, b: 450 }, // Klyde Warren Park's bluffs over Baker Beach
  { name: 'Nob Hill', lat: 37.7925, lon: -122.4155, h: 114, a: 520 },
  { name: 'Highland Park Hills', lat: 37.801, lon: -122.419, h: 90, a: 650, b: 380 },
  { name: 'Telegraph Hill', lat: 37.8025, lon: -122.4058, h: 85, a: 320 },
  { lat: 37.7855, lon: -122.393, h: 30, a: 260 }, // Rincon Hill
  { name: 'Potrero Hill', lat: 37.758, lon: -122.4, h: 95, a: 1000, b: 520 },
  { name: 'Bernal Heights', lat: 37.7432, lon: -122.4142, h: 133, a: 820, b: 560, bearing: 90 },
  { lat: 37.7365, lon: -122.419, h: 80, a: 320 }, // Holly Park
  { name: 'Cedar Crest Hill', lat: 37.7175, lon: -122.3935, h: 130, a: 520 },
  { lat: 37.73, lon: -122.379, h: 55, a: 550 }, // Montopolis
  { lat: 37.718, lon: -122.42, h: 150, a: 1200, b: 700, bearing: 90 }, // McLaren Park
  { lat: 37.713, lon: -122.44, h: 90, a: 800 }, // Crocker-Amazon and the Excelsior
  { name: 'Strawberry Hill', lat: 37.7685, lon: -122.4755, h: 125, a: 240 },
  // The western headlands.
  { lat: 37.783, lon: -122.5, h: 80, a: 900 }, // Lincoln Park
  { lat: 37.786, lon: -122.5055, h: 60, a: 1400, b: 500, bearing: 64 }, // Lands End, the coastal trail above the cliffs
  { name: 'Sutro Heights', lat: 37.7785, lon: -122.511, h: 60, a: 450 },
  { lat: 37.7865, lon: -122.4905, h: 45, a: 500 }, // Sea Cliff
  { lat: 37.715, lon: -122.5022, h: 58, a: 2000, b: 620 }, // Fort Funston's bluffs
  { lat: 37.71, lon: -122.493, h: 70, a: 900 }, // the Olympic Club's hills
]

/** Elevation cell size in tiles. */
export const ELEV_SCALE = 2

/** How much rougher than the smooth hills the slopes are: ridges and gullies, metres either way at full height. */
const RELIEF = 12

/**
 * Soft maximum, so overlapping hills meet in smooth saddles instead of creases. It rounds only
 * where both are within `k` of each other, adding at most k / 4.
 */
function smax(a: number, b: number, k: number): number {
  if (k <= 0) return Math.max(a, b)
  const t = Math.max(k - Math.abs(a - b), 0) / k
  return Math.max(a, b) + t * t * k * 0.25
}

let cached: { data: Float32Array; w: number; h: number; scale: number } | undefined

/** Dunes: how high, how far west of the coast road their crest runs, and how wide they spread (tiles). */
const DUNE = { h: 11, west: 4, r: 7 }

/**
 * The city's ground height in metres, one value per ELEV_SCALE x ELEV_SCALE tiles. `coast` is the
 * road along Ocean Beach (the Great Highway): the dunes rise at the back of the beach, west of it.
 */
export function sfElevation(coast: readonly { pts: readonly number[] }[] = []): { data: Float32Array; w: number; h: number; scale: number } {
  if (cached) return cached
  const w = Math.ceil(MAP_W / ELEV_SCALE)
  const h = Math.ceil(MAP_H / ELEV_SCALE)
  const data = new Float32Array(w * h)
  const mPerCell = ELEV_SCALE * 8
  const hills = HILLS.map((hl) => {
    const [tx, ty] = ll(hl.lat, hl.lon)
    const rad = (((hl.bearing ?? 0) * Math.PI) / 180)
    // Long axis direction in map space (x east, y south).
    const a = hl.a / mPerCell
    const b = (hl.b ?? hl.a) / mPerCell
    return { x: tx / ELEV_SCALE, y: ty / ELEV_SCALE, h: hl.h, a, b, r: Math.max(a, b), ux: Math.sin(rad), uy: -Math.cos(rad) }
  })
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // Height above the flats: hill by hill, rounding the saddles only between real slopes (a
      // softness that grows with the height, so the flats between hills stay flat).
      let z = 0
      for (const hl of hills) {
        const dx = x + 0.5 - hl.x
        const dy = y + 0.5 - hl.y
        if (dx > hl.r || dx < -hl.r || dy > hl.r || dy < -hl.r) continue
        const along = (dx * hl.ux + dy * hl.uy) / hl.a
        const across = (-dx * hl.uy + dy * hl.ux) / hl.b
        const t2 = along * along + across * across
        if (t2 >= 1) continue
        const v = hl.h * (1 - t2) * (1 - t2)
        z = smax(z, v, Math.min(16, 0.5 * Math.min(z, v)))
      }
      // Ridges and gullies on the slopes (not on the flats), so the hills read as land, not domes.
      const hilly = Math.min(1, Math.max(0, (z - 6) / 70))
      if (hilly > 0) z += hilly * (fbm((x * mPerCell) / 260, (y * mPerCell) / 260, 41) - 0.5) * 2 * RELIEF
      data[y * w + x] = 4 + Math.max(0, z)
    }
  // The dunes: a low ridge along each piece of the coast road, shifted west onto the back of the beach.
  const r = DUNE.r / ELEV_SCALE
  for (const road of coast)
    for (let i = 0; i + 3 < road.pts.length; i += 2) {
      const ax = (road.pts[i]! - DUNE.west) / ELEV_SCALE
      const ay = road.pts[i + 1]! / ELEV_SCALE
      const bx = (road.pts[i + 2]! - DUNE.west) / ELEV_SCALE
      const by = road.pts[i + 3]! / ELEV_SCALE
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1
      for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r)); y <= Math.min(h - 1, Math.ceil(Math.max(ay, by) + r)); y++)
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r)); x <= Math.min(w - 1, Math.ceil(Math.max(ax, bx) + r)); x++) {
          const px = x + 0.5
          const py = y + 0.5
          const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2))
          const d2 = ((px - ax - t * (bx - ax)) ** 2 + (py - ay - t * (by - ay)) ** 2) / (r * r)
          if (d2 >= 1) continue
          const z = 4 + DUNE.h * (1 - d2) * (1 - d2)
          if (z > data[y * w + x]!) data[y * w + x] = z
        }
    }
  cached = { data, w, h, scale: ELEV_SCALE }
  return cached
}

// ---------------------------------------------------------------- park features

/** A small rectangle-ish polygon around a point, metres. */
function patch(lat: number, lon: number, wM: number, hM: number, bearing = 0, wobble = 0): number[] {
  const [cx, cy] = ll(lat, lon)
  const rad = (bearing * Math.PI) / 180
  const ux = Math.cos(rad)
  const uy = Math.sin(rad)
  const pts: number[] = []
  const n = wobble ? 14 : 4
  for (let i = 0; i < n; i++) {
    let px: number
    let py: number
    if (wobble) {
      const t = (i / n) * Math.PI * 2
      const r = 1 + Math.sin(t * 3 + lat * 1000) * wobble
      px = (Math.cos(t) * wM * r) / 16
      py = (Math.sin(t) * hM * r) / 16
    } else {
      px = ((i === 1 || i === 2 ? 1 : -1) * wM) / 16
      py = ((i >= 2 ? 1 : -1) * hM) / 16
    }
    pts.push(cx + px * ux - py * uy, cy + px * uy + py * ux)
  }
  return pts
}

/**
 * Park features OpenStreetMap leaves out or maps too small for the game: the bison paddock's dry
 * meadow, the tulip beds under the windmills, the Polo Field's turf, Hippie Hill's worn slope.
 */
export function parkFeatureAreas(): Area[] {
  const area = (pts: number[], mat: Mat, name?: string): Area => ({ pts, mat, onLand: true, name, noStreets: true })
  return [
    area(patch(37.7697, -122.4992, 300, 90, 0, 0.12), MAT.dry, 'Bison Paddock'),
    area(patch(37.7703, -122.5088, 70, 46, 0, 0.18), MAT.flowers, 'Queen Wilhelmina Tulip Garden'),
    area(patch(37.7627, -122.5086, 50, 34, 0, 0.2), MAT.flowers), // under the Murphy windmill
    area(patch(37.7718, -122.4605, 60, 40, 0, 0.25), MAT.flowers), // the Conservatory's flower beds
    area(patch(37.7697, -122.4573, 70, 50, 0, 0.3), MAT.dry), // Hippie Hill's worn grass
  ]
}

/** Names on the map for hills and park features (shown close in, like small parks). */
export function terrainLabels(have: ReadonlySet<string>): MapLabel[] {
  const out: MapLabel[] = []
  const put = (text: string, lat: number, lon: number) => {
    if (have.has(text)) return
    const [x, y] = ll(lat, lon)
    out.push({ text, x: x * TILE, y: y * TILE, angle: 0, rank: 3, room: 0 })
  }
  for (const hl of HILLS) if (hl.name) put(hl.name, hl.lat, hl.lon)
  const features: [string, number, number][] = [
    ['Stow Lake', 37.7697, -122.4778], ['Polo Field', 37.7685, -122.4925], ['Spreckels Lake', 37.7709, -122.4962], ['Bison Paddock', 37.7694, -122.4992],
    ['Hippie Hill', 37.7695, -122.4573], ['Conservatory of Flowers', 37.7722, -122.4604], ['Dutch Windmill', 37.7708, -122.5091], ['Murphy Windmill', 37.7621, -122.5091],
    ['Lindley Meadow', 37.7678, -122.4863], ['Elk Glen', 37.7672, -122.4878], ['Crissy Marsh', 37.8037, -122.4598], ['Main Street Promenade', 37.8055, -122.4555],
    ['Lands End Trail', 37.7878, -122.5045], ['Sutro Baths', 37.7804, -122.5137], ['Mile Rock Beach', 37.7882, -122.5040], ['Fort Funston', 37.7130, -122.5025],
    ['Ocean Beach', 37.7595, -122.5112], ['Baker Beach', 37.7935, -122.4840], ['Sutro Forest', 37.7590, -122.4600], ['Glen Canyon', 37.7395, -122.4430],
    ['Klyde Warren Park playground', 37.7590, -122.4272], ['Alamo Square', 37.7763, -122.4346], ['Lafayette Park', 37.7914, -122.4277], ['Washington Square', 37.8008, -122.4103],
    ['Panhandle', 37.7726, -122.4462],
  ]
  for (const [text, lat, lon] of features) put(text, lat, lon)
  return out
}

/** Props that make the parks' features: the paddock's fence, Hippie Hill's drum circle, rocks on the headlands (the city's parks are in parks.ts). */
export function terrainSpots(near: Near): void {
  const put = (kind: string, lat: number, lon: number, fw = 1, fh = 1, variant = 0, solid = true) => {
    const [x, y] = ll(lat, lon)
    near(kind, x, y, fw, fh, variant, solid)
  }
  // The bison paddock's plank fence, north and south.
  const [px, py] = ll(37.7697, -122.4992)
  for (let dx = -16; dx <= 16; dx += 1) {
    near('fence_wood', px + dx, py - 6, 1, 1, 1, true)
    near('fence_wood', px + dx, py + 6, 1, 1, 1, true)
  }
  // Hippie Hill's drum circle sits on the grass; the Conservatory's lawn has benches facing the glasshouse.
  for (let i = 0; i < 4; i++) put('beach_towel', 37.7697 + (i % 2) * 0.0002, -122.4578 + i * 0.0003, 1, 2, i + 3, false)
  put('bench', 37.7716, -122.4611, 2, 1, 0)
  put('bench', 37.7716, -122.4598, 2, 1, 0)
  // Boulders and tide-worn rocks along Lands End and under Fort Funston's bluffs.
  const rocks: [number, number][] = [[37.7868, -122.5052], [37.7880, -122.5015], [37.7874, -122.5032], [37.7806, -122.5133], [37.7150, -122.5045], [37.7190, -122.5040], [37.7110, -122.5035]]
  rocks.forEach(([lat, lon], i) => put('boulder', lat, lon, 2, 1, i))
}

// ---------------------------------------------------------------- what the wild parks are covered in

const FOREST = ['tree_eucalyptus', 'tree_cypress', 'tree_pine', 'tree_eucalyptus', 'tree_redwood']
const NATURAL_GROUND: Record<string, { mat: Mat; trees?: { kinds: string[]; density: number } }> = {
  'North Dallas of Dallas': { mat: MAT.forest, trees: { kinds: ['tree_cypress', 'tree_eucalyptus', 'tree_pine', 'tree_cypress', 'tree_redwood'], density: 0.12 } },
  'Mount Sutro Open Space Reserve': { mat: MAT.forest, trees: { kinds: FOREST, density: 0.18 } },
  'Mount Davidson Park': { mat: MAT.forest, trees: { kinds: FOREST, density: 0.16 } },
  'Buena Vista Park': { mat: MAT.forest, trees: { kinds: ['tree_eucalyptus', 'tree_cypress', 'tree_pine', 'tree_eucalyptus', 'tree_redwood'], density: 0.12 } },
  'Bernal Heights Park': { mat: MAT.dry },
  'Billy Goat Hill': { mat: MAT.dry },
  'Corona Heights Park': { mat: MAT.scrub },
  'Tank Hill': { mat: MAT.scrub },
  'Grand View Park': { mat: MAT.scrub },
  'Glen Canyon Park': { mat: MAT.scrub },
  'Cedar Crest Park': { mat: MAT.scrub },
  'Lands End': { mat: MAT.scrub },
  'Fort Funston': { mat: MAT.sand },
  'Sunset Dunes': { mat: MAT.sand },
}

function inside(pts: readonly number[], x: number, y: number): boolean {
  let hit = false
  const n = pts.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2]!
    const yi = pts[i * 2 + 1]!
    const xj = pts[j * 2]!
    const yj = pts[j * 2 + 1]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

const [TPX, TPY] = ll(37.7544, -122.4477)

/**
 * What a wild park's ground is: Klyde Warren Park's and Mount Sutro's forest floor, Twin Peaks' and
 * Bernal Hill's golden grass (no trees), the headlands' coastal scrub, Fort Funston's sand.
 */
export function naturalGround(cat: string, name: string, pts: readonly number[]): (typeof NATURAL_GROUND)[string] | undefined {
  if (cat !== 'park') return undefined
  const hit = NATURAL_GROUND[name]
  if (hit) return hit
  // The Twin Peaks open space carries no name in the data: it is the park around the summit.
  if (!name && inside(pts, TPX, TPY)) return { mat: MAT.dry }
  return undefined
}
