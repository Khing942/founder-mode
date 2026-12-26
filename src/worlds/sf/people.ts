// The people on the street and in every room, and how a person's key turns back into who they
// are. Crowds are generated per 16-tile chunk for the player's company (cofounders see the same
// strangers; other companies' founders see their own), change every game day, and lean toward
// the industries the company sells to. Keys are self-describing, so the server can rebuild any
// NPC the page talks to and check what they could really offer.
//
//   c|<company>|<day>|<cx>|<cy>|<i>   a stranger in the street (r<anchor>.<i>: a regular, streetlife.ts)
//   <mapId>#<n>[@<salt>]             someone in a room (staff have no salt: same barista every day)
//   x|<player>|<n>                   someone the player asked the city to find

import { randomLook } from '../../engine/art/people'
import { hash01, hashStr, rng } from '../../engine/math'
import type { NpcSpawn } from '../../engine/types'
import { Cell } from '../../engine/types'
import type { Building, City } from './city'
import { PLACES } from './places'
import { suiteIndustry, type UnitInfo } from './units'
import { DISTRICTS } from './geo'
import { districtById } from './regions'
import { generateNpc, type NpcContext, type NpcProfile } from './npcs'
import { RIVAL_DEFS, rivalIndex } from './rivals'
import { regularsIn } from './streetlife'

export interface Bias {
  /** Company id (or player id with no company): whose crowd this is. */
  owner: string
  industries: readonly string[]
}

const CROWD: Record<string, number> = { downtown: 7, soma: 6, mixed: 5, campus: 4, residential: 2.5, waterfront: 5, industrial: 2, port: 2, park: 2 }

// How busy each kind of neighbourhood's streets are through the day, hour by hour from midnight:
// commutes and the lunch rush downtown, nightlife in the mixed streets, quiet residential nights.
const BUSY: Record<string, readonly number[]> = {
  //            0    1    2    3    4    5    6    7    8    9   10   11   12   13   14   15   16   17   18   19   20   21   22   23
  downtown: [0.2, 0.15, 0.1, 0.1, 0.1, 0.15, 0.3, 0.8, 1.3, 1.1, 0.8, 1.0, 1.6, 1.5, 0.9, 0.8, 0.9, 1.3, 1.1, 0.7, 0.5, 0.4, 0.3, 0.25],
  soma: [0.3, 0.25, 0.15, 0.1, 0.1, 0.1, 0.25, 0.6, 1.1, 1.1, 0.9, 1.1, 1.5, 1.3, 0.9, 0.9, 1.0, 1.2, 1.0, 0.8, 0.6, 0.5, 0.45, 0.35],
  mixed: [0.7, 0.55, 0.35, 0.15, 0.1, 0.1, 0.25, 0.6, 0.9, 0.9, 0.8, 1.0, 1.2, 1.1, 0.9, 0.9, 1.0, 1.2, 1.3, 1.3, 1.2, 1.1, 1.0, 0.85],
  residential: [0.12, 0.08, 0.05, 0.05, 0.05, 0.1, 0.35, 0.9, 1.0, 0.7, 0.6, 0.6, 0.65, 0.6, 0.6, 0.7, 0.85, 1.0, 0.95, 0.7, 0.5, 0.35, 0.22, 0.15],
  campus: [0.15, 0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.5, 1.0, 1.1, 1.1, 1.1, 1.3, 1.2, 1.1, 1.0, 1.0, 0.9, 0.6, 0.4, 0.3, 0.25, 0.2, 0.15],
  waterfront: [0.2, 0.15, 0.1, 0.1, 0.1, 0.15, 0.3, 0.5, 0.7, 0.9, 1.1, 1.3, 1.4, 1.4, 1.4, 1.3, 1.2, 1.1, 1.0, 0.8, 0.6, 0.45, 0.3, 0.25],
  industrial: [0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.7, 1.1, 1.1, 1.0, 1.0, 1.0, 1.1, 1.0, 1.0, 0.9, 0.6, 0.4, 0.25, 0.15, 0.1, 0.1, 0.1, 0.1],
  park: [0.05, 0.03, 0.03, 0.03, 0.05, 0.15, 0.6, 0.8, 0.7, 0.7, 0.9, 1.1, 1.3, 1.4, 1.4, 1.3, 1.2, 1.0, 0.8, 0.5, 0.3, 0.15, 0.1, 0.06],
}
BUSY.port = BUSY.industrial!

