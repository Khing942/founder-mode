// What the HUD shows, in one small store the game writes and React reads.
import { useSyncExternalStore } from 'react'
import type { AgentLive, Candidate, CrimeView, FtaPush, Lead, Meeting, MrLive, ProductView, SlackMsg, StravaView, XMe, XPost, YcView } from '../shared/fta'
import type { DepthView, LiveView } from '../shared/depth'
import type { StoryLive } from '../shared/storylines'
import type { Company, Hud, LeaderRow, NewsItem, Player } from '../shared/model'
import type { CharSummary } from '../shared/protocol'
import { type AppId, isAppId } from '../worlds/sf/art/logos'
import type { NpcProfile } from '../worlds/sf/npcs'
import type { Look } from '../engine/art/people'
import { playBusy } from './ui/play/state' // play: minigames and gig overlays own the keys
import type { ChaseState } from './police' // drive:

export interface ChatLine {
  from: string
  name: string
  ch: string
  text: string
  at: number
}

export interface Toast {
  id: number
  text: string
  kind: 'good' | 'bad' | 'info'
}

export interface DialogTurn {
  who: 'player' | 'npc' | 'system'
  text: string
}

export interface DialogState {
  key: string
  partner?: string
  npc: NpcProfile
  place: string
  situation: string
  turns: DialogTurn[]
  choices: string[]
  busy: boolean
  mood?: string
  interest?: number
  trust?: number
  known?: boolean
  /** They asked for proof (a demo, users, revenue) before going further. */
  evidence?: boolean
  /** The model that wrote their last line (null: the rules did). */
  model?: string | null
}

export type Panel =
  | null
  | { kind: 'shop'; title: string; items: string[]; dishes?: [string, string][] }
  | { kind: 'plan' }
  | { kind: 'transit'; line: 'bart' | 'caltrain' | 'ferry' | 'muni'; from: string } // drive: muni
  /** drive: a transit line at a stop: pick where to ride (client/transit.ts LineOption). */
  | { kind: 'line'; options: { line: string; dir: 0 | 1; run: number; from: number; vehicle?: string }[] }
  | { kind: 'elevator'; building: string; floors: number; current: number }
  | { kind: 'sit'; options: { label: string; action: string }[]; title: string }
  | { kind: 'rideshare' }
  | { kind: 'meeting' }
  | { kind: 'court' }
  | { kind: 'unit'; unit: string }
  | { kind: 'furnish'; shop?: 'ikea' | 'amazon' }
  | { kind: 'thesis' }
  | { kind: 'goals' }
  | { kind: 'place'; map: string }
  /** A set piece's conversation or decision (the one in `scene`). */
  | { kind: 'scene' }
  /** A chapter story meeting (the one in `story`). */
  | { kind: 'story' }
  /** The Dallas Farmers Market's stalls: sell anything you carry. */
  | { kind: 'market' }

/** Place mode in your own home or office: the piece in hand (a furniture item id, or stolen loot), or null to pick one up. */
export interface Decor {
  item: string | null
  variant: number
  loot?: string
}

/** A beat that takes the screen for a moment: time skipped, a reward, a new objective. */
export type Moment =
  | { id: number; kind: 'skip'; activity: string; hours: number; lines: string[] }
  | { id: number; kind: 'reward'; title: string; lines: string[]; intro?: boolean }
  | { id: number; kind: 'objective'; index: number; total: number; title: string; how: string; reward: string; kicker?: string }

/** A negotiation thread (the server's negotiation module): rent, an office, a hire, a contract, a round. */
export type NegKind = 'rent' | 'office' | 'hire' | 'contract' | 'invest'

export interface NegLine {
  who: string
  text: string
  /** A number on the table with this line: rent or contract a month, salary a year, a valuation. */
  offer?: number
}

export interface Negotiation {
  id: string
  kind: NegKind
  target: string
  with: { name: string; role: string; look?: Look }
  /** The list price. */
  ask: number
  thread: NegLine[]
  status: string
  /** What it's about ("Room 2, Old Red Control"), when the server says. */
  label?: string
  model?: string | null
}

/** FTA's live state: the join snapshot, kept current by `fta` pushes. */
export interface FtaState {
  crime: CrimeView | null
  agents: AgentLive[]
  product: ProductView | null
  x: XMe | null
  yc: YcView | null
  strava: StravaView | null
  mr: MrLive | null
  leads: Lead[]
  candidates: Candidate[]
  meetings: Meeting[]
  /** X posts pushed since the app last loaded its feed, newest first. */
  feed: XPost[]
  /** Slack messages pushed, by employee key. */
  slack: Record<string, SlackMsg[]>
  /** Unseen things per app, for hotbar badges. */
  unread: Partial<Record<AppId, number>>
  /** Open negotiations by id. */
  negs: Record<string, Negotiation>
}

