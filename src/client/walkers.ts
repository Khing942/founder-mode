// Employees out on errands, drawn as real people: each walks (or rides a Lime or a Waymo) along the streets
// between the tiles the server gives (`agents` push: move {from, to, t0, t1, mode}), with a name
// tag, what they say in a bubble, and a progress ring at the place they're headed. Clicking one
// opens their Slack chat (openEmployeeChat). Also the street pathfinding the runners use.
import { type Actor, makeActor, say } from '../engine/actors'
import { Cell, type Door, type GameMap, TILE } from '../engine/types'
import type { AgentLive } from '../shared/fta'
import type { Game } from './game'
import { net } from './net'
import { getUi, setUi } from './store'
import { setPlay } from './ui/play/state'

// ---------------------------------------------------------------- street paths

const paths = new Map<string, { pts: [number, number][]; len: number[] }>()

/**
 * Tiles from a to b over open ground (8-way, never through a building), searched in the box around
 * both plus a margin. Null when there's no way. Cached.
 */
export function streetPath(map: GameMap, a: [number, number], b: [number, number]): { pts: [number, number][]; len: number[] } | null {
  const key = `${map.id}|${a}|${b}`
  const hit = paths.get(key)
  if (hit) return hit
  const doors = doorTiles(map)
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < map.w && y < map.h && map.cells[y * map.w + x] === Cell.Open && !doors.has(y * map.w + x)
  const s = nearOpen(map, a[0], a[1])
  const g = nearOpen(map, b[0], b[1])
  if (!s || !g) return null
  const m = 60
  const x0 = Math.max(0, Math.min(s[0], g[0]) - m)
  const y0 = Math.max(0, Math.min(s[1], g[1]) - m)
  const x1 = Math.min(map.w - 1, Math.max(s[0], g[0]) + m)
  const y1 = Math.min(map.h - 1, Math.max(s[1], g[1]) + m)
  const bw = x1 - x0 + 1
  const bh = y1 - y0 + 1
  const prev = new Int32Array(bw * bh).fill(-1)
  const q = new Int32Array(bw * bh)
  const at = (x: number, y: number) => (y - y0) * bw + (x - x0)
  let head = 0
  let tail = 0
  const start = at(s[0], s[1])
  const goal = at(g[0], g[1])
  prev[start] = start
  q[tail++] = start
  const DIR = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const
  while (head < tail) {
    const cur = q[head++]!
    if (cur === goal) break
    const cx = (cur % bw) + x0
    const cy = Math.floor(cur / bw) + y0
    for (const [dx, dy] of DIR) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < x0 || ny < y0 || nx > x1 || ny > y1 || !open(nx, ny)) continue
      if (dx && dy && (!open(cx + dx, cy) || !open(cx, cy + dy))) continue
      const ni = at(nx, ny)
      if (prev[ni] !== -1) continue
      prev[ni] = cur
      q[tail++] = ni
    }
  }
  if (prev[goal] === -1) return null
  const raw: [number, number][] = []
  for (let k = goal; ; k = prev[k]!) {
    raw.push([(k % bw) + x0, Math.floor(k / bw) + y0])
    if (k === start) break
  }
  raw.reverse()
  // Keep the corners only, then measure.
  const pts: [number, number][] = [raw[0]!]
  for (let i = 1; i < raw.length - 1; i++) {
    const [px, py] = raw[i - 1]!
    const [cx, cy] = raw[i]!
    const [nx, ny] = raw[i + 1]!
    if (cx - px !== nx - cx || cy - py !== ny - cy) pts.push(raw[i]!)
  }
  if (raw.length > 1) pts.push(raw[raw.length - 1]!)
  const len = [0]
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]))
  const out = { pts, len }
  paths.set(key, out)
  if (paths.size > 60) paths.delete(paths.keys().next().value!)
  return out
}

const doorMaps = new Map<string, Map<number, Door>>()

