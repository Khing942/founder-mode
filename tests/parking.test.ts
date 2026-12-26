// Car theft is the game's namesake: the city's kerbs must have cars to steal. A filter that matched
// every street (#14429's corner check read the coarse road buckets) left whole neighbourhoods with none
// and nothing failed. This holds the line: cars in the residential neighbourhoods, fewer downtown, and none
// on freeways, bridges, or car-free Elm Street.
import { describe, expect, test } from 'bun:test'
import { canPark, kerbParking } from '../src/client/parking'
import { TILE } from '../src/engine/types'
import { buildCity } from '../src/worlds/sf/city'
import { getMap } from '../src/worlds/sf/maps'

const city = buildCity()
const map = getMap('sf', { unit: () => undefined, day: 0 })!
const CHUNK = 16 * TILE

/** Cars parked in the 5x5 chunks around a tile. */
function around(tx: number, ty: number) {
  const cx = Math.floor((tx * TILE) / CHUNK)
  const cy = Math.floor((ty * TILE) / CHUNK)
  const cars = []
  for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) cars.push(...kerbParking(city, map, x * CHUNK, y * CHUNK, (x + 1) * CHUNK, (y + 1) * CHUNK))
  return cars
}
const inDistrict = (name: RegExp) => {
  const b = city.buildings.find((x) => x.door && name.test(city.districtAt(x.door.x, x.door.y)?.name ?? ''))!
  return around(b.door!.x, b.door!.y)
}

describe('kerb parking', () => {
  test('the neighbourhoods have cars at the kerb, more in the avenues than downtown', () => {
    const soco = around(city.byId.get('fs_houndstooth')!.door!.x, city.byId.get('fs_houndstooth')!.door!.y)
    const east = inDistrict(/^Old East Dallas$/)
    const hills = inDistrict(/^Preston Hollow$/)
    // The heart of Downtown Dallas: its office towers, not the residential blocks past I-30.
    const downtown = around(126, 110)
    expect(soco.length).toBeGreaterThan(30)
    expect(east.length).toBeGreaterThan(30)
    expect(hills.length).toBeGreaterThan(60)
    expect(downtown.length).toBeLessThan(hills.length / 2)
  })

  test('never on a freeway, a bridge or car-free Elm Street', () => {
    const roads = city.ground.segmentsIn(0, 0, city.w * TILE, city.h * TILE)
    expect(roads.filter((s) => s.road.style === 'highway' || s.road.style === 'bridge').every((s) => !canPark(s))).toBe(true)
    // The surface roads closed to parking: every car near one is parked on another road (the road whose
    // middle it's nearest).
    const toSeg = (s: (typeof roads)[number], x: number, y: number) => {
      const dx = s.bx - s.ax
      const dy = s.by - s.ay
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / (s.len * s.len || 1)))
      return Math.hypot(x - (s.ax + dx * t), y - (s.ay + dy * t))
    }
    const closed = roads.filter((s) => s.road.name === 'Elm Street')
    expect(closed.length).toBeGreaterThan(0)
    let checked = 0
    for (const s of closed) {
      expect(canPark(s)).toBe(false)
      const mx = (s.ax + s.bx) / 2
      const my = (s.ay + s.by) / 2
      for (const c of kerbParking(city, map, mx - CHUNK / 2, my - CHUNK / 2, mx + CHUNK / 2, my + CHUNK / 2)) {
        let on = s
        for (const o of city.ground.segmentsIn(c.x - 4 * TILE, c.y - 4 * TILE, c.x + 4 * TILE, c.y + 4 * TILE)) if (toSeg(o, c.x, c.y) < toSeg(on, c.x, c.y)) on = o
        checked++
        expect(canPark(on)).toBe(true)
      }
    }
    expect(checked).toBeGreaterThan(0)
  })
})
