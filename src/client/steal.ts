// Quick theft on the page, GTA-simple: hold G at a shop's shelves to pocket something (F still
// buys), F to take a laptop or phone someone left on a table, F to smash a parked car's window and
// take the bag on the seat (holding G there still steals the car). The server (crime.ts) decides
// what it's worth and how much heat it draws; everything taken is loot that sells at the Union
// Square Market.
import { say, tileOf } from '../engine/actors'
import { hash01, hashStr } from '../engine/math'
import { DIRS, type Placed, TILE } from '../engine/types'
import type { CrimeView } from '../shared/fta'
import { worldTime } from '../shared/clock'
import { carName } from '../shared/market'
import { pocketable } from '../shared/play'
import { itemDef } from '../worlds/sf/items'
import { objectKind } from '../worlds/sf/objects'
import type { ParkedCar } from './drive'
import type { Game, Interaction } from './game'
import { net } from './net'
import { toast, uiBusy } from './store'
import { sfx } from './ui/play/sound'

/** Shop fixtures something comes off. */
const SHELVES = new Set(['grocery_shelf', 'produce_bin', 'clothing_rack', 'display_table', 'bread_rack', 'cheese_case'])
/** Tables someone might leave a laptop or a phone on. */
const TABLES = new Set(['cafe_table', 'restaurant_table', 'study_table', 'coffee_table', 'desk', 'standing_desk'])
/** Seconds of holding G at a shelf. */
const POCKET_S = 0.6
/** Within this many px of a parked car's side to reach in. */
const REACH = 1.4 * TILE

/** Taken this session: tables by `${map}|${x}|${y}|${day}`, cars by id. */
const taken = new Set<string>()
let pocket = 0
let busyUntil = 0

const day = () => worldTime(net.now()).day

/** What's on a table today, if anything: a laptop on desks, a phone or a laptop at a café. */
function onTable(g: Game, o: Placed): 'laptop' | 'phone' | null {
  if (!TABLES.has(o.kind) || !g.map.id.startsWith('b:')) return null
  const key = `${g.map.id}|${o.x}|${o.y}|${day()}`
  if (taken.has(key)) return null
  const h = hash01(hashStr(`snatch|${key}`))
  if (h > 0.22) return null
  return o.kind.includes('desk') || o.kind === 'study_table' || h < 0.1 ? 'laptop' : 'phone'
}

/** A bag on the seat of about a third of the cars parked at the kerb (never yours, never one you left). */
const hasBag = (c: ParkedCar) => !c.own && !c.id.startsWith('pc|left|') && !taken.has(c.id) && hash01(hashStr(`bag|${c.id}`)) < 0.3

/** The object of one of these kinds you face (indoors, a tile further up counts, as for the game's own). */
function facing(g: Game, kinds: Set<string>): Placed | null {
  const [mx, my] = tileOf(g.me)
  const [dx, dy] = DIRS[g.me.dir]!
  const fx = mx + dx!
  const fy = my + dy!
  for (const o of g.map.objects) {
    if (!kinds.has(o.kind)) continue
    const k = objectKind(o.kind)
    if (k && fx >= o.x && fx < o.x + k.foot[0] && fy >= o.y && fy <= o.y + k.foot[1]) return o
  }
  return null
}

function nearBag(g: Game): ParkedCar | null {
  if (!g.map.outdoor || g.drive.ride) return null
  let best: ParkedCar | null = null
  let bd = REACH
  for (const c of g.drive.parked) {
    const d = Math.hypot(c.x - g.me.x, c.y - g.me.y) - c.len / 2
    if (d < bd && hasBag(c)) ((bd = d), (best = c))
  }
  return best
}

/** Something off this shop's shelves: one of the priciest few it sells. */
function pick(g: Game): string | null {
  const b = g.buildingHere()
  const list = (b?.sells ?? []).filter((id) => {
    const d = itemDef(id)
    return !!d && pocketable(d)
  })
  if (!list.length) return null
  list.sort((a, b) => itemDef(b)!.price - itemDef(a)!.price)
  return list[Math.floor(Math.random() * Math.min(3, list.length))]!
}

/** Tells the server what you took; whether you got it, and whether anyone noticed. */
async function report(g: Game, args: Record<string, unknown>): Promise<{ ok: boolean; seen: boolean }> {
  const seen = g.witnessesAt(g.me.x, g.me.y, 6)
  const r = await net.act('crime', { ...args, witnesses: seen.count, police: seen.police })
  const d = r.data as { response?: string; crime?: CrimeView } | undefined
  if (d?.crime) g.police.apply(d.crime)
  const noticed = !!d?.response && d.response !== 'none'
  if (r.msg) toast(r.msg, !r.ok || noticed ? 'bad' : 'good')
  if (r.ok) sfx.cash()
  else sfx.miss()
  return { ok: r.ok, seen: noticed }
}

