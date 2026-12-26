// The one city map every app uses (Zillow, Waymo, DoorDash, Maps, Lime and Lyft, Strava, meetings):
// the map's own road-map art, drag to pan, scroll or +/- to zoom, and clear pins: your home (a
// house), your office (a briefcase), you (an arrow), the objective (a star), the Dallas Farmers Market
// Market (a green "$ Market" chip), places with their icon and name on hover, price or ETA chips
// where they help, and a route or a path drawn on top. Crowded chips give way to dots, best first.
import { useEffect, useRef, useState } from 'react'
import type { Meeting } from '../../shared/fta'
import { MARKET } from '../../shared/market'
import { pixToCanvas } from '../../engine/art/canvas'
import { buildCity } from '../../worlds/sf/city'
import { overview } from '../../worlds/sf/overview'
import { buildingById } from '../../worlds/sf/regions'
import { getUi, useUi } from '../store'
import { hereTile, offMap, SFO_TILE, targetBuilding, whereTile } from './act'
import { game } from './GameView'
import { icon, type IconId } from './icons'

export interface MapView {
  /** Centre, in tiles. */
  x: number
  y: number
  /** Screen pixels per tile. */
  ppt: number
}

export interface MapPin {
  id: string
  x: number
  y: number
  kind: 'price' | 'place' | 'pickup' | 'dropoff' | 'courier' | 'meeting' | 'team' | 'station' | 'ride' | 'mission'
  /** Shown on hover or when selected. */
  label?: string
  /** Always shown, when there's room: a price, an ETA. */
  chip?: string
  icon?: IconId
  /** A colour class (t-luxury, t-sketchy...). */
  tone?: string
}

/** Where a map starts: your office, your home, where you are, or downtown. */
export function startView(ppt = 1.6): MapView {
  const at = (id: string | null | undefined) => {
    const b = id ? buildingById(id.split(':')[1]!) : undefined
    return b?.door ? { x: b.door.x, y: b.door.y } : null
  }
  const s = getUi()
  const where = whereTile()
  const city = buildCity()
  // At DAL (off the map) the map opens on the whole city, centred on downtown; otherwise on you, your office or your home.
  const here = where && offMap(where) ? { x: city.w / 2, y: city.h / 2 } : where
  return { ...(here ?? at(s.company?.office) ?? at(s.me?.home) ?? { x: city.w / 2, y: city.h / 2 }), ppt }
}

/** A view that shows every point (with some margin), for a map about `w` x `h` pixels. */
export function fitView(points: { x: number; y: number }[], w = 700, h = 240): MapView | null {
  if (!points.length) return null
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const x0 = Math.min(...xs)
  const x1 = Math.max(...xs)
  const y0 = Math.min(...ys)
  const y1 = Math.max(...ys)
  const ppt = Math.max(0.35, Math.min(4, Math.min(w / (x1 - x0 + 60), h / (y1 - y0 + 50))))
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, ppt }
}

export const pinAt = (id: string | null | undefined) => {
  const b = id ? buildingById(id.split(':')[1]!) : undefined
  return b?.door ? { x: b.door.x, y: b.door.y, name: b.name } : null
}

const clampN = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** Keeps the city under every pixel: zoom out no further than it covers the canvas, and never pan past its edge. */
function coverView(view: MapView, w: number, h: number, city: { w: number; h: number }): MapView {
  if (w <= 0 || h <= 0) return view
  const minPpt = Math.max(w / city.w, h / city.h)
  const ppt = clampN(view.ppt, minPpt, 8)
  const hw = w / 2 / ppt
  const hh = h / 2 / ppt
  return { ppt, x: clampN(view.x, hw, city.w - hw), y: clampN(view.y, hh, city.h - hh) }
}

const PIN_W = 54
const PIN_H = 22

