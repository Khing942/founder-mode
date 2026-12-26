// What the page sees of the set pieces (server/depth.ts): the scenes on offer and where, the
// conversation in progress, partner meetings, Demo Day, the road show, an acquisition offer,
// culture events and the office tier.
import type { Look } from '../engine/art/people'
import type { CultureKind, ScenePlace } from '../worlds/sf/chains'

export type SceneKind = 'chain' | 'partner' | 'demo' | 'road' | 'price' | 'acquire'

export interface SceneCard {
  id: string
  kind: SceneKind
  title: string
  how: string
  /** The chain and step ("Win a City Hall contract · 2 of 3"), or what it's part of. */
  label: string
  place: ScenePlace | null
  via: string | null
  person: string
  /** Opens at (ms) for a meeting or Demo Day not yet on; a failed scene's retry time. */
  opensAt: number | null
  meeting?: string
}

export interface PartnerMeeting {
  key: string
  firm: string
  building: string
  name: string
  title: string
  at: number
  until: number
  done: boolean
}

export interface SceneLine {
  who: 'you' | 'them'
  text: string
  model?: string | null
}

export interface Verdict {
  passed: boolean
  score: number
  lines: string[]
  retryAt: number | null
}

export interface LiveView {
  scene: string
  title: string
  person: { name: string; title: string; look: Look }
  lines: SceneLine[]
  turnsLeft: number
  /** Real ms by which to answer (Demo Day's two minutes). */
  deadline: number | null
  choices: string[] | null
  /** A decision (choices), not a conversation. */
  decision: boolean
  result: Verdict | null
  offline: boolean
  /** Answers to tap in a conversation (none for a decision or once it's over). */
  replies?: string[]
}

export interface DepthView {
  chain: { name: string; step: number; total: number }
  next: SceneCard | null
  cards: SceneCard[]
  meetings: PartnerMeeting[]
  demo: { opens: number; closes: number; done: boolean } | null
  road: number
  priced: number | null
  acquirer: { name: string; offer: number; negotiated: boolean; closed: boolean } | null
  culture: Record<CultureKind, { cost: number; readyDay: number }>
  tier: number
  tierName: string
  live: LiveView | null
}
