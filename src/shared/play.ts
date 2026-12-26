// FTA's street play, shared by the page and the server: knocking on doors, break-ins (what a
// building's security allows, what is worth taking inside), the city's hidden finds, quick gigs
// and the pawn shop. Pure and seeded, so both sides agree on every spot and price without sending
// them. Actions: knock, break_in, loot, crack, guard_caught, fence (server/breakin.ts), discover
// (server/discover.ts), gigs, gig_start, gig_step, gig_quit (server/gigs.ts). The server pushes
// `{ t: 'ext', ns: 'play', data: PlayPush }`.

import { hashStr, rng } from '../engine/math'
import { Cell, type GameMap } from '../engine/types'
import { type Building, buildCity, findPlace } from '../worlds/sf/city'
import { ECON } from '../worlds/sf/economy'
import type { ItemDef } from '../worlds/sf/items'
import { getMap, streetExit } from '../worlds/sf/maps'
import { isOpen } from './clock'
import type { Loot } from './fta'

// ---------------------------------------------------------------- break-ins

export const BREAK_METHODS = ['pick', 'jimmy', 'window', 'smash'] as const
export type BreakMethod = (typeof BREAK_METHODS)[number]

/** Lockpicking level 0..5 from practice (each success teaches more than a miss). */
export const lockLevel = (xp: number) => Math.min(5, Math.floor(Math.sqrt(Math.max(0, xp) / 40)))

/** Pins to set and how wide the sweet spot is (0..1 of the dial) for a lock of this security. */
export const lockPins = (security: number) => 2 + Math.ceil(security / 2)
export const lockArc = (security: number, level: number) => Math.max(0.07, 0.24 - security * 0.03 + level * 0.015)

export interface BreakRule {
  ok: boolean
  /** Why not, in a few words ("Security 5", "Need lockpick skill 2"). */
  reason?: string
  /** How far the noise carries, in tiles: anyone within it is a witness. */
  noise: number
  /** Seconds it takes. */
  secs: number
}

/** What a method allows on a building, for a player with this lockpicking level. */
export function breakRule(m: BreakMethod, b: Pick<Building, 'security' | 'backDoor' | 'window'>, level: number): BreakRule {
  const sec = b.security ?? 2
  if (m === 'pick') return sec - 3 > level ? { ok: false, reason: `Need lockpick skill ${sec - 3}`, noise: 3, secs: 5 } : { ok: true, noise: 3, secs: 5 }
  if (m === 'jimmy') {
    if (!b.backDoor) return { ok: false, reason: 'No back door', noise: 6, secs: 3 }
    return sec >= 5 ? { ok: false, reason: 'Steel door', noise: 6, secs: 3 } : { ok: true, noise: 6, secs: 3 }
  }
  if (m === 'window') {
    if (!b.window) return { ok: false, reason: 'No side window', noise: 4, secs: 4 }
    return sec >= 4 ? { ok: false, reason: 'Barred windows', noise: 4, secs: 4 } : { ok: true, noise: 4, secs: 4 }
  }
  return sec >= 5 ? { ok: false, reason: 'Shatterproof glass', noise: 16, secs: 0 } : { ok: true, noise: 16, secs: 0 }
}

/** The odds a try works. `score` is the minigame's result, 0..1 (pick and window). */
export function breakChance(m: BreakMethod, security: number, level: number, score: number): number {
  const s = Math.max(0, Math.min(1, score))
  if (m === 'smash') return 1
  if (m === 'jimmy') return Math.max(0.35, Math.min(0.95, 0.9 - security * 0.1 + level * 0.06))
  if (s >= 0.999) return Math.min(0.98, 0.92 + level * 0.02)
  return s * 0.5
}

/** Alarm odds once inside, by security; a smashed window always sets one off past security 1. */
export const alarmChance = (m: BreakMethod, security: number, level: number) =>
  security < 2 ? 0 : m === 'smash' ? 1 : Math.max(0, Math.min(0.7, security * 0.12 - level * 0.05 - (m === 'pick' ? 0.08 : 0)))

/** A business that closes is locked after hours (offices from 5pm, the last stretch of the day). */
export function lockedNow(b: Pick<Building, 'afterHours' | 'hours' | 'residential'>, hour: number): boolean {
  if (b.residential) return true
  if (!b.afterHours) return false
  return b.hours ? !isOpen(b.hours, hour) : hour >= 17 || hour < 7
}

// ---------------------------------------------------------------- what's inside

