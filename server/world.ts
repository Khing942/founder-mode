// The one shared world: every character, company and lease, the people online and where they
// stand, the chat, the news and the leaderboard. Companies run while any founder is online; the
// clock is shared. Nobody signs in: a visitor is known by a random key their page keeps (Community
// frames the game on another site, where cookies don't survive) and owns any number of characters,
// one company each. Modules (kit.ts) hook the clock: tick, hour, day, joined, alerts.

import type { ServerWebSocket } from 'bun'
import { createHash } from 'node:crypto'
import { randomLook } from '../src/engine/art/people'
import { TILE } from '../src/engine/types'
import { isOpen, worldTime } from '../src/shared/clock'
import type { Company, Hud, LeaderRow, NewsItem, Player, Target } from '../src/shared/model'
import { WORLD_VERSION } from '../src/shared/model'
import { type CharSummary, type ClientMsg, PEER_RADIUS_TILES, POS_HZ, type ServerMsg } from '../src/shared/protocol'
import type { UnitState } from '../src/worlds/sf/maps'
import { unitDirectory } from '../src/worlds/sf/units'
import { buildingById } from '../src/worlds/sf/regions'
import { archetypeThesis, burnOf, healHour, livingPerMonth, newCompany, newPlayer, normalizeCompany, normalizePlayer, simulateDay, START_POS, valuationOf } from '../src/worlds/sf/sim'
import { actOfChapter, alertsOf, challengeProgress, chapterForStep, currentStep, firstVenue, STORY, stepHow } from '../src/worlds/sf/story'
import { storyMissions } from '../src/shared/storylines'
import { act } from './actions'
import type { Store } from './db'
import { aiAvailable } from './ai'
import { checkChallenges, noteEvent } from './founding'
import { buildingsOf, type ModuleObjective, moneyNote, modules, onStreet, placeKindOf, whereIs } from './kit'
import { discharge, homeRent } from './life'
import { chatter, type NpcMemory } from './prompts'
import { watchLevel } from './crime'
import { pf } from './fta-core'
import { record, timed } from './perf'
import { noteLease } from './housing'
import { ftaJoin, ftaTick } from './fta' // fta:
import { buildProgress } from './product'
import { restoreSave } from './save-state'

export interface SocketData {
  /** The client's address (server/client-ip.ts): what per-IP limits key on. */
  ip: string
  /** The socket's own peer (Render's proxy in production, loopback locally). */
  peer?: string
}

export interface Session {
  ws: ServerWebSocket<SocketData>
  account: string | null
  player: string | null
  map: string
  x: number
  y: number
  dir: number
  pose: string
  ride: string | null
  moving: boolean
  known: Set<string>
  msgs: number[]
  chats: number[]
  ai: number[]
  lastWork: number
  busy: boolean
  /** Damage the page reported lately: [when, health lost]. */
  hurt: [number, number][]
  lastSkip: number
  /** Bumped whenever this player's position or pose changes; peers resend on a new version. */
  ver: number
  /** Velocity from the last two reports (px a second) and when the last report came. */
  vx: number
  vy: number
  posAt: number
  /** `pos` rate limit: tokens refill at POS_HZ. */
  posTokens: number
  posTokAt: number
  /** The peers this page knows, with the version it last got for each, and the map that was on. */
  seen: Map<string, number>
  seenMap: string
  seq: number
  /** When this page joined: a notice is kept until the page has been up a few seconds. */
  joinedAt: number
}

/** What the network did lately, for /api/stats and the load test. */
export interface NetStats {
  batches: number
  bytes: number
  /** Sends the socket dropped, and batches skipped because a page was too far behind. */
  dropped: number
  slow: number
  /** Durations (ms) of recent ticks and peer passes. */
  tickMs: number[]
  peersMs: number[]
}

const MAX_CHARACTERS = 12
/** Local chat carries this far. */
const VIEW = 40 * TILE
const RADIUS = PEER_RADIUS_TILES * TILE
/** A page with this much unsent data skips peer batches until it catches up. */
const SLOW_BYTES = 256 * 1024
/** Fastest believable movement, px a second (a car at full speed, with margin). */
const MAX_SPEED = 40 * TILE
/** Actions that may run once per person at a time (a chat with each), not once per player. */
const PER_TARGET: Record<string, string> = { talk: 'npc', neg_say: 'id', neg_open: 'target', li_dm: 'key', x_dm: 'key', dm: 'key', drafts: 'for' }
/** A notice is cleared once the page that got it has been up this long. */
const NOTICE_SEEN_MS = 4000
/** The most a tick spends on players' game hours; the rest wait a tick. */
const HOUR_SLICE_MS = 2
/** How often the leaderboard is rebuilt and, when it changed, sent to everyone. */
const BOARD_EVERY_MS = 5_000

/** How often the overheard lines are rewritten. */
const CHATTER_EVERY_MS = 8 * 60_000

export class World {
  readonly players = new Map<string, Player>()
  readonly accountOf = new Map<string, string>()
  readonly companies = new Map<string, Company>()
  readonly units = new Map<string, UnitState>()
  readonly sessions = new Set<Session>()
  readonly online = new Map<string, Session>()
  readonly news: NewsItem[]
  private readonly mem = new Map<string, NpcMemory>()
  private readonly extRows = new Map<string, unknown>()
  /** Actions running now, by player, action and (for chats) the person: see `act`. */
  private readonly inFlight = new Set<string>()
  private readonly dirty = { players: new Set<string>(), pos: new Set<string>(), companies: new Set<string>(), units: new Set<string>(), mem: new Set<string>(), ext: new Set<string>() }
  private lastHour: number
  private board: LeaderRow[] = []
  private boardKey = ''
  /** Each company's leaderboard row, and the companies saved since the last rebuild. */
  private readonly boardRows = new Map<string, LeaderRow>()
  private readonly boardChanged = new Set<string>()
  private boardAt = 0
  /** The build and world version pages compare on hello (main.ts sets the build part). */
  version = String(WORLD_VERSION)
  readonly net: NetStats = { batches: 0, bytes: 0, dropped: 0, slow: 0, tickMs: [], peersMs: [] }
  /** What strangers say as you pass, rewritten by the model every few minutes while anyone plays. */
  private overheard: string[] = []
  private overheardAt = 0

