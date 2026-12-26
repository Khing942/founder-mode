// Austin's landmarks, each painted from its real footprint (landmarks-data.ts). Conventions are
// in ./ART.md.
//
// A landmark stands on its true outline at 8 m a tile, seen the game's way (from above, a little from
// the south): every part of it is its footprint pushed up by its height, so the roof is the outline
// raised and the walls that face south hang below it. `Scene` does that projection (prisms, tapers,
// domes, cylinders), and each landmark's own function adds what makes it itself: Moody Center's
// curving tiers, the Republic Square's clock tower, the Congress Avenue's towers and cables.
//
// Each landmark paints the sprite into `p` and, into `g`, only what glows at night; every random
// choice comes from a fixed seed, so both passes agree.
import { type Color, Pix, hex, hueShade, mix, rgb, shade, textWidth } from '../../../engine/art/pix'
import { type Rng, hash, rng } from '../../../engine/math'
import { TILE } from '../../../engine/types'
import { DECK_PX } from '../geo'
import { BB, CLARION, GG, type LmGeom, type LmRing, defPoints, inPart, landmarkGeoms, obbOf } from '../landmarks-data'
import { type SignCat, paintBoard } from './signs'

export interface Landmark {
  id: string
  name: string
  /** Footprint in tiles (its rectangle; which tiles are solid is the city's business). */
  foot: readonly [number, number]
  /** Sprite size in art pixels; bottom-aligned with the footprint and centred across it. */
  size: readonly [number, number]
  /** Door column within the footprint (on its bottom row), or null for no way in. */
  door: number | null
  /** False for things people walk under or through (a gate arch). Default true. */
  solid?: boolean
  frames?: number
  paint(p: Pix, frame: number): void
  glow?(p: Pix, frame: number): void
}

// ---------------------------------------------------------------- palette

const SH = rgb(0, 0, 0, 56)
const SH2 = rgb(0, 0, 0, 96)
const GLASS = hex('#34445a')
const GLASS_SKY = hex('#5a7896')
const GLINT = hex('#a8c4dc')
const WARM = hex('#ffd77e')
const WARM2 = hex('#ffe9a8')
const COOL = hex('#e8f0ff')
const BEACON = hex('#ff3a3a')
const IRON = hex('#26262c')
const GOLD = hex('#e3b448')
const LEAF = [hex('#2e5230'), hex('#3e6b3a'), hex('#4f8a46'), hex('#6aa556')]
const ORANGE = hex('#c0362c')
const WHITE = hex('#f4f2ec')
const CONCRETE = hex('#c9c4b8')
const ROOF = hex('#9c968c')

/** Pixels a height in metres rises: 4.5 a metre (the city's storeys) up to 60 m, then 2.4 so towers stay on screen. */
export const zpx = (m: number) => (m <= 60 ? m * 4.5 : 270 + (m - 60) * 2.4)

const h01 = (...n: number[]) => hash(...n) / 4294967296

const shades = new Map<number, Color>()
/** hueShade, remembered (walls shade millions of pixels with a handful of colours). */
function lit(c: Color, f: number): Color {
  const k = c * 64 + Math.round(f * 40)
  let v = shades.get(k)
  if (v === undefined) {
    v = hueShade(c, Math.round(f * 40) / 40)
    if (shades.size > 60000) shades.clear()
    shades.set(k, v)
  }
  return v
}

// ---------------------------------------------------------------- the projection

/** One wall face: its outward normal, length and height in pixels, and how lit it is. */
export interface Face {
  nx: number
  ny: number
  len: number
  h: number
  /** Which edge of the ring (stable across both passes). */
  k: number
  light: number
}
/** A wall's colour at (u along it, v up it), pixels; 0 leaves it clear. */
type WallFn = (u: number, v: number, f: Face) => Color
/** A roof's colour at a ground point, pixels from the sprite's ground origin. */
type RoofFn = (x: number, y: number) => Color

interface Mat {
  wall: WallFn
  glow?: WallFn
}

class Scene {
  readonly W: number
  readonly H: number
  readonly r: Rng
  private seen: Int32Array
  private gen = 0

  constructor(
    readonly p: Pix,
    readonly g: Pix,
    readonly geo: LmGeom,
    readonly top: number,
    readonly frame: number,
  ) {
    this.W = p.w
    this.H = p.h
    this.r = rng(geo.def.id)
    this.seen = new Int32Array(this.W * this.H)
  }

  /** Sprite x of a tile x. */
  X(tx: number): number {
    return (tx - this.geo.x0) * TILE
  }
  /** Sprite y of a tile y on the ground. */
  Y(ty: number): number {
    return (ty - this.geo.y0) * TILE + this.top
  }
  /** Sprite point of a tile point at height z (pixels). */
  at(tx: number, ty: number, z = 0): [number, number] {
    return [this.X(tx), this.Y(ty) - z]
  }

  /** Fills rings (even-odd, so courtyards stay open) shifted up by z, colour by ground point. */
  fill(rings: readonly LmRing[], z: number, col: Color | RoofFn, out: Pix = this.p, mark = 0, dx = 0, dy = 0): void {
    let minY = Infinity
    let maxY = -Infinity
    const segs: number[] = []
    for (const r of rings) {
      const n = r.pts.length / 2
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        const ax = this.X(r.pts[i * 2]!) + dx
        const ay = this.Y(r.pts[i * 2 + 1]!) - z + dy
        const bx = this.X(r.pts[j * 2]!) + dx
        const by = this.Y(r.pts[j * 2 + 1]!) - z + dy
        segs.push(ax, ay, bx, by)
        minY = Math.min(minY, ay, by)
        maxY = Math.max(maxY, ay, by)
      }
    }
    const xs: number[] = []
    const fn = typeof col === 'number' ? null : col
    for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(this.H - 1, Math.ceil(maxY)); y++) {
      const py = y + 0.5
      xs.length = 0
      for (let s = 0; s < segs.length; s += 4) {
        const ay = segs[s + 1]!
        const by = segs[s + 3]!
        if (ay > py !== by > py) xs.push(segs[s]! + ((py - ay) / (by - ay)) * (segs[s + 2]! - segs[s]!))
      }
      xs.sort((a, b) => a - b)
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let x = Math.max(0, Math.round(xs[k]!)); x < Math.min(this.W, Math.round(xs[k + 1]!)); x++) {
          const c = fn ? fn(x - dx, y + z - this.top - dy) : (col as Color)
          if (c >>> 24) out.set(x, y, c)
          if (mark) this.seen[y * this.W + x] = mark
        }
    }
  }

  /** A soft shadow of a footprint on the ground, down and to the right. */
  shadow(rings: readonly LmRing[], d = 5, col = SH): void {
    this.fill(rings, 0, col, this.p, 0, d, Math.round(d * 0.6))
  }

  /** Walls facing south, from z0 to z1 pixels, nearest last. */
  walls(rings: readonly LmRing[], z0: number, z1: number, mat: Mat | Color, vo = 0, tops?: readonly LmRing[], topAt?: (tx: number, ty: number) => number): void {
    const m: Mat = typeof mat === 'number' ? { wall: () => mat } : mat
    const edges: { ax: number; ay: number; bx: number; by: number; tx0: number; ty0: number; tx1: number; ty1: number; z1: number; f: Face }[] = []
    let k = 0
    for (let ri = 0; ri < rings.length; ri++) {
      const r = rings[ri]!
      const tr = tops?.[ri] ?? r
      const n = r.pts.length / 2
      let area = 0
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        area += r.pts[i * 2]! * r.pts[j * 2 + 1]! - r.pts[j * 2]! * r.pts[i * 2 + 1]!
      }
      const cw = area > 0 !== r.hole
      for (let i = 0; i < n; i++, k++) {
        const j = (i + 1) % n
        const ax = this.X(r.pts[i * 2]!)
        const ay = this.Y(r.pts[i * 2 + 1]!)
        const bx = this.X(r.pts[j * 2]!)
        const by = this.Y(r.pts[j * 2 + 1]!)
        const len = Math.hypot(bx - ax, by - ay)
        if (len < 0.5) continue
        const nx = (cw ? by - ay : ay - by) / len
        const ny = (cw ? ax - bx : bx - ax) / len
        if (ny < 0.03 || Math.abs(bx - ax) < 0.6) continue
        const tx0 = this.X(tr.pts[i * 2]!)
        const ty0 = this.Y(tr.pts[i * 2 + 1]!)
        const tx1 = this.X(tr.pts[j * 2]!)
        const ty1 = this.Y(tr.pts[j * 2 + 1]!)
        // A wall can be lower in places (a stadium's outfield): its own top from the midpoint.
        const ez = topAt ? Math.min(z1, topAt((r.pts[i * 2]! + r.pts[j * 2]!) / 2, (r.pts[i * 2 + 1]! + r.pts[j * 2 + 1]!) / 2)) : z1
        edges.push({ ax, ay, bx, by, tx0, ty0, tx1, ty1, z1: ez, f: { nx, ny, len, h: ez - z0 + vo, k, light: 0.94 - 0.2 * nx } })
      }
    }
    edges.sort((a, b) => Math.max(a.ay, a.by) - Math.max(b.ay, b.by))
    for (const e of edges) {
      // A slanting face (a taper's slice) runs from the bottom edge up to the top ring's edge.
      const x0 = Math.min(e.ax, e.bx, e.tx0, e.tx1)
      const x1 = Math.max(e.ax, e.bx, e.tx0, e.tx1)
      const tdx = e.tx1 - e.tx0
      for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
        const xc = x + 0.5
        if (xc < x0 || xc > x1 || x < 0 || x >= this.W) continue
        const t = (xc - e.ax) / (e.bx - e.ax)
        const gy = e.ay + t * (e.by - e.ay)
        const gt = Math.abs(tdx) > 0.01 ? e.ty0 + ((xc - e.tx0) / tdx) * (e.ty1 - e.ty0) : gy
        const u = Math.max(0, Math.min(1, t)) * e.f.len
        for (let y = Math.floor(Math.min(gy, gt) - e.z1); y < Math.floor(gy - z0); y++) {
          const v = gy - z0 - (y + 0.5) + vo
          const c = m.wall(u, v, e.f)
          if (c >>> 24) this.p.set(x, y, lit(c, e.f.light))
          if (m.glow) {
            const gc = m.glow(u, v, e.f)
            if (gc >>> 24) this.g.set(x, y, gc)
          }
        }
      }
    }
  }

  /** A roof: the rings raised to z, with a darker rim where it meets the sky. */
  roof(rings: readonly LmRing[], z: number, col: Color | RoofFn, rim?: Color): void {
    const mark = ++this.gen
    this.fill(rings, z, col, this.p, mark)
    if (rim === undefined) return
    let minY = Infinity
    let maxY = -Infinity
    let minX = Infinity
    let maxX = -Infinity
    for (const r of rings)
      for (let i = 0; i < r.pts.length; i += 2) {
        minX = Math.min(minX, this.X(r.pts[i]!))
        maxX = Math.max(maxX, this.X(r.pts[i]!))
        minY = Math.min(minY, this.Y(r.pts[i + 1]!) - z)
        maxY = Math.max(maxY, this.Y(r.pts[i + 1]!) - z)
      }
    const S = this.seen
    const W = this.W
    for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(this.H - 1, Math.ceil(maxY)); y++)
      for (let x = Math.max(0, Math.floor(minX)); x <= Math.min(W - 1, Math.ceil(maxX)); x++) {
        const i = y * W + x
        if (S[i] !== mark) continue
        if (x === 0 || y === 0 || x === W - 1 || S[i - 1] !== mark || S[i + 1] !== mark || S[i - W] !== mark || S[i + W] !== mark) this.p.set(x, y, rim)
      }
  }

  /** A footprint raised from z0 to z1: south walls, then the roof. */
  prism(rings: readonly LmRing[], z0: number, z1: number, mat: Mat | Color, roof: Color | RoofFn, rim?: Color): void {
    this.walls(rings, z0, z1, mat)
    this.roof(rings, z1, roof, rim ?? (typeof roof === 'number' ? hueShade(roof, 0.72) : undefined))
  }

  /** A footprint that narrows as it rises (`scale(t)` at t = 0..1 of the way up), in slices. */
  taper(rings: readonly LmRing[], z0: number, z1: number, scale: (t: number) => number, mat: Mat, roof: Color | RoofFn, step = 3, rim?: Color): void {
    const c = centroid(rings[0]!.pts)
    const at = (t: number) => rings.map((r) => ({ hole: r.hole, pts: r.pts.map((v, i) => (i % 2 ? c[1] + (v - c[1]) * scale(t) : c[0] + (v - c[0]) * scale(t))) }))
    for (let z = z0; z < z1; z += step) {
      const zz = Math.min(z1, z + step)
      this.walls(at((z - z0) / (z1 - z0)), z, zz, mat, z - z0, at((zz - z0) / (z1 - z0)))
    }
    this.roof(at(1), z1, roof, rim ?? (typeof roof === 'number' ? hueShade(roof, 0.72) : undefined))
  }

  /** A dome (half an ellipsoid) of radius r tiles and height h pixels on a base at z0. */
  dome(cx: number, cy: number, r: number, z0: number, h: number, col: Color, ribs = 0, gl?: Color): void {
    const R = r * TILE
    const X0 = this.X(cx)
    const Y0 = this.Y(cy)
    for (let x = Math.floor(X0 - R); x <= Math.ceil(X0 + R); x++) {
      let prev = NaN
      for (let y = Math.floor(Y0 - R); y <= Math.ceil(Y0 + R); y++) {
        const dx = (x + 0.5 - X0) / R
        const dy = (y + 0.5 - Y0) / R
        const d2 = dx * dx + dy * dy
        if (d2 > 1) continue
        const zz = Math.sqrt(1 - d2)
        const sy = Math.round(y - z0 - zz * h)
        // Light from the upper left and above.
        const nx = dx
        const ny = dy
        const nz = (zz * R) / Math.max(1, h)
        const L = Math.hypot(nx, ny, nz) || 1
        let f = 0.62 + 0.62 * Math.max(0, (-0.55 * nx - 0.45 * ny + 0.7 * nz) / L)
        if (ribs && Math.round(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * ribs * 4) % 4 === 0 && d2 > 0.04) f *= 0.82
        const c = lit(col, Math.min(1.3, f))
        const a = Number.isNaN(prev) ? sy : Math.min(sy, prev + 1)
        const b = Number.isNaN(prev) ? sy : Math.max(sy, prev - 1)
        for (let yy = a; yy <= b; yy++) {
          this.p.set(x, yy, c)
          if (gl) this.g.set(x, yy, gl)
        }
        prev = sy
      }
    }
  }

  /** A line between two points in the air. */
  line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, col: Color, out: Pix = this.p): void {
    const [x0, y0] = this.at(ax, ay, az)
    const [x1, y1] = this.at(bx, by, bz)
    out.line(Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1), col)
  }

  /** Text centred on a ground point at height z. */
  text(s: string, tx: number, ty: number, z: number, col: Color, scale = 1, out: Pix = this.p): void {
    const [x, y] = this.at(tx, ty, z)
    out.text(s, Math.round(x - textWidth(s, scale) / 2), Math.round(y), col, scale)
  }

  /** A tree standing at a ground point (canopy size s pixels). */
  tree(tx: number, ty: number, s = 7, leaves = LEAF): void {
    const [x, y] = this.at(tx, ty)
    tree(this.p, this.r, Math.round(x), Math.round(y - s * 1.4), s, Math.round(y), leaves)
  }

  /** A palm: a thin trunk and a burst of fronds. */
  palm(tx: number, ty: number, hpx = 34): void {
    const [x, y] = this.at(tx, ty)
    const X = Math.round(x)
    const Y = Math.round(y)
    this.p.ellipse(X + 3, Y - 1, 5, 2, SH)
    for (let i = 0; i < hpx; i++) this.p.set(X + Math.round(Math.sin(i / 9) * 1.2), Y - i, i % 3 ? hex('#7a6448') : hex('#5e4c38'))
    const ty2 = Y - hpx
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2
      for (let k = 1; k < 9; k++) this.p.set(X + Math.round(Math.cos(ang) * k), ty2 + Math.round(Math.sin(ang) * k * 0.55 + (k * k) / 14), k < 4 ? hex('#3e7a3a') : hex('#5a9a48'))
    }
    this.p.disc(X, ty2, 2, hex('#2f5a2c'))
  }

  /** Little people on the ground inside rings: plazas, stands, docks. */
  crowd(rings: readonly LmRing[], n: number, seed = 1, z = 0): void {
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const r of rings)
      for (let i = 0; i < r.pts.length; i += 2) {
        x0 = Math.min(x0, r.pts[i]!)
        x1 = Math.max(x1, r.pts[i]!)
        y0 = Math.min(y0, r.pts[i + 1]!)
        y1 = Math.max(y1, r.pts[i + 1]!)
      }
    const part = { rings: rings as LmRing[], h: 0, z: 0, open: false }
    const COATS = ['#c04a3a', '#3a5a9a', '#e6c26a', '#2f6a4a', '#f2f0ea', '#4a4a52', '#d87a9a', '#6a8aa8']
    for (let i = 0, made = 0; i < n * 6 && made < n; i++) {
      const tx = x0 + h01(seed, i, 1) * (x1 - x0)
      const ty = y0 + h01(seed, i, 2) * (y1 - y0)
      if (!inPart(part, tx, ty)) continue
      made++
      const [x, y] = this.at(tx, ty, z)
      const X = Math.round(x)
      const Y = Math.round(y)
      this.p.rect(X, Y - 1, 3, 1, SH)
      this.p.rect(X, Y - 4, 2, 3, hex(COATS[hash(seed, i) % COATS.length]!))
      this.p.set(X, Y - 5, hex(['#e8c4a0', '#b8865a', '#8a5a3a', '#f0d0b0'][hash(seed, i, 3) % 4]!))
    }
  }
}

function centroid(pts: readonly number[]): [number, number] {
  let x = 0
  let y = 0
  for (let i = 0; i < pts.length; i += 2) ((x += pts[i]!), (y += pts[i + 1]!))
  return [x / (pts.length / 2), y / (pts.length / 2)]
}

/** A circle as a ring, n points. */
function circle(cx: number, cy: number, r: number, n = 32, ry = r): LmRing {
  const pts: number[] = []
  for (let i = 0; i < n; i++) pts.push(cx + Math.cos((i / n) * Math.PI * 2) * r, cy + Math.sin((i / n) * Math.PI * 2) * ry)
  return { pts, hole: false }
}

/** A rectangle along a box's axes: s along its length (-1..1), t across (-1..1). */
interface Box {
  cx: number
  cy: number
  ux: number
  uy: number
  hl: number
  hw: number
}
const boxPt = (b: Box, s: number, t: number): [number, number] => [b.cx + b.ux * b.hl * s - b.uy * b.hw * t, b.cy + b.uy * b.hl * s + b.ux * b.hw * t]
function boxRing(b: Box, s0: number, s1: number, t0: number, t1: number): LmRing {
  const pts = [...boxPt(b, s0, t0), ...boxPt(b, s1, t0), ...boxPt(b, s1, t1), ...boxPt(b, s0, t1)]
  return { pts, hole: false }
}
/** A ring around a centre point, w x d tiles, turned to a box's axis. */
function rectAt(b: Box, cx: number, cy: number, hl: number, hw: number): LmRing {
  return boxRing({ ...b, cx, cy, hl, hw }, -1, 1, -1, 1)
}

// ---------------------------------------------------------------- materials

/** A glass curtain wall: mullions every `mull` px, a spandrel every floor, sky in the top of each pane. */
function glassWall(c: Color, o: { mull?: number; floor?: number; band?: Color; lit?: number; seed?: number } = {}): Mat {
  const mull = o.mull ?? 6
  const fl = o.floor ?? 9
  const band = o.band ?? hueShade(c, 0.78)
  const sky = mix(c, hex('#c8dcec'), 0.35)
  const dark = hueShade(c, 0.86)
  const seed = o.seed ?? 7
  return {
    wall: (u, v) => {
      const fv = v % fl
      if (fv < 1.2) return band
      if (u % mull < 1) return dark
      // Reflections: a soft diagonal band of sky.
      return ((u + v * 0.6) % 70) < 9 ? sky : fv > fl - 3 ? mix(c, sky, 0.3) : c
    },
    glow: (u, v, f) => {
      const fv = v % fl
      if (fv < 1.6 || u % mull < 1.2) return 0
      return h01(seed, f.k, Math.floor(u / (mull * 2)), Math.floor(v / fl)) < (o.lit ?? 0.3) ? (h01(seed, Math.floor(v / fl)) < 0.6 ? COOL : WARM) : 0
    },
  }
}

/** A wall with punched windows: `ww` wide every `pitch` px, a floor every `fl` px. */
function punchWall(wall: Color, glass: Color, o: { fl?: number; ww?: number; pitch?: number; wh?: number; base?: number; lit?: number; seed?: number; arch?: boolean } = {}): Mat {
  const fl = o.fl ?? 10
  const ww = o.ww ?? 3
  const pitch = o.pitch ?? 6
  const wh = o.wh ?? 5
  const base = o.base ?? 0
  const seed = o.seed ?? 3
  const sill = hueShade(wall, 1.12)
  const isWin = (u: number, v: number) => v >= base && (v - base) % fl >= 2 && (v - base) % fl < 2 + wh && u % pitch < ww
  return {
    wall: (u, v) => {
      if (isWin(u, v)) {
        const top = (v - base) % fl >= 1 + wh
        if (o.arch && top && (u % pitch < 1 || u % pitch >= ww - 1)) return wall
        return top ? mix(glass, GLASS_SKY, 0.5) : glass
      }
      return v >= base && (v - base) % fl === 1 ? sill : wall
    },
    glow: (u, v, f) => (isWin(u, v) && h01(seed, f.k, Math.floor(u / pitch), Math.floor((v - base) / fl)) < (o.lit ?? 0.35) ? WARM : 0),
  }
}

const plain = (c: Color): Mat => ({ wall: () => c })

/** A flat roof: gravel speckle in its own colour. */
function flat(c: Color, amount = 0.08, seed = 1): RoofFn {
  return (x, y) => shade(c, 1 + (h01(seed, x | 0, y | 0) - 0.5) * amount)
}

// ---------------------------------------------------------------- the generic landmark (founders' offices, small places)

interface Look {
  wall: Mat
  roof: Color
  sign?: string
  signCol?: Color
  signBg?: Color
}

const LOOKS: Record<string, () => Look> = {
  office: () => ({ wall: glassWall(hex('#5f7f98')), roof: ROOF }),
  stone: () => ({ wall: punchWall(hex('#d8cfbd'), GLASS, { fl: 12, ww: 3, pitch: 7, wh: 7, arch: true }), roof: hex('#a8a296') }),
  concrete: () => ({ wall: punchWall(CONCRETE, GLASS, { fl: 10, ww: 4, pitch: 7, wh: 5 }), roof: ROOF }),
}

/** Paints every part as a plain prism in a look (used for the places with no function of their own). */
function generic(s: Scene, look: Look): void {
  const parts = [...s.geo.parts].sort((a, b) => a.z - b.z || maxY(a.rings) - maxY(b.rings))
  for (const p of parts) if (!p.open) s.shadow(p.rings)
  for (const p of parts) s.prism(p.rings, zpx(p.z), zpx(p.h), look.wall, flat(look.roof), hueShade(look.roof, 0.7))
  if (look.sign) signOnRoof(s, look.sign, look.signCol ?? WHITE, look.signBg)
  doorMark(s)
}

const maxY = (rings: readonly LmRing[]) => Math.max(...rings.flatMap((r) => r.pts.filter((_, i) => i % 2)))

/** The name, big, on the roof's south edge (how a sign reads from above). */
function signOnRoof(s: Scene, text: string, col: Color, bg?: Color, part = 0): void {
  const p = s.geo.parts[part]!
  const box = obbOf(p.rings[0]!.pts)
  const [cx, cy] = boxPt(box, 0, 0)
  const scale = textWidth(text, 2) < box.hl * 2 * TILE * 0.8 ? 2 : 1
  const w = textWidth(text, scale)
  const [x, y] = s.at(cx, cy, zpx(p.h))
  if (bg !== undefined) s.p.rect(Math.round(x - w / 2) - 3, Math.round(y) - 3, w + 6, 5 * scale + 6, bg)
  s.p.text(text, Math.round(x - w / 2), Math.round(y), col, scale)
  s.g.text(text, Math.round(x - w / 2), Math.round(y), col, scale)
}

/** A doorway on the wall at the door tile (south doors), or a canopy over it (the others). */
function doorMark(s: Scene, col = hex('#2a3440'), canopy = hex('#3a3e44')): void {
  const d = s.geo.door
  if (!d) return
  if (d.face === 'S') {
    const [x, y] = s.at(d.x + 0.5, d.y + 1)
    const X = Math.round(x)
    const Y = Math.round(y)
    s.p.rect(X - 8, Y - 18, 16, 2, canopy)
    s.p.rect(X - 6, Y - 16, 12, 15, col)
    s.p.rect(X - 5, Y - 15, 4, 13, GLASS)
    s.p.rect(X + 1, Y - 15, 4, 13, GLASS)
    s.p.rect(X - 5, Y - 15, 10, 3, GLASS_SKY)
    s.g.rect(X - 5, Y - 15, 10, 13, WARM2)
    s.p.rect(X - 7, Y - 1, 14, 2, hex('#b8b0a0'))
  } else {
    const [x, y] = s.at(d.x + 0.5 + (d.face === 'E' ? 0.5 : d.face === 'W' ? -0.5 : 0), d.y + 0.5 + (d.face === 'N' ? -0.5 : 0.3))
    s.p.rect(Math.round(x) - 5, Math.round(y) - 3, 10, 4, canopy)
    s.p.rect(Math.round(x) - 5, Math.round(y) + 1, 10, 1, SH2)
  }
}

// ---------------------------------------------------------------- shared pieces

function scaled(rings: readonly LmRing[], k: number, about?: [number, number]): LmRing[] {
  const c = about ?? centroid(rings[0]!.pts)
  return rings.map((r) => ({ hole: r.hole, pts: r.pts.map((v, i) => (i % 2 ? c[1] + (v - c[1]) * k : c[0] + (v - c[0]) * k)) }))
}

