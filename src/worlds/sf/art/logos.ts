// Phone app icons: each app's real logo as pixel art on its brand-coloured tile.
//
// A logo is a small vector scene in a 24-unit square, rasterised with no anti-aliasing at the size asked for.
// 24 x 24 is the size the shapes are tuned for: the hotbar and inventory draw it at 2-3x, pixelated.
import { pixToDataUrl } from '../../../engine/art/canvas'
import { type Color, Pix, hex, hueShade } from '../../../engine/art/pix'

export const APP_IDS = [
  'maps',
  'waymo',
  'lime',
  'lyft',
  'zillow',
  'doordash',
  'amazon',
  'x',
  'linkedin',
  'strava',
  'claude',
  'slack',
  'mercury',
  'gmail',
  'calendar',
  'producthunt',
  'yc',
  'news',
  'court',
  'oscar',
  'lemonade',
  'tesla',
  'hack',
  'settings',
] as const

export type AppId = (typeof APP_IDS)[number]

export const APP_NAMES: Record<AppId, string> = {
  maps: 'Maps',
  waymo: 'Waymo',
  lime: 'Lime',
  lyft: 'Lyft',
  zillow: 'Zillow',
  doordash: 'DoorDash',
  amazon: 'Amazon',
  x: 'X',
  linkedin: 'LinkedIn',
  strava: 'Strava',
  claude: 'Claude Code',
  slack: 'Slack',
  mercury: 'Mercury',
  gmail: 'Gmail',
  calendar: 'Calendar',
  producthunt: 'Product Hunt',
  yc: 'Y Combinator',
  news: 'TechCrunch',
  court: 'Court',
  oscar: 'Oscar',
  lemonade: 'Lemonade',
  tesla: 'Tesla',
  hack: 'Hacker',
  settings: 'Settings',
}

export const isAppId = (id: string): id is AppId => (APP_IDS as readonly string[]).includes(id)

// ---------------------------------------------------------------- shapes, in logo units (0..24)

type Scene = (u: number, v: number) => Color

const box = (u: number, v: number, x: number, y: number, w: number, h: number) => u >= x && u < x + w && v >= y && v < y + h
const disc = (u: number, v: number, cx: number, cy: number, r: number) => (u - cx) ** 2 + (v - cy) ** 2 <= r * r

function rbox(u: number, v: number, x: number, y: number, w: number, h: number, r: number): boolean {
  if (!box(u, v, x, y, w, h)) return false
  const cx = Math.min(Math.max(u, x + r), x + w - r)
  const cy = Math.min(Math.max(v, y + r), y + h - r)
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r
}

/** A stroke from (x0, y0) to (x1, y1), `w` wide, with round ends. */
function seg(u: number, v: number, x0: number, y0: number, x1: number, y1: number, w: number): boolean {
  const dx = x1 - x0
  const dy = y1 - y0
  const t = Math.max(0, Math.min(1, ((u - x0) * dx + (v - y0) * dy) / (dx * dx + dy * dy || 1)))
  return (u - x0 - t * dx) ** 2 + (v - y0 - t * dy) ** 2 <= (w * w) / 4
}

/** Even-odd point in polygon, points flat [x0, y0, x1, y1, ...]. */
function poly(u: number, v: number, pts: readonly number[]): boolean {
  let inside = false
  const n = pts.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const yi = pts[i * 2 + 1]!
    const yj = pts[j * 2 + 1]!
    if (yi > v !== yj > v && u < pts[i * 2]! + ((v - yi) / (yj - yi)) * (pts[j * 2]! - pts[i * 2]!)) inside = !inside
  }
  return inside
}

/** The character of a pixel bitmap (one unit per character) at (u, v), or '' where it is blank ('.'). */
function bits(u: number, v: number, x: number, y: number, rows: readonly string[]): string {
  const r = rows[Math.floor(v - y)]
  if (r === undefined || u < x) return ''
  const ch = r[Math.floor(u - x)]
  return ch === undefined || ch === '.' ? '' : ch
}

