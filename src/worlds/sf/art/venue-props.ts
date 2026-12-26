// The big venues' own things: the Convention Center's booths and keynote screens (named for the event on), the Ferry
// Building's clock tower seen through the nave's skylight, the Transit Center's light column, the
// buses on its deck and the gondola up to the park, and the Exploratorium's exhibits. Conventions are in
// ./ART.md; registered in objects.ts.
import { type Color, Pix, hex, hueShade, mix, rgb, textWidth } from '../../../engine/art/pix'
import { hashStr } from '../../../engine/math'
import type { ObjectKind } from '../../../engine/types'
import { fitName } from './signs'

const OUT = rgb(28, 22, 38)
const shadow = (p: Pix, cx: number, cy: number, rx: number, ry: number, a = 60) => p.ellipse(cx, cy, rx, ry, rgb(0, 0, 0, a))

/** Names painted on booths and screens: any text, numbered the first time a room asks for it. */
const LABELS: string[] = []
export const labelVariant = (text: string): number => {
  const i = LABELS.indexOf(text)
  return i >= 0 ? i : LABELS.push(text) - 1
}
const label = (v: number) => LABELS[v] ?? ''

const BOOTH_COLORS = ['#1f6fb2', '#c0362c', '#2f8a5a', '#6a4aa0', '#e08a2a', '#1e8a9a', '#b03a78', '#3a4a5a']

/** Fitted text, centred in a box. */
function boxText(p: Pix, text: string, x: number, y: number, w: number, h: number, c: Color, maxScale = 2): void {
  const fit = fitName(text, w - 4, 2, maxScale)
  if (!fit) return
  const lh = fit.scale * 5 + 2
  const ty = Math.round(y + (h - fit.lines.length * lh + 2) / 2)
  fit.lines.forEach((l, i) => p.text(l, Math.round(x + (w - textWidth(l, fit.scale)) / 2), ty + i * lh, c, fit.scale))
}

/** An expo booth: the back wall with the exhibitor's name, a draped counter, a screen on a pole. */
function booth(p: Pix, v: number): void {
  const name = label(v)
  const c = hex(BOOTH_COLORS[hashStr(name) % BOOTH_COLORS.length]!)
  const q = new Pix(p.w, p.h)
  shadow(q, 48, 82, 46, 6)
  // The back wall on its truss.
  q.rect(4, 4, 88, 44, c)
  q.rect(4, 4, 88, 2, hueShade(c, 1.25))
  q.rect(4, 44, 88, 4, hueShade(c, 0.7))
  q.rect(2, 2, 2, 50, hex('#9ba2ac'))
  q.rect(92, 2, 2, 50, hex('#9ba2ac'))
  q.rect(10, 10, 76, 22, hex('#f4f1e8'))
  boxText(q, name, 10, 10, 76, 22, c)
  // The counter, draped in the colour, and a monitor running the demo.
  q.rect(12, 52, 56, 5, hex('#f4f1e8'))
  q.rect(12, 57, 56, 20, c)
  q.rect(12, 57, 56, 2, hueShade(c, 1.15))
  for (const x of [26, 40, 54]) q.rect(x, 59, 1, 18, hueShade(c, 0.85))
  q.rect(78, 50, 2, 26, hex('#2b2a33'))
  q.rect(70, 36, 18, 14, hex('#2b2a33'))
  q.rect(72, 38, 14, 10, hex('#1d2a3e'))
  q.outline(OUT)
  p.blit(q, 0, 0)
  // Swag on the counter.
  for (let i = 0; i < 5; i++) p.rect(16 + i * 5, 50, 3, 2, hex(BOOTH_COLORS[(i + 2) % BOOTH_COLORS.length]!))
  p.rect(48, 48, 8, 4, hex('#e8e0cc'))
}

function boothGlow(p: Pix): void {
  p.rect(72, 38, 14, 10, rgb(140, 200, 255, 150))
}

