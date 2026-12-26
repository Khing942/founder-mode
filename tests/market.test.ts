// The Dallas Farmers Market's money through the real message handler: each thing sells once and only
// if you have it, "Sell everything" twice pays once, the phone pays less anywhere and the market
// only pays in the plaza, stolen goods share the pawn shops' daily cap, and a stolen car sells once
// per theft (never a car you didn't take).
import { beforeAll, describe, expect, test } from 'bun:test'
import { TILE } from '../src/engine/types'
import { worldTime } from '../src/shared/clock'
import { CHOP, itemPrice, lootPrice, MARKET } from '../src/shared/market'
import { FENCE_DAY_CAP } from '../src/shared/play'
import type { ServerMsg } from '../src/shared/protocol'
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
  await world.message(s, JSON.stringify({ t: 'hello', key: 'm'.repeat(40) }))
  await world.message(s, JSON.stringify({ t: 'create', name: 'Mo', look: {} }))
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
const cash = () => world.company(me())?.cash ?? 0
const day = () => worldTime(Date.now()).day
const loot = () => pf(world, me()).crime.loot
const stand = (map: string, x: number, y: number) => {
  s.map = map
  s.x = x * TILE + 16
  s.y = y * TILE + 16
}
const atMarket = () => stand('sf', MARKET.x, MARKET.y)

describe('the market', () => {
  test('nothing sells before there is a company', async () => {
    loot().push({ id: 'g0', kind: 'goods', item: 'phone', name: 'A phone', value: 400, from: 'x', at: 0 })
    atMarket()
    expect((await act('market_sell', { ref: 'loot:g0' })).ok).toBe(false)
    expect(loot().length).toBe(1)
    expect((await act('idea', { chip: 1 })).ok).toBe(true)
    expect(world.company(me())).not.toBeNull()
  })

  test('a stolen thing sells once, at the market price in the plaza and less by phone', async () => {
    atMarket()
    const before = cash()
    expect((await act('market_sell', { ref: 'loot:g0' })).ok).toBe(true)
    expect(cash()).toBe(before + lootPrice({ kind: 'goods', value: 400 }, 'market'))
    expect((await act('market_sell', { ref: 'loot:g0' })).ok).toBe(false)
    expect(cash()).toBe(before + lootPrice({ kind: 'goods', value: 400 }, 'market'))
    // Away from the plaza only the phone buys, for less.
    loot().push({ id: 'g1', kind: 'goods', item: 'phone', name: 'Another phone', value: 400, from: 'x', at: 0 })
    stand('sf', 600, 700)
    const mid = cash()
    expect((await act('market_sell', { ref: 'loot:g1' })).ok).toBe(false)
    expect(cash()).toBe(mid)
    expect((await act('market_sell', { ref: 'loot:g1', via: 'phone' })).ok).toBe(true)
    expect(cash()).toBe(mid + lootPrice({ kind: 'goods', value: 400 }, 'phone'))
    expect(lootPrice({ kind: 'goods', value: 400 }, 'phone')).toBeLessThan(lootPrice({ kind: 'goods', value: 400 }, 'market'))
  })

  test('you can only sell what you have, as many as you have', async () => {
    const p = me()
    p.items = []
    atMarket()
    const before = cash()
    expect((await act('market_sell', { ref: 'item:airpods' })).ok).toBe(false)
    expect((await act('market_sell', { ref: 'loot:nope' })).ok).toBe(false)
    p.items.push({ id: 'airpods', qty: 3 })
    expect((await act('market_sell', { ref: 'item:airpods', qty: 1 })).ok).toBe(true)
    expect(cash()).toBe(before + itemPrice('airpods', 'market'))
    expect(p.items.find((i) => i.id === 'airpods')?.qty).toBe(2)
    expect((await act('market_sell', { ref: 'item:airpods', qty: 5 })).ok).toBe(true)
    expect(cash()).toBe(before + itemPrice('airpods', 'market') * 3)
    expect(p.items.some((i) => i.id === 'airpods')).toBe(false)
    expect((await act('market_sell', { ref: 'item:airpods' })).ok).toBe(false)
    expect(cash()).toBe(before + itemPrice('airpods', 'market') * 3)
  })

  test('"Sell everything" twice pays once, and leaves what you are wearing on', async () => {
    const p = me()
    atMarket()
    p.items = [{ id: 'drone', qty: 1 }, { id: 'hoodie', qty: 1 }]
    p.wearing = [...p.wearing, 'hoodie']
    loot().push({ id: 'g2', kind: 'goods', item: 'laptop_air', name: 'A laptop', value: 800, from: 'x', at: 0 })
    const before = cash()
    const first = await act('market_sell', { all: true })
    expect(first.ok).toBe(true)
    const paid = itemPrice('drone', 'market') + lootPrice({ kind: 'goods', value: 800 }, 'market')
    expect(cash()).toBe(before + paid)
    expect((await act('market_sell', { all: true })).ok).toBe(false)
    expect(cash()).toBe(before + paid)
    expect(p.items.map((i) => i.id)).toEqual(['hoodie'])
    expect(loot().length).toBe(0)
  })

  test('stolen goods stop at the pawn shops’ daily cap, and what is left stays yours', async () => {
    atMarket()
    playRow(world, me()).tally[`fence:${day()}`] = FENCE_DAY_CAP - 100
    loot().push({ id: 'g3', kind: 'goods', item: 'laptop_air', name: 'A laptop', value: 900, from: 'x', at: 0 })
    const before = cash()
    expect((await act('market_sell', { ref: 'loot:g3' })).ok).toBe(false)
    expect(cash()).toBe(before)
    expect(loot().map((l) => l.id)).toEqual(['g3'])
    playRow(world, me()).tally[`fence:${day()}`] = 0
    loot().length = 0
  })

  test('a stolen car sells once per theft, at the market only, and never a car you didn’t take', async () => {
    const st = pf(world, me()).crime
    st.cooldowns = {}
    stand('sf', 600, 700)
    expect((await act('crime', { kind: 'car_theft', witnesses: 0, police: false, model: 'model3' })).ok).toBe(true)
    expect(st.hotCar?.model).toBe('model3')
    const before = cash()
    expect((await act('market_sell_car', { model: 'model3' })).ok).toBe(false)
    atMarket()
    expect((await act('market_sell_car', { model: 'cybertruck' })).ok).toBe(false)
    expect((await act('market_sell_car', { model: 'model3' })).ok).toBe(true)
    expect(cash()).toBe(before + CHOP.model3!)
    expect((await act('market_sell_car', { model: 'model3' })).ok).toBe(false)
    expect(cash()).toBe(before + CHOP.model3!)
  })
})