export type LootKind = 'laptop' | 'monitor' | 'documents' | 'cash' | 'safe' | 'goods' | 'packages'

export interface LootSpot {
  i: number
  kind: LootKind
  name: string
  /** Cash in it (cash, safe) or what a fence would value it at. */
  value: number
}

const OFFICES = new Set(['office', 'startup_loft', 'coworking', 'agency', 'law_firm', 'vc_firm', 'accelerator', 'recruiter', 'real_estate', 'government'])
const GOODS: Record<string, [string, number, number]> = {
  electronics: ['A boxed phone', 300, 900],
  apple_store: ['A boxed laptop', 900, 1800],
  clothing: ['A designer jacket', 80, 320],
  bike_shop: ['A carbon road bike', 400, 1400],
  dispensary: ['A jar of pre-rolls', 40, 160],
  pharmacy: ['A case of vitamins', 30, 120],
  bookstore: ['A signed first edition', 60, 400],
  furniture: ['A designer lamp', 120, 450],
  hardware: ['A cordless drill set', 90, 260],
  bakery: ['A tray of pastries', 15, 60],
  cafe: ['A bag of single-origin beans', 20, 70],
  restaurant: ['A case of natural wine', 80, 260],
  bar: ['A case of whiskey', 90, 320],
  boba: ['A sack of tapioca', 10, 40],
}

/** What is worth taking inside a building today, the same for everyone. */
export function lootSpots(b: Pick<Building, 'id' | 'kind' | 'security' | 'housing' | 'tier'>, day: number): LootSpot[] {
  const r = rng(hashStr(`loot|${b.id}|${day}`))
  const sec = b.security ?? 2
  const out: Omit<LootSpot, 'i'>[] = []
  const add = (kind: LootKind, name: string, lo: number, hi: number) => out.push({ kind, name, value: Math.round(r.range(lo, hi) / 5) * 5 })
  if (b.kind === 'house' || b.kind === 'hacker_house') {
    add('laptop', 'A laptop', 300, 1100)
    if (r.chance(0.7)) add('goods', 'A smart TV', 250, 700)
    add('documents', 'A stack of mail', 0, 0)
    add('cash', 'A cash jar', 20, 160)
    if (b.housing === 'luxury' || sec >= 3) add('safe', 'A wall safe', 800, 3500)
  } else if (b.kind === 'apartments') {
    add('packages', 'Amazon packages', 30, 220)
    add('packages', 'More packages', 20, 160)
    if (r.chance(0.5)) add('cash', 'A laundry-card machine', 20, 90)
  } else if (OFFICES.has(b.kind)) {
    add('laptop', 'A work laptop', 600, 1500)
    add('laptop', 'A work laptop', 600, 1500)
    add('monitor', 'A 4K monitor', 150, 400)
    if (r.chance(0.6)) add('monitor', 'A 4K monitor', 150, 400)
    add('documents', 'Board deck printouts', 0, 0)
    if (r.chance(0.5)) add('documents', 'A sales pipeline binder', 0, 0)
    if (sec >= 3) add('safe', 'The office safe', 1500, 6000)
  } else if (b.kind === 'bank' || b.kind === 'exchange') {
    add('documents', 'Loan files', 0, 0)
    add('safe', 'The vault', 5000, 20_000)
  } else {
    add('cash', 'The register', 40, 400)
    const g = GOODS[b.kind] ?? ['Stock from the back', 30, 150]
    add('goods', g[0], g[1], g[2])
    if (r.chance(0.6)) add('goods', g[0], g[1], g[2])
    if (sec >= 3) add('safe', 'The back-office safe', 600, 2500)
  }
  return out.map((s, i) => ({ ...s, i }))
}

/** Cash out of registers, jars and safes per player per game day, and loot pieces per game day. */
export const CASH_DAY_CAP = ECON.crime.breakinCashDayCap
export const LOOT_DAY_CAP = ECON.crime.lootDayCap

/** Digits to match when cracking a safe: harder with security. */
export const safeRounds = (security: number) => 2 + Math.min(3, Math.ceil(security / 2))

// ---------------------------------------------------------------- shoplifting

/** What comes off a shop's shelves into your pockets: things, not services, passes or cars, up to $600. */
export const pocketable = (d: Pick<ItemDef, 'kind' | 'price' | 'bound'>) => !d.bound && d.price > 0 && d.price <= 600 && !['service', 'campaign', 'membership', 'vehicle', 'ticket', 'stay', 'key'].includes(d.kind)

// ---------------------------------------------------------------- the pawn shop

