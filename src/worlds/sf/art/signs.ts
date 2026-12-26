// What every business says about itself from the street: a big sign with its real name and an icon for
// what it is (a cup, a fork and knife, a pint, a dumbbell...) standing on the roof of a low building or
// over the shop of a tall one, and a shop window that shows what's inside (pastries, a coffee bar,
// racks of clothes, gym kit). Offices put their company's name on top; named apartment towers their
// own. Conventions are in ./ART.md; the building painter (buildings.ts) calls `signage` and
// `windowDisplay` on its marked `signs:` lines.
import { type Color, Pix, hex, hueShade, mix, rgb, textWidth, withAlpha } from '../../../engine/art/pix'
import { hash } from '../../../engine/math'
import { founderSign } from '../founder-spots'
import { mainSign } from '../main-streets'
import { type BillboardSpot, buildingBillboard } from './billboards'

type Glow = (g: Pix) => void

export type SignCat =
  | 'coffee'
  | 'bakery'
  | 'food'
  | 'bar'
  | 'gym'
  | 'shop'
  | 'grocery'
  | 'pharmacy'
  | 'bank'
  | 'office'
  | 'hotel'
  | 'cinema'
  | 'books'
  | 'salon'
  | 'laundry'
  | 'hardware'
  | 'tech'
  | 'health'
  | 'home'
  | 'bike'
  | 'car'

const CAT: Record<string, SignCat> = {
  cafe: 'coffee',
  boba: 'coffee',
  bakery: 'bakery',
  dessert: 'bakery',
  taqueria: 'food',
  restaurant: 'food',
  fine_dining: 'food',
  fish_market: 'food',
  market: 'grocery',
  bar: 'bar',
  night_club: 'bar',
  gym: 'gym',
  climbing: 'gym',
  yoga: 'gym',
  clothing: 'shop',
  furniture: 'shop',
  shop: 'shop',
  dispensary: 'shop',
  grocery: 'grocery',
  bodega: 'grocery',
  supermarket: 'grocery',
  pharmacy: 'pharmacy',
  bank: 'bank',
  office: 'office',
  startup_loft: 'office',
  coworking: 'office',
  vc_firm: 'office',
  law_firm: 'office',
  agency: 'office',
  recruiter: 'office',
  real_estate: 'office',
  accelerator: 'office',
  hotel: 'hotel',
  theater: 'cinema',
  cinema: 'cinema',
  bookstore: 'books',
  library: 'books',
  salon: 'salon',
  laundromat: 'laundry',
  hardware: 'hardware',
  auto_repair: 'car',
  gas_station: 'car',
  dealership: 'car',
  apple_store: 'tech',
  electronics: 'tech',
  clinic: 'health',
  hospital: 'health',
  apartments: 'home',
  bike_shop: 'bike',
}

/** What kind of sign a place kind hangs out, if any. */
export const signCat = (kind: string | undefined): SignCat | null => (kind ? (CAT[kind] ?? null) : null)

