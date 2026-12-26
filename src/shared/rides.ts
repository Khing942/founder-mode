// Getting around in the money game: the ride you take matches what you earn, priced by how far it goes.
// A founder making a few dollars a second takes a Waymo; at $25 a second a Waymo Plus (a desk and a quiet
// cabin: you arrive with a productivity boost); at $500 a black car; at $10K a Blade helicopter that's
// there in minutes. Each tier costs more a mile and gets you there faster and more productive. The server
// charges `rideQuote`; the page quotes the same.

export interface RideTier {
  id: string
  name: string
  /** Revenue a second from which this is your ride. */
  from: number
  base: number
  perMile: number
  min: number
  /** Minutes: a flat pickup plus so many a mile (the helicopter flies straight). */
  pickup: number
  perMileMin: number
  /** The boost you arrive with (worked on the way), or none. */
  boost: number
}

export const RIDE_TIERS: readonly RideTier[] = [
  { id: 'waymo', name: 'Waymo', from: 0, base: 6, perMile: 2.2, min: 9, pickup: 3, perMileMin: 3, boost: 0 },
  { id: 'waymo_plus', name: 'Waymo Plus', from: 25, base: 25, perMile: 8, min: 35, pickup: 2, perMileMin: 2.5, boost: 1.1 },
  { id: 'black_car', name: 'Black car', from: 500, base: 150, perMile: 45, min: 200, pickup: 1, perMileMin: 2, boost: 1.2 },
  { id: 'helicopter', name: 'Blade helicopter', from: 10_000, base: 2_500, perMile: 600, min: 3_000, pickup: 2, perMileMin: 0.5, boost: 1.3 },
]

/** The ride that matches revenue of `perSec` a second. */
export function rideTier(perSec: number): RideTier {
  let t = RIDE_TIERS[0]!
  for (const r of RIDE_TIERS) if (perSec >= r.from) t = r
  return t
}

/** What a ride of `tiles` (a tile is 8 m) costs and takes at your revenue. */
export function rideQuote(tiles: number, perSec: number): { fare: number; minutes: number; miles: number; tier: RideTier } {
  const tier = rideTier(perSec)
  const miles = (tiles * 8) / 1609
  return {
    fare: Math.round(Math.max(tier.min, tier.base + tier.perMile * miles) * 100) / 100,
    minutes: Math.max(1, Math.round(tier.pickup + miles * tier.perMileMin)),
    miles: Math.round(miles * 10) / 10,
    tier,
  }
}
