// Robotaxis driving the streets around the camera (buses, Metro trains and cable cars run their own lines:
// transit.ts).
//
// The streets near the view become a small road graph (rebuilt as the camera moves): nodes where streets
// meet, edges along them; nodes close together (a divided road, a rail crossing, an odd-angled corner) are
// one junction. Each vehicle keeps to the right-hand lane of its edge, never leaves the road, follows
// whatever is ahead of it at any angle, slows for turns, and takes a junction only when it's free and there's
// room on the far side. No vehicle ever moves into another one or into the player: it stops (and honks). One
// stuck too long out of sight is dropped. Vehicles appear off screen and fade in.

import { type Actor, makeActor, say } from '../engine/actors'
import type { Look } from '../engine/art/people'
import type { RoadFeature, Segment } from '../engine/ground'
import { hash01, hashStr } from '../engine/math'
import { TILE } from '../engine/types'
import { PACE } from './pace'
import { baseFor, facingFor, footprint } from './vehicle'

export interface Node {
  x: number
  y: number
  key: number
  ends: EdgeEnd[]
  /** Half the widest street meeting here, px: the box cars wait outside. */
  r: number
  /** The junction this node is part of (null: a bend where two pieces of one street meet). */
  j: Junction | null
}

/** One or more nodes close together; cars cross it together only when their paths don't cross. */
export interface Junction {
  x: number
  y: number
  /** Radius covering every node's box, px. */
  r: number
  /** Who's crossing: the way they came in, how they turn (+ right), and since when. */
  occ: { car: Car; head: number; turn: number; at: number }[]
  /** A bus, train or cable car crossing (transit.ts) until this time, heading this way: only moves along its line may enter. */
  held?: number
  heldHead?: number
  heldBy?: object
}

export interface EdgeEnd {
  e: Edge
  /** +1: the edge leaves this node from its start; -1: from its end. */
  sign: 1 | -1
}

export interface Edge {
  id: number
  /** Centre line, px: x0, y0, x1, y1, ... */
  pts: Float32Array
  /** Distance along the edge at each point. */
  cum: Float32Array
  len: number
  a: Node
  b: Node
  road: RoadFeature
  bus: boolean
  cable: boolean
  fast: boolean
  /** Narrow streets are one-way: the only sign traffic may drive (0: both ways). */
  oneway: 0 | 1 | -1
}

export interface Car extends Actor {
  e: Edge
  d: number
  sign: 1 | -1
  /** Index of the edge piece the car is on (a hint for lookups). */
  si: number
  v: number
  cruise: number
  kind: string
  /** Footprint length and width, px. */
  len: number
  wid: number
  /** Lane centre's distance right of the centre line, px. */
  lane: number
  /** On the centre line because its lane point is off the road here (pose). */
  centre: boolean
  fade: number
  leaving: boolean
  waited: number
  /** Where it turns at the next node. */
  next: EdgeEnd | null
  holding: Junction | null
  /** Stunned after a bump (performance.now() ms). */
  bumped: number
  /** The player is riding inside. */
  carrying: boolean
  /** Pull over and stop (the player asked to get out). */
  pullOver: boolean
  /** Stopped for good: stolen, wrecked or abandoned. */
  parked: boolean
  /** Last frame's position (for the speed of whoever is ahead). */
  prevX: number
  prevY: number
  /** What's left of a jump in position (a turn onto the next street), eased away. */
  jx: number
  jy: number
  /** Seconds standing still while it wanted to go. */
  stuck: number
  /** What it's waiting for, when it's waiting (for debugging traffic). */
  why: string
  /** The vehicle it's blocked by, if any. */
  blocker: Car | null
  /** The car ahead it's following, and whether it's waiting at a red light (or queued behind one): not stuck. */
  lead?: Car | null
  atLight?: boolean
}

const DRIVEABLE = new Set(['street', 'arterial', 'boulevard', 'highway', 'bridge'])
const CABLE_LINES = new Set(['Powell Street', 'California Street', 'Hyde Street', 'Mason Street', 'Jackson Street', 'Washington Street'])
const ACCEL = 7 * TILE * PACE
const BRAKE = 12 * TILE * PACE
const HARD_BRAKE = 30 * TILE * PACE
const FADE_PER_S = 2.5
/** Tiles per second by street. */
const CRUISE = { street: 8.5 * PACE, arterial: 11 * PACE, boulevard: 12 * PACE, highway: 19 * PACE, bridge: 18 * PACE } as Record<string, number>
const TURN_SPEED = 4.5 * TILE * PACE

// Scratch for lookups along an edge (no allocation in the per-car loop).
const P = { x: 0, y: 0, tx: 0, ty: 0, si: 0 }

/** The point and tangent at distance d along an edge, into P (hint: a piece index to start from). */
export function edgePoint(e: Edge, d: number, hint = 0): typeof P {
  const n = e.cum.length - 1
  let i = Math.max(0, Math.min(n - 1, hint))
  while (i > 0 && e.cum[i]! > d) i--
  while (i < n - 1 && e.cum[i + 1]! < d) i++
  const ax = e.pts[i * 2]!
  const ay = e.pts[i * 2 + 1]!
  const bx = e.pts[i * 2 + 2]!
  const by = e.pts[i * 2 + 3]!
  const l = e.cum[i + 1]! - e.cum[i]! || 1
  const t = Math.max(0, Math.min(1, (d - e.cum[i]!) / l))
  P.x = ax + (bx - ax) * t
  P.y = ay + (by - ay) * t
  P.tx = (bx - ax) / l
  P.ty = (by - ay) / l
  P.si = i
  return P
}

/** The streets near a spot as a graph, for traffic and for police routing. */
export class RoadGraph {
  nodes: Node[] = []
  edges: Edge[] = []
  /** Cumulative edge lengths, for picking a spawn spot by length. */
  private cumLen: number[] = []
  total = 0
  /** Where it was built, px, and its half size. */
  cx = 0
  cy = 0
  hw = 0
  hh = 0
  /** Edge piece by its segment key, for moving cars from an older graph. */
  private bySeg = new Map<string, { e: Edge; i: number; flip: boolean }>()

