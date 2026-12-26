// FTA's fleet: the robotaxis, DART, DPD and its drone, Lime and Bay Wheels, the cars you can buy, and the
// intro's plane with its window seat. Same format as ./vehicles.ts (conventions in ./ART.md):
// - four facings (Dir 0 down, 1 left, 2 right, 3 up); sizes are [side, down, up] in art pixels;
// - an oblique top-down view: a lit top face above a south face; side views are painted facing left and
//   mirrored for right, their labels drawn after the mirror so they read;
// - the sprite is drawn bottom-centre on the vehicle's position, wheels touching the ground three rows above
//   its bottom edge (like a person's feet), with the contact shadow painted first.
// The drone and the plane are seen straight down and turn to face their direction instead.
import { type Color, Pix, hex, hueShade, rgb, textWidth, withAlpha } from '../../../engine/art/pix'
import type { Dir } from '../../../engine/types'

export type FleetId = 'waymo' | 'zoox' | 'cybercab' | 'muni' | 'lrv' | 'police' | 'drone' | 'lime' | 'lyft' | 'model3' | 'modely' | 'cybertruck' | 'prius' | 'plane'

export interface FleetOpts {
  /** Lime and Lyft: on the kickstand at the kerb, nobody riding. */
  parked?: boolean
  /** Police car and drone: lights flashing (the default) or dark. */
  siren?: boolean
}

type Size = readonly [number, number]

export interface FleetKind {
  name: string
  /** [side (left/right), down, up] sprite sizes in art pixels. */
  sizes: readonly [Size, Size, Size]
  /** Animation frames (wheels, a spinning lidar, flashing lights, props) and how fast to play them. */
  frames: number
  fps: number
  /** Colour or livery names; `variant` is taken modulo their count. */
  variants: readonly string[]
  /** How far a rider's feet sit above the vehicle's ground line (as vehicles.ts riderLift). */
  lift: number
  /** Where it goes: traffic lanes, the sidewalk, or the air. */
  layer: 'road' | 'sidewalk' | 'air'
  paint: (p: Pix, dir: Dir, frame: number, variant: number, opts: FleetOpts) => void
}

// ---------------------------------------------------------------- palette and helpers

export const OUTLINE = rgb(28, 22, 38)
export const SHADOW = rgb(0, 0, 0, 72)
export const TIRE = hex('#1d1b22')
export const TIRE_L = hex('#3b3843')
export const RIM = hex('#a9acb6')
export const RIM_D = hex('#6c6f7a')
export const RIM_H = hex('#e4e6ec')
export const GLASS = hex('#243147')
export const GLASS_M = hex('#34496a')
export const GLASS_L = hex('#7896b6')
export const GLASS_H = hex('#c6dcec')
export const HEAD = hex('#fff3c4')
export const AMBER = hex('#f0a838')
export const TAIL = hex('#d22f3a')
export const TAIL_D = hex('#8a1d2a')
export const PLATE = hex('#efece2')
export const TRIM = hex('#34323b')
export const CLAD = hex('#25252b')
export const CHROME = hex('#cdd0d8')
export const SENSOR = hex('#202329')
export const SENSOR_L = hex('#4c5560')
export const LIDAR = hex('#7fe0e6')
export const SIREN_R = hex('#ff4a4a')
export const SIREN_R_D = hex('#7e262c')
export const SIREN_B = hex('#4a7aff')
export const SIREN_B_D = hex('#26306e')

interface Label {
  text: string
  x: number
  y: number
  c: Color
}

/** Paints a left-facing side view, mirrors it for right, then draws its labels unmirrored. */
function side(p: Pix, right: boolean, paint: (q: Pix, labels: Label[]) => void): void {
  const q = new Pix(p.w, p.h)
  const labels: Label[] = []
  paint(q, labels)
  p.blit(q, 0, 0, right)
  for (const l of labels) p.text(l.text, right ? p.w - l.x - textWidth(l.text) : l.x, l.y, l.c)
}

/** Paints into a clear layer, outlines it and copies it onto `p` (over a shadow painted first). */
function layer(p: Pix, outline: Color | null, paint: (q: Pix) => void): void {
  const q = new Pix(p.w, p.h)
  paint(q)
  if (outline !== null) q.outline(outline)
  p.blit(q, 0, 0)
}

/** A rectangle with rounded corners: radii [top-left, top-right, bottom-right, bottom-left]. */
function rrect(p: Pix, x: number, y: number, w: number, h: number, r: number | readonly [number, number, number, number], c: Color): void {
  const [tl, tr, br, bl] = typeof r === 'number' ? [r, r, r, r] : r
  const cut = (rad: number, i: number, fromBottom: boolean) => {
    if (rad <= 0) return 0
    const k = fromBottom ? h - 1 - i : i
    if (k >= rad) return 0
    const dy = rad - k - 0.5
    return Math.max(0, Math.ceil(rad - Math.sqrt(Math.max(0, rad * rad - dy * dy)) - 0.25))
  }
  for (let i = 0; i < h; i++) {
    const l = Math.max(cut(tl, i, false), cut(bl, i, true))
    const rr = Math.max(cut(tr, i, false), cut(br, i, true))
    if (w - l - rr > 0) p.rect(x + l, y + i, w - l - rr, 1, c)
  }
}

/** An axis-aligned box: its top face spans rows [y, y + d), its south face the `h` rows below. */
function box(p: Pix, x: number, y: number, w: number, d: number, h: number, top: Color, south: Color): void {
  p.rect(x, y, w, d, top)
  p.rect(x, y + d, w, h, south)
}

/** A light glass streak across a pane, lit from the upper left. */
function glint(p: Pix, x: number, y: number, len: number, c = GLASS_L): void {
  for (let i = 0; i < len; i++) p.set(x + i, y - i, c)
}

export type Rim = 'alloy' | 'aero' | 'cover'

/** A side-view wheel; something bright moves between frames so it turns. */
function wheel(p: Pix, cx: number, cy: number, r: number, frame: number, style: Rim = 'alloy', rim = RIM): void {
  p.disc(cx, cy, r, TIRE)
  p.disc(cx, cy, r - 1, TIRE_L)
  const ix = Math.floor(cx)
  const iy = Math.floor(cy)
  if (style === 'cover') {
    // a flat aero disc, as on the Cybercab: a glint creeps round it
    p.disc(cx, cy, r - 1.4, hueShade(rim, 0.78))
    p.disc(cx - 0.5, cy - 0.5, r - 2.2, rim)
    p.set(ix, iy, hueShade(rim, 0.6))
    p.set(ix + (frame % 2 ? 1 : -1), iy - 2, RIM_H)
    return
  }
  p.disc(cx, cy, r - 2, hueShade(rim, 0.65))
  p.disc(cx - 0.4, cy - 0.4, r - 2.6, rim)
  if (style === 'aero') {
    // Tesla's aero caps: a smooth grey face with turbine slots
    const slot = hueShade(rim, 0.55)
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + (frame % 2) * (Math.PI / 4)
      p.set(Math.round(cx + Math.cos(a) * (r - 2.6)), Math.round(cy + Math.sin(a) * (r - 2.6)), slot)
    }
    p.set(ix, iy, TIRE_L)
    return
  }
  p.set(ix, iy, TIRE)
  if (r >= 4) {
    if (frame % 2) {
      p.set(ix - 1, iy + 1, RIM_H)
      p.set(ix + 1, iy - 1, RIM_D)
    } else {
      p.set(ix - 1, iy - 1, RIM_H)
      p.set(ix + 1, iy + 1, RIM_D)
    }
  }
}

/** A bike-style wheel: a tyre ring with spokes that turn between frames. */
function spokedWheel(p: Pix, cx: number, cy: number, r: number, frame: number, rim = hex('#b8bcc4')): void {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      if (d <= r && d > r - 1.4) p.set(x, y, TIRE)
      else if (d <= r - 1.4 && d > r - 2.2) p.set(x, y, rim)
    }
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI + (frame % 2) * (Math.PI / 6)
    const dx = Math.cos(a) * (r - 2)
    const dy = Math.sin(a) * (r - 2)
    p.line(cx - dx, cy - dy, cx + dx, cy + dy, withAlpha(rim, 200))
  }
  p.rect(Math.floor(cx) - 1, Math.floor(cy) - 1, 2, 2, hex('#55585f'))
}

/** A tiny 7-pointed DPD star, centred on (x, y). */
function star(p: Pix, x: number, y: number, c: Color): void {
  p.set(x, y - 2, c)
  p.rect(x - 1, y - 1, 3, 3, c)
  p.set(x - 2, y - 1, c)
  p.set(x + 2, y - 1, c)
  p.set(x - 2, y + 2, c)
  p.set(x + 2, y + 2, c)
  p.set(x, y, hueShade(c, 0.7))
}

/** Rotates a square straight-down sprite painted facing up so it faces `dir`. */
function turned(src: Pix, dir: Dir): Pix {
  if (dir === 3) return src
  const n = src.w
  const out = new Pix(n, n)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const c = src.data[y * n + x]!
      if (!c) continue
      // down: half turn; left: a quarter turn anticlockwise; right: clockwise
      const [tx, ty] = dir === 0 ? [n - 1 - x, n - 1 - y] : dir === 1 ? [y, n - 1 - x] : [n - 1 - y, x]
      out.data[ty * n + tx] = c
    }
  return out
}

// ---------------------------------------------------------------- cars

export interface Car {
  body: Color
  /** Side-view length of the body and its width seen from the front. */
  len: number
  wid: number
  /** Depth of the top face in side views, height of the body's side, height of the cabin. */
  top: number
  bodyH: number
  cabH: number
  /** Along the body from the nose: windshield base, roof front, roof back, rear glass base. */
  cab: readonly [number, number, number, number]
  axles: readonly [number, number]
  wheelR: number
  rim?: Rim
  rimColor?: Color
  angular?: boolean
  /** Door panels in another colour (police), and the hood and trunk seen from above. */
  doors?: Color
  hood?: Color
  roof?: Color
  glassRoof?: boolean
  /** Dark glass all round (robotaxis). */
  tint?: boolean
  /** Black plastic along the sills and round the arches (crossovers). */
  cladding?: boolean
  /** One long door a side (Cybercab) instead of two. */
  twoDoor?: boolean
  /** Brushed stainless panels. */
  brushed?: boolean
  nose?: 'grille' | 'smooth' | 'bar' | 'jaguar' | 'prius' | 'police'
  tail?: 'plain' | 'tesla' | 'bar' | 'prius'
  handles?: boolean
  /** Scuffs and a dent: a used car. */
  worn?: boolean
}

interface SideGeo {
  x0: number
  x1: number
  G: number
  bodyBot: number
  bodyTop: number
  topTop: number
  cbase: number
  ctop: number
  rd: number
  f: readonly [number, number, number, number]
  mid: number
}

function carSideGeo(q: Pix, c: Car): SideGeo {
  const x0 = (q.w - c.len) >> 1
  const G = q.h - 3
  const bodyBot = G - 3
  const bodyTop = bodyBot - c.bodyH
  const cbase = bodyTop - 2
  const ctop = cbase - c.cabH
  const at = (t: number) => Math.round(x0 + t * c.len)
  const f = [at(c.cab[0]), at(c.cab[1]), at(c.cab[2]), at(c.cab[3])] as const
  return { x0, x1: x0 + c.len, G, bodyBot, bodyTop, topTop: bodyTop - c.top, cbase, ctop, rd: c.top - 4, f, mid: Math.round((f[1] + f[2]) / 2) }
}

