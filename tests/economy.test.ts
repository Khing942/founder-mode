// The economy's holes, closed: the same paid action twice at once runs once, a rival can't be
// sued for millions on repeat, a person buys or invests once by any route, strangers' gifts and
// the phone's broker stop at their caps, goods can't be fenced from the phone, a heist abandoned
// after the grab still spends the day's caper, fast-forwarded work is a day's worth a day, and
// term sheets follow revenue. A rival's suit follows the same rule as a player's, a partnership is
// signed once, and TechCrunch moves only the companies in the day's news, once an edition.
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { TILE } from '../src/engine/types'
import { worldTime } from '../src/shared/clock'
import type { ServerMsg } from '../src/shared/protocol'
import { buildCity } from '../src/worlds/sf/city'
import { ECON, sheetAmount, suitDamages } from '../src/worlds/sf/economy'
import { Store } from '../server/db'
import { depthOf } from '../server/depth'
import { cf, pf } from '../server/fta-core'
import { playRow } from '../server/play-core'
import { devEdition } from '../server/press'
import { devMove, ensureRivals, rivalsState } from '../server/rivals'
import { World } from '../server/world'

const realFetch = globalThis.fetch
beforeAll(() => {
  buildCity()
})
afterEach(() => {
  globalThis.fetch = realFetch
  delete process.env.FREEBUFF_API_KEY
})

/** A model that answers every call after `ms`, liking everything. */
function slowModel(ms: number): void {
  process.env.FREEBUFF_API_KEY = 'test-key'
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { tools: { function: { name: string } }[] }
    const fn = body.tools[0]!.function.name
    await new Promise((r) => setTimeout(r, ms))
    const args = { score: 90, headline: 'It landed.', reactions: [], summary: 'Strong.', reply: 'Good.', defenseScore: 90 }
    return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: fn, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

function client(w: World, key: string) {
  const inbox: ServerMsg[] = []
  const s = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
  let n = 1
  const send = (a: string, p: Record<string, unknown> = {}) => {
    const id = n++
    return w.message(s, JSON.stringify({ t: 'act', id, a, p })).then(() => inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)!)
  }
  const at = (map: string, x = 5 * TILE, y = 5 * TILE) => w.message(s, JSON.stringify({ t: 'pos', map, x, y, dir: 0, pose: 'walk', ride: null, moving: false }))
  return { s, inbox, act: send, at, key }
}

async function founder(w: World, key: string) {
  const c = client(w, key)
  await w.message(c.s, JSON.stringify({ t: 'hello', key: key.repeat(40).slice(0, 40) }))
  await w.message(c.s, JSON.stringify({ t: 'create', name: `Ada ${key.toUpperCase()}`, look: {} }))
  expect((await c.act('company_create', { name: `Co ${key}`, oneLiner: 'One tool for the job', idea: 'Software for logistics dispatchers at the Port of Dallas.' })).ok).toBe(true)
  await c.act('land')
  const p = w.players.get(c.s.player!)!
  return { ...c, p, co: w.company(p)! }
}

const day = () => worldTime(Date.now()).day

describe('the same action twice at once', () => {
  test('a launch fired twice at once (a double click, two tabs) lands once', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'a')
    a.co.product.version = 1
    slowModel(30)
    const users = a.co.users
    const [one, two] = await Promise.all([a.act('launch', { text: 'We launch today: one board for every truck and crane at the Port.' }), a.act('launch', { text: 'We launch today: one board for every truck and crane at the Port.' })])
    expect([one.ok, two.ok].filter(Boolean).length).toBe(1)
    expect([one.msg, two.msg]).toContain('Already on it.')
    const burst = a.co.users - users
    expect(burst).toBeGreaterThan(0)
    // Once it's done, it can't run again either.
    expect((await a.act('launch', { text: 'We launch today: one board for every truck and crane at the Port.' })).ok).toBe(false)
    expect(a.co.users - users).toBe(burst)
  })

  test('two founders arguing the same rival suit at once are paid damages once', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'b')
    const b = client(w, 'c')
    await w.message(b.s, JSON.stringify({ t: 'hello', key: 'c'.repeat(40) }))
    await w.message(b.s, JSON.stringify({ t: 'create', name: 'Bo', look: {} }))
    expect((await b.act('company_join', { code: a.co.inviteCode })).ok).toBe(true)
    a.co.competitors.push({ name: 'DockStack', blurb: 'A rival board', strength: 50, cash: 5_000_000, aggression: 50, share: 0.2 })
    const rival = a.co.competitors.at(-1)!
    a.co.cash = 100_000
    expect((await a.act('sue', { rival: rival.name, claim: 'copying our dispatch board' })).ok).toBe(true)
    const suit = a.co.lawsuits.at(-1)!
    expect(suit.damages).toBe(Math.min(ECON.lawsuits.damagesCap, 5_000_000 * ECON.lawsuits.damagesShare))
    suit.hearing = day()
    await a.at('b:hall_of_justice:0')
    await b.at('b:hall_of_justice:0')
    slowModel(30)
    const cash = a.co.cash
    const text = 'They copied our dispatch board screen for screen; here are the dated commits and the emails.'
    await Promise.all([a.act('court', { text }), b.act('court', { text })])
    expect(a.co.cash - cash).toBe(suit.damages)
    expect(rival.cash).toBe(5_000_000 - suit.damages)
    // And the same rival can't be sued again straight away.
    expect((await a.act('sue', { rival: rival.name })).ok).toBe(false)
  })
})