/** Every door on a map by tile index: paths go round them, so nobody walks into a building by accident. */
export function doorTiles(map: GameMap): Map<number, Door> {
  let s = doorMaps.get(map.id)
  if (!s || (map.outdoor ? false : s.size !== map.doors.length)) {
    s = new Map(map.doors.map((d) => [d.y * map.w + d.x, d]))
    doorMaps.set(map.id, s)
  }
  return s
}

/** The point `d` tiles along a path, and the direction it's heading. */
export function alongPath(p: { pts: [number, number][]; len: number[] }, d: number): { x: number; y: number; dx: number; dy: number } {
  const total = p.len[p.len.length - 1]!
  const t = Math.max(0, Math.min(total, d))
  let i = 1
  while (i < p.len.length - 1 && p.len[i]! < t) i++
  const a = p.pts[i - 1]!
  const b = p.pts[Math.min(i, p.pts.length - 1)]!
  const seg = Math.max(1e-6, p.len[i]! - p.len[i - 1]!)
  const k = p.pts.length > 1 ? (t - p.len[i - 1]!) / seg : 0
  return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, dx: b[0] - a[0], dy: b[1] - a[1] }
}

/** The nearest open tile to (x, y). */
export function nearOpen(map: GameMap, x: number, y: number, reach = 16): [number, number] | null {
  const x0 = Math.round(x)
  const y0 = Math.round(y)
  for (let r = 0; r <= reach; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const tx = x0 + dx
        const ty = y0 + dy
        if (tx >= 0 && ty >= 0 && tx < map.w && ty < map.h && map.cells[ty * map.w + tx] === Cell.Open) return [tx, ty]
      }
  return null
}

export const dirOf = (dx: number, dy: number) => (Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0) as Actor['dir']

// ---------------------------------------------------------------- employees

const routed = new WeakMap<[number, number][], { pts: [number, number][]; len: number[] }>()

/** A server route (its corners) measured for alongPath. */
function routeOf(pts: [number, number][]): { pts: [number, number][]; len: number[] } {
  let r = routed.get(pts)
  if (!r) {
    const len = [0]
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]))
    r = { pts, len }
    routed.set(pts, r)
  }
  return r
}

let agents: AgentLive[] = []
const actors = new Map<string, Actor>()
const said = new Map<string, string>()

net.on((m) => {
  if (m.t !== 'fta') return
  if (m.m.k === 'state') agents = m.m.s.agents
  else if (m.m.k === 'agents') agents = m.m.list
})

/** Opens an employee's Slack chat: the Slack app reads `slackWith` from the play store. */
export function openEmployeeChat(key: string): void {
  setPlay({ slackWith: key })
  setUi({ phone: 'slack' })
}

/** Employees at their desks in the company's office: who sits where, by map. */
const seated = new Map<string, Actor>()
const DESKS = new Set(['desk', 'standing_desk', 'desk_pod'])

/**
 * Inside the company's office: everyone not out on an errand sits at a desk (furniture order, the
 * offices sharing the team), facing the screen; anyone without a desk stands by the wall.
 */
function seatTeam(g: Game, map: GameMap): boolean {
  const co = getUi().company
  const offices = co ? [co.office, ...(co.extraOffices ?? [])].filter((x): x is string => !!x) : []
  const index = offices.indexOf(map.id)
  if (!co || index < 0) {
    seated.clear()
    return false
  }
  const out = new Set(agents.filter((a) => a.status === 'away' || (a.map === 'sf' && a.status !== 'idle')).map((a) => a.key))
  const here = co.employees.filter((e, i) => i % offices.length === index && !out.has(e.key))
  const desks = (g.units.get(map.id)?.furniture ?? []).filter((f) => DESKS.has(f.kind))
  const keep = new Set<string>()
  here.forEach((e, i) => {
    const d = desks[i]
    const x = d ? d.x : 2 + (i - desks.length)
    const y = d ? d.y + 1 : map.h - 3
    let a = seated.get(e.key)
    if (!a) {
      a = makeActor(`desk:${e.key}`, e.name, e.look, x * TILE + 16, y * TILE + 20)
      a.ghost = true
      a.tagColor = '#b8f5c8'
      seated.set(e.key, a)
    }
    a.look = e.look
    a.x = x * TILE + 16
    a.y = y * TILE + 20
    a.dir = d ? 3 : 0
    a.pose = d ? 'sit' : 'walk'
    a.moving = false
    a.tag = `${e.name.split(' ')[0]} · ${d ? e.title.split(' ').slice(-1)[0] : 'needs a desk'}`
    keep.add(e.key)
  })
  for (const k of seated.keys()) if (!keep.has(k)) seated.delete(k)
  return true
}

