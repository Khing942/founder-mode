// Street life's regulars: where Dallas's joggers, dog walkers, cyclists, buskers and their crowds, tourists,
// laptop techies and food-truck queues are, and when they're out (how busy each kind of district is by the
// hour is people.ts's busyness). Shared by the page (which moves everyone) and the server (which rebuilds
// whoever you talk to from their key), so both sides see the same people.

import { hash01, hashStr } from '../../engine/math'
import { Cell, type NpcSpawn } from '../../engine/types'
import type { City } from './city'
import { streetExit } from './maps'

export type RegularKind = 'jog' | 'dog' | 'bike' | 'perform' | 'watch' | 'tourist' | 'laptop' | 'queue'

type Pt = readonly [number, number]

/** Running routes (tile coordinates): the Trinity Greenway, Katy Trail, Klyde Warren Park and White Rock Park. */
export const JOG_ROUTES: readonly (readonly Pt[])[] = [
  [[72, 140], [78, 146], [82, 158], [88, 172]],
  [[64, 98], [71, 108], [79, 119], [84, 130], [88, 140]],
  [[104, 105], [122, 108], [140, 112], [158, 108]],
  [[190, 74], [200, 68], [214, 72], [214, 84], [198, 86]],
]

/** Bike lanes: Main Street and Elm Street, Bishop Avenue, and the Katy Trail. */
export const BIKE_ROUTES: readonly (readonly Pt[])[] = [
  [[104, 108], [126, 112], [146, 110], [164, 112]],
  [[44, 140], [44, 152], [40, 166], [46, 178]],
  [[64, 98], [71, 108], [79, 119], [84, 130], [88, 140]],
]

/** Food trucks: Deep Ellum, NorthPark, Dallas Farmers Market, Bishop Arts. */
export const FOOD_TRUCKS: readonly Pt[] = [
  [160, 110],
  [98, 34],
  [141, 130],
  [44, 154],
]

/** Buskers: Main Street downtown, the Downtown station, Deep Ellum, McKinney Avenue, SMU. */
const BUSKERS: readonly Pt[] = [
  [122, 112],
  [118, 110],
  [158, 110],
  [88, 108],
  [98, 68],
]

/** Where tourists stop for a photo, and which way they face (0 south, 1 west, 2 east, 3 north). */
const TOURIST_SPOTS: readonly [number, number, 0 | 1 | 2 | 3][] = [
  [114, 116, 0], // the Old Red Courthouse
  [104, 126, 0], // Reunion Tower
  [76, 138, 0], // the Trinity River Bridge
  [44, 152, 0], // Bishop Arts
  [196, 76, 2], // White Rock Lake
  [78, 104, 0], // American Airlines Center
  [96, 106, 0], // The Rustic
]

/** Dog walkers: Klyde Warren Park and Trinity Greenway. */
const DOG_PARKS: readonly Pt[] = [
  [106, 105],
  [78, 146],
]

/** Hours each kind is out [from, to). Food-truck queues also thin out in the afternoon lull. */
export const REGULAR_HOURS: Record<RegularKind, readonly [number, number]> = {
  jog: [6, 21],
  dog: [6, 21],
  bike: [6, 23],
  perform: [10, 22],
  watch: [10, 22],
  tourist: [9, 19],
  laptop: [8, 18],
  queue: [11, 21],
}

export function regularOut(kind: string | undefined, hour: number): boolean {
  const h = kind && REGULAR_HOURS[kind as RegularKind]
  if (!h) return true
  if (kind === 'queue' && hour >= 14 && hour < 17) return false
  return hour >= h[0] && hour < h[1]
}

/** Food trucks are parked out in service hours. */
export const trucksOut = (hour: number): boolean => regularOut('queue', hour)

/** The financial district: where the morning commute heads and the evening one leaves. */
export const DOWNTOWN = { x: 124, y: 114 }

export interface Anchor {
  kind: RegularKind
  x: number
  y: number
  n: number
  /** Joggers and cyclists: which route. */
  route?: number
  /** Tourists: which way the view is. */
  face?: 0 | 1 | 2 | 3
}

const cache = new WeakMap<City, { list: Anchor[]; byChunk: Map<number, number[]> }>()

