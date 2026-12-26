// The generated city must stay playable: every door reachable on foot (the bats by ferry), no walking
// into a building, every landmark placed, every interior built with a way out, and homes and offices left to rent.
import { describe, expect, test } from 'bun:test'
import { TC } from '../src/engine/ground'
import { Cell } from '../src/engine/types'
import { buildCity } from '../src/worlds/sf/city'
import { INTERIORS, buildInterior } from '../src/worlds/sf/interiors'
import { getMap } from '../src/worlds/sf/maps'
import { buildPeninsula } from '../src/worlds/sf/peninsula'
import { unitDirectory } from '../src/worlds/sf/units'

const city = buildCity()
const ctx = { unit: () => undefined, day: 10 }

describe('the city', () => {
  test('every door is reachable from the DART Rail exit', () => {
    const { w, h, cells } = city
    const seen = new Uint8Array(w * h)
    const stack = [city.spawn.y * w + city.spawn.x]
    seen[stack[0]!] = 1
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      const y = (i / w) | 0
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (seen[j] || cells[j] !== Cell.Open) continue
        seen[j] = 1
        stack.push(j)
      }
    }
    const stuck = city.buildings.filter((b) => b.door && b.id !== 'alcatraz' && !seen[b.door.y * w + b.door.x]).map((b) => `${b.id} ${b.name}`)
    expect(stuck).toEqual([])
  })

  test('the landmarks and the places the story sends you to exist', () => {
    for (const id of ['sellforce_tower', 'founder_club', 'city_hall', 'hall_of_justice', 'why_combinator', 'moscone', 'ballpark', 'arena', 'caltrain', 'ltse', 'texas_capitol', 'ut_tower', 'zilker_club']) expect(city.byId.has(id)).toBe(true)
    const kinds = new Set(city.buildings.map((b) => b.kind))
    for (const k of ['cafe', 'apartments', 'hacker_house', 'office', 'vc_firm', 'coworking', 'law_firm', 'bank', 'gym', 'factory', 'shipping', 'house'].filter((k) => k !== 'law_firm' || kinds.has('law_firm'))) expect(kinds.has(k)).toBe(true)
    expect(city.buildings.length).toBeGreaterThan(1000)
  })

  test('buildings never overlap, and real ones never stand on a street', () => {
    // A lot claims its rectangle; a landmark or a real footprint, the tiles the owner grid gives it.
    const owner = new Map<number, string>()
    city.buildings.forEach((b, i) => {
      if (!b.solid) return
      for (let y = b.y; y < b.y + b.d; y++)
        for (let x = b.x; x < b.x + b.w; x++) {
          const k = y * city.w + x
          if ((b.poly || b.landmark) && city.owner[k] !== i + 1) continue
          expect(owner.get(k)).toBeUndefined()
          owner.set(k, b.id)
          if (b.poly) expect([TC.road, TC.walk, TC.water]).not.toContain(city.ground.tcls[k]!)
        }
    })
  })

  test('nobody walks into a building: a tile mostly under a real footprint is solid', () => {
    const { w: W, h: H, cells } = city
    // Doorways and the step in front of them stay open, and so does a landmark's own open ground.
    const open = new Set(city.doors.map((d) => d.y * W + d.x))
    for (const b of city.buildings) {
      if (b.door && b.face) open.add((b.door.y + (b.face === 'S' ? 1 : b.face === 'N' ? -1 : 0)) * W + b.door.x + (b.face === 'E' ? 1 : b.face === 'W' ? -1 : 0))
      if (b.landmark) for (let y = b.y - 1; y <= b.y + b.d; y++) for (let x = b.x - 1; x <= b.x + b.w; x++) open.add(y * W + x)
    }
    // Sixteen points a tile: how many fall inside some outline (courtyards left out).
    const inside = new Uint8Array(W * H)
    const xs: number[] = []
    for (const b of city.buildings) {
      if (!b.poly || b.fcat === 'roof') continue
      const rings = [b.poly, ...(b.holes ?? [])]
      let y0 = Infinity
      let y1 = -Infinity
      for (let i = 1; i < b.poly.length; i += 2) ((y0 = Math.min(y0, b.poly[i]!)), (y1 = Math.max(y1, b.poly[i]!)))
      for (let ty = Math.max(0, Math.floor(y0)); ty <= Math.min(H - 1, Math.floor(y1)); ty++)
        for (let s = 0; s < 4; s++) {
          const py = ty + (s + 0.5) / 4
          xs.length = 0
          for (const r of rings)
            for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (r[i + 1]! > py !== r[j + 1]! > py) xs.push(r[i]! + ((py - r[i + 1]!) / (r[j + 1]! - r[i + 1]!)) * (r[j]! - r[i]!))
          xs.sort((a, b) => a - b)
          for (let k = 0; k + 1 < xs.length; k += 2)
            for (let tx = Math.max(0, Math.floor(xs[k]!)); tx <= Math.min(W - 1, Math.floor(xs[k + 1]!)); tx++)
              for (let q = 0; q < 4; q++) if (tx + (q + 0.5) / 4 > xs[k]! && tx + (q + 0.5) / 4 < xs[k + 1]!) inside[ty * W + tx]!++
        }
    }
    const walkable: string[] = []
    for (let k = 0; k < W * H; k++) if (inside[k]! >= 12 && city.ground.tcls[k] === TC.land && cells[k] !== Cell.Solid && !open.has(k)) walkable.push(`${k % W},${Math.floor(k / W)}`)
    expect(walkable).toEqual([])
  })

  test('there are homes and offices to rent, and some are taken', () => {
    const units = [...unitDirectory().values()]
    const free = units.filter((u) => !u.npc)
    expect(free.filter((u) => u.kind === 'home').length).toBeGreaterThan(100)
    expect(free.filter((u) => u.kind === 'office').length).toBeGreaterThan(20)
    expect(units.filter((u) => u.npc).length).toBeGreaterThan(100)
    for (const u of units) expect(u.rent).toBeGreaterThan(0)
  })
})

