// The money game's money through the real message handler: every upgrade can be reached and is charged
// exactly once at the price shown, nothing is bought without the cash or what it needs, a ladder step
// moves you into a real place, selling pays only in person and once per buyer, investors keep their
// cooldown and the wait between rounds, and revenue and the offline catch-up land as the rules say.
import { beforeAll, describe, expect, test } from 'bun:test'
import type { ServerMsg } from '../src/shared/protocol'
import { worldTime } from '../src/shared/clock'
import { CHANNELS, ROUNDS, type SellOpen, type SellResult, type TycoonView, UPGRADES } from '../src/shared/tycoon'
import { Store } from '../server/db'
import { type Session, World } from '../server/world'

let world: World
let s: Session
const inbox: ServerMsg[] = []
let nextId = 1

beforeAll(async () => {
  world = new World(new Store(':memory:'))
  s = world.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.5' } } as never)
  await world.message(s, JSON.stringify({ t: 'hello', key: 't'.repeat(40) }))
  await world.message(s, JSON.stringify({ t: 'create', name: 'Tia', look: {} }))
})

async function act(a: string, p: Record<string, unknown> = {}) {
  const id = nextId++
  // The socket's 40-a-second limit is the page's business; the test drives the handler directly.
  s.msgs = []
  await world.message(s, JSON.stringify({ t: 'act', id, a, p }))
  const res = inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
  if (!res) throw new Error(`no response to ${a}`)
  return res
}

const me = () => world.players.get(s.player!)!
const co = () => world.company(me())!
const cash = () => co().cash
const view = async () => (await act('tycoon_view')).data as TycoonView
const state = () => co().ext.tycoon as { upgrades: Record<string, number>; channels: Record<string, number>; lastAt: number; cooldown: number; round: number; lastRoundAt?: number }

