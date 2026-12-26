// Dallas's tech billboards: the bulletins along I-35, the 80 and the 280, over King Street
// and at DART Red Line, on the Deep Ellum, Old East Dallas and Old East Dallas rooftops, and an LED board or two that cycles.
// Real companies and products, each with its own colours and a short line in the spirit of the
// billboards that make I-35 famous; no people, no real logos (the brand set in the pixel font with
// a plain mark). Painted onto building roofs and walls through the building painter's `signs:` hook,
// and placed as props (`BILLBOARDS`) along the freeways.
import { Pix, hex, hueShade, mix, rgb, textWidth, withAlpha } from '../../../engine/art/pix'
import { hash } from '../../../engine/math'
import type { ObjectKind } from '../../../engine/types'

type Glow = (g: Pix) => void

export interface TechAd {
  brand: string
  bg: string
  fg: string
  accent: string
  /** Two short lines (14 letters each fit a roadside board). */
  lines: readonly [string, string]
}

export const TECH_ADS: readonly TechAd[] = [
  { brand: 'CLAUDE', bg: '#d97757', fg: '#faf7f0', accent: '#1f1e1d', lines: ['SHIP THE PR.', 'SKIP STANDUP.'] },
  { brand: 'NOTION', bg: '#ffffff', fg: '#111111', accent: '#111111', lines: ['YOUR WIKI,', 'FINALLY READ.'] },
  { brand: 'STRIPE', bg: '#635bff', fg: '#ffffff', accent: '#00d4ff', lines: ['SEVEN LINES', 'OF CODE. GO.'] },
  { brand: 'RAMP', bg: '#1a1a1a', fg: '#e8f25a', accent: '#e8f25a', lines: ['SPEND LESS.', 'CLOSE FASTER.'] },
  { brand: 'BREX', bg: '#111111', fg: '#ffffff', accent: '#ff6b2c', lines: ['THE CARD YOUR', 'CFO LIKES.'] },
  { brand: 'RIPPLING', bg: '#4a1d36', fg: '#ffc726', accent: '#ffc726', lines: ['HIRED MONDAY.', 'PAID FRIDAY.'] },
  { brand: 'VANTA', bg: '#5b2ee8', fg: '#ffffff', accent: '#c8f0ff', lines: ['SOC 2 BEFORE', 'YOUR SERIES A.'] },
  { brand: 'RETOOL', bg: '#f5f3ee', fg: '#1a1a1a', accent: '#3d63dd', lines: ['TOOLS BUILT', 'BY LUNCH.'] },
  { brand: 'LINEAR', bg: '#08090a', fg: '#f7f8f8', accent: '#5e6ad2', lines: ['ISSUES,', 'BUT FAST.'] },
  { brand: 'VERCEL', bg: '#000000', fg: '#ffffff', accent: '#ffffff', lines: ['GIT PUSH.', "IT'S LIVE."] },
  { brand: 'SUPABASE', bg: '#1c1c1c', fg: '#3ecf8e', accent: '#3ecf8e', lines: ['POSTGRES', 'BY SUNDAY.'] },
  { brand: 'DATADOG', bg: '#632ca6', fg: '#ffffff', accent: '#e0c8ff', lines: ['SEE IT ALL.', 'PAGE NO ONE.'] },
  { brand: 'CLOUDFLARE', bg: '#ffffff', fg: '#1a1a1a', accent: '#f38020', lines: ['STILL UP', 'WHILE YOU NAP.'] },
  { brand: 'MERCURY', bg: '#171b2c', fg: '#e8ecf8', accent: '#8aa0ff', lines: ['BANKING FOR', 'FOUNDERS.'] },
  { brand: 'GUSTO', bg: '#f45d48', fg: '#ffffff', accent: '#ffe0d8', lines: ['PAYROLL,', 'MINUS TEARS.'] },
  { brand: 'DEEL', bg: '#1c4ed8', fg: '#ffffff', accent: '#ffd23f', lines: ['HIRE IN 150', 'COUNTRIES.'] },
  { brand: 'FIGMA', bg: '#1e1e1e', fg: '#ffffff', accent: '#a259ff', lines: ['DESIGN IT.', 'SHIP IT.'] },
  { brand: 'GITHUB', bg: '#0d1117', fg: '#f0f6fc', accent: '#3fb950', lines: ['COMMIT EARLY.', 'PUSH OFTEN.'] },
  { brand: 'PERPLEXITY', bg: '#1f6f78', fg: '#ffffff', accent: '#c8f0f0', lines: ['ASK ANYTHING.', 'CITE IT ALL.'] },
  { brand: 'CURSOR', bg: '#0a0a0a', fg: '#ffffff', accent: '#8a8a8a', lines: ['TAB. TAB. TAB.', 'SHIPPED.'] },
  { brand: 'SNOWFLAKE', bg: '#29b5e8', fg: '#ffffff', accent: '#ffffff', lines: ['ALL YOUR DATA,', 'ONE COLD PLACE.'] },
  { brand: 'OKTA', bg: '#00297a', fg: '#ffffff', accent: '#7ab8ff', lines: ['ONE LOGIN.', 'NO STICKIES.'] },
  { brand: 'PLAID', bg: '#111111', fg: '#ffffff', accent: '#ffffff', lines: ['ANY BANK.', 'ONE API.'] },
  { brand: 'SLACK', bg: '#4a154b', fg: '#ffffff', accent: '#ecb22e', lines: ['LESS EMAIL.', 'MORE EMOJI.'] },
  { brand: 'WAYMO', bg: '#e8f6f4', fg: '#0b3d3a', accent: '#00b39b', lines: ['NOBODY AT', 'THE WHEEL.'] },
  { brand: 'FREEBUFF', bg: '#12131a', fg: '#f4f2ea', accent: '#ffcf3a', lines: ['A FREE AI', 'CODING AGENT.'] },
]

