// What every server module shares: the action context, small argument helpers, money and
// experience helpers, finding buildings, and the module registry. A module (life.ts, founding.ts,
// and the social, agents and crime modules) calls registerModule() once with its actions and
// hooks, and actions.ts imports it with one line. Actions run through act() in actions.ts, so
// every module gets the same jail, hospital and rate-limit checks and the same save-and-send.

import { hashStr, money, rng } from '../src/engine/math'
import { Cell, TILE } from '../src/engine/types'
import { worldTime } from '../src/shared/clock'
import type { CheerKind, MoneyTier } from '../src/shared/fta'
import type { Alert, Challenge, Company, Hud, Player, Skill } from '../src/shared/model'
import { SKILLS } from '../src/shared/model'
import { PLACE_GROUPS, placeMatches } from '../src/worlds/sf/archetypes'
import { ECON } from '../src/worlds/sf/economy'
import { buildCity, type Building } from '../src/worlds/sf/city'
import { getMap, type MapContext } from '../src/worlds/sf/maps'
import { buildingById, regionFor, regions } from '../src/worlds/sf/regions'
import type { Session, World } from './world'

export interface Result {
  ok: boolean
  msg?: string
  data?: unknown
}

export type Args = Record<string, unknown>

/** What an action handler gets. `done` saves the player and company and sends them out. */
export interface ActCtx {
  w: World
  s: Session
  p: Player
  c: Company | null
  now: number
  day: number
  hour: number
  done(r: Result): Result
}

export type ActionHandler = (ctx: ActCtx, args: Args) => Result | Promise<Result>

export interface Module {
  name: string
  /** Client actions this module answers, by name. They win over the built-in ones. */
  actions?: Record<string, ActionHandler>
  /**
   * Runs before any action. Return a message to refuse it, 'allow' to let it through even when the
   * player is jailed or in hospital, or nothing to have no opinion.
   */
  guard?(ctx: ActCtx, action: string): string | 'allow' | undefined
  /** Every second. */
  tick?(w: World, now: number): void
  /** Every game hour, for each online player (after they heal). */
  hour?(w: World, p: Player, s: Session): void
  /** Every game day, after the companies and bills. */
  day?(w: World, day: number): void
  /** When a character joins (after a reconnect too). */
  joined?(w: World, p: Player, s: Session): void
  /** Extra HUD alerts for this player. */
  alerts?(w: World, p: Player, c: Company | null): Alert[]
  /** After any action this player took (the world's own story and challenge checks run too). */
  after?(w: World, p: Player, action: string): void
  /** An objective that comes before the story's step (`story` is that step's title), or nothing. */
  objective?(w: World, p: Player, c: Company | null, story: string): ModuleObjective | null
  /** Whose objective shows when several have one: the highest (default 0; ties go to the first registered). */
  objectivePriority?: number
}

/** What a module's objective says: the HUD adds the story's place in the list. */
export type ModuleObjective = Pick<Hud['objective'], 'title' | 'text' | 'how' | 'target' | 'reward'> & Partial<Pick<Hud['objective'], 'index' | 'total' | 'progress'>>

const MODULES: Module[] = []
const ACTIONS = new Map<string, { module: string; fn: ActionHandler }>()

export function registerModule(m: Module): void {
  if (MODULES.some((x) => x.name === m.name)) throw new Error(`module ${m.name} registered twice`)
  MODULES.push(m)
  for (const [name, fn] of Object.entries(m.actions ?? {})) {
    if (ACTIONS.has(name)) throw new Error(`action ${name} is claimed by ${ACTIONS.get(name)!.module} and ${m.name}`)
    ACTIONS.set(name, { module: m.name, fn })
  }
}

export const modules = (): readonly Module[] => MODULES
export const moduleAction = (name: string): ActionHandler | undefined => ACTIONS.get(name)?.fn

// ---------------------------------------------------------------- arguments and results

export const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0)
export const fail = (msg: string): Result => ({ ok: false, msg })
export const ok = (msg?: string, data?: unknown): Result => ({ ok: true, msg, data })
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

