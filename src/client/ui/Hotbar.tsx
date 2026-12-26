// The hotbar (nine apps on keys 1-9) and the inventory (E): your items and loot, every app, and
// the bar itself. Pin an app (or hover it and press 1-9, or drag it) to put it in a slot. Stolen
// goods put a sell chip beside the inventory button: the market's stalls, or the phone's Sell tab.
import { useState } from 'react'
import type { Loot } from '../../shared/fta'
import { APP_NAMES, type AppId, logoDataUrl } from '../../worlds/sf/art/logos'
import { itemPrice, lootIcon, lootPrice, MARKET } from '../../shared/market'
import { INVENTORY_SLOTS, isFurniture, itemDef, itemEffects } from '../../worlds/sf/items'
import { objectKind } from '../../worlds/sf/objects'
import { money } from '../game'
import { NONE, setHotbar, setUi, useUi } from '../store'
import { act, openApp } from './act'
import { startDecor } from '../decor'
import { game } from './GameView'
import { Vitals } from './Hud'
import { itemIcon } from './icons'
import { FINDS } from '../../shared/play'
import { FindsCollection } from './play/Collection'
import { usePlay } from './play/state'
import { market } from '../market'
import { openSell } from './apps/home'
import { atTheMarket } from './Market'
import { TipButton } from './Tip'
import { ShareButton } from './Share'
import { SaveButton } from './SaveDialog'

/** The apps on the phone: getting around, food boosts, posting, the news and settings. The money panel does the rest (homes, offices, hiring); other apps still open from where the game links them. */
const PHONE_APPS: readonly AppId[] = ['maps', 'waymo', 'doordash', 'x', 'linkedin', 'news', 'settings']

/** The sell chip's tap: the stalls when you're at the market, the phone's Sell tab anywhere else. */
const sellNow = () => (atTheMarket() ? setUi({ phone: null, panel: { kind: 'market' } }) : openSell())

/** The app under the pointer in the inventory: 1-9 pins it there. */
export const invHover: { app: AppId | null } = { app: null }

function useBadges(): Partial<Record<AppId, number>> {
  const unread = useUi((s) => s.fta.unread)
  const offers = useUi((s) => s.me?.offers.length ?? 0)
  const pending = useUi((s) => (s.fta.crime?.case && s.fta.crime.case.status !== 'closed' ? 1 : 0))
  const candidates = useUi((s) => s.fta.candidates.length)
  return { ...unread, gmail: offers, court: pending || undefined, slack: (unread.slack ?? 0) + candidates || undefined }
}

function Slot({ id, n, active, badge, held, onClick }: { id: AppId; n: number; active: boolean; badge?: number; held?: boolean; onClick: () => void }) {
  const [over, setOver] = useState(false)
  return (
    <button
      className={`slot${active ? ' on' : ''}${held ? ' target' : ''}${over ? ' over' : ''}`}
      title={`${APP_NAMES[id]} (${n})`}
      onClick={onClick}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const app = e.dataTransfer.getData('text/app') as AppId
        if (app) setHotbar(n - 1, app)
      }}
    >
      <span className="key">{n}</span>
      <img className="pix" src={logoDataUrl(id, 2)} alt={APP_NAMES[id]} width={44} height={44} />
      {id === 'claude' && <span className="slot-label">Build</span>}
      {!!badge && <span className="badge">{badge > 9 ? '9+' : badge}</span>}
    </button>
  )
}

/** Apps on the bar: nine on keys 1-9, five on a phone (with More for the rest). */
export const barSize = (mobile: boolean) => (mobile ? 5 : 9)

