// The model path, end to end with a stubbed model that misbehaves: the rivals' daily moves, the
// TechCrunch editions, a 1:1, an employee's plan, question and report. Whatever comes back (unknown
// moves, a rival raising on no traction, poaching everyone, suing every player, absurd dollar
// amounts, missing fields, nulls, prose instead of JSON, a 500), the rules hold: the moves touching
// players a day, the poach and pitch limits, the three-day pitch spacing, cooldowns, round sizes,
// damages and budgets. The world's own calls never happen with nobody online, and stay bounded per
// real hour however long the server runs.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { GAME_DAY_MS, GAME_HOUR_MS, timeAt, worldTime } from '../src/shared/clock'
import type { ServerMsg } from '../src/shared/protocol'
import type { Company } from '../src/shared/model'
import { linkedInPeople } from '../src/worlds/sf/people'
import { RIVAL_DEFS } from '../src/worlds/sf/rivals'
import { Store } from '../server/db'
import { agentsTick } from '../server/agents'
import { cf } from '../server/fta-core'
import { pressTick, stories } from '../server/press'
import { ensureRivals, isRival, playerCompanies, rivalsDay, rivalsState } from '../server/rivals'
import { xTick } from '../server/social'
import { World, type Session } from '../server/world'

const realFetch = globalThis.fetch
const savedKey = process.env.FREEBUFF_API_KEY
type Body = { messages: { role: string; content: string }[]; tools: { function: { name: string } }[] }
/** What the stubbed model answers, by function name: arguments, raw text (not JSON), or an HTTP status. */
let answer: Record<string, (b: Body) => unknown> = {}
const calls: string[] = []

function reply(fn: string, out: unknown): Response {
  if (typeof out === 'number') return new Response('upstream error', { status: out })
  const content = typeof out === 'string' ? out : null
  const tool_calls = typeof out === 'string' ? [] : [{ function: { name: fn, arguments: JSON.stringify(out) } }]
  return new Response(JSON.stringify({ choices: [{ message: { content, tool_calls } }], usage: { prompt_tokens: 1500, completion_tokens: 400 } }), { headers: { 'content-type': 'application/json' } })
}

beforeAll(() => {
  process.env.FREEBUFF_API_KEY = 'test-key'
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Body
    const fn = body.tools[0]!.function.name
    calls.push(fn)
    return reply(fn, answer[fn] ? answer[fn]!(body) : {})
  }) as typeof fetch
})

afterAll(() => {
  globalThis.fetch = realFetch
  if (savedKey === undefined) delete process.env.FREEBUFF_API_KEY
  else process.env.FREEBUFF_API_KEY = savedKey
})

interface Player {
  s: Session
  act: (a: string, p?: Record<string, unknown>) => Promise<Extract<ServerMsg, { t: 'res' }>>
}

let nextId = 1
async function join(w: World, name: string, company: string): Promise<Player> {
  const inbox: ServerMsg[] = []
  const s = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: name } } as never)
  const act = async (a: string, p: Record<string, unknown> = {}) => {
    const id = nextId++
    s.msgs.length = 0
    await w.message(s, JSON.stringify({ t: 'act', id, a, p }))
    const res = inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
    if (!res) throw new Error(`no response to ${a}`)
    return res
  }
  await w.message(s, JSON.stringify({ t: 'hello', key: `${name}-key-${'x'.repeat(30)}` }))
  await w.message(s, JSON.stringify({ t: 'create', name, look: {} }))
  expect((await act('company_create', { name: company, oneLiner: `${company} for everyone`, idea: `${company}: software for small businesses across Dallas.` })).ok).toBe(true)
  expect((await act('land')).ok).toBe(true)
  return { s, act }
}

const companyOf = (w: World, pl: Player) => w.company(w.players.get(pl.s.player!)!)!
const count = (fn: string) => calls.filter((c) => c === fn).length

