// FTA's money and wire contract, end to end through the real message handler with a stubbed
// model. Every dollar is the company's: an arrest's fine is taken once and comes back once if the court dismisses, a lost case costs nothing more, Y Combinator
// pays $500K once ever (and the answers it offers to tap never invent traction), a dishonest
// employee's skim is charged and recorded exactly, the join snapshot has its shape, and the state
// survives a restart.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { FtaPush } from '../src/shared/fta'
import type { ServerMsg } from '../src/shared/protocol'
import { linkedInPeople } from '../src/worlds/sf/people'
import { Store } from '../server/db'
import { agentsTick } from '../server/agents'
import { resetRouteBudget } from '../server/fta-places'
import { cf, pf } from '../server/fta-core'
import { fund, YC_DEAL } from '../server/fundraise'
import { World, type Session } from '../server/world'

const realFetch = globalThis.fetch
let world: World
let s: Session
const inbox: ServerMsg[] = []
let nextId = 1
let defenseScore = 100

function toolReply(name: string, args: unknown) {
  return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }), { headers: { 'content-type': 'application/json' } })
}

beforeAll(() => {
  process.env.FREEBUFF_API_KEY = 'test-key'
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { tools: { function: { name: string } }[] }
    const fn = body.tools[0]!.function.name
    if (fn === 'assess')
      return toolReply(fn, { category: 'devtools', customer: 'developer', motion: 'community', industries: ['devtools'], difficulty: 4, market: 1e9, buildDays: 10, price: 30, grossMargin: 0.8, viral: 0.3, regulatory: 0.1, score: 70, critique: 'ok', strengths: [], risks: [], skills: ['engineering'], idealCustomer: 'engineers', pitchHook: 'hi' })
    if (fn === 'open') return toolReply(fn, { judge: 'Case called.', prosecutor: 'They took a car.' })
    if (fn === 'hearing') return toolReply(fn, { prosecutor: 'Objection.', judge: 'Go on.', defenseScore, done: false, summary: '' })
    // Answers to tap, one of them inventing traction the company doesn't have.
    if (fn === 'ask') return toolReply(fn, { question: 'What do you do?', choices: ['We have 10,000 users and $80K MRR.', 'Self-healing CI for teams with flaky tests.'] })
    // A model that loves every answer and offers to give away the moon.
    if (fn === 'interview') return toolReply(fn, { score: 95, reaction: 'Nice.', next: 'And then?', feedback: 'Great.' })
    if (fn === 'slack_reply') return toolReply(fn, { reply: 'On it.', steps: [{ tool: 'buy', item: 'latte', qty: 5 }], budget: 100, refuse: false })
    return toolReply(fn, {})
  }) as typeof fetch
  world = new World(new Store(':memory:'))
  s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
})

afterAll(() => {
  globalThis.fetch = realFetch
  delete process.env.FREEBUFF_API_KEY
})

async function act(a: string, p: Record<string, unknown> = {}) {
  const id = nextId++
  await world.message(s, JSON.stringify({ t: 'act', id, a, p }))
  const res = inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
  if (!res) throw new Error(`no response to ${a}`)
  return res
}

const me = () => world.players.get(s.player!)!

