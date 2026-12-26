// Close-ups of the streets' signs and billboards, by day and by night, at the game's default zoom (0.55)
// and at 1.0: Dogpatch round The Landing and Y Combinator, Valencia, SoMa along the 101, Union Square,
// Chase Center's Thrive City, the 4th & King billboards; and the second round of iconic places (Lombard,
// the Castro, the Wharf, the alleys, the Bay Lights, Japantown, Twin Peaks, Lands End, the Tea Garden), and
// round three's founder places (the coffee and burritos, the Archive, South Park, Union Square, the Presidio).
//   bun scripts/signs-check.ts [--out <dir>] [name...]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Pix, rgb } from '../src/engine/art/pix'
import { TILE } from '../src/engine/types'
import { encodePng } from './png'
import { MAIN_STREETS } from '../src/worlds/sf/main-streets'

const args = process.argv.slice(2)
const out = args.includes('--out') ? args[args.indexOf('--out') + 1]! : '/tmp/fta-signs'
const only = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out')

// lat, lon of the middle, and how many tiles across.
const VIEWS: [string, number, number, number][] = [
  ['dogpatch_landing', 37.7568, -122.3944, 48],
  ['dogpatch_yc', 37.7608, -122.3880, 48],
  ['valencia', 37.7608, -122.4216, 44],
  ['soma_101', 37.7716, -122.4060, 52],
  ['union_square', 37.7880, -122.4075, 44],
  ['thrive_city', 37.7680, -122.3880, 50],
  ['king_caltrain', 37.7770, -122.3940, 50],
  // The second round of iconic places.
  ['lombard', 37.80211, -122.4188, 34],
  ['castro_18th', 37.76088, -122.43503, 30],
  ['jefferson_wharf', 37.80841, -122.41569, 40],
  ['clarion_alley', 37.76301, -122.4206, 34],
  ['bay_lights', 37.79364, -122.38297, 50],
  ['japantown', 37.78521, -122.42978, 40],
  ['north_beach', 37.79746, -122.4066, 30],
  ['chinatown_waverly', 37.79451, -122.40697, 30],
  ['haight_ashbury', 37.77007, -122.44687, 24],
  ['twin_peaks', 37.75501, -122.44664, 24],
  ['lands_end', 37.788, -122.50543, 20],
  ['sutro_baths', 37.78016, -122.5138, 30],
  ['tea_garden', 37.77027, -122.47011, 30],
  ['pier39', 37.8095, -122.41097, 44],
  ['painted_ladies', 37.77627, -122.43278, 26],
  ['vaillancourt', 37.79518, -122.39506, 30],
  // Founder SF, round three.
  ['internet_archive', 37.78229, -122.47157, 26],
  ['south_park', 37.7816, -122.394, 34],
  ['union_square_powell', 37.7865, -122.4075, 40],
  ['mission_18th', 37.7614, -122.4235, 36],
  ['polk_swan', 37.791, -122.4209, 24],
  ['north_beach_coffee', 37.798, -122.4064, 30],
  ['presidio_letterman', 37.799, -122.4495, 40],
  ['mission_burritos', 37.7518, -122.4183, 34],
  ['fort_mason_interval', 37.8068, -122.4321, 30],
  ['ybg_mlk', 37.7847, -122.4024, 30],
  ['soma_offices', 37.7865, -122.3962, 44],
  ['powell_market', 37.78471, -122.4077, 26],
  ['apple_union_square', 37.7885, -122.4072, 24],
  // Each neighbourhood's houses (the facades by district).
  ['district_outer_sunset', 37.753, -122.495, 30],
  ['district_pac_heights', 37.7925, -122.437, 30],
  ['district_marina', 37.8025, -122.4395, 30],
  ['district_soma', 37.776, -122.405, 30],
  ['district_haight', 37.7705, -122.4435, 30],
  ['district_mission', 37.7585, -122.4155, 30],
  ['sunset_dunes', 37.7535, -122.5085, 34],
]
// Every main street (main-streets.ts), from street level: `bun scripts/signs-check.ts main`.
for (const s of MAIN_STREETS) VIEWS.push([`main_${s.id}`, s.view[0], s.view[1], 24])