/** Horizontal fins over glass (Moody Center's offices, the Uber towers): a white fin every floor. */
function finWall(glass: Color, fin: Color, fl = 12, finH = 3, lit = 0.35, seed = 11): Mat {
  const g = glassWall(glass, { mull: 7, floor: fl, lit, seed })
  return { wall: (u, v, f) => (v % fl >= fl - finH ? (v % fl >= fl - 1 ? hueShade(fin, 0.8) : fin) : g.wall(u, v, f)), glow: (u, v, f) => (v % fl >= fl - finH ? 0 : g.glow!(u, v, f)) }
}

/** Which side of a box faces a point: +1 or -1 across it. */
function sideToward(b: Box, x: number, y: number): number {
  return (x - b.cx) * -b.uy + (y - b.cy) * b.ux >= 0 ? 1 : -1
}

/** A flagpole with a flag (frame waves it). */
function flag(s: Scene, tx: number, ty: number, z: number, hpx: number, col: Color, col2 = WHITE): void {
  const [x, y] = s.at(tx, ty, z)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.rect(X, Y - hpx, 1, hpx, hex('#d8d8d8'))
  for (let i = 0; i < 9; i++) s.p.rect(X + 1 + i, Y - hpx + 1 + Math.round(Math.sin(i / 2 + s.frame) * 0.8), 1, 5, i % 3 === 1 ? col2 : col)
}

// ---------------------------------------------------------------- Moody Center

function chase(s: Scene): void {
  const [arena, ...towers] = s.geo.parts
  const white = hex('#eef1f2')
  const glassA = hex('#4e667e')
  for (const p of s.geo.parts) s.shadow(p.rings, 6)
  const office = finWall(hex('#6f8ea8'), hex('#f2f4f4'), 14, 4, 0.4)
  const order = [arena!, ...towers].sort((a, b) => maxY(a.rings) - maxY(b.rings))
  // The bowl in stacked rings: a glass base, two bands of curving white fins (the upper one set back), then the roof's layered rings.
  const c = centroid(arena!.rings[0]!.pts)
  const ring = (k: number) => scaled(arena!.rings, k, c)
  const rm = arena!.rings[0]!.pts.reduce((a, v, i, all) => (i % 2 ? a : a + Math.hypot(v - c[0], all[i + 1]! - c[1])), 0) / (arena!.rings[0]!.pts.length / 2)
  const oval = (k: number) => [circle(c[0], c[1], rm * k, 48, rm * k * 0.94)]
  const fins = (phase: number): Mat => ({
    wall: (u, v) => {
      const w = v + Math.sin(u / 47 + phase) * 6 + Math.sin(u / 19) * 1.5
      const m = ((w % 18) + 18) % 18
      return m < 11 ? (m < 1 ? hueShade(white, 1.06) : u % 6 < 1 ? hex('#dfe4e8') : white) : m < 12 ? hex('#a4aeb6') : glassA
    },
    glow: (u, v) => (((v + Math.sin(u / 47 + phase) * 6 + Math.sin(u / 19) * 1.5) % 18 + 18) % 18 >= 12 ? hex('#cfe2ff') : 0),
  })
  const z1 = 20
  const z2 = zpx(22)
  const z3 = zpx(arena!.h)
  for (const p of order) {
    if (p !== arena) {
      s.prism(p.rings, 0, zpx(p.h), office, flat(hex('#b8bcbe')), hex('#8a8e92'))
      continue
    }
    s.walls(p.rings, 0, z1, { wall: (u, v) => (u % 9 < 1 ? hex('#cfd6dc') : v > 16 ? hex('#7a8ea2') : hex('#3e5266')), glow: (u, v) => (v > 2 && u % 9 >= 1 ? WARM2 : 0) })
    s.roof(p.rings, z1, hex('#d8dde0'), hex('#a8b0b6'))
    s.walls(ring(0.985), z1, z2, fins(0))
    s.roof(ring(0.985), z2, hex('#e2e6e8'), hex('#9aa4ac'))
    s.walls(ring(0.95), z2, z3, fins(2.1))
    // The roof: three rings stepping up to a pale oval, a dark reveal between each.
    s.roof(ring(0.95), z3, (x, y) => ((x + y) % 14 < 1 ? hex('#cdd3d7') : hex('#dde2e5')), hex('#8e98a0'))
    s.prism(oval(0.78), z3, z3 + 9, { wall: (_u, v) => (v < 3 ? hex('#5a6470') : white) }, hex('#e8ecee'), hex('#9aa4ac'))
    s.prism(oval(0.6), z3 + 9, z3 + 17, { wall: (_u, v) => (v < 3 ? hex('#5a6470') : white) }, hex('#f0f2f3'), hex('#a8b0b6'))
    s.prism(oval(0.38), z3 + 17, z3 + 23, { wall: (_u, v) => (v < 2 ? hex('#5a6470') : hex('#f6f7f7')) }, (x, y) => ((x * 3 + y) % 11 < 1 ? hex('#c8d4dc') : hex('#f6f7f8')), hex('#b8c0c6'))
    // CHASE CENTER over the plaza doors, the bank's blue octagon, the Warriors' banner beside it.
    const sy = maxY(p.rings)
    s.text('CHASE CENTER', c[0] - 1.8, sy, z2 + 18, hex('#1d3f7a'), 2)
    s.text('CHASE CENTER', c[0] - 1.8, sy, z2 + 18, hex('#9fd0ff'), 2, s.g)
    const [lx, ly] = s.at(c[0] + 5.6, sy, z2 + 18)
    s.p.disc(lx + 3, ly + 4, 5, hex('#1d5fae'))
    s.p.rect(lx + 1, ly + 2, 5, 4, white)
    const [wx, wy] = s.at(c[0] - 7.2, sy - 1.6, z1 + 6)
    const W2 = Math.round(wx)
    const H2 = Math.round(wy)
    s.p.rect(W2 - 2, H2 - 40, 26, 40, hex('#1d428a'))
    s.p.rect(W2 - 2, H2 - 40, 26, 3, hex('#ffc72c'))
    s.p.rect(W2 - 2, H2 - 3, 26, 3, hex('#ffc72c'))
    s.p.text('GSW', W2 + 5, H2 - 30, hex('#ffc72c'))
    s.p.disc(W2 + 11, H2 - 15, 6, hex('#ffc72c'))
    s.p.disc(W2 + 11, H2 - 15, 4, hex('#1d428a'))
    s.g.rect(W2 - 2, H2 - 40, 26, 40, rgb(120, 160, 255, 90))
  }
  for (let k = 0; k < towers.length; k++) roofBoard(s, 'UBER', hex('#111111'), WHITE, null, k + 1, 4)
  doorMark(s, hex('#2a3440'), hex('#e8ecee'))
}

// ---------------------------------------------------------------- Salesforce Tower Austin and the Transit Center

function salesforce(s: Scene): void {
  const p = s.geo.parts[0]!
  const H = zpx(p.h)
  const crown = zpx(268)
  s.shadow(p.rings, 9)
  const pearl = hex('#c9d4dc')
  const fin = hex('#f4f4f0')
  const scale = (t: number) => {
    const z = t * H
    let k = 1 - 0.17 * t
    const cap = H * 0.9
    if (z > cap) k *= Math.sqrt(Math.max(0.03, 1 - ((z - cap) / (H - cap)) ** 2))
    return k
  }
  s.taper(p.rings, 0, H, scale, {
    wall: (u, v) => {
      if (v < 22) return u % 8 < 1 ? fin : v > 18 ? hex('#e8ecee') : hex('#3c4e60')
      // The crown: an open white lattice with the dark LED screen behind it, a ring where the offices end.
      if (v > crown) return v < crown + 3 ? hex('#8a929a') : u % 4 < 1.5 || v % 6 < 1.5 ? fin : hex('#6e7884')
      if (u % 4 < 1.2) return fin
      return v % 10 < 1 ? hex('#a8b4be') : ((u + v * 0.5) % 90) < 10 ? hex('#dfe8ee') : pearl
    },
    glow: (u, v, f) => {
      if (v > crown) return u % 5 >= 1.5 && v % 7 >= 1.5 ? mix(hex('#8ad0ff'), hex('#f2a6ff'), 0.5 + 0.5 * Math.sin(v / 9 + f.k)) : 0
      if (v < 22) return v > 2 && u % 8 >= 1 ? WARM2 : 0
      return u % 4 >= 1.2 && v % 10 >= 1 && h01(5, Math.floor(u / 8), Math.floor(v / 10)) < 0.3 ? COOL : 0
    },
  }, fin, 3)
  const [cx, cy] = centroid(p.rings[0]!.pts)
  const [bx, by] = s.at(cx, cy, H)
  s.g.rect(Math.round(bx) - 1, Math.round(by) - 3, 2, 2, BEACON)
  doorMark(s, hex('#2a3440'), fin)
}

/** The Transit Center: a white steel lattice skin, a park on its roof, the bus deck's ramp. */
function transitCenter(s: Scene): void {
  const white = hex('#f0efea')
  const z = zpx(21)
  for (const p of s.geo.parts) {
    s.shadow(p.rings, 5)
    // The wavy perforated skin: white aluminium with a diamond pattern.
    s.walls(p.rings, 0, z, {
      wall: (u, v) => {
        if (v < 12) return u % 10 < 1.5 ? white : hex('#3e5062')
        const a = (u + v) % 14
        const b = (u - v + 1400) % 14
        return a < 1.5 || b < 1.5 ? hex('#c8ccd0') : white
      },
      glow: (u, v) => (v < 12 && v > 2 && u % 10 >= 1.5 ? WARM2 : 0),
    })
    // Auditorium Shores: lawns, paths, gardens and trees, five storeys up.
    s.roof(p.rings, z, (x, y) => {
      const tx = x / TILE + s.geo.x0
      const ty = y / TILE + s.geo.y0
      const path = Math.abs(Math.sin(tx * 0.9 + ty * 0.4)) < 0.16
      return path ? hex('#d8ccb0') : h01(9, x >> 3, y >> 3) < 0.2 ? hex('#5e8a48') : hex('#74a456')
    }, white)
    const box = obbOf(p.rings[0]!.pts)
    for (let i = -0.95; i <= 0.95; i += 0.13) {
      const [tx, ty] = boxPt(box, i, (h01(3, Math.round(i * 100)) - 0.5) * 1.1)
      const [x, y] = s.at(tx, ty, z)
      tree(s.p, s.r, Math.round(x), Math.round(y - 8), 5, Math.round(y))
    }
  }
  doorMark(s, hex('#2a3440'), white)
}

// ---------------------------------------------------------------- the Congress Avenue and the Bay Bridge

/** Height of a bridge's main cable above the deck (pixels) at t along it. */
function cableZ(kind: 'gg' | 'bb', t: number): number {
  const towers: readonly number[] = kind === 'gg' ? GG.towers : BB.towers
  const top = kind === 'gg' ? zpx(152) : zpx(102)
  const low = 14
  // Each main span sags between two towers...
  for (let i = 0; i + 1 < towers.length; i += 2) {
    const a = towers[i]!
    const b = towers[i + 1]!
    if (t >= a && t <= b) {
      const q = (t - (a + b) / 2) / ((b - a) / 2)
      return low + (top - low) * q * q
    }
  }
  // ...and each side span runs down from a tower to its anchorage (the Bay Bridge's middle one stands tall).
  const anchors: readonly number[] = kind === 'gg' ? [0, 1] : [0, BB.anchor, 1]
  let best = Infinity
  let z = 0
  for (const tw of towers)
    for (const an of anchors) {
      if ((t - tw) * (t - an) > 0 || Math.abs(tw - an) >= best) continue
      const foot = kind === 'bb' && an === BB.anchor ? zpx(40) : 4
      const q = (t - an) / (tw - an)
      best = Math.abs(tw - an)
      z = foot + (top - foot) * q - Math.sin(q * Math.PI) * 10
    }
  return z
}

/** The most a span's sprite rises above the deck. */
function spanTop(geo: LmGeom): number {
  const L = geo.def.line!
  const B = L.kind === 'gg' ? GG : BB
  const len = Math.hypot(B.b[0] - B.a[0], B.b[1] - B.a[1])
  const tOf = (x: number, y: number) => ((x - B.a[0]) * (B.b[0] - B.a[0]) + (y - B.a[1]) * (B.b[1] - B.a[1])) / (len * len)
  const t0 = tOf(...L.a)
  const t1 = tOf(...L.b)
  let z = 0
  for (let t = t0; t <= t1; t += (t1 - t0) / 20) z = Math.max(z, cableZ(L.kind as 'gg' | 'bb', t))
  for (const tw of B.towers as readonly number[]) if (tw >= t0 - 0.01 && tw <= t1 + 0.01) z = Math.max(z, (L.kind === 'gg' ? zpx(152) : zpx(102)) + 40)
  return z + 20
}

function bridgeSpan(s: Scene): void {
  const L = s.geo.def.line!
  const kind = L.kind as 'gg' | 'bb'
  const gg = kind === 'gg'
  const B = gg ? GG : BB
  const [ax, ay] = B.a
  const [bx, by] = B.b
  const len = Math.hypot(bx - ax, by - ay)
  const ux = (bx - ax) / len
  const uy = (by - ay) / len
  const nx = -uy
  const ny = ux
  const tOf = (x: number, y: number) => ((x - ax) * ux + (y - ay) * uy) / len
  const P = (t: number, off: number): [number, number] => [ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + ny * off]
  const t0 = tOf(...L.a)
  const t1 = tOf(...L.b)
  const steel = gg ? ORANGE : hex('#a9b1b8')
  const steelD = hueShade(steel, 0.7)
  // Half the deck's width as the ground draws it (both carriageways, their walkways), tiles.
  const half = gg ? 1.62 : 1.3
  const sides = [-half, half].sort((a, b) => P(0.5, a)[1] - P(0.5, b)[1])
  // The ground draws the deck high over the water, with its side and its shadow. Under it, the
  // towers' legs and the anchorages stand on their piers in the water.
  for (const tw of B.towers as readonly number[]) if (tw >= t0 - 0.002 && tw < t1 + 0.002) underTower(s, P, tw, legOff(gg, half), gg ? 0.62 : 0.45, gg ? 1.3 : 1, steel, len)
  if (!gg) for (const an of [0, BB.anchor, 1]) if (an >= t0 - 0.004 && an <= t1 + 0.004) underAnchor(s, P, an, len)
  behindDeck(s, P, half - 0.08)
  // Railings along both edges.
  for (const off of sides)
    for (let t = t0; t < t1; t += 0.25 / len) {
      const [x, y] = s.at(...P(t, off * 0.92), 4)
      s.p.rect(Math.round(x), Math.round(y), 2, 3, steel)
      s.p.set(Math.round(x), Math.round(y) + 3, steelD)
      if (Math.round(t * len * 4) % 24 === 0) {
        s.p.rect(Math.round(x), Math.round(y) - 10, 1, 10, hex('#d8d4c8'))
        s.g.rect(Math.round(x) - 1, Math.round(y) - 12, 3, 3, WARM2)
      }
    }
  // Towers in this span, behind the cables.
  for (const tw of B.towers as readonly number[]) if (tw >= t0 - 0.002 && tw < t1 + 0.002) (gg ? ggTower : bbTower)(s, P, tw, half, ux, uy, len)
  if (!gg) for (const an of [0, BB.anchor, 1]) if (an >= t0 - 0.004 && an <= t1 + 0.004) bbAnchor(s, P, an, half, ux, uy, len)
  // Suspender ropes (the Bay Lights on the Bay Bridge's at night), then the main cables.
  const step = (gg ? 2 : 2.4) / len
  for (const off of sides) {
    for (let t = Math.ceil(t0 / step) * step; t < t1; t += step) {
      const z = cableZ(kind, t)
      if (z < 10) continue
      s.line(...P(t, off), 3, ...P(t, off), z, mix(steel, hex('#2a2a30'), 0.25))
      // The Bay Lights: an LED every few pixels down each rope, bright and dim in slow waves along the span.
      if (!gg)
        for (let k = 4; k < z; k++) {
          const wave = Math.sin(t * len * 0.7 + k * 0.09) + 0.6 * Math.sin(t * len * 0.17 - k * 0.04)
          if (wave < -0.5) continue
          const X = Math.round(s.X(P(t, off)[0]))
          const Y = Math.round(s.Y(P(t, off)[1]) - k)
          s.g.set(X, Y, wave > 0.8 ? hex('#ffffff') : wave > 0.2 ? hex('#e4ecff') : hex('#90a8d8'))
          if (wave > 0.5) s.g.set(X + 1, Y, hex('#c8d8ff'))
        }
    }
    let prev: [number, number] | null = null
    for (let t = t0; t <= t1 + 1e-9; t += 0.2 / len) {
      const [x, y] = s.at(...P(t, off), cableZ(kind, t))
      // The necklace lights strung along the Bay Bridge's main cables.
      if (!gg && Math.round(t * len * 5) % 2 === 0) s.g.rect(Math.round(x), Math.round(y) - 1, 2, 2, hex('#fff6dc'))
      if (prev) {
        s.p.line(Math.round(prev[0]), Math.round(prev[1]) - 1, Math.round(x), Math.round(y) - 1, hueShade(steel, 1.15))
        s.p.line(Math.round(prev[0]), Math.round(prev[1]), Math.round(x), Math.round(y), steel)
        s.p.line(Math.round(prev[0]), Math.round(prev[1]) + 1, Math.round(x), Math.round(y) + 1, steelD)
        s.p.line(Math.round(prev[0]) + 1, Math.round(prev[1]), Math.round(x) + 1, Math.round(y), steel)
      }
      prev = [x, y]
    }
  }
}

type At = (t: number, off: number) => [number, number]

/** Where a tower's legs stand across the bridge, tiles from its axis: clear of the deck, so it runs between them. */
const legOff = (gg: boolean, half: number) => half + (gg ? 0.56 : 0.35)

/** A box on the bridge's axes at t, from off0 to off1 across, `along` tiles thick, z0..z1 pixels. */
function bridgeBox(P: At, t: number, off0: number, off1: number, along: number, len: number): LmRing {
  const dt = along / 2 / len
  return { hole: false, pts: [...P(t - dt, off0), ...P(t + dt, off0), ...P(t + dt, off1), ...P(t - dt, off1)] }
}

function ggTower(s: Scene, P: At, t: number, half: number, _ux: number, _uy: number, len: number): void {
  const H = zpx(152)
  const o = ORANGE
  const leg: Mat = { wall: (u, v) => (u % 7 < 1.2 ? hueShade(o, 0.78) : v % 40 < 2 ? hueShade(o, 1.12) : o) }
  const portal: Mat = { wall: (u, v) => (v < 2 || u % 6 < 1.4 ? hueShade(o, 0.8) : o) }
  const off = legOff(true, half)
  // Each leg steps in at the portals; draw the far (north) leg first.
  const legs = [-off, off]
  for (const side of legs) {
    let z = 0
    const steps = [0.3, 0.52, 0.72, 0.88, 1]
    steps.forEach((k, i) => {
      const w = 0.62 - i * 0.07
      s.prism([bridgeBox(P, t, side - w, side + w, 1.3 - i * 0.12, len)], z, H * k, leg, o)
      z = H * k
    })
  }
  // Portal struts between the legs, with the stepped Art Deco panels.
  for (const k of [0.3, 0.52, 0.72, 0.88, 0.995]) {
    const z1 = H * k
    s.prism([bridgeBox(P, t, -off + 0.3, off - 0.3, 0.7, len)], z1 - 16, z1, portal, hueShade(o, 1.1))
  }
  const [x, y] = s.at(...P(t, 0), H + 6)
  s.g.rect(Math.round(x) - 1, Math.round(y) - 2, 3, 3, BEACON)
}

function bbTower(s: Scene, P: At, t: number, half: number, _ux: number, _uy: number, len: number): void {
  const H = zpx(102)
  const st = hex('#b4bcc4')
  const off = legOff(false, half)
  const legMat: Mat = { wall: (u, v) => (u % 5 < 1 ? hueShade(st, 0.8) : v % 30 < 1.5 ? hueShade(st, 1.15) : st) }
  for (const side of [-off, off]) s.prism([bridgeBox(P, t, side - 0.45, side + 0.45, 1, len)], 0, H, legMat, st)
  // X bracing between the legs, panel over panel.
  const levels = 6
  for (let i = 0; i < levels; i++) {
    const za = (H * i) / levels + 6
    const zb = (H * (i + 1)) / levels
    for (const d of [0, 1]) {
      s.line(...P(t, -off + 0.4), d ? zb : za, ...P(t, off - 0.4), d ? za : zb, hueShade(st, 0.75))
      s.line(...P(t, -off + 0.4), (d ? zb : za) + 1, ...P(t, off - 0.4), (d ? za : zb) + 1, st)
    }
    s.prism([bridgeBox(P, t, -off + 0.4, off - 0.4, 0.5, len)], zb - 5, zb, st, hueShade(st, 1.1))
  }
  const [x, y] = s.at(...P(t, 0), H + 4)
  s.g.rect(Math.round(x) - 1, Math.round(y) - 2, 3, 3, BEACON)
}

const ANCHOR = hex('#bdb6a6')
const anchorRing = (P: At, t: number, len: number) => [bridgeBox(P, t, -4, 4, t === BB.anchor ? 7.5 : 4, len)]
const anchorWall: Mat = { wall: (u, v) => (u % 18 < 1 || v % 24 < 1 ? hueShade(ANCHOR, 0.85) : ANCHOR) }

function bbAnchor(s: Scene, P: At, t: number, _half: number, _ux: number, _uy: number, len: number): void {
  s.prism(anchorRing(P, t, len), 0, t === BB.anchor ? zpx(40) : 22, anchorWall, flat(ANCHOR), hueShade(ANCHOR, 0.75))
}

/** How far below the deck the water (or the ground) is, as the ground draws it. */
const DROP = DECK_PX.bay
const PIER = hex('#a8a296')
const FOAM = hex('#e4eeee')

/** A tower's legs from the deck down to the water, each on a concrete pier ringed with foam. */
function underTower(s: Scene, P: At, t: number, off: number, w: number, along: number, steel: Color, len: number): void {
  const leg: Mat = { wall: (u) => (u % 7 < 1.2 ? hueShade(steel, 0.74) : hueShade(steel, 0.9)) }
  for (const side of [-off, off]) {
    s.fill([bridgeBox(P, t, side - w - 0.45, side + w + 0.45, along + 0.9, len)], -DROP, FOAM)
    s.prism([bridgeBox(P, t, side - w - 0.25, side + w + 0.25, along + 0.5, len)], -DROP, -DROP + 7, { wall: (u, v) => (v < 2 ? hueShade(PIER, 0.7) : u % 9 < 1 ? hueShade(PIER, 0.85) : PIER) }, flat(PIER))
    s.prism([bridgeBox(P, t, side - w, side + w, along, len)], -DROP + 7, 0, leg, steel)
  }
}

/** Clears what was drawn under the deck where the deck itself is: the ground draws it in front. */
function behindDeck(s: Scene, P: At, half: number): void {
  const [ox, oy] = P(0, 0)
  const [ex, ey] = P(0, 1)
  for (let y = 0; y < s.H; y++) {
    const ty = (y - s.top) / TILE + s.geo.y0 - oy
    for (let x = 0; x < s.W; x++) if (Math.abs((x / TILE + s.geo.x0 - ox) * (ex - ox) + ty * (ey - oy)) <= half) s.p.data[y * s.W + x] = 0
  }
}

/** An anchorage's concrete block from the water up to the deck. */
function underAnchor(s: Scene, P: At, t: number, len: number): void {
  const ring = anchorRing(P, t, len)
  s.fill([bridgeBox(P, t, -4.4, 4.4, t === BB.anchor ? 8.3 : 4.8, len)], -DROP, FOAM)
  s.prism(ring, -DROP, 0, anchorWall, flat(ANCHOR), hueShade(ANCHOR, 0.75))
}

// ---------------------------------------------------------------- small helpers for the rest

/** The part's longest wall facing south: its middle (tiles). */
function frontOf(s: Scene, part = 0): [number, number] {
  const r = s.geo.parts[part]!.rings[0]!
  const n = r.pts.length / 2
  let area = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    area += r.pts[i * 2]! * r.pts[j * 2 + 1]! - r.pts[j * 2]! * r.pts[i * 2 + 1]!
  }
  let best = -1
  let mid: [number, number] = centroid(r.pts)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = r.pts[j * 2]! - r.pts[i * 2]!
    const dy = r.pts[j * 2 + 1]! - r.pts[i * 2 + 1]!
    const len = Math.hypot(dx, dy)
    const ny = (area > 0 ? -dx : dx) / (len || 1)
    const score = ny * Math.abs(dx)
    if (score > best) {
      best = score
      mid = [(r.pts[i * 2]! + r.pts[j * 2]!) / 2, (r.pts[i * 2 + 1]! + r.pts[j * 2 + 1]!) / 2]
    }
  }
  return mid
}

/** A sign across the front (south) wall, `down` pixels below the roof line, lit at night. */
function frontSign(s: Scene, text: string, col: Color, part = 0, down = 10, scale = 2, bg?: Color): void {
  const [mx, my] = frontOf(s, part)
  const z = zpx(s.geo.parts[part]!.h) - down
  const w = textWidth(text, scale)
  const [x, y] = s.at(mx, my, z)
  if (bg !== undefined) s.p.rect(Math.round(x - w / 2) - 2, Math.round(y) - 2, w + 4, 5 * scale + 4, bg)
  s.p.text(text, Math.round(x - w / 2), Math.round(y), col, scale)
  s.g.text(text, Math.round(x - w / 2), Math.round(y), mix(col, WHITE, 0.4), scale)
}

/** White lights along a footprint's roof rim and down its corners (the Butler Trail Center's, every night). */
function outlineLights(s: Scene, rings: readonly LmRing[], z: number): void {
  for (const r of rings) {
    const n = r.pts.length / 2
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const [ax, ay] = s.at(r.pts[i * 2]!, r.pts[i * 2 + 1]!, z)
      const [bx, by] = s.at(r.pts[j * 2]!, r.pts[j * 2 + 1]!, z)
      const L = Math.hypot(bx - ax, by - ay)
      for (let k = 0; k < L; k += 3) s.g.set(Math.round(ax + ((bx - ax) * k) / L), Math.round(ay + ((by - ay) * k) / L), hex('#fffbe8'))
      const [gx, gy] = s.at(r.pts[i * 2]!, r.pts[i * 2 + 1]!, 0)
      for (let k = 0; k < z; k += 3) s.g.set(Math.round(gx), Math.round(gy - k), hex('#fffbe8'))
    }
  }
}

