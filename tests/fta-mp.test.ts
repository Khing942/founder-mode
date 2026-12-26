// Deals between real players, through the real message handler: money moves once, from the
// company that agreed to pay, however the two sides race (accepting twice at once, accepting while
// the other side withdraws, an old version after a counter). Blocks stop messages and deals, rude
// or repeated messages aren't sent, a case between players is ruled and paid once, and co-founding
// folds a solo founder's company in exactly once.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { EPOCH, worldTime } from '../src/shared/clock'
import type { FtaPush } from '../src/shared/fta'
import type { Company } from '../src/shared/model'
import type { ServerMsg } from '../src/shared/protocol'
import { Store } from '../server/db'
import { cf } from '../server/fta-core'
import { ECON } from '../src/worlds/sf/economy'
import { competeDay, monthDay, resetLimits } from '../server/mp'
import { World, type Session } from '../server/world'

const realFetch = globalThis.fetch
const saved = { lu: process.env.LUMINAL_API_KEY, fb: process.env.FREEBUFF_API_KEY, ds: process.env.DEEPSEEK_API_KEY }

beforeAll(() => {
  // A model that answers slowly and badly: the rules decide, and slow judges let two arguments overlap.
  process.env.FREEBUFF_API_KEY = 'test-key'
  delete process.env.LUMINAL_API_KEY
  delete process.env.DEEPSEEK_API_KEY
  globalThis.fetch = (async () => {
    await new Promise((r) => setTimeout(r, 30))
    return new Response('down', { status: 500 })
  }) as unknown as typeof fetch
})

