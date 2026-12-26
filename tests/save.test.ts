// Browser saves: the server export must carry the whole character, importing must restore it
// without taking over another founder's company, and a damaged save must be refused untouched.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ServerMsg } from '../src/shared/protocol'
import { checkSave, SAVE_APP, SAVE_VERSION, type GameSave } from '../src/shared/save'
import { buildCity } from '../src/worlds/sf/city'
import { Store } from '../server/db'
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

function client(w: World) {
  const inbox: ServerMsg[] = []
  const s = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '1.2.3.4' } } as never)
  let id = 1
  const act = async (a: string, p: Record<string, unknown> = {}) => {
    const n = id++
    await w.message(s, JSON.stringify({ t: 'act', id: n, a, p }))
    return inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === n)!
  }
  const send = (m: Record<string, unknown>) => w.message(s, JSON.stringify(m))
  const joined = () => inbox.filter((m): m is Extract<ServerMsg, { t: 'joined' }> => m.t === 'joined').at(-1)
  return { s, inbox, act, send, joined }
}

async function founder(w: World, key: string, name: string, company: string) {
  const c = client(w)
  await c.send({ t: 'hello', key: key.repeat(40).slice(0, 40) })
  await c.send({ t: 'create', name, look: {} })
  expect((await c.act('company_create', { name: company, oneLiner: 'Dispatch for the port', idea: 'Software for logistics dispatchers at the Port of Dallas.' })).ok).toBe(true)
  expect((await c.act('land')).ok).toBe(true)
  return c
}

describe('anonymous saves', () => {
  test('a save carries the whole founder and restores in a fresh world', async () => {
    const store = new Store(':memory:')
    const w = new World(store)
    const a = await founder(w, 's', 'Ada', 'DockLoop')
    const p = w.players.get(a.s.player!)!
    const co = w.company(p)!
    co.cash = 12_345
    co.reputation = 77
    p.story.step = 4
    p.story.flags.choice = 'trust_victoria'
    p.contacts.push({ key: 'li|marcus', name: 'Marcus Reed', role: 'Cofounder', where: 'Dallas', met: Date.now() })
    p.items.push({ id: 'laptop', qty: 1 })
    p.pos = { map: 'sf', x: 444, y: 555 }
    w.saveMemory(co.id, 'li|marcus', { met: 2, trust: 60, notes: ['met at dinner'], deals: [], history: [] })

    const exp = await a.act('save_export')
    expect(exp.ok).toBe(true)
    const save = (exp.data as { save: GameSave }).save
    expect(checkSave(save).ok).toBe(true)
    expect(save.company?.cash).toBe(12_345)
    expect(save.memories?.some((m) => m.npc === 'li|marcus')).toBe(true)

    const restarted = new World(new Store(':memory:'))
    const b = client(restarted)
    await b.send({ t: 'hello', key: 'r'.repeat(40) })
    await b.send({ t: 'save_restore', save })
    const j = b.joined()!
    expect(j.me.id).toBe(p.id)
    expect(j.me.story.step).toBe(4)
    expect(j.me.story.flags.choice).toBe('trust_victoria')
    expect(j.me.items.some((i) => i.id === 'laptop')).toBe(true)
    expect(j.me.contacts.some((c) => c.name === 'Marcus Reed')).toBe(true)
    expect(j.me.pos).toEqual({ map: 'sf', x: 444, y: 555 })
    expect(j.company?.name).toBe('DockLoop')
    expect(j.company?.cash).toBe(12_345)
    expect(j.company?.reputation).toBe(77)
    expect([...restarted.players.keys()]).toEqual([p.id])
  })

  test('import replaces the selected founder without taking another founder’s company', async () => {
    const w = new World(new Store(':memory:'))
    const a = await founder(w, 'a', 'Ada', 'DockLoop')
    const b = await founder(w, 'b', 'Ben', 'OtherCo')
    const pa = w.players.get(a.s.player!)!
    w.company(pa)!.cash = 9_876
    pa.story.flags.choice = 'back_marcus'
    const save = ((await a.act('save_export')).data as { save: GameSave }).save

    const before = w.company(w.players.get(b.s.player!)!)!.id
    const r = await b.act('save_import', { save })
    expect(r.ok).toBe(true)
    const pb = w.players.get(b.s.player!)!
    const cb = w.company(pb)!
    expect(pb.name).toBe('Ada 2') // another founder already uses Ada
    expect(pb.story.flags.choice).toBe('back_marcus')
    expect(cb.id).not.toBe(before)
    expect(cb.id).not.toBe(w.company(pa)!.id)
    expect(cb.founders).toEqual([pb.id])
    expect(cb.cash).toBe(9_876)
    expect(w.company(pa)!.founders).toEqual([pa.id])

    // A damaged or newer save is refused without touching progress.
    const damaged = await b.act('save_import', { save: { app: SAVE_APP, version: SAVE_VERSION, player: null } })
    expect(damaged.ok).toBe(false)
    expect(w.company(pb)!.cash).toBe(9_876)
    const newer = await b.act('save_import', { save: { ...save, version: SAVE_VERSION + 1 } })
    expect(newer.ok).toBe(false)
    expect(w.company(pb)!.cash).toBe(9_876)
  })

  test('restoring the same anonymous account replaces its founder, not a duplicate', async () => {
    const store = new Store(':memory:')
    const w = new World(store)
    const a = await founder(w, 't', 'Ada', 'DockLoop')
    const p = w.players.get(a.s.player!)!
    w.company(p)!.cash = 4_321
    const save = ((await a.act('save_export')).data as { save: GameSave }).save
    w.close(a.s)
    w.company(p)!.cash = 1

    const b = client(w)
    await b.send({ t: 'hello', key: 't'.repeat(40) })
    await b.send({ t: 'save_restore', save })
    expect(b.joined()!.me.id).toBe(p.id)
    expect(w.company(p)!.cash).toBe(4_321)
    expect([...w.players.keys()]).toEqual([p.id])
  })
})