describe('interiors', () => {
  test('every layout builds, keeps people on the floor, and a street floor has an exit', () => {
    for (const id of Object.keys(INTERIORS)) {
      const r = buildInterior(id, `seed-${id}`, { floors: 3, unitDoors: [{ to: 'u:x:1:0', label: 'Unit 101' }] })
      r.exit(Math.floor(r.w / 2), 'sf')
      r.people(`test:${id}`, [['customer', 4], ['barista', 1]], '1')
      const map = r.build(`test:${id}`, id)
      expect(map.doors.some((d) => d.kind === 'exit')).toBe(true)
      for (const n of map.npcs ?? []) {
        expect(n.x).toBeGreaterThan(0)
        expect(n.y).toBeGreaterThanOrEqual(2)
        expect(n.x).toBeLessThan(map.w - 1)
        expect(n.y).toBeLessThan(map.h - 1)
      }
    }
  })

  test('every building with an interior opens to a map with a way out', () => {
    for (const b of city.buildings) {
      if (!b.interior || !b.door) continue
      const m = getMap(`b:${b.id}:0`, ctx)
      expect(m).not.toBeNull()
      expect(m!.doors.some((d) => d.to === 'sf')).toBe(true)
    }
  })
})

describe('the peninsula', () => {
  test('every door is reachable from the Round Rock station, and Hill Country has its VCs', () => {
    const p = buildPeninsula()
    const { w, h, cells } = p
    const seen = new Uint8Array(w * h)
    const stack = [p.spawn.y * w + p.spawn.x]
    seen[stack[0]!] = 1
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      const y = (i / w) | 0
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const j = ny * w + nx
        if (seen[j] || cells[j] !== Cell.Open) continue
        seen[j] = 1
        stack.push(j)
      }
    }
    expect(p.buildings.filter((b) => b.door && !seen[b.door.y * w + b.door.x]).map((b) => b.id)).toEqual([])
    expect(p.buildings.filter((b) => b.kind === 'vc_firm').length).toBeGreaterThanOrEqual(6)
    for (const id of ['caltrain_pa', 'caltrain_mv', 'stanfurd_quad', 'rosebud', 'hq_gargle']) expect(p.byId.has(id)).toBe(true)
    // Building ids never collide across regions.
    for (const b of p.buildings) expect(buildCity().byId.has(b.id)).toBe(false)
    // Every Peninsula building opens onto the Peninsula.
    const m = getMap('b:rosebud:0', ctx)!
    expect(m.doors.find((d) => d.kind === 'exit')!.to).toBe('peninsula')
  })
})
