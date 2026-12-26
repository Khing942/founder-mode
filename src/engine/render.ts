// Draws a map: the ground in cached chunks (painted at a resolution that suits the zoom, a few per
// frame, least recently used dropped first), then objects, buildings and people sorted by where they
// touch the ground, the time of day (darkness with pools of light, glowing windows), the fog, street
// and place names over it all, and name tags and speech bubbles. Zoomed far out, buildings come baked
// into the ground as roofs and only landmarks stand up.

import type { Actor } from './actors'
import { walkFrame } from './actors'
import { type Canvas, makeCanvas, pixToCanvas } from './art/canvas'
import { PERSON_H, PERSON_W, type Look, paintPerson } from './art/people'
import { Pix } from './art/pix'
import { hash, hashStr } from './math'
import { type GameMap, type MapLabel, TILE } from './types'

/** Drawables are indexed in cells of this many tiles. */
export const CELL_TILES = 16
const CELL_PX = CELL_TILES * TILE
/** Ground chunks are always this many canvas pixels square. */
const CHUNK_CANVAS = 256
/** Sprites at least this tall get a coverage mask (MASK px cells) so they turn see-through only where they cover the player. */
const MASK_MIN_H = 40
const MASK = 4
/** Below this zoom (CSS pixels per art pixel) the map shows roofs instead of buildings. */
export const MAP_ZOOM = 0.35
export const ZOOM_MIN = 0.2
export const ZOOM_MAX = 1.25
/** Map labels are indexed in cells this many map pixels square. */
const LABEL_CELL = 64 * TILE
/** Plate, rim and letters for each kind of name: streets (big ones bluer), parks green, landmarks warm. */
const LABEL_STYLE = {
  road: { plate: 'rgba(26, 42, 84, 0.92)', rim: 'rgba(170, 200, 255, 0.85)', text: '#ffffff' },
  street: { plate: 'rgba(22, 24, 36, 0.9)', rim: 'rgba(255, 255, 255, 0.6)', text: '#ffffff' },
  park: { plate: 'rgba(20, 56, 32, 0.92)', rim: 'rgba(150, 230, 120, 0.9)', text: '#e8ffd8' },
  place: { plate: 'rgba(72, 36, 14, 0.92)', rim: 'rgba(255, 186, 90, 0.95)', text: '#ffe9c4' },
} as const

export interface Drawable {
  key: string
  /** Sprite top-left, map pixels. */
  x: number
  y: number
  w: number
  h: number
  /** Map y where it meets the ground (sort key). */
  base: number
  frames: number
  fps: number
  floor?: boolean
  paint(p: Pix, frame: number): void
  glow?(p: Pix, frame: number): void
  light?: { x: number; y: number; radius: number; color: string }
  /** Shown even zoomed far out (landmarks). */
  always?: boolean
  /** A flat colour to show until the sprite is painted (CSS colour). */
  placeholder?: string
  /** Draw only sprite columns x0..x1 (a slice of a sprite shared by several drawables, each sorted by its own base). */
  cut?: readonly [number, number]
}

/** Drawables found by cell: those whose base is in cell row `cy` and whose sprite spans column `cx`. */
export interface DrawableSource {
  inCell(cx: number, cy: number): readonly Drawable[]
  /** Everything that stays visible zoomed far out. */
  always(): readonly Drawable[]
}

export interface Lighting {
  /** 0 = full day, 1 = deepest night. */
  dark: number
  /** Colour wash for dawn and dusk. */
  tint?: string
  tintAlpha?: number
  /** 0..1 fog. */
  fog: number
  /** 0..1 drizzle: fine streaks and a grey sky. */
  rain?: number
  time: number
}

export interface VehicleSprite {
  key: string
  w: number
  h: number
  paint(p: Pix): void
  /** How far a rider's feet sit above the ground line (scooters, bikes). */
  lift: number
  /** Enclosed vehicles hide their driver; the sprite's centre sits on the actor's position. */
  enclosed?: boolean
  /** Turned between facings: a 2x2 matrix [a, b, c, d] applied about the sprite's centre. */
  skew?: readonly [number, number, number, number]
  /** Drawn already turned (a voxel model): the sprite pixel that sits on the actor's position. */
  anchor?: readonly [number, number]
}

/** Something drawn among the actors, sorted by its base: a parked scooter, a loose trash can. */
export interface Extra {
  key: string
  /** Sprite top-left, map pixels. */
  x: number
  y: number
  w: number
  h: number
  base: number
  paint(p: Pix): void
  alpha?: number
  /** Drawn lying on its side (knocked over). */
  tipped?: boolean
}

interface Item {
  base: number
  d: Drawable | null
  a: Actor | null
  e: Extra | null
}

/** Turns a plain list of drawables into a source. */
export function listSource(list: readonly Drawable[]): DrawableSource {
  const index = new Map<number, Drawable[]>()
  const always: Drawable[] = []
  for (const d of list) {
    if (d.always) always.push(d)
    const cx0 = Math.floor(d.x / CELL_PX)
    const cx1 = Math.floor((d.x + d.w) / CELL_PX)
    const cy = Math.floor(d.base / CELL_PX)
    for (let cx = cx0; cx <= cx1; cx++) {
      const k = cy * 8192 + cx
      const l = index.get(k)
      if (l) l.push(d)
      else index.set(k, [d])
    }
  }
  const none: Drawable[] = []
  return { inCell: (cx, cy) => index.get(cy * 8192 + cx) ?? none, always: () => always }
}

interface Cached {
  c: Canvas
  px: number
  /** Which MASK x MASK cells hold an opaque pixel (tall sprites only), row by row, `mw` cells a row. */
  mask?: Uint8Array
  mw?: number
}

