// The street-play overlays' own little store: the minigame on screen, what you're carrying, the
// gig timer, the last find, Midnight Runners, and which employee's Slack to open. The game
// (src/client/interact.ts and friends) writes it; the overlays in this folder, the HUD's
// discovered chip, Slack and Settings read it.
import { useSyncExternalStore } from 'react'
import type { PlayView } from '../../../shared/play'

/** One row at a door (shown in the door's picker): what you can do there. */
export interface DoorRow {
  id: string
  title: string
  /** A few words under the title. */
  sub: string
  /** Why it can't be done, shown as a lock chip ("Security 5", "Need lockpick skill 2"). */
  locked?: string
  /** Time and noise ("5s · quiet", "instant · loud"). */
  chip?: string
  run(): void
}

export type Minigame =
  | { kind: 'lock'; security: number; level: number; done(score: number): void }
  | { kind: 'window'; security: number; done(score: number): void }
  | { kind: 'safe'; rounds: number; done(score: number): void }
  | { kind: 'jimmy'; secs: number; done(score: number): void }

export interface PlayState {
  view: PlayView | null
  game: Minigame | null
  carry: { name: string; kind: string; loot?: string; gig?: boolean } | null
  found: { name: string; line: string; reward: string; found: number; total: number; at: number } | null
  paid: { title: string; lines: string[]; at: number } | null
  /** The employee whose Slack chat to open (set by clicking them in the street). */
  slackWith: string | null
  muted: boolean
  mr: { line: string; joined: boolean; near: boolean; checkins: number; stops: number } | null
  /** A focus group in session: its questions and when it can end. */
  focus: { questions: string[]; until: number } | null
  /** An alarm is going off where you are. */
  alarm: boolean
  /** A heist's con at the bar: whose employee you're chatting up. */
  con: { name: string } | null
}

const MUTE = 'fta.mute'
const readMute = () => {
  try {
    return localStorage.getItem(MUTE) === '1'
  } catch {
    return false
  }
}

let state: PlayState = { view: null, game: null, carry: null, found: null, paid: null, slackWith: null, muted: readMute(), mr: null, focus: null, alarm: false, con: null }
const subs = new Set<() => void>()

export const getPlay = () => state

export function setPlay(patch: Partial<PlayState>): void {
  let changed = false
  for (const k of Object.keys(patch) as (keyof PlayState)[]) if (state[k] !== patch[k]) changed = true
  if (!changed) return
  state = { ...state, ...patch }
  for (const s of subs) s()
}

export function usePlay<T>(pick: (s: PlayState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    () => pick(state),
  )
}

/** Mutes the street music (Midnight Runners) and the break-in sounds; remembered on this device. */
export function setMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE, muted ? '1' : '0')
  } catch {
    /* storage blocked */
  }
  setPlay({ muted })
}

/** True while a play overlay should own the keyboard. */
export const playBusy = () => !!(state.game || state.focus || state.con)