/** Glyph bitmaps side by side, one blank column apart. */
function join(...glyphs: (readonly string[])[]): string[] {
  const h = Math.max(...glyphs.map((g) => g.length))
  return Array.from({ length: h }, (_, r) => glyphs.map((g) => g[r] ?? '.'.repeat(g[0]!.length)).join('.'))
}

// prettier-ignore
const LYFT = join(
  ['##', '##', '##', '##', '##', '##', '##', '##', '##', '##', '..', '..'],
  ['.....', '.....', '.....', '##.##', '##.##', '##.##', '##.##', '##.##', '.####', '...##', '.###.', '.....'],
  ['.###', '.##.', '.##.', '####', '.##.', '.##.', '.##.', '.##.', '.##.', '.##.', '....', '....'],
  ['....', '.##.', '.##.', '####', '.##.', '.##.', '.##.', '.##.', '.##.', '..##', '....', '....'],
)
// prettier-ignore
const OSCAR = join(
  ['.#.', '#.#', '#.#', '#.#', '.#.'],
  ['.##', '#..', '.#.', '..#', '##.'],
  ['.##', '#..', '#..', '#..', '.##'],
  ['##.', '..#', '.##', '#.#', '.##'],
  ['#.#', '##.', '#..', '#..', '#..'],
)
// prettier-ignore
const TESLA_T = [
  '....#######....',
  '.###.......###.',
  '#.............#',
  '...............',
  '...#########...',
  '.#############.',
  '##....###....##',
  '#.....###.....#',
  '......###......',
  '......###......',
  '......###......',
  '......###......',
  '......###......',
  '.......#.......',
]
// prettier-ignore
const THIRTY_ONE = join(['###', '..#', '.##', '..#', '..#', '###'], ['.#.', '##.', '.#.', '.#.', '.#.', '###'])

// ---------------------------------------------------------------- the logos

interface Logo {
  tile: string
  /** The ledge along the tile's bottom edge; a darker tile colour by default. */
  ledge?: string
  scene: Scene
}

const WHITE = hex('#ffffff')
const G_BLUE = hex('#4285f4')
const G_BLUE_D = hex('#1a73e8')
const G_RED = hex('#ea4335')
const G_RED_D = hex('#c5221f')
const G_YELLOW = hex('#fbbc04')
const G_GREEN = hex('#34a853')
const CORAL = hex('#d97757')