  constructor(readonly store: Store) {
    for (const { account, player } of store.players()) {
      this.players.set(player.id, normalizePlayer(player))
      this.accountOf.set(player.id, account)
    }
    // Where they last stood: written every second while they move, newer than their row's copy.
    for (const r of store.positions()) {
      const p = this.players.get(r.id)
      if (p) p.pos = { map: r.map, x: r.x, y: r.y }
    }
    for (const c of store.companies()) this.companies.set(c.id, normalizeCompany(c))
    for (const u of store.units()) this.units.set(u.id, u)
    this.news = store.news(60)
    this.lastHour = Math.floor(worldTime(Date.now()).hour)
    for (const p of this.players.values()) this.foldSavings(p)
    const version = Number(store.meta('world_version') ?? 0)
    if (version < WORLD_VERSION) this.rebuilt(version)
    else this.dropMissingUnits()
    this.flush()
    this.rebuildBoard()
  }

  /**
   * Saves from before the company was the only wallet: personal savings and medical debt move into
   * the player's company. A landed player without one gets a company to hold them; one still on the
   * flight keeps nothing (founding gives every company its starting cash).
   */
  private foldSavings(p: Player): void {
    const old = p as Player & { cash?: number; debt?: number; salary?: number }
    if (old.cash === undefined && old.debt === undefined && old.salary === undefined) return
    let c = this.company(p)
    if (!c && p.intro.phase === 'done') {
      const day = worldTime(Date.now()).day
      let name = `${p.name} Ventures`
      for (let i = 2; [...this.companies.values()].some((x) => x.name.toLowerCase() === name.toLowerCase()); i++) name = `${p.name} Ventures ${i}`
      c = newCompany(`c_${crypto.randomUUID().slice(0, 10)}`, p, name, 'Something new in Dallas', 'A company in the making.', archetypeThesis('saas', 50, 'Find the problem first.', 'We fix the annoying part.'), day, 'saas')
      c.cash = 0
      this.companies.set(c.id, c)
      p.companyId = c.id
    }
    if (c) {
      c.cash = Math.round(c.cash + (old.cash ?? 0))
      c.debt += Math.round(old.debt ?? 0)
      this.dirty.companies.add(c.id)
    }
    delete old.cash
    delete old.debt
    delete old.salary
    this.dirty.players.add(p.id)
  }

  /**
   * The city changed shape: keep every player and company, drop homes, offices and positions
   * (unit ids and coordinates changed), refund deposits, and send everyone back to DAL.
   */
  private rebuilt(from: number): void {
    if (this.players.size || this.companies.size) {
      for (const p of this.players.values()) {
        const pc = this.company(p)
        if (pc) for (const amount of Object.values(p.deposits)) pc.cash += amount
        p.deposits = {}
        p.home = null
        p.pos = { ...START_POS }
        p.scouting = []
        p.hospital = null
        // Version 2 rebuilt the city from scratch; later versions only re-lot the blocks.
        if (from < 2) p.story.step = 0
        if (p.car) p.car.parked = null
        p.notice =
          from < 2
            ? 'Dallas was rebuilt street by street. Your company is safe: find a new home and office.'
            : 'Every building in the city is now the real one. Your deposits are back in the company account: find a new home and office.'
        this.dirty.players.add(p.id)
      }
      for (const c of this.companies.values()) {
        for (const amount of Object.values(c.deposits)) c.cash += amount
        c.deposits = {}
        c.office = null
        c.extraOffices = []
        c.rent = 0
        c.seats = 0
        this.dirty.companies.add(c.id)
      }
      this.units.clear()
      this.store.clearUnits()
      console.log(`[world] rebuilt from version ${from} to ${WORLD_VERSION}: ${this.players.size} players, ${this.companies.size} companies kept`)
    }
    this.flush()
    this.store.setMeta('world_version', String(WORLD_VERSION))
  }

  /**
   * Homes and offices whose unit no longer exists (the blocks were re-lotted without a world
   * version bump): the lease ends, the deposit goes back to the company, and the player is told.
   */
  private dropMissingUnits(): void {
    const units = unitDirectory()
    for (const p of this.players.values()) {
      if (!p.home || units.has(p.home)) continue
      const c = this.company(p)
      const deposit = p.deposits[p.home] ?? 0
      if (c && deposit) {
        c.cash += deposit
        this.dirty.companies.add(c.id)
      }
      delete p.deposits[p.home]
      this.units.delete(p.home)
      p.home = null
      p.notice ??= 'Your building was rebuilt and your lease ended. The deposit is back in the company account: find a new home in Zillow.'
      this.dirty.players.add(p.id)
    }
    for (const c of this.companies.values()) {
      const all = [c.office, ...(c.extraOffices ?? [])].filter((x): x is string => !!x)
      const gone = all.filter((id) => !units.has(id))
      if (!gone.length) continue
      for (const id of gone) {
        c.cash += c.deposits[id] ?? 0
        delete c.deposits[id]
        this.units.delete(id)
      }
      const kept = all.filter((id) => units.has(id))
      c.office = kept[0] ?? null
      c.extraOffices = kept.slice(1)
      c.seats = kept.reduce((n, id) => n + (units.get(id)?.capacity ?? 0), 0)
      c.rent = kept.reduce((n, id) => n + (this.units.get(id)?.rent ?? units.get(id)?.rent ?? 0), 0)
      this.dirty.companies.add(c.id)
      for (const f of c.founders) {
        const p = this.players.get(f)
        if (!p) continue
        p.notice ??= `${c.name}’s office building was rebuilt and the lease ended. The deposit is back: find a new office in Zillow.`
        this.dirty.players.add(p.id)
      }
    }
  }

  // ---------------------------------------------------------------- modules' own rows

  /** A module's row (namespace, id), loaded once and kept live; call saveExt after changing it. */
  ext<T>(ns: string, id: string, init?: () => T): T | undefined {
    const k = `${ns}\u0000${id}`
    if (this.extRows.has(k)) return this.extRows.get(k) as T
    let v = this.store.ext<T>(ns, id)
    if (v === undefined && init) {
      v = init()
      this.dirty.ext.add(k)
    }
    if (v !== undefined) this.extRows.set(k, v)
    return v
  }
  saveExt(ns: string, id: string, value?: unknown): void {
    const k = `${ns}\u0000${id}`
    if (value !== undefined) this.extRows.set(k, value)
    this.dirty.ext.add(k)
  }
  deleteExt(ns: string, id: string): void {
    const k = `${ns}\u0000${id}`
    this.extRows.delete(k)
    this.dirty.ext.delete(k)
    this.store.deleteExt(ns, id)
  }
  /** Every row a module has saved, from disk (rows changed since the last flush included). */
  extAll<T>(ns: string): { id: string; data: T }[] {
    this.flush()
    return this.store.extAll<T>(ns)
  }