/** A car facing left: nose at the left. */
function carSide(q: Pix, c: Car, frame: number, extra?: (q: Pix, g: SideGeo) => void): SideGeo {
  const g = carSideGeo(q, c)
  const { x0, x1, G, bodyBot, bodyTop, topTop, cbase, ctop, rd, f } = g
  const B = c.body
  const BL = hueShade(B, 1.14)
  const BH = hueShade(B, 1.32)
  const BD = hueShade(B, 0.74)
  const BDD = hueShade(B, 0.58)
  const D = c.doors ?? B
  const glassSide = c.tint ? hex('#1b2230') : GLASS_M
  q.ellipse(q.w / 2, G + 0.5, c.len / 2 + 2, 2.6, SHADOW)
  layer(q, OUTLINE, (p) => {
    const r = c.angular ? 0 : 3
    // top face (hood and trunk), then the side
    rrect(p, x0, topTop, c.len, c.top, c.angular ? [4, 0, 0, 0] : [r, 2, 0, 0], c.hood ? hueShade(c.hood, 1.14) : BL)
    p.hline(x0 + 2, x1 - 2, bodyTop - 1, c.hood ? hueShade(c.hood, 1.32) : BH)
    rrect(p, x0, bodyTop, c.len, c.bodyH, c.angular ? 0 : [1, 1, 2, 3], B)
    if (c.doors) p.rect(f[0] + 1, bodyTop, f[3] - f[0] - 2, c.bodyH - 3, D)
    p.hline(x0 + 1, x1 - 2, bodyTop, hueShade(B, 1.2))
    p.rect(x0 + 1, bodyBot - 3, c.len - 2, 2, BD)
    p.rect(x0 + 2, bodyBot - 1, c.len - 4, 1, BDD)
    if (c.cladding) p.rect(x0 + 1, bodyBot - 3, c.len - 2, 3, CLAD)
    if (c.angular) {
      p.noise(x0, topTop, c.len, bodyBot - topTop, 0.08, 3)
      // the crease that runs the length of the body
      p.hline(x0 + 1, x1 - 2, bodyTop + 5, hueShade(B, 0.88))
    }
    // wheel arches and wheels
    for (const a of c.axles) {
      const cx = Math.round(x0 + a * c.len) + 0.5
      const cy = G - c.wheelR + 0.5
      if (c.angular) {
        p.poly([cx - c.wheelR - 3, bodyBot, cx - c.wheelR, cy - c.wheelR - 2, cx + c.wheelR, cy - c.wheelR - 2, cx + c.wheelR + 3, bodyBot], hex('#2c2c33'))
      } else p.ellipse(cx, cy, c.wheelR + 1.5, c.wheelR + 1.5, c.cladding ? CLAD : BDD)
      p.ellipse(cx, cy, c.wheelR + 0.6, c.wheelR + 0.6, TIRE)
      wheel(p, cx, cy, c.wheelR, frame, c.rim, c.rimColor)
    }
    // cabin: sloped glass top faces, the roof, then the side with its windows
    p.poly([f[0], cbase - rd, f[1], ctop - rd, f[1], ctop, f[0], cbase], GLASS_M)
    glint(p, f[0] + 2, cbase - 3, 3)
    glint(p, f[0] + 1, cbase - rd + 2, 2, GLASS_H)
    if (f[3] > f[2]) p.poly([f[2], ctop - rd, f[3], cbase - rd, f[3], cbase, f[2], ctop], c.angular ? hueShade(B, 0.95) : GLASS)
    if (f[2] > f[1]) p.rect(f[1], ctop - rd, f[2] - f[1], rd, c.glassRoof ? GLASS : (c.roof ?? BL))
    if (c.glassRoof) {
      glint(p, f[1] + 3, ctop - 2, 4, GLASS_M)
      p.hline(f[1], f[2] - 1, ctop - 1, hueShade(B, 1.2))
    }
    if (c.angular) {
      p.noise(f[2], ctop - rd, f[3] - f[2], cbase - ctop + rd, 0.08, 4)
      p.line(f[2], ctop - rd, f[3], cbase - rd, hueShade(B, 1.25))
    }
    p.poly([f[0], cbase, f[1], ctop, f[2], ctop, f[3], cbase], c.roof ?? D)
    if (c.angular) {
      const wEnd = f[1] + 12
      p.poly([f[0] + 3, cbase - 1, f[1] + 1, ctop + 2, wEnd, ctop + 2 + Math.round(((wEnd - f[1]) * c.cabH) / (f[3] - f[2])), wEnd, cbase - 1], GLASS_M)
    } else {
      p.poly([f[0] + 3, cbase, f[1] + 1, ctop + 1, f[2] - 1, ctop + 1, f[3] - 3, cbase], glassSide)
      if (!c.twoDoor) p.rect(g.mid - 1, ctop + 1, 2, c.cabH - 1, c.tint ? hex('#15181e') : (c.roof ?? D))
      glint(p, f[1] + 1, ctop + 4, 3)
      glint(p, g.mid + 3, ctop + 4, 3)
    }
    // doors, handles, mirror
    const dl = hueShade(D, 0.72)
    const doorBot = bodyBot - 3
    p.vline(f[0] + 1, bodyTop + 1, doorBot - 1, dl)
    if (c.twoDoor) p.vline(f[2] + 2, bodyTop + 1, doorBot - 1, dl)
    else {
      if (!c.doors && !c.tint) p.vline(g.mid, bodyTop + 1, doorBot - 1, dl)
      if (!c.angular && !c.tint) p.vline(f[3] - 2, bodyTop + 1, doorBot - 1, dl)
    }
    if (c.handles) {
      p.rect(g.mid - 6, bodyTop + 3, 3, 1, hueShade(D, 1.35))
      p.rect(f[3] - 8, bodyTop + 3, 3, 1, hueShade(D, 1.35))
    }
    p.rect(f[0] - 1, cbase - 2, 3, 2, c.tint ? SENSOR : D)
    p.set(f[0] - 1, cbase - 2, hueShade(c.tint ? SENSOR_L : D, 1.3))
    // lights and bumpers
    if (c.angular) {
      p.hline(x0, x0 + 3, bodyTop - 1, HEAD)
      p.hline(x1 - 4, x1 - 1, bodyTop + 1, TAIL)
    } else if (c.nose === 'bar' || c.nose === 'smooth') {
      p.rect(x0 + 1, bodyTop + 1, 4, 1, HEAD)
      p.set(x0 + 1, bodyTop + 2, hueShade(HEAD, 0.8))
      p.rect(x1 - 4, bodyTop + 1, 3, 2, TAIL)
      p.rect(x0, bodyBot - 4, 4, 2, CLAD)
    } else {
      p.rect(x0 + 1, bodyTop + 1, 3, 2, HEAD)
      p.set(x0 + 4, bodyTop + 2, AMBER)
      p.rect(x1 - 3, bodyTop + 1, 2, 3, TAIL)
      p.set(x1 - 3, bodyTop + 1, hueShade(TAIL, 1.3))
      p.rect(x0, bodyBot - 4, 5, 3, c.cladding ? CLAD : TRIM)
      p.rect(x1 - 4, bodyBot - 4, 4, 3, c.cladding ? CLAD : TRIM)
    }
    if (c.brushed) {
      p.noise(x0, topTop, c.len, bodyBot - topTop - 3, 0.06, 5)
      p.hline(x0 + 2, x1 - 3, bodyTop + 4, hueShade(B, 0.86))
    }
    if (c.worn) {
      p.noise(x0, bodyTop, c.len, c.bodyH, 0.12, 9)
      p.line(x0 + 14, bodyTop + 6, x0 + 19, bodyTop + 5, hueShade(B, 0.62))
      p.rect(x1 - 15, bodyTop + 4, 4, 3, hueShade(B, 0.84))
      p.set(x1 - 14, bodyTop + 5, hueShade(B, 0.66))
    }
    extra?.(p, g)
  })
  return g
}

/** Seen end-on the cabin is drawn a little lower than in profile, so the roof stays over the car. */
const endCab = (c: Car) => Math.round(c.cabH * 0.75)

interface EndGeo {
  bx0: number
  bx1: number
  G: number
  bodyBot: number
  faceTop: number
  L: number
  inset: number
  /** Screen row of a point along the top face, by its fraction from the nose. */
  row: (t: number) => number
}

function endGeo(q: Pix, wid: number, len: number, bodyH: number, rear: boolean, k = 0.8): EndGeo {
  const bx0 = (q.w - wid) >> 1
  const G = q.h - 2
  const bodyBot = G - 1
  const faceTop = bodyBot - bodyH
  const L = Math.round(len * k)
  return { bx0, bx1: bx0 + wid, G, bodyBot, faceTop, L, inset: 3, row: (t) => Math.round(rear ? faceTop - (1 - t) * L : faceTop - t * L) }
}

