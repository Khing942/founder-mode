// Austin's real buildings: every OpenStreetMap footprint (mapdata/footprints.ts, © OpenStreetMap
// contributors, ODbL) decoded once into flat arrays in tile coordinates, with its height, levels,
// kind, roof, name and street address. The stream's format is described in scripts/osm-buildings.ts.

import { Reader } from './mapdata/codec'
import * as DATA from './mapdata/footprints'
import { Q } from './mapdata/projection'
import { FOOT_CATS, type FootCat, ROOF_SHAPES, type RoofShape } from './mapdata/schema'

export interface Footprints {
  n: number
  /** Outline i is xy[off[i] * 2 .. off[i + 1] * 2], tile coordinates, clockwise on screen. */
  off: Uint32Array
  xy: Float32Array
  cat: Uint8Array
  roof: Uint8Array
  /** Height, metres (0: unknown). */
  h: Float32Array
  /** Levels above ground (0: unknown). */
  lv: Uint8Array
  /** Index into `names`, or -1. */
  name: Int32Array
  /** House number (0: none) and street (index into `names`). */
  num: Uint32Array
  street: Int32Array
  names: readonly string[]
  /** Courtyards, by building. */
  holes: Map<number, Float32Array[]>
}

const MTF = 48
/** One outline's points while it is read (no outline has more than a few hundred corners). */
const scratch = new Float64Array(1 << 16)

/** Every real building, decoded (each call decodes afresh: the city keeps what it needs, so this can be let go). */
export function footprints(): Footprints {
  const names = DATA.FOOT_NAMES ? DATA.FOOT_NAMES.split('|') : []
  // Count first, so everything decodes straight into typed arrays.
  let count = 0
  let verts = 0
  walk(() => count++, (n) => (verts += n))
  const off = new Uint32Array(count + 1)
  const xy = new Float32Array(verts * 2)
  const cat = new Uint8Array(count)
  const roof = new Uint8Array(count)
  const h = new Float32Array(count)
  const lv = new Uint8Array(count)
  const name = new Int32Array(count)
  const num = new Uint32Array(count)
  const street = new Int32Array(count)
  const holes = new Map<number, Float32Array[]>()
  let i = 0
  let v = 0
  walk(
    (f) => {
      cat[i] = f.cat
      roof[i] = f.roof
      h[i] = f.h
      lv[i] = f.lv
      name[i] = f.name
      num[i] = f.num
      street[i] = f.street
      if (f.holes) holes.set(i, f.holes)
      off[++i] = v / 2
    },
    () => {},
    (pts, n, para) => {
      for (let k = 0; k < n * 2; k++) xy[v++] = pts[k]! / Q
      if (para) {
        xy[v++] = (pts[0]! + pts[4]! - pts[2]!) / Q
        xy[v++] = (pts[1]! + pts[5]! - pts[3]!) / Q
      }
    },
  )
  return { n: count, off, xy, cat, roof, h, lv, name, num, street, names, holes }
}

interface Fields {
  cat: number
  roof: number
  h: number
  lv: number
  name: number
  num: number
  street: number
  holes?: Float32Array[]
}

/** Reads the stream once: each building's fields, its outline's corner count, and its outline. */
function walk(done: (f: Fields) => void, corners: (n: number) => void, outline?: (pts: Float64Array, n: number, para: boolean) => void): void {
  const mtf: number[] = []
  const lastNum = new Map<number, number>()
  const f: Fields = { cat: 0, roof: 0, h: 0, lv: 0, name: -1, num: 0, street: -1 }
  const r = new Reader(DATA.FOOT)
  while (!r.done) {
    const head = r.uint()
    const para = (head & 1) === 1
    let c = head >> 2
    let ext = 0
    if (c === 7) {
      ext = r.uint()
      c = ext & 15
    }
    f.cat = c
    f.roof = (ext >> 4) & 7
    const hv = r.uint()
    f.h = hv >> 1
    f.lv = hv & 1 ? r.uint() : 0
    const n = r.pointsInto(scratch, 0)
    corners(n + (para ? 1 : 0))
    outline?.(scratch, n, para)
    f.holes = undefined
    if (ext & 256) {
      const k = r.uint()
      f.holes = []
      for (let j = 0; j < k; j++) f.holes.push(Float32Array.from(r.points(), (q) => q / Q))
    }
    f.name = ext & 128 ? r.uint() : -1
    f.num = 0
    f.street = -1
    if (head & 2) {
      const k = r.uint()
      const s = k < mtf.length ? mtf.splice(k, 1)[0]! : r.uint()
      mtf.unshift(s)
      if (mtf.length > MTF) mtf.pop()
      f.num = (lastNum.get(s) ?? 0) + r.int()
      lastNum.set(s, f.num)
      f.street = s
    }
    done(f)
  }
}

export const footCat = (f: Footprints, i: number): FootCat => FOOT_CATS[f.cat[i]!]!
export const footRoof = (f: Footprints, i: number): RoofShape => ROOF_SHAPES[f.roof[i]!]!

/** Outline i as a fresh array of tile coordinates. */
export function outline(f: Footprints, i: number): number[] {
  return Array.from(f.xy.subarray(f.off[i]! * 2, f.off[i + 1]! * 2))
}
