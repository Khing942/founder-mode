// Quick gigs for fast cash, one to three minutes each, paid the moment they're done: Dash a
// DoorDash order (a real restaurant to a real address, tipped by speed), move a couch for a
// TaskRabbit client, flyer five doors on a block, sit in on a café focus group. Offers come from
// the DoorDash app (`gigs`, new every game hour, near where you are) and from strangers who ask
// for a hand (`gig_start {npc}`). Stops are checked against where the player stands.

import { hashStr, money, rng, type Rng } from '../src/engine/math'
import { GAME_HOUR_MS } from '../src/shared/clock'
import { type Gig, GIG_DAY_CAP, type GigKind, type GigOffer, type GigStop, FOCUS_MS, gigPay, gigPayout, STREAK_GAP_MS, streakBonus } from '../src/shared/play'
import { type Building, buildCity } from '../src/worlds/sf/city'
import { streetExit } from '../src/worlds/sf/maps'
import { ECON } from '../src/worlds/sf/economy'
import { buildingById } from '../src/worlds/sf/regions'
import { DO_EVENTS, noteEvent } from './founding'
import { type ActCtx, type Args, credit, fail, gainXp, ok, registerModule, str, whereIs } from './kit'
import { insideOf, playRow, pruneDays, pushPlay, pushPlayState, savePlay, tilesFrom } from './play-core'

DO_EVENTS.add('gig')

const FOOD = new Set(['restaurant', 'taqueria', 'cafe', 'bakery', 'boba', 'dessert'])
const HOMES = new Set(['house', 'apartments'])
const APARTMENTS = new Set(['apartments'])
/** Anything with a street door on a shopping street: shops, cafes, homes. */
const FLYER_DOORS = new Set(['house', 'apartments', 'cafe', 'restaurant', 'taqueria', 'bar', 'shop', 'clothing', 'bookstore', 'bakery', 'dessert', 'salon'])
const VALENCIA = /\bBishop Arts/
/** Walking pace the timer allows for (tiles a second); a Lime makes the tip easy. */
const PACE = 7

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)

function stopOf(b: Building): GigStop {
  const e = streetExit(b)
  return { name: b.name || b.address || 'a door', map: b.map, x: e.x, y: e.y, building: b.id }
}

/** The city's doors in 64-tile cells, so a search near a point looks at a few cells, not every building. */
const CELL = 64
let grid: Map<number, Building[]> | null = null
function cells(): Map<number, Building[]> {
  if (grid) return grid
  grid = new Map()
  for (const b of buildCity().buildings) {
    if (!b.door || b.map !== 'sf') continue
    const k = Math.floor(b.door.y / CELL) * 1000 + Math.floor(b.door.x / CELL)
    const list = grid.get(k)
    if (list) list.push(b)
    else grid.set(k, [b])
  }
  return grid
}

/** A building of these kinds between lo and hi tiles from a point (optionally on one street), picked at random. */
function pickNear(r: Rng, kinds: Set<string>, at: { x: number; y: number }, lo: number, hi: number, skip?: Set<string>, street?: RegExp): Building | null {
  const out: Building[] = []
  const g = cells()
  for (let cy = Math.floor((at.y - hi) / CELL); cy <= Math.floor((at.y + hi) / CELL); cy++)
    for (let cx = Math.floor((at.x - hi) / CELL); cx <= Math.floor((at.x + hi) / CELL); cx++)
      for (const b of g.get(cy * 1000 + cx) ?? []) {
        if (!kinds.has(b.kind) || skip?.has(b.id) || (street && !street.test(b.address ?? ''))) continue
        const d = dist(b.door!, at)
        if (d >= lo && d <= hi) out.push(b)
      }
  return out.length ? r.pick(out) : null
}

function dashOffer(r: Rng, at: { x: number; y: number }, id: string): GigOffer | null {
  const from = pickNear(r, FOOD, at, 25, 110)
  if (!from?.door) return null
  const to = pickNear(r, HOMES, from.door, 120, 300)
  if (!to?.door) return null
  const tiles = dist(at, from.door) + dist(from.door, to.door)
  const pay = gigPay('dash', tiles)
  const a = stopOf(from)
  const b = stopOf(to)
  return { id, kind: 'dash', title: `Dash: ${a.name}`, blurb: `Pick up at ${a.name}, drop at ${b.name}.`, stops: [a, b], pay, tipMax: Math.round(pay * 0.6), secs: Math.round((tiles / PACE) * 1.4 + 25) }
}

function moveOffer(r: Rng, at: { x: number; y: number }, id: string, from?: Building | null, npc?: string): GigOffer | null {
  const a = from ?? pickNear(r, HOMES, at, 15, 80)
  if (!a?.door) return null
  // Someone moving into a real apartment building (a house if there's none near).
  const b = pickNear(r, APARTMENTS, a.door, 90, 220, new Set([a.id])) ?? pickNear(r, HOMES, a.door, 90, 220, new Set([a.id]))
  if (!b?.door) return null
  const tiles = dist(at, a.door) + dist(a.door, b.door)
  const pay = gigPay('move', tiles)
  const item = r.pick(['a couch', 'a standing desk', 'an armchair', 'a bookshelf', 'a mattress'])
  const sa = stopOf(a)
  const sb = stopOf(b)
  return { id, kind: 'move', title: `Move ${item}`, blurb: `TaskRabbit: carry ${item} from ${sa.name} to ${sb.name}.`, stops: [sa, sb], pay, tipMax: Math.round(pay * 0.4), secs: Math.round((tiles / (PACE * 0.6)) * 1.4 + 30), from: npc }
}

