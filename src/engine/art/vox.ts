// Voxel models drawn turned to any heading in the game's view: the ground seen straight down (so a model
// lies along its street at the street's own angle), heights rising up the screen, light from the upper
// left. Vehicles use it so a car on a diagonal street is drawn at that angle instead of a four-way sprite
// skewed out of shape.
//
// A model is a box of voxels: u runs from the nose (0) to the tail, v from the left side (0) to the right,
// z up from the ground. Each voxel holds a colour (0 is empty); `flat` voxels (lights, lettering) keep their
// colour on every face instead of being shaded.
import { type Color, Pix, hueShade } from './pix'

export class Vox {
  readonly col: Uint32Array
  readonly flat: Uint8Array
  constructor(
    readonly L: number,
    readonly W: number,
    readonly H: number,
  ) {
    this.col = new Uint32Array(L * W * H)
    this.flat = new Uint8Array(L * W * H)
  }

  has(u: number, v: number, z: number): boolean {
    return u >= 0 && v >= 0 && z >= 0 && u < this.L && v < this.W && z < this.H && this.col[(z * this.W + v) * this.L + u]! !== 0
  }

  get(u: number, v: number, z: number): Color {
    return u >= 0 && v >= 0 && z >= 0 && u < this.L && v < this.W && z < this.H ? this.col[(z * this.W + v) * this.L + u]! : 0
  }

  set(u: number, v: number, z: number, c: Color, flat = false): void {
    u |= 0
    v |= 0
    z |= 0
    if (u < 0 || v < 0 || z < 0 || u >= this.L || v >= this.W || z >= this.H) return
    const i = (z * this.W + v) * this.L + u
    this.col[i] = c
    this.flat[i] = flat ? 1 : 0
  }

  /** Recolours a voxel that is already filled (paint on a surface); empty voxels stay empty. */
  paint(u: number, v: number, z: number, c: Color, flat = false): void {
    if (this.has(u | 0, v | 0, z | 0)) this.set(u, v, z, c, flat)
  }

  /** Fills the box [u0, u1) x [v0, v1) x [z0, z1). */
  box(u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, c: Color, flat = false): void {
    for (let z = Math.max(0, z0 | 0); z < Math.min(this.H, z1); z++)
      for (let v = Math.max(0, v0 | 0); v < Math.min(this.W, v1); v++) for (let u = Math.max(0, u0 | 0); u < Math.min(this.L, u1); u++) this.set(u, v, z, c, flat)
  }

  /** Empties the box [u0, u1) x [v0, v1) x [z0, z1). */
  clear(u0: number, v0: number, z0: number, u1: number, v1: number, z1: number): void {
    this.box(u0, v0, z0, u1, v1, z1, 0)
  }

  private norm: Int8Array | null = null

  /**
   * Each surface voxel's outward normal (u, v, z, scaled to 127), from which voxels within two of it are empty, so a stair of
   * voxels (a raked windshield, a sloping hood) shades as one smooth slope and edges get a bevel.
   */
  normals(): Int8Array {
    if (this.norm) return this.norm
    const { L, W, H, col } = this
    const n = new Int8Array(L * W * H * 3)
    for (let z = 0; z < H; z++)
      for (let v = 0; v < W; v++)
        for (let u = 0; u < L; u++) {
          const i = (z * W + v) * L + u
          if (!col[i]) continue
          if (this.has(u - 1, v, z) && this.has(u + 1, v, z) && this.has(u, v - 1, z) && this.has(u, v + 1, z) && this.has(u, v, z - 1) && this.has(u, v, z + 1)) continue
          let nu = 0
          let nv = 0
          let nz = 0
          for (let dz = -2; dz <= 2; dz++)
            for (let dv = -2; dv <= 2; dv++)
              for (let du = -2; du <= 2; du++) {
                const d2 = du * du + dv * dv + dz * dz
                // the ground counts as solid, so nothing is lit from below
                if (!d2 || d2 > 5 || z + dz < 0 || this.has(u + du, v + dv, z + dz)) continue
                const k = 1 / d2
                nu += du * k
                nv += dv * k
                nz += dz * k
              }
          const k = 127 / (Math.hypot(nu, nv, nz) || 1)
          n[i * 3] = Math.round(nu * k)
          n[i * 3 + 1] = Math.round(nv * k)
          n[i * 3 + 2] = Math.round(nz * k)
        }
    this.norm = n
    return n
  }