/** Parts in painting order: bottom up, then back to front. */
const ordered = (s: Scene) => [...s.geo.parts].sort((a, b) => a.z - b.z || maxY(a.rings) - maxY(b.rings))

/** A plain landmark in one material, with a sign on its front and its door. */
function simple(s: Scene, wall: Mat, roof: Color, sign?: { text: string; col: Color; bg?: Color; cat?: SignCat | null }): void {
  const parts = ordered(s)
  for (const p of parts) if (!p.open) s.shadow(p.rings)
  for (const p of parts) s.prism(p.rings, zpx(p.z), zpx(p.h), wall, flat(roof), hueShade(roof, 0.72))
  // Rooftop plant and vents on the biggest roof.
  const big = parts.reduce((a, b) => (maxY(b.rings) - Math.min(...b.rings[0]!.pts.filter((_, i) => i % 2)) > maxY(a.rings) - Math.min(...a.rings[0]!.pts.filter((_, i) => i % 2)) ? b : a))
  const [cx, cy] = centroid(big.rings[0]!.pts)
  const [rx, ry] = s.at(cx + 0.8, cy - 0.6, zpx(big.h))
  s.p.rect(Math.round(rx) + 2, Math.round(ry) + 2, 10, 7, SH)
  s.p.rect(Math.round(rx), Math.round(ry), 10, 6, hex('#b8bcc0'))
  s.p.rect(Math.round(rx), Math.round(ry) + 6, 10, 2, hex('#868b92'))
  s.p.disc(Math.round(rx) + 3, Math.round(ry) + 3, 2, hex('#5d6168'))
  if (sign) roofBoard(s, sign.text, sign.col, sign.bg ?? hex('#22242a'), sign.cat === undefined ? 'office' : sign.cat)
  doorMark(s)
}

/** A big lit sign standing on the roof's street edge: the name, and an icon for what it is (signs.ts). */
function roofBoard(s: Scene, text: string, fg: Color, bg: Color, cat: SignCat | null = 'office', part = 0, lift = 4): [number, number, number, number] | null {
  const p = s.geo.parts[part]!
  const [mx, my] = frontOf(s, part)
  const [x, y] = s.at(mx, my, zpx(p.h))
  const xs = p.rings[0]!.pts.filter((_, i) => i % 2 === 0).map((v) => s.X(v))
  const maxW = Math.max(40, Math.min(Math.max(...xs) - Math.min(...xs) - 4, 230))
  const cx = Math.max(maxW / 2 + 2, Math.min(s.W - maxW / 2 - 2, x))
  const fx: ((g: Pix) => void)[] = []
  const box = paintBoard(s.p, fx, text, cat, cx, Math.round(y) - lift, maxW, { bg, fg, neon: mix(fg, WHITE, 0.35), icon: fg }, 3)
  for (const f of fx) f(s.g)
  if (box) for (const lx of [box[0] + 5, box[0] + box[2] - 7]) s.p.rect(lx, box[1] + box[3], 2, lift, hex('#3a3c42'))
  return box
}

const BRICK = hex('#9a5a48')
const brickWall = (c = BRICK, fl = 13) => punchWall(c, GLASS, { fl, ww: 4, pitch: 8, wh: 8, arch: true })
const stoneWall = (c: Color, fl = 12) => punchWall(c, GLASS, { fl, ww: 3, pitch: 7, wh: 7, arch: true })

// ---------------------------------------------------------------- the Frost Bank Tower

function transamerica(s: Scene): void {
  const p = s.geo.parts[0]!
  const H1 = zpx(p.h)
  const H2 = zpx(p.h + (s.geo.def.above ?? 48))
  s.shadow(p.rings, 9)
  const quartz = hex('#ece8de')
  const mat: Mat = {
    wall: (u, v) => {
      if (v < 26) return u % 14 < 3 ? quartz : v > 22 ? hex('#d8d2c4') : hex('#3a4656')
      if (v % 9 < 1.5) return hex('#d6d0c2')
      return u % 5 < 2 ? hex('#7e8a96') : quartz
    },
    glow: (u, v, f) => (v >= 26 && v % 9 >= 1.5 && u % 5 < 2 && h01(21, f.k, Math.floor(u / 5), Math.floor(v / 9)) < 0.3 ? WARM : 0),
  }
  const K = 0.24
  s.taper(p.rings, 0, H1, (t) => 1 - (1 - K) * t, mat, quartz, 3)
  // The wings, the elevators' on the east face and the stairs' on the west, rising out of the slope.
  const box = obbOf(p.rings[0]!.pts)
  const ew = Math.abs(box.ux) > Math.abs(box.uy)
  for (const side of [-1, 1]) {
    const ring = ew ? boxRing(box, side * 0.06, side * 0.3, -0.13, 0.13) : boxRing(box, -0.13, 0.13, side * 0.06, side * 0.3)
    s.prism([ring], H1 * 0.62, H1 + 14, { wall: (u, v) => (v % 9 < 1.5 ? hex('#d6d0c2') : u % 5 < 1.5 ? hex('#8e98a2') : quartz) }, quartz)
  }
  s.taper(scaled(p.rings, K), H1, H2, (t) => Math.max(0.02, 1 - t), { wall: (_u, v) => (v % 6 < 1 ? hex('#c8c4ba') : quartz) }, quartz, 3)
  const [cx, cy] = centroid(p.rings[0]!.pts)
  const [bx, by] = s.at(cx, cy, H2)
  s.g.rect(Math.round(bx) - 1, Math.round(by) - 1, 3, 3, BEACON)
  doorMark(s, hex('#2a3440'), quartz)
}

// ---------------------------------------------------------------- the Republic Square

function ferryBuilding(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  const city = sideToward(box, 1340, 548)
  const stone = hex('#ddd6c4')
  const zb = zpx(p.h)
  s.shadow(p.rings, 6)
  const arcade: Mat = {
    wall: (u, v) => {
      const a = u % 13
      if (v < 34) {
        const top = 20 + Math.sqrt(Math.max(0, 16 - (a - 6.5) ** 2)) * 1.6
        return a > 2.5 && a < 10.5 && v < top ? (v > top - 4 ? hex('#7a8a96') : hex('#3c4652')) : v % 6 < 1 ? hueShade(stone, 0.92) : stone
      }
      if (v > 40 && v < 66 && a > 3.5 && a < 9.5) return v > 61 ? mix(GLASS, GLASS_SKY, 0.5) : GLASS
      return v > zb - 6 ? hueShade(stone, 1.1) : stone
    },
    glow: (u, v) => {
      const a = u % 13
      return (v < 26 && a > 2.5 && a < 10.5) || (v > 40 && v < 66 && a > 3.5 && a < 9.5) ? WARM : 0
    },
  }
  s.walls(p.rings, 0, zb, arcade)
  s.roof(p.rings, zb, (x, y) => {
    const tx = x / TILE + s.geo.x0
    const ty = y / TILE + s.geo.y0
    const t = (tx - box.cx) * -box.uy + (ty - box.cy) * box.ux
    const along = (tx - box.cx) * box.ux + (ty - box.cy) * box.uy
    if (Math.abs(t) < 1.1 && Math.abs(along) < box.hl - 1.2) return Math.round(along * 3) % 2 === 0 ? hex('#90a0ac') : hex('#b4c8d6')
    return Math.abs(t) > box.hw - 0.4 ? hex('#d2cab8') : (Math.round(along * 2) % 2 ? hex('#8e8c88') : hex('#86847f'))
  }, hex('#6a6862'))
  // The clock tower rises from the middle of the Butler Trail facade, over the main arch.
  const [tx, ty] = boxPt(box, 0, city * (1 - 0.85 / box.hw))
  const shaft: Mat = { wall: (u, v) => (u % 6 < 1 ? hueShade(stone, 0.84) : v % 20 < 1.5 ? hueShade(stone, 1.12) : u % 6 > 2 && u % 6 < 4 && v % 20 > 6 && v % 20 < 14 ? hex('#4a5460') : stone) }
  s.shadow([rectAt(box, tx, ty, 0.8, 0.8)], 4)
  s.prism([rectAt(box, tx, ty, 0.8, 0.8)], zb, zpx(55), shaft, stone)
  s.prism([rectAt(box, tx, ty, 0.95, 0.95)], zpx(55), zpx(57), plain(hueShade(stone, 1.1)), hueShade(stone, 1.05))
  s.prism([rectAt(box, tx, ty, 0.7, 0.7)], zpx(57), zpx(64), plain(stone), stone)
  const [kx, ky] = s.at(tx, ty + 0.72, zpx(60))
  s.p.disc(Math.round(kx), Math.round(ky), 6, hex('#3a3430'))
  s.p.disc(Math.round(kx), Math.round(ky), 5, hex('#f8f4ea'))
  s.p.line(Math.round(kx), Math.round(ky), Math.round(kx), Math.round(ky) - 4, IRON)
  s.p.line(Math.round(kx), Math.round(ky), Math.round(kx) + 3, Math.round(ky) + 1, IRON)
  s.g.disc(Math.round(kx), Math.round(ky), 5, hex('#fff4c8'))
  s.prism([circle(tx, ty, 0.42, 12)], zpx(64), zpx(67), { wall: (u) => (u % 4 < 2 ? hex('#3a3430') : stone) }, stone)
  s.dome(tx, ty, 0.45, zpx(67), 14, hex('#d0c8b4'))
  const [fx, fy] = s.at(tx, ty, zpx(67) + 14)
  s.p.rect(Math.round(fx), Math.round(fy) - 18, 1, 18, hex('#d8d8d8'))
  for (let i = 0; i < 8; i++) s.p.rect(Math.round(fx) + 1 + i, Math.round(fy) - 18 + Math.round(Math.sin(i / 2) * 0.8), 1, 5, i < 3 ? hex('#2a3a8a') : i % 2 ? WHITE : hex('#b8303a'))
  s.text('FERRY BUILDING', tx, ty + 0.7, zb - 4, hex('#3a3430'), 1)
  doorMark(s, hex('#3a3430'), stone)
}

// ---------------------------------------------------------------- City Hall

function cityHall(s: Scene): void {
  const p = s.geo.parts[0]!
  const granite = hex('#e6e0d0')
  const zb = zpx(p.h)
  s.shadow(p.rings, 7)
  const order: Mat = {
    wall: (u, v) => {
      if (v < 28) return u % 10 < 3 && v > 6 && v < 22 ? hex('#4a5460') : v % 7 < 1 ? hueShade(granite, 0.9) : granite
      if (v > zb - 14) return v % 5 < 1 ? hueShade(granite, 0.86) : granite
      const c = u % 9
      if (c < 3) return hueShade(granite, c < 1 ? 1.12 : 1.04)
      if (c < 4) return hueShade(granite, 0.78)
      return v % 34 > 6 && v % 34 < 28 ? hex('#4a5460') : hueShade(granite, 0.84)
    },
    glow: (u, v) => ((v < 28 && u % 10 < 3 && v > 6 && v < 22) || (v >= 28 && v <= zb - 14 && u % 9 >= 4 && v % 34 > 6 && v % 34 < 28) ? WARM : 0),
  }
  s.walls(p.rings, 0, zb, order)
  s.roof(p.rings, zb, flat(hex('#9ea49c')), hex('#ece6d6'))
  // The rotunda: a square base, the colonnaded drum, the dark dome with gilded ribs, the lantern.
  const box = obbOf(p.rings[0]!.pts)
  const [cx, cy] = boxPt(box, 0, 0)
  s.prism([rectAt(box, cx, cy, 2.7, 2.7)], zb, zpx(40), order, hex('#a8aea6'), granite)
  const drum: Mat = { wall: (u, v) => (u % 7 < 2.5 ? granite : v > 6 && v < 60 ? hex('#5a6470') : granite), glow: (u, v) => (u % 7 >= 2.5 && v > 6 && v < 60 ? WARM : 0) }
  s.prism([circle(cx, cy, 2.3, 40)], zpx(40), zpx(43), plain(granite), granite)
  s.prism([circle(cx, cy, 2.1, 40)], zpx(43), zpx(58), drum, granite)
  s.dome(cx, cy, 2.05, zpx(58), zpx(82) - zpx(58), hex('#56645c'), 16)
  // Gold leaf: the ribs down the dome, a band round its foot, the drum's cornice.
  for (let a = -1.2; a <= 1.2; a += 0.3) {
    for (let k = 0; k < 28; k++) {
      const q = k / 28
      const r = 2.05 * Math.cos((q * Math.PI) / 2)
      const [x, y] = s.at(cx + Math.sin(a) * r, cy + Math.cos(a) * r, zpx(58) + Math.sin((q * Math.PI) / 2) * (zpx(82) - zpx(58)))
      s.p.rect(Math.round(x), Math.round(y), 2, 1, GOLD)
      s.g.set(Math.round(x), Math.round(y), hex('#ffe6a0'))
    }
  }
  for (let a = 0; a < Math.PI; a += 0.04) {
    const [x, y] = s.at(cx + Math.cos(a) * 2.06, cy + Math.sin(a) * 2.06, zpx(58) + 2)
    s.p.rect(Math.round(x), Math.round(y), 1, 2, GOLD)
    const [x2, y2] = s.at(cx + Math.cos(a) * 2.12, cy + Math.sin(a) * 2.12, zpx(58) - 1)
    s.p.set(Math.round(x2), Math.round(y2), hueShade(GOLD, 0.8))
  }
  s.prism([circle(cx, cy, 0.5, 16)], zpx(82), zpx(89), { wall: (u) => (u % 4 < 2 ? GOLD : hueShade(GOLD, 0.7)) }, GOLD)
  s.dome(cx, cy, 0.48, zpx(89), 9, GOLD)
  const [sx, sy] = s.at(cx, cy, zpx(89) + 9)
  s.p.rect(Math.round(sx), Math.round(sy) - 12, 1, 12, GOLD)
  s.g.rect(Math.round(sx) - 1, Math.round(sy) - 14, 3, 3, WARM2)
  // Flags over the Polk Street steps.
  const [fx, fy] = boxPt(box, 0, sideToward(box, 1100, 757) * 1.05)
  flag(s, fx, fy - 1, zb, 22, hex('#2a3a8a'), hex('#b8303a'))
  flag(s, fx, fy + 1, zb, 22, hex('#e6c26a'), hex('#2a3a8a'))
  doorMark(s, hex('#3a3430'), granite)
}

// ---------------------------------------------------------------- UT Tower

function coit(s: Scene): void {
  const p = s.geo.parts[0]!
  const [cx, cy] = centroid(p.rings[0]!.pts)
  const cream = hex('#ece4d2')
  const H = zpx(p.h)
  s.shadow(p.rings, 5)
  s.prism(p.rings, 0, zpx(6), { wall: (u, v) => (u % 9 < 4 && v > 4 && v < 22 ? hex('#4a4038') : cream), glow: (u, v) => (u % 9 < 4 && v > 4 && v < 22 ? WARM : 0) }, flat(hex('#d4ccb8')), hueShade(cream, 0.8))
  const shaft = circle(cx, cy, 0.72, 28)
  s.walls([shaft], zpx(6), H - 24, { wall: (u) => (u % 5 < 2 ? hueShade(cream, 0.86) : cream) })
  s.walls([shaft], H - 24, H - 7, { wall: (u, v) => (u % 6 < 3 && v > 3 && v < 14 ? hex('#3a3430') : cream), glow: (u, v) => (u % 6 < 3 && v > 3 && v < 14 ? WARM : 0) })
  const cap = circle(cx, cy, 0.8, 28)
  s.walls([cap], H - 7, H, plain(hueShade(cream, 1.06)))
  s.roof([cap], H, hex('#d8d0bc'), hueShade(cream, 0.8))
  s.prism([circle(cx, cy, 0.42, 16)], H, H + 9, { wall: (u) => (u % 5 < 2 ? hex('#3a3430') : cream) }, cream)
}

// ---------------------------------------------------------------- Oracle Park

function ballpark(s: Scene): void {
  const p = s.geo.parts[0]!
  const brick = hex('#a8503a')
  const zr = zpx(26)
  const zf = 58
  s.shadow(p.rings, 7)
  // Home plate at Willie Mays Plaza, center field toward the bay.
  // Home plate inside the gate at Third and King; left field down King Street, right field to McCovey Cove, center field to the bay.
  const H: [number, number] = [1410.5, 759.5]
  const L = Math.hypot(1, -0.026)
  const fx = 1 / L
  const fy = -0.026 / L
  const dir = (deg: number): [number, number] => {
    const a = (deg * Math.PI) / 180
    return [fx * Math.cos(a) - fy * Math.sin(a), fy * Math.cos(a) + fx * Math.sin(a)]
  }
  const fence = (deg: number) => (deg < 0 ? 15.2 + (12.9 - 15.2) * (-deg / 45) : 15.2 + (11.8 - 15.2) * (deg / 45))
  // How far the outer wall is from home plate in each direction, and how far the playing field reaches.
  const outer = p.rings[0]!.pts
  const wallAt = (deg: number) => {
    const [dx, dy] = dir(deg)
    let best = 0
    for (let i = 0, n = outer.length / 2; i < n; i++) {
      const j = (i + 1) % n
      const ax = outer[i * 2]! - H[0]
      const ay = outer[i * 2 + 1]! - H[1]
      const ex = outer[j * 2]! - outer[i * 2]!
      const ey = outer[j * 2 + 1]! - outer[i * 2 + 1]!
      const den = dx * ey - dy * ex
      if (Math.abs(den) < 1e-9) continue
      const t = (ax * ey - ay * ex) / den
      const u = (ax * dy - ay * dx) / den
      if (u >= 0 && u <= 1 && t > best) best = t
    }
    return best
  }
  const fieldAt = (deg: number) => {
    const a = Math.abs(deg)
    const r = a <= 45 ? fence(deg) + 0.6 : Math.min(fence(Math.sign(deg) * 45) + 0.6, 2.4 / Math.sin(((a - 45) * Math.PI) / 180))
    return Math.min(r, wallAt(deg) - 1.2)
  }
  // The grandstand wraps home plate and both lines right out to the outer wall; the outfield has low
  // bleachers and the open promenade along the bay; the arcade's brick wall faces McCovey Cove.
  const angOf = (tx: number, ty: number) => (Math.atan2((tx - H[0]) * -fy + (ty - H[1]) * fx, (tx - H[0]) * fx + (ty - H[1]) * fy) * 180) / Math.PI
  const grand = (deg: number) => Math.max(0, Math.min(1, (Math.abs(deg) - 24) / 16))
  const standsAt = (deg: number) => fieldAt(deg) + (wallAt(deg) - fieldAt(deg)) * grand(deg)
  const ringAt = (k: number, R: (deg: number) => number = standsAt): LmRing => {
    const pts: number[] = []
    for (let d = -180; d < 180; d += 4) {
      const r = R(d) + (fieldAt(d) - R(d)) * k
      const [dx, dy] = dir(d)
      pts.push(H[0] + dx * r, H[1] + dy * r)
    }
    return { pts, hole: false }
  }
  const zp = zf + 12
  // The promenade and concourse under everything, people strolling it.
  s.roof(p.rings, zp, (x, y) => ((x * 7 + y * 3) % 29 < 1 ? hex('#b8b0a0') : hex('#d4ccbc')), hueShade(brick, 0.8))
  s.crowd(p.rings, 40, 7, zp)
  // Outfield bleachers.
  s.roof([ringAt(0, (d) => fieldAt(d) + 4.2 * (1 - grand(d)))], zf + 24, (x, y) => ((x + y * 2) % 9 < 2 ? hex('#3a5a6e') : hex('#2f4c5e')), hex('#24394a'))
  // The grandstand's tiers, stepping down to the field.
  const n = 7
  for (let k = 0; k <= n; k++) {
    const z = zr - (k * (zr - zf - 6)) / n
    const col = k === 0 ? hex('#c8bfae') : k % 2 ? hex('#2f4c5e') : hex('#3a5a6e')
    s.roof([ringAt((k / n) * 0.95)], z, (x, y) => (k > 0 && (x + y * 2) % 23 < 1.5 ? hueShade(col, 1.3) : col), k === 0 ? hueShade(brick, 0.8) : hueShade(col, 0.75))
  }
  // The field.
  const fan: number[] = [...H]
  for (let d = -45; d <= 45; d += 5) {
    const [dx, dy] = dir(d)
    fan.push(H[0] + dx * fence(d), H[1] + dy * fence(d))
  }
  const fanPart = { rings: [{ pts: fan, hole: false }], h: 0, z: 0, open: false }
  const mound: [number, number] = [H[0] + fx * 1.84, H[1] + fy * 1.84]
  const [b1x, b1y] = dir(45)
  const [b3x, b3y] = dir(-45)
  const diamond = { rings: [{ pts: [H[0] + fx * 0.5, H[1] + fy * 0.5, H[0] + b1x * 3.1, H[1] + b1y * 3.1, H[0] + fx * 4.4, H[1] + fy * 4.4, H[0] + b3x * 3.1, H[1] + b3y * 3.1], hole: false }], h: 0, z: 0, open: false }
  s.roof([ringAt(1)], zf, (x, y) => {
    const tx = x / TILE + s.geo.x0
    const ty = y / TILE + s.geo.y0
    if (!inPart(fanPart, tx, ty)) return hex('#4e7a40')
    const r = Math.hypot(tx - H[0], ty - H[1])
    const ang = (Math.atan2((tx - H[0]) * -fy + (ty - H[1]) * fx, (tx - H[0]) * fx + (ty - H[1]) * fy) * 180) / Math.PI
    if (Math.abs(Math.abs(ang) - 45) < 0.9) return WHITE
    if (r > fence(ang) - 0.55) return hex('#a8744e')
    if (Math.hypot(tx - mound[0], ty - mound[1]) < 0.32) return hex('#b8845a')
    if (inPart(diamond, tx, ty)) return Math.round(r * 2) % 2 ? hex('#5e9a48') : hex('#68a650')
    if (r < 0.55 || Math.hypot(tx - mound[0], ty - mound[1]) < 3.7) return hex('#b8845a')
    return Math.floor(r * 1.2) % 2 ? hex('#5a9446') : hex('#66a250')
  })
  // The brick walls and their arches (the arcade over McCovey Cove): tall round home plate, low in the outfield.
  s.walls(p.rings, 0, zr, {
    wall: (u, v) => {
      const a = u % 14
      if (v > 10 && v < zr - 22 && a > 3 && a < 11) {
        const top = zr - 30 + Math.sqrt(Math.max(0, 16 - (a - 7) ** 2)) * 2
        if (v < top) return v % 22 < 2 ? brick : hex('#2e2a2a')
      }
      return v % 4 < 1 ? hueShade(brick, 0.86) : (u + (Math.floor(v / 4) % 2) * 4) % 8 < 1 ? hueShade(brick, 0.9) : brick
    },
    glow: (u, v) => (v > 10 && v < zr - 22 && u % 14 > 3 && u % 14 < 11 ? WARM : 0),
  }, 0, undefined, (tx, ty) => zp + (zr - zp) * grand(angOf(tx, ty)))
  // The scoreboard in right-center, light towers round the rim.
  const [sbx, sby] = dir(16)
  const qr = Math.min(fence(16) + 2.2, wallAt(16) - 1.5)
  const [qx, qy] = s.at(H[0] + sbx * qr, H[1] + sby * qr, zr)
  s.p.rect(Math.round(qx) - 3, Math.round(qy) - 6, 3, 10, hex('#3a3a3a'))
  s.p.rect(Math.round(qx) + 20, Math.round(qy) - 6, 3, 10, hex('#3a3a3a'))
  s.p.rect(Math.round(qx) - 30, Math.round(qy) - 46, 64, 40, hex('#1c2026'))
  s.p.rect(Math.round(qx) - 28, Math.round(qy) - 44, 60, 30, hex('#2a3a48'))
  s.p.rect(Math.round(qx) - 28, Math.round(qy) - 14, 60, 6, hex('#3a2a20'))
  s.p.text('GIANTS', Math.round(qx) - 20, Math.round(qy) - 40, hex('#f07a2a'), 2)
  s.g.rect(Math.round(qx) - 28, Math.round(qy) - 44, 60, 30, hex('#bfe0ff'))
  for (const d of [-70, -30, 5, 40, 75]) {
    const [lx, ly] = dir(d)
    const lr = wallAt(d) - 0.6
    const [x, y] = s.at(H[0] + lx * lr, H[1] + ly * lr, zr)
    s.p.rect(Math.round(x), Math.round(y) - 70, 2, 70, hex('#9aa0a6'))
    s.p.rect(Math.round(x) - 6, Math.round(y) - 78, 14, 9, hex('#d8dce0'))
    s.g.rect(Math.round(x) - 6, Math.round(y) - 78, 14, 9, hex('#fffbe0'))
  }
  // The Coca-Cola bottle and the old-time glove behind the left-field bleachers.
  const [cbx, cby] = dir(-30)
  const cr = Math.min(fence(-30) + 2.4, wallAt(-30) - 1.5)
  const [bx, by] = s.at(H[0] + cbx * cr, H[1] + cby * cr, zr)
  const X = Math.round(bx)
  const Y = Math.round(by)
  s.p.ellipse(X + 4, Y, 9, 3, SH)
  s.p.rect(X - 6, Y - 40, 13, 40, hex('#c8202a'))
  s.p.rect(X - 4, Y - 52, 9, 12, hex('#c8202a'))
  s.p.rect(X - 2, Y - 58, 5, 6, hex('#c8202a'))
  s.p.rect(X - 6, Y - 40, 3, 40, hueShade(hex('#c8202a'), 1.2))
  s.p.rect(X - 5, Y - 26, 11, 6, WHITE)
  s.p.rect(X - 3, Y - 60, 7, 2, hex('#888888'))
  const [gx, gy] = s.at(H[0] + cbx * cr - 2.2 * fy, H[1] + cby * cr + 2.2 * fx, zr)
  s.p.ellipse(Math.round(gx), Math.round(gy) - 12, 12, 11, hex('#8a5a32'))
  s.p.ellipse(Math.round(gx) - 2, Math.round(gy) - 14, 8, 7, hex('#a8743e'))
  for (let i = -8; i <= 6; i += 4) s.p.rect(Math.round(gx) + i, Math.round(gy) - 26, 3, 8, hex('#8a5a32'))
  // The clock tower and the name at the gate.
  const [hx, hy] = [1395.2, 776.2]
  const tower = rectAt({ cx: 0, cy: 0, ux: 0.69, uy: -0.725, hl: 1, hw: 1 }, hx, hy, 0.9, 0.9)
  s.prism([tower], 0, zr + 50, brickWall(brick, 18), hex('#5a6a5a'))
  const [kx, ky] = s.at(hx, hy + 0.9, zr + 30)
  s.p.disc(Math.round(kx), Math.round(ky), 5, hex('#f8f4ea'))
  s.p.line(Math.round(kx), Math.round(ky), Math.round(kx), Math.round(ky) - 3, IRON)
  s.p.line(Math.round(kx), Math.round(ky), Math.round(kx) + 2, Math.round(ky), IRON)
  s.text('ORACLE PARK', 1404, 781.5, zr - 16, WHITE, 2)
  s.text('ORACLE PARK', 1404, 781.5, zr - 16, hex('#ffe8c0'), 2, s.g)
  doorMark(s, hex('#2e2a2a'), hex('#1e3a2e'))
}