  /** `styles`: which road styles count (streets by default; rails or tracked streets for trains and cable cars). */
  static build(segs: readonly Segment[], cx: number, cy: number, hw: number, hh: number, styles: ReadonlySet<string> = DRIVEABLE): RoadGraph {
    const g = new RoadGraph()
    g.cx = cx
    g.cy = cy
    g.hw = hw
    g.hh = hh
    const nodes = new Map<number, Node & { segs: { s: Segment; end: 0 | 1 }[] }>()
    const node = (x: number, y: number) => {
      const key = Math.round(x * 2) * 200_000 + Math.round(y * 2)
      let n = nodes.get(key)
      if (!n) {
        n = { x, y, key, ends: [], r: 0, j: null, segs: [] }
        nodes.set(key, n)
      }
      return n
    }
    const list = splitAtJunctions(segs.filter((s) => styles.has(s.road.style) && s.len >= 1))
    for (const s of list) {
      node(s.ax, s.ay).segs.push({ s, end: 0 })
      node(s.bx, s.by).segs.push({ s, end: 1 })
    }
    // Chains of segments through nodes where exactly two meet (same width, same level) become edges.
    const through = (n: (typeof nodes extends Map<number, infer V> ? V : never)) => {
      if (n.segs.length !== 2) return false
      const [p, q] = n.segs
      // One-way pieces join only end to start, so the chain keeps one direction.
      const ow = !!p!.s.road.oneway || !!q!.s.road.oneway
      if (ow && (p!.s.road.oneway !== q!.s.road.oneway || p!.end === q!.end)) return false
      return Math.abs(p!.s.road.w - q!.s.road.w) < 0.6 && (p!.s.road.z ?? 0) === (q!.s.road.z ?? 0) && p!.s !== q!.s
    }
    const used = new Set<Segment>()
    const walk = (start: typeof nodes extends Map<number, infer V> ? V : never, first: { s: Segment; end: 0 | 1 }) => {
      const xs: number[] = [start.x, start.y]
      const order: { s: Segment; flip: boolean }[] = []
      let cur = first
      let at = start
      for (let guard = 0; guard < 5000; guard++) {
        used.add(cur.s)
        const flip = cur.end === 1
        order.push({ s: cur.s, flip })
        const ox = flip ? cur.s.ax : cur.s.bx
        const oy = flip ? cur.s.ay : cur.s.by
        xs.push(ox, oy)
        const nx = node(ox, oy)
        at = nx
        if (!through(nx) || nx === start) break
        const nextSeg = nx.segs.find((e) => e.s !== cur.s)!
        if (used.has(nextSeg.s)) break
        cur = nextSeg
      }
      const pts = new Float32Array(xs)
      const cum = new Float32Array(xs.length / 2)
      for (let i = 1; i < cum.length; i++) cum[i] = cum[i - 1]! + Math.hypot(pts[i * 2]! - pts[i * 2 - 2]!, pts[i * 2 + 1]! - pts[i * 2 - 1]!)
      const road = first.s.road
      const e: Edge = {
        id: g.edges.length,
        pts,
        cum,
        len: cum[cum.length - 1]!,
        a: start,
        b: at,
        road,
        bus: road.style === 'arterial' || road.style === 'boulevard',
        cable: !!road.tracks && CABLE_LINES.has(road.name ?? ''),
        fast: road.style === 'highway' || road.style === 'bridge',
        oneway: 0,
      }
      // One-way streets and each side of a divided road run the way they're drawn; other narrow
      // streets run one way too (the same way every visit, picked by the street's name and axis).
      if (road.oneway) e.oneway = order[0]!.flip ? -1 : 1
      else if (road.w < 2 && road.style === 'street' && !e.cable) {
        const dx = pts[pts.length - 2]! - pts[0]!
        const dy = pts[pts.length - 1]! - pts[1]!
        const major = Math.abs(dx) > Math.abs(dy) ? dx : dy
        const pref = hash01(hashStr(road.name ?? `${Math.round(pts[0]! / 512)}`), 31) < 0.5 ? 1 : -1
        e.oneway = (Math.sign(major) || 1) * pref > 0 ? 1 : -1
      }
      if (e.len < 4) return
      g.edges.push(e)
      start.ends.push({ e, sign: 1 })
      at.ends.push({ e, sign: -1 })
      order.forEach((o, i) => g.bySeg.set(segKey(o.s), { e, i, flip: o.flip }))
    }
    for (const n of nodes.values()) if (!through(n)) for (const s of n.segs) if (!used.has(s.s)) walk(n, s)
    // Loops with no end node left over.
    for (const n of nodes.values()) for (const s of n.segs) if (!used.has(s.s)) walk(n, s)
    for (const n of nodes.values()) {
      if (!n.ends.length) continue
      let r = 0
      for (const end of n.ends) r = Math.max(r, (end.e.road.w / 2) * TILE)
      n.r = r
      g.nodes.push(n)
    }
    g.groupJunctions()
    let t = 0
    for (const e of g.edges) {
      t += e.len
      g.cumLen.push(t)
    }
    g.total = t
    return g
  }

