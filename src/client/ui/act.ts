// Small helpers every screen uses: calling a server action, opening an app, and taking a Waymo
// (the server's `teleport`: it moves you and charges the fare).
import { useState } from 'react'
import { GAME_DAY_MS, GAME_HOUR_MS } from '../../shared/clock'
import type { Target } from '../../shared/model'
import { type AppId, isAppId } from '../../worlds/sf/art/logos'
import { buildCity, type Building } from '../../worlds/sf/city'
import { buildingById } from '../../worlds/sf/regions'
import { money } from '../game'
import { type ActResult, net } from '../net'
import { askConfirm, getUi, rememberChar, seen, setUi, toast } from '../store'
import { entryUi } from './EntryPicker'
import { game } from './GameView'
import { openTycoon, revenueNow } from './Tycoon'
import { rideQuote } from '../../shared/rides'

/** Calls a server action; its message (if any) shows as a toast unless `quiet`. */
export async function act<T = unknown>(name: string, args: Record<string, unknown> = {}, quiet = false): Promise<ActResult & { data: T }> {
  const r = await net.act(name, args)
  if (r.msg && (!quiet || !r.ok)) toast(r.msg, r.ok ? 'good' : 'bad')
  return r as ActResult & { data: T }
}

/**
 * A time skip that shows its cost first (hours, costs, bills, wages), then runs only if the player
 * confirms.
 */
export async function skipConfirmed(name: string, args: Record<string, unknown> = {}): Promise<ActResult | null> {
  const q = await net.act(name, { ...args, quote: true })
  if (!q.ok) {
    toast(q.msg ?? 'You can’t skip ahead right now.', 'bad')
    return null
  }
  if (q.msg && !(await askConfirm({ title: 'Skip ahead?', lines: q.msg.split(' · '), cta: 'Skip ahead' }))) return null
  return act(name, args, true)
}

/** What moving out of a unit means, in amounts: the deposit back, the rent you stop paying. */
export function moveOutLines(unit: string): string[] {
  const s = getUi()
  const office = unit.startsWith('s:')
  const deposit = (office ? s.company?.deposits?.[unit] : s.me?.deposits?.[unit]) ?? 0
  const rent = game?.units.get(unit)?.rent
  return [deposit ? `Deposit back: ${money(deposit)}` : 'No deposit to return', rent ? `No more rent: ${money(rent)} a month` : '', 'The furniture stays behind'].filter(Boolean)
}

/** An action with a busy flag, for buttons. */
export function useAct(): [boolean, <T = unknown>(name: string, args?: Record<string, unknown>, quiet?: boolean) => Promise<ActResult & { data: T }>] {
  const [busy, setBusy] = useState(false)
  const run = async <T,>(name: string, args: Record<string, unknown> = {}, quiet = false) => {
    setBusy(true)
    try {
      return await act<T>(name, args, quiet)
    } finally {
      setBusy(false)
    }
  }
  return [busy, run]
}

/** Old in-game names for apps (the game and the server's hints still use some). */
const ALIAS: Record<string, AppId> = {
  map: 'maps',
  contacts: 'linkedin',
  waymore: 'waymo',
  zillo: 'zillow',
  doordosh: 'doordash',
  amazin: 'amazon',
  decorate: 'amazon',
  y: 'x',
  launch: 'producthunt',
  ads: 'producthunt',
  bank: 'mercury',
  company: 'mercury',
  legal: 'court',
  offers: 'gmail',
  board: 'news',
  events: 'calendar',
}

export const appIdOf = (id: string | null): AppId | null => (!id ? null : isAppId(id) ? id : (ALIAS[id] ?? null))

export function openApp(id: string): void {
  if (id === 'goals') return setUi({ panel: { kind: 'goals' }, phone: null })
  if (id === 'tycoon') return openTycoon(true)
  const app = appIdOf(id)
  if (!app) return
  seen(app)
  setUi({ phone: app, panel: null })
}

/** A ride's fare for a distance in tiles at what the company earns now (the server charges the same). */
export function waymoQuote(tiles: number): { fare: number; minutes: number; ride: string } {
  const q = rideQuote(tiles, revenueNow())
  return { fare: q.fare, minutes: q.minutes, ride: q.tier.name }
}

/** Where you are in city tiles, or null off the map (DAL, the plane). */
export function hereTile(): { x: number; y: number } | null {
  const g = game
  if (!g?.map) return null
  if (!g.map.outdoor && !g.map.id.includes(':')) return null
  const s = g.worldSpot()
  // On the Peninsula (outdoors or in one of its buildings) there are no city tiles to give.
  return s.map === 'sf' ? { x: s.x, y: s.y } : null
}

/** DAL (Dallas Love Field), where it really is: just west of the city map, in city tiles. */
export const SFO_TILE = { x: -10, y: 118 }

/** Where you are in city tiles, DAL included (off the map); null when it can't be said. */
export function whereTile(): { x: number; y: number } | null {
  const s = whereSpot()
  return s && s.map === 'sf' ? { x: s.x, y: s.y } : null
}

/** Where you are on whichever outdoor map you're on or in ('sf' or 'peninsula'), DAL included. */
export function whereSpot(): { map: string; x: number; y: number } | null {
  const g = game
  if (!g?.map) return null
  if (g.map.id === 'sfo' || g.map.id === 'station:sfo_bart') return { map: 'sf', ...SFO_TILE }
  return g.worldSpot()
}

/** True when a tile is off the city map (DAL). */
export const offMap = (t: { x: number; y: number }) => {
  const c = buildCity()
  return t.x < 0 || t.y < 0 || t.x > c.w || t.y > c.h
}