// ---------------------------------------------------------------- waterfront and downtown

function embCenter(s: Scene): void {
  const p = s.geo.parts[0]!
  const c = hex('#e0dbcd')
  s.shadow(p.rings, 8)
  const mat: Mat = {
    wall: (u, v) => (v < 16 ? (u % 10 < 2 ? c : hex('#3a4656')) : u % 6 < 2.6 ? (v % 9 < 1 ? hueShade(c, 0.86) : hex('#3c4652')) : c),
    glow: (u, v, f) => (v >= 16 && u % 6 < 2.6 && v % 9 >= 1 && h01(31, f.k, Math.floor(u / 6), Math.floor(v / 9)) < 0.28 ? COOL : 0),
  }
  s.prism(p.rings, 0, zpx(p.h), mat, flat(hex('#b8b2a4')), c)
  outlineLights(s, p.rings, zpx(p.h))
  doorMark(s, hex('#2a3440'), c)
}

function hyatt(s: Scene): void {
  const p = s.geo.parts[0]!
  const c = hex('#d6cfc0')
  s.shadow(p.rings, 7)
  const box = obbOf(p.rings[0]!.pts)
  const bay = sideToward(box, 1360, 545)
  const mat: Mat = { wall: (u, v) => (u % 8 < 3 && v % 10 > 3 ? hex('#3c4652') : c), glow: (u, v, f) => (u % 8 < 3 && v % 10 > 3 && h01(41, f.k, Math.floor(u / 8), Math.floor(v / 10)) < 0.35 ? WARM : 0) }
  // The famous slope: the bay side stepping back floor by floor up to the atrium's top.
  const steps = 7
  for (let i = 0; i < steps; i++) {
    const t0 = bay > 0 ? -1 : -1 + (i / steps) * 1.4
    const t1 = bay > 0 ? 1 - (i / steps) * 1.4 : 1
    s.prism([boxRing(box, -1, 1, t0, t1)], (zpx(p.h) * i) / steps, (zpx(p.h) * (i + 1)) / steps, mat, flat(hex('#b0a898')), hueShade(c, 0.8))
  }
  frontSign(s, 'HYATT REGENCY', hex('#3a3430'), 0, zpx(p.h) - 14, 1)
  doorMark(s)
}

function exploratorium(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  const bayEnd = (boxPt(box, 1, 0)[0] - 1300) ** 2 + (boxPt(box, 1, 0)[1] - 470) ** 2 > (boxPt(box, -1, 0)[0] - 1300) ** 2 + (boxPt(box, -1, 0)[1] - 470) ** 2 ? 1 : -1
  const shed = hex('#8e9a94')
  s.shadow(p.rings, 5)
  const z = zpx(p.h)
  s.walls(p.rings, 0, z, { wall: (u, v) => (v < 14 && u % 16 < 9 ? hex('#3c4a56') : u % 3 < 1 ? hueShade(shed, 0.86) : shed), glow: (u, v) => (v < 14 && u % 16 < 9 ? WARM2 : 0) })
  s.roof(p.rings, z, (x, y) => {
    const tx = x / TILE + s.geo.x0
    const ty = y / TILE + s.geo.y0
    const t = (tx - box.cx) * -box.uy + (ty - box.cy) * box.ux
    const along = (tx - box.cx) * box.ux + (ty - box.cy) * box.uy
    // Solar panels in rows down both slopes, the ridge between.
    if (Math.abs(t) < 0.25) return hex('#c8ccc8')
    if (Math.abs(t) < box.hw - 0.6 && Math.abs(along) < box.hl - 2 && (Math.floor(along * 1.5) % 4 !== 0)) return t < 0 ? hex('#2a3c64') : hex('#22325a')
    return t < 0 ? hex('#a8b2ae') : hex('#8a948f')
  }, hueShade(shed, 0.7))
  // The Bay Observatory: a glass box at the far end.
  const obs = boxRing(box, bayEnd > 0 ? 0.82 : -1, bayEnd > 0 ? 1 : -0.82, -0.85, 0.85)
  s.prism([obs], z, z + 30, glassWall(hex('#6a8aa0'), { floor: 15, lit: 0.6 }), hex('#d8dcdc'))
  const [ex, ey] = boxPt(box, -bayEnd * 0.9, 0)
  s.text('EXPLORATORIUM', ex, ey, z + 4, hex('#e85a2a'), 1)
  doorMark(s)
}

function pier39(s: Scene): void {
  const wood = hex('#9a7a5a')
  const parts = ordered(s)
  for (const p of parts) s.shadow(p.rings, 4)
  const mat: Mat = { wall: (u, v) => (v < 12 && u % 12 < 7 ? hex('#3c4652') : v % 3 < 1 ? hueShade(wood, 0.85) : v > 20 && u % 10 < 4 && v % 14 > 4 ? GLASS : wood), glow: (u, v) => (v < 12 && u % 12 < 7 ? WARM : v > 20 && u % 10 < 4 && v % 14 > 4 ? WARM2 : 0) }
  for (const p of parts) s.prism(p.rings, 0, zpx(p.h), mat, (x, y) => ((x + y) % 9 < 1 ? hex('#5a4e44') : hex('#6e6258')), hex('#4a3e34'))
  // The carousel near the far end, and flags down the walkway: placed on the whole pier, painted by the piece they fall in.
  const box = obbOf(defPoints(s.geo.def))
  const along = (x: number, y: number) => ((x - box.cx) * box.ux + (y - box.cy) * box.uy) / box.hl
  const mine = s.geo.parts.flatMap((p) => p.rings[0]!.pts).flatMap((v, i, a) => (i % 2 ? [] : [along(v, a[i + 1]!)]))
  const lo = Math.min(...mine) - 0.02
  const hi = Math.max(...mine) + 0.02
  const here = (k: number) => k >= lo && k < hi
  if (here(0.62)) {
    const [cx, cy] = boxPt(box, 0.62, 0)
    s.prism([circle(cx, cy, 1.1, 16)], 0, 14, { wall: (u) => (u % 6 < 3 ? hex('#e8d8a8') : hex('#b8402a')) }, hex('#d8402a'))
    s.dome(cx, cy, 1.1, 14, 12, hex('#d8402a'), 12)
    // Its top deck's horses and the gilt crown.
    const [tx, ty] = s.at(cx, cy, 26)
    s.p.rect(Math.round(tx), Math.round(ty) - 6, 1, 6, GOLD)
    s.p.disc(Math.round(tx), Math.round(ty) - 7, 2, GOLD)
    for (let a = 0; a < 12; a++) s.g.set(Math.round(s.X(cx) + Math.cos(a / 1.9) * 34), Math.round(s.Y(cy) - 14 + Math.sin(a / 1.9) * 34 * 0.3), WARM2)
  }
  for (let i = -0.8; i < 0.9; i += 0.2) {
    if (!here(i)) continue
    const [x, y] = boxPt(box, i, 0)
    flag(s, x, y, 0, 26, i * 10 > 0 ? hex('#2a6ab8') : hex('#e8c02a'), WHITE)
  }
  if (here(-0.97)) {
    const [gx, gy] = boxPt(box, -0.97, 0)
    s.text('PIER 39', gx, gy, 34, hex('#2a4a8a'), 2)
  }
  doorMark(s)
}

function ghirardelli(s: Scene): void {
  const p = s.geo.parts[0]!
  const brick = hex('#a24a38')
  s.shadow(p.rings, 6)
  // The square in the middle: brick paving, trees, and Ruth Asawa's mermaid fountain.
  const court = p.rings.find((r) => r.hole)
  if (court) {
    s.fill([{ pts: court.pts, hole: false }], 0, (x, y) => ((x + (Math.floor(y / 4) % 2) * 4) % 8 === 0 || y % 4 === 0 ? hex('#8a4a3a') : hex('#b8644c')))
    const [hx, hy] = centroid(court.pts)
    const [fx, fy] = s.at(hx, hy)
    const X = Math.round(fx)
    const Y = Math.round(fy)
    s.p.ellipse(X, Y, 15, 8, hex('#c8c0b0'))
    s.p.ellipse(X, Y, 13, 6, hex('#4a7a9a'))
    s.p.ellipse(X - 3, Y - 1, 6, 2, hex('#8ab8d0'))
    s.p.rect(X - 1, Y - 12, 3, 10, hex('#4a6a52'))
    s.p.disc(X, Y - 13, 2, hex('#4a6a52'))
    s.p.rect(X + 2, Y - 4, 4, 2, hex('#3a5a44'))
    for (const k of [-1, 1]) s.p.rect(X + k * 6, Y - 5, 1, 4, hex('#d8eef8'))
    for (const [a, b] of [[-0.7, -0.5], [0.7, -0.5], [-0.7, 0.5], [0.7, 0.5]] as const) {
      const cb = obbOf(court.pts)
      s.tree(...boxPt(cb, a, b), 6)
    }
  }
  s.prism(p.rings, 0, zpx(p.h), brickWall(brick, 14), flat(hex('#8a7a6a')), hueShade(brick, 0.7))
  // The clock tower on the north-west corner and the big lit sign on the roof.
  const box = obbOf(p.rings[0]!.pts)
  let best = [0, 0]
  for (const [a, b] of [[-0.85, -0.8], [0.85, -0.8], [-0.85, 0.8], [0.85, 0.8]]) {
    const [x, y] = boxPt(box, a!, b!)
    if (best[0] === 0 || x + y < best[0]! + best[1]!) best = [x, y]
  }
  const [tx, ty] = best as [number, number]
  const tower = rectAt(box, tx, ty, 1, 1)
  s.prism([tower], zpx(p.h), zpx(p.h) + 70, brickWall(brick, 16), brick)
  s.taper([tower], zpx(p.h) + 70, zpx(p.h) + 96, (t) => 1 - t * 0.95, plain(hex('#5a6a5e')), hex('#5a6a5e'), 2)
  const [kx, ky] = s.at(tx, ty + 1, zpx(p.h) + 50)
  s.p.disc(Math.round(kx), Math.round(ky), 5, hex('#f8f4ea'))
  s.p.line(Math.round(kx), Math.round(ky), Math.round(kx), Math.round(ky) - 3, IRON)
  const north = boxPt(box, 0, 0.75)[1] < boxPt(box, 0, -0.75)[1] ? 0.75 : -0.75
  const [nx, ny] = boxPt(box, 0.1, north)
  const [x, y] = s.at(nx, ny, zpx(p.h) + 22)
  const w = textWidth('GHIRARDELLI', 2)
  for (const px of [Math.round(x - w / 2) + 4, Math.round(x + w / 2) - 6]) s.p.rect(px, Math.round(y) + 10, 2, 14, IRON)
  s.p.rect(Math.round(x - w / 2) - 3, Math.round(y) - 3, w + 6, 16, hex('#3a2a24'))
  s.p.text('GHIRARDELLI', Math.round(x - w / 2), Math.round(y), WHITE, 2)
  s.g.text('GHIRARDELLI', Math.round(x - w / 2), Math.round(y), hex('#fff0d0'), 2)
  doorMark(s)
}

function wharfSign(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [x, y] = s.at(cx, cy + 0.4)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.ellipse(X + 3, Y, 10, 2, SH)
  s.p.rect(X - 1, Y - 30, 3, 30, hex('#3a3a40'))
  // The ship's wheel: a blue disc, a white rim with handles, the red crab in the middle.
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * Math.PI * 2
    s.p.line(X, Y - 46, X + Math.round(Math.cos(ang) * 22), Y - 46 + Math.round(Math.sin(ang) * 22), hex('#e8e0c8'))
  }
  s.p.disc(X, Y - 46, 18, hex('#e8e0c8'))
  s.p.disc(X, Y - 46, 16, hex('#2a4e8a'))
  s.p.disc(X, Y - 46, 7, hex('#e8e0c8'))
  s.p.ellipse(X, Y - 46, 4, 3, hex('#d2402a'))
  for (const dx of [-5, 5]) s.p.rect(X + dx - 1, Y - 49, 2, 2, hex('#d2402a'))
  s.p.text('FISHERMANS', X - 19, Y - 61, WHITE)
  s.p.text('WHARF', X - 9, Y - 36, WHITE)
  s.g.disc(X, Y - 46, 16, hex('#6a9ad8'))
}

function hallidie(s: Scene): void {
  const p = s.geo.parts[0]!
  s.shadow(p.rings, 5)
  const blue = hex('#3a6a9a')
  const gold = hex('#d8b048')
  const mat: Mat = {
    wall: (u, v, f) => {
      if (v > f.h - 14) return v % 5 < 2 ? gold : blue
      if (v % 12 < 2) return u % 10 < 6 ? gold : blue
      return u % 5 < 1 ? hex('#2a4a6a') : mix(hex('#4a7a9a'), hex('#9ac0d8'), ((u + v) % 40) / 80)
    },
    glow: (u, v, f) => (v <= f.h - 14 && v % 12 >= 2 && u % 5 >= 1 && h01(51, Math.floor(u / 10), Math.floor(v / 12)) < 0.4 ? WARM : 0),
  }
  s.prism(p.rings, 0, zpx(p.h), mat, flat(hex('#8e9aa4')), gold)
  doorMark(s)
}

function macys(s: Scene): void {
  const p = s.geo.parts[0]!
  s.shadow(p.rings, 7)
  const c = hex('#e8e2d4')
  s.prism(p.rings, 0, zpx(p.h), stoneWall(c, 14), flat(hex('#aaa498')), hueShade(c, 0.78))
  // The red star and the name, big on the roof over Republic Square.
  const box = roofBoard(s, "MACY'S", hex('#c8202a'), WHITE, null, 0, 6)
  if (box) {
    const sx = box[0] - 9
    const sy = box[1] + Math.round(box[3] / 2)
    const star = [sx, sy - 7, sx + 2, sy - 2, sx + 7, sy - 1.5, sx + 3, sy + 2, sx + 4.5, sy + 7, sx, sy + 4, sx - 4.5, sy + 7, sx - 3, sy + 2, sx - 7, sy - 1.5, sx - 2, sy - 2]
    s.p.poly(star, hex('#c8202a'))
    s.g.poly(star, hex('#ff5a5a'))
  }
  doorMark(s)
}

function dragonGate(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  const green = hex('#2e7a52')
  const stone = hex('#d8d0c0')
  const z = zpx(p.h)
  // Pillars at the ends and either side of the middle arch.
  for (const k of [-0.95, -0.38, 0.38, 0.95]) {
    const [x, y] = boxPt(box, k, 0)
    s.prism([rectAt(box, x, y, 0.22, 0.4)], 0, z - 14, plain(stone), stone)
  }
  // Three roofs: the middle one higher, green glazed tile with upturned eaves and gold ridges.
  const roof = (k0: number, k1: number, z0: number, hh: number) => {
    const [ax, ay] = s.at(...boxPt(box, k0, 0), z0)
    const [bx, by] = s.at(...boxPt(box, k1, 0), z0)
    const x0 = Math.min(ax, bx) - 6
    const x1 = Math.max(ax, bx) + 6
    const yb = (ay + by) / 2
    s.p.poly([x0 - 3, yb - 3, x0 + 4, yb, x1 - 4, yb, x1 + 3, yb - 3, x1 - 6, yb - hh, x0 + 6, yb - hh], green)
    s.p.rect(Math.round(x0 + 4), Math.round(yb - 3), Math.round(x1 - x0 - 8), 3, hueShade(green, 0.7))
    s.p.rect(Math.round(x0 + 6), Math.round(yb - hh - 1), Math.round(x1 - x0 - 12), 2, GOLD)
    s.p.rect(Math.round(x0), Math.round(yb), Math.round(x1 - x0), 4, hex('#b8303a'))
  }
  roof(-1, -0.38, z - 14, 10)
  roof(0.38, 1, z - 14, 10)
  roof(-0.42, 0.42, z, 14)
  const [cx, cy] = s.at(...boxPt(box, 0, 0), z + 14)
  for (const dx of [-14, 14]) {
    s.p.rect(Math.round(cx) + dx - 3, Math.round(cy) - 4, 7, 3, GOLD)
    s.p.rect(Math.round(cx) + dx + (dx > 0 ? 2 : -3), Math.round(cy) - 7, 2, 3, GOLD)
  }
  s.p.disc(Math.round(cx), Math.round(cy) - 3, 2, hex('#e8402a'))
  for (let i = -0.9; i <= 0.9; i += 0.3) {
    const [x, y] = s.at(...boxPt(box, i, 0.05), z - 18)
    s.p.disc(Math.round(x), Math.round(y), 2, hex('#d8302a'))
    s.g.disc(Math.round(x), Math.round(y), 2, hex('#ff7a5a'))
  }
}

// ---------------------------------------------------------------- Nob Hill, South Austin, the Castro

function grace(s: Scene): void {
  const p = s.geo.parts[0]!
  const c = hex('#cfcabe')
  const box = obbOf(p.rings[0]!.pts)
  const west = boxPt(box, 1, 0)[0] < boxPt(box, -1, 0)[0] ? 1 : -1
  s.shadow(p.rings, 7)
  const nave: Mat = { wall: (u, v) => (u % 10 < 2 ? hueShade(c, 1.08) : v > 20 && v < 100 && u % 10 > 3 && u % 10 < 7 ? (v > 94 ? hex('#7a3a5a') : hex('#3a4a7a')) : c), glow: (u, v) => (v > 20 && v < 100 && u % 10 > 3 && u % 10 < 7 ? (h01(61, Math.floor(u / 10)) < 0.5 ? hex('#ffb070') : hex('#9ab8ff')) : 0) }
  s.walls(p.rings, 0, zpx(p.h), nave)
  // The steep copper-green roof down the nave.
  s.roof(p.rings, zpx(p.h), (x, y) => {
    const tx = x / TILE + s.geo.x0
    const ty = y / TILE + s.geo.y0
    const t = (tx - box.cx) * -box.uy + (ty - box.cy) * box.ux
    return Math.abs(t) < 0.18 ? hex('#4a6a5e') : t < 0 ? hex('#6a8a7a') : hex('#557566')
  }, hueShade(c, 0.7))
  // Twin towers at the west front, the fleche over the crossing.
  for (const t of [-0.62, 0.62]) {
    const [x, y] = boxPt(box, west * 0.86, t)
    const ring = rectAt(box, x, y, 0.85, 0.85)
    s.prism([ring], 0, zpx(46), { wall: (u, v) => (u % 7 > 2 && u % 7 < 5 && v % 40 > 10 && v % 40 < 34 ? hex('#3a3a44') : c) }, c)
    s.taper([ring], zpx(46), zpx(53), (q) => 1 - q * 0.3, plain(c), hueShade(c, 0.9), 2)
    for (const [dx, dy] of [[-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]]) {
      const [px, py] = s.at(x + dx! * 0.9, y + dy! * 0.9, zpx(53))
      s.p.rect(Math.round(px), Math.round(py) - 7, 2, 7, c)
    }
  }
  const [fx, fy] = boxPt(box, -west * 0.1, 0)
  s.taper([circle(fx, fy, 0.5, 8)], zpx(p.h), zpx(p.h) + 70, (q) => Math.max(0.02, 1 - q), plain(hex('#5a7a6a')), hex('#5a7a6a'), 2)
  doorMark(s, hex('#6a4a2a'), c)
}

function fairmont(s: Scene): void {
  const p = s.geo.parts[0]!
  const c = hex('#ece4d0')
  s.shadow(p.rings, 7)
  s.prism(p.rings, 0, zpx(p.h), stoneWall(c, 14), flat(hex('#9ea098')), hueShade(c, 0.78))
  // The row of flags over the Mason Street entrance.
  const d = s.geo.door
  if (d) for (let i = -3; i <= 3; i++) flag(s, d.x + 1.2, d.y + 0.5 + i * 0.7, zpx(p.h) - 30, 18, [hex('#b8303a'), hex('#2a3a8a'), hex('#e6c26a'), hex('#2f6a4a')][(i + 3) % 4]!)
  frontSign(s, 'FAIRMONT', hex('#7a5a2a'), 0, 10, 1)
  doorMark(s, hex('#6a4a2a'), hex('#7a1a2a'))
}

function missionDolores(s: Scene): void {
  const [mission, basilica] = s.geo.parts
  const white = hex('#f2eee4')
  const tile = hex('#b5553a')
  for (const p of s.geo.parts) s.shadow(p.rings, 5)
  // The old adobe mission: thick white walls, a red tile roof.
  s.walls(mission!.rings, 0, zpx(mission!.h), { wall: (_u, v) => (v < 3 ? hueShade(white, 0.85) : white) })
  s.roof(mission!.rings, zpx(mission!.h), (x, y) => (y % 3 < 1 ? hueShade(tile, 0.8) : (x + Math.floor(y / 3)) % 3 < 1 ? hueShade(tile, 1.1) : tile), hueShade(tile, 0.7))
  // The basilica: white Churrigueresque, two domed towers on Dolores Street.
  const b = basilica!
  s.walls(b.rings, 0, zpx(b.h), { wall: (u, v) => (u % 9 > 3 && u % 9 < 6 && v > 12 && v < 50 ? hex('#4a4038') : white), glow: (u, v) => (u % 9 > 3 && u % 9 < 6 && v > 12 && v < 50 ? WARM : 0) })
  s.roof(b.rings, zpx(b.h), tile, hueShade(tile, 0.7))
  const box = obbOf(b.rings[0]!.pts)
  const east = boxPt(box, 1, 0)[0] > boxPt(box, -1, 0)[0] ? 1 : -1
  for (const t of [-0.7, 0.7]) {
    const [x, y] = boxPt(box, east * 0.85, t)
    s.prism([rectAt(box, x, y, 0.55, 0.55)], 0, zpx(30), { wall: (u, v) => (u % 6 > 2 && u % 6 < 4 && v % 30 > 8 ? hex('#4a4038') : white) }, white)
    s.dome(x, y, 0.5, zpx(30), 12, hex('#e8e0d0'))
    const [px, py] = s.at(x, y, zpx(30) + 12)
    s.p.rect(Math.round(px), Math.round(py) - 6, 1, 6, GOLD)
  }
  doorMark(s, hex('#6a4a2a'), white)
}

function castro(s: Scene): void {
  const p = s.geo.parts[0]!
  const cream = hex('#e8dcc0')
  s.shadow(p.rings, 5)
  s.prism(p.rings, 0, zpx(p.h), stoneWall(cream, 16), flat(hex('#9a9084')), hueShade(cream, 0.75))
  // The blade sign on Castro Street: CASTRO top to bottom in red neon, the marquee below.
  const d = s.geo.door ?? { x: s.geo.x0 + s.geo.w - 2, y: s.geo.y0 + 2, face: 'E' as const }
  const [x, y] = s.at(d.x + 1, d.y + 0.4)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.rect(X - 14, Y - 26, 28, 8, hex('#2a2a30'))
  s.p.rect(X - 13, Y - 25, 26, 6, hex('#f2ead0'))
  s.p.text('CASTRO', X - 11, Y - 25, hex('#c8202a'))
  s.g.rect(X - 13, Y - 25, 26, 6, hex('#fff4c8'))
  s.p.rect(X - 6, Y - 128, 12, 100, hex('#e8dcc0'))
  s.p.rect(X - 6, Y - 128, 2, 100, hueShade(cream, 1.15))
  s.p.rect(X + 4, Y - 128, 2, 100, hueShade(cream, 0.75))
  'CASTRO'.split('').forEach((ch, i) => {
    s.p.text(ch, X - 4, Y - 122 + i * 15, hex('#c8202a'), 2)
    s.g.text(ch, X - 4, Y - 122 + i * 15, hex('#ff5a5a'), 2)
  })
  s.p.rect(X - 2, Y - 136, 4, 8, cream)
  doorMark(s, hex('#6a2a2a'), hex('#c8202a'))
}

