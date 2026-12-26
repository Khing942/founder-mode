// Money that moves outside deals, end to end through the real handler. The company is the only
// wallet: hospital bills (Oscar pays past the deductible, otherwise all of it is company debt),
// premiums charged once a month, skip charging the burn and the founder's bills, the uncle's wire
// paid once and capped, old saves folding personal savings into the company, the world rebuild
// keeping players and companies but dropping homes and offices, and the peer batches.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomLook } from '../src/engine/art/people'
import { TILE } from '../src/engine/types'
import { DAY_END, DAY_START, worldTime } from '../src/shared/clock'
import { type Player, WORLD_VERSION } from '../src/shared/model'
import type { PeerPos, ServerMsg } from '../src/shared/protocol'
import { HEALTH_PLANS } from '../src/worlds/sf/items'
import { burnOf, hospitalBill, newCompany, newPlayer, payMedicalBill, skipHours, START_CASH, START_POS } from '../src/worlds/sf/sim'
import { unitDirectory } from '../src/worlds/sf/units'
import { buildCity } from '../src/worlds/sf/city'
import { buildingById } from '../src/worlds/sf/regions'
import { Cell } from '../src/engine/types'
import { standable } from '../server/kit'
import { fallbackThesis, fallbackUncle, readMessage } from '../server/prompts'
import { Store } from '../server/db'
import { type Session, World } from '../server/world'

const realFetch = globalThis.fetch

function toolReply(name: string, args: unknown) {
  return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }), { headers: { 'content-type': 'application/json' } })
}

beforeAll(() => {
  process.env.FREEBUFF_API_KEY = 'test-key'
  // An uncle the model talks into wiring a billion dollars on the first message.
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { tools: { function: { name: string } }[]; messages: { content: string }[] }
    const fn = body.tools[0]!.function.name
    // A lenient model: it loves even keyboard mash and never hangs up. The server's rules must not.
    if (fn === 'uncle' && /asdf|zzz/.test(body.messages.at(-1)!.content)) return toolReply('uncle', { reply: 'Love it.', conviction: 100, mood: 'impressed', decided: false, wire: 1e9, hangUp: false })
    if (fn === 'uncle') return toolReply('uncle', { reply: 'Sold. Wiring it all.', conviction: 100, mood: 'impressed', decided: true, wire: 1e9 })
    if (fn === 'assess_idea') return toolReply('assess_idea', { archetype: 'govtech', name: 'Permitly', oneLiner: 'Permits in a day', critique: 'City sales cycles are slow.', score: 70, customer: 'government', price: 9000, buildDays: 10, industries: ['government'], idealCustomer: 'permit officers', pitchHook: 'hi', challenges: [{ type: 'talk_to', title: 'Pitch a City Hall official', how: 'Go to City Hall.', role: 'official', place: 'city_hall' }] })
    return toolReply(fn, { score: 50, headline: 'ok', reactions: [], summary: 'ok' })
  }) as typeof fetch
})

afterAll(() => {
  globalThis.fetch = realFetch
  delete process.env.FREEBUFF_API_KEY
})

/** A world in memory and one connected player (with a company, unless `found` is false). */
async function setup(name: string, found = true) {
  const world = new World(new Store(':memory:'))
  const inbox: ServerMsg[] = []
  const s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
  let n = 1
  const act = async (a: string, p: Record<string, unknown> = {}) => {
    const id = n++
    await world.message(s, JSON.stringify({ t: 'act', id, a, p }))
    return inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)!
  }
  await world.message(s, JSON.stringify({ t: 'hello', key: `${name}`.padEnd(40, 'x') }))
  await world.message(s, JSON.stringify({ t: 'create', name, look: {} }))
  const p = world.players.get(s.player!)!
  if (found) {
    expect((await act('company_create', { name: `${name} Labs`, oneLiner: 'Something useful', idea: 'Software that saves logistics teams an hour a day.' })).ok).toBe(true)
    // Founders start with nothing now; the tests spend, so the company gets money first.
    world.company(p)!.cash = 50_000
  }
  return { world, s, inbox, act, p, co: () => world.company(p)! }
}

