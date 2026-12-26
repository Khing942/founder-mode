// Pacing: three founders play from the first screen to a Series A (or an acquisition) through the
// real server, with no model (the rules judge everything) and a virtual clock. Each action is
// charged the real seconds a person would spend on it (reading, typing, riding, walking), the
// world ticks through that time, and the script prints the real minutes to each milestone.
//   bun scripts/pacing.ts [hours=5] [--style careful|hustler|talker]
// Styles: a careful founder (builds, sells in person, does the set pieces, raises in partner
// meetings), a hustler (gigs, capers, hacks and the fence for cash, then the same path), and an
// AI-heavy talker (the uncle, strangers, investors and customers in conversation, the scenes).

const REAL_NOW = Date.now.bind(Date)
let T = REAL_NOW()
Date.now = () => T

import { TILE } from '../src/engine/types'
import { worldTime } from '../src/shared/clock'
import type { ServerMsg } from '../src/shared/protocol'
import type { Company, Player } from '../src/shared/model'
import { isFence } from '../src/shared/play'
import { buildCity, type Building } from '../src/worlds/sf/city'
import { chainFor } from '../src/worlds/sf/chains'
import { getMap } from '../src/worlds/sf/maps'
import { buildingById } from '../src/worlds/sf/regions'
import { firstVenue } from '../src/worlds/sf/story'
import { unitDirectory } from '../src/worlds/sf/units'
import { resolveNpc } from '../server/actions'
import { Store } from '../server/db'
import { depthOf } from '../server/depth'
import { cf } from '../server/fta-core'
import { warmPlaces } from '../server/fta-places'
import { buildingsOf, ctxFor, warmGroups } from '../server/kit'
import { type Session, World } from '../server/world'

delete process.env.FREEBUFF_API_KEY
const HOURS = Number(process.argv.slice(2).find((a) => /^\d+(\.\d+)?$/.test(a)) ?? 5)
const VERBOSE = process.argv.includes('--verbose')
const fails = new Map<string, number>()
const ONLY = process.argv.includes('--style') ? process.argv[process.argv.indexOf('--style') + 1] : null

type Style = 'careful' | 'hustler' | 'talker'
const MILESTONES = ['lease', 'v1', 'customer', 'hire', 'seed', 'seriesA', 'acquired'] as const
type Milestone = (typeof MILESTONES)[number]

interface Bot {
  style: Style
  w: World
  s: Session
  p: Player
  start: number
  hit: Partial<Record<Milestone, number>>
  log: string[]
  inbox: ServerMsg[]
  n: number
  crimeCash: number
  stats: Record<string, number>
  income: Record<string, number>
}

buildCity()
warmPlaces()
warmGroups()

// ---------------------------------------------------------------- the clock and the world

/** Spends real seconds: the world ticks through them (every 5 s, like a page would see). */
function spend(b: Bot, sec: number): void {
  const end = T + sec * 1000
  while (T < end) {
    T = Math.min(end, T + 5000)
    b.w.tick()
  }
  check(b)
}

const minutes = (b: Bot) => (T - b.start) / 60_000
const co = (b: Bot): Company | null => b.w.company(b.p)

function check(b: Bot): void {
  if (!b.p) {
    if (b.s.player) b.p = b.w.players.get(b.s.player)!
    else return
  }
  const c = co(b)
  const mark = (m: Milestone, yes: boolean) => {
    if (yes && b.hit[m] === undefined) {
      b.hit[m] = minutes(b)
      b.log.push(`${minutes(b).toFixed(1)} min: ${m} (cash ${Math.round(c?.cash ?? 0)}, raised ${c?.raised ?? 0}, MRR ${c?.mrr ?? 0})`)
    }
  }
  mark('lease', !!b.p.home)
  if (!c) return
  mark('v1', c.product.version >= 1)
  mark('customer', c.customers + c.paying >= 1)
  mark('hire', c.employees.length >= 1)
  mark('seed', c.raised >= 1_000_000)
  mark('seriesA', c.raised >= 6_000_000)
  mark('acquired', !!depthOf(c).acquirer?.closed)
}