export class Renderer {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  /** Device pixels per art pixel. */
  zoom = 1
  /** CSS pixels per art pixel (what the player chooses). */
  cssZoom = 1
  cam = { x: 0, y: 0 }
  private map: GameMap | null = null
  private chunks = new Map<string, Canvas>()
  private sprites = new Map<string, Cached>()
  private spritePx = 0
  private source: DrawableSource = listSource([])
  private floors: Drawable[] = []
  private dark: Canvas = makeCanvas(1, 1)
  private fogTex: Canvas | null = null
  private fogTint: { key: string; c: Canvas } | null = null
  /** Each label's width in its font at 100 px (cleared when the font arrives). */
  private labelWidth = new Map<MapLabel, number>()
  private labelIndex: { src: readonly MapLabel[]; cells: Map<number, MapLabel[]> } | null = null
  private labelPick: { l: MapLabel; key: number }[] = []
  private labelBoxes: number[] = []
  /** Tag widths at 100 px by text: players' (bold) and NPCs'. */
  private tagWidthP = new Map<string, number>()
  private tagWidthN = new Map<string, number>()
  /** Painted per new map, so we can show a loading veil until the first screen is ready. */
  pendingChunks = 0
  vehicleSprite: ((a: Actor) => VehicleSprite | null) | null = null
  /** Screen shake, map pixels, added to the camera for this frame. */
  shake = { x: 0, y: 0 }
  /** Drawn on the ground under everything that stands: skid marks. */
  underlay: ((ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number) => void) | null = null
  /** Drawn after the world and before the tags: searchlights, siren glows (gets the map-to-screen helpers). */
  overlay: ((ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number) => void) | null = null
  // Reused every frame so drawing allocates as little as possible.
  private items: Item[] = []
  private nItems = 0
  private seen = new Set<Drawable>()
  private lightList: { x: number; y: number; radius: number; color: string }[] = []
  /**
   * Night lights, painted in draw order on their own layer: each sprite first erases the lights it
   * stands in front of, then adds its own. Composited over the darkness, so a lit window behind a
   * building never shows through its roof.
   */
  private glowLayer: Canvas | null = null
  private glowCtx: CanvasRenderingContext2D | null = null
  private glowOn = false
  private order: number[] = []
  private budget = { ms: 0 }
  private spriteBudget = { ms: 0 }
  private force = { ms: 1 }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false })!
    // The canvas only gets the pixel font once it has loaded: widths measured before then are the fallback's.
    if (typeof document !== 'undefined' && document.fonts)
      for (const w of [400, 600, 700]) document.fonts.load(`${w} 16px "Pixelify Sans"`).then(
        () => {
          this.labelWidth.clear()
          this.tagWidthP.clear()
          this.tagWidthN.clear()
        },
        () => {},
      )
  }

  private get dpr(): number {
    return Math.min(window.devicePixelRatio || 1, 3)
  }

  /** Fits the canvas to its box at device resolution. */
  resize(): void {
    const dpr = this.dpr
    const w = Math.floor(this.canvas.clientWidth * dpr)
    const h = Math.floor(this.canvas.clientHeight * dpr)
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
    }
    this.zoom = this.cssZoom * dpr
  }

  /** Sets the zoom in CSS pixels per art pixel (clamped to 0.2..1.25 outdoors). */
  setZoom(z: number, min = ZOOM_MIN, max = ZOOM_MAX): number {
    this.cssZoom = Math.max(min, Math.min(max, z))
    this.zoom = this.cssZoom * this.dpr
    return this.cssZoom
  }

  setMap(map: GameMap, drawables: Drawable[] | DrawableSource): void {
    if (this.map?.id !== map.id) {
      // Keep the outdoors' chunks when stepping inside and back; drop other rooms'.
      for (const k of [...this.chunks.keys()]) if (!k.startsWith(`${map.id}|`) && this.chunks.size > 160) this.chunks.delete(k)
    }
    this.map = map
    this.source = Array.isArray(drawables) ? listSource(drawables) : (drawables as DrawableSource)
    this.floors = Array.isArray(drawables) ? drawables.filter((d) => d.floor) : []
  }

  get viewW(): number {
    return this.canvas.width / this.zoom
  }
  get viewH(): number {
    return this.canvas.height / this.zoom
  }

  /** Centres the camera on a point, keeping small maps centred and big ones inside their edges. */
  follow(x: number, y: number, dt: number): void {
    if (!this.map) return
    const mw = this.map.w * TILE
    const mh = this.map.h * TILE
    let tx = x - this.viewW / 2
    let ty = y - this.viewH / 2 - 16
    tx = mw <= this.viewW ? (mw - this.viewW) / 2 : Math.max(0, Math.min(mw - this.viewW, tx))
    ty = mh <= this.viewH ? (mh - this.viewH) / 2 : Math.max(0, Math.min(mh - this.viewH, ty))
    const k = dt < 0 ? 1 : 1 - Math.exp(-dt * 10)
    this.cam.x += (tx - this.cam.x) * k
    this.cam.y += (ty - this.cam.y) * k
  }

  screenToMap(sx: number, sy: number): [number, number] {
    const dpr = this.canvas.width / this.canvas.clientWidth
    return [this.cam.x + (sx * dpr) / this.zoom, this.cam.y + (sy * dpr) / this.zoom]
  }

  mapToScreen(x: number, y: number): [number, number] {
    const dpr = this.canvas.width / this.canvas.clientWidth
    return [((x - this.cam.x) * this.zoom) / dpr, ((y - this.cam.y) * this.zoom) / dpr]
  }

  /** A cached sprite, painted now if the frame's budget allows (null: show the placeholder). */
  private sprite(key: string, w: number, h: number, paint: (p: Pix) => void, budget: { ms: number }, force = false): Canvas | null {
    return this.cached(key) ?? this.make(key, w, h, paint, budget, force)
  }

  /** A cached sprite, marked recently used, or null. */
  private cached(key: string): Canvas | null {
    const hit = this.sprites.get(key)
    if (!hit) return null
    this.sprites.delete(key)
    this.sprites.set(key, hit)
    return hit.c
  }

  private make(key: string, w: number, h: number, paint: (p: Pix) => void, budget: { ms: number }, force = false): Canvas | null {
    if (!force && budget.ms <= 0) return null
    const t = performance.now()
    const p = new Pix(w, h)
    paint(p)
    const c = pixToCanvas(p)
    const entry: Cached = { c, px: w * h }
    if (h >= MASK_MIN_H) {
      const mw = Math.ceil(w / MASK)
      const mask = new Uint8Array(mw * Math.ceil(h / MASK))
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) if (p.data[y * w + x]! >>> 24 > 128) mask[((y / MASK) | 0) * mw + ((x / MASK) | 0)] = 1
      entry.mask = mask
      entry.mw = mw
    }
    budget.ms -= performance.now() - t
    this.sprites.set(key, entry)
    this.spritePx += w * h
    // Keep about 24M pixels of sprites (roughly 100 MB).
    if (this.spritePx > 24e6)
      for (const [k, v] of this.sprites) {
        this.sprites.delete(k)
        this.spritePx -= v.px
        if (this.spritePx < 18e6) break
      }
    return c
  }

  /** Detail level for the zoom: 0 paints a tile at 32 px, 1 at 16, 2 at 8, 3 at 4. */
  private lod(): number {
    return Math.max(0, Math.min(3, Math.round(Math.log2(1 / this.zoom))))
  }

  private chunk(level: number, roofs: boolean, cx: number, cy: number, frame: number, budget: { ms: number }): Canvas | null {
    const map = this.map!
    const key = `${map.id}|${level}|${roofs ? 1 : 0}|${cx}|${cy}|${frame}`
    const c = this.chunks.get(key)
    if (c) {
      this.chunks.delete(key)
      this.chunks.set(key, c)
      return c
    }
    if (budget.ms <= 0) return null
    const t = performance.now()
    const step = 1 << level
    const span = CHUNK_CANVAS * step
    const p = new Pix(CHUNK_CANVAS, CHUNK_CANVAS)
    const g = map.ground as GameMap['ground'] & { paintScaled?: (p: Pix, x: number, y: number, step: number, frame: number, roofs: boolean) => void }
    if (g.paintScaled) g.paintScaled(p, cx * span, cy * span, step, frame, roofs)
    else map.ground.paint(p, cx * span, cy * span, frame)
    const out = pixToCanvas(p)
    budget.ms -= performance.now() - t
    this.chunks.set(key, out)
    // About 300 chunks of 256 KB each.
    while (this.chunks.size > 300) this.chunks.delete(this.chunks.keys().next().value!)
    return out
  }

  private lookKeys = new WeakMap<Look, string>()

  private personKey(look: Look): string {
    let k = this.lookKeys.get(look)
    if (k === undefined) {
      k = String(hashStr(JSON.stringify(look)))
      this.lookKeys.set(look, k)
    }
    return k
  }

  draw(actors: readonly Actor[], now: number, light: Lighting, focus?: Actor, extras: readonly Extra[] = []): void {
    const map = this.map
    const ctx = this.ctx
    ctx.imageSmoothingEnabled = false
    const voidColor = map?.void ? `#${(map.void & 0xffffff).toString(16).padStart(6, '0').replace(/(..)(..)(..)/, '$3$2$1')}` : '#16141c'
    ctx.fillStyle = voidColor
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    if (!map) return
    const z = this.zoom
    const camX = Math.round((this.cam.x + this.shake.x) * z) / z
    const camY = Math.round((this.cam.y + this.shake.y) * z) / z
    const vw = this.viewW
    const vh = this.viewH
    const sx = (x: number) => Math.round((x - camX) * z)
    const sy = (y: number) => Math.round((y - camY) * z)
    const budget = this.budget
    budget.ms = 9
    const mapView = map.outdoor && this.cssZoom < MAP_ZOOM

    if (map.backdrop) this.drawBackdrop(map.backdrop, budget)

    // Ground: chunks at the zoom's detail level, nearest the centre first.
    // The zoomed-out map needs less detail than the street view.
    const level = map.outdoor ? Math.min(3, this.lod() + (mapView ? 1 : 0)) : 0
    const span = CHUNK_CANVAS << level
    const frameAnim = level === 0 ? Math.floor(now / 380) % 4 : 0
    const cx0 = Math.floor(camX / span)
    const cy0 = Math.floor(camY / span)
    const cx1 = Math.floor((camX + vw) / span)
    const cy1 = Math.floor((camY + vh) / span)
    let pending = 0
    const order = this.order
    order.length = 0
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) order.push(cx, cy)
    const midX = (cx0 + cx1) / 2
    const midY = (cy0 + cy1) / 2
    // Nearest the centre first (a small insertion sort over pairs; a screen has a few dozen chunks).
    for (let i = 2; i < order.length; i += 2) {
      const ax = order[i]!
      const ay = order[i + 1]!
      const da = (ax - midX) ** 2 + (ay - midY) ** 2
      let j = i - 2
      while (j >= 0 && (order[j]! - midX) ** 2 + (order[j + 1]! - midY) ** 2 > da) {
        order[j + 2] = order[j]!
        order[j + 3] = order[j + 1]!
        j -= 2
      }
      order[j + 2] = ax
      order[j + 3] = ay
    }
    const dz = span * z
    // Just arrived (a ride, a door): nothing here is painted yet. A coarse pass first, a chunk two levels up
    // covering sixteen of these, so the ground shows at once, soft, instead of black squares.
    const up = Math.min(3, level + 2) - level
    if (up > 0)
      for (let i = 0; i < order.length && budget.ms > 0; i += 2) {
        const cx = order[i]!
        const cy = order[i + 1]!
        if (cx < 0 || cy < 0 || cx * span > map.w * TILE || cy * span > map.h * TILE) continue
        if (this.chunks.has(`${map.id}|${level}|${mapView ? 1 : 0}|${cx}|${cy}|0`) || this.chunks.has(`${map.id}|${level + up}|${mapView ? 1 : 0}|${cx >> up}|${cy >> up}|0`)) continue
        this.chunk(level + up, mapView, cx >> up, cy >> up, 0, budget)
      }
    for (let i = 0; i < order.length; i += 2) {
      const cx = order[i]!
      const cy = order[i + 1]!
      if (cx < 0 || cy < 0 || cx * span > map.w * TILE || cy * span > map.h * TILE) continue
      const animated = level === 0 && map.ground.animated(cx * span, cy * span, span, span)
      let c = this.chunk(level, mapView, cx, cy, animated ? frameAnim : 0, budget) ?? (animated ? (this.chunks.get(`${map.id}|0|0|${cx}|${cy}|0`) ?? null) : null)
      if (c) {
        ctx.drawImage(c as CanvasImageSource, sx(cx * span), sy(cy * span), Math.ceil(dz), Math.ceil(dz))
        continue
      }
      pending++
      // Meanwhile, a coarser chunk that covers this one, if there is one.
      for (let up = 1; up <= 3 && !c; up++) {
        const l = level + up
        if (l > 3) break
        const pcx = cx >> up
        const pcy = cy >> up
        c = this.chunks.get(`${map.id}|${l}|${mapView ? 1 : 0}|${pcx}|${pcy}|0`) ?? null
        if (c) {
          const part = CHUNK_CANVAS >> up
          ctx.drawImage(c as CanvasImageSource, (cx - (pcx << up)) * part, (cy - (pcy << up)) * part, part, part, sx(cx * span), sy(cy * span), Math.ceil(dz), Math.ceil(dz))
        }
      }
    }
    // Warm the ring just outside the view.
    for (let cy = cy0 - 1; cy <= cy1 + 1 && budget.ms > 0; cy++)
      for (let cx = cx0 - 1; cx <= cx1 + 1 && budget.ms > 0; cx++) {
        if (cx < 0 || cy < 0 || cx * span > map.w * TILE || cy * span > map.h * TILE) continue
        this.chunk(level, mapView, cx, cy, 0, budget)
      }
    this.pendingChunks = pending

    // Floor things, then everything that stands, by base.
    this.nItems = 0
    const lights = this.lightList
    lights.length = 0
    this.spriteBudget.ms = 7
    this.glowOn = light.dark > 0.15 && !mapView
    if (this.glowOn) {
      if (!this.glowLayer || this.glowLayer.width !== this.canvas.width || this.glowLayer.height !== this.canvas.height) {
        this.glowLayer = makeCanvas(this.canvas.width, this.canvas.height)
        this.glowCtx = this.glowLayer.getContext('2d') as CanvasRenderingContext2D
      }
      this.glowCtx!.globalCompositeOperation = 'source-over'
      this.glowCtx!.clearRect(0, 0, this.canvas.width, this.canvas.height)
    }
    const visible = (d: Drawable) => !(d.x > camX + vw || d.x + d.w < camX || d.y > camY + vh || d.y + d.h < camY)
    for (const d of this.floors) if (visible(d)) this.drawD(d, now, light, focus, mapView, sx, sy, z)
    if (mapView) {
      for (const d of this.source.always()) if (visible(d)) this.push(d.base, d, null, null)
    } else {
      const seen = this.seen
      seen.clear()
      const gx0 = Math.floor(camX / CELL_PX)
      const gx1 = Math.floor((camX + vw) / CELL_PX)
      const gy0 = Math.floor(camY / CELL_PX)
      const gy1 = Math.floor((camY + vh) / CELL_PX)
      for (let cy = gy0 - 1; cy <= gy1 + 40; cy++)
        for (let cx = gx0 - 1; cx <= gx1 + 1; cx++) {
          if (cx < 0 || cy < 0) continue
          for (const d of this.source.inCell(cx, cy)) {
            if (seen.has(d) || !visible(d)) continue
            seen.add(d)
            if (this.hidden?.(d)) continue
            if (d.floor) {
              this.drawD(d, now, light, focus, mapView, sx, sy, z)
              continue
            }
            this.push(d.base, d, null, null)
            if (d.light) lights.push(d.light)
          }
        }
    }
    if (this.underlay) {
      ctx.save()
      this.underlay(ctx, sx, sy, z)
      ctx.restore()
    }
    for (const a of actors) {
      if (a.hidden || a.x < camX - 160 || a.x > camX + vw + 160 || a.y < camY - 96 || a.y > camY + vh + 160) continue
      // Someone sitting is drawn over their chair (whose base is a little lower than their feet).
      this.push(a.pose === 'sit' ? a.y + 14 : a.y + (a.baseOff ?? 0), null, a, null)
    }
    if (!mapView) for (const e of extras) if (!(e.x > camX + vw || e.x + e.w < camX || e.y > camY + vh || e.y + e.h < camY)) this.push(e.base, null, null, e)
    const items = this.items
    const n = this.nItems
    // Insertion sort: the order barely changes from frame to frame, so this is close to linear.
    for (let i = 1; i < n; i++) {
      const it = items[i]!
      let j = i - 1
      while (j >= 0 && items[j]!.base > it.base) {
        items[j + 1] = items[j]!
        j--
      }
      items[j + 1] = it
    }
    // Buildings and tall props whose own pixels cover the player, found before drawing so every slice of a
    // building in front of them fades together (not just the slices over their body).
    this.fadeKeys.clear()
    if (focus && !focus.hidden)
      for (let i = 0; i < n; i++) {
        const d = items[i]!.d
        if (!d || d.floor || d.h < MASK_MIN_H || d.base <= focus.y + 2 || d.y >= focus.y - 8 || this.fadeKeys.has(d.key)) continue
        const c0 = d.cut ? d.cut[0] : 0
        const cw = d.cut ? d.cut[1] - d.cut[0] : d.w
        if (d.x + c0 >= focus.x + 9 || d.x + c0 + cw <= focus.x - 9) continue
        const frame = d.frames > 1 ? Math.floor((now / 1000) * d.fps) % d.frames : 0
        if (this.coversPlayer(frame ? `${d.key}#${frame}` : d.key, d, c0, cw, focus)) this.fadeKeys.add(d.key)
      }
    for (let i = 0; i < n; i++) {
      const it = items[i]!
      if (it.d) this.drawD(it.d, now, light, focus, mapView, sx, sy, z)
      else if (it.a) this.drawActor(it.a, sx, sy, z, now)
      else if (it.e) this.drawExtra(it.e, sx, sy, z)
    }
    // Still covered by something: the player's silhouette shows through on top.
    if (focus && this.covered && !focus.hidden) {
      const was = focus.alpha
      focus.alpha = 0.5
      this.drawActor(focus, sx, sy, z, now)
      focus.alpha = was
    }
    this.covered = false

    // Time of day.
    if (light.dark > 0.02) {
      const dw = Math.ceil(vw / 4)
      const dh = Math.ceil(vh / 4)
      const cw = Math.min(dw, 1024)
      const chh = Math.min(dh, 1024)
      const sc = cw / dw
      if (this.dark.width !== cw || this.dark.height !== chh) this.dark = makeCanvas(cw, chh)
      const d = this.dark.getContext('2d') as CanvasRenderingContext2D
      d.globalCompositeOperation = 'source-over'
      d.clearRect(0, 0, cw, chh)
      d.fillStyle = `rgba(7, 20, 17, ${0.68 * light.dark})`
      d.fillRect(0, 0, cw, chh)
      d.globalCompositeOperation = 'destination-out'
      for (const l of lights) {
        const x = ((l.x - camX) / 4) * sc
        const y = ((l.y - camY) / 4) * sc
        const r = ((l.radius * TILE) / 4) * sc
        const g = d.createRadialGradient(x, y, 0, x, y, r)
        g.addColorStop(0, 'rgba(0,0,0,0.85)')
        g.addColorStop(1, 'rgba(0,0,0,0)')
        d.fillStyle = g
        d.fillRect(x - r, y - r, r * 2, r * 2)
      }
      for (const a of actors)
        if (a.data?.lamp || (a.ride && a.data?.headlights)) {
          const x = ((a.x - camX) / 4) * sc
          const y = ((a.y - camY - 16) / 4) * sc
          const r = (a.ride ? 36 : 20) * sc
          const g = d.createRadialGradient(x, y, 0, x, y, r)
          g.addColorStop(0, 'rgba(0,0,0,0.5)')
          g.addColorStop(1, 'rgba(0,0,0,0)')
          d.fillStyle = g
          d.fillRect(x - r, y - r, r * 2, r * 2)
        }
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(this.dark as CanvasImageSource, 0, 0, dw * 4 * z, dh * 4 * z)
      ctx.globalCompositeOperation = 'lighter'
      for (const l of lights) {
        const x = sx(l.x)
        const y = sy(l.y)
        const r = l.radius * TILE * z * 0.6
        const g = ctx.createRadialGradient(x, y, 0, x, y, r)
        g.addColorStop(0, l.color)
        g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.globalAlpha = 0.25 * light.dark
        ctx.fillStyle = g
        ctx.fillRect(x - r, y - r, r * 2, r * 2)
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      ctx.imageSmoothingEnabled = false
      if (this.glowOn && this.glowLayer) {
        ctx.globalAlpha = Math.min(1, light.dark * 1.3)
        ctx.drawImage(this.glowLayer as CanvasImageSource, 0, 0)
      }
      ctx.globalAlpha = 1
    }
    if (light.tint && light.tintAlpha) {
      ctx.globalCompositeOperation = 'soft-light'
      ctx.fillStyle = light.tint
      ctx.globalAlpha = light.tintAlpha
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }
    if (light.fog > 0.02 && map.outdoor) this.drawFog(light.fog, light.time, camX, camY, z, light.dark)
    if ((light.rain ?? 0) > 0.02 && map.outdoor) this.drawRain(light.rain!, light.time, camX, camY, z, light.dark)
    if (map.labels && map.outdoor) this.drawLabels(map.labels, camX, camY, vw, vh, sx, sy, focus)
    if (this.overlay) {
      ctx.save()
      this.overlay(ctx, sx, sy, z)
      ctx.restore()
    }
    this.drawTags(actors, now, sx, sy)
  }

  /** Set while drawing when something in front covers the player. */
  private covered = false
  /** Drawables (by key) that cover the player this frame. */
  private fadeKeys = new Set<string>()

  /** Static drawables to leave out (things the game has taken over and draws itself). */
  hidden: ((d: Drawable) => boolean) | null = null

  /** Screen rects (canvas px) the page's HUD covers: speech bubbles stay out from under them. */
  keepOut: { x: number; y: number; w: number; h: number }[] = []

  private push(base: number, d: Drawable | null, a: Actor | null, e: Extra | null): void {
    let it = this.items[this.nItems]
    if (!it) {
      it = { base, d, a, e }
      this.items.push(it)
    } else {
      it.base = base
      it.d = d
      it.a = a
      it.e = e
    }
    this.nItems++
  }

  private drawD(d: Drawable, now: number, light: Lighting, focus: Actor | undefined, mapView: boolean, sx: (x: number) => number, sy: (y: number) => number, z: number): void {
    const ctx = this.ctx
    const frame = d.frames > 1 ? Math.floor((now / 1000) * d.fps) % d.frames : 0
    const key = frame ? `${d.key}#${frame}` : d.key
    const c = this.cached(key) ?? this.make(key, d.w, d.h, (p) => d.paint(p, frame), this.spriteBudget, d.always)
    // Edges from the same rounding as neighbours' edges, so sprites tile without seams or wobble.
    // A slice (cut) draws only its own columns of the shared sprite.
    const c0 = d.cut ? d.cut[0] : 0
    const cw = d.cut ? d.cut[1] - d.cut[0] : d.w
    const X = sx(d.x + c0)
    const Y = sy(d.y)
    const Wd = sx(d.x + c0 + cw) - X
    const Hd = sy(d.y + d.h) - Y
    if (!c) {
      if (d.placeholder && !d.cut) {
        ctx.fillStyle = d.placeholder
        ctx.fillRect(X, Y, Wd, Hd)
      }
      return
    }
    let alpha = 1
    // In front of the player (its foot further down the screen) and covering them with its own pixels: see
    // through it. Standing beside a building, or in the open notch of an odd-shaped one, leaves it solid.
    if (focus && d.base > focus.y + 2 && this.fadeKeys.has(d.key)) {
      alpha = 0.34
      this.covered = true
    }
    if (alpha < 1) ctx.globalAlpha = alpha
    ctx.imageSmoothingEnabled = z < 0.95
    ctx.drawImage(c as CanvasImageSource, c0, 0, cw, d.h, X, Y, Wd, Hd)
    ctx.imageSmoothingEnabled = false
    if (alpha < 1) ctx.globalAlpha = 1
    if (this.glowOn && !mapView && light.dark > 0.15) {
      const g = this.glowCtx!
      g.imageSmoothingEnabled = z < 0.95
      // Whatever this sprite covers, its lights are hidden; then its own lights go on.
      g.globalCompositeOperation = 'destination-out'
      g.drawImage(c as CanvasImageSource, c0, 0, cw, d.h, X, Y, Wd, Hd)
      if (d.glow) {
        const gk = `${d.key}#${frame}|glow`
        const gc = this.cached(gk) ?? this.make(gk, d.w, d.h, (p) => d.glow!(p, frame), this.spriteBudget)
        g.globalCompositeOperation = 'source-over'
        if (gc) g.drawImage(gc as CanvasImageSource, c0, 0, cw, d.h, X, Y, Wd, Hd)
      }
    }
  }

  /** Whether a drawn sprite's opaque pixels (within its slice) hide a good part of the player's body. */
  private coversPlayer(key: string, d: Drawable, c0: number, cw: number, focus: Actor): boolean {
    const hit = this.sprites.get(key)
    if (!hit?.mask) return false
    const mw = hit.mw!
    const mh = hit.mask.length / mw
    // The body: a little narrower than the sprite, from the feet up to the top of the head.
    const x0 = Math.max(c0, focus.x - 9 - d.x)
    const x1 = Math.min(c0 + cw, focus.x + 9 - d.x)
    const y0 = Math.max(0, focus.y - PERSON_H + 6 - d.y)
    const y1 = Math.min(d.h, focus.y - 2 - d.y)
    if (x1 <= x0 || y1 <= y0) return false
    let n = 0
    let on = 0
    for (let cy = Math.floor(y0 / MASK); cy < Math.min(mh, Math.ceil(y1 / MASK)); cy++)
      for (let cx = Math.floor(x0 / MASK); cx < Math.min(mw, Math.ceil(x1 / MASK)); cx++) {
        n++
        on += hit.mask[cy * mw + cx]!
      }
    return on >= Math.max(2, n * 0.2)
  }

  private drawExtra(e: Extra, sx: (x: number) => number, sy: (y: number) => number, z: number): void {
    const ctx = this.ctx
    const c = this.sprite(e.key, e.w, e.h, e.paint, this.force, true)
    if (!c) return
    if (e.alpha !== undefined && e.alpha < 1) ctx.globalAlpha = Math.max(0, e.alpha)
    ctx.imageSmoothingEnabled = z < 0.95
    if (e.tipped) {
      ctx.save()
      ctx.translate(sx(e.x + e.w / 2), sy(e.y + e.h))
      ctx.rotate(Math.PI / 2)
      ctx.drawImage(c as CanvasImageSource, Math.round(-e.h * z), Math.round((-e.w / 2) * z), Math.round(e.w * z), Math.round(e.h * z))
      ctx.restore()
    } else ctx.drawImage(c as CanvasImageSource, sx(e.x), sy(e.y), Math.round(e.w * z), Math.round(e.h * z))
    ctx.imageSmoothingEnabled = false
    ctx.globalAlpha = 1
  }

  private drawBackdrop(b: NonNullable<GameMap['backdrop']>, budget: { ms: number }): void {
    const c = this.sprite(`bd|${b.key}`, b.w, b.h, b.paint, budget, true)
    if (!c) return
    const ctx = this.ctx
    const W = this.canvas.width
    const H = this.canvas.height
    const s = Math.max(W / b.w, H / b.h)
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(c as CanvasImageSource, (W - b.w * s) / 2, (H - b.h * s) / 2, b.w * s, b.h * s)
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = 'rgba(20, 18, 34, 0.42)'
    ctx.fillRect(0, 0, W, H)
  }

  /** The labels near the view: by cell of LABEL_CELL map px, built once per list. */
  private labelCells(labels: readonly MapLabel[]): Map<number, MapLabel[]> {
    if (this.labelIndex?.src === labels) return this.labelIndex.cells
    const cells = new Map<number, MapLabel[]>()
    for (const l of labels) {
      const k = Math.floor(l.y / LABEL_CELL) * 8192 + Math.floor(l.x / LABEL_CELL)
      const c = cells.get(k)
      if (c) c.push(l)
      else cells.set(k, [l])
    }
    this.labelIndex = { src: labels, cells }
    return cells
  }

  /**
   * Street names on plates along their streets like street signs, parks on green plates, landmarks on
   * warm ones, neighbourhoods in big capitals; never overlapping (the nearest the middle of the screen
   * win), drawn over the city after the night and the fog so they always read, and faint where they
   * would cover the player.
   */
  private drawLabels(labels: readonly MapLabel[], camX: number, camY: number, vw: number, vh: number, sx: (x: number) => number, sy: (y: number) => number, focus?: Actor): void {
    const ctx = this.ctx
    const dpr = this.canvas.width / this.canvas.clientWidth
    const cz = this.cssZoom
    const far = cz < MAP_ZOOM
    const pad = 240
    const cells = this.labelCells(labels)
    const pick = this.labelPick
    let n = 0
    const midX = camX + vw / 2
    const midY = camY + vh / 2
    const gx0 = Math.floor((camX - pad) / LABEL_CELL)
    const gx1 = Math.floor((camX + vw + pad) / LABEL_CELL)
    const gy0 = Math.floor((camY - pad) / LABEL_CELL)
    const gy1 = Math.floor((camY + vh + pad) / LABEL_CELL)
    for (let gy = gy0; gy <= gy1; gy++)
      for (let gx = gx0; gx <= gx1; gx++) {
        const list = cells.get(gy * 8192 + gx)
        if (!list) continue
        for (const l of list) {
          if (l.x < camX - pad || l.x > camX + vw + pad || l.y < camY - pad || l.y > camY + vh + pad) continue
          const kind = labelKind(l)
          const r = l.rank
          const shown =
            kind === 'street' ? cz >= (r <= 1 ? 0.2 : r === 2 ? 0.26 : 0.33) : kind === 'hood' ? r === 0 || cz >= 0.4 : kind === 'park' ? cz >= (r <= 1 ? 0.2 : 0.33) : cz >= (r <= 1 ? 0.24 : 0.4)
          if (!shown) continue
          // Zoomed out the neighbourhoods and the big names come first. Close in, the names nearest the
          // player win: streets and places, then small streets and parks, then neighbourhoods.
          const d2 = (l.x - midX) ** 2 + (l.y - midY) ** 2
          let p = pick[n]
          if (!p) pick.push((p = { l, key: 0 }))
          p.l = l
          p.key = far
            ? (kind === 'hood' ? 0 : r <= 1 && kind !== 'street' ? 1 : kind === 'street' ? 1 + Math.min(r, 3) : 4) * 1e12 + d2
            : d2 * (kind === 'hood' ? 3 : (kind === 'street' && r <= 2) || kind === 'place' ? 1 : 1.8)
          n++
        }
      }
    pick.length = n
    pick.sort(byKey)
    // The player's box on screen: labels over it go faint.
    let fx0 = 1
    let fx1 = 0
    let fy0 = 0
    let fy1 = 0
    if (focus && !focus.hidden) {
      fx0 = sx(focus.x - 14)
      fx1 = sx(focus.x + 14)
      fy0 = sy(focus.y - PERSON_H)
      fy1 = sy(focus.y + 2)
    }
    const boxes = this.labelBoxes
    boxes.length = 0
    const gap = 3 * dpr
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (let i = 0; i < n; i++) {
      const l = pick[i]!.l
      const kind = labelKind(l)
      const r = l.rank
      const css =
        kind === 'street' ? (r <= 1 ? 19 : r === 2 ? 17 : 15) : kind === 'hood' ? (far ? 22 : r === 0 ? 30 : 28) : kind === 'park' ? (r <= 1 ? 19 : 16) : r <= 1 ? 18 : 16
      const size = Math.round(css * (far && kind !== 'hood' ? 0.85 : 1) * dpr)
      const weight = kind === 'street' && r === 3 ? 600 : 700
      const text = kind === 'hood' ? l.text.toUpperCase() : l.text
      // Widths are measured once per label at 100 px and scaled (the font's widths scale linearly).
      let w100 = this.labelWidth.get(l)
      if (w100 === undefined) {
        ctx.font = `${weight} 100px "Pixelify Sans", monospace`
        w100 = ctx.measureText(text).width
        this.labelWidth.set(l, w100)
      }
      const tw = (w100 * size) / 100
      const plate = kind !== 'hood'
      const pw = Math.round(tw + (plate ? size * 0.9 : 0))
      const ph = Math.round(plate ? size * 1.45 : size * 1.1)
      if (l.room > 0 && l.room * this.zoom < pw + 6 * dpr) continue
      const x = sx(l.x)
      const y = sy(l.y)
      const c = Math.abs(Math.cos(l.angle))
      const s = Math.abs(Math.sin(l.angle))
      const hw = (pw * c + ph * s) / 2 + gap
      const hh = (pw * s + ph * c) / 2 + gap
      let clear = true
      for (let b = 0; b < boxes.length && clear; b += 4) if (boxes[b]! < x + hw && boxes[b + 2]! > x - hw && boxes[b + 1]! < y + hh && boxes[b + 3]! > y - hh) clear = false
      if (!clear) continue
      boxes.push(x - hw, y - hh, x + hw, y + hh)
      const overPlayer = fx0 < x + hw && fx1 > x - hw && fy0 < y + hh && fy1 > y - hh
      ctx.globalAlpha = overPlayer ? 0.3 : kind === 'hood' && !far ? 0.9 : 1
      ctx.font = `${weight} ${size}px "Pixelify Sans", monospace`
      ctx.translate(x, y)
      if (l.angle) ctx.rotate(l.angle)
      if (plate) {
        // A sign: a dark plate, a bright rim one device pixel in, the name in the middle.
        const st = kind === 'street' ? (r <= 1 ? LABEL_STYLE.road : LABEL_STYLE.street) : kind === 'park' ? LABEL_STYLE.park : LABEL_STYLE.place
        const px = -Math.round(pw / 2)
        const py = -Math.round(ph / 2)
        const rim = Math.max(1, Math.round(dpr))
        ctx.fillStyle = 'rgba(8, 6, 14, 0.55)'
        ctx.fillRect(px + rim, py + rim, pw, ph)
        ctx.fillStyle = st.plate
        ctx.fillRect(px, py, pw, ph)
        ctx.strokeStyle = st.rim
        ctx.lineWidth = rim
        ctx.strokeRect(px + rim * 1.5, py + rim * 1.5, pw - rim * 3, ph - rim * 3)
        ctx.fillStyle = st.text
        ctx.fillText(text, 0, Math.round(size * 0.06))
      } else {
        ctx.lineWidth = Math.max(3, Math.round(5 * dpr))
        ctx.strokeStyle = 'rgba(20, 14, 30, 0.92)'
        ctx.strokeText(text, 0, 0)
        ctx.fillStyle = '#ffe9b0'
        ctx.fillText(text, 0, 0)
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
    }
    ctx.globalAlpha = 1
    ctx.restore()
  }

  private drawActor(a: Actor, sx: (x: number) => number, sy: (y: number) => number, z: number, now: number): void {
    const ctx = this.ctx
    const veh = a.ride && this.vehicleSprite ? this.vehicleSprite(a) : null
    const faded = a.alpha !== undefined && a.alpha < 1
    if (faded) ctx.globalAlpha = Math.max(0, a.alpha!)
    ctx.imageSmoothingEnabled = z < 0.95
    if (veh?.enclosed) {
      const vc = this.cached(veh.key) ?? this.make(veh.key, veh.w, veh.h, veh.paint, this.force, true)!
      if (a.clip) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(sx(a.clip[0]), 0, sx(a.clip[1]) - sx(a.clip[0]), this.canvas.height)
        ctx.clip()
      }
      const k = veh.skew
      if (veh.anchor) ctx.drawImage(vc as CanvasImageSource, sx(a.x - veh.anchor[0]), sy(a.y - veh.anchor[1]), Math.round(veh.w * z), Math.round(veh.h * z))
      else if (k) {
        // Turned between facings: the matrix keeps the ground footprint on the road's line.
        ctx.setTransform(k[0], k[1], k[2], k[3], sx(a.x), sy(a.y))
        ctx.drawImage(vc as CanvasImageSource, Math.round((-veh.w / 2) * z), Math.round((-veh.h / 2) * z), Math.round(veh.w * z), Math.round(veh.h * z))
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      } else ctx.drawImage(vc as CanvasImageSource, sx(a.x - veh.w / 2), sy(a.y - veh.h / 2), Math.round(veh.w * z), Math.round(veh.h * z))
      if (a.clip) ctx.restore()
      ctx.imageSmoothingEnabled = false
      if (faded) ctx.globalAlpha = 1
      return
    }
    let lift = 0
    // A scooter or bike: behind its rider, except coming towards us, when the bars and basket are in front.
    const vehFront = !!veh && a.dir === 0
    const drawVeh = () => {
      const vc = this.cached(veh!.key) ?? this.make(veh!.key, veh!.w, veh!.h, veh!.paint, this.force, true)!
      ctx.drawImage(vc as CanvasImageSource, sx(a.x - veh!.w / 2), sy(a.y - veh!.h + 4), Math.round(veh!.w * z), Math.round(veh!.h * z))
    }
    if (veh) {
      if (!vehFront) drawVeh()
      lift = veh.lift
    }
    const pose = a.pose
    const down = a.fallen !== undefined && a.fallen > now
    const frame = down ? 0 : pose === 'swim' ? Math.floor(a.walk * 3) % 4 : a.ride ? 0 : walkFrame(a)
    const dir = down ? 0 : a.dir
    const key = `p|${this.personKey(a.look)}|${pose}|${dir}|${frame}`
    const c = this.cached(key) ?? this.make(key, PERSON_W, PERSON_H, (p) => paintPerson(p, a.look, dir, frame, pose), this.force, true)!
    if (down) {
      // Knocked flat (cartoon style): lying on the ground with their feet where they stood.
      ctx.save()
      ctx.translate(sx(a.x), sy(a.y))
      ctx.rotate(-Math.PI / 2)
      ctx.drawImage(c as CanvasImageSource, Math.round(-10 * z), Math.round(-32 * z), Math.round(PERSON_W * z), Math.round(PERSON_H * z))
      ctx.restore()
    } else {
      // Staggering after a knock: a quick sway.
      const sway = a.wobble !== undefined && a.wobble > now ? Math.sin(now / 45) * 3 * ((a.wobble - now) / 600) : 0
      ctx.drawImage(c as CanvasImageSource, sx(a.x - PERSON_W / 2 + sway), sy(a.y - PERSON_H + 4 - lift), Math.round(PERSON_W * z), Math.round(PERSON_H * z))
    }
    if (vehFront) drawVeh()
    ctx.imageSmoothingEnabled = false
    if (faded) ctx.globalAlpha = 1
  }

  private drawTags(actors: readonly Actor[], now: number, sx: (x: number) => number, sy: (y: number) => number): void {
    const ctx = this.ctx
    const dpr = this.canvas.width / this.canvas.clientWidth
    const fs = Math.round(11 * dpr)
    ctx.textAlign = 'center'
    // Two passes: every name tag first, then every bubble, so a neighbour's tag never covers a line.
    // Tags and bubbles that would land on one already drawn move up out of its way; the same line
    // said by two people at once is drawn once; a bubble that would sit under the HUD is left out.
    const at = (a: Actor): [number, number] | null => {
      if (a.hidden || (!a.tag && !a.bubble)) return null
      const x = sx(a.x)
      const y = sy(a.y - PERSON_H + 2)
      return y < -40 || y > this.canvas.height + 40 || x < -200 || x > this.canvas.width + 200 ? null : [x, y]
    }
    type Box = { x: number; y: number; w: number; h: number; text?: string }
    const hits = (r: Box, list: readonly Box[]) => list.find((o) => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y)
    /** Moves a box up past whatever it overlaps (a few times at most). */
    const settle = (r: Box, list: Box[]) => {
      for (let i = 0; i < 4; i++) {
        const o = hits(r, list)
        if (!o) break
        r.y = o.y - r.h - 2 * dpr
      }
      return r
    }
    const tags: Box[] = []
    const tagTop = new Map<Actor, number>()
    // Players' tags first and bigger: bold on a solid plate rimmed in their colour, with a notch down
    // to the head. NPCs' role tags settle round them, smaller and plainer.
    const pfs = Math.round(15 * dpr)
    const nfs = Math.round(12 * dpr)
    const rim = Math.max(1, Math.round(dpr))
    ctx.textBaseline = 'middle'
    for (let pass = 0; pass < 2; pass++) {
      const big = pass === 0
      const tfs = big ? pfs : nfs
      ctx.font = `${big ? 700 : 600} ${tfs}px "Pixelify Sans", monospace`
      const widths = big ? this.tagWidthP : this.tagWidthN
      for (const a of actors) {
        if (!a.tag || !!a.player !== big) continue
        const p = at(a)
        if (!p) continue
        const [x, y] = p
        let w100 = widths.get(a.tag)
        if (w100 === undefined) {
          w100 = (ctx.measureText(a.tag).width * 100) / tfs
          if (widths.size > 2000) widths.clear()
          widths.set(a.tag, w100)
        }
        const w = Math.round((w100 * tfs) / 100 + (big ? 14 : 8) * dpr)
        const h = Math.round(tfs + (big ? 8 : 4) * dpr)
        const r = settle({ x: Math.round(x - w / 2), y: Math.round(y - h - (big ? 6 : 2) * dpr), w, h }, tags)
        tags.push(r)
        tagTop.set(a, r.y)
        const col = a.tagColor ?? '#ffffff'
        const ty = r.y + Math.round(r.h / 2 + tfs * 0.06)
        if (big) {
          ctx.fillStyle = 'rgba(8, 6, 16, 0.6)'
          ctx.fillRect(r.x + rim, r.y + rim, r.w, r.h)
          ctx.fillStyle = 'rgba(7, 20, 17, 0.92)'
          ctx.fillRect(r.x, r.y, r.w, r.h)
          ctx.strokeStyle = col
          ctx.lineWidth = rim
          ctx.strokeRect(r.x + rim / 2, r.y + rim / 2, r.w - rim, r.h - rim)
          if (r.y + r.h < y) {
            ctx.fillStyle = col
            ctx.beginPath()
            ctx.moveTo(x - 4 * dpr, r.y + r.h)
            ctx.lineTo(x, r.y + r.h + 4 * dpr)
            ctx.lineTo(x + 4 * dpr, r.y + r.h)
            ctx.fill()
          }
          ctx.fillStyle = '#000000'
          ctx.fillText(a.tag, x + rim, ty + rim)
        } else {
          ctx.fillStyle = 'rgba(16, 14, 24, 0.72)'
          ctx.fillRect(r.x, r.y, r.w, r.h)
        }
        ctx.fillStyle = col
        ctx.fillText(a.tag, x, ty)
      }
    }
    ctx.textBaseline = 'bottom'
    const bubbles: Box[] = []
    // Players' lines (chat) first and bigger, in a heavier frame; then what NPCs say.
    const pbs = Math.round(14 * dpr)
    for (let pass = 0; pass < 2; pass++) {
      const big = pass === 0
      const bfs = big ? pbs : fs
      ctx.font = big ? `600 ${bfs}px "Pixelify Sans", monospace` : `${bfs}px "Pixelify Sans", monospace`
      for (const a of actors) {
        if (!!a.player !== big) continue
        const p = a.bubble && a.bubble.until > now ? at(a) : null
        if (!p || !a.bubble) continue
        const [x, y] = p
        const text = a.bubble.text.length > 90 ? `${a.bubble.text.slice(0, 88)}…` : a.bubble.text
        const lines = wrap(ctx, text, (big ? 220 : 180) * dpr)
        const lh = bfs + 2 * dpr
        const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + (big ? 16 : 12) * dpr
        const bh = lines.length * lh + (big ? 10 : 8) * dpr
        const top = tagTop.get(a) ?? y
        // Inside the screen: a bubble by the edge slides in, its tail still pointing at the speaker.
        const edge = 4 * dpr
        const bx = Math.max(edge, Math.min(ctx.canvas.width - Math.round(bw) - edge, Math.round(x - bw / 2)))
        const r: Box = { x: bx, y: Math.max(edge, Math.round(top - bh - 6 * dpr)), w: Math.round(bw), h: Math.round(bh), text }
        const same = hits(r, bubbles)
        if (same?.text === text) continue
        settle(r, bubbles)
        if (hits(r, this.keepOut)) continue
        bubbles.push(r)
        const by = r.y
        ctx.fillStyle = '#fffdf6'
        ctx.strokeStyle = '#1c1626'
        ctx.lineWidth = Math.max(1, Math.round((big ? 2 : 1) * dpr))
        ctx.beginPath()
        ctx.rect(r.x, by, r.w, r.h)
        ctx.fill()
        ctx.stroke()
        const tx = Math.max(r.x + 6 * dpr, Math.min(r.x + r.w - 6 * dpr, x))
        ctx.beginPath()
        ctx.moveTo(tx - 4 * dpr, by + bh)
        ctx.lineTo(tx, by + bh + 5 * dpr)
        ctx.lineTo(tx + 4 * dpr, by + bh)
        ctx.fill()
        ctx.fillStyle = '#1c1626'
        lines.forEach((l, i) => ctx.fillText(l, r.x + r.w / 2, by + (big ? 5 : 4) * dpr + (i + 1) * lh))
      }
    }
  }

  private drawFog(fog: number, time: number, camX: number, camY: number, z: number, dark = 0): void {
    if (!this.fogTex) {
      // Value noise on a lattice that wraps at the texture's edge, so the tiles meet without seams
      // (a seam reads as a hard band of fog across the screen).
      const p = new Pix(128, 128)
      const smooth = (t: number) => t * t * (3 - 2 * t)
      const periodic = (x: number, y: number, period: number, seed: number) => {
        const xi = Math.floor(x)
        const yi = Math.floor(y)
        const fx = smooth(x - xi)
        const fy = smooth(y - yi)
        const h = (i: number, j: number) => hash(((i % period) + period) % period, ((j % period) + period) % period, seed) / 4294967296
        const a = h(xi, yi)
        const b = h(xi + 1, yi)
        const c = h(xi, yi + 1)
        const d = h(xi + 1, yi + 1)
        return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
      }
      for (let y = 0; y < 128; y++)
        for (let x = 0; x < 128; x++) {
          const n = (periodic((x / 128) * 6, (y / 128) * 6, 6, 11) + periodic((x / 128) * 12, (y / 128) * 12, 12, 12) * 0.5) / 1.5
          const a = Math.max(0, Math.min(1, (n - 0.35) * 2.2))
          p.data[y * 128 + x] = ((Math.round(a * 200) << 24) | 0x00ffffff) >>> 0
        }
      this.fogTex = pixToCanvas(p)
    }
    const ctx = this.ctx
    const scale = 10 * Math.max(z, 0.5)
    const size = Math.round(128 * scale)
    const ox = -Math.round(((((camX + time * 6) * z) % size) + size) % size)
    const oy = -Math.round(((((camY + time * 2) * z) % size) + size) % size)
    // By night the fog is a dim blue-grey, not a bright sheet over the dark city.
    const mixc = (a: number, b: number) => Math.round(a + (b - a) * Math.min(1, dark))
    const col = `rgb(${mixc(236, 70)}, ${mixc(234, 78)}, ${mixc(232, 104)})`
    const strength = fog * (1 - Math.min(1, dark) * 0.45)
    ctx.save()
    ctx.imageSmoothingEnabled = true
    ctx.globalAlpha = Math.min(0.85, strength)
    if (dark > 0.05) {
      // Tint the texture once per colour.
      const key = col
      if (this.fogTint?.key !== key) {
        const t = makeCanvas(128, 128)
        const tc = t.getContext('2d') as CanvasRenderingContext2D
        tc.drawImage(this.fogTex as CanvasImageSource, 0, 0)
        tc.globalCompositeOperation = 'source-in'
        tc.fillStyle = col
        tc.fillRect(0, 0, 128, 128)
        this.fogTint = { key, c: t }
      }
      for (let y = oy; y < this.canvas.height; y += size) for (let x = ox; x < this.canvas.width; x += size) ctx.drawImage(this.fogTint.c as CanvasImageSource, x, y, size, size)
    } else for (let y = oy; y < this.canvas.height; y += size) for (let x = ox; x < this.canvas.width; x += size) ctx.drawImage(this.fogTex as CanvasImageSource, x, y, size, size)
    ctx.fillStyle = col
    ctx.globalAlpha = strength * 0.22
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.restore()
  }

  /** Drizzle: a grey wash and fine slanted streaks that drift with the camera, so they stay put in the world. */
  private drawRain(rain: number, time: number, camX: number, camY: number, z: number, dark = 0): void {
    const ctx = this.ctx
    const W = this.canvas.width
    const H = this.canvas.height
    ctx.save()
    ctx.globalAlpha = rain * 0.12
    ctx.fillStyle = dark > 0.5 ? '#1c2230' : '#5a6270'
    ctx.fillRect(0, 0, W, H)
    const n = Math.round(rain * 180 * Math.min(2, (W * H) / (1280 * 720)))
    const len = Math.max(4, 9 * Math.max(z, 0.5)) * this.dpr
    const span = W + 40
    ctx.globalAlpha = 0.18 + rain * 0.2
    ctx.strokeStyle = dark > 0.5 ? '#9fb0c8' : '#e4ecf4'
    ctx.lineWidth = Math.max(1, Math.round(this.dpr * 0.8))
    ctx.beginPath()
    for (let i = 0; i < n; i++) {
      const a = hash(i, 1, 71) / 4294967296
      const b = hash(i, 2, 71) / 4294967296
      const speed = 380 + b * 160
      const x = ((((a * span - camX * z * 0.9 - time * speed * 0.18) % span) + span) % span) - 20
      const y = ((((b * (H + 40) - camY * z * 0.9 + time * speed) % (H + 40)) + H + 40) % (H + 40)) - 20
      ctx.moveTo(x, y)
      ctx.lineTo(x - len * 0.2, y + len)
    }
    ctx.stroke()
    ctx.restore()
  }
}

const byKey = (a: { key: number }, b: { key: number }) => a.key - b.key

/** How a label is drawn (labels made before `kind` say it by rank and room). */
function labelKind(l: MapLabel): NonNullable<MapLabel['kind']> {
  return l.kind ?? (l.rank === 0 ? 'hood' : l.room > 0 ? 'street' : 'park')
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const t = line ? `${line} ${w}` : w
    if (ctx.measureText(t).width > max && line) {
      lines.push(line)
      line = w
    } else line = t
  }
  if (line) lines.push(line)
  return lines.slice(0, 4)
}
