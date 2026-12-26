// What a deploy must not lose: where everyone stands (saved in slices while they move, and all of
// it on shutdown), the notice about what changed while they were away, and money that leaves the
// account showing up in the burn. Plus a DoorDash order, paid once and eaten only on delivery.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { TILE } from '../src/engine/types'
import { liveBoosts } from '../src/shared/boosts'
import type { ServerMsg } from '../src/shared/protocol'
import { buildCity } from '../src/worlds/sf/city'
import { DELIVERY_FEE, itemDef } from '../src/worlds/sf/items'
import { unitDirectory } from '../src/worlds/sf/units'
import { Store } from '../server/db'
import { standable } from '../server/kit'
import { deliverDue } from '../server/life'
import { World } from '../server/world'

const realFetch = globalThis.fetch
beforeAll(() => {
  // No model: every character answers from the rules.
  delete process.env.FREEBUFF_API_KEY
  globalThis.fetch = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch
  buildCity()
})
afterAll(() => {
  globalThis.fetch = realFetch
})

function client(w: World) {
  const inbox: ServerMsg[] = []
  const s = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
  let id = 1
  const act = async (a: string, p: Record<string, unknown> = {}) => {
    const n = id++
    await w.message(s, JSON.stringify({ t: 'act', id: n, a, p }))
    return inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === n)!
  }
  const pos = (map: string, x: number, y: number) => w.message(s, JSON.stringify({ t: 'pos', map, x, y, dir: 0, pose: 'walk', ride: null, moving: false }))
  return { s, inbox, act, pos }
}

async function founder(w: World, key: string) {
  const c = client(w)
  await w.message(c.s, JSON.stringify({ t: 'hello', key: key.repeat(40).slice(0, 40) }))
  await w.message(c.s, JSON.stringify({ t: 'create', name: 'Ada', look: {} }))
  expect((await c.act('company_create', { name: 'DockLoop', oneLiner: 'Dispatch for the port', idea: 'Software for logistics dispatchers at the Port of Dallas.' })).ok).toBe(true)
  expect((await c.act('land')).ok).toBe(true)
  // Founders start with nothing now; the tests spend, so the company gets money first.
  w.company(w.players.get(c.s.player!)!)!.cash = 50_000
  return c
}

const street = () => {
  const t = standable(1300, 700)
  return { map: 'sf', x: t.x * TILE + 16, y: t.y * TILE + 16 }
}

describe('a restart', () => {
  test('where you stood survives a shutdown, and a crash after the next save slice', async () => {
    const store = new Store(':memory:')
    const w = new World(store)
    const a = await founder(w, 'a')
    const id = a.s.player!
    w.flush() // everything else is on disk: only the move below is new
    const spot = street()
    await a.pos(spot.map, spot.x, spot.y)
    // A crash: only the save timer's slices ran.
    w.flush(4)
    expect(new World(store).players.get(id)!.pos).toEqual(spot)
    // A deploy: SIGTERM writes everyone at once.
    const later = { ...spot, x: spot.x + TILE }
    a.s.x = later.x // the session's latest spot, newer than any pos the save slices saw
    a.s.y = later.y
    w.shutdown()
    const again = new World(store)
    expect(again.players.get(id)!.pos).toEqual(later)
  })

  test('the “while you were away” notice survives a page that reloads right after joining', async () => {
    const store = new Store(':memory:')
    const w = new World(store)
    const a = await founder(w, 'b')
    const p = w.players.get(a.s.player!)!
    p.notice = 'Your building was rebuilt.'
    // The first page joins and reloads at once for the new build: the notice must still be there.
    const select = async () => {
      const c = client(w)
      await w.message(c.s, JSON.stringify({ t: 'hello', key: 'b'.repeat(40) }))
      await w.message(c.s, JSON.stringify({ t: 'select', id: p.id }))
      return c
    }
    const first = await select()
    expect(first.inbox.find((m) => m.t === 'joined')).toMatchObject({ notice: 'Your building was rebuilt.' })
    const second = await select()
    expect(second.inbox.find((m) => m.t === 'joined')).toMatchObject({ notice: 'Your building was rebuilt.' })
    // Once a page has been up a few seconds and moves, it's been read.
    second.s.joinedAt -= 10_000
    const spot = street()
    await second.pos(spot.map, spot.x, spot.y)
    expect(p.notice).toBeUndefined()
  })

  test('a room that no longer exists puts you back on the street outside, with a notice', async () => {
    const store = new Store(':memory:')
    const w = new World(store)
    const a = await founder(w, 'c')
    const p = w.players.get(a.s.player!)!
    w.close(a.s)
    p.pos = { map: 'u:gone:unit:9', x: 100, y: 100 }
    const c = client(w)
    await w.message(c.s, JSON.stringify({ t: 'hello', key: 'c'.repeat(40) }))
    await w.message(c.s, JSON.stringify({ t: 'select', id: p.id }))
    const joined = c.inbox.find((m) => m.t === 'joined')
    expect(joined && joined.t === 'joined' && joined.me.pos.map).not.toBe('u:gone:unit:9')
    expect(joined && joined.t === 'joined' && joined.notice).toBeTruthy()
  })
})

describe('money on the HUD', () => {
  test('the monthly costs include the home the company pays for', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'd')
    const p = w.players.get(a.s.player!)!
    expect(w.hud(p).company!.burn).toBe(0) // nothing leaves the account yet
    const unit = [...unitDirectory().values()].find((u) => u.kind === 'home' && !u.npc && u.rent < 3000)!
    const opened = await a.act('rent', { unit: unit.id })
    expect(opened.ok).toBe(true)
    expect((await a.act('neg_accept', { id: (opened.data as { id: string }).id })).ok).toBe(true)
    const hud = w.hud(p).company!
    expect(hud.living).toBe(unit.rent)
    expect(hud.burn).toBeGreaterThanOrEqual(unit.rent)
  })
})

describe('DoorDash', () => {
  test('an order is paid once and eaten when the courier arrives, not before', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'e')
    const p = w.players.get(a.s.player!)!
    const c = w.company(p)!
    const fed = (at: number) => liveBoosts(p, at).some((b) => b.id === 'food')
    const cash = c.cash
    const r = await a.act('buy', { item: 'burrito', via: 'phone', from: 'sfo_andale', dish: 'Mission burrito' })
    expect(r.ok).toBe(true)
    expect(c.cash).toBe(cash - itemDef('burrito')!.price - DELIVERY_FEE)
    expect(p.deliveries?.length).toBe(1)
    const due = p.deliveries![0]!.due
    deliverDue(w, p, due - 1)
    expect(fed(due - 1)).toBe(false)
    deliverDue(w, p, due)
    expect(fed(due)).toBe(true)
    expect(p.deliveries).toBeUndefined()
    expect(a.inbox.some((m) => m.t === 'toast' && /Delivered: Mission burrito/.test(m.text))).toBe(true)
    expect(c.cash).toBe(cash - itemDef('burrito')!.price - DELIVERY_FEE)
  })
})
