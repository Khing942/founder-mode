// Every street as straight pieces with their full width (pavement and sidewalks), found by cell: real
// footprints are cut back to these edges (real-buildings.ts), and a building's street front is found
// by them (art/footprints.ts).

import { type RoadFeature, TC, type VectorGround } from '../../engine/ground'

export interface Seg {
  ax: number
  ay: number
  ux: number
  uy: number
  len: number
  /** Pavement plus sidewalk, tiles from the centre line. */
  half: number
  /** The last footprint that looked at it (so each is tried once per footprint). */
  seen: number
}

export interface StreetIndex {
  cells: Map<number, Seg[]>
  cols: number
}

export const GRID = 8

/** Every street, track and freeway as straight pieces, found by 8-tile cell. */
export function streetIndex(roads: readonly RoadFeature[], W: number, H: number): StreetIndex {
  const cols = Math.ceil(W / GRID) + 1
  const cells = new Map<number, Seg[]>()
  for (const r of roads) {
    if (r.style === 'path' || r.style === 'bikeway') continue
    const half = r.w / 2 + r.walk + 0.02
    for (let i = 0; i + 3 < r.pts.length; i += 2) {
      const ax = r.pts[i]!
      const ay = r.pts[i + 1]!
      const bx = r.pts[i + 2]!
      const by = r.pts[i + 3]!
      const len = Math.hypot(bx - ax, by - ay)
      if (len < 0.05) continue
      const s: Seg = { ax, ay, ux: (bx - ax) / len, uy: (by - ay) / len, len, half, seen: -1 }
      const pad = half + 1
      for (let cy = Math.max(0, Math.floor((Math.min(ay, by) - pad) / GRID)); cy <= Math.min(H / GRID, Math.floor((Math.max(ay, by) + pad) / GRID)); cy++)
        for (let cx = Math.max(0, Math.floor((Math.min(ax, bx) - pad) / GRID)); cx <= Math.min(cols - 1, Math.floor((Math.max(ax, bx) + pad) / GRID)); cx++) {
          const k = cy * cols + cx
          const l = cells.get(k)
          if (l) l.push(s)
          else cells.set(k, [s])
        }
    }
  }
  return { cells, cols }
}

const indexes = new WeakMap<VectorGround, StreetIndex>()

/** Whether a point (tiles) is out in the open for everyone: a street or sidewalk, a path, a track, water. */
export function inPublic(ground: VectorGround, x: number, y: number): boolean {
  let index = indexes.get(ground)
  if (!index) indexes.set(ground, (index = streetIndex(ground.def.roads, ground.w, ground.h)))
  const tx = Math.floor(x)
  const ty = Math.floor(y)
  if (tx < 0 || ty < 0 || tx >= ground.w || ty >= ground.h) return true
  const W = ground.w
  const i = ty * W + tx
  const t = ground.tcls
  const c = t[i]
  if (c === TC.path || c === TC.water || c === TC.rail) return true
  // Land with no street in or beside its tile is private: skip the exact test.
  if (c === TC.land && tx > 0 && ty > 0 && tx < W - 1 && ty < ground.h - 1 && t[i - 1] === TC.land && t[i + 1] === TC.land && t[i - W] === TC.land && t[i + W] === TC.land) return false
  const list = index.cells.get(Math.floor(y / GRID) * index.cols + Math.floor(x / GRID))
  if (!list) return false
  for (const s of list) {
    const px = x - s.ax
    const py = y - s.ay
    const t = Math.max(0, Math.min(s.len, px * s.ux + py * s.uy))
    const dx = px - s.ux * t
    const dy = py - s.uy * t
    if (dx * dx + dy * dy < s.half * s.half) return true
  }
  return false
}
