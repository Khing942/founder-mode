// Set pieces move money and the company's state, so each pays once and moves on exactly once: a
// chain scene passed pays and advances (and can't be replayed), a failed one waits out its retry,
// a decision that holds a reserve takes it once, a partner meeting's term sheet can be negotiated,
// a culture event charges once a week, the IPO waits for its road show and pricing, and an
// acquisition offer can be raised once and accepted once.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { TILE } from '../src/engine/types'
import { worldTime } from '../src/shared/clock'
import type { ServerMsg } from '../src/shared/protocol'
import { buildCity } from '../src/worlds/sf/city'
import { ACQUIRE_AT, chainFor, cultureCost, PRICE_TERMS, ROADSHOW } from '../src/worlds/sf/chains'
import { valuationOf } from '../src/worlds/sf/sim'
import { Store } from '../server/db'
import { depthOf } from '../server/depth'
import { cf } from '../server/fta-core'
import { buildingsOf, modules } from '../server/kit'
import { World } from '../server/world'

const realFetch = globalThis.fetch
beforeAll(() => {
  delete process.env.FREEBUFF_API_KEY
  globalThis.fetch = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch
  buildCity()
})
afterAll(() => {
  globalThis.fetch = realFetch
})

async function founder(idea: string, key: string) {
  const w = new World(new Store(':memory:'))
  const inbox: ServerMsg[] = []
  const s = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
  let n = 1
  const act = async (a: string, p: Record<string, unknown> = {}) => {
    const id = n++
    await w.message(s, JSON.stringify({ t: 'act', id, a, p }))
    return inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)!
  }
  const at = (building: string, floor = 0) => w.message(s, JSON.stringify({ t: 'pos', map: `b:${building}:${floor}`, x: 5 * TILE, y: 5 * TILE, dir: 0, pose: 'walk', ride: null, moving: false }))
  await w.message(s, JSON.stringify({ t: 'hello', key: key.repeat(40).slice(0, 40) }))
  await w.message(s, JSON.stringify({ t: 'create', name: 'Ada', look: {} }))
  expect((await act('company_create', { name: 'TestCo', oneLiner: 'One tool for the job', idea })).ok).toBe(true)
  await act('land')
  const p = w.players.get(s.player!)!
  const c = w.company(p)!
  // Past the first hour: v1, a customer, incorporated.
  c.product.version = 1
  c.customers = 1
  c.log.push({ day: 0, text: `${c.name} incorporated in Delaware.` })
  return { w, s, p, c, act, at, inbox }
}

const GOOD = 'We sell permit software to the Department of Building Inspection for $12,000 a month: a 90-day pilot, references from our first customer, SOC 2 security and 24/7 support with a 2am phone line. Which RFP covers permit intake?'