/** A keynote screen hung over a stage: the event's name in light, a frame of black trim. */
function keynoteScreen(p: Pix, v: number, glow: boolean): void {
  const bg = hex('#0e1626')
  if (!glow) {
    p.rect(20, 0, 2, 6, hex('#5a5a60'))
    p.rect(p.w - 22, 0, 2, 6, hex('#5a5a60'))
    p.rect(0, 6, p.w, p.h - 8, hex('#1a1a20'))
    p.rect(3, 9, p.w - 6, p.h - 14, bg)
    for (let y = 11; y < p.h - 6; y += 6) p.rect(5, y, p.w - 10, 1, mix(bg, hex('#3a6ea8'), 0.25))
  }
  const fg = glow ? rgb(200, 230, 255, 220) : hex('#e8f2ff')
  boxText(p, label(v), 6, 12, p.w - 12, p.h - 20, fg, 3)
  if (!glow) p.rect(3, p.h - 6, p.w - 6, 1, hex('#3a6ea8'))
}

/** A fabric banner hung from the ceiling: the event's name, in a colour of its own. */
function eventBanner(p: Pix, v: number): void {
  const name = label(v)
  const c = hex(BOOTH_COLORS[hashStr(name) % BOOTH_COLORS.length]!)
  p.rect(12, 0, 1, 6, hex('#5a5a60'))
  p.rect(p.w - 13, 0, 1, 6, hex('#5a5a60'))
  p.rect(2, 5, p.w - 4, 2, hex('#9ba2ac'))
  p.rect(4, 7, p.w - 8, p.h - 9, c)
  p.rect(4, 7, p.w - 8, 1, hueShade(c, 1.2))
  p.rect(4, p.h - 3, p.w - 8, 1, hueShade(c, 0.7))
  boxText(p, name, 6, 8, p.w - 12, p.h - 12, hex('#ffffff'))
}

/** The Dallas Farmers Market's clock tower framed in the nave's arched skylight: fog-white stone, the clock face, sky. */
function ferryClock(p: Pix): void {
  const stone = hex('#e8e2d2')
  // The arch and its glazing bars.
  p.rect(8, 8, 112, 56, hex('#b8a888'))
  p.ellipse(64, 14, 52, 12, hex('#b8a888'))
  p.rect(12, 14, 104, 50, hex('#bcd2e2'))
  p.ellipse(64, 16, 48, 10, hex('#bcd2e2'))
  for (let y = 20; y < 60; y += 4) p.rect(12, y, 104, 1, hex('#c8dcea'))
  // The tower: shaft, the clock stage, the cupola and flagpole.
  p.rect(50, 30, 28, 34, stone)
  p.rect(50, 30, 3, 34, hueShade(stone, 1.08))
  p.rect(75, 30, 3, 34, hueShade(stone, 0.82))
  for (let y = 40; y < 64; y += 6) p.rect(56, y, 16, 3, hex('#7a8a9a'))
  p.rect(46, 24, 36, 7, hueShade(stone, 0.92))
  p.ellipse(64, 20, 9, 9, hex('#f4f2ea'))
  p.ellipse(64, 20, 7, 7, hex('#fbfaf4'))
  p.line(64, 20, 64, 15, hex('#2a2a2a'))
  p.line(64, 20, 68, 21, hex('#2a2a2a'))
  p.rect(56, 6, 16, 10, stone)
  p.rect(60, 2, 8, 5, hueShade(stone, 0.9))
  p.rect(63, 0, 2, 3, hex('#5a5a60'))
  // Mullions over the view.
  for (const x of [36, 92]) p.rect(x, 10, 2, 54, hex('#8a7a60'))
  p.rect(12, 44, 104, 2, hex('#8a7a60'))
  p.outline(hex('#5a4a38'))
}