/** Board, letters, neon and the icon's colour for each kind of place. */
const STYLE: Record<SignCat, { bg: string; fg: string; neon: string; icon: string }> = {
  coffee: { bg: '#3e2a20', fg: '#f4e6c8', neon: '#ffd08a', icon: '#f4e6c8' },
  bakery: { bg: '#f2e6cc', fg: '#6a3a22', neon: '#ffe0a8', icon: '#c8843a' },
  food: { bg: '#a8302a', fg: '#fff4e0', neon: '#ffb07a', icon: '#fff4e0' },
  bar: { bg: '#1e2a24', fg: '#f0c860', neon: '#ffcf5a', icon: '#f0c860' },
  gym: { bg: '#1a1a1e', fg: '#f4e03a', neon: '#fff07a', icon: '#f4e03a' },
  shop: { bg: '#24304a', fg: '#ffffff', neon: '#bcd8ff', icon: '#ffffff' },
  grocery: { bg: '#2e6a3a', fg: '#ffffff', neon: '#b8ffb0', icon: '#ffd060' },
  pharmacy: { bg: '#f4f4f0', fg: '#c0302a', neon: '#ff8a8a', icon: '#2a9a4a' },
  bank: { bg: '#1c2a4e', fg: '#e8d08a', neon: '#ffe8a8', icon: '#e8d08a' },
  office: { bg: '#f2f2ee', fg: '#1e2430', neon: '#cfe4ff', icon: '#3a6ab8' },
  hotel: { bg: '#5a1e2a', fg: '#f0d48a', neon: '#ffe0a0', icon: '#f0d48a' },
  cinema: { bg: '#141416', fg: '#ff4a3a', neon: '#ff6a5a', icon: '#ffd060' },
  books: { bg: '#2e4a3a', fg: '#f2e8cc', neon: '#ffe8b0', icon: '#e8c060' },
  salon: { bg: '#f2d0dc', fg: '#6a2a4a', neon: '#ff9ad0', icon: '#6a2a4a' },
  laundry: { bg: '#d8ecf4', fg: '#1e4a6a', neon: '#a8e0ff', icon: '#1e4a6a' },
  hardware: { bg: '#c8302a', fg: '#ffffff', neon: '#ffb0a0', icon: '#ffffff' },
  tech: { bg: '#f0f0f2', fg: '#1a1a1e', neon: '#e8f0ff', icon: '#5a6a7a' },
  health: { bg: '#ffffff', fg: '#1e4a8a', neon: '#cfe4ff', icon: '#d8302a' },
  home: { bg: '#24262c', fg: '#f2ead8', neon: '#fff0d0', icon: '#d8b878' },
  bike: { bg: '#f4d03a', fg: '#1a1a1e', neon: '#fff07a', icon: '#1a1a1e' },
  car: { bg: '#2a4a8a', fg: '#ffffff', neon: '#bcd8ff', icon: '#ffffff' },
}

// ---------------------------------------------------------------- icons (11 x 11)

/** A small picture of what a place is, 11 x 11 pixels at (x, y). */
export function paintIcon(p: Pix, x: number, y: number, cat: SignCat, c: Color): void {
  const R = (dx: number, dy: number, w: number, h: number, col = c) => p.rect(x + dx, y + dy, w, h, col)
  const S = (dx: number, dy: number, col = c) => p.set(x + dx, y + dy, col)
  switch (cat) {
    case 'coffee':
      R(1, 4, 7, 6)
      R(8, 5, 2, 1)
      R(9, 5, 1, 3)
      R(8, 7, 2, 1)
      R(0, 10, 10, 1)
      S(3, 1)
      S(4, 2)
      S(5, 0)
      S(6, 1)
      break
    case 'bakery':
      // a croissant
      R(1, 6, 9, 3)
      R(2, 5, 7, 1)
      R(0, 7, 1, 2)
      R(10, 7, 1, 2)
      for (const dx of [3, 5, 7]) R(dx, 5, 1, 4, hueShade(c, 0.7))
      break
    case 'food':
      // fork and knife
      R(2, 0, 1, 4)
      R(4, 0, 1, 4)
      R(2, 3, 3, 2)
      R(3, 5, 1, 6)
      R(7, 0, 2, 6)
      R(8, 6, 1, 5)
      break
    case 'bar':
      // a pint with its head
      R(2, 3, 6, 7)
      R(2, 1, 6, 2, rgb(255, 255, 255))
      R(8, 4, 2, 1)
      R(9, 4, 1, 4)
      R(8, 7, 2, 1)
      R(2, 10, 6, 1, hueShade(c, 0.7))
      break
    case 'gym':
      // a dumbbell
      R(0, 3, 2, 5)
      R(2, 2, 2, 7)
      R(4, 5, 3, 1)
      R(7, 2, 2, 7)
      R(9, 3, 2, 5)
      break
    case 'shop':
      // a shopping bag
      R(1, 4, 9, 7)
      R(3, 1, 1, 3)
      R(7, 1, 1, 3)
      R(3, 1, 5, 1)
      break
    case 'grocery':
      // a basket of fruit
      R(1, 6, 9, 4)
      R(0, 5, 11, 1)
      p.disc(x + 3.5, y + 4, 2, hex('#d83a2a'))
      p.disc(x + 7, y + 3.5, 2, hex('#7ab83a'))
      break
    case 'pharmacy':
    case 'health':
      R(4, 1, 3, 9)
      R(1, 4, 9, 3)
      break
    case 'bank':
      R(0, 3, 11, 1)
      R(1, 2, 9, 1)
      R(3, 1, 5, 1)
      for (const dx of [1, 4, 7]) R(dx + 0, 4, 2, 5)
      R(0, 9, 11, 2)
      break
    case 'office':
    case 'tech':
      // a laptop
      R(1, 1, 9, 6)
      R(2, 2, 7, 4, mix(c, rgb(255, 255, 255), 0.55))
      R(0, 8, 11, 2)
      R(4, 8, 3, 1, hueShade(c, 0.7))
      break
    case 'hotel':
      // a bed
      R(0, 3, 1, 7)
      R(10, 6, 1, 4)
      R(1, 6, 9, 2)
      R(1, 4, 3, 2)
      R(4, 5, 6, 1)
      break
    case 'cinema':
      // a strip of film
      R(1, 2, 9, 7)
      for (const dx of [2, 5, 8]) {
        R(dx, 3, 1, 1, rgb(20, 20, 20))
        R(dx, 7, 1, 1, rgb(20, 20, 20))
      }
      break
    case 'books':
      R(1, 2, 4, 8)
      R(6, 2, 4, 8)
      R(5, 3, 1, 7)
      break
    case 'salon':
      // scissors
      p.disc(x + 2.5, y + 8, 2, c)
      p.disc(x + 8.5, y + 8, 2, c)
      p.line(x + 3, y + 6, x + 8, y + 0, c)
      p.line(x + 8, y + 6, x + 3, y + 0, c)
      break
    case 'laundry':
      // a washing machine
      R(1, 0, 9, 11)
      p.disc(x + 5.5, y + 6.5, 3, mix(c, rgb(255, 255, 255), 0.6))
      R(2, 1, 2, 1, mix(c, rgb(255, 255, 255), 0.6))
      break
    case 'hardware':
      // a hammer
      R(1, 1, 7, 3)
      R(4, 4, 2, 7)
      break
    case 'home':
      // a tower of flats
      R(2, 0, 7, 11)
      for (let dy = 1; dy < 10; dy += 3) for (const dx of [3, 6]) R(dx, dy, 2, 2, mix(c, rgb(255, 230, 160), 0.6))
      break
    case 'bike':
      p.disc(x + 2.5, y + 7.5, 2.5, c)
      p.disc(x + 8.5, y + 7.5, 2.5, c)
      p.line(x + 3, y + 7, x + 6, y + 3, c)
      p.line(x + 6, y + 3, x + 8, y + 7, c)
      break
    case 'car':
      R(1, 4, 9, 4)
      R(3, 2, 5, 2)
      p.disc(x + 3, y + 8.5, 1.5, rgb(20, 20, 24))
      p.disc(x + 8, y + 8.5, 1.5, rgb(20, 20, 24))
      break
  }
}