  /**
   * Nodes whose boxes touch become one junction (the two sides of a divided road, a tram crossing, the
   * corners of an odd-angled meeting), so cars never queue inside one waiting to get into the next.
   */
  private groupJunctions(): void {
    const list = this.nodes.filter((n) => n.ends.length >= 3)
    const parent = list.map((_, i) => i)
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))
    const cell = 6 * TILE
    const grid = new Map<number, number[]>()
    list.forEach((n, i) => {
      const k = Math.floor(n.y / cell) * 100_000 + Math.floor(n.x / cell)
      const l = grid.get(k)
      if (l) l.push(i)
      else grid.set(k, [i])
    })
    list.forEach((n, i) => {
      const cx = Math.floor(n.x / cell)
      const cy = Math.floor(n.y / cell)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          for (const k of grid.get((cy + dy) * 100_000 + cx + dx) ?? []) {
            if (k <= i) continue
            const o = list[k]!
            if (Math.hypot(o.x - n.x, o.y - n.y) < n.r + o.r + 0.75 * TILE) parent[find(k)] = find(i)
          }
    })
    const groups = new Map<number, Node[]>()
    list.forEach((n, i) => {
      const r = find(i)
      const l = groups.get(r)
      if (l) l.push(n)
      else groups.set(r, [n])
    })
    for (const members of groups.values()) {
      let x = 0
      let y = 0
      for (const n of members) {
        x += n.x
        y += n.y
      }
      x /= members.length
      y /= members.length
      let r = 0
      for (const n of members) r = Math.max(r, Math.hypot(n.x - x, n.y - y) + n.r)
      const j: Junction = { x, y, r, occ: [] }
      for (const n of members) n.j = j
    }
  }

  /** A random edge, likelier the longer it is. */
  pick(r: number): Edge | null {
    if (!this.edges.length) return null
    const want = r * this.total
    let lo = 0
    let hi = this.cumLen.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.cumLen[mid]! < want) lo = mid + 1
      else hi = mid
    }
    return this.edges[lo]!
  }

  /** The same place in this graph as distance d along an older graph's edge (null if it's gone). */
  locate(old: Edge, d: number): { e: Edge; d: number; flip: boolean } | null {
    const p = edgePoint(old, d)
    const i = p.si
    const s = { ax: old.pts[i * 2]!, ay: old.pts[i * 2 + 1]!, bx: old.pts[i * 2 + 2]!, by: old.pts[i * 2 + 3]! }
    const key = keyOf(s.ax, s.ay, s.bx, s.by)
    const rkey = keyOf(s.bx, s.by, s.ax, s.ay)
    const hit = this.bySeg.get(key) ?? this.bySeg.get(rkey)
    if (!hit) return null
    const along = d - old.cum[i]!
    const e = hit.e
    // Which way the old piece runs in the new edge.
    const nx = e.pts[hit.i * 2]!
    const ny = e.pts[hit.i * 2 + 1]!
    const same = Math.abs(nx - s.ax) < 1 && Math.abs(ny - s.ay) < 1
    return { e, d: same ? e.cum[hit.i]! + along : e.cum[hit.i + 1]! - along, flip: !same }
  }

  /** The nearest point on any edge to (x, y) within `reach` px. */
  nearest(x: number, y: number, reach: number): { e: Edge; d: number; dist: number } | null {
    let best: { e: Edge; d: number; dist: number } | null = null
    for (const e of this.edges) {
      const n = e.cum.length
      for (let i = 0; i + 1 < n; i++) {
        const ax = e.pts[i * 2]!
        const ay = e.pts[i * 2 + 1]!
        const bx = e.pts[i * 2 + 2]!
        const by = e.pts[i * 2 + 3]!
        if (Math.min(ax, bx) > x + reach || Math.max(ax, bx) < x - reach || Math.min(ay, by) > y + reach || Math.max(ay, by) < y - reach) continue
        const dx = bx - ax
        const dy = by - ay
        const l2 = dx * dx + dy * dy || 1
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2))
        const px = ax + dx * t - x
        const py = ay + dy * t - y
        const dd = Math.hypot(px, py)
        if (dd < reach && (!best || dd < best.dist)) best = { e, d: e.cum[i]! + t * Math.sqrt(l2), dist: dd }
      }
    }
    return best
  }

  /**
   * Shortest route by road from (fx, fy) to (tx, ty), as points to drive through (px), or null. A* over the
   * nodes (a heap, so a whole city's graph is fine); `oneway` keeps to one-way streets' direction.
   */
  route(fx: number, fy: number, tx: number, ty: number, opts: { oneway?: boolean; reach?: number } = {}): number[] | null {
    const reach = opts.reach ?? 6 * TILE
    const from = this.nearest(fx, fy, reach)
    const to = this.nearest(tx, ty, Math.max(reach, 10 * TILE))
    if (!from || !to) return null
    if (from.e === to.e && (!opts.oneway || !from.e.oneway || Math.sign(to.d - from.d) === from.e.oneway)) {
      const out: number[] = []
      const e = from.e
      const k = e.cum.length
      const fwd = to.d >= from.d
      for (let i = 0; i < k; i++) {
        const j = fwd ? i : k - 1 - i
        const c = e.cum[j]!
        if (fwd ? c > from.d && c < to.d : c < from.d && c > to.d) out.push(e.pts[j * 2]!, e.pts[j * 2 + 1]!)
      }
      out.push(tx, ty)
      return out
    }
    const dist = new Map<Node, number>()
    const prev = new Map<Node, { n: Node; e: Edge } | null>()
    const heap = new NodeHeap()
    const hx = (n: Node) => Math.hypot(n.x - tx, n.y - ty)
    const seed = (n: Node, d: number) => {
      if (d < (dist.get(n) ?? Infinity)) {
        dist.set(n, d)
        prev.set(n, null)
        heap.push(n, d + hx(n))
      }
    }
    // Leaving the start edge: either end (one-way: only the end it runs towards).
    if (!opts.oneway || from.e.oneway !== 1) seed(from.e.a, from.d)
    if (!opts.oneway || from.e.oneway !== -1) seed(from.e.b, from.e.len - from.d)
    const done = new Set<Node>()
    const goalA = to.e.a
    const goalB = to.e.b
    let guard = 0
    while (heap.size && guard++ < 60_000) {
      const n = heap.pop()
      if (done.has(n)) continue
      done.add(n)
      if (n === goalA || n === goalB) {
        if (done.has(goalA) && done.has(goalB)) break
      }
      const dn = dist.get(n)!
      for (const end of n.ends) {
        if (opts.oneway && end.e.oneway && end.sign !== end.e.oneway) continue
        const m = end.sign > 0 ? end.e.b : end.e.a
        const nd = dn + end.e.len
        if (nd < (dist.get(m) ?? Infinity)) {
          dist.set(m, nd)
          prev.set(m, { n, e: end.e })
          heap.push(m, nd + hx(m))
        }
      }
    }
    // Arriving on the goal edge: from its start (towards d) or its end.
    const okA = !opts.oneway || to.e.oneway !== -1
    const okB = !opts.oneway || to.e.oneway !== 1
    const da = okA ? (dist.get(goalA) ?? Infinity) + to.d : Infinity
    const db = okB ? (dist.get(goalB) ?? Infinity) + (to.e.len - to.d) : Infinity
    if (!isFinite(Math.min(da, db))) return null
    const goal = da <= db ? goalA : goalB
    const chain: { n: Node; e: Edge | null }[] = []
    for (let n: Node | undefined = goal, guard2 = 0; n && guard2 < 60_000; guard2++) {
      const p = prev.get(n)
      chain.push({ n, e: p?.e ?? null })
      n = p?.n
    }
    chain.reverse()
    const out: number[] = []
    for (const c of chain) {
      // Through each edge's own bends, so the route follows curves.
      if (c.e) {
        const e = c.e
        const forward = c.n === e.b
        const k = e.cum.length
        for (let i = 1; i < k - 1; i++) {
          const j = forward ? i : k - 1 - i
          out.push(e.pts[j * 2]!, e.pts[j * 2 + 1]!)
        }
      }
      out.push(c.n.x, c.n.y)
    }
    // Along the goal edge to the target.
    const e = to.e
    const k = e.cum.length
    if (goal === goalA) {
      for (let i = 1; i < k - 1 && e.cum[i]! < to.d; i++) out.push(e.pts[i * 2]!, e.pts[i * 2 + 1]!)
    } else for (let i = k - 2; i > 0 && e.cum[i]! > to.d; i--) out.push(e.pts[i * 2]!, e.pts[i * 2 + 1]!)
    out.push(tx, ty)
    // And the start: from (fx, fy) along its edge to the first node (through its bends).
    const first = chain[0]?.n
    const head: number[] = []
    if (first) {
      const fe = from.e
      const fk = fe.cum.length
      if (first === fe.a) {
        for (let i = fk - 2; i > 0; i--) if (fe.cum[i]! < from.d) head.push(fe.pts[i * 2]!, fe.pts[i * 2 + 1]!)
      } else for (let i = 1; i < fk - 1; i++) if (fe.cum[i]! > from.d) head.push(fe.pts[i * 2]!, fe.pts[i * 2 + 1]!)
    }
    return head.length ? head.concat(out) : out
  }
}


/** A binary min-heap of nodes by priority. */
class NodeHeap {
  private n: Node[] = []
  private p: number[] = []
  get size(): number {
    return this.n.length
  }
  push(node: Node, pri: number): void {
    const { n, p } = this
    let i = n.length
    n.push(node)
    p.push(pri)
    while (i > 0) {
      const up = (i - 1) >> 1
      if (p[up]! <= pri) break
      n[i] = n[up]!
      p[i] = p[up]!
      i = up
    }
    n[i] = node
    p[i] = pri
  }
  pop(): Node {
    const { n, p } = this
    const top = n[0]!
    const last = n.pop()!
    const lp = p.pop()!
    const len = n.length
    if (len) {
      let i = 0
      for (;;) {
        const l = i * 2 + 1
        if (l >= len) break
        const r = l + 1
        const c = r < len && p[r]! < p[l]! ? r : l
        if (p[c]! >= lp) break
        n[i] = n[c]!
        p[i] = p[c]!
        i = c
      }
      n[i] = last
      p[i] = lp
    }
    return top
  }
}

const ptKey = (x: number, y: number) => Math.round(x * 2) * 200_000 + Math.round(y * 2)

/**
 * The map's streets don't share points where they meet, so find the junctions: split segments where two
 * streets cross, and pull a street's loose end onto the street it runs into.
 */
