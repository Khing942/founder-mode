// Shared plumbing for FTA's server modules: the per-player and per-company state they keep in
// their own table, argument helpers, the model-call allowance (the same budget actions.ts uses),
// pushes to the page, and where a player or company is on the map.

import { TILE } from '../src/engine/types'
import { GAME_HOUR_MS } from '../src/shared/clock'
import type { AgentLive, AgentStats, AgentStep, BuildJob, Bug, CampaignResult, Candidate, CourtCase, Feature, FtaPush, Lead, Loot, Meeting, PlaceRef, Pursuit, RecordEntry } from '../src/shared/fta'
import type { Company, Item, Player } from '../src/shared/model'
import { buildCity } from '../src/worlds/sf/city'
import { buildingById } from '../src/worlds/sf/regions'
import type { Result } from './actions'
import { FtaStore } from './fta-store'
import type { Session, World } from './world'

export type { Result }
export type Args = Record<string, unknown>

export const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
export const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && v.trim() && isFinite(Number(v)) ? Number(v) : 0)
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export const fail = (msg: string): Result => ({ ok: false, msg })
export const ok = (msg?: string, data?: unknown): Result => ({ ok: true, msg, data })
export const uid = () => Math.random().toString(36).slice(2, 10)
export const hoursMs = (h: number) => h * GAME_HOUR_MS
/** Lets the server breathe between steps of a long job (a rivals day, an edition): never inside a tick. */
export const yieldTick = () => new Promise<void>((r) => setTimeout(r, 0))
/** Money to the cent. */
export const cents = (n: number) => Math.round(n * 100) / 100

// ---------------------------------------------------------------- state

export interface JailRec {
  charge: string
  since: number
  releaseAt: number
  bail: number
  /** Set when the stay is a sentence (no bail). */
  sentence: boolean
}

export interface PlayerFta {
  crime: {
    heat: number
    /** Last decay (ms). */
    at: number
    probationUntil: number
    pursuit: Pursuit | null
    jail: JailRec | null
    case: CourtCase | null
    /** Charges and evidence piling up for the next arrest. */
    open: { kind: string; heat: number; police: boolean; witnesses: number; value: number; at: number }[]
    /** 0..100: how strong the prosecution's case is for the pending hearing; scores of each defense round. */
    evidence: number
    defense: number[]
    /** They skipped a court date: the judge remembers. */
    missed?: boolean
    record: RecordEntry[]
    loot: Loot[]
    access: { building: string; name: string; until: number }[]
    freeRidesUntil: number
    hackXp: number
    cooldowns: Record<string, number>
    /** Thefts per building per game day, and hacked cash per game day. */
    tally: Record<string, number>
    /** The last car they stole (its model), until the market's chop shop buys it or DPD takes it back. */
    hotCar?: { model: string; at: number } | null
  }
  x: { handle: string; followers: number; posts: number }
  strava: {
    fitness: number
    km: number
    runs: number
    kudos: number
    active: { session: string; name: string; route: [number, number][]; startedAt: number; endsAt: number; km: number; size: number } | null
    log: { name: string; km: number; at: number; kudos: number }[]
    done: string[]
    mr: { event: string; checkins: number[]; talked: number } | null
  }
  meetings: Meeting[]
  inbox: { key: string; name: string; channel: 'linkedin' | 'x'; last: string; at: number }[]
}

export interface AgentRec {
  key: string
  stats: AgentStats
  status: 'idle' | 'walking' | 'working' | 'talking' | 'away'
  /** Waiting for a route (the tick's route budget ran out): begin the step again next tick. */
  routing?: boolean
  /** The errand in progress; `owner` is the founder who asked (spending and heat land on them). */
  task: { id: string; owner: string; text: string; steps: AgentStep[]; step: number; budget: number; spent: number; log: string[]; stepEnds: number; started: number } | null
  queue: { owner: string; text: string; steps: AgentStep[]; budget: number }[]
  x: number
  y: number
  move: AgentLive['move']
  dest: PlaceRef | null
  doing: string
  say: string
  /** This game day's errands, wins and misses (morale), and why morale is where it is. */
  today?: { day: number; tasks: number; wins: number; misses: number }
  moraleWhy?: string
  /** A rival's offer they're weighing (rivals.ts sets it). */
  offer?: { rival: string; rivalId: string; salary: number; until: number } | null
  /** The weekly 1:1: in progress (turns so far, morale it moved), and the game day of the last one. */
  oneOnOne?: { turns: number; delta: number } | null
  lastOneOnOne?: number
  /** Cash they skimmed and nobody has noticed yet, and all-time. */
  pocketed: number
  pocketedTotal: number
  awayUntil: number
}

export interface CompanyFta {
  agents: Record<string, AgentRec>
  product: { release: string; debt: number; features: Feature[]; bugs: Bug[]; job: BuildJob | null; queue: BuildJob[]; changelog: { v: string; at: number; lines: string[] }[]; at: number }
  leads: Lead[]
  candidates: Candidate[]
  items: Item[]
  yc: {
    status: 'interview' | 'accepted' | 'rejected'
    batch: string
    app: string
    transcript: { who: 'partner' | 'you'; name: string; text: string; model?: string | null }[]
    asked: number
    total: number
    /** Answers to tap for the question on the table. */
    choices?: string[]
    scores: number[]
    funded: boolean
    feedback: string
    retryAt: number
  } | null
  campaigns: CampaignResult[]
  launches: string[]
  x: { handle: string; followers: number; posts: number }
}