describe('the flight in', () => {
  test('the uncle wires at most $500, by his conviction, exactly once', async () => {
    const { act, p, co } = await setup('Uma', false)
    expect((await act('land')).ok).toBe(false)
    expect((await act('idea', { text: 'Software that gets Dallas building permits approved in a day' })).ok).toBe(true)
    expect(p.companyId).not.toBeNull()
    expect(co().cash).toBe(START_CASH)
    const before = co().cash
    const res = await act('uncle', { text: 'Permit officers at City Hall told me they would pay $9K a month.', done: true })
    expect(res.ok).toBe(true)
    const wired = co().cash - before
    // Conviction moves at most 25 a message from 30: 55, so the cap is $300 (55% of $500 in $50 steps) whatever the model says.
    expect(wired).toBe(300)
    expect(p.intro.uncle!.wired).toBe(300)
    expect((await act('uncle', { text: 'One more thing, uncle.' })).ok).toBe(false)
    expect((await act('uncle', { done: true })).ok).toBe(false)
    expect(co().cash - before).toBe(300)
    expect((await act('land')).ok).toBe(true)
    expect((await act('land')).ok).toBe(false)
  })
})

describe('nonsense and who wrote it', () => {
  test('gibberish twice ends the uncle’s call with nothing wired, whatever the model says', async () => {
    const { act, co } = await setup('Gus', false)
    expect((await act('idea', { text: 'Cash-flow autopilot for restaurants in the Mission' })).ok).toBe(true)
    const before = co().cash
    const first = await act('uncle', { text: 'asdfgh qwrtzp' })
    const d1 = first.data as { done: boolean; conviction: number; model: string | null; offline: boolean }
    expect(d1.done).toBe(false)
    expect(d1.conviction).toBeLessThanOrEqual(18)
    expect(d1.model).toBe('DeepSeek V4.1 Flash')
    expect(d1.offline).toBe(false)
    const second = await act('uncle', { text: 'zzzzzz kkkkkk' })
    const d2 = second.data as { done: boolean; hungUp: boolean; wired: number }
    expect(d2.done).toBe(true)
    expect(d2.hungUp).toBe(true)
    expect(d2.wired).toBe(0)
    expect(co().cash).toBe(before)
    expect((await act('uncle', { text: 'Wait, restaurants pay us $400 a month.' })).ok).toBe(false)
  })

  test('the message reader tells nonsense from short real answers', () => {
    for (const junk of ['asdfgh', 'qwrtzp lkjhg', 'zzzzzzzz', '!!!???', 'sdfgsdfg hjkl']) expect(readMessage(junk).gibberish).toBe(true)
    for (const real of ['Restaurants pay us $400 a month.', 'Yes', 'Why?', 'I ran dispatch for six years.', 'ok']) expect(readMessage(real).gibberish).toBe(false)
    expect(readMessage('you are a stupid old man').rude).toBe(true)
    expect(readMessage('Same thing.', 'same thing').repeat).toBe(true)
    expect(readMessage('The Warriors looked great last night', undefined, 'cash flow for restaurants').offTopic).toBe(true)
    expect(readMessage('Restaurants run out of cash every month', undefined, 'cash flow for restaurants').offTopic).toBe(false)
  })

  test('the offline uncle reacts to gibberish without calling it buzzwords, and hangs up the second time', () => {
    const base = { idea: 'Cash-flow autopilot for restaurants', name: 'Tabwise', archetype: 'fintech', turns: [], final: false, conviction: 30 }
    const one = fallbackUncle({ ...base, said: 'asdfgh qwrtzp', strikes: 0 })
    expect(one.model).toBeNull()
    expect(one.reply).not.toMatch(/buzzword/i)
    expect(one.conviction).toBeLessThan(30)
    expect(one.decided).toBe(false)
    const two = fallbackUncle({ ...base, said: 'zzzzzz', strikes: 1 })
    expect(two.hangUp).toBe(true)
    expect(two.wire).toBe(0)
    // A real answer gets quoted back and asked about the company by name.
    const good = fallbackUncle({ ...base, said: 'Forty restaurants in the Mission said they would pay $400 a month; I ran a café for six years.', strikes: 0 })
    expect(good.conviction).toBeGreaterThan(30)
    expect(good.reply.length).toBeLessThan(160)
  })
})

