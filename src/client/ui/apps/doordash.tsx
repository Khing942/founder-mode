// DoorDash on the shared map: real restaurants near you (the map's own businesses) as pins, a
// gallery of them with a picture of their food, each menu with its dishes, and an order that
// sends a courier on a Lime across the map to you. The Dash tab is the gig board, its pickups
// and drop-offs pinned on the same map.
import { useEffect, useMemo, useState } from 'react'
import type { Delivery } from '../../../shared/model'
import type { GigOffer } from '../../../shared/play'
import { buildCity, type Building } from '../../../worlds/sf/city'
import { DELIVERY_FEE, itemDef, itemEffects, SFO_FOOD_COURT } from '../../../worlds/sf/items'
import { money } from '../../game'
import { net } from '../../net'
import { useUi } from '../../store'
import { hereTile, useAct } from '../act'
import { CityMap, type MapPin, type MapView, startView } from '../CityMap'
import { cashOf } from '../Hud'
import { startGig, quitGig } from '../play/gigs'
import { usePlay } from '../play/state'
import { Thumb, thumbs } from '../thumbs'
import { Empty, Tabs } from './kit'
import { CUISINES, type Cuisine, cuisineOf, FOOD } from '../../../worlds/sf/cuisines'

// One shared empty list: a fresh [] from a store selector re-renders forever (React #185).
const NO_DELIVERIES: readonly Delivery[] = []

let places: Building[] | null = null
/** Every restaurant, café and bakery on the map (found once). */
function restaurants(): Building[] {
  places ??= [...buildCity().byId.values()].filter((b) => FOOD.has(b.kind) && !!b.door && !!b.name && b.map === 'sf')
  return places
}

const eta = (tiles: number) => 8 + Math.round((tiles * 8) / 250)

/** A place that delivers: a restaurant on the map, or one of DAL's counters (no map spot). */
interface Eatery {
  id: string
  name: string
  area: string
  c: Cuisine
  d: number
  b?: Building
}

/** At DAL, before the city: the terminal's own counters, a few minutes' walk for the courier. */
const AT_SFO: Eatery[] = SFO_FOOD_COURT.map((x) => ({ id: x.id, name: x.name, area: 'Dallas Love Field', c: x.food as Cuisine, d: 0 }))