const ad = (v: number) => TECH_ADS[((v % TECH_ADS.length) + TECH_ADS.length) % TECH_ADS.length]!

/** The ad itself in a w x h box at (x, y): a band in the accent colour, the brand big, the two lines. */
export function paintAd(p: Pix, x: number, y: number, w: number, h: number, v: number, glow?: Glow[]): void {
  const a = ad(v)
  const bg = hex(a.bg)
  const fg = hex(a.fg)
  const ac = hex(a.accent)
  p.gradV(x, y, w, h, hueShade(bg, 1.06), hueShade(bg, 0.94), 3)
  p.rect(x, y, w, 2, ac)
  // Brand: as big as fits (4, 3, 2 or 1) with room under it for the line, set after a plain square mark.
  const line = Math.max(...a.lines.map((l) => textWidth(l, 1)))
  let bs = 4
  while (bs > 1 && (textWidth(a.brand, bs) + bs * 4 + 2 > w - 6 || h < bs * 5 + 8 + (line * 2 <= w - 6 ? 26 : 14))) bs--
  const bw = textWidth(a.brand, bs) + bs * 4 + 2
  const bx = x + Math.round((w - bw) / 2)
  const by = y + 4
  p.rect(bx, by, bs * 3, bs * 5, ac)
  p.rect(bx + bs, by + bs, bs, bs * 3, bg)
  p.text(a.brand, bx + bs * 4 + 2, by, fg, bs)
  // The line: as big as both halves fit under the brand (3, 2 or 1).
  let ls = 3
  while (ls > 1 && (Math.max(...a.lines.map((l) => textWidth(l, ls))) > w - 6 || h < by - y + bs * 5 + 4 + 2 * (ls * 5 + 3) + 2)) ls--
  const lh = ls * 5 + (ls >= 2 ? 3 : 2)
  const ly = Math.max(by + bs * 5 + 4, y + h - 4 - lh * 2)
  a.lines.forEach((l, i) => {
    const lx = x + Math.round((w - textWidth(l, ls)) / 2)
    p.text(l, lx + 1, ly + i * lh + 1, mix(bg, rgb(0, 0, 0), 0.35), ls)
    p.text(l, lx, ly + i * lh, fg, ls)
  })
  glow?.push((g) => {
    g.rect(x, y, w, h, withAlpha(mix(bg, rgb(255, 250, 235), 0.35), 96))
    g.text(a.brand, bx + bs * 4 + 2, by, mix(fg, rgb(255, 255, 255), 0.3), bs)
    a.lines.forEach((l, i) => g.text(l, x + Math.round((w - textWidth(l, ls)) / 2), ly + i * lh, mix(fg, rgb(255, 255, 255), 0.3), ls))
  })
}

