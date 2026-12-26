// Things to find in the street: the city's hidden finds (a soft sparkle when you're close, E to pick
// up, a one-line story and a reward; secret spots only sparkle up close; a view pulls the camera
// out over the city), and today's events made visible: a pin over the venue, a crowd at its door
// at the right hours (the people you'd want there, each one talkable), and run clubs gathering
// in their park.
import { type Actor, makeActor, say } from '../engine/actors'
import { hash01, hashStr, rng } from '../engine/math'
import { Cell, TILE } from '../engine/types'
import { worldTime } from '../shared/clock'
import { FINDS, type FindDef, findSpot } from '../shared/play'
import { buildingById } from '../worlds/sf/regions'
import { type CityEvent, eventsOn } from '../worlds/sf/events'
import { ambientLine, personFromKey, runnerLook } from '../worlds/sf/people'
import { streetExit } from '../worlds/sf/maps'
import type { Game, Interaction } from './game'
import { net } from './net'
import { toast } from './store'
import { sfx } from './ui/play/sound'
import { getPlay } from './ui/play/state'
import { nearOpen } from './walkers'

// ---------------------------------------------------------------- finds

const VERB: Record<FindDef['kind'], string> = { item: 'Pick up', spot: 'Look around', view: 'Take in the view' }

/** Finds on this map not found yet, with their spots. */
function findsHere(mapId: string) {
  const found = new Set(getPlay().view?.found ?? [])
  const out: { f: FindDef; x: number; y: number }[] = []
  for (const f of FINDS) {
    if (found.has(f.id)) continue
    const s = findSpot(f)
    if (s && s.map === mapId) out.push({ f, x: s.x, y: s.y })
  }
  return out
}

let here: { mapId: string; at: number; list: ReturnType<typeof findsHere> } = { mapId: '', at: 0, list: [] }
let busy = false

async function pick(g: Game, f: FindDef): Promise<void> {
  if (busy) return
  busy = true
  const r = await net.act('discover', { id: f.id })
  busy = false
  if (!r.ok) return void (r.msg && toast(r.msg, 'bad'))
  here.at = 0
  sfx.find()
  if (f.kind === 'view' && g.map.outdoor) {
    // Pull the camera out over the city for a moment.
    g.zoom(9)
    setTimeout(() => g.zoom(-9), 4500)
  }
}

// ---------------------------------------------------------------- events

interface EventCrowd {
  ev: CityEvent
  x: number
  y: number
  actors: Actor[]
}

let crowds: EventCrowd[] = []
let crowdAt = 0
let pins: { ev: CityEvent; x: number; y: number; now: boolean }[] = []

function eventSpot(ev: CityEvent): { x: number; y: number; bx: number; by: number } | null {
  if (ev.building) {
    const b = buildingById(ev.building)
    if (!b?.door || b.map !== 'sf') return null
    const e = streetExit(b)
    return { x: e.x, y: e.y, bx: b.x + b.w / 2, by: b.y }
  }
  return ev.at ? { x: ev.at.x, y: ev.at.y, bx: ev.at.x, by: ev.at.y - 2 } : null
}

function roleFor(ev: CityEvent, key: string): string {
  return rng(hashStr(`${key}|role`)).weighted(ev.people.map(([r, n]) => [r, n] as [string, number]))
}

function refreshEvents(g: Game): void {
  const t = worldTime(net.now())
  const city = g.regionHere()
  if (!city || city.id !== 'sf' || !g.map.outdoor) {
    crowds = []
    pins = []
    return
  }
  const me = { x: g.me.x / TILE, y: g.me.y / TILE }
  const evs = eventsOn(city, t.day).filter((e) => e.name !== 'Midnight Runners')
  const keep: EventCrowd[] = []
  pins = []
  for (const ev of evs) {
    const sp = eventSpot(ev)
    if (!sp) continue
    const d = Math.hypot(sp.x - me.x, sp.y - me.y)
    const soon = t.hour >= ev.start - 3 && t.hour < ev.end
    const on = t.hour >= ev.start - 0.25 && t.hour < ev.end
    if (soon && d < 160) pins.push({ ev, x: sp.bx, y: sp.by, now: on })
    if (!on || d > 70) continue
    const old = crowds.find((c) => c.ev.id === ev.id)
    if (old) {
      keep.push(old)
      continue
    }
    const n = ev.kind === 'run' ? 10 : 7
    const actors: Actor[] = []
    for (let i = 0; i < n; i++) {
      const role = roleFor(ev, `${ev.id}|${i}`)
      const key = `ag|ev.${ev.id}|${i}|${role}`
      const npc = personFromKey(key)
      if (!npc) continue
      const look = ev.kind === 'run' ? runnerLook(ev.id, i) : npc.look
      const spot = nearOpen(g.map, sp.x + (hash01(hashStr(key)) - 0.5) * 6, sp.y + (hash01(hashStr(key), 1) - 0.5) * 3, 6)
      if (!spot) continue
      const a = makeActor(key, npc.name, look, spot[0] * TILE + 16, spot[1] * TILE + 20)
      a.dir = (i % 4) as Actor['dir']
      a.data = { spawn: { key, x: spot[0], y: spot[1], role, still: true }, homeX: spot[0], homeY: spot[1], next: 0, talking: false, situation: `${t.label}. You're outside ${ev.name} at ${ev.where} (${ev.blurb}). You came for it as ${/^[aeiou]/.test(role) ? 'an' : 'a'} ${role}.` }
      actors.push(a)
    }
    keep.push({ ev, x: sp.x, y: sp.y, actors })
  }
  crowds = keep
}

// ---------------------------------------------------------------- the module