  /** Writes the 3x5 font onto the side face at v (u from `u0`, top row at height `zTop`), reading nose-to-tail if `noseFirst`. */
  text(s: string, v: number, u0: number, zTop: number, c: Color, noseFirst: boolean): void {
    const q = new Pix(s.length * 4, 5)
    q.text(s, 0, 0, c)
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < q.w; x++) {
        if (!q.data[y * q.w + x]) continue
        const u = noseFirst ? u0 + x : u0 - x
        this.paint(u, v, zTop - y, c, true)
      }
  }
}

export interface VoxView {
  /** Screen height of one voxel of height (1 = heights at the ground's scale). */
  kz: number
  /** Outline around the whole model, and its contact shadow; null for none. */
  outline: Color | null
  shadow: Color | null
}

/** Sprite size for a model at `heading` (radians, 0 east, y down), and where the model's ground centre sits in it. */
export function voxFrame(m: Vox, heading: number, kz: number): { w: number; h: number; ax: number; ay: number } {
  const c = Math.abs(Math.cos(heading))
  const s = Math.abs(Math.sin(heading))
  const gw = m.L * c + m.W * s
  const gh = m.L * s + m.W * c
  const w = Math.ceil(gw) + 6
  const groundH = Math.ceil(gh) + 6
  const h = groundH + Math.ceil(m.H * kz)
  return { w, h, ax: w / 2, ay: h - groundH / 2 }
}

// Light from the upper left: tops lit, west faces lit, south faces a little darker, east faces dark.
const shadeFor = (nx: number, nz: number) => Math.max(0.6, Math.min(1.2, 0.86 + 0.26 * nz - 0.13 * nx))

/**
 * Paints `m` turned to `heading` into `p`, its ground centre at (ax, ay). Each pixel walks its line of sight
 * voxel by voxel (up the screen is into the ground) to the first one filled, so faces hide each other properly
 * at any angle; each is shaded by its normal and the whole is outlined.
 */
export function paintVox(p: Pix, m: Vox, heading: number, ax: number, ay: number, view: VoxView): void {
  const { L, W, H, col, flat } = m
  const kz = view.kz
  const cos = Math.cos(heading)
  const sin = Math.sin(heading)
  const hl = L / 2
  const hw = W / 2
  if (view.shadow !== null) {
    // The footprint on the ground, a pixel down and right of the model.
    for (let y = 0; y < p.h; y++)
      for (let x = 0; x < p.w; x++) {
        const gx = x + 0.5 - ax - 1
        const gy = y + 0.5 - ay - 1.5
        const f = gx * cos + gy * sin
        const r = -gx * sin + gy * cos
        if (Math.abs(f) < hl + 0.5 && Math.abs(r) < hw + 0.5) p.set(x, y, view.shadow)
      }
  }
  const q = new Pix(p.w, p.h)
  const norm = m.normals()
  // Down one voxel of height, the line of sight moves kz into the ground (up the screen is into it): in the
  // model's frame that is toward the tail by kz*sin and to the left by kz*cos.
  const du = kz * sin
  const dv = -kz * cos
  const tdu = du === 0 ? Infinity : Math.abs(1 / du)
  const tdv = dv === 0 ? Infinity : Math.abs(1 / dv)
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < p.w; x++) {
      // Where the line of sight enters the top of the model's box, then voxel by voxel down through it.
      const gx = x + 0.5 - ax
      const gy = y + 0.5 - ay + H * kz
      const pu = hl - (gx * cos + gy * sin)
      const pv = -gx * sin + gy * cos + hw
      let iu = Math.floor(pu)
      let iv = Math.floor(pv)
      let iz = H - 1
      let tu = du > 0 ? (iu + 1 - pu) / du : du < 0 ? (iu - pu) / du : Infinity
      let tv = dv > 0 ? (iv + 1 - pv) / dv : dv < 0 ? (iv - pv) / dv : Infinity
      let tz = 1
      const su = du > 0 ? 1 : -1
      const sv = dv > 0 ? 1 : -1
      while (iz >= 0) {
        if (iu >= 0 && iv >= 0 && iu < L && iv < W) {
          const i = (iz * W + iv) * L + iu
          const c = col[i]!
          if (c) {
            let out = c
            if (!flat[i]) {
              // The voxel's normal turned into the world: +u points to the tail, +v to the car's right.
              const nu = norm[i * 3]! / 127
              const nv = norm[i * 3 + 1]! / 127
              out = hueShade(c, shadeFor(-nu * cos - nv * sin, norm[i * 3 + 2]! / 127))
            }
            q.data[y * q.w + x] = out
            break
          }
        }
        if (tz <= tu && tz <= tv) {
          iz--
          tz += 1
        } else if (tu <= tv) {
          iu += su
          tu += tdu
        } else {
          iv += sv
          tv += tdv
        }
      }
    }
  if (view.outline !== null) q.outline(view.outline)
  p.blit(q, 0, 0)
}