describe('the money game', () => {
  test('nothing runs before there is a company, then one click builds a live site', async () => {
    expect((await act('tycoon_site')).ok).toBe(false)
    expect((await act('idea', { chip: 1 })).ok).toBe(true)
    const r = await act('tycoon_site')
    expect(r.ok).toBe(true)
    const v = await view()
    expect(v.site).not.toBeNull()
    expect(v.sale).toBeGreaterThan(0)
    expect(v.channels.find((c) => c.id === 'seo')!.level).toBe(1)
    expect(v.perSec).toBeGreaterThan(0)
  })

  test('a channel costs exactly what it shows, and not at all without the cash', async () => {
    const v = await view()
    const x = v.channels.find((c) => c.id === 'x')!
    co().cash = 1000
    const before = cash()
    expect((await act('tycoon_channel', { id: 'x' })).ok).toBe(true)
    expect(Math.round(before - cash())).toBe(x.cost)
    co().cash = 10
    const lv = state().channels.reddit ?? 0
    expect((await act('tycoon_channel', { id: 'reddit' })).ok).toBe(false)
    expect(cash()).toBe(10)
    expect(state().channels.reddit ?? 0).toBe(lv)
  })

  test('ladders go one step at a time, a step moves you into a real place, and locked things need what opens them', async () => {
    co().cash = 1e7
    const r = await act('tycoon_upgrade', { id: 'home_studio' })
    expect(r.ok).toBe(false)
    expect(state().upgrades.home_studio ?? 0).toBe(0)
    expect((await act('tycoon_upgrade', { id: 'senior_engineer' })).ok).toBe(false)
    expect(state().upgrades.senior_engineer ?? 0).toBe(0)
    const sale = (await view()).sale
    expect((await act('tycoon_upgrade', { id: 'home_room' })).ok).toBe(true)
    expect(me().home).toBeTruthy()
    expect((await view()).sale).toBeGreaterThan(sale)
    expect((await act('tycoon_upgrade', { id: 'wework' })).ok).toBe(true)
    expect(co().office).toBeTruthy()
  })

  test('selling: in person only, once per buyer, paid what it showed, one pitch at a time', async () => {
    const day = worldTime(Date.now()).day
    // Out in the street, where the crowd is.
    s.map = 'sf'
    const key = (n: number) => `c|${world.owner(me())}|${day}|3|3|${n}`
    // Someone from your phone's contacts isn't in front of you.
    expect((await act('tycoon_sell_open', { npc: 'ag|someone|0|customer' })).ok).toBe(false)
    // Saying something before walking up to them does nothing.
    expect((await act('tycoon_sell', { npc: key(0), pick: 0 })).ok).toBe(false)
    let sold = 0
    for (let n = 0; n < 30 && !sold; n++) {
      // A fresh place each time, so the odds don't fall while the test looks for its one sale.
      ;(co().ext.tycoon as { areas?: unknown }).areas = {}
      const o = await act('tycoon_sell_open', { npc: key(n) })
      if (!o.ok) {
        // Some of the crowd are investors who don't buy: try the next person.
        expect(o.msg).toContain('invests rather than buys')
        continue
      }
      const open = o.data as SellOpen
      expect(open.options.length).toBe(3)
      expect(open.value).toBeGreaterThan(0)
      // The page doesn't know which line is best: try each in turn across people.
      const before = cash()
      const res = await act('tycoon_sell', { npc: key(n), pick: n % 3 })
      if (!res.ok) {
        expect(res.msg).toContain('One pitch')
        await new Promise((r) => setTimeout(r, 1600))
        continue
      }
      const r = res.data as SellResult
      if (r.sold) {
        sold++
        expect(r.amount).toBeCloseTo(open.value, 1)
        expect(cash() - before).toBeCloseTo(r.amount, 1)
        // A buyer doesn't buy twice.
        expect((await act('tycoon_sell_open', { npc: key(n) })).ok).toBe(false)
      } else expect(cash()).toBe(before)
      await new Promise((r) => setTimeout(r, 1600))
    }
    expect(sold).toBe(1)
  }, 60_000)

  test('every upgrade can be reached, is charged exactly its shown price once, and lifts the numbers', async () => {
    co().cash = 1e15
    const start = await view()
    // Buy whatever is open and cheapest until nothing one-time is left and every ladder has its next rank.
    for (let guard = 0; guard < 400; guard++) {
      const v = await view()
      const open = v.upgrades.filter((u) => !u.owned && !u.locked)
      const left = v.upgrades.filter((u) => !u.owned && (!UPGRADES.find((d) => d.id === u.id)!.repeat || u.level < 3))
      if (!left.length) break
      const u = open.filter((x) => left.some((l) => l.id === x.id)).sort((a, b) => a.cost - b.cost)[0]
      expect(u).toBeDefined()
      const before = cash()
      const r = await act('tycoon_upgrade', { id: u!.id })
      expect(r.ok).toBe(true)
      expect(Math.round(before - cash())).toBe(u!.cost)
    }
    const end = await view()
    for (const d of UPGRADES) expect(state().upgrades[d.id] ?? 0).toBeGreaterThan(0)
    // One-time things can't be bought twice.
    const once = UPGRADES.find((d) => !d.repeat)!
    const before = cash()
    expect((await act('tycoon_upgrade', { id: once.id })).ok).toBe(false)
    expect(cash()).toBe(before)
    // Everything it does shows up.
    expect(end.perSec).toBeGreaterThan(start.perSec * 10)
    expect(end.perks.productivity).toBeGreaterThan(start.perks.productivity)
    expect(end.perks.pitch).toBeGreaterThan(0)
    expect(end.perks.cheque).toBeGreaterThan(0)
    expect(end.perks.speed).toBeGreaterThan(0)
    expect(end.perks.away).toBeGreaterThan(start.perks.away)
    expect(end.sale).toBeGreaterThan(start.sale * 100)
    // Every channel too.
    for (const c of CHANNELS) expect((await act('tycoon_channel', { id: c.id })).ok).toBe(true)
  })

  test('investors: a pass means a cooldown, a round means a wait before the next', async () => {
    const r0 = ROUNDS[state().round]!
    // A fake investor in person is refused, and costs nothing.
    expect((await act('tycoon_pitch', { investor: 'nobody-here' })).ok).toBe(false)
    let raised = false
    for (let i = 0; i < 40 && !raised; i++) {
      state().cooldown = 0
      const before = cash()
      const r = await act('tycoon_pitch')
      if (r.ok) {
        raised = true
        expect(cash()).toBeGreaterThan(before)
        expect(state().round).toBe(ROUNDS.indexOf(r0) + 1)
      } else expect(cash()).toBe(before)
    }
    expect(raised).toBe(true)
    // The next round waits its minutes since this one, however good the numbers.
    const next = ROUNDS[state().round]!
    if (next.after > 0) {
      state().cooldown = 0
      const r = await act('tycoon_pitch')
      expect(r.ok).toBe(false)
      expect(r.msg).toContain('min')
    }
  })

  test('revenue lands each tick, and the catch-up after a long absence is capped', async () => {
    const v = await view()
    const st = state()
    st.lastAt = Date.now() - 3000
    const before = cash()
    ;(world as unknown as { tickInner(): void }).tickInner()
    // Up to five seconds' worth a tick (the hiccup cap), never more.
    expect(cash() - before).toBeGreaterThan(0)
    expect(cash() - before).toBeLessThanOrEqual(v.perSec * 5 * 1.01 + 1)
    // Away for two days: at most eight hours, at the away share.
    st.lastAt = Date.now() - 48 * 3600_000
    const b2 = cash()
    const mod = (await import('../server/kit')).modules().find((m) => m.name === 'tycoon')!
    mod.joined!(world, me(), s)
    expect(cash() - b2).toBeLessThanOrEqual(v.perSec * 8 * 3600 * v.perks.away * 1.01)
    expect(cash() - b2).toBeGreaterThan(0)
  })
})