describe('repeat farming', () => {
  test('a person becomes a customer once, whichever way they sign', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'd')
    a.co.product.version = 1
    a.co.product.launched = true
    const from = { key: 'ag|test|0|customer', name: 'Pat Lee', role: 'Ops lead' }
    a.p.offers.push({ id: 'o1', kind: 'buy', from, amount: 900, terms: 0, note: 'Customer', expires: day() + 3 }, { id: 'o2', kind: 'buy', from, amount: 900, terms: 0, note: 'Customer', expires: day() + 3 })
    const customers = a.co.customers + a.co.paying
    expect((await a.act('offer', { id: 'o1', answer: 'accept' })).ok).toBe(true)
    expect((await a.act('offer', { id: 'o2', answer: 'accept' })).ok).toBe(false)
    expect(a.co.customers + a.co.paying).toBe(customers + 1)
  })

  test('strangers’ gifts add up to the day’s cap at most, and each gives once', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'e')
    // A model talked into handing over $5,000 by everyone.
    process.env.FREEBUFF_API_KEY = 'test-key'
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: 'respond', arguments: JSON.stringify({ reply: 'Here, take it.', mood: 'warm', trustDelta: 10, interest: 90, choices: [], action: { type: 'give_money', amount: 5000 }, liedAbout: '', skill: 'charisma', quality: 80, note: '' }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    const cash = a.co.cash
    for (let i = 0; i < 6; i++) await a.act('talk', { npc: `ag|gift|${i}|executive`, text: 'Could you spare some cash to help my company get started?' })
    await a.act('talk', { npc: 'ag|gift|0|executive', text: 'Could you spare a little more?' })
    expect(a.co.cash - cash).toBeGreaterThan(0)
    expect(a.co.cash - cash).toBeLessThanOrEqual(ECON.talk.giftDayCap)
  })

  test('the phone broker buys data only, up to its cash for the day; goods go to a pawn shop', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'f')
    const loot = pf(w, a.p).crime.loot
    loot.push({ id: 'g1', kind: 'goods', item: 'laptop', name: 'A laptop', value: 2000, from: 'x', at: 0 }, { id: 'd1', kind: 'data', item: 'documents', name: 'Secrets', value: ECON.crime.brokerDayCap - 1000, from: 'x', at: 0 }, { id: 'd2', kind: 'data', item: 'documents', name: 'More secrets', value: 4000, from: 'x', at: 0 })
    const cash = a.co.cash
    expect((await a.act('loot_sell', { id: 'g1' })).ok).toBe(false)
    expect((await a.act('loot_sell', { id: 'd1' })).ok).toBe(true)
    expect((await a.act('loot_sell', { id: 'd2' })).ok).toBe(true) // the broker's last $1,000
    expect(a.co.cash - cash).toBe(ECON.crime.brokerDayCap)
    loot.push({ id: 'd3', kind: 'data', item: 'documents', name: 'Even more', value: 3000, from: 'x', at: 0 })
    expect((await a.act('loot_sell', { id: 'd3' })).ok).toBe(false)
    expect(a.co.cash - cash).toBe(ECON.crime.brokerDayCap)
  })

  test('a heist walked away from after the grab still spends the day’s caper', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'g')
    const r = playRow(w, a.p)
    const target = [...buildCity().byId.values()].find((b) => b.kind === 'vc_firm' && b.door && b.interior)!
    r.heist = { building: target.id, name: target.name, prize: { kind: 'deck', name: 'A deck', value: 6000 }, step: 'grab', reader: { x: target.door!.x, y: target.door!.y }, bar: null, startedAt: Date.now(), deadline: Date.now() + 600_000 }
    r.entries.push({ building: target.id, until: Date.now() + 600_000, alarm: false, guard: true })
    await a.at(`b:${target.id}:0`)
    expect((await a.act('heist_grab')).ok).toBe(true)
    expect((await a.act('heist_quit')).ok).toBe(true)
    expect((await a.act('heist_start', { building: target.id })).ok).toBe(false)
    expect(pf(w, a.p).crime.loot.length).toBe(1)
  })

  test('fast-forwarded work pays at most a day’s worth of hours a day', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'h')
    a.p.job = { key: 'ag|job|0|clerk', employer: 'Safeway', title: 'Crew', wage: 40, building: null, since: day(), hours: 0 }
    const cash = a.co.cash
    let hours = 0
    for (let i = 0; i < 6; i++) {
      a.s.lastSkip = 0
      const r = await a.act('skip', { activity: 'work', hours: 24 })
      if (r.ok) hours += (r.data as { hours: number }).hours
    }
    expect(hours).toBe(ECON.ffHoursPerDay)
    expect(a.co.cash - cash).toBeLessThanOrEqual(40 * ECON.ffHoursPerDay)
  })
})