export function Hotbar() {
  const bar = useUi((s) => s.hotbar)
  const open = useUi((s) => s.phone)
  const mobile = useUi((s) => s.mobile)
  const loot = useUi((s) => s.fta.crime?.loot ?? NONE)
  const hot = loot.reduce((n, l) => n + lootPrice(l, 'market'), 0)
  const badges = useBadges()
  const hidden = mobile ? bar.slice(5).reduce((n, id) => n + (badges[id] ?? 0), 0) : 0
  return (
    <div className="hotbar-wrap">
      {!mobile && <Vitals />}
      <div className="hotbar-row">
        <div className="hotbar box" data-tut="hotbar">
          {bar.slice(0, barSize(mobile)).map((id, i) => (
            <Slot key={i} id={id} n={i + 1} active={open === id} badge={badges[id]} onClick={() => (open === id ? setUi({ phone: null }) : openApp(id))} />
          ))}
        </div>
        <button className={`inv-btn box${open === 'home' ? ' on' : ''}`} onClick={() => setUi({ phone: open === 'home' ? null : 'home' })} title="Inventory (E)">
          <span className="key">E</span>
          <span className="inv-grid" />
          <span>{mobile ? 'More' : 'Inventory'}</span>
          {hidden > 0 && <span className="badge">{hidden > 9 ? '9+' : hidden}</span>}
        </button>
        {hot > 0 && (
          <button className="inv-btn box sell-btn" onClick={sellNow} title={`Sell your stolen goods at the ${MARKET.name} (or by phone, for less)`}>
            <b>$</b>
            <span>{mobile ? 'Sell' : `Sell ${money(hot)} at market`}</span>
          </button>
        )}
      </div>
    </div>
  )
}

interface Entry {
  key: string
  id: string
  qty: number
  name: string
  note: string
  loot?: Loot
}

function entries(items: { id: string; qty: number }[], loot: readonly Loot[]): Entry[] {
  const out: Entry[] = items.map((it) => {
    const furn = isFurniture(it.id) ? objectKind(it.id.slice(5)) : undefined
    const d = itemDef(it.id)
    const effects = d ? itemEffects(d) : ''
    return { key: it.id, id: it.id, qty: it.qty, name: furn?.name ?? d?.name ?? it.id, note: furn ? 'Furniture: place it in your home or office.' : [d?.note, effects].filter(Boolean).join(' ') }
  })
  for (const l of loot) out.push({ key: `loot:${l.id}`, id: lootIcon(l), qty: 1, name: l.name, note: `Stolen from ${l.from}. Worth ${money(l.value)}: ${money(lootPrice(l, 'market'))} at the ${MARKET.name}, ${money(lootPrice(l, 'phone'))} by phone.`, loot: l })
  return out
}