function flyerOffer(r: Rng, at: { x: number; y: number }, id: string): GigOffer | null {
  // Bishop Avenue when it's in reach: five storefronts and doors along it; otherwise the block nearby.
  const valencia = pickNear(r, FLYER_DOORS, at, 0, 220, undefined, VALENCIA)
  const start = valencia ?? pickNear(r, HOMES, at, 10, 60)
  if (!start?.door) return null
  const picked = new Set([start.id])
  const stops = [stopOf(start)]
  for (let i = 0; i < 4; i++) {
    const b = valencia ? pickNear(r, FLYER_DOORS, start.door, 3, 40, picked, VALENCIA) : pickNear(r, HOMES, start.door, 2, 22, picked)
    if (!b) break
    picked.add(b.id)
    stops.push(stopOf(b))
  }
  if (stops.length < 5) return null
  const where = valencia ? 'Bishop Avenue' : `the block around ${stops[0]!.name}`
  return { id, kind: 'flyer', title: valencia ? 'Flyer Bishop Arts' : 'Flyer a block', blurb: `Five doors on ${where}. Any order.`, stops, pay: gigPay('flyer', 0) + (valencia ? 10 : 0), tipMax: 15, secs: Math.round((dist(at, start.door) / PACE) * 1.4 + 85) }
}

function focusOffer(r: Rng, at: { x: number; y: number }, id: string): GigOffer | null {
  const cafe = pickNear(r, new Set(['cafe']), at, 20, 160)
  if (!cafe?.door) return null
  const s = stopOf(cafe)
  return { id, kind: 'focus', title: 'Café focus group', blurb: `Twenty minutes of opinions at ${s.name}. Free coffee.`, stops: [s], pay: gigPay('focus', 0), tipMax: 0, secs: Math.round((dist(at, cafe.door) / PACE) * 1.6 + 70) }
}

function makeOffers(seed: string, at: { x: number; y: number }): GigOffer[] {
  const r = rng(hashStr(seed))
  const out: GigOffer[] = []
  const makers: [GigKind, (r: Rng, at: { x: number; y: number }, id: string) => GigOffer | null][] = [
    ['dash', dashOffer],
    ['dash', dashOffer],
    ['move', (r, at, id) => moveOffer(r, at, id)],
    ['flyer', flyerOffer],
    ['focus', focusOffer],
  ]
  makers.forEach(([kind, make], i) => {
    const o = make(r, at, `${kind}${i}-${hashStr(seed) % 10_000}`)
    if (o) out.push(o)
  })
  return out
}

function offers(ctx: ActCtx) {
  const { w, s, p, day } = ctx
  const r = playRow(w, p)
  const hour = Math.floor(ctx.now / GAME_HOUR_MS)
  const at = whereIs(s)
  if (!at || at.map !== 'sf') return fail('Gigs are in the city. Head into Dallas.')
  if (r.offersAt !== hour || !r.offers.length) {
    r.offers = makeOffers(`${p.id}|gigs|${hour}`, at)
    r.offersAt = hour
    savePlay(w, p)
  }
  return ok(undefined, { offers: r.offers, gig: r.gig, today: r.tally[`gigs:${day}`] ?? 0, cap: GIG_DAY_CAP })
}

function start(ctx: ActCtx, args: Args) {
  const { w, s, p, day, now } = ctx
  if (!ctx.c) return fail('Pitch your idea first: gig pay goes to the company.')
  const r = playRow(w, p)
  pruneDays(r, day)
  if (r.gig) return fail(`Finish ${r.gig.title} first (or quit it).`)
  if ((r.tally[`gigs:${day}`] ?? 0) >= GIG_DAY_CAP) return fail('That’s enough gigs for today. Build your company.')
  let o: GigOffer | null | undefined
  const npc = str(args.npc, 120)
  if (npc) {
    if ((r.tally[`npcgig:${day}`] ?? 0) >= ECON.gigs.npcPerDay) return fail('“Never mind, a friend is coming.”')
    const at = whereIs(s)
    if (!at || at.map !== 'sf') return fail('Out on the street, please.')
    const rr = rng(hashStr(`${npc}|${day}`))
    o = moveOffer(rr, at, `npc-${hashStr(npc) % 100_000}`, pickNear(rr, HOMES, at, 0, 14), npc)
    if (o) r.tally[`npcgig:${day}`] = (r.tally[`npcgig:${day}`] ?? 0) + 1
  } else o = r.offers.find((x) => x.id === str(args.id, 40))
  if (!o) return fail('That gig is gone.')
  const gig: Gig = { ...o, startedAt: now, deadline: now + o.secs * 1000, done: [] }
  r.gig = gig
  r.offers = r.offers.filter((x) => x.id !== o!.id)
  savePlay(w, p)
  pushPlayState(w, p, day)
  return ok(`${gig.title}: ${gig.blurb}`, { gig })
}