afterAll(() => {
  globalThis.fetch = realFetch
  for (const [k, v] of [['LUMINAL_API_KEY', saved.lu], ['FREEBUFF_API_KEY', saved.fb], ['DEEPSEEK_API_KEY', saved.ds]] as const) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

beforeEach(() => resetLimits())

interface Client {
  s: Session
  inbox: ServerMsg[]
  act: (a: string, p?: Record<string, unknown>) => Promise<Extract<ServerMsg, { t: 'res' }>>
}

let nextId = 1
async function join(w: World, name: string, company: string | null): Promise<Client> {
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
  if (company) expect((await act('company_create', { name: company, oneLiner: `${company} for small teams`, idea: `${company}: software for small businesses across Dallas.` })).ok).toBe(true)
  expect((await act('land')).ok).toBe(true)
  return { s, inbox, act }
}

const player = (w: World, c: Client) => w.players.get(c.s.player!)!
const co = (w: World, c: Client) => w.company(player(w, c))!
const key = (_w: World, c: Client) => `pl|${c.s.player}`
const offerOf = (w: World, c: Client, kind?: string) => player(w, c).offers.find((o) => (o.data as { pdeal?: string } | undefined)?.pdeal && (!kind || (o.data as { kind?: string }).kind === kind))

let w: World
let ana: Client
let ben: Client

beforeAll(async () => {
  w = new World(new Store(':memory:'))
  ana = await join(w, 'Ana', 'Ledgerly')
  ben = await join(w, 'Ben', 'Platewise')
})

describe('deals between players', () => {
  test('a partnership fee moves once when it is accepted twice at once', async () => {
    co(w, ana).cash = 500_000
    co(w, ben).cash = 100_000
    expect((await ana.act('mp_propose', { to: key(w, ben), kind: 'partner', amount: 20_000, note: 'Bundle our apps for restaurants in the Mission' })).ok).toBe(true)
    const o = offerOf(w, ben, 'partner')!
    const [a, b] = await Promise.all([ben.act('offer', { id: o.id, answer: 'accept' }), ben.act('offer', { id: o.id, answer: 'accept' })])
    expect([a.ok, b.ok].filter(Boolean).length).toBe(1)
    expect(co(w, ana).cash).toBe(480_000)
    expect(co(w, ben).cash).toBe(120_000)
    // Partners once per pair.
    expect((await ana.act('mp_propose', { to: key(w, ben), kind: 'partner', amount: 0, note: 'Another bundle for the Sunset this time' })).ok).toBe(false)
  })

  test('accepting while the other side withdraws: exactly one wins, and money moves only if the accept did', async () => {
    for (const order of [0, 1]) {
      resetLimits()
      const before = [co(w, ana).cash, co(w, ben).cash]
      expect((await ana.act('mp_propose', { to: key(w, ben), kind: 'invest', amount: 50_000, pct: 5, note: 'We love what you are building' })).ok).toBe(true)
      const o = offerOf(w, ben, 'invest')!
      const accept = () => ben.act('offer', { id: o.id, answer: 'accept' })
      const withdraw = () => ana.act('mp_withdraw', { id: o.id })
      const [x, y] = order ? await Promise.all([withdraw(), accept()]) : await Promise.all([accept(), withdraw()])
      const accepted = order ? y.ok : x.ok
      const withdrew = order ? x.ok : y.ok
      expect(accepted !== withdrew).toBe(true)
      expect(co(w, ana).cash).toBe(before[0]! - (accepted ? 50_000 : 0))
      expect(co(w, ben).cash).toBe(before[1]! + (accepted ? 50_000 : 0))
    }
  })

  test('a counter replaces the offer: the old version is dead, the new amount moves once, and only the side it waits on can accept', async () => {
    co(w, ana).cash = 300_000
    // The contract's work mustn't ship a version here (that pays a daily challenge's reward too).
    co(w, ana).product.needed = 1e9
    const startBen = co(w, ben).cash
    expect((await ana.act('mp_propose', { to: key(w, ben), kind: 'contract', amount: 10_000, task: 'Build our onboarding flow and the billing page' })).ok).toBe(true)
    const v1 = offerOf(w, ben, 'contract')!
    expect((await ben.act('mp_counter', { id: v1.id, amount: 15_000 })).ok).toBe(true)
    // Ben can't accept his own counter, and the first version is gone.
    expect((await ben.act('offer', { id: v1.id, answer: 'accept' })).ok).toBe(false)
    const v2 = offerOf(w, ana, 'contract')!
    expect(v2.id).not.toBe(v1.id)
    expect((await ana.act('offer', { id: v1.id, answer: 'accept' })).ok).toBe(false)
    expect((await ana.act('offer', { id: v2.id, answer: 'accept' })).ok).toBe(true)
    expect(co(w, ana).cash).toBe(285_000)
    expect(co(w, ben).cash).toBe(startBen + 15_000)
  })

  test('asking someone to invest takes their money only when they accept, and only money they have', async () => {
    co(w, ana).cash = 30_000
    const benPct = co(w, ben).founderPct
    expect((await ben.act('mp_propose', { to: key(w, ana), kind: 'invest', dir: 'ask', amount: 40_000, pct: 4, note: 'Join our round, we are growing fast' })).ok).toBe(true)
    // Ben can't take Ana's money himself.
    const o = offerOf(w, ana, 'invest')!
    expect((await ben.act('offer', { id: o.id, answer: 'accept' })).ok).toBe(false)
    const before = [co(w, ana).cash, co(w, ben).cash]
    expect((await ana.act('offer', { id: o.id, answer: 'accept' })).ok).toBe(false)
    expect([co(w, ana).cash, co(w, ben).cash]).toEqual(before)
    co(w, ana).cash = 100_000
    expect((await ana.act('offer', { id: o.id, answer: 'accept' })).ok).toBe(true)
    expect(co(w, ana).cash).toBe(60_000)
    expect(co(w, ben).cash).toBe(before[1]! + 40_000)
    expect(co(w, ben).founderPct).toBeCloseTo(benPct * 0.96, 1)
    expect((await ana.act('offer', { id: o.id, answer: 'accept' })).ok).toBe(false)
  })

  test('an intro hands over the investor once and the fee once', async () => {
    const lead = { key: 'ag|test|0|investor', name: 'Ivy Investor', title: 'Partner at Fog Capital', kind: 'investor' as const, value: 100_000, stage: 'lead' as const, from: 'test', at: Date.now() }
    cf(w, co(w, ana)).leads.push(lead)
    co(w, ben).cash = 50_000
    const anaCash = co(w, ana).cash
    expect((await ana.act('mp_propose', { to: key(w, ben), kind: 'intro', lead: lead.key, amount: 5_000, note: 'She loves restaurant software' })).ok).toBe(true)
    const o = offerOf(w, ben, 'intro')!
    await Promise.all([ben.act('offer', { id: o.id, answer: 'accept' }), ben.act('offer', { id: o.id, answer: 'accept' })])
    expect(co(w, ben).cash).toBe(45_000)
    expect(co(w, ana).cash).toBe(anaCash + 5_000)
    expect(cf(w, co(w, ben)).leads.filter((l) => l.key === lead.key).length).toBe(1)
  })
})

describe('co-founding', () => {
  test('an invitation folds a solo founder’s company in exactly once', async () => {
    const cy = await join(w, 'Cy', 'Scoutly')
    co(w, cy).cash = 70_000
    const scoutly = co(w, cy)
    const host = co(w, ana)
    const hostCash = host.cash
    expect((await ana.act('mp_propose', { to: key(w, cy), kind: 'cofound', note: 'Come build Ledgerly with me' })).ok).toBe(true)
    const o = offerOf(w, cy, 'cofound')!
    const [a, b] = await Promise.all([cy.act('offer', { id: o.id, answer: 'accept' }), cy.act('offer', { id: o.id, answer: 'accept' })])
    expect([a.ok, b.ok].filter(Boolean).length).toBe(1)
    expect(player(w, cy).companyId).toBe(host.id)
    expect(host.founders.filter((f) => f === cy.s.player).length).toBe(1)
    expect(host.cash).toBe(hostCash + 70_000)
    expect(scoutly.stage).toBe('dead')
    expect(scoutly.cash).toBe(0)
  })
})

describe('safety', () => {
  test('blocked players can’t message or send deals; rude, gibberish and repeated messages aren’t sent', async () => {
    const dee = await join(w, 'Dee', 'Dockyard')
    expect((await dee.act('li_dm', { key: key(w, ben), text: 'Hey Ben, want to grab coffee and talk restaurants?' })).ok).toBe(true)
    // Live when both are online.
    expect(ben.inbox.some((m) => m.t === 'fta' && (m.m as FtaPush).k === 'pdm')).toBe(true)
    expect((await dee.act('li_dm', { key: key(w, ben), text: 'Hey Ben, want to grab coffee and talk restaurants?' })).ok).toBe(false)
    expect((await dee.act('li_dm', { key: key(w, ben), text: 'you are a stupid idiot' })).ok).toBe(false)
    expect((await dee.act('li_dm', { key: key(w, ben), text: 'asdfgh qwerty zxcvb' })).ok).toBe(false)
    expect((await ben.act('mp_block', { key: key(w, dee) })).ok).toBe(true)
    expect((await dee.act('li_dm', { key: key(w, ben), text: 'Are you around this afternoon?' })).ok).toBe(false)
    expect((await dee.act('mp_propose', { to: key(w, ben), kind: 'partner', amount: 0, note: 'Let us team up on delivery' })).ok).toBe(false)
    expect((await ben.act('mp_block', { key: key(w, dee), on: false })).ok).toBe(true)
    resetLimits()
    expect((await dee.act('li_dm', { key: key(w, ben), text: 'Thanks for unblocking me, sorry about earlier.' })).ok).toBe(true)
  })

  test('two characters of one account can’t deal with each other', async () => {
    // Ana's own sign-in key, a second character.
    const inbox: ServerMsg[] = []
    const s2 = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: 'Ana2' } } as never)
    const act = async (a: string, p: Record<string, unknown> = {}) => {
      const id = nextId++
      s2.msgs.length = 0
      await w.message(s2, JSON.stringify({ t: 'act', id, a, p }))
      return inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)!
    }
    await w.message(s2, JSON.stringify({ t: 'hello', key: `Ana-key-${'x'.repeat(30)}` }))
    await w.message(s2, JSON.stringify({ t: 'create', name: 'Ana Two', look: {} }))
    expect(w.accountOf.get(s2.player!)).toBe(w.accountOf.get(ana.s.player!))
    expect((await act('company_create', { name: 'Altco', oneLiner: 'Altco for small teams', idea: 'Altco: software for small businesses across Dallas.' })).ok).toBe(true)
    expect((await act('mp_propose', { to: key(w, ana), kind: 'invest', amount: 50_000, pct: 5, note: 'Moving money between my own companies' })).ok).toBe(false)
  })

  test('a burst of messages is cut off', async () => {
    const eve = await join(w, 'Eve', 'Eventful')
    const real = Date.now
    let t = real()
    Date.now = () => t
    try {
      let sent = 0
      for (let i = 0; i < 20; i++) {
        t += 2_000
        if ((await eve.act('li_dm', { key: key(w, ana), text: `Quick question number ${i} about your pricing page` })).ok) sent++
      }
      expect(sent).toBeLessThanOrEqual(8)
    } finally {
      Date.now = real
    }
  })
})

