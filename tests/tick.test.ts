// The tick's work spread out: saves written in budgeted slices never lose a row, routes across
// water are answered without a search, and a route searched a few milliseconds per tick still
// arrives at the same answer.
import { describe, expect, test } from 'bun:test'
import { randomLook } from '../src/engine/art/people'
import { buildCity } from '../src/worlds/sf/city'
import { newCompany, newPlayer } from '../src/worlds/sf/sim'
import { Store } from '../server/db'
import { store } from '../server/fta-core'
import { resetRouteBudget, streetRoute, warmPlaces } from '../server/fta-places'
import { fallbackThesis } from '../server/prompts'
import { World } from '../server/world'

describe('saves in slices', () => {
  test('a budgeted flush writes what fits and keeps the rest dirty; nothing is lost', () => {
    const db = new Store(':memory:')
    const w = new World(db)
    for (let i = 0; i < 60; i++) {
      const p = newPlayer(`p${i}`, `P${i}`, randomLook(`p${i}`), 0, 1)
      const c = newCompany(`c${i}`, p, `Co ${i}`, 'x', 'idea', fallbackThesis('a consumer app'), 1)
      p.companyId = c.id
      w.players.set(p.id, p)
      w.accountOf.set(p.id, 'acct')
      w.companies.set(c.id, c)
      w.savePlayer(p)
      w.saveCompany(c)
      store(w).put(`c:${c.id}`, { n: i })
    }
    w.flush(0)
    store(w).flush(0)
    expect(db.players().length).toBeLessThan(60)
    for (let i = 0; i < 200 && (db.players().length < 60 || db.companies().length < 60); i++) w.flush(1)
    store(w).flush()
    expect(db.players().length).toBe(60)
    expect(db.companies().length).toBe(60)
    const again = new World(db)
    expect(store(again).get<{ n: number }>('c:c59')?.n).toBe(59)
  })
})

describe('routes', () => {
  test('a route to an island is answered at once, and a budgeted route arrives over a few ticks', () => {
    buildCity()
    warmPlaces()
    const t = performance.now()
    expect(streetRoute([111, 102], [900, 900])).toBeNull() // sealed corner pocket: no route at all
    expect(performance.now() - t).toBeLessThan(25)
    let route: ReturnType<typeof streetRoute>
    let ticks = 0
    for (; ticks < 50; ticks++) {
      resetRouteBudget()
      route = streetRoute([30, 107], [160, 80], true)
      if (route !== undefined) break
    }
    expect(route!).not.toBeNull()
    expect(route!.pts.length).toBeGreaterThan(2)
    // The answer is cached: the same trip right away is free and identical.
    expect(streetRoute([30, 107], [160, 80], true)).toBe(route!)
  })
})