// ---------------------------------------------------------------- money, experience, the model budget

/**
 * Takes money from the player's company, the only wallet (rent, food, fares, bills, bail...).
 * Returns why not, or null when paid. A `reason` shows on the HUD with the amount.
 */
export function pay(w: World, p: Player, amount: number, reason?: string): string | null {
  const c = w.company(p)
  if (!c) return 'Pitch your idea first: everything runs on the company.'
  if (c.cash < amount) return `${c.name} only has ${money(c.cash)}.`
  c.cash = Math.round((c.cash - amount) * 100) / 100
  w.saveCompany(c)
  if (reason) moneyNote(w, c, -amount, reason)
  return null
}

/** Moves money into (or, negative, out of) the player's company even past zero: wages, sales, fines. */
export function credit(w: World, p: Player, amount: number, reason?: string, tier?: MoneyTier): void {
  const c = w.company(p)
  if (!c || !amount) return
  c.cash = Math.round((c.cash + amount) * 100) / 100
  w.saveCompany(c)
  w.sendCompany(c)
  if (reason) moneyNote(w, c, amount, reason, tier)
}

/** Tells the founders' pages why the company's cash moved, for the HUD's coins (pages show unexplained changes unlabelled). */
export function moneyNote(w: World, c: Company | null | undefined, delta: number, reason: string, tier?: MoneyTier): void {
  if (!c || !delta) return
  const m = { t: 'fta' as const, m: { k: 'money' as const, delta: Math.round(delta * 100) / 100, reason: reason.slice(0, 80), ...(tier ? { tier } : {}) } }
  for (const f of c.founders) {
    const s = w.online.get(f)
    if (s) w.send(s, m)
  }
}

/** A moment worth a cheer on the founders' pages: a hire, a signed customer. */
export function cheer(w: World, c: Company | null | undefined, kind: CheerKind, title: string, sub?: string, amount?: number): void {
  if (!c) return
  const m = { t: 'fta' as const, m: { k: 'cheer' as const, kind, title: title.slice(0, 60), ...(sub ? { sub: sub.slice(0, 80) } : {}), ...(amount ? { amount: Math.round(amount) } : {}) } }
  for (const f of c.founders) {
    const s = w.online.get(f)
    if (s) w.send(s, m)
  }
}

/** The company's bank balance, the only money a player has (0 before the idea). */
export const cashOf = (w: World, p: Player) => w.company(p)?.cash ?? 0

export function gainXp(p: Player, xp: Partial<Record<Skill, number>>): void {
  for (const [k, v] of Object.entries(xp)) if (SKILLS.includes(k as Skill)) p.xp[k as Skill] += v ?? 0
}

/** Hours of work, building or waiting on a build a founder may still fast-forward today (economy.ts). */
export function ffLeft(p: Player, day: number): number {
  return Math.max(0, ECON.ffHoursPerDay - (p.stats[`ff:${day}`] ?? 0))
}
/** Spends fast-forward hours for today (and forgets older days). */
export function useFf(p: Player, day: number, hours: number): void {
  for (const k of Object.keys(p.stats)) if (k.startsWith('ff:') && Number(k.slice(3)) < day - 1) delete p.stats[k]
  p.stats[`ff:${day}`] = (p.stats[`ff:${day}`] ?? 0) + Math.max(0, hours)
}
export const FF_SPENT = 'You’ve fast-forwarded a full day’s work today. The rest happens as the day goes by.'

/** Model calls a player may start: a burst and a daily cap. */
const AI_PER_MINUTE = 20
const AI_PER_DAY = 600

export function aiAllowed(s: Session, p: Player): boolean {
  const now = Date.now()
  s.ai.push(now)
  while (s.ai.length && s.ai[0]! < now - 60_000) s.ai.shift()
  const day = new Date().toISOString().slice(0, 10)
  if (p.stats[`ai_${day}`] === undefined) for (const k of Object.keys(p.stats)) if (k.startsWith('ai_')) delete p.stats[k]
  p.stats[`ai_${day}`] = (p.stats[`ai_${day}`] ?? 0) + 1
  return s.ai.length <= AI_PER_MINUTE && p.stats[`ai_${day}`]! <= AI_PER_DAY
}

