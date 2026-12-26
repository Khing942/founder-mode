// Selling, one list for the Dallas Farmers Market's stalls and the phone (Amazon → Sell): everything
// you carry with what it fetches where you are, "Sell everything" and one tap each. Prices come
// from src/shared/market.ts, the table the server pays from. Away from the market it also offers
// the way there (the arrow) and a Waymo.
import { TILE } from '../../engine/types'
import { atMarket, MARKET, saleLines, type Via } from '../../shared/market'
import { market } from '../market'
import { money } from '../game'
import { NONE, useUi } from '../store'
import { quoteTo, useAct, waymo } from './act'
import { Empty } from './apps/kit'
import { game } from './GameView'
import { Thumb, thumbs } from './thumbs'

/** Whether you're standing at the market right now. */
export const atTheMarket = () => !!game?.map && game.map.id === MARKET.map && atMarket(MARKET.map, game.me.x / TILE, game.me.y / TILE)

/** Your things priced for here; `via` is where the sale happens. */
export function SellList({ via }: { via: Via }) {
  const me = useUi((s) => s.me)
  const loot = useUi((s) => s.fta.crime?.loot ?? NONE)
  const [busy, run] = useAct()
  if (!me) return null
  const lines = saleLines(me.items, loot, me.wearing, via)
  const total = lines.filter((l) => !l.worn).reduce((n, l) => n + l.price, 0)
  const sell = (args: Record<string, unknown>) => void run('market_sell', via === 'phone' ? { ...args, via } : args)
  if (!lines.length) return <Empty>Nothing to sell. Take something: hold G at a shop’s shelves, or F at a laptop left on a table or a bag in a parked car.</Empty>
  return (
    <>
      <button className="btn green" disabled={busy || !total} onClick={() => sell({ all: true })}>
        Sell everything · {money(total)}
      </button>
      <div className="list">
        {lines.map((l) => (
          <div key={l.ref} className="item">
            <Thumb spec={thumbs.item(l.icon)} w={40} h={40} />
            <div className="name">
              <b>
                {l.qty > 1 ? `${l.qty}× ` : ''}
                {l.name}
              </b>
              <span className="muted small">{l.stolen ? 'Stolen' : l.worn ? 'Wearing it' : 'Yours'}</span>
            </div>
            <span className="price">{money(l.price)}</span>
            <button className="btn small" disabled={busy} onClick={() => sell({ ref: l.ref })}>
              Sell
            </button>
          </div>
        ))}
      </div>
    </>
  )
}

/** The phone's selling tab: the market's prices if you're there, the phone's (less) anywhere else. */
export function SellTab() {
  const here = atTheMarket()
  const q = quoteTo(MARKET.x, MARKET.y)
  return (
    <div className="col">
      {here ? (
        <span className="muted">You’re at the {MARKET.name}: full price.</span>
      ) : (
        <>
          <span className="muted">Phone buyers pay less. The {MARKET.name} pays full price for anything, stolen or not, and buys stolen cars.</span>
          <div className="row wrap">
            <button className="btn small" onClick={() => market.go(game)}>
              Show me the way
            </button>
            <button className="btn small ghost" onClick={() => void waymo({ to: 'place', x: MARKET.x, y: MARKET.y, label: MARKET.name })}>
              Waymo there · {money(q.fare)}
            </button>
          </div>
        </>
      )}
      <SellList via={here ? 'market' : 'phone'} />
    </div>
  )
}