export const discover = {
  update(g: Game, now: number): void {
    if (here.mapId !== g.map.id || now - here.at > 2000) here = { mapId: g.map.id, at: now, list: findsHere(g.map.id) }
    if (now - crowdAt > 1000) {
      crowdAt = now
      refreshEvents(g)
      // Someone in each crowd says something now and then.
      for (const c of crowds) {
        const a = c.actors[Math.floor(hash01(Math.floor(now / 3000), hashStr(c.ev.id)) * c.actors.length)]
        if (a && !a.bubble && hash01(hashStr(a.id), Math.floor(now / 1000)) < 0.25) say(a, ambientLine(a.id, Math.floor(now / 1000)), now, 3)
      }
    }
  },

  /** E near a find: pick it up. */
  interaction(g: Game): Interaction | null {
    const me = { x: g.me.x / TILE, y: g.me.y / TILE }
    for (const it of here.list)
      if (Math.hypot(it.x + 0.5 - me.x, it.y + 0.5 - me.y) < 1.6) return { label: `${VERB[it.f.kind]}${it.f.kind === 'item' ? ` (${it.f.name.replace(/^An? /, '').toLowerCase()})` : ''}`, run: () => void pick(g, it.f) }
    return null
  },

  actors(): Actor[] {
    return crowds.flatMap((c) => c.actors)
  },

  /** Sparkles for finds nearby (secret spots only up close) and pins over today's events. */
  draw(g: Game, ctx: CanvasRenderingContext2D, now: number, dpr: number): void {
    const me = { x: g.me.x / TILE, y: g.me.y / TILE }
    for (const it of here.list) {
      const d = Math.hypot(it.x - me.x, it.y - me.y)
      if (d > (it.f.kind === 'item' ? 14 : 5)) continue
      const [sx, sy] = g.renderer.mapToScreen(it.x * TILE + 16, it.y * TILE + 12)
      const fade = Math.max(0, Math.min(1, ((it.f.kind === 'item' ? 14 : 5) - d) / 3))
      sparkle(ctx, sx * dpr, sy * dpr, now, dpr, fade, it.f.kind === 'item' ? '#fff3a8' : '#a8e6ff')
    }
    for (const p of pins) {
      const [sx, sy] = g.renderer.mapToScreen(p.x * TILE, p.y * TILE)
      pin(ctx, sx * dpr, sy * dpr, `${p.ev.name}${p.now ? ' · now' : ` · ${fmtHour(p.ev.start)}`}`, p.now, now, dpr)
    }
  },
}

function fmtHour(h: number): string {
  const hh = Math.floor(h) % 24
  return `${hh % 12 === 0 ? 12 : hh % 12} ${hh < 12 ? 'AM' : 'PM'}`
}

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, now: number, dpr: number, alpha: number, color: string): void {
  ctx.save()
  const glow = ctx.createRadialGradient(x, y, 0, x, y, 14 * dpr)
  glow.addColorStop(0, 'rgba(255, 246, 200, 0.55)')
  glow.addColorStop(1, 'rgba(255, 246, 200, 0)')
  ctx.globalAlpha = alpha * (0.6 + 0.4 * Math.sin(now / 400))
  ctx.fillStyle = glow
  ctx.fillRect(x - 14 * dpr, y - 14 * dpr, 28 * dpr, 28 * dpr)
  const t = Math.max(1, Math.round(2 * dpr))
  for (let i = 0; i < 3; i++) {
    const ph = (now / 700 + i / 3) % 1
    const r = (4 + ph * 7) * dpr
    const ox = Math.cos(i * 2.1 + now / 1500) * 8 * dpr
    const oy = Math.sin(i * 2.1 + now / 1500) * 6 * dpr - ph * 8 * dpr
    ctx.globalAlpha = Math.sin(ph * Math.PI) * alpha
    ctx.fillStyle = color
    ctx.fillRect(Math.round(x + ox - r / 2), Math.round(y + oy - t / 2), Math.round(r), t)
    ctx.fillRect(Math.round(x + ox - t / 2), Math.round(y + oy - r / 2), t, Math.round(r))
  }
  ctx.restore()
}

function pin(ctx: CanvasRenderingContext2D, x: number, y: number, label: string, live: boolean, now: number, dpr: number): void {
  if (x < -200 || y < -60 || x > ctx.canvas.width + 200 || y > ctx.canvas.height + 60) return
  const bob = live ? Math.sin(now / 300) * 3 * dpr : 0
  ctx.save()
  ctx.font = `600 ${Math.round(11 * dpr)}px "Pixelify Sans", monospace`
  ctx.textAlign = 'center'
  const w = ctx.measureText(label).width + 14 * dpr
  const top = y - 40 * dpr + bob
  ctx.fillStyle = '#122522'
  ctx.fillRect(x - w / 2 - 2 * dpr, top - 2 * dpr, w + 4 * dpr, 20 * dpr)
  ctx.fillStyle = live ? '#ff7ac8' : '#c8a6ff'
  ctx.fillRect(x - w / 2, top, w, 16 * dpr)
  ctx.beginPath()
  ctx.moveTo(x - 5 * dpr, top + 16 * dpr)
  ctx.lineTo(x + 5 * dpr, top + 16 * dpr)
  ctx.lineTo(x, top + 24 * dpr)
  ctx.closePath()
  ctx.fill()
  ctx.fillStyle = '#122522'
  ctx.fillText(label, x, top + 12 * dpr)
  ctx.restore()
}

/** Whether a tile is open ground on the current map (for drops and spots). */
export const openAt = (g: Game, x: number, y: number) => x >= 0 && y >= 0 && x < g.map.w && y < g.map.h && g.map.cells[y * g.map.w + x] === Cell.Open