function splitAtJunctions(segs: readonly Segment[]): Segment[] {
  const n = segs.length
  // How many segments end at each point: 1 is a loose end (a street stopping at another).
  const ends = new Map<number, number>()
  for (const s of segs) {
    ends.set(ptKey(s.ax, s.ay), (ends.get(ptKey(s.ax, s.ay)) ?? 0) + 1)
    ends.set(ptKey(s.bx, s.by), (ends.get(ptKey(s.bx, s.by)) ?? 0) + 1)
  }
  const loose = (x: number, y: number) => ends.get(ptKey(x, y)) === 1
  const alias = new Map<number, { x: number; y: number }>()
  const splits: number[][] = new Array(n)
  const addSplit = (i: number, d: number, x: number, y: number) => (splits[i] ??= []).push(d, x, y)
  const CELL = 4 * TILE
  const grid = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const s = segs[i]!
    const pad = (s.road.w / 2) * TILE + 16
    const x0 = Math.floor((Math.min(s.ax, s.bx) - pad) / CELL)
    const x1 = Math.floor((Math.max(s.ax, s.bx) + pad) / CELL)
    const y0 = Math.floor((Math.min(s.ay, s.by) - pad) / CELL)
    const y1 = Math.floor((Math.max(s.ay, s.by) + pad) / CELL)
    for (let cy = y0; cy <= y1; cy++)
      for (let cx = x0; cx <= x1; cx++) {
        const k = cy * 100_000 + cx
        const l = grid.get(k)
        if (l) l.push(i)
        else grid.set(k, [i])
      }
  }
  const tried = new Set<number>()
  for (const cell of grid.values())
    for (let a = 0; a < cell.length; a++)
      for (let b = a + 1; b < cell.length; b++) {
        const i = Math.min(cell[a]!, cell[b]!)
        const j = Math.max(cell[a]!, cell[b]!)
        const pk = i * n + j
        if (tried.has(pk)) continue
        tried.add(pk)
        const si = segs[i]!
        const sj = segs[j]!
        if (si.road === sj.road || (si.road.z ?? 0) !== (sj.road.z ?? 0)) continue
        const rx = si.bx - si.ax
        const ry = si.by - si.ay
        const qx = sj.bx - sj.ax
        const qy = sj.by - sj.ay
        const den = rx * qy - ry * qx
        if (Math.abs(den) < 1e-6 * si.len * sj.len) continue
        const wx = sj.ax - si.ax
        const wy = sj.ay - si.ay
        const di = ((wx * qy - wy * qx) / den) * si.len
        const dj = ((wx * ry - wy * rx) / den) * sj.len
        const tolI = (sj.road.w / 2) * TILE + 14
        const tolJ = (si.road.w / 2) * TILE + 14
        if (di < -tolI || di > si.len + tolI || dj < -tolJ || dj > sj.len + tolJ) continue
        const endI = di < 8 ? 0 : di > si.len - 8 ? 1 : -1
        const endJ = dj < 8 ? 0 : dj > sj.len - 8 ? 1 : -1
        const ix = endI === 0 ? si.ax : si.bx
        const iy = endI === 0 ? si.ay : si.by
        const jx = endJ === 0 ? sj.ax : sj.bx
        const jy = endJ === 0 ? sj.ay : sj.by
        if (endI >= 0 && endJ >= 0) {
          // Two ends meeting: join them.
          if (ptKey(ix, iy) === ptKey(jx, jy)) continue
          if (loose(jx, jy)) alias.set(ptKey(jx, jy), { x: ix, y: iy })
          else if (loose(ix, iy)) alias.set(ptKey(ix, iy), { x: jx, y: jy })
        } else if (endI >= 0) {
          // i's end on j's middle.
          const t = Math.max(0, Math.min(sj.len, dj)) / sj.len
          const px = sj.ax + qx * t
          const py = sj.ay + qy * t
          if (loose(ix, iy)) alias.set(ptKey(ix, iy), { x: px, y: py })
          else if (di < 0 || di > si.len || Math.hypot(ix - px, iy - py) > 10) continue
          addSplit(j, t * sj.len, loose(ix, iy) ? px : ix, loose(ix, iy) ? py : iy)
        } else if (endJ >= 0) {
          const t = Math.max(0, Math.min(si.len, di)) / si.len
          const px = si.ax + rx * t
          const py = si.ay + ry * t
          if (loose(jx, jy)) alias.set(ptKey(jx, jy), { x: px, y: py })
          else if (dj < 0 || dj > sj.len || Math.hypot(jx - px, jy - py) > 10) continue
          addSplit(i, t * si.len, loose(jx, jy) ? px : jx, loose(jx, jy) ? py : jy)
        } else {
          // A crossing in the middle of both.
          if (di < 0 || di > si.len || dj < 0 || dj > sj.len) continue
          const px = si.ax + (rx * di) / si.len
          const py = si.ay + (ry * di) / si.len
          addSplit(i, di, px, py)
          addSplit(j, dj, px, py)
        }
      }
  const canon = (x: number, y: number): [number, number] => {
    let p = { x, y }
    for (let guard = 0; guard < 6; guard++) {
      const a = alias.get(ptKey(p.x, p.y))
      if (!a || (a.x === p.x && a.y === p.y)) break
      p = a
    }
    return [p.x, p.y]
  }
  const out: Segment[] = []
  for (let i = 0; i < n; i++) {
    const s = segs[i]!
    let [px, py] = canon(s.ax, s.ay)
    const [ex, ey] = canon(s.bx, s.by)
    const sp = splits[i]
    if (sp) {
      // In order along the segment.
      const order: number[] = []
      for (let k = 0; k < sp.length; k += 3) order.push(k)
      order.sort((a, b) => sp[a]! - sp[b]!)
      for (const k of order) {
        const [x, y] = canon(sp[k + 1]!, sp[k + 2]!)
        const len = Math.hypot(x - px, y - py)
        if (len < 1) continue
        out.push({ ax: px, ay: py, bx: x, by: y, len, road: s.road })
        px = x
        py = y
      }
    }
    const len = Math.hypot(ex - px, ey - py)
    if (len >= 1) out.push({ ax: px, ay: py, bx: ex, by: ey, len, road: s.road })
  }
  return out
}

const keyOf = (ax: number, ay: number, bx: number, by: number) => `${Math.round(ax)},${Math.round(ay)},${Math.round(bx)},${Math.round(by)}`
const segKey = (s: Segment) => keyOf(s.ax, s.ay, s.bx, s.by)

export interface TrafficView {
  /** The visible part of the map, px. */
  x: number
  y: number
  w: number
  h: number
}

/** Something on the road a vehicle should stop for (the player on foot, people crossing). */
export interface Obstacle {
  x: number
  y: number
  /** Can be hit (the player), but only while walking into the road. */
  hittable?: boolean
  moving?: boolean
}

export interface TrafficInput {
  region: { id: string; segmentsIn: (x0: number, y0: number, x1: number, y1: number) => Segment[] } | undefined
  view: TrafficView
  /** The player on foot (null while riding or driving). */
  player: Obstacle | null
  /** People crossing (crowds). */
  people: Iterable<Obstacle>
  /** No traffic when zoomed this far out (CSS px per art px). */
  zoom: number
  /** What a tile is (ground.ts TC): lanes never leave the road. */
  tileClass?: (tx: number, ty: number) => number
  /** Other vehicles traffic must not drive into: the player's car, police, parked cars. */
  solids?: Iterable<{ x: number; y: number; h: number; len: number; wid: number }>
}

export class Traffic {
  cars: Car[] = []
  graph: RoadGraph | null = null
  private region = ''
  /** Whether a car heading this way may enter a junction now (signals); unset, every junction is open. */
  signal: ((j: Junction, head: number) => boolean) | null = null
  /** A vehicle hit the player on foot: speed in px/s and its direction of travel. */
  onHit: ((car: Car, speed: number, dx: number, dy: number) => void) | null = null
  /** Build time of the last graph, ms (for the perf readout). */
  buildMs = 0

  constructor(private look: Look) {}

  clear(): void {
    this.cars.length = 0
    this.graph = null
    this.region = ''
  }

