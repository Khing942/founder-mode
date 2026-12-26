// The central market at Dallas Farmers Market, downtown Dallas: where it stands and what it pays. Anything you carry sells
// there in one click: stolen goods at a fence's price, things you bought at half what they cost,
// stolen data at its value, and a stolen car at the chop shop. The phone sells the same anywhere
// for less. The page and the server (server/market.ts) price from here, so "Sell $X" is what lands.
// Actions: market_sell { ref?: 'item:<id>' | 'loot:<id>', qty?: number, all?: true, via?: 'phone' }, market_sell_car { model }.

import { ECON } from '../worlds/sf/economy'
import { CARS, FURNITURE_PREFIX, isFurniture, itemDef, resaleValue } from '../worlds/sf/items'
import { objectKind } from '../worlds/sf/objects'
import type { Loot } from './fta'
import { FENCE_RATE } from './play'

/** Dallas Farmers Market (downtown Dallas), in tiles on the city map; anywhere within `r` is at the market. */
export const MARKET = { name: 'Dallas Farmers Market', short: 'Market', map: 'sf', x: 141, y: 131, r: 4 } as const

export type Via = 'market' | 'phone'

/** The phone's buyers pay this share of the market's price for stolen goods. */
export const PHONE_RATE = 0.7
/** What the market pays for something you bought, as a share of its price (the phone pays the usual resale). */
export const MARKET_ITEM_RATE = 0.5

/** What the chop shop pays for a stolen car, by model. */
export const CHOP: Record<string, number> = { prius: 1_200, model3: 2_800, modely: 3_000, cybertruck: 4_500, waymo: 3_500, zoox: 3_000, cybercab: 2_500 }
export const CAR_DAY_CAP = ECON.crime.carDayCap

export const carName = (model: string) => CARS[model]?.name.replace(/^Tesla /, '') ?? (model === 'waymo' ? 'Waymo' : model === 'zoox' ? 'Zoox' : model === 'cybercab' ? 'Cybercab' : 'car')

/** Whether a point (tiles) on a map is at the market; `slack` widens it (a car's length). */
export const atMarket = (map: string, x: number, y: number, slack = 0) => map === MARKET.map && Math.hypot(x - MARKET.x, y - MARKET.y) <= MARKET.r + slack

/** What a piece of loot fetches: data at its value (the broker's), goods and furniture at a fence's rate. */
export function lootPrice(l: Pick<Loot, 'kind' | 'value'>, via: Via): number {
  const v = Math.max(0, l.value)
  if (l.kind === 'data') return Math.round(v)
  return Math.round(v * FENCE_RATE * (via === 'phone' ? PHONE_RATE : 1))
}

/** What one of an inventory item fetches (0: nobody buys it). */
export function itemPrice(id: string, via: Via): number {
  if (isFurniture(id)) {
    const price = objectKind(id.slice(FURNITURE_PREFIX.length))?.price ?? 0
    return Math.round(price * (via === 'market' ? MARKET_ITEM_RATE : 0.4))
  }
  const d = itemDef(id)
  if (!d || d.bound) return 0
  if (via === 'phone') return resaleValue(d)
  return Math.round(d.price * (d.stolen ? FENCE_RATE : MARKET_ITEM_RATE))
}

/** The inventory icon for loot: its furniture, the item it is, or a sack. */
export const lootIcon = (l: Pick<Loot, 'kind' | 'item'>) => (l.kind === 'furniture' ? `${FURNITURE_PREFIX}${l.item}` : l.kind !== 'data' && itemDef(l.item) ? l.item : 'stolen_leads')

export interface SaleLine {
  /** 'item:<id>' or 'loot:<id>'. */
  ref: string
  /** An item id to draw it with. */
  icon: string
  name: string
  qty: number
  /** For all of them. */
  price: number
  stolen: boolean
  /** Worn right now: "Sell everything" leaves it on. */
  worn: boolean
}

/** Everything a player could sell, priced for where they are, best first. */
export function saleLines(items: readonly { id: string; qty: number }[], loot: readonly Loot[], wearing: readonly string[], via: Via): SaleLine[] {
  const out: SaleLine[] = []
  for (const l of loot) {
    const price = lootPrice(l, via)
    if (price > 0) out.push({ ref: `loot:${l.id}`, icon: lootIcon(l), name: l.name, qty: 1, price, stolen: true, worn: false })
  }
  for (const it of items) {
    const each = itemPrice(it.id, via)
    if (each <= 0 || it.qty <= 0) continue
    const name = isFurniture(it.id) ? (objectKind(it.id.slice(FURNITURE_PREFIX.length))?.name ?? it.id) : (itemDef(it.id)?.name ?? it.id)
    out.push({ ref: `item:${it.id}`, icon: it.id, name, qty: it.qty, price: each * it.qty, stolen: !!itemDef(it.id)?.stolen, worn: wearing.includes(it.id) })
  }
  return out.sort((a, b) => Number(b.stolen) - Number(a.stolen) || b.price - a.price)
}