export function CityMap({
  view,
  setView,
  pins = [],
  selected = null,
  hover = null,
  onPin,
  onHover,
  onTap,
  onBox,
  route,
  path,
  mine = true,
  hint,
  className,
}: {
  view: MapView
  setView: (v: MapView) => void
  pins?: MapPin[]
  selected?: string | null
  hover?: string | null
  onPin?: (id: string) => void
  onHover?: (id: string | null) => void
  /** A tap on the map itself (not a pin), in tiles. */
  onTap?: (x: number, y: number) => void
  /** The tile rect in view, whenever it changes. */
  onBox?: (b: [number, number, number, number]) => void
  /** A dashed line from one point to another (a ride). */
  route?: { from: { x: number; y: number }; to: { x: number; y: number } } | null
  /** A drawn path (a run). */
  path?: [number, number][] | null
  /** Your home, office, position and the objective. */
  mine?: boolean
  hint?: string
  className?: string
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)
  const me = useUi((s) => s.me)
  const co = useUi((s) => s.company)
  const hud = useUi((s) => s.hud)
  useUi((s) => s.area)
  const city = buildCity()
  const v = coverView(view, size.w, size.h, city)
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])
  // Paint the road map of what's in view, at most once a frame.
  useEffect(() => {
    const c = canvas.current
    if (!c || !size.w || !size.h) return
    const raf = requestAnimationFrame(() => {
      c.width = size.w
      c.height = size.h
      const pic = overview(city, { x: v.x - size.w / 2 / v.ppt, y: v.y - size.h / 2 / v.ppt, w: size.w / v.ppt, h: size.h / v.ppt, ppt: v.ppt, style: 'map' })
      c.getContext('2d')!.drawImage(pixToCanvas(pic) as CanvasImageSource, 0, 0)
    })
    onBox?.([v.x - size.w / 2 / v.ppt, v.y - size.h / 2 / v.ppt, v.x + size.w / 2 / v.ppt, v.y + size.h / 2 / v.ppt])
    return () => cancelAnimationFrame(raf)
  }, [v.x, v.y, v.ppt, size.w, size.h, city])
  const sx = (x: number) => (x - v.x) * v.ppt + size.w / 2
  const sy = (y: number) => (y - v.y) * v.ppt + size.h / 2
  const zoom = (factor: number, px = size.w / 2, py = size.h / 2) => {
    if (!size.w || !size.h) return
    const minPpt = Math.max(size.w / city.w, size.h / city.h)
    const ppt = clampN(v.ppt * factor, minPpt, 8)
    const wx = v.x + (px - size.w / 2) / v.ppt
    const wy = v.y + (py - size.h / 2) / v.ppt
    setView(coverView({ x: wx - (px - size.w / 2) / ppt, y: wy - (py - size.h / 2) / ppt, ppt }, size.w, size.h, city))
  }
  const inView = (x: number, y: number, pad = 30) => sx(x) > -pad && sx(x) < size.w + pad && sy(y) > -pad && sy(y) < size.h + pad
  // Chips first come, first served (callers pass the best first); the rest are dots.
  const placed: [number, number][] = []
  const laid = pins
    .filter((p) => inView(p.x, p.y))
    .map((p) => {
      const x = sx(p.x)
      const y = sy(p.y)
      const big = p.id === selected || p.id === hover || p.kind === 'courier'
      const roomy = !p.chip || big || !placed.some(([px, py]) => Math.abs(px - x) < PIN_W && Math.abs(py - y) < PIN_H)
      if (p.chip && roomy) placed.push([x, y])
      return { p, x, y, dot: !roomy, big }
    })
    .sort((a, b) => Number(!a.dot) - Number(!b.dot) || Number(a.big) - Number(b.big))
  const home = mine ? pinAt(me?.home) : null
  const office = mine ? pinAt(co?.office) : null
  const goal = mine ? targetBuilding(hud?.objective.target) : undefined
  const here = mine ? hereTile() : null
  const away = mine && !here ? whereTile() : null
  // DAL (Love Field) is just west of the map: you're there, or it's where the airport is (on your own maps).
  const atSfo = !!away && offMap(away)
  // (From the city only once the map shows its western edge, the way a map would.)
  const westEdge = sx(0) > 0
  const sfo = atSfo ? away : mine && westEdge ? SFO_TILE : null
  const dir = game?.me?.dir ?? 0
  const pathPts = path?.map(([x, y]) => `${sx(x)},${sy(y)}`).join(' ')
  const edge = (x: number, y: number) => ({ left: Math.max(26, Math.min(size.w - 26, sx(x))), top: Math.max(32, Math.min(size.h - 10, sy(y))) })
  return (
    <div
      className={`city-map${className ? ` ${className}` : ''}`}
      ref={wrap}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y, moved: false }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        const dx = e.clientX - d.x
        const dy = e.clientY - d.y
        if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true
        if (d.moved) setView(coverView({ x: d.vx - dx / v.ppt, y: d.vy - dy / v.ppt, ppt: v.ppt }, size.w, size.h, city))
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        if (d && !d.moved && onTap) {
          const r = e.currentTarget.getBoundingClientRect()
          onTap(Math.round(v.x + (e.clientX - r.left - size.w / 2) / v.ppt), Math.round(v.y + (e.clientY - r.top - size.h / 2) / v.ppt))
        }
      }}
      onWheel={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        zoom(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - r.left, e.clientY - r.top)
      }}
    >
      <canvas ref={canvas} />
      {(route || pathPts) && size.w > 0 && (
        <svg className="map-lines" width={size.w} height={size.h}>
          {route && (
            <>
              <line x1={sx(route.from.x)} y1={sy(route.from.y)} x2={sx(route.to.x)} y2={sy(route.to.y)} className="route-under" />
              <line x1={sx(route.from.x)} y1={sy(route.from.y)} x2={sx(route.to.x)} y2={sy(route.to.y)} className="route" />
            </>
          )}
          {pathPts && (
            <>
              <polyline points={pathPts} className="route-under" />
              <polyline points={pathPts} className="path" />
            </>
          )}
        </svg>
      )}
      {laid.map(({ p, x, y, dot, big }) => (
        <button
          key={p.id}
          className={`mpin ${p.kind}${dot ? ' dot' : ''}${p.id === selected ? ' open' : p.id === hover ? ' hot' : ''}${p.tone ? ` ${p.tone}` : ''}`}
          style={{ left: x, top: y }}
          onPointerEnter={() => onHover?.(p.id)}
          onPointerLeave={() => onHover?.(null)}
          onClick={() => onPin?.(p.id)}
          title={p.label}
        >
          {!dot && p.icon && <img className="pix" src={icon(p.icon, 2)} alt="" />}
          {!dot && p.chip && <span>{p.chip}</span>}
          {big && p.label && <em>{p.label}</em>}
        </button>
      ))}
      {goal?.door && (
        <span className="mpin-me goal" style={edge(goal.door.x, goal.door.y)} title={`Objective: ${goal.name}`}>
          <img className="pix" src={icon('star', 2)} alt="" />
        </span>
      )}
      {office && (
        <span className="mpin-me office" style={edge(office.x, office.y)} title={`Your office: ${office.name}`}>
          <img className="pix" src={icon('briefcase', 2)} alt="" />
        </span>
      )}
      {home && (
        <span className="mpin-me home" style={edge(home.x, home.y)} title={`Your home: ${home.name}`}>
          <img className="pix" src={icon('house', 2)} alt="" />
        </span>
      )}
      {mine && (
        <span className="mpin-sfo market" style={edge(MARKET.x, MARKET.y)} title={`${MARKET.name}: sell anything, and stolen cars`}>
          $ {MARKET.short}
        </span>
      )}
      {sfo && (
        <span className={`mpin-sfo${atSfo ? '' : ' far'}`} style={edge(sfo.x, sfo.y)} title={atSfo ? 'You’re at DAL, Dallas Love Field' : 'DAL, Dallas Love Field'}>
          DAL
        </span>
      )}
      {here && inView(here.x, here.y, 0) && <span className="mpin-you" style={{ left: sx(here.x), top: sy(here.y), transform: `translate(-50%, -50%) rotate(${[90, 180, 0, -90][dir]}deg)` }} title="You" />}
      <div className="map-zoom">
        <button className="btn ghost small" onClick={() => zoom(1.5)} aria-label="Zoom in">
          +
        </button>
        <button className="btn ghost small" onClick={() => zoom(1 / 1.5)} aria-label="Zoom out">
          −
        </button>
        {here && (
          <button className="btn ghost small" onClick={() => setView({ ...v, x: here.x, y: here.y })} aria-label="Centre on you" title="Centre on you">
            ◎
          </button>
        )}
      </div>
      {hint && <span className="map-hint">{hint}</span>}
    </div>
  )
}

/** Where your meetings are, each pinned with the person's name. */
export function MeetingsMap({ meetings }: { meetings: Meeting[] }) {
  const [view, setView] = useState<MapView>(() => fitView(meetings.map((m) => m.place)) ?? startView(1.6))
  const pins: MapPin[] = meetings.map((m) => ({ id: m.key, x: m.place.x, y: m.place.y, kind: 'meeting', chip: m.name.split(' ')[0], label: `${m.name} at ${m.place.name}` }))
  return <CityMap view={view} setView={setView} pins={pins} hint="Your meetings" className="meet-map" />
}