const LOGOS: Record<AppId, Logo> = {
  // The 2020 pin: blue cap, red left side, a light-blue / yellow band through the hole, green right side and tip.
  maps: {
    tile: '#ffffff',
    ledge: '#c9ced6',
    scene(u, v) {
      const k = 17 / 132.3
      const X = (u - 12) / k + 46.15
      const Y = (v - 3) / k
      const head = (X - 46.2) ** 2 + (Y - 46.1) ** 2 <= 46.2 ** 2
      const t = (Y - 46.1) / 86.2
      const tail = t > 0 && t < 1 && Math.abs(X - 46.2) <= 46.2 * (1 - t ** 1.05)
      if (!head && !tail) return 0
      if ((X - 46.2) ** 2 + (Y - 46.1) ** 2 <= 17.7 ** 2) return 0
      if (27.6 * (Y - 24.9) + 32.6 * (X - 87.2) > 0) return G_GREEN
      if (27.6 * (Y - 34.8) + 32.6 * (X - 32.6) < 0) return 21.8 * (Y - 16.5) - 18.3 * (X - 10.8) < 0 ? G_BLUE_D : G_RED
      return 27.6 * (X - 46.2) - 32.6 * (Y - 46.1) > 0 ? G_BLUE : G_YELLOW
    },
  },
  // Three rounded strokes overlapping into a W, sky blue into field green.
  waymo: {
    tile: '#ffffff',
    ledge: '#c9ced6',
    scene(u, v) {
      const w = 3.4
      const a = seg(u, v, 5.2, 6.5, 8.8, 16.8, w)
      const b = seg(u, v, 8.8, 16.8, 12, 9.6, w) || seg(u, v, 12, 9.6, 15.2, 16.8, w)
      const c = seg(u, v, 15.2, 16.8, 18.8, 6.5, w)
      if (a && b) return hex('#0a5fc4')
      if (b && c) return hex('#009a8a')
      if (a) return hex('#1f7bff')
      if (c) return hex('#00d494')
      if (b) return hex('#00aee0')
      return 0
    },
  },
  // A sliced lime.
  lime: {
    tile: '#00d100',
    scene(u, v) {
      const cx = 12
      const cy = 11.5
      const d2 = (u - cx) ** 2 + (v - cy) ** 2
      if (d2 > 7.8 ** 2) return 0
      if (d2 > 6.4 ** 2) return WHITE
      if (d2 <= 1.3 ** 2) return WHITE
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6
        if (Math.abs(-Math.sin(a) * (u - cx) + Math.cos(a) * (v - cy)) < 0.55 && Math.cos(a) * (u - cx) + Math.sin(a) * (v - cy) > 0) return WHITE
      }
      return hex('#b8f7a2')
    },
  },
  lyft: { tile: '#ff00bf', scene: (u, v) => (bits(u, v, 3, 6, LYFT) ? WHITE : 0) },
  // A roof over a Z: the house mark.
  zillow: {
    tile: '#006aff',
    scene(u, v) {
      const w = 2.6
      if (seg(u, v, 4.6, 11.2, 12, 4.6, w) || seg(u, v, 12, 4.6, 19.4, 11.2, w)) return WHITE
      if (seg(u, v, 16.6, 11.4, 7.6, 17.6, w)) return WHITE
      if (box(u, v, 6.4, 16.4, 12.4, 2.6)) return WHITE
      if (box(u, v, 8.6, 10.2, 8.6, 2.4)) return WHITE
      return 0
    },
  },
  // The dash: a wide rounded D with its top stroke running out to the left.
  doordash: {
    tile: '#ff3008',
    scene(u, v) {
      const X = (u - 3.2) / 0.73
      const Y = (v - 3) / 0.73
      if (X < 16.8 && Y > 10.3 && Y < 13.4) return 0
      if (disc(X, Y, 16.8, 11.85, 1.57)) return 0
      const top = poly(X, Y, [0.6, 5.2, 17.7, 5.2, 17.7, 10.3, 4.7, 10.3, 0.2, 6])
      const bottom = poly(X, Y, [8.5, 13.4, 17.7, 13.4, 17.7, 18.5, 12.6, 18.5, 8.1, 14.4])
      const cap = X >= 16.8 && disc(X, Y, 17.4, 11.85, 6.65)
      return top || bottom || cap ? WHITE : 0
    },
  },
  // The shipping box: kraft cardboard, blue tape with a folded corner, the smile.
  amazon: {
    tile: '#f0bd74',
    ledge: '#b98544',
    scene(u, v) {
      if (poly(u, v, [15.2, 8, 19.6, 8, 19.6, 11])) return hex('#1c7cb8')
      if (box(u, v, 0, 3.5, 24, 4.5)) return v < 4.5 ? hex('#62bdf0') : hex('#3aa6e6')
      const black = hex('#15171a')
      if (poly(u, v, [14.6, 14.4, 19.4, 12.6, 18.4, 17.6])) return black
      if (u > 4.6 && u < 17.4 && v > 13.4) {
        const e = ((u - 11.2) / 6.6) ** 2 + ((v - 12.4) / 4.8) ** 2
        const f = ((u - 11.2) / 5) ** 2 + ((v - 12.4) / 2.8) ** 2
        if (e <= 1 && f > 1) return black
      }
      return 0
    },
  },
  // The X: a hollow stroke falling right, a thin one rising behind it.
  x: {
    tile: '#0b0b0c',
    ledge: '#3a3a40',
    scene(u, v) {
      const X = (u - 4.1) / 0.66
      const Y = (v - 3.6) / 0.66
      if (poly(X, Y, [0, 1.15, 7.6, 1.15, 24, 22.85, 16.6, 22.85])) return poly(X, Y, [4.3, 3.24, 6.5, 3.24, 19.65, 20.64, 17.6, 20.64]) ? 0 : WHITE
      if (poly(X, Y, [18.9, 1.15, 22.6, 1.15, 4.15, 22.85, 0.47, 22.85])) return WHITE
      return 0
    },
  },
  linkedin: {
    tile: '#0a66c2',
    scene: (u, v) =>
      bits(u, v, 5, 6, [
        '###...........',
        '###...........',
        '###...........',
        '..............',
        '###.###.###...',
        '###.#########.',
        '###.####..####',
        '###.###....###',
        '###.###....###',
        '###.###....###',
        '###.###....###',
        '###.###....###',
      ])
        ? WHITE
        : 0,
  },
  // Two peaks: the big white chevron and a smaller pale one below it.
  strava: {
    tile: '#fc4c02',
    scene(u, v) {
      const X = 12 + (u - 12) / 0.76
      const Y = (v - 2.4) / 0.76
      if (poly(X, Y, [10.463, 8.229, 13.299, 13.827, 17.471, 13.827, 10.463, 0, 3.463, 13.828, 7.632, 13.828])) return WHITE
      if (poly(X, Y, [10.233, 13.828, 13.298, 13.828, 15.387, 17.944, 17.471, 13.828, 20.537, 13.828, 15.387, 24])) return hex('#fdbfa3')
      return 0
    },
  },
  // Anthropic's spark: a dozen uneven rays, coral on cream.
  claude: {
    tile: '#f4efe4',
    ledge: '#d4c8b2',
    scene(u, v) {
      const cx = 12
      const cy = 11.5
      if (disc(u, v, cx, cy, 1.7)) return CORAL
      const lens = [8.4, 7, 8, 7.3, 8.6, 6.9, 8.2, 7.2, 7.8, 8.5, 7.1, 7.9]
      const turn = [0, 5, -3, 3, -4, 2, 4, -2, 3, -4, 1, -1]
      for (let i = 0; i < 12; i++) {
        const a = ((i * 30 + turn[i]! - 90) * Math.PI) / 180
        const dx = Math.cos(a)
        const dy = Math.sin(a)
        const t = (u - cx) * dx + (v - cy) * dy
        const len = lens[i]!
        if (t < 0 || t > len) continue
        const half = (2.1 - (t / len) * 0.9) / 2
        if (Math.abs(-(u - cx) * dy + (v - cy) * dx) <= half) return CORAL
      }
      return 0
    },
  },
  // The pinwheel hash: four pills and four dots.
  slack: {
    tile: '#ffffff',
    ledge: '#c9ced6',
    scene(u, v) {
      const x0 = 3.5
      const y0 = 3.5
      // a piece spanning cells [c0..c1] x [r0..r1] of a 4 x 4 grid of 4-unit cells
      const piece = (c0: number, r0: number, c1: number, r1: number) =>
        rbox(u, v, x0 + c0 * 4 + 0.5, y0 + r0 * 4 + 0.5, (c1 - c0 + 1) * 4 - 1, (r1 - r0 + 1) * 4 - 1, 1.3)
      if (piece(0, 1, 1, 1) || piece(1, 0, 1, 0)) return hex('#36c5f0')
      if (piece(2, 0, 2, 1) || piece(3, 1, 3, 1)) return hex('#2eb67d')
      if (piece(2, 2, 3, 2) || piece(2, 3, 2, 3)) return hex('#ecb22e')
      if (piece(1, 2, 1, 3) || piece(0, 2, 0, 2)) return hex('#e01e5a')
      return 0
    },
  },
  // A coin of three concentric rings.
  mercury: {
    tile: '#23233a',
    scene(u, v) {
      const d = Math.hypot(u - 12, v - 11.5)
      if (d <= 2.4) return hex('#f2f3ff')
      if (d > 7.2 && d <= 8.4) return hex('#c9cfff')
      if (d > 4.4 && d <= 5.6) return hex('#9aa6ff')
      return 0
    },
  },
  // The 2020 M: blue and green legs, a red V, dark red and yellow corners.
  gmail: {
    tile: '#ffffff',
    ledge: '#c9ced6',
    scene(u, v) {
      if (rbox(u, v, 4, 6.5, 3.6, 12, 1.2)) return v < 9.8 ? G_RED_D : G_BLUE
      if (rbox(u, v, 16.4, 6.5, 3.6, 12, 1.2)) return v < 9.8 ? G_YELLOW : G_GREEN
      if (poly(u, v, [7.6, 6.5, 12, 9.9, 16.4, 6.5, 16.4, 9.8, 12, 13.3, 7.6, 9.8])) return G_RED
      return 0
    },
  },
  // The page with 31 on it, framed in the four colours with a folded red corner.
  calendar: {
    tile: '#ffffff',
    ledge: '#c9ced6',
    scene(u, v) {
      if (!rbox(u, v, 4, 4, 16, 16, 1.2)) return 0
      if (u - 20 + v - 20 > -2.6) return 0
      if (u >= 17.4 && v >= 17.4) return G_RED
      if (v < 7) return G_BLUE
      if (u < 6) return v >= 18 ? hex('#188038') : G_BLUE_D
      if (u >= 18) return G_YELLOW
      if (v >= 18) return G_GREEN
      return bits(u, v, 8, 9, THIRTY_ONE) ? G_BLUE_D : 0
    },
  },
  producthunt: {
    tile: '#da552f',
    scene: (u, v) =>
      bits(u, v, 8, 6, [
        '#######..',
        '########.',
        '###..####',
        '###...###',
        '###..####',
        '########.',
        '#######..',
        '###......',
        '###......',
        '###......',
        '###......',
      ])
        ? WHITE
        : 0,
  },
  yc: {
    tile: '#f26522',
    scene: (u, v) =>
      bits(u, v, 7, 6, [
        '###.....###',
        '.###...###.',
        '..###.###..',
        '...#####...',
        '....###....',
        '....###....',
        '....###....',
        '....###....',
        '....###....',
        '....###....',
        '....###....',
      ])
        ? WHITE
        : 0,
  },
  // TechCrunch's block letters.
  news: {
    tile: '#0a9e01',
    scene: (u, v) =>
      bits(u, v, 4, 7, [
        '#########.######',
        '#########.######',
        '...###....###...',
        '...###....###...',
        '...###....###...',
        '...###....###...',
        '...###....###...',
        '...###....######',
        '...###....######',
      ])
        ? WHITE
        : 0,
  },
  // A gavel over its sound block.
  court: {
    tile: '#2c3a5c',
    scene(u, v) {
      if (box(u, v, 4.5, 17, 10, 2.4)) return v < 18 ? hex('#c58c55') : hex('#7d4a28')
      // the head, square to the handle
      const cx = 9.4
      const cy = 9
      const a = ((u - cx) - (v - cy)) / Math.SQRT2
      const d = ((u - cx) + (v - cy)) / Math.SQRT2
      if (Math.abs(a) <= 4.8 && Math.abs(d) <= 2.4) {
        if (Math.abs(a) > 4) return hex('#8a5430')
        if (Math.abs(a) > 2.6 && Math.abs(a) <= 3.4) return hex('#e3b455')
        return d < -0.9 ? hex('#e0a56a') : hex('#b9773f')
      }
      if (seg(u, v, 11, 10.6, 18.6, 18.2, 2)) return hex('#d39a5e')
      return 0
    },
  },
  oscar: { tile: '#2c46f0', scene: (u, v) => (bits(u, v, 2, 9, OSCAR) ? WHITE : 0) },
  // The script l of the wordmark.
  lemonade: {
    tile: '#ff0083',
    scene(u, v) {
      // an italic slant: lean the scene right as it rises
      const s = u + (v - 12) * 0.32
      const loop = (w: number) => ((s - 12.6) / (2.1 + w)) ** 2 + ((v - 8.4) / (4.4 + w)) ** 2
      if (loop(1.5) <= 1 && loop(0) > 1 && !(s < 12.6 && v > 10.5)) return WHITE
      if (seg(s, v, 10.9, 9.8, 10.6, 16.6, 2) || seg(s, v, 10.6, 16.6, 13.2, 18.6, 2) || seg(s, v, 13.2, 18.6, 16.6, 17, 2)) return WHITE
      return 0
    },
  },
  // The T under its arc.
  tesla: {
    tile: '#16181d',
    ledge: '#3a3d45',
    scene(u, v) {
      return bits(u, v, 4, 5, TESLA_T) ? hex('#e82127') : 0
    },
  },
  // Our own exploit kit: a green prompt on a scan-lined terminal.
  hack: {
    tile: '#0c1310',
    ledge: '#26332b',
    scene(u, v) {
      const g = hex('#3dff6e')
      if (seg(u, v, 6.2, 7.4, 10.6, 11.5, 2.2) || seg(u, v, 10.6, 11.5, 6.2, 15.6, 2.2)) return g
      if (box(u, v, 12.4, 14.6, 6, 2.2)) return g
      if (box(u, v, 4, 3, 16, 1)) return hex('#1f5a33')
      return Math.floor(v) % 2 ? hex('#111c16') : 0
    },
  },
  // A gear with its hub.
  settings: {
    tile: '#8e9199',
    scene(u, v) {
      const d = Math.hypot(u - 12, v - 11.5)
      const ang = Math.atan2(v - 11.5, u - 12)
      const outer = Math.cos(ang * 8) > -0.15 ? 8.2 : 6.6
      if (d > outer) return 0
      if (d <= 2.3) return hex('#6d7078')
      if (d <= 4.3) return hex('#4d5057')
      if (d <= 5.2) return hex('#b6bac2')
      return hex('#eef0f3')
    },
  },
}


