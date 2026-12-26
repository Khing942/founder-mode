// Furnishing your place, end to end: two real shops (IKEA for the flat-pack basics, Amazon for
// everything else) with pictures and prices, delivered to your inventory at once; then place mode
// (decor.ts) to put each piece down, turn it, or pick it up again. The bar along the bottom shows
// what's in hand while you arrange.
import { useMemo, useState } from 'react'
import { Pix } from '../../engine/art/pix'
import type { ObjectKind } from '../../engine/types'
import { logoDataUrl } from '../../worlds/sf/art/logos'
import { FURNITURE_PREFIX, isFurniture } from '../../worlds/sf/items'
import { buyable, objectKind } from '../../worlds/sf/objects'
import { endDecor, myUnit, rotateDecor, startDecor } from '../decor'
import { IKEA } from '../../worlds/sf/ikea'
import { money } from '../game'
import { setUi, useUi } from '../store'
import { useAct, waymo } from './act'
import { game } from './GameView'
import { cashOf } from './Hud'
import { Thumb, type ThumbSpec } from './thumbs'

type Shop = 'ikea' | 'amazon'
const nameIn = (shop: Shop, k: ObjectKind) => (shop === 'ikea' ? (IKEA[k.id] ?? k.name) : k.name)

/** A piece's picture, whole and crisp. */
export const furnPic = (kind: string): ThumbSpec => ({
  k: `furn|${kind}`,
  fit: 'contain',
  smooth: false,
  make: () => {
    const k = objectKind(kind)
    if (!k) return null
    const p = new Pix(k.size[0], k.size[1])
    k.paint(p, 0, 0)
    return p
  },
})

/** Furniture you're holding: bought pieces and stolen ones. */
function useHeld(): { id: string; kind: string; qty: number; loot?: string }[] {
  const items = useUi((s) => s.me?.items)
  const loot = useUi((s) => s.fta.crime?.loot)
  return useMemo(
    () => [
      ...(items ?? []).filter((i) => isFurniture(i.id) && i.qty > 0).map((i) => ({ id: i.id, kind: i.id.slice(FURNITURE_PREFIX.length), qty: i.qty })),
      ...(loot ?? []).filter((l) => l.kind === 'furniture').map((l) => ({ id: `${FURNITURE_PREFIX}${l.item}`, kind: l.item, qty: 1, loot: l.id })),
    ],
    [items, loot],
  )
}

