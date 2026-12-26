// Fast-forwarding one player's own time (a jail stay, a wait for court, a Claude Code build)
// through the server core's personal skip (life.ts): the shared clock doesn't move, the player
// pays for the skipped hours in rent and the company's costs, and the page plays the skip animation.

import type { Player } from '../src/shared/model'
import type { SkipActivity } from '../src/worlds/sf/sim'
import { skip } from './life'
import type { World } from './world'

/** Skipped hours are capped so one tap can't jump a week. */
export const MAX_SKIP_HOURS = 72

export interface SkipCost {
  hours: number
  burn: number
}

export function skipHours(w: World, p: Player, hours: number, activity: SkipActivity, label: string): SkipCost {
  if (hours <= 0) return { hours: 0, burn: 0 }
  const res = skip(w, p, Math.min(MAX_SKIP_HOURS, Math.ceil(hours)), activity, { label })
  return { hours: res.hours, burn: res.burn }
}