// ---------------------------------------------------------------- on buildings

/** Which ad a building carries and where (roof or wall). */
export interface BillboardSpot {
  ad: number
  on: 'roof' | 'wall'
}

/** A billboard standing on a flat roof (its board facing the street), or a wallscape across the upper facade. */
export function buildingBillboard(p: Pix, glow: Glow[], spot: BillboardSpot, W: number, T: number, F: number): void {
  if (spot.on === 'roof') {
    const bw = Math.min(W - 10, 156)
    const bh = Math.min(60, T - 24)
    if (bw < 60 || bh < 40) return
    const x = Math.round((W - bw) / 2)
    const bottom = T - 24
    const y = bottom - bh
    const steel = hex('#5a6068')
    for (const lx of [x + 10, x + bw - 14]) {
      p.rect(lx, bottom, 4, 18, steel)
      p.rect(lx, bottom, 1, 18, hueShade(steel, 1.25))
      p.rect(lx - 2, bottom + 16, 8, 2, rgb(0, 0, 0, 70))
    }
    p.rect(x + 6, bottom + 6, bw - 12, 2, hueShade(steel, 0.85))
    p.rect(x - 1, y - 1, bw + 2, bh + 2, hex('#22242a'))
    paintAd(p, x, y, bw, bh, spot.ad, glow)
    p.rect(x, bottom, bw, 2, hex('#3a3c42'))
    for (const lx of [x + bw / 4, x + (bw * 3) / 4]) {
      p.rect(Math.round(lx) - 2, bottom + 2, 4, 2, hex('#2a2c30'))
      glow.push((g) => g.rect(Math.round(lx) - 2, bottom + 1, 4, 1, hex('#fff6d0')))
    }
    return
  }
  // A wallscape: vinyl over the top storeys of the street facade.
  const bh = Math.min(F - 34, 66)
  const bw = W - 8
  if (bh < 30 || bw < 56) return
  const x = 4
  const y = T + 6
  p.rect(x - 1, y - 1, bw + 2, bh + 2, rgb(0, 0, 0, 90))
  paintAd(p, x, y, bw, bh, spot.ad, glow)
}

// ---------------------------------------------------------------- along the freeways

function steelPoles(q: Pix, xs: readonly number[], top: number, bottom: number): void {
  const steel = hex('#6a7078')
  for (const x of xs) {
    q.rect(x, top, 7, bottom - top, steel)
    q.rect(x, top, 2, bottom - top, hueShade(steel, 1.25))
    q.rect(x + 5, top, 2, bottom - top, hueShade(steel, 0.7))
    q.rect(x - 2, bottom - 4, 11, 4, hueShade(steel, 0.8))
  }
}

function catwalk(q: Pix, x: number, y: number, w: number, lamps: readonly number[]): void {
  q.rect(x, y, w, 3, hex('#3a3c42'))
  for (let xx = x + 2; xx < x + w; xx += 3) q.set(xx, y + 1, hex('#5a5e66'))
  for (const lx of lamps) {
    q.rect(lx - 1, y + 3, 2, 4, hex('#6a7078'))
    q.rect(lx - 3, y + 5, 6, 3, hex('#2a2c30'))
    q.rect(lx - 2, y + 4, 4, 1, hex('#fff6d0'))
  }
}

const shadowOf = (p: Pix, cx: number, cy: number, rx: number) => p.ellipse(cx, cy, rx, 3.5, rgb(0, 0, 0, 55))

/** A board's glow: the lit ad and its uplights (props paint `glow` on a clear buffer). */
function adGlow(p: Pix, x: number, y: number, w: number, h: number, v: number, lamps: readonly number[], lampY: number): void {
  const fx: Glow[] = []
  const scratch = new Pix(p.w, p.h)
  paintAd(scratch, x, y, w, h, v, fx)
  for (const f of fx) f(p)
  for (const lx of lamps) p.rect(lx - 2, lampY, 4, 1, hex('#fff6d0'))
}