export function DoorDashApp() {
  const cash = useUi((s) => cashOf(s.hud))
  const [tab, setTab] = useState<'food' | 'dash'>('food')
  const [view, setView] = useState<MapView>(() => startView(3))
  const [pick, setPick] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [now, setNow] = useState(() => net.now())
  // Orders ride on the server's clock: the courier keeps going with the app closed, and the
  // server says "Delivered" when they arrive.
  const deliveries = useUi((s) => s.me?.deliveries ?? NO_DELIVERIES)
  const courier = deliveries.find((d) => d.from && d.to && d.due > now) ?? null
  const atSfo = useUi((s) => s.me?.pos.map === 'sfo')
  const here = hereTile()
  const near = useMemo((): Eatery[] => {
    if (atSfo) return AT_SFO
    const at = here ?? { x: view.x, y: view.y }
    const close = restaurants()
      .map((b): Eatery => ({ id: b.id, name: b.name, area: b.district, b, d: Math.hypot(b.door!.x - at.x, b.door!.y - at.y), c: cuisineOf(b) }))
      .sort((a, z) => a.d - z.d)
      .slice(0, 60)
    // Nearest first, one of each kind of food at a time, so the top isn't all coffee.
    const byC = new Map<Cuisine, typeof close>()
    for (const r of close) byC.set(r.c, [...(byC.get(r.c) ?? []), r])
    const out: typeof close = []
    while (out.length < Math.min(40, close.length)) for (const list of byC.values()) if (list.length) out.push(list.shift()!)
    return out.slice(0, 40)
  }, [atSfo, Math.round((here?.x ?? view.x) / 8), Math.round((here?.y ?? view.y) / 8)])
  // The courier's Lime moves along while any order is out.
  const out = deliveries.length > 0
  useEffect(() => {
    if (!out) return
    const t = setInterval(() => setNow(net.now()), 120)
    return () => clearInterval(t)
  }, [out])
  const sel = near.find((r) => r.id === pick)
  const pins: MapPin[] = near.filter((r) => r.b).map(({ b, d, c }) => ({ id: b!.id, x: b!.door!.x, y: b!.door!.y, kind: 'place', icon: CUISINES[c].icon, chip: `${eta(d)} min`, label: `${b!.name} · ${CUISINES[c].name}` }))
  if (courier?.from && courier.to) {
    const k = Math.max(0, Math.min(1, (now - courier.at) / Math.max(1, courier.due - courier.at)))
    pins.push({ id: 'courier', x: courier.from.x + (courier.to.x - courier.from.x) * k, y: courier.from.y + (courier.to.y - courier.from.y) * k, kind: 'courier', icon: 'scooter', chip: 'Courier', label: `Your ${courier.dish} on a Lime` })
  }
  const waiting = deliveries.filter((d) => d.due > now)
  return (
    <div className="col fill doordash">
      <Tabs tabs={[['food', 'Food'], ['dash', 'Dash (gigs)']] as const} on={tab} set={setTab} />
      {tab === 'dash' ? (
        <Dash view={view} setView={setView} />
      ) : (
        <>
          <div className="hero doordash-hero">
            <b>A good meal, a better day.</b>
            <span>
              Food and coffee boost productivity · {money(DELIVERY_FEE)} delivery · {money(cash)} in the bank
            </span>
            {waiting.map((d) => (
              <span key={d.id} className="small">
                {d.dish} from {d.from?.name ?? 'the restaurant'}: {Math.max(1, Math.round((d.due - now) / 1000))}s
              </span>
            ))}
          </div>
          {!atSfo && <CityMap view={view} setView={setView} pins={pins} selected={pick} hover={hover} onHover={setHover} onPin={(id) => id !== 'courier' && setPick(id)} route={courier?.from && courier.to ? { from: courier.from, to: courier.to } : null} hint={courier ? 'Your courier is on the way' : 'Restaurants near you'} className="dd-map" />}
          {sel ? (
            <Menu r={sel} onBack={() => setPick(null)} />
          ) : (
            <div className="dd-gallery scroll">
              {near.map(({ id, name, area, d, c }) => (
                <button key={id} className={`dd-card${hover === id ? ' hot' : ''}`} onPointerEnter={() => setHover(id)} onPointerLeave={() => setHover(null)} onClick={() => setPick(id)}>
                  <Thumb spec={thumbs.icon(CUISINES[c].icon)} w={72} h={72} className="dd-pic" />
                  <span className="col tight grow">
                    <b>{name}</b>
                    <span className="muted small">
                      {CUISINES[c].name} · {area}
                    </span>
                    <span className="small">
                      {eta(d)}–{eta(d) + 8} min · {money(DELIVERY_FEE)} fee
                    </span>
                  </span>
                </button>
              ))}
              {!near.length && <Empty>No restaurants deliver here.</Empty>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Menu({ r, onBack }: { r: Eatery; onBack: () => void }) {
  const [busy, run] = useAct()
  return (
    <div className="dd-menu">
      <div className="row">
        <button className="back" onClick={onBack}>
          ‹ Restaurants
        </button>
        <span className="grow" />
        <span className="muted small">
          {eta(r.d)}–{eta(r.d) + 8} min · {money(DELIVERY_FEE)} delivery
        </span>
      </div>
      <div className="row">
        <Thumb spec={r.b ? thumbs.building(r.b) : thumbs.icon(CUISINES[r.c].icon)} w={110} h={72} />
        <div className="col tight">
          <h2>{r.name}</h2>
          <span className="muted">
            {CUISINES[r.c].name} · {r.area}
          </span>
        </div>
      </div>
      <div className="dd-items">
        {CUISINES[r.c].menu.map(([id, name, pic]) => {
          const d = itemDef(id)
          if (!d) return null
          return (
            <div key={`${id}|${name}`} className="dd-item">
              <Thumb spec={thumbs.icon(pic)} w={64} h={64} className="dd-pic" />
              <div className="col tight grow">
                <b>{name}</b>
                <span className="muted small">{itemEffects(d)}</span>
              </div>
              <span className="price">{money(d.price + DELIVERY_FEE)}</span>
              <button
                className="btn"
                disabled={busy}
                onClick={async () => {
                  if ((await run('buy', { item: id, via: 'phone', from: r.id, dish: name }, true)).ok) onBack()
                }}
              >
                Order
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** The gig board with each gig's stops on the map. */
function Dash({ view, setView }: { view: MapView; setView: (v: MapView) => void }) {
  const gig = usePlay((s) => s.view?.gig ?? null)
  const [offers, setOffers] = useState<GigOffer[] | null>(null)
  const [msg, setMsg] = useState('')
  const [pick, setPick] = useState<string | null>(null)
  useEffect(() => {
    if (gig) return
    void net.act('gigs').then((r) => {
      if (r.ok) setOffers((r.data as { offers: GigOffer[] }).offers)
      else setMsg(r.msg ?? 'No gigs here.')
    })
  }, [gig])
  const shown = gig ? [gig] : (offers ?? []).filter((o) => !pick || o.id === pick)
  const pins: MapPin[] = shown.flatMap((o) => o.stops.filter((s) => s.map === 'sf').map((s, i, all) => ({ id: `${o.id}|${i}`, x: s.x, y: s.y, kind: i === 0 ? ('pickup' as const) : i === all.length - 1 ? ('dropoff' as const) : ('place' as const), chip: i === 0 ? 'Pick up' : i === all.length - 1 ? 'Drop off' : `Stop ${i + 1}`, label: s.name })))
  const focus = gig ?? offers?.find((o) => o.id === pick)
  const a = focus?.stops[0]
  const z = focus?.stops.at(-1)
  return (
    <>
      <CityMap view={view} setView={setView} pins={pins} route={a && z && a !== z ? { from: a, to: z } : null} hint={gig ? 'Your gig' : 'Tap a gig to see its route'} className="dd-map" />
      {gig ? (
        <div className="ride-card">
          <div className="name grow">
            <b>On a gig: {gig.title}</b>
            <span className="muted">{gig.blurb}</span>
          </div>
          <button className="btn ghost" onClick={() => void quitGig()}>
            Drop it
          </button>
        </div>
      ) : (
        <div className="list">
          {!offers && <Empty>{msg || 'Looking for gigs…'}</Empty>}
          {offers?.map((o) => (
            <div key={o.id} className={`item${pick === o.id ? ' on' : ''}`} onClick={() => setPick(pick === o.id ? null : o.id)}>
              <div className="name">
                <b>{o.title}</b>
                <span className="muted">{o.blurb}</span>
              </div>
              <span className="price">
                {money(o.pay)}
                {o.tipMax ? ` + ${money(o.tipMax)}` : ''}
              </span>
              <button
                className="btn small green"
                onClick={(e) => {
                  e.stopPropagation()
                  void startGig({ id: o.id })
                }}
              >
                Take it
              </button>
            </div>
          ))}
          {offers && !offers.length && <Empty>No gigs right now. Try again in a bit.</Empty>}
        </div>
      )}
    </>
  )
}