/** What a Waymo to a tile costs from here. */
export function quoteTo(x: number, y: number): { fare: number; minutes: number } {
  // From DAL the server charges the ride up I-35 (2,600 tiles) whatever the distance, so this does too.
  const here = hereTile()
  return waymoQuote(here ? Math.hypot(here.x - x, here.y - y) : 2_600)
}

/** Takes a Waymo: the server moves you and charges the fare; a short ride card covers the cut. */
export async function waymo(args: { to: 'home' | 'office' | 'building' | 'place'; id?: string; x?: number; y?: number; label?: string }): Promise<boolean> {
  const r = await net.act('teleport', args)
  if (!r.ok) {
    toast(r.msg ?? 'No Waymo available.', 'bad')
    return false
  }
  const d = (r.data ?? {}) as { fare?: number; minutes?: number; label?: string; ride?: string }
  // Heading to a story place: remember the meeting, so the arrow and the guide card show where to go next.
  const dest = args.to === 'building' ? args.id : args.to === 'home' ? getUi().me?.home?.split(':')[1] : args.to === 'office' ? getUi().company?.office?.split(':')[1] : undefined
  const meet = dest ? (getUi().hud?.missions ?? []).find((m) => m.available && m.place.building === dest) : undefined
  setUi({ phone: null, panel: null, ...(meet ? { guide: meet.id } : {}), fade: `${d.ride ?? 'Waymo'} to ${d.label ?? args.label ?? 'there'} · ${d.minutes ?? 5} min · ${money(d.fare ?? 0)}` })
  setTimeout(() => setUi({ fade: null }), 1300)
  return true
}

const near = new Map<string, { at: number; x: number; y: number; b: Building | undefined }>()

/** The nearest building matching `key`'s test to where you are; remembered while you stay close. */
export function nearestBy(key: string, pred: (b: Building) => boolean): Building | undefined {
  const here = hereTile() ?? { x: buildCity().w / 2, y: buildCity().h / 2 }
  const hit = near.get(key)
  if (hit && Date.now() - hit.at < 5000 && Math.hypot(hit.x - here.x, hit.y - here.y) < 20) return hit.b
  const b = nearest(pred)
  near.set(key, { at: Date.now(), x: here.x, y: here.y, b })
  if (near.size > 200) near.delete(near.keys().next().value!)
  return b
}

/** The nearest building of a kind or tag to where you are. */
export function nearest(pred: (b: Building) => boolean): Building | undefined {
  const here = hereTile() ?? { x: buildCity().w / 2, y: buildCity().h / 2 }
  let best: Building | undefined
  let bestD = Infinity
  for (const b of buildCity().buildings) {
    if (!b.door || !pred(b)) continue
    const d = Math.hypot(b.door.x - here.x, b.door.y - here.y)
    if (d < bestD) {
      bestD = d
      best = b
    }
  }
  return best
}

/** The building a HUD target points at, if it's a place. */
export function targetBuilding(t: Target | null | undefined): Building | undefined {
  if (!t) return undefined
  if (t.building) return buildingById(t.building)
  if (t.map && t.map.includes(':')) return buildingById(t.map.split(':')[1]!)
  if (t.kind || t.tag) return nearestBy(`t|${t.kind ?? ''}|${t.tag ?? ''}`, (b) => (!t.kind || b.kind === t.kind) && (!t.tag || b.tags.includes(t.tag)))
  return undefined
}

/** Does what a HUD target or an alert's fix asks: open its app, or ride to its place. */
export function goTarget(t: Target | null | undefined): void {
  if (!t) return
  if (t.app && appIdOf(t.app)) return openApp(t.app)
  const b = targetBuilding(t)
  if (b) void waymo({ to: 'building', id: b.id, label: b.name })
  else if (t.x !== undefined && t.y !== undefined) void waymo({ to: 'place', x: t.x, y: t.y, label: t.label })
}

/** Back to the title screen, on purpose: this tab stops rejoining the character. */
export function leaveGame(): void {
  rememberChar(null)
  net.forget()
  net.send({ t: 'leave' })
  setUi({ screen: 'title', phone: null, me: null, company: null, hud: null, dialog: null, panel: null, moments: [], tutorial: null, guide: null })
}

/** Closes whatever is on top. True if something closed. */
export function closeTop(): boolean {
  const s = getUi()
  if (s.ask) {
    s.ask.resolve(false)
    setUi({ ask: null })
    return true
  }
  const moment = s.moments.find((m) => m.kind !== 'reward')
  if (moment) {
    setUi({ moments: s.moments.filter((m) => m !== moment) })
    return true
  }
  if (s.neg) {
    setUi({ neg: null })
    return true
  }
  if (s.decor && !s.phone && !s.panel) {
    setUi({ decor: null })
    return true
  }
  const picker = entryUi.get().picker
  if (picker && !s.phone) {
    picker.close()
    return true
  }
  if (s.phone) {
    setUi({ phone: null })
    return true
  }
  if (s.panel) {
    setUi({ panel: null })
    return true
  }
  if (s.dialog) {
    game?.closeDialog()
    return true
  }
  if (s.tutorial !== null) {
    setUi({ tutorial: null })
    return true
  }
  return false
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "in 3h", "in 12 min", "now" for a world time (ms), in game time. */
export function untilLabel(at: number): string {
  const ms = at - net.now()
  if (ms <= 0) return 'now'
  if (ms >= GAME_DAY_MS) return `in ${Math.round(ms / GAME_DAY_MS)}d`
  const hours = ms / GAME_HOUR_MS
  if (hours >= 1) return `in ${Math.round(hours)}h`
  return `in ${Math.max(1, Math.round(hours * 60))} min`
}
