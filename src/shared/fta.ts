// FTA's social, agent and crime layer as the page sees it: employees walking the city on
// errands, Slack, LinkedIn, X, Y Combinator, marketing campaigns, Strava and Midnight Runners,
// Claude Code, and the watchlist, police, jail and court. The page calls them as `act` actions
// (the ACTIONS table in server/fta.ts; the reply is `res.data`) and receives pushes as
// `{ t: 'fta', m: FtaPush }`. Tile coordinates are on the outdoor map ('sf').

import type { Look } from '../engine/art/people'

/** A place on the outdoor map, in tiles. */
export interface PlaceRef {
  name: string
  kind: string
  map: string
  x: number
  y: number
  building?: string
}

// ---------------------------------------------------------------- employees (Slack)

export const AGENT_TOOLS = ['go_to', 'buy', 'talk_to', 'sell_to', 'recruit', 'build', 'fix', 'post_x', 'campaign', 'research', 'hack', 'report'] as const
export type AgentTool = (typeof AGENT_TOOLS)[number]

export interface AgentStep {
  tool: AgentTool
  /** go_to: a place name or kind ("Bennett’s Coffee", "cafe", "vc_firm"). */
  place?: string
  /** buy: an item id; qty. */
  item?: string
  qty?: number
  /** talk_to / sell_to / recruit: a role ("investor", "ops manager", "engineer"). */
  role?: string
  /** build / fix: the feature; post_x / campaign / report / research: the text or topic. */
  text?: string
  channel?: string
  budget?: number
  /** hack: a hack target id. */
  target?: string
  /** go_to steps the server adds: how it finds the place (internal; `place` is the words to show). */
  via?: string
}

/** 1..10 each: how fast they move and work, whether they keep the change, whether they stay. */
export interface AgentStats {
  speed: number
  honesty: number
  loyalty: number
}

/** One employee as the page draws them: who, where, doing what, saying what. */
export interface AgentLive {
  key: string
  name: string
  title: string
  look: Look
  status: 'idle' | 'walking' | 'working' | 'talking' | 'away'
  /** What they were asked to do, in the founder's words. */
  task: string | null
  steps: AgentStep[]
  /** Index of the step in progress. */
  step: number
  /** "Walking to Bennett’s Coffee". */
  doing: string
  /** A short speech bubble. */
  say: string
  map: string
  /** Tile position now. */
  x: number
  y: number
  /**
   * While travelling: from -> to between t0 and t1 (ms), along `path` (street corners, tiles) at a
   * steady speed: on foot, on a Lime, or in a Waymo for long trips.
   */
  move: { from: [number, number]; to: [number, number]; t0: number; t1: number; mode: 'walk' | 'lime' | 'waymo'; path?: [number, number][] } | null
  dest: PlaceRef | null
  /** 0..1 of the whole task. */
  progress: number
  stats: AgentStats
  queued: number
  /** 0..100 and the main reason it is where it is ("underpaid", "on a roll", "overworked"). */
  morale: number
  moraleWhy: string
  /** A rival's offer they're weighing: match it before `until` (ms) or they may walk. */
  offer: { rival: string; salary: number; until: number } | null
  /** Their weekly 1:1: due, or in progress. */
  oneOnOne: 'due' | 'open' | null
}

/** Who wrote a character's line: the model's name, or null for the offline rule-based reply. */
export type Author = string | null

export interface SlackMsg {
  from: 'you' | 'them' | 'bot'
  name: string
  text: string
  at: number
  /** Their lines only: which model wrote it (null: offline rules). */
  model?: Author
}

/** Someone an employee or a DM found who would join: `hire` takes them on at their ask. */
export interface Candidate {
  key: string
  name: string
  title: string
  as: string
  /** A year (for hourly people: rate x hours x 52). */
  salary: number
  equity: number
  /** 'Intern', 'New grad', 'Part-time contractor'... */
  level?: string
  hourly?: number
  hours?: number
  look: Look
  from: string
  at: number
}

/** A sales lead or an investor intro the company is working. */
export interface Lead {
  key: string
  name: string
  title: string
  kind: 'customer' | 'investor'
  /** Monthly value if they buy. */
  value: number
  stage: 'lead' | 'won' | 'lost'
  from: string
  at: number
}

// ---------------------------------------------------------------- Claude Code

export interface Feature {
  name: string
  desc: string
  v: string
  at: number
}

export interface Bug {
  id: string
  title: string
  severity: 1 | 2 | 3
  at: number
}