export const incorporated = (c: Company | null) => !!c?.log.some((l) => l.text.includes('incorporated'))

export const ctxFor = (w: World, day: number): MapContext => ({ unit: (id) => w.units.get(id), day })

export const today = () => worldTime(Date.now()).day

// ---------------------------------------------------------------- places

/** The building a map belongs to. */
export function buildingOf(map: string): Building | undefined {
  if (map.startsWith('b:') || map.startsWith('u:') || map.startsWith('s:')) return buildingById(map.split(':')[1]!)
  return undefined
}

/** The kind of place a session is in: a building's kind, or 'street' / 'park' outdoors. */
export function placeKindOf(map: string): string {
  return buildingOf(map)?.kind ?? (map === 'sf' || map === 'peninsula' ? 'street' : map)
}

/** Where a session is, in tiles on its outdoor map (a building's door when indoors). */
export function whereIs(s: { map: string; x: number; y: number }): { map: string; x: number; y: number } | null {
  if (s.map === 'sf' || s.map === 'peninsula') return { map: s.map, x: s.x / TILE, y: s.y / TILE }
  const b = buildingOf(s.map)
  if (b) return { map: b.map, x: b.door?.x ?? b.x, y: b.door?.y ?? b.y }
  return null
}

/** Every building with a door per place group, worked out once per group (the city never changes). */
const byGroup = new Map<string, Building[]>()
function groupList(group: string): Building[] {
  let list = byGroup.get(group)
  if (!list) {
    list = []
    for (const r of regions()) for (const b of r.buildings) if (b.door && placeMatches(group, b.kind)) list.push(b)
    byGroup.set(group, list)
  }
  return list
}

/** Buildings of a kind or place group, nearest to a point first (a fresh array the caller may keep). */
export function buildingsOf(group: string, near?: { x: number; y: number } | null, map = 'sf'): Building[] {
  const list = groupList(group)
  const home = list.filter((b) => b.map === map)
  const pool = home.length ? home : [...list]
  if (near) pool.sort((a, b) => Math.hypot(a.door!.x - near.x, a.door!.y - near.y) - Math.hypot(b.door!.x - near.x, b.door!.y - near.y))
  return pool
}

/** True when some building in the world is of this kind or group (the map decides what exists). */
export const placeExists = (group: string) => groupList(group).length > 0

/** Builds every place group's list in one pass over the buildings, at startup rather than in a tick. */
export function warmGroups(): void {
  const lists = new Map<string, Building[]>(Object.keys(PLACE_GROUPS).map((g) => [g, []]))
  for (const r of regions())
    for (const b of r.buildings) {
      if (!b.door) continue
      for (const [g, list] of lists) if (placeMatches(g, b.kind)) list.push(b)
    }
  for (const [g, list] of lists) byGroup.set(g, list)
}

/** A spot inside a map to put someone: its spawn, in pixels. */
export function spawnIn(w: World, mapId: string): { x: number; y: number } {
  const m = getMap(mapId, ctxFor(w, today()))
  const sp = m?.spawn ?? { x: 5, y: 5 }
  return { x: sp.x * TILE + 16, y: sp.y * TILE + 16 }
}

/** Open tiles a spot must reach to count as street, not a sealed pocket in a building's shape. */
const ROOMY = 48

/** Every door tile of a map, by tile index: nobody is dropped on one (a step would walk them in). */
const doorTiles = new WeakMap<object, Set<number>>()
function doorsOf(city: ReturnType<typeof buildCity>): Set<number> {
  let set = doorTiles.get(city)
  if (!set) {
    set = new Set(city.doors.map((d) => d.y * city.w + d.x))
    doorTiles.set(city, set)
  }
  return set
}

