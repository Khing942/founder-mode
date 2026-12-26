// Zillow's listings are a wire contract with the page: one listing per building with its units
// under it, prices that match the free units, filters that hold, and a unit someone rents never
// offered as free.
import { describe, expect, test } from 'bun:test'
import { homeDetail, listHomes } from '../server/housing'
import type { World } from '../server/world'
import type { Player } from '../src/shared/model'

const world = (taken: string[] = []) => ({ units: new Map(taken.map((id) => [id, { id, tenant: { id: 'someone', name: 'Someone' }, furniture: [] }])) }) as unknown as World
const me = { id: 'me' } as Player

describe('homes', () => {
  test('one listing per building, its units its own, prices from the free units', () => {
    const { buildings, total } = listHomes(world(), me, null, { kind: 'home', limit: 50 }, 3)
    expect(buildings.length).toBeGreaterThan(10)
    expect(total).toBeGreaterThanOrEqual(buildings.length)
    expect(new Set(buildings.map((b) => b.id)).size).toBe(buildings.length)
    for (const b of buildings) {
      expect(b.units.length).toBeGreaterThan(0)
      for (const u of b.units) {
        expect(u.id.split(':')[1]).toBe(b.id)
        expect(u.free).toBe(true)
      }
      expect(b.priceMin).toBe(Math.min(...b.units.map((u) => u.rent)))
      expect(b.priceMin).toBeLessThanOrEqual(b.priceMax)
      expect(b.pros.length + b.cons.length).toBeGreaterThan(0)
    }
  })

  test('filters hold: rent, bedrooms, the map area', () => {
    const cheap = listHomes(world(), me, null, { kind: 'home', max: 2000, limit: 100 }, 3).buildings
    for (const b of cheap) expect(b.units.some((u) => u.rent <= 2000)).toBe(true)
    const big = listHomes(world(), me, null, { kind: 'home', beds: 2, limit: 100 }, 3).buildings
    for (const b of big) expect(b.units.some((u) => u.beds >= 2)).toBe(true)
    const box: [number, number, number, number] = [1100, 600, 1300, 800]
    for (const b of listHomes(world(), me, null, { kind: 'home', bbox: box, limit: 200 }, 3).buildings) {
      expect(b.x >= box[0] && b.x <= box[2] && b.y >= box[1] && b.y <= box[3]).toBe(true)
    }
  })

  test('a unit someone rents is never listed as free', () => {
    const first = listHomes(world(), me, null, { kind: 'home', limit: 1 }, 3).buildings[0]!
    const unit = first.units[0]!.id
    const after = homeDetail(world([unit]), me, null, first.id, 3)!
    expect(after.units.find((u) => u.id === unit)!.free).toBe(false)
    expect(after.free).toBe(first.free - 1)
    const again = listHomes(world([unit]), me, null, { kind: 'home', limit: 200 }, 3).buildings.find((b) => b.id === first.id)
    expect(again?.units.some((u) => u.id === unit) ?? false).toBe(false)
  })
})