function paintedLadies(s: Scene): void {
  // North to south along Steiner, stepping down the hill: powder blue, butter, salmon, sage, lavender, peach, teal.
  // Their fronts face the park across Steiner; seen from the south they're drawn turned to the viewer,
  // so the row reads the way the postcard does: seven gables, one behind the next, up the slope.
  const COLS = ['#9db7c9', '#e8d28e', '#e3a6a1', '#a9c3a0', '#c8b0d2', '#f0c8a0', '#a6c8cf'].map((c) => hex(c))
  const ACCENT = ['#3a5a7a', '#7a3a4a', '#4a6a3a', '#8a5a2a', '#5a3a6a', '#7a4a2a', '#2a5a5a'].map((c) => hex(c))
  const parts = [...s.geo.parts].sort((a, b) => maxY(a.rings) - maxY(b.rings))
  for (const p of parts) s.shadow(p.rings, 3)
  parts.forEach((p, i) => {
    const col = COLS[i % COLS.length]!
    const acc = ACCENT[i % ACCENT.length]!
    const xs = p.rings[0]!.pts.filter((_, k) => k % 2 === 0)
    const ys = p.rings[0]!.pts.filter((_, k) => k % 2 === 1)
    const xL = Math.min(...xs)
    const xR = Math.max(...xs)
    const yF = Math.max(...ys)
    const yB = Math.min(...ys)
    const z0 = zpx(p.z)
    const z1 = zpx(p.h)
    const X0 = Math.round(s.X(xL))
    const X1 = Math.round(s.X(xR))
    const W = X1 - X0
    const yf = Math.round(s.Y(yF))
    const D = Math.round(s.Y(yF) - s.Y(yB))
    const gh = 24
    const xm = Math.round((X0 + X1) / 2)
    // The roof running back from the gable: in full on the top house, only its first course on the
    // rest, so each front stands clear of the one behind it up the hill.
    const back = i === 0 ? D : Math.min(D, 6)
    s.p.poly([X0, yf - z1, xm, yf - z1 - gh, xm, yf - z1 - gh - back, X0, yf - z1 - back], hex('#6e6a72'))
    s.p.poly([xm, yf - z1 - gh, X1, yf - z1, X1, yf - z1 - back, xm, yf - z1 - gh - back], hex('#8c8890'))
    s.p.line(xm, yf - z1 - gh, xm, yf - z1 - gh - back, hex('#e8e4dc'))
    // The garden storey and the hill under it.
    for (let y = yf - z0; y < yf; y++) for (let x = X0; x < X1; x++) s.p.set(x, y, (yf - y) % 5 < 1 || (x + Math.floor((yf - y) / 5) * 4) % 10 < 1 ? hex('#8a8478') : hex('#b0a898'))
    // The front: a bay window up two floors on the left, the door at the top of the stoop on the right.
    const H = z1 - z0
    for (let v = 0; v < H; v++)
      for (let u = 0; u < W; u++) {
        const x = X0 + u
        const y = yf - z0 - 1 - v
        let c: Color = v % 3 === 0 ? hueShade(col, 0.93) : col
        const winRow = (v >= 11 && v < 22) || (v >= 29 && v < 40)
        if (u < 2 || u >= W - 2) c = WHITE
        else if (v >= H - 5) c = (u + v) % 3 === 0 ? acc : WHITE
        else if (v < 8) c = u >= W - 20 && u < W - 6 ? ((8 - v) % 2 ? hex('#d8d0c0') : hex('#a8a090')) : (u - 6) % 10 < 4 && v > 2 && v < 6 ? GLASS : acc
        else if (v === 8 || v === 26 || v === 27) c = WHITE
        else if (u >= 5 && u < W * 0.45) {
          // the bay: three windows a floor, darker edges where it turns
          const bu = u - 5
          const bw = Math.round(W * 0.45) - 5
          if (bu < 2 || bu >= bw - 2) c = hueShade(col, 0.78)
          if (winRow && bu > 3 && bu < bw - 3 && (bu - 3) % Math.max(4, Math.round((bw - 6) / 3)) >= 1) c = (v - (v >= 29 ? 29 : 11)) < 2 ? WHITE : GLASS
        } else if (u >= W * 0.55 && u < W - 4) {
          const ru = u - Math.round(W * 0.55)
          if (v >= 9 && v < 24 && ru > W * 0.2 && ru < W * 0.2 + 9) c = v > 21 ? hex('#a8c0d0') : hex('#5a3a2a')
          else if (winRow && ru > 1 && ru < 9) c = GLASS
          else if (v >= 29 && v < 40 && ru > W * 0.2 && ru < W * 0.2 + 8) c = GLASS
        }
        if (c === GLASS && h01(i, Math.floor(u / 6), Math.floor(v / 12)) < 0.5) s.g.set(x, y, WARM)
        s.p.set(x, y, c)
      }
    // The gable: the house's colour in fish-scale shingles, white trim, a round attic window.
    const top = yf - z1
    for (let y = top - gh; y <= top; y++) {
      const half = ((y - (top - gh)) / gh) * (W / 2 + 2)
      for (let x = Math.round(xm - half); x <= Math.round(xm + half); x++) {
        const edge = Math.abs(x - xm) > half - 2 || y === top
        s.p.set(x, y, edge ? WHITE : (x + (y % 4 < 2 ? 2 : 0)) % 4 === 0 && y % 2 === 0 ? hueShade(col, 0.82) : col)
      }
    }
    s.p.disc(xm, top - Math.round(gh * 0.42), 4, WHITE)
    s.p.disc(xm, top - Math.round(gh * 0.42), 3, GLASS)
    s.g.disc(xm, top - Math.round(gh * 0.42), 2, WARM)
    s.p.rect(xm, top - gh - 4, 1, 4, acc)
  })
}

// ---------------------------------------------------------------- the Warehouse District and Civic Center offices and museums

function sfmoma(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  const front = sideToward(box, 1278, 678)
  s.shadow(p.rings, 8)
  // Snøhetta's rippled white tower behind, Botta's brick steps and striped cylinder in front.
  const back = boxRing(box, -1, 1, front > 0 ? -1 : -0.1, front > 0 ? 0.1 : 1)
  const fr = boxRing(box, -0.75, 0.75, front > 0 ? 0.1 : -1, front > 0 ? 1 : -0.1)
  s.prism([back], 0, zpx(p.h), { wall: (u, v) => (((v + Math.sin(u / 9) * 3) % 7) < 2 ? hex('#d8d6d0') : hex('#f4f3ee')) }, flat(hex('#e8e6e0')), hex('#c8c6c0'))
  const brick = hex('#a8604a')
  for (let i = 0; i < 4; i++) {
    const k = 1 - i * 0.18
    s.prism([boxRing(box, -0.75 * k, 0.75 * k, front > 0 ? 0.1 : -1, front > 0 ? 1 - i * 0.1 : -0.1 + 0.0)], zpx(8 * i), zpx(8 * (i + 1)), { wall: (u, v) => (v % 6 < 1 ? hueShade(brick, 0.85) : (u % 8 < 4) === (Math.floor(v / 6) % 2 === 0) ? brick : hueShade(brick, 0.93)) }, flat(hex('#8a7a6e')), hueShade(brick, 0.7))
  }
  const [cx, cy] = boxPt(box, 0, front * 0.55)
  const cyl = circle(cx, cy, 1.1, 24)
  s.walls([cyl], zpx(32), zpx(40), { wall: (_u, v) => (Math.floor(v / 3) % 2 ? hex('#1e1e22') : hex('#eeeeea')) })
  s.roof([circle(cx, cy, 1.1, 24, 0.75)], zpx(41), (x) => (Math.floor(x / 3) % 2 ? hex('#1e1e22') : hex('#eeeeea')))
  frontSign(s, 'The Contemporary Austin', hex('#2a2a2a'), 0, zpx(p.h) - 40, 1)
  void fr
  doorMark(s)
}

function deYoung(s: Scene): void {
  const p = s.geo.parts[0]!
  const copper = hex('#8a6a4c')
  s.shadow(p.rings, 6)
  const skin: Mat = { wall: (u, v) => ((u * 3 + v * 7) % 11 < 2 ? hueShade(copper, 0.7) : (u + v) % 23 < 2 ? hex('#6a8a72') : copper), glow: (u, v) => (v < 12 && u % 20 < 10 ? WARM : 0) }
  s.prism(p.rings, 0, zpx(p.h), skin, (x, y) => ((x * 3 + y * 5) % 13 < 2 ? hueShade(copper, 0.75) : hueShade(copper, 1.05)), hueShade(copper, 0.65))
  // The Hamon Tower twisting up from the north-east corner.
  const [tx, ty] = [541, 859.5]
  const H = zpx(44)
  for (let z = zpx(p.h); z < H; z += 3) {
    const t = (z - zpx(p.h)) / (H - zpx(p.h))
    const a = 0.2 + t * 0.9
    const c = Math.cos(a)
    const sn = Math.sin(a)
    const hw = 1.6
    const hd = 1.1 - t * 0.35
    const ring = { hole: false, pts: [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].flatMap(([u, v]) => [tx + u! * c - v! * sn, ty + u! * sn + v! * c]) }
    s.walls([ring], z, z + 3, skin, z)
    if (z + 3 >= H) s.roof([ring], H, hueShade(copper, 1.1), hueShade(copper, 0.7))
  }
  doorMark(s)
}

function calAcademy(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  s.shadow(p.rings, 6)
  const z = zpx(p.h)
  s.walls(p.rings, 0, z, { wall: (u, v) => (v > z - 6 ? WHITE : u % 18 < 2 ? hex('#d8dcdc') : mix(hex('#5a7a90'), hex('#a8c4d4'), ((u + v) % 50) / 100)), glow: (u, v) => (v <= z - 6 && u % 18 >= 2 ? WARM2 : 0) })
  // The living roof: seven green hills, round skylights on the two big ones.
  const hills: [number, number, number][] = [[0.42, 0.1, 0.32], [-0.38, -0.05, 0.3], [0, 0.6, 0.18], [0.7, -0.55, 0.15], [-0.75, 0.55, 0.15], [0.05, -0.65, 0.16], [-0.1, 0.05, 0.14]]
  s.roof(p.rings, z, (x, y) => {
    const tx = x / TILE + s.geo.x0
    const ty = y / TILE + s.geo.y0
    const sa = ((tx - box.cx) * box.ux + (ty - box.cy) * box.uy) / box.hl
    const ta = ((tx - box.cx) * -box.uy + (ty - box.cy) * box.ux) / box.hw
    let shadeF = 1
    for (const [hs, ht, hr] of hills) {
      const d = Math.hypot(sa - hs, (ta - ht) * (box.hw / box.hl))
      if (d < hr) shadeF += (0.18 * (hs - sa + (ht - ta) * 0.5)) / hr
    }
    const g = h01(71, x >> 2, y >> 2) < 0.25 ? hex('#5e8e3e') : hex('#6e9e48')
    return lit(g, shadeF)
  }, WHITE)
  for (const [hs, ht, hr] of hills.slice(0, 2)) {
    const [hx, hy] = boxPt(box, hs, ht)
    s.dome(hx, hy, hr * box.hl, z, 26, hex('#6e9e48'))
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2
      const r = hr * box.hl * 0.6
      const [px, py] = s.at(hx + Math.cos(a) * r, hy + Math.sin(a) * r, z + 18)
      s.p.disc(Math.round(px), Math.round(py), 1.5, hex('#cfe0e8'))
      s.g.disc(Math.round(px), Math.round(py), 1.5, WARM2)
    }
  }
  doorMark(s, hex('#2a3440'), WHITE)
}

function conservatory(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  const [cx, cy] = boxPt(box, 0, 0)
  s.shadow(p.rings, 5)
  const glass: Mat = { wall: (u, v) => (u % 5 < 1 || v % 6 < 1 ? WHITE : mix(hex('#a8c8c0'), hex('#e0f0ec'), (v % 6) / 8)), glow: (u, v) => (u % 5 >= 1 && v % 6 >= 1 ? hex('#fff0c8') : 0) }
  s.prism(p.rings, 0, zpx(p.h) - 14, glass, (x, y) => (x % 5 < 1 || y % 5 < 1 ? WHITE : hex('#cfe2dc')), WHITE)
  // The central pavilion and its glass dome with the cupola.
  const pav = circle(cx, cy, 1.9, 16)
  s.prism([pav], 0, zpx(p.h), glass, WHITE)
  s.dome(cx, cy, 1.9, zpx(p.h), 38, hex('#d8ece6'), 16, hex('#fff0c8'))
  s.prism([circle(cx, cy, 0.5, 8)], zpx(p.h) + 36, zpx(p.h) + 46, glass, WHITE)
  s.dome(cx, cy, 0.5, zpx(p.h) + 46, 6, WHITE)
  doorMark(s, hex('#4a6a5a'), WHITE)
}

function pagoda(s: Scene): void {
  const p = s.geo.parts[0]!
  const [cx, cy] = centroid(p.rings[0]!.pts)
  const red = hex('#c03a2a')
  s.shadow(p.rings, 4)
  let z = 0
  for (let i = 0; i < 5; i++) {
    const r = 1.0 - i * 0.13
    const body = circle(cx, cy, r * 0.75, 8)
    s.prism([body], z, z + 10, { wall: (u) => (u % 6 < 1 ? hueShade(red, 0.7) : red) }, red)
    const eave = circle(cx, cy, r * 1.15, 8)
    s.taper([eave], z + 10, z + 15, (t) => 1 - t * 0.35, plain(hex('#3a3a3e')), hex('#4a4a50'), 1)
    z += 15
  }
  const [x, y] = s.at(cx, cy, z)
  s.p.rect(Math.round(x), Math.round(y) - 14, 1, 14, GOLD)
  for (let k = 3; k < 14; k += 3) s.p.rect(Math.round(x) - 1, Math.round(y) - k, 3, 1, GOLD)
}

function windmill(s: Scene): void {
  const p = s.geo.parts[0]!
  const [cx, cy] = centroid(p.rings[0]!.pts)
  const murphy = s.geo.def.id === 'murphy_windmill'
  const body = murphy ? hex('#a08a6e') : hex('#ece6da')
  s.shadow(p.rings, 4)
  const H = zpx(p.h)
  s.taper([circle(cx, cy, 1.05, 8)], 0, H, (t) => 1 - t * 0.45, { wall: (u, v) => (v % 4 < 1 ? hueShade(body, 0.85) : u % 8 < 3 && v % 26 > 10 && v % 26 < 18 ? hex('#3a3430') : body) }, body, 3)
  s.dome(cx, cy, 0.62, H, 14, murphy ? hex('#7a3a2a') : hex('#4a4a52'))
  // Four sails turning (four frames).
  const [hx, hy] = s.at(cx, cy + 0.6, H + 2)
  const a0 = (s.frame / 4) * (Math.PI / 2)
  for (let k = 0; k < 4; k++) {
    const a = a0 + (k * Math.PI) / 2
    const ex = Math.cos(a)
    const ey = Math.sin(a)
    for (let r = 4; r < 46; r++) {
      const x = Math.round(hx + ex * r)
      const y = Math.round(hy + ey * r)
      s.p.set(x, y, hex('#5a4030'))
      if (r > 10) for (let w = 1; w <= 5; w++) s.p.set(Math.round(x - ey * w), Math.round(y + ex * w), (r + w) % 3 ? hex('#e8e0cc') : hex('#8a7a62'))
    }
  }
  s.p.disc(Math.round(hx), Math.round(hy), 3, hex('#3a3430'))
}

function legion(s: Scene): void {
  const p = s.geo.parts[0]!
  const c = hex('#f0ece2')
  s.shadow(p.rings, 6)
  const colonnade: Mat = { wall: (u, v, f) => (v > f.h - 10 ? (v % 4 < 1 ? hueShade(c, 0.85) : c) : u % 8 < 3 ? hueShade(c, 1.06) : u % 8 < 4 ? hueShade(c, 0.8) : hex('#5a5a5e')), glow: (u, v, f) => (v <= f.h - 10 && u % 8 >= 4 ? WARM : 0) }
  s.prism(p.rings, 0, zpx(p.h), colonnade, flat(hex('#a8aaa4')), c)
  // The Court of Honor's paving and The Thinker in the middle of it.
  const hole = p.rings.find((r) => r.hole)
  if (hole) {
    const [hx, hy] = centroid(hole.pts)
    const [x, y] = s.at(hx, hy)
    s.p.rect(Math.round(x) - 3, Math.round(y) - 6, 6, 6, hex('#d8d4ca'))
    s.p.rect(Math.round(x) - 2, Math.round(y) - 14, 5, 8, hex('#2e3a34'))
    s.p.disc(Math.round(x) + 1, Math.round(y) - 15, 2, hex('#2e3a34'))
  }
  doorMark(s, hex('#3a3430'), c)
}

function sutroTower(s: Scene): void {
  const ring = s.geo.parts[0]!.rings.find((r) => !r.hole)!
  const [cx, cy] = centroid(ring.pts)
  const red = hex('#c8302a')
  const wht = hex('#f0ece6')
  const R = 3
  const top = zpx(230)
  const legs = [90, 210, 330].map((d) => [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)] as [number, number])
  const band = (z: number) => (Math.floor(z / 30) % 2 ? red : wht)
  const legAt = (l: [number, number], z: number): [number, number] => {
    const r = R * (1 - (z / top) * 0.74)
    return [cx + l[0] * r, cy + l[1] * r]
  }
  // Bracing behind, then the legs, back one first, then the decks across them.
  for (let i = 0; i < 3; i++)
    for (let z = 24; z < top - 30; z += 52) {
      const a = legAt(legs[i]!, z)
      const b = legAt(legs[(i + 1) % 3]!, z + 52)
      const c = legAt(legs[(i + 1) % 3]!, z)
      const d = legAt(legs[i]!, z + 52)
      s.line(a[0], a[1], z, b[0], b[1], z + 52, hex('#a87a70'))
      s.line(c[0], c[1], z, d[0], d[1], z + 52, hex('#a87a70'))
    }
  for (const l of [...legs].sort((a, b) => a[1] - b[1])) {
    const [bx, by] = legAt(l, 0)
    s.shadow([circle(bx, by, 0.5, 8)], 4)
    for (let z = 0; z < top; z += 1) {
      const [x, y] = s.at(...legAt(l, z), z)
      const w = Math.round(8 - (z / top) * 3)
      const c = band(z)
      s.p.rect(Math.round(x - w / 2), Math.round(y), w, 1, c)
      s.p.set(Math.round(x - w / 2), Math.round(y), hueShade(c, 1.15))
      s.p.rect(Math.round(x + w / 2) - 2, Math.round(y), 2, 1, hueShade(c, 0.72))
    }
  }
  for (const zd of [zpx(85), zpx(160), top]) {
    for (let i = 0; i < 3; i++) {
      const a = legAt(legs[i]!, zd)
      const b = legAt(legs[(i + 1) % 3]!, zd)
      for (let k = 0; k < 4; k++) s.line(a[0], a[1], zd - k, b[0], b[1], zd - k, k === 0 ? hex('#d0d4d8') : hex('#8a8e94'))
    }
  }
  // Three masts from the top deck, banded red and white, beacons on top.
  for (const l of legs) {
    const [mx, my] = legAt(l, top)
    for (let z = top; z < zpx(298); z++) {
      const [x, y] = s.at(mx + (cx - mx) * 0.3, my + (cy - my) * 0.3, z)
      s.p.rect(Math.round(x) - 1, Math.round(y), 3, 1, band(z))
    }
    const [x, y] = s.at(mx + (cx - mx) * 0.3, my + (cy - my) * 0.3, zpx(298))
    s.g.rect(Math.round(x) - 1, Math.round(y) - 2, 3, 3, BEACON)
  }
}

function fortPoint(s: Scene): void {
  const p = s.geo.parts[0]!
  const brick = hex('#9a5240')
  s.shadow(p.rings, 6)
  s.prism(p.rings, 0, zpx(p.h), { wall: (u, v) => (v % 22 > 6 && v % 22 < 16 && u % 9 > 2 && u % 9 < 7 ? hex('#2e2826') : v % 22 < 2 ? hex('#c8bca8') : (u + (Math.floor(v / 4) % 2) * 4) % 8 < 1 || v % 4 < 1 ? hueShade(brick, 0.86) : brick) }, flat(hex('#8a8478')), hex('#c8bca8'))
  const [cx, cy] = centroid(p.rings[0]!.pts)
  s.prism([circle(cx - 2, cy - 2.5, 0.35, 8)], zpx(p.h), zpx(p.h) + 16, plain(WHITE), hex('#3a3a40'))
  doorMark(s, hex('#2e2826'), hex('#c8bca8'))
}

function palace(s: Scene): void {
  const [rot, hall] = s.geo.parts
  const [cx, cy] = centroid(rot!.rings[0]!.pts)
  const ochre = hex('#d8b88a')
  for (const p of s.geo.parts) s.shadow(p.rings, 6)
  // The exhibition hall curving round the back (the theatre at its south end), its frieze of panels.
  s.prism(hall!.rings, 0, zpx(hall!.h), { wall: (u, v, f) => (v > f.h - 10 ? (v % 4 < 1 ? hueShade(ochre, 0.85) : ochre) : u % 16 < 2 ? hueShade(ochre, 1.1) : v < 14 && u % 16 > 5 && u % 16 < 11 ? hex('#4a3e34') : hueShade(ochre, 0.96)), glow: (u, v) => (v < 14 && u % 16 > 5 && u % 16 < 11 ? WARM : 0) }, flat(hex('#b0a088')), hueShade(ochre, 0.75))
  // The colonnade: two arcs of Corinthian columns between the hall and the lagoon, with planter boxes on top.
  for (let a = 120; a <= 240; a += 7) {
    if (Math.abs(a - 180) < 18) continue
    const x = cx + Math.cos((a * Math.PI) / 180) * 5.4
    const y = cy + Math.sin((a * Math.PI) / 180) * 5.4
    s.prism([circle(x, y, 0.24, 6)], 0, zpx(13), { wall: (u) => (u % 3 < 1 ? hueShade(ochre, 0.82) : ochre) }, ochre)
    s.prism([circle(x, y, 0.4, 4)], zpx(13), zpx(16), plain(hueShade(ochre, 1.05)), hex('#7a8a5a'))
  }
  // The rotunda: an octagon of paired columns under the great dome.
  const oct = circle(cx, cy, 2.6, 8)
  s.walls([oct], 0, zpx(16), { wall: (u) => (u % 9 < 3 ? hueShade(ochre, 1.08) : u % 9 < 4 ? hueShade(ochre, 0.8) : hex('#4a3e34')) })
  s.walls([circle(cx, cy, 2.75, 8)], zpx(16), zpx(19), plain(hueShade(ochre, 1.05)))
  s.roof([circle(cx, cy, 2.75, 8)], zpx(19), hueShade(ochre, 0.95), hueShade(ochre, 0.7))
  s.dome(cx, cy, 2.3, zpx(19), 58, hex('#c4864e'), 8)
  doorMark(s, hex('#4a3e34'), ochre)
}

function alcatraz(s: Scene): void {
  const concrete = hex('#d4ccbc')
  const id = s.geo.def.id
  for (const p of s.geo.parts) s.shadow(p.rings, 5)
  for (const p of ordered(s)) {
    const [x, y] = centroid(p.rings[0]!.pts)
    if (id === 'alcatraz_tower') {
      // The water tower on its legs, still painted from the 1969 occupation.
      for (const [dx, dy] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) s.line(x + dx!, y + dy!, 0, x + dx! * 0.6, y + dy! * 0.6, zpx(20), hex('#6a6a6e'))
      s.prism([circle(x, y, 0.75, 12)], zpx(20), zpx(29), plain(hex('#c8c4bc')), hex('#a8a49c'))
      s.text('INDIANS', x, y + 0.75, zpx(27), hex('#b8302a'))
      s.text('WELCOME', x, y + 0.75, zpx(23), hex('#b8302a'))
    } else if (p.h > 20) {
      // The lighthouse beside the cellhouse.
      s.taper([circle(x, y, 0.45, 8)], 0, zpx(24), (t) => 1 - t * 0.35, plain(WHITE), WHITE, 3)
      s.prism([circle(x, y, 0.32, 8)], zpx(24), zpx(26), glassWall(hex('#aac8d8')), hex('#3a3a40'))
      s.g.disc(Math.round(s.X(x)), Math.round(s.Y(y) - zpx(25)), 4, hex('#fff8c8'))
    } else {
      s.prism(p.rings, 0, zpx(p.h), { wall: (u, v) => (v > 6 && u % 6 < 2 && v % 12 > 4 ? hex('#2e2e34') : v % 12 < 1 ? hueShade(concrete, 0.85) : concrete), glow: (u, v) => (v > 6 && u % 6 < 2 && v % 12 > 4 && h01(81, Math.floor(u / 6), Math.floor(v / 12)) < 0.2 ? WARM : 0) }, flat(hex('#9e9a92')), hueShade(concrete, 0.7))
      if (id === 'alcatraz_dock') frontSign(s, 'UNITED STATES PENITENTIARY', hex('#3a3430'), 0, 6, 1)
    }
  }
  doorMark(s, hex('#2e2e34'), concrete)
}

function caltrainStation(s: Scene): void {
  const cream = hex('#ece2cc')
  simple(s, punchWall(cream, GLASS, { fl: 18, ww: 6, pitch: 10, wh: 10, arch: true }), hex('#8a857c'), { text: '4TH & KING CALTRAIN', col: WHITE, bg: hex('#b8303a'), cat: null })
  const p = s.geo.parts[0]!
  const [mx, my] = frontOf(s)
  const [x, y] = s.at(mx, my, 16)
  s.p.rect(Math.round(x) - 40, Math.round(y), 80, 4, hex('#3a3e44'))
  void p
}

/** The Landing: charcoal panels and white-framed windows, wood balconies, a roof deck, its name lit on the roof and an orange canopy at the door. */
function theLanding(s: Scene): void {
  const charcoal = hex('#3c4046')
  const wood = hex('#b07a4a')
  const parts = ordered(s)
  for (const p of parts) s.shadow(p.rings, 6)
  const wall: Mat = {
    wall: (u, v) => {
      if (v < 14) return u % 16 < 10 ? (v > 11 ? hex('#5a7086') : hex('#2e3e50')) : charcoal
      const fv = (v - 14) % 13
      const bay = Math.floor(u / 12) % 3
      if (fv < 2) return bay === 1 ? wood : hex('#e8e6e0')
      if (u % 12 > 2 && u % 12 < 10 && fv > 3 && fv < 11) return u % 12 === 3 || u % 12 === 9 ? hex('#f2f0ea') : fv < 5 ? mix(GLASS, GLASS_SKY, 0.5) : GLASS
      return u % 24 < 1 ? hueShade(charcoal, 0.8) : charcoal
    },
    glow: (u, v, f) => (v < 14 ? (u % 16 < 10 && v > 2 ? WARM2 : 0) : u % 12 > 3 && u % 12 < 9 && (v - 14) % 13 > 3 && (v - 14) % 13 < 11 && h01(91, f.k, Math.floor(u / 12), Math.floor(v / 13)) < 0.55 ? WARM : 0),
  }
  for (const p of parts) {
    s.walls(p.rings, 0, zpx(p.h), wall)
    // The roof: a deck with planters, the rest gravel.
    const [cx, cy] = centroid(p.rings[0]!.pts)
    s.roof(p.rings, zpx(p.h), (x, y) => {
      const tx = x / TILE + s.geo.x0 - cx
      const ty = y / TILE + s.geo.y0 - cy
      if (Math.abs(tx) < 3 && Math.abs(ty) < 1.6) return (x + y) % 6 < 1 ? hex('#8a6440') : hex('#a87a50')
      if (Math.abs(tx) < 3.6 && Math.abs(ty) < 2.2) return hex('#5e8e48')
      return flat(hex('#8e9290'))(x, y)
    }, hex('#2a2e34'))
  }
  roofBoard(s, 'THE LANDING', WHITE, hex('#1c1f24'), null, 0, 6)
  // The door: an orange canopy, the name over it, and a banner a few doors along.
  const d = s.geo.door
  if (d) {
    const [x, y] = s.at(d.x + 0.5, d.y + 1)
    const X = Math.round(x)
    const Y = Math.round(y)
    s.p.rect(X - 22, Y - 22, 44, 5, hex('#f26522'))
    s.p.rect(X - 22, Y - 17, 44, 1, hueShade(hex('#f26522'), 0.6))
    s.p.text('THE LANDING', X - 21, Y - 28, WHITE)
    s.g.text('THE LANDING', X - 21, Y - 28, hex('#ffe0c0'))
    s.g.rect(X - 20, Y - 16, 40, 14, rgb(255, 220, 160, 120))
    const [bx, by] = s.at(d.x - 3, d.y + 1, 30)
    s.p.rect(Math.round(bx) - 2, Math.round(by) - 2, textWidth('MAKE SOMETHING PEOPLE WANT') + 4, 9, hex('#f26522'))
    s.p.text('MAKE SOMETHING PEOPLE WANT', Math.round(bx), Math.round(by), WHITE)
    s.g.text('MAKE SOMETHING PEOPLE WANT', Math.round(bx), Math.round(by), hex('#ffe8d0'))
  }
  doorMark(s, hex('#2a3440'), hex('#f26522'))
}

