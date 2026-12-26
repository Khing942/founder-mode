// The road fleet as voxel models (engine/art/vox.ts), so traffic, police and your own car are drawn turned to
// the street's real angle instead of one of four facings skewed to fit. The models are built from the same
// specs and colours as the hand-painted four-way sprites in ./fleet.ts (lengths, cabins, wheels, liveries).
// Bikes and scooters (ridden standing, drawn with their rider), the drone and the plane keep their sprites.
import { type Color, Pix, hex, hueShade } from '../../../engine/art/pix'
import { Vox } from '../../../engine/art/vox'
import {
  AMBER,
  CLAD,
  CYBERCAB,
  CYBERTRUCK,
  type Car,
  GLASS,
  GLASS_H,
  GLASS_L,
  GLASS_M,
  HEAD,
  LED,
  LIDAR,
  METRO_LINES,
  MODEL3,
  MODELY,
  MUNI_RED,
  MUNI_ROOF,
  MUNI_ROUTES,
  MUNI_SILVER,
  PLATE,
  POLICE,
  PRIUS,
  RIM,
  RIM_H,
  SENSOR,
  SENSOR_L,
  SIREN_B,
  SIREN_B_D,
  SIREN_R,
  SIREN_R_D,
  TAIL,
  TAIL_D,
  TIRE,
  TIRE_L,
  TRIM,
  WAYMO,
  ZOOX_BODY,
  ZOOX_GLASS,
  ZOOX_PANEL,
  ZOOX_TEAL,
  pick,
  routeNo,
} from './fleet'

/** Fleet ids drawn from a voxel model. */
export const MODELLED = new Set(['waymo', 'zoox', 'cybercab', 'muni', 'lrv', 'police', 'model3', 'modely', 'cybertruck', 'prius'])