// ---------------------------------------------------------------- names that fit

const GENERIC = new Set(['THE', 'COFFEE', 'CAFE', 'CAFÉ', 'BAKERY', 'RESTAURANT', 'BAR', 'Dallas', 'COMPANY', 'CO', 'CO.', '&', 'AND', 'INC', 'INC.', 'LLC', 'KITCHEN', 'SHOP', 'STORE', 'HQ', 'ROASTERS', 'ROASTERY', 'TAQUERIA', 'BAKESHOP', 'GRILL', 'TAVERN', 'SALOON', 'LOUNGE', 'PUB', 'CENTER', 'STUDIO', 'STUDIOS'])

/** A name as sign letters: plain capitals the 3x5 font has, no apostrophe clutter. */
const letters = (s: string) =>
  s
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/[^A-Z0-9 &'!.+\-/]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * How a name fits a sign `maxW` pixels wide: big letters if it can, dropping generic words, two lines, then
 * small letters. `tall`: two lines of the biggest letters come before one line of smaller ones.
 */
export function fitName(name: string, maxW: number, maxLines = 2, maxScale = 2, tall = false): { lines: string[]; scale: number } | null {
  const full = letters(name)
  if (!full) return null
  const words = full.split(' ')
  // Generic words go only if what's left still says something ("LA TAQUERIA" stays whole, never "LA").
  const kept = words.filter((w) => !GENERIC.has(w)).join(' ')
  const short = kept.length >= 4 ? kept : full
  const tries: [string, number][] = [...(maxScale >= 3 ? ([[full, 3], [short, 3]] as [string, number][]) : []), [full, 2], [short, 2]]
  if (tall && maxScale >= 3 && maxLines > 1) {
    for (const [t, scale] of tries.slice(0, 2)) if (textWidth(t, scale) <= maxW) return { lines: [t], scale }
    for (const t of [full, short]) {
      const two = splitTwo(t)
      if (two && two.every((l) => textWidth(l, 3) <= maxW)) return { lines: two, scale: 3 }
    }
  }
  for (const [t, scale] of tries) if (textWidth(t, scale) <= maxW) return { lines: [t], scale }
  if (maxLines > 1) {
    const two = splitTwo(short)
    if (two && two.every((l) => textWidth(l, 2) <= maxW)) return { lines: two, scale: 2 }
  }
  if (textWidth(short, 1) <= maxW) return { lines: [short], scale: 1 }
  if (maxLines > 1) {
    const two = splitTwo(short)
    if (two && two.every((l) => textWidth(l, 1) <= maxW)) return { lines: two, scale: 1 }
  }
  // Last resort: the first word, cut at a whole letter.
  let t = short.split(' ')[0]!
  while (t.length > 2 && textWidth(t, 1) > maxW) t = t.slice(0, -1)
  return textWidth(t, 1) <= maxW ? { lines: [t], scale: 1 } : null
}

function splitTwo(s: string): [string, string] | null {
  const w = s.split(' ')
  if (w.length < 2) return null
  let best: [string, string] | null = null
  let score = Infinity
  for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i).join(' ')
    const b = w.slice(i).join(' ')
    const sc = Math.max(a.length, b.length)
    if (sc < score) ((score = sc), (best = [a, b]))
  }
  return best
}