/** Someone nearby notices. */
function shout(g: Game, line: string): void {
  const a = g.npcsHere().sort((x, y) => Math.hypot(x.x - g.me.x, x.y - g.me.y) - Math.hypot(y.x - g.me.x, y.y - g.me.y))[0]
  if (a && Math.hypot(a.x - g.me.x, a.y - g.me.y) < 8 * TILE) say(a, line, performance.now(), 3)
}

export const steal = {
  /** Holding G at a shelf fills the bar; full, you pocket something. Call every frame. */
  update(g: Game, dt: number, now: number): void {
    const shelf = !g.map.outdoor && !g.drive.ride && !uiBusy() && now > busyUntil && g.input.held('KeyG') ? facing(g, SHELVES) : null
    if (!shelf || !pick(g)) {
      pocket = 0
      return
    }
    pocket = Math.min(1, pocket + dt / POCKET_S)
    if (pocket < 1) return
    pocket = 0
    busyUntil = now + 1600
    const item = pick(g)
    if (item) void report(g, { kind: 'shoplift', item }).then((r) => r.seen && shout(g, 'Hey! You have to pay for that!'))
  },

  /** 0..1 while pocketing something (for the touch Steal button's ring). */
  progress: (): number => pocket,

  /** What F does here: buy (hold G to steal) at a shelf, take a laptop or phone, grab a car's bag. */
  interaction(g: Game): Interaction | null {
    if (g.map.outdoor) {
      const car = nearBag(g)
      if (!car) return null
      return {
        label: `Take the bag from the ${carName(car.model)} · hold G to steal the car`,
        run: () => {
          sfx.smash()
          void report(g, { kind: 'snatch', item: 'bag' }).then((r) => r.ok && taken.add(car.id))
        },
      }
    }
    const shelf = facing(g, SHELVES)
    if (shelf && pick(g)) return { label: 'Buy something · hold G to steal', run: () => g.openShop() }
    const table = facing(g, TABLES)
    const what = table ? onTable(g, table) : null
    if (!table || !what) return null
    return {
      label: `Take the ${what} off the table`,
      run: () =>
        void report(g, { kind: 'snatch', item: what }).then((r) => {
          if (!r.ok) return
          taken.add(`${g.map.id}|${table.x}|${table.y}|${day()}`)
          if (r.seen) shout(g, 'Hey! That’s mine!')
        }),
    }
  },

  /** Laptops and phones on tables, bags on car seats nearby, and the pocketing bar. */
  draw(g: Game, ctx: CanvasRenderingContext2D, now: number, dpr: number): void {
    const z = g.renderer.zoom
    const s = Math.max(1, z * 2)
    const at = (x: number, y: number) => {
      const [sx, sy] = g.renderer.mapToScreen(x, y)
      return [sx * dpr, sy * dpr] as const
    }
    if (g.map.outdoor) {
      for (const c of g.drive.parked) {
        if (Math.hypot(c.x - g.me.x, c.y - g.me.y) > 7 * TILE || !hasBag(c)) continue
        const [x, y] = at(c.x, c.y - 30)
        const bob = Math.sin(now / 300 + c.x) * s
        ctx.fillStyle = '#1c1626'
        ctx.fillRect(x - 5 * s, y - 4 * s + bob, 10 * s, 8 * s)
        ctx.fillStyle = '#c8925a'
        ctx.fillRect(x - 4 * s, y - 3 * s + bob, 8 * s, 6 * s)
        ctx.fillStyle = '#8a5a2b'
        ctx.fillRect(x - 2 * s, y - 5 * s + bob, 4 * s, 2 * s)
      }
    } else if (g.map.id.startsWith('b:')) {
      for (const o of g.map.objects) {
        const what = onTable(g, o)
        if (!what) continue
        const k = objectKind(o.kind)!
        const [x, y] = at(o.x * TILE + (k.foot[0] * TILE) / 2, o.y * TILE + 4)
        ctx.fillStyle = '#1c1626'
        if (what === 'laptop') {
          ctx.fillRect(x - 5 * s, y - 5 * s, 10 * s, 7 * s)
          ctx.fillStyle = '#c9cdd6'
          ctx.fillRect(x - 4 * s, y - 4 * s, 8 * s, 5 * s)
          ctx.fillStyle = '#5aa0ff'
          ctx.fillRect(x - 3 * s, y - 3 * s, 6 * s, 3 * s)
        } else {
          ctx.fillRect(x - 2 * s, y - 4 * s, 5 * s, 7 * s)
          ctx.fillStyle = '#7cc7ff'
          ctx.fillRect(x - 1 * s, y - 3 * s, 3 * s, 5 * s)
        }
      }
    }
    if (pocket > 0) {
      const [x, y] = at(g.me.x, g.me.y - 64)
      const w = 36 * dpr
      ctx.fillStyle = 'rgba(16, 14, 24, 0.8)'
      ctx.fillRect(x - w / 2 - 2 * dpr, y - 2 * dpr, w + 4 * dpr, 8 * dpr)
      ctx.fillStyle = '#ff9a4d'
      ctx.fillRect(x - w / 2, y, w * pocket, 4 * dpr)
    }
  },
}
