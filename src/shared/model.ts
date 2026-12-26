// The game's state as the server keeps it and the page shows it: players (characters),
// companies, employees, deals, lawsuits. Plain JSON, so it goes straight into SQLite and over
// the socket.

import type { Look } from '../engine/art/people'
import type { StoryMissionView } from './storylines'

/**
 * The shape of the city the saves were made in. Bumping it keeps every player and company but
 * drops their homes, offices and positions (unit ids change with the map) on the next start.
 */
export const WORLD_VERSION = 7

export const SKILLS = ['engineering', 'product', 'design', 'sales', 'marketing', 'fundraising', 'leadership', 'finance', 'charisma'] as const
export type Skill = (typeof SKILLS)[number]
export type Skills = Record<Skill, number>

/** XP to reach a level: level n needs 100 * n^1.6 in total. */
export const levelOf = (xp: number) => Math.floor(Math.pow(Math.max(0, xp) / 100, 1 / 1.6)) + 1

export interface Item {
  id: string
  qty: number
}

export interface Membership {
  /** Game day it runs out. */
  until: number
}

export interface Player {
  id: string
  name: string
  look: Look
  created: number
  /** The company is the only wallet: every dollar the player earns or spends moves its cash. */
  companyId: string | null
  /** 0..100: only injuries take it (a crash, the police); it comes back on its own, and 0 is the hospital. */
  health: number
  /** Experience per skill. */
  xp: Skills
  items: Item[]
  /** Worn: vest, hoodie, sneakers... (item ids). */
  wearing: string[]
  /** Best laptop owned (speeds up work). */
  laptop: number
  vehicle: string | null
  home: string | null
  memberships: Record<string, Membership>
  story: { step: number; flags: Record<string, number | boolean | string> }
  pos: { map: string; x: number; y: number }
  /** Game day of the last daily bill (rent, food). */
  billedDay: number
  stats: Record<string, number>
  jail: { until: number; bail: number; charge: string; court: boolean } | null
  /** Deals waiting for the player's answer. */
  offers: Deal[]
  /** NPCs they know: key -> short note. */
  contacts: { key: string; name: string; role: string; where: string; met: number }[]
  /** "Who are you looking for?" requests the city is answering. */
  scouting: { key: string; desc: string; map: string; x: number; y: number; until: number }[]
  lastSeen: number
  /** The flight in: the idea, the call with the uncle, landing at DAL. */
  intro: Intro
  /** Adaptive challenges: the live ones (at most three) and how many are done. */
  challenges: { active: Challenge[]; done: number; recent: string[] }
  /** Oscar health cover. Car cover (Lemonade) is on the car. */
  insurance: { health: HealthPlan | null }
  car: OwnedCar | null
  /** A day job: paid by the hour, worked in shifts (skip). */
  job: Job | null
  hospital: HospitalStay | null
  /** 0-5: how closely the city is watching you. Owned by the crime module. */
  watch: number
  /** Deposits held by landlords: unit id -> USD, refunded on move-out. */
  deposits: Record<string, number>
  /** A one-line notice shown on the next join, then cleared. */
  notice?: string
  /** DoorDash orders on their way: eaten when the courier arrives (server time, ms). */
  deliveries?: Delivery[]
  /** Modules' own state for this player, by module name, and `boosts` (shared/boosts.ts). Saved with the player. */
  ext: Record<string, unknown>
}

export interface IdeaCard {
  text: string
  archetype: string
  name: string
  oneLiner: string
  /** One line, blunt. */
  critique: string
  score: number
  byModel: boolean
  /** Which model read it; null when the offline rules did. */
  model?: string | null
}

export interface Intro {
  phase: 'flight' | 'uncle' | 'landing' | 'done'
  idea: IdeaCard | null
  uncle: { turns: { who: 'player' | 'uncle'; text: string }[]; conviction: number; done: boolean; wired: number; strikes?: number; hungUp?: boolean; /** Replies to tap next. */ choices?: string[] } | null
}

/** What a challenge asks for. Event goals count things that happen; state goals read the company. */
export const GOAL_TYPES = ['talk_to', 'sell', 'hire', 'ship', 'launch', 'raise', 'campaign', 'attend', 'earn', 'team', 'office', 'visit', 'users', 'mrr', 'post', 'buy', 'work', 'do'] as const
export type GoalType = (typeof GOAL_TYPES)[number]