// ---------------------------------------------------------------- the big sign

export interface SignOpts {
  name: string
  cat: SignCat
  /** Sprite size and the facade's top (the roof's front edge). */
  W: number
  H: number
  T: number
  floors: number
  /** Override colours (a brand's). */
  bg?: Color
  fg?: Color
  neon?: Color
  seed: number
  /** Something signed stands right behind: one line of big letters at most, never a two-line board of them. */
  low?: boolean
}

/**
 * The board itself: name (one or two lines) and icon, lit at night. Returns its size or null if nothing fits.
 * `tall`: a street sign that may stack two lines of its biggest letters, and drops its icon when that buys bigger ones.
 */
export function paintBoard(p: Pix, glow: Glow[], name: string, cat: SignCat | null, cx: number, bottom: number, maxW: number, col: { bg: Color; fg: Color; neon: Color; icon: Color }, maxScale = 2, tall = false): [number, number, number, number] | null {
  let icon = cat ? 13 : 0
  let fit = fitName(name, maxW - icon - 8, 2, maxScale, tall)
  if (tall && icon && (!fit || fit.scale < maxScale)) {
    const bare = fitName(name, maxW - 8, 2, maxScale, tall)
    if (bare && (!fit || bare.scale > fit.scale)) ((fit = bare), (icon = 0), (cat = null))
  }
  if (!fit) return null
  const lh = fit.scale * 5 + (fit.scale >= 2 ? 3 : 2)
  const tw = Math.max(...fit.lines.map((l) => textWidth(l, fit.scale)))
  const w = Math.min(maxW, tw + icon + 8)
  const h = Math.max(cat ? 15 : 0, fit.lines.length * lh + 5)
  const x = Math.round(cx - w / 2)
  const y = Math.round(bottom - h)
  p.rect(x + 1, y + 1, w, h, rgb(0, 0, 0, 70))
  p.rect(x, y, w, h, col.bg)
  p.rect(x, y, w, 1, hueShade(col.bg, 1.25))
  p.rect(x, y + h - 1, w, 1, hueShade(col.bg, 0.6))
  p.rect(x, y, 1, h, hueShade(col.bg, 1.15))
  p.rect(x + w - 1, y, 1, h, hueShade(col.bg, 0.7))
  if (cat) paintIcon(p, x + 4, y + Math.round((h - 11) / 2), cat, col.icon)
  const tx = x + 4 + icon
  const ty = y + Math.round((h - fit.lines.length * lh + (lh - fit.scale * 5)) / 2)
  fit.lines.forEach((l, i) => {
    const lx = tx + Math.round((w - icon - 8 - textWidth(l, fit.scale)) / 2)
    p.text(l, lx, ty + i * lh, col.fg, fit.scale)
  })
  glow.push((g) => {
    // Backlit: a soft fill inside the frame, the letters and the icon bright on it.
    g.rect(x + 1, y + 1, w - 2, h - 2, withAlpha(mix(col.bg, col.neon, 0.25), 90))
    if (cat) paintIcon(g, x + 4, y + Math.round((h - 11) / 2), cat, col.neon)
    fit.lines.forEach((l, i) => g.text(l, tx + Math.round((w - icon - 8 - textWidth(l, fit.scale)) / 2), ty + i * lh, col.neon, fit.scale))
  })
  return [x, y, w, h]
}

