// Contacts, juniors, court records and honest chips: everyone you DM, haggle with, hire or talk to
// lands in Contacts; the Juniors chip and "junior …" searches only return people at those levels
// who are looking; the court hears exactly the crimes committed and its verdict stays on the case
// after the fine is refunded or kept (once); a landlord who said yes can only be signed or walked away from;
// suggested replies never name a figure the company doesn't have.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { worldTime } from '../src/shared/clock'
import type { Contact, CrimeView, Verdict } from '../src/shared/fta'
import type { NegView } from '../src/shared/negotiate'
import type { ServerMsg } from '../src/shared/protocol'
import { buildCity } from '../src/worlds/sf/city'
import { getMap } from '../src/worlds/sf/maps'
import { linkedInPeople } from '../src/worlds/sf/people'
import { unitDirectory } from '../src/worlds/sf/units'
import { Store } from '../server/db'
import { honestChoices } from '../server/fta-ai'
import { pf } from '../server/fta-core'
import { liSearch } from '../server/social'
import { World, type Session } from '../server/world'

const realFetch = globalThis.fetch
const KEYS = ['LUMINAL_API_KEY', 'FREEBUFF_API_KEY', 'DEEPSEEK_API_KEY'] as const
const saved: Record<string, string | undefined> = {}
let world: World
let s: Session
const inbox: ServerMsg[] = []
let nextId = 1

beforeAll(async () => {
  for (const k of KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  globalThis.fetch = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch
  world = new World(new Store(':memory:'))
  s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '7.7.7.7' } } as never)
  await world.message(s, JSON.stringify({ t: 'hello', key: 'c'.repeat(40) }))
  await world.message(s, JSON.stringify({ t: 'create', name: 'Cass', look: {} }))
  expect((await act('company_create', { name: 'Brewlog', oneLiner: 'Inventory for cafes', idea: 'Inventory software for independent cafes and bakeries in Dallas.' })).ok).toBe(true)
  expect((await act('land')).ok).toBe(true)
  world.company(me())!.cash = 300_000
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
const contacts = async () => ((await act('contacts')).data as { contacts: Contact[] }).contacts

describe('contacts', () => {
  test('a DM, a negotiation, a hire and a talk each put someone in Contacts', async () => {
    const [dmd, hired] = linkedInPeople().filter((n) => n.hire?.open && !n.hire.hourly && n.hire.salary < 150_000)
    expect((await act('li_dm', { key: dmd!.key, text: 'Hi! Would love to hear what you are working on.' })).ok).toBe(true)
    const unit = [...unitDirectory().values()].find((u) => u.kind === 'home' && !u.npc && u.rent > 1500 && u.rent < 3000)!
    expect((await act('neg_open', { kind: 'rent', target: unit.id })).ok).toBe(true)
    expect((await act('hire', { key: hired!.key })).ok).toBe(true)
    const cafe = buildCity().buildings.find((b) => b.kind === 'cafe')!
    const mapId = `b:${cafe.id}:0`
    await world.message(s, JSON.stringify({ t: 'pos', map: mapId, x: 100, y: 100, dir: 0, pose: 'walk', ride: null, moving: false }))
    const npc = getMap(mapId, { unit: () => undefined, day: worldTime(Date.now()).day })!.npcs!.find((n) => n.role !== 'investor')!
    expect((await act('talk', { npc: npc.key, text: 'Hi, I run a cafe software startup. What do you do?' })).ok).toBe(true)
    const list = await contacts()
    const how = (key: string) => list.find((c) => c.key === key)?.how
    expect(how(dmd!.key)).toBe('linkedin')
    expect(how(hired!.key)).toBe('team')
    expect(list.find((c) => c.employee)?.key).toBe(hired!.key)
    expect(how(npc.key)).toBe('met')
    const deal = list.find((c) => c.how === 'deal')!
    expect(deal.neg).toEqual({ kind: 'rent', target: unit.id })
  })
})