  // ---------------------------------------------------------------- state helpers

  savePlayer(p: Player): void {
    this.dirty.players.add(p.id)
  }
  /** Only the position changed: a small row, saved in the next slice. */
  savePos(p: Player): void {
    this.dirty.pos.add(p.id)
  }
  saveCompany(c: Company): void {
    this.dirty.companies.add(c.id)
    this.boardChanged.add(c.id)
  }
  saveUnit(u: UnitState): void {
    this.units.set(u.id, u)
    this.dirty.units.add(u.id)
    noteLease(u.id)
  }
  company(p: Player): Company | null {
    return p.companyId ? (this.companies.get(p.companyId) ?? null) : null
  }
  /** Whose crowd a player sees: their company's, or their own before they have one. */
  owner(p: Player): string {
    return p.companyId ?? p.id
  }

  memory(owner: string, npc: string): NpcMemory | undefined {
    const k = `${owner}|${npc}`
    let m = this.mem.get(k)
    if (!m) {
      m = this.store.memory(owner, npc)
      if (m) this.mem.set(k, m)
    }
    if (this.mem.size > 5000) this.mem.delete(this.mem.keys().next().value!)
    return m
  }
  saveMemory(owner: string, npc: string, m: NpcMemory): void {
    this.mem.set(`${owner}|${npc}`, m)
    this.dirty.mem.add(`${owner}|${npc}`)
  }

  /**
   * Writes changed rows to SQLite: all of them by default (shutdown, tests, deletes), or as many as
   * fit in `budgetMs` (the save timer's slices, so a big save never stalls the peer batches); rows
   * left over stay dirty for the next slice.
   */
  flush(budgetMs = Infinity): void {
    timed('save.flush', () => this.flushNow(budgetMs))
  }
  private flushNow(budgetMs: number): void {
    const d = this.dirty
    if (!d.players.size && !d.pos.size && !d.companies.size && !d.units.size && !d.mem.size && !d.ext.size) return
    const deadline = performance.now() + budgetMs
    const over = () => performance.now() > deadline
    this.store.transaction(() => {
      for (const id of d.players) {
        if (over()) return
        const p = this.players.get(id)
        const acc = this.accountOf.get(id)
        if (p && acc) {
          this.store.savePlayer(acc, p)
          this.store.savePos(id, p.pos)
        }
        d.players.delete(id)
        d.pos.delete(id)
      }
      for (const id of d.pos) {
        if (over()) return
        const p = this.players.get(id)
        if (p && this.accountOf.has(id)) this.store.savePos(id, p.pos)
        d.pos.delete(id)
      }
      for (const id of d.companies) {
        if (over()) return
        const c = this.companies.get(id)
        if (c) this.store.saveCompany(c)
        d.companies.delete(id)
      }
      for (const id of d.units) {
        if (over()) return
        const u = this.units.get(id)
        if (u) this.store.saveUnit(u)
        d.units.delete(id)
      }
      for (const k of d.mem) {
        if (over()) return
        const m = this.mem.get(k)
        const [owner, ...rest] = k.split('|')
        if (m) this.store.saveMemory(owner!, rest.join('|'), m)
        d.mem.delete(k)
      }
      for (const k of d.ext) {
        if (over()) return
        const [ns, id] = k.split('\u0000')
        if (this.extRows.has(k)) this.store.saveExt(ns!, id!, this.extRows.get(k))
        d.ext.delete(k)
      }
    })
    if (!d.ext.size && this.extRows.size > 20_000) this.extRows.clear()
  }

  // ---------------------------------------------------------------- messages out

  send(s: Session, m: ServerMsg): void {
    this.sendRaw(s, JSON.stringify(m))
  }
  /** Sends a JSON string; counts bytes and drops (Bun returns 0 for a dropped send). */
  sendRaw(s: Session, raw: string): void {
    try {
      const n = s.ws.send(raw) as number | undefined
      if (n === 0) this.net.dropped++
      this.net.bytes += raw.length
    } catch {
      /* closed */
    }
  }
  sendMe(p: Player): void {
    const s = this.online.get(p.id)
    if (s) this.send(s, { t: 'me', me: p, hud: this.hud(p) })
  }

  /** What the HUD shows: health, alerts with a fix each, the goal and the live challenges. */
  hud(p: Player): Hud {
    const c = this.company(p)
    const { index, step } = currentStep(p, c)
    const living = c ? this.livingOf(c) : 0
    const alerts = alertsOf(p, c)
    for (const m of modules()) if (m.alerts) alerts.push(...m.alerts(this, p, c))
    // The monthly costs: everything that leaves the account, payroll, offices, cloud, and the
    // founders' rent and cover.
    const burn = c ? burnOf(c).total + living : 0
    // A module's set piece (a chain step, a partner meeting, Demo Day) comes before the story's step.
    let extra: ModuleObjective | null = null
    let pri = -Infinity
    for (const m of modules()) {
      if (!m.objective || (m.objectivePriority ?? 0) <= pri) continue
      const o = m.objective(this, p, c, step.title)
      if (o) {
        extra = o
        pri = m.objectivePriority ?? 0
      }
    }
    return {
      needs: { health: Math.round(p.health), watch: (p.watch = watchLevel(pf(this, p).crime.heat)) },
      company: c ? { name: c.name, cash: Math.round(c.cash), debt: Math.round(c.debt), burn: Math.round(burn), living: Math.round(living), valuation: valuationOf(c), team: c.founders.length + c.employees.length, seats: c.seats } : null,
      alerts,
      objective: extra ? { index, total: STORY.length, progress: null, ...extra } : { index, total: STORY.length, title: step.title, text: step.text, how: stepHow(step, p, c), target: step.venue ? this.venueTarget(p, c, step.target?.(p, c) ?? null) : (step.target?.(p, c) ?? null), reward: step.reward ?? null, progress: step.build && c ? buildProgress(this, c) : null },
      challenges: p.challenges.active.map((ch) => {
        const pr = challengeProgress(ch, c)
        return { ...ch, progress: pr.have, need: pr.need }
      }),
      intro: p.intro.phase,
      hospital: p.hospital ? { name: p.hospital.name, until: p.hospital.until } : null,
      missions: storyMissions(p, index),
    }
  }

  private readonly venues = new Map<string, { key: string; target: Target | null }>()

