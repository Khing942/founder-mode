// Events: three a day around the city, each filling a place with the people you'd want to meet
// there, plus Strava run clubs every morning and Midnight Runners on Friday evenings (a crowd running
// the city with music, stopping at landmarks). The calendar is the same for everyone (seeded by
// the day).

import { hashStr, rng } from '../../engine/math'
import { DAY_END } from '../../shared/clock'
import type { Building, City } from './city'
import { LANDMARK_EVENTS } from './landmark-interiors' // lm:

export interface CityEvent {
  id: string
  name: string
  blurb: string
  /** The building it is in; empty for an outdoor event (see `at`). */
  building: string
  where: string
  start: number
  end: number
  people: [string, number][]
  kind: 'meetup' | 'conference' | 'demo' | 'run'
  /** The app that lists it. */
  app: 'calendar' | 'strava'
  /** Outdoor meeting point, tiles on the 'sf' map. */
  at?: { x: number; y: number }
  /** A run's stops, in order (Midnight Runners). */
  route?: { name: string; x: number; y: number }[]
}

interface Kind {
  name: string
  blurb: string
  kinds: string[]
  /** Building ids or names to look for first. */
  find?: string[]
  start: [number, number]
  len: number
  people: [string, number][]
  kind: CityEvent['kind']
}

const KINDS: Kind[] = [
  { name: 'Founder Mixer', blurb: 'Warm beer, cold pitches, and everyone is "pre-seed".', kinds: ['bar'], start: [18, 20], len: 4, people: [['founder', 6], ['investor', 2], ['engineer', 2]], kind: 'meetup' },
  { name: 'YC Demo Day', blurb: 'Two minutes a company. Investors with checkbooks.', kinds: ['accelerator'], find: ['y_combinator', 'why_combinator'], start: [10, 12], len: 6, people: [['founder', 8], ['investor', 7]], kind: 'demo' },
  { name: 'AI Hackathon', blurb: 'Free pizza, sleeping bags and a lot of agents.', kinds: ['coworking'], start: [9, 11], len: 12, people: [['engineer', 8], ['founder', 4], ['investor', 1]], kind: 'meetup' },
  { name: 'VC Office Hours', blurb: 'Fifteen-minute slots with partners. Bring numbers.', kinds: ['vc_firm'], start: [13, 15], len: 4, people: [['investor', 4], ['founder', 4]], kind: 'meetup' },
  { name: 'Dallas Startup Week', blurb: 'The biggest enterprise conference on earth. Buyers everywhere.', kinds: ['expo'], find: ['moscone'], start: [9, 9], len: 9, people: [['executive', 8], ['manager', 6], ['investor', 2]], kind: 'conference' },
  { name: 'Dallas Tech Week', blurb: 'Startup Battlefield on stage, reporters in the halls.', kinds: ['expo'], find: ['moscone'], start: [10, 10], len: 8, people: [['founder', 6], ['investor', 4], ['executive', 3]], kind: 'conference' },
  { name: 'Climbing Social', blurb: 'Bouldering, then beers. Half the room is engineers.', kinds: ['climbing'], start: [18, 19], len: 4, people: [['engineer', 6], ['founder', 3]], kind: 'meetup' },
  { name: 'Rooftop Party', blurb: 'An open bar at a hotel nobody can afford.', kinds: ['hotel'], start: [17, 19], len: 4, people: [['investor', 3], ['executive', 4], ['founder', 3]], kind: 'meetup' },
  { name: 'Crypto Meetup', blurb: 'Someone will say "it’s still early". Someone will mean it.', kinds: ['bar', 'coworking'], start: [18, 19], len: 3, people: [['founder', 5], ['investor', 3]], kind: 'meetup' },
  { name: 'Pitch Night', blurb: 'Five founders, three judges, one $25K prize.', kinds: ['coworking', 'accelerator'], start: [18, 19], len: 3, people: [['founder', 6], ['investor', 4]], kind: 'demo' },
  { name: 'Hacker House Party', blurb: 'Bring a laptop. Leave with a cofounder.', kinds: ['hacker_house'], start: [18, 19], len: 3, people: [['founder', 5], ['engineer', 5]], kind: 'meetup' },
  { name: 'Sales Leaders Breakfast', blurb: 'VPs of Sales comparing pipeline over eggs.', kinds: ['restaurant', 'hotel'], start: [7, 8], len: 3, people: [['executive', 5], ['manager', 4]], kind: 'meetup' },
  { name: 'Defense Tech Night', blurb: 'Program officers, primes and founders in fleece.', kinds: ['defense', 'bar'], start: [18, 19], len: 3, people: [['official', 3], ['executive', 3], ['founder', 4], ['investor', 2]], kind: 'meetup' },
  { name: 'Civic Tech Night', blurb: 'City staffers explain procurement over pizza.', kinds: ['city_hall', 'coworking'], start: [18, 18], len: 3, people: [['official', 4], ['clerk', 2], ['founder', 4]], kind: 'meetup' },
]

const DISTRICTS = ['Downtown Dallas', 'Deep Ellum', 'Uptown', 'Old East Dallas', 'Oak Lawn', 'Bishop Arts / Oak Cliff', 'Preston Hollow', 'Highland Park', 'Legacy West', 'Lower Greenville', 'Fair Park', 'Trinity Grove']