/** Every regular's spot in a city (Dallas only), with the anchors in each 16-tile chunk. */
export function anchors(city: City): { list: Anchor[]; byChunk: Map<number, number[]> } {
  let c = cache.get(city)
  if (c) return c
  const list: Anchor[] = []
  if (city.id === 'sf') {
    const along = (routes: readonly (readonly Pt[])[], kind: 'jog' | 'bike', every: number) =>
      routes.forEach((r, route) => {
        // One every `every` tiles along the route.
        for (let i = 0; i + 1 < r.length; i++) {
          const [ax, ay] = r[i]!
          const [bx, by] = r[i + 1]!
          const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / every))
          for (let k = 0; k < n; k++) list.push({ kind, x: Math.round(ax + ((bx - ax) * k) / n), y: Math.round(ay + ((by - ay) * k) / n), n: 1, route })
        }
      })
    along(JOG_ROUTES, 'jog', 18)
    along(BIKE_ROUTES, 'bike', 22)
    for (const [x, y] of DOG_PARKS) list.push({ kind: 'dog', x, y, n: 5 })
    for (const [x, y] of BUSKERS) {
      list.push({ kind: 'perform', x, y, n: 1 })
      list.push({ kind: 'watch', x, y, n: 4 })
    }
    for (const [x, y, face] of TOURIST_SPOTS) list.push({ kind: 'tourist', x, y, n: 4, face })
    for (const [x, y] of FOOD_TRUCKS) list.push({ kind: 'queue', x, y, n: 6 })
    // Techies on laptops outside about a third of the cafés.
    for (const b of city.buildings)
      if (b.kind === 'cafe' && b.door && hash01(hashStr(b.id), 41) < 0.33) {
        const e = streetExit(b)
        list.push({ kind: 'laptop', x: e.x, y: e.y, n: 1 })
      }
  }
  const byChunk = new Map<number, number[]>()
  list.forEach((a, i) => {
    const k = chunkKey(Math.floor(a.x / 16), Math.floor(a.y / 16))
    const l = byChunk.get(k)
    if (l) l.push(i)
    else byChunk.set(k, [i])
  })
  c = { list, byChunk }
  cache.set(city, c)
  return c
}

const chunkKey = (cx: number, cy: number) => cy * 4096 + cx

/** The regular a crowd key names: its anchor's index, or -1 for an ordinary stranger. */
export function anchorOf(key: string): number {
  const m = /\|r(\d+)\.\d+$/.exec(key)
  return m ? Number(m[1]) : -1
}

/** The regulars whose spot is in one 16-tile chunk (part of the chunk's crowd; see people.ts crowdIn). */
export function regularsIn(city: City, owner: string, day: number, cx: number, cy: number): NpcSpawn[] {
  const { list, byChunk } = anchors(city)
  const ids = byChunk.get(chunkKey(cx, cy))
  const out: NpcSpawn[] = []
  if (!ids) return out
  for (const ai of ids) {
    const a = list[ai]!
    for (let i = 0; i < a.n; i++) {
      const spot = spotFor(city, a, i)
      if (!spot) continue
      const h = hash01(ai, i, day)
      const role = a.kind === 'laptop' ? (h < 0.5 ? 'founder' : 'engineer') : a.kind === 'bike' ? (h < 0.5 ? 'engineer' : 'customer') : a.kind === 'tourist' || a.kind === 'watch' || a.kind === 'queue' ? 'customer' : 'resident'
      out.push({ key: `c|${owner}|${day}|${cx}|${cy}|r${ai}.${i}`, x: spot[0], y: spot[1], dir: a.face ?? 0, role, activity: a.kind, still: a.kind !== 'jog' && a.kind !== 'bike' && a.kind !== 'dog', range: a.kind === 'dog' ? 8 : 0 })
    }
  }
  return out
}

/** A free tile for an anchor's i-th person: a half ring facing a busker, a line at the trucks, a spread elsewhere. */
export function spotFor(city: City, a: Anchor, i: number): [number, number] | null {
  let x = a.x
  let y = a.y
  if (a.kind === 'watch') {
    const ang = Math.PI * (0.15 + 0.7 * (i / Math.max(1, a.n - 1)))
    x = Math.round(a.x + Math.cos(ang) * 2.6)
    y = Math.round(a.y + Math.sin(ang) * 2.2)
  } else if (a.kind === 'queue') {
    // Two lines of three at the first two trucks' windows.
    x = Math.round(a.x - 3 + (i % 2) * 4)
    y = a.y + 3 + Math.floor(i / 2)
  } else if (a.kind === 'laptop') x += 1
  else if (a.kind === 'tourist' || a.kind === 'dog') {
    x += Math.round((hash01(i, a.x, 3) - 0.5) * (a.kind === 'dog' ? 8 : 4))
    y += Math.round((hash01(i, a.y, 4) - 0.5) * (a.kind === 'dog' ? 6 : 2))
  }
  for (let r = 0; r < 5; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const tx = x + dx
        const ty = y + dy
        if (tx < 0 || ty < 0 || tx >= city.w || ty >= city.h) continue
        const k = ty * city.w + tx
        if (city.cells[k] !== Cell.Open || city.owner[k]) continue
        if (a.kind !== 'bike' && city.ground.tileMat(tx, ty) === 'road') continue
        return [tx, ty]
      }
  return null
}