export interface BuildJob {
  id: string
  prompt: string
  kind: 'feature' | 'fix' | 'refactor' | 'polish'
  title: string
  /** Engineer-hours (game hours) of work, and how many are done. */
  hours: number
  done: number
  complexity: number
  changelog: string[]
  features: { name: string; desc: string }[]
  fixes: string[]
  by: string
  started: number
}

export interface ProductView {
  release: string
  quality: number
  /** 0..100: slows builds and breeds bugs. */
  debt: number
  features: Feature[]
  bugs: Bug[]
  job: BuildJob | null
  queue: BuildJob[]
  changelog: { v: string; at: number; lines: string[] }[]
  /** Engineer-hours the team builds per game hour. */
  rate: number
  /** Game hours left on the current job. */
  eta: number
  /** Game hours left on the current job and everything queued after it. */
  etaQueue: number
}

// ---------------------------------------------------------------- X and LinkedIn

export interface XAuthor {
  id: string
  kind: 'npc' | 'player' | 'company'
  /** A real player, or a real player's company. */
  player?: boolean
  name: string
  handle: string
  verified: boolean
  followers: number
  look?: Look
}

export interface XPost {
  id: string
  author: XAuthor
  text: string
  at: number
  likes: number
  reposts: number
  replies: number
  views: number
  replyTo?: string
  /** True while its numbers are still climbing. */
  live?: boolean
}

export interface XMe {
  handle: string
  followers: number
  posts: number
  company: { handle: string; followers: number } | null
}

export interface LiCard {
  key: string
  name: string
  headline: string
  employer: string
  industry: string
  hood: string
  openToWork: boolean
  investor: boolean
  look: Look
  connections: number
  /** What they'd want to join: a year, and for hourly people the rate and hours a week. */
  ask: number | null
  level?: string
  hourly?: number
  hours?: number
  /** Someone you've met, been introduced to or messaged. */
  known?: boolean
  /** Another real player. */
  player?: boolean
}

export interface LiProfile extends LiCard {
  age: number
  about: string
  skills: [string, number][]
  interests: string[]
  check: [number, number] | null
  /** Another real player: their company, and what's between you. */
  pl?: PlayerInfo
}

/** Deals between two players' companies. */
export type PDealKind = 'partner' | 'contract' | 'invest' | 'intro' | 'cofound'

/** One deal between you and another player, from your side. */
export interface PDealView {
  /** The offer to answer (it changes with every counter). */
  id: string
  deal: string
  kind: PDealKind
  version: number
  /** You made this version and wait on them; false: it waits on you. */
  mine: boolean
  /** Whose company pays `amount`. */
  payer: 'you' | 'them' | null
  amount: number
  /** invest: the equity percent. */
  pct: number
  note: string
  /** contract: the task; intro: the investor's name. */
  task: string
  status: 'open' | 'accepted' | 'declined' | 'withdrawn' | 'expired'
}

/** Another real player as you see them. */
export interface PlayerInfo {
  id: string
  company: string | null
  companyId: string | null
  stage: string | null
  archetype: string | null
  valuation: number
  users: number
  mrr: number
  founders: string[]
  online: boolean
  /** You blocked them. */
  blocked: boolean
  /** They blocked you: no messages or deals. */
  blockedYou: boolean
  /** Same company: you're co-founders. */
  teammate: boolean
  deals: PDealView[]
  /** Your company's stake in theirs, and theirs in yours, percent. */
  stake: number
  theirStake: number
  /** Your investor leads, for an intro. */
  leads: { key: string; name: string; title: string }[]
}

/** Someone in your phone: met in person, introduced, messaged or found on a run. */
export interface Contact {
  key: string
  name: string
  title: string
  look?: Look
  /** How you know them, where and when (ms): met in person, introduced, a DM, a run, a deal you haggled, your team. */
  how: 'met' | 'intro' | 'linkedin' | 'x' | 'run' | 'deal' | 'team'
  where: string
  at: number
  /** Your own note, or the last thing they told you. */
  note: string
  /** Where they are now, for an introduction or a planned meeting. */
  place?: PlaceRef
  until?: number
  meeting?: Meeting
  /** Message works for everyone; Meet needs a reply first for strangers. */
  canMeet: boolean
  /** A live negotiation with them: reopen it with neg_open. */
  neg?: { kind: 'rent' | 'office' | 'hire' | 'contract' | 'invest'; target: string }
  /** They work for you: talk to them in Slack. */
  employee?: boolean
}