/** A small deterministic speckle (brushed steel, a used car's paint). */
const speck = (u: number, v: number, z: number) => {
  let h = (u * 374761393 + v * 668265263 + z * 2147483647) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** How far a row `i` of `n` is cut in from a corner of radius `r` (as fleet.ts rrect). */
function cornerCut(r: number, i: number, n: number): number {
  const k = Math.min(i, n - 1 - i)
  if (r <= 0 || k >= r) return 0
  const d = r - k - 0.5
  return Math.max(0, Math.ceil(r - Math.sqrt(Math.max(0, r * r - d * d)) - 0.25))
}

interface CarGeo {
  /** Body spans v in [v0, v1); the body's top is at zb (lower at the nose and tail), the roof's at zr. */
  v0: number
  v1: number
  clear: number
  zb: number
  zr: number
  /** Cabin stations along u: windshield base, roof front, roof back, rear glass base. */
  f: readonly [number, number, number, number]
  mid: number
  /** The body's top at each u. */
  top: (u: number) => number
}

/** A side wheel (tyre with a rim on its outer face) on the axle at u = a. */
function wheel(m: Vox, a: number, r: number, vIn: number, vOut: number, outer: number, frame: number, rim: Color): void {
  const lo = Math.min(vIn, vOut)
  const hi = Math.max(vIn, vOut)
  for (let z = 0; z < Math.ceil(r * 2); z++)
    for (let u = Math.floor(a - r); u <= Math.ceil(a + r); u++) {
      const d = Math.hypot(u + 0.5 - a, z + 0.5 - r)
      if (d > r) continue
      for (let v = lo; v <= hi; v++) {
        let c = d > r - 1 ? TIRE : TIRE_L
        if (v === outer && d <= r - 1.6) c = d <= 1 ? hueShade(rim, 0.6) : rim
        m.set(u, v, z, c)
      }
    }
  // a glint that moves round the rim so the wheel turns
  const ang = (frame % 2 ? 0.25 : -0.75) * Math.PI
  m.set(Math.floor(a + Math.cos(ang) * (r - 2.6)), outer, Math.floor(r + Math.sin(ang) * (r - 2.6)), RIM_H)
}

/** A car from its spec: body, wheels in arches, a cabin with sloped glass, lights, doors and mirrors. */
function carModel(c: Car, frame: number, roofExtra: number, extra?: (m: Vox, g: CarGeo) => void): Vox {
  const L = c.len
  const W = c.wid + 2
  const clear = 3
  const zb = clear + c.bodyH
  const zr = zb + c.cabH
  const m = new Vox(L, W, zr + roofExtra)
  const v0 = 1
  const v1 = W - 1
  const f = c.cab.map((t) => Math.round(t * L)) as unknown as readonly [number, number, number, number]
  const mid = Math.round((f[1] + f[2]) / 2)
  const B = c.body
  const D = c.doors ?? B
  const hood = c.hood ?? B
  const BD = hueShade(B, 0.74)
  // The hood falls toward the nose, the boot toward the tail.
  const top = (u: number) => {
    if (u < f[0]) return zb - Math.round(3 * (1 - u / Math.max(1, f[0])))
    if (u > f[3]) return zb - Math.round(2 * ((u - f[3]) / Math.max(1, L - f[3])))
    return zb
  }
  const g: CarGeo = { v0, v1, clear, zb, zr, f, mid, top }
  const rNose = c.angular ? 1 : 5
  const rTail = c.angular ? 1 : 4
  for (let u = 0; u < L; u++) {
    const cut = u < L / 2 ? cornerCut(rNose, u, L) : cornerCut(rTail, u, L)
    const zt = top(u)
    for (let v = v0 + cut; v < v1 - cut; v++) {
      const side = v === v0 + cut || v === v1 - 1 - cut
      for (let z = clear; z < zt; z++) {
        // tucked under at the sill
        if (z === clear && (v === v0 + cut || v === v1 - 1 - cut)) continue
        let col = z === zt - 1 ? hood : B
        if (side && z < zt - 1) {
          col = u >= f[0] && u <= f[3] && z >= clear + 2 ? D : B
          if (z < clear + 3) col = c.cladding ? CLAD : BD
        }
        if (c.brushed || c.worn) col = hueShade(col, 0.95 + speck(u, v, z) * (c.worn ? 0.14 : 0.1))
        m.set(u, v, z, col)
      }
    }
  }
  // wheels in their arches
  for (const ax of c.axles) {
    const a = ax * L
    const r = c.wheelR
    for (let z = clear; z < zb; z++)
      for (let u = Math.floor(a - r - 2); u <= Math.ceil(a + r + 2); u++) {
        const d = Math.hypot(u + 0.5 - a, z + 0.5 - r)
        for (const v of [v0, v0 + 1, v1 - 2, v1 - 1]) {
          if (d < r + 0.6) m.set(u, v, z, 0)
          else if (d < r + 1.8 && (v === v0 || v === v1 - 1)) m.paint(u, v, z, c.cladding ? CLAD : hueShade(B, 0.58))
        }
      }
    wheel(m, a, r, v0, v0 + 3, v0, frame, c.rimColor ?? RIM)
    wheel(m, a, r, v1 - 4, v1 - 1, v1 - 1, frame, c.rimColor ?? RIM)
  }
  // the cabin: it narrows as it rises and leans in to the roof
  const glassSide = c.tint ? hex('#1b2230') : GLASS_M
  const pillar = c.roof ?? (c.tint ? hex('#15181e') : D)
  const at = (z: number) => {
    const t = (z - zb + 0.5) / c.cabH
    return { uf: Math.round(f[0] + (f[1] - f[0]) * t), ub: Math.round(f[3] - (f[3] - f[2]) * t), ins: 2 + Math.round(t * 2) }
  }
  for (let z = zb; z < zr; z++) {
    const { uf, ub, ins } = at(z)
    // What the level above leaves showing of this one is glass: the windshield, the rear glass, the side windows.
    const up = z + 1 < zr ? at(z + 1) : null
    for (let u = uf; u < ub; u++)
      for (let v = v0 + ins; v < v1 - ins; v++) {
        const sideIn = up ? Math.min(v - (v0 + up.ins), v1 - up.ins - 1 - v) : Math.min(v - (v0 + ins), v1 - ins - 1 - v)
        let col: Color = c.roof ?? hueShade(B, 1.02)
        if (!up) col = c.glassRoof && u > uf + 1 && u < ub - 2 && sideIn > 0 ? GLASS : (c.roof ?? B)
        else if (u < up.uf || u === uf) col = sideIn < 1 ? pillar : GLASS_M
        else if (u >= up.ub || u === ub - 1) col = c.angular ? B : sideIn < 1 ? pillar : GLASS
        else if (sideIn < 0 || v === v0 + ins || v === v1 - 1 - ins) {
          const post = u <= uf + 1 || u >= ub - 2 || (!c.twoDoor && u === mid) || z === zb
          col = post ? pillar : glassSide
        }
        m.set(u, v, z, col)
      }
  }
  // a glint on the windshield and side glass
  m.paint(f[0] + 1, v0 + 6, zb + 1, GLASS_L)
  m.paint(f[0] + 2, v0 + 7, zb + 2, GLASS_H)
  // door seams and handles, mirrors
  const seam = hueShade(D, 0.72)
  const seams = c.twoDoor ? [f[0] + 1, f[2] + 2] : c.tint ? [f[0] + 1] : [f[0] + 1, mid, f[3] - 2]
  for (const su of seams)
    for (let z = clear + 3; z < zb - 1; z++) {
      m.paint(su, v0, z, seam)
      m.paint(su, v1 - 1, z, seam)
    }
  if (c.handles)
    for (const hu of [mid - 5, f[3] - 7]) {
      m.paint(hu, v0, zb - 3, hueShade(D, 1.35))
      m.paint(hu, v1 - 1, zb - 3, hueShade(D, 1.35))
    }
  const mirror = c.tint ? SENSOR : D
  m.box(f[0] + 1, 0, zb, f[0] + 3, 1, zb + 2, mirror)
  m.box(f[0] + 1, W - 1, zb, f[0] + 3, W, zb + 2, mirror)
  // lights, grille, plates and bumpers
  const nose = c.nose ?? 'grille'
  const zn = top(0)
  const cn = cornerCut(rNose, 0, L)
  if (c.angular) {
    for (let v = v0 + 1; v < v1 - 1; v++) {
      m.paint(0, v, zn - 1, HEAD, true)
      m.paint(1, v, zn - 1, HEAD, true)
      m.paint(L - 1, v, top(L - 1) - 2, TAIL, true)
    }
  } else {
    for (let u = 0; u < 3; u++)
      for (let v = v0; v < v1; v++) {
        const edge = v - v0 < 8 || v1 - 1 - v < 8
        if (nose === 'bar' ? true : edge) for (let z = zn - 3; z < zn - 1; z++) m.paint(u, v, z, nose === 'bar' && !edge ? hueShade(HEAD, 0.85) : HEAD, true)
      }
    m.paint(cn + 1, v0 + cn + 1, zn - 3, AMBER, true)
    m.paint(cn + 1, v1 - 2 - cn, zn - 3, AMBER, true)
    const midV = W >> 1
    if (nose === 'grille' || nose === 'police' || nose === 'jaguar' || nose === 'prius') {
      for (let v = midV - 6; v < midV + 6; v++) for (let z = clear + 3; z < zn - 3; z++) m.paint(0, v, z, nose === 'jaguar' ? (speck(v, z, 1) > 0.5 ? CLAD : hex('#4a4c55')) : TRIM, true)
      if (nose !== 'jaguar') for (let v = midV - 4; v < midV + 4; v++) for (let z = clear + 1; z < clear + 3; z++) m.paint(0, v, z, PLATE, true)
    } else for (let v = v0 + 8; v < v1 - 8; v++) for (let z = clear + 1; z < clear + 3; z++) m.paint(0, v, z, CLAD, true)
    if (nose === 'police')
      for (let v = v0 + 6; v < v1 - 6; v++) {
        m.set(0, v, clear + 4, hex('#18181c'))
        if (v === v0 + 6 || v === v1 - 7) for (let z = clear + 1; z < zn; z++) m.set(0, v, z, hex('#18181c'))
      }
    // tail lights: a full-width bar or a lamp at each corner
    const tail = c.tail ?? 'plain'
    const zt = top(L - 1)
    for (let u = L - 3; u < L; u++)
      for (let v = v0; v < v1; v++) {
        const edge = v - v0 < 7 || v1 - 1 - v < 7
        if (tail === 'bar' || edge) for (let z = zt - 3; z < zt - 1; z++) m.paint(u, v, z, z === zt - 2 && tail === 'bar' ? hueShade(TAIL, 1.3) : TAIL, true)
      }
    if (tail === 'plain' || tail === 'prius') for (let v = midV - 4; v < midV + 4; v++) for (let z = clear + 3; z < clear + 5; z++) m.paint(L - 1, v, z, PLATE, true)
    for (let v = v0 + 1; v < v1 - 1; v++) for (let z = clear; z < clear + 2; z++) m.paint(L - 1, v, z, c.cladding || tail === 'bar' ? CLAD : TRIM)
  }
  extra?.(m, g)
  return m
}

/** Writes 3x5 lettering across the car's tail (u = L - 1), readable from behind. */
function tailText(m: Vox, s: string, zTop: number, c: Color): void {
  // From behind, the car's left (v = 0) is on the viewer's left, so the text runs with v.
  const v0 = (m.W - (s.length * 4 - 1)) >> 1
  for (let i = 0; i < s.length; i++) {
    const q = glyphRows(s[i]!)
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) if (q[y]![x] === '#') m.paint(m.L - 1, v0 + i * 4 + x, zTop - y, c, true)
  }
}

