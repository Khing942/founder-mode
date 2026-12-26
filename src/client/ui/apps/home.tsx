// Amazon: gear and furniture, delivered to your inventory, and Sell: anything you carry, sold from
// the phone (less than the Dallas Farmers Market pays). Zillow and DoorDash have their own files.
import { useMemo, useState } from 'react'
import { AMAZON_CATALOG, itemDef, itemEffects } from '../../../worlds/sf/items'
import { buyable } from '../../../worlds/sf/objects'
import { money } from '../../game'
import { useUi } from '../../store'
import { openApp, useAct } from '../act'
import { cashOf } from '../Hud'
import { SellTab } from '../Market'
import { Thumb, thumbs } from '../thumbs'
import { Tabs } from './kit'

function Effects({ id }: { id: string }) {
  const d = itemDef(id)
  if (!d) return null
  return <span className="muted">{itemEffects(d) || d.note}</span>
}

type Tab = 'gear' | 'furniture' | 'sell'
let firstTab: Tab = 'gear'

/** Opens Amazon on its Sell tab. */
export function openSell(): void {
  firstTab = 'sell'
  openApp('amazon')
}

export function AmazonApp() {
  const cash = useUi((s) => cashOf(s.hud))
  const [tab, setTab] = useState<Tab>(() => {
    const t = firstTab
    firstTab = 'gear'
    return t
  })
  const [cat, setCat] = useState('')
  const [busy, run] = useAct()
  const furniture = useMemo(() => buyable(), [])
  const cats = useMemo(() => [...new Set(furniture.map((k) => k.category ?? 'decor'))], [furniture])
  const shown = furniture.filter((k) => (k.category ?? 'decor') === (cat || cats[0]))
  return (
    <div className="col">
      <Tabs tabs={[['gear', 'Gear'], ['furniture', 'Furniture'], ['sell', 'Sell']] as const} on={tab} set={setTab} />
      {tab !== 'sell' && <span className="muted">Delivered to your inventory now. You have {money(cash)}.</span>}
      {tab === 'sell' ? (
        <SellTab />
      ) : tab === 'gear' ? (
        <div className="list">
          {AMAZON_CATALOG.map((id) => {
            const d = itemDef(id)
            if (!d) return null
            return (
              <div key={id} className="item">
                <Thumb spec={thumbs.item(id)} w={44} h={44} />
                <div className="name">
                  <b>{d.name}</b>
                  <Effects id={id} />
                </div>
                <span className="price">{money(d.price)}</span>
                <button className="btn small" disabled={busy} onClick={() => void run('buy', { item: id, via: 'phone' })}>
                  Buy
                </button>
              </div>
            )
          })}
        </div>
      ) : (
        <>
          <div className="filters">
            {cats.map((c) => (
              <button key={c} className={`chip${(cat || cats[0]) === c ? ' on' : ''}`} onClick={() => setCat(c)}>
                {c}
              </button>
            ))}
          </div>
          <span className="muted small">Place it from your inventory (E) inside your home or office.</span>
          <div className="list">
            {shown.map((k) => (
              <div key={k.id} className="item">
                <Thumb spec={thumbs.item(`furn:${k.id}`)} w={44} h={44} />
                <div className="name">
                  <b>{k.name}</b>
                </div>
                <span className="price">{money(k.price!)}</span>
                <button className="btn small" disabled={busy} onClick={() => void run('buy', { item: `furn:${k.id}`, via: 'phone' })}>
                  Buy
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