describe('raising', () => {
  test('term sheets follow revenue: none without it past the floor, and three meetings can’t triple the room', async () => {
    expect(sheetAmount({ mrr: 0, raised: 600_000 })).toBe(0)
    const room = 9000 * 12 * ECON.raise.multiple + ECON.raise.floor
    const first = sheetAmount({ mrr: 9000, raised: 0 })
    expect(first).toBeLessThanOrEqual(room * ECON.raise.perSheet + 12_500)
    let raised = 0
    for (let i = 0; i < 10; i++) raised += sheetAmount({ mrr: 9000, raised })
    expect(raised).toBeLessThanOrEqual(room)
  })

  test('partner meetings can’t be rebooked straight away', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'i')
    a.co.product.version = 1
    expect((await a.act('book_partners')).ok).toBe(true)
    for (const m of depthOf(a.co).meetings) m.done = true
    expect((await a.act('book_partners')).ok).toBe(false)
    void cf
  })
})

describe('rivals and the press', () => {
  test('an AI rival’s suit follows the same rule as a player’s, and waits out the cooldown', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'j')
    ensureRivals(w, day())
    a.co.cash = 5_000_000
    devMove(w, 'sue', a.co.id)
    const suits = () => a.co.lawsuits.filter((l) => l.ours === 'defendant')
    expect(suits().length).toBe(1)
    expect(suits()[0]!.damages).toBe(suitDamages(5_000_000))
    expect(suits()[0]!.damages).toBeLessThanOrEqual(ECON.lawsuits.damagesCap)
    // The same rival again straight away: nothing new is filed.
    const rival = w.companies.get(suits()[0]!.vs!)!
    for (let i = 0; i < 5; i++) devMove(w, 'sue', a.co.id)
    expect(a.co.lawsuits.filter((l) => l.ours === 'defendant' && l.vs === rival.id).length).toBe(1)
  })

  test('a player’s suit against a rival startup: capped damages, then a wait after the hearing', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'k')
    const [rival] = ensureRivals(w, day())
    rival!.cash = 20_000_000
    a.co.cash = 200_000
    expect((await a.act('sue', { company: rival!.id, claim: 'copying our onboarding' })).ok).toBe(true)
    const suit = a.co.lawsuits.at(-1)!
    expect(suit.damages).toBe(ECON.lawsuits.damagesCap)
    suit.status = 'lost'
    expect((await a.act('sue', { company: rival!.id })).ok).toBe(false)
  })

  test('a partnership pitched twice at once is signed once', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'l')
    const rival = ensureRivals(w, day()).find((r) => r.archetype !== a.co.archetype)!
    process.env.FREEBUFF_API_KEY = 'test-key'
    globalThis.fetch = (async () => {
      await new Promise((r) => setTimeout(r, 30))
      return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: 'decide', arguments: JSON.stringify({ accept: true, reply: 'Deal.', kind: 'co-marketing' }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const hype = a.co.hype
    const pitch = 'We integrate our board into your product and both sell to the same dispatch teams.'
    const [one, two] = await Promise.all([a.act('rival_partner', { rival: rival.id, pitch }), a.act('rival_partner', { rival: rival.id, pitch })])
    expect([one.ok, two.ok].filter(Boolean).length).toBe(1)
    expect(a.co.hype - hype).toBe(4)
    expect(rivalsState(w).slots.find((x) => x.company === rival.id)!.partners.filter((x) => x === a.co.id).length).toBe(1)
  })

  test('TechCrunch moves only companies in the day’s news, once an edition each', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'm')
    const other = await founder(w, 'n')
    w.addNews(`${a.co.name} raises $500K from Craft Ventures`, 'raise')
    process.env.FREEBUFF_API_KEY = 'test-key'
    const story = (about: string) => ({ headline: `${about} is on a roll`, blurb: 'Big week.', about, tone: 'good' })
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: 'stories', arguments: JSON.stringify({ stories: [story(a.co.name), story(a.co.name), story(a.co.name)] }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    const hype = a.co.hype
    await devEdition(w)
    expect(a.co.hype - hype).toBe(5)
    // A story about a company that isn't in the items moves nobody.
    w.addNews('Someone opens a café in the Mission', 'launch')
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: 'stories', arguments: JSON.stringify({ stories: [story(other.co.name)] }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    const before = other.co.hype
    await devEdition(w)
    expect(other.co.hype).toBe(before)
  })
})
