// The things that make the landmarks' insides themselves: the Dallas Farmers Market's stall signs, oyster bar,
// cheese case and bread racks; American Airlines Center's court lines; Oracle Park's glove and Coke bottle; City
// Hall's wedding arch and press cameras; The Landing's mailboxes, string lights and grill; the signs
// on YC's and SHACK15's walls. Conventions are in ./ART.md; registered in objects.ts.
import { type Color, Pix, hex, hueShade, mix, rgb, textWidth } from '../../../engine/art/pix'
import type { ObjectKind } from '../../../engine/types'
import { type SignCat, fitName, paintIcon } from './signs'

const OUT = rgb(28, 22, 38)
const shadow = (p: Pix, cx: number, cy: number, rx: number, ry: number, a = 60) => p.ellipse(cx, cy, rx, ry, rgb(0, 0, 0, a))

/** Signs hung on the wall band: the name, an icon, the board's colours. */
export const WALL_SIGNS: readonly { text: string; cat: SignCat | null; bg: string; fg: string }[] = [
  { text: 'BLUE BOTTLE', cat: 'coffee', bg: '#f4f4f0', fg: '#2a6fb5' },
  { text: 'HOG ISLAND OYSTER CO', cat: 'food', bg: '#1e3a4a', fg: '#e8f0f0' },
  { text: 'ACME BREAD', cat: 'bakery', bg: '#e8dcc0', fg: '#6a3a22' },
  { text: 'HUMPHRY SLOCOMBE', cat: 'bakery', bg: '#f2c8d8', fg: '#5a1e3a' },
  { text: 'HEATH CERAMICS', cat: 'shop', bg: '#2a2a2a', fg: '#f2ede4' },
  { text: 'CHEESE COUNTER', cat: 'grocery', bg: '#f0d878', fg: '#4a3a1a' },
  { text: 'SHACK15', cat: null, bg: '#111214', fg: '#f4e8c8' },
  { text: 'PROCUREMENT', cat: 'office', bg: '#1c2a4e', fg: '#e8d08a' },
  { text: 'PERMITS', cat: 'office', bg: '#1c2a4e', fg: '#e8d08a' },
  { text: 'OFFICE HOURS', cat: null, bg: '#f26522', fg: '#ffffff' },
  { text: 'DEMO DAY', cat: null, bg: '#f26522', fg: '#ffffff' },
  { text: 'MAKE SOMETHING PEOPLE WANT', cat: null, bg: '#f2efe8', fg: '#f26522' },
  { text: 'GARLIC FRIES', cat: 'food', bg: '#f07a2a', fg: '#1a1a1a' },
  { text: 'TEAM STORE', cat: 'shop', bg: '#1d428a', fg: '#ffc72c' },
  { text: 'WARRIORS', cat: null, bg: '#1d428a', fg: '#ffc72c' },
  { text: 'GIANTS', cat: null, bg: '#1a1a1a', fg: '#fd5a1e' },
  { text: 'THE LANDING', cat: 'home', bg: '#1c1f24', fg: '#ffffff' },
  { text: 'PITCH ROOM', cat: null, bg: '#3a2a20', fg: '#e8d8b0' },
  { text: 'PARTNERS', cat: null, bg: '#3a2a20', fg: '#e8d8b0' },
  { text: 'CHASE SUITE', cat: null, bg: '#1d5fae', fg: '#ffffff' },
  { text: 'SALESFORCE PARK', cat: null, bg: '#2e6a3a', fg: '#ffffff' },
  { text: 'BEER', cat: 'bar', bg: '#1e2a24', fg: '#f0c860' },
  { text: 'MAIL', cat: null, bg: '#5a5e66', fg: '#ffffff' },
  { text: 'POETRY ROOM', cat: 'books', bg: '#e8dcc0', fg: '#3a2a20' },
  { text: 'VESUVIO', cat: 'bar', bg: '#2a1a1a', fg: '#f2d060' },
  { text: 'BOUDIN BAKERY', cat: 'bakery', bg: '#f4ecd8', fg: '#b8282a' },
  { text: 'SOURDOUGH SINCE 1849', cat: null, bg: '#5a3a2a', fg: '#f4ecd8' },
  { text: 'INTERNET ARCHIVE', cat: 'books', bg: '#f2ece0', fg: '#3a3630' },
  { text: 'WAYBACK MACHINE', cat: null, bg: '#1e2a3a', fg: '#f2d060' },
  { text: 'COMMITTEE HEARING', cat: 'office', bg: '#2a2016', fg: '#e8d08a' },
  { text: 'PIER 70 WORKSHOPS', cat: null, bg: '#3a3a3e', fg: '#f0b040' },
  { text: 'PRESIDIO TRUST', cat: null, bg: '#2e4a3a', fg: '#f2ede4' },
  { text: 'U.S. ARMY', cat: null, bg: '#2e3a2a', fg: '#e8d08a' },
  { text: 'SMU Southwestern HEALTH', cat: 'health', bg: '#0a2a4a', fg: '#ffffff' },
  { text: 'NURSES STATION', cat: 'health', bg: '#e8f0f4', fg: '#0a3a6a' },
  { text: 'LONG-TERM STOCK EXCHANGE', cat: 'bank', bg: '#101a2a', fg: '#e8d08a' },
  { text: 'TUESDAY DINNER', cat: 'food', bg: '#f26522', fg: '#ffffff' },
  // venues: the big venues' halls and the real tenants OpenStreetMap lists inside them.
  { text: 'BOOK PASSAGE', cat: 'books', bg: '#1e3a2a', fg: '#f2ede4' },
  { text: 'FERRY PLAZA WINE MERCHANT', cat: null, bg: '#5a1e2a', fg: '#f2e0c8' },
  { text: 'IMPERIAL TEA COURT', cat: 'coffee', bg: '#8a2a1e', fg: '#f2d060' },
  { text: 'RECCHIUTI CONFECTIONS', cat: 'bakery', bg: '#2a1a14', fg: '#e8c88a' },
  { text: 'FAR WEST FUNGI', cat: 'grocery', bg: '#6a5a3a', fg: '#f4ecd8' },
  { text: 'RED BAY COFFEE', cat: 'coffee', bg: '#b8282a', fg: '#ffffff' },
  { text: 'MOSCONE NORTH', cat: null, bg: '#1a4a7a', fg: '#ffffff' },
  { text: 'MOSCONE SOUTH', cat: null, bg: '#1a4a7a', fg: '#ffffff' },
  { text: 'MOSCONE WEST', cat: null, bg: '#1a4a7a', fg: '#ffffff' },
  { text: 'REGISTRATION', cat: null, bg: '#f4f1e8', fg: '#1a4a7a' },
  { text: 'UNDER HOWARD ST', cat: null, bg: '#2a2e38', fg: '#f0c860' },
  { text: 'SALESFORCE TRANSIT CENTER', cat: null, bg: '#f2f4f4', fg: '#2a5a8a' },
  { text: 'PHILZ COFFEE', cat: 'coffee', bg: '#1e3a2a', fg: '#f2ede4' },
  { text: 'VENGA EMPANADAS', cat: 'food', bg: '#e8a020', fg: '#3a1a10' },
  { text: 'TYCOON KITCHEN', cat: 'food', bg: '#1a1a1a', fg: '#e8c040' },
  { text: 'MODI', cat: 'food', bg: '#f2ece0', fg: '#c0362c' },
  { text: 'BAREBOTTLE BREW CO', cat: 'bar', bg: '#2a2a2e', fg: '#f2c860' },
  { text: 'BUS DECK', cat: null, bg: '#2a5a8a', fg: '#ffffff' },
  { text: 'AC TRANSIT', cat: null, bg: '#2e7d4a', fg: '#ffffff' },
  { text: 'MUNI', cat: null, bg: '#b8282a', fg: '#ffffff' },
  { text: 'GOLDEN GATE TRANSIT', cat: null, bg: '#8a2a2a', fg: '#ffffff' },
  { text: 'GREYHOUND', cat: null, bg: '#2a4a8a', fg: '#ffffff' },
  { text: 'GIANTS DUGOUT STORE', cat: 'shop', bg: '#fd5a1e', fg: '#1a1a1a' },
  { text: 'MCCOVEY COVE', cat: null, bg: '#1e3a4a', fg: '#fd5a1e' },
  { text: 'WARRIORS SHOP', cat: 'shop', bg: '#1d428a', fg: '#ffc72c' },
  { text: 'TACO PRIMO', cat: 'food', bg: '#e8c02a', fg: '#2a1a10' },
  { text: 'BOX OFFICE', cat: null, bg: '#1a1a20', fg: '#ffc72c' },
  { text: 'EXPLORATORIUM', cat: null, bg: '#1a1a1a', fg: '#f26522' },
  { text: 'TINKERING STUDIO', cat: 'hardware', bg: '#f2c040', fg: '#1a1a1a' },
  { text: 'TACTILE DOME', cat: null, bg: '#2a2a3a', fg: '#e8e8f0' },
  { text: 'BAY OBSERVATORY', cat: null, bg: '#1e4a6a', fg: '#ffffff' },
  { text: 'SEISMIC JOINT CAFE', cat: 'coffee', bg: '#f26522', fg: '#ffffff' },
  { text: 'AFTER DARK', cat: 'bar', bg: '#1a1030', fg: '#e858c8' },
]
/** The variant of a wall sign by its text. */
export const signVariant = (text: string) => Math.max(0, WALL_SIGNS.findIndex((s) => s.text === text))