/** Y Combinator: a plain grey building, the orange Y and the name lit on its roof. */
function ycOffice(s: Scene): void {
  simple(s, punchWall(hex('#d8d4cc'), hex('#2e3a46'), { fl: 20, ww: 10, pitch: 14, wh: 12, lit: 0.7 }), hex('#8e8a84'))
  const orange = hex('#f26522')
  const box = roofBoard(s, 'Y COMBINATOR', WHITE, orange, null, 0, 6)
  if (!box) return
  const [x, y, , h] = box
  const sz = h + 4
  s.p.rect(x - sz - 3, y - 2, sz, sz, orange)
  s.p.rect(x - sz - 3, y - 2, sz, 1, hueShade(orange, 1.2))
  s.p.text('Y', x - sz - 3 + Math.round((sz - 8) / 2) + 1, y + Math.round((sz - 10) / 2), WHITE, 2)
  s.g.rect(x - sz - 3, y - 2, sz, sz, hex('#ff8a4a'))
  s.g.text('Y', x - sz - 3 + Math.round((sz - 8) / 2) + 1, y + Math.round((sz - 10) / 2), WHITE, 2)
}

/** The founders' offices and small places: real materials, real names on the front. */
const OFFICES: Record<string, (s: Scene) => void> = {
  anthropic: (s) => simple(s, glassWall(hex('#8a9aa4'), { floor: 13, band: hex('#d8d2c6') }), hex('#a8a296'), { text: 'ANTHROPIC', col: hex('#cc785c'), bg: hex('#f2ede4') }),
  moscone: (s) => simple(s, glassWall(hex('#6e90a8'), { floor: 30, mull: 10, lit: 0.6 }), hex('#d8dcdc'), { text: 'MOSCONE WEST', col: hex('#1a4a7a'), bg: WHITE, cat: null }),
  // venues: the Convention Center North's glass lobby under the Yerba Buena gardens, the Convention Center South's across Howard St.
  moscone_n: (s) => simple(s, glassWall(hex('#7a9ab0'), { floor: 14, mull: 8, lit: 0.6 }), hex('#c8ccc8'), { text: 'MOSCONE NORTH', col: hex('#1a4a7a'), bg: WHITE, cat: null }),
  moscone_s: (s) => simple(s, glassWall(hex('#6e90a8'), { floor: 22, mull: 10, lit: 0.6 }), hex('#d8dcdc'), { text: 'MOSCONE SOUTH', col: hex('#1a4a7a'), bg: WHITE, cat: null }),
  metreon: (s) => simple(s, glassWall(hex('#52708c'), { floor: 22, mull: 12, lit: 0.6 }), hex('#b8bcbe'), { text: 'METREON', col: hex('#e84a2a'), cat: 'cinema' }),
  old_mint: (s) => simple(s, stoneWall(hex('#c8c0ae'), 16), hex('#8e8a80'), { text: 'OLD MINT', col: hex('#4a4238'), cat: null }),
  frontier_tower: (s) => simple(s, punchWall(hex('#c8ccc4'), GLASS, { fl: 9, ww: 7, pitch: 9, wh: 5, lit: 0.6 }), hex('#9a9c98'), { text: 'FRONTIER TOWER', col: hex('#2a6a5a'), cat: 'office' }),
  hq_y: (s) => simple(s, stoneWall(hex('#e2d8bc'), 13), hex('#a8a090'), { text: 'X', col: hex('#111111'), bg: WHITE }),
  hall_of_justice: (s) => simple(s, punchWall(hex('#b8b6b0'), hex('#3a3e44'), { fl: 10, ww: 2, pitch: 5, wh: 7 }), hex('#8e8c88'), { text: 'HALL OF JUSTICE', col: hex('#3a3a3a'), cat: null }),
  hq_figmint: (s) => simple(s, stoneWall(hex('#efe6d0'), 12), hex('#a8a090'), { text: 'FIGMA', col: hex('#1e1e1e') }),
  hq_stripr: (s) => simple(s, brickWall(hex('#8a4e3e'), 14), hex('#8e8a84'), { text: 'STRIPE', col: hex('#635bff'), bg: WHITE }),
  hq_airbnc: (s) => simple(s, brickWall(hex('#a05a44'), 15), hex('#8e8a84'), { text: 'AIRBNB', col: hex('#ff5a5f'), bg: WHITE }),
  hq_pinboard: (s) => simple(s, punchWall(hex('#d8d2c6'), GLASS, { fl: 14, ww: 8, pitch: 11, wh: 9 }), hex('#9a968e'), { text: 'PINTEREST', col: hex('#e60023') }),
  hq_github: (s) => simple(s, brickWall(hex('#8e5442'), 13), hex('#8a8680'), { text: 'GITHUB', col: hex('#1b1f24'), bg: WHITE }),
  sightglass: (s) => simple(s, brickWall(hex('#7e4a3c'), 20), hex('#7a7670'), { text: 'SIGHTGLASS', col: WHITE, bg: hex('#2a2a2a'), cat: 'coffee' }),
  hq_uver: (s) => simple(s, finWall(hex('#6f8ea8'), hex('#f2f4f4'), 14, 4), hex('#b8bcbe'), { text: 'UBER', col: hex('#111111'), bg: WHITE }),
  hospital: (s) => simple(s, punchWall(hex('#e8e2d6'), hex('#5a7a90'), { fl: 14, ww: 9, pitch: 12, wh: 8 }), hex('#b0aca4'), { text: 'UCSF', col: hex('#052049'), bg: WHITE, cat: 'health' }),
  hq_dropbin: (s) => simple(s, glassWall(hex('#5a7c9c'), { floor: 13 }), hex('#9aa0a4'), { text: 'DROPBOX', col: hex('#0061ff'), bg: WHITE }),
  hq_lyfted: (s) => simple(s, punchWall(hex('#e4dcc8'), GLASS, { fl: 13, ww: 6, pitch: 9, wh: 8 }), hex('#a09a90'), { text: 'LYFT', col: hex('#ff00bf') }),
  why_combinator: ycOffice,
  pier70: (s) => simple(s, brickWall(hex('#9a5442'), 24), hex('#6a6460'), { text: 'PIER 70', col: hex('#e8e0c8') }),
  hq_openmind: (s) => simple(s, punchWall(hex('#4a4a4e'), hex('#9aa8b0'), { fl: 14, ww: 9, pitch: 11, wh: 9, lit: 0.6 }), hex('#7a7a7c'), { text: 'OPENAI', col: WHITE }),
  hq_notional: (s) => simple(s, brickWall(hex('#8a5444'), 14), hex('#8a8680'), { text: 'NOTION', col: hex('#111111'), bg: WHITE }),
  hq_discordia: (s) => simple(s, punchWall(hex('#d8d6dc'), GLASS, { fl: 14, ww: 8, pitch: 11, wh: 9 }), hex('#9a98a0'), { text: 'DISCORD', col: hex('#5865f2') }),
  the_battery: (s) => simple(s, brickWall(hex('#8a4a3a'), 15), hex('#7a7670'), { text: 'THE BATTERY', col: hex('#e8d8a8'), cat: 'bar' }),
  blue_bottle: (s) => simple(s, plain(hex('#eceae4')), hex('#9a9890'), { text: 'BLUE BOTTLE', col: hex('#2a6fb5'), cat: 'coffee' }),
  asian_art: (s) => simple(s, stoneWall(hex('#d8d2c2'), 18), hex('#9a968e'), { text: 'ASIAN ART MUSEUM', col: hex('#a8302a'), cat: null }),
  cliff_house: (s) => simple(s, punchWall(hex('#c8c8c4'), GLASS, { fl: 18, ww: 10, pitch: 13, wh: 11, lit: 0.6 }), hex('#8a8a86'), { text: 'CLIFF HOUSE', col: hex('#2a3a5a'), bg: WHITE, cat: 'food' }),
  spreckels_temple: (s) => simple(s, stoneWall(hex('#e2dccb'), 30), hex('#b8b2a2')),
  fort_mason: (s) => simple(s, { wall: (u, v) => (v < 14 && u % 18 < 8 ? hex('#3a4450') : u % 3 < 1 ? hex('#c8bfa8') : hex('#d8d0b8')), glow: (u, v) => (v < 14 && u % 18 < 8 ? WARM2 : 0) }, hex('#8a8478'), { text: 'FORT MASON CENTER', col: hex('#2a4a6a'), cat: null }),
  fort_mason_2: (s) => simple(s, { wall: (u) => (u % 3 < 1 ? hex('#c8bfa8') : hex('#d8d0b8')) }, hex('#8a8478')),
  warming_hut: (s) => simple(s, brickWall(hex('#8a6a4a'), 18), hex('#5a4a3a'), { text: 'WARMING HUT', col: WHITE, cat: 'coffee' }),
  beach_chalet: (s) => simple(s, stoneWall(hex('#f0ece0'), 18), hex('#b5553a'), { text: 'BEACH CHALET', col: hex('#2a4a6a'), cat: 'food' }),
  stow_boathouse: (s) => simple(s, plain(hex('#d8cfb8')), hex('#6a5a48'), { text: 'BOATS', col: hex('#2a4a6a'), cat: null }),
  n_the_landing: theLanding,
  philz: (s) => simple(s, plain(hex('#e8e0cc')), hex('#7a7468'), { text: 'PHILZ', col: hex('#3a6a3a'), cat: 'coffee' }),
}

/** Strings of red paper lanterns across Grant Avenue, one every couple of tiles, glowing at night. */
function lanterns(s: Scene): void {
  const L = s.geo.def.line!
  const [ax, ay] = L.a
  const [bx, by] = L.b
  const len = Math.hypot(bx - ax, by - ay)
  const nx = -(by - ay) / len
  const ny = (bx - ax) / len
  const half = 1.9
  for (let d = 0.5; d < len; d += 1.6) {
    const cx = ax + ((bx - ax) * d) / len
    const cy = ay + ((by - ay) * d) / len
    const p0 = s.at(cx - nx * half, cy - ny * half, 40)
    const p1 = s.at(cx + nx * half, cy + ny * half, 40)
    // The wire sags between the two buildings; three or four lanterns hang off it.
    let prev: [number, number] | null = null
    for (let k = 0; k <= 16; k++) {
      const q = k / 16
      const x = p0[0] + (p1[0] - p0[0]) * q
      const y = p0[1] + (p1[1] - p0[1]) * q + Math.sin(q * Math.PI) * 7
      if (prev) s.p.line(Math.round(prev[0]), Math.round(prev[1]), Math.round(x), Math.round(y), hex('#3a2a2a'))
      prev = [x, y]
      if (k % 4 === 2) {
        const X = Math.round(x)
        const Y = Math.round(y) + 2
        s.p.rect(X - 2, Y, 5, 6, hex('#d42a24'))
        s.p.rect(X - 2, Y, 1, 6, hex('#f05a3a'))
        s.p.rect(X - 1, Y - 1, 3, 1, GOLD)
        s.p.rect(X - 1, Y + 6, 3, 1, GOLD)
        s.p.set(X, Y + 7, GOLD)
        s.g.rect(X - 2, Y, 5, 6, hex('#ff8a5a'))
      }
    }
  }
}

// ---------------------------------------------------------------- gardens, alleys, the Wharf, Japantown

const DARK_WOOD = hex('#4a3426')
const SHINGLE = hex('#6a5e52')

/** A thin box between two ground points, `wid` tiles across. */
function segRing(ax: number, ay: number, bx: number, by: number, wid: number): LmRing {
  const L = Math.hypot(bx - ax, by - ay) || 1
  const nx = (-(by - ay) / L) * (wid / 2)
  const ny = ((bx - ax) / L) * (wid / 2)
  return { hole: false, pts: [ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny] }
}

/** A hipped roof from z0 to z1 pixels: the ring shrinking to `top` of its size, each slope lit by which way it faces. */
function hip(s: Scene, ring: LmRing, z0: number, z1: number, col: Color, top = 0.3): void {
  const [cx, cy] = centroid(ring.pts)
  const b = obbOf(ring.pts)
  for (let z = z0; z <= z1; z++) {
    const k = 1 - ((z - z0) / Math.max(1, z1 - z0)) * (1 - top)
    const row = (z - z0) % 3 === 0 ? 0.82 : 1
    s.fill(scaled([ring], k, [cx, cy]), z, (x, y) => {
      const tx = x / TILE + s.geo.x0 - cx
      const ty = y / TILE + s.geo.y0 - cy
      const u = (tx * b.ux + ty * b.uy) / (b.hl * k || 1)
      const v = (-tx * b.uy + ty * b.ux) / (b.hw * k || 1)
      const [nx, ny] = Math.abs(u) * b.hl > Math.abs(v) * b.hw ? [b.ux * Math.sign(u), b.uy * Math.sign(u)] : [-b.uy * Math.sign(v), b.ux * Math.sign(v)]
      return lit(col, (1.02 - 0.16 * nx - 0.1 * ny) * row)
    })
  }
}

/** A red paper lantern hanging at a sprite point, lit at night. */
function lantern(s: Scene, x: number, y: number): void {
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.rect(X, Y - 2, 1, 2, IRON)
  s.p.rect(X - 2, Y, 5, 5, hex('#d42a24'))
  s.p.rect(X - 2, Y, 1, 5, hex('#f05a3a'))
  s.p.rect(X - 1, Y + 5, 3, 1, GOLD)
  s.g.rect(X - 2, Y, 5, 5, hex('#ff8a5a'))
}

/** A green street-name blade with white letters, centred on x. */
function blade(p: Pix, x: number, y: number, text: string): void {
  const w = textWidth(text, 1) + 4
  const x0 = Math.round(x - w / 2)
  p.rect(x0, y, w, 7, hex('#1e6a3a'))
  p.rect(x0, y, w, 1, hex('#5aa070'))
  p.text(text, x0 + 2, y + 1, WHITE)
}

/** A street-name pole with a blade per line (the alleys people come to see), on the sidewalk at the footprint's north edge. */
function streetSign(s: Scene, lines: string[]): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [x, y] = s.at(cx, cy - 0.4)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.ellipse(X + 2, Y, 4, 2, SH)
  s.p.rect(X, Y - 18 - lines.length * 8, 2, 18 + lines.length * 8, hex('#3a4a42'))
  lines.forEach((l, i) => blade(s.p, X + 1, Y - 16 - (lines.length - i) * 8, l))
}

/** A rainbow flag on a pole at a ground point and height (frame waves it). */
function rainbowFlag(s: Scene, tx: number, ty: number, z: number, hpx = 22): void {
  const COLS = ['#e0402a', '#f08a2a', '#f2d23a', '#3a9a4a', '#2a6ac8', '#7a3a9a'].map((c) => hex(c))
  const [x, y] = s.at(tx, ty, z)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.rect(X, Y - hpx, 1, hpx, hex('#d8d8d8'))
  for (let i = 0; i < 12; i++) for (let k = 0; k < 6; k++) s.p.set(X + 1 + i, Y - hpx + 1 + k + Math.round(Math.sin(i / 2 + s.frame) * 0.8), COLS[k]!)
}

// The Japanese Tea Garden: the gate on Hagiwara Tea Garden Drive, the drum bridge and the tea house.

function teaGate(s: Scene): void {
  const box = obbOf(s.geo.parts[0]!.rings[0]!.pts)
  const zp = zpx(4.2)
  for (const a of [-0.8, 0.8])
    for (const b of [-0.4, 0.4]) {
      const [x, y] = boxPt(box, a, b)
      s.prism([rectAt(box, x, y, 0.1, 0.12)], 0, zp, plain(DARK_WOOD), hueShade(DARK_WOOD, 1.2))
    }
  s.prism([boxRing(box, -0.95, 0.95, -0.15, 0.15)], zp - 6, zp, plain(hex('#5a4030')), hex('#6a4a36'))
  // The cypress-bark roof, deep eaves and a dark ridge with its end tiles.
  hip(s, boxRing(box, -1.25, 1.25, -1.1, 1.1), zp, zp + 16, SHINGLE, 0.5)
  const [ax, ay] = s.at(...boxPt(box, -0.62, 0), zp + 16)
  const [bx, by] = s.at(...boxPt(box, 0.62, 0), zp + 16)
  for (let k = 0; k < 3; k++) s.p.line(Math.round(ax), Math.round(ay) - k, Math.round(bx), Math.round(by) - k, k === 2 ? hex('#5a5048') : hex('#2e2620'))
  for (const [x, y] of [[ax, ay], [bx, by]]) s.p.rect(Math.round(x!) - 2, Math.round(y!) - 5, 4, 4, hex('#2e2620'))
}

function drumBridge(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [X, Y] = s.at(cx, cy)
  const R = 17
  const red = hex('#a8442e')
  // Its reflection in the pond makes the full circle it's named for.
  for (let a = 0.05; a < Math.PI - 0.05; a += 0.02) s.p.rect(Math.round(X + Math.cos(a) * R), Math.round(Y + Math.sin(a) * R * 0.9), 2, 2, rgb(90, 40, 30, 120))
  for (let a = Math.PI; a <= 2 * Math.PI; a += 0.012) {
    const x = Math.round(X + Math.cos(a) * R)
    const y = Math.round(Y + Math.sin(a) * R)
    s.p.rect(x, y - 1, 2, 3, red)
    s.p.set(x, y + 2, hueShade(red, 0.6))
  }
  // Railings: posts along the arch and a rail over them.
  for (let a = Math.PI + 0.12; a < 2 * Math.PI - 0.1; a += Math.PI / 9) s.p.rect(Math.round(X + Math.cos(a) * R), Math.round(Y + Math.sin(a) * R) - 6, 1, 5, hueShade(red, 0.8))
  for (let a = Math.PI + 0.1; a < 2 * Math.PI - 0.08; a += 0.015) s.p.set(Math.round(X + Math.cos(a) * R), Math.round(Y + Math.sin(a) * R) - 6, hueShade(red, 1.15))
}

function teaHouse(s: Scene): void {
  const p = s.geo.parts[0]!
  const ring = p.rings[0]!
  const box = obbOf(ring.pts)
  const zw = zpx(3.2)
  s.shadow(p.rings, 4)
  // Shoji screens between dark posts, open to the pond; a deep shingled hip roof; lanterns at the eaves.
  s.walls(p.rings, 0, zw, { wall: (u, v) => (u % 10 < 2 || v < 2 || v > zw - 2 ? DARK_WOOD : u % 10 === 6 || v % 5 === 0 ? hex('#8a7a62') : hex('#f2ead4')), glow: (u, v) => (u % 10 >= 2 && v >= 2 && v <= zw - 2 ? hex('#ffe2a0') : 0) })
  s.roof(p.rings, zw, hex('#8a6a4a'))
  hip(s, scaled([ring], 1.15)[0]!, zw, zw + 9, hex('#6e5e4a'), 0.45)
  for (const a of [-1.1, 1.1]) {
    const [x, y] = s.at(...boxPt(box, a, 1.15), zw)
    lantern(s, x, y)
  }
}

// Twin Peaks, Lands End, Sutro Baths.

function treePoint(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  s.fill(p.rings, 0, (x, y) => ((x * 3 + y * 7) % 23 < 2 ? hex('#a8a090') : hex('#c4bcac')))
  // The stone wall on the city side, people at it, the sign.
  const north = boxPt(box, 0, 1)[1] < boxPt(box, 0, -1)[1] ? 1 : -1
  const wall = boxRing(box, -1.05, 1.05, north > 0 ? 0.8 : -1.05, north > 0 ? 1.05 : -0.8)
  s.prism([wall], 0, 9, { wall: (u, v) => ((u + (Math.floor(v / 3) % 2) * 3) % 6 < 1 || v % 3 < 1 ? hex('#7a7266') : hex('#a49a8a')) }, hex('#b8ae9c'))
  s.crowd([boxRing(box, -0.9, 0.9, -0.5, 0.5)], 7, 41)
  const [sx, sy] = s.at(...boxPt(box, 0, -north * 0.75))
  const text = 'CHRISTMAS TREE POINT'
  const w = textWidth(text, 1) + 6
  const x0 = Math.max(1, Math.min(s.W - w - 1, Math.round(sx - w / 2)))
  for (const px of [x0 + 4, x0 + w - 6]) s.p.rect(px, Math.round(sy) - 9, 2, 9, hex('#5a4030'))
  s.p.rect(x0, Math.round(sy) - 18, w, 10, hex('#5a4030'))
  s.p.rect(x0 + 1, Math.round(sy) - 17, w - 2, 8, hex('#7a5a3a'))
  s.p.text(text, x0 + 3, Math.round(sy) - 15, hex('#f2e6c8'))
}

function labyrinth(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [x, y] = s.at(cx, cy)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.disc(X, Y, 29, hex('#b89c74'))
  // Seven rings of stones on the bare earth, each opening on the other side from the last.
  for (let k = 0; k < 7; k++) {
    const r = 5 + k * 3.5
    const gap = k % 2 ? -Math.PI / 2 : Math.PI / 2
    for (let a = 0; a < Math.PI * 2; a += 1.4 / r) {
      if (Math.abs(Math.atan2(Math.sin(a - gap), Math.cos(a - gap))) < 2.4 / r) continue
      const px = Math.round(X + Math.cos(a) * r)
      const py = Math.round(Y + Math.sin(a) * r)
      s.p.set(px, py, hex('#ece6d8'))
      s.p.set(px, py + 1, hex('#7e7464'))
    }
  }
  s.p.disc(X, Y, 2, hex('#8a8070'))
  s.p.set(X - 1, Y - 1, hex('#ece6d8'))
}

function sutroRuins(s: Scene): void {
  const ring = s.geo.parts[0]!.rings[0]!
  const box = obbOf(ring.pts)
  const conc = hex('#b6b0a2')
  const mat: Mat = { wall: (u, v) => ((u * 7 + v * 3) % 11 < 2 ? hex('#8a8476') : v > 5 ? hueShade(conc, 1.06) : conc) }
  const top = (x: number, y: number) => ((x * 3 + y * 5) % 13 < 2 ? hex('#9a9486') : hex('#cfc9ba'))
  // The old foundations: walls round the pools a little inside the outline, the pool walls across, a spine.
  const inner = scaled([ring], 0.88)[0]!
  const segs: LmRing[] = []
  const n = inner.pts.length / 2
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    if (h01(81, i) < 0.25) continue
    segs.push(segRing(inner.pts[i * 2]!, inner.pts[i * 2 + 1]!, inner.pts[j * 2]!, inner.pts[j * 2 + 1]!, 0.45))
  }
  for (const a of [-0.55, -0.15, 0.25, 0.6]) segs.push(segRing(...boxPt(box, a, -0.75), ...boxPt(box, a, 0.75), 0.35))
  segs.push(segRing(...boxPt(box, -0.8, 0.05), ...boxPt(box, 0.8, 0.05), 0.4))
  segs.sort((a, b) => maxY([a]) - maxY([b]))
  for (const r of segs) s.prism([r], 0, 7, mat, top)
  // The tunnel through the rock at the north end, and a few people walking the walls.
  const north = boxPt(box, -1, 0)[1] < boxPt(box, 1, 0)[1] ? -1 : 1
  const [rx, ry] = s.at(...boxPt(box, north * 1.0, -0.35))
  s.p.ellipse(Math.round(rx), Math.round(ry) - 6, 16, 10, hex('#4a4440'))
  s.p.ellipse(Math.round(rx) - 3, Math.round(ry) - 9, 10, 6, hex('#5e5852'))
  s.p.rect(Math.round(rx) - 4, Math.round(ry) - 8, 8, 8, hex('#141210'))
  s.p.disc(Math.round(rx), Math.round(ry) - 8, 4, hex('#141210'))
  s.crowd([segs[segs.length - 1]!], 4, 83, 7)
}

// Fisherman's Wharf and Pier 39.

function boudin(s: Scene): void {
  const p = s.geo.parts[0]!
  const stucco = hex('#efe6d2')
  const red = hex('#b8282a')
  s.shadow(p.rings, 6)
  const mat: Mat = {
    wall: (u, v, f) => {
      if (v >= 24 && v < 28) return u % 8 < 4 ? red : WHITE
      if (v < 24) {
        // The bakery window: sourdough loaves on the racks, bakers in white behind them.
        if (v < 3 || v > 21 || u % 32 < 2) return hex('#5a3a2a')
        if (v < 13) {
          if (v % 5 === 0) return hex('#8a6a4a')
          const q = u % 8
          return q > 1 && q < 7 && v % 5 > 1 ? (v % 5 === 2 ? hex('#e0a868') : hex('#b87a3e')) : hex('#3a3430')
        }
        return u % 19 > 8 && u % 19 < 12 ? (v > 18 ? hex('#e8c8a8') : WHITE) : hex('#4a5866')
      }
      if (v > f.h - 4) return red
      return u % 14 > 3 && u % 14 < 11 && v % 18 > 4 && v % 18 < 14 ? GLASS : stucco
    },
    glow: (u, v, f) => (v >= 3 && v <= 21 && u % 32 >= 2 ? WARM2 : v > 28 && v <= f.h - 4 && u % 14 > 3 && u % 14 < 11 && v % 18 > 4 && v % 18 < 14 && h01(91, Math.floor(u / 14), Math.floor(v / 18)) < 0.5 ? WARM : 0),
  }
  s.prism(p.rings, 0, zpx(p.h), mat, flat(hex('#a49a8a')), red)
  roofBoard(s, 'BOUDIN BAKERY', red, hex('#f4ecd8'), 'bakery', 0, 6)
  doorMark(s, hex('#5a2a1a'), red)
}

