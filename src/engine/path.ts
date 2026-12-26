// A* over a map's walkable tiles, bounded so a far click can't stall a frame.
import { Cell, type GameMap } from './types'

/** A binary min-heap of node keys by priority, reused between searches. */
class Heap {
  keys: number[] = []
  pri: number[] = []
  clear(): void {
    this.keys.length = 0
    this.pri.length = 0
  }
  get size(): number {
    return this.keys.length
  }
  push(k: number, p: number): void {
    const { keys, pri } = this
    let i = keys.length
    keys.push(k)
    pri.push(p)
    while (i > 0) {
      const up = (i - 1) >> 1
      if (pri[up]! <= p) break
      keys[i] = keys[up]!
      pri[i] = pri[up]!
      i = up
    }
    keys[i] = k
    pri[i] = p
  }
  pop(): number {
    const { keys, pri } = this
    const top = keys[0]!
    const k = keys.pop()!
    const p = pri.pop()!
    const n = keys.length
    if (n) {
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        if (l >= n) break
        const r = l + 1
        const c = r < n && pri[r]! < pri[l]! ? r : l
        if (pri[c]! >= p) break
        keys[i] = keys[c]!
        pri[i] = pri[c]!
        i = c
      }
      keys[i] = k
      pri[i] = p
    }
    return top
  }
}

const heap = new Heap()

export function findPath(
  map: GameMap,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  opts: { maxNodes?: number; swim?: boolean; passable?: (x: number, y: number) => boolean } = {},
): [number, number][] | null {
  const { w, h, cells } = map
  const max = opts.maxNodes ?? 6000
  const ok =
    opts.passable ??
    ((x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false
      const c = cells[y * w + x]
      return c === Cell.Open || (!!opts.swim && c === Cell.Swim)
    })
  if (!ok(tx, ty)) {
    // Aim for the nearest open neighbour of a solid target (a person, a counter).
    let best: [number, number] | null = null
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) if (ok(tx + dx, ty + dy)) best = best ?? [tx + dx, ty + dy]
    if (!best) return null
    ;[tx, ty] = best
  }
  const key = (x: number, y: number) => y * w + x
  const start = key(sx, sy)
  const g = new Map<number, number>([[start, 0]])
  const from = new Map<number, number>()
  const hx = (k: number) => Math.abs((k % w) - tx) + Math.abs(Math.floor(k / w) - ty)
  heap.clear()
  heap.push(start, hx(start))
  let seen = 0
  while (heap.size && seen++ < max) {
    const cur = heap.pop()
    const cx = cur % w
    const cy = Math.floor(cur / w)
    if (cx === tx && cy === ty) {
      const out: [number, number][] = []
      let k: number | undefined = cur
      while (k !== undefined && k !== start) {
        out.push([k % w, Math.floor(k / w)])
        k = from.get(k)
      }
      return out.reverse()
    }
    const gc = g.get(cur)!
    for (let i = 0; i < 4; i++) {
      const nx = cx + (i === 0 ? 1 : i === 1 ? -1 : 0)
      const ny = cy + (i === 2 ? 1 : i === 3 ? -1 : 0)
      if (!ok(nx, ny)) continue
      const nk = key(nx, ny)
      const ng = gc + 1
      if (ng < (g.get(nk) ?? Infinity)) {
        g.set(nk, ng)
        from.set(nk, cur)
        heap.push(nk, ng + hx(nk))
      }
    }
  }
  return null
}