/**
 * A building's sign: on the roof of a low building (on two legs at the roof's front edge), across the
 * top of a tower, or over the shop of a tall building whose ground floor is the business.
 */
export function signage(p: Pix, glow: Glow[], o: SignOpts): void {
  const st = STYLE[o.cat]
  // A place everyone knows wears its own colours (founder-spots.ts, main-streets.ts).
  const own = founderSign(o.name) ?? mainSign(o.name)
  const bg = o.bg ?? (own ? hex(own[0]) : undefined)
  const fg = o.fg ?? (own ? hex(own[1]) : undefined)
  const col = { bg: bg ?? hex(st.bg), fg: fg ?? hex(st.fg), neon: o.neon ?? (fg ? mix(fg, hex('#ffffff'), 0.35) : hex(st.neon)), icon: fg ?? hex(st.icon) }
  const maxW = o.W - 6
  if (maxW < 24) return
  const onTop = o.floors <= 3 || o.cat === 'office' || o.cat === 'home' || o.cat === 'hotel' || o.cat === 'health'
  if (onTop) {
    // Stands on the roof just behind the parapet; legs down to the roof.
    const bottom = o.T - 3
    const box = paintBoard(p, glow, o.name, o.cat === 'home' ? null : o.cat, o.W / 2, bottom, maxW, col, 3, !o.low)
    if (!box) return
    const [x, , w] = box
    for (const lx of [x + 4, x + w - 6]) {
      p.rect(lx, bottom, 2, 3, hex('#3a3c42'))
      p.set(lx, bottom, hex('#5a5e66'))
    }
    return
  }
  // A band over the shop, under the first-floor windows: one line, as big as fits.
  paintBoard(p, glow, o.name, o.cat, o.W / 2, o.H - 30, Math.min(maxW, 180), col, 3)
}

// ---------------------------------------------------------------- shop windows