const { buildCity } = await import('../src/worlds/sf/city')
const { drawablesFor } = await import('../src/worlds/sf/maps')
const { ll } = await import('../src/worlds/sf/mapdata/projection')
const city = buildCity()
mkdirSync(out, { recursive: true })

/** The region by day (ground and everything standing, sorted) or by night (darkened, then everything that glows). */
function region(tx: number, ty: number, n: number, night: boolean): Pix {
  const p = new Pix(n * TILE, n * TILE)
  const px0 = tx * TILE
  const py0 = ty * TILE
  city.ground.paintScaled(p, px0, py0, 1, 0, false)
  const map = { id: city.id, outdoor: true, objects: city.props } as Parameters<typeof drawablesFor>[0]
  const src = drawablesFor(map)
  if (Array.isArray(src)) throw new Error('expected a city source')
  const items: { base: number; x: number; y: number; w: number; h: number; paint: (q: Pix) => void; glow?: (q: Pix) => void }[] = []
  const seen = new Set<unknown>()
  const cell = 16 * TILE
  for (let cy = Math.floor(py0 / cell) - 1; cy <= Math.floor((py0 + n * TILE) / cell) + 40; cy++)
    for (let cx = Math.floor(px0 / cell) - 1; cx <= Math.floor((px0 + n * TILE) / cell) + 1; cx++)
      for (const d of src.inCell(cx, cy)) {
        if (seen.has(d)) continue
        seen.add(d)
        items.push({ base: d.floor ? -1 : d.base, x: d.x, y: d.y, w: d.w, h: d.h, paint: (q) => d.paint(q, 0), glow: d.glow ? (q) => d.glow!(q, 0) : undefined })
      }
  items.sort((a, b) => a.base - b.base)
  const visible = (it: (typeof items)[number]) => !(it.x > px0 + n * TILE || it.x + it.w < px0 || it.y > py0 + n * TILE || it.y + it.h < py0)
  for (const it of items) {
    if (!visible(it)) continue
    const s = new Pix(it.w, it.h)
    it.paint(s)
    p.blit(s, Math.round(it.x - px0), Math.round(it.y - py0))
  }
  if (!night) return p
  for (let i = 0; i < p.data.length; i++) {
    const c = p.data[i]!
    p.data[i] = rgb((c & 255) * 0.32 + 6, ((c >>> 8) & 255) * 0.34 + 8, ((c >>> 16) & 255) * 0.42 + 22)
  }
  for (const it of items) {
    if (!it.glow || !visible(it)) continue
    const s = new Pix(it.w, it.h)
    it.glow(s)
    p.blit(s, Math.round(it.x - px0), Math.round(it.y - py0))
  }
  return p
}

function downscale(src: Pix, k: number): Pix {
  const w = Math.round(src.w * k)
  const h = Math.round(src.h * k)
  const o = new Pix(w, h)
  const s = 1 / k
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      let c = 0
      for (let yy = Math.floor(y * s); yy < Math.min(src.h, Math.floor((y + 1) * s)); yy++)
        for (let xx = Math.floor(x * s); xx < Math.min(src.w, Math.floor((x + 1) * s)); xx++) {
          const v = src.data[yy * src.w + xx]!
          r += v & 255
          g += (v >>> 8) & 255
          b += (v >>> 16) & 255
          c++
        }
      if (c) o.data[y * w + x] = rgb(r / c, g / c, b / c)
    }
  return o
}

for (const [name, lat, lon, n] of VIEWS) {
  if (only.length && !only.includes(name) && !(only.includes('main') && name.startsWith('main_'))) continue
  const [x, y] = ll(lat, lon)
  for (const night of [false, true]) {
    const p = region(Math.round(x - n / 2), Math.round(y - n / 2), n, night)
    const tag = night ? 'night' : 'day'
    writeFileSync(join(out, `${name}-${tag}-1.0.png`), encodePng(p))
    writeFileSync(join(out, `${name}-${tag}-0.55.png`), encodePng(downscale(p, 0.55)))
  }
  console.log(name)
}