/** A car seen from the front (`rear` false, driving toward the viewer) or the back. */
function carEnd(q: Pix, c: Car, rear: boolean, frame: number, extra?: (q: Pix, g: EndGeo) => void): EndGeo {
  const g = endGeo(q, c.wid, c.len, c.bodyH, rear)
  const { bx0, bx1, bodyBot, faceTop, L, row } = g
  const W = c.wid
  const B = c.body
  const top = c.hood ?? B
  const BL = hueShade(top, 1.14)
  const BH = hueShade(top, 1.32)
  const BD = hueShade(B, 0.74)
  const ins = g.inset
  rrect(q, bx0, faceTop - L + c.bodyH + 1, W + 1, L + 2, 4, SHADOW)
  layer(q, OUTLINE, (p) => {
    // tyres peeking out at the sides
    for (const a of c.axles) {
      const gr = row(a) + c.bodyH
      p.rect(bx0 - 1, gr - c.wheelR * 2, 2, c.wheelR * 2 + 1, TIRE)
      p.rect(bx1 - 1, gr - c.wheelR * 2, 2, c.wheelR * 2 + 1, TIRE)
      p.vline(bx0 - 1, gr - c.wheelR * 2 + (frame % 2), gr - c.wheelR, TIRE_L)
    }
    // top face
    rrect(p, bx0, faceTop - L, W, L, c.angular ? [2, 2, 0, 0] : [4, 4, 0, 0], BL)
    p.vline(bx0, faceTop - L + 3, faceTop - 1, BH)
    p.vline(bx1 - 1, faceTop - L + 3, faceTop - 1, hueShade(top, 1.02))
    if (c.doors) {
      const a = Math.min(row(c.cab[0]), row(c.cab[3]))
      const b = Math.max(row(c.cab[0]), row(c.cab[3]))
      p.rect(bx0, a, 2, b - a, c.doors)
      p.rect(bx1 - 2, a, 2, b - a, hueShade(c.doors, 0.85))
    }
    if (c.angular) p.noise(bx0, faceTop - L, W, L, 0.07, 5)
    // cabin: far glass, roof, near glass (the near one faces the viewer)
    const gx0 = bx0 + ins
    const gx1 = bx1 - ins
    const wsTop = row(c.cab[1]) - endCab(c)
    const rgTop = row(c.cab[2]) - endCab(c)
    const shield = [gx0, row(c.cab[0]), gx0 + 1, wsTop, gx1 - 1, wsTop, gx1, row(c.cab[0])]
    const back = [gx0, row(c.cab[3]), gx0 + 1, rgTop, gx1 - 1, rgTop, gx1, row(c.cab[3])]
    const roofA = Math.min(wsTop, rgTop)
    const roofB = Math.max(wsTop, rgTop)
    const roofCol = c.glassRoof ? GLASS : (c.roof ?? hueShade(B, 1.14))
    p.poly(rear ? shield : back, c.angular && !rear ? hueShade(B, 1.14) : GLASS)
    p.rect(gx0 + 1, roofA, gx1 - gx0 - 2, roofB - roofA, roofCol)
    if (!c.glassRoof && !c.angular) {
      p.hline(gx0 + 2, gx1 - 3, roofA, hueShade(roofCol, 1.2))
      p.vline(gx0 + 1, roofA, roofB - 1, hueShade(roofCol, 1.2))
    }
    // side windows, seen at a glance down both flanks of the cabin
    p.vline(gx0, roofA + 1, roofB - 1, GLASS)
    p.vline(gx1 - 1, roofA + 1, roofB - 1, GLASS)
    if (c.glassRoof) glint(p, gx0 + 3, roofB - 3, 5, GLASS_M)
    if (c.angular) p.noise(gx0, roofA, gx1 - gx0, roofB - roofA, 0.07, 6)
    if (rear && c.angular) {
      // the tonneau cover slopes all the way back to the tailgate
      p.poly(back, hueShade(B, 1.05))
      for (let y = rgTop + 5; y < row(c.cab[3]) - 1; y += 3) p.hline(gx0 + 1, gx1 - 2, y, hueShade(B, 0.9))
      p.rect(gx0 + 2, rgTop, gx1 - gx0 - 4, 3, GLASS)
    } else {
      p.poly(rear ? back : shield, c.tint ? hex('#263246') : GLASS_M)
      const nearTop = rear ? rgTop : wsTop
      const nearBot = rear ? row(c.cab[3]) : row(c.cab[0])
      glint(p, gx0 + 3, nearBot - 2, Math.min(5, nearBot - nearTop - 2))
      glint(p, gx0 + 8, nearBot - 2, Math.min(3, nearBot - nearTop - 2), GLASS_H)
    }
    // hood creases
    if (!c.angular) {
      const [ha, hb] = rear ? [faceTop - L + 3, row(c.cab[0]) - 1] : [row(c.cab[0]) + 1, faceTop - 2]
      p.vline(bx0 + 8, ha, hb, hueShade(top, 1.04))
      p.vline(bx1 - 9, ha, hb, hueShade(top, 1.04))
    }
    // mirrors
    const mr = row(c.cab[0]) - 2
    p.rect(bx0 - 2, mr, 2, 2, c.tint ? SENSOR : (c.doors ?? B))
    p.rect(bx1, mr, 2, 2, c.tint ? SENSOR : hueShade(c.doors ?? B, 0.8))
    // the end face: nose or tail
    rrect(p, bx0, faceTop, W, c.bodyH, c.angular ? [0, 0, 1, 1] : [0, 0, 3, 3], B)
    p.hline(bx0 + 1, bx1 - 2, faceTop, hueShade(B, 1.32))
    p.rect(bx0 + 1, bodyBot - 3, W - 2, 2, BD)
    const mid = bx0 + (W >> 1)
    if (c.angular) {
      p.noise(bx0, faceTop, W, c.bodyH, 0.07, 7)
      p.hline(bx0 + 1, bx1 - 2, faceTop + 1, rear ? TAIL : HEAD)
      if (rear) p.hline(bx0 + 1, bx1 - 2, faceTop + 2, TAIL_D)
      p.rect(bx0 + 1, bodyBot - 3, W - 2, 3, hex('#2c2c33'))
    } else if (rear) {
      const tail = c.tail ?? 'plain'
      if (tail === 'bar') {
        p.rect(bx0 + 1, faceTop + 2, W - 2, 2, TAIL)
        p.hline(bx0 + 2, bx1 - 3, faceTop + 2, hueShade(TAIL, 1.35))
      } else if (tail === 'tesla') {
        p.rect(bx0 + 1, faceTop + 1, 7, 2, TAIL)
        p.rect(bx1 - 8, faceTop + 1, 7, 2, TAIL)
        p.vline(bx0 + 1, faceTop + 1, faceTop + 3, TAIL)
        p.vline(bx1 - 2, faceTop + 1, faceTop + 3, TAIL)
        const t = 'TESLA'
        p.text(t, mid - (textWidth(t) >> 1), faceTop + 3, hueShade(B, B === hex('#e9ebee') || B === hex('#a9adb3') ? 0.5 : 1.7))
      } else if (tail === 'prius') {
        // the Kammback's second window under the spoiler, between tall tail lights
        p.rect(bx0 + 6, faceTop + 1, W - 12, 3, GLASS)
        p.hline(bx0 + 7, bx1 - 8, faceTop + 1, GLASS_M)
        p.rect(bx0 + 1, faceTop + 1, 4, 5, TAIL)
        p.rect(bx1 - 5, faceTop + 1, 4, 5, TAIL)
        p.vline(bx0 + 1, faceTop + 1, faceTop + 5, hueShade(TAIL, 1.35))
      } else {
        p.rect(bx0 + 1, faceTop + 2, 7, 3, TAIL)
        p.rect(bx1 - 8, faceTop + 2, 7, 3, TAIL)
        p.hline(bx0 + 1, bx0 + 7, faceTop + 2, hueShade(TAIL, 1.35))
        p.hline(bx1 - 8, bx1 - 2, faceTop + 2, hueShade(TAIL, 1.35))
      }
      if (tail !== 'tesla' && tail !== 'bar') p.rect(mid - 5, faceTop + 6, 10, 3, PLATE)
      p.rect(bx0 + 1, bodyBot - (tail === 'tesla' ? 1 : 3), W - 2, tail === 'tesla' ? 1 : 3, c.cladding || tail === 'bar' ? CLAD : TRIM)
    } else {
      const nose = c.nose ?? 'grille'
      if (nose === 'bar') {
        p.rect(bx0 + 1, faceTop + 2, W - 2, 1, HEAD)
        p.rect(bx0 + 1, faceTop + 3, 4, 1, hueShade(HEAD, 0.85))
        p.rect(bx1 - 5, faceTop + 3, 4, 1, hueShade(HEAD, 0.85))
        p.rect(bx0 + 9, faceTop + 7, W - 18, 2, CLAD)
      } else if (nose === 'smooth') {
        p.rect(bx0 + 1, faceTop + 2, 7, 2, HEAD)
        p.rect(bx1 - 8, faceTop + 2, 7, 2, HEAD)
        p.hline(bx0 + 2, bx0 + 6, faceTop + 4, hueShade(HEAD, 0.75))
        p.hline(bx1 - 7, bx1 - 3, faceTop + 4, hueShade(HEAD, 0.75))
        p.rect(bx0 + 9, faceTop + 7, W - 18, 2, CLAD)
        p.disc(mid, faceTop + 4, 1, hueShade(B, B === hex('#e9ebee') ? 0.6 : 1.5))
      } else if (nose === 'jaguar') {
        // the I-PACE's hexagonal mesh grille between slim lamps
        p.rect(bx0 + 1, faceTop + 2, 6, 2, HEAD)
        p.rect(bx1 - 7, faceTop + 2, 6, 2, HEAD)
        p.poly([mid - 7, faceTop + 2, mid + 7, faceTop + 2, mid + 6, faceTop + 9, mid - 6, faceTop + 9], CLAD)
        for (let y = faceTop + 3; y < faceTop + 9; y += 2) for (let x = mid - 5 + ((y >> 1) % 2); x < mid + 5; x += 2) p.set(x, y, hex('#4a4c55'))
      } else if (nose === 'prius') {
        p.poly([bx0 + 1, faceTop + 1, bx0 + 10, faceTop + 3, bx0 + 9, faceTop + 5, bx0 + 1, faceTop + 5], HEAD)
        p.poly([bx1 - 1, faceTop + 1, bx1 - 10, faceTop + 3, bx1 - 9, faceTop + 5, bx1 - 1, faceTop + 5], HEAD)
        p.rect(mid - 4, faceTop + 3, 8, 2, TRIM)
        p.disc(mid, faceTop + 3.5, 1.2, CHROME)
        p.rect(bx0 + 7, faceTop + 7, W - 14, 3, TRIM)
      } else {
        p.rect(bx0 + 1, faceTop + 2, 7, 3, HEAD)
        p.rect(bx1 - 8, faceTop + 2, 7, 3, HEAD)
        p.set(bx0 + 1, faceTop + 4, AMBER)
        p.set(bx1 - 2, faceTop + 4, AMBER)
        p.rect(bx0 + 10, faceTop + 3, W - 20, 4, TRIM)
        p.hline(bx0 + 10, bx1 - 11, faceTop + 4, CHROME)
        if (nose === 'police') {
          // push bar
          p.rect(bx0 + 7, faceTop + 2, 2, c.bodyH - 1, hex('#18181c'))
          p.rect(bx1 - 9, faceTop + 2, 2, c.bodyH - 1, hex('#18181c'))
          p.hline(bx0 + 7, bx1 - 8, faceTop + 6, hex('#18181c'))
        }
      }
      if (nose === 'grille' || nose === 'police' || nose === 'prius') p.rect(mid - 5, faceTop + (nose === 'prius' ? 6 : 7), 10, 3, PLATE)
      p.rect(bx0 + 1, bodyBot - 2, W - 2, 2, c.cladding ? CLAD : TRIM)
    }
    if (c.brushed) p.noise(bx0, faceTop - L, W, L, 0.05, 6)
    if (c.worn) {
      p.noise(bx0, faceTop - L, W, L + c.bodyH, 0.1, 11)
      p.rect(bx0 + 3, faceTop + 6, 3, 2, hueShade(B, 0.8))
    }
    extra?.(p, g)
  })
  return g
}

// ---------------------------------------------------------------- the models

const TESLA_PAINT = ['Pearl White', 'Solid Black', 'Stealth Grey', 'Ultra Red', 'Deep Blue', 'Quicksilver'] as const
const TESLA_HEX = ['#e9ebee', '#1b1c20', '#50545b', '#a3141d', '#22417a', '#a9adb3'] as const
const PRIUS_PAINT = ['Classic Silver', 'Super White', 'Seaside Pearl', 'Barcelona Red', 'Spectra Blue'] as const
const PRIUS_HEX = ['#aeb2b8', '#e6e5e0', '#6d9893', '#8e2026', '#2f4f86'] as const
const TRUCK_PAINT = ['Stainless', 'Satin Black', 'Satin White'] as const
const TRUCK_HEX = ['#b9bdc3', '#2e2f34', '#dcdcd5'] as const
const CAB_PAINT = ['Stainless', 'Champagne'] as const
const CAB_HEX = ['#c3c6cb', '#c8b48c'] as const
export const MUNI_ROUTES = ['38 Geary', '14 Mission', '1 California', '22 Fillmore', '5 Fulton', '49 Van Ness', '24 Divisadero', '33 Ashbury', '30 Stockton', '7 Red River'] as const
/** DART's lines, for the light-rail car's sign (worlds/sf/transit.ts METRO_LINES order). */
export const METRO_LINES = ['N Judah', 'J Church', 'K Ingleside', 'L Taraval', 'M Ocean View', 'T Third'] as const

export const pick = <T,>(list: readonly T[], v: number): T => list[Math.abs(v | 0) % list.length]!

export const MODEL3 = (v: number): Car => ({
  body: hex(pick(TESLA_HEX, v)),
  len: 64,
  wid: 34,
  top: 12,
  bodyH: 10,
  cabH: 7,
  cab: [0.3, 0.47, 0.66, 0.88],
  axles: [0.19, 0.8],
  wheelR: 5.5,
  rim: 'aero',
  glassRoof: true,
  nose: 'smooth',
  tail: 'tesla',
})

export const MODELY = (v: number): Car => ({
  body: hex(pick(TESLA_HEX, v)),
  len: 66,
  wid: 36,
  top: 12,
  bodyH: 13,
  cabH: 9,
  cab: [0.27, 0.44, 0.72, 0.94],
  axles: [0.19, 0.8],
  wheelR: 6,
  rim: 'aero',
  glassRoof: true,
  cladding: true,
  nose: 'bar',
  tail: 'bar',
})

export const PRIUS = (v: number): Car => ({
  body: hex(pick(PRIUS_HEX, v)),
  len: 62,
  wid: 32,
  top: 11,
  bodyH: 11,
  cabH: 10,
  cab: [0.24, 0.46, 0.54, 0.97],
  axles: [0.18, 0.8],
  wheelR: 5,
  rim: 'alloy',
  rimColor: hex('#9a9da5'),
  nose: 'prius',
  tail: 'prius',
  handles: true,
  worn: true,
})

export const CYBERCAB = (v: number): Car => ({
  body: hex(pick(CAB_HEX, v)),
  len: 62,
  wid: 32,
  top: 11,
  bodyH: 10,
  cabH: 7,
  cab: [0.21, 0.43, 0.48, 1],
  axles: [0.18, 0.82],
  wheelR: 5.5,
  rim: 'cover',
  rimColor: hex('#9fa3aa'),
  tint: true,
  twoDoor: true,
  brushed: true,
  nose: 'bar',
  tail: 'bar',
})

export const CYBERTRUCK = (v: number): Car => ({
  body: hex(pick(TRUCK_HEX, v)),
  len: 74,
  wid: 38,
  top: 13,
  bodyH: 14,
  cabH: 11,
  cab: [0.27, 0.48, 0.5, 0.97],
  axles: [0.18, 0.8],
  wheelR: 6.5,
  rim: 'aero',
  rimColor: hex('#5d6068'),
  angular: true,
})

export const WAYMO: Car = {
  body: hex('#eef0f2'),
  len: 66,
  wid: 34,
  top: 12,
  bodyH: 13,
  cabH: 8,
  cab: [0.24, 0.42, 0.7, 0.9],
  axles: [0.17, 0.8],
  wheelR: 6,
  rim: 'alloy',
  rimColor: hex('#8d9099'),
  tint: true,
  cladding: true,
  nose: 'jaguar',
  tail: 'bar',
}