function wallSign(p: Pix, v: number): void {
  const s = WALL_SIGNS[((v % WALL_SIGNS.length) + WALL_SIGNS.length) % WALL_SIGNS.length]!
  const bg = hex(s.bg)
  const fg = hex(s.fg)
  // Two chains from the ceiling, the board under them.
  p.rect(10, 0, 1, 6, hex('#5a5a60'))
  p.rect(p.w - 11, 0, 1, 6, hex('#5a5a60'))
  p.rect(1, 6, p.w - 2, p.h - 7, hueShade(bg, 0.6))
  p.rect(2, 7, p.w - 4, p.h - 9, bg)
  p.rect(2, 7, p.w - 4, 1, hueShade(bg, 1.2))
  const icon = s.cat ? 13 : 0
  const fit = fitName(s.text, p.w - 10 - icon)
  if (s.cat) paintIcon(p, 5, Math.round(6 + (p.h - 6 - 11) / 2), s.cat, fg)
  if (!fit) return
  const lh = fit.scale * 5 + 2
  const ty = Math.round(7 + (p.h - 9 - fit.lines.length * lh + 2) / 2)
  fit.lines.forEach((l, i) => p.text(l, Math.round(5 + icon + (p.w - 10 - icon - textWidth(l, fit.scale)) / 2), ty + i * lh, fg, fit.scale))
}