/** Whether the player is at a stop: on its sidewalk, or inside its building. */
function atStop(ctx: ActCtx, st: GigStop): boolean {
  const b = st.building ? buildingById(st.building) : undefined
  if (b && insideOf(ctx.s, b)) return true
  return tilesFrom(ctx.s, st.map, st.x, st.y) <= 4
}

function step(ctx: ActCtx, args: Args) {
  const { w, p, day, now } = ctx
  const r = playRow(w, p)
  const g = r.gig
  if (!g) return fail('No gig on. Open DoorDash for one.')
  if (g.kind === 'flyer') {
    const i = g.stops.findIndex((st, k) => !g.done.includes(k) && atStop(ctx, st))
    if (i < 0) return fail(`${g.stops.length - g.done.length} doors left. Walk up to one.`)
    g.done.push(i)
  } else if (g.kind === 'focus') {
    if (!g.done.length) {
      if (!atStop(ctx, g.stops[0]!)) return fail(`It’s at ${g.stops[0]!.name}.`)
      g.done.push(0)
      g.sat = now
      savePlay(w, p)
      pushPlayState(w, p, day)
      return ok('The moderator hands you a latte. Three questions.', { gig: g, stage: 'questions' })
    }
    if (now - (g.sat ?? now) < FOCUS_MS - 1500) return fail('The moderator is still talking.')
    if (str(args.answers, 400).length < 3) return fail('Answer the questions.')
    g.done.push(1)
  } else {
    const next = g.done.length
    const st = g.stops[next]
    if (!st) return fail('Nothing left to do.')
    if (!atStop(ctx, st)) return fail(`Head to ${st.name}.`)
    g.done.push(next)
    if (g.done.length < g.stops.length) {
      savePlay(w, p)
      pushPlayState(w, p, day)
      return ok(g.kind === 'dash' ? `Order picked up. Now ${g.stops[next + 1]!.name}.` : `You lift it. Now ${g.stops[next + 1]!.name}.`, { gig: g, stage: 'carry' })
    }
  }
  const finished = g.kind === 'flyer' ? g.done.length >= g.stops.length : g.kind === 'focus' ? g.done.length >= 2 : g.done.length >= g.stops.length
  if (!finished) {
    savePlay(w, p)
    pushPlayState(w, p, day)
    return ok(`${g.stops.length - g.done.length} to go.`, { gig: g })
  }
  return complete(ctx, g)
}

/** Pays a finished gig once: the gig is cleared before anything else can ask again. */
function complete(ctx: ActCtx, g: Gig) {
  const { w, p, day, now } = ctx
  const r = playRow(w, p)
  r.gig = null
  const pay = gigPayout(g, now)
  // On time and soon after the last one: the streak grows and pays a bonus; late breaks it.
  const streak = pay.late ? 0 : r.streak && now - r.streak.at < STREAK_GAP_MS ? r.streak.n + 1 : 1
  r.streak = { n: streak, at: now }
  const bonus = streakBonus(pay.total, streak)
  r.tally[`gigs:${day}`] = (r.tally[`gigs:${day}`] ?? 0) + 1
  credit(w, p, pay.total + bonus, g.title)
  gainXp(p, g.kind === 'focus' ? { product: 15 } : g.kind === 'flyer' ? { marketing: 12 } : { sales: 6, charisma: 4 })
  p.stats.gigs = (p.stats.gigs ?? 0) + 1
  noteEvent(w, p, 'earn', { n: pay.total + bonus })
  noteEvent(w, p, 'do', { event: 'gig' })
  savePlay(w, p)
  const lines = [`${money(pay.base)} pay`, pay.tip ? `${money(pay.tip)} tip` : pay.late ? 'late: no tip' : '', bonus ? `${money(bonus)} streak ×${streak}` : '']
  pushPlay(w, p, { k: 'paid', title: `${g.title}: ${money(pay.total + bonus)}`, lines: lines.filter(Boolean) })
  pushPlayState(w, p, day)
  return ctx.done(ok(`Done: ${money(pay.total + bonus)}${pay.tip ? ` (with a ${money(pay.tip)} tip)` : ''}${bonus ? `, streak ×${streak}` : ''}.`, { pay: pay.total + bonus, tip: pay.tip, bonus, streak, late: pay.late }))
}

function quit(ctx: ActCtx) {
  const r = playRow(ctx.w, ctx.p)
  if (!r.gig) return ok()
  const t = r.gig.title
  r.gig = null
  r.streak = undefined
  savePlay(ctx.w, ctx.p)
  pushPlayState(ctx.w, ctx.p, ctx.day)
  return ok(`Dropped ${t}.`)
}

registerModule({ name: 'gigs', actions: { gigs: offers, gig_start: start, gig_step: step, gig_quit: quit } })
