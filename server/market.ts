// The Dallas Farmers Market (src/shared/market.ts): anything you carry sells in one click, and a
// stolen car driven or parked up to it goes to the chop shop. Standing in the plaza it pays the
// market's prices; the phone sells the same anywhere for less. Stolen goods share the pawn shops'
// daily cap and data the broker's, so a second place to sell is never a second cap to farm. Every
// sale takes what it pays for out of the inventory before it pays, so nothing sells twice.

import { money } from '../src/engine/math'
import { TILE } from '../src/engine/types'
import { atMarket, CAR_DAY_CAP, carName, CHOP, MARKET, saleLines, type SaleLine, type Via } from '../src/shared/market'
import { FENCE_DAY_CAP } from '../src/shared/play'
import { ECON } from '../src/worlds/sf/economy'
import { crimeView, pruneTally } from './crime'
import { noteEvent } from './founding'
import { pf, push, savePf } from './fta-core'
import { type ActCtx, type Args, credit, fail, num, ok, registerModule, str } from './kit'
import { removeItem } from './life'
import { playRow, pruneDays, savePlay } from './play-core'

const NO_CO = 'Pitch your idea first: every dollar goes through the company.'
const FAR = `Walk to the ${MARKET.name} in Dallas Farmers Market, or sell from your phone (Amazon → Sell) for less.`

/** Whether the player stands (or, with slack, has parked) at the market. */
const here = (ctx: ActCtx, slack = 0) => ctx.s.map === MARKET.map && atMarket(MARKET.map, ctx.s.x / TILE, ctx.s.y / TILE, slack)

function sell(ctx: ActCtx, args: Args) {
  const { w, p, c, day } = ctx
  if (!c) return fail(NO_CO)
  const via: Via = str(args.via, 10) === 'phone' ? 'phone' : 'market'
  if (via === 'market' && !here(ctx)) return fail(FAR)
  const st = pf(w, p).crime
  const all = args.all === true
  const ref = str(args.ref, 80)
  // One thing sells its whole stack unless `qty` asks for fewer.
  const want = Math.floor(num(args.qty))
  const lines = saleLines(p.items, st.loot, p.wearing, via)
    .filter((l) => (all ? !l.worn : l.ref === ref))
    .map((l) => (!all && want > 0 && want < l.qty ? { ...l, qty: want, price: (l.price / l.qty) * want } : l))
  if (!lines.length) return fail(all ? 'You have nothing to sell.' : 'You don’t have that.')
  const r = playRow(w, p)
  pruneDays(r, day)
  pruneTally(st, day)
  let paid = 0
  let capped = false
  const sold: SaleLine[] = []
  for (const l of lines) {
    if (l.ref.startsWith('loot:')) {
      const id = l.ref.slice(5)
      const loot = st.loot.find((x) => x.id === id)
      if (!loot) continue
      // Data goes to the broker; goods count against the pawn shops' day.
      const key = loot.kind === 'data' ? `broker:${day}` : `fence:${day}`
      const tally = loot.kind === 'data' ? st.tally : r.tally
      const cap = loot.kind === 'data' ? ECON.crime.brokerDayCap : FENCE_DAY_CAP
      if ((tally[key] ?? 0) + l.price > cap) {
        capped = true
        continue
      }
      tally[key] = (tally[key] ?? 0) + l.price
      st.loot = st.loot.filter((x) => x !== loot)
    } else {
      const id = l.ref.slice(5)
      if (!removeItem(p, id, l.qty)) continue
      if (p.wearing.includes(id) && !p.items.some((i) => i.id === id)) {
        p.wearing = p.wearing.filter((x) => x !== id)
        w.forgetPeer(p.id)
      }
    }
    paid += l.price
    sold.push(l)
  }
  if (!sold.length) return fail(capped ? 'The buyers are tapped out for stolen goods today. Try tomorrow.' : 'You don’t have that.')
  const what = sold.length === 1 ? `${sold[0]!.qty > 1 ? `${sold[0]!.qty}× ` : ''}${sold[0]!.name}` : `${sold.length} things`
  credit(w, p, paid, `Sold ${what}${via === 'phone' ? ' (phone)' : ' at the market'}`)
  noteEvent(w, p, 'earn', { n: paid })
  savePf(w, p)
  savePlay(w, p)
  push(w, p, { k: 'crime', crime: crimeView(w, p) })
  const more = capped ? ' The buyers are tapped out for the rest of the stolen goods today.' : ''
  return ctx.done(ok(`Sold ${what} for ${money(paid)}.${more}`, { paid, sold: sold.map((l) => l.ref) }))
}

/** The chop shop: the car you stole last, driven or parked at the market, for cash. Once per theft. */
function sellCar(ctx: ActCtx, args: Args) {
  const { w, p, c, day } = ctx
  if (!c) return fail(NO_CO)
  if (!here(ctx, 3)) return fail(`Drive it to the ${MARKET.name} in Dallas Farmers Market.`)
  const st = pf(w, p).crime
  const model = str(args.model, 20)
  const hot = st.hotCar
  if (!hot || hot.model !== model || !CHOP[model]) return fail('Nobody here wants that car: it isn’t one you took.')
  const key = `cars:${day}`
  if ((st.tally[key] ?? 0) >= CAR_DAY_CAP) return fail('The chop shop has all the cars it can move today. Come back tomorrow.')
  const price = CHOP[model]!
  st.hotCar = null
  pruneTally(st, day)
  st.tally[key] = (st.tally[key] ?? 0) + 1
  credit(w, p, price, `Sold a hot ${carName(model)}`)
  noteEvent(w, p, 'earn', { n: price })
  p.stats.carsSold = (p.stats.carsSold ?? 0) + 1
  savePf(w, p)
  push(w, p, { k: 'crime', crime: crimeView(w, p) })
  return ctx.done(ok(`The chop shop takes the ${carName(model)}: ${money(price)}, no paperwork.`, { paid: price }))
}

registerModule({
  name: 'market',
  actions: { market_sell: sell, market_sell_car: sellCar },
})