describe('LinkedIn levels', () => {
  test('Juniors are junior and looking; "junior engineer Downtown" never finds a senior', () => {
    for (const p of liSearch({ role: 'junior' })) {
      expect(p.openToWork).toBe(true)
      expect(['Intern', 'New grad', 'Bootcamp grad', 'Junior']).toContain(p.level!)
      expect(/\b(senior|staff|principal|chief|ceo|cto)\b/i.test(p.headline)).toBe(false)
    }
    const found = liSearch({ q: 'junior engineer Downtown' })
    expect(found.length).toBeGreaterThan(0)
    for (const p of found) expect(['Intern', 'New grad', 'Bootcamp grad', 'Junior']).toContain(p.level!)
  })

  test('engineers’ titles match their level', () => {
    for (const n of linkedInPeople().filter((x) => x.role === 'engineer' && x.hire?.level)) {
      if (n.hire!.level === 'senior') expect(n.title).toMatch(/^Senior /)
      if (['intern', 'new_grad', 'bootcamp', 'junior'].includes(n.hire!.level!)) expect(n.title).not.toMatch(/senior|staff|principal/i)
    }
  })
})

describe('court', () => {
  test('the case carries exactly the crimes committed, and the verdict stays after the money moves once', async () => {
    const p = me()
    const c = world.company(p)!
    c.cash = 50_000
    await world.message(s, JSON.stringify({ t: 'pos', map: 'sf', x: 900 * 32, y: 900 * 32, dir: 0, pose: 'walk', ride: null, moving: false }))
    expect((await act('crime', { kind: 'car_theft', witnesses: 3, police: true })).ok).toBe(true)
    expect((await act('arrested')).ok).toBe(true)
    const cs = pf(world, p).crime.case!
    expect(cs.incidents!.map((x) => [x.what, x.witnesses, x.police])).toEqual([['grand theft auto', 3, true]])
    // Still in the cell, the hearing is refused with a reason.
    const refused = await act('court_start')
    expect(refused.ok).toBe(false)
    expect(refused.msg).toMatch(/wait/i)
    const fine = cs.bailPaid
    expect(fine).toBeGreaterThan(0)
    expect((await act('jail_wait')).ok).toBe(true)
    expect((await act('court_start')).ok).toBe(true)
    // Waiting out the stay costs the hours' bills; from here only the verdict moves money.
    const before = c.cash
    let last = await act('court_defend', { text: 'I borrowed it to get to work and brought it straight back.' })
    for (let i = 0; i < 4 && !(last.data as { verdict?: unknown }).verdict; i++) last = await act('court_defend', { text: 'I am sorry, Your Honor, and I will pay for any damage.' })
    const v = (last.data as { verdict: Verdict }).verdict
    expect(v.reason).toBeTruthy()
    const after = c.cash
    expect(after).toBe(before + (v.outcome === 'dismissed' ? fine : 0))
    expect(v.fine).toBe(v.outcome === 'dismissed' ? 0 : fine)
    const view = (await act('fta_state')).data as { crime: CrimeView }
    expect(view.crime.case?.status).toBe('closed')
    expect(view.crime.case?.verdict?.outcome).toBe(v.outcome)
    expect((await act('court_defend', { text: 'One more thing, Your Honor, about the car.' })).ok).toBe(false)
    expect(c.cash).toBe(after)
  })
})

describe('negotiations', () => {
  test('once a landlord says yes, no more counters: Accept signs at the agreed number', async () => {
    const p = me()
    const unit = [...unitDirectory().values()].find((u) => u.kind === 'home' && !u.npc && !world.units.get(u.id)?.tenant && u.rent > 2000 && u.rent < 4000 && !pf(world, p).meetings.length)!
    p.home = null
    const v = (await act('neg_open', { kind: 'rent', target: unit.id })).data as NegView
    const yes = (await act('neg_say', { id: v.id, text: 'I can sign today at the list price.', offer: unit.rent })).data as NegView
    expect(yes.status).toBe('agreed')
    expect((await act('neg_say', { id: v.id, text: 'Actually, how about less?', offer: Math.round(unit.rent * 0.5) })).ok).toBe(false)
    const signed = (await act('neg_accept', { id: v.id })).data as NegView
    expect(signed.final).toBe(yes.them)
  })
})

describe('talk', () => {
  test('suggested replies never name a figure the company doesn’t have', () => {
    const real = [150, 42, 12_000]
    expect(honestChoices(['We hit $300 MRR last week.', 'We hit $150 MRR.', 'Give me 5 minutes?', '42 users love it.', '400 users love it.'], real)).toEqual(['We hit $150 MRR.', 'Give me 5 minutes?', '42 users love it.'])
  })
})
