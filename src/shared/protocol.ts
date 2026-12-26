// Messages between the page and the server, as JSON over one WebSocket (/ws).

/** How often the server sends peer batches, and how often it accepts a page's `pos`. */
export const PEER_HZ = 12
export const POS_HZ = 15
/** Peers within this many tiles of you outdoors (everyone on the same indoor map). */
export const PEER_RADIUS_TILES = 80
import type { Look } from '../engine/art/people'
import type { UnitState } from '../worlds/sf/maps'
import type { Company, Hud, LeaderRow, NewsItem, Player } from './model'
import type { GameSave } from './save'

export interface CharSummary {
  id: string
  name: string
  look: Look
  company: string | null
  lastSeen: number
}

/**
 * A peer's state: id, x, y (px), dir (0-3), pose, ride (a vehicle id or null), moving, vx, vy
 * (px a second, from their last two reports), age (ms between their last report and the batch's
 * `at`). A page buffers about 100 ms and interpolates between samples at `at - age`.
 */
export type PeerPos = [string, number, number, number, string, string | null, boolean, number, number, number]

export type ClientMsg =
  | { t: 'hello'; key: string }
  | { t: 'create'; name: string; look: Look }
  | { t: 'select'; id: string }
  | { t: 'delete'; id: string }
  /** Restore a browser save before a character is selected (a new browser, or a lost server database). */
  | { t: 'save_restore'; save: GameSave }
  | { t: 'leave' }
  | { t: 'pos'; map: string; x: number; y: number; dir: number; pose: string; ride: string | null; moving: boolean }
  | { t: 'chat'; ch: 'local' | 'global' | 'team'; text: string }
  | { t: 'act'; id: number; a: string; p: Record<string, unknown> }

export type ServerMsg =
  /** `version`: the server's build and world version; a page that saw another one this tab reloads once. */
  | { t: 'hello'; chars: CharSummary[]; now: number; ai: boolean; online: number; version: string }
  | { t: 'joined'; me: Player; company: Company | null; now: number; board: LeaderRow[]; news: NewsItem[]; chatter: string[]; hud: Hud; notice?: string; version: string }
  /** Lines strangers say out loud, written by the model from what is happening in the world. */
  | { t: 'chatter'; lines: string[] }
  | { t: 'me'; me: Player; hud: Hud }
  | { t: 'co'; company: Company | null }
  /**
   * Peers near you, sent at a steady rate (PEER_HZ): only peers whose state changed since your
   * last batch (`up`) and those who left your range or map (`gone`). `reset` means drop every
   * peer you know first (you changed maps). `seq` counts batches per connection. A peer in `up`
   * you have no `peer` card for yet gets one just before.
   */
  | { t: 'pv'; map: string; seq: number; at: number; reset: boolean; up: PeerPos[]; gone: string[] }
  /** Every peer near you, rebuilt by the page's net.ts from `pv` batches (never on the wire). */
  | { t: 'peers'; map: string; list: PeerPos[] }
  | { t: 'peer'; id: string; name: string; look: Look; company: string | null }
  | { t: 'chat'; from: string; name: string; ch: string; text: string; at: number }
  | { t: 'res'; id: number; ok: boolean; msg?: string; data?: unknown }
  | { t: 'toast'; text: string; kind?: 'good' | 'bad' | 'info' }
  | { t: 'news'; item: NewsItem }
  | { t: 'board'; rows: LeaderRow[] }
  | { t: 'unit'; unit: UnitState }
  | { t: 'warp'; map: string; x: number; y: number; why: string }
  | { t: 'time'; now: number; online: number }
  | { t: 'err'; msg: string }
  /** Time skipped in one go (a shift, a hospital stay, a build): the page plays a short animation. */
  | { t: 'skip'; activity: string; hours: number; lines: string[] }
  /** A quick reward to celebrate: a goal or a challenge done. */
  | { t: 'reward'; title: string; lines: string[] }
  /** A server module's own message (agents, crime...), by module name. */
  | { t: 'ext'; ns: string; data: unknown }
  | { t: 'fta'; m: import('./fta').FtaPush } // fta: FTA's social, agent and crime pushes