  update(dt: number, now: number, inp: TrafficInput): void {
    const r = inp.region
    if (!r || inp.zoom < 0.3) {
      if (this.cars.length) this.cars.length = 0
      return
    }
    if (this.region !== r.id) {
      this.region = r.id
      this.cars.length = 0
      this.graph = null
    }
    const v = inp.view
    const cx = v.x + v.w / 2
    const cy = v.y + v.h / 2
    const hw = v.w / 2 + 40 * TILE
    const hh = v.h / 2 + 40 * TILE
    const g0 = this.graph
    if (!g0 || Math.abs(cx - g0.cx) > 24 * TILE || Math.abs(cy - g0.cy) > 24 * TILE || hw > g0.hw * 1.2 || hw < g0.hw * 0.6) this.rebuild(r, cx, cy, hw, hh)
    const g = this.graph!
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i]!
      if (!car.parked) this.drive(car, dt, now, inp)
      else {
        car.v = 0
        car.moving = false
      }
      const margin = 24 * TILE
      const out = car.x < v.x - margin || car.x > v.x + v.w + margin || car.y < v.y - margin || car.y > v.y + v.h + margin
      // Stuck: dropped after a few seconds out of sight; on screen it gives up and fades away after longer.
      const seen = car.x > v.x - 2 * TILE && car.x < v.x + v.w + 2 * TILE && car.y > v.y - 2 * TILE && car.y < v.y + v.h + 2 * TILE
      if (!car.carrying && car.stuck > (seen ? 10 : 3)) {
        if (!seen) car.fade = 0
        car.leaving = true
      }
      // Two cars wedged against each other, or one against a parked car: the one further from the middle
      // of the view gives up (they'd honk it out in real life).
      const b = car.blocker
      if (!car.carrying && car.stuck > 2.5 && ((b && b.stuck > 2.5 && !b.leaving) || car.why === 'blocked:solid')) {
        const victim = b && !b.carrying && Math.hypot(b.x - cx, b.y - cy) > Math.hypot(car.x - cx, car.y - cy) ? b : car
        victim.leaving = true
        if (!(victim.x > v.x && victim.x < v.x + v.w && victim.y > v.y && victim.y < v.y + v.h)) victim.fade = 0
      }
      if ((out && !car.carrying) || (car.leaving && car.fade <= 0)) {
        this.release(car)
        this.cars.splice(i, 1)
      }
    }
    // Enough traffic for the streets on screen and just beyond: about one vehicle per 16 tiles of street.
    const want = Math.min(60, Math.max(8, Math.round(this.visibleLength(v) / (16 * TILE))))
    const filling = this.cars.length < want * 0.5
    for (let tries = 0; this.cars.length < want && tries < 24; tries++) this.spawn(g, v, filling, inp)

  }

  /** Street length inside the view (cached per graph and view cell). */
  private visCache = { key: '', len: 0 }
  private visibleLength(v: TrafficView): number {
    const key = `${this.graph?.edges.length}|${Math.round(v.x / 256)}|${Math.round(v.y / 256)}|${Math.round(v.w / 256)}`
    if (this.visCache.key === key) return this.visCache.len
    let len = 0
    for (const e of this.graph?.edges ?? []) {
      const n = e.cum.length
      for (let i = 0; i + 1 < n; i++) {
        const x = (e.pts[i * 2]! + e.pts[i * 2 + 2]!) / 2
        const y = (e.pts[i * 2 + 1]! + e.pts[i * 2 + 3]!) / 2
        const m = 10 * TILE
        if (x > v.x - m && x < v.x + v.w + m && y > v.y - m && y < v.y + v.h + m) len += e.cum[i + 1]! - e.cum[i]!
      }
    }
    this.visCache = { key, len }
    return len
  }

  private rebuild(r: NonNullable<TrafficInput['region']>, cx: number, cy: number, hw: number, hh: number): void {
    const t0 = performance.now()
    const old = this.graph
    const g = RoadGraph.build(r.segmentsIn(cx - hw, cy - hh, cx + hw, cy + hh), cx, cy, hw, hh)
    this.graph = g
    if (old)
      for (let i = this.cars.length - 1; i >= 0; i--) {
        const car = this.cars[i]!
        const at = g.locate(car.e, car.d)
        if (!at) {
          if (!car.carrying) this.cars.splice(i, 1)
          continue
        }
        car.e = at.e
        car.d = at.d
        if (at.flip) car.sign = car.sign > 0 ? -1 : 1
        car.next = null
        car.holding = null
        car.si = 0
      }
    this.buildMs = performance.now() - t0
  }

  private release(car: Car): void {
    const j = car.holding
    if (j) {
      const i = j.occ.findIndex((o) => o.car === car)
      if (i >= 0) j.occ.splice(i, 1)
    }
    car.holding = null
  }

  /** Takes a vehicle out of traffic (stolen, boarded for good). */
  remove(car: Car): void {
    this.release(car)
    const i = this.cars.indexOf(car)
    if (i >= 0) this.cars.splice(i, 1)
  }

  /** The nearest vehicle within `r` px of (x, y) that passes `ok`. */
  near(x: number, y: number, r: number, ok?: (c: Car) => boolean): Car | null {
    let best: Car | null = null
    let bd = r
    for (const c of this.cars) {
      // Distance to the vehicle's footprint, not its middle (a bus is long).
      const h = c.heading ?? 0
      const rx = x - c.x
      const ry = y - c.y
      const along = Math.max(0, Math.abs(rx * Math.cos(h) + ry * Math.sin(h)) - c.len / 2)
      const side = Math.max(0, Math.abs(-rx * Math.sin(h) + ry * Math.cos(h)) - c.wid / 2)
      const d = Math.hypot(along, side)
      if (d < bd && (!ok || ok(c))) {
        bd = d
        best = c
      }
    }
    return best
  }

  /** Puts a new robotaxi on the streets near the view; true if it did. */
  private spawn(g: RoadGraph, v: TrafficView, onScreen: boolean, inp: TrafficInput): boolean {
    const e = g.pick(Math.random())
    if (!e) return false
    let d = Math.random() * e.len
    const sign: 1 | -1 = e.oneway || (Math.random() < 0.5 ? 1 : -1)
    // Never in a junction's box, and not on a piece too short to hold a car.
    const node = sign > 0 ? e.b : e.a
    const from = sign > 0 ? e.a : e.b
    if (e.len < 3 * TILE) return false
    d = Math.max(from.r + 2 * TILE, Math.min(e.len - node.r - 2 * TILE, d))
    if (d < 0 || d > e.len) return false
    const roll = Math.random()
    // Fewer on the cable car streets.
    if (e.cable && e.road.style === 'street' && roll < 0.5) return false
    const kind: string = roll < 0.5 ? 'waymo' : roll < 0.75 ? 'zoox' : 'cybercab'
    const [len, wid] = footprint(kind)
    const lane = laneOf(e)
    this.pose(e, d, sign, lane, 0, inp)
    const px = POSE.x
    const py = POSE.y
    const ph = POSE.h
    const pad = 3 * TILE
    const visible = px > v.x - pad && px < v.x + v.w + pad && py > v.y - pad && py < v.y + v.h + pad
    if (visible && !onScreen) return false
    // Stay near the view: no point driving cars nobody will see.
    if (px < v.x - 10 * TILE || px > v.x + v.w + 10 * TILE || py < v.y - 10 * TILE || py > v.y + v.h + 10 * TILE) return false
    // Room for it, with a gap: never on top of another vehicle or the player.
    for (const c of this.cars) if (overlaps(px, py, ph, len, wid, c.x, c.y, c.heading ?? 0, c.len, c.wid, TILE)) return false
    for (const b of inp.solids ?? []) if (overlaps(px, py, ph, len, wid, b.x, b.y, b.h, b.len, b.wid, TILE)) return false
    if (inp.player && Math.hypot(inp.player.x - px, inp.player.y - py) < len / 2 + 2 * TILE) return false
    const cruise = (CRUISE[e.road.style] ?? 8.5) * (0.9 + Math.random() * 0.2) * TILE
    const car = makeActor(`car${Math.random().toString(36).slice(2, 8)}`, '', this.look, px, py) as Car
    Object.assign(car, {
      e,
      d,
      sign,
      si: 0,
      v: cruise * 0.6,
      cruise,
      kind,
      len,
      wid,
      lane,
      centre: POSE.centre,
      fade: 0,
      leaving: false,
      waited: 0,
      next: null,
      holding: null,
      bumped: 0,
      carrying: false,
      pullOver: false,
      parked: false,
      prevX: px,
      prevY: py,
      jx: 0,
      jy: 0,
      stuck: 0,
      why: '',
      blocker: null,
    })
    car.ride = kind
    car.rideVariant = Math.floor(Math.random() * 8)
    car.ghost = true
    car.moving = true
    car.alpha = 0
    car.heading = ph
    car.dir = facingFor(ph, 0)
    car.baseOff = baseFor(ph, len)
    this.cars.push(car)
    return true
  }

  /**
   * Where a car at distance d along an edge is, into POSE: on its lane, turned the way it's going. The
   * offset bends smoothly round the edge's corners, and a lane point that would be off the road (a tight
   * corner, an odd junction) falls back to the centre line.
   */
  private pose(e: Edge, d: number, sign: 1 | -1, lane: number, hint: number, inp: TrafficInput): void {
    const p = edgePoint(e, d, hint)
    let tx = p.tx
    let ty = p.ty
    const i = p.si
    const n = e.cum.length - 1
    // A piece shorter than two blends shares itself between them, so the turn never jumps at a corner.
    const B = Math.min(16, (e.cum[i + 1]! - e.cum[i]!) / 2)
    const toEnd = e.cum[i + 1]! - d
    const fromStart = d - e.cum[i]!
    if (toEnd < B && i + 1 < n) {
      const w = 0.5 * (1 - toEnd / B)
      const l = e.cum[i + 2]! - e.cum[i + 1]! || 1
      tx = tx * (1 - w) + ((e.pts[i * 2 + 4]! - e.pts[i * 2 + 2]!) / l) * w
      ty = ty * (1 - w) + ((e.pts[i * 2 + 5]! - e.pts[i * 2 + 3]!) / l) * w
    } else if (fromStart < B && i > 0) {
      const w = 0.5 * (1 - fromStart / B)
      const l = e.cum[i]! - e.cum[i - 1]! || 1
      tx = tx * (1 - w) + ((e.pts[i * 2]! - e.pts[i * 2 - 2]!) / l) * w
      ty = ty * (1 - w) + ((e.pts[i * 2 + 1]! - e.pts[i * 2 - 1]!) / l) * w
    }
    const tl = Math.hypot(tx, ty) || 1
    const fx = (tx / tl) * sign
    const fy = (ty / tl) * sign
    let x = p.x - fy * lane
    let y = p.y + fx * lane
    const tc = inp.tileClass
    POSE.centre = !!lane && !!tc && !drivable(tc(Math.floor(x / TILE), Math.floor(y / TILE))) && drivable(tc(Math.floor(p.x / TILE), Math.floor(p.y / TILE)))
    if (POSE.centre) {
      x = p.x
      y = p.y
    }
    POSE.x = x
    POSE.y = y
    POSE.h = Math.atan2(fy, fx)
    POSE.si = i
  }

  private drive(car: Car, dt: number, now: number, inp: TrafficInput): void {
    const e = car.e
    let limit = car.leaving || car.pullOver ? 0 : car.cruise
    let decel = BRAKE
    car.why = ''
    car.blocker = null
    car.lead = null
    this.pose(e, Math.max(0, Math.min(e.len, car.d)), car.sign, car.lane, car.si, inp)
    car.si = POSE.si
    const fx = Math.cos(POSE.h)
    const fy = Math.sin(POSE.h)
    // Whatever is in the lane ahead, at any angle: queue behind it with a gap.
    const look = car.len / 2 + Math.max(3 * TILE, (car.v * car.v) / (2 * BRAKE) + 2 * TILE)
    const half = car.wid / 2 + 3
    for (const o of this.cars) {
      if (o === car || (o.leaving && o.fade < 0.3)) continue
      const rx = o.x - car.x
      const ry = o.y - car.y
      const reach = look + o.len / 2 + o.wid / 2
      if (rx * rx + ry * ry > reach * reach) continue
      const oh = o.heading ?? 0
      // Oncoming traffic in the other lane passes by.
      const dot = Math.cos(oh) * fx + Math.sin(oh) * fy
      const cside = rx * -fy + ry * fx
      if (dot < -0.6 && cside < -4) continue
      const gap = corridorGap(car, fx, fy, half, look, o)
      if (gap === Infinity) continue
      const l = gap - GAP <= 0 ? 0 : Math.sqrt(2 * BRAKE * (gap - GAP))
      if (l < limit) {
        limit = l
        car.why = o.v < TILE ? 'queue' : 'follow'
        car.lead = o
      }
    }
    // The player on foot (and people crossing) in the lane ahead: stop and honk.
    if (inp.player) {
      const l = this.yieldTo(car, inp.player, fx, fy, now, dt, inp.tileClass)
      if (l < limit) {
        limit = l
        decel = HARD_BRAKE
        car.why = 'player'
      }
    }
    for (const o of inp.people) limit = Math.min(limit, this.yieldTo(car, o, fx, fy, now, dt, inp.tileClass))
    // The node ahead: pick a way, slow for a turn, and take the junction only when it's free with room beyond.
    const toNode = car.sign > 0 ? e.len - car.d : car.d
    const node = car.sign > 0 ? e.b : e.a
    if (toNode < 14 * TILE) {
      if (!car.next) car.next = this.choose(car, node)
      const nx = car.next
      if (!nx) {
        // A dead end: turn round, or leave if the street runs off the graph's edge.
        const edge = this.graph && (Math.abs(node.x - this.graph.cx) > this.graph.hw - 2 * TILE || Math.abs(node.y - this.graph.cy) > this.graph.hh - 2 * TILE)
        if (edge) car.leaving = true
        else limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, toNode - car.len / 2)))
      } else {
        const turn = Math.abs(turnAngle(car, nx))
        if (turn > 0.45) limit = Math.min(limit, Math.sqrt(TURN_SPEED * TURN_SPEED + 2 * BRAKE * Math.max(0, toNode - node.r)))
        const j = node.j
        if (j && car.holding !== j) {
          // The front bumper waits clear of the box and of cars swinging round inside it.
          const wait = Math.max(node.r, j.r - Math.hypot(node.x - j.x, node.y - j.y) * 0.5) + car.len / 2 + 0.9 * TILE
          // A red light (street life's signals): stop at the line, unless already over it or turning right (on red, as in Dallas).
          if (this.signal && toNode > wait - 4 && turnAngle(car, nx) < 0.6 && !this.signal(j, Math.atan2(fy, fx))) {
            limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, toNode - wait)))
            car.why = 'red'
          } else if (toNode < wait + 14) {
            const head = Math.atan2(fy, fx)
            const tn = turnAngle(car, nx)
            if (this.mayEnter(j, car, head, tn, now) && this.room(car, nx)) {
              j.occ.push({ car, head, turn: tn, at: now })
              car.holding = j
            } else {
              limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, toNode - wait)))
              car.why = this.room(car, nx) ? 'junction' : 'room'
            }
          }
        } else if (!j && !this.room(car, nx)) limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, toNode - car.len / 2 - 4)))
      }
    }
    if (now < car.bumped) limit = 0
    car.v = car.v < limit ? Math.min(limit, car.v + ACCEL * dt) : Math.max(limit, car.v - decel * dt)
    car.prevX = car.x
    car.prevY = car.y
    // Where the move would take it (onto the next edge past the node).
    let ne = e
    let nsign = car.sign
    let nd = car.d + car.v * car.sign * dt
    let switched = false
    if (nd < 0 || nd > e.len) {
      const over = nd < 0 ? -nd : nd - e.len
      const nx = car.next
      if (nx) {
        ne = nx.e
        nsign = nx.sign
        nd = nx.sign > 0 ? Math.min(over, nx.e.len) : Math.max(0, nx.e.len - over)
        switched = true
      } else {
        nd = Math.max(0, Math.min(e.len, nd))
        car.v = 0
        if (!car.leaving) car.sign = car.sign > 0 ? -1 : 1
        nsign = car.sign
      }
    }
    const nlane = laneOf(ne)
    this.pose(ne, nd, nsign, nlane, switched ? (nsign > 0 ? 0 : ne.cum.length - 2) : car.si, inp)
    const centre = POSE.centre
    const k = Math.exp(-dt * 8)
    let jx = car.jx * k
    let jy = car.jy * k
    if (switched || nlane !== car.lane || centre !== car.centre) {
      // Keep the car where it is; the lane change, the turn or the move to or from the centre line eases in.
      jx = car.x - POSE.x
      jy = car.y - POSE.y
    }
    const x = POSE.x + jx
    const y = POSE.y + jy
    let h = car.heading ?? POSE.h
    let diff = POSE.h - h
    while (diff > Math.PI) diff -= Math.PI * 2
    while (diff < -Math.PI) diff += Math.PI * 2
    h += diff * Math.min(1, dt * 9)
    // Hard separation: never move into another vehicle or into the player.
    // (Any change of position is checked, including the easing of a turn while standing still.)
    if ((Math.abs(x - car.x) > 0.01 || Math.abs(y - car.y) > 0.01 || Math.abs(h - (car.heading ?? h)) > 0.001) && this.blocked(car, x, y, h, inp)) {
      car.v = 0
      car.stuck += dt
    } else {
      if (switched && car.holding && car.holding !== node.j && car.holding !== ne.a.j && car.holding !== ne.b.j) this.release(car)
      car.e = ne
      car.sign = nsign
      car.d = nd
      car.si = POSE.si
      car.lane = nlane
      car.centre = centre
      car.jx = Math.abs(jx) < 0.5 ? 0 : jx
      car.jy = Math.abs(jy) < 0.5 ? 0 : jy
      car.x = x
      car.y = y
      car.heading = h
      if (switched) car.next = null
      car.atLight = car.why === 'red' || (!!car.lead?.atLight && car.lead.v < 2 * TILE)
      car.stuck = car.v < 0.15 * TILE && !car.pullOver && now >= car.bumped && !car.atLight ? car.stuck + dt : 0
    }
    // Out of the junction: let the next car in.
    const held = car.holding
    if (held && Math.hypot(car.x - held.x, car.y - held.y) > held.r + car.len / 2 + 4 && (car.sign > 0 ? car.e.a.j : car.e.b.j) === held) this.release(car)
    car.moving = car.v > 4
    car.fade = car.leaving ? car.fade - dt * FADE_PER_S : Math.min(1, car.fade + dt * FADE_PER_S)
    car.alpha = Math.max(0, car.fade)
    car.dir = facingFor(car.heading ?? 0, car.dir)
    car.baseOff = baseFor(car.heading ?? 0, car.len)
  }

  /** Whether a car at (x, y, h) would overlap another vehicle or the player (moving apart is allowed). */
  private blocked(car: Car, x: number, y: number, h: number, inp: TrafficInput): boolean {
    for (const o of this.cars) {
      if (o === car || (o.leaving && o.fade < 0.3)) continue
      const oh = o.heading ?? 0
      // Oncoming traffic in its own lane may pass close by (narrow two-way streets leave little room).
      const pad = Math.cos(oh - h) < -0.5 ? 0 : 2
      if (!overlaps(x, y, h, car.len, car.wid, o.x, o.y, oh, o.len, o.wid, pad)) continue
      // Already tangled (a spawn or a rebuild did it): only moves that pull apart.
      if (overlaps(car.x, car.y, car.heading ?? 0, car.len, car.wid, o.x, o.y, oh, o.len, o.wid, 2) && Math.hypot(x - o.x, y - o.y) > Math.hypot(car.x - o.x, car.y - o.y)) continue
      car.why = 'blocked:car'
      car.blocker = o
      return true
    }
    for (const b of inp.solids ?? [])
      if (overlaps(x, y, h, car.len, car.wid, b.x, b.y, b.h, b.len, b.wid, 2) && !overlaps(car.x, car.y, car.heading ?? 0, car.len, car.wid, b.x, b.y, b.h, b.len, b.wid, 2)) {
        car.why = 'blocked:solid'
        return true
      }
    const p = inp.player
    if (p && circleHits(x, y, h, car.len, car.wid, p.x, p.y, 12) && !circleHits(car.x, car.y, car.heading ?? 0, car.len, car.wid, p.x, p.y, 12)) {
      car.why = 'blocked:player'
      return true
    }
    return false
  }

  /**
   * Whether a car may enter a junction now: everyone inside is going its way, or coming straight at it and
   * going straight on (or both turning right). Anyone inside longer than a few seconds stops counting, so
   * a stuck car never holds a junction shut.
   */
  private mayEnter(j: Junction, car: Car, head: number, turn: number, now: number): boolean {
    let i = 0
    while (i < j.occ.length) {
      const o = j.occ[i]!
      if (o.car === car || now - o.at > 4000 || o.car.holding !== j || !this.cars.includes(o.car)) j.occ.splice(i, 1)
      else i++
    }
    if (j.held !== undefined && j.held > now) {
      let d = Math.abs(head - (j.heldHead ?? 0)) % (Math.PI * 2)
      if (d > Math.PI) d = Math.PI * 2 - d
      if (d > 0.5 && d < Math.PI - 0.5) return false
    }
    for (const o of j.occ) {
      let d = Math.abs(head - o.head) % (Math.PI * 2)
      if (d > Math.PI) d = Math.PI * 2 - d
      if (d < 0.5) continue
      const straight = Math.abs(turn) < 0.6 && Math.abs(o.turn) < 0.6
      const rights = turn > 0.6 && o.turn > 0.6
      if (d > Math.PI - 0.5 && (straight || rights)) continue
      return false
    }
    return true
  }

  /** Room on the edge it turns onto: no car parked across its first stretch. */
  private room(car: Car, nx: EdgeEnd): boolean {
    const need = car.len + GAP + TILE
    for (const o of this.cars) {
      if (o === car || o.e !== nx.e || (o.leaving && o.fade < 0.3)) continue
      const at = nx.sign > 0 ? o.d : nx.e.len - o.d
      if (at - o.len / 2 < need && (o.sign === nx.sign || nx.e.oneway === 0) && o.v < 2 * TILE) return false
    }
    return true
  }

  /** The speed limit something in the lane ahead sets: stop and honk; a hit only if the player walks into it. */
  private yieldTo(car: Car, o: Obstacle, fx: number, fy: number, now: number, dt: number, tc?: (tx: number, ty: number) => number): number {
    // Someone on the sidewalk is no reason to stop (the car never leaves the road anyway).
    if (tc && !drivable(tc(Math.floor(o.x / TILE), Math.floor(o.y / TILE)))) return Infinity
    const rx = o.x - car.x
    const ry = o.y - car.y
    const along = rx * fx + ry * fy
    if (along < -car.len / 2 || along > car.len / 2 + 7 * TILE) return Infinity
    const side = Math.abs(rx * -fy + ry * fx)
    if (side > car.wid / 2 + 10) return Infinity
    const gap = along - car.len / 2 - 12
    if (o.hittable && o.moving && gap < 2 && along > -car.len / 2 + 6 && car.v > 4 * TILE && car.fade > 0.5) {
      this.onHit?.(car, car.v, fx, fy)
      car.v *= 0.3
      car.bumped = now + 1200
      say(car, car.kind === 'waymo' ? '*alarmed chime*' : 'HONK!', now, 1.5)
      return 0
    }
    const lim = gap <= 0 ? 0 : Math.sqrt(2 * BRAKE * gap)
    if (gap < 1.5 * TILE && car.v < 1) {
      car.waited += dt
      if (car.waited > 1.2 && !car.bubble) {
        say(car, car.kind === 'waymo' || car.kind === 'zoox' || car.kind === 'cybercab' ? '*polite chime*' : 'HONK!', now, 1.5)
        car.waited = -3
      }
    }
    return lim
  }

  /** The edge to take at a node: straight on most often, never back the way it came unless it must. */
  private choose(car: Car, node: Node, strict = true): EdgeEnd | null {
    let total = 0
    let best: EdgeEnd | null = null
    for (const end of node.ends) {
      if (end.e === car.e) continue
      if (strict && end.e.oneway && end.sign !== end.e.oneway) continue
      const room = end.e.len
      if (room < car.len) continue
      const ang = Math.abs(turnAngle(car, end))
      // Sharp switchbacks (an odd junction, a ramp doubling back) only as a last resort.
      let w = ang < 0.5 ? 4 : ang < 2.0 ? 1 : 0.05
      if (end.e.fast && !car.e.fast) w *= 0.3
      total += w
      if (Math.random() * total < w) best = end
    }
    // Boxed in by one-way streets (the map's data has a few of these): take any way out rather than
    // turning round on the spot.
    return best ?? (strict ? this.choose(car, node, false) : null)
  }
}