export interface DmMsg {
  from: 'you' | 'them'
  text: string
  at: number
  /** Their lines only: which model wrote it (null: offline rules). */
  model?: Author
}

export interface Meeting {
  key: string
  name: string
  title: string
  place: PlaceRef
  /** Game time window (ms) they wait there. */
  at: number
  until: number
}

// ---------------------------------------------------------------- Y Combinator, marketing

export interface YcView {
  status: 'interview' | 'accepted' | 'rejected'
  batch: string
  transcript: { who: 'partner' | 'you'; name: string; text: string; model?: Author }[]
  /** Questions asked so far and how many there will be. */
  asked: number
  total: number
  funded: boolean
  feedback: string
  /** When a rejected company may apply again (ms). */
  retryAt: number
  /** Answers to tap for the question on the table. */
  choices?: string[]
}

export interface Channel {
  id: string
  name: string
  min: number
  max: number
  blurb: string
}

export interface CampaignResult {
  id: string
  channel: string
  budget: number
  text: string
  score: number
  headline: string
  users: number
  leads: number
  hype: number
  reactions: string[]
  at: number
}

// ---------------------------------------------------------------- Strava

export interface RunSession {
  id: string
  club: string
  kind: 'club' | 'midnight'
  spot: PlaceRef
  /** Start (ms) and the label ("Sat 8:00 AM"). */
  at: number
  label: string
  km: number
  pace: string
  size: number
}

export interface StravaView {
  fitness: number
  km: number
  runs: number
  kudos: number
  schedule: RunSession[]
  /** The run they're on: where to go and when it ends. */
  active: { session: string; name: string; route: [number, number][]; endsAt: number; km: number } | null
  log: { name: string; km: number; at: number; kudos: number }[]
}

export interface RunnerCard {
  key: string
  name: string
  title: string
  look: Look
}

export interface MrStop {
  name: string
  x: number
  y: number
  crowd: RunnerCard[]
}

/** Midnight Runners: ~100 runners, music on, a route with a stop at each landmark. */
export interface MrLive {
  id: string
  name: string
  phase: 'gathering' | 'running' | 'stop' | 'finished'
  startAt: number
  stops: MrStop[]
  /** The stop they're at or running to. */
  stop: number
  /** While running: the crowd moves from -> to between t0 and t1 (ms). */
  leg: { from: [number, number]; to: [number, number]; t0: number; t1: number } | null
  /** While at a stop: when they set off again. */
  holdUntil: number
  runners: number
  /** Seed for the crowd's looks: runnerLook(id, i). */
  seed: string
  playlist: string[]
  msg: string
}

// ---------------------------------------------------------------- crime

export const CRIMES = ['board_car', 'car_theft', 'furniture_theft', 'hack', 'mischief', 'trespass', 'shoplift', 'burglary', 'snatch'] as const // play: burglary; snatch: a phone off a table, a bag from a car
export type CrimeKind = (typeof CRIMES)[number]

export interface WatchView {
  /** 0..5 eyes on you. */
  level: number
  heat: number
  probationUntil: number
}

export type Response = 'none' | 'notice' | 'patrol' | 'chase' | 'drones'

/** Police after a player: where units start and how long until losing them counts. */
export interface Pursuit {
  response: Response
  units: { id: string; kind: 'police' | 'drone'; x: number; y: number }[]
  last: { map: string; x: number; y: number }
  since: number
  /** Out of sight this long (ms) to get away. */
  escapeMs: number
}

export interface JailView {
  charge: string
  since: number
  releaseAt: number
  bail: number
}

export interface Verdict {
  outcome: 'dismissed' | 'fine' | 'probation' | 'jail'
  fine: number
  jailHours: number
  probationDays: number
  summary: string
  /** The judge's one-line reason. */
  reason?: string
}

/** One thing the defendant really did, as the court's record has it. */
export interface Incident {
  what: string
  /** "Thu Jan 4, 1:20 AM" (game calendar). */
  when: string
  witnesses: number
  police: boolean
  value: number
}

export interface CourtCase {
  id: string
  charges: string[]
  courtAt: number
  status: 'pending' | 'hearing' | 'closed' | 'warrant'
  transcript: { who: 'judge' | 'prosecutor' | 'you'; name: string; text: string; model?: Author }[]
  round: number
  bailPaid: number
  /** Kept after the verdict (status 'closed') so the page can show it. */
  verdict: Verdict | null
  /** The record the court hears: only what really happened. */
  incidents?: Incident[]
  /** Defenses to tap for the judge's question on the table. */
  choices?: string[]
}