/** Thrive City's big screen at American Airlines Center: the Warriors' blue and gold, cycling. */
function thriveFrame(p: Pix, f: number): void {
  const blue = hex('#1d428a')
  const gold = hex('#ffc72c')
  p.gradV(4, 4, 152, 70, hueShade(blue, 1.1), hueShade(blue, 0.85), 3)
  if (f === 0) {
    p.text('WARRIORS', 80 - textWidth('WARRIORS', 3) / 2, 16, gold, 3)
    p.text('TONIGHT 7:30', 80 - textWidth('TONIGHT 7:30', 2) / 2, 44, hex('#ffffff'), 2)
  } else if (f === 1) {
    p.disc(80, 39, 26, gold)
    p.disc(80, 39, 21, blue)
    p.text('DUBS', 80 - textWidth('DUBS', 3) / 2, 32, gold, 3)
  } else {
    p.text('CHASE', 80 - textWidth('CHASE', 3) / 2, 14, hex('#ffffff'), 3)
    p.text('CENTER', 80 - textWidth('CENTER', 3) / 2, 36, hex('#ffffff'), 3)
    p.rect(30, 60, 100, 3, gold)
  }
  for (let y = 4; y < 74; y += 2) for (let x = 4; x < 156; x += 2) p.set(x, y, rgb(0, 0, 0, 36))
}

export const BILLBOARDS: ObjectKind[] = [
  {
    // A roadside bulletin on two poles, over the freeway or a the Deep Ellum lot (the board overhangs its four tiles).
    id: 'tech_billboard',
    name: 'Billboard',
    foot: [4, 1],
    size: [160, 152],
    variants: TECH_ADS.length,
    paint(p, _f, v) {
      shadowOf(p, 80, 148, 50)
      steelPoles(p, [46, 107], 76, 150)
      p.rect(40, 106, 80, 3, hex('#5a6068'))
      p.rect(1, 1, 158, 75, hex('#22242a'))
      paintAd(p, 3, 3, 154, 71, v)
      catwalk(p, 3, 76, 154, [26, 80, 134])
    },
    glow(p, _f, v) {
      adGlow(p, 3, 3, 154, 71, v, [26, 80, 134], 80)
    },
    light: { radius: 3, color: rgb(255, 236, 200), at: [80, 44] },
  },
  {
    // The big double-pole bulletin you read at 65 mph on I-35 (the board overhangs its five tiles).
    id: 'tech_billboard_tall',
    name: 'Freeway billboard',
    foot: [5, 1],
    size: [208, 204],
    variants: TECH_ADS.length,
    paint(p, _f, v) {
      shadowOf(p, 104, 200, 66)
      steelPoles(p, [60, 141], 96, 202)
      p.rect(54, 130, 100, 3, hex('#5a6068'))
      p.rect(54, 166, 100, 3, hex('#5a6068'))
      p.rect(1, 1, 206, 95, hex('#22242a'))
      paintAd(p, 3, 3, 202, 91, v)
      catwalk(p, 3, 96, 202, [34, 104, 174])
    },
    glow(p, _f, v) {
      adGlow(p, 3, 3, 202, 91, v, [34, 104, 174], 100)
    },
    light: { radius: 5, color: rgb(255, 236, 200), at: [104, 54] },
  },
  {
    // An LED board that cycles through three ads.
    id: 'tech_billboard_led',
    name: 'LED billboard',
    foot: [4, 1],
    size: [160, 152],
    variants: TECH_ADS.length,
    frames: 3,
    fps: 0.35,
    paint(p, f, v) {
      shadowOf(p, 80, 148, 46)
      steelPoles(p, [76], 76, 150)
      p.rect(1, 1, 158, 75, hex('#18181c'))
      paintAd(p, 4, 4, 152, 69, v + f * 7)
      // The LED grain.
      for (let y = 4; y < 73; y += 2) for (let x = 4; x < 156; x += 2) p.set(x, y, rgb(0, 0, 0, 40))
      p.rect(1, 75, 158, 2, hex('#2a2c30'))
    },
    glow(p, f, v) {
      const fx: Glow[] = []
      paintAd(new Pix(p.w, p.h), 4, 4, 152, 69, v + f * 7, fx)
      for (const g of fx) g(p)
    },
    light: { radius: 3, color: rgb(200, 220, 255), at: [80, 38] },
  },
  {
    id: 'thrive_screen',
    name: 'Thrive City screen',
    foot: [5, 1],
    size: [160, 150],
    frames: 3,
    fps: 0.3,
    paint(p, f) {
      shadowOf(p, 80, 146, 52)
      steelPoles(p, [52, 102], 76, 148)
      p.rect(1, 1, 158, 77, hex('#18181c'))
      thriveFrame(p, f)
    },
    glow(p, f) {
      thriveFrame(p, f)
    },
    light: { radius: 5, color: rgb(160, 190, 255), at: [80, 40] },
  },
]