function wallSignGlow(p: Pix, v: number): void {
  const s = WALL_SIGNS[((v % WALL_SIGNS.length) + WALL_SIGNS.length) % WALL_SIGNS.length]!
  const fit = fitName(s.text, p.w - 10 - (s.cat ? 13 : 0))
  if (!fit) return
  const icon = s.cat ? 13 : 0
  const lh = fit.scale * 5 + 2
  const ty = Math.round(7 + (p.h - 9 - fit.lines.length * lh + 2) / 2)
  const neon = mix(hex(s.fg), rgb(255, 255, 255), 0.35)
  fit.lines.forEach((l, i) => p.text(l, Math.round(5 + icon + (p.w - 10 - icon - textWidth(l, fit.scale)) / 2), ty + i * lh, neon, fit.scale))
}

/** A counter with a glass case: base, top, glass, and what's on display. */
function counter(p: Pix, w: number, wood: Color, display: (q: Pix) => void): void {
  shadow(p, w / 2, 44, w / 2 - 2, 4)
  p.rect(1, 22, w - 2, 22, wood)
  p.rect(1, 22, w - 2, 2, hueShade(wood, 1.25))
  for (let x = 6; x < w - 4; x += 10) p.rect(x, 26, 1, 16, hueShade(wood, 0.8))
  p.rect(1, 42, w - 2, 2, hueShade(wood, 0.6))
  // The case: glass over the goods.
  p.rect(3, 8, w - 6, 14, rgb(200, 225, 235, 110))
  display(p)
  p.rect(3, 8, w - 6, 1, rgb(240, 250, 255, 200))
  p.rect(3, 8, 1, 14, rgb(240, 250, 255, 160))
  p.outline(OUT)
}