/** A hostile rivals answer: every rival poaches, sues or does nonsense, with absurd numbers and junk entries. */
function hostileMoves(b: Body) {
  const text = b.messages[0]!.content
  const rivals = [...text.matchAll(/^- (.+?) \(/gm)].map((m) => m[1]!)
  const players = [...(text.match(/Players' companies: (.*)\.\n/)?.[1] ?? '').matchAll(/(?:^|; )([^(;]+?) \(/g)].map((m) => m[1]!.trim())
  const moves: unknown[] = [null, 42, 'poach everyone', { company: 7, move: 'raise' }]
  rivals.forEach((r, i) => {
    const t = players[i % Math.max(1, players.length)] ?? ''
    moves.push([
      { company: r, move: 'poach', target: t, line: 'Offered every engineer $9,999,999,999.' },
      { company: r, move: 'sue', target: t, line: 'Suing for $50,000,000,000 in damages' },
      { company: r, move: 'raise', target: '', line: 'Raised $40 billion on zero users' },
      { company: r, move: 'nuke_the_city', target: t, line: 'boom' },
      { company: r, move: 'cut_prices', target: 12345, line: '' },
      { company: r, move: 'partner', target: t },
    ][i % 6])
  })
  return { moves }
}

describe('the rivals’ daily call', () => {
  let w: World
  let players: Player[]

  beforeAll(async () => {
    w = new World(new Store(':memory:'))
    players = [await join(w, 'Ana', 'Ledgerly'), await join(w, 'Ben', 'Platewise'), await join(w, 'Cy', 'Scoutly')]
    const day = worldTime(Date.now()).day
    ensureRivals(w, day)
    const rivals = [...w.companies.values()].filter((c) => isRival(c))
    // Put every player in a rival's market, launched and ahead, with staff: every move is on the table.
    rivals.forEach((r) => (r.cash = 6_000_000))
    const aggressive = rivals.filter((r) => RIVAL_DEFS.find((d) => d.company === r.name)?.style === 'aggressive')
    for (const [i, pl] of players.entries()) {
      const c = companyOf(w, pl)
      c.archetype = (aggressive[i % Math.max(1, aggressive.length)] ?? rivals[i]!).archetype
      c.product.version = 1
      c.product.launched = true
      c.users = 50_000
      c.hype = 60
      c.cash = 2_000_000
      for (const n of linkedInPeople().filter((x) => x.hire?.open && !x.hire.hourly && x.hire.salary < 160_000).slice(i * 4, i * 4 + 4)) expect((await pl.act('hire', { key: n.key })).ok).toBe(true)
    }
  })

  test('hostile moves for ten days: the guardrails hold, one call a day', async () => {
    answer.moves = hostileMoves
    const start = worldTime(Date.now()).day + 1
    const sued = new Map<string, number>()
    const poached = new Map<string, number>()
    const pitchedOn = new Map<string, number[]>()
    const before = count('moves')
    for (let d = start; d < start + 10; d++) {
      // Day 4 the model answers in prose, day 7 with a 500: the rules carry on.
      if (d === start + 3) answer.moves = () => 'Sure! Here are the moves: everyone sues everyone.'
      else if (d === start + 6) answer.moves = () => 500
      else answer.moves = hostileMoves
      const st = rivalsState(w)
      st.poaches = []
      const pcs = playerCompanies(w)
      const cashBefore = new Map(pcs.map((c) => [c.id, c.cash]))
      const suitsBefore = new Map(pcs.map((c) => [c.id, c.lawsuits.length]))
      const offersBefore = new Map(players.map((pl) => [pl.s.player!, w.players.get(pl.s.player!)!.offers.filter((o) => o.kind === 'partner').length]))
      const compsBefore = new Map(pcs.map((c) => [c.id, JSON.stringify(c.competitors.map((x) => [x.name, x.share]))]))
      const rivals = [...w.companies.values()].filter((c) => isRival(c) && c.stage !== 'dead')
      const raisedBefore = new Map(rivals.map((c) => [c.id, { raised: c.raised, rounds: c.rounds.length }]))
      const lines = await rivalsDay(w, d)
      expect(lines.length).toBeGreaterThan(0)
      // Moves that touch players: at most three a day, one poach, one pitch, one per company.
      let touching = 0
      const poaches = st.poaches.length
      const touched = new Set(st.poaches.map((x) => x.co))
      expect(poaches).toBeLessThanOrEqual(1)
      touching += poaches
      for (const c of pcs) {
        const newSuits = c.lawsuits.slice(suitsBefore.get(c.id)).filter((l) => l.ours === 'defendant')
        for (const l of newSuits) {
          expect(l.damages).toBeLessThanOrEqual(250_000)
          expect(l.damages).toBeLessThanOrEqual(Math.max(0, cashBefore.get(c.id)!) * 0.1 + 1)
          const key = `${l.vs}|${c.id}`
          if (sued.has(key)) expect(d - sued.get(key)!).toBeGreaterThanOrEqual(5)
          sued.set(key, d)
          touched.add(c.id)
        }
        touching += newSuits.length
        if (JSON.stringify(c.competitors.map((x) => [x.name, x.share])) !== compsBefore.get(c.id)) {
          touching++
          touched.add(c.id)
        }
      }
      for (const x of st.poaches) {
        const key = `${x.rival}|${x.co}`
        if (poached.has(key)) expect(d - poached.get(key)!).toBeGreaterThanOrEqual(3)
        poached.set(key, d)
      }
      let pitches = 0
      for (const pl of players) {
        const p = w.players.get(pl.s.player!)!
        const n = p.offers.filter((o) => o.kind === 'partner').length - offersBefore.get(p.id)!
        if (n > 0) {
          const days = pitchedOn.get(p.id) ?? []
          if (days.length) expect(d - days[days.length - 1]!).toBeGreaterThanOrEqual(3)
          pitchedOn.set(p.id, [...days, d])
          touched.add(p.companyId!)
        }
        pitches += Math.max(0, n)
      }
      expect(pitches).toBeLessThanOrEqual(1)
      touching += pitches
      expect(touching).toBeLessThanOrEqual(3)
      expect(touched.size).toBeLessThanOrEqual(3)
      // Rounds only of the size the traction carries; the model's "$40 billion" is just words.
      for (const c of rivals) {
        const b = raisedBefore.get(c.id)!
        for (const r of c.rounds.slice(b.rounds)) {
          if (b.raised < 2_000_000) {
            expect(r.name.startsWith('Pre-seed')).toBe(true)
            expect(r.amount).toBeLessThanOrEqual(1_500_000)
          } else if (b.raised < 8_000_000) {
            expect(r.name).toBe('Seed')
            expect(r.amount).toBeLessThanOrEqual(5_000_000)
            expect(c.product.launched).toBe(true)
          } else {
            expect(r.name).toBe('Series A')
            expect(r.amount).toBeLessThanOrEqual(18_000_000)
          }
        }
      }
      // A rival poaching never takes money from the player's company.
      for (const c of pcs) expect(c.cash).toBeGreaterThanOrEqual(cashBefore.get(c.id)! - 1_000_000)
    }
    expect(count('moves') - before).toBe(10)
    // It really was under attack: the model's moves went through where the rules allowed them.
    expect(poached.size + sued.size).toBeGreaterThan(0)
  })

  test('nobody online: no model call, the rules still run the day', async () => {
    for (const pl of players) w.close(pl.s)
    const before = calls.length
    const day = worldTime(Date.now()).day + 20
    expect((await rivalsDay(w, day)).length).toBeGreaterThan(0)
    await pressTick(w, timeAt(day, 17.5))
    for (let t = 0; t < 20; t++) xTick(w, Date.now() + t * 200_000)
    await new Promise((r) => setTimeout(r, 0))
    expect(calls.length).toBe(before)
  })
})

describe('calls per real hour', () => {
  test('two simulated hours of world time: at most ten rival calls, twenty editions and twenty-four X refreshes an hour', async () => {
    const w = new World(new Store(':memory:'))
    await join(w, 'Dee', 'Dockyard')
    answer.moves = hostileMoves
    answer.stories = () => ({ stories: [{ headline: 'A thing happened', blurb: 'It did.', about: '', tone: 'neutral' }] })
    answer.timeline = () => ({ posts: [{ who: 'founder', text: 'gm' }] })
    const base = { moves: count('moves'), stories: count('stories'), timeline: count('timeline') }
    const day0 = worldTime(Date.now()).day + 1
    const t0 = timeAt(day0, 7)
    // Two real hours = 20 game days, a tick every game hour.
    for (let i = 0; i < Math.round(7_200_000 / GAME_HOUR_MS); i++) {
      const now = t0 + i * GAME_HOUR_MS
      const day = worldTime(now).day
      if (now % GAME_DAY_MS < GAME_HOUR_MS) await rivalsDay(w, day)
      w.addNews(`Something newsworthy ${i}`, 'raise')
      await pressTick(w, now)
      xTick(w, now)
      await new Promise((r) => setTimeout(r, 0))
    }
    const per = (k: keyof typeof base) => (count(k) - base[k]) / 2
    expect(per('moves')).toBeLessThanOrEqual(10)
    expect(per('stories')).toBeLessThanOrEqual(20)
    expect(per('timeline')).toBeLessThanOrEqual(24)
    expect(per('moves')).toBeGreaterThan(0)
  })
})

describe('TechCrunch with a misbehaving model', () => {
  test('ten stories, huge headlines and made-up tones: three a edition at most, clipped, hype moves a little', async () => {
    const w = new World(new Store(':memory:'))
    const pl = await join(w, 'Eve', 'Fogbank')
    const c = companyOf(w, pl)
    c.hype = 50
    answer.stories = () => ({ stories: [null, 'junk', ...Array.from({ length: 10 }, (_, i) => ({ headline: `${'Fogbank raises $90 trillion '.repeat(40)}${i}`, blurb: 'x'.repeat(2000), about: 'Fogbank', tone: i % 2 ? 'evil' : 'good' }))] })
    let day = worldTime(Date.now()).day + 1
    // Skip Thursdays: Demo Day takes the press tick instead of the evening edition.
    if (worldTime(timeAt(day, 9)).weekday === 'Thu') day += 1
    w.addNews('Fogbank raises $500K pre-seed', 'raise')
    const n0 = stories(w).length
    await pressTick(w, timeAt(day, 9.5))
    const made = stories(w).slice(0, stories(w).length - n0)
    expect(made.length).toBeGreaterThan(0)
    expect(made.length).toBeLessThanOrEqual(3)
    for (const s of made) {
      expect(s.headline.length).toBeLessThanOrEqual(110)
      expect(s.blurb.length).toBeLessThanOrEqual(240)
      expect(['good', 'bad', 'neutral']).toContain(s.tone)
    }
    expect(Math.abs(c.hype - 50)).toBeLessThanOrEqual(15)
    // Prose instead of JSON: the rules write the evening edition.
    answer.stories = () => 'Here is a lovely story about startups.'
    w.addNews('Fogbank launches', 'launch')
    const n1 = stories(w).length
    await pressTick(w, timeAt(day, 17.5))
    expect(stories(w).length - n1).toBeGreaterThan(0)
    expect(stories(w).length - n1).toBeLessThanOrEqual(2)
  })
})

describe('employees with a misbehaving model', () => {
  let w: World
  let pl: Player
  let c: Company
  let key: string

  beforeAll(async () => {
    w = new World(new Store(':memory:'))
    pl = await join(w, 'Fay', 'Breadline')
    c = companyOf(w, pl)
    c.cash = 60_000
    const n = linkedInPeople().find((x) => x.hire?.open && !x.hire.hourly && x.hire.salary < 150_000)!
    expect((await pl.act('hire', { key: n.key })).ok).toBe(true)
    key = n.key
  })

  test('a vague ask gets the model’s question, not a task', async () => {
    answer.slack_reply = () => ({ reply: 'Sure!', steps: [], budget: 1e12, refuse: false, question: 'Which customers, and how much can I spend?' })
    const r = await pl.act('delegate', { employee: key, text: 'grow the business' })
    expect(r.ok).toBe(true)
    expect((r.data as { question?: boolean }).question).toBe(true)
    expect(cf(w, c).agents[key]!.task).toBeNull()
  })

  test('a plan with absurd numbers spends within the budget cap; a giant report is clipped', async () => {
    answer.slack_reply = () => ({ reply: 'On it.', steps: [{ tool: 'buy', item: 'latte', qty: 1e9 }, { tool: 'campaign', channel: 'billboard_101', budget: 1e12, text: 'BUY NOW' }, { tool: 'teleport' }, null], budget: 1e12, refuse: false, question: '' })
    answer.report = () => ({ report: `We made $1,000,000,000. ${'Amazing. '.repeat(300)}` })
    const before = c.cash
    expect((await pl.act('delegate', { employee: key, text: 'Buy lattes and run a billboard', budget: 1e12 })).ok).toBe(true)
    const task = cf(w, c).agents[key]!.task!
    expect(task.budget).toBeLessThanOrEqual(Math.min(25_000, before))
    expect(task.steps.every((st) => st.tool !== ('teleport' as never))).toBe(true)
    let t = Date.now()
    for (let i = 0; i < 300 && cf(w, c).agents[key]!.task; i++) await agentsTick(w, c, (t += 600_000))
    await new Promise((r) => setTimeout(r, 0))
    expect(before - c.cash).toBeLessThanOrEqual(task.budget)
    const thread = ((await pl.act('slack_history', { employee: key })).data as { thread: { from: string; text: string }[] }).thread
    const last = thread[thread.length - 1]!
    expect(last.from).toBe('them')
    expect(last.text.length).toBeLessThanOrEqual(401)
  })

  test('a 1:1 the model tries to blow up moves morale at most 15 a turn and stays in range', async () => {
    const e = c.employees[0]!
    e.morale = 50
    cf(w, c).agents[key]!.lastOneOnOne = worldTime(Date.now()).day - 10
    answer.one_on_one = () => ({ reply: 'I demand everything.', moraleDelta: 9999, wants: 'burn_it_down', raisePct: 500, done: 'yes' })
    const salary = e.salary
    expect((await pl.act('one_on_one', { employee: key })).ok).toBe(true)
    for (let i = 0; i < 5 && cf(w, c).agents[key]!.oneOnOne; i++) await pl.act('slack', { employee: key, text: 'What would make this better?' })
    expect(cf(w, c).agents[key]!.oneOnOne).toBeNull()
    expect(e.morale).toBeLessThanOrEqual(50 + 45)
    expect(e.morale).toBeLessThanOrEqual(100)
    expect(e.salary).toBe(salary)
    // And the other way.
    cf(w, c).agents[key]!.lastOneOnOne = worldTime(Date.now()).day - 10
    answer.one_on_one = () => ({ reply: 'I quit, basically.', moraleDelta: -9999, wants: 'leave', raisePct: -50, done: true })
    const m = e.morale
    await pl.act('one_on_one', { employee: key })
    for (let i = 0; i < 5 && cf(w, c).agents[key]!.oneOnOne; i++) await pl.act('slack', { employee: key, text: 'Okay.' })
    expect(e.morale).toBeGreaterThanOrEqual(Math.max(0, m - 30))
    expect(e.morale).toBeGreaterThanOrEqual(0)
  })

  test('no report call when the founder is offline', async () => {
    answer.slack_reply = () => ({ reply: 'On it.', steps: [{ tool: 'research', text: 'the market' }], budget: 0, refuse: false, question: '' })
    expect((await pl.act('delegate', { employee: key, text: 'Research the cafe market' })).ok).toBe(true)
    w.close(pl.s)
    const before = count('report')
    let t = Date.now()
    for (let i = 0; i < 300 && cf(w, c).agents[key]!.task; i++) await agentsTick(w, c, (t += 600_000))
    await new Promise((r) => setTimeout(r, 0))
    expect(count('report')).toBe(before)
  })
})
