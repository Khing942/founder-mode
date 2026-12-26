// Hiring, finding people and sending employees out: an early company with little cash can hire
// someone it can pay; equity offered above a candidate's ask lowers the salary they'll take but
// never under their floor, and signing books that equity; LinkedIn's role chips mean the job
// people do (no founders under Engineers) and a name finds that person; a neighbourhood's full
// name beats a shop called after part of it; employees travel by real routes at real speeds.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { NegView } from '../src/shared/negotiate'
import type { ServerMsg } from '../src/shared/protocol'
import { HIRE_LEVELS, INDUSTRIES } from '../src/worlds/sf/npcs'
import { linkedInPeople } from '../src/worlds/sf/people'
import { Store } from '../server/db'
import { agentsTick } from '../server/agents'
import { cf } from '../server/fta-core'
import { affordable } from '../server/fta-leads'
import { findPlace, landmark, resetRouteBudget } from '../server/fta-places'
import { threadsOf } from '../server/negotiate'
import { LI_ROLES, liSearch } from '../server/social'
import { World, type Session } from '../server/world'

const realFetch = globalThis.fetch
const KEYS = ['LUMINAL_API_KEY', 'FREEBUFF_API_KEY', 'DEEPSEEK_API_KEY'] as const
const saved: Record<string, string | undefined> = {}
let world: World
let s: Session
const inbox: ServerMsg[] = []
let nextId = 1

beforeAll(async () => {
  // No model: the rules decide every reply here.
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  globalThis.fetch = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch
  world = new World(new Store(':memory:'))
  s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '9.9.9.9' } } as never)
  await world.message(s, JSON.stringify({ t: 'hello', key: 'h'.repeat(40) }))
  await world.message(s, JSON.stringify({ t: 'create', name: 'Hana', look: {} }))
  expect((await act('company_create', { name: 'Shiftly', oneLiner: 'Scheduling for cafes', idea: 'Shift scheduling software for independent cafes and bakeries in Dallas.' })).ok).toBe(true)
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

describe('hiring', () => {
  test('a company with $40K can find and hire someone it can pay', async () => {
    const c = world.company(me())!
    c.cash = 40_000
    expect(affordable(c)).toContain('intern')
    const people = liSearch({ open: true, role: 'junior', max: 120_000 })
    expect(people.length).toBeGreaterThan(5)
    for (const p of people) expect(p.ask!).toBeLessThanOrEqual(120_000)
    const pick = people.find((p) => p.ask! * 1.1 <= c.cash * 12)!
    const before = c.employees.length
    expect((await act('hire', { key: pick.key })).ok).toBe(true)
    expect(c.employees.length).toBe(before + 1)
    expect(c.employees.at(-1)!.salary).toBeLessThanOrEqual(Math.round(pick.ask! * 1.1) + 1000)
  })

  test('the pool spans levels, from hourly interns to staff engineers', () => {
    const levels = new Set(linkedInPeople().map((n) => n.hire?.level).filter(Boolean))
    for (const l of Object.keys(HIRE_LEVELS)) expect(levels.has(l as keyof typeof HIRE_LEVELS)).toBe(true)
    const interns = linkedInPeople().filter((n) => n.hire?.level === 'intern')
    for (const n of interns) expect(n.hire!.hourly).toBeGreaterThan(0)
  })

  test('more equity lowers the salary a candidate takes, never under their floor, and signs with that equity', async () => {
    const c = world.company(me())!
    c.cash = 500_000
    const person = linkedInPeople().find((n) => n.hire && !n.hire.hourly && n.hire.salary > 120_000 && (n.hire.equityTaste ?? 0) >= 0.5 && !c.employees.some((e) => e.key === n.key))!
    const v = (await act('neg_open', { kind: 'hire', target: person.key })).data as NegView
    const n = threadsOf(world, me()).find((x) => x.id === v.id)!
    const [limit0, them0] = [n.limit, n.them]
    const asked = v.equity!
    await act('neg_say', { id: v.id, text: `I can offer ${asked + 3}% equity.` })
    expect(n.equity).toBe(asked + 3)
    expect(n.limit).toBeLessThan(limit0)
    expect(n.them).toBeLessThan(them0)
    expect(n.limit).toBeGreaterThanOrEqual(Math.round(person.hire!.salary * 0.55))
    const pct0 = c.founderPct
    expect((await act('neg_accept', { id: v.id })).ok).toBe(true)
    const hired = c.employees.find((e) => e.key === person.key)!
    expect(hired.equity).toBe(asked + 3)
    expect(hired.salary).toBeGreaterThanOrEqual(n.limit)
    expect(c.founderPct).toBeCloseTo(pct0 - (asked + 3), 5)
  })
})

