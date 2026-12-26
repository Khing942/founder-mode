// Street things that belong to one place: the crab stands on Jefferson Street at Fisherman's Wharf,
// Valencia's parklets, the Slow Streets' signs and the main streets' murals. Both stand on the sidewalk (city.ts lets the kinds in
// ON_WALK sit there), so neither blocks it. Conventions are in ./ART.md; registered in objects.ts.
import { Pix, hex, hueShade, rgb } from '../../../engine/art/pix'
import type { ObjectKind } from '../../../engine/types'

/** Kinds placed on sidewalk tiles rather than open land. */
export const ON_WALK = new Set(['crab_stand', 'parklet_v', 'slow_street_sign', 'mural_wall'])

const shadow = (p: Pix, cx: number, cy: number, rx: number, ry: number, a = 60) => p.ellipse(cx, cy, rx, ry, rgb(0, 0, 0, a))

/** A crab: a red shell, legs either side, two claws up. */
function crab(p: Pix, x: number, y: number, col = hex('#d8402a')): void {
  p.ellipse(x, y, 3, 2, col)
  p.set(x - 1, y - 1, hueShade(col, 1.3))
  for (const d of [-4, 4]) {
    p.set(x + d, y + 1, hueShade(col, 0.7))
    p.set(x + Math.sign(d) * 3, y - 2, col)
    p.set(x + Math.sign(d) * 3, y - 3, hueShade(col, 0.8))
  }
}

/** Jefferson Street's crab stands: steel pots steaming, Dungeness on ice, a striped awning and the crab sign. */
function crabStand(p: Pix, frame: number): void {
  const steel = hex('#a8b0b8')
  shadow(p, 32, 56, 30, 4)
  // The counter: ice and crabs on top, a steel front.
  p.rect(4, 36, 56, 18, hueShade(steel, 0.8))
  for (let x = 6; x < 58; x += 6) p.rect(x, 38, 1, 15, hueShade(steel, 0.65))
  p.rect(4, 32, 56, 5, hex('#eef6fa'))
  for (let i = 0; i < 6; i++) crab(p, 10 + i * 9, 33)
  // Two pots behind, steam rising (two frames).
  for (const x of [14, 40]) {
    p.rect(x, 22, 12, 10, hex('#5a6068'))
    p.rect(x, 22, 12, 2, hueShade(steel, 1.1))
    for (let k = 0; k < 3; k++) p.rect(x + 2 + k * 4 + (frame + k) % 2, 14 - k * 2, 2, 6, rgb(240, 244, 248, 150))
  }
  // Awning and the sign over it.
  for (let x = 0; x < 64; x += 8) p.rect(x, 8, 8, 6, (x / 8) % 2 ? hex('#f4f2ec') : hex('#c8302a'))
  p.rect(0, 14, 64, 1, hex('#8a2a22'))
  for (const x of [2, 60]) p.rect(x, 14, 2, 22, hex('#5a5a60'))
  p.rect(18, 0, 28, 8, hex('#c8302a'))
  p.rect(18, 0, 28, 1, hex('#e86a4a'))
  p.text('CRAB', 24, 2, hex('#f8f0e0'))
}

/** A parklet turned along a north-south street: a deck in the parking lane, planters, a bench, two tables. */
function parkletV(p: Pix, v: number): void {
  const wood = v % 2 ? hex('#b48654') : hex('#9a7048')
  const box = hex('#5a5e62')
  shadow(p, 18, 92, 14, 3)
  p.rect(4, 6, 26, 86, wood)
  for (let y = 6; y < 92; y += 4) p.rect(4, y, 26, 1, hueShade(wood, 0.84))
  p.rect(4, 88, 26, 5, hueShade(wood, 0.62))
  // Planters on the street side and both ends, flowers in them.
  for (const [x, y, w, h] of [[24, 6, 6, 86], [4, 4, 26, 6], [4, 86, 26, 4]] as const) {
    p.rect(x, y, w, h, box)
    p.rect(x, y, w, 1, hueShade(box, 1.25))
  }
  for (let y = 10; y < 84; y += 7) {
    p.disc(27, y, 3, y % 14 < 7 ? hex('#5c8c3c') : hex('#4f8a4a'))
    if (y % 21 < 7) p.set(27, y - 1, hex('#e85a7a'))
  }
  // A bench along the curb, two café tables with stools, an umbrella on one.
  p.rect(6, 14, 4, 66, hueShade(wood, 1.15))
  for (const y of [30, 62]) {
    p.disc(16, y, 4, hex('#5a5e66'))
    p.rect(15, y + 4, 2, 4, hex('#2a2c30'))
    for (const dy of [-8, 8]) p.disc(16, y + dy, 2, hex('#c8a060'))
  }
  p.disc(16, 54, 9, v % 3 === 0 ? hex('#2a6a9a') : hex('#c8402a'))
  p.disc(16, 54, 6, v % 3 === 0 ? hex('#3a7aaa') : hex('#d85a3a'))
  p.disc(16, 54, 1, hex('#e8e4dc'))
}