/** What shows through a shop window for each kind of place; false when it has nothing special (the painter's own then). */
export function windowDisplay(p: Pix, glow: Glow[], x: number, y: number, w: number, h: number, kind: string | undefined, seed: number): boolean {
  const cat = signCat(kind)
  if (!cat || cat === 'books' || cat === 'home') return false
  const n = (i: number) => hash(seed, i, x) % 1000 / 1000
  const warm = rgb(255, 214, 140, 150)
  const back = cat === 'bar' || cat === 'cinema' ? hex('#2a2230') : cat === 'gym' ? hex('#3a3a40') : cat === 'pharmacy' || cat === 'health' || cat === 'tech' || cat === 'laundry' || cat === 'office' || cat === 'bank' ? hex('#e8ecef') : hex('#7a6450')
  p.rect(x, y, w, h, back)
  const floor = y + h - 4
  switch (cat) {
    case 'coffee': {
      // The coffee bar: a chalk menu, the espresso machine, cups, pendant lamps.
      p.rect(x + 1, y + 1, Math.min(w - 2, 14), 5, hex('#2a2a2a'))
      for (let i = 0; i < 3; i++) p.rect(x + 2, y + 2 + i * 1, Math.min(w - 4, 10) - i * 2, 1, i % 2 ? hex('#c8c8c0') : hex('#e8e8e0'))
      p.rect(x, floor, w, 4, hex('#5a3a28'))
      p.rect(x, floor, w, 1, hex('#8a5a3a'))
      p.rect(x + 3, floor - 5, 6, 5, hex('#c8ccd0'))
      p.rect(x + 3, floor - 5, 6, 1, hex('#e8ecf0'))
      p.rect(x + 4, floor - 2, 1, 2, hex('#2a2a2a'))
      for (let cx = x + 12; cx < x + w - 2; cx += 4) {
        p.rect(cx, floor - 2, 2, 2, hex('#f4f2ec'))
        p.set(cx + 1, floor - 3, hex('#d8d4cc'))
      }
      for (let lx = x + 6; lx < x + w; lx += 9) {
        p.rect(lx, y, 1, 3, hex('#2a2a2a'))
        p.rect(lx - 1, y + 3, 3, 1, hex('#f4d27a'))
      }
      break
    }
    case 'bakery': {
      // Tiers of croissants, a basket of baguettes, pink boxes.
      for (let ty = y + 4; ty < floor; ty += 5) {
        p.rect(x + 1, ty + 3, w - 2, 1, hex('#c8ccd0'))
        for (let cx = x + 2; cx < x + w - 4; cx += 4) {
          p.rect(cx, ty + 1, 3, 2, hex('#d89a48'))
          p.set(cx + 1, ty, hex('#e8b868'))
          p.set(cx, ty + 2, hex('#b8783a'))
        }
      }
      p.rect(x, floor, w, 4, hex('#e8dcc8'))
      if (w > 14) {
        p.rect(x + w - 6, floor - 6, 4, 6, hex('#a8784a'))
        for (const bx of [x + w - 6, x + w - 4]) p.rect(bx, floor - 9, 1, 4, hex('#e0b070'))
        p.rect(x + 2, floor - 3, 5, 3, hex('#f2a8c0'))
      }
      break
    }
    case 'food': {
      // Tables with plates and diners under warm pendant lights.
      p.rect(x, floor, w, 4, hex('#6a4a34'))
      for (let tx = x + 2; tx < x + w - 6; tx += 9) {
        p.rect(tx, floor - 3, 6, 1, hex('#e8e0d0'))
        p.rect(tx + 2, floor - 2, 1, 2, hex('#3a2a20'))
        p.disc(tx - 1, floor - 6, 1.5, hex(['#e8c4a0', '#b8865a', '#8a5a3a'][Math.floor(n(tx) * 3)]!))
        p.rect(tx - 2, floor - 5, 3, 3, hex(['#c04a3a', '#3a5a9a', '#e6c26a', '#2f6a4a'][Math.floor(n(tx + 1) * 4)]!))
        p.disc(tx + 2.5, floor - 4, 1, hex('#f4f2ec'))
        p.rect(tx + 3, y, 1, 3, hex('#2a2a2a'))
        p.rect(tx + 2, y + 3, 3, 1, hex('#f4d27a'))
      }
      break
    }
    case 'bar': {
      // The back bar: shelves of bottles, taps, the bar top.
      for (let ty = y + 2; ty < floor - 4; ty += 4) {
        p.rect(x, ty + 3, w, 1, hex('#5a3a22'))
        for (let bx = x + 1; bx < x + w - 1; bx += 2) p.rect(bx, ty + (bx % 3 === 0 ? 0 : 1), 1, 3 - (bx % 3 === 0 ? 0 : 1), hex(['#3a7a4a', '#8a5a2a', '#c8a040', '#6a2a2a', '#a8c8d8'][Math.floor(n(bx) * 5)]!))
      }
      p.rect(x, floor, w, 4, hex('#4a2a1a'))
      p.rect(x, floor, w, 1, hex('#8a5a3a'))
      for (let tx = x + 4; tx < x + w - 2; tx += 6) p.rect(tx, floor - 3, 1, 3, hex('#d8c070'))
      break
    }
    case 'gym': {
      // A dumbbell rack, a treadmill, someone lifting, the mirror wall.
      p.rect(x, y, w, 3, hex('#8aa0b0'))
      p.rect(x, floor, w, 4, hex('#2a2a2e'))
      for (let dx = x + 2; dx < x + Math.min(w - 2, 14); dx += 3) {
        p.rect(dx, floor - 2, 2, 2, hex('#1a1a1a'))
        p.rect(dx, floor - 3, 2, 1, hex('#5a5a60'))
      }
      if (w > 18) {
        p.rect(x + w - 9, floor - 3, 7, 2, hex('#1a1a1a'))
        p.rect(x + w - 3, floor - 7, 1, 5, hex('#5a5a60'))
        p.rect(x + w - 6, floor - 8, 2, 4, hex('#d83a6a'))
        p.disc(x + w - 5, floor - 9.5, 1.2, hex('#e8c4a0'))
        p.rect(x + w - 9, floor - 9, 7, 1, hex('#a8a8b0'))
      }
      break
    }
    case 'shop': {
      // Racks of clothes and a mannequin.
      p.rect(x + 1, y + 3, w - 2, 1, hex('#c8ccd2'))
      for (let cx = x + 2; cx < x + w - 3; cx += 3) {
        const cl = hex(['#d47aa0', '#2f3b52', '#e7c34b', '#f2f0ea', '#4f7d4a', '#b84a3a'][Math.floor(n(cx) * 6)]!)
        p.rect(cx, y + 4, 2, 6 + Math.floor(n(cx + 7) * 4), cl)
      }
      if (w > 14) {
        p.disc(x + w - 4, floor - 9, 1.5, hex('#e8e0d8'))
        p.rect(x + w - 5, floor - 7, 3, 5, hex('#2a2a30'))
        p.rect(x + w - 4, floor - 2, 1, 2, hex('#8a8a90'))
      }
      p.rect(x, floor, w, 4, hex('#c8b8a0'))
      break
    }
    case 'grocery': {
      // Crates of produce in front, shelves of cans behind.
      for (let ty = y + 2; ty < floor - 5; ty += 4) {
        p.rect(x, ty + 3, w, 1, hex('#a8a8a8'))
        for (let cx = x + 1; cx < x + w - 1; cx += 2) p.rect(cx, ty + 1, 1, 2, hex(['#c8302a', '#e8c04a', '#2a6ab8', '#f2f0ea'][Math.floor(n(cx + ty) * 4)]!))
      }
      for (let cx = x; cx < x + w - 4; cx += 6) {
        p.rect(cx, floor - 1, 5, 5, hex('#a07a52'))
        const f = hex(['#d83a2a', '#f09a2a', '#7ab83a', '#e8d04a', '#8a2a6a'][Math.floor(n(cx) * 5)]!)
        p.rect(cx, floor - 2, 5, 2, f)
      }
      break
    }
    case 'pharmacy':
    case 'health': {
      // White shelves of little boxes and the green (or red) cross.
      for (let ty = y + 3; ty < floor; ty += 4) {
        p.rect(x, ty + 3, w, 1, hex('#c8ccd0'))
        for (let cx = x + 1; cx < x + w - 1; cx += 3) p.rect(cx, ty + 1, 2, 2, hex(['#2a6ab8', '#d8302a', '#f2f0ea', '#2a9a4a', '#e8c04a'][Math.floor(n(cx + ty) * 5)]!))
      }
      const cc = cat === 'pharmacy' ? hex('#2a9a4a') : hex('#d8302a')
      p.rect(x + 2, y + 1, 7, 7, hex('#ffffff'))
      p.rect(x + 4, y + 2, 3, 5, cc)
      p.rect(x + 3, y + 3, 5, 3, cc)
      break
    }
    case 'bank': {
      // A counter and a row of cash machines.
      p.rect(x, floor - 3, w, 7, hex('#3a4a6a'))
      p.rect(x, floor - 3, w, 1, hex('#e8d08a'))
      for (let cx = x + 2; cx < x + w - 5; cx += 8) {
        p.rect(cx, y + 3, 5, 7, hex('#5a6470'))
        p.rect(cx + 1, y + 4, 3, 2, hex('#7ae0a0'))
      }
      break
    }
    case 'office':
    case 'tech': {
      // Desks with laptops and monitors.
      for (let tx = x + 1; tx < x + w - 6; tx += 8) {
        p.rect(tx, floor - 2, 7, 2, hex(cat === 'tech' ? '#d8d0c0' : '#c8b89a'))
        p.rect(tx + 1, floor - 6, 5, 4, hex('#2a2c30'))
        p.rect(tx + 2, floor - 5, 3, 2, hex('#8ab0e0'))
      }
      p.rect(x, floor, w, 4, hex('#9aa0a6'))
      break
    }
    case 'hotel': {
      // The lobby: a reception desk, a chandelier, a plant.
      p.rect(x, floor, w, 4, hex('#7a2a2a'))
      p.rect(x + 2, floor - 4, Math.min(12, w - 4), 4, hex('#5a3a2a'))
      p.rect(x + 2, floor - 4, Math.min(12, w - 4), 1, hex('#e8d08a'))
      p.disc(x + w / 2, y + 3, 2, hex('#f4e0a0'))
      if (w > 16) p.disc(x + w - 4, floor - 4, 2.5, hex('#3a6a3a'))
      break
    }
    case 'cinema': {
      // Lit posters.
      for (let cx = x + 2; cx < x + w - 6; cx += 8) {
        p.rect(cx, y + 2, 6, 9, hex(['#c83a2a', '#2a4a9a', '#e8b02a', '#3a7a4a'][Math.floor(n(cx) * 4)]!))
        p.rect(cx, y + 2, 6, 1, hex('#f4e0a0'))
      }
      p.rect(x, floor, w, 4, hex('#5a1e1e'))
      break
    }
    case 'salon': {
      p.rect(x, floor, w, 4, hex('#e8e0e4'))
      for (let cx = x + 2; cx < x + w - 6; cx += 9) {
        p.rect(cx, y + 2, 6, 7, hex('#c8dce8'))
        p.rect(cx + 1, floor - 5, 4, 3, hex('#2a2a2e'))
        p.rect(cx + 2, floor - 2, 1, 2, hex('#8a8a90'))
      }
      break
    }
    case 'laundry': {
      // A row of washers with round doors.
      for (let cx = x + 1; cx < x + w - 6; cx += 7) {
        p.rect(cx, floor - 8, 6, 8, hex('#f4f4f2'))
        p.disc(cx + 3, floor - 4, 2, hex('#6a9ac8'))
        p.rect(cx, floor - 8, 6, 1, hex('#c8ccd0'))
      }
      p.rect(x, floor, w, 4, hex('#b8c0c8'))
      break
    }
    case 'hardware': {
      // Tools on a pegboard.
      p.rect(x, y, w, floor - y, hex('#c8a878'))
      for (let cx = x + 2; cx < x + w - 2; cx += 4) p.rect(cx, y + 2 + Math.floor(n(cx) * 3), 1, 5, hex(['#c8302a', '#2a2a2e', '#e8c04a', '#2a6ab8'][Math.floor(n(cx + 3) * 4)]!))
      p.rect(x, floor, w, 4, hex('#6a5a4a'))
      break
    }
    case 'bike':
    case 'car': {
      for (let cx = x + 3; cx < x + w - 6; cx += 9) {
        p.disc(cx, floor - 2, 2, hex('#1a1a1e'))
        p.disc(cx + 5, floor - 2, 2, hex('#1a1a1e'))
        p.line(cx, floor - 2, cx + 3, floor - 6, hex(cat === 'bike' ? '#d8302a' : '#2a4a8a'))
        p.line(cx + 3, floor - 6, cx + 5, floor - 2, hex(cat === 'bike' ? '#d8302a' : '#2a4a8a'))
      }
      p.rect(x, floor, w, 4, hex('#8a8a90'))
      break
    }
  }
  // The glass: a sky sheen and a glint.
  p.rect(x, y, w, 2, rgb(160, 190, 220, 90))
  for (let i = 0; i < 3; i++) p.set(x + w - 3 - i, y + 2 + i, rgb(220, 235, 250, 160))
  glow.push((g) => g.rect(x, y, w, h, cat === 'bar' || cat === 'cinema' ? rgb(255, 170, 110, 120) : cat === 'pharmacy' || cat === 'health' || cat === 'tech' || cat === 'laundry' || cat === 'office' ? rgb(230, 240, 255, 150) : warm))
  return true
}

// ---------------------------------------------------------------- one call from the building painter

/** What a building's look carries for its signs (fields on BuildingLook). */
interface SignLook {
  kind?: string
  title?: string
  sign?: string
  floors: number
  style: string
  seed: number
  billboard?: BillboardSpot
}

/** Everything a building says outside: its billboard (if it carries one), then its sign. */
export function streetSigns(p: Pix, glow: Glow[], look: SignLook, W: number, H: number, T: number, F: number): void {
  if (look.billboard) buildingBillboard(p, glow, look.billboard, W, T, F)
  const cat = signCat(look.kind)
  const name = look.title
  if (!cat || !name) return
  // Homes say their name only when they have one (the named towers and complexes).
  if (cat === 'home' && !look.title) return
  signage(p, glow, { name, cat, W, H, T, floors: look.floors, seed: look.seed })
}
