// Midnight Runners in the street: the server's `mr` push says where the crowd is (gathering at the
// first stop, running a leg between t0 and t1, holding at a stop, finished); this draws the ~100
// runners flowing along the streets of each leg, holds them at stops with the ten people listed
// there standing out front to talk to, plays the beat when you're near, lets you join (and paces
// you with the pack when you keep up), and checks you in at each stop.
import { type Actor, makeActor, moveActor } from '../engine/actors'
import { hash01 } from '../engine/math'
import { Cell, TILE } from '../engine/types'
import type { MrLive } from '../shared/fta'
import { runnerLook } from '../worlds/sf/people'
import type { Game } from './game'
import { net } from './net'
import { toast } from './store'
import { setBeat } from './ui/play/sound'
import { getPlay, setPlay } from './ui/play/state'
import { alongPath, dirOf, doorTiles, nearOpen, streetPath } from './walkers'

let mr: MrLive | null = null
let runners: Actor[] = []
let people: Actor[] = []
let crowdFor = ''
let joined = ''
let checked = new Set<number>()
let lastCheck = 0
const spread = 26

net.on((m) => {
  if (m.t !== 'fta') return
  if (m.m.k === 'state') mr = m.m.s.mr
  else if (m.m.k === 'mr') mr = m.m.mr
})

/** The tiles around a stop the crowd stands on. */
const standCache = new Map<string, [number, number][]>()
function standTiles(g: Game, x: number, y: number): [number, number][] {
  const key = `${x},${y}`
  const hit = standCache.get(key)
  if (hit) return hit
  const map = g.map
  const out: [number, number][] = []
  const c = nearOpen(map, x, y, 24) ?? [x, y]
  for (let r = 0; r <= 9 && out.length < 140; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        const tx = c[0] + dx
        const ty = c[1] + dy
        if (tx >= 0 && ty >= 0 && tx < map.w && ty < map.h && map.cells[ty * map.w + tx] === Cell.Open) out.push([tx, ty])
      }
  standCache.set(key, out)
  return out
}

function ensureCrowd(live: MrLive): void {
  if (crowdFor === live.id) return
  crowdFor = live.id
  checked = new Set()
  runners = []
  for (let i = 0; i < live.runners; i++) {
    const a = makeActor(`mrr:${i}`, '', runnerLook(live.seed, i), 0, 0)
    a.ghost = true
    a.speed = 6.5
    a.data = { fresh: true }
    runners.push(a)
  }
  people = []
}

/** Where the pack's front is (tiles), and the path it runs. */
function packHead(g: Game, live: MrLive, now: number) {
  if (live.phase !== 'running' || !live.leg) return null
  const p = streetPath(g.map, live.leg.from, live.leg.to)
  const k = Math.max(0, Math.min(1, (now - live.leg.t0) / Math.max(1, live.leg.t1 - live.leg.t0)))
  return p ? { p, d: k * p.len[p.len.length - 1]! } : null
}

function stopIndex(live: MrLive): number {
  return live.phase === 'gathering' ? 0 : live.stop
}