async function act(b: Bot, a: string, args: Record<string, unknown> = {}, sec = 5): Promise<{ ok: boolean; msg?: string; data?: unknown }> {
  const id = b.n++
  await b.w.message(b.s, JSON.stringify({ t: 'act', id, a, p: args }))
  const r = b.inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
  for (const m of b.inbox) if (m.t === 'fta' && (m.m as { k: string }).k === 'money') tally(b, m.m as unknown as { delta: number; reason: string })
  b.inbox.length = 0
  b.stats[a] = (b.stats[a] ?? 0) + 1
  if (r && !r.ok && VERBOSE) {
    const k = `${a}: ${r.msg}`
    fails.set(k, (fails.get(k) ?? 0) + 1)
  }
  spend(b, sec)
  return r ? { ok: r.ok, msg: r.msg, data: r.data } : { ok: false, msg: 'no answer' }
}

/** Where the money came from, by kind. */
function kindOf(reason: string): string {
  if (/invested|Y Combinator|wired/i.test(reason)) return 'raised'
  if (/^Revenue today|^Burn today/.test(reason)) return 'revenue-burn'
  if (/^Legal fees|^Lost |^Damages to/.test(reason)) return 'suits lost'
  if (/^Dash|^Move |^Flyer|focus group|streak/i.test(reason)) return 'gigs'
  if (/^Sold |^Fenced|kiosk|Cash from|The safe|Wi-Fi|staging|ATM/i.test(reason)) return 'crime'
  if (/^Challenge/.test(reason)) return 'challenges'
  if (/^Won |^Damages from/.test(reason)) return 'suits won'
  if (/chipped in/.test(reason)) return 'gifts'
  return reason.split(/[:(]/)[0]!.trim().slice(0, 24)
}

function tally(b: Bot, m: { delta: number; reason: string }): void {
  const k = kindOf(m.reason)
  if (!(m.delta > 0)) {
    if (k === 'suits lost') b.income[k] = (b.income[k] ?? 0) + m.delta
    return
  }
  b.income[k] = (b.income[k] ?? 0) + m.delta
}

async function pos(b: Bot, map: string, x: number, y: number): Promise<void> {
  await b.w.message(b.s, JSON.stringify({ t: 'pos', map, x, y, dir: 0, pose: 'walk', ride: null, moving: false }))
  b.inbox.length = 0
}

/** Where the founder stands (outdoor tiles), or null indoors elsewhere. */
function here(b: Bot): { x: number; y: number } | null {
  if (b.s.map === 'sf') return { x: b.s.x / TILE, y: b.s.y / TILE }
  const bb = buildingById(b.s.map.split(':')[1] ?? '')
  return bb?.door ? { x: bb.door.x, y: bb.door.y } : null
}

/** Rides a Waymo to a building and walks in (floor 0 unless told). */
async function goInto(b: Bot, building: Building, floor = 0): Promise<boolean> {
  if (b.s.map.startsWith(`b:${building.id}:`)) {
    if (floor !== Number(b.s.map.split(':')[2])) await pos(b, `b:${building.id}:${floor}`, 5 * TILE, 5 * TILE)
    return true
  }
  const h = here(b)
  const d = h && building.door ? Math.hypot(h.x - building.door.x, h.y - building.door.y) : 9999
  if (d > 60) {
    const r = await act(b, 'teleport', { to: 'building', id: building.id }, 14)
    if (!r.ok) {
      b.log.push(`waymo failed: ${r.msg}`)
      return false
    }
  } else spend(b, d / 6)
  await pos(b, `b:${building.id}:${floor}`, 5 * TILE, 5 * TILE)
  spend(b, 4 + (floor ? 6 : 0))
  return true
}

/** Walks (or scoots) to an outdoor tile. */
async function walkTo(b: Bot, x: number, y: number): Promise<void> {
  const h = here(b) ?? { x, y }
  const d = Math.hypot(h.x - x, h.y - y)
  if (d > 220) await act(b, 'teleport', { to: 'place', x, y, label: 'there' }, 14)
  else spend(b, d / 8)
  await pos(b, 'sf', x * TILE + 16, y * TILE + 16)
}

/** People in the room in these roles, as their keys. */
function peopleHere(b: Bot, roles?: string[]): string[] {
  const m = getMap(b.s.map, ctxFor(b.w, worldTime(T).day))
  const out: string[] = []
  for (const n of m?.npcs ?? []) {
    const prof = resolveNpc(b.w, b.s, b.p, n.key)
    if (!prof) continue
    if (roles && !roles.includes(prof.role)) continue
    out.push(n.key)
  }
  return out
}

const nearestOf = (b: Bot, group: string) => buildingsOf(group, here(b))[0]

// ---------------------------------------------------------------- out of hospital, so a founder can keep going

async function keepUp(b: Bot): Promise<void> {
  if (b.p.hospital) {
    await act(b, 'skip', { activity: 'hospital', hours: 24 }, 6)
    await act(b, 'hospital_leave', {}, 3)
  }
}

// ---------------------------------------------------------------- the beats every style does

async function start(b: Bot, idea: string): Promise<void> {
  await b.w.message(b.s, JSON.stringify({ t: 'hello', key: `${b.style}`.padEnd(40, 'x') }))
  await b.w.message(b.s, JSON.stringify({ t: 'create', name: b.style === 'careful' ? 'Cara' : b.style === 'hustler' ? 'Hugo' : 'Tali', look: {} }))
  b.inbox.length = 0
  b.p = b.w.players.get(b.s.player!)!
  spend(b, 20) // pick a look
  await act(b, 'idea', { text: idea }, 45)
  if (b.style === 'talker') {
    for (const text of [
      'Uncle Ray, it is software for logistics dispatchers at the Port of San Francisco: one board for every truck and crane.',
      'Dispatchers lose two hours a day to phone calls. We cut that to ten minutes; three dispatchers already asked for it.',
      'I need $50K to build v1 in six weeks and sign the first paying customer. You get 5% and a monthly update.',
    ]) {
      const r = await act(b, 'uncle', { text }, 35)
      if (!r.ok || (r.data as { done?: boolean })?.done) break
    }
    await act(b, 'uncle', { done: true }, 10)
  } else await act(b, 'uncle', { skip: true }, 5)
  await act(b, 'land', {}, 15)
}

async function lease(b: Bot): Promise<void> {
  if (b.p.home) return
  const homes = [...unitDirectory().values()].filter((u) => u.kind === 'home' && !u.npc && !b.w.units.get(u.id)?.tenant && u.rent <= 2500)
  for (const u of homes.slice(0, 6)) {
    spend(b, 25) // browse Zillow
    const opened = await act(b, 'rent', { unit: u.id }, 20)
    if (!opened.ok) continue
    const r = await act(b, 'neg_accept', { id: (opened.data as { id: string }).id }, 10)
    if (r.ok) return
  }
}

async function buildV1(b: Bot): Promise<void> {
  const c = co(b)!
  if (c.product.version >= 1) return
  await act(b, 'cc_prompt', { text: 'Build the core flow: sign up, the dispatch board, and a daily summary email.' }, 40)
  for (let i = 0; i < 12 && co(b)!.product.version < 1; i++) {
    await keepUp(b)
    const r = await act(b, 'cc_skip', {}, 8)
    if (!r.ok && /Nothing is building/.test(r.msg ?? '')) await act(b, 'cc_prompt', { text: 'Add the dispatcher dashboard with live truck positions.' }, 30)
  }
}

const PITCH = (c: Company) => `It's live: ${c.name} saves you two hours a day. Would you try it as a paying customer at $${c.thesis.price} a month?`

/** Talks to people at the company's venue until enough of them buy. */
async function sell(b: Bot, want: number, maxTalks = 30): Promise<void> {
  const c = co(b)!
  const v = firstVenue(c)
  for (let tries = 0; tries < 3 && c.customers + c.paying < want; tries++) {
    const target = buildingsOf(v.group, here(b))[tries]
    if (!target || !(await goInto(b, target))) continue
    for (const key of peopleHere(b).slice(0, maxTalks)) {
      if (c.customers + c.paying >= want) break
      await act(b, 'talk', { npc: key, open: true, place: target.name }, 6)
      for (let turn = 0; turn < 2; turn++) {
        const r = await act(b, 'talk', { npc: key, text: PITCH(c), place: target.name }, 22)
        const deal = (r.data as { deal?: { id: string; kind: string } } | undefined)?.deal
        if (deal?.kind === 'buy') {
          await act(b, 'offer', { id: deal.id, answer: 'accept' }, 6)
          break
        }
      }
      await keepUp(b)
    }
  }
}

async function hire(b: Bot, want: number): Promise<void> {
  const c = co(b)!
  for (let tries = 0; tries < 3 && c.employees.length < want; tries++) {
    const place = buildingsOf('coworking', here(b)).filter((x) => x.kind === 'coworking')[tries]
    if (!place || !(await goInto(b, place))) continue
    const people = peopleHere(b, ['engineer', 'founder', 'designer', 'marketer'])
    if (VERBOSE) b.log.push(`${minutes(b).toFixed(1)} min: hiring at ${place.name}: ${people.length} people, map ${b.s.map}`)
    for (const key of people) {
      if (c.employees.length >= want) break
      await act(b, 'talk', { npc: key, open: true }, 5)
      const r = await act(b, 'hire_now', { npc: key, salary: c.raised > 0 ? 240_000 : 150_000, equity: 1 }, 18)
      const ask = /about \$(\d+)K/.exec(r.msg ?? '')
      if (!r.ok && ask && c.cash > Number(ask[1]) * 1000) await act(b, 'hire_now', { npc: key, salary: Number(ask[1]) * 1000 + 5000, equity: 1 }, 12)
    }
  }
}

/** The archetype's chain, scene by scene, with answers aimed at each rubric. */
async function chain(b: Bot): Promise<void> {
  const c = co(b)!
  const ch = chainFor(c.archetype)
  for (let guard = 0; guard < 8 && depthOf(c).step < ch.scenes.length; guard++) {
    const sc = ch.scenes[depthOf(c).step]!
    if ((depthOf(c).retry[sc.id] ?? 0) > T) return
    if (sc.place) {
      const bb = sc.place.building && buildingById(sc.place.building) ? buildingById(sc.place.building)! : nearestOf(b, sc.place.group ?? 'office')
      if (!bb || !(await goInto(b, bb, sc.place.floor ?? 0))) return
    }
    const opened = await act(b, 'scene_open', { id: sc.id }, 6)
    if (!opened.ok) return
    if (sc.choices) {
      await act(b, 'scene_choose', { i: 0 }, 12)
      continue
    }
    const words = sc.rubric.replace(/\.$/, '').split(/,| and /).map((x) => x.trim()).filter(Boolean)
    for (let t = 0; t < sc.turns; t++)
      await act(b, 'scene_say', { text: `Specifically: ${words.join(', ')}. We have ${c.customers + c.paying} paying customers and $${c.mrr} MRR, and here is exactly how we deliver it, with numbers, a timeline and a named owner for each part.` }, 35)
  }
}

/** Partner meetings: book three, pitch each in its office, sign the term sheets. */
async function raise(b: Bot): Promise<void> {
  const c = co(b)!
  const d = depthOf(c)
  if (!d.meetings.some((m) => !m.done && T < m.until)) {
    const r = await act(b, 'book_partners', {}, 12)
    if (!r.ok) return
  }
  for (const m of depthOf(c).meetings.filter((x) => !x.done && T < x.until)) {
    if (m.at > T) spend(b, (m.at - T) / 1000)
    const bb = buildingById(m.building)
    if (!bb || !(await goInto(b, bb))) continue
    const opened = await act(b, 'scene_open', { id: 'partner', meeting: m.key }, 6)
    if (!opened.ok) continue
    for (const text of [
      `Honest numbers: ${c.customers + c.paying} paying customers, $${c.mrr} MRR, growing every week because each customer refers the next.`,
      `Burn is about $${Math.round(c.employees.length * 11_000 + 2_000)} a month. The money from this round buys eighteen months: engineers and a seller, with a clear use of every dollar.`,
      'Why now: the incumbents are spreadsheets and phone calls, and our numbers already beat them; competition is one legacy vendor.',
    ])
      await act(b, 'scene_say', { text }, 35)
    for (const o of [...b.p.offers].filter((x) => x.kind === 'invest')) await act(b, 'offer', { id: o.id, answer: 'accept' }, 15)
  }
}

/** Talks to investors in VC offices (the talker's way in). */
async function pitchInvestors(b: Bot, rounds = 2): Promise<void> {
  const c = co(b)!
  for (let tries = 0; tries < rounds; tries++) {
    const vc = buildingsOf('vc_firm', here(b))[tries]
    if (!vc || !(await goInto(b, vc))) continue
    for (const key of peopleHere(b, ['investor']).slice(0, 4)) {
      await act(b, 'talk', { npc: key, open: true }, 6)
      for (const text of [`We're building ${c.name}: ${c.customers + c.paying} paying customers and $${c.mrr} MRR so far.`, `Here are the numbers: $${c.mrr} MRR, growing. Would you invest in our round?`, 'We have a demo live and paying customers. Would you invest?']) {
        const r = await act(b, 'talk', { npc: key, text }, 25)
        const deal = (r.data as { deal?: { id: string; kind: string } } | undefined)?.deal
        if (deal?.kind === 'invest') {
          await act(b, 'offer', { id: deal.id, answer: 'accept' }, 10)
          break
        }
      }
    }
  }
}

async function office(b: Bot): Promise<void> {
  const c = co(b)!
  if (c.office || c.cash < 20_000) return
  const units = [...unitDirectory().values()].filter((u) => u.kind === 'office' && !u.npc && !b.w.units.get(u.id)?.tenant && u.rent <= Math.max(3000, c.cash / 12))
  for (const u of units.slice(0, 4)) {
    const opened = await act(b, 'rent', { unit: u.id }, 25)
    if (!opened.ok) continue
    if ((await act(b, 'neg_accept', { id: (opened.data as { id: string }).id }, 10)).ok) return
  }
}

/** Spare cash into a campaign that fits the buyer: users for consumer products, leads for business. */
async function campaign(b: Bot): Promise<void> {
  const c = co(b)!
  if (!c.product.launched || c.cash < 40_000 || c.marketing.until >= worldTime(T).day) return
  const consumer = c.thesis.customer === 'consumer' || c.thesis.customer === 'developer'
  const budget = Math.min(consumer ? 50_000 : 80_000, Math.round(c.cash * 0.25))
  await act(b, 'mkt_run', { channel: consumer ? 'x_ads' : 'linkedin_ads', budget, text: `${c.name}: ${c.oneLiner}. Try it free this week.` }, 40)
}

/** The rivals: match a poaching offer, take a partnership, argue a suit on its hearing day. */
async function rivals(b: Bot): Promise<void> {
  const c = co(b)!
  for (const e of c.employees) {
    const rec = cf(b.w, c).agents[e.key]
    if (rec?.offer && rec.offer.until > T && c.cash > rec.offer.salary) await act(b, 'match_offer', { employee: e.key }, 15)
  }
  for (const o of b.p.offers.filter((x) => x.kind === 'partner')) await act(b, 'offer', { id: o.id, answer: 'accept' }, 15)
  const day = worldTime(T).day
  const due = c.lawsuits.find((l) => l.status === 'filed' && l.hearing <= day)
  if (due) {
    const hall = buildingById('hall_of_justice')
    if (hall && (await goInto(b, hall))) await act(b, 'court', { text: 'We built it ourselves: the commits are dated, our designs predate theirs, and their claim is a competitor trying to win in court.' }, 60)
  }
}

async function acquisition(b: Bot): Promise<void> {
  const offer = b.p.offers.find((o) => o.kind === 'acquire')
  if (offer) await act(b, 'offer', { id: offer.id, answer: 'accept' }, 20)
}

// ---------------------------------------------------------------- the hustle

/** Out on the street in the city (a Waymo in from SFO first). */
async function outside(b: Bot): Promise<void> {
  if (b.s.map === 'sf') return
  let h = here(b)
  if (!h) {
    const cafe = buildingById('ferry_building')!
    await act(b, 'teleport', { to: 'building', id: cafe.id }, 14)
    h = here(b)
  }
  if (h && b.s.map !== 'sf') await pos(b, 'sf', h.x * TILE + 16, (h.y + 2) * TILE + 16)
}

async function gig(b: Bot): Promise<void> {
  await outside(b)
  const list = await act(b, 'gigs', {}, 6)
  const offers = (list.data as { offers?: { id: string; kind: string; stops: { x: number; y: number; map: string; building?: string }[] }[] })?.offers ?? []
  const o = offers.find((x) => x.kind === 'dash') ?? offers.find((x) => x.kind !== 'focus')
  if (!o) return
  if (!(await act(b, 'gig_start', { id: o.id }, 4)).ok) return
  for (const st of o.stops) {
    await walkTo(b, st.x, st.y)
    await act(b, 'gig_step', {}, 3)
  }
}

async function heist(b: Bot): Promise<void> {
  const hour = worldTime(T).hour
  if (hour < 18 || hour > 22) return
  const list = await act(b, 'heists', {}, 6)
  const data = list.data as { targets?: { id: string; x: number; y: number }[]; done?: boolean } | undefined
  if (!data?.targets?.length || data.done) return
  const t = data.targets[0]!
  await outside(b)
  if (!(await act(b, 'heist_start', { building: t.id }, 6)).ok) return
  await walkTo(b, t.x, t.y + 6)
  await act(b, 'heist_case', {}, 15)
  spend(b, 40) // the badge puzzle
  await act(b, 'heist_badge', { method: 'hack', puzzle: 1 }, 5)
  while (worldTime(T).hour < 20) spend(b, 15)
  const h = (b.w.ext('play', b.p.id) as { heist?: { reader: { x: number; y: number } } } | undefined)?.heist
  const reader = h?.reader ?? { x: t.x, y: t.y }
  await walkTo(b, reader.x, reader.y)
  await act(b, 'heist_enter', {}, 5)
  await pos(b, `b:${t.id}:0`, 5 * TILE, 5 * TILE)
  await act(b, 'heist_grab', {}, 25)
  await pos(b, 'sf', reader.x * TILE + 16, reader.y * TILE + 16)
  await act(b, 'heist_out', {}, 10)
}

async function hack(b: Bot): Promise<void> {
  for (const target of ['competitor_db', 'atm_kiosk', 'parking_kiosk', 'office_wifi']) {
    spend(b, 30) // the terminal puzzle
    await act(b, 'hack', { target, approach: 'A patient, quiet approach through their forgotten staging credentials, at 3am.', puzzle: 1 }, 10)
  }
}

/** Sells the take: the phone broker first, then a pawn shop for goods. */
async function sellLoot(b: Bot): Promise<void> {
  const loot = (await act(b, 'fta_state', {}, 2)).data as { crime?: { loot?: { id: string; kind: string }[] } } | undefined
  for (const l of loot?.crime?.loot ?? []) {
    const r = await act(b, 'loot_sell', { id: l.id }, 5)
    if (!r.ok && l.kind !== 'data') {
      const shop = [...buildCity().buildings].find((x) => isFence(x) && !!x.door)
      if (shop && (await goInto(b, shop))) await act(b, 'fence', {}, 15)
      break
    }
  }
}

async function crimeEvade(b: Bot): Promise<void> {
  const st = (await act(b, 'fta_state', {}, 1)).data as { crime?: { pursuit?: unknown; jail?: unknown; case?: { status?: string } } } | undefined
  if (st?.crime?.pursuit) await act(b, 'evade', {}, 30)
  if (st?.crime?.jail) {
    const r = await act(b, 'post_bail', {}, 10)
    if (!r.ok) await act(b, 'jail_wait', {}, 10)
  }
  if (st?.crime?.case?.status === 'hearing') {
    await act(b, 'court_start', {}, 10)
    for (let i = 0; i < 3; i++) await act(b, 'court_defend', { text: 'I was at home all evening building my company, Your Honor; the logs show it and the officers saw someone else.' }, 30)
  }
}

// ---------------------------------------------------------------- the styles

const IDEAS: Record<Style, string> = {
  careful: 'Software for logistics dispatchers at the Port of San Francisco: one live board for every truck and crane.',
  hustler: 'A marketplace that matches SoMa restaurants with gig cooks for late-night shifts.',
  talker: 'An AI agent that answers every support ticket for small SaaS companies, trained on their docs.',
}

async function play(style: Style): Promise<Bot> {
  T = REAL_NOW()
  const w = new World(new Store(':memory:'))
  const inbox: ServerMsg[] = []
  const s = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '127.0.0.1' } } as never)
  const b: Bot = { style, w, s, p: null as unknown as Player, start: T, hit: {}, log: [], inbox, n: 1, crimeCash: 0, stats: {}, income: {} }
  await start(b, IDEAS[style])
  b.p = w.players.get(s.player!)!
  const end = b.start + HOURS * 3600_000
  await lease(b)
  await buildV1(b)
  let lap = 0
  while (T < end && b.hit.seriesA === undefined && b.hit.acquired === undefined) {
    lap++
    const c = co(b)
    if (!c || c.stage === 'dead') {
      b.log.push(`${minutes(b).toFixed(1)} min: out (${c?.stage ?? 'no company'})`)
      break
    }
    await keepUp(b)
    if (style === 'hustler') {
      await crimeEvade(b)
      for (let i = 0; i < 3; i++) await gig(b)
      await heist(b)
      await hack(b)
      await sellLoot(b)
    }
    if (c.product.version < 1) await buildV1(b)
    await sell(b, Math.min(2 + lap, 12), style === 'talker' ? 30 : 12)
    // A team the bank can carry for a year: about $20K a month each.
    const team = Math.min(12, Math.floor(c.cash / 240_000))
    if (c.employees.length < team) await hire(b, Math.min(team, c.employees.length + 2))
    if (style !== 'hustler' || lap > 2) await chain(b)
    if (style === 'talker') await pitchInvestors(b)
    if (c.product.version >= 1 && c.customers + c.paying >= 1) await raise(b)
    await office(b)
    await rivals(b)
    await campaign(b)
    await acquisition(b)
    if (c.product.version >= 1) await act(b, 'cc_prompt', { text: `Ship the next feature for ${c.name}: reports and alerts.` }, 25)
    await act(b, 'cc_skip', {}, 6)
    if (lap > 400) break
  }
  return b
}