describe('FTA', () => {
  test('joining sends the FTA snapshot, and other actions still reach the core', async () => {
    await world.message(s, JSON.stringify({ t: 'hello', key: 'f'.repeat(40) }))
    await world.message(s, JSON.stringify({ t: 'create', name: 'Rook', look: {} }))
    const state = inbox.find((m): m is { t: 'fta'; m: FtaPush } => m.t === 'fta' && m.m.k === 'state')
    expect(state).toBeDefined()
    const snap = state!.m.k === 'state' ? state!.m.s : null
    expect(Object.keys(snap!).sort()).toEqual(['agents', 'candidates', 'crime', 'leads', 'meetings', 'mr', 'product', 'rivals', 'stories', 'strava', 'x', 'yc'])
    expect(snap!.crime.watch.level).toBe(0)
    expect(snap!.strava.schedule.length).toBeGreaterThan(0)
    expect((await act('no_such_action')).msg).toContain('Unknown action')
  })

  test('an arrest fines the company once and holds you a few minutes; a dismissal returns the fine once', async () => {
    const p = me()
    expect((await act('company_create', { name: 'Pipewrench', oneLiner: 'CI that fixes itself', idea: 'A CI service that repairs flaky builds for engineering teams automatically.' })).ok).toBe(true)
    const c = world.company(p)!
    c.cash = 20_000
    const crime = await act('crime', { kind: 'car_theft', witnesses: 3, police: true })
    expect(crime.ok).toBe(true)
    expect(pf(world, p).crime.pursuit?.response).toBe('chase')
    expect((await act('arrested')).ok).toBe(true)
    const fine = 20_000 - c.cash
    expect(fine).toBeGreaterThan(0)
    expect(fine).toBeLessThanOrEqual(2_500)
    expect(pf(world, p).crime.case!.bailPaid).toBe(fine)
    // A few game minutes, never a long lockout, and no bail to pay.
    const jail = pf(world, p).crime.jail!
    expect(jail.releaseAt - jail.since).toBeLessThanOrEqual(15_000)
    expect(p.jail).not.toBeNull()
    expect((await act('x_post', { text: 'hello from jail' })).ok).toBe(false)
    expect((await act('arrested')).ok).toBe(false)
    expect((await act('post_bail')).ok).toBe(false)
    expect(c.cash).toBe(20_000 - fine)
    expect((await act('jail_wait')).ok).toBe(true)
    expect(c.cash).toBe(20_000 - fine)
    expect((await act('court_start')).ok).toBe(true)
    defenseScore = 100
    for (let i = 0; i < 2; i++) expect((await act('court_defend', { text: 'I never touched that car, Your Honor, check the cameras.' })).ok).toBe(true)
    const last = await act('court_defend', { text: 'The witnesses saw someone else in a hoodie, not me.' })
    expect((last.data as { verdict: { outcome: string } }).verdict.outcome).toBe('dismissed')
    expect(c.cash).toBe(20_000)
    expect((await act('court_defend', { text: 'And another thing, Your Honor, I want to add.' })).ok).toBe(false)
    expect(c.cash).toBe(20_000)
  })

  test('a weak defense keeps the fine, taken once, and costs nothing more', async () => {
    const p = me()
    const c = world.company(p)!
    c.cash = 20_000
    pf(world, p).crime.cooldowns = {}
    await act('crime', { kind: 'car_theft', witnesses: 3, police: true })
    expect((await act('arrested')).ok).toBe(true)
    const fine = 20_000 - c.cash
    await act('jail_wait')
    await act('court_start')
    defenseScore = 40
    let res = await act('court_defend', { text: 'I was just borrowing it, Your Honor, honestly.' })
    res = await act('court_defend', { text: 'I am sorry and I will pay for any damage.' })
    res = await act('court_defend', { text: 'Please consider this my first real offense.' })
    const v = (res.data as { verdict: { outcome: string; fine: number } }).verdict
    expect(v.outcome).toBe('fine')
    expect(v.fine).toBe(fine)
    expect(c.cash).toBe(20_000 - fine)
    expect(pf(world, p).crime.record.at(-1)!.outcome).toBe('fine')
    expect(pf(world, p).crime.record.at(-1)!.fine).toBe(fine)
  })

  test('Y Combinator pays the standard deal once, ever', async () => {
    const c = world.company(me())!
    const before = c.cash
    const applied = await act('yc_apply', { app: 'We build CI that fixes flaky builds. 40 teams on the waitlist. Two ex-infra engineers.' })
    expect(applied.ok).toBe(true)
    // A tap never lies to investors: an answer naming figures the company doesn't have is dropped, and the rules fill in.
    const offered = (applied.data as { choices: string[] }).choices
    expect(offered.length).toBeGreaterThanOrEqual(3)
    expect(offered).toContain('Self-healing CI for teams with flaky tests.')
    expect(offered.some((x) => x.includes('10,000') || x.includes('$80K'))).toBe(false)
    let res = await act('yc_answer', { text: 'Self-healing CI for teams with flaky tests.' })
    for (let i = 0; i < 3; i++) res = await act('yc_answer', { text: 'Forty teams waitlisted, five paying pilots at $500 a month.' })
    expect(res.msg).toContain('Accepted')
    expect(c.cash).toBe(before + YC_DEAL.amount)
    expect(c.rounds.filter((r) => r.investors.includes('Y Combinator')).length).toBe(1)
    expect((await act('yc_apply', { app: 'Again, please, we would love more money from you all.' })).ok).toBe(false)
    expect(fund(world, c, cf(world, c).yc!)).toBeNull()
    expect(c.cash).toBe(before + YC_DEAL.amount)
  })

  test('a dishonest employee’s skim is charged to the company and recorded, never more than 40%', async () => {
    const c = world.company(me())!
    const person = linkedInPeople().find((n) => n.hire?.open)!
    c.cash = 100_000
    expect((await act('hire', { key: person.key })).ok).toBe(true)
    cf(world, c).agents[person.key]!.stats.honesty = 1
    const before = c.cash
    expect((await act('delegate', { employee: person.key, text: 'Get lattes for the team', budget: 100 })).ok).toBe(true)
    // Advance a simulated clock: routes may take several ticks to plan, and each step has a due time.
    let t = Date.now()
    for (let i = 0; i < 300 && cf(world, c).agents[person.key]!.task; i++) {
      resetRouteBudget()
      t += 600_000
      await agentsTick(world, c, t)
    }
    const rec = cf(world, c).agents[person.key]!
    expect(rec.task).toBeNull()
    const cost = 7 * 5
    expect(rec.pocketedTotal).toBeGreaterThan(0)
    expect(rec.pocketedTotal).toBeLessThanOrEqual(Math.round(cost * 0.4))
    expect(before - c.cash).toBe(cost + rec.pocketedTotal)
  })

  test('FTA state survives a restart', async () => {
    const p = me()
    world.flush()
    const again = new World(world.store)
    const back = again.players.get(p.id)!
    expect(pf(again, back).crime.record.length).toBe(2)
    expect(cf(again, again.company(back)!).yc!.funded).toBe(true)
  })
})
