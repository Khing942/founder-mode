// Getting around, on the shared city map: Google Maps (search, drop a pin, ride), Waymo (opens on
// you with home and office one tap away; tap anywhere or any pin for the route, fare and ETA,
// then Ride), and the free Lime scooters and Lyft bikes as pins on the sidewalks.
import { useEffect, useMemo, useState } from 'react'
import { tileOf } from '../../../engine/actors'
import { findPath } from '../../../engine/path'
import { buildCity, type Building } from '../../../worlds/sf/city'
import { money } from '../../game'
import { NONE, touchCopy, useUi } from '../../store'
import { actOfChapter, chapterForStep } from '../../../worlds/sf/story'
import { openStory } from '../StoryScene'
import { hereTile, quoteTo, targetBuilding, waymo } from '../act'
import { CityMap, fitView, type MapPin, type MapView, startView } from '../CityMap'
import { game } from '../GameView'
import { Thumb, thumbs } from '../thumbs'
import { Empty } from './kit'

const KIND_LABEL: Record<string, string> = { vc_firm: 'VC firm', city_hall: 'City Hall', market_hall: 'Market hall', hacker_house: 'Hacker house', startup_loft: 'Startup loft', fine_dining: 'Restaurant', transit_center: 'Transit', night_club: 'Club', real_estate: 'Real estate', law_firm: 'Law firm', fish_market: 'Fish market' }
const kindLabel = (k: string) => KIND_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')

const unitBuilding = (unit: string | null | undefined) => (unit ? buildCity().byId.get(unit.split(':')[1]!) : undefined)

/** Buildings and businesses matching a search, best first. */
function search(q: string, limit = 10): Building[] {
  const t = q.trim().toLowerCase()
  if (t.length < 2) return []
  const scored: [number, Building][] = []
  for (const b of buildCity().byId.values()) {
    if (!b.door || !b.name) continue
    const name = b.name.toLowerCase()
    const score = name.startsWith(t) ? 0 : name.includes(t) ? 1 : b.kind.replace(/_/g, ' ').includes(t) ? 2 : b.district.toLowerCase().includes(t) ? 3 : -1
    if (score >= 0) scored.push([score * 1000 + (b.landmark ? 0 : 500) - b.tier, b])
  }
  return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, b]) => b)
}

