// Negotiations as the page sees them: haggling rent with landlords (Zillow DMs), an office
// suite's lease, a candidate's salary, a customer's contract price, an investor's valuation.
// The page calls `neg_open`, `neg_say`, `neg_accept`, `neg_walk` and `neg_list` as `act` actions
// (server/negotiate.ts) and gets a counterpart's unprompted messages as `{ t: 'ext', ns: 'neg',
// data: NegPush }`. The counterpart's limit and motivation stay on the server.

import type { Look } from '../engine/art/people'

export const NEG_KINDS = ['rent', 'office', 'hire', 'contract', 'invest'] as const
export type NegKind = (typeof NEG_KINDS)[number]

/** open: haggling; agreed: they took your number, sign it with neg_accept; closed: signed; walked: over. */
export type NegStatus = 'open' | 'agreed' | 'closed' | 'walked'

export interface NegLine {
  who: 'me' | 'them'
  text: string
  /** The number stated with this message. */
  offer?: number
  /** Their lines: which model wrote the words (null: the offline rules did). */
  model?: string | null
}

export interface NegView {
  id: string
  kind: NegKind
  /** A unit id (rent, office), a person's key (hire, contract, invest). */
  target: string
  with: { name: string; role: string; look?: Look }
  /** Their opening number. */
  ask: number
  thread: NegLine[]
  status: NegStatus
  /** What the haggle is over, one line ("Unit 402 · studio · The Canyon"). */
  label: string
  /** The reference price: list rent, the candidate's ask, your list price, the fair valuation. */
  list: number
  /** Their latest number, and yours (null before you name one). */
  them: number
  me: number | null
  /** 'pay': you want it lower (rent, office, hire). 'get': you want it higher (contract, invest). */
  side: 'pay' | 'get'
  /** What a number is: a month's rent or contract, a year's salary, a post-money valuation. */
  per: 'month' | 'year' | 'post'
  /** invest: the check at that valuation. hire: the equity they want, in percent. */
  check?: number
  equity?: number
  /** ms: their offer lapses then (an exploding term sheet, a candidate's other offer). */
  expires?: number
  /** Closed: the number it signed at, and how much better than `list` that is for you, in percent. */
  final?: number
  pct?: number
  /** Lines to say back without a number (the page's quick moves carry the numbers). */
  choices?: string[]
}

export type NegPush = { k: 'thread'; thread: NegView }

/** Challenge events (`do` goals) a signed negotiation counts for. */
export const NEG_EVENTS = {
  any: 'negotiate',
  /** Rent or an office 20% or more under list. */
  rent20: 'neg_rent20',
  /** An engineer hired under their ask. */
  hireUnder: 'neg_hire_under',
  /** A customer signed above your list price. */
  closeAbove: 'neg_close_above',
} as const