/** How busy a neighbourhood's streets are at this hour (about 1 at a normal daytime). */
export function busyness(character: string, hour: number): number {
  const curve = BUSY[character] ?? BUSY.residential!
  const h = ((hour % 24) + 24) % 24
  const a = Math.floor(h)
  return curve[a]! + (curve[(a + 1) % 24]! - curve[a]!) * (h - a)
}

/** A neighbourhood's busiest hour: its crowd is spawned at this, and the page keeps indoors whoever isn't out. */
export function busiest(character: string): number {
  return Math.max(...(BUSY[character] ?? BUSY.residential!))
}

// Where people gather at an hour: cafés in the morning, lunch spots downtown, bars in the evening (the page sends
// some of those out at the hour to stand at those doors: client/streetlife.ts).
const GATHER: { kinds: ReadonlySet<string>; from: number; to: number; n: number; districts?: ReadonlySet<string> }[] = [
  { kinds: new Set(['cafe', 'boba', 'bakery']), from: 7, to: 10.5, n: 3 },
  { kinds: new Set(['restaurant', 'taqueria', 'market', 'food_court']), from: 11.5, to: 14, n: 3, districts: new Set(['downtown', 'soma', 'mixed', 'campus']) },
  { kinds: new Set(['bar', 'night_club']), from: 18, to: 26, n: 4 },
]

/** The gathering at a door of this kind in this kind of neighbourhood at this hour (how many stand there), or null. */
export function gatheringAt(kind: string, character: string, hour: number): { n: number } | null {
  return GATHER.find((x) => x.kinds.has(kind) && hour >= x.from && hour < x.to && (!x.districts || x.districts.has(character))) ?? null
}

const doorsByChunk = new WeakMap<City, Map<string, { kind: string; x: number; y: number }[]>>()

/** Business doors in each 16x16-tile chunk, built once per region. */
export function chunkDoors(city: City, cx: number, cy: number): readonly { kind: string; x: number; y: number }[] {
  let m = doorsByChunk.get(city)
  if (!m) {
    m = new Map()
    for (const b of city.buildings) {
      if (!b.door || b.residential) continue
      const k = `${Math.floor(b.door.x / 16)},${Math.floor(b.door.y / 16)}`
      let list = m.get(k)
      if (!list) m.set(k, (list = []))
      list.push({ kind: b.kind, x: b.door.x, y: b.door.y })
    }
    doorsByChunk.set(city, m)
  }
  return m.get(`${cx},${cy}`) ?? []
}

/**
 * Strangers in one 16x16-tile chunk of the city, and the regulars whose spot is there (streetlife.ts). As many
 * as its kind of neighbourhood has out at its busiest hour: the page keeps indoors whoever isn't out at the hour
 * (busyness) and sends some to the doors where people gather, so the list (and every key in it) is the same
 * all day, on the page and on the server.
 */
export function crowdIn(city: City, bias: Bias, day: number, cx: number, cy: number): NpcSpawn[] {
  const r = rng(hashStr(`c|${bias.owner}|${day}|${cx}|${cy}`))
  const midX = cx * 16 + 8
  const midY = cy * 16 + 8
  const d = city.districtAt(midX, midY)
  const character = d?.character ?? 'residential'
  const n = Math.round((CROWD[character] ?? 2) * busiest(character) * r.range(0.6, 1.3))
  const out: NpcSpawn[] = []
  for (let i = 0; i < n * 3 && out.length < n; i++) {
    const x = cx * 16 + r.int(0, 15)
    const y = cy * 16 + r.int(0, 15)
    if (x < 0 || y < 0 || x >= city.w || y >= city.h) continue
    if (city.cells[y * city.w + x] !== Cell.Open) continue
    const mat = city.ground.tileMat(x, y)
    if (mat === 'road') continue
    const role = crowdRole(r, character, d?.id ?? '')
    const key = `c|${bias.owner}|${day}|${cx}|${cy}|${out.length}`
    const park = mat !== 'walk'
    const activity = park && r.chance(0.3) ? r.pick(['jog', 'dog', 'picnic', 'phone']) : r.chance(0.2) ? 'phone' : undefined
    out.push({ key, x, y, dir: r.pick([0, 1, 2, 3] as const), range: activity === 'jog' ? 10 : 4, role, activity })
  }
  // Some strangers stand in pairs, deep in conversation (a third of them; the rest are going somewhere).
  for (let i = 0; i + 1 < out.length; i += 6) {
    const a = out[i]!
    const b = out[i + 1]!
    if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 20) continue
    if (city.cells[a.y * city.w + a.x + 1] !== Cell.Open) continue
    b.x = a.x + 1
    b.y = a.y
    a.dir = 2
    b.dir = 1
    a.partner = b.key
    b.partner = a.key
    a.activity = b.activity = 'chat'
    a.still = b.still = true
  }
  for (const reg of regularsIn(city, bias.owner, day, cx, cy)) out.push(reg)
  return out
}