/** Strava run clubs: a park, a weekday morning start. */
const RUN_CLUBS: { name: string; where: string; x: number; y: number; start: number }[] = [
  { name: 'Klyde Warren Park Run Club', where: 'Klyde Warren Park', x: 104, y: 105, start: 7 },
  { name: 'Trinity Greenway Run Club', where: 'Trinity Greenway', x: 78, y: 146, start: 7 },
  { name: 'Old Red Run Club', where: 'the Old Red Courthouse', x: 112, y: 118, start: 7 },
  { name: 'Trinity Bridge Run Club', where: 'the Trinity River Bridge', x: 72, y: 138, start: 8 },
  { name: 'White Rock Lake Run Club', where: 'White Rock Lake', x: 196, y: 76, start: 8 },
  { name: 'Katy Trail Run Club', where: 'the Katy Trail', x: 76, y: 114, start: 7 },
  { name: 'SMU Campus Run Club', where: 'SMU', x: 98, y: 68, start: 8 },
]

/** Midnight Runners: Friday at 6 PM from Old Red Courthouse, five stops, music the whole way. */
const MIDNIGHT_ROUTE: { name: string; x: number; y: number }[] = [
  { name: 'Old Red Courthouse', x: 112, y: 118 },
  { name: 'Dallas Farmers Market', x: 141, y: 131 },
  { name: 'Dallas City Hall', x: 130, y: 120 },
  { name: 'Klyde Warren Park', x: 104, y: 105 },
  { name: 'Trinity Greenway', x: 78, y: 146 },
]

const tiles = (x: number, y: number) => ({ x: Math.round(x), y: Math.round(y) })

const cacheByDay = new Map<number, CityEvent[]>()

// fta: each kind's candidate buildings, found once per city (a new day used to scan every building, ~11 ms).
const optionsByKind = new WeakMap<City, Map<string, { found?: Building; options: Building[] }>>()
function kindOptions(city: City, k: Kind): { found?: Building; options: Building[] } {
  let byKind = optionsByKind.get(city)
  if (!byKind) optionsByKind.set(city, (byKind = new Map()))
  const hit = byKind.get(k.name)
  if (hit) return hit
  let found: Building | undefined
  for (const id of k.find ?? []) found ??= city.byId.get(id) ?? city.buildings.find((x) => x.name.toLowerCase().includes(id.replace(/_/g, ' ')))
  const near = found ? [] : city.buildings.filter((x) => k.kinds.includes(x.kind) && x.door && DISTRICTS.includes(x.district))
  const options = found ? [] : near.length ? near : city.buildings.filter((x) => k.kinds.includes(x.kind) && x.door)
  const out = { found, options }
  byKind.set(k.name, out)
  return out
}

/** Finds every kind's buildings now (at boot), so no day's calendar scans the city. */
export function warmEvents(city: City): void {
  for (const k of KINDS) kindOptions(city, k)
}

export function eventsOn(city: City, day: number): CityEvent[] {
  const hit = cacheByDay.get(day)
  if (hit) return hit
  const r = rng(hashStr(`events|${day}`))
  const out: CityEvent[] = []
  const used = new Set<string>()
  const weekday = ((day % 7) + 8) % 7
  for (let i = 0; i < 16 && out.length < 3; i++) {
    const k = r.pick(KINDS)
    if (used.has(k.name)) continue
    if (k.name === 'YC Demo Day' && weekday !== 3) continue
    if (k.kind === 'conference' && r.chance(0.6)) continue
    const known = kindOptions(city, k) // fta:
    const b: Building | undefined = known.found ?? (known.options.length ? r.pick(known.options) : undefined)
    if (!b) continue
    used.add(k.name)
    const start = r.int(k.start[0], k.start[1])
    out.push({ id: `${day}-${out.length}`, name: k.name, blurb: k.blurb, building: b.id, where: `${b.name}, ${b.district}`, start, end: Math.min(DAY_END, start + k.len), people: k.people, kind: k.kind, app: 'calendar' })
  }
  if (city.id === 'sf') {
    const club = RUN_CLUBS[((day % RUN_CLUBS.length) + RUN_CLUBS.length) % RUN_CLUBS.length]!
    out.push({ id: `${day}-run`, name: club.name, blurb: '5K easy pace, coffee after. Free on Strava.', building: '', where: club.where, start: club.start, end: club.start + 2, people: [['founder', 4], ['engineer', 4], ['investor', 2], ['resident', 4]], kind: 'run', app: 'strava', at: tiles(club.x, club.y) })
    // The landmarks' own schedule: games, SHACK15's founder night, lunch in Trinity Greenway, YC office hours, weddings at City Hall. // lm:
    for (const f of LANDMARK_EVENTS) {
      const b = city.byId.get(f.building)
      if (b && f.days.includes(weekday)) out.push({ id: `${day}-${f.key}`, name: f.name, blurb: f.blurb, building: b.id, where: `${b.name}, ${b.district}`, start: f.start, end: Math.min(DAY_END, f.end), people: f.people, kind: f.kind, app: 'calendar' })
    }
    if (weekday === 4) {
      const route = MIDNIGHT_ROUTE.map((s) => ({ name: s.name, ...tiles(s.x, s.y) }))
      out.push({ id: `${day}-midnight`, name: 'Midnight Runners', blurb: 'A hundred runners, a speaker on wheels, five stops. Talk at every stop.', building: '', where: 'Old Red Courthouse', start: 18, end: DAY_END, people: [['founder', 10], ['engineer', 10], ['investor', 4], ['resident', 20]], kind: 'run', app: 'strava', at: route[0], route })
    }
  }
  cacheByDay.set(day, out)
  if (cacheByDay.size > 10) cacheByDay.delete(cacheByDay.keys().next().value!)
  return out
}

export const eventAt = (city: City, day: number, building: string) => (building ? eventsOn(city, day).find((e) => e.building === building) : undefined)