/** Writes lettering across the nose (u = 0), readable from in front: the car's right (v high) is on the viewer's left. */
function noseText(m: Vox, s: string, zTop: number, c: Color, u = 0): void {
  const w = s.length * 4 - 1
  const vStart = m.W - 1 - ((m.W - w) >> 1)
  for (let i = 0; i < s.length; i++) {
    const q = glyphRows(s[i]!)
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) if (q[y]![x] === '#') m.paint(u, vStart - (i * 4 + x), zTop - y, c, true)
  }
}

/** Writes lettering on both flanks, centred on u = `at`, readable from each side. */
function flankText(m: Vox, s: string, at: number, zTop: number, c: Color, vL = 0, vR = m.W - 1): void {
  const w = s.length * 4 - 1
  // The left flank is seen with the nose on the viewer's left (text runs with u), the right with it on the right.
  m.text(s, vL, Math.round(at - w / 2), zTop, c, true)
  m.text(s, vR, Math.round(at + w / 2) - 1, zTop, c, false)
}

/** Writes lettering on the roof (top layer at z), readable when the car comes toward the viewer (heading south). */
function roofText(m: Vox, s: string, uTop: number, z: number, c: Color): void {
  const w = s.length * 4 - 1
  const vStart = m.W - 1 - ((m.W - w) >> 1)
  for (let i = 0; i < s.length; i++) {
    const q = glyphRows(s[i]!)
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) if (q[y]![x] === '#') m.paint(uTop - y, vStart - (i * 4 + x), z, c, true)
  }
}