export const FENCE_RATE = ECON.crime.fenceRate
/** What one fence will pay out in a game day. */
export const FENCE_DAY_CAP = ECON.crime.fenceDayCap

/** A fence buys goods and furniture (not data, which goes to a broker on the phone). */
export const fencePrice = (l: Pick<Loot, 'kind' | 'value'>) => (l.kind === 'data' ? 0 : Math.round(Math.max(0, l.value) * FENCE_RATE))

/** Pawn shops and loan offices take stolen goods. */
export const isFence = (b: Pick<Building, 'name' | 'kind'>) => /\b(pawn|loan)\b/i.test(b.name) && !['restaurant', 'bar', 'bank', 'cafe'].includes(b.kind)

// ---------------------------------------------------------------- knocking

export type KnockOutcome = 'away' | 'slam' | 'chat' | 'invite' | 'cops' | 'buyer' | 'hire'

/**
 * Who answers a knock and how it goes, by the kind of home and the knocker's reputation: someone's
 * home about half the time, and most who answer will talk.
 */
export function knockOutcome(seed: string, housing: Building['housing'] | undefined, watch: number, hasProduct: boolean): KnockOutcome {
  const r = rng(hashStr(`knock|${seed}`))
  const w: [KnockOutcome, number][] = [
    ['away', 5],
    ['chat', 1.9],
    ['invite', housing === 'sketchy' || housing === 'outskirts' ? 0.9 : 0.6],
    ['buyer', hasProduct ? 1.1 : 0.4],
    ['hire', 0.9],
    ['slam', 0.6 + watch * 0.3],
    ['cops', 0.15 + watch * 0.3 + (housing === 'luxury' ? 0.3 : 0)],
  ]
  return r.weighted(w)
}

// ---------------------------------------------------------------- finds

export interface FindDef {
  id: string
  name: string
  /** One line of story when you pick it up. */
  line: string
  /** Where: a place by name (on the sidewalk outside, or inside with `inside`), or a real spot. */
  q?: string
  /** Which of several places with that name: the one nearest this latitude and longitude. */
  near?: [number, number]
  inside?: boolean
  at?: [number, number]
  /** 'spot' and 'view' are secret places; a view pulls the camera out over the city. */
  kind: 'item' | 'spot' | 'view'
  cash?: number
  xp?: Partial<Record<'engineering' | 'product' | 'design' | 'sales' | 'marketing' | 'fundraising' | 'leadership' | 'finance' | 'charisma', number>>
  /** Something to eat, or (energy) a coffee: a food or coffee boost as big as one that cost half this in dollars. */
  food?: number
  energy?: number
}