export const midnightRunners = {
  /** The run is on and the player is outdoors in the city. */
  live(g: Game): MrLive | null {
    return mr && mr.phase !== 'finished' && g.map?.id === 'sf' ? mr : mr?.phase === 'finished' && g.map?.id === 'sf' ? mr : null
  },

  update(g: Game, dt: number, now: number): void {
    const live = this.live(g)
    if (!live) {
      setBeat(0)
      if (getPlay().mr) setPlay({ mr: null })
      return
    }
    ensureCrowd(live)
    const t = net.now()
    const head = packHead(g, live, t)
    const si = stopIndex(live)
    const stop = live.stops[Math.min(si, live.stops.length - 1)]!
    const stand = head ? null : standTiles(g, stop.x, stop.y)
    let cx = 0
    let cy = 0
    runners.forEach((a, i) => {
      let tx: number
      let ty: number
      let dir = a.dir
      if (head) {
        const lag = (i / runners.length) * spread + hash01(i, 7) * 3
        const at = alongPath(head.p, head.d - lag)
        const side = (Math.floor(hash01(i, 3) * 5) - 2) * 0.45
        const len = Math.hypot(at.dx, at.dy) || 1
        let ox = (-at.dy / len) * side
        let oy = (at.dx / len) * side
        if (g.map.cells[Math.floor(at.y + oy) * g.map.w + Math.floor(at.x + ox)] !== Cell.Open) ox = oy = 0
        tx = at.x + ox
        ty = at.y + oy
        dir = dirOf(at.dx, at.dy)
      } else {
        const tile = stand![(i * 7) % stand!.length]!
        const wob = Math.sin(now / 900 + i) * 0.2
        tx = tile[0] + hash01(i, 11) * 0.8 + wob
        ty = tile[1] + hash01(i, 13) * 0.8
      }
      const px = tx * TILE + 16
      const py = ty * TILE + 20
      const d = Math.hypot(px - a.x, py - a.y)
      if (a.data?.fresh || d > TILE * 12) {
        a.x = px
        a.y = py
        a.data = {}
      } else {
        const k = Math.min(1, dt * 7)
        a.x += (px - a.x) * k
        a.y += (py - a.y) * k
      }
      a.moving = d > 3
      if (a.moving) {
        a.walk += dt * 1.4
        a.dir = head ? dir : dirOf(px - a.x, py - a.y)
      } else if (!head) a.dir = dirOf(stop.x * TILE - a.x, stop.y * TILE - a.y)
      cx += a.x
      cy += a.y
    })
    cx /= runners.length || 1
    cy /= runners.length || 1
    // The ten people at a stop stand at the front of the crowd, named.
    const crowd = !head && live.phase !== 'finished' ? stop.crowd : []
    if (people.length !== crowd.length || people[0]?.id !== crowd[0]?.key) {
      // Spread out along the front of the crowd so their names don't overlap.
      const spots: [number, number][] = []
      for (const t of stand ?? []) if (spots.length < crowd.length && spots.every((s) => Math.abs(s[0] - t[0]) >= 3 || Math.abs(s[1] - t[1]) >= 2)) spots.push(t)
      people = crowd.map((c, i) => {
        const tile = spots[i] ?? stand![i % stand!.length]!
        const a = makeActor(c.key, c.name, c.look, tile[0] * TILE + 16, tile[1] * TILE + 20)
        a.tag = c.name.split(' ')[0]
        a.tagColor = '#ffd9f0'
        a.data = { spawn: { key: c.key, x: tile[0], y: tile[1], role: 'founder', still: true }, homeX: tile[0], homeY: tile[1], next: 0, talking: false, situation: `${live.name}: catching your breath at ${stop.name} between legs, music blasting from a speaker on wheels. You're a runner in the crowd.` }
        return a
      })
    }
    // Music and the player's place in it.
    const me = g.me
    const dist = Math.hypot(me.x - cx, me.y - cy) / TILE
    const near = dist < 28
    const playing = live.phase === 'running' || live.phase === 'stop' || (live.phase === 'gathering' && t > live.startAt - 60_000)
    setBeat(playing ? Math.max(0, 1 - dist / 32) : 0)
    const isJoined = joined === live.id
    if (isJoined && live.phase === 'running' && head && dist < 12) this.pace(g, head, dt)
    if (isJoined && (live.phase === 'stop' || live.phase === 'finished' || live.phase === 'gathering') && !checked.has(si) && now - lastCheck > 3000 && Math.hypot(me.x / TILE - stop.x, me.y / TILE - stop.y) < 26) {
      lastCheck = now
      void net.act('mr_checkin').then((r) => {
        if (r.ok) {
          checked.add(si)
          if (r.msg) toast(r.msg, 'good')
        }
      })
    }
    const stage = live.phase === 'running' ? `Running to ${live.stops[live.stop]?.name}` : live.phase === 'stop' ? `Stop ${live.stop}: ${stop.name}` : live.phase === 'gathering' ? `Meeting at ${live.stops[0]!.name}` : 'Finished'
    const view = { line: stage, joined: isJoined, near, checkins: checked.size, stops: live.stops.length }
    const cur = getPlay().mr
    if (!cur || cur.line !== view.line || cur.joined !== view.joined || cur.near !== view.near || cur.checkins !== view.checkins) setPlay({ mr: view })
  },

  /** Keeps a joined player with the pack while they don't steer. */
  pace(g: Game, head: { p: { pts: [number, number][]; len: number[] }; d: number }, dt: number): void {
    const inp = g.input.state()
    if (inp.dx || inp.dy || g.me.ride) return
    const at = alongPath(head.p, head.d - spread * 0.35)
    const gx = at.x * TILE + 16
    const gy = at.y * TILE + 20
    const dx = gx - g.me.x
    const dy = gy - g.me.y
    const d = Math.hypot(dx, dy)
    if (d < 6) return
    const step = Math.min(d, 7.5 * TILE * dt)
    g.me.path = undefined
    const from = { x: g.me.x, y: g.me.y }
    g.me.moving = moveActor(g.map, g.me, (dx / d) * step, (dy / d) * step)
    // Never jog into a doorway (it would open the building).
    if (doorTiles(g.map).has(Math.floor(g.me.y / TILE) * g.map.w + Math.floor(g.me.x / TILE))) {
      g.me.x = from.x
      g.me.y = from.y
      g.me.moving = false
    }
    if (g.me.moving) {
      g.me.walk += dt
      g.me.dir = dirOf(dx, dy)
    }
  },

  actors(g: Game): Actor[] {
    if (!this.live(g)) return []
    const r = g.renderer
    const x0 = r.cam.x - 80
    const y0 = r.cam.y - 80
    const x1 = r.cam.x + r.viewW + 80
    const y1 = r.cam.y + r.viewH + 120
    const out = runners.filter((a) => a.x > x0 && a.x < x1 && a.y > y0 && a.y < y1)
    return out.concat(people)
  },

  /** People at the stop you can talk to. */
  people(): Actor[] {
    return people
  },

  /** Near enough to join, and not in yet. */
  canJoin(g: Game): boolean {
    const live = this.live(g)
    const v = getPlay().mr
    return !!live && live.phase !== 'finished' && !!v?.near && joined !== live.id
  },

  async join(): Promise<void> {
    const r = await net.act('mr_join')
    if (r.ok && mr) {
      joined = mr.id
      toast(r.msg ?? 'You’re running with Midnight Runners.', 'good')
      const ck = (r.data as { checkins?: number[] } | undefined)?.checkins
      if (ck) for (const i of ck) checked.add(i)
    } else if (r.msg) toast(r.msg, 'bad')
  },

  async leave(): Promise<void> {
    joined = ''
    await net.act('mr_leave')
    setPlay({ mr: getPlay().mr ? { ...getPlay().mr!, joined: false } : null })
  },
}