function RideRow({ name, sub, x, y, onGo, building, cta, hot, onHover }: { name: string; sub?: string; x: number; y: number; onGo: () => void; building?: Building; cta?: string; hot?: boolean; onHover?: (on: boolean) => void }) {
  const q = quoteTo(x, y)
  return (
    <div className={`item${hot ? ' on' : ''}`} onPointerEnter={() => onHover?.(true)} onPointerLeave={() => onHover?.(false)}>
      <Thumb spec={building ? thumbs.building(building) : thumbs.aerial(x, y)} w={72} h={52} />
      <div className="name">
        <b>{name}</b>
        {sub && <span className="muted">{sub}</span>}
      </div>
      <span className="muted small">
        {q.minutes} min · {money(q.fare)}
      </span>
      <button className="btn small" onClick={onGo}>
        {cta ?? 'Ride'}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- recent places

interface Place {
  name: string
  sub: string
  x: number
  y: number
  id?: string
}
const RECENT = 'fta.recent'
const recent = (): Place[] => {
  try {
    return (JSON.parse(localStorage.getItem(RECENT) ?? '[]') as Place[]).slice(0, 4)
  } catch {
    return []
  }
}
const remember = (p: Place) => {
  try {
    localStorage.setItem(RECENT, JSON.stringify([p, ...recent().filter((x) => x.name !== p.name)].slice(0, 4)))
  } catch {
    /* storage blocked */
  }
}

// ---------------------------------------------------------------- Maps

export function MapsApp() {
  const meetings = useUi((s) => s.fta.meetings)
  const agents = useUi((s) => s.fta.agents)
  const hud = useUi((s) => s.hud)
  const missions = useUi((s) => s.hud?.missions ?? NONE)
  const active = missions.filter((m) => m.available)
  const objective = hud?.objective
  const chapter = objective ? chapterForStep(objective.index) : null
  const act = chapter ? actOfChapter(chapter) : null
  const [view, setView] = useState<MapView>(() => startView(1.5))
  const [q, setQ] = useState('')
  const [pin, setPin] = useState<{ x: number; y: number } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const results = useMemo(() => search(q), [q])
  // A search shows its results: the map moves to fit them.
  useEffect(() => {
    const v = fitView(results.map((b) => b.door!))
    if (v) setView(v)
  }, [results])
  const pins: MapPin[] = [
    ...active.flatMap((m) => {
      const b = buildCity().byId.get(m.place.building)
      if (!b?.door) return []
      return [{ id: `story|${m.id}`, x: b.door.x, y: b.door.y, kind: 'mission' as const, icon: m.kind === 'side' ? ('heart' as const) : ('mission' as const), chip: m.personName.split(' ')[0], label: `${m.title} · ${m.personName} at ${m.place.label}`, tone: m.kind === 'side' ? 'side' : '' }]
    }),
    ...results.map((b) => ({ id: b.id, x: b.door!.x, y: b.door!.y, kind: 'place' as const, icon: 'pin' as const, chip: b.name.length > 18 ? `${b.name.slice(0, 17)}…` : b.name, label: `${b.name} · ${b.district}` })),
    ...meetings.map((m) => ({ id: `meet|${m.key}`, x: m.place.x, y: m.place.y, kind: 'meeting' as const, chip: m.name.split(' ')[0], label: `Meet ${m.name} at ${m.place.name}` })),
    ...agents.map((a) => ({ id: `team|${a.key}`, x: a.x, y: a.y, kind: 'team' as const, chip: a.name.split(' ')[0], label: a.doing })),
    ...buildCity()
      .stations.filter((st) => st.line === 'bart' || st.line === 'caltrain')
      .map((st) => ({ id: `st|${st.id}`, x: st.x, y: st.y, kind: 'station' as const, label: `${st.name} ${st.line === 'bart' ? 'DART Rail' : 'DART Red Line'}` })),
    ...(pin ? [{ id: 'pin', x: pin.x, y: pin.y, kind: 'ride' as const, chip: money(quoteTo(pin.x, pin.y).fare), label: 'Dropped pin' }] : []),
  ]
  const here = hereTile()
  const doneCount = missions.filter((m) => m.done).length
  return (
    <div className="col fill">
      {objective && chapter && act && (
        <div className="map-story">
          <div className="map-story-top">
            <span className="story-kicker">Act {act.roman} · Chapter {chapter.number}: {chapter.title}</span>
            <span className="map-story-count">Step {Math.min(objective.index + 1, objective.total)}/{objective.total} · Meetings {doneCount}/{missions.length}</span>
          </div>
          <div className="story-bar">
            <i style={{ width: `${Math.max(4, Math.round(((objective.index + 1) / Math.max(1, objective.total)) * 100))}%` }} />
          </div>
          {active.length > 0 && (
            <div className="map-missions">
              {active.map((m) => {
                const b = buildCity().byId.get(m.place.building)
                const inside = !!b && (game?.map?.id ?? '').startsWith(`b:${b.id}:`)
                return (
                  <div key={m.id} className={`map-mission ${m.kind}`}>
                    <span className="mm-dot" />
                    <div className="mm-text">
                      <b>{m.title}</b>
                      <span>{m.personName} · {m.place.label}</span>
                    </div>
                    {inside ? (
                      <button className="btn small" onClick={() => void openStory(m.id)}>Meet</button>
                    ) : b?.door ? (
                      <button className="btn small ghost" onClick={() => void waymo({ to: 'building', id: b.id, label: b.name })}>Go</button>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
      <CityMap view={view} setView={setView} pins={pins} hover={hover} onHover={setHover} onTap={(x, y) => setPin({ x, y })} onPin={(id) => setHover(id)} route={pin && here ? { from: here, to: pin } : null} hint="Tap to drop a pin" className="maps-map" />
      {pin && <RideRow name="Dropped pin" sub={buildCity().districtAt(pin.x, pin.y)?.name ?? 'Dallas'} x={pin.x} y={pin.y} onGo={() => void waymo({ to: 'place', x: pin.x, y: pin.y, label: 'your pin' })} />}
      <input className="field" placeholder="Search places: Bennett’s Coffee, City Hall, vc firm, Old East Dallas…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="list">
        {results.map((b) => (
          <RideRow key={b.id} building={b} hot={hover === b.id} onHover={(on) => setHover(on ? b.id : null)} name={b.name} sub={`${kindLabel(b.kind)} · ${b.district}`} x={b.door!.x} y={b.door!.y} onGo={() => void waymo({ to: 'building', id: b.id, label: b.name })} />
        ))}
        {q.trim().length >= 2 && !results.length && <Empty>Nothing called that.</Empty>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- Waymo

interface Dest extends Place {
  building?: Building
  ride: () => Promise<boolean>
}

/** Waymo: on you, home and office a tap away; tap anywhere or pick a place, see the route, Ride. */
export function WaymoApp() {
  const me = useUi((s) => s.me)!
  const co = useUi((s) => s.company)
  const hud = useUi((s) => s.hud)
  const meetings = useUi((s) => s.fta.meetings)
  const missions = useUi((s) => s.hud?.missions ?? NONE)
  const [view, setView] = useState<MapView>(() => startView(2))
  const [q, setQ] = useState('')
  const [dest, setDest] = useState<Dest | null>(null)
  const [busy, setBusy] = useState(false)
  const home = unitBuilding(me.home)
  const office = unitBuilding(co?.office)
  const goal = targetBuilding(hud?.objective.target)
  const results = useMemo(() => search(q, 8), [q])
  const here = hereTile()
  const toB = (b: Building, name = b.name, ride?: () => Promise<boolean>): Dest => ({ name, sub: `${kindLabel(b.kind)} · ${b.district}`, x: b.door!.x, y: b.door!.y, id: b.id, building: b, ride: ride ?? (() => waymo({ to: 'building', id: b.id, label: b.name })) })
  const go = (d: Dest) => {
    setDest(d)
    // Keep both ends in view.
    if (here) setView((v) => ({ ...v, x: (here.x + d.x) / 2, y: (here.y + d.y) / 2 }))
  }
  const quick: { key: string; d: Dest }[] = [
    ...(home?.door ? [{ key: 'Home', d: toB(home, 'Home', () => waymo({ to: 'home' })) }] : []),
    ...(office?.door ? [{ key: 'Office', d: toB(office, 'Office', () => waymo({ to: 'office' })) }] : []),
    ...(goal?.door ? [{ key: 'Objective', d: toB(goal, `Objective: ${goal.name}`) }] : []),
    ...missions
      .filter((m) => m.available)
      .slice(0, 3)
      .flatMap((m) => {
        const b = buildCity().byId.get(m.place.building)
        return b?.door ? [{ key: `Story: ${m.personName.split(' ')[0]}`, d: toB(b, `Meet ${m.personName}`) }] : []
      }),
    ...meetings.map((m) => ({ key: `Meet ${m.name.split(' ')[0]}`, d: { name: `Meet ${m.name}`, sub: m.place.name, x: m.place.x, y: m.place.y, ride: () => (m.place.building ? waymo({ to: 'building', id: m.place.building, label: m.place.name }) : waymo({ to: 'place', x: m.place.x, y: m.place.y, label: m.place.name })) } })),
    ...recent()
      .filter((r) => !['Home', 'Office'].includes(r.name))
      .slice(0, 3)
      .map((r) => ({ key: r.name, d: { ...r, ride: () => (r.id ? waymo({ to: 'building', id: r.id, label: r.name }) : waymo({ to: 'place', x: r.x, y: r.y, label: r.name })) } })),
  ]
  const pins: MapPin[] = [
    ...results.map((b) => ({ id: b.id, x: b.door!.x, y: b.door!.y, kind: 'place' as const, icon: 'pin' as const, label: b.name })),
    ...(dest ? [{ id: 'dest', x: dest.x, y: dest.y, kind: 'ride' as const, chip: `${money(quoteTo(dest.x, dest.y).fare)} · ${quoteTo(dest.x, dest.y).minutes} min`, label: dest.name }] : []),
  ]
  const q2 = dest ? quoteTo(dest.x, dest.y) : null
  return (
    <div className="col fill waymo">
      <div className="quick">
        {quick.map(({ key, d }) => {
          const qq = quoteTo(d.x, d.y)
          return (
            <button key={key} className={`quick-chip${dest?.name === d.name ? ' on' : ''}`} onClick={() => go(d)}>
              <b>{key}</b>
              <span>
                {money(qq.fare)} · {qq.minutes} min
              </span>
            </button>
          )
        })}
      </div>
      <CityMap
        view={view}
        setView={setView}
        pins={pins}
        selected={dest ? 'dest' : null}
        onPin={(id) => {
          const b = results.find((x) => x.id === id)
          if (b) go(toB(b))
        }}
        onTap={(x, y) => go({ name: 'Dropped pin', sub: buildCity().districtAt(x, y)?.name ?? 'Dallas', x, y, ride: () => waymo({ to: 'place', x, y, label: 'your pin' }) })}
        route={dest && here ? { from: here, to: dest } : null}
        hint="Tap anywhere to go there"
        className="waymo-map"
      />
      {dest && q2 ? (
        <div className="ride-card">
          <Thumb spec={dest.building ? thumbs.building(dest.building) : thumbs.aerial(dest.x, dest.y)} w={64} h={52} />
          <div className="name grow">
            <b>{dest.name}</b>
            <span className="muted">
              {dest.sub} · {q2.minutes} min
            </span>
          </div>
          <span className="price">{money(q2.fare)}</span>
          <button
            className="btn big"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              if (await dest.ride()) remember({ name: dest.name, sub: dest.sub, x: dest.x, y: dest.y, id: dest.id })
              setBusy(false)
            }}
          >
            Ride
          </button>
        </div>
      ) : (
        <div className="hero waymo-hero">
          <b>Where to?</b>
          <span>Tap the map, a chip, or search. $6 + $2.20 a mile.</span>
        </div>
      )}
      <input className="field" placeholder="Search any place…" value={q} onChange={(e) => setQ(e.target.value)} />
      {q && (
        <div className="list">
          {results.map((b) => (
            <RideRow key={b.id} building={b} name={b.name} sub={b.district} x={b.door!.x} y={b.door!.y} onGo={() => go(toB(b))} cta="Pick" />
          ))}
          {q.trim().length >= 2 && !results.length && <Empty>Nothing called that.</Empty>}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Lime and Lyft

const rideCache = new Map<string, { x: number; y: number }[]>()
/** Every scooter (or bike dock) on the sidewalks, found once. */
function rides(kind: 'lime' | 'lyft'): { x: number; y: number }[] {
  let list = rideCache.get(kind)
  if (!list) {
    const want = kind === 'lime' ? /scooter|lime/ : /bike/
    list = buildCity().props.filter((p) => want.test(p.kind))
    rideCache.set(kind, list)
  }
  return list
}

/** Lime scooters (or Lyft bikes) near you as pins: free, and you hop on from the sidewalk. */
export function MicroApp({ kind }: { kind: 'lime' | 'lyft' }) {
  useUi((s) => s.area)
  const here = hereTile()
  const outdoor = !!game?.map?.outdoor
  const [view, setView] = useState<MapView>(() => startView(5))
  const [pick, setPick] = useState<string | null>(null)
  const near = useMemo(() => {
    if (!here) return []
    return rides(kind)
      .map((p) => ({ p, d: Math.hypot(p.x - here.x, p.y - here.y) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 12)
  }, [kind, Math.round((here?.x ?? 0) / 3), Math.round((here?.y ?? 0) / 3)])
  const walk = (x: number, y: number) => {
    const g = game
    if (!g?.map.outdoor) return
    const [sx, sy] = tileOf(g.me)
    const path = findPath(g.map, sx, sy, x, y, { maxNodes: 6000 })
    if (path) g.me.path = path
    setPick(`${x},${y - 1}`)
  }
  const label = kind === 'lime' ? 'Lime scooter' : 'Bay Wheels bike'
  const pins: MapPin[] = near.map(({ p, d }) => ({ id: `${p.x},${p.y}`, x: p.x, y: p.y, kind: 'place', icon: kind === 'lime' ? 'scooter' : 'bike', chip: `${Math.max(1, Math.round((d * 8) / 80))} min`, label }))
  const sel = near.find(({ p }) => `${p.x},${p.y}` === pick)
  return (
    <div className="col fill">
      <div className={`hero ${kind}-hero`}>
        <b>{kind === 'lime' ? 'Scooters' : 'Bay Wheels bikes'} are free</b>
        <span>{touchCopy('Walk up to one on the sidewalk and press F to hop on. F again to get off.')}</span>
      </div>
      {!here || !outdoor ? (
        <Empty>Step outside to find one.</Empty>
      ) : (
        <>
          <CityMap view={view} setView={setView} pins={pins} selected={pick} onPin={(id) => setPick(id)} route={sel ? { from: here, to: sel.p } : null} hint={`The nearest ${near.length} ${kind === 'lime' ? 'scooters' : 'bikes'}`} className="micro-map" />
          {sel ? (
            <div className="ride-card">
              <div className="name grow">
                <b>{label}</b>
                <span className="muted">
                  {Math.round(sel.d * 8)} m away · {Math.max(1, Math.round((sel.d * 8) / 80))} min walk
                </span>
              </div>
              <button className="btn big" onClick={() => walk(sel.p.x, sel.p.y + 1)}>
                Walk there
              </button>
            </div>
          ) : (
            !near.length && <Empty>None nearby. Try a busier street.</Empty>
          )}
        </>
      )}
    </div>
  )
}
