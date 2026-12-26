// A heist on the page: what F does at each step (case the place from the street, chat up an
// employee at the bar, swipe in at the reader, take the prize), the arrow to the next place, the
// prize waiting at the back of the floor, and the guard walking a loop who gives chase if he sees
// you. Getting back out to the street finishes the job. The server (server/heist.ts) decides.
import { type Actor, makeActor, say } from '../engine/actors'
import { randomLook } from '../engine/art/people'
import { Cell, DIRS, type GameMap, TILE } from '../engine/types'
import type { Heist } from '../shared/play'
import { buildingById } from '../worlds/sf/regions'
import type { Game, Interaction } from './game'
import { enterBroken } from './interact'
import { net } from './net'
import { setUi, toast } from './store'
import { sfx } from './ui/play/sound'
import { getPlay, setPlay } from './ui/play/state'

const BARS = new Set(['bar', 'night_club'])

/** On the floor: the prize's tile, the guard and his loop. */
let floor: { map: string; prize: [number, number]; loop: [number, number][]; guard: Actor; leg: number; chasing: boolean } | null = null
let leaving = false

const heistNow = (): Heist | null => getPlay().view?.heist ?? null

/** The prize at the back (the open tile farthest from the way out) and a loop around the room. */
function layFloor(map: GameMap, h: Heist): NonNullable<typeof floor> {
  const exit = map.doors.find((d) => d.kind === 'exit') ?? { x: Math.floor(map.w / 2), y: map.h - 1 }
  let prize: [number, number] = [2, 3]
  let far = -1
  for (let y = 3; y < map.h - 1; y++)
    for (let x = 1; x < map.w - 1; x++) {
      const d = Math.hypot(x - exit.x, y - exit.y)
      if (map.cells[y * map.w + x] === Cell.Open && d > far) ((far = d), (prize = [x, y]))
    }
  // The loop: the corners of the open floor, walked in order.
  const open = (x: number, y: number) => map.cells[y * map.w + x] === Cell.Open
  const pick = (x: number, y: number): [number, number] => {
    for (let r = 0; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (open(x + dx, y + dy)) return [x + dx, y + dy]
    return [x, y]
  }
  const loop = [pick(2, 3), pick(map.w - 3, 3), pick(map.w - 3, map.h - 3), pick(2, map.h - 3)]
  const guard = makeActor('heist_guard', 'Security', randomLook(`guard|${h.building}`, { formal: 1 }), loop[1]![0] * TILE + 16, loop[1]![1] * TILE + 20)
  guard.tag = 'Security'
  guard.tagColor = '#ff9a9a'
  guard.speed = 2.2
  return { map: map.id, prize, loop, guard, leg: 2, chasing: false }
}

async function run(name: string, args: Record<string, unknown> = {}): Promise<boolean> {
  const r = await net.act(name, args)
  if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  return r.ok
}

export const heist = {
  /** What F does for the caper here, or null. */
  interaction(g: Game): Interaction | null {
    const h = heistNow()
    if (!h) return null
    const b = buildingById(h.building)
    if (!b?.door) return null
    const me = { x: g.me.x / TILE, y: g.me.y / TILE }
    if (h.step === 'case' && g.map.outdoor && Math.hypot(b.door.x - me.x, b.door.y - me.y) < 14)
      return {
        label: `Case ${b.name} (watch the guard)`,
        run: () => {
          setUi({ fade: 'Watching the guard’s round…' })
          setTimeout(() => {
            setUi({ fade: null })
            void run('heist_case')
          }, 2200)
        },
      }
    const here = g.buildingHere()
    if (h.step === 'badge' && here && BARS.has(here.kind)) return { label: `Chat up someone from ${b.company?.name ?? b.name} for a badge`, run: () => setPlay({ con: { name: b.company?.name ?? b.name } }) }
    if (h.step === 'in' && g.map.outdoor && Math.hypot(h.reader.x + 0.5 - me.x, h.reader.y + 0.5 - me.y) < 2.5)
      return {
        label: 'Swipe the cloned badge',
        run: () =>
          void net.act('heist_enter').then((r) => {
            if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
            const to = (r.data as { enter?: string } | undefined)?.enter
            if (!r.ok || !to) return sfx.miss()
            sfx.open()
            enterBroken(b, to, false, false)
          }),
      }
    if (h.step === 'grab' && floor && g.map.id === floor.map && Math.hypot(floor.prize[0] + 0.5 - me.x, floor.prize[1] + 0.5 - me.y) < 1.6)
      return { label: `Take ${h.prize.name.replace(/^An? /, 'the ').toLowerCase()}`, run: () => void run('heist_grab').then((ok) => ok && sfx.cash()) }
    return null
  },

  update(g: Game, dt: number, now: number): void {
    const h = heistNow()
    if (!h) {
      floor = null
      return
    }
    // Out on the street with the prize: the job's done.
    if (h.step === 'out' && g.map.outdoor && !leaving) {
      leaving = true
      void run('heist_out').finally(() => (leaving = false))
    }
    const inside = g.map.id === `b:${h.building}:0`
    if (!inside) {
      floor = null
      return
    }
    if (!floor || floor.map !== g.map.id) floor = layFloor(g.map, h)
    const gd = floor.guard
    const dx = g.me.x - gd.x
    const dy = g.me.y - gd.y
    const d = Math.hypot(dx, dy)
    // He sees you three tiles ahead of him, or anywhere at arm's length.
    const [fx, fy] = DIRS[gd.dir]!
    const ahead = (dx * fx! + dy * fy!) / Math.max(1, d)
    if (!floor.chasing && (d < TILE * 1.2 || (d < TILE * 3.5 && ahead > 0.5))) {
      floor.chasing = true
      gd.speed = 3.4
      say(gd, 'Hey! You’re not supposed to be here!', now, 3)
      sfx.alarm()
    }
    if (floor.chasing && d < 18) {
      floor = null
      setPlay({ game: null, con: null })
      void net.act('guard_caught', { building: h.building }).then((r) => {
        if (r.msg) toast(r.msg, 'bad')
        g.exitToStreet()
      })
      return
    }
    const [tx, ty] = floor.chasing ? [g.me.x, g.me.y] : [floor.loop[floor.leg]![0] * TILE + 16, floor.loop[floor.leg]![1] * TILE + 20]
    const ddx = tx - gd.x
    const ddy = ty - gd.y
    const dd = Math.hypot(ddx, ddy)
    if (!floor.chasing && dd < 4) floor.leg = (floor.leg + 1) % floor.loop.length
    else if (dd > 0.5) {
      const step = Math.min(dd, gd.speed * TILE * dt)
      const ok = (x: number, y: number) => g.map.cells[Math.floor(y / TILE) * g.map.w + Math.floor(x / TILE)] === Cell.Open
      const nx = gd.x + (ddx / dd) * step
      const ny = gd.y + (ddy / dd) * step
      if (ok(nx, gd.y)) gd.x = nx
      if (ok(gd.x, ny)) gd.y = ny
      gd.moving = true
      gd.walk += dt
      gd.dir = Math.abs(ddx) > Math.abs(ddy) ? (ddx < 0 ? 1 : 2) : ddy < 0 ? 3 : 0
    }
  },

  actors(): Actor[] {
    return floor ? [floor.guard] : []
  },

  /** Where the arrow points: the next place the caper needs you. */
  target(g: Game): { x: number; y: number; label: string } | null {
    const h = heistNow()
    if (!h) return null
    const b = buildingById(h.building)
    if (!b?.door) return null
    if (g.map.outdoor) {
      if (h.step === 'case') return { x: b.door.x * TILE + 16, y: b.door.y * TILE + 16, label: `Case ${b.name}` }
      if (h.step === 'badge' && h.bar) return { x: h.bar.x * TILE + 16, y: h.bar.y * TILE + 16, label: h.bar.name }
      if (h.step === 'in' || h.step === 'grab') return { x: h.reader.x * TILE + 16, y: h.reader.y * TILE + 16, label: 'Badge reader' }
      return null
    }
    if (floor && g.map.id === floor.map) {
      if (h.step === 'grab') return { x: floor.prize[0] * TILE + 16, y: floor.prize[1] * TILE + 16, label: 'The prize' }
      const exit = g.map.doors.find((d) => d.kind === 'exit')
      if (h.step === 'out' && exit) return { x: exit.x * TILE + 16, y: exit.y * TILE + 16, label: 'Out' }
    }
    return null
  },

  /** On the floor: the prize glinting, and the guard's round once you've cased the place. */
  draw(g: Game, ctx: CanvasRenderingContext2D, now: number, dpr: number): void {
    const h = heistNow()
    if (!h || !floor || g.map.id !== floor.map) return
    const z = g.renderer.zoom
    const at = (x: number, y: number) => {
      const [sx, sy] = g.renderer.mapToScreen(x * TILE + 16, y * TILE + 16)
      return [sx * dpr, sy * dpr] as const
    }
    ctx.save()
    ctx.setLineDash([4 * dpr, 6 * dpr])
    ctx.strokeStyle = 'rgba(255, 120, 120, 0.55)'
    ctx.lineWidth = 2 * dpr
    ctx.beginPath()
    floor.loop.forEach(([x, y], i) => {
      const [sx, sy] = at(x, y)
      if (i) ctx.lineTo(sx, sy)
      else ctx.moveTo(sx, sy)
    })
    ctx.closePath()
    ctx.stroke()
    ctx.setLineDash([])
    if (h.step === 'grab') {
      const [px, py] = at(floor.prize[0], floor.prize[1])
      const s = Math.max(1, z * 2)
      const bob = Math.sin(now / 300) * s
      ctx.fillStyle = 'rgba(255, 211, 74, 0.35)'
      ctx.fillRect(px - 9 * s, py - 9 * s + bob, 18 * s, 16 * s)
      ctx.fillStyle = '#1c1626'
      ctx.fillRect(px - 7 * s, py - 7 * s + bob, 14 * s, 12 * s)
      ctx.fillStyle = h.prize.kind === 'prototype' ? '#c9cdd6' : h.prize.kind === 'deck' ? '#fff6e9' : '#4a4e58'
      ctx.fillRect(px - 6 * s, py - 6 * s + bob, 12 * s, 10 * s)
      ctx.fillStyle = '#ff9a4d'
      ctx.fillRect(px - 2 * s, py - 3 * s + bob, 4 * s, 4 * s)
    }
    ctx.restore()
  },

  /** The con at the bar: the player's line to the employee. */
  async con(line: string): Promise<void> {
    const r = await net.act('heist_badge', { method: 'con', line })
    if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
    if (r.ok) setPlay({ con: null })
  },
}
