// Pictures for every selectable row, made from the game's own art: a building's front, a room's
// interior, a neighbourhood from above, a car, an item, a face. <Thumb> shows a placeholder at
// once and paints only when the row scrolls into view, a few per idle moment, so long lists never
// stutter; finished pictures are kept as data URLs (least recently used dropped first).
import { createElement, useEffect, useRef, useState } from 'react'
import { pixToCanvas } from '../../engine/art/canvas'
import { type Look, paintPortrait } from '../../engine/art/people'
import { hex, Pix } from '../../engine/art/pix'
import { type Drawable, type DrawableSource } from '../../engine/render'
import { TILE } from '../../engine/types'
import { fleetPix, type FleetId } from '../../worlds/sf/art/fleet'
import { type AppId, isAppId, logoDataUrl } from '../../worlds/sf/art/logos'
import { buildCity, type Building } from '../../worlds/sf/city'
import { buildingDrawable, drawablesFor, getMap } from '../../worlds/sf/maps'
import { overview } from '../../worlds/sf/overview'
import { buildingById } from '../../worlds/sf/regions'
import { game } from './GameView'
import { icon, type IconId, itemIcon } from './icons'

type Made = Pix | HTMLCanvasElement | OffscreenCanvas | string | null

export interface ThumbSpec {
  /** Cache key: the same key is the same picture. */
  k: string
  make: () => Made
  /** Pixel art shown big stays crisp; big sprites shrunk down are smoothed. */
  fit?: 'cover' | 'contain'
  /** Where a cropped picture keeps its focus: a building's doors and signs are at the bottom. */
  align?: 'center' | 'bottom'
  smooth?: boolean
  /** Cheap to make (an icon, an app logo): drawn at once instead of waiting in the queue. */
  now?: boolean
}

// ---------------------------------------------------------------- the cache and the queue

const MAX = 600
const cache = new Map<string, string>()

function remember(k: string, url: string): void {
  cache.delete(k)
  cache.set(k, url)
  if (cache.size > MAX) cache.delete(cache.keys().next().value!)
}

function recall(k: string): string | undefined {
  const url = cache.get(k)
  if (url !== undefined) {
    cache.delete(k)
    cache.set(k, url)
  }
  return url
}

interface Job {
  spec: ThumbSpec
  w: number
  h: number
  done: Set<(url: string) => void>
}

const queue: Job[] = []
const pending = new Map<string, Job>()
let scheduled = false

const idle = (fn: (d: { timeRemaining(): number }) => void) => {
  const ric = (window as unknown as { requestIdleCallback?: (f: typeof fn, o?: { timeout: number }) => number }).requestIdleCallback
  if (ric) ric(fn, { timeout: 120 })
  else setTimeout(() => fn({ timeRemaining: () => 8 }), 16)
}

function pump(): void {
  if (scheduled) return
  scheduled = true
  idle((d) => {
    scheduled = false
    let n = 0
    // Always at least one, then as many as the idle time allows.
    while (queue.length && (n === 0 || d.timeRemaining() > 4)) {
      const job = queue.shift()!
      pending.delete(job.spec.k)
      let url = ''
      try {
        url = render(job.spec, job.w, job.h)
      } catch (e) {
        console.warn('[thumb]', job.spec.k, e)
      }
      remember(job.spec.k, url)
      for (const f of job.done) f(url)
      n++
    }
    if (queue.length) pump()
  })
}

function request(spec: ThumbSpec, w: number, h: number, done: (url: string) => void): () => void {
  let job = pending.get(spec.k)
  if (!job) {
    job = { spec, w, h, done: new Set() }
    pending.set(spec.k, job)
    queue.push(job)
  }
  job.done.add(done)
  pump()
  const j = job
  return () => {
    j.done.delete(done)
    // Nobody waiting any more (scrolled away, panel closed): drop it from the queue.
    if (!j.done.size) {
      pending.delete(spec.k)
      const i = queue.indexOf(j)
      if (i >= 0) queue.splice(i, 1)
    }
  }
}