describe('suits between players', () => {
  test('one ruling and one payment per case, however many arguments arrive at once', async () => {
    co(w, ana).cash = 5_000_000
    co(w, ben).cash = 4_000_000
    const day = worldTime(Date.now()).day
    expect((await ana.act('sue', { company: co(w, ben).id, claim: 'they copied our product' })).ok).toBe(true)
    const suit = co(w, ana).lawsuits[co(w, ana).lawsuits.length - 1]!
    expect(suit.damages).toBeLessThanOrEqual(ECON.lawsuits.damagesCap)
    expect((await ana.act('sue', { company: co(w, ben).id, claim: 'and again' })).ok).toBe(false)
    // The hearing is today; both argue, then both argue again at the same moment.
    for (const c of [co(w, ana), co(w, ben)]) c.lawsuits.find((l) => l.id === suit.id)!.hearing = day
    ana.s.map = 'b:hall_of_justice:0'
    ben.s.map = 'b:hall_of_justice:0'
    const total = co(w, ana).cash + co(w, ben).cash
    await ana.act('court', { text: 'Your honor, they copied our product screen for screen and we have the commits.' })
    await Promise.all([ben.act('court', { text: 'We built it ourselves, the commit history shows it clearly, and the idea is common.' }), ana.act('court', { text: 'Again, your honor: every screen, every colour, and our typo in the footer too.' })])
    const rulings = co(w, ana).lawsuits.filter((l) => l.id === suit.id && l.status !== 'filed').length
    expect(rulings).toBe(1)
    // Money only changed hands between the two, at most the damages, once.
    expect(co(w, ana).cash + co(w, ben).cash).toBe(total)
    expect(Math.abs(co(w, ana).cash - 5_000_000 + ECON.lawsuits.fee)).toBeLessThanOrEqual(ECON.lawsuits.damagesCap)
  })
})