function crowdRole(r: ReturnType<typeof rng>, character: string, district: string): string {
  const w: [string, number][] = [
    ['customer', 5],
    ['resident', character === 'residential' ? 6 : 1],
    ['founder', character === 'soma' || district === 'deepellum' || district === 'bishoparts' || district === 'uptown' ? 3 : 0.6],
    ['engineer', character === 'soma' || character === 'campus' ? 3 : 1],
    ['investor', district === 'downtown' || district === 'uptown' || district === 'prestonhollow' || district === 'highlandpark' ? 2.5 : 0.35],
    ['executive', character === 'downtown' ? 2 : 0.3],
    ['worker', character === 'industrial' || character === 'port' ? 5 : 0.3],
    ['worker', character === 'port' ? 3 : 0],
    ['lawyer', district === 'downtown' ? 1.5 : 0.1],
  ]
  return r.weighted(w)
}

/** Where someone the player asked to meet shows up. */
export interface Scouted {
  key: string
  title: string
  industry: string
  map: string
  x: number
  y: number
}

/** People who are only visiting a place: they don't work there. */
const VISITORS = new Set(['customer', 'founder', 'engineer', 'resident', 'student'])

/**
 * Who someone in a room works for and in what industry: the company in an office, the firm at a VC
 * office, the business for its staff; nobody's employer for its customers. The page and the server
 * both use this, so they build the same person.
 */
export function roomEmployer(role: string, b: Building | undefined, unit: UnitInfo | undefined): { employer?: string; employerIndustry?: string } {
  if (!b || VISITORS.has(role) || (role === 'investor' && b.kind !== 'vc_firm')) return {}
  if (unit?.npc && unit.kind === 'office') return { employer: unit.occupant, employerIndustry: suiteIndustry(unit.id) }
  if (b.company) return { employer: b.company.name, employerIndustry: b.company.industry }
  if (b.kind === 'office' || b.kind === 'startup_loft') return {}
  return { employer: b.name, employerIndustry: PLACES.find((p) => p.id === b.kind)?.industry }
}

/** Rebuilds who a key is. `spawn` tells the role for room keys (the page knows it from the map). */
export function npcFromKey(key: string, bias: Bias | null, info: { role: string; district?: string; employer?: string; employerIndustry?: string; scouted?: Scouted }): NpcProfile {
  const d = districtById(info.district)
  const ctx: NpcContext = {
    role: info.role,
    district: d?.id,
    tier: d?.tier,
    industries: d?.industries,
    bias: bias?.industries,
    biasStrength: bias && d?.industries?.some((i) => bias.industries.includes(i)) ? 0.5 : 0.3,
    employer: info.employer,
    employerIndustry: info.employerIndustry,
  }
  const npc = generateNpc(key, ctx)
  if (info.scouted) {
    npc.title = info.scouted.title
    npc.industry = info.scouted.industry
    npc.employer = info.scouted.title.split(' at ')[1] ?? npc.employer
    if (npc.seniority < 3) npc.seniority = 3
    if (npc.buyer) {
      npc.buyer.decider = true
      npc.buyer.budget = Math.max(npc.buyer.budget, 2000)
    }
  }
  return npc
}

/** The district of a crowd key's chunk, in the region the key belongs to. */
export function crowdDistrict(region: City, key: string): string | undefined {
  const [, , , cx, cy] = key.split('|')
  return region.districtAt(Number(cx) * 16 + 8, Number(cy) * 16 + 8)?.id
}

/** Small talk strangers say unprompted when you walk past or bump into them. */
export const AMBIENT = [
  'Are you going to the demo day?',
  'My Waymo just took the long way round Mount Bonnell.',
  'We pivoted to agents.',
  'Is it Karl the Fog or Karl the fog?',
  'I heard someone is raising a fund just for vibes.',
  'Sorry! Was on a call.',
  'Is there a Lime around? Mine died on Market.',
  'Run club at 7, Trinity Greenway, be there.',
  'Have you tried the new cortado place on Valencia?',
  'We’re profitable. Technically.',
  'Did you see the billboard on 101? Unhinged.',
  'Hacker house party later in Lower Red River.',
  'Rent went up again.',
  'I only wear wool sneakers now.',
  'Raising a pre-seed, you know anyone?',
  'Oops, sorry!',
]