function kDock(s: Scene): void {
  const box = obbOf(s.geo.parts[0]!.rings[0]!.pts)
  const wood = hex('#8e7e66')
  // The rafts in rows off Pier 39's west side, sea lions hauled out on every one.
  const rafts: [number, number, number, number][] = []
  for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) rafts.push([-0.95 + i * 0.32, -0.95 + i * 0.32 + 0.26, -0.85 + j * 0.6, -0.85 + j * 0.6 + 0.45])
  rafts.sort((a, b) => boxPt(box, (a[0] + a[1]) / 2, (a[2] + a[3]) / 2)[1] - boxPt(box, (b[0] + b[1]) / 2, (b[2] + b[3]) / 2)[1])
  rafts.forEach(([s0, s1, t0, t1], k) => {
    const r = boxRing(box, s0, s1, t0, t1)
    s.walls([r], 0, 3, plain(hex('#3e3630')))
    s.roof([r], 3, (x, y) => ((x + y) % 5 < 1 ? hueShade(wood, 0.8) : wood), hueShade(wood, 0.65))
    for (let i = 0; i < 5; i++) {
      const [tx, ty] = boxPt(box, s0 + (s1 - s0) * (0.15 + h01(71, k, i) * 0.7), t0 + (t1 - t0) * (0.15 + h01(72, k, i) * 0.7))
      const [x, y] = s.at(tx, ty, 3)
      sealion(s.p, Math.round(x), Math.round(y), hash(74, k, i))
    }
  })
}

/** A sea lion lying on a raft, now and then with its head up barking. */
function sealion(p: Pix, x: number, y: number, h: number): void {
  const body = [hex('#5a4030'), hex('#6e5038'), hex('#4a3428'), hex('#7a5a40')][h % 4]!
  const dir = h & 8 ? 1 : -1
  p.ellipse(x + 1, y + 1, 5, 2, rgb(0, 0, 0, 50))
  p.ellipse(x, y - 1, 5, 2, body)
  p.set(x - 2 * dir, y - 2, hueShade(body, 1.25))
  if (h % 5 === 0) {
    p.rect(x + 3 * dir, y - 6, 2, 5, body)
    p.set(x + 3 * dir + (dir > 0 ? 2 : -1), y - 6, hex('#2a1a14'))
  } else p.rect(x + (dir > 0 ? 4 : -6), y - 3, 3, 2, body)
}

// Japantown.

function peacePagoda(s: Scene): void {
  const p = s.geo.parts[0]!
  const [cx, cy] = centroid(p.rings[0]!.pts)
  const pb = obbOf(p.rings[0]!.pts)
  const R0 = Math.max(pb.hl, pb.hw)
  const conc = hex('#dcd8ce')
  const eave = hex('#4e5458')
  s.shadow(p.rings, 6)
  s.prism([circle(cx, cy, R0 * 1.05, 8)], 0, 6, plain(hex('#b8b2a6')), hex('#c8c2b6'))
  // Five tiers of concrete under dark eaves, each a little smaller, and the bronze finial with its nine rings.
  let z = 6
  for (let i = 0; i < 5; i++) {
    const r = R0 * (0.95 - i * 0.12)
    s.prism([circle(cx, cy, r * 0.6, 8)], z, z + 11, { wall: (u, v) => (u % 8 < 1 ? hueShade(conc, 0.8) : v > 8 ? hueShade(conc, 0.9) : conc) }, conc)
    s.taper([circle(cx, cy, r * 1.15, 8)], z + 11, z + 17, (t) => 1 - t * 0.45, plain(eave), hueShade(eave, 1.25), 1)
    z += 17
  }
  const [x, y] = s.at(cx, cy, z)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.rect(X, Y - 30, 2, 30, hex('#7a5a32'))
  for (let k = 4; k < 26; k += 3) s.p.rect(X - 2, Y - k, 6, 1, hex('#b8904a'))
  s.p.disc(X + 1, Y - 32, 2, GOLD)
}

function japanCenter(s: Scene): void {
  simple(s, punchWall(hex('#cdc4b2'), GLASS, { fl: 14, ww: 6, pitch: 9, wh: 6 }), hex('#8e8a84'), { text: 'JAPAN CENTER', col: hex('#c8202a'), bg: WHITE, cat: 'shop' })
  // The red lanterns along the mall's front.
  const [mx, my] = frontOf(s, 0)
  for (let k = -3; k <= 3; k++) {
    const [x, y] = s.at(mx + k * 1.2, my, 26)
    lantern(s, x, y)
  }
}

// Chinatown and North Beach.

function tinHow(s: Scene): void {
  const p = s.geo.parts[0]!
  const wall = hex('#e8d8b0')
  const z = zpx(p.h)
  s.shadow(p.rings, 5)
  // Three floors of flats, then the temple on top: a red balcony, gold trim and a green tile cornice.
  const mat: Mat = {
    wall: (u, v, f) => {
      if (v > f.h - 16) {
        if (v > f.h - 3) return hex('#2e7a52')
        if (v > f.h - 5) return GOLD
        if (v < f.h - 13) return GOLD
        return u % 6 < 1 ? GOLD : hex('#b8202a')
      }
      return u % 9 > 2 && u % 9 < 7 && v % 14 > 4 && v % 14 < 11 ? GLASS : wall
    },
    glow: (u, v, f) => (v > f.h - 13 && v < f.h - 5 && u % 6 >= 1 ? hex('#ff9a5a') : 0),
  }
  s.prism(p.rings, 0, z, mat, flat(hex('#9a948a')), hex('#2e7a52'))
  const [mx, my] = frontOf(s)
  for (let k = -0.8; k <= 0.81; k += 0.4) {
    const [x, y] = s.at(mx + k, my, z - 16)
    lantern(s, x, y)
  }
  roofBoard(s, 'TIN HOW TEMPLE', GOLD, hex('#8a1a1a'), null, 0, 4)
}

function cityLights(s: Scene): void {
  const p = s.geo.parts[0]!
  const white = hex('#ece6d6')
  const SPINES = ['#b8303a', '#2a5a9a', '#e6c26a', '#2f6a4a', '#7a4a8a', '#d87a3a', '#f2f0ea'].map((c) => hex(c))
  s.shadow(p.rings, 5)
  // Books floor to ceiling behind the shop windows, the black sign band, and the alley side's mural above.
  const mat: Mat = {
    wall: (u, v, f) => {
      if (v < 20) {
        if (v < 2 || v > 18 || u % 26 < 2) return hex('#2a2a2e')
        if (v % 6 === 1) return hex('#5a3a2a')
        return SPINES[(u * 7 + Math.floor(v / 6) * 3) % SPINES.length]!
      }
      if (v < 28) return hex('#16161a')
      const mv = v - 28
      const mh = f.h - 28
      if (mv > mh - 3) return white
      if (Math.hypot(u - f.len * 0.72, mv - mh * 0.62) < 5) return hex('#f8d040')
      if (mv < 5 + Math.sin(u / 6) * 2.5) return hex('#3a8a4a')
      if (Math.abs(u - f.len * 0.3) < 4 && mv > 6 && mv < mh - 6) return mv > mh - 12 ? hex('#e8c4a0') : hex('#c8302a')
      return mix(hex('#4a7ac8'), hex('#f0b860'), Math.max(0, Math.min(1, mv / mh)))
    },
    glow: (u, v) => (v >= 2 && v <= 18 && u % 26 >= 2 ? hex('#ffd890') : 0),
  }
  s.prism(p.rings, 0, zpx(p.h), mat, flat(hex('#8e8a80')), hex('#2a2a2e'))
  frontSign(s, 'CITY LIGHTS BOOKS', WHITE, 0, zpx(p.h) - 27, 1)
  roofBoard(s, 'CITY LIGHTS', WHITE, hex('#16161a'), 'books', 0, 4)
  doorMark(s, hex('#2a2a2e'), hex('#16161a'))
}

function vesuvio(s: Scene): void {
  const p = s.geo.parts[0]!
  const PANELS = ['#c8302a', '#e6b83a', '#2a6a4a', '#2a4a8a', '#d86a2a'].map((c) => hex(c))
  const green = hex('#2a5a3a')
  s.shadow(p.rings, 4)
  // Stained glass in the bar's arched windows, the yellow name band, painted panels up top.
  const mat: Mat = {
    wall: (u, v, f) => {
      if (v < 18) {
        const w = u % 14
        if (v < 2 || w < 2) return green
        if (v > 12 && Math.hypot(w - 8, v - 12) > 5.5) return green
        return PANELS[(Math.floor(u / 3) + Math.floor(v / 3)) % PANELS.length]!
      }
      if (v < 26) return v < 19 || v > 24 ? green : hex('#e6b83a')
      if (v > f.h - 3) return green
      return u % 12 > 3 && u % 12 < 9 && v % 14 > 3 && v % 14 < 11 ? GLASS : PANELS[(Math.floor(u / 6) + 1) % PANELS.length]!
    },
    glow: (u, v) => (v >= 2 && v < 18 && u % 14 >= 2 ? hex('#ffb070') : 0),
  }
  s.prism(p.rings, 0, zpx(p.h), mat, flat(hex('#8a8478')), green)
  frontSign(s, 'VESUVIO', hex('#b8202a'), 0, zpx(p.h) - 25, 1)
  roofBoard(s, 'VESUVIO', hex('#f2d060'), hex('#2a1a1a'), 'bar', 0, 4)
}

// The Castro and the Red River.

function twinPeaksTavern(s: Scene): void {
  const p = s.geo.parts[0]!
  const cream = hex('#ece4cc')
  const green = hex('#2e5a3e')
  s.shadow(p.rings, 4)
  // The big clear windows (the first gay bar you could see into), cream walls and green trim.
  const mat: Mat = {
    wall: (u, v, f) => {
      if (v < 18) return v < 2 || v > 16 || u % 16 < 2 ? green : hex('#5a7488')
      if (v > f.h - 3) return green
      return u % 10 > 2 && u % 10 < 8 && v % 16 > 4 && v % 16 < 13 ? GLASS : cream
    },
    glow: (u, v) => (v >= 2 && v <= 16 && u % 16 >= 2 ? WARM : 0),
  }
  s.prism(p.rings, 0, zpx(p.h), mat, flat(hex('#8e887c')), green)
  roofBoard(s, 'TWIN PEAKS', hex('#ff6a8a'), hex('#1a1a22'), 'bar', 0, 4)
  const box = obbOf(p.rings[0]!.pts)
  const [fx, fy] = boxPt(box, -0.9, 0.9)
  rainbowFlag(s, fx, fy, zpx(p.h))
  doorMark(s, green, green)
}

function haightAshbury(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [x, y] = s.at(cx, cy - 0.4)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.ellipse(X + 2, Y, 5, 2, SH)
  s.p.rect(X, Y - 46, 2, 46, hex('#2a4a3a'))
  blade(s.p, X + 1, Y - 40, 'HAIGHT')
  blade(s.p, X + 1, Y - 31, 'ASHBURY')
  // The corner clock, stopped at 4:20.
  s.p.disc(X + 1, Y - 52, 6, hex('#2a2a2e'))
  s.p.disc(X + 1, Y - 52, 5, hex('#f4f2ec'))
  s.p.line(X + 1, Y - 52, X + 4, Y - 50, IRON)
  s.p.line(X + 1, Y - 52, X + 5, Y - 49, IRON)
  s.g.disc(X + 1, Y - 52, 4, hex('#fff4d0'))
}

/** Clarion Alley's murals, panel after panel on the walls along its north side, each its own artist's. */
function clarionMurals(s: Scene): void {
  const [ax, ay] = CLARION.a
  const [bx, by] = CLARION.b
  const len = Math.hypot(bx - ax, by - ay)
  const PAL = ['#e0402a', '#f08a2a', '#f2d23a', '#3a9a4a', '#2a6ac8', '#7a3a9a', '#f4f2ec', '#1e1e24', '#e87aa8', '#2ab0b0'].map((c) => hex(c))
  const H = 28
  for (let k = 0, d = 2.2; d < len - 1.2; k++, d += 1.45) {
    const t0 = d / len
    const t1 = (d + 1.3) / len
    // The wall's foot: the centre line moved north to the faces of the buildings.
    const [x0, y0] = s.at(ax + (bx - ax) * t0, ay + (by - ay) * t0 - 0.85)
    const [x1, y1] = s.at(ax + (bx - ax) * t1, ay + (by - ay) * t1 - 0.85)
    const kind = hash(17, k) % 6
    const c1 = PAL[hash(18, k) % PAL.length]!
    const c2 = PAL[hash(19, k) % PAL.length]!
    const W = Math.round(x1 - x0)
    for (let u = 0; u < W; u++) {
      const yb = Math.round(y0 + ((y1 - y0) * u) / W) - 1
      for (let v = 0; v < H; v++) {
        let c: Color
        if (kind === 0) c = v > 18 && Math.hypot(u - W * 0.6, v - 20) > 6 ? mix(hex('#f08a2a'), hex('#7a3a9a'), (v - 18) / 10) : v <= 18 && (u * 7) % 11 < 6 && v < 6 + ((u * 13) % 9) ? hex('#1e1e24') : v <= 18 ? hex('#c8506a') : hex('#f8d040')
        else if (kind === 1) c = Math.hypot(u - W * 0.45, v - 14) < 9 ? (Math.hypot(u - W * 0.52, v - 17) < 1.5 ? hex('#1e1e24') : hex('#d8a07a')) : v > 20 && u < W * 0.6 ? hex('#2a1a14') : c1
        else if (kind === 2) c = (u * 5 + v * 3) % 9 < 2 ? PAL[(u + v) % 6]! : hex('#3a8a4a')
        else if (kind === 3) c = PAL[Math.floor(Math.hypot(u - W / 2, v + 4) / 4) % 6]!
        else if (kind === 4) c = Math.floor((u + v) / 4) % 2 ? c1 : c2
        else c = Math.abs(v - 12 - Math.sin(u / 5) * 4) < 4 ? WHITE : v > 12 ? hex('#2a5a9a') : hex('#6aa8d8')
        s.p.set(Math.round(x0) + u, yb - v, u === 0 || u === W - 1 || v === H - 1 ? hueShade(c, 0.7) : c)
      }
    }
  }
}

// The Butler Trail and Congress Avenue.

function palaceHotel(s: Scene): void {
  const p = s.geo.parts[0]!
  const c = hex('#e6dcc4')
  const z = zpx(p.h)
  const box = obbOf(p.rings[0]!.pts)
  s.shadow(p.rings, 9)
  s.walls(p.rings, 0, z, stoneWall(c, 15))
  s.roof(p.rings, z, flat(hex('#9a968c')), hueShade(c, 0.75))
  // The Garden Court's glass roof in the middle, lit from below at night.
  const court = boxRing(box, -0.42, 0.42, -0.36, 0.36)
  s.walls([court], z, z + 4, plain(hex('#8a9098')))
  s.fill([court], z + 4, (x, y) => (x % 6 < 1 || y % 6 < 1 ? hex('#7a8088') : (x + y) % 11 < 2 ? hex('#d8e8f0') : hex('#a8c0d0')))
  s.fill([court], z + 4, (x, y) => (x % 6 < 1 || y % 6 < 1 ? 0 : hex('#ffe0a0')), s.g)
  // The red letters over the Congress Avenue corner (the block's north corner).
  let best: [number, number] = [box.cx, box.cy]
  for (const [a, b] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) {
    const q = boxPt(box, a, b)
    if (q[1] < best[1]) best = q
  }
  const [lx, ly] = s.at(best[0], best[1], z)
  const red = hex('#d02a2a')
  for (const [i, word] of ['PALACE', 'HOTEL'].entries()) {
    const w = textWidth(word, 2)
    const x0 = Math.max(1, Math.min(s.W - w - 1, Math.round(lx - w / 2)))
    const y0 = Math.round(ly) - 30 + i * 13
    s.p.rect(x0 - 1, y0 + 10, w + 2, 1, IRON)
    s.p.text(word, x0, y0, red, 2)
    s.g.text(word, x0, y0, hex('#ff6a5a'), 2)
  }
  for (const dx of [-14, 14]) s.p.rect(Math.round(lx) + dx, Math.round(ly) - 6, 1, 6, IRON)
  doorMark(s, hex('#3a2a1a'), hex('#7a1a1a'))
}

function vaillancourt(s: Scene): void {
  const box = obbOf(s.geo.parts[0]!.rings[0]!.pts)
  const conc = hex('#b9b2a4')
  // The pool and its rim, then the tangle of square concrete tubes, water pouring off their ends.
  s.prism([boxRing(box, -1, 1, -1, 1)], 0, 4, plain(hueShade(conc, 0.85)), conc)
  s.fill([boxRing(box, -0.9, 0.9, -0.85, 0.85)], 4, (x, y) => ((x + y * 3) % 17 < 2 ? hex('#9ac4d8') : hex('#4a7a9a')))
  const mat: Mat = { wall: (u, v) => ((u * 3 + v) % 13 < 1 ? hex('#8a8478') : v % 9 < 1 ? hueShade(conc, 0.88) : conc) }
  const tubes: { r: LmRing; z0: number; z1: number }[] = [
    { r: rectAt(box, ...boxPt(box, 0.35, -0.15), 0.3, 0.3), z0: 4, z1: 64 },
    { r: rectAt(box, ...boxPt(box, 0.68, 0.25), 0.24, 0.24), z0: 4, z1: 50 },
    { r: rectAt(box, ...boxPt(box, 0.0, 0.32), 0.26, 0.26), z0: 4, z1: 42 },
    { r: rectAt(box, ...boxPt(box, 0.22, 0.55), 0.22, 0.22), z0: 4, z1: 30 },
    { r: rectAt(box, ...boxPt(box, -0.3, -0.3), 0.24, 0.24), z0: 26, z1: 58 },
    { r: segRing(...boxPt(box, -0.8, -0.15), ...boxPt(box, 0.5, -0.15), 0.45), z0: 34, z1: 46 },
    { r: segRing(...boxPt(box, -0.15, 0.32), ...boxPt(box, 0.88, 0.32), 0.4), z0: 22, z1: 33 },
    { r: segRing(...boxPt(box, -0.5, -0.6), ...boxPt(box, 0.62, 0.02), 0.42), z0: 50, z1: 61 },
    { r: segRing(...boxPt(box, 0.35, -0.75), ...boxPt(box, 0.35, 0.45), 0.4), z0: 40, z1: 51 },
  ]
  tubes.sort((a, b) => maxY([a.r]) - maxY([b.r]) || a.z0 - b.z0)
  for (const t of tubes) s.prism([t.r], t.z0, t.z1, mat, hueShade(conc, 1.08))
  // Water pouring from the open ends of the tubes into the pool.
  for (const [a, b, z] of [[-0.8, -0.15, 36], [0.88, 0.32, 24], [-0.5, -0.6, 52], [0.35, 0.45, 42]] as const) {
    const [x, y] = s.at(...boxPt(box, a, b), z)
    const X = Math.round(x)
    const Y = Math.round(y)
    for (let k = 0; k < z - 4; k++) {
      s.p.rect(X - 1 + (k % 5 === 0 ? 1 : 0), Y + k, 3, 1, k % 6 < 2 ? hex('#f2fafe') : hex('#a8d0e4'))
      if (k % 3 === 0) s.g.set(X, Y + k, hex('#cfe8ff'))
    }
    s.p.ellipse(X, Y + z - 4, 5, 2, hex('#e8f4fa'))
  }
}

// ---------------------------------------------------------------- founder Austin, round three

/** The Internet Archive: the old church's six columns and pediment, turned to the street the way you'd photograph it. */
function internetArchive(s: Scene): void {
  const p = s.geo.parts[0]!
  const stone = hex('#ece6d6')
  const z = zpx(p.h)
  s.shadow(p.rings, 6)
  s.prism(p.rings, 0, z, stoneWall(stone, 16), flat(hex('#8e9a90')), hueShade(stone, 0.75))
  // A shallow dome over the Great Room.
  const [cx, cy] = centroid(p.rings[0]!.pts)
  s.dome(cx, cy - 0.3, 1.3, z, 14, hex('#b8c0b4'), 12)
  // The portico on the front: steps, six fluted columns, the entablature with its name, the pediment.
  const xs = p.rings[0]!.pts.filter((_, i) => i % 2 === 0)
  const ys = p.rings[0]!.pts.filter((_, i) => i % 2 === 1)
  const x0 = s.X(Math.min(...xs) + 0.5)
  const x1 = s.X(Math.max(...xs) - 0.4)
  const yb = Math.round(s.Y(Math.max(...ys) + 0.45))
  const colH = Math.round(zpx(11))
  for (let k = 0; k < 4; k += 2) s.p.rect(Math.round(x0) - 6 + k, yb - 2 + k, Math.round(x1 - x0) + 12 - k * 2, 2, k ? hex('#cfc8b8') : hex('#dcd6c8'))
  s.p.rect(Math.round(x0) - 4, yb - colH - 2, Math.round(x1 - x0) + 8, colH, hex('#4a4a50'))
  for (let i = 0; i < 6; i++) {
    const cxp = Math.round(x0 + ((x1 - x0) * i) / 5)
    s.p.rect(cxp - 3, yb - colH, 7, colH, WHITE)
    s.p.rect(cxp - 2, yb - colH, 1, colH, hex('#d8d2c4'))
    s.p.rect(cxp + 2, yb - colH, 1, colH, hex('#c8c2b4'))
    s.p.rect(cxp - 4, yb - colH - 1, 9, 3, hex('#f8f4ea'))
    s.p.rect(cxp - 4, yb - 3, 9, 3, hex('#e0dace'))
  }
  const ex0 = Math.round(x0) - 7
  const ew = Math.round(x1 - x0) + 14
  const ey = yb - colH - 10
  s.p.rect(ex0, ey, ew, 9, stone)
  s.p.rect(ex0, ey + 8, ew, 1, hueShade(stone, 0.7))
  const name = 'INTERNET ARCHIVE'
  s.p.text(name, Math.round(ex0 + (ew - textWidth(name, 1)) / 2), ey + 2, hex('#4a4640'))
  const ph = 15
  s.p.poly([ex0, ey, ex0 + ew, ey, ex0 + ew / 2, ey - ph], hex('#f2ece0'))
  s.p.line(ex0, ey, Math.round(ex0 + ew / 2), ey - ph, hueShade(stone, 0.7))
  s.p.line(ex0 + ew, ey, Math.round(ex0 + ew / 2), ey - ph, hueShade(stone, 0.7))
  // Lit from inside at night, between the columns.
  s.g.rect(Math.round(x0), yb - colH + 6, Math.round(x1 - x0), colH - 12, rgb(255, 214, 140, 120))
  doorMark(s, hex('#3a3430'), stone)
}

/** Yoda on his fountain at the Letterman Digital Arts Center. */
function yodaFountain(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [x, y] = s.at(cx, cy)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.ellipse(X + 2, Y + 3, 22, 9, SH)
  s.p.ellipse(X, Y, 22, 10, hex('#9a958a'))
  s.p.ellipse(X, Y - 2, 21, 9, hex('#c8c2b4'))
  s.p.ellipse(X, Y - 2, 18, 7, hex('#4a7a9a'))
  s.p.ellipse(X - 5, Y - 3, 7, 2, hex('#8ab8d0'))
  // The pedestal and the master on it: green, big ears, a robe and his stick.
  s.p.rect(X - 4, Y - 14, 9, 12, hex('#8a8478'))
  s.p.rect(X - 4, Y - 14, 9, 2, hex('#a8a296'))
  s.p.rect(X - 3, Y - 22, 7, 8, hex('#6a5038'))
  s.p.rect(X - 3, Y - 22, 2, 8, hex('#7e6046'))
  s.p.disc(X, Y - 25, 3, hex('#5f8a4a'))
  s.p.poly([X - 3, Y - 26, X - 9, Y - 28, X - 3, Y - 24], hex('#5f8a4a'))
  s.p.poly([X + 3, Y - 26, X + 9, Y - 28, X + 3, Y - 24], hex('#5f8a4a'))
  s.p.set(X - 1, Y - 26, hex('#1a1a1a'))
  s.p.set(X + 1, Y - 26, hex('#1a1a1a'))
  s.p.rect(X + 5, Y - 24, 1, 10, hex('#4a3a2a'))
  for (const dx of [-12, 12]) s.p.rect(X + dx, Y - 6, 1, 4, hex('#d8eef8'))
}

/** The Fountain of the Tortoises: a round granite basin, a pedestal, four bronze youths and their turtles, the upper bowl. */
function tortoiseFountain(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [x, y] = s.at(cx, cy)
  const X = Math.round(x)
  const Y = Math.round(y)
  const bronze = hex('#5a6a4a')
  s.p.ellipse(X + 2, Y + 3, 24, 10, SH)
  s.p.ellipse(X, Y, 24, 10, hex('#8f8a80'))
  s.p.ellipse(X, Y - 2, 23, 9, hex('#c8c2b4'))
  s.p.ellipse(X, Y - 2, 20, 7, hex('#4a7a9a'))
  s.p.ellipse(X - 6, Y - 3, 8, 2, hex('#8ab8d0'))
  s.p.rect(X - 4, Y - 16, 9, 14, hex('#9a948a'))
  s.p.rect(X - 4, Y - 16, 2, 14, hex('#b8b2a6'))
  for (const [dx, dy] of [[-10, -3], [9, -3], [-6, 1], [5, 1]] as const) {
    s.p.rect(X + dx, Y + dy - 12, 3, 10, bronze)
    s.p.rect(X + dx, Y + dy - 12, 1, 10, hex('#7a8a66'))
    s.p.disc(X + dx + 1, Y + dy - 14, 1.6, bronze)
    s.p.line(X + dx + 1, Y + dy - 12, X + dx + (dx < 0 ? 4 : -2), Y + dy - 18, bronze)
    s.p.ellipse(X + dx + (dx < 0 ? 4 : -2), Y + dy - 19, 2.5, 1.2, hex('#3a4a32'))
  }
  s.p.ellipse(X, Y - 18, 9, 3, hex('#8f8a80'))
  s.p.ellipse(X, Y - 19, 8, 2.5, hex('#c8c2b4'))
  s.p.ellipse(X, Y - 19, 6, 1.5, hex('#4a7a9a'))
  s.p.rect(X, Y - 26, 1, 7, hex('#d8eef8'))
  for (const dx of [-14, 14]) s.p.rect(X + dx, Y - 6, 1, 4, hex('#d8eef8'))
}

