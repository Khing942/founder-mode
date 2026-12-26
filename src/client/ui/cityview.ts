// The city from above, for the flight in: one small raster of the whole map (the map's own
// overview painter) and cityView(), which frames part of it with clouds and altitude haze.
import { pixToCanvas } from '../../engine/art/canvas'
import { buildCity } from '../../worlds/sf/city'
import { overview as paintOverview } from '../../worlds/sf/overview'

export interface Overview {
  canvas: CanvasImageSource & { width: number; height: number }
  /** Tiles per raster pixel. */
  stride: number
  /** The map's size in tiles. */
  w: number
  h: number
}

let cached: Overview | null = null

const BAY = '#24476a'

/** The whole outdoor map as one small raster (built once), from the map's own overview painter. */
export function overview(): Overview {
  if (cached) return cached
  const city = buildCity()
  const ppt = Math.min(1, 540 / Math.max(city.w, city.h))
  const canvas = pixToCanvas(paintOverview(city, { ppt })) as Overview['canvas']
  cached = { canvas, stride: 1 / ppt, w: city.w, h: city.h }
  return cached
}

export interface CityViewOpts {
  /** The centre of the view, in tiles. */
  cx: number
  cy: number
  /** How many tiles fit across the rect. */
  across: number
  /** Seconds, for clouds and haze. */
  t: number
  /** 0..1: altitude haze and drifting cloud. */
  haze?: number
}

/** Paints the city into a rect of a canvas, as seen from above. */
export function cityView(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, o: CityViewOpts): void {
  const ov = overview()
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.fillStyle = BAY
  ctx.fillRect(x, y, w, h)
  const k = w / o.across
  const sx = o.cx - w / 2 / k
  const sy = o.cy - h / 2 / k
  // The overview has a pixel for every few tiles: blown up (landing, a close map) it is smoothed, or it reads as static.
  ctx.imageSmoothingEnabled = k * ov.stride > 1.5
  ctx.drawImage(ov.canvas, x - sx * k, y - sy * k, (ov.canvas.width * ov.stride) * k, (ov.canvas.height * ov.stride) * k)
  ctx.imageSmoothingEnabled = false
  const haze = o.haze ?? 0
  if (haze > 0) {
    // Clouds below the wing: soft blobs drifting across, and a blue altitude haze on top.
    for (let i = 0; i < 9; i++) {
      const seed = i * 97.13
      const cx = x + ((((seed * 13.7 + o.t * (14 + (i % 3) * 6)) % (w * 1.6)) + w * 1.6) % (w * 1.6)) - w * 0.3
      const cy = y + ((seed * 7.31) % h)
      const r = (0.12 + ((i * 37) % 10) / 60) * w
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r)
      g.addColorStop(0, `rgba(255,255,255,${0.55 * haze})`)
      g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = g
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
    }
    ctx.fillStyle = `rgba(150,190,230,${0.22 * haze})`
    ctx.fillRect(x, y, w, h)
  }
  ctx.restore()
}