/** The Transit Center's light column: a glass and steel funnel bringing daylight down from the park. */
function lightColumn(p: Pix, glow: boolean): void {
  const cx = 32
  const foot = p.h - 18
  if (!glow) {
    shadow(p, cx, p.h - 6, 28, 5, 50)
    // The flared steel ribs, wide at the ceiling and narrow at the floor.
    p.poly([cx - 30, 0, cx + 30, 0, cx + 10, foot, cx - 10, foot], hex('#dfe8ee'))
    for (let i = -3; i <= 3; i++) p.line(cx + i * 10, 0, cx + i * 3, foot, hex('#a8b4bc'))
    p.rect(cx - 12, foot - 2, 24, 6, hex('#c8d0d6'))
    p.rect(cx - 14, foot + 4, 28, 8, hex('#9aa4ac'))
    p.rect(cx - 14, foot + 4, 28, 2, hex('#b8c2ca'))
  }
  // The daylight coming down it.
  p.poly([cx - 22, 0, cx + 22, 0, cx + 6, foot - 2, cx - 6, foot - 2], rgb(255, 248, 220, glow ? 90 : 70))
}

/** A bus at its bay on the deck, side on: the operator's colours and name. */
const BUSES: { name: string; body: string; band: string; fg: string }[] = [
  { name: 'AC TRANSIT', body: '#f2f0e6', band: '#2e7d4a', fg: '#ffffff' },
  { name: 'MUNI', body: '#e8e6e0', band: '#b8282a', fg: '#ffffff' },
  { name: 'GOLDEN GATE TRANSIT', body: '#f2f0e6', band: '#8a2a2a', fg: '#ffffff' },
  { name: 'GREYHOUND', body: '#d8dce2', band: '#2a4a8a', fg: '#ffffff' },
]
function deckBus(p: Pix, v: number): void {
  const b = BUSES[((v % BUSES.length) + BUSES.length) % BUSES.length]!
  const body = hex(b.body)
  const band = hex(b.band)
  shadow(p, 80, 66, 76, 6)
  p.rect(4, 14, 152, 48, body)
  p.rect(4, 14, 152, 3, hueShade(body, 1.08))
  p.rect(4, 54, 152, 8, hueShade(body, 0.8))
  // Windows down the side, the band under them with the name.
  for (let x = 24; x < 148; x += 16) p.rect(x, 20, 13, 14, hex('#3a4a5a'))
  p.rect(6, 20, 14, 26, hex('#3a4a5a'))
  p.rect(4, 36, 152, 10, band)
  p.text(b.name, 26, 38, hex(b.fg), 1)
  // The destination sign up front, wheels below.
  p.rect(6, 16, 14, 3, hex('#f0b020'))
  for (const x of [28, 128]) {
    p.ellipse(x, 60, 9, 7, hex('#1e1e22'))
    p.ellipse(x, 60, 4, 3, hex('#8a8e94'))
  }
  p.outline(OUT)
}

/** Trinity Greenway's gondola at its top station: a glass cabin on its rail. */
function gondola(p: Pix): void {
  shadow(p, 32, 76, 28, 4)
  p.rect(30, 0, 4, 18, hex('#5a6068'))
  p.rect(10, 18, 44, 4, hex('#6a7078'))
  const q = new Pix(p.w, p.h)
  q.rect(8, 22, 48, 50, hex('#e8eef2'))
  q.rect(12, 26, 40, 30, hex('#a8c8da'))
  q.rect(12, 26, 40, 3, hex('#d8eaf4'))
  q.rect(31, 26, 2, 30, hex('#e8eef2'))
  q.rect(8, 60, 48, 12, hex('#3a7a4a'))
  q.rect(8, 60, 48, 2, hex('#5a9a6a'))
  q.outline(OUT)
  p.blit(q, 0, 0)
}

/**
 * The Exploratorium's exhibits: 0 the tornado (a vortex of mist you can put your hand through), 1 the
 * Bernoulli blower (a ball riding a jet of air), 2 the shadow box (a glowing wall that keeps your
 * shadow), 3 the Tactile Dome's door (you crawl through it in the dark).
 */
