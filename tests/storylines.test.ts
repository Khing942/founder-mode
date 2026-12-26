// Story meetings: a chapter-tied meeting happens at its Dallas place, saves the choice in
// player.story.flags, changes the company once, and shows on the HUD mission list. The start pack
// credits $10,000 for $0.99.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ServerMsg } from '../src/shared/protocol'
import { PACK_BY_ID, WALLETS } from '../src/shared/packs'
import { STORY_EVENTS, storyMissions } from '../src/shared/storylines'
import { buildCity } from '../src/worlds/sf/city'
import { Store } from '../server/db'
import { World } from '../server/world'

const realFetch = globalThis.fetch

beforeAll(() => {
  delete process.env.FREEBUFF_API_KEY
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url)
    if (u.includes('coingecko')) {
      return new Response(JSON.stringify({ bitcoin: { usd: 50000 }, ethereum: { usd: 3000 }, solana: { usd: 100 } }), { headers: { 'content-type': 'application/json' } })
    }
    if (u.includes('solana')) {
      const wallet = WALLETS.find((w) => w.id === 'sol')!.address
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { meta: { err: null, preBalances: [0], postBalances: [1_000_000_000] }, transaction: { message: { accountKeys: [wallet] } } } }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 500 })
  }) as unknown as typeof fetch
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
  const send = (m: Record<string, unknown>) => w.message(s, JSON.stringify(m))
  return { s, inbox, act, send }
}

async function founder(w: World, key: string) {
  const c = client(w)
  await c.send({ t: 'hello', key: key.repeat(40).slice(0, 40) })
  await c.send({ t: 'create', name: 'Ada', look: {} })
  expect((await c.act('company_create', { name: 'DockLoop', oneLiner: 'Dispatch for the port', idea: 'Software for logistics dispatchers at the Port of Dallas.' })).ok).toBe(true)
  expect((await c.act('land')).ok).toBe(true)
  return c
}

describe('story meetings', () => {
  test('all six named characters and seven side stories are tied to chapters and places', () => {
    expect(STORY_EVENTS.filter((e) => e.kind === 'character').map((e) => e.person.name)).toEqual(['Marcus Reed', 'Daniel Brooks', 'Sophia Bennett', 'Alex Morgan', 'Victoria Hayes', 'Richard Cole'])
    expect(STORY_EVENTS.filter((e) => e.kind === 'side')).toHaveLength(7)
    for (const e of STORY_EVENTS) {
      expect(e.chapter).toBeGreaterThanOrEqual(1)
      expect(e.choices.length).toBeGreaterThanOrEqual(2)
      expect(buildCity().byId.has(e.place.building)).toBe(true)
    }
  })

  test('a meeting needs its place and chapter, saves its choice in story flags, and pays once', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'x')
    const p = w.players.get(a.s.player!)!
    const co = w.company(p)!
    co.cash = 500
    co.reputation = 50
    // Chapter 2 opens the Love Story at La La Land Kind Cafe.
    p.story.step = 4
    expect(storyMissions(p, 4).find((m) => m.id === 'love')?.available).toBe(true)
    expect(storyMissions(p, 4).find((m) => m.id === 'victoria')?.available).toBe(false)

    // Not there yet: refused.
    expect((await a.act('story_open', { id: 'love' })).ok).toBe(false)
    await a.send({ t: 'pos', map: 'b:fs_houndstooth:0', x: 100, y: 100, dir: 0, pose: 'walk', ride: null, moving: false })
    const opened = await a.act('story_open', { id: 'love' })
    expect(opened.ok).toBe(true)
    expect((opened.data as { live: { person: { name: string }; choices: unknown[] } }).live.person.name).toBe('Maya Chen')
    expect((opened.data as { live: { choices: unknown[] } }).live.choices).toHaveLength(3)

    // A chapter 5 meeting is still locked.
    expect((await a.act('story_open', { id: 'victoria' })).ok).toBe(false)

    const chosen = await a.act('story_choose', { id: 'love', i: 0 })
    expect(chosen.ok).toBe(true)
    expect(p.story.flags.side_love).toBe('date')
    expect(p.story.flags.side_love_chapter).toBe(2)
    expect(co.reputation).toBe(50)
    expect(p.xp.charisma).toBeGreaterThan(0)
    expect(p.contacts.some((c) => c.key === 'story|love' && c.name === 'Maya Chen')).toBe(true)
    expect(storyMissions(p, 4).find((m) => m.id === 'love')?.done).toBe(true)
    const hud = w.hud(p)
    expect(hud.missions.find((m) => m.id === 'love')?.available).toBe(false)
    expect(hud.missions.find((m) => m.id === 'love')?.choiceLabel).toContain('dinner')

    // The same choice cannot be taken twice, and another choice is refused.
    const again = await a.act('story_choose', { id: 'love', i: 1 })
    expect(again.ok).toBe(false)
    expect(p.story.flags.side_love).toBe('date')
  })

  test('choices and cash costs are enforced and apply once', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'y')
    const p = w.players.get(a.s.player!)!
    const co = w.company(p)!
    p.story.step = 9
    await a.send({ t: 'pos', map: 'b:fs_waterloo:0', x: 100, y: 100, dir: 0, pose: 'walk', ride: null, moving: false })
    co.cash = 50
    // $150 show investment is refused when the company cannot cover it.
    expect((await a.act('story_choose', { id: 'legend', i: 0 })).ok).toBe(false)
    expect(p.story.flags.side_legend).toBeUndefined()
    co.cash = 300
    expect((await a.act('story_choose', { id: 'legend', i: 0 })).ok).toBe(true)
    expect(p.story.flags.side_legend).toBe('invest')
    expect(co.cash).toBe(150)
  })
})

describe('the start pack', () => {
  test('is $0.99 for $10,000 and credits exactly $10,000 once', async () => {
    expect(PACK_BY_ID.start.priceUsd).toBe(0.99)
    expect(PACK_BY_ID.start.name).toContain('$10,000')
    expect(PACK_BY_ID.start.blurb).toContain('$10,000')
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'z')
    const p = w.players.get(a.s.player!)!
    const co = w.company(p)!
    co.cash = 100
    const txid = '1'.repeat(88)
    const r = await a.act('pack_claim', { pack: 'start', coin: 'sol', txid })
    expect(r.ok).toBe(true)
    expect(co.cash).toBe(10_100)
    // Same payment cannot unlock twice.
    expect((await a.act('pack_claim', { pack: 'start', coin: 'sol', txid })).ok).toBe(false)
    expect(co.cash).toBe(10_100)
  })
})