describe('competition and the press', () => {
  test('same-market players compete with no made-up moves, at most three each', async () => {
    const big = new World(new Store(':memory:'))
    const cos: Company[] = []
    for (let i = 0; i < 6; i++) {
      const c = await join(big, `F${i}`, `Same${i}`)
      const x = co(big, c)
      x.archetype = 'fintech'
      x.product.launched = true
      x.users = 1000 * (i + 1)
      cos.push(x)
    }
    await competeDay(big)
    for (const c of cos) {
      const real = c.competitors.filter((x) => cos.some((o) => o.name === x.name))
      expect(real.length).toBeLessThanOrEqual(3)
      expect(real.length).toBeGreaterThan(0)
      for (const x of real) {
        expect(x.aggression).toBe(0)
        expect(x.share).toBeGreaterThan(0)
        expect(x.share).toBeLessThanOrEqual(0.3)
      }
    }
  })

  test('Founder of the Month is named once a month', () => {
    const day = worldTime(Date.now()).day
    const before = w.news.length
    monthDay(w, day)
    // A day inside next month, so the day after is in the same month (never a month boundary).
    const monthOf = (d: number) => new Date(EPOCH + d * 86_400_000).toISOString().slice(0, 7)
    let nextMonth = day + 40
    if (monthOf(nextMonth) !== monthOf(nextMonth + 1)) nextMonth++
    const first = monthDay(w, nextMonth)
    const again = monthDay(w, nextMonth + 1)
    expect(first).not.toBeNull()
    expect(again).toBeNull()
    expect(w.news.slice(before).filter((n) => n.text.includes('Founder of the Month')).length).toBe(1)
  })
})