/** The cable car turntable at Powell and Market: a wooden turntable, a car on it, and the line. */
function powellTurntable(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  const [x, y] = s.at(cx, cy)
  const X = Math.round(x)
  const Y = Math.round(y)
  const R = 36
  s.p.disc(X, Y, R + 2, hex('#5a5e64'))
  s.p.disc(X, Y, R, hex('#8a6a48'))
  for (let a = 0; a < 24; a++) {
    const ang = (a / 24) * Math.PI * 2
    s.p.line(X, Y, X + Math.round(Math.cos(ang) * R), Y + Math.round(Math.sin(ang) * R), hex('#6e5238'))
  }
  for (const dx of [-5, 5]) s.p.rect(X + dx, Y - R, 1, R * 2, hex('#a8acb2'))
  // The car across it: maroon and cream, its running boards, "POWELL & MARKET" on the roof board.
  const L = 58
  s.p.rect(X - L / 2 + 2, Y - 2, L, 4, SH)
  s.p.rect(X - L / 2, Y - 22, L, 18, hex('#7a1e2a'))
  s.p.rect(X - L / 2, Y - 22, L, 3, hex('#f2e6c8'))
  s.p.rect(X - L / 2, Y - 8, L, 4, hex('#3a2a22'))
  for (let k = 0; k < 7; k++) s.p.rect(X - L / 2 + 4 + k * 8, Y - 18, 5, 6, k % 2 ? hex('#3a4a5a') : hex('#c8d8e0'))
  s.p.rect(X - 20, Y - 28, 40, 6, hex('#f2e6c8'))
  s.p.text('POWELL', X - 12, Y - 27, hex('#7a1e2a'))
  s.g.rect(X - L / 2 + 4, Y - 18, L - 8, 6, WARM2)
  s.crowd([boxRing(obbOf(s.geo.parts[0]!.rings[0]!.pts), 0.7, 1, -1, 1)], 7, 61)
}

/** Auditorium Shores's gondola: a glass cabin on its rails up the side, at 425 Mission. */
function gondola(s: Scene): void {
  const p = s.geo.parts[0]!
  const [cx, cy] = centroid(p.rings[0]!.pts)
  const z = zpx(p.h)
  s.shadow(p.rings, 3)
  s.prism([rectAt(obbOf(p.rings[0]!.pts), cx, cy, 0.9, 0.6)], 0, 12, { wall: (u, v) => (u % 10 < 1 || v < 2 ? hex('#3a3e44') : GLASS) }, hex('#5a6068'))
  const [x, y] = s.at(cx, cy - 0.3)
  const X = Math.round(x)
  const Y = Math.round(y)
  for (const dx of [-8, 8]) s.p.rect(X + dx, Y - z - 10, 2, z + 4, hex('#8a9098'))
  s.p.rect(X - 8, Y - z - 12, 18, 3, hex('#5a6068'))
  // The cabin, partway up.
  s.p.rect(X - 6, Y - 34, 14, 12, hex('#e8ecef'))
  s.p.rect(X - 5, Y - 32, 12, 7, GLASS_SKY)
  s.p.rect(X - 6, Y - 22, 14, 2, hex('#c8202a'))
  s.g.rect(X - 5, Y - 32, 12, 7, WARM2)
  s.text('PARK', cx, cy + 0.1, 30, hex('#2e6a3a'))
  doorMark(s, hex('#3a3e44'), hex('#2e6a3a'))
}

/** The Martin Luther King Jr. Memorial in Yerba Buena Gardens: water over a granite wall into a pool. */
function mlkFountain(s: Scene): void {
  const p = s.geo.parts[0]!
  const box = obbOf(p.rings[0]!.pts)
  const north = boxPt(box, 0, 1)[1] < boxPt(box, 0, -1)[1] ? 1 : -1
  const wall = boxRing(box, -1, 1, north > 0 ? 0.2 : -1, north > 0 ? 1 : -0.2)
  const pool = boxRing(box, -0.95, 0.95, north > 0 ? -1 : 0.2, north > 0 ? 0.2 : 1)
  s.fill([pool], 0, (x, y) => ((x * 3 + y * 5) % 17 < 2 ? hex('#9ac4d8') : hex('#3e6e8e')))
  const granite = hex('#5a5652')
  s.prism([wall], 0, zpx(p.h), { wall: (u, v, f) => (v > f.h - 3 ? hueShade(granite, 1.2) : (u * 5 + v * 3) % 7 < 2 ? hex('#f0f8fc') : u % 3 ? hex('#b8d8e8') : hex('#d8ecf4')) }, hueShade(granite, 1.1))
  s.text('MLK', ...boxPt(box, 0, north > 0 ? 0.6 : -0.6), zpx(p.h) + 2, hex('#e8e0c8'))
}

/** The rope swing hung from the tree below Bernal Heights' summit. */
function bernalSwing(s: Scene): void {
  const [cx, cy] = centroid(s.geo.parts[0]!.rings[0]!.pts)
  s.tree(cx - 0.4, cy - 0.2, 16)
  const [x, y] = s.at(cx + 0.3, cy + 0.3)
  const X = Math.round(x)
  const Y = Math.round(y)
  s.p.line(X - 3, Y - 30, X - 3, Y - 8, hex('#c8b890'))
  s.p.line(X + 3, Y - 30, X + 3, Y - 8, hex('#c8b890'))
  s.p.rect(X - 5, Y - 8, 11, 2, hex('#6a4a2e'))
  s.p.ellipse(X + 1, Y - 2, 6, 2, SH)
}

// ---------------------------------------------------------------- every landmark

const ART: Record<string, (s: Scene) => void> = {
  arena: chase,
  sellforce_tower: salesforce,
  transit_center: transitCenter,
  transamerica,
  ferry_building: ferryBuilding,
  city_hall: cityHall,
  coit_tower: coit,
  ballpark,
  caltrain: caltrainStation,
  emb_center_1: embCenter,
  emb_center_2: embCenter,
  emb_center_3: embCenter,
  emb_center_4: embCenter,
  hyatt_regency: hyatt,
  exploratorium,
  pier39,
  ghirardolce: ghirardelli,
  wharf_sign: wharfSign,
  hallidie,
  macys,
  chinatown_gate: dragonGate,
  grace,
  fairmont,
  mission_dolores: missionDolores,
  castro_theatre: castro,
  painted_ladies: paintedLadies,
  sfmoma,
  de_young: deYoung,
  cal_academy: calAcademy,
  conservatory,
  tea_pagoda: pagoda,
  windmill,
  murphy_windmill: windmill,
  legion,
  sutro_tower: sutroTower,
  fort_point: fortPoint,
  palace,
  alcatraz,
  alcatraz_tower: alcatraz,
  alcatraz_dock: alcatraz,
  tea_gate: teaGate,
  tea_bridge: drumBridge,
  tea_house: teaHouse,
  xmas_tree_point: treePoint,
  labyrinth,
  sutro_ruins: sutroRuins,
  boudin,
  k_dock: kDock,
  peace_pagoda: peacePagoda,
  japan_center: japanCenter,
  tin_how_temple: tinHow,
  city_lights: cityLights,
  vesuvio,
  twin_peaks_tavern: twinPeaksTavern,
  haight_ashbury: haightAshbury,
  sign_clarion: (s) => streetSign(s, ['CLARION ALLEY']),
  ...Object.fromEntries(['lincoln', 'judah', 'noriega', 'taraval', 'sloat'].map((k) => [`sunset_dunes_${k}`, (s: Scene) => streetSign(s, ['SUNSET DUNES'])])),
  clarion_murals: clarionMurals,
  sign_balmy: (s) => streetSign(s, ['BALMY ALLEY']),
  sign_kerouac: (s) => streetSign(s, ['JACK KEROUAC ALLEY']),
  palace_hotel: palaceHotel,
  vaillancourt,
  internet_archive: internetArchive,
  yoda_fountain: yodaFountain,
  tortoise_fountain: tortoiseFountain,
  powell_turntable: powellTurntable,
  salesforce_gondola: gondola,
  mlk_fountain: mlkFountain,
  bernal_swing: bernalSwing,
}

function artOf(geo: LmGeom): (s: Scene) => void {
  const d = geo.def
  if (d.line) return d.line.kind === 'lanterns' ? lanterns : bridgeSpan
  const base = d.kind === 'annex' ? d.id.replace(/_\d+$/, '') : d.id
  const own = ART[d.id] ?? ART[base] ?? OFFICES[d.id] ?? OFFICES[base]
  if (own) return own
  const look = LOOKS[d.kind === 'office' ? 'office' : d.kind === 'museum' || d.kind === 'cathedral' || d.kind === 'city_hall' ? 'stone' : 'concrete']!()
  return (s) => generic(s, look)
}

/** Pixels a landmark's sprite rises above its footprint's rectangle. */
function headroom(geo: LmGeom): number {
  if (geo.def.line && geo.def.line.kind !== 'lanterns') return Math.ceil(spanTop(geo))
  const h = Math.max(4, ...geo.def.parts.map((p) => p.h))
  return Math.ceil(zpx(h + (geo.def.above ?? 0)) + 16)
}

function fromGeom(geo: LmGeom): Landmark {
  const top = headroom(geo)
  const size: [number, number] = [geo.w * TILE, geo.d * TILE + top]
  const art = artOf(geo)
  const draw = (p: Pix, g: Pix, frame: number) => art(new Scene(p, g, geo, top, frame))
  return {
    id: geo.def.id,
    name: geo.def.name,
    foot: [geo.w, geo.d],
    size,
    door: geo.door ? geo.door.x - geo.x0 : null,
    solid: geo.def.solid !== false,
    frames: geo.def.id === 'windmill' || geo.def.id === 'murphy_windmill' ? 4 : undefined,
    paint: (p, f) => draw(p, SINK, f),
    glow: (g, f) => draw(new Pix(size[0], size[1]), g, f),
  }
}

const SINK = new Pix(1, 1)

// ---------------------------------------------------------------- the Peninsula's (hand-drawn, front-on)

type Draw = (p: Pix, g: Pix, frame: number) => void

function lm(id: string, name: string, foot: readonly [number, number], size: readonly [number, number], door: number | null, draw: Draw): Landmark {
  return { id, name, foot, size, door, paint: (p, f) => draw(p, SINK, f), glow: (g, f) => draw(new Pix(size[0], size[1]), g, f) }
}

interface WinO {
  frame?: Color
  glass?: Color
  lit?: number
  litCol?: Color
  arch?: boolean
  bar?: boolean
}

/** A window: frame, glass with sky and glint; lit in `g` by chance. */
function win(p: Pix, g: Pix, r: Rng, x: number, y: number, w: number, h: number, o: WinO = {}): void {
  const ah = o.arch ? Math.max(1, Math.min(Math.floor(w * 0.45), h - 3)) : 0
  if (o.frame !== undefined) {
    if (o.arch) p.ellipse(x + w / 2, y + ah, w / 2 + 1, ah + 1, o.frame)
    p.rect(x - 1, y + ah, w + 2, h - ah + 1, o.frame)
  }
  const gl = o.glass ?? GLASS
  if (o.arch) p.ellipse(x + w / 2, y + ah, w / 2, ah, gl)
  p.rect(x, y + ah, w, h - ah, gl)
  if (h >= 5) p.rect(x, y + ah, w, Math.max(1, Math.floor((h - ah) / 3)), mix(gl, GLASS_SKY, 0.6))
  if (w >= 3 && h >= 4) p.set(x + w - 2, y + ah + 1, GLINT)
  if (o.bar && h >= 6) p.rect(x, y + Math.floor(h / 2), w, 1, o.frame ?? IRON)
  if (r.chance(o.lit ?? 0.35)) {
    const col = o.litCol ?? (r.chance(0.15) ? WARM2 : WARM)
    if (o.arch) g.ellipse(x + w / 2, y + ah, w / 2, ah, col)
    g.rect(x, y + ah, w, h - ah, col)
  }
}

/** A filled round-topped arch. */
function arch(p: Pix, x: number, y: number, w: number, h: number, col: Color): void {
  const ah = Math.min(Math.floor(w / 2), h)
  p.ellipse(x + w / 2, y + ah, w / 2, ah, col)
  p.rect(x, y + ah, w, h - ah, col)
}

/** Text centred on cx. */
function textC(p: Pix, s: string, cx: number, y: number, col: Color, scale = 1): void {
  p.text(s, Math.round(cx - textWidth(s, scale) / 2), y, col, scale)
}

/** A door on the footprint's door column: leaf, frame, glint, a lit transom at night. */
function doorway(p: Pix, g: Pix, x: number, bottom: number, w: number, h: number, col: Color, frame: Color, glass = false): void {
  p.rect(x - 2, bottom - h - 2, w + 4, h + 2, frame)
  p.rect(x - 2, bottom - h - 2, w + 4, 1, hueShade(frame, 1.2))
  if (glass) {
    p.rect(x, bottom - h, w, h, col)
    const half = Math.floor(w / 2)
    p.rect(x + 1, bottom - h + 1, half - 2, h - 1, GLASS)
    p.rect(x + half + 1, bottom - h + 1, w - half - 2, h - 1, GLASS)
    p.rect(x + 1, bottom - h + 1, w - 2, 4, GLASS_SKY)
    p.rect(x + half - 2, bottom - h + 9, 1, 5, hex('#c8ccd2'))
    p.rect(x + half + 1, bottom - h + 9, 1, 5, hex('#c8ccd2'))
    g.rect(x + 1, bottom - h + 1, w - 2, h - 1, WARM2)
    g.rect(x + half - 1, bottom - h + 1, 2, h - 1, rgb(0, 0, 0, 0))
  } else {
    p.rect(x, bottom - h, w, h, col)
    p.rect(x, bottom - h, 1, h, hueShade(col, 1.2))
    p.rect(x + Math.floor(w / 2), bottom - h, 1, h, hueShade(col, 0.7))
    for (const px of [x + 2, x + Math.floor(w / 2) + 2]) {
      p.rect(px, bottom - h + 3, Math.floor(w / 2) - 4, 6, hueShade(col, 0.8))
      p.rect(px, bottom - h + 11, Math.floor(w / 2) - 4, h - 14, hueShade(col, 0.8))
    }
    p.set(x + Math.floor(w / 2) - 2, bottom - h / 2, GOLD)
    p.set(x + Math.floor(w / 2) + 2, bottom - h / 2, GOLD)
  }
  p.rect(x, bottom - h, w, 1, SH2)
}

/** A clustered tree canopy (from 3/4 above), with trunk and shadow when `ground` is given. */
function tree(p: Pix, r: Rng, x: number, y: number, s: number, ground?: number, leaves = LEAF): void {
  if (ground !== undefined) {
    p.ellipse(x + 2, ground - 1, s * 0.8, 2.5, SH)
    p.rect(x - 1, y, 3, ground - y - 1, hex('#5a4030'))
    p.rect(x - 1, y, 1, ground - y - 1, hex('#7a5a40'))
  } else p.ellipse(x + 3, y + 3, s, s * 0.8, SH2)
  const blobs: [number, number, number][] = []
  for (let i = 0; i < 6; i++) blobs.push([x + r.range(-s * 0.55, s * 0.55), y + r.range(-s * 0.5, s * 0.35), s * r.range(0.42, 0.62)])
  for (const [bx, by, br] of blobs) p.disc(bx, by, br + 1, hueShade(leaves[0]!, 0.75))
  for (const [bx, by, br] of blobs) p.disc(bx, by, br, leaves[0]!)
  for (const [bx, by, br] of blobs) p.disc(bx - br * 0.25, by - br * 0.25, br * 0.7, leaves[1]!)
  for (const [bx, by, br] of blobs) p.disc(bx - br * 0.4, by - br * 0.45, br * 0.35, leaves[2]!)
  for (let i = 0; i < s; i++) p.set(Math.round(x + r.range(-s * 0.7, s * 0.3)), Math.round(y + r.range(-s * 0.7, 0)), leaves[3]!)
}

/** A flat roof seen from above: parapet rim, gravel, the parapet's shadow. */
function flatRoof(p: Pix, x: number, y: number, w: number, h: number, surf: Color, rim: Color, seed: number): void {
  p.rect(x, y, w, h, surf)
  p.noise(x, y, w, h, 0.1, seed)
  p.rect(x, y, w, 2, rim)
  p.rect(x, y, 2, h, rim)
  p.rect(x + w - 2, y, 2, h, hueShade(rim, 0.85))
  p.rect(x, y + h - 3, w, 3, rim)
  p.rect(x, y + h - 3, w, 1, hueShade(rim, 1.12))
  p.rect(x + 2, y + 2, w - 4, 2, SH)
  p.rect(x + 2, y + 4, 2, h - 7, SH)
}

function hvac(p: Pix, x: number, y: number): void {
  p.rect(x + 2, y + 2, 12, 10, SH)
  p.rect(x, y, 12, 7, hex('#b8bcc0'))
  p.rect(x, y, 12, 1, hex('#d4d8dc'))
  p.rect(x, y + 7, 12, 3, hex('#868b92'))
  p.disc(x + 4, y + 3.5, 2.6, hex('#5d6168'))
  p.rect(x + 8, y + 2, 3, 1, hex('#8e939a'))
  p.rect(x + 8, y + 4, 3, 1, hex('#8e939a'))
}

/** Red-tile texture for a slope (rows of barrel tiles). */
function tiles(p: Pix, x: number, y: number, w: number, h: number, col: Color): void {
  p.rect(x, y, w, h, col)
  for (let yy = y + 2; yy < y + h; yy += 3) p.rect(x, yy, w, 1, hueShade(col, 0.78))
  for (let yy = y; yy < y + h; yy++) for (let xx = x + (Math.floor((yy - y) / 3) % 2); xx < x + w; xx += 3) p.set(xx, yy, hueShade(col, 1.12))
}

function caltrain(p: Pix, g: Pix): void {
  const W = 256
  const H = 164
  const r = rng(1616)
  const fTop = H - 48
  const roofTop = fTop - 112
  // tracks and platform canopies behind the station
  p.rect(0, roofTop, W, 50, hex('#7a746a'))
  p.noise(0, roofTop, W, 50, 0.14, 16)
  for (const ty of [roofTop + 8, roofTop + 30]) {
    for (let x = 0; x < W; x += 4) p.rect(x, ty - 1, 2, 9, hex('#5a4a3a'))
    p.rect(0, ty, W, 1, hex('#b8bcc0'))
    p.rect(0, ty + 6, W, 1, hex('#b8bcc0'))
  }
  p.rect(40, roofTop + 4, 120, 14, hex('#c8ccd0'))
  p.rect(40, roofTop + 4, 120, 2, hex('#e8eaec'))
  p.rect(40, roofTop + 15, 120, 2, hex('#b8303a'))
  for (let x = 46; x < 156; x += 8) p.rect(x, roofTop + 8, 5, 3, GLASS)
  p.rect(0, roofTop + 20, W, 6, hex('#5e6e62'))
  p.rect(0, roofTop + 20, W, 1, hex('#7e8e82'))
  p.rect(0, roofTop + 42, W, 6, hex('#5e6e62'))
  p.rect(0, roofTop + 42, W, 1, hex('#7e8e82'))
  // the station's own roof
  flatRoof(p, 0, roofTop + 50, W, fTop - roofTop - 50, hex('#8a857c'), hex('#e8e0cc'), 16)
  hvac(p, 30, roofTop + 60)
  hvac(p, 200, roofTop + 64)
  // facade: cream stucco, arched windows, a clock, the long canopy
  const cream = hex('#ece2cc')
  p.rect(0, fTop, W, H - fTop, cream)
  p.noise(0, fTop, W, H - fTop, 0.05, 16)
  for (let x = 8; x < W - 12; x += 18) {
    if (x > 110 && x < 168) continue
    win(p, g, r, x, fTop + 6, 10, 14, { arch: true, frame: hex('#c8b898'), lit: 0.5 })
    win(p, g, r, x, H - 24, 10, 16, { arch: true, frame: hex('#c8b898'), lit: 0.6 })
  }
  p.rect(112, fTop - 12, 56, H - fTop + 12, hueShade(cream, 1.05))
  p.rect(112, fTop - 12, 56, 2, hueShade(cream, 1.15))
  p.rect(166, fTop - 12, 2, H - fTop + 12, hueShade(cream, 0.8))
  p.disc(140, fTop - 2, 8, hex('#3a3430'))
  p.disc(140, fTop - 2, 7, hex('#f8f4ea'))
  p.line(140, fTop - 2, 140, fTop - 7, IRON)
  p.line(140, fTop - 2, 143, fTop, IRON)
  g.disc(140, fTop - 2, 7, hex('#fff4c8'))
  textC(p, 'CALTRAIN', 140, fTop + 9, hex('#7a2a2a'), 1)
  p.rect(108, H - 34, 64, 4, hex('#3a3e44'))
  p.rect(108, H - 30, 64, 1, SH2)
  p.rect(116, H - 30, 48, 29, hex('#3a4450'))
  for (let x = 118; x < 162; x += 8) {
    p.rect(x, H - 28, 6, 26, hex('#5a7086'))
    g.rect(x, H - 28, 6, 26, rgb(255, 236, 200, 160))
  }
  doorway(p, g, 136, H - 1, 16, 23, hex('#c8ccd2'), hex('#c8ccd2'), true)
  p.rect(0, fTop, W, 3, hueShade(cream, 1.12))
  p.rect(0, fTop + 3, W, 1, SH)
  for (let i = 0; i < 2; i++) {
    const x = 84 + i * 96
    p.rect(x, H - 16, 6, 14, hex('#b8303a'))
    p.rect(x + 1, H - 14, 4, 4, hex('#9fd0ff'))
    g.rect(x + 1, H - 14, 4, 4, hex('#bfe6ff'))
  }
  p.rect(0, H - 1, W, 1, rgb(30, 26, 36, 180))
}

function stanfurd(p: Pix, g: Pix): void {
  const W = 128
  const H = 300
  const r = rng(3131)
  const sand = hex('#d8b888')
  const sandL = hueShade(sand, 1.14)
  const sandD = hueShade(sand, 0.78)
  const tile = hex('#b5553a')
  // the low arcaded wing with a red tile roof
  tiles(p, 0, H - 152, 54, 112, tile)
  p.rect(0, H - 152, 54, 2, hueShade(tile, 1.3))
  p.rect(0, H - 40, 54, 40, sand)
  p.noise(0, H - 40, 54, 40, 0.05, 31)
  for (let x = 2; x < 50; x += 12) {
    arch(p, x, H - 30, 10, 29, hueShade(sand, 0.5))
    g.rect(x + 1, H - 22, 8, 21, rgb(255, 214, 150, 100))
  }
  p.rect(0, H - 40, 54, 3, sandL)
  p.rect(0, H - 37, 54, 1, SH)
  // the tower
  const x0 = 54
  const x1 = 106
  const top = 96
  p.rect(x0, top, x1 - x0, H - top, sand)
  p.rect(x0, top, 4, H - top, sandL)
  p.rect(x1 - 5, top, 5, H - top, sandD)
  for (const x of [x0 + 12, x0 + 30]) {
    p.rect(x, top + 50, 8, H - top - 90, hueShade(sand, 0.88))
    for (let y = top + 56; y < H - 46; y += 18) win(p, g, r, x + 2, y, 4, 10, { lit: 0.4 })
  }
  p.noise(x0, top, x1 - x0, H - top, 0.04, 131)
  // the belfry, its tile dome and lantern
  p.rect(x0 - 3, top, x1 - x0 + 6, 5, sandL)
  p.rect(x0 - 3, top + 5, x1 - x0 + 6, 1, SH)
  for (let x = x0 + 4; x < x1 - 6; x += 11) {
    arch(p, x, top + 12, 7, 26, hex('#4a3a30'))
    g.rect(x + 1, top + 18, 5, 20, WARM2)
  }
  p.rect(x0 - 4, top + 40, x1 - x0 + 8, 4, sandL)
  for (let x = x0 - 4; x < x1 + 4; x += 3) p.rect(x, top + 44, 2, 4, sand)
  const cx = (x0 + x1) / 2
  for (let y = 44; y < top; y++) {
    const k = (top - y) / (top - 44)
    const hw = 30 * Math.sqrt(Math.max(0, 1 - k * k * k))
    p.rect(Math.round(cx - hw), y, Math.round(hw), 1, hueShade(tile, 1.15))
    p.rect(Math.round(cx), y, Math.round(hw), 1, hueShade(tile, 0.85))
    if ((top - y) % 4 === 0) p.rect(Math.round(cx - hw), y, Math.round(hw * 2), 1, hueShade(tile, 0.7))
  }
  p.rect(cx - 6, 28, 12, 18, sand)
  p.rect(cx - 6, 28, 3, 18, sandL)
  for (let x = cx - 4; x < cx + 5; x += 4) arch(p, x, 31, 2, 10, hex('#4a3a30'))
  p.ellipse(cx, 28, 8, 5, tile)
  p.rect(cx - 1, 10, 2, 16, GOLD)
  p.disc(cx, 10, 2, GOLD)
  arch(p, 68, H - 36, 24, 35, sandD)
  doorway(p, g, 72, H - 1, 16, 26, hex('#5a3a24'), sandD)
  p.rect(0, H - 1, W, 1, rgb(30, 26, 36, 180))
}
export const LANDMARKS: Landmark[] = [
  ...landmarkGeoms().map(fromGeom),
  lm('caltrain_station', 'CapMetro Red Line station', [8, 4], [256, 164], 4, caltrain),
  lm('stanfurd_tower', 'Hoover Tower', [4, 4], [128, 300], 2, stanfurd),
]
const BY_ID = new Map(LANDMARKS.map((l) => [l.id, l]))
export const landmark = (id: string) => BY_ID.get(id)
