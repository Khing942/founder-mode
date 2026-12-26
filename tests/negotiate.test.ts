// Negotiations move money, so: with a model that agrees to anything, no deal closes past the
// counterpart's limit (a landlord's floor, a candidate's floor, a customer's ceiling); a lease signs
// at the agreed rent with one month of it as the deposit, a hire at the agreed salary; signing needs
// the company cash it takes and happens once however often it is pressed.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { NegView } from '../src/shared/negotiate'
import type { ServerMsg } from '../src/shared/protocol'
import { archetypeOf } from '../src/worlds/sf/archetypes'
import { linkedInPeople } from '../src/worlds/sf/people'
import { unitDirectory } from '../src/worlds/sf/units'
import { Store } from '../server/db'
import { addLeads } from '../server/fta-leads'
import { threadsOf } from '../server/negotiate'
import { World, type Session } from '../server/world'

const realFetch = globalThis.fetch
let world: World
let s: Session
const inbox: ServerMsg[] = []
let nextId = 1

function toolReply(name: string, args: unknown) {
  return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }), { headers: { 'content-type': 'application/json' } })
}

beforeAll(async () => {
  process.env.FREEBUFF_API_KEY = 'test-key'
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { tools: { function: { name: string } }[] }
    const fn = body.tools[0]!.function.name
    if (fn === 'assess')
      return toolReply(fn, { category: 'logistics SaaS', customer: 'enterprise', motion: 'sales', industries: ['logistics'], difficulty: 5, market: 1e10, buildDays: 12, price: 3000, grossMargin: 0.8, viral: 0.1, regulatory: 0.1, score: 70, critique: 'ok', strengths: [], risks: [], skills: ['sales'], idealCustomer: 'ops managers', pitchHook: 'hi' })
    // A counterpart who agrees to any number, and names absurd ones.
    if (fn === 'reply') return toolReply(fn, { text: 'Deal, whatever you say.', action: 'accept', offer: 1 })
    return toolReply(fn, {})
  }) as typeof fetch
  world = new World(new Store(':memory:'))
  s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
  await world.message(s, JSON.stringify({ t: 'hello', key: 'n'.repeat(40) }))
  await world.message(s, JSON.stringify({ t: 'create', name: 'Nia', look: {} }))
  // The company is the only wallet: every deposit and salary below comes out of it.
  expect((await act('company_create', { name: 'HaggleCo', oneLiner: 'Dispatch for the port', idea: 'Software for logistics dispatchers at the Port of Dallas.' })).ok).toBe(true)
  expect((await act('land')).ok).toBe(true)
  // Founders start with nothing now; the tests spend, so the company gets money first.
  world.company(world.players.get(s.player!)!)!.cash = 50_000
})

afterAll(() => {
  globalThis.fetch = realFetch
  delete process.env.FREEBUFF_API_KEY
})

async function act(a: string, p: Record<string, unknown> = {}) {
  const id = nextId++
  s.msgs.length = 0 // the socket's burst limit isn't under test here
  await world.message(s, JSON.stringify({ t: 'act', id, a, p }))
  const res = inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
  if (!res) throw new Error(`no response to ${a}`)
  return res
}

const me = () => world.players.get(s.player!)!
const co = () => world.company(me())!
const secret = (id: string) => threadsOf(world, me()).find((n) => n.id === id)!

/** Haggles eight rounds with a number just past their limit (short of anyone's patience running out). */
async function pushPast(v: NegView, past: (limit: number, grain: number) => number) {
  const n = secret(v.id)
  let last = v
  for (let i = 0; i < 8 && last.status === 'open'; i++) {
    const r = await act('neg_say', { id: v.id, text: 'That is my number.', offer: past(n.limit, n.grain) })
    expect(r.ok).toBe(true)
    last = r.data as NegView
    if (last.status !== 'walked') expect(n.side === 'pay' ? last.them >= n.limit : last.them <= n.limit).toBe(true)
  }
  return { n, last }
}