export const POLICE: Car = {
  body: hex('#1c1d22'),
  doors: hex('#f2f2ef'),
  roof: hex('#f2f2ef'),
  hood: hex('#1c1d22'),
  len: 66,
  wid: 36,
  top: 12,
  bodyH: 14,
  cabH: 9,
  cab: [0.27, 0.37, 0.85, 0.92],
  axles: [0.18, 0.8],
  wheelR: 6,
  rim: 'alloy',
  rimColor: hex('#6f727b'),
  nose: 'police',
  tail: 'plain',
}

// ---------------------------------------------------------------- Waymo: the Jaguar I-PACE and its sensors

function domeSide(p: Pix, g: SideGeo, frame: number): void {
  const cx = Math.round((g.f[1] + g.f[2]) / 2) - 3
  const base = g.ctop - (g.rd >> 1)
  // the black roof pod, then the spinning lidar drum on top of it
  rrect(p, cx - 9, base - 4, 18, 4, [2, 2, 0, 0], SENSOR)
  p.hline(cx - 8, cx + 8, base - 4, SENSOR_L)
  p.set(cx - 7, base - 2, LIDAR)
  p.set(cx + 6, base - 2, LIDAR)
  p.rect(cx - 4, base - 10, 8, 6, hex('#2b3038'))
  p.rect(cx - 4, base - 11, 8, 1, hex('#59626e'))
  p.rect(cx - 3, base - 12, 6, 1, hex('#7b8592'))
  const sweep = [-3, -1, 1, 3][frame % 4]!
  p.vline(cx + sweep, base - 10, base - 5, LIDAR)
  p.vline(cx + sweep - Math.sign(sweep || 1), base - 9, base - 6, hex('#3c8a94'))
}

function domeEnd(p: Pix, g: EndGeo, c: Car, frame: number): void {
  const cx = (g.bx0 + g.bx1) >> 1
  const r = Math.round((g.row(c.cab[1]) + g.row(c.cab[2])) / 2) - endCab(c)
  rrect(p, cx - 9, r - 4, 18, 5, 2, SENSOR)
  p.hline(cx - 8, cx + 7, r - 4, SENSOR_L)
  p.set(cx - 7, r - 1, LIDAR)
  p.set(cx + 6, r - 1, LIDAR)
  p.rect(cx - 4, r - 10, 8, 6, hex('#2b3038'))
  p.ellipse(cx, r - 10.5, 4, 1.6, hex('#59626e'))
  const sweep = [-3, -1, 1, 3][frame % 4]!
  p.vline(cx + sweep, r - 9, r - 5, LIDAR)
  // the perimeter lidars on the front and rear fenders
  for (const t of [0.1, 0.9]) {
    p.rect(g.bx0 - 1, g.row(t) - 3, 3, 3, SENSOR)
    p.rect(g.bx1 - 2, g.row(t) - 3, 3, 3, SENSOR)
    p.set(g.bx0, g.row(t) - 2, LIDAR)
    p.set(g.bx1 - 1, g.row(t) - 2, LIDAR)
  }
}

function waymoSide(q: Pix, frame: number, labels: Label[]): void {
  const g = carSide(q, WAYMO, frame, (p, g) => {
    domeSide(p, g, frame)
    // perimeter lidar on the front fender, radar in the bumper corners, a camera pod on the mirror
    p.rect(g.x0 + 4, g.bodyTop - 3, 4, 3, SENSOR)
    p.set(g.x0 + 5, g.bodyTop - 2, LIDAR)
    p.rect(g.x1 - 7, g.bodyTop - 3, 4, 3, SENSOR)
    p.rect(g.x0, g.bodyTop + 5, 2, 3, SENSOR)
    p.rect(g.x1 - 2, g.bodyTop + 5, 2, 3, SENSOR)
    // the W mark on the front door
    const wx = g.f[0] + 3
    const wy = g.bodyTop + 2
    p.line(wx, wy, wx + 1, wy + 3, hex('#1f7bff'))
    p.line(wx + 2, wy + 3, wx + 3, wy + 1, hex('#00aee0'))
    p.line(wx + 4, wy + 3, wx + 5, wy, hex('#00d494'))
  })
  labels.push({ text: 'WAYMO', x: g.f[0] + 10, y: g.bodyTop + 2, c: hex('#5b6470') })
}

function waymoEnd(p: Pix, rear: boolean, frame: number): void {
  carEnd(p, WAYMO, rear, frame, (q, g) => {
    domeEnd(q, g, WAYMO, frame)
    if (!rear) {
      // bumper radar pods
      q.rect(g.bx0 + 2, g.faceTop + 6, 3, 3, SENSOR)
      q.rect(g.bx1 - 5, g.faceTop + 6, 3, 3, SENSOR)
    } else {
      const t = 'WAYMO'
      q.text(t, ((g.bx0 + g.bx1) >> 1) - (textWidth(t) >> 1), g.faceTop + 5, hex('#5b6470'))
    }
  })
}

// ---------------------------------------------------------------- Zoox: a symmetric carriage with a sensor pod on each corner

export const ZOOX_BODY = hex('#e7e9ea')
export const ZOOX_PANEL = hex('#cfd3d6')
export const ZOOX_GLASS = hex('#1a2029')
export const ZOOX_TEAL = hex('#2fb7b0')

function zooxPod(p: Pix, x: number, y: number, frame: number, flip: boolean): void {
  rrect(p, x, y, 6, 5, 2, SENSOR)
  p.hline(x + 1, x + 4, y, SENSOR_L)
  p.set(x + (flip ? 1 : 4), y + 2, LIDAR)
  p.set(x + 2 + (frame % 2), y + 1, hex('#3c8a94'))
}

function zooxSide(q: Pix, frame: number, labels: Label[]): void {
  const len = 52
  const x0 = (q.w - len) >> 1
  const x1 = x0 + len
  const G = q.h - 3
  const bodyBot = G - 3
  const bodyTop = bodyBot - 26
  const roofTop = bodyTop - 10
  q.ellipse(q.w / 2, G + 0.5, len / 2 + 2, 2.6, SHADOW)
  layer(q, OUTLINE, (p) => {
    // roof, then the tall side: light corners and a big dark glass middle
    rrect(p, x0 + 1, roofTop, len - 2, 10, [4, 4, 0, 0], hueShade(ZOOX_BODY, 1.08))
    p.hline(x0 + 3, x1 - 4, roofTop + 1, hex('#ffffff'))
    rrect(p, x0, bodyTop, len, 26, [3, 3, 3, 3], ZOOX_BODY)
    p.hline(x0 + 2, x1 - 3, bodyTop, hex('#fbfbfb'))
    p.rect(x0 + 10, bodyTop + 2, len - 20, 19, ZOOX_GLASS)
    p.rect(x0 + 10, bodyTop + 2, len - 20, 2, hex('#2a3340'))
    p.vline((x0 + x1) >> 1, bodyTop + 2, bodyTop + 20, hex('#0f1318'))
    glint(p, x0 + 13, bodyTop + 12, 5, hex('#3b4a5e'))
    glint(p, x0 + 29, bodyTop + 12, 5, hex('#3b4a5e'))
    // end glass wrapping round both corners
    p.rect(x0 + 1, bodyTop + 3, 5, 12, ZOOX_GLASS)
    p.rect(x1 - 6, bodyTop + 3, 5, 12, ZOOX_GLASS)
    p.rect(x0, bodyBot - 6, len, 6, ZOOX_PANEL)
    p.hline(x0 + 1, x1 - 2, bodyBot - 6, hueShade(ZOOX_PANEL, 1.1))
    // light strips at both ends: white leads, red trails
    p.rect(x0, bodyTop + 16, 3, 2, HEAD)
    p.rect(x1 - 3, bodyTop + 16, 3, 2, TAIL)
    // wheels pushed out to the corners
    for (const ax of [x0 + 8, x1 - 8]) {
      p.ellipse(ax + 0.5, G - 4.5, 6.5, 6.5, hueShade(ZOOX_PANEL, 0.7))
      p.ellipse(ax + 0.5, G - 4.5, 5.6, 5.6, TIRE)
      wheel(p, ax + 0.5, G - 4.5, 5, frame, 'cover', hex('#b9bec4'))
    }
    zooxPod(p, x0 - 1, roofTop - 3, frame, false)
    zooxPod(p, x1 - 5, roofTop - 3, frame, true)
  })
  labels.push({ text: 'ZOOX', x: ((x0 + x1) >> 1) - 7, y: bodyBot - 6, c: ZOOX_TEAL })
}

function zooxEnd(p: Pix, rear: boolean, frame: number): void {
  const wid = 36
  const bodyH = 26
  const g = endGeo(p, wid, 46, bodyH, rear)
  const { bx0, bx1, bodyBot, faceTop, L } = g
  rrect(p, bx0, faceTop - L + bodyH, wid + 1, L + 2, 4, SHADOW)
  layer(p, OUTLINE, (q) => {
    // roof with a pod on every corner
    rrect(q, bx0, faceTop - L, wid, L, [5, 5, 0, 0], hueShade(ZOOX_BODY, 1.08))
    q.vline(bx0, faceTop - L + 4, faceTop - 1, hex('#ffffff'))
    q.vline(bx1 - 1, faceTop - L + 4, faceTop - 1, hueShade(ZOOX_BODY, 0.92))
    q.rect(bx0 + 4, faceTop - L + 7, wid - 8, L - 14, hueShade(ZOOX_BODY, 1.02))
    q.rect(bx0 + 9, faceTop - L + 12, wid - 18, L - 24, hex('#5d6a78'))
    q.stroke(bx0 + 9, faceTop - L + 12, wid - 18, L - 24, hex('#b9bfc5'))
    glint(q, bx0 + 12, faceTop - 15, 5, hex('#8b98a6'))
    zooxPod(q, bx0 - 1, faceTop - L - 1, frame, false)
    zooxPod(q, bx1 - 5, faceTop - L - 1, frame, true)
    zooxPod(q, bx0 - 1, faceTop - 6, frame, false)
    zooxPod(q, bx1 - 5, faceTop - 6, frame, true)
    // the end: almost all glass, a light bar under it
    rrect(q, bx0, faceTop, wid, bodyH, [0, 0, 3, 3], ZOOX_BODY)
    q.rect(bx0 + 3, faceTop + 2, wid - 6, 14, ZOOX_GLASS)
    q.hline(bx0 + 3, bx1 - 4, faceTop + 2, hex('#2a3340'))
    glint(q, bx0 + 6, faceTop + 13, 6, hex('#3b4a5e'))
    glint(q, bx0 + 12, faceTop + 13, 4, hex('#3b4a5e'))
    q.rect(bx0 + 2, faceTop + 18, wid - 4, 2, rear ? TAIL : HEAD)
    q.rect(bx0, bodyBot - 5, wid, 5, ZOOX_PANEL)
    q.text('ZOOX', ((bx0 + bx1) >> 1) - (textWidth('ZOOX') >> 1), bodyBot - 5, ZOOX_TEAL)
    q.rect(bx0 - 1, bodyBot - 6 + (frame % 2), 2, 6, TIRE)
    q.rect(bx1 - 1, bodyBot - 6 + (frame % 2), 2, 6, TIRE)
  })
}

// ---------------------------------------------------------------- DPD

function lightBarSide(p: Pix, g: SideGeo, frame: number, on: boolean): void {
  const x = g.mid - 6
  const base = g.ctop - 1
  const d = g.rd - 2
  const phase = frame % 4
  const red = on && phase !== 1 ? SIREN_R : SIREN_R_D
  const blue = on && phase !== 0 ? SIREN_B : SIREN_B_D
  p.rect(x, base - 3 - d, 13, d + 1, hex('#2a2a30'))
  p.rect(x + 1, base - 3 - d, 5, d, red)
  p.rect(x + 7, base - 3 - d, 5, d, blue)
  p.rect(x, base - 3, 6, 2, red)
  p.rect(x + 7, base - 3, 6, 2, blue)
  p.set(x + 6, base - 3, hex('#e8e8e8'))
  if (on && phase === 3) p.rect(x + 5, base - 3 - d, 3, d, hex('#ffffff'))
}

