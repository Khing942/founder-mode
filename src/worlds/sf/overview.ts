// Pictures of the whole city, or part of it, for the Maps app, the flight in, and the views out of
// every window. Paints into any ImageData-like buffer (packed 0xAABBGGRR pixels, like Pix).
//
//   paintOverview(city, buf, { x, y, w, h, ppt, style })   tiles x..x+w, y..y+h at ppt px per tile
//   overview(city, opts)                                     the same into a new Pix
//   windowView(city, x, y, w, h, floor)                      a window's view north over the rooftops
//   aerialBackdrop(city, x, y, w, h)                         the city around a spot, from above
//   minimap(city, x, y, size)                                a north-up road map around the player
//   minimapBlock(city, bx, by)                               one cached 64-tile block of it

import { Pix, hex, mix, shade } from '../../engine/art/pix'
import { TILE } from '../../engine/types'
import type { City } from './city'

export interface PixelBuffer {
  w: number
  h: number
  data: Uint32Array
}

export interface OverviewOpts {
  /** Top-left tile and size in tiles (default: the whole map). */
  x?: number
  y?: number
  w?: number
  h?: number
  /** Pixels per tile (fractions allowed: 0.5 is one pixel per two tiles). */
  ppt?: number
  /** 'aerial' is the game's own colours; 'map' is a road map (white streets, yellow arterials). */
  style?: 'aerial' | 'map'
}

/**
 * Paints part of the city into `out` (its whole size). Up to 3 px per tile it is one colour per
 * tile (fast: the whole city at 1 px per tile takes a fraction of a second); from 4 px per tile
 * aerial views use the ground painter itself, roofs included.
 */
export function paintOverview(city: City, out: PixelBuffer, opts: OverviewOpts = {}): PixelBuffer {
  const x0 = opts.x ?? 0
  const y0 = opts.y ?? 0
  const ppt = opts.ppt ?? Math.min(out.w / (opts.w ?? city.w), out.h / (opts.h ?? city.h))
  const style = opts.style ?? 'aerial'
  const g = city.ground
  if (style === 'aerial' && ppt >= 4 && Number.isInteger(TILE / ppt)) {
    const p = new Pix(out.w, out.h)
    g.paintScaled(p, x0 * TILE, y0 * TILE, TILE / ppt, 0, true)
    out.data.set(p.data)
    return out
  }
  const W = city.w
  const H = city.h
  for (let py = 0; py < out.h; py++) {
    const ty = Math.floor(y0 + (py + 0.5) / ppt)
    for (let px = 0; px < out.w; px++) {
      const tx = Math.floor(x0 + (px + 0.5) / ppt)
      out.data[py * out.w + px] = tx < 0 || ty < 0 || tx >= W || ty >= H ? (style === 'map' ? MAP_SEA : SEA) : g.tileColor(tx, ty, style)
    }
  }
  return out
}

const SEA = hex('#24476a')
const MAP_SEA = hex('#9fc9e8')

/** paintOverview into a new Pix of the right size. */
export function overview(city: City, opts: OverviewOpts = {}): Pix {
  const ppt = opts.ppt ?? 1
  const w = Math.max(1, Math.round((opts.w ?? city.w) * ppt))
  const h = Math.max(1, Math.round((opts.h ?? city.h) * ppt))
  const p = new Pix(w, h)
  paintOverview(city, p, { ...opts, ppt })
  return p
}

const SKY_TOP = hex('#8fbbe0')
const SKY_LOW = hex('#dfe9ef')
const HAZE = hex('#c9d6de')

/**
 * The view out of a window at tile (x, y), looking north over the city: sky, then rooftops and
 * streets in perspective, the far ones hazy. Higher floors see further. `w` x `h` pixels.
 */