export interface UiState {
  screen: 'loading' | 'title' | 'game'
  connected: boolean
  ai: boolean
  /** Overheard lines the model wrote for this moment in the world (empty without a model). */
  chatter: string[]
  online: number
  chars: CharSummary[]
  error: string | null
  me: Player | null
  company: Company | null
  hud: Hud | null
  fta: FtaState
  board: LeaderRow[]
  news: NewsItem[]
  chat: ChatLine[]
  toasts: Toast[]
  prompt: string | null
  area: string
  clock: string
  dialog: DialogState | null
  /** The open app (an AppId, or an old name the game still uses), or 'home' for the inventory. */
  phone: string | null
  panel: Panel
  work: { active: boolean; progress: number; needed: number; version: number } | null
  fade: string | null
  ride: string | null
  /** drive: DPD after you (null: nobody), for the chase meter. */
  chase: ChaseState | null
  /** drive: the car you're driving: its name, health 0-100 and speed. */
  car: { name: string; health: number; mph: number } | null
  /** drive: riding a transit line (shows the skip button). */
  transitRide: { line: string; to: string } | null
  chatOpen: boolean
  touch: boolean
  /** A phone-sized screen: the compact HUD, five apps on the bar, full-screen sheets. */
  mobile: boolean
  /** The nine apps on the hotbar (keys 1-9). */
  hotbar: AppId[]
  moments: Moment[]
  /** The landing tutorial's step, or null when it isn't showing. */
  tutorial: number | null
  /** The negotiation on screen. */
  neg: string | null
  /** Place mode, while you arrange your place. */
  decor: Decor | null
  /** Set pieces: what's on and where (server/depth.ts); `scene` is the one on screen. */
  depth: DepthView | null
  scene: LiveView | null
  /** The story meeting on screen (server/storylines.ts). */
  story: StoryLive | null
  /** The story meeting the player is heading to (a StoryMissionView id), or null. */
  guide: string | null
  /** An in-game confirm: a question, its cost lines, and what answering does. */
  ask: Ask | null
}

export interface Ask {
  title: string
  lines: string[]
  cta: string
  danger?: boolean
  resolve: (yes: boolean) => void
}

export const DEFAULT_HOTBAR: AppId[] = ['maps', 'waymo']
/** Bumped when the default changes, so everyone gets the shorter bar once. */
const HOTBAR_KEY = 'fta.hotbar.2'

function loadHotbar(): AppId[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HOTBAR_KEY) ?? 'null') as unknown
    if (Array.isArray(raw) && raw.length >= 1 && raw.length <= 9 && raw.every((x) => typeof x === 'string' && isAppId(x))) return raw as AppId[]
  } catch {
    /* storage blocked */
  }
  return [...DEFAULT_HOTBAR]
}

/** A selector's fallback for a missing list: always this one array, so useUi sees no change (a fresh [] every read loops React). */
export const NONE: readonly never[] = Object.freeze([])

const blankFta = (): FtaState => ({ crime: null, agents: [], product: null, x: null, yc: null, strava: null, mr: null, leads: [], candidates: [], meetings: [], feed: [], slack: {}, unread: {}, negs: {} })

let state: UiState = {
  screen: 'loading',
  connected: false,
  ai: false,
  chatter: [],
  online: 0,
  chars: [],
  error: null,
  me: null,
  company: null,
  hud: null,
  fta: blankFta(),
  board: [],
  news: [],
  chat: [],
  toasts: [],
  prompt: null,
  area: '',
  clock: '',
  dialog: null,
  phone: null,
  panel: null,
  work: null,
  fade: null,
  ride: null,
  chase: null,
  car: null,
  transitRide: null,
  chatOpen: false,
  touch: isTouch(),
  mobile: isPhone(),
  hotbar: typeof window !== 'undefined' ? loadHotbar() : [...DEFAULT_HOTBAR],
  moments: [],
  tutorial: null,
  neg: null,
  decor: null,
  depth: null,
  scene: null,
  story: null,
  guide: null,
  ask: null,
}

const subs = new Set<() => void>()

export const getUi = () => state

function isTouch(): boolean {
  if (typeof window === 'undefined') return false
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches
}

/** Narrow (a phone upright), or short and touch (a phone on its side). */
function isPhone(): boolean {
  if (typeof window === 'undefined') return false
  return innerWidth <= 640 || (innerHeight <= 500 && isTouch())
}

