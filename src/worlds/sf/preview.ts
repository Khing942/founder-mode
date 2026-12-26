// Draws part of the city into a Pix the way the game does (ground, then props and buildings sorted
// by their base), at noon or darkened with every light on (lit windows, signs and lamps), for the
// artboard and for checking the generator by eye.
import { Pix } from '../../engine/art/pix'
import { TILE } from '../../engine/types'
import type { City } from './city'
import { buildingDrawable, drawablesFor } from './maps'
import { regionFor } from './regions'

export interface PreviewOpts {
  /** Darkened with the lights on, to check windows, signs and lamps by eye. */
  night?: boolean
  /** Lights hidden behind whatever stands in front of them (the game does this); off shows the old flat pass. */
  occlude?: boolean
}

/** Paints tiles (tx, ty) onward into `p`, every pixel of the map at `step` x `step` map pixels. */
export function drawMapRegion(city: City, p: Pix, tx: number, ty: number, step = 1, opts: PreviewOpts = {}): void {
  const px0 = tx * TILE
  const py0 = ty * TILE
  city.ground.paintScaled(p, px0, py0, step, 0, false)
  const tw = (p.w * step) / TILE
  const th = (p.h * step) / TILE
  const map = { id: city.id, outdoor: true, objects: city.props } as Parameters<typeof drawablesFor>[0]
  const src = regionFor(city.id) ? drawablesFor(map) : []
  const items: { base: number; x: number; y: number; w: number; h: number; key?: string; cut?: readonly [number, number]; paint: (q: Pix) => void; glow?: (q: Pix) => void }[] = []
  if (Array.isArray(src)) {
    for (const b of city.buildings) {
      const d = buildingDrawable(b, city)
      if (d) items.push({ base: d.base, x: d.x, y: d.y, w: d.w, h: d.h, paint: (q) => d.paint(q, 0), glow: d.glow ? (q) => d.glow!(q, 0) : undefined })
    }
  } else {
    const cell = 16 * TILE
    const seen = new Set<unknown>()
    for (let cy = Math.floor(py0 / cell) - 1; cy <= Math.floor((py0 + th * TILE) / cell) + 40; cy++)
      for (let cx = Math.floor(px0 / cell) - 1; cx <= Math.floor((px0 + tw * TILE) / cell) + 1; cx++)
        for (const d of src.inCell(cx, cy)) {
          if (seen.has(d)) continue
          seen.add(d)
          items.push({ base: d.floor ? -1 : d.base, x: d.x, y: d.y, w: d.w, h: d.h, key: d.key, cut: d.cut, paint: (q) => d.paint(q, 0), glow: d.glow ? (q) => d.glow!(q, 0) : undefined })
        }
  }
  items.sort((a, b) => a.base - b.base)
  const night = !!opts.night && step === 1
  const glow = night ? new Pix(p.w, p.h) : null
  const late: [Pix, number, number][] = []
  // Slices of one sprite (a real footprint drawn in sorted columns) share it.
  const shared = new Map<string, [Pix, Pix | null]>()
  const slice = (src: Pix, cut: readonly [number, number]) => {
    const part = new Pix(cut[1] - cut[0], src.h)
    for (let y = 0; y < src.h; y++) part.data.set(src.data.subarray(y * src.w + cut[0], y * src.w + cut[1]), y * part.w)
    return part
  }
  for (const it of items) {
    if (it.x > px0 + tw * TILE || it.x + it.w < px0 || it.y > py0 + th * TILE || it.y + it.h < py0) continue
    let whole = it.cut && it.key ? shared.get(it.key) : undefined
    if (!whole) {
      const s0 = new Pix(it.w, it.h)
      it.paint(s0)
      let g0: Pix | null = null
      if (glow && it.glow) {
        g0 = new Pix(it.w, it.h)
        it.glow(g0)
      }
      whole = [s0, g0]
      if (it.cut && it.key) shared.set(it.key, whole)
    }
    const s = it.cut ? slice(whole[0], it.cut) : whole[0]
    const gl = whole[1] && it.cut ? slice(whole[1], it.cut) : whole[1]
    const ox = it.x + (it.cut ? it.cut[0] : 0)
    const dx = Math.round(ox - px0)
    const dy = Math.round(it.y - py0)
    if (step === 1) p.blit(s, dx, dy)
    else blitScaled(p, s, (ox - px0) / step, (it.y - py0) / step, step)
    if (!glow) continue
    // What stands in front hides the lights behind it.
    if (opts.occlude)
      for (let y = 0; y < s.h; y++)
        for (let x = 0; x < s.w; x++) if (s.data[y * s.w + x]! >>> 24 > 128) clearAt(glow, dx + x, dy + y)
    if (gl) {
      if (opts.occlude) glow.blit(gl, dx, dy)
      else late.push([gl, dx, dy])
    }
  }
  if (!glow) return
  for (const [g, dx, dy] of late) glow.blit(g, dx, dy)
  // Night: the city darkened toward deep blue, then the lights over it.
  for (let i = 0; i < p.data.length; i++) {
    const c = p.data[i]!
    const r = (c & 255) * 0.36 + 14 * 0.64
    const gg = ((c >>> 8) & 255) * 0.36 + 18 * 0.64
    const b = ((c >>> 16) & 255) * 0.36 + 48 * 0.64
    const l = glow.data[i]!
    const a = (l >>> 24) / 255
    p.data[i] = ((255 << 24) | (Math.round(b + (((l >>> 16) & 255) - b) * a) << 16) | (Math.round(gg + (((l >>> 8) & 255) - gg) * a) << 8) | Math.round(r + ((l & 255) - r) * a)) >>> 0
  }
}

function clearAt(p: Pix, x: number, y: number): void {
  if (x >= 0 && y >= 0 && x < p.w && y < p.h) p.data[y * p.w + x] = 0
}

/** Blits `s` shrunk by `step` (nearest pixel, keeping opaque pixels). */
function blitScaled(p: Pix, s: Pix, dx: number, dy: number, step: number): void {
  const w = Math.ceil(s.w / step)
  const h = Math.ceil(s.h / step)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = s.data[Math.min(s.h - 1, Math.floor(y * step + step / 2)) * s.w + Math.min(s.w - 1, Math.floor(x * step + step / 2))]!
      if (c >>> 24 < 128) continue
      const ox = Math.round(dx + x)
      const oy = Math.round(dy + y)
      if (ox >= 0 && oy >= 0 && ox < p.w && oy < p.h) p.data[oy * p.w + ox] = c
    }
}