/** The light bar seen end-on, its bottom edge on row `r`. */
function lightBarEnd(p: Pix, g: EndGeo, r: number, frame: number, on: boolean): void {
  const x0 = g.bx0 + 5
  const x1 = g.bx1 - 5
  const phase = frame % 4
  const red = on && phase !== 1 ? SIREN_R : SIREN_R_D
  const blue = on && phase !== 0 ? SIREN_B : SIREN_B_D
  const mid = (x0 + x1) >> 1
  p.rect(x0, r - 6, x1 - x0, 3, hex('#2a2a30'))
  p.rect(x0 + 1, r - 6, mid - x0 - 1, 2, hueShade(red, 1.15))
  p.rect(mid, r - 6, x1 - mid - 1, 2, hueShade(blue, 1.15))
  p.rect(x0, r - 3, mid - x0, 2, red)
  p.rect(mid, r - 3, x1 - mid, 2, blue)
  if (on && phase === 3) p.rect(mid - 2, r - 6, 4, 5, hex('#ffffff'))
}

function policeSide(q: Pix, frame: number, on: boolean, labels: Label[]): void {
  const g = carSide(q, POLICE, frame, (p, g) => {
    lightBarSide(p, g, frame, on)
    star(p, g.f[0] + 4, g.bodyTop + 5, hex('#d9a93a'))
    // spotlight by the A-pillar and a push bar on the nose
    p.rect(g.f[0] + 1, g.cbase - 2, 2, 2, CHROME)
    p.rect(g.x0 - 2, g.bodyTop + 2, 2, POLICE.bodyH - 4, hex('#18181c'))
  })
  labels.push({ text: 'POLICE', x: g.f[0] + 8, y: g.bodyTop + 3, c: hex('#1c1d22') })
}

function policeEnd(p: Pix, rear: boolean, frame: number, on: boolean): void {
  carEnd(p, POLICE, rear, frame, (q, g) => {
    const mid = (g.bx0 + g.bx1) >> 1
    // the light bar over the front seats, the unit number painted on the roof behind it for the helicopter
    const a = Math.min(g.row(POLICE.cab[1]), g.row(POLICE.cab[2])) - endCab(POLICE)
    const b = Math.max(g.row(POLICE.cab[1]), g.row(POLICE.cab[2])) - endCab(POLICE)
    const t = rear ? a + 9 : a + 2
    q.text('DPD', mid - (textWidth('DPD') >> 1), t, hex('#1c1d22'))
    q.text('241', mid - (textWidth('241') >> 1), t + 6, hex('#1c1d22'))
    lightBarEnd(q, g, rear ? a + 6 : b - 1, frame, on)
    if (rear) q.text('DPD', mid - (textWidth('DPD') >> 1), g.faceTop + 1, hex('#f2f2ef'))
  })
}

// ---------------------------------------------------------------- DART: a New Flyer in silver and red

export const MUNI_RED = hex('#c8262f')
export const MUNI_SILVER = hex('#e2e4e6')
export const MUNI_ROOF = hex('#d4d6d6')
export const MUNI_EDGE = hex('#3b3d48')
export const LED = hex('#ffb12a')

export const routeNo = (v: number) => pick(MUNI_ROUTES, v).split(' ')[0]!

function muniSide(q: Pix, frame: number, v: number, labels: Label[]): void {
  const len = 142
  const x0 = (q.w - len) >> 1
  const x1 = x0 + len
  const G = q.h - 3
  const bodyBot = G - 3
  const bodyTop = bodyBot - 34
  const roofTop = bodyTop - 16
  q.ellipse(q.w / 2, G + 0.5, len / 2 + 3, 3, SHADOW)
  layer(q, MUNI_EDGE, (p) => {
    // roof: the hybrid's battery and cooling pods
    rrect(p, x0 + 1, roofTop, len - 2, 16, [4, 2, 0, 0], MUNI_ROOF)
    p.hline(x0 + 3, x1 - 2, bodyTop - 1, hex('#f4f4f0'))
    p.hline(x0 + 3, x1 - 3, roofTop + 1, hueShade(MUNI_ROOF, 0.92))
    box(p, x0 + 40, roofTop - 1, 46, 9, 4, hex('#e4e5e2'), hex('#b3b5b8'))
    for (let x = x0 + 43; x < x0 + 84; x += 4) p.vline(x, roofTop + 1, roofTop + 6, hex('#c5c7c6'))
    box(p, x1 - 30, roofTop + 1, 22, 7, 3, hex('#dcdddb'), hex('#aeb0b3'))
    p.rect(x0 + 14, roofTop + 4, 8, 6, hueShade(MUNI_ROOF, 0.9))
    // body: silver above, a black window band, red below
    rrect(p, x0, bodyTop, len, 34, [3, 1, 1, 2], MUNI_SILVER)
    p.hline(x0 + 2, x1 - 2, bodyTop, hex('#fbfbf8'))
    p.rect(x0, bodyBot - 12, len, 12, MUNI_RED)
    p.hline(x0, x1 - 1, bodyBot - 12, hueShade(MUNI_RED, 1.25))
    p.rect(x0 + 1, bodyBot - 2, len - 2, 2, hueShade(MUNI_RED, 0.62))
    const winTop = bodyTop + 4
    const winBot = bodyTop + 17
    p.rect(x0 + 1, winTop - 1, len - 2, winBot - winTop + 2, hex('#1d2028'))
    for (const [a, b] of [
      [x0 + 21, x0 + 70],
      [x0 + 86, x1 - 4],
    ] as const) {
      p.rect(a, winTop, b - a, winBot - winTop, GLASS_M)
      p.rect(a, winTop, b - a, 2, GLASS)
      for (let x = a + 12; x < b - 2; x += 12) p.rect(x, winTop, 2, winBot - winTop, hex('#1d2028'))
      for (let x = a + 3; x < b - 4; x += 12) glint(p, x, winBot - 2, 4)
    }
    // doors: glass leaves in a dark frame, front and middle
    for (const dx of [x0 + 5, x0 + 71]) {
      p.rect(dx, bodyTop + 3, 14, bodyBot - bodyTop - 4, TRIM)
      p.rect(dx + 1, bodyTop + 4, 5, bodyBot - bodyTop - 7, GLASS_M)
      p.rect(dx + 8, bodyTop + 4, 5, bodyBot - bodyTop - 7, GLASS_M)
      glint(p, dx + 2, bodyTop + 12, 3)
      glint(p, dx + 9, bodyTop + 12, 3)
    }
    // the nose: wrap-around windshield, destination sign, lights; the side route display by the door
    p.rect(x0, bodyTop + 3, 3, 18, GLASS)
    p.set(x0 + 1, bodyTop + 5, GLASS_L)
    p.rect(x0 + 1, bodyTop, 18, 3, TRIM)
    for (let x = x0 + 3; x < x0 + 17; x += 2) p.set(x, bodyTop + 1, LED)
    p.rect(x0, bodyBot - 10, 2, 2, HEAD)
    p.rect(x1 - 2, bodyTop + 18, 2, 8, TAIL)
    p.rect(x0 + 22, bodyTop + 4, 12, 7, hex('#0d0f13'))
    // bike rack folded on the nose
    p.vline(x0 - 3, bodyBot - 11, bodyBot - 3, TRIM)
    p.hline(x0 - 3, x0 - 1, bodyBot - 11, TRIM)
    p.hline(x0 - 3, x0 - 1, bodyBot - 4, TRIM)
    for (const ax of [x0 + 30, x1 - 28]) {
      p.ellipse(ax + 0.5, G - 6, 8.5, 8, hex('#2b2a31'))
      wheel(p, ax + 0.5, G - 6, 6.5, frame)
    }
  })
  const n = routeNo(v)
  labels.push({ text: n, x: x0 + 28 - (textWidth(n) >> 1), y: bodyTop + 5, c: LED })
  labels.push({ text: 'MUNI', x: x0 + 47, y: bodyBot - 9, c: hex('#ffffff') })
  labels.push({ text: 'DART', x: x0 + 87, y: bodyBot - 9, c: hex('#ffd9d6') })
}

/** A DART light-rail car: the same silver and red, a pantograph up to the wire, the line letter. */
function lrvSide(q: Pix, frame: number, v: number, labels: Label[]): void {
  muniSide(q, frame, 0, labels)
  const G = q.h - 3
  const roofTop = G - 3 - 34 - 16
  const cx = q.w >> 1
  // pantograph: a folded diamond on the roof reaching up to the overhead wire
  layer(q, MUNI_EDGE, (p) => {
    p.rect(cx - 10, roofTop - 2, 20, 2, hex('#55585f'))
    p.line(cx - 8, roofTop - 2, cx, roofTop - 11, hex('#8a8e96'))
    p.line(cx + 8, roofTop - 2, cx, roofTop - 11, hex('#8a8e96'))
    p.rect(cx - 9, roofTop - 12, 18, 1, hex('#2a2c32'))
  })
  const letter = pick(METRO_LINES, v).split(' ')[0]!
  labels[0] = { text: letter, x: labels[0]!.x + 2, y: labels[0]!.y, c: LED }
  labels[1] = { text: 'METRO', x: labels[1]!.x, y: labels[1]!.y, c: hex('#ffffff') }
}

function lrvEnd(p: Pix, rear: boolean, frame: number, v: number): void {
  muniEnd(p, rear, frame, 0, pick(METRO_LINES, v).toUpperCase())
}

function muniEnd(p: Pix, rear: boolean, frame: number, v: number, signText?: string): void {
  const wid = 44
  const bodyH = 34
  const g = endGeo(p, wid, 120, bodyH, rear)
  const { bx0, bx1, bodyBot, faceTop, L } = g
  const mid = (bx0 + bx1) >> 1
  rrect(p, bx0, faceTop - L + bodyH, wid + 1, L + 2, 4, SHADOW)
  layer(p, MUNI_EDGE, (q) => {
    rrect(q, bx0, faceTop - L, wid, L, [5, 5, 0, 0], MUNI_ROOF)
    q.vline(bx0, faceTop - L + 3, faceTop - 1, hex('#f2f2ee'))
    q.vline(bx1 - 1, faceTop - L + 3, faceTop - 1, hueShade(MUNI_ROOF, 0.85))
    const podTop = faceTop - L + (rear ? 26 : 36)
    box(q, bx0 + 6, podTop, wid - 12, 30, 4, hex('#e4e5e2'), hex('#b3b5b8'))
    for (let y = podTop + 3; y < podTop + 28; y += 4) q.hline(bx0 + 9, bx1 - 10, y, hex('#c5c7c6'))
    box(q, bx0 + 9, rear ? faceTop - L + 6 : faceTop - 26, wid - 18, 14, 3, hex('#dcdddb'), hex('#aeb0b3'))
    q.rect(bx0 + 16, rear ? faceTop - 14 : faceTop - L + 8, 12, 8, hueShade(MUNI_ROOF, 0.9))
    rrect(q, bx0, faceTop, wid, bodyH, [0, 0, 2, 2], MUNI_SILVER)
    q.hline(bx0 + 1, bx1 - 2, faceTop, hex('#fbfbf8'))
    q.rect(bx0, bodyBot - 10, wid, 10, MUNI_RED)
    q.hline(bx0, bx1 - 1, bodyBot - 10, hueShade(MUNI_RED, 1.25))
    q.rect(bx0, bodyBot - 3, wid, 3, TRIM)
    if (!rear) {
      const sign = signText ?? pick(MUNI_ROUTES, v).toUpperCase()
      q.rect(bx0 + 2, faceTop + 1, wid - 4, 7, TRIM)
      const t = textWidth(sign) <= wid - 6 ? sign : sign.split(' ')[0]!
      q.text(t, mid - (textWidth(t) >> 1), faceTop + 2, LED)
      q.rect(bx0 + 2, faceTop + 9, wid - 4, 13, GLASS_M)
      q.rect(bx0 + 2, faceTop + 9, wid - 4, 2, GLASS)
      q.vline(mid, faceTop + 9, faceTop + 21, TRIM)
      glint(q, bx0 + 4, faceTop + 20, 6)
      glint(q, mid + 3, faceTop + 20, 6)
      q.line(bx0 + 9, faceTop + 21, bx0 + 15, faceTop + 16, TRIM)
      q.line(mid + 8, faceTop + 21, mid + 14, faceTop + 16, TRIM)
      q.rect(bx0 + 2, faceTop + 24, 6, 3, HEAD)
      q.rect(bx1 - 8, faceTop + 24, 6, 3, HEAD)
      q.set(bx0 + 2, faceTop + 27, AMBER)
      q.set(bx1 - 3, faceTop + 27, AMBER)
      q.text('MUNI', mid - (textWidth('MUNI') >> 1), faceTop + 25, hex('#ffffff'))
      // bike rack
      q.hline(bx0 + 9, bx1 - 10, faceTop + 22, hex('#2a2a30'))
      q.hline(bx0 + 9, bx1 - 10, faceTop + 31, hex('#2a2a30'))
      q.vline(bx0 + 9, faceTop + 22, faceTop + 31, hex('#2a2a30'))
      q.vline(bx1 - 10, faceTop + 22, faceTop + 31, hex('#2a2a30'))
    } else {
      q.rect(bx0 + 6, faceTop + 2, wid - 12, 6, GLASS)
      glint(q, bx0 + 8, faceTop + 6, 3)
      q.rect(bx0 + 7, faceTop + 10, wid - 14, 11, TRIM)
      q.text(routeNo(v), mid - (textWidth(routeNo(v)) >> 1), faceTop + 13, LED)
      q.rect(bx0 + 1, faceTop + 9, 4, 14, TAIL)
      q.rect(bx1 - 5, faceTop + 9, 4, 14, TAIL)
      q.vline(bx0 + 1, faceTop + 9, faceTop + 22, hueShade(TAIL, 1.3))
      q.text('MUNI', mid - (textWidth('MUNI') >> 1), bodyBot - 9, hex('#ffffff'))
    }
    q.rect(bx0 - 1, bodyBot - 5 + (frame % 2), 2, 5, TIRE)
    q.rect(bx1 - 1, bodyBot - 5 + (frame % 2), 2, 5, TIRE)
  })
}