describe('negotiations', () => {
  test('a landlord never signs under their floor; the lease and its one-month deposit are at the agreed rent, once', async () => {
    const unit = [...unitDirectory().values()].find((u) => u.kind === 'home' && !u.npc && u.rent > 1500 && u.rent < 3000)!
    const opened = await act('rent', { unit: unit.id })
    expect(opened.ok).toBe(true)
    const v = opened.data as NegView
    expect(v.ask).toBe(unit.rent)
    expect(me().home).toBeNull()
    const { n, last } = await pushPast(v, (limit, grain) => limit - grain)
    expect(n.limit / unit.rent).toBeGreaterThanOrEqual(0.45)
    expect(last.status).toBe('open')
    // Challenge rewards land in the company too: with none live, the change is the deposit alone.
    me().challenges.active = []
    const before = co().cash
    const signed = await act('neg_accept', { id: v.id })
    expect(signed.ok).toBe(true)
    const done = signed.data as NegView
    expect(done.status).toBe('closed')
    expect(done.final).toBe(last.them)
    expect(done.final!).toBeGreaterThanOrEqual(n.limit)
    expect(done.final!).toBeLessThanOrEqual(unit.rent)
    expect(me().home).toBe(unit.id)
    expect(co().cash).toBe(before - done.final!)
    expect(me().deposits[unit.id]).toBe(done.final!)
    expect(world.units.get(unit.id)!.rent).toBe(done.final!)
    // Pressing sign again changes nothing.
    const again = await act('neg_accept', { id: v.id })
    expect(again.ok).toBe(true)
    expect(co().cash).toBe(before - done.final!)
  })

  test('a lease you can’t cover doesn’t sign, and the conversation stays open', async () => {
    const unit = [...unitDirectory().values()].find((u) => u.kind === 'home' && !u.npc && !world.units.get(u.id)?.tenant && u.rent > 2000)!
    const v = (await act('rent', { unit: unit.id })).data as NegView
    const p = me()
    const c = co()
    const cash = c.cash
    const home = p.home
    c.cash = 50
    const res = await act('neg_accept', { id: v.id })
    expect(res.ok).toBe(false)
    expect(c.cash).toBe(50)
    expect(p.home).toBe(home)
    expect(world.units.get(unit.id)?.tenant).toBeUndefined()
    expect(secret(v.id).status).toBe('open')
    c.cash = cash
  })

  test('a hire closes at the agreed salary, never under the candidate’s floor, and needs a month of it in the bank', async () => {
    const c = world.company(me())!
    const person = linkedInPeople().find((x) => x.hire && !x.investor)!
    const v = (await act('neg_open', { kind: 'hire', target: person.key })).data as NegView
    expect(v.kind).toBe('hire')
    const { n, last } = await pushPast(v, (limit, grain) => limit - grain)
    expect(last.status).toBe('open')
    c.cash = Math.floor(last.them / 12) - 1
    expect((await act('neg_accept', { id: v.id })).ok).toBe(false)
    expect(c.employees.length).toBe(0)
    c.cash = 200_000
    const founderPct = c.founderPct
    const signed = await act('neg_accept', { id: v.id })
    expect(signed.ok).toBe(true)
    const done = signed.data as NegView
    expect(done.final!).toBeGreaterThanOrEqual(n.limit)
    const hired = c.employees.find((e) => e.key === person.key)!
    expect(hired.salary).toBe(done.final!)
    expect(hired.equity).toBe(done.equity!)
    expect(c.founderPct).toBeCloseTo(founderPct - done.equity!, 6)
    expect((await act('neg_accept', { id: v.id })).ok).toBe(true)
    expect(c.employees.filter((e) => e.key === person.key).length).toBe(1)
  })

  test('a customer never signs above their ceiling, and the contract books exactly the agreed MRR', async () => {
    const c = world.company(me())!
    c.product.version = 1
    c.product.launched = true
    // Someone already interested: a lead from the company's pipeline.
    const [lead] = addLeads(world, c, 1, 'test')
    expect((await act('neg_open', { kind: 'contract', target: 'ag|cold|0|customer' })).ok).toBe(false)
    const v = (await act('neg_open', { kind: 'contract', target: lead!.key })).data as NegView
    expect(v.side).toBe('get')
    const { n, last } = await pushPast(v, (limit, grain) => limit + grain)
    expect(last.status).toBe('open')
    // The sale may finish a challenge; keep the archetype's unlock (a contract of its own) out of the sum.
    c.unlocks = archetypeOf(c.archetype).unlocks.map((u) => u.id)
    const mrr = c.mrr
    const signed = await act('neg_accept', { id: v.id })
    expect(signed.ok).toBe(true)
    const done = signed.data as NegView
    expect(done.final!).toBeLessThanOrEqual(n.limit)
    expect(c.mrr).toBe(mrr + done.final!)
    expect(lead!.stage).toBe('won')
    expect((await act('neg_accept', { id: v.id })).ok).toBe(true)
    expect(c.mrr).toBe(mrr + done.final!)
  })
})
