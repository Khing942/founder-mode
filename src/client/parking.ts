// Cars parked along the kerb, the way the city's streets are lined: packed in the avenues and the
// neighbourhoods, sparse downtown, never on freeways, bridges or car-free Elm Street. Each
// one keeps clear of corners and crosswalks, the doors of shops, offices and landmarks (loading, and
// where a Waymo pulls up), fire hydrants and bus stops, sliding along the kerb a little to find a gap.
// Houses get no clearance: a 25-foot lot is about a tile, and the city parks between the garages.
// Pure: the same chunk always parks the same cars, so they're there when you come back.
import { hash01 } from '../engine/math'
import type { Segment } from '../engine/ground'
import { type GameMap, TILE } from '../engine/types'
import type { City } from '../worlds/sf/city'
import type { District } from '../worlds/sf/geo'
import { fits } from './physics'
import { footprint } from './vehicle'

export interface KerbCar {
  model: string
  x: number
  y: number
  h: number
  variant: number
}

/** The chance a kerb slot (one every SLOT tiles, each side) holds a car, by neighbourhood. */
const RATE: Record<District['character'], number> = {
  residential: 0.42,
  mixed: 0.3,
  industrial: 0.22,
  soma: 0.18,
  campus: 0.16,
  park: 0.1,
  downtown: 0.06,
  port: 0.06,
  waterfront: 0.06,
}
const SLOT = 3.5 * TILE
const SHIFTS = [0, TILE, -TILE, 2 * TILE, -2 * TILE]
const PRIVATE = ['model3', 'modely', 'prius', 'cybertruck', 'model3', 'prius'] as const
/** No parking on these: freeways and decks, alleys, and streets closed to private cars. */
const NO_STYLE = new Set(['highway', 'bridge', 'alley'])
const NO_KIND = new Set(['transit', 'motorway', 'trunk', 'motorway_link', 'trunk_link'])
const NO_NAME = /^Elm Street$/ // Deep Ellum is closed to cars on weekends

const HOMES = new Set(['house', 'apartments', 'hacker_house', 'annex'])

/** Tiles that must stay clear, per city: the doors of everything but homes, and fire hydrants. */
const clearOf = new WeakMap<City, { doors: Set<number>; hydrants: Set<number> }>()
function keepClear(city: City) {
  let k = clearOf.get(city)
  if (!k) {
    const doors = new Set<number>()
    for (const b of city.buildings) if (b.door && !HOMES.has(b.kind)) doors.add(b.door.y * city.w + b.door.x)
    const hydrants = new Set<number>()
    for (const p of city.props) if (p.kind === 'fire_hydrant') hydrants.add(p.y * city.w + p.x)
    clearOf.set(city, (k = { doors, hydrants }))
  }
  return k
}

export function canPark(s: Segment): boolean {
  const r = s.road
  return !NO_STYLE.has(r.style) && !NO_KIND.has(r.kind ?? '') && !NO_NAME.test(r.name ?? '') && r.w >= 1.6
}

/** Distance from (x, y) to a segment, px. */
function toSegment(s: Segment, x: number, y: number): number {
  const dx = s.bx - s.ax
  const dy = s.by - s.ay
  const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / (s.len * s.len || 1)))
  return Math.hypot(x - (s.ax + dx * t), y - (s.ay + dy * t))
}

/**
 * Where cars park in the box [x0, x1) x [y0, y1) (px), along every street that allows it.
 * `stops` are bus and cable car stops (px) to keep clear of.
 */