export interface Challenge {
  id: string
  type: GoalType
  /** At most six words. */
  title: string
  /** One line: how to do it. */
  how: string
  /** talk_to, hire: an NPC role. */
  role?: string
  /** talk_to, visit: a place kind or group (city_hall, hospital, port, retail...). */
  place?: string
  /** buy: an item id. */
  item?: string
  /** do: a module's event name (hack, con...). */
  event?: string
  /** How many (or how many dollars). */
  n: number
  /** Event goals: progress so far. State goals: the value when it was set. */
  have: number
  reward: { cash?: number; xp?: number; hype?: number }
  by: 'model' | 'rules'
  day: number
}

export interface HealthPlan {
  plan: 'bronze' | 'gold'
  /** What is left of this plan month's deductible. */
  deductibleLeft: number
  /** Game day the deductible resets. */
  resets: number
  /** Premiums are paid through this game day (the first month is paid on signing up). */
  paidTo: number
}

export interface OwnedCar {
  model: string
  /** 0 new .. 100 totaled. */
  damage: number
  /** Lemonade car insurance, and the game day its premiums are paid through. */
  insured: boolean
  insuredTo: number
  plate: string
  /** Where it is parked, for the page to put it back. Null: towed or being repaired. */
  parked: { map: string; x: number; y: number } | null
  bought: number
}

export interface Job {
  /** The NPC who hired you. */
  key: string
  employer: string
  title: string
  /** USD an hour. */
  wage: number
  /** Where the shifts are; null works from anywhere. */
  building: string | null
  since: number
  hours: number
}

export interface HospitalStay {
  building: string
  name: string
  admitted: number
  /** When you can walk out (ms, world clock). Skip makes it now. */
  until: number
  reason: string
  /** The whole bill and what you paid (the rest went to Oscar or to debt). */
  bill: number
  paid: number
}

export interface Thesis {
  category: string
  customer: 'consumer' | 'smb' | 'enterprise' | 'developer' | 'government'
  motion: 'marketing' | 'sales' | 'community' | 'partnerships'
  industries: string[]
  /** 1 (easy) .. 10 (moonshot). */
  difficulty: number
  /** Total addressable market, USD a year. */
  market: number
  /** Engineering days to a first version. */
  buildDays: number
  /** Monthly price per paying user (consumer) or contract value per month (business). */
  price: number
  grossMargin: number
  /** 0..1: how much users bring users. */
  viral: number
  /** 0..1: legal and regulatory drag. */
  regulatory: number
  /** 0..100: how good the idea is. */
  score: number
  critique: string
  strengths: string[]
  risks: string[]
  skills: Skill[]
  /** Who to look for: "procurement leads at logistics companies". */
  idealCustomer: string
  pitchHook: string
}

export interface Employee {
  key: string
  name: string
  role: string
  title: string
  look: Look
  skills: Partial<Skills>
  /** Annual, USD. */
  salary: number
  /** Percent of the company. */
  equity: number
  morale: number
  /** 0..2: output multiplier from the last week. */
  performance: number
  hired: number
  contribution: { eng: number; sales: number; marketing: number; other: number }
}

export interface Round {
  day: number
  name: string
  amount: number
  postMoney: number
  investors: string[]
}

/** A DoorDash order: from a restaurant (map tiles, or a counter at DAL) to wherever you are. */
export interface Delivery {
  id: string
  item: string
  dish: string
  from: { name: string; x: number; y: number } | null
  to: { x: number; y: number } | null
  at: number
  due: number
}

export interface Deal {
  id: string
  kind: 'invest' | 'buy' | 'hire' | 'loan' | 'acquire' | 'settle' | 'partner' | 'intro' | 'job'
  from: { key: string; name: string; role: string }
  /** USD: investment, contract value per month, salary per year, loan principal, hourly wage (job). */
  amount: number
  /** invest: post-money valuation; hire: equity %; loan: interest %. */
  terms: number
  note: string
  expires: number
  data?: Record<string, unknown>
}

export interface Competitor {
  name: string
  blurb: string
  strength: number
  cash: number
  aggression: number
  /** Share of the market they hold, 0..1. */
  share: number
  sued?: boolean
}

export interface Lawsuit {
  id: string
  /** Who is suing whom. */
  plaintiff: string
  defendant: string
  claim: string
  damages: number
  /** Game day of the hearing. */
  hearing: number
  status: 'filed' | 'won' | 'lost' | 'settled' | 'dismissed'
  ours: 'plaintiff' | 'defendant'
  /** The other side, when it's another player's company: its id. Both companies hold a copy. */
  vs?: string
  /** What each side told the judge, for a case between two players' companies. */
  statements?: { plaintiff?: string; defendant?: string }
}

