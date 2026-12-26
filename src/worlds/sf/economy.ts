// The economy's dials, in one place: how fast money, raises and progress come, and the caps that
// stop any one source being farmed. A game day is six real minutes, so "a day" below is that.
// Tuned with scripts/pacing.ts (three styles of founder, landing to a Series A): about ten
// minutes to v1, under an hour to a seed and a few hours to a Series A for a good player; crime
// pays, but less than building once a company has customers, and it costs heat, fines and jail.

export const ECON = {
  /** Hours of working a job, building or waiting on a build a founder may fast-forward per day (a hospital stay and jail are free). */
  ffHoursPerDay: 16,

  gigs: {
    dayCap: 16,
    /** Strangers who ask for a hand, per day. */
    npcPerDay: 6,
    /** The most a streak adds (half again). */
    streakMax: 0.5,
  },

  crime: {
    /** Cash from tills and safes in break-ins, per day. */
    breakinCashDayCap: 2_500,
    /** Things taken in break-ins, per day. */
    lootDayCap: 10,
    /** What a pawn shop pays for goods (share of value) and the most it pays out a day. */
    fenceRate: 0.6,
    fenceDayCap: 6_000,
    /** What the phone's data broker pays out a day (stolen data only; goods go to a pawn shop). */
    brokerDayCap: 5_000,
    /** Cash from hacked kiosks, per day, and the game hours a target is watched after a try. */
    hackCashDayCap: 2_500,
    hackCooldownHours: 4,
    /** A heist's prize, at most. */
    heistPrizeCap: 8_000,
    /** Things pocketed off shop shelves, and phones, laptops and bags snatched, per day. */
    shopliftDayCap: 12,
    snatchDayCap: 15,
    /** Stolen cars the Dallas Farmers Market's chop shop takes per day. */
    carDayCap: 3,
  },

  lawsuits: {
    /** Filing a suit, for anyone: a player, or an AI rival suing a player. */
    fee: 15_000,
    /** Damages sought (and paid if the plaintiff wins): a share of the defendant's cash, capped, taken from them. */
    damagesShare: 0.05,
    damagesCap: 100_000,
    /** Game days after a suit's hearing before the same plaintiff may sue the same defendant again. */
    cooldownDays: 14,
  },

  talk: {
    /** What strangers hand over in total per day (a person gives at most once). */
    giftDayCap: 1_000,
  },

  raise: {
    /**
     * How much investors put in, from traction: the company may raise up to ARR × `multiple` +
     * `floor` in all; each term sheet takes `perSheet` of what's left of that, between
     * `minCheck` and `maxCheck` (below `minCheck`, the partner passes until revenue grows).
     */
    multiple: 6,
    floor: 500_000,
    perSheet: 0.4,
    minCheck: 50_000,
    maxCheck: 10_000_000,
    /** Game hours after booking partner meetings before booking again. */
    bookCooldownHours: 24,
    /** The most a new investor may value the company at, over what its stage and revenue justify (no ratchet). */
    maxPremium: 1.3,
  },

  marketing: {
    /** A campaign's reach becomes this many users (consumer) or leads (business) per point of effect, leads capped per campaign. */
    usersPerEffect: 60,
    leadsPerEffect: 0.25,
    leadCap: 4,
  },

  acquire: {
    /** A buyer calls once the company is worth this much, with at least this much annual revenue. */
    at: 100_000_000,
    minArr: 1_000_000,
    /** Their first offer, over the valuation. */
    premium: 1.15,
  },
} as const

/** What a suit seeks from a defendant with this much cash (economy.ts, whichever side sues). */
export const suitDamages = (defendantCash: number) => Math.round(Math.min(ECON.lawsuits.damagesCap, Math.max(0, defendantCash) * ECON.lawsuits.damagesShare))

/** Game days until a plaintiff may sue this defendant again, from the hearings of their suits so far (0: now). */
export function suitCooldown(hearings: number[], day: number): number {
  const last = hearings.length ? Math.max(...hearings) : -Infinity
  return Math.max(0, last + ECON.lawsuits.cooldownDays - day)
}

/** What's left to raise from traction: ARR × multiple + floor, less what's raised (and promised). */
export function raiseRoom(c: { mrr: number; raised: number }, pending = 0): number {
  const r = ECON.raise
  return Math.max(0, c.mrr * 12 * r.multiple + r.floor - c.raised - pending)
}

/** What a term sheet is for, from the company's revenue and what it has raised; 0 when the partner passes. */
export function sheetAmount(c: { mrr: number; raised: number }, cap = Infinity): number {
  const r = ECON.raise
  const room = raiseRoom(c)
  const amount = Math.min(cap, r.maxCheck, room * r.perSheet)
  if (amount < r.minCheck) return 0
  return Math.round(amount / 25_000) * 25_000
}