  /**
   * The first-customer arrow: the nearest building of the company's venue that is open now (the
   * nearest of any hours if none is), recomputed when the hour or the player's neighbourhood changes.
   */
  private venueTarget(p: Player, c: Company | null, fallback: Target | null): Target | null {
    const v = firstVenue(c)
    const s = this.online.get(p.id)
    const near = s ? whereIs(s) : null
    const hour = Math.floor(worldTime(Date.now()).hour)
    const key = `${v.group}|${hour}|${near ? `${near.map}:${Math.round(near.x / 40)},${Math.round(near.y / 40)}` : '-'}`
    const hit = this.venues.get(p.id)
    if (hit?.key === key) return hit.target
    const list = buildingsOf(v.group, near)
    const b = list.find((x) => isOpen(x.hours, hour)) ?? list[0]
    const target: Target | null = b ? { building: b.id, kind: b.kind, label: b.name } : fallback
    this.venues.set(p.id, { key, target })
    if (this.venues.size > 5_000) this.venues.delete(this.venues.keys().next().value!)
    return target
  }

  /** A module's message to one player's page. */
  sendExt(p: Player, ns: string, data: unknown): void {
    const s = this.online.get(p.id)
    if (s) this.send(s, { t: 'ext', ns, data })
  }
  sendCompany(c: Company): void {
    for (const f of c.founders) {
      const s = this.online.get(f)
      if (s) this.send(s, { t: 'co', company: c })
    }
  }
  toast(p: Player, text: string, kind: 'good' | 'bad' | 'info' = 'info'): void {
    const s = this.online.get(p.id)
    if (s) this.send(s, { t: 'toast', text, kind })
  }
  broadcast(m: ServerMsg, filter?: (s: Session) => boolean): void {
    const raw = JSON.stringify(m)
    for (const s of this.sessions) if (s.player && (!filter || filter(s))) s.ws.send(raw)
  }
  addNews(text: string, kind: NewsItem['kind']): void {
    const now = Date.now()
    const item: NewsItem = { day: worldTime(now).day, at: now, text, kind }
    this.news.push(item)
    if (this.news.length > 60) this.news.shift()
    this.store.addNews(item)
    this.broadcast({ t: 'news', item })
  }

  /**
   * The top 50 by valuation. Rows are kept per company and only the companies saved since the last
   * rebuild are worked out again (a full pass over every company is only the first one).
   */
  rebuildBoard(): void {
    const changed = this.boardRows.size ? [...this.boardChanged] : [...this.companies.keys()]
    this.boardChanged.clear()
    for (const id of changed) {
      const c = this.companies.get(id)
      if (!c || (c.stage === 'dead' && !(c.valuation > 0))) this.boardRows.delete(id)
      else this.boardRows.set(id, { id: c.id, name: c.name, founders: c.founderNames, valuation: c.stage === 'dead' ? 0 : valuationOf(c), mrr: c.mrr, stage: c.stage, office: c.office, employees: c.employees.length, archetype: c.archetype })
    }
    this.board = [...this.boardRows.values()].sort((a, b) => b.valuation - a.valuation).slice(0, 50)
  }

  /** Rebuilds the leaderboard and sends it to everyone if it changed. */
  pushBoard(): void {
    if (this.boardRows.size && !this.boardChanged.size) return
    this.rebuildBoard()
    const key = this.board.map((r) => `${r.id}:${r.valuation}:${r.mrr}:${r.stage}:${r.employees}:${r.office ?? ''}:${r.name}`).join('|')
    if (key === this.boardKey) return
    this.boardKey = key
    this.broadcast({ t: 'board', rows: this.board })
  }
  leaderboard(): LeaderRow[] {
    return this.board
  }

  // ---------------------------------------------------------------- connections

  open(ws: ServerWebSocket<SocketData>): Session {
    const s: Session = { ws, account: null, player: null, map: '', x: 0, y: 0, dir: 0, pose: 'walk', ride: null, moving: false, known: new Set(), msgs: [], chats: [], ai: [], lastWork: 0, busy: false, hurt: [], lastSkip: 0, ver: 0, vx: 0, vy: 0, posAt: 0, posTokens: POS_HZ, posTokAt: 0, seen: new Map(), seenMap: '', seq: 0, joinedAt: 0 }
    this.sessions.add(s)
    return s
  }

  close(s: Session): void {
    this.sessions.delete(s)
    if (s.player) this.depart(s)
  }

  private depart(s: Session): void {
    const p = s.player ? this.players.get(s.player) : undefined
    if (p) {
      p.lastSeen = Date.now()
      if (s.map) p.pos = { map: s.map, x: s.x, y: s.y }
      this.savePlayer(p)
      if (this.online.get(p.id) === s) this.online.delete(p.id)
      this.broadcast({ t: 'time', now: Date.now(), online: this.online.size })
    }
    s.player = null
    s.known.clear()
    s.seen.clear()
    s.seenMap = ''
  }

  private chars(account: string): CharSummary[] {
    const out: CharSummary[] = []
    for (const [id, acc] of this.accountOf) {
      if (acc !== account) continue
      const p = this.players.get(id)!
      out.push({ id, name: p.name, look: p.look, company: this.company(p)?.name ?? null, lastSeen: p.lastSeen })
    }
    return out.sort((a, b) => b.lastSeen - a.lastSeen)
  }