export function kerbParking(city: City, map: GameMap, x0: number, y0: number, x1: number, y1: number, stops: readonly { x: number; y: number }[] = []): KerbCar[] {
  const g = city.ground
  const out: KerbCar[] = []
  const clear = keepClear(city)
  const inBox = (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1
  // Is any listed tile inside the rectangle along [a0, a1] x across [c0, c1] from (px, py)?
  const any = (set: Set<number>, px: number, py: number, ux: number, uy: number, nx: number, ny: number, a0: number, a1: number, c0: number, c1: number) => {
    for (let a = a0; a <= a1; a += TILE / 2)
      for (let c = c0; c <= c1; c += TILE / 2) {
        const tx = Math.floor((px + ux * a + nx * c) / TILE)
        const ty = Math.floor((py + uy * a + ny * c) / TILE)
        if (set.has(ty * city.w + tx)) return true
      }
    return false
  }
  for (const s of g.segmentsIn(x0, y0, x1, y1)) {
    if (!canPark(s)) continue
    const r = s.road
    const ux = (s.bx - s.ax) / s.len
    const uy = (s.by - s.ay) / s.len
    const kerb = (r.w / 2) * TILE
    // Traffic keeps to its lane (or the middle of a narrow or one-way street); a parked car stays clear of it.
    const lane = r.oneway || (r.w < 2 && r.style === 'street') ? 0 : Math.max(12, (r.w * TILE) / 4)
    // Other roads near this one; the crossing ones make corners (a parallel carriageway of a divided road doesn't).
    const others = g.segmentsIn(Math.min(s.ax, s.bx) - 6 * TILE, Math.min(s.ay, s.by) - 6 * TILE, Math.max(s.ax, s.bx) + 6 * TILE, Math.max(s.ay, s.by) + 6 * TILE).filter((o) => o.road !== r)
    const crossing = others.filter((o) => Math.abs(((o.bx - o.ax) * ux + (o.by - o.ay) * uy) / (o.len || 1)) < 0.85)
    const slots = Math.floor(s.len / SLOT)
    for (let i = 0; i < slots; i++) {
      const t0 = (i + 0.5) * SLOT
      for (let side = -1; side <= 1; side += 2) {
        const px0 = s.ax + ux * t0
        const py0 = s.ay + uy * t0
        if (!inBox(px0, py0)) continue
        const rate = RATE[city.districtAt(px0 / TILE, py0 / TILE)?.character ?? 'mixed'] ?? 0.2
        const h = hash01(Math.round(px0), Math.round(py0), side + 17)
        if (h >= rate) continue
        const pick = hash01(Math.round(px0), Math.round(py0), side + 23)
        const model = pick > 0.96 ? 'waymo' : PRIVATE[Math.floor(pick * 1000) % PRIVATE.length]!
        const [len, wid] = footprint(model)
        // On the right-hand side a car faces the way that side's traffic goes; one-way streets all face along.
        const hd = Math.atan2(uy, ux) + (side < 0 && !r.oneway ? Math.PI : 0)
        const nx = -uy * side
        const ny = ux * side
        // Half on the sidewalk, the way people park here; failing that (wide streets), in the road at the kerb.
        // Either way 20 px clear of the lane's middle plus half a car, so traffic (it stops 2 px short of
        // anything solid) never queues behind a parked car.
        const clearOfLane = lane + 20 + wid / 2
        const offs = [Math.max(kerb + 0.25 * TILE, clearOfLane), Math.max(kerb - wid / 2 + 4, clearOfLane)]
        // Slide along the kerb to dodge a driveway, a hydrant or a tree.
        let placed: KerbCar | null = null
        for (const shift of SHIFTS) {
          const t = t0 + shift
          if (t < len / 2 || t > s.len - len / 2) continue
          const px = s.ax + ux * t
          const py = s.ay + uy * t
          // Clear of corners and crosswalks: the car's end stays past the crosswalk and its red kerb.
          if (crossing.some((o) => toSegment(o, px, py) < (o.road.w / 2 + 1.2) * TILE + len / 2)) continue
          // Clear of bus stops, where a bus pulls in to the kerb.
          if (stops.some((st) => Math.hypot(st.x - px, st.y - py) < 4 * TILE)) continue
          for (const off of offs[1] < offs[0] ? offs : offs.slice(0, 1)) {
            const mx = px + nx * off
            const my = py + ny * off
            if (!fits(map, mx, my, hd, len, wid * 0.8)) continue
            // Never standing on another road: a slip lane, a service lane, the old highway beside a street.
            if (others.some((o) => toSegment(o, mx, my) < (o.road.w / 2) * TILE + wid / 2)) continue
            // Not across a shop's or an office's door (loading, and where a Waymo pulls up), no hydrant at the kerb.
            if (any(clear.doors, mx, my, ux, uy, nx, ny, -len / 2 - 0.5 * TILE, len / 2 + 0.5 * TILE, -wid / 2, 3 * TILE)) continue
            if (any(clear.hydrants, mx, my, ux, uy, nx, ny, -len / 2 - TILE, len / 2 + TILE, -wid / 2, 1.5 * TILE)) continue
            if (out.some((p) => Math.hypot(p.x - mx, p.y - my) < len + 6)) continue
            placed = { model, x: mx, y: my, h: hd, variant: Math.floor(hash01(Math.round(py), 2) * 5) }
            break
          }
          if (placed) break
        }
        if (placed) out.push(placed)
      }
    }
  }
  return out
}