export const ambientLine = (key: string, n: number) => AMBIENT[Math.floor(hash01(hashStr(key), n) * AMBIENT.length)]!


// ---------------------------------------------------------------- LinkedIn, X, run clubs, errands
//
//   li|<district>|<n>          someone on LinkedIn who lives and works around a neighbourhood
//   rc|<session>|<n>           a runner at a run club
//   mr|<event>|<stop>|<n>      someone at a Midnight Runners stop
//   xn|<n>                     an account on X
//   ag|<task>|<n>|<role>       someone an employee met on an errand
//   rv|<n>                     a rival startup's founder (rivals.ts)

const LI_PER_DISTRICT = 24

const ROLE_WEIGHTS: Record<string, [string, number][]> = {
  li: [['engineer', 6], ['founder', 3], ['investor', 1.5], ['executive', 2], ['manager', 3], ['marketer', 2], ['recruiter', 1], ['lawyer', 1], ['banker', 1], ['employee', 4], ['student', 1]],
  rc: [['engineer', 4], ['founder', 3], ['investor', 1.5], ['marketer', 1.5], ['manager', 2], ['resident', 2], ['student', 1]],
  mr: [['founder', 4], ['engineer', 4], ['investor', 2], ['marketer', 1.5], ['executive', 1], ['student', 1], ['employee', 2]],
  xn: [['founder', 4], ['investor', 3], ['engineer', 4], ['marketer', 2], ['executive', 1], ['employee', 2]],
}

const roleFor = (kind: string, key: string) => rng(hashStr(`${key}|role`)).weighted(ROLE_WEIGHTS[kind] ?? ROLE_WEIGHTS.li!)

/** Who a social key is, or null if it isn't one. Deterministic: the page builds the same person. */
export function personFromKey(key: string): NpcProfile | null {
  const parts = key.split('|')
  const kind = parts[0]!
  if (kind === 'li') {
    const d = districtById(parts[1])
    if (!d || !/^\d+$/.test(parts[2] ?? '')) return null
    return generateNpc(key, { role: roleFor('li', key), district: d.id, tier: d.tier, industries: d.industries })
  }
  if (kind === 'rv') {
    // A rival startup's founder: a fixed person running a fixed company.
    const i = rivalIndex(key)
    if (i === null) return null
    const def = RIVAL_DEFS[i]!
    const d = districtById(def.hood)
    const npc = generateNpc(key, { role: 'founder', district: d?.id, tier: d?.tier, industries: d?.industries })
    npc.name = def.founder
    npc.title = `Founder & CEO of ${def.company}`
    npc.employer = def.company
    npc.quirk = def.quirk
    npc.hire = null
    npc.greeting = `${def.founder.split(' ')[0]}, ${def.company}. ${def.oneLiner}.`
    return npc
  }
  if (kind === 'rc' || kind === 'mr' || kind === 'xn') {
    if (parts.length < 2) return null
    const npc = generateNpc(key, { role: roleFor(kind, key) })
    if (kind !== 'xn') {
      npc.look.top = rng(hashStr(`${key}|kit`)).pick(['tank', 'tee', 'jersey'] as const)
      npc.look.shoes = 'sneakers'
    }
    return npc
  }
  if (kind === 'ag') {
    const role = (parts[3] ?? 'customer').replace(/[^a-z_]/g, '') || 'customer'
    return generateNpc(key, { role })
  }
  return null
}

let liCache: NpcProfile[] | null = null

/** Everyone on LinkedIn in Dallas: a couple of dozen per neighbourhood. */
export function linkedInPeople(): NpcProfile[] {
  if (liCache) return liCache
  const out: NpcProfile[] = []
  for (const d of DISTRICTS) for (let i = 0; i < LI_PER_DISTRICT; i++) out.push(personFromKey(`li|${d.id}|${i}`)!)
  return (liCache = out)
}

/** The neighbourhood a LinkedIn key belongs to. */
export const liDistrict = (key: string) => districtById(key.split('|')[1])

/** A runner's look in a Midnight Runners or run-club crowd. */
export function runnerLook(seed: string, i: number) {
  const look = randomLook(`${seed}|runner|${i}`, { tech: 0.6, formal: 0 })
  const r = rng(hashStr(`${seed}|kit|${i}`))
  look.top = r.pick(['tank', 'tee', 'jersey'] as const)
  look.bottom = r.pick(['shorts', 'leggings'] as const)
  look.shoes = 'sneakers'
  look.hat = r.chance(0.3) ? 'cap' : 'none'
  if (r.chance(0.4)) look.extras = ['headphones']
  return look
}