/** Scratch pose. */
const POSE = { x: 0, y: 0, h: 0, si: 0, centre: false }
/** Gap kept to the vehicle ahead, px. */
const GAP = 0.45 * TILE

const drivable = (tc: number) => tc === 1 || tc === 4

/**
 * How far ahead (from the front bumper, px) another vehicle's footprint enters this car's lane corridor
 * (its width, `look` long); Infinity if it doesn't.
 */
function corridorGap(car: Car, fx: number, fy: number, half: number, look: number, o: Car): number {
  const h = o.heading ?? 0
  const c = Math.cos(h)
  const s = Math.sin(h)
  const l = o.len / 2
  const w = o.wid / 2
  let best = Infinity
  // Corners, the middle and the middles of the long sides (a bus crossing sideways has no corner inside).
  for (let k = 0; k < 7; k++) {
    const u = k < 4 ? (k < 2 ? l : -l) : k === 4 ? 0 : k === 5 ? 0 : 0
    const v = k < 4 ? (k % 2 ? w : -w) : k === 4 ? 0 : k === 5 ? w : -w
    const px = o.x + c * u - s * v - car.x
    const py = o.y + s * u + c * v - car.y
    const along = px * fx + py * fy
    if (along < car.len / 2 - 4 || along > car.len / 2 + look) continue
    if (Math.abs(px * -fy + py * fx) > half) continue
    best = Math.min(best, along - car.len / 2)
  }
  return best
}