/** An icon's picture made on the spot (and remembered), so a row never shows an empty square. */
function drawNow(spec: ThumbSpec, w: number, h: number): string {
  const url = render(spec, w, h)
  remember(spec.k, url)
  return url
}

/** Turns what a spec made into a data URL of w x h (at 2x for sharpness). */
function render(spec: ThumbSpec, w: number, h: number): string {
  const made = spec.make()
  if (!made) return ''
  if (typeof made === 'string') return made
  const src = made instanceof Pix ? pixToCanvas(made) : made
  const sw = made instanceof Pix ? made.w : made.width
  const sh = made instanceof Pix ? made.h : made.height
  const W = w * 2
  const H = h * 2
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')!
  const k = spec.fit === 'contain' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh)
  ctx.imageSmoothingEnabled = spec.smooth ?? k < 1
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src as CanvasImageSource, (W - sw * k) / 2, spec.align === 'bottom' ? H - sh * k : (H - sh * k) / 2, sw * k, sh * k)
  return c.toDataURL()
}

// ---------------------------------------------------------------- the component

/** A picture for a row: a placeholder now, the real thing once it's on screen and painted. */
export function Thumb({ spec, w = 72, h = 56, className, children }: { spec: ThumbSpec | null; w?: number; h?: number; className?: string; children?: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | undefined>(() => (spec ? (recall(spec.k) ?? (spec.now ? drawNow(spec, w, h) : undefined)) : ''))
  useEffect(() => {
    if (!spec) return setUrl('')
    const hit = recall(spec.k) ?? (spec.now ? drawNow(spec, w, h) : undefined)
    if (hit !== undefined) return setUrl(hit)
    setUrl(undefined)
    const el = ref.current
    if (!el) return
    let cancel: (() => void) | null = null
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return
      io.disconnect()
      cancel = request(spec, w, h, setUrl)
    })
    io.observe(el)
    return () => {
      io.disconnect()
      cancel?.()
    }
  }, [spec?.k])
  return createElement(
    'span',
    { ref, className: `thumb${url === undefined ? ' loading' : ''}${className ? ` ${className}` : ''}`, style: { width: w, height: h } },
    url ? createElement('img', { src: url, alt: '', width: w, height: h, className: spec?.smooth === false || spec?.fit === 'contain' ? 'pix' : undefined }) : null,
    children,
  )
}

// ---------------------------------------------------------------- what to picture

/** Paints a list (or source) of drawables over a map's area into a Pix. */
function paintDrawables(p: Pix, src: Drawable[] | DrawableSource, x0: number, y0: number): void {
  const items: Drawable[] = []
  if (Array.isArray(src)) items.push(...src)
  else {
    const cell = 16 * TILE
    const seen = new Set<Drawable>()
    for (let cy = Math.floor(y0 / cell) - 1; cy <= Math.floor((y0 + p.h) / cell) + 3; cy++)
      for (let cx = Math.floor(x0 / cell) - 1; cx <= Math.floor((x0 + p.w) / cell) + 1; cx++)
        for (const d of src.inCell(cx, cy))
          if (!seen.has(d)) {
            seen.add(d)
            items.push(d)
          }
  }
  items.sort((a, b) => (a.floor ? -1e9 : a.base) - (b.floor ? -1e9 : b.base))
  for (const d of items) {
    if (d.x > x0 + p.w || d.x + d.w < x0 || d.y > y0 + p.h || d.y + d.h < y0) continue
    const s = new Pix(d.w, d.h)
    d.paint(s, 0)
    p.blit(s, Math.round(d.x - x0), Math.round(d.y - y0))
  }
}

/** A goal type's picture: the app that does it, or what it is. */
export const GOAL_ICON: Record<string, AppId | IconId> = { ship: 'claude', hire: 'linkedin', team: 'linkedin', raise: 'yc', post: 'x', campaign: 'producthunt', launch: 'producthunt', users: 'chart', mrr: 'chart', office: 'zillow', work: 'laptop', earn: 'cash', buy: 'amazon', attend: 'calendar', sell: 'cash', do: 'hack', talk_to: 'team', visit: 'star' }

export function iconThumb(id: AppId | IconId): ThumbSpec {
  return isAppId(id) ? thumbs.app(id) : thumbs.icon(id as IconId)
}