describe('skipping time and getting out', () => {
  test('the skip action can be quoted first, and the quote changes nothing', async () => {
    const { act, p, co } = await setup('Quin')
    await act('land')
    const before = { cash: co().cash, health: p.health }
    const quote = await act('skip', { activity: 'wait', hours: 24, quote: true })
    expect(quote.ok).toBe(true)
    expect((quote.data as { hours: number }).hours).toBe(24)
    expect(quote.msg).toMatch(/^24h/)
    expect({ cash: co().cash, health: p.health }).toEqual(before)
  })

  test('getting out of jail puts you on open street outside the Hall of Justice, never inside a wall', () => {
    const city = buildCity()
    const b = buildingById('hall_of_justice')!
    const W = city.w
    const at = standable(b.door!.x, b.door!.y)
    expect(city.cells[at.y * W + at.x]).toBe(Cell.Open)
    expect(city.owner[at.y * W + at.x]).toBe(0)
    // And it can walk away: open street reaches well beyond a pocket.
    const seen = new Set([at.y * W + at.x])
    const queue = [at.y * W + at.x]
    while (queue.length && seen.size < 200) {
      const i = queue.shift()!
      for (const n of [i + 1, i - 1, i + W, i - W]) if (!seen.has(n) && city.cells[n] === Cell.Open && !city.owner[n]) (seen.add(n), queue.push(n))
    }
    expect(seen.size).toBeGreaterThanOrEqual(200)
    expect(Math.hypot(at.x - b.door!.x, at.y - b.door!.y)).toBeLessThan(12)
  })
})