export function windowView(city: City, x: number, y: number, w: number, h: number, floor = 0): Pix {
  const p = new Pix(w, h)
  const horizon = Math.round(h * (0.34 - Math.min(0.14, floor * 0.01)))
  const near = 3 + floor * 0.6
  const far = 120 + floor * 14
  const g = city.ground
  for (let py = 0; py < h; py++) {
    if (py < horizon) {
      const c = mix(SKY_TOP, SKY_LOW, py / Math.max(1, horizon))
      for (let px = 0; px < w; px++) p.data[py * w + px] = c
      continue
    }
    const t = (py - horizon) / Math.max(1, h - horizon) // 0 at the horizon, 1 at the sill
    const dist = far - (far - near) * Math.sqrt(t)
    const spread = 0.9 * dist
    const haze = Math.min(0.45, (dist / far) * 0.55)
    for (let px = 0; px < w; px++) {
      const tx = Math.floor(x + (px / w - 0.5) * 2 * spread)
      const ty = Math.floor(y - dist)
      const c = tx < 0 || ty < 0 || tx >= city.w || ty >= city.h ? SEA : g.tileColor(tx, ty, 'aerial')
      p.data[py * w + px] = mix(shade(c, 0.9 + t * 0.15), HAZE, haze)
    }
  }
  return p
}

/** The city around tile (x, y) from above, `w` x `h` tiles at 2 px per tile: an indoor backdrop. */
export function aerialBackdrop(city: City, x: number, y: number, w = 220, h = 150): Pix {
  return overview(city, { x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h, ppt: 2 })
}

/** Tiles per side of a minimap block. Blocks are painted once and kept, so the minimap pans smoothly. */
export const MINIMAP_BLOCK = 64
const blocks = new Map<string, Pix>()

/** One block of the road map at 1 px per tile: tiles (bx*64, by*64) to (bx*64+63, by*64+63). Cached. */
export function minimapBlock(city: City, bx: number, by: number): Pix {
  const key = `${city.id}|${bx}|${by}`
  const hit = blocks.get(key)
  if (hit) {
    blocks.delete(key)
    blocks.set(key, hit)
    return hit
  }
  const p = overview(city, { x: bx * MINIMAP_BLOCK, y: by * MINIMAP_BLOCK, w: MINIMAP_BLOCK, h: MINIMAP_BLOCK, ppt: 1, style: 'map' })
  blocks.set(key, p)
  if (blocks.size > 256) blocks.delete(blocks.keys().next().value!)
  return p
}

/**
 * A north-up road map of `size` x `size` tiles centred on tile (x, y), one pixel per tile: streets
 * (white, arterials yellow, freeways orange), parks, water and buildings. Built from cached blocks:
 * a frame that moves a tile costs a copy, not a repaint. Pass `out` to reuse a buffer.
 */
export function minimap(city: City, x: number, y: number, size = 160, out?: PixelBuffer): PixelBuffer {
  const buf = out ?? new Pix(size, size)
  const x0 = Math.round(x - buf.w / 2)
  const y0 = Math.round(y - buf.h / 2)
  buf.data.fill(MAP_SEA)
  const B = MINIMAP_BLOCK
  for (let by = Math.floor(y0 / B); by <= Math.floor((y0 + buf.h - 1) / B); by++)
    for (let bx = Math.floor(x0 / B); bx <= Math.floor((x0 + buf.w - 1) / B); bx++) {
      if (bx < 0 || by < 0 || bx * B >= city.w || by * B >= city.h) continue
      const blk = minimapBlock(city, bx, by)
      const sx0 = Math.max(0, x0 - bx * B)
      const sx1 = Math.min(B, x0 + buf.w - bx * B)
      for (let sy = Math.max(0, y0 - by * B); sy < Math.min(B, y0 + buf.h - by * B); sy++) {
        const dy = by * B + sy - y0
        const dx = bx * B + sx0 - x0
        buf.data.set(blk.data.subarray(sy * B + sx0, sy * B + sx1), dy * buf.w + dx)
      }
    }
  return buf
}
