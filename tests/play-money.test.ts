// Street play's money and wire contract through the real message handler: a gig pays the company
// once (tip by speed, 70% and no tip when late, a streak bonus capped at half again), the pawn shop
// pays 70% once and stops at its daily cap, a break-in's cash and a safe stop at the daily cash cap
// and can't be taken twice, a heist's prize is taken once and capped, once a day, a find pays once,
// nothing pays before there's a company, and joining sends the play state.
import { beforeAll, describe, expect, test } from 'bun:test'
import { TILE } from '../src/engine/types'
import { timeAt, worldTime } from '../src/shared/clock'
import { CASH_DAY_CAP, FENCE_DAY_CAP, FENCE_RATE, FINDS, findSpot, gigPayout, gigTip, HEIST_PRIZE_CAP, heistTarget, type PlayPush, lootSpots, streakBonus } from '../src/shared/play'
import type { ServerMsg } from '../src/shared/protocol'
import { buildCity } from '../src/worlds/sf/city'
import { Store } from '../server/db'
import { pf } from '../server/fta-core'
import { playRow } from '../server/play-core'
import { type Session, World } from '../server/world'

let world: World
let s: Session
const inbox: ServerMsg[] = []
let nextId = 1

beforeAll(async () => {
  world = new World(new Store(':memory:'))
  s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
  await world.message(s, JSON.stringify({ t: 'hello', key: 'p'.repeat(40) }))
  await world.message(s, JSON.stringify({ t: 'create', name: 'Pip', look: {} }))
})

async function act(a: string, p: Record<string, unknown> = {}) {
  const id = nextId++
  s.msgs = []
  await world.message(s, JSON.stringify({ t: 'act', id, a, p }))
  const res = inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
  if (!res) throw new Error(`no response to ${a}`)
  return res
}

const me = () => world.players.get(s.player!)!
/** The company's bank balance: the only wallet. */
const cash = () => world.company(me())?.cash ?? 0
const day = () => worldTime(Date.now()).day
const stand = (map: string, x: number, y: number) => {
  s.map = map
  s.x = x * TILE + 16
  s.y = y * TILE + 16
}