/** Whether two rotated rectangles (centre, heading, length, width) overlap, grown by `pad` px. */
function overlaps(ax: number, ay: number, ah: number, al: number, aw: number, bx: number, by: number, bh: number, bl: number, bw: number, pad: number): boolean {
  const dx = bx - ax
  const dy = by - ay
  const ra = Math.hypot(al, aw) / 2 + pad
  const rb = Math.hypot(bl, bw) / 2
  if (dx * dx + dy * dy > (ra + rb) * (ra + rb)) return false
  const ac = Math.cos(ah)
  const as = Math.sin(ah)
  const bc = Math.cos(bh)
  const bs = Math.sin(bh)
  // Separating axes: each rectangle's two axes.
  const axes = AXES
  axes[0] = ac
  axes[1] = as
  axes[2] = -as
  axes[3] = ac
  axes[4] = bc
  axes[5] = bs
  axes[6] = -bs
  axes[7] = bc
  for (let i = 0; i < 8; i += 2) {
    const ux = axes[i]!
    const uy = axes[i + 1]!
    const ea = (Math.abs(ac * ux + as * uy) * al) / 2 + (Math.abs(-as * ux + ac * uy) * aw) / 2 + pad
    const eb = (Math.abs(bc * ux + bs * uy) * bl) / 2 + (Math.abs(-bs * ux + bc * uy) * bw) / 2
    if (Math.abs(dx * ux + dy * uy) > ea + eb) return false
  }
  return true
}
const AXES = new Float64Array(8)