export const walkers = {
  update(g: Game, now: number): void {
    const map = g.map
    const live = new Set<string>()
    if (map && seatTeam(g, map)) {
      actors.clear()
      return
    }
    if (!map?.outdoor || map.id !== 'sf') return
    const t = net.now()
    for (const ag of agents) {
      if (ag.status === 'away' || ag.map !== map.id) continue
      live.add(ag.key)
      let a = actors.get(ag.key)
      if (!a) {
        a = makeActor(`ag:${ag.key}`, ag.name, ag.look, ag.x * TILE + 16, ag.y * TILE + 20)
        a.ghost = true
        a.tagColor = '#b8f5c8'
        actors.set(ag.key, a)
      }
      a.look = ag.look
      a.tag = `${ag.name.split(' ')[0]} · ${ag.title.split(' ')[0]}`
      let tx = ag.x
      let ty = ag.y
      let dir = a.dir
      if (ag.move && t < ag.move.t1) {
        const k = Math.max(0, Math.min(1, (t - ag.move.t0) / Math.max(1, ag.move.t1 - ag.move.t0)))
        // The server's own route when it sent one (the pace it timed), else a path found here.
        const p = ag.move.path && ag.move.path.length > 1 ? routeOf(ag.move.path) : streetPath(map, ag.move.from, ag.move.to)
        if (p) {
          const at = alongPath(p, k * p.len[p.len.length - 1]!)
          tx = at.x
          ty = at.y
          dir = dirOf(at.dx, at.dy)
        } else {
          tx = ag.move.from[0] + (ag.move.to[0] - ag.move.from[0]) * k
          ty = ag.move.from[1] + (ag.move.to[1] - ag.move.from[1]) * k
        }
        a.ride = ag.move.mode === 'lime' ? 'scooter' : ag.move.mode === 'waymo' && t >= ag.move.t0 ? 'waymo' : null
      } else {
        a.ride = null
        if (ag.move) [tx, ty] = ag.move.to
      }
      const px = tx * TILE + 16
      const py = ty * TILE + 20
      const moved = Math.hypot(px - a.x, py - a.y)
      // Snap on big jumps (a new errand across town), glide otherwise.
      if (moved > TILE * 6) {
        a.x = px
        a.y = py
      } else {
        a.x += (px - a.x) * 0.35
        a.y += (py - a.y) * 0.35
      }
      a.moving = moved > 0.6
      if (a.moving) a.walk += 1 / 60
      a.dir = dir
      const line = ag.say || ''
      if (line && said.get(ag.key) !== line) {
        said.set(ag.key, line)
        say(a, line, now, 6)
      }
    }
    for (const k of actors.keys()) if (!live.has(k)) actors.delete(k)
  },

  actors(): Actor[] {
    return seated.size ? [...actors.values(), ...seated.values()] : [...actors.values()]
  },

  /** Where each employee is headed and how far along they are, for the progress rings. */
  rings(): { x: number; y: number; progress: number; label: string; name: string }[] {
    return agents.filter((a) => a.dest && a.status !== 'idle' && a.status !== 'away').map((a) => ({ x: a.dest!.x, y: a.dest!.y, progress: a.progress, label: a.doing || a.dest!.name, name: a.name.split(' ')[0]! }))
  },

  /** A click on an employee (map pixels): opens their Slack chat. */
  click(mx: number, my: number): boolean {
    for (const [key, a] of [...actors, ...seated])
      if (Math.abs(a.x - mx) < 14 && my < a.y + 6 && my > a.y - 50) {
        openEmployeeChat(key)
        return true
      }
    return false
  },
}