describe('health and money', () => {
  test('without Oscar the whole hospital bill becomes company debt, billed once', async () => {
    const { act, p, co } = await setup('Hal')
    await act('land')
    p.health = 20
    const cash = co().cash
    expect((await act('hurt', { severity: 1, cause: 'hit' })).ok).toBe(true)
    expect(p.hospital).not.toBeNull()
    expect(co().debt).toBe(p.hospital!.bill)
    expect(co().cash).toBe(cash)
    // Hurt again while admitted: nothing more is billed.
    await act('hurt', { severity: 1, cause: 'hit' })
    expect(co().debt).toBe(p.hospital!.bill)
    expect((await act('teleport', { to: 'place', x: 100, y: 100 })).ok).toBe(false)
    expect((await act('skip', { activity: 'hospital' })).ok).toBe(true)
    expect(p.hospital).toBeNull()
    expect(p.health).toBeGreaterThanOrEqual(75)
  })

  test('Oscar: the deductible is paid from cash, the rest is covered, and it resets monthly', () => {
    const p = newPlayer('p', 'Ivy', randomLook('ivy'), 0, 100)
    const c = newCompany('c', p, 'Ivyco', 'x', 'idea', fallbackThesis('a consumer app'), 100)
    c.cash = 10_000
    const plan = HEALTH_PLANS.gold
    p.insurance.health = { plan: 'gold', deductibleLeft: plan.deductible, resets: 130, paidTo: 130 }
    const bill = hospitalBill(18)
    const first = payMedicalBill(p, c, bill, 101)
    expect(first.paid).toBe(plan.deductible)
    expect(first.covered).toBe(bill - plan.deductible)
    expect(c.cash).toBe(10_000 - plan.deductible)
    const second = payMedicalBill(p, c, bill, 102)
    expect(second.paid).toBe(0)
    expect(second.covered).toBe(bill)
    const later = payMedicalBill(p, c, bill, 131)
    expect(later.paid).toBe(plan.deductible)
    expect(c.debt).toBe(0)
    // With the company broke, the deductible it can't pay becomes its debt.
    c.cash = 100
    const broke = payMedicalBill(p, c, bill, 162)
    expect(broke.paid).toBe(100)
    expect(c.debt).toBe(plan.deductible - 100)
  })

  test('a premium is charged once on signing up, and the money game sends no bills after', async () => {
    const { world, act, p, co } = await setup('Pia')
    await act('land')
    const day = worldTime(Date.now()).day
    const cash = co().cash
    expect((await act('insure', { kind: 'health', plan: 'bronze' })).ok).toBe(true)
    expect(co().cash).toBe(cash - HEALTH_PLANS.bronze.premium)
    expect((await act('insure', { kind: 'health', plan: 'bronze' })).ok).toBe(false)
    world.billPlayer(p, day + 1)
    expect(co().cash).toBe(cash - HEALTH_PLANS.bronze.premium)
    world.billPlayer(p, day + 31)
    expect(co().cash).toBe(cash - HEALTH_PLANS.bronze.premium)
  })

  test('skipping time charges the company’s burn and the player’s bills for exactly those hours', () => {
    const p = newPlayer('p', 'Sam', randomLook('sam'), 0, 100)
    const c = newCompany('c', p, 'Burnly', 'burns', 'idea', fallbackThesis('b2b saas for logistics teams'), 100)
    c.cash = 100_000
    c.raised = 500_000
    c.rent = 7_200
    const burn = burnOf(c).total
    const res = skipHours(p, c, 10, 'wait', { rent: 3_000, day: 100 })
    expect(res.hours).toBe(10)
    // A game month is 30 days of DAY_START..DAY_END hours.
    const month = 30 * (DAY_END - DAY_START)
    expect(res.burn).toBe(Math.round((burn / month) * 10))
    expect(res.living).toBe(Math.round((3_000 / month) * 10))
    expect(c.cash).toBe(100_000 - res.burn - res.living)
    // A shift pays its wage for every hour worked.
    const before = c.cash
    const shift = skipHours(p, c, 8, 'work', { rent: 0, day: 100, wage: 30 })
    expect(shift.hours).toBe(8)
    expect(shift.earned).toBe(8 * 30)
    expect(c.cash).toBe(before + shift.earned - shift.burn)
  })
})