/** The opening bell on its stand, brass and polished. */
function openingBell(p: Pix): void {
  shadow(p, 32, 58, 20, 4)
  p.rect(18, 40, 28, 18, hex('#5a3a28'))
  p.rect(18, 40, 28, 2, hex('#7a5238'))
  p.rect(28, 30, 8, 10, hex('#3a2a20'))
  // The bell: a dome with a lip, lit from the upper left.
  p.ellipse(32, 18, 12, 11, hex('#b8862a'))
  p.rect(20, 18, 25, 10, hex('#b8862a'))
  p.rect(18, 27, 29, 3, hex('#8a6420'))
  p.ellipse(28, 14, 4, 5, hex('#f2d27a'))
  p.rect(31, 4, 3, 4, hex('#5a4020'))
  p.rect(30, 30, 4, 3, hex('#4a3418'))
}

export const INTERIOR_PROPS: ObjectKind[] = [
  {
    id: 'stall_sign',
    name: 'Sign',
    foot: [2, 1],
    size: [64, 30],
    tags: ['wall'],
    variants: WALL_SIGNS.length,
    paint: (p, _f, v) => wallSign(p, v),
    glow: (p, _f, v) => wallSignGlow(p, v),
  },
  {
    id: 'stall_sign_wide',
    name: 'Sign',
    foot: [4, 1],
    size: [128, 32],
    tags: ['wall'],
    variants: WALL_SIGNS.length,
    paint: (p, _f, v) => wallSign(p, v),
    glow: (p, _f, v) => wallSignGlow(p, v),
  },
  {
    id: 'oyster_bar',
    name: 'Oyster bar',
    foot: [3, 1],
    size: [96, 46],
    use: 'eat',
    paint: (p) =>
      counter(p, 96, hex('#3a4a52'), (q) => {
        q.rect(4, 14, 88, 8, hex('#e8f4f8'))
        for (let x = 6; x < 90; x += 5) {
          q.ellipse(x + 2, 17, 2.4, 1.6, hex('#8a8a80'))
          q.ellipse(x + 2, 16.6, 1.4, 0.9, hex('#e8e0d0'))
        }
        for (let x = 10; x < 90; x += 20) q.rect(x, 12, 4, 2, hex('#e8d84a'))
      }),
  },
  {
    id: 'cheese_case',
    name: 'Cheese case',
    foot: [2, 1],
    size: [64, 46],
    use: 'shop',
    paint: (p) =>
      counter(p, 64, hex('#6a4a34'), (q) => {
        for (let x = 6; x < 58; x += 9) {
          q.ellipse(x + 3, 17, 4, 3, hex(['#f0d878', '#f4e8c0', '#e8b858', '#f2f0e0'][x % 4]!))
          q.rect(x + 3, 14, 4, 3, hex('#f8f0d0'))
        }
      }),
  },
  {
    id: 'bread_rack',
    name: 'Bread rack',
    foot: [2, 1],
    size: [64, 56],
    use: 'shop',
    paint: (p) => {
      shadow(p, 32, 54, 30, 3)
      const wood = hex('#8a5a3a')
      p.rect(2, 4, 3, 50, wood)
      p.rect(59, 4, 3, 50, wood)
      for (let y = 10; y < 52; y += 11) {
        p.rect(2, y + 8, 60, 2, hueShade(wood, 1.1))
        for (let x = 6; x < 58; x += 7) {
          p.ellipse(x + 3, y + 5, 3.4, 2.4, hex('#c88a48'))
          p.rect(x + 1, y + 4, 4, 1, hex('#e0aa68'))
        }
      }
      for (let x = 8; x < 56; x += 6) p.line(x, 2, x + 3, 10, hex('#d8a060'))
      p.outline(OUT)
    },
  },
  {
    id: 'ice_cream_case',
    name: 'Ice cream case',
    foot: [2, 1],
    size: [64, 46],
    use: 'eat',
    paint: (p) =>
      counter(p, 64, hex('#e8e8e4'), (q) => {
        for (let x = 6; x < 58; x += 8) q.rect(x, 14, 6, 7, hex(['#f2c8d8', '#5a3a2a', '#f4f0e0', '#a8d8a0', '#f0d870', '#c8a0d8'][(x / 8) % 6 | 0]!))
      }),
  },
  { id: 'opening_bell', name: 'The opening bell', foot: [2, 1], size: [64, 62], paint: (p) => openingBell(p), glow: (p) => p.ellipse(28, 14, 4, 5, rgb(255, 230, 160, 140)) },
  {
    id: 'court_lines',
    name: 'Court',
    foot: [11, 6],
    size: [352, 192],
    layer: 'floor',
    solid: false,
    paint: (p) => {
      const line = hex('#f4f2ea')
      const blue = hex('#1d428a')
      const gold = hex('#ffc72c')
      p.stroke(2, 2, 348, 188, line)
      p.vline(176, 2, 189, line)
      for (let a = 0; a < Math.PI * 2; a += 0.02) p.set(Math.round(176 + Math.cos(a) * 26), Math.round(96 + Math.sin(a) * 26), line)
      p.disc(176, 96, 14, blue)
      p.text('GSW', 170, 93, gold)
      // The keys and the three-point arcs, painted blue.
      for (const side of [0, 1]) {
        const x0 = side ? 348 - 60 : 2
        p.rect(x0, 66, 60, 60, blue)
        p.stroke(x0, 66, 60, 60, line)
        for (let a = -Math.PI / 2; a <= Math.PI / 2; a += 0.01) {
          const cx = side ? 330 : 22
          p.set(Math.round(cx + (side ? -1 : 1) * Math.cos(a) * 76), Math.round(96 + Math.sin(a) * 76), line)
        }
      }
    },
  },
  {
    id: 'giant_glove',
    name: 'The glove',
    foot: [2, 2],
    size: [64, 72],
    paint: (p) => {
      shadow(p, 32, 68, 28, 4)
      const leather = hex('#8a5a32')
      p.ellipse(32, 36, 26, 26, leather)
      p.ellipse(28, 32, 18, 18, hueShade(leather, 1.18))
      for (let i = 0; i < 4; i++) p.rect(10 + i * 11, 4, 9, 22, hueShade(leather, i % 2 ? 0.92 : 1.05))
      p.ellipse(32, 40, 10, 8, hex('#f2f0ea'))
      p.line(26, 37, 38, 43, hex('#c8302a'))
      p.line(26, 43, 38, 37, hex('#c8302a'))
      p.rect(28, 58, 8, 10, hex('#5a5a60'))
      p.outline(OUT)
    },
  },
  {
    id: 'coke_bottle',
    name: 'Coca-Cola bottle',
    foot: [1, 1],
    size: [32, 104],
    paint: (p) => {
      shadow(p, 16, 101, 14, 3)
      const red = hex('#c8202a')
      p.rect(9, 40, 14, 60, red)
      p.rect(11, 22, 10, 18, red)
      p.rect(13, 8, 6, 14, red)
      p.rect(12, 4, 8, 4, hex('#9a9a9a'))
      p.rect(9, 40, 3, 60, hueShade(red, 1.25))
      p.rect(9, 62, 14, 8, hex('#f4f2ea'))
      p.rect(9, 70, 14, 1, hueShade(red, 0.7))
      p.outline(OUT)
    },
  },
  {
    id: 'wedding_arch',
    name: 'Wedding arch',
    foot: [2, 1],
    size: [64, 72],
    solid: false,
    paint: (p) => {
      shadow(p, 32, 69, 28, 3)
      const white = hex('#f4f2ec')
      p.rect(6, 20, 4, 50, white)
      p.rect(54, 20, 4, 50, white)
      for (let a = Math.PI; a <= Math.PI * 2; a += 0.02) p.rect(Math.round(32 + Math.cos(a) * 24), Math.round(22 + Math.sin(a) * 18), 3, 3, white)
      for (let a = Math.PI; a <= Math.PI * 2; a += 0.18) {
        const x = Math.round(32 + Math.cos(a) * 24)
        const y = Math.round(22 + Math.sin(a) * 18)
        p.disc(x + 1, y + 1, 3, hex(['#f2a8c0', '#ffffff', '#f8d878', '#d84a6a'][Math.round(a * 10) % 4]!))
      }
      p.outline(OUT)
    },
  },
  {
    id: 'press_camera',
    name: 'TV camera',
    foot: [1, 1],
    size: [32, 52],
    paint: (p) => {
      shadow(p, 16, 49, 12, 3)
      const k = hex('#2a2a30')
      p.line(16, 30, 6, 49, k)
      p.line(16, 30, 26, 49, k)
      p.line(16, 30, 16, 49, k)
      p.rect(6, 14, 20, 14, k)
      p.rect(25, 17, 6, 8, hex('#4a4a52'))
      p.rect(8, 16, 6, 3, hex('#d8302a'))
      p.text('TV', 15, 21, hex('#f4f2ea'))
      p.outline(OUT)
    },
  },
  {
    id: 'string_lights',
    name: 'String lights',
    foot: [4, 1],
    size: [128, 24],
    tags: ['wall'],
    paint: (p) => {
      for (let x = 0; x < 128; x++) p.set(x, Math.round(6 + Math.sin((x / 128) * Math.PI) * 8), hex('#3a3a3a'))
      for (let x = 4; x < 128; x += 9) p.disc(x, Math.round(9 + Math.sin((x / 128) * Math.PI) * 8), 1.6, hex('#ffe8a8'))
    },
    glow: (p) => {
      for (let x = 4; x < 128; x += 9) p.disc(x, Math.round(9 + Math.sin((x / 128) * Math.PI) * 8), 2.4, hex('#fff2c8'))
    },
  },
  {
    id: 'bbq_grill',
    name: 'Grill',
    foot: [1, 1],
    size: [32, 40],
    use: 'cook',
    paint: (p) => {
      shadow(p, 16, 37, 13, 3)
      const k = hex('#2a2a30')
      p.ellipse(16, 18, 12, 8, k)
      p.rect(4, 18, 24, 6, k)
      p.rect(6, 15, 20, 2, hex('#6a6a70'))
      p.line(8, 24, 6, 37, k)
      p.line(24, 24, 26, 37, k)
      p.rect(10, 12, 2, 3, hex('#e8e0d0'))
      p.outline(OUT)
    },
  },
  {
    id: 'mailboxes',
    name: 'Mailboxes',
    foot: [2, 1],
    size: [64, 40],
    tags: ['wall'],
    paint: (p) => {
      const brass = hex('#b8984a')
      p.rect(2, 4, 60, 34, hueShade(brass, 0.7))
      for (let y = 6; y < 36; y += 7) for (let x = 4; x < 60; x += 8) {
        p.rect(x, y, 7, 6, brass)
        p.rect(x + 1, y + 1, 5, 1, hueShade(brass, 1.25))
        p.set(x + 5, y + 4, hex('#3a3a3a'))
      }
    },
  },
]
