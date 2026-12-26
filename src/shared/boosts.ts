// Productivity boosts: a meal, a coffee, a nap, a workout, an outing and having a home each lift
// what the company earns and how fast its team works, for a few real minutes (a home for as long as
// you rent it). Timed ones live on the player as `ext.boosts`; one per id, so a new meal replaces
// the last but stacks with a coffee. The tycoon multiplies by boostMult().

import type { Player } from './model'

export interface Boost {
  /** 'food', 'coffee', 'rest', 'workout', 'fun', 'home': a new one replaces the one with its id. */
  id: string
  label: string
  /** 1.2 is +20%. */
  mult: number
  /** When it ends, server ms. */
  until: number
}

const MIN = 60_000
/** Having a home: on for as long as you rent one. */
export const HOME_BOOST: Boost = { id: 'home', label: 'Home', mult: 1.1, until: Number.MAX_SAFE_INTEGER }

const stored = (p: Pick<Player, 'ext'>): Boost[] => (Array.isArray(p.ext?.boosts) ? (p.ext.boosts as Boost[]) : [])

/** The boosts running now, the home's included. */
export function liveBoosts(p: Pick<Player, 'ext' | 'home'>, now: number): Boost[] {
  const out = stored(p).filter((b) => b.until > now)
  if (p.home) out.push(HOME_BOOST)
  return out
}

/** What every live boost multiplies revenue and the team's work by together (1 with none). */
export const boostMult = (p: Pick<Player, 'ext' | 'home'>, now: number) => liveBoosts(p, now).reduce((m, b) => m * b.mult, 1)

/** Starts a boost, replacing the one with its id; ones that ran out are dropped. */
export function addBoost(p: Player, b: Boost, now: number): Boost {
  p.ext.boosts = [...stored(p).filter((x) => x.id !== b.id && x.until > now), b]
  return b
}

/**
 * A boost sized by what it cost: +10% for two minutes (a $4 drip coffee) up to +50% for five (a
 * $380 tasting menu), on a log scale.
 */
export function pricedBoost(id: string, label: string, price: number, now: number): Boost {
  const t = Math.max(0, Math.min(1, Math.log(Math.max(4, price) / 4) / Math.log(95)))
  return { id, label, mult: Math.round((1.1 + 0.4 * t) * 20) / 20, until: now + Math.round(2 + 3 * t) * MIN }
}

/** A nap, a bench in the sun, a quiet hour somewhere nice. */
export const restBoost = (now: number): Boost => ({ id: 'rest', label: 'Rested', mult: 1.1, until: now + 3 * MIN })
/** The gym, a climb, a run, a cold plunge. */
export const workoutBoost = (now: number): Boost => ({ id: 'workout', label: 'Workout', mult: 1.15, until: now + 4 * MIN })

/** A meal or a drink: the coffee boost for caffeine, the food one for everything else. */
export const foodBoost = (price: number, coffee: boolean | undefined, now: number) => (coffee ? pricedBoost('coffee', 'Coffee', price, now) : pricedBoost('food', 'Food', price, now))

/** "+20% productivity for 3 min" */
export const boostText = (b: Boost, now: number) => `+${Math.round((b.mult - 1) * 100)}% productivity for ${Math.max(1, Math.round((b.until - now) / MIN))} min`