const RUNS = Number(process.argv.includes('--runs') ? process.argv[process.argv.indexOf('--runs') + 1] : 3)
const styles: Style[] = ONLY ? [ONLY as Style] : ['careful', 'hustler', 'talker']
const results = new Map<Style, Bot[]>()
for (const st of styles)
  for (let i = 0; i < RUNS; i++) {
    const t0 = REAL_NOW()
    const b = await play(st)
    results.set(st, [...(results.get(st) ?? []), b])
    if (VERBOSE || RUNS === 1) {
      console.log(`\n${st} #${i + 1}: ${(REAL_NOW() - t0) / 1000}s to simulate ${minutes(b).toFixed(0)} min`)
      for (const l of b.log) console.log(`  ${l}`)
    }
    const played = Math.max(1, minutes(b))
    console.log(`${st} #${i + 1} income per real hour: ${Object.entries(b.income).sort((a, z) => z[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} $${Math.round((v / played) * 60).toLocaleString('en-US')}`).join(', ')}`)
    if (VERBOSE) console.log(`  actions: ${Object.entries(b.stats).sort((a, z) => z[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`)
  }
/** The median of the runs that reached it; a dash if fewer than half did. */
const median = (bots: Bot[], m: Milestone) => {
  const v = bots.map((b) => b.hit[m]).filter((x): x is number => x !== undefined).sort((a, z) => a - z)
  return v.length * 2 < bots.length ? undefined : v[Math.floor((v.length - 1) / 2)]
}
const cell = (v: number | undefined) => (v === undefined ? '   —' : `${v.toFixed(0)}`.padStart(4))
console.log(`\nReal minutes to each milestone, median of ${RUNS} runs (no model; rules judge; virtual clock, ${HOURS}h cap):`)
console.log(`| style    | ${MILESTONES.join(' | ')} |`)
for (const [st, bots] of results) console.log(`| ${st.padEnd(8)} | ${MILESTONES.map((m) => cell(median(bots, m))).join(' | ')} |`)
if (VERBOSE) console.log([...fails].sort((a, z) => z[1] - a[1]).slice(0, 30).map(([k, n]) => `${n}× ${k}`).join('\n'))