const stores = new WeakMap<World, FtaStore>()

export function store(w: World): FtaStore {
  let s = stores.get(w)
  if (!s) {
    s = new FtaStore(w.store.db)
    stores.set(w, s)
  }
  return s
}

const handleOf = (name: string) => name.replace(/[^A-Za-z0-9_]/g, '').slice(0, 15) || 'founder'

export function pf(w: World, p: Player): PlayerFta {
  const st = store(w)
  let v = st.get<PlayerFta>(`p:${p.id}`)
  if (!v) {
    v = {
      crime: { heat: 0, at: Date.now(), probationUntil: 0, pursuit: null, jail: null, case: null, open: [], evidence: 0, defense: [], record: [], loot: [], access: [], freeRidesUntil: 0, hackXp: 0, cooldowns: {}, tally: {} },
      x: { handle: handleOf(p.name), followers: 40 + (p.name.length * 7) % 60, posts: 0 },
      strava: { fitness: 20, km: 0, runs: 0, kudos: 0, active: null, log: [], done: [], mr: null },
      meetings: [],
      inbox: [],
    }
    st.put(`p:${p.id}`, v)
  }
  return v
}

export function cf(w: World, c: Company): CompanyFta {
  const st = store(w)
  let v = st.get<CompanyFta>(`c:${c.id}`)
  if (!v) {
    v = {
      agents: {},
      product: { release: '0.0.0', debt: 0, features: [], bugs: [], job: null, queue: [], changelog: [], at: Date.now() },
      leads: [],
      candidates: [],
      items: [],
      yc: null,
      campaigns: [],
      launches: [],
      x: { handle: handleOf(c.name), followers: 25, posts: 0 },
    }
    st.put(`c:${c.id}`, v)
  }
  return v
}

export const savePf = (w: World, p: Player) => store(w).mark(`p:${p.id}`)
export const saveCf = (w: World, c: Company) => store(w).mark(`c:${c.id}`)

// ---------------------------------------------------------------- model budget

const AI_PER_MINUTE = 20
const AI_PER_DAY = 600
const recentAi = new WeakMap<Session, number[]>()

/** Whether a player may start another model call now (shares the daily count with actions.ts). */
export function aiOk(s: Session | undefined, p: Player): boolean {
  const now = Date.now()
  const day = new Date().toISOString().slice(0, 10)
  if (p.stats[`ai_${day}`] === undefined) for (const k of Object.keys(p.stats)) if (k.startsWith('ai_')) delete p.stats[k]
  p.stats[`ai_${day}`] = (p.stats[`ai_${day}`] ?? 0) + 1
  let list = s ? recentAi.get(s) : undefined
  if (s && !list) recentAi.set(s, (list = []))
  if (list) {
    list.push(now)
    while (list.length && list[0]! < now - 60_000) list.shift()
  }
  return (list?.length ?? 0) <= AI_PER_MINUTE && p.stats[`ai_${day}`]! <= AI_PER_DAY
}

// ---------------------------------------------------------------- pushes

export function push(w: World, p: Player | string, m: FtaPush): void {
  const s = w.online.get(typeof p === 'string' ? p : p.id)
  if (s) w.send(s, { t: 'fta', m })
}

export function pushCompany(w: World, c: Company, m: FtaPush): void {
  for (const f of c.founders) push(w, f, m)
}

export function pushAll(w: World, m: FtaPush): void {
  w.broadcast({ t: 'fta', m })
}

export function toast(w: World, p: Player | string, text: string, kind: 'good' | 'bad' | 'info' = 'info'): void {
  push(w, p, { k: 'toast', text, kind })
}

// ---------------------------------------------------------------- where things are

/** The building a map id belongs to (b:, u:, s: maps). */
export function buildingOfMap(map: string) {
  if (map.startsWith('b:') || map.startsWith('u:') || map.startsWith('s:')) return buildingById(map.split(':')[1]!)
  return undefined
}

/** The outdoor tile of a building's door. */
export function doorOf(b: { door: { x: number; y: number } | null; x: number; y: number; w: number; d: number }): [number, number] {
  return b.door ? [b.door.x, b.door.y] : [Math.round(b.x + b.w / 2), b.y + b.d]
}

/** Where a player is on the outdoor map, in tiles: their spot outside, or the door of the building they're in. */
export function whereIs(w: World, p: Player): { map: string; x: number; y: number } {
  const s = w.online.get(p.id)
  const map = s?.map || p.pos.map
  const px = s ? s.x : p.pos.x
  const py = s ? s.y : p.pos.y
  if (map === 'sf') return { map, x: Math.floor(px / TILE), y: Math.floor(py / TILE) }
  const b = buildingOfMap(map)
  if (b && b.map === 'sf') {
    const [x, y] = doorOf(b)
    return { map: 'sf', x, y }
  }
  const city = buildCity()
  return { map: 'sf', x: city.spawn.x, y: city.spawn.y }
}

/** Where a company's people start from: the office door, else the first online founder. */
export function homeBase(w: World, c: Company): [number, number] {
  const b = c.office ? buildingOfMap(c.office) : undefined
  if (b && b.map === 'sf') return doorOf(b)
  for (const f of c.founders) {
    const p = w.players.get(f)
    if (p && w.online.has(f)) {
      const at = whereIs(w, p)
      return [at.x, at.y]
    }
  }
  const city = buildCity()
  return [city.spawn.x, city.spawn.y]
}

export const companyOf = (w: World, p: Player): Company | null => w.company(p)