/** A Slow Street's sign: the orange A-frame at the corner, local traffic only. */
function slowStreet(p: Pix): void {
  shadow(p, 16, 46, 12, 3)
  const orange = hex('#e8742a')
  // The A-frame's legs and its striped bar.
  for (const [x0, x1] of [[6, 10], [26, 22]] as const) p.line(x0, 46, x1, 24, hex('#d8d8d0'))
  for (let x = 6; x < 26; x += 4) p.rect(x, 36, 4, 4, (x / 4) % 2 ? WHITE_ : orange)
  // The sign on top.
  p.rect(5, 10, 22, 16, hex('#f4f2ec'))
  p.rect(5, 10, 22, 2, orange)
  p.rect(5, 24, 22, 2, orange)
  p.text('SLOW', 8, 13, hex('#1a1a1a'))
  p.text('ST', 12, 19, hex('#1a1a1a'))
}

const WHITE_ = hex('#f4f2ec')

/** A mural on the wall by the sidewalk: each its own design (sunsets, a face, flowers, rays, stripes, the bay). */
function muralWall(p: Pix, v: number): void {
  const PAL = ['#e0402a', '#f08a2a', '#f2d23a', '#3a9a4a', '#2a6ac8', '#7a3a9a', '#e87aa8', '#2ab0b0'].map((c) => hex(c))
  const W = 64
  const H = 34
  const top = 8
  p.rect(0, top + H, W, 4, rgb(0, 0, 0, 50))
  const c1 = PAL[v % PAL.length]!
  const c2 = PAL[(v * 3 + 2) % PAL.length]!
  const kind = v % 6
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let c
      if (kind === 0) c = y < 20 ? (Math.hypot(x - 44, y - 16) < 7 ? hex('#f8d040') : hueShade(hex('#f08a2a'), 0.7 + y / 40)) : y < 20 + ((x * 7) % 5) ? hex('#3a2a4a') : hex('#2a1a3a')
      else if (kind === 1) c = Math.hypot(x - 30, y - 16) < 12 ? (Math.hypot(x - 34, y - 14) < 2 ? hex('#1a1a1a') : hex('#c8906a')) : y > 24 ? hex('#2a1a14') : c1
      else if (kind === 2) c = (x * 5 + y * 3) % 9 < 2 ? PAL[(x + y) % 6]! : hex('#3a8a4a')
      else if (kind === 3) c = PAL[Math.floor(Math.hypot(x - W / 2, y + 6) / 5) % 6]!
      else if (kind === 4) c = Math.floor((x + y) / 5) % 2 ? c1 : c2
      else c = Math.abs(y - 14 - Math.sin(x / 6) * 4) < 4 ? hex('#f4f2ec') : y > 14 ? hex('#2a5a9a') : hex('#6aa8d8')
      p.set(x, top + y, x === 0 || x === W - 1 || y === 0 ? hueShade(c, 0.7) : c)
    }
  // The wall's coping.
  p.rect(0, top - 2, W, 3, hex('#9a948a'))
}

export const STREET_PROPS: ObjectKind[] = [
  { id: 'crab_stand', name: 'Crab stand', foot: [2, 1], solid: false, size: [64, 58], frames: 2, fps: 2, use: 'eat', paint: (p, f) => crabStand(p, f) },
  { id: 'parklet_v', name: 'Parklet', foot: [1, 3], solid: false, size: [34, 96], variants: 6, use: 'sit', paint: (p, _f, v) => parkletV(p, v) },
  { id: 'slow_street_sign', name: 'Slow Street', foot: [1, 1], solid: false, size: [32, 50], paint: (p) => slowStreet(p) },
  { id: 'mural_wall', name: 'Mural', foot: [2, 1], solid: false, size: [64, 48], variants: 16, paint: (p, _f, v) => muralWall(p, v) },
]