/** Where the freeway and street billboards go: every so often along I-35, 80 and 280, and at the spots everyone drives past. */
export function billboardSpots(near: (kind: string, x: number, y: number, fw?: number, fh?: number, variant?: number, solid?: boolean) => void, freeways: readonly { pts: readonly number[] }[], ll: (lat: number, lon: number) => [number, number]): void {
  let n = 0
  for (const r of freeways) {
    let acc = 0
    for (let i = 0; i + 3 < r.pts.length; i += 2) {
      const ax = r.pts[i]!
      const ay = r.pts[i + 1]!
      const bx = r.pts[i + 2]!
      const by = r.pts[i + 3]!
      const L = Math.hypot(bx - ax, by - ay)
      if (L < 0.01) continue
      for (let d = 0; d < L; d += 1) {
        acc += 1
        if (acc < 34) continue
        acc = 0
        const t = d / L
        const side = n % 2 ? 1 : -1
        const x = ax + (bx - ax) * t + (-(by - ay) / L) * 4.5 * side
        const y = ay + (by - ay) * t + ((bx - ax) / L) * 4.5 * side
        near(n % 3 === 0 ? 'tech_billboard_tall' : 'tech_billboard', x, y, n % 3 === 0 ? 5 : 4, 1, hash(n, 3) % TECH_ADS.length, true)
        n++
      }
    }
  }
  // The ones on everyone's commute: DART Red Line at 4th & King, King Street by the ballpark, Old East Dallas, Old East Dallas, the Deep Ellum.
  const at: [string, number, number, number][] = [
    ['tech_billboard_led', 37.7765, -122.3945, 0],
    ['tech_billboard', 37.7772, -122.3925, 2],
    ['tech_billboard_led', 37.7785, -122.3915, 9],
    ['tech_billboard', 37.7701, -122.3925, 10],
    ['tech_billboard', 37.7605, -122.3885, 5],
    ['tech_billboard_led', 37.7585, -122.3890, 14],
    ['tech_billboard', 37.7745, -122.4045, 18],
    ['tech_billboard', 37.7712, -122.4078, 11],
    ['tech_billboard_led', 37.7810, -122.4005, 3],
    ['tech_billboard', 37.7665, -122.4065, 16],
  ]
  for (const [kind, lat, lon, v] of at) {
    const [x, y] = ll(lat, lon)
    near(kind, x, y, 4, 1, v, true)
  }
}

/** Districts where rooftops carry ads, and how often (by the freeway, more). */
const AD_HOODS = new Set(['warehouse', 'westsoma', 'southbeach', 'eastriverside', 'dogpatch', 'potrero', 'showplace', 'rincon', 'southaustin', 'bayview', 'port'])

/** Whether a building carries a billboard: the Deep Ellum, Old East Dallas and Old East Dallas rooftops by the freeways and King Street, now and then elsewhere there. */
export function billboardFor(b: { id: string; x: number; y: number; w: number; d: number; floors: number; kind: string }, district: string | undefined, roadNear: (x: number, y: number) => string | undefined): BillboardSpot | undefined {
  if (!district || !AD_HOODS.has(district)) return undefined
  if (b.kind === 'house' || b.floors > 8 || b.floors < 2 || b.w < 3) return undefined
  let freeway = false
  for (let dy = -6; dy <= b.d + 6 && !freeway; dy += 2)
    for (let dx = -6; dx <= b.w + 6 && !freeway; dx += 2) {
      const k = roadNear(b.x + dx, b.y + dy)
      if (k === 'motorway' || k === 'trunk' || k === 'King Street') freeway = true
    }
  const h = hash(b.x, b.y, 4242) % 1000
  const chance = freeway ? 380 : 45
  if (h >= chance) return undefined
  return { ad: hash(b.x, b.y, 99) % TECH_ADS.length, on: b.floors >= 4 && h % 3 === 0 ? 'wall' : 'roof' }
}

