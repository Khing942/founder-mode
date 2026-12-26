// The world's clock, shared by everyone: a day is six real minutes and always daytime, 7 AM to
// 9 PM (a game hour is about 26 real seconds), then the next morning. Days are counted from a
// fixed epoch, so every page and the server agree without talking.

/** The first and last hour of a game day. */
export const DAY_START = 7
export const DAY_END = 21
export const GAME_DAY_MS = 360_000
export const GAME_HOUR_MS = GAME_DAY_MS / (DAY_END - DAY_START)
/** 2026-12-01, a Tuesday in the game's calendar. */
export const EPOCH = Date.UTC(2026, 11, 1)
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

export interface WorldTime {
  /** Whole game days since the epoch. */
  day: number
  /** DAY_START..DAY_END, fractional. */
  hour: number
  weekday: (typeof WEEKDAYS)[number]
  weekend: boolean
  /** "Tue 9:40 AM" */
  label: string
}

export function worldTime(now: number): WorldTime {
  const t = now - EPOCH
  const day = Math.floor(t / GAME_DAY_MS)
  const hour = DAY_START + (((t % GAME_DAY_MS) + GAME_DAY_MS) % GAME_DAY_MS) / GAME_HOUR_MS
  const wd = WEEKDAYS[((day % 7) + 8) % 7]!
  const h = Math.floor(hour)
  const m = Math.floor((hour - h) * 60 / 10) * 10
  const h12 = h % 12 === 0 ? 12 : h % 12
  return { day, hour, weekday: wd, weekend: wd === 'Sat' || wd === 'Sun', label: `${wd} ${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
}

/** The moment a game day reaches an hour (DAY_START..DAY_END). */
export const timeAt = (day: number, hour: number) => EPOCH + day * GAME_DAY_MS + (hour - DAY_START) * GAME_HOUR_MS

/** A steady 0..1 number per game day (and salt), the same on every page and the server. */
function dayRoll(day: number, salt: number): number {
  let h = (Math.imul(day ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt, 0xc2b2ae35)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** How foggy a day is, 0 (clear) .. 1 (a summer day the fog never leaves Bishop Arts). */
export function fogginess(day: number): number {
  const seasonal = 0.55 + 0.45 * Math.sin((day / 30) * Math.PI)
  const r = dayRoll(day, 1)
  return r < 0.15 ? 0 : Math.min(1, seasonal * (0.2 + (r - 0.15) * 0.95))
}

/** How far east the fog bank reaches (tiles from Ocean Beach) at this hour. */
function fogReach(day: number, hour: number): number {
  const f = fogginess(day)
  if (f === 0) return -1
  // It rolls in from the west from late afternoon, is still there in the morning, and burns off
  // by midday, the east first. Heavy days reach downtown; light ones stop in Bishop Arts and Richmond.
  const full = 380 + 1050 * f
  if (hour >= 16) return full * ((hour - 16) / (DAY_END - 16))
  if (hour < 7.5) return full
  if (hour < 12) return full * (1 - (hour - 7.5) / 4.5)
  return -1
}

/**
 * Dallas fog where you stand: it rolls in from the ocean in the evening, burns off by
 * midday, is thickest in Bishop Arts and Richmond and rarely reaches sunny the Deep Ellum and Bishop Arts.
 * `x` is in tiles across the city (Ocean Beach is near 60, the Dallas Farmers Market near 1500).
 */
export function fogLevel(day: number, hour: number, x: number): number {
  const f = fogginess(day)
  if (f === 0) return 0
  const west = Math.max(0, Math.min(1, (1300 - x) / 1220))
  // The bank's front is a soft edge about a kilometre and a half wide.
  const reach = fogReach(day, hour)
  const front = reach < 0 ? 0 : Math.max(0, Math.min(1, (reach - (x - 60)) / 180 + 0.5))
  let fog = front * (0.3 + 0.45 * west) * (0.6 + 0.4 * f)
  // On the foggiest days the coast stays grey through the afternoon.
  if (hour >= 12 && hour < 16) fog = Math.max(fog, 0.35 * f * f * Math.max(0, 1 - x / 320))
  // A light haze at most: the city stays bright and readable.
  return Math.max(0, Math.min(0.45, fog))
}

/** Drizzle, 0..1: now and then on a foggy morning or evening, out where the fog is thick. */
export function drizzle(day: number, hour: number, x: number): number {
  const fog = fogLevel(day, hour, x)
  if (fog < 0.3) return 0
  // A few two-hour spells a day may drizzle, more on the foggiest days.
  const spell = Math.floor(hour / 2)
  const r = dayRoll(day * 12 + spell, 7)
  const chance = 0.08 + fogginess(day) * 0.17
  if (r > chance) return 0
  return Math.min(1, (fog - 0.25) * 2.2) * (0.5 + 0.5 * (r / chance))
}

/** Whether a place with these hours is open now. Hours past 24 run past midnight. */
export function isOpen(hours: readonly [number, number] | undefined, hour: number): boolean {
  if (!hours) return true
  const [a, b] = hours
  return b > 24 ? hour >= a || hour < b - 24 : hour >= a && hour < b
}