/** Whether a circle touches a rotated rectangle. */
function circleHits(x: number, y: number, h: number, l: number, w: number, cx: number, cy: number, r: number): boolean {
  const c = Math.cos(h)
  const s = Math.sin(h)
  const rx = cx - x
  const ry = cy - y
  const u = Math.max(-l / 2, Math.min(l / 2, rx * c + ry * s))
  const v = Math.max(-w / 2, Math.min(w / 2, -rx * s + ry * c))
  const px = x + c * u - s * v - cx
  const py = y + s * u + c * v - cy
  return px * px + py * py < r * r
}

/** Angle from the car's direction of travel to an edge leaving the node it's approaching. */
function turnAngle(car: Car, end: EdgeEnd): number {
  const e = car.e
  const k = e.cum.length
  // Arriving direction: the last piece before the node.
  const i = car.sign > 0 ? k - 2 : 0
  let ax = e.pts[i * 2 + 2]! - e.pts[i * 2]!
  let ay = e.pts[i * 2 + 3]! - e.pts[i * 2 + 1]!
  if (car.sign < 0) {
    ax = -ax
    ay = -ay
  }
  const n = end.e.cum.length
  const j = end.sign > 0 ? 0 : n - 2
  let bx = end.e.pts[j * 2 + 2]! - end.e.pts[j * 2]!
  let by = end.e.pts[j * 2 + 3]! - end.e.pts[j * 2 + 1]!
  if (end.sign < 0) {
    bx = -bx
    by = -by
  }
  return Math.atan2(ax * by - ay * bx, ax * bx + ay * by)
}

/** Keep right: a quarter of the paved width from the centre line (one-way streets: the middle). */
function laneOf(e: Edge): number {
  return e.oneway ? 0 : Math.max(12, (e.road.w * TILE) / 4)
}
