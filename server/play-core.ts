// What FTA's street play keeps per player (finds, lockpicking practice, gigs, break-in entries,
// today's takings and tallies) as one row in the world's module table, where a player is, and the
// push that tells their page: `{ t: 'ext', ns: 'play', data: PlayPush }`.

import { TILE } from '../src/engine/types'
import type { Player } from '../src/shared/model'
import { FINDS, type Gig, type GigOffer, type Heist, lockLevel, type PlayPush, type PlayView, STREAK_GAP_MS } from '../src/shared/play'
import type { Building } from '../src/worlds/sf/city'
import { buildingOf, whereIs } from './kit'
import type { Session, World } from './world'

export interface PlayRow {
  found: string[]
  lockXp: number
  gig: Gig | null
  offers: GigOffer[]
  /** The game hour the offers were made in. */
  offersAt: number
  entries: { building: string; until: number; alarm: boolean; guard: boolean }[]
  /** Spots taken inside buildings, by `${building}:${day}`. */
  taken: Record<string, number[]>
  /** Per game day: `cash:${day}`, `loot:${day}`, `gigs:${day}`, `fence:${day}`, `knock:${building}:${day}`. */
  tally: Record<string, number>
  cooldowns: Record<string, number>
  /** Gigs in a row and when the last one ended (ms). */
  streak?: { n: number; at: number }
  heist?: Heist | null
}

const fresh = (): PlayRow => ({ found: [], lockXp: 0, gig: null, offers: [], offersAt: -1, entries: [], taken: {}, tally: {}, cooldowns: {} })

export function playRow(w: World, p: Player): PlayRow {
  return w.ext<PlayRow>('play', p.id, fresh)!
}

export const savePlay = (w: World, p: Player) => w.saveExt('play', p.id)

/** Drops tallies and takings older than yesterday. */
export function pruneDays(r: PlayRow, day: number): void {
  for (const k of Object.keys(r.tally)) {
    const d = Number(k.split(':').pop())
    if (isFinite(d) && d < day - 1) delete r.tally[k]
  }
  for (const k of Object.keys(r.taken)) if (Number(k.split(':').pop()) < day - 1) delete r.taken[k]
  const now = Date.now()
  r.entries = r.entries.filter((e) => e.until > now)
  for (const [k, t] of Object.entries(r.cooldowns)) if (t < now) delete r.cooldowns[k]
}

export function playView(w: World, p: Player, day: number): PlayView {
  const r = playRow(w, p)
  const now = Date.now()
  const taken: Record<string, number[]> = {}
  for (const [k, v] of Object.entries(r.taken)) if (k.endsWith(`:${day}`)) taken[k.slice(0, k.lastIndexOf(':'))] = v
  return {
    found: r.found,
    total: FINDS.length,
    lockLevel: lockLevel(r.lockXp),
    lockXp: r.lockXp,
    gig: r.gig,
    offers: r.offers,
    entries: r.entries.filter((e) => e.until > now),
    taken,
    gigsToday: r.tally[`gigs:${day}`] ?? 0,
    streak: r.streak && now - r.streak.at < STREAK_GAP_MS ? r.streak.n : 0,
    heist: r.heist ?? null,
  }
}

export function pushPlay(w: World, p: Player, m: PlayPush): void {
  const s = w.online.get(p.id)
  if (s) w.send(s, { t: 'ext', ns: 'play', data: m })
}

export const pushPlayState = (w: World, p: Player, day: number) => pushPlay(w, p, { k: 'state', s: playView(w, p, day) })

/** How far (tiles) a session is from a tile on the outdoor map; inside a building counts as at its door. */
export function tilesFrom(s: Session, map: string, x: number, y: number): number {
  if (s.map === map) return Math.hypot(s.x / TILE - (x + 0.5), s.y / TILE - (y + 0.5))
  const at = whereIs(s)
  return at && at.map === map ? Math.hypot(at.x - x, at.y - y) : Infinity
}

/** Whether a session is inside this building (any floor), or one of the businesses in it. */
export function insideOf(s: Session, b: Building): boolean {
  const here = buildingOf(s.map)
  return !!here && (here.id === b.id || here.parent === b.id || b.parent === here.id)
}