export interface RecordEntry {
  at: number
  charges: string[]
  outcome: Verdict['outcome'] | 'pending'
  fine: number
}

export interface Loot {
  id: string
  kind: 'furniture' | 'data' | 'goods'
  /** Furniture: its object kind id. */
  item: string
  name: string
  value: number
  from: string
  at: number
}

export interface HackTarget {
  id: string
  name: string
  security: number
  reward: 'money' | 'leads' | 'data' | 'access' | 'rides'
  blurb: string
}

export interface CrimeView {
  watch: WatchView
  pursuit: Pursuit | null
  jail: JailView | null
  case: CourtCase | null
  record: RecordEntry[]
  loot: Loot[]
  /** Buildings they can get into after hours, until (ms). */
  access: { building: string; name: string; until: number }[]
  freeRidesUntil: number
}

// ---------------------------------------------------------------- rivals and the press

/** An AI rival startup as everyone sees it, and where its founder is right now. */
export interface RivalView {
  /** The founder's person key (rv|n): talk to them, DM them. */
  key: string
  founder: string
  company: string
  companyId: string
  oneLiner: string
  archetype: string
  style: string
  look: Look
  stage: string
  users: number
  mrr: number
  raised: number
  valuation: number
  employees: number
  /** What they did last, for a line under their name. */
  last: string
  /** Where the founder is: a building (and the map to find them inside) or null when they're home. */
  at: { building: string; map: string; name: string; x: number; y: number } | null
  /** How they stand with the asking player's company (rival_list only). */
  rel?: RivalRelation
  /** Another real player's company (rival_list only). */
  player?: boolean
}

/** A rival and you: partners, at war (suing, poaching, undercutting), competing, or nothing yet. */
export interface RivalRelation {
  tone: 'good' | 'bad' | 'neutral'
  text: string
}

/** A TechCrunch story about what really happened today. */
export interface Story {
  id: string
  headline: string
  blurb: string
  about: string | null
  tone: 'good' | 'bad' | 'neutral'
  at: number
}

// ---------------------------------------------------------------- pushes

export interface FtaSnapshot {
  crime: CrimeView
  agents: AgentLive[]
  product: ProductView | null
  x: XMe
  yc: YcView | null
  strava: StravaView
  mr: MrLive | null
  leads: Lead[]
  candidates: Candidate[]
  meetings: Meeting[]
  rivals: RivalView[]
  stories: Story[]
}

/** Money that deserves more than coins: a raise (confetti), a closed round or an IPO (the whole screen). */
export type MoneyTier = 'raise' | 'round' | 'ipo'
export type CheerKind = 'hire' | 'deal' | 'level' | 'objective'

export type FtaPush =
  /** On join: everything. */
  | { k: 'state'; s: FtaSnapshot }
  /** The company's employees, whenever one starts a step (founders only). */
  | { k: 'agents'; list: AgentLive[] }
  | { k: 'slack'; employee: string; msg: SlackMsg }
  | { k: 'product'; product: ProductView }
  | { k: 'leads'; leads: Lead[]; candidates: Candidate[] }
  /** A new post anywhere on X (everyone). */
  | { k: 'x_post'; post: XPost }
  /** One of your posts' numbers climbing. */
  | { k: 'x_stats'; id: string; likes: number; reposts: number; replies: number; views: number; followers: number }
  | { k: 'meeting'; meeting: Meeting }
  | { k: 'crime'; crime: CrimeView }
  | { k: 'court'; case: CourtCase }
  | { k: 'yc'; yc: YcView }
  | { k: 'strava'; strava: StravaView }
  /** Midnight Runners, to everyone online: phase changes and each leg. */
  | { k: 'mr'; mr: MrLive | null }
  | { k: 'toast'; text: string; kind: 'good' | 'bad' | 'info' }
  /** The rival startups and where their founders are (everyone, when anything changes). */
  | { k: 'rivals'; list: RivalView[] }
  /** A new TechCrunch story (everyone). */
  | { k: 'story'; story: Story }
  /** Another player messaged you (live, while you're online). */
  | { k: 'pdm'; key: string; name: string; msg: DmMsg }
  /** Money in or out of the company and why ("Customer signed: La Casita Bakeshop"), for the HUD's coin effects. */
  | { k: 'money'; delta: number; reason: string; tier?: MoneyTier }
  /** A moment worth a cheer: someone hired, a customer signed (+amount a month), and so on. */
  | { k: 'cheer'; kind: CheerKind; title: string; sub?: string; amount?: number }