// ---------------------------------------------------------------- the police drone

const DRONE_BODY = hex('#30343c')
const DRONE_ARM = hex('#22252b')

/** The drone from straight above, facing up, in a 28 px square. */
function droneTop(frame: number, on: boolean): Pix {
  const p = new Pix(28, 28)
  const c = 14
  layer(p, OUTLINE, (q) => {
    // arms in an X, rotor guards at their ends
    for (const [dx, dy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      q.line(c + dx * 2, c + dy * 2, c + dx * 8, c + dy * 8, DRONE_ARM)
      q.line(c + dx * 2 - (dx === dy ? 1 : 0), c + dy * 2 + (dx === dy ? 0 : 1), c + dx * 8, c + dy * 8 + 1, DRONE_ARM)
      q.disc(c + dx * 8 + 0.5, c + dy * 8 + 0.5, 2, hex('#3a3e47'))
    }
    // body: a rounded shell with a white police band and the camera gimbal at the front
    rrect(q, c - 5, c - 7, 10, 14, 4, DRONE_BODY)
    q.rect(c - 4, c - 1, 8, 2, hex('#e8e8e8'))
    q.rect(c - 4, c + 1, 8, 1, hex('#2f5cc8'))
    q.vline(c - 4, c - 6, c + 5, hueShade(DRONE_BODY, 1.35))
    q.rect(c - 2, c - 9, 4, 3, hex('#16181c'))
    q.set(c - 1, c - 8, hex('#6fa8ff'))
    q.set(c, c - 8, hex('#2a3a5a'))
  })
  // spinning props: a pale blur disc and a two-blade bar turning each frame
  const a = (frame % 4) * (Math.PI / 4)
  for (const [dx, dy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    const px = c + dx * 8 + 0.5
    const py = c + dy * 8 + 0.5
    p.disc(px, py, 5.5, rgb(220, 226, 236, 60))
    const s = dx * dy > 0 ? a : -a
    p.line(px - Math.cos(s) * 5, py - Math.sin(s) * 5, px + Math.cos(s) * 5, py + Math.sin(s) * 5, rgb(30, 32, 38, 200))
    p.set(Math.floor(px), Math.floor(py), hex('#6b7280'))
  }
  // nav lights: red and blue strobes blinking on the rear arms
  const blink = on ? frame % 2 : 1
  p.set(c - 8, c + 8, blink ? SIREN_R_D : SIREN_R)
  p.set(c + 8, c + 8, blink ? SIREN_B : SIREN_B_D)
  p.set(c - 1, c + 6, on && frame % 4 === 0 ? hex('#ffffff') : hex('#9aa0aa'))
  return p
}

function paintDrone(p: Pix, dir: Dir, frame: number, on: boolean): void {
  // the shadow on the ground under it, the drone hovering above
  p.ellipse(p.w / 2, p.h - 4, 9, 3, rgb(0, 0, 0, 60))
  const bob = frame % 4 === 1 || frame % 4 === 2 ? 1 : 0
  p.blit(turned(droneTop(frame, on), dir), (p.w - 28) >> 1, 1 + bob)
}

// ---------------------------------------------------------------- Lime scooter and Bay Wheels e-bike

const LIME = hex('#3ad62e')
const LIME_D = hueShade(LIME, 0.66)
const LIME_L = hex('#9cf27a')
const GRIP = hex('#1f2024')
const GRIP_L = hex('#3a3b42')
const BW_FRAME = hex('#eceef1')
const BW_FRAME_D = hex('#a9adb5')
const LYFT_PINK = hex('#ff00bf')
const LYFT_PINK_D = hueShade(LYFT_PINK, 0.7)
const BW_BATT = hex('#2c2e35')
const FENDER = hex('#2a2c32')
const WHITE = hex('#ffffff')

// The two wordmarks, lowercase as on the real things (# = ink).
const LIME_MARK = ['#.#...........', '#.............', '#.#.##.#...##.', '#.#.#.#.#.####', '#.#.#.#.#.#...', '#.#.#.#.#..###']
const LYFT_MARK = ['#......##....', '#......#...#.', '#.#.#.###.###', '#.#.#..#...#.', '#..##..#...#.', '#...#..#....#', '..##.........']

/** Draws a wordmark; `up` turns it to read bottom to top (down a scooter's stem). */
function mark(p: Pix, rows: readonly string[], x: number, y: number, c: Color, up = false): void {
  const h = rows.length
  const w = rows[0]!.length
  for (let r = 0; r < h; r++)
    for (let k = 0; k < w; k++) {
      if (rows[r]![k] !== '#') continue
      if (up) p.set(x + r, y + (w - 1 - k), c)
      else p.set(x + k, y + r, c)
    }
}

/** A side view painted facing left, mirrored for right, with a wordmark drawn after so it still reads. */
function sideMarked(p: Pix, right: boolean, paint: (q: Pix) => void, after: (p: Pix, x: (leftX: number, width: number) => number) => void): void {
  const q = new Pix(p.w, p.h)
  paint(q)
  p.blit(q, 0, 0, right)
  after(p, (lx, w) => (right ? p.w - lx - w : lx))
}

/** Lime Gen 4, side on: a tall, wide green stem with the wordmark, black bars and display, small wheels. */
function limeSide(p: Pix, right: boolean, frame: number, parked: boolean): void {
  const G = p.h - 3
  sideMarked(
    p,
    right,
    (q) => {
      q.ellipse(q.w / 2, G + 0.5, 17, 2, SHADOW)
      layer(q, OUTLINE, (s) => {
        // wheels: small and chunky
        wheel(s, 8.5, G - 3.5, 4, frame, 'cover', hex('#4a4c54'))
        wheel(s, 35.5, G - 3.5, 4, frame, 'cover', hex('#4a4c54'))
        // the deck: black grip tape on a green deck, a darker belly
        s.rect(11, G - 8, 22, 1, GRIP)
        s.rect(11, G - 7, 22, 2, LIME)
        s.hline(11, 32, G - 5, LIME_D)
        s.set(12, G - 7, LIME_L)
        // rear fender over the back wheel, brake light
        s.line(32, G - 8, 40, G - 6, LIME)
        s.line(32, G - 7, 40, G - 5, LIME_D)
        s.set(41, G - 6, parked ? TAIL_D : TAIL)
        // fork down to the front wheel
        s.rect(8, G - 9, 3, 5, hex('#3a3c44'))
        // the stem: wide and green, lit on its leading edge
        s.rect(7, G - 32, 8, 23, LIME)
        s.vline(7, G - 32, G - 10, LIME_L)
        s.vline(14, G - 32, G - 10, LIME_D)
        // headlight on the front of the stem, below the bars
        s.rect(5, G - 29, 2, 3, parked ? hueShade(HEAD, 0.75) : WHITE)
        // bars: wide and black, a small display in the middle
        s.rect(3, G - 34, 16, 2, GRIP)
        s.hline(4, 17, G - 34, GRIP_L)
        s.rect(8, G - 36, 6, 2, hex('#2a2c34'))
        s.hline(9, 12, G - 36, hex('#7fe0e6'))
        if (parked) s.line(24, G - 5, 21, G, hex('#55575f'))
      })
    },
    (out, x) => mark(out, LIME_MARK, x(8, 6), G - 28, WHITE, true),
  )
}

/** Lime Gen 4 from the front (or the back). */
function limeEnd(p: Pix, rear: boolean, frame: number, parked: boolean): void {
  const G = p.h - 3
  const cx = p.w >> 1
  p.ellipse(cx, G + 0.5, 6, 2, SHADOW)
  layer(p, OUTLINE, (q) => {
    // the deck running away from (or towards) us, and the wheel
    q.rect(cx - 4, G - 10, 8, 4, LIME_D)
    q.rect(cx - 4, G - 10, 8, 1, GRIP)
    q.rect(cx - 2, G - 6, 4, 6, TIRE)
    q.vline(cx - 1, G - 5 + (frame % 2), G - 2 + (frame % 2), TIRE_L)
    if (rear) {
      q.rect(cx - 3, G - 8, 6, 2, LIME)
      q.rect(cx - 1, G - 8, 2, 1, parked ? TAIL_D : TAIL)
    }
    // the stem: wide, green
    q.rect(cx - 4, G - 32, 8, 22, rear ? LIME_D : LIME)
    q.vline(cx - 4, G - 32, G - 11, rear ? LIME : LIME_L)
    if (!rear) q.rect(cx - 2, G - 31, 4, 2, parked ? hueShade(HEAD, 0.75) : WHITE)
    // bars and grips
    q.rect(1, G - 34, p.w - 2, 2, GRIP)
    q.hline(2, p.w - 3, G - 34, GRIP_L)
    q.rect(cx - 3, G - 36, 6, 2, hex('#2a2c34'))
    if (rear) q.hline(cx - 2, cx + 1, G - 36, hex('#7fe0e6'))
    if (parked) q.line(cx + 4, G - 7, cx + 6, G - 1, hex('#55575f'))
  })
  if (!rear) mark(p, LIME_MARK, cx - 3, G - 26 + 0, WHITE, true)
}

/** Bay Wheels by Lyft, side on: step-through frame, battery, chunky tyres, the pink basket with "lyft". */
function lyftSide(p: Pix, right: boolean, frame: number, parked: boolean): void {
  const G = p.h - 3
  const fy = G - 7
  sideMarked(
    p,
    right,
    (q) => {
      q.ellipse(q.w / 2, G + 0.5, 21, 2, SHADOW)
      layer(q, OUTLINE, (s) => {
        spokedWheel(s, 11, fy, 7, frame, hex('#c9ccd2'))
        spokedWheel(s, 39, fy, 7, frame, hex('#c9ccd2'))
        // chunky tyres
        for (const wx of [11, 39])
          for (let a = 0; a < 360; a += 8) {
            const r = (a * Math.PI) / 180
            s.set(wx + Math.cos(r) * 7.4, fy + Math.sin(r) * 7.4, TIRE)
          }
        // fenders
        for (const wx of [11, 39])
          for (let a = 195; a <= 345; a += 8) {
            const r = (a * Math.PI) / 180
            s.set(wx + Math.cos(r) * 8.6, fy + Math.sin(r) * 8.6, FENDER)
          }
        // the step-through frame: a low swooping down tube, then up to the seat
        const bx = 25
        const by = G - 7
        s.line(16, G - 22, 18, G - 13, BW_FRAME)
        s.line(17, G - 22, 19, G - 13, BW_FRAME_D)
        s.line(18, G - 13, bx, by, BW_FRAME)
        s.line(18, G - 12, bx, by + 1, BW_FRAME_D)
        s.line(19, G - 14, bx + 1, by - 1, BW_FRAME)
        s.line(bx, by, 31, G - 21, BW_FRAME)
        s.line(bx + 1, by, 32, G - 21, BW_FRAME_D)
        s.line(31, G - 20, 39, fy, BW_FRAME_D)
        s.line(bx, by, 39, fy, BW_FRAME_D)
        s.line(16, G - 21, 11, fy, hex('#8a8e96'))
        // battery on the down tube with a pink stripe
        s.rect(19, G - 15, 6, 4, BW_BATT)
        s.hline(19, 24, G - 13, LYFT_PINK)
        // hub motor, crank and pedals
        s.disc(39, fy, 2, hex('#55585f'))
        s.rect(bx - 1, by - 1, 10, 2, FENDER)
        const k = frame % 2 ? 1 : -1
        s.line(bx, by, bx + 2 * k, by + 2 * k, GRIP)
        s.rect(bx + 2 * k - 1, by + 2 * k, 3, 1, GRIP)
        // saddle and bars
        s.rect(29, G - 23, 8, 2, GRIP)
        s.set(29, G - 23, GRIP_L)
        s.vline(16, G - 25, G - 22, hex('#8a8e96'))
        s.rect(14, G - 26, 7, 2, GRIP)
        // the front basket: a dark rack holding a pink panel
        s.rect(1, G - 24, 16, 10, hex('#2a2c32'))
        s.rect(2, G - 23, 14, 8, LYFT_PINK)
        s.hline(2, 15, G - 16, LYFT_PINK_D)
        // headlight under the basket
        s.rect(1, G - 13, 2, 2, parked ? hueShade(HEAD, 0.75) : WHITE)
        if (parked) s.line(bx + 1, by + 1, bx - 3, G, hex('#55575f'))
      })
    },
    (out, x) => mark(out, LYFT_MARK, x(3, 13), G - 23, WHITE),
  )
}

/** A rider's own road bike (Lyft's variants 1-3), side on: a thin diamond frame in its colour, drop bars, skinny tyres. */
const ROAD_BIKE = [hex('#c8323a'), hex('#2a9d9a'), hex('#2a2c34')]
function roadBikeSide(p: Pix, right: boolean, frame: number, colour: Color): void {
  const G = p.h - 3
  const fy = G - 7
  const d = hueShade(colour, 0.7)
  sideMarked(
    p,
    right,
    (q) => {
      q.ellipse(q.w / 2, G + 0.5, 20, 2, SHADOW)
      layer(q, OUTLINE, (s) => {
        spokedWheel(s, 11, fy, 7, frame, hex('#c9ccd2'))
        spokedWheel(s, 39, fy, 7, frame, hex('#c9ccd2'))
        const bx = 25
        const by = G - 7
        s.line(16, G - 21, 31, G - 21, colour)
        s.line(16, G - 20, bx, by, colour)
        s.line(17, G - 20, bx + 1, by, d)
        s.line(bx, by, 31, G - 22, colour)
        s.line(bx, by, 39, fy, d)
        s.line(31, G - 21, 39, fy, d)
        s.line(16, G - 22, 11, fy, hex('#8a8e96'))
        const k = frame % 2 ? 1 : -1
        s.line(bx, by, bx + 2 * k, by + 2 * k, GRIP)
        s.rect(bx + 2 * k - 1, by + 2 * k, 3, 1, GRIP)
        // saddle and drop bars
        s.rect(29, G - 24, 7, 2, GRIP)
        s.vline(16, G - 25, G - 22, hex('#8a8e96'))
        s.rect(12, G - 25, 6, 2, GRIP)
        s.vline(12, G - 24, G - 21, GRIP)
      })
    },
    () => {},
  )
}

/** A road bike from the front or the back: a skinny tyre, the frame's colour, drop bars. */
function roadBikeEnd(p: Pix, rear: boolean, frame: number, colour: Color): void {
  const G = p.h - 3
  const cx = p.w >> 1
  p.ellipse(cx, G + 0.5, 5, 2, SHADOW)
  layer(p, OUTLINE, (q) => {
    q.rect(cx - 1, G - 14, 2, 14, TIRE)
    const s = frame % 2 ? 1 : -1
    q.rect(cx - 6, G - 8 + s, 3, 1, GRIP)
    q.rect(cx + 3, G - 8 - s, 3, 1, GRIP)
    q.rect(cx - 2, G - 22, 4, 13, colour)
    q.rect(4, G - 26, p.w - 8, 2, GRIP)
    q.vline(4, G - 25, G - 22, GRIP)
    q.vline(p.w - 5, G - 25, G - 22, GRIP)
    if (rear) q.rect(cx - 1, G - 15, 2, 2, TAIL)
    else q.rect(cx - 1, G - 20, 2, 2, WHITE)
  })
}

/** Bay Wheels by Lyft from the front (the pink basket and its "lyft") or the back. */
function lyftEnd(p: Pix, rear: boolean, frame: number, parked: boolean): void {
  const G = p.h - 3
  const cx = p.w >> 1
  p.ellipse(cx, G + 0.5, 6, 2, SHADOW)
  layer(p, OUTLINE, (q) => {
    // the tyre and fender
    q.rect(cx - 2, G - 14, 4, 14, TIRE)
    q.vline(cx - 1, G - 12 + (frame % 2) * 2, G - 4 + (frame % 2) * 2, TIRE_L)
    q.rect(cx - 3, G - 15, 6, 3, FENDER)
    // pedals
    const s = frame % 2 ? 1 : -1
    q.rect(cx - 7, G - 8 + s, 3, 1, GRIP)
    q.rect(cx + 4, G - 8 - s, 3, 1, GRIP)
    q.rect(cx - 4, G - 10, 8, 3, BW_FRAME)
    q.hline(cx - 4, cx + 3, G - 8, BW_FRAME_D)
    // bars
    q.rect(2, G - 27, p.w - 4, 2, GRIP)
    q.rect(cx - 1, G - 26, 2, 8, hex('#8a8e96'))
    if (rear) {
      q.rect(cx - 1, G - 14, 2, 2, parked ? TAIL_D : TAIL)
      q.rect(cx - 4, G - 23, 8, 2, GRIP)
      q.rect(cx - 2, G - 21, 4, 6, BW_FRAME)
      q.hline(cx - 2, cx + 1, G - 18, LYFT_PINK)
    } else {
      // the basket faces us: rack, pink panel, light below
      q.rect(cx - 9, G - 24, 18, 11, hex('#2a2c32'))
      q.rect(cx - 8, G - 23, 16, 9, LYFT_PINK)
      q.hline(cx - 8, cx + 7, G - 15, LYFT_PINK_D)
      q.rect(cx - 1, G - 12, 2, 2, parked ? hueShade(HEAD, 0.75) : WHITE)
    }
    if (parked) q.line(cx + 3, G - 8, cx + 5, G - 1, hex('#55575f'))
  })
  if (!rear) mark(p, LYFT_MARK, cx - 6, G - 23, WHITE)
}

// ---------------------------------------------------------------- the plane, from above

const JET_WHITE = hex('#f1f2f4')
const JET_GREY = hex('#c4c9d1')
const JET_DARK = hex('#8d939d')
const JET_TAIL = hex('#1f3a68')
const JET_ACCENT = hex('#e8a33a')

/** An airliner seen from straight above, nose up, in a 160 px square. */
function jetTop(frame: number): Pix {
  const p = new Pix(160, 160)
  const cx = 80
  layer(p, hex('#4a505c'), (q) => {
    // wings: swept back, flaps along the trailing edge, winglets at the tips
    const wing = (s: 1 | -1) => [cx + s * 6, 62, cx + s * 72, 100, cx + s * 74, 108, cx + s * 66, 108, cx + s * 6, 94]
    for (const s of [-1, 1] as const) {
      q.poly(wing(s), JET_GREY)
      q.line(cx + s * 8, 92, cx + s * 64, 106, JET_DARK)
      for (let k = 0; k < 4; k++) {
        const x = cx + s * (16 + k * 12)
        q.line(x, 94 + k * 3, x, 97 + k * 3, JET_DARK)
      }
      q.line(cx + s * 7, 63, cx + s * 70, 99, hueShade(JET_GREY, s < 0 ? 1.2 : 1.05))
      q.rect(s < 0 ? cx - 75 : cx + 72, 98, 3, 11, JET_TAIL)
      // engine nacelles hanging forward of the leading edge
      const ex = cx + s * 30
      rrect(q, ex - 4, 66, 9, 20, 4, JET_WHITE)
      q.vline(s < 0 ? ex - 3 : ex + 3, 68, 84, s < 0 ? hex('#ffffff') : JET_GREY)
      q.rect(ex - 3, 66, 7, 2, hex('#3a3f4a'))
      q.rect(ex - 2, 84, 5, 3, JET_DARK)
    }
    // tailplane
    for (const s of [-1, 1] as const) q.poly([cx + s * 4, 136, cx + s * 28, 148, cx + s * 28, 152, cx + s * 4, 148], JET_GREY)
    // fuselage: a long tube with a rounded nose and a tapering tail
    q.ellipse(cx, 18, 8, 14, JET_WHITE)
    q.rect(cx - 8, 18, 16, 112, JET_WHITE)
    q.poly([cx - 8, 130, cx + 8, 130, cx + 3, 156, cx - 3, 156], JET_WHITE)
    q.vline(cx + 6, 20, 130, hex('#dfe2e7'))
    q.vline(cx + 7, 24, 128, JET_GREY)
    q.vline(cx - 6, 16, 128, hex('#ffffff'))
    // cockpit windows and the fin's root down the spine
    q.rect(cx - 5, 9, 10, 3, hex('#28303c'))
    q.set(cx - 4, 9, GLASS_L)
    q.rect(cx - 1, 124, 3, 32, JET_TAIL)
    q.vline(cx - 1, 126, 154, hueShade(JET_TAIL, 1.4))
    q.rect(cx - 2, 40, 4, 1, JET_ACCENT)
    // a cabin window line peeking along each flank
    for (let y = 24; y < 124; y += 4) {
      q.set(cx - 8, y, hex('#3a4250'))
      q.set(cx + 7, y, hex('#3a4250'))
    }
  })
  // nav lights: red on the left tip, green on the right, white strobes flashing
  p.rect(cx - 75, 106, 2, 2, hex('#ff3a3a'))
  p.rect(cx + 73, 106, 2, 2, hex('#3aff6a'))
  if (frame % 2 === 0) {
    p.rect(cx - 75, 108, 2, 1, hex('#ffffff'))
    p.rect(cx + 73, 108, 2, 1, hex('#ffffff'))
    p.rect(cx - 1, 155, 2, 2, hex('#ffffff'))
  }
  p.set(cx, 70, frame % 2 ? hex('#ff3a3a') : hex('#8a2020'))
  return p
}

// ---------------------------------------------------------------- the registry

const CAR_SIZES = (side: Size, end: Size): readonly [Size, Size, Size] => [side, end, end]

const carKind = (name: string, look: (v: number) => Car, side: Size, end: Size, variants: readonly string[]): FleetKind => ({
  name,
  sizes: CAR_SIZES(side, end),
  frames: 2,
  fps: 8,
  variants,
  lift: 0,
  layer: 'road',
  paint(p, dir, frame, variant) {
    const c = look(variant)
    if (dir === 1 || dir === 2) side3(p, dir === 2, (q) => void carSide(q, c, frame))
    else carEnd(p, c, dir === 3, frame)
  },
})

/** A side view with no labels. */
const side3 = (p: Pix, right: boolean, paint: (q: Pix) => void) => side(p, right, (q) => paint(q))

export const FLEET: Record<FleetId, FleetKind> = {
  waymo: {
    name: 'Waymo',
    sizes: CAR_SIZES([72, 52], [38, 74]),
    frames: 4,
    fps: 10,
    variants: ['Jaguar I-PACE'],
    lift: 0,
    layer: 'road',
    paint(p, dir, frame) {
      if (dir === 1 || dir === 2) side(p, dir === 2, (q, labels) => waymoSide(q, frame, labels))
      else waymoEnd(p, dir === 3, frame)
    },
  },
  zoox: {
    name: 'Zoox',
    sizes: CAR_SIZES([60, 54], [40, 70]),
    frames: 2,
    fps: 8,
    variants: ['Robotaxi'],
    lift: 0,
    layer: 'road',
    paint(p, dir, frame) {
      if (dir === 1 || dir === 2) side(p, dir === 2, (q, labels) => zooxSide(q, frame, labels))
      else zooxEnd(p, dir === 3, frame)
    },
  },
  cybercab: carKind('Cybercab', CYBERCAB, [68, 40], [36, 64], CAB_PAINT),
  muni: {
    name: 'DART',
    sizes: CAR_SIZES([150, 72], [50, 140]),
    frames: 2,
    fps: 6,
    variants: MUNI_ROUTES,
    lift: 0,
    layer: 'road',
    paint(p, dir, frame, variant) {
      if (dir === 1 || dir === 2) side(p, dir === 2, (q, labels) => muniSide(q, frame, variant, labels))
      else muniEnd(p, dir === 3, frame, variant)
    },
  },
  lrv: {
    name: 'DART',
    sizes: CAR_SIZES([150, 82], [50, 140]),
    frames: 2,
    fps: 6,
    variants: METRO_LINES,
    lift: 0,
    layer: 'road',
    paint(p, dir, frame, variant) {
      if (dir === 1 || dir === 2) side(p, dir === 2, (q, labels) => lrvSide(q, frame, variant, labels))
      else lrvEnd(p, dir === 3, frame, variant)
    },
  },
  police: {
    name: 'DPD',
    sizes: CAR_SIZES([72, 50], [40, 74]),
    frames: 4,
    fps: 8,
    variants: ['Police Interceptor'],
    lift: 0,
    layer: 'road',
    paint(p, dir, frame, _variant, opts) {
      const on = opts.siren !== false
      if (dir === 1 || dir === 2) side(p, dir === 2, (q, labels) => policeSide(q, frame, on, labels))
      else policeEnd(p, dir === 3, frame, on)
    },
  },
  drone: {
    name: 'Police drone',
    sizes: [
      [36, 46],
      [36, 46],
      [36, 46],
    ],
    frames: 4,
    fps: 16,
    variants: ['DPD'],
    lift: 0,
    layer: 'air',
    paint: (p, dir, frame, _variant, opts) => paintDrone(p, dir, frame, opts.siren !== false),
  },
  lime: {
    name: 'Lime',
    sizes: CAR_SIZES([44, 40], [26, 40]),
    frames: 2,
    fps: 8,
    variants: ['Gen 4'],
    lift: 8,
    layer: 'sidewalk',
    paint(p, dir, frame, _variant, opts) {
      const parked = !!opts.parked
      if (dir === 1 || dir === 2) limeSide(p, dir === 2, parked ? 0 : frame, parked)
      else limeEnd(p, dir === 3, parked ? 0 : frame, parked)
    },
  },
  lyft: {
    name: 'Bay Wheels',
    sizes: CAR_SIZES([50, 36], [26, 36]),
    frames: 2,
    fps: 8,
    variants: ['e-bike', 'road bike', 'road bike', 'road bike'],
    lift: 8,
    layer: 'sidewalk',
    paint(p, dir, frame, variant, opts) {
      const parked = !!opts.parked
      const own = variant > 0 ? ROAD_BIKE[(variant - 1) % ROAD_BIKE.length]! : null
      if (own) {
        if (dir === 1 || dir === 2) roadBikeSide(p, dir === 2, frame, own)
        else roadBikeEnd(p, dir === 3, frame, own)
      } else if (dir === 1 || dir === 2) lyftSide(p, dir === 2, parked ? 0 : frame, parked)
      else lyftEnd(p, dir === 3, parked ? 0 : frame, parked)
    },
  },
  model3: carKind('Model 3', MODEL3, [70, 40], [38, 66], TESLA_PAINT),
  modely: carKind('Model Y', MODELY, [72, 46], [40, 70], TESLA_PAINT),
  cybertruck: carKind('Cybertruck', CYBERTRUCK, [80, 50], [42, 78], TRUCK_PAINT),
  prius: carKind('Prius', PRIUS, [68, 44], [36, 64], PRIUS_PAINT),
  plane: {
    name: 'Plane',
    sizes: [
      [160, 160],
      [160, 160],
      [160, 160],
    ],
    frames: 2,
    fps: 2,
    variants: ['Airliner'],
    lift: 0,
    layer: 'air',
    paint: (p, dir, frame) => p.blit(turned(jetTop(frame), dir), 0, 0),
  },
}

export const FLEET_IDS = Object.keys(FLEET) as FleetId[]

/** Sprite size in art pixels for `id` facing `dir`. */
export function fleetSize(id: FleetId, dir: Dir): Size {
  const s = FLEET[id].sizes
  return dir === 1 || dir === 2 ? s[0] : dir === 0 ? s[1] : s[2]
}

/** Paints `id` facing `dir` into `p` (sized by fleetSize), bottom-centre on the vehicle's position. */
export function paintFleet(p: Pix, id: FleetId, dir: Dir, frame: number, variant = 0, opts: FleetOpts = {}): void {
  const k = FLEET[id]
  k.paint(p, dir, ((frame % k.frames) + k.frames) % k.frames, Math.abs(variant | 0) % k.variants.length, opts)
}

/** A fresh Pix of `id` facing `dir` (cache it by id, dir, frame, variant and opts). */
export function fleetPix(id: FleetId, dir: Dir, frame = 0, variant = 0, opts: FleetOpts = {}): Pix {
  const [w, h] = fleetSize(id, dir)
  const p = new Pix(w, h)
  paintFleet(p, id, dir, frame, variant, opts)
  return p
}

// ---------------------------------------------------------------- the window seat (intro)

/**
 * The view from a window seat: cabin wall, the oval window, the seat in front. The window's pane is left
 * clear: draw the city into `WINDOW_SEAT.pane` first, then this frame over it.
 */
export const WINDOW_SEAT = { w: 240, h: 160, pane: { cx: 92, cy: 74, rx: 28, ry: 40 }, frames: 2, fps: 2 } as const

const WALL_D = hex('#cfc6b4')
const SEAT = hex('#2b3650')
const SEAT_D = hex('#1d2538')

export function paintWindowSeat(p: Pix, frame = 0): void {
  const { w, h, pane } = WINDOW_SEAT
  // the cabin wall: soft vertical bands, panel seams, a strip of overhead bin
  p.gradV(0, 0, w, h, hex('#f1ece2'), WALL_D, 4)
  p.rect(0, 0, w, 14, hex('#ddd6c8'))
  p.hline(0, w - 1, 14, hex('#bdb4a2'))
  p.hline(0, w - 1, 15, hex('#f7f3ea'))
  p.vline(36, 16, h - 1, hex('#d6cebe'))
  p.vline(150, 16, h - 1, hex('#d6cebe'))
  // the window: a deep reveal round a clear oval
  const sq = (x: number, y: number, rx: number, ry: number) => Math.abs((x + 0.5 - pane.cx) / rx) ** 2.6 + Math.abs((y + 0.5 - pane.cy) / ry) ** 2.6
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (sq(x, y, pane.rx + 12, pane.ry + 13) > 1) continue
      const inner = sq(x, y, pane.rx, pane.ry)
      if (inner <= 1) p.data[y * w + x] = 0
      else if (sq(x, y, pane.rx + 6, pane.ry + 7) <= 1) {
        // the reveal: lit along its lower right, shadowed along its upper left
        const t = (x - pane.cx) / pane.rx + (y - pane.cy) / pane.ry
        p.data[y * w + x] = t > 0 ? hex('#ddd5c5') : hex('#b8ae9b')
      } else p.data[y * w + x] = sq(x, y, pane.rx + 10, pane.ry + 11) <= 1 ? hex('#f6f2ea') : hex('#cbc2b0')
    }
  // the blind, pulled almost all the way up, with its grip
  for (let y = pane.cy - pane.ry - 1; y < pane.cy - pane.ry + 7; y++)
    for (let x = pane.cx - pane.rx; x <= pane.cx + pane.rx; x++) if (sq(x, y, pane.rx, pane.ry) <= 1) p.set(x, y, y === pane.cy - pane.ry + 6 ? hex('#a89f8d') : hex('#efe9dd'))
  p.rect(pane.cx - 5, pane.cy - pane.ry + 7, 10, 2, hex('#a89f8d'))
  // the wing below, catching the light, and its strobe
  for (let y = pane.cy + 12; y < pane.cy + pane.ry; y++)
    for (let x = pane.cx - pane.rx; x < pane.cx + 6; x++) {
      if (sq(x, y, pane.rx, pane.ry) > 1) continue
      const edge = pane.cy + 12 + (x - (pane.cx - pane.rx)) * 0.55
      if (y >= edge) p.set(x, y, y < edge + 2 ? hex('#f2f4f7') : x % 9 === 0 ? hex('#9aa1ac') : hex('#c3c9d2'))
    }
  if (frame % 2 === 0) p.rect(pane.cx + 2, pane.cy + 30, 2, 2, hex('#ffffff'))
  // glass: a faint tint and two streaks of reflection
  for (let y = pane.cy - pane.ry; y <= pane.cy + pane.ry; y++)
    for (let x = pane.cx - pane.rx; x <= pane.cx + pane.rx; x++) {
      if (sq(x, y, pane.rx, pane.ry) > 1) continue
      const d = x - pane.cx + (y - pane.cy) * 0.6
      if ((d > -18 && d < -15) || (d > -10 && d < -9)) p.set(x, y, rgb(255, 255, 255, 46))
      else if (!p.get(x, y)) p.set(x, y, rgb(190, 215, 240, 22))
    }
  // the armrest along the bottom
  rrect(p, 0, h - 16, 128, 16, [0, 6, 0, 0], hex('#9a9488'))
  p.hline(0, 121, h - 16, hex('#b9b3a6'))
  p.rect(0, h - 4, 128, 4, hex('#7d776b'))
  p.rect(104, h - 13, 8, 4, hex('#5d584f'))
  // the seat in front: headrest cover, seatback screen with the flight map, tray table, pocket
  const sx = 168
  rrect(p, sx, 6, w - sx + 8, h - 6, [16, 0, 0, 0], SEAT)
  p.vline(sx, 18, h - 1, hueShade(SEAT, 1.25))
  for (let y = 20; y < h; y += 2) for (let x = sx + 2 + ((y >> 1) % 2); x < w; x += 3) p.set(x, y, SEAT_D)
  rrect(p, sx + 8, 10, w - sx - 6, 22, [8, 0, 0, 0], hex('#ebe6da'))
  p.hline(sx + 12, w - 1, 31, hex('#c9c2b2'))
  const scr = { x: sx + 14, y: 40, w: 52, h: 34 }
  p.rect(scr.x - 2, scr.y - 2, scr.w + 4, scr.h + 4, hex('#0d1014'))
  p.rect(scr.x, scr.y, scr.w, scr.h, hex('#1b4f8a'))
  // a little moving map: the peninsula, the bay, our arc into DAL
  p.poly([scr.x + 6, scr.y, scr.x + 22, scr.y, scr.x + 26, scr.y + 14, scr.x + 30, scr.y + scr.h, scr.x, scr.y + scr.h, scr.x, scr.y + 10], hex('#c9b98c'))
  p.poly([scr.x + 34, scr.y, scr.x + scr.w, scr.y, scr.x + scr.w, scr.y + scr.h, scr.x + 40, scr.y + scr.h, scr.x + 38, scr.y + 16], hex('#b9aa7c'))
  for (let i = 0; i < 20; i += 2) p.set(scr.x + 50 - i * 2, scr.y + 6 + Math.round(i * 0.9), hex('#ffffff'))
  const t = frame % 2 ? 12 : 10
  p.rect(scr.x + 50 - t * 2 - 1, scr.y + 5 + Math.round(t * 0.9), 3, 3, hex('#ffd84a'))
  p.text('DAL', scr.x + 3, scr.y + scr.h - 7, hex('#ffffff'))
  p.set(scr.x + 14, scr.y + 22, hex('#ff5a5a'))
  // tray table outline and latch, the seat pocket below
  p.stroke(sx + 10, 84, w - sx - 6, 40, hex('#3b4762'))
  p.rect(sx + 36, 86, 10, 3, hex('#8d96a8'))
  p.rect(sx + 8, 130, w - sx - 4, 30, hex('#232c42'))
  p.hline(sx + 8, w - 1, 130, hex('#3f4a64'))
  p.text('FTA', sx + 26, 140, hex('#5d6884'))
}