describe('street play', () => {
  test('joining sends the play state', () => {
    const m = inbox.find((x): x is Extract<ServerMsg, { t: 'ext' }> => x.t === 'ext' && x.ns === 'play' && (x.data as PlayPush).k === 'state')
    expect(m).toBeDefined()
    const v = (m!.data as Extract<PlayPush, { k: 'state' }>).s
    expect(Object.keys(v).sort()).toEqual(['entries', 'found', 'gigsToday', 'gig', 'lockLevel', 'lockXp', 'heist', 'offers', 'streak', 'taken', 'total'].sort())
    expect(v.total).toBe(FINDS.length)
  })

  test('gigs need a company, then an idea founds one', async () => {
    stand('sf', 111, 102)
    const offers = (await act('gigs')).data as { offers: { id: string }[] }
    expect((await act('gig_start', { id: offers.offers[0]!.id })).ok).toBe(false)
    expect((await act('idea', { chip: 1 })).ok).toBe(true)
    expect(world.company(me())).not.toBeNull()
  })

  test('the tip falls with time, and late work gets 70% and no tip', () => {
    const g = { pay: 20, tipMax: 10, startedAt: 0, deadline: 100_000 }
    expect(gigTip(10, 60_000, 100_000)).toBe(10)
    expect(gigTip(10, 25_000, 100_000)).toBe(5)
    expect(gigTip(10, 0, 100_000)).toBe(0)
    expect(gigPayout(g, 10_000)).toEqual({ base: 20, tip: 10, total: 30, late: false })
    expect(gigPayout(g, 100_001)).toEqual({ base: 14, tip: 0, total: 14, late: true })
  })

  test('a dash pays once, at the drop', async () => {
    stand('sf', 111, 102)
    const offers = (await act('gigs')).data as { offers: { id: string; kind: string; stops: { x: number; y: number }[]; pay: number; tipMax: number }[] }
    const dash = offers.offers.find((o) => o.kind === 'dash')!
    expect(dash).toBeDefined()
    expect((await act('gig_start', { id: dash.id })).ok).toBe(true)
    expect((await act('gig_start', { id: dash.id })).ok).toBe(false)
    const before = cash()
    // Not at the restaurant yet: nothing happens.
    expect((await act('gig_step')).ok).toBe(false)
    stand('sf', dash.stops[0]!.x, dash.stops[0]!.y)
    expect((await act('gig_step')).ok).toBe(true)
    expect(cash()).toBe(before)
    stand('sf', dash.stops[1]!.x, dash.stops[1]!.y)
    const done = await act('gig_step')
    const paid = (done.data as { pay: number }).pay
    expect(paid).toBeGreaterThanOrEqual(dash.pay)
    expect(paid).toBeLessThanOrEqual(dash.pay + dash.tipMax)
    expect(cash()).toBe(before + paid)
    expect((await act('gig_step')).ok).toBe(false)
    expect(cash()).toBe(before + paid)
  })

  test('gigs back to back build a streak: +10% a gig after the first, never more than +50%', async () => {
    expect(streakBonus(100, 1)).toBe(0)
    expect(streakBonus(100, 2)).toBe(10)
    expect(streakBonus(100, 6)).toBe(50)
    expect(streakBonus(100, 40)).toBe(50)
    expect(streakBonus(-5, 3)).toBe(0)
    stand('sf', 111, 102)
    const offers = (await act('gigs')).data as { offers: { id: string; kind: string; stops: { x: number; y: number }[] }[] }
    const dash = offers.offers.find((o) => o.kind === 'dash')!
    expect((await act('gig_start', { id: dash.id })).ok).toBe(true)
    stand('sf', dash.stops[0]!.x, dash.stops[0]!.y)
    await act('gig_step')
    stand('sf', dash.stops[1]!.x, dash.stops[1]!.y)
    const before = cash()
    const done = (await act('gig_step')).data as { pay: number; bonus: number; streak: number }
    // The dash in the test before this one started the streak.
    expect(done.streak).toBe(2)
    expect(done.bonus).toBe(Math.round((done.pay - done.bonus) * 0.1))
    expect(cash()).toBe(before + done.pay)
  })

  test('a late gig pays 70% of the base, once', async () => {
    const p = me()
    stand('sf', 111, 102)
    const offers = (await act('gigs')).data as { offers: { id: string; kind: string; stops: { x: number; y: number }[]; pay: number }[] }
    const o = offers.offers.find((x) => x.kind === 'dash' || x.kind === 'move')!
    expect((await act('gig_start', { id: o.id })).ok).toBe(true)
    playRow(world, p).gig!.deadline = Date.now() - 1
    stand('sf', o.stops[0]!.x, o.stops[0]!.y)
    await act('gig_step')
    stand('sf', o.stops[1]!.x, o.stops[1]!.y)
    const before = cash()
    const done = await act('gig_step')
    expect(done.data).toMatchObject({ pay: Math.round(o.pay * 0.7), tip: 0, late: true })
    expect(cash()).toBe(before + Math.round(o.pay * 0.7))
  })

  test('the pawn shop pays its rate for goods once, skips data, and stops at its daily cap', async () => {
    const p = me()
    const shop = [...buildCity().byId.values()].find((b) => b.name === 'Oak Cliff Pawn & Loan')!
    const loot = () => pf(world, p).crime.loot
    loot().length = 0
    loot().push({ id: 'g1', kind: 'goods', item: 'laptop', name: 'A laptop', value: 1000, from: 'x', at: 0 }, { id: 'd1', kind: 'data', item: 'documents', name: 'Secrets', value: 5000, from: 'x', at: 0 })
    stand('sf', 10, 10)
    expect((await act('fence')).ok).toBe(false)
    stand(`b:${shop.id}:0`, 5, 5)
    const before = cash()
    const r = await act('fence')
    expect(r.ok).toBe(true)
    const paid = Math.round(1000 * FENCE_RATE)
    expect(cash()).toBe(before + paid)
    expect(loot().map((l) => l.id)).toEqual(['d1'])
    expect((await act('fence')).ok).toBe(false)
    expect(cash()).toBe(before + paid)
    playRow(world, p).tally[`fence:${day()}`] = FENCE_DAY_CAP - 100
    loot().push({ id: 'g2', kind: 'goods', item: 'laptop', name: 'Another laptop', value: 1000, from: 'x', at: 0 })
    expect((await act('fence')).ok).toBe(false)
    expect(cash()).toBe(before + paid)
  })

  test('break-in cash and a safe stop at the daily cap, and nothing is taken twice', async () => {
    const p = me()
    const city = buildCity()
    const house = city.buildings.find((b) => b.residential && b.interior && b.door && (b.security ?? 0) < 5 && lootSpots(b, day()).some((x) => x.kind === 'safe') && lootSpots(b, day()).some((x) => x.kind === 'cash'))!
    expect(house).toBeDefined()
    stand('sf', house.door!.x, house.door!.y)
    const r = await act('break_in', { building: house.id, method: 'smash', result: 0, witnesses: 0 })
    expect(r.ok).toBe(true)
    expect((r.data as { enter: string }).enter).toBe(`b:${house.id}:0`)
    const spots = lootSpots(house, day())
    const jar = spots.find((x) => x.kind === 'cash')!
    const safe = spots.find((x) => x.kind === 'safe')!
    // Outside, nothing can be taken.
    expect((await act('loot', { building: house.id, spot: jar.i })).ok).toBe(false)
    stand(`b:${house.id}:0`, 4, 4)
    const row = playRow(world, p)
    row.tally[`cash:${day()}`] = CASH_DAY_CAP - 10
    let before = cash()
    expect((await act('loot', { building: house.id, spot: jar.i })).ok).toBe(true)
    expect(cash()).toBe(before + Math.min(10, jar.value))
    expect((await act('loot', { building: house.id, spot: jar.i })).ok).toBe(false)
    expect((await act('loot', { building: house.id, spot: safe.i })).ok).toBe(false)
    row.lockXp = 10_000
    before = cash()
    const room = CASH_DAY_CAP - row.tally[`cash:${day()}`]!
    const c = await act('crack', { building: house.id, spot: safe.i, result: 1 })
    expect(c.ok).toBe(true)
    expect((c.data as { cash: number }).cash).toBe(Math.min(safe.value, room))
    expect(cash()).toBe(before + Math.min(safe.value, room))
    expect(row.tally[`cash:${day()}`]).toBe(CASH_DAY_CAP)
    expect((await act('crack', { building: house.id, spot: safe.i, result: 1 })).ok).toBe(false)
  })

  test('a heist: five steps, one prize under the cap, once a day', async () => {
    const realNow = Date.now
    // After hours (8:30 PM today), so the place is locked.
    const night = timeAt(worldTime(realNow()).day, 20.5)
    Date.now = () => night + (realNow() % 1000)
    try {
      const b = [...buildCity().byId.values()].find((x) => heistTarget(x) && x.map === 'sf' && x.backDoor)!
      stand('sf', b.door!.x, b.door!.y + 30)
      expect((await act('heist_start', { building: b.id })).ok).toBe(true)
      // Out of order: nothing happens.
      expect((await act('heist_enter')).ok).toBe(false)
      expect((await act('heist_case')).ok).toBe(false)
      stand('sf', b.door!.x, b.door!.y)
      expect((await act('heist_case')).ok).toBe(true)
      expect((await act('heist_badge', { method: 'hack', puzzle: 0.3 })).ok).toBe(false)
      playRow(world, me()).cooldowns = {}
      expect((await act('heist_badge', { method: 'hack', puzzle: 1 })).ok).toBe(true)
      const h = playRow(world, me()).heist!
      stand('sf', h.reader.x, h.reader.y)
      const enter = await act('heist_enter')
      expect(enter.ok).toBe(true)
      expect((await act('heist_grab')).ok).toBe(false)
      stand(`b:${b.id}:0`, 4, 4)
      const loot = () => pf(world, me()).crime.loot
      const n = loot().length
      expect((await act('heist_grab')).ok).toBe(true)
      expect(loot().length).toBe(n + 1)
      expect(loot()[n]!.value).toBeLessThanOrEqual(HEIST_PRIZE_CAP)
      expect((await act('heist_grab')).ok).toBe(false)
      expect(loot().length).toBe(n + 1)
      stand('sf', b.door!.x, b.door!.y)
      expect((await act('heist_out')).ok).toBe(true)
      expect(playRow(world, me()).heist).toBeNull()
      expect((await act('heist_start', { building: b.id })).ok).toBe(false)
    } finally {
      Date.now = realNow
    }
  })

  test('a find pays once, only where it is', async () => {
    const f = FINDS.find((x) => x.cash && !x.inside)!
    const spot = findSpot(f)!
    stand('sf', spot.x + 30, spot.y)
    expect((await act('discover', { id: f.id })).ok).toBe(false)
    stand('sf', spot.x, spot.y)
    const before = cash()
    expect((await act('discover', { id: f.id })).ok).toBe(true)
    expect(cash()).toBe(before + f.cash!)
    expect((await act('discover', { id: f.id })).ok).toBe(false)
    expect(cash()).toBe(before + f.cash!)
  })
})