export const FINDS: FindDef[] = [
  { id: 'arcade_quarter', name: 'A quarter from the arcade', line: 'Laughing Sal gives you a fortune: “Ship it Friday.” Plus a quarter back.', at: [134, 112], kind: 'item', cash: 25 },
  { id: 'bats', name: 'The bats under the Trinity River Bridge', line: 'At dusk the bridge empties a million of them over the river.', at: [72, 138], kind: 'view' },
  { id: 'capitol_dome', name: 'The view from the Old Red steps', line: 'Main Street lined up to the river, the skyline behind you.', at: [112, 118], kind: 'view' },
  { id: 'ut_tower', name: 'The Reunion Tower', line: 'Lit up at night. The whole skyline laid out below.', q: 'Reunion Tower', kind: 'view' },
  { id: 'lake_view', name: 'The lake from White Rock Park', line: 'Sailboats on White Rock Lake and the arboretum in front.', at: [196, 76], kind: 'view', xp: { leadership: 15 } },
  { id: 'barton_pool', name: 'A morning swim at White Rock Lake', line: 'Cool water, calm wind. You come out with a plan.', at: [198, 74], kind: 'spot', xp: { charisma: 20 } },
  { id: 'mural', name: 'A mural in Deep Ellum', line: 'Repainted every year. The artist lets you hold the spray can.', at: [160, 112], kind: 'spot', xp: { design: 20 } },
  { id: 'domain_apple', name: 'A lost AirPods case', line: 'At Legacy West. The owner Venmos you a thank-you.', at: [192, 28], kind: 'item', cash: 40 },
  { id: 'jo_coffee', name: 'An Ascension iced latte', line: 'The line on McKinney Avenue moves fast. You drink to that.', q: 'Ascension Coffee', kind: 'item', energy: 15 },
  { id: 'torchy', name: 'A Fuel City taco', line: 'Five tacos and a limeade at the window. The queso did not change.', q: 'Fuel City Tacos', kind: 'item', food: 25 },
  { id: 'franklin', name: 'The last brisket from Pecan Lodge', line: 'Sold out by noon. The pitmaster saves you a slice.', q: 'Pecan Lodge', kind: 'item', food: 35 },
  { id: 'veracruz', name: 'A migas taco from Taqueria La Ventana', line: 'Deep Ellum’s best breakfast taco.', q: 'Taqueria La Ventana', kind: 'item', food: 20 },
  { id: 'homeslice', name: 'A slice at Cane Rosso', line: 'Wood-fired on Elm Street. Worth the wait.', q: 'Cane Rosso', kind: 'item', food: 25 },
  { id: 'amys', name: 'Jeni’s Brown Butter Almond Brittle', line: 'You get it in a waffle cone. Dallas tradition.', q: 'Jeni’s Splendid Ice Creams', kind: 'item', food: 10 },
  { id: 'uchi', name: 'A tasting at Nick & Sam’s', line: 'The chef sends out one extra bite. You feel funded.', q: 'Nick & Sam’s', kind: 'item', food: 30, xp: { fundraising: 20 } },
  { id: 'pterrys', name: 'A Burger House veggie burger', line: 'Local, cheap, and perfect.', q: 'Burger House', kind: 'item', food: 15 },
  { id: 'matt', name: 'A margarita at Mi Cocina', line: 'The Bob Armstrong dip is the deal here.', q: 'Mi Cocina', kind: 'item', food: 20 },
  { id: 'bookpeople', name: 'A signed founder memoir', line: 'Used, at The Wild Detectives, the margins full of someone’s notes.', q: 'The Wild Detectives', kind: 'item', xp: { fundraising: 20 } },
  { id: 'waterloo', name: 'A 1970s Texas poster', line: 'In Good Records’ back crate. A collector buys it off you.', q: 'Good Records', kind: 'item', cash: 60 },
  { id: 'cosmic', name: 'A cold brew at Cold Beer Company', line: 'The beer garden fills with laptops by nine.', q: 'Cold Beer Company', kind: 'item', energy: 15 },
  { id: 'continental', name: 'A pick at Club Dada', line: 'The stage has hosted everyone. A guitar pick on the floor.', q: 'Club Dada', kind: 'item', cash: 30 },
  { id: 'broken_spoke', name: 'A two-step lesson at the Sons of Hermann Hall', line: 'The floor is worn smooth. You learn fast.', q: 'Sons of Hermann Hall', kind: 'spot', xp: { charisma: 15 } },
  { id: 'demo_badge', name: 'A DEC Network badge', line: 'Lanyard and all. Wear it and investors reply a little faster.', q: 'The DEC Network', kind: 'item', xp: { fundraising: 60 } },
  { id: 'exchange', name: 'A ticker tape from the exchange', line: 'A strip of paper from the day of a hot IPO.', q: 'Dallas Stock Exchange', kind: 'item', xp: { finance: 25 } },
  { id: 'city_hall_pin', name: 'A City Hall visitor pin', line: 'The clerk hands you one at the front desk.', q: 'Dallas City Hall', kind: 'item', xp: { leadership: 15 } },
  { id: 'zilker_club', name: 'A postcard from The Rustic', line: 'The patio and the skyline from the old rail yard.', q: 'The Rustic', kind: 'spot', xp: { design: 10 } },
  { id: 'pawn_ticket', name: 'A pawn ticket', line: 'Someone hocked a watch to make payroll. You know the feeling.', q: 'Oak Cliff Pawn & Loan', kind: 'item', xp: { finance: 30 } },
  { id: 'mount_bonnell', name: 'The view from the Margaret Hunt Hill Bridge', line: 'The Trinity bending south, the skyline going gold.', at: [76, 134], kind: 'view' },
  { id: 'mayfield', name: 'A longhorn at Pioneer Plaza', line: 'The bronze herd stands in the plaza. One lets you close.', at: [139, 124], kind: 'spot' },
  { id: 'mueller_lake', name: 'Klyde Warren Park', line: 'A deck park over the freeway. Kites, mostly.', at: [108, 105], kind: 'spot' },
  { id: 'ut_mall', name: 'The SMU Main Quad', line: 'Dallas Hall behind you, the lawn in front.', at: [98, 68], kind: 'view' },
  { id: 'south_congress', name: 'The Bishop Arts sign', line: 'Painted over the avenue. Everyone photographs it.', at: [44, 152], kind: 'spot', xp: { marketing: 15 } },
  { id: 'rainey', name: 'A Bishop Arts bungalow', line: 'An old house turned bar. The porch is the office now.', at: [42, 150], kind: 'spot', xp: { charisma: 10 } },
  { id: 'zilker_tree', name: 'A pecan from Klyde Warren Park', line: 'The park over the freeway. You pocket one for luck.', at: [106, 105], kind: 'item', cash: 10 },
  { id: 'tesla_card', name: 'A Toyota visitor badge', line: 'Left on a bench outside the North Dallas HQ.', at: [132, 26], kind: 'item', xp: { engineering: 25 } },
  { id: 'domain_fountain', name: 'Legacy West fountain', line: 'Shopping bags and a fountain. You make a wish for revenue.', at: [192, 28], kind: 'spot' },
  { id: 'east_side', name: 'A food-truck taco in Deep Ellum', line: 'The trucks line up by the festival tent. One is free.', at: [160, 110], kind: 'item', food: 20 },
]
export interface FindSpot {
  map: string
  /** Tile. */
  x: number
  y: number
}