// The page knows too (html.touch, html.phone), so the title and cards outside the game fit.
if (typeof window !== 'undefined') {
  const mark = () => {
    const touch = isTouch()
    const phone = isPhone()
    document.documentElement.classList.toggle('touch', touch)
    document.documentElement.classList.toggle('phone', phone)
    if (state.touch !== touch || state.mobile !== phone) setUi({ touch, mobile: phone })
  }
  mark()
  addEventListener('resize', mark)
}

export function setUi(patch: Partial<UiState> | ((s: UiState) => Partial<UiState>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch
  let changed = false
  for (const k of Object.keys(p) as (keyof UiState)[]) if (state[k] !== p[k]) changed = true
  if (!changed) return
  state = { ...state, ...p }
  for (const s of subs) s()
}

export function useUi<T>(pick: (s: UiState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    () => pick(state),
  )
}

let toastId = 1
/** Key hints as touch sees them: "F to get out" is the action button; held keys and WASD aren't there. */
export function touchCopy(text: string): string {
  if (!state.touch) return text
  return text
    .replace(/\s*·\s*hold [A-Z] to [^·.]+/gi, '')
    .replace(/\s*\((?:hold )?[A-Z]\)/g, '')
    .replace(/,? Space for the handbrake/g, '')
    .replace(/\bWASD to walk, Shift to sprint, F to\b/g, 'The stick walks, Run sprints, the action button lets you')
    .replace(/\bWASD\b/g, 'the stick')
    .replace(/\bpress F to\b/gi, 'tap the action button to')
    .replace(/\bF again\b/g, 'Tap it again')
    .replace(/, F to\b/g, ', tap the action button to')
    .replace(/\bF to\b/g, 'Tap the action button to')
    .replace(/\bF opens it\b/g, 'the action button opens it')
    .replace(/\bHold G next to the car to break in\b/g, 'Hold Break in next to the car')
    .replace(/\bHold Space to\b/g, 'Hold to')
    .replace(/\bSpace (when|in the|on the)\b/g, 'Tap $1')
}

export function toast(text: string, kind: Toast['kind'] = 'info'): void {
  const id = toastId++
  text = touchCopy(text)
  setUi((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }))
  setTimeout(() => setUi((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'bad' ? 6500 : 4500)
}

type NewMoment = { [K in Moment['kind']]: Omit<Extract<Moment, { kind: K }>, 'id'> }[Moment['kind']]

let momentId = 1
export function pushMoment(m: NewMoment): void {
  const id = momentId++
  setUi((s) => ({ moments: [...s.moments.slice(-5), { ...m, id } as Moment] }))
}

export function dropMoment(id: number): void {
  setUi((s) => ({ moments: s.moments.filter((m) => m.id !== id) }))
}

export function setHotbar(slot: number, app: AppId): void {
  const next = [...state.hotbar]
  // The bar can be shorter than nine: a slot past its end adds to it, never leaves a gap.
  const at = Math.min(slot, next.length)
  const was = next.indexOf(app)
  // Moving an app that's already on the bar swaps the two slots.
  if (was >= 0 && was !== at) {
    if (at < next.length) next[was] = next[at]!
    else next.splice(was, 1)
  }
  next[Math.min(at, next.length)] = app
  setUi({ hotbar: next })
  try {
    localStorage.setItem(HOTBAR_KEY, JSON.stringify(next))
  } catch {
    /* storage blocked */
  }
}

export function resetHotbar(): void {
  setUi({ hotbar: [...DEFAULT_HOTBAR] })
  try {
    localStorage.removeItem(HOTBAR_KEY)
  } catch {
    /* storage blocked */
  }
}

export function setFta(patch: Partial<FtaState>): void {
  setUi((s) => ({ fta: { ...s.fta, ...patch } }))
}

/** Marks an app's badge seen. */
export function seen(app: AppId): void {
  if (state.fta.unread[app]) setFta({ unread: { ...state.fta.unread, [app]: 0 } })
}

const bump = (s: UiState, app: AppId): FtaState['unread'] => (s.phone === app ? s.fta.unread : { ...s.fta.unread, [app]: (s.fta.unread[app] ?? 0) + 1 })

/** Folds one of FTA's pushes into the store. */
export function applyFta(m: FtaPush): void {
  switch (m.k) {
    case 'state':
      setUi((s) => ({ fta: { ...blankFta(), ...m.s, feed: [], slack: {}, unread: s.fta.unread, negs: s.fta.negs } }))
      break
    case 'agents':
      setFta({ agents: m.list })
      break
    case 'slack':
      setUi((s) => ({ fta: { ...s.fta, slack: { ...s.fta.slack, [m.employee]: [...(s.fta.slack[m.employee] ?? []).slice(-60), m.msg] }, unread: m.msg.from === 'you' ? s.fta.unread : bump(s, 'slack') } }))
      break
    case 'product':
      setFta({ product: m.product })
      break
    case 'leads':
      setFta({ leads: m.leads, candidates: m.candidates })
      break
    case 'x_post':
      setUi((s) => ({ fta: { ...s.fta, feed: [m.post, ...s.fta.feed.filter((p) => p.id !== m.post.id)].slice(0, 60) } }))
      break
    case 'x_stats':
      setUi((s) => ({
        fta: {
          ...s.fta,
          feed: s.fta.feed.map((p) => (p.id === m.id ? { ...p, likes: m.likes, reposts: m.reposts, replies: m.replies, views: m.views } : p)),
          x: s.fta.x ? { ...s.fta.x, followers: m.followers } : s.fta.x,
        },
      }))
      break
    case 'meeting':
      setUi((s) => ({ fta: { ...s.fta, meetings: [...s.fta.meetings.filter((x) => x.key !== m.meeting.key), m.meeting], unread: bump(s, 'calendar') } }))
      break
    case 'crime':
      setFta({ crime: m.crime })
      break
    case 'court':
      setUi((s) => ({ fta: { ...s.fta, crime: s.fta.crime ? { ...s.fta.crime, case: m.case } : s.fta.crime, unread: bump(s, 'court') } }))
      break
    case 'yc':
      setFta({ yc: m.yc })
      break
    case 'strava':
      setFta({ strava: m.strava })
      break
    case 'mr':
      setFta({ mr: m.mr })
      break
    case 'toast':
      toast(m.text, m.kind)
      break
  }
}

const CHAR_KEY = 'fta.char'
const LAST_CHAR_KEY = 'fm.lastChar'

/** The character this browser last played: revisiting the site brings it back automatically. */
export function lastChar(): string | null {
  try {
    return localStorage.getItem(LAST_CHAR_KEY) || sessionStorage.getItem(CHAR_KEY)
  } catch {
    try {
      return sessionStorage.getItem(CHAR_KEY)
    } catch {
      return null
    }
  }
}

export function rememberChar(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(LAST_CHAR_KEY, id)
      sessionStorage.setItem(CHAR_KEY, id)
    } else {
      localStorage.removeItem(LAST_CHAR_KEY)
      sessionStorage.removeItem(CHAR_KEY)
    }
  } catch {
    /* storage blocked */
  }
}