function exhibit(p: Pix, v: number, glow: boolean): void {
  const k = ((v % 4) + 4) % 4
  if (k === 0) {
    if (!glow) {
      shadow(p, 32, 68, 26, 4)
      p.rect(8, 58, 48, 12, hex('#2a3038'))
      p.rect(8, 58, 48, 2, hex('#4a525c'))
      p.rect(10, 4, 44, 54, rgb(200, 220, 235, 90))
      p.rect(10, 4, 2, 54, hex('#8a949e'))
      p.rect(52, 4, 2, 54, hex('#8a949e'))
      p.rect(8, 0, 48, 5, hex('#2a3038'))
    }
    for (let y = 8; y < 56; y += 3) {
      const w = 4 + Math.round(8 * Math.abs(Math.sin(y / 9)))
      p.rect(32 - w, y, w * 2, 2, rgb(240, 248, 255, glow ? 70 : 150))
    }
    return
  }
  if (k === 1) {
    if (glow) return
    shadow(p, 32, 68, 22, 4)
    p.rect(18, 50, 28, 20, hex('#c0362c'))
    p.rect(18, 50, 28, 2, hex('#e05a4a'))
    p.rect(26, 44, 12, 7, hex('#3a3a40'))
    for (let y = 14; y < 44; y += 4) p.rect(30, y, 4, 2, rgb(230, 240, 250, 120))
    p.ellipse(32, 10, 7, 7, hex('#f2e8c8'))
    p.ellipse(30, 8, 3, 3, hex('#fffaf0'))
    p.outline(OUT)
    return
  }
  if (k === 2) {
    if (!glow) {
      shadow(p, 32, 68, 28, 4)
      p.rect(4, 6, 56, 62, hex('#2a2a30'))
    }
    p.rect(8, 10, 48, 54, glow ? rgb(120, 255, 160, 110) : hex('#6ad88a'))
    if (glow) return
    // Someone's shadow left on the wall, arms up.
    const sh = hex('#24402c')
    p.ellipse(32, 22, 5, 5, sh)
    p.rect(28, 28, 9, 18, sh)
    p.line(28, 30, 19, 18, sh)
    p.line(29, 30, 20, 18, sh)
    p.line(36, 30, 45, 18, sh)
    p.line(35, 30, 44, 18, sh)
    p.rect(28, 46, 3, 14, sh)
    p.rect(34, 46, 3, 14, sh)
    return
  }
  if (glow) return
  shadow(p, 32, 68, 30, 4)
  p.ellipse(32, 44, 30, 26, hex('#3a3a44'))
  p.rect(2, 44, 60, 26, hex('#3a3a44'))
  p.ellipse(26, 34, 14, 10, hex('#4a4a56'))
  p.rect(22, 48, 20, 22, hex('#0e0e12'))
  p.ellipse(32, 48, 10, 6, hex('#0e0e12'))
  p.outline(OUT)
}

export const VENUE_PROPS: ObjectKind[] = [
  { id: 'venue_booth', name: 'Booth', foot: [3, 2], size: [96, 90], use: 'look', variants: 64, paint: (p, _f, v) => booth(p, v), glow: (p) => boothGlow(p) },
  { id: 'keynote_screen', name: 'Keynote screen', foot: [6, 1], size: [192, 64], tags: ['wall'], variants: 64, paint: (p, _f, v) => keynoteScreen(p, v, false), glow: (p, _f, v) => keynoteScreen(p, v, true) },
  { id: 'event_banner', name: 'Banner', foot: [4, 1], size: [128, 32], tags: ['wall'], variants: 64, paint: (p, _f, v) => eventBanner(p, v) },
  { id: 'ferry_clock', name: 'The clock tower', foot: [4, 1], size: [128, 64], tags: ['wall'], paint: (p) => ferryClock(p) },
  { id: 'light_column', name: 'The light column', foot: [2, 2], size: [64, 160], paint: (p) => lightColumn(p, false), glow: (p) => lightColumn(p, true), light: { radius: 3, color: hex('#fff4d8') } },
  { id: 'deck_bus', name: 'Bus', foot: [5, 2], size: [160, 72], variants: BUSES.length, paint: (p, _f, v) => deckBus(p, v) },
  { id: 'gondola_cabin', name: 'Gondola', foot: [2, 2], size: [64, 80], paint: (p) => gondola(p) },
  { id: 'exhibit', name: 'Exhibit', foot: [2, 2], size: [64, 72], variants: 4, use: 'look', paint: (p, _f, v) => exhibit(p, v, false), glow: (p, _f, v) => exhibit(p, v, true) },
]