const spots = new Map<string, FindSpot | null>()

/** Where a find sits: an open tile outdoors, or a tile inside its place. */
export function findSpot(f: FindDef): FindSpot | null {
  if (spots.has(f.id)) return spots.get(f.id)!
  const city = buildCity()
  let out: FindSpot | null = null
  const openOut = (x: number, y: number) => {
    const x0 = Math.round(x)
    const y0 = Math.round(y)
    for (let r = 0; r <= 20; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
          const tx = x0 + dx
          const ty = y0 + dy
          if (tx < 0 || ty < 0 || tx >= city.w || ty >= city.h) continue
          const i = ty * city.w + tx
          if (city.cells[i] === Cell.Open && !city.owner[i] && !city.doors.some((d) => d.x === tx && d.y === ty)) return { map: city.id, x: tx, y: ty }
        }
    return null
  }
  if (f.at) {
    const [x, y] = f.at
    out = openOut(x, y)
  } else if (f.q) {
    const near = f.near
    const b = findPlace(city, f.q, near && { x: near[0], y: near[1] })[0]
    if (b && f.inside) out = insideSpot(f.id, `b:${b.id}:0`)
    else if (b) {
      const e = streetExit(b)
      const side = b.face === 'E' || b.face === 'W' ? [0, 1] : [1, 0]
      out = openOut(e.x + side[0]!, e.y + side[1]!)
    }
  }
  spots.set(f.id, out)
  return out
}

function insideSpot(id: string, mapId: string): FindSpot | null {
  const m: GameMap | null = getMap(mapId, { unit: () => undefined, day: 0 })
  if (!m) return null
  const open: [number, number][] = []
  for (let y = 3; y < m.h - 2; y++)
    for (let x = 1; x < m.w - 1; x++) if (m.cells[y * m.w + x] === Cell.Open && !m.doors.some((d) => d.x === x && d.y === y)) open.push([x, y])
  if (!open.length) return null
  const [x, y] = rng(hashStr(`find|${id}`)).pick(open)
  return { map: mapId, x, y }
}

// ---------------------------------------------------------------- gigs

export const GIG_KINDS = ['dash', 'move', 'flyer', 'focus'] as const
export type GigKind = (typeof GIG_KINDS)[number]

export interface GigStop {
  name: string
  map: string
  x: number
  y: number
  building?: string
}

export interface GigOffer {
  id: string
  kind: GigKind
  title: string
  /** "Pick up at La Casita Bakeshop, drop at 412 Bishop Arts Ave". */
  blurb: string
  stops: GigStop[]
  /** Paid on completion; a tip on top for speed (dash, move). */
  pay: number
  tipMax: number
  /** Real seconds to finish for the full tip. */
  secs: number
  /** For a gig a stranger asked for: their key. */
  from?: string
}

export interface Gig extends GigOffer {
  startedAt: number
  deadline: number
  /** Stops done, in order (flyers: any order). */
  done: number[]
  /** Focus groups: when you sat down (ms). */
  sat?: number
}

/** Gigs that pay per player per game day. */
export const GIG_DAY_CAP = ECON.gigs.dayCap
/** A focus group lasts this long once you sit down (real ms). */
export const FOCUS_MS = 20_000

/** Base pay for a gig over this many tiles of travel. */
export function gigPay(kind: GigKind, tiles: number): number {
  const t = Math.max(0, tiles)
  if (kind === 'dash') return Math.round(6 + t * 0.035)
  if (kind === 'move') return Math.round(25 + t * 0.06)
  if (kind === 'flyer') return 30
  return 45
}