const SKY = hex('#b9d4e6')
const PAVEMENT = hex('#9a958e')

export const thumbs = {
  /** A neighbourhood from above, centred on tile (x, y): ~96 x 64 tiles. */
  aerial(x: number, y: number, style: 'aerial' | 'map' = 'aerial', span = 96): ThumbSpec {
    const k = `air|${style}|${Math.round(x / 4)}|${Math.round(y / 4)}|${span}`
    return {
      k,
      smooth: false,
      make: () => {
        const city = buildCity()
        const w = span
        const h = Math.round(span * 0.66)
        const p = overview(city, { x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h, ppt: 1, style })
        // A pin where it is.
        const cx = Math.round(w / 2)
        const cy = Math.round(h / 2)
        p.rect(cx - 2, cy - 2, 5, 5, 0xff1c1622)
        p.rect(cx - 1, cy - 1, 3, 3, 0xff4a5aff)
        return p
      },
    }
  },

  /** A building's front, as the street sees it. */
  building(b: Building | undefined): ThumbSpec | null {
    if (!b) return null
    const host = b.parent ? (buildingById(b.parent) ?? b) : b
    return {
      k: `bld|${host.id}`,
      align: 'bottom',
      fit: 'cover',
      make: () => {
        const d = buildingDrawable(host, buildCity())
        // A landmark drawn from its real outline has no single sprite: show it from above instead.
        if (!d) return thumbs.aerial(host.x + host.w / 2, host.y + host.d / 2, 'aerial', 40).make()
        const art = new Pix(d.w, d.h)
        d.paint(art, 0)
        // Sky behind it and pavement under it: a building drawn from a rotated outline leaves empty
        // corners that a wide crop would show as dark triangles.
        const p = new Pix(d.w, d.h).fill(SKY)
        p.rect(0, Math.round(d.h * 0.72), d.w, d.h, PAVEMENT)
        p.blit(art, 0, 0)
        // Tall towers: keep the bottom (doors, signs) in frame.
        if (p.h > p.w * 1.4) {
          const crop = new Pix(p.w, Math.round(p.w * 1.2))
          crop.blit(p, 0, crop.h - p.h)
          return crop
        }
        return p
      },
    }
  },

  /** The inside of a room, a floor or a unit, furniture and all. */
  interior(mapId: string): ThumbSpec | null {
    if (!game) return null
    const st = game.units.get(mapId)
    return {
      k: `in|${mapId}|${st?.furniture.length ?? 0}`,
      fit: 'cover',
      make: () => {
        const g = game
        if (!g) return null
        const m = getMap(mapId, g.ctx)
        if (!m || m.outdoor) return null
        // Big lobbies: picture the middle of the room.
        const W = Math.min(m.w, 24) * TILE
        const H = Math.min(m.h, 16) * TILE
        const x0 = Math.max(0, Math.round(((m.w * TILE - W) / 2) / TILE) * TILE)
        const y0 = 0
        const p = new Pix(W, H)
        p.fill(m.void ?? 0xff1a1622)
        const ground = new Pix(W, H)
        m.ground.paint(ground, x0, y0, 0)
        p.blit(ground, 0, 0)
        paintDrawables(p, drawablesFor(m), x0, y0)
        return p
      },
    }
  },

  car(model: string, variant = 0): ThumbSpec {
    return { k: `car|${model}|${variant}`, fit: 'contain', smooth: false, make: () => fleetPix(model as FleetId, 2, 0, variant) }
  },

  face(look: Look | undefined, id: string): ThumbSpec | null {
    if (!look) return null
    return { k: `face|${id}`, fit: 'cover', smooth: false, make: () => paintPortrait(look) }
  },

  item(id: string): ThumbSpec {
    return { k: `item|${id}`, make: () => itemIcon(id) }
  },

  app(id: AppId): ThumbSpec {
    return { k: `app|${id}`, make: () => logoDataUrl(id, 3), now: true }
  },

  icon(id: IconId): ThumbSpec {
    return { k: `ico|${id}`, make: () => icon(id, 4), now: true }
  },
}
