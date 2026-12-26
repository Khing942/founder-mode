// The AI rivals' state and money: the city keeps its rivals (on the leaderboard, through a
// restart), a rival's day runs once, rounds need the traction to carry them, a matched offer keeps
// the employee at exactly the offer, an unmatched one moves them at most once, a partnership pays
// once, and a 1:1 can't be farmed.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { worldTime } from '../src/shared/clock'
import type { ServerMsg } from '../src/shared/protocol'
import { linkedInPeople } from '../src/worlds/sf/people'
import { Store } from '../server/db'
import { cf, store } from '../server/fta-core'
import { ensureRivals, isRival, RIVAL_TARGET, rivalsDay, rivalsState, rivalsTick } from '../server/rivals'
import { World, type Session } from '../server/world'

const realFetch = globalThis.fetch
const KEYS = ['LUMINAL_API_KEY', 'FREEBUFF_API_KEY', 'DEEPSEEK_API_KEY'] as const
const saved: Record<string, string | undefined> = {}
let world: World
let s: Session
const inbox: ServerMsg[] = []
let nextId = 1
const day0 = worldTime(Date.now()).day

beforeAll(async () => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  globalThis.fetch = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch
  world = new World(new Store(':memory:'))
  s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '8.8.8.8' } } as never)
  await world.message(s, JSON.stringify({ t: 'hello', key: 'r'.repeat(40) }))
  await world.message(s, JSON.stringify({ t: 'create', name: 'Rhea', look: {} }))
  expect((await act('company_create', { name: 'Agentry', oneLiner: 'AI agents for bookkeeping', idea: 'AI agents that do bookkeeping for small businesses in Dallas.' })).ok).toBe(true)
  expect((await act('land')).ok).toBe(true)
  const c = world.company(me())!
  c.archetype = 'ai_agents'
  c.cash = 500_000
  for (const n of linkedInPeople().filter((x) => x.hire?.open && !x.hire.hourly && x.hire.salary < 140_000).slice(0, 3)) expect((await act('hire', { key: n.key })).ok).toBe(true)
})

afterAll(() => {
  globalThis.fetch = realFetch
  for (const k of KEYS) if (saved[k] !== undefined) process.env[k] = saved[k]
})

async function act(a: string, p: Record<string, unknown> = {}) {
  const id = nextId++
  s.msgs.length = 0
  await world.message(s, JSON.stringify({ t: 'act', id, a, p }))
  const res = inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
  if (!res) throw new Error(`no response to ${a}`)
  return res
}

const me = () => world.players.get(s.player!)!
const rivals = () => [...world.companies.values()].filter((c) => isRival(c) && c.stage !== 'dead')

describe('rivals', () => {
  test('the city keeps its rivals, on the leaderboard and through a restart', () => {
    ensureRivals(world, day0)
    expect(rivals().length).toBe(RIVAL_TARGET)
    ensureRivals(world, day0)
    expect(rivals().length).toBe(RIVAL_TARGET)
    world.rebuildBoard()
    const board = new Set(world.leaderboard().map((r) => r.id))
    for (const c of rivals()) expect(board.has(c.id)).toBe(true)
    world.flush()
    store(world).flush()
    const again = new World(world.store)
    expect([...again.companies.values()].filter((c) => isRival(c)).length).toBe(RIVAL_TARGET)
    expect(rivalsState(again).slots.length).toBe(RIVAL_TARGET)
  })

  test('a rival’s day runs once, and rounds need the traction to carry them', async () => {
    await rivalsDay(world, day0 + 1, false)
    const cash = rivals().map((c) => c.cash)
    expect(await rivalsDay(world, day0 + 1, false)).toEqual([])
    expect(rivals().map((c) => c.cash)).toEqual(cash)
    for (let d = day0 + 2; d < day0 + 12; d++) await rivalsDay(world, d, false)
    for (const c of rivals()) {
      const a = c.rounds.find((r) => r.name === 'Series A' && r.day > day0)
      if (a) expect(c.mrr >= 40_000 * 0.5 || c.users >= 15_000 * 0.5 || c.customers >= 6).toBe(true)
      expect(c.rounds.filter((r) => r.day > day0).every((r) => r.amount <= 18_000_000)).toBe(true)
    }
  })

  test('a matched offer keeps the employee at exactly the offer; an unmatched one moves them at most once', async () => {
    const c = world.company(me())!
    const rival = rivals()[0]!
    const st = rivalsState(world)
    st.poaches = []
    const [kept, tempted] = c.employees
    for (const e of [kept!, tempted!]) st.poaches.push({ co: c.id, key: e.key, rival: rival.id, salary: Math.round(e.salary * 1.3), until: Date.now() + 60_000 })
    const offer = st.poaches[0]!.salary
    expect((await act('match_offer', { employee: kept!.key })).ok).toBe(true)
    expect(c.employees.find((e) => e.key === kept!.key)!.salary).toBe(offer)
    expect((await act('match_offer', { employee: kept!.key })).ok).toBe(false)
    const people = c.employees.length + rival.employees.length
    rivalsTick(world, Date.now() + 120_000)
    rivalsTick(world, Date.now() + 240_000)
    expect(c.employees.length + rival.employees.length).toBe(people)
    expect([...c.employees, ...rival.employees].filter((e) => e.key === tempted!.key).length).toBe(1)
    expect(st.poaches.length).toBe(0)
  })

  test('a rival’s partnership pays once', async () => {
    const p = me()
    const c = world.company(p)!
    const rival = rivals().find((x) => x.archetype !== c.archetype)!
    const slot = rivalsState(world).slots.find((x) => x.company === rival.id)!
    slot.partners = []
    const offer = (id: string) => ({ id, kind: 'partner' as const, from: { key: 'rv|0', name: 'x', role: 'y' }, amount: 0, terms: 0, note: 'co-marketing', expires: day0 + 30, data: { rival: rival.id, kind: 'co-marketing' } })
    p.offers.push(offer('p1'), offer('p2'))
    const hype = c.hype
    expect((await act('offer', { id: 'p1', answer: 'accept' })).ok).toBe(true)
    const after = c.hype
    expect(after).toBeGreaterThan(hype)
    expect((await act('offer', { id: 'p1', answer: 'accept' })).ok).toBe(false)
    expect((await act('offer', { id: 'p2', answer: 'accept' })).msg).toMatch(/already/)
    expect(c.hype).toBe(after)
  })

  test('a 1:1 can’t be farmed: one, then a wait', async () => {
    const c = world.company(me())!
    const e = c.employees[0]!
    cf(world, c).agents[e.key]!.lastOneOnOne = day0 - 10
    expect((await act('one_on_one', { employee: e.key })).ok).toBe(true)
    for (let i = 0; i < 3 && cf(world, c).agents[e.key]!.oneOnOne; i++) await act('slack', { employee: e.key, text: 'Thanks for everything. What would make this job better for you?' })
    expect(cf(world, c).agents[e.key]!.oneOnOne).toBeNull()
    expect((await act('one_on_one', { employee: e.key })).ok).toBe(false)
  })
})