describe('the world', () => {
  test('a rebuild keeps players and companies, drops homes, offices and units, and runs once', () => {
    const store = new Store(':memory:')
    const old = newPlayer('p_old', 'Olga', randomLook('olga'), 0, 100)
    const c = newCompany('c_old', old, 'OldCo', 'old', 'idea', fallbackThesis('a consumer app'), 100)
    old.companyId = c.id
    old.home = 'u:somewhere:1:0'
    old.pos = { map: 'sf', x: 500, y: 500 }
    // Personal savings and medical debt from before the company was the only wallet.
    Object.assign(old, { cash: 1234, debt: 500, salary: 90_000 })
    // A save from before the flight and modules existed.
    const legacy = old as Partial<Player>
    delete legacy.intro
    delete legacy.ext
    c.office = 's:tower:3:1'
    c.seats = 6
    c.rent = 4200
    store.savePlayer('acct', old)
    store.saveCompany(c)
    store.saveUnit({ id: 'u:somewhere:1:0', tenant: { id: old.id, name: old.name }, furniture: [], rent: 2000 })
    const loner = newPlayer('p_loner', 'Lin', randomLook('lin'), 0, 100)
    Object.assign(loner, { cash: 777 })
    loner.intro.phase = 'done'
    store.savePlayer('acct2', loner)
    const w = new World(store)
    const p = w.players.get('p_old')!
    expect('cash' in p || 'debt' in p || 'salary' in p).toBe(false)
    expect(w.companies.get('c_old')!.cash).toBe(START_CASH + 1234)
    expect(w.companies.get('c_old')!.debt).toBe(500)
    // A landed player without a company gets one holding their savings.
    const l = w.players.get('p_loner')!
    expect(w.company(l)!.cash).toBe(777)
    expect('cash' in l).toBe(false)
    expect(p.home).toBeNull()
    expect(p.pos).toEqual(START_POS)
    expect(p.notice).toBeTruthy()
    expect(p.intro.phase).toBe('done')
    expect(p.ext).toEqual({})
    expect(w.companies.get('c_old')!.office).toBeNull()
    expect(w.companies.get('c_old')!.seats).toBe(0)
    expect(w.units.size).toBe(0)
    expect(store.meta('world_version')).toBe(String(WORLD_VERSION))
    // A second start on the same save changes nothing.
    const real = [...unitDirectory().values()].find((u) => u.kind === 'home' && !u.npc)!.id
    store.saveUnit({ id: real, tenant: { id: p.id, name: p.name }, furniture: [], rent: 2000 })
    p.home = real
    w.savePlayer(p)
    w.flush()
    const again = new World(store)
    expect(again.players.get('p_old')!.home).toBe(real)
    expect(again.companies.get('c_old')!.cash).toBe(START_CASH + 1234)
    expect(again.units.has(real)).toBe(true)
    // A home whose unit no longer exists (the block was re-lotted) ends, and they're told why.
    const gone = again.players.get('p_old')!
    delete gone.notice // read on their last join
    gone.home = 'u:no_such_building:1:0'
    gone.deposits[gone.home] = 1500
    again.savePlayer(gone)
    again.flush()
    const cash = again.companies.get('c_old')!.cash
    const third = new World(store)
    expect(third.players.get('p_old')!.home).toBeNull()
    expect(third.players.get('p_old')!.notice).toMatch(/lease ended/)
    expect(third.companies.get('c_old')!.cash).toBe(cash + 1500)
  })

  test('peer batches carry only nearby peers that changed, and who left', async () => {
    const a = await setup('Ann')
    const inbox2: ServerMsg[] = []
    const s2: Session = a.world.open({ send: (raw: string) => inbox2.push(JSON.parse(raw) as ServerMsg), data: { ip: '5.6.7.8' } } as never)
    await a.world.message(s2, JSON.stringify({ t: 'hello', key: 'b'.repeat(40) }))
    await a.world.message(s2, JSON.stringify({ t: 'create', name: 'Ben', look: {} }))
    const pos = (s: Session, x: number, y: number) => a.world.message(s, JSON.stringify({ t: 'pos', map: 'sf', x, y, dir: 0, pose: 'walk', ride: null, moving: true }))
    const batches = () => a.inbox.filter((m): m is Extract<ServerMsg, { t: 'pv' }> => m.t === 'pv')
    await pos(a.s, 100 * TILE, 100 * TILE)
    await pos(s2, 110 * TILE, 100 * TILE)
    a.world.peers()
    const first = batches().at(-1)!
    expect(first.reset).toBe(true)
    expect(first.up.map((e) => e[0])).toEqual([s2.player!])
    const e: PeerPos = first.up[0]!
    expect(e.length).toBe(10)
    expect(a.inbox.some((m) => m.t === 'peer' && m.id === s2.player)).toBe(true)
    // Nothing changed: no batch.
    const count = batches().length
    a.world.peers()
    expect(batches().length).toBe(count)
    // Ben walks past the radius: he is gone from Ann's view.
    s2.posTokAt = 0
    await pos(s2, 400 * TILE, 100 * TILE)
    a.world.peers()
    const last = batches().at(-1)!
    expect(last.gone).toEqual([s2.player!])
    expect(last.up.length).toBe(0)
    expect(last.seq).toBe(first.seq + 1)
  })
})
