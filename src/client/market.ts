// The Dallas Farmers Market on the page (src/shared/market.ts): two striped tents and a sign in the
// plaza, F there to open it (everything you carry, priced, one tap each or all at once), a stolen
// car driven or parked up to it sold to the chop shop, and an arrow there whenever you ask for
// one (the phone's Sell tab, the inventory, the hotbar's sell chip). The server (market.ts) pays.
import { hex, type Pix, textWidth } from '../engine/art/pix'
import { money } from '../engine/math'
import type { Extra } from '../engine/render'
import { TILE } from '../engine/types'
import { atMarket, carName, CHOP, MARKET } from '../shared/market'
import { objectKind } from '../worlds/sf/objects'
import type { ParkedCar } from './drive'
import type { Game, Interaction } from './game'
import { net } from './net'
import { getUi, setUi, toast } from './store'
import { sfx } from './ui/play/sound'

/** The tents, by tile centre (a 3 x 3 footprint each) and stripe colour. */
const TENTS: [number, number, number][] = [
  [MARKET.x - 2.3, MARKET.y + 0.1, 0],
  [MARKET.x + 1.6, MARKET.y + 0.3, 1],
]
const STRIPES = ['#c0362c', '#2f63b0', '#1fa39c']
/** The event tent with its table's banner reading MARKET. */
const tentPaint = (v: number) => (p: Pix) => {
  objectKind('tent_event')?.paint(p, 0, v)
  p.rect(30, 64, 36, 7, hex(STRIPES[v % 3]!))
  p.text('MARKET', Math.round(48 - textWidth('MARKET') / 2), 65, hex('#f4f2ea'))
}
const tentExtras: Extra[] = TENTS.map(([x, y, v]) => ({ key: `market|tent|${v}`, x: (x - 1.5) * TILE, y: (y + 1.5) * TILE - 88, w: 96, h: 88, base: (y + 1.5) * TILE, paint: tentPaint(v) }))

/** The arrow there is on until you arrive. */
let going = false
/** Said once a visit: you're at the market. */
let welcomed = false

const here = (g: Game, slack = 0) => g.map.id === MARKET.map && atMarket(MARKET.map, g.me.x / TILE, g.me.y / TILE, slack)

/** The stolen car you left parked at the market, if any. */
function parkedHot(g: Game): ParkedCar | null {
  let best: ParkedCar | null = null
  let bd = 1.4 * TILE
  for (const c of g.drive.parked) {
    if (!c.id.startsWith('pc|left|') || !CHOP[c.model] || !atMarket(MARKET.map, c.x / TILE, c.y / TILE, 3)) continue
    const d = Math.hypot(c.x - g.me.x, c.y - g.me.y) - c.len / 2
    if (d < bd) ((bd = d), (best = c))
  }
  return best
}

/** Sells the car standing at the market: out of the world once the chop shop pays. */
async function sellCar(g: Game, model: string): Promise<void> {
  const r = await net.act('market_sell_car', { model })
  if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  if (!r.ok) return sfx.miss()
  sfx.cash()
  // The car you just got out of (or walked up to) goes off to be stripped.
  let best = -1
  let bd = Infinity
  g.drive.parked.forEach((c, i) => {
    const d = Math.hypot(c.x - g.me.x, c.y - g.me.y)
    if (c.id.startsWith('pc|left|') && c.model === model && d < bd) ((bd = d), (best = i))
  })
  if (best >= 0) g.drive.parked.splice(best, 1)
}

export const market = {
  /** Shows the arrow to the market until you get there. */
  go(g?: Game | null): void {
    going = true
    toast(g && !g.map.outdoor ? `The ${MARKET.name} is marked: head outside and follow the arrow.` : `The ${MARKET.name} is marked: follow the arrow to Dallas Farmers Market.`, 'info')
    setUi({ phone: null, panel: null })
  },

  update(g: Game): void {
    const at = here(g)
    if (at && going) going = false
    if (at && !welcomed && !g.drive.ride) {
      welcomed = true
      toast(`${MARKET.name}: press F to sell anything you carry.`, 'info')
    } else if (!here(g, 6)) welcomed = false
  },

  /** F at the market with a stolen car (driving it, or beside it parked): the chop shop buys it. */
  carSale(g: Game): Interaction | null {
    if (!here(g, 3)) return null
    const r = g.drive.ride
    if (r?.kind === 'car' && r.stolen && CHOP[r.model]) return { label: `Sell the ${carName(r.model)} for ${money(CHOP[r.model]!)}`, run: () => void sellCar(g, r.model) }
    const car = r ? null : parkedHot(g)
    return car ? { label: `Sell the ${carName(car.model)} for ${money(CHOP[car.model]!)}`, run: () => void sellCar(g, car.model) } : null
  },

  /** F anywhere else in the plaza (once nobody is in front of you to talk to): the stalls. */
  stalls(g: Game): Interaction | null {
    return here(g) ? { label: `Sell at the ${MARKET.name}`, run: () => setUi({ panel: { kind: 'market' } }) } : null
  },

  /** The arrow's goal while you're headed there. */
  target(g: Game): { x: number; y: number; label: string } | null {
    return going && g.map.id === MARKET.map ? { x: MARKET.x * TILE, y: MARKET.y * TILE, label: MARKET.name } : null
  },

  /** The tents, drawn among the people. */
  extras(g: Game): readonly Extra[] {
    if (g.map.id !== MARKET.map) return []
    const v = g.view()
    const x = MARKET.x * TILE
    const y = MARKET.y * TILE
    return x > v.x - 12 * TILE && x < v.x + v.w + 12 * TILE && y > v.y - 12 * TILE && y < v.y + v.h + 12 * TILE ? tentExtras : []
  },

  /** The sign over the stalls: what the place is, readable from across the plaza. */
  draw(g: Game, ctx: CanvasRenderingContext2D, now: number, dpr: number): void {
    if (g.map.id !== MARKET.map || getUi().panel?.kind === 'market') return
    const [sx, sy] = g.renderer.mapToScreen((MARKET.x - 0.3) * TILE, (MARKET.y - 0.8) * TILE)
    const x = sx * dpr
    const y = sy * dpr + Math.sin(now / 400) * 2 * dpr
    const c = ctx.canvas
    if (x < -200 || y < -60 || x > c.width + 200 || y > c.height + 60) return
    ctx.save()
    ctx.font = `700 ${Math.round(12 * dpr)}px "Pixelify Sans", monospace`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const title = '$ MARKET'
    const sub = 'Sell anything · F'
    const w = Math.max(ctx.measureText(title).width, ctx.measureText(sub).width) + 16 * dpr
    const h = 34 * dpr
    ctx.fillStyle = '#0b1a17'
    ctx.fillRect(x - w / 2 - 2 * dpr, y - h / 2 - 2 * dpr, w + 4 * dpr, h + 4 * dpr)
    ctx.fillStyle = '#5fd6a4'
    ctx.fillRect(x - w / 2, y - h / 2, w, h)
    ctx.fillStyle = '#0b1a17'
    ctx.fillText(title, x, y - 7 * dpr)
    ctx.font = `${Math.round(10 * dpr)}px "Pixelify Sans", monospace`
    ctx.fillText(sub, x, y + 8 * dpr)
    ctx.restore()
  },
}