const glyphCache = new Map<string, string[]>()
/** The 3x5 font's rows for one character (the font lives in pix.ts). */
function glyphRows(ch: string): string[] {
  const hit = glyphCache.get(ch)
  if (hit) return hit
  const q = new Pix(3, 5)
  q.text(ch, 0, 0, 1)
  const rows: string[] = []
  for (let y = 0; y < 5; y++) {
    let r = ''
    for (let x = 0; x < 3; x++) r += q.data[y * 3 + x] ? '#' : '.'
    rows.push(r)
  }
  glyphCache.set(ch, rows)
  return rows
}

// ---------------------------------------------------------------- the models

function waymo(frame: number): Vox {
  return carModel(WAYMO, frame, 10, (m, g) => {
    const cv = m.W >> 1
    const cu = g.mid - 1
    // the roof pod, then the spinning lidar drum on it
    m.box(cu - 8, cv - 7, g.zr, cu + 9, cv + 7, g.zr + 3, SENSOR)
    for (let u = cu - 7; u < cu + 8; u++) m.paint(u, cv - 7, g.zr + 2, SENSOR_L)
    const sweep = (frame % 4) * (Math.PI / 2) + Math.PI / 4
    for (let z = g.zr + 3; z < g.zr + 9; z++)
      for (let u = cu - 4; u <= cu + 4; u++)
        for (let v = cv - 4; v <= cv + 4; v++) {
          const d = Math.hypot(u + 0.5 - (cu + 0.5), v + 0.5 - cv)
          if (d > 4.2) continue
          const a = Math.atan2(v + 0.5 - cv, u + 0.5 - (cu + 0.5))
          const lit = z > g.zr + 4 && z < g.zr + 8 && Math.abs(((a - sweep + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.5
          m.set(u, v, z, z === g.zr + 8 ? hex('#7b8592') : lit ? LIDAR : hex('#2b3038'), lit)
        }
    // perimeter lidars on the front fenders and the rear
    for (const u of [3, m.L - 6]) {
      m.box(u, g.v0, g.top(u), u + 3, g.v0 + 3, g.top(u) + 3, SENSOR)
      m.box(u, g.v1 - 3, g.top(u), u + 3, g.v1, g.top(u) + 3, SENSOR)
      m.set(u + 1, g.v0, g.top(u) + 1, LIDAR, true)
      m.set(u + 1, g.v1 - 1, g.top(u) + 1, LIDAR, true)
    }
    flankText(m, 'WAYMO', g.f[0] + 20, g.zb - 3, hex('#5b6470'), g.v0, g.v1 - 1)
    tailText(m, 'WAYMO', g.top(m.L - 1) - 4, hex('#5b6470'))
  })
}

function police(frame: number, on: boolean): Vox {
  return carModel(POLICE, frame, 3, (m, g) => {
    const phase = frame % 4
    const red = on && phase !== 1 ? SIREN_R : SIREN_R_D
    const blue = on && phase !== 0 ? SIREN_B : SIREN_B_D
    const cu = g.f[1] + 2
    const cv = m.W >> 1
    // the light bar across the roof over the front seats
    m.box(cu, g.v0 + 5, g.zr, cu + 4, g.v1 - 5, g.zr + 1, hex('#2a2a30'))
    m.box(cu, g.v0 + 5, g.zr + 1, cu + 4, cv, g.zr + 3, red, true)
    m.box(cu, cv, g.zr + 1, cu + 4, g.v1 - 5, g.zr + 3, blue, true)
    if (on && phase === 3) m.box(cu, cv - 2, g.zr + 1, cu + 4, cv + 2, g.zr + 3, hex('#ffffff'), true)
    // the unit number on the roof for the helicopter, and the doors' lettering and star
    roofText(m, 'DPD', g.f[2] - 2, g.zr - 1, hex('#1c1d22'))
    flankText(m, 'POLICE', g.mid + 2, g.zb - 3, hex('#1c1d22'), g.v0, g.v1 - 1)
    for (const v of [g.v0, g.v1 - 1]) {
      const su = g.f[0] + 4
      for (const [du, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) m.paint(su + du, v, g.zb - 5 + dz, hex('#d9a93a'), true)
    }
    tailText(m, 'DPD', g.top(m.L - 1) - 3, hex('#f2f2ef'))
  })
}

const TESLA_PLAIN = (look: (v: number) => Car) => (frame: number, variant: number) =>
  carModel(look(variant), frame, 0, (m, g) => {
    if (look(variant).tail === 'tesla') {
      const B = look(variant).body
      const light = B === hex('#e9ebee') || B === hex('#a9adb3')
      tailText(m, 'TESLA', g.top(m.L - 1) - 3, hueShade(B, light ? 0.5 : 1.7))
    }
  })

function cybertruck(frame: number, variant: number): Vox {
  const c = CYBERTRUCK(variant)
  const L = c.len
  const W = c.wid + 2
  const clear = 3
  const zb = clear + c.bodyH
  const peak = zb + c.cabH
  const m = new Vox(L, W, peak)
  const u0 = Math.round(c.cab[0] * L)
  const u1 = Math.round(c.cab[1] * L)
  const u3 = L - 1
  // The wedge: the hood rises to the peak over the front seats, then one straight line runs down to the tailgate.
  const ridge = (u: number) => {
    if (u < u0) return zb - 1 + (u / u0) * 1
    if (u < u1) return zb + ((u - u0) / (u1 - u0)) * c.cabH
    return peak - ((u - u1) / (u3 - u1)) * (c.cabH + 1)
  }
  const steel = (u: number, v: number, z: number, base: Color) => hueShade(base, 0.95 + speck(u, v, z) * 0.1)
  for (let u = 0; u < L; u++) {
    const zt = Math.round(ridge(u))
    for (let v = 1; v < W - 1; v++)
      for (let z = clear; z < zt; z++) {
        const upper = z >= zb
        // the cabin's flanks lean in
        const ins = upper ? 1 + Math.round(((z - zb) / c.cabH) * 3) : 0
        if (v < 1 + ins || v > W - 2 - ins) continue
        let col = steel(u, v, z, c.body)
        const flank = v === 1 + ins || v === W - 2 - ins
        if (upper && u >= u0 + 1 && u < u1 + 8 && (flank || z >= zt - 2)) col = u < u1 && !flank ? GLASS_M : GLASS
        if (!upper && z < clear + 3) col = hex('#2c2c33')
        m.set(u, v, z, col)
      }
  }
  // wheels in angular arches
  for (const ax of c.axles) {
    const a = ax * L
    const r = c.wheelR
    for (let z = clear; z < zb - 3; z++)
      for (let u = Math.floor(a - r - 3); u <= Math.ceil(a + r + 3); u++)
        for (const v of [1, 2, W - 3, W - 2]) if (Math.abs(u + 0.5 - a) < r + 3 - Math.max(0, z - r - 1)) m.set(u, v, z, v === 1 || v === W - 2 ? hex('#2c2c33') : 0)
    wheel(m, a, r, 1, 4, 1, frame, c.rimColor ?? RIM)
    wheel(m, a, r, W - 5, W - 2, W - 2, frame, c.rimColor ?? RIM)
  }
  // the light bar across the nose and the tail
  for (let v = 2; v < W - 2; v++) {
    m.paint(0, v, Math.round(ridge(0)) - 1, HEAD, true)
    m.paint(L - 1, v, Math.round(ridge(L - 1)) - 1, TAIL, true)
    m.paint(L - 1, v, Math.round(ridge(L - 1)) - 2, TAIL_D, true)
  }
  return m
}

function zoox(frame: number): Vox {
  const L = 52
  const W = 38
  const clear = 3
  const zt = clear + 26
  const m = new Vox(L, W, zt + 3)
  for (let u = 0; u < L; u++) {
    const cut = cornerCut(5, u, L)
    for (let v = 1 + cut; v < W - 1 - cut; v++)
      for (let z = clear; z < zt; z++) {
        const flank = v === 1 + cut || v === W - 2 - cut
        const end = u <= 1 || u >= L - 2
        let col = z === zt - 1 ? hueShade(ZOOX_BODY, 1.05) : ZOOX_BODY
        if (z < clear + 6) col = ZOOX_PANEL
        else if (flank && u >= 10 && u < L - 10 && z >= clear + 7 && z < clear + 24) col = u === L >> 1 ? hex('#0f1318') : ZOOX_GLASS
        else if ((end || (flank && (u < 6 || u >= L - 6))) && z >= clear + 9 && z < clear + 22) col = ZOOX_GLASS
        else if (end && z >= clear + 7 && z < clear + 9) col = u <= 1 ? HEAD : TAIL
        m.set(u, v, z, col, end && z >= clear + 7 && z < clear + 9)
      }
  }
  // the glass roof panel and a sensor pod on every corner
  m.box(9, 9, zt - 1, L - 9, W - 9, zt, hex('#5d6a78'))
  for (const u of [0, L - 6])
    for (const v of [0, W - 6]) {
      m.box(u, v, zt - 2, u + 6, v + 6, zt + 3, SENSOR)
      m.set(u + 3, v === 0 ? 0 : W - 1, zt, LIDAR, true)
      m.set(u + 2 + (frame % 2), v + 3, zt + 2, hex('#3c8a94'), true)
    }
  for (const a of [8, L - 8]) {
    wheel(m, a, 5, 1, 4, 1, frame, hex('#b9bec4'))
    wheel(m, a, 5, W - 5, W - 2, W - 2, frame, hex('#b9bec4'))
  }
  flankText(m, 'ZOOX', L / 2, clear + 5, ZOOX_TEAL, 1, W - 2)
  noseText(m, 'ZOOX', clear + 5, ZOOX_TEAL)
  return m
}

/** A DART bus, or (metro) a DART light-rail car with its pantograph. */
function muni(frame: number, variant: number, metro: boolean): Vox {
  const L = 142
  const W = 40
  const clear = 3
  const zt = clear + 34
  const m = new Vox(L, W, zt + (metro ? 12 : 5))
  const winLo = clear + 17
  const winHi = clear + 30
  const doors = metro ? [6, 40, 74, 108] : [5, 71]
  const inDoor = (u: number) => doors.some((d) => u >= d && u < d + 14)
  for (let u = 0; u < L; u++) {
    const cut = cornerCut(u < L / 2 ? 4 : 3, u, L)
    for (let v = cut; v < W - cut; v++)
      for (let z = clear; z < zt; z++) {
        const flank = v === cut || v === W - 1 - cut
        const end = u === 0 || u === L - 1
        let col = z === zt - 1 ? MUNI_ROOF : MUNI_SILVER
        if (z < clear + 12) col = z === clear + 11 ? hueShade(MUNI_RED, 1.2) : z < clear + 2 ? hueShade(MUNI_RED, 0.62) : MUNI_RED
        if (flank && z >= winLo - 1 && z <= winHi) col = hex('#1d2028')
        if (flank && z >= winLo && z < winHi && u > 20 && u < L - 4 && !inDoor(u) && (u - 21) % 12 > 1) col = z >= winHi - 2 ? GLASS : GLASS_M
        if (flank && inDoor(u) && z >= clear + 2 && z < zt - 4) col = (u - doors.find((d) => u >= d && u < d + 14)!) % 7 === 0 ? TRIM : GLASS_M
        if (u === 0 && z >= winLo - 4 && z < winHi) col = GLASS_M
        if (end && z >= winLo - 4 && z < winHi && (v < 2 || v >= W - 2)) col = TRIM
        m.set(u, v, z, col)
      }
  }
  // the destination sign over the windshield, headlights, tail lights, the bike rack folded on the nose
  const sign = metro ? pick(METRO_LINES, variant).toUpperCase() : pick(MUNI_ROUTES, variant).toUpperCase()
  const text = sign.length * 4 - 1 <= W - 6 ? sign : sign.split(' ')[0]!
  for (let v = 2; v < W - 2; v++) for (let z = winHi; z < winHi + 7; z++) m.set(0, v, z, TRIM)
  noseText(m, text, winHi + 6, LED)
  for (const v of [2, 3, 4, 5, 6, W - 7, W - 6, W - 5, W - 4, W - 3]) for (let z = clear + 6; z < clear + 9; z++) m.set(0, v, z, HEAD, true)
  noseText(m, metro ? 'METRO' : 'MUNI', clear + 9, hex('#ffffff'))
  for (const v of [1, 2, 3, W - 4, W - 3, W - 2]) for (let z = clear + 10; z < clear + 24; z++) m.set(L - 1, v, z, TAIL, true)
  for (let v = 8; v < W - 8; v++) for (let z = winLo; z < winLo + 8; z++) m.set(L - 1, v, z, TRIM)
  tailText(m, metro ? pick(METRO_LINES, variant).split(' ')[0]! : routeNo(variant), winLo + 6, LED)
  tailText(m, 'MUNI', clear + 9, hex('#ffffff'))
  // side lettering in the red band, the route number by the front door
  flankText(m, metro ? 'METRO' : 'MUNI', 54, clear + 8, hex('#ffffff'))
  flankText(m, 'DART', 92, clear + 8, hex('#ffd9d6'))
  const no = metro ? pick(METRO_LINES, variant).split(' ')[0]! : routeNo(variant)
  for (const v of [0, W - 1]) for (let u = 22; u < 34; u++) for (let z = winHi - 8; z < winHi - 1; z++) m.paint(u, v, z, hex('#0d0f13'))
  flankText(m, no, 28, winHi - 2, LED)
  // the roof: battery and cooling pods (a bus), or the pantograph up to the wire (light rail)
  m.box(40, 6, zt, 86, W - 6, zt + 4, hex('#e4e5e2'))
  for (let u = 43; u < 84; u += 4) for (let v = 7; v < W - 7; v++) m.paint(u, v, zt + 3, hex('#c5c7c6'))
  m.box(L - 30, 9, zt, L - 8, W - 9, zt + 3, hex('#dcdddb'))
  if (metro) {
    const cu = L >> 1
    m.box(cu - 10, 8, zt + 4, cu + 10, W - 8, zt + 5, hex('#55585f'))
    for (let i = 0; i < 6; i++) {
      m.set(cu - 8 + i, W >> 1, zt + 5 + i, hex('#8a8e96'))
      m.set(cu + 8 - i, W >> 1, zt + 5 + i, hex('#8a8e96'))
    }
    m.box(cu - 2, 6, zt + 11, cu + 2, W - 6, zt + 12, hex('#2a2c32'))
  }
  for (const a of [30, L - 28]) {
    for (let z = clear; z < clear + 14; z++)
      for (let u = a - 10; u <= a + 10; u++) {
        const d = Math.hypot(u + 0.5 - a, z + 0.5 - 6.5)
        for (const v of [0, 1, W - 2, W - 1]) if (d < 8.5) m.set(u, v, z, d < 7 ? 0 : hex('#2b2a31'))
      }
    wheel(m, a, 6.5, 1, 4, 1, frame, RIM)
    wheel(m, a, 6.5, W - 5, W - 2, W - 2, frame, RIM)
  }
  return m
}

const builders: Record<string, (frame: number, variant: number, siren: boolean) => Vox> = {
  waymo: (f) => waymo(f),
  zoox: (f) => zoox(f),
  police: (f, _v, s) => police(f, s),
  muni: (f, v) => muni(f, v, false),
  lrv: (f, v) => muni(f, v, true),
  cybertruck: (f, v) => cybertruck(f, v),
  model3: TESLA_PLAIN(MODEL3),
  modely: TESLA_PLAIN(MODELY),
  prius: TESLA_PLAIN(PRIUS),
  cybercab: TESLA_PLAIN(CYBERCAB),
}

/** Recently used models (a bus is a couple of MB): a few dozen covers every vehicle on screen. */
const models = new Map<string, Vox>()
const MODELS_KEPT = 32

/** The voxel model of a fleet vehicle, or null for one drawn from sprites. */
export function fleetModel(id: string, frame: number, variant: number, siren: boolean): Vox | null {
  const b = builders[id]
  if (!b) return null
  const key = `${id}|${frame}|${variant}|${siren ? 1 : 0}`
  let m = models.get(key)
  if (m) models.delete(key)
  else {
    m = b(frame, variant, siren)
    if (models.size >= MODELS_KEPT) models.delete(models.keys().next().value!)
  }
  models.set(key, m)
  return m
}