export function Inventory() {
  const open = useUi((s) => s.phone === 'home')
  const me = useUi((s) => s.me)
  const loot = useUi((s) => s.fta.crime?.loot ?? NONE)
  const bar = useUi((s) => s.hotbar)
  const mobile = useUi((s) => s.mobile)
  const [held, setHeld] = useState<AppId | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [tab, setTab] = useState<'items' | 'finds'>('items')
  const found = usePlay((s) => s.view?.found.length ?? 0)
  const [busy, setBusy] = useState(false)
  if (!open || !me) return null
  const shown = bar.slice(0, barSize(mobile))
  const list = entries(me.items, loot)
  const sel = list.find((e) => e.key === pick) ?? null
  const unit = game?.map && game.units.get(game.map.id)
  const mine = !!unit?.tenant && (unit.tenant.id === me.id || (!!unit.tenant.companyId && unit.tenant.companyId === me.companyId))
  const run = async (name: string, args: Record<string, unknown>) => {
    setBusy(true)
    const r = await act(name, args)
    setBusy(false)
    if (r.ok && (name === 'market_sell' || name === 'place' || name === 'loot_place')) setPick(null)
  }
  // Place mode: the piece follows the pointer as a ghost; click to put it down.
  const placeHere = (e: Entry) => startDecor(game, e.id, e.loot?.id)
  const d = sel && !sel.loot ? itemDef(sel.id) : undefined
  // Sold where you stand: the market's price in Dallas Farmers Market, the phone's anywhere else.
  const via = atTheMarket() ? 'market' : 'phone'
  const value = sel?.loot ? lootPrice(sel.loot, via) : sel ? itemPrice(sel.id, via) : 0
  const hot = loot.reduce((n, l) => n + lootPrice(l, 'market'), 0)
  return (
    <div className="modal-wrap" onPointerDown={(e) => e.target === e.currentTarget && setUi({ phone: null })}>
      <div className="box inventory" onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Inventory</h2>
          <span className="muted">{held ? `Now ${mobile ? 'tap' : 'click'} a slot for ${APP_NAMES[held]}` : mobile ? 'Pin an app, then tap a slot.' : 'Pin an app, then click a slot. Or hover it and press 1-9.'}</span>
          <button className="x" onClick={() => setUi({ phone: null })} aria-label="Close">
            ×
          </button>
        </div>
        <div className="inv-cols">
          <section className="col">
            <div className="inv-tabs">
              <button className={`inv-tab${tab === 'items' ? ' on' : ''}`} onClick={() => setTab('items')}>
                Items
              </button>
              {/* play: the city's hidden finds */}
              <button className={`inv-tab${tab === 'finds' ? ' on' : ''}`} onClick={() => setTab('finds')}>
                Discovered {found}/{FINDS.length}
              </button>
            </div>
            {tab === 'finds' ? (
              <FindsCollection />
            ) : (
              <>
              <div className="item-grid">
                {Array.from({ length: Math.max(INVENTORY_SLOTS, list.length) }, (_, i) => {
                  const e = list[i]
                  if (!e) return <span key={`empty${i}`} className="cell empty" />
                  return (
                    <button key={e.key} className={`cell${pick === e.key ? ' on' : ''}${e.loot ? ' hot' : ''}`} title={e.name} onClick={() => setPick(pick === e.key ? null : e.key)}>
                      <img className="pix" src={itemIcon(e.id)} alt="" />
                      {e.qty > 1 && <span className="qty">{e.qty}</span>}
                    </button>
                  )
                })}
              </div>
              {sel ? (
                <div className="item-detail">
                  <b>{sel.name}</b>
                  <span className="muted">{sel.note}</span>
                  <div className="row wrap">
                    {d && !isFurniture(sel.id) && (
                      <button className="btn small" disabled={busy} onClick={() => void run('use', { item: sel.id })}>
                        {d.kind === 'wear' ? (me.wearing.includes(sel.id) ? 'Take off' : 'Wear') : 'Use'}
                      </button>
                    )}
                    {isFurniture(sel.id) && (
                      <button className="btn small" disabled={busy || !mine} title={mine ? 'Pick where it goes' : 'Stand in your own home or office'} onClick={() => placeHere(sel)}>
                        Place
                      </button>
                    )}
                    {value > 0 && (
                      <button className="btn ghost small" disabled={busy} onClick={() => void run('market_sell', { ref: sel.loot ? `loot:${sel.loot.id}` : `item:${sel.id}`, qty: 1, ...(via === 'phone' ? { via } : {}) })}>
                        Sell {money(value)}
                        {via === 'phone' ? ' by phone' : ''}
                      </button>
                    )}
                    {sel.loot && via === 'phone' && (
                      <button className="btn small" onClick={() => market.go(game)}>
                        Sell at market
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="item-detail muted">{list.length ? 'Pick an item.' : 'Empty. Buy things on Amazon and DoorDash, or find them in the city.'}</div>
              )}
              {hot > 0 && (
                <button className="btn green small" onClick={sellNow}>
                  Stolen goods worth {money(hot)}: sell at the {MARKET.name}
                </button>
              )}
              </>
            )}
          </section>
          <section className="col">
            <h3>Apps</h3>
            <div className="app-grid">
              {PHONE_APPS.map((id) => (
                <div
                  key={id}
                  className={`app-tile${held === id ? ' held' : ''}`}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/app', id)}
                  onPointerEnter={() => (invHover.app = id)}
                  onPointerLeave={() => invHover.app === id && (invHover.app = null)}
                >
                  <button className="app-open" onClick={() => openApp(id)} title={`Open ${APP_NAMES[id]}`}>
                    <img className="pix" src={logoDataUrl(id, 2)} alt="" width={48} height={48} />
                    <span>{APP_NAMES[id]}</span>
                  </button>
                  <button className={`pin${shown.includes(id) ? ' on' : ''}`} title="Put on the hotbar" onClick={() => setHeld(held === id ? null : id)}>
                    {shown.includes(id) ? shown.indexOf(id) + 1 : '+'}
                  </button>
                </div>
              ))}
            </div>
            <div className="tip-row">
              <SaveButton />
              <TipButton />
              <ShareButton />
              <span className="muted small">Save or import a backup. Packs add bonuses; tips change nothing.</span>
            </div>
          </section>
        </div>
        <div className="inv-bar">
          {bar.slice(0, barSize(mobile)).map((id, i) => (
            <Slot
              key={i}
              id={id}
              n={i + 1}
              active={false}
              held={!!held}
              onClick={() => {
                if (held) {
                  setHotbar(i, held)
                  setHeld(null)
                } else openApp(id)
              }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