export function Furnish({ shop: first }: { shop?: Shop }) {
  const cash = useUi((s) => cashOf(s.hud))
  const me = useUi((s) => s.me)
  useUi((s) => s.area)
  const [shop, setShop] = useState<Shop>(first ?? 'ikea')
  const [cat, setCat] = useState('')
  const [busy, run] = useAct()
  const held = useHeld()
  const all = useMemo(() => buyable(), [])
  const stock = shop === 'ikea' ? all.filter((k) => IKEA[k.id]) : all
  const cats = [...new Set(stock.map((k) => k.category ?? 'decor'))]
  const on = cats.includes(cat) ? cat : cats[0]!
  const shown = stock.filter((k) => (k.category ?? 'decor') === on)
  const home = !!game && !!myUnit(game)
  const close = () => setUi({ panel: null })
  const place = (h?: { id: string; loot?: string }) => startDecor(game, h?.id ?? null, h?.loot)
  return (
    <div className="modal-wrap" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="box modal wide furnish" onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="col tight">
            <h2>Furnish your place</h2>
            <span className="muted small">Delivered to your inventory now · {money(cash)} in the company account</span>
          </div>
          <button className="x" onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <div className="shop-switch">
          <button className={`shop-tab ikea${shop === 'ikea' ? ' on' : ''}`} onClick={() => setShop('ikea')}>
            <span className="ikea-logo">IKEA</span>
            <span>Flat-pack basics</span>
          </button>
          <button className={`shop-tab amazon${shop === 'amazon' ? ' on' : ''}`} onClick={() => setShop('amazon')}>
            <img className="pix" src={logoDataUrl('amazon', 1)} alt="" width={22} height={22} />
            <span>Amazon · everything</span>
          </button>
        </div>
        <div className="col scroll furnish-body">
          {held.length > 0 && (
            <div className="held-row">
              <b>In your inventory</b>
              {held.map((h) => (
                <button key={h.loot ?? h.id} className="held" disabled={!home} title={home ? `Place the ${objectKind(h.kind)?.name ?? 'piece'}` : 'Go home first'} onClick={() => place(h)}>
                  <Thumb spec={furnPic(h.kind)} w={40} h={36} />
                  {h.qty > 1 && <span className="qty">{h.qty}</span>}
                </button>
              ))}
              {home ? (
                <button className="btn small" onClick={() => place(held[0])}>
                  Place them
                </button>
              ) : me?.home ? (
                <button className="btn small ghost" onClick={() => void waymo({ to: 'home' })}>
                  Waymo home to place
                </button>
              ) : null}
            </div>
          )}
          {home && !held.length && (
            <button className="btn small ghost arrange" onClick={() => place()}>
              Rearrange what’s here
            </button>
          )}
          <div className="filters">
            {cats.map((c) => (
              <button key={c} className={`chip${on === c ? ' on' : ''}`} onClick={() => setCat(c)}>
                {c}
              </button>
            ))}
          </div>
          <div className="furn-grid">
            {shown.map((k) => {
              const have = held.find((h) => h.kind === k.id && !h.loot)?.qty ?? 0
              return (
                <div key={k.id} className="furn-card">
                  <Thumb spec={furnPic(k.id)} w={96} h={80} className="furn-pic" />
                  <b>{nameIn(shop, k)}</b>
                  <span className="price">{money(k.price!)}</span>
                  <div className="row">
                    <button className="btn small" disabled={busy || cash < k.price!} onClick={() => void run('buy', { item: `${FURNITURE_PREFIX}${k.id}`, via: 'phone' })}>
                      Buy
                    </button>
                    {have > 0 && home && (
                      <button className="btn small ghost" onClick={() => place({ id: `${FURNITURE_PREFIX}${k.id}` })}>
                        Place{have > 1 ? ` (${have})` : ''}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

/** While you arrange: what's in hand, how to put it down, the rest of your pieces, and Done. */
export function DecorBar() {
  const d = useUi((s) => s.decor)
  const touch = useUi((s) => s.touch)
  const held = useHeld()
  if (!d) return null
  const k = d.item ? objectKind(d.item.slice(FURNITURE_PREFIX.length)) : undefined
  return (
    <div className="decor-bar box">
      <div className="col tight grow">
        <b>{k ? `Placing: ${IKEA[k.id] ?? k.name}` : 'Arrange your place'}</b>
        <span className="muted small">{touch ? (k ? 'Tap the floor to put it down' : 'Tap a piece to pick it up, or choose one here') : k ? 'Click the floor to put it down · R turns it · Esc when done' : 'Click a piece to pick it up, or choose one here'}</span>
      </div>
      <div className="decor-tray">
        {held.map((h) => (
          <button key={h.loot ?? h.id} className={`held${d.item === h.id && d.loot === h.loot ? ' on' : ''}`} title={objectKind(h.kind)?.name} onClick={() => setUi({ decor: { item: h.id, variant: 0, loot: h.loot } })}>
            <Thumb spec={furnPic(h.kind)} w={36} h={32} />
            {h.qty > 1 && <span className="qty">{h.qty}</span>}
          </button>
        ))}
      </div>
      {k && touch && (
        <button className="btn small ghost" onClick={() => rotateDecor()}>
          Turn
        </button>
      )}
      {k && (
        <button className="btn small ghost" onClick={() => setUi({ decor: { ...d, item: null, loot: undefined } })}>
          Put back
        </button>
      )}
      <button className="btn small ghost" onClick={() => setUi({ panel: { kind: 'furnish' } })}>
        Shop
      </button>
      <button className="btn small" onClick={endDecor}>
        Done
      </button>
    </div>
  )
}