// ---------------------------------------------------------------- rasterising

/** The brand colour of an app's tile (for UI accents next to its icon). */
export const appColor = (id: AppId): string => LOGOS[id].tile

/** Inside the rounded tile: a superellipse, the shape of a phone icon. */
function inTile(x: number, y: number, size: number): boolean {
  const h = size / 2
  return Math.abs((x + 0.5 - h) / h) ** 4 + Math.abs((y + 0.5 - h) / h) ** 4 <= 1
}

const SUB = 4

/**
 * Paints app `id`'s icon at (x, y), `size` pixels square (24 native; other sizes resample the same shapes).
 * Each pixel takes the colour most of its sub-samples land on, so edges stay hard.
 */
export function paintLogo(p: Pix, id: AppId, size = 24, x = 0, y = 0): void {
  const logo = LOGOS[id]
  const tile = hex(logo.tile)
  const ledge = logo.ledge ? hex(logo.ledge) : hueShade(tile, 0.68)
  const lip = Math.max(1, Math.round(size / 24))
  const k = 24 / size
  const seen: Color[] = []
  const count: number[] = []
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      if (!inTile(px, py, size)) continue
      if (!inTile(px, py + lip, size)) {
        p.set(x + px, y + py, ledge)
        continue
      }
      seen.length = 0
      count.length = 0
      let marked = 0
      for (let sy = 0; sy < SUB; sy++)
        for (let sx = 0; sx < SUB; sx++) {
          const c = logo.scene((px + (sx + 0.5) / SUB) * k, (py + (sy + 0.5) / SUB) * k)
          if (!c) continue
          marked++
          const i = seen.indexOf(c)
          if (i < 0) {
            seen.push(c)
            count.push(1)
          } else count[i]!++
        }
      let best = tile
      if (marked * 2 >= SUB * SUB) {
        let n = 0
        for (let i = 0; i < seen.length; i++)
          if (count[i]! > n) {
            n = count[i]!
            best = seen[i]!
          }
      }
      p.set(x + px, y + py, best)
    }
}

const pixCache = new Map<string, Pix>()

/** App `id`'s icon in its own Pix (cached): draw it with pixToCanvas, or blit it into other art. */
export function logoPix(id: AppId, size = 24): Pix {
  const key = `${id}|${size}`
  let p = pixCache.get(key)
  if (!p) {
    p = new Pix(size, size)
    paintLogo(p, id, size)
    pixCache.set(key, p)
  }
  return p
}

const urlCache = new Map<string, string>()

/** A data URL of app `id`'s 24 px icon, each pixel `scale` x `scale`, for an <img className="pix">. Page only. */
export function logoDataUrl(id: AppId, scale = 2): string {
  const key = `${id}|${scale}`
  let url = urlCache.get(key)
  if (!url) {
    url = pixToDataUrl(logoPix(id), scale)
    urlCache.set(key, url)
  }
  return url
}