/** The tip: all of it in the first half of the time, falling to nothing at the deadline. */
export function gigTip(tipMax: number, msLeft: number, msTotal: number): number {
  if (msLeft <= 0 || msTotal <= 0) return 0
  return Math.round(tipMax * Math.min(1, (msLeft / msTotal) * 2))
}

/** What finishing pays now: late work gets 70% and no tip. */
export function gigPayout(g: Pick<Gig, 'pay' | 'tipMax' | 'startedAt' | 'deadline'>, now: number): { base: number; tip: number; total: number; late: boolean } {
  const late = now > g.deadline
  const base = late ? Math.round(g.pay * 0.7) : g.pay
  const tip = late ? 0 : gigTip(g.tipMax, g.deadline - now, g.deadline - g.startedAt)
  return { base, tip, total: base + tip, late }
}

/** Gigs done back to back (on time, each within this many real ms of the last) build a streak. */
export const STREAK_GAP_MS = 4 * 60_000
/** The streak bonus: 10% more per gig in a row after the first, up to half again. */
export const STREAK_MAX = ECON.gigs.streakMax
export const streakBonus = (total: number, streak: number) => Math.round(Math.max(0, total) * Math.min(STREAK_MAX, Math.max(0, streak - 1) * 0.1))

// ---------------------------------------------------------------- heists

/** A caper at a real tech HQ or VC office: case it, get a badge, get in, grab the prize, get out. */
export const HEIST_STEPS = ['case', 'badge', 'in', 'grab', 'out'] as const
export type HeistStep = (typeof HEIST_STEPS)[number]

export interface HeistPrize {
  kind: 'prototype' | 'deck' | 'drive'
  name: string
  /** What it fetches: a fence's value for a prototype, a rival's for a deck or a drive. */
  value: number
}

export interface Heist {
  building: string
  name: string
  prize: HeistPrize
  step: HeistStep
  /** The badge reader (the back door, or the front), on the street map. */
  reader: { x: number; y: number }
  /** Where to con an employee out of a badge: the nearest bar. */
  bar: { building: string; name: string; x: number; y: number } | null
  startedAt: number
  /** Real ms: past it the caper is blown. */
  deadline: number
}

/** The most one heist's prize is worth, and how long a caper may take (real ms). */
export const HEIST_PRIZE_CAP = ECON.crime.heistPrizeCap
export const HEIST_MS = 12 * 60_000

/** Real tech headquarters and venture firms: the places worth a caper. */
export const heistTarget = (b: Pick<Building, 'kind' | 'id' | 'interior' | 'door'>) => !!b.door && !!b.interior && (b.kind === 'vc_firm' || b.id.startsWith('hq_') || b.id === 'sellforce_tower')

/** What's worth taking from a place, the same for everyone that day. */
export function heistPrize(b: Pick<Building, 'id' | 'kind' | 'name' | 'company'>, day: number): HeistPrize {
  const r = rng(hashStr(`heist|${b.id}|${day}`))
  if (b.kind === 'vc_firm') return { kind: 'deck', name: `${b.name}’s partner-meeting deck`, value: Math.round(r.range(5000, 11_000) / 50) * 50 }
  const co = b.company?.name ?? b.name
  return r.chance(0.5)
    ? { kind: 'prototype', name: `An unreleased ${co} prototype`, value: Math.round(r.range(6000, 15_000) / 50) * 50 }
    : { kind: 'drive', name: `${/^[AEIOU]/i.test(co) ? 'An' : 'A'} ${co} server drive`, value: Math.round(r.range(4000, 12_000) / 50) * 50 }
}

// ---------------------------------------------------------------- what the page is told

export interface PlayView {
  found: string[]
  total: number
  lockLevel: number
  lockXp: number
  gig: Gig | null
  offers: GigOffer[]
  /** Buildings you're inside of without being let in, until (ms). */
  entries: { building: string; until: number; alarm: boolean; guard: boolean }[]
  /** Spots already taken today, by building. */
  taken: Record<string, number[]>
  gigsToday: number
  /** Gigs done in a row, on time. */
  streak: number
  heist: Heist | null
}

export type PlayPush =
  | { k: 'state'; s: PlayView }
  | { k: 'found'; id: string; name: string; line: string; reward: string; found: number; total: number }
  | { k: 'paid'; title: string; lines: string[] }