/**
 * The nearest tile to (x, y) on an outdoor map someone can stand on and walk away from: open,
 * not part of any building's lot, not a doorway, and connected to at least ROOMY open tiles.
 * Tiles in, out too.
 */
export function standable(x: number, y: number, map = 'sf'): { x: number; y: number } {
  const city = regionFor(map) ?? buildCity()
  const W = city.w
  const H = city.h
  const doors = doorsOf(city)
  const free = (tx: number, ty: number) => tx >= 0 && ty >= 0 && tx < W && ty < H && city.cells[ty * W + tx] === Cell.Open && !city.owner[ty * W + tx] && !doors.has(ty * W + tx)
  const roomy = (tx: number, ty: number) => {
    const seen = new Set<number>([ty * W + tx])
    const queue = [ty * W + tx]
    while (queue.length && seen.size < ROOMY) {
      const i = queue.shift()!
      const cx = i % W
      const cy = (i - cx) / W
      for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]] as const)
        if (free(nx, ny) && !seen.has(ny * W + nx)) {
          seen.add(ny * W + nx)
          queue.push(ny * W + nx)
        }
    }
    return seen.size >= ROOMY
  }
  const x0 = Math.round(x)
  const y0 = Math.round(y)
  for (let r = 0; r <= 40; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        if (free(x0 + dx, y0 + dy) && roomy(x0 + dx, y0 + dy)) return { x: x0 + dx, y: y0 + dy }
      }
  return { x: Math.max(0, Math.min(W - 1, x0)), y: Math.max(0, Math.min(H - 1, y0)) }
}

/**
 * Where a ride drops you for a building: on the sidewalk a step clear of the doorstep, on the side
 * facing away from the building (never the door tile, nor the tile in front of it where a step
 * walks you in), as a standable tile.
 */
export function frontOf(b: Building): { x: number; y: number } {
  if (!b.door) return standable(b.x + b.w / 2, b.y + b.d, b.map)
  const city = regionFor(b.map) ?? buildCity()
  const cx = b.x + b.w / 2
  const cy = b.y + b.d / 2
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < city.w && y < city.h && city.cells[y * city.w + x] === Cell.Open && !city.owner[y * city.w + x]
  let best: { x: number; y: number } | null = null
  let bestOut = -Infinity
  const door = b.door
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const x: number = door.x + dx
    const y: number = door.y + dy
    if (!open(x, y)) continue
    const out = dx * (door.x - cx) + dy * (door.y - cy)
    if (out > bestOut) {
      bestOut = out
      best = open(x + dx, y + dy) ? { x: x + dx, y: y + dy } : { x, y }
    }
  }
  return best ? standable(best.x, best.y, b.map) : standable(door.x, door.y, b.map)
}

const OUTDOOR = new Set(['sf', 'peninsula'])

/** A pixel position on an outdoor map moved onto the nearest standable tile (indoor maps pass through). */
export function onStreet(to: { map: string; x: number; y: number }): { map: string; x: number; y: number } {
  if (!OUTDOOR.has(to.map)) return to
  const tx = Math.floor(to.x / TILE)
  const ty = Math.floor(to.y / TILE)
  const t = standable(tx, ty, to.map)
  return t.x === tx && t.y === ty ? to : { map: to.map, x: t.x * TILE + 16, y: t.y * TILE + 16 }
}

/** Moves a player: their saved position, their session, and their page. Never onto a wall or into a building. */
export function warp(w: World, p: Player, target: { map: string; x: number; y: number }, why: string): void {
  const to = onStreet(target)
  p.pos = { ...to }
  w.savePos(p)
  const s = w.online.get(p.id)
  if (s) {
    s.map = to.map
    s.x = to.x
    s.y = to.y
    w.send(s, { t: 'warp', map: to.map, x: to.x, y: to.y, why })
  }
}

/** A stable pseudo-random generator for a player and a purpose. */
export const rngFor = (p: Player, salt: string) => rng(hashStr(`${p.id}|${salt}`))

/** Re-exported so modules can count progress on challenges (founding.ts). */
export type { Challenge }