  async message(s: Session, raw: string | Buffer): Promise<void> {
    const now = Date.now()
    s.msgs.push(now)
    while (s.msgs.length && s.msgs[0]! < now - 1000) s.msgs.shift()
    if (s.msgs.length > 40) return
    const text = String(raw)
    if (text.length > 2_000_000) return
    let m: ClientMsg
    try {
      m = JSON.parse(text) as ClientMsg
    } catch {
      return
    }
    // Normal messages stay small; save import/restore carry a whole character.
    if (text.length > 8000 && !(m.t === 'save_restore' || (m.t === 'act' && m.a === 'save_import'))) return
    switch (m.t) {
      case 'hello': {
        if (typeof m.key !== 'string' || m.key.length < 16 || m.key.length > 128) return this.send(s, { t: 'err', msg: 'bad key' })
        s.account = createHash('sha256').update(`pixelworld|${m.key}`).digest('hex').slice(0, 32)
        this.send(s, { t: 'hello', chars: this.chars(s.account), now, ai: aiAvailable(), online: this.online.size, version: this.version })
        return
      }
      case 'create': {
        if (!s.account) return
        if (this.chars(s.account).length >= MAX_CHARACTERS) return this.send(s, { t: 'err', msg: `You can have ${MAX_CHARACTERS} characters.` })
        const name = cleanName(m.name)
        if (!name) return this.send(s, { t: 'err', msg: 'Pick a gamertag: 2-18 letters, numbers, spaces, - or _.' })
        if ([...this.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) return this.send(s, { t: 'err', msg: 'That gamertag is taken.' })
        const id = `p_${crypto.randomUUID().slice(0, 12)}`
        const look = sanitizeLook(m.look, id)
        const p = newPlayer(id, name, look, now, worldTime(now).day)
        this.players.set(id, p)
        this.accountOf.set(id, s.account)
        this.savePlayer(p)
        this.join(s, p)
        return
      }
      case 'select': {
        if (!s.account) return
        const p = this.players.get(m.id)
        if (!p || this.accountOf.get(p.id) !== s.account) return this.send(s, { t: 'err', msg: 'No such character.' })
        this.join(s, p)
        return
      }
      case 'save_restore': {
        if (!s.account) return
        // A save whose founder already belongs to this anonymous account replaces that founder;
        // anything else becomes a new character for the account.
        const savedId = m.save && typeof m.save === 'object' && typeof (m.save as { player?: { id?: unknown } }).player?.id === 'string' ? (m.save as { player: { id: string } }).player.id : ''
        const same = savedId && this.accountOf.get(savedId) === s.account ? this.players.get(savedId) : undefined
        const r = restoreSave(this, s.account, m.save, same)
        if (!r.ok) return this.send(s, { t: 'err', msg: r.msg })
        this.join(s, r.player)
        return
      }
      case 'delete': {
        if (!s.account) return
        const p = this.players.get(m.id)
        if (!p || this.accountOf.get(p.id) !== s.account) return this.send(s, { t: 'err', msg: 'No such character.' })
        if (this.online.has(p.id) && this.online.get(p.id) !== s) return this.send(s, { t: 'err', msg: 'That character is playing somewhere else.' })
        if (s.player === p.id) this.depart(s)
        this.removePlayer(p)
        this.send(s, { t: 'hello', chars: this.chars(s.account), now, ai: aiAvailable(), online: this.online.size, version: this.version })
        return
      }
      case 'leave': {
        if (s.player) this.depart(s)
        if (s.account) this.send(s, { t: 'hello', chars: this.chars(s.account), now, ai: aiAvailable(), online: this.online.size, version: this.version })
        return
      }
      case 'pos': {
        if (!s.player) return
        if (typeof m.map !== 'string' || m.map.length > 80 || typeof m.x !== 'number' || typeof m.y !== 'number' || !isFinite(m.x) || !isFinite(m.y)) return
        // At most POS_HZ a second (a map change always goes through).
        s.posTokens = Math.min(POS_HZ, s.posTokens + ((now - s.posTokAt) / 1000) * POS_HZ)
        s.posTokAt = now
        if (s.posTokens < 1 && m.map === s.map) return
        s.posTokens = Math.max(0, s.posTokens - 1)
        const p = this.players.get(s.player)!
        if (p.jail && m.map !== 'b:hall_of_justice:1' && m.map !== 'b:hall_of_justice:0') return
        const x = Math.round(m.x)
        const y = Math.round(m.y)
        const moving = !!m.moving
        const dt = now - s.posAt
        if (m.map !== s.map) {
          if (m.map.startsWith('b:')) noteEvent(this, p, 'visit', { place: placeKindOf(m.map) })
          s.vx = s.vy = 0
        } else if (!moving || dt <= 0 || dt >= 1000) s.vx = s.vy = 0
        else {
          s.vx = Math.round(Math.max(-MAX_SPEED, Math.min(MAX_SPEED, ((x - s.x) * 1000) / dt)))
          s.vy = Math.round(Math.max(-MAX_SPEED, Math.min(MAX_SPEED, ((y - s.y) * 1000) / dt)))
        }
        s.posAt = now
        const dir = m.dir & 3
        const pose = m.pose === 'sit' || m.pose === 'swim' ? m.pose : 'walk'
        const ride = typeof m.ride === 'string' ? m.ride.slice(0, 10) : null
        if (m.map !== s.map || x !== s.x || y !== s.y || dir !== s.dir || pose !== s.pose || ride !== s.ride || moving !== s.moving) s.ver++
        s.map = m.map
        s.x = x
        s.y = y
        s.dir = dir
        s.pose = pose
        s.ride = ride
        s.moving = moving
        p.pos = { map: s.map, x, y }
        this.dirty.pos.add(p.id)
        // The page has been up a while (not one that reloads for a new build): the notice was seen.
        if (p.notice && now - s.joinedAt > NOTICE_SEEN_MS) {
          delete p.notice
          this.savePlayer(p)
        }
        return
      }
      case 'chat': {
        if (!s.player || typeof m.text !== 'string') return
        s.chats.push(now)
        while (s.chats.length && s.chats[0]! < now - 10_000) s.chats.shift()
        if (s.chats.length > 6) return this.send(s, { t: 'toast', text: 'Slow down a little.', kind: 'bad' })
        const text = m.text.replace(/\s+/g, ' ').trim().slice(0, 240)
        if (!text) return
        const p = this.players.get(s.player)!
        const ch = m.ch === 'global' || m.ch === 'team' ? m.ch : 'local'
        const msg: ServerMsg = { t: 'chat', from: p.id, name: p.name, ch, text, at: now }
        if (ch === 'global') this.broadcast(msg)
        else if (ch === 'team') this.broadcast(msg, (o) => !!o.player && this.players.get(o.player)?.companyId === p.companyId && !!p.companyId)
        else this.broadcast(msg, (o) => o.map === s.map && Math.hypot(o.x - s.x, o.y - s.y) < VIEW)
        return
      }
      case 'act': {
        if (!s.player || typeof m.a !== 'string' || typeof m.id !== 'number') return
        const p = this.players.get(s.player)!
        // The same action twice at once (a double click, a second tab, a reconnect while the model
        // answers) runs once: the second is refused until the first is done. Chats are per person.
        const args = (m.p ?? {}) as Record<string, unknown>
        const target = PER_TARGET[m.a]
        const flight = `${p.id}|${m.a}|${target ? String(args[target] ?? '').slice(0, 160) : ''}`
        if (this.inFlight.has(flight)) return this.send(s, { t: 'res', id: m.id, ok: false, msg: 'Already on it.' })
        this.inFlight.add(flight)
        try {
          // The synchronous part of an action (all of it, unless it waits on the model) blocks the loop like a tick.
          const began = performance.now()
          const pending = act(this, s, p, m.a, args)
          record(`act.${m.a.slice(0, 24)}`, performance.now() - began)
          const res = await pending
          this.send(s, { t: 'res', id: m.id, ...res })
        } catch (e) {
          console.error(`[act ${m.a}]`, e)
          this.send(s, { t: 'res', id: m.id, ok: false, msg: 'Something went wrong.' })
        } finally {
          this.inFlight.delete(flight)
        }
        this.afterAction(p, m.a)
        return
      }
    }
  }

  private join(s: Session, p: Player): void {
    const prev = this.online.get(p.id)
    if (prev && prev !== s) {
      this.send(prev, { t: 'err', msg: 'This character was opened somewhere else.' })
      this.depart(prev)
    }
    if (s.player) this.depart(s)
    s.player = p.id
    s.joinedAt = Date.now()
    // A position saved inside a wall (an old bug, a re-lotted block) comes back onto the street, and
    // one inside a room that no longer exists comes back out of its building's door.
    const back = this.outOfLostRoom(p.pos)
    if (back) {
      p.pos = back
      p.notice ??= 'The building you were in was rebuilt while you were away: you’re back on the street.'
    }
    p.pos = onStreet(p.pos)
    this.dirty.pos.add(p.id)
    s.map = p.pos.map
    s.x = p.pos.x
    s.y = p.pos.y
    s.known.clear()
    this.online.set(p.id, s)
    const c = this.company(p)
    // A company that sat idle catches up one day, not the weeks it was away.
    if (c) c.simDay = Math.max(c.simDay, worldTime(Date.now()).day - 1)
    p.billedDay = Math.max(p.billedDay, worldTime(Date.now()).day - 1)
    // Sent on every join until the page has been up a few seconds (see `pos`): a page that reloads
    // for a new build right after joining would otherwise lose it.
    const notice = p.notice
    for (const mod of modules()) mod.joined?.(this, p, s)
    this.send(s, { t: 'joined', me: p, company: c, now: Date.now(), board: this.board, news: this.news.slice(-20), chatter: this.overheard, hud: this.hud(p), notice, version: this.version })
    ftaJoin(this, s, p) // fta: FTA's state snapshot
    this.broadcast({ t: 'time', now: Date.now(), online: this.online.size })
  }

  /** Copies every online player's position into their row and writes everything now (shutdown). */
  shutdown(): void {
    const now = Date.now()
    for (const [id, s] of this.online) {
      const p = this.players.get(id)
      if (!p) continue
      if (s.map) p.pos = { map: s.map, x: s.x, y: s.y }
      p.lastSeen = now
      this.savePlayer(p)
    }
    this.flush()
  }

  /** A saved indoor position whose room is gone (a re-lotted block): the street outside it, or DAL. */
  private outOfLostRoom(pos: Player['pos']): Player['pos'] | null {
    const [kind, id] = pos.map.split(':')
    let building: string | undefined
    if (kind === 'u' || kind === 's') {
      const u = unitDirectory().get(pos.map)
      if (u) return null
      building = id
    } else if (kind === 'b') {
      if (buildingById(id!)) return null
      building = id
    } else return null
    const b = building ? buildingById(building) : undefined
    if (b?.door) return { map: b.map, x: b.door.x * TILE + 16, y: b.door.y * TILE + 16 }
    return { ...START_POS }
  }

  /** Deletes a character: their leases end; a cofounder keeps the company, and one nobody runs is closed and removed. */
  removePlayer(p: Player): void {
    const c = this.company(p)
    if (c) {
      const i = c.founders.indexOf(p.id)
      if (i >= 0) {
        c.founders.splice(i, 1)
        c.founderNames.splice(i, 1)
      }
      if (!c.founders.length) {
        // Nobody runs it any more: its offices are freed and it leaves the world (and the count).
        for (const id of [c.office, ...(c.extraOffices ?? [])])
          if (id) {
            this.saveUnit({ id, furniture: [] })
            this.broadcast({ t: 'unit', unit: { id, furniture: [] } })
          }
        this.companies.delete(c.id)
        this.dirty.companies.delete(c.id)
        this.boardChanged.add(c.id)
        this.store.deleteCompany(c.id)
      } else {
        c.log.push({ day: worldTime(Date.now()).day, text: `${p.name} left. ${c.founderNames.join(' and ')} run${c.founders.length === 1 ? 's' : ''} it now.` })
        this.saveCompany(c)
      }
    }
    for (const u of this.units.values())
      if (u.tenant?.id === p.id && !u.id.startsWith('s:')) {
        this.saveUnit({ id: u.id, furniture: [] })
        this.broadcast({ t: 'unit', unit: { id: u.id, furniture: [] } })
      }
    // Their name leaves the news too.
    const named = new RegExp(`(^|[^\\p{L}\\p{N}])${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u')
    const kept = this.news.filter((n) => !named.test(n.text))
    this.news.splice(0, this.news.length, ...kept)
    this.store.deleteNews((t) => named.test(t))
    this.players.delete(p.id)
    this.accountOf.delete(p.id)
    this.dirty.players.delete(p.id)
    this.store.deletePlayer(p.id)
    this.flush()
    this.rebuildBoard()
    this.broadcast({ t: 'board', rows: this.board })
  }

  /** After any action: the story, challenges and modules' after-hooks. */
  afterAction(p: Player, action: string): void {
    this.advanceStory(p)
    checkChallenges(this, p)
    for (const m of modules()) m.after?.(this, p, action)
  }

  /** Moves the story on when its step is done, with the step's reward. */
  advanceStory(p: Player): void {
    const c = this.company(p)
    const { index } = currentStep(p, c)
    if (index > p.story.step) {
      const lines: string[] = []
      for (let i = p.story.step; i < index; i++) {
        const r = STORY[i]!.reward
        if (r?.cash && c) {
          c.cash += r.cash
          moneyNote(this, c, r.cash, `Goal done: ${STORY[i]!.title}`)
        }
        if (r?.xp) p.xp.charisma += r.xp
        if (r?.cash || r?.xp) lines.push(`${STORY[i]!.title}: ${[r.cash ? `+$${r.cash.toLocaleString('en-US')}` : '', r.xp ? `+${r.xp} XP` : ''].filter(Boolean).join(' ')}`)
      }
      const s = this.online.get(p.id)
      if (s && lines.length) this.send(s, { t: 'reward', title: 'Goal done', lines })
      // Moving into a new act or chapter announces it once and remembers it in the story flags.
      const before = chapterForStep(p.story.step)
      const after = chapterForStep(index)
      p.story.flags.chapter = after.number
      if (after.number !== before.number && after.minStep <= index) {
        const act = actOfChapter(after)
        this.toast(p, `Act ${act.roman} · Chapter ${after.number}: ${after.title}`, 'info')
      }
      // The new goal takes the screen as a card on the client; no toast says it again.
      p.story.step = index
      this.savePlayer(p)
      this.sendMe(p)
    }
  }

  // ---------------------------------------------------------------- the clock

  /** Called every second: positions out, healing every game hour, companies every game day. */
  tick(): void {
    const started = performance.now()
    this.tickInner()
    pushMs(this.net.tickMs, performance.now() - started)
  }

  private tickInner(): void {
    const now = Date.now()
    const t = worldTime(now)
    const hour = Math.floor(t.hour)
    for (const m of modules()) if (m.tick) timed(`tick.${m.name}`, () => m.tick!(this, now))
    timed('fta', () => ftaTick(this, now)) // fta: errands, builds, heat, X, Midnight Runners
    if (hour !== this.lastHour) {
      this.lastHour = hour
      // Everyone online gets their hour, a few milliseconds' worth per tick (see hourly).
      for (const id of this.online.keys()) this.hourQueue.add(id)
      timed('day', () => this.daily(t.day))
    }
    if (this.hourQueue.size) timed('hour', () => this.hourly(now))
    if (now - this.boardAt > BOARD_EVERY_MS) {
      this.boardAt = now
      timed('board', () => this.pushBoard())
    }
    if (this.online.size && aiAvailable() && now - this.overheardAt > CHATTER_EVERY_MS) {
      this.overheardAt = now
      timed('chatter', () => void this.refreshChatter(t.label))
    }
  }

  /** Players whose game hour hasn't been applied yet (filled when the hour turns, drained in slices). */
  private readonly hourQueue = new Set<string>()

  /**
   * A game hour for the players queued when it turned: healing, hospital stays, modules' hour hooks,
   * challenges. At most HOUR_SLICE_MS a tick; whoever is left goes next tick (a second later).
   */
  private hourly(now: number): void {
    const until = performance.now() + HOUR_SLICE_MS
    {
      for (const id of this.hourQueue) {
        if (performance.now() > until) break
        this.hourQueue.delete(id)
        const s = this.online.get(id)
        const p = this.players.get(id)
        if (!p || !s || s.busy) continue
        if (p.hospital) {
          if (now >= p.hospital.until) discharge(this, p)
        } else healHour(p)
        for (const m of modules()) if (m.hour) timed(`hour.${m.name}`, () => m.hour!(this, p, s))
        checkChallenges(this, p)
        this.savePlayer(p)
        this.sendMe(p)
      }
    }
  }

  private async refreshChatter(when: string): Promise<void> {
    const names = [...this.companies.values()].filter((c) => c.stage !== 'dead').sort((a, b) => b.users + b.mrr * 10 - (a.users + a.mrr * 10)).map((c) => `${c.name} (${c.oneLiner.slice(0, 60)})`)
    const lines = await chatter(when, this.news.slice(-12).map((n) => n.text), names)
    if (!lines) {
      this.overheardAt = Date.now() - CHATTER_EVERY_MS + 60_000
      return
    }
    this.overheard = lines
    this.broadcast({ t: 'chatter', lines })
  }

  private daily(day: number): void {
    const running = new Set<string>()
    for (const id of this.online.keys()) {
      const p = this.players.get(id)
      if (p?.companyId) running.add(p.companyId)
    }
    for (const cid of running) {
      const c = this.companies.get(cid)
      if (!c || c.simDay >= day) continue
      const comfort = this.comfortOf(c)
      const before = c.cash
      const res = simulateDay(c, day, comfort)
      if (Math.abs(c.cash - before) >= 1) moneyNote(this, c, c.cash - before, c.cash > before ? 'Revenue today' : 'Costs today')
      for (const n of res.news) this.addNews(n, 'rival')
      if (res.sued) {
        c.lawsuits.push({ id: Math.random().toString(36).slice(2, 9), plaintiff: res.sued.by, defendant: c.name, claim: res.sued.claim, damages: res.sued.damages, hearing: day + 3, status: 'filed', ours: 'defendant' })
        c.log.push({ day, text: `${res.sued.by} sued ${c.name} for ${res.sued.claim}. Hearing in 3 days at the Hall of Justice.` })
        this.addNews(`${res.sued.by} sues ${c.name} for ${res.sued.claim}`, 'lawsuit')
      }
      if (res.investigate) this.arrest(c, day)
      for (const l of res.log) for (const f of c.founders) {
        const p = this.players.get(f)
        if (p) this.toast(p, l, 'info')
      }
      this.saveCompany(c)
      this.sendCompany(c)
    }
    for (const id of this.online.keys()) {
      const p = this.players.get(id)
      if (p && p.billedDay < day) this.billPlayer(p, day)
    }
    for (const m of modules()) if (m.day) timed(`day.${m.name}`, () => m.day!(this, day))
    this.pushBoard()
  }

  /** The founders' rent and cover a month: billed daily to the company, on top of its other costs. */
  livingOf(c: Company): number {
    const day = worldTime(Date.now()).day
    let sum = 0
    for (const f of c.founders) {
      const p = this.players.get(f)
      if (p) sum += livingPerMonth(p, homeRent(this, p), day)
    }
    return sum
  }

  /** Memberships run out, once a game day. Nothing is billed: in the money game homes and offices are bought once, and there is no rent or burn. */
  billPlayer(p: Player, day: number): void {
    p.billedDay = day
    for (const [k, m] of Object.entries(p.memberships)) if (m.until < day) delete p.memberships[k]
    this.savePlayer(p)
    this.sendMe(p)
  }

  comfortOf(c: Company): number {
    let pieces = 0
    for (const id of [c.office, ...(c.extraOffices ?? [])]) if (id) pieces += this.units.get(id)?.furniture.length ?? 0
    return Math.min(40, pieces * 2)
  }

  arrest(c: Company, day: number): void {
    for (const f of c.founders) {
      const p = this.players.get(f)
      if (!p || p.jail) continue
      p.jail = { until: day + 2, bail: Math.max(25_000, Math.round(c.raised * 0.05)), charge: 'securities fraud: lying to investors', court: true }
      this.addNews(`${p.name} of ${c.name} arrested for securities fraud`, 'jail')
      const s = this.online.get(p.id)
      if (s) this.send(s, { t: 'warp', map: 'b:hall_of_justice:1', x: 6 * TILE + 16, y: 7 * TILE + 20, why: 'The SEC caught up with you. You’ve been arrested for lying to investors. Pay bail or wait for your hearing.' })
      this.savePlayer(p)
      this.sendMe(p)
    }
    c.fraud = Math.round(c.fraud * 0.5)
    c.hype = Math.max(0, c.hype - 40)
  }

  /**
   * Peer batches, at a steady PEER_HZ: each page gets the peers within PEER_RADIUS_TILES outdoors
   * (everyone on the same indoor map) whose state changed since its last batch, and who left.
   * Outdoor maps are bucketed into a grid one radius wide, so each page checks nine cells.
   */
  peers(): void {
    const started = performance.now()
    const now = Date.now()
    const byMap = new Map<string, Session[]>()
    for (const s of this.online.values()) {
      if (!s.map || !s.player) continue
      let list = byMap.get(s.map)
      if (!list) byMap.set(s.map, (list = []))
      list.push(s)
    }
    for (const [map, list] of byMap) {
      const outdoor = map === 'sf' || map === 'peninsula'
      let grid: Map<number, Session[]> | null = null
      if (outdoor && list.length > 24) {
        grid = new Map()
        for (const o of list) {
          const k = cellKey(Math.floor(o.x / RADIUS), Math.floor(o.y / RADIUS))
          let cell = grid.get(k)
          if (!cell) grid.set(k, (cell = []))
          cell.push(o)
        }
      }
      // Each peer's entry is serialised once per pass and shared by every page that needs it.
      const entries = new Map<Session, string>()
      const entry = (o: Session) => {
        let e = entries.get(o)
        if (e === undefined) {
          e = JSON.stringify([o.player, o.x, o.y, o.dir, o.pose, o.ride, o.moving, o.vx, o.vy, Math.max(0, now - o.posAt)])
          entries.set(o, e)
        }
        return e
      }
      for (const s of list) {
        const buffered = (s.ws as { getBufferedAmount?: () => number }).getBufferedAmount?.() ?? 0
        if (buffered > SLOW_BYTES) {
          this.net.slow++
          continue
        }
        const reset = s.seenMap !== map
        if (reset) {
          s.seen.clear()
          s.seenMap = map
        }
        const up: string[] = []
        const near = INRANGE
        near.clear()
        const consider = (o: Session) => {
          if (o === s || !o.player) return
          if (outdoor && (Math.abs(o.x - s.x) > RADIUS || Math.abs(o.y - s.y) > RADIUS)) return
          near.add(o.player)
          if (s.seen.get(o.player) === o.ver) return
          if (!s.known.has(o.player)) {
            const op = this.players.get(o.player)
            if (!op) return
            s.known.add(o.player)
            this.send(s, { t: 'peer', id: op.id, name: op.name, look: op.look, company: this.company(op)?.name ?? null })
          }
          s.seen.set(o.player, o.ver)
          up.push(entry(o))
        }
        if (grid) {
          const cx = Math.floor(s.x / RADIUS)
          const cy = Math.floor(s.y / RADIUS)
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const o of grid.get(cellKey(cx + dx, cy + dy)) ?? []) consider(o)
        } else for (const o of list) consider(o)
        let gone: string[] | null = null
        for (const id of s.seen.keys())
          if (!near.has(id)) {
            s.seen.delete(id)
            ;(gone ??= []).push(id)
          }
        if (!up.length && !gone && !reset) continue
        s.seq++
        this.net.batches++
        this.sendRaw(s, `{"t":"pv","map":${JSON.stringify(map)},"seq":${s.seq},"at":${now},"reset":${reset},"up":[${up.join(',')}],"gone":${gone ? JSON.stringify(gone) : '[]'}}`)
      }
    }
    pushMs(this.net.peersMs, performance.now() - started)
  }

  /** Tells a player's peers to refetch their look (they changed clothes). */
  forgetPeer(id: string): void {
    for (const s of this.sessions) {
      s.known.delete(id)
      s.seen.delete(id)
    }
  }
}

/** Scratch set of the peers in range of the page being served (reused every pass). */
const INRANGE = new Set<string>()
const cellKey = (cx: number, cy: number) => (cx + 1024) * 4096 + (cy + 1024)

/** Keeps the last 600 durations. */
export function pushMs(ring: number[], ms: number): void {
  ring.push(ms)
  if (ring.length > 600) ring.shift()
}

function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const n = raw.replace(/\s+/g, ' ').trim()
  if (n.length < 2 || n.length > 18 || !/^[\p{L}\p{N} _-]+$/u.test(n)) return null
  return n
}

function sanitizeLook(raw: unknown, seed: string): Player['look'] {
  const base = randomLook(seed)
  if (!raw || typeof raw !== 'object') return base
  const l = raw as Record<string, unknown>
  const str = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d)
  const pick = <T extends string>(v: unknown, list: readonly T[], d: T) => (list.includes(v as T) ? (v as T) : d)
  return {
    skin: Math.max(0, Math.min(6, Number(l.skin) | 0)),
    hair: pick(l.hair, ['short', 'buzz', 'bald', 'long', 'bun', 'ponytail', 'curly', 'afro', 'bob', 'mohawk', 'sidepart', 'wavy', 'braids'] as const, base.hair),
    hairColor: Math.max(0, Math.min(10, Number(l.hairColor) | 0)),
    top: pick(l.top, ['tee', 'hoodie', 'vest', 'blazer', 'shirt', 'sweater', 'dress', 'puffer', 'tank', 'apron', 'suit', 'jersey'] as const, base.top),
    topColor: str(l.topColor, base.topColor),
    topColor2: str(l.topColor2, base.topColor2 ?? '#f2f0ea'),
    bottom: pick(l.bottom, ['jeans', 'chinos', 'shorts', 'skirt', 'leggings', 'slacks'] as const, base.bottom),
    bottomColor: str(l.bottomColor, base.bottomColor),
    shoes: pick(l.shoes, ['sneakers', 'wool', 'boots', 'heels', 'loafers'] as const, base.shoes),
    shoeColor: str(l.shoeColor, base.shoeColor),
    hat: pick(l.hat, ['none', 'cap', 'beanie', 'bucket', 'helmet'] as const, 'none'),
    hatColor: str(l.hatColor, '#2f3b52'),
    glasses: pick(l.glasses, ['none', 'round', 'square', 'sun'] as const, 'none'),
    extras: Array.isArray(l.extras) ? (l.extras.filter((e) => ['airpods', 'backpack', 'lanyard', 'tote', 'headphones', 'beard', 'stubble', 'mustache', 'logo', 'watch'].includes(e as string)) as Player['look']['extras']) : [],
    build: Math.max(0, Math.min(2, Number(l.build) | 0)),
  }
}