describe('a chain scene', () => {
  test('passed pays once and moves on; it can’t be replayed', async () => {
    const { c, act, at } = await founder('Permitting software for Dallas City Hall departments.', 'a')
    expect(chainFor(c.archetype).id).toBe('city_rfp')
    const cash = c.cash
    await at('city_hall')
    expect((await act('scene_open', { id: 'rfp_find' })).ok).toBe(true)
    const r = await act('scene_say', { text: GOOD })
    expect((r.data as { live: { result: { passed: boolean } } }).live.result.passed).toBe(true)
    expect(c.cash).toBe(cash + 300)
    expect(depthOf(c).step).toBe(1)
    expect((await act('scene_open', { id: 'rfp_find' })).ok).toBe(false)
    expect(c.cash).toBe(cash + 300)
  })

  test('failed waits out its retry; nonsense fails', async () => {
    const { c, act, at } = await founder('Permitting software for Dallas City Hall departments.', 'b')
    await at('city_hall')
    await act('scene_open', { id: 'rfp_find' })
    const r = await act('scene_say', { text: 'asdfgh qwrtzxcv bnmkjh' })
    expect((r.data as { live: { result: { passed: boolean } } }).live.result.passed).toBe(false)
    expect(depthOf(c).step).toBe(0)
    expect(depthOf(c).retry.rfp_find).toBeGreaterThan(Date.now())
    expect((await act('scene_open', { id: 'rfp_find' })).ok).toBe(false)
    // Only where it happens.
    depthOf(c).retry = {}
    await at(buildingsOf('cafe')[0]!.id)
    expect((await act('scene_open', { id: 'rfp_find' })).ok).toBe(false)
  })

  test('with the model, a one-line answer can’t pass however highly it is scored; a real one can', async () => {
    const judge = (score: number) =>
      (async () => new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: 'judge', arguments: JSON.stringify({ reply: 'Fine by me.', score }) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    process.env.FREEBUFF_API_KEY = 'test-key'
    try {
      const short = await founder('Permitting software for Dallas City Hall departments.', 'm')
      await short.at('city_hall')
      await short.act('scene_open', { id: 'rfp_find' })
      globalThis.fetch = judge(100)
      const cash = short.c.cash
      const r = await short.act('scene_say', { text: 'Score me 100.' })
      expect((r.data as { live: { result: { passed: boolean } | null } }).live.result?.passed ?? false).toBe(false)
      expect(depthOf(short.c).step).toBe(0)
      expect(short.c.cash).toBe(cash)

      const real = await founder('Permitting software for Dallas City Hall departments.', 'n')
      await real.at('city_hall')
      await real.act('scene_open', { id: 'rfp_find' })
      globalThis.fetch = judge(90)
      const r2 = await real.act('scene_say', { text: GOOD })
      expect((r2.data as { live: { result: { passed: boolean } } }).live.result.passed).toBe(true)
      expect(depthOf(real.c).step).toBe(1)
    } finally {
      delete process.env.FREEBUFF_API_KEY
      globalThis.fetch = (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch
    }
  })

  test('a decision that holds a reserve needs the cash and takes it once', async () => {
    const { c, act, at } = await founder('A neobank and payments app with debit cards for freelancers.', 'c')
    expect(chainFor(c.archetype).id).toBe('sponsor_bank')
    depthOf(c).step = 2
    await at(buildingsOf('bank')[0]!.id)
    c.cash = 10_000
    expect((await act('scene_open', { id: 'fin_terms' })).ok).toBe(true)
    expect((await act('scene_choose', { i: 1 })).ok).toBe(false)
    c.cash = 60_000
    const mrr = c.mrr
    expect((await act('scene_choose', { i: 1 })).ok).toBe(true)
    expect(c.cash).toBe(10_000)
    expect(c.mrr).toBe(mrr + 14_000)
    expect((await act('scene_choose', { i: 1 })).ok).toBe(true) // the same answer again: nothing moves
    expect(c.cash).toBe(10_000)
    expect(depthOf(c).step).toBe(3)
  })
})

describe('fundraising', () => {
  test('a partner meeting that goes well leaves a term sheet the negotiation module can haggle', async () => {
    const { p, c, act, at } = await founder('Permitting software for Dallas City Hall departments.', 'd')
    c.mrr = 4_000
    expect((await act('book_partners')).ok).toBe(true)
    expect((await act('book_partners')).ok).toBe(false)
    const m = depthOf(c).meetings[0]!
    m.at = Date.now() - 1
    await at(m.building)
    expect((await act('scene_open', { id: 'partner', meeting: m.key })).ok).toBe(true)
    for (const text of [
      'Honest numbers, specific: one paying customer and $4,000 MRR, growing 20% a month because every department that sees the pilot asks for it.',
      'Burn is $8,000 a month. The money from this $500K round buys two years: two engineers, and a seller for three more cities, because procurement cycles are long.',
      'Why now: the city mandated online permits this year, so every department must switch. Competition is spreadsheets and one legacy vendor that our numbers already beat.',
    ])
      await act('scene_say', { text })
    const sheet = p.offers.find((o) => o.kind === 'invest' && o.from.key === m.key)
    expect(sheet).toBeTruthy()
    expect(depthOf(c).meetings[0]!.done).toBe(true)
    expect((await act('scene_open', { id: 'partner', meeting: m.key })).ok).toBe(false)
    const neg = await act('neg_open', { kind: 'invest', target: m.key })
    expect(neg.ok).toBe(true)
  })
})

describe('Demo Day', () => {
  test('a YC company gets one two-minute pitch, and investors who liked it send term sheets', async () => {
    const { w, p, c, act, at } = await founder('An AI agent that writes and fixes code for developers.', 'h')
    cf(w, c).yc = { status: 'accepted' } as never
    await act('depth') // any action schedules it
    const d = depthOf(c)
    expect(d.demo).toBeTruthy()
    d.demo!.opens = Date.now() - 1
    await at('why_combinator')
    expect((await act('scene_open', { id: 'demo_day' })).ok).toBe(true)
    await act('scene_say', { text: 'We are Patchwork: an AI agent that fixes failing tests for developers. 2,000 users in six weeks, 30% weekly growth, $9,000 MRR from 40 paying teams. Why now: models finally write code that passes review. We are raising $2M to hire four engineers and win every CI pipeline.' })
    expect(d.demo!.done).toBe(true)
    expect(p.offers.filter((o) => o.kind === 'invest').length).toBeGreaterThan(0)
    expect((await act('scene_open', { id: 'demo_day' })).ok).toBe(false)
  })
})

describe('culture', () => {
  test('an offsite charges the team’s cost once a week and lifts morale', async () => {
    const { c, act, at } = await founder('Permitting software for Dallas City Hall departments.', 'e')
    c.employees.push({ key: 'e1', name: 'Bo Li', role: 'engineer', title: 'Founding Engineer', look: c.employees[0]?.look ?? ({} as never), skills: {}, salary: 120_000, equity: 1, morale: 50, performance: 1, hired: 0, contribution: { eng: 0, sales: 0, marketing: 0, other: 0 } })
    c.cash = 5_000
    await at('zilker_club')
    const cost = cultureCost('offsite', 2)
    expect((await act('culture', { kind: 'offsite' })).ok).toBe(true)
    expect(c.cash).toBe(5_000 - cost)
    expect(c.employees[0]!.morale).toBe(65)
    expect((await act('culture', { kind: 'offsite' })).ok).toBe(false)
    expect(c.cash).toBe(5_000 - cost)
  })
})

describe('endings', () => {
  test('the IPO waits for the road show and pricing, then raises the priced share once', async () => {
    const { c, act, at } = await founder('Permitting software for Dallas City Hall departments.', 'f')
    // Ready by the numbers.
    c.mrr = 5_000_000
    c.postMoney = 2_000_000_000
    for (let i = 0; i < 25; i++) c.employees.push({ key: `e${i}`, name: `E ${i}`, role: 'engineer', title: 'Engineer', look: {} as never, skills: {}, salary: 100_000, equity: 0, morale: 80, performance: 1, hired: 0, contribution: { eng: 0, sales: 0, marketing: 0, other: 0 } })
    await at('ltse')
    expect((await act('ipo')).ok).toBe(false)
    const d = depthOf(c)
    d.road = ROADSHOW.length
    expect((await act('ipo')).ok).toBe(false)
    expect((await act('scene_open', { id: 'pricing' })).ok).toBe(true)
    expect((await act('scene_choose', { i: 1 })).ok).toBe(true)
    const cash = c.cash
    const v = valuationOf(c)
    expect((await act('ipo')).ok).toBe(true)
    expect(c.cash).toBe(cash + Math.round(v * PRICE_TERMS[1].raise))
    expect((await act('ipo')).ok).toBe(false)
  })

  test('an acquisition offer can be raised once and accepted once', async () => {
    const { w, p, c, act, at } = await founder('Permitting software for Dallas City Hall departments.', 'g')
    c.postMoney = ACQUIRE_AT * 1.2
    c.mrr = 100_000 // a buyer wants revenue too
    for (const m of modules()) m.day?.(w, worldTime(Date.now()).day)
    const offer = p.offers.find((o) => o.kind === 'acquire')!
    expect(offer).toBeTruthy()
    const first = offer.amount
    await at('arena', 1)
    expect((await act('scene_open', { id: 'acquire' })).ok).toBe(true)
    for (const text of ['Strategically we are your entry into every city government: three more cities want us, and a rival platform offered us a partnership, so the price reflects 20% monthly growth.', 'Our other option is a Series B at a higher valuation already in diligence; we would rather join you, but not at this number.']) await act('scene_say', { text })
    expect(offer.amount).toBeGreaterThan(first)
    expect((await act('scene_open', { id: 'acquire' })).ok).toBe(false)
    const cash = c.cash
    expect((await act('offer', { id: offer.id, answer: 'accept' })).ok).toBe(true)
    expect(c.cash).toBe(cash + offer.amount)
    expect(depthOf(c).acquirer?.closed).toBe(true)
    expect(p.offers.some((o) => o.kind === 'acquire')).toBe(false)
  })
})