/** Keeps a negotiation thread current (from a reply or a push). */
export function upsertNeg(n: Negotiation, fromPush = false): void {
  if (!n?.id) return
  setUi((s) => {
    const prev = s.fta.negs[n.id]
    const app: AppId = n.kind === 'rent' || n.kind === 'office' ? 'zillow' : n.kind === 'hire' ? 'linkedin' : 'gmail'
    return { fta: { ...s.fta, negs: { ...s.fta.negs, [n.id]: { ...prev, ...n } }, unread: fromPush && s.neg !== n.id ? { ...s.fta.unread, [app]: (s.fta.unread[app] ?? 0) + 1 } : s.fta.unread } }
  })
}

/** Asks in-game (never the browser's confirm): resolves true on yes. */
export function askConfirm(o: { title: string; lines?: string[]; cta?: string; danger?: boolean }): Promise<boolean> {
  state.ask?.resolve(false)
  return new Promise((resolve) => setUi({ ask: { title: o.title, lines: o.lines ?? [], cta: o.cta ?? 'OK', danger: o.danger, resolve } }))
}

export function answerConfirm(yes: boolean): void {
  const a = state.ask
  if (!a) return
  setUi({ ask: null })
  a.resolve(yes)
}

const announced: string[] = []
/** True the first time a goal is announced as done (the server and the HUD can both notice it). */
export function announce(key: string): boolean {
  if (announced.includes(key)) return false
  announced.push(key)
  if (announced.length > 40) announced.shift()
  return true
}

/** Still on the plane: the flight owns the screen. */
export const introOn = (s: UiState = state) => !!s.me && s.me.intro.phase !== 'done'

/** In hospital or in jail: a full-screen card until they're out. */
export const lockedIn = (s: UiState = state) => !!(s.me?.hospital || s.me?.jail || s.fta.crime?.jail)

/** True while a menu, dialog or text box should own the keyboard. */
export const uiBusy = () => !!(state.dialog || state.phone || state.panel || state.neg || state.ask || state.chatOpen || state.fade || introOn() || lockedIn() || state.moments.some((m) => m.kind !== 'reward') || playBusy())