export interface CompanyDay {
  day: number
  cash: number
  mrr: number
  users: number
  burn: number
  valuation: number
}

export interface Company {
  id: string
  name: string
  oneLiner: string
  idea: string
  thesis: Thesis
  founders: string[]
  founderNames: string[]
  created: number
  inviteCode: string
  stage: 'building' | 'launched' | 'scaling' | 'public' | 'dead'
  cash: number
  raised: number
  /** Last round's post-money valuation. */
  postMoney: number
  /** Founders' combined ownership, percent. */
  founderPct: number
  rounds: Round[]
  product: { version: number; progress: number; needed: number; quality: number; launched: boolean; launchDay: number | null; features: string[] }
  users: number
  paying: number
  customers: number
  mrr: number
  pipeline: number
  marketing: { budget: number; reach: number; until: number }
  employees: Employee[]
  office: string | null
  /** More suites leased as the team grows (their rent and desks are in rent and seats). */
  extraOffices?: string[]
  seats: number
  rent: number
  morale: number
  hype: number
  reputation: number
  /** 0..100: how much the company has lied to people who wrote it cheques. */
  fraud: number
  lawsuits: Lawsuit[]
  competitors: Competitor[]
  focus: { area: string; until: number; boost: number } | null
  history: CompanyDay[]
  log: { day: number; text: string }[]
  /** Game day of the last simulated day and how many company days have passed. */
  simDay: number
  age: number
  /** Days in a row the bank balance has been negative: a rival goes under after four, a player's company never does. */
  underwater: number
  valuation: number
  ipo: { day: number; price: number; raised: number } | null
  /** Its archetype (archetypes.ts): decides venues, roles, challenges and unlocks. */
  archetype: string
  /** Special things the company has earned (drone_lab, city_contract...). */
  unlocks: string[]
  /** Office deposits held by landlords: unit id -> USD. */
  deposits: Record<string, number>
  /** Unpaid bills (hospital stays and the like), USD. Grows daily; landlords and investors see it. */
  debt: number
  /** Modules' own state for this company, by module name. Saved with the company. */
  ext: Record<string, unknown>
}

/** What everyone sees of a player in the world. */
export interface PeerView {
  id: string
  name: string
  look: Look
  company?: string
  map: string
  x: number
  y: number
  dir: number
  pose: string
  ride: string | null
  moving: boolean
}

export interface LeaderRow {
  id: string
  name: string
  founders: string[]
  valuation: number
  mrr: number
  stage: Company['stage']
  office: string | null
  employees: number
  archetype: string
}

/** Where the HUD arrow points: a place kind (nearest), a tag, a building, a map, or tile coords. */
export interface Target {
  kind?: string
  tag?: string
  building?: string
  map?: string
  x?: number
  y?: number
  /** The phone app that does it, if any. */
  app?: string
  label?: string
  /** The money panel's control that does it (its `data-tut`), spotlit until the goal is done. */
  spot?: string
}

export interface Alert {
  id: string
  level: 'info' | 'warn' | 'bad'
  /** "No home — open Zillow". */
  text: string
  fix?: { app?: string; target?: Target; action?: string }
}

/** What the HUD shows, computed by the server and sent with every `me`. */
export interface Hud {
  needs: { health: number; watch: number }
  /** The wallet: every price in the game is paid from `cash`. Null only before the idea. */
  company: { name: string; cash: number; debt: number; burn: number; living: number; valuation: number; team: number; seats: number } | null
  alerts: Alert[]
  objective: { index: number; total: number; title: string; text: string; how: string; target: Target | null; reward: { cash?: number; xp?: number } | null; progress?: { have: number; need: number; label: string } | null }
  challenges: (Challenge & { progress: number; need: number })[]
  /** The intro's phase until you land. */
  intro: Intro['phase']
  hospital: { name: string; until: number } | null
  /** Chapter-tied story meetings: available ones show on the map, done ones keep their choice. */
  missions: StoryMissionView[]
}

export interface NewsItem {
  day: number
  at: number
  text: string
  kind: 'raise' | 'launch' | 'ipo' | 'dead' | 'lawsuit' | 'hire' | 'world' | 'jail' | 'rival'
}

export const blankSkills = (): Skills => ({ engineering: 0, product: 0, design: 0, sales: 0, marketing: 0, fundraising: 0, leadership: 0, finance: 0, charisma: 0 })