describe('LinkedIn', () => {
  test('Engineers are engineers, not founders or CEOs', () => {
    const list = liSearch({ role: 'engineer' })
    expect(list.length).toBeGreaterThan(5)
    for (const p of list) expect(/\b(founder|co-?founder|ceo|cto|chief)\b/i.test(p.headline)).toBe(false)
    expect(linkedInPeople().filter(LI_ROLES.founder!).length).toBeGreaterThan(0)
  })

  test('nobody made up runs a real company, and nobody on the market is an executive', () => {
    // A generated "CEO of Slack" would be an impersonation of a real person.
    const real = new Set(Object.values(INDUSTRIES).flatMap((i) => i.companies))
    const exec = /\b(chief|ceo|cto|cfo|coo|cro|cmo|cpo|vp|vice president|president|founder|owner)\b/i
    let open = 0
    for (const n of linkedInPeople()) {
      if (exec.test(n.title)) expect(real.has(n.employer) && !n.title.includes(', ex-')).toBe(false)
      if (n.hire?.open && n.role !== 'founder') {
        open++
        expect(exec.test(n.title)).toBe(false)
      }
    }
    expect(open).toBeGreaterThan(20)
  })

  test('an exact name finds that person first (with any namesakes)', () => {
    const who = linkedInPeople()[137]!
    for (const q of [who.name, who.name.toLowerCase()]) {
      const list = liSearch({ q })
      const same = list.filter((p) => p.name === who.name).length
      expect(list.slice(0, same).every((p) => p.name === who.name)).toBe(true)
      expect(list.slice(0, same).some((p) => p.key === who.key)).toBe(true)
    }
  })
})

describe('places and errands', () => {
  test('a neighbourhood’s full name wins over a shop named after part of it', () => {
    const at = landmark('zilker_park')
    expect(findPlace('Bishop Arts / Oak Cliff', at.x, at.y)!.kind).toBe('district')
    expect(findPlace('Downtown Dallas', at.x, at.y)!.kind).toBe('district')
  })

  test('an employee crosses town along a route, no faster than a Waymo', async () => {
    const c = world.company(me())!
    const e = c.employees[0]!
    expect((await act('delegate', { employee: e.key, text: 'Go to Klyde Warren Park and research the market', budget: 50 })).ok).toBe(true)
    const r = cf(world, c).agents[e.key]!
    // A tick at a time (each with its route budget): a long route may take a few ticks to find.
    for (let i = 0; i < 200 && r.task && (r.task.steps[r.task.step]?.tool !== 'go_to' || !r.move); i++) {
      resetRouteBudget()
      await agentsTick(world, c, Date.now() + 600_000)
    }
    const m = r.move!
    expect(m).not.toBeNull()
    expect(m.path!.length).toBeGreaterThan(2)
    let len = 0
    for (let i = 1; i < m.path!.length; i++) len += Math.hypot(m.path![i]![0] - m.path![i - 1]![0], m.path![i]![1] - m.path![i - 1]![1])
    expect(len).toBeGreaterThanOrEqual(Math.hypot(m.to[0] - m.from[0], m.to[1] - m.from[1]) - 2)
    expect((m.t1 - m.t0) / 1000).toBeGreaterThanOrEqual(len / 26 - 0.5)
  })
})
