// Zillow: a map of the city with a price pin on every building that has something free, beside a
// gallery of those buildings (their fronts, price ranges, bedrooms, pros and cons). A card or a
// pin opens the building: pictures, the facts (commute, transit, safety, noise), amenities, and
// its units, each with Message landlord. Homes and offices alike. Without a home, Move in now
// rents the best one the company can afford near you in one tap.
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildingById } from '../../../worlds/sf/regions'
import { unitDirectory } from '../../../worlds/sf/units'
import { money } from '../../game'
import { net } from '../../net'
import { askConfirm, setUi, useUi } from '../../store'
import { moveOutLines, quoteTo, useAct, waymo } from '../act'
import { CityMap, type MapView, startView } from '../CityMap'
import { Thumb, thumbs } from '../thumbs'
import { Empty, Tabs } from './kit'
import { negList, negotiate, theirOffer } from './negotiate'

interface Unit {
  id: string
  label: string
  size: string
  /** The server's name for it, the same words the landlord uses. */
  sizeName?: string
  beds: number
  cap: number
  floor: number
  rent: number
  free: boolean
  mine?: boolean
  occupant?: string
}

interface Listing {
  id: string
  kind: 'home' | 'office'
  buildingKind?: string
  blurb?: string
  name: string
  address?: string
  district: string
  tier: string
  x: number
  y: number
  floors: number
  priceMin: number
  priceMax: number
  free: number
  total: number
  beds: number[]
  units: Unit[]
  commute: { to: 'office' | 'downtown'; minutes: number; fare: number }
  transit: { name: string; line: string; walk: number } | null
  safety: 'safe' | 'ok' | 'rough'
  noise: 'quiet' | 'normal' | 'loud'
  amenities: string[]
  pros: string[]
  cons: string[]
  listed: number
}

type Kind = 'home' | 'office'
interface Filters {
  max: number
  beds: number
  tier: string
  hood: string
  commute: number
  sort: 'best' | 'price' | 'commute' | 'newest'
}

const TIERS = [
  ['', 'All'],
  ['sketchy', 'Cheap'],
  ['outskirts', 'Outskirts'],
  ['standard', 'Standard'],
  ['luxury', 'Luxury'],
] as const
const TIER_NAME: Record<string, string> = { sketchy: 'Cheap', outskirts: 'Outskirts', standard: 'Standard', luxury: 'Luxury' }
const MAX: Record<Kind, number[]> = { home: [0, 1500, 2500, 4000, 8000], office: [0, 5000, 10_000, 25_000, 60_000] }
const BEDS: Record<Kind, [number, string][]> = {
  home: [
    [-1, 'Any beds'],
    [0, 'Studio+'],
    [1, '1+ bd'],
    [2, '2+ bd'],
    [3, '3+ bd'],
  ],
  office: [
    [-1, 'Any size'],
    [6, '6+ desks'],
    [14, '14+ desks'],
    [32, '32+ desks'],
  ],
}
const COMMUTE = [0, 8, 12, 20]

/** Map-pin prices: short ("$1.5K", "$12K"), never "$2.0K". */
const k = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1000 ? `$${(n / 1000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K` : `$${n}`)
const range = (l: Listing) => (l.priceMin === l.priceMax ? `${money(l.priceMin)}` : `${money(l.priceMin)}–${money(l.priceMax)}`)
const bedName = (b: number) => (b === 0 ? 'Studio' : `${b} bed`)
const bedsLine = (l: Listing) => {
  if (!l.beds.length) return ''
  if (l.kind === 'office') return l.beds.length > 1 ? `${l.beds[0]}–${l.beds.at(-1)} desks` : `${l.beds[0]} desks`
  return l.beds.length > 1 ? `${bedName(l.beds[0]!)}–${bedName(l.beds.at(-1)!)}` : bedName(l.beds[0]!)
}
const sizeName = (u: Unit, kind: Kind) => u.sizeName ?? (kind === 'office' ? `${u.cap} desks` : u.size === 'penthouse' ? 'Penthouse' : u.beds === 0 ? (u.label.startsWith('Room') ? 'Room in a shared house' : 'Studio') : `${u.beds} bed`)

export function ZillowApp() {
  const me = useUi((s) => s.me)!
  const co = useUi((s) => s.company)
  const negs = useUi((s) => s.fta.negs)
  const [kind, setKind] = useState<Kind>('home')
  const [f, setF] = useState<Filters>({ max: 0, beds: -1, tier: '', hood: '', commute: 0, sort: 'best' })
  const [view, setView] = useState<MapView>(() => startView(1.6))
  const [box, setBox] = useState<[number, number, number, number] | null>(null)
  const [list, setList] = useState<Listing[] | null>(null)
  const [total, setTotal] = useState(0)
  const [hover, setHover] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    void negList(kind === 'home' ? 'rent' : 'office')
  }, [kind])
  // Ask for what's in view whenever the map settles or a filter changes.
  useEffect(() => {
    if (!box) return
    let stale = false
    const t = setTimeout(() => {
      void net.act('homes', { kind, max: f.max || undefined, beds: f.beds >= 0 ? f.beds : undefined, tier: f.tier || undefined, hood: f.hood || undefined, commute: f.commute || undefined, sort: f.sort, bbox: box, limit: 120 }).then((r) => {
        if (stale) return
        const d = (r.data ?? {}) as { buildings?: Listing[]; total?: number }
        setList(r.ok ? (d.buildings ?? []) : [])
        setTotal(r.ok ? (d.total ?? 0) : 0)
      })
    }, 220)
    return () => {
      stale = true
      clearTimeout(t)
    }
  }, [kind, f, box?.join(), nonce])
  const talking = Object.values(negs).filter((n) => n.kind === (kind === 'home' ? 'rent' : 'office') && !/accept|closed|signed|done|declin|walk/.test(n.status ?? ''))
  const mine = kind === 'home' ? (me.home ? [me.home] : []) : co ? [co.office, ...(co.extraOffices ?? [])].filter((x): x is string => !!x) : []
  const set = (patch: Partial<Filters>) => setF((x) => ({ ...x, ...patch }))
  const pick = (id: string) => {
    setOpen(id)
    const b = buildingById(id)
    if (b?.door) setView((v) => ({ ...v, x: b.door!.x, y: b.door!.y }))
  }
  return (
    <div className="zillow">
      <div className="z-top">
        <Tabs
          tabs={[['home', 'Homes'], ['office', 'Offices']] as const}
          on={kind}
          set={(t) => {
            setKind(t)
            setOpen(null)
            setF((x) => ({ ...x, max: 0, beds: -1 }))
          }}
        />
        <select className="field narrow" value={f.max} onChange={(e) => set({ max: Number(e.target.value) })} aria-label="Price">
          {MAX[kind].map((m) => (
            <option key={m} value={m}>
              {m ? `Up to ${k(m)}/mo` : 'Any price'}
            </option>
          ))}
        </select>
        <select className="field narrow" value={f.beds} onChange={(e) => set({ beds: Number(e.target.value) })} aria-label="Size">
          {BEDS[kind].map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <select className="field narrow" value={f.commute} onChange={(e) => set({ commute: Number(e.target.value) })} aria-label="Commute">
          {COMMUTE.map((m) => (
            <option key={m} value={m}>
              {m ? `≤ ${m} min ride` : 'Any commute'}
            </option>
          ))}
        </select>
        <input className="field narrow" placeholder="Neighbourhood" value={f.hood} onChange={(e) => set({ hood: e.target.value })} />
        <select className="field narrow" value={f.sort} onChange={(e) => set({ sort: e.target.value as Filters['sort'] })} aria-label="Sort">
          <option value="best">Best deals</option>
          <option value="price">Price: low to high</option>
          <option value="commute">Shortest ride</option>
          <option value="newest">Newest</option>
        </select>
      </div>
      <div className="filters">
        {TIERS.map(([id, label]) => (
          <button key={id} className={`chip${f.tier === id ? ' on' : ''}`} onClick={() => set({ tier: id })}>
            {label}
          </button>
        ))}
        <span className="muted small grow">{list ? `${total.toLocaleString('en-US')} ${kind === 'home' ? 'buildings with homes' : 'buildings with offices'} in view · month to month, no lease` : 'Looking…'}</span>
        {mine.map((id) => (
          <Mine key={id} id={id} kind={kind} onMoved={() => setNonce((n) => n + 1)} />
        ))}
        {talking.length > 0 && (
          <button className="chip on" onClick={() => setUi({ neg: [...talking].sort((a, b) => theirOffer(a) - theirOffer(b))[0]!.id })}>
            {talking.length} landlord{talking.length === 1 ? '' : 's'} talking · best {money(Math.min(...talking.map(theirOffer)))}
          </button>
        )}
      </div>
      {kind === 'home' && !me.home && <MoveIn onMoved={() => setNonce((n) => n + 1)} />}
      <div className="z-split">
        <CityMap
          view={view}
          setView={setView}
          onBox={setBox}
          pins={(list ?? []).map((l) => ({ id: l.id, x: l.x, y: l.y, kind: 'price' as const, chip: `${k(l.priceMin)}${l.priceMax > l.priceMin ? '+' : ''}`, label: `${l.name} · ${range(l)}/mo`, tone: `t-${l.tier}` }))}
          selected={open}
          hover={hover}
          onPin={pick}
          onHover={setHover}
          hint="Drag to look around · scroll to zoom"
          className="z-map"
        />
        <div className="z-side">
          {open ? (
            <Detail id={open} kind={kind} onBack={() => setOpen(null)} onChanged={() => setNonce((n) => n + 1)} />
          ) : (
            <Gallery list={list} hover={hover} setHover={setHover} onPick={pick} kind={kind} />
          )}
        </div>
      </div>
    </div>
  )
}

/** One tap to a home: the best place the company can afford near you, at the listed rent. */
function MoveIn({ onMoved }: { onMoved: () => void }) {
  const [busy, run] = useAct()
  return (
    <div className="hero z-movein">
      <div className="col tight grow">
        <b>Need a place?</b>
        <span>The best home you can afford near you, at the listed rent. A home adds 10% to everything.</span>
      </div>
      <button
        className="btn big"
        disabled={busy}
        onClick={async () => {
          if ((await run('move_in')).ok) onMoved()
        }}
      >
        {busy ? 'Moving in…' : 'Move in now'}
      </button>
    </div>
  )
}

/** Your home (or office) as a chip: ride there, or move out. */
function Mine({ id, kind, onMoved }: { id: string; kind: Kind; onMoved: () => void }) {
  const [busy, run] = useAct()
  const u = unitDirectory().get(id)
  const b = u ? buildingById(u.building) : undefined
  return (
    <span className="z-mine">
      <b>{kind === 'home' ? 'Home' : 'Office'}</b> {b?.name}
      <button className="btn small" onClick={() => void waymo({ to: kind === 'home' ? 'home' : 'office' })}>
        Go
      </button>
      <button
        className="btn ghost small"
        disabled={busy}
        onClick={async () => {
          if (!(await askConfirm({ title: 'Move out?', lines: moveOutLines(id), cta: 'Move out', danger: true }))) return
          if ((await run('move_out', { unit: id })).ok) onMoved()
        }}
      >
        Move out
      </button>
    </span>
  )
}

// ---------------------------------------------------------------- the gallery

const CARD_H = 282

/** Building cards, only the ones on screen rendered (the list can run to a hundred). */
function Gallery({ list, hover, setHover, onPick, kind }: { list: Listing[] | null; hover: string | null; setHover: (id: string | null) => void; onPick: (id: string) => void; kind: Kind }) {
  const ref = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ top: 0, h: 700 })
  useEffect(() => {
    ref.current?.scrollTo(0, 0)
  }, [list?.[0]?.id, kind])
  // A pin hovered on the map brings its card into view.
  useEffect(() => {
    const i = list?.findIndex((l) => l.id === hover) ?? -1
    const el = ref.current
    if (i < 0 || !el) return
    const top = i * CARD_H
    if (top < el.scrollTop || top + CARD_H > el.scrollTop + el.clientHeight) el.scrollTo({ top: top - 8, behavior: 'smooth' })
  }, [hover])
  if (!list) return <Empty>Looking for places…</Empty>
  if (!list.length) return <Empty>Nothing here with those filters. Drag the map or loosen them.</Empty>
  const from = Math.max(0, Math.floor(scroll.top / CARD_H) - 2)
  const to = Math.min(list.length, Math.ceil((scroll.top + scroll.h) / CARD_H) + 2)
  return (
    <div className="z-gallery scroll" ref={ref} onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, h: e.currentTarget.clientHeight })}>
      <div style={{ height: from * CARD_H }} />
      {list.slice(from, to).map((l) => (
        <Card key={l.id} l={l} hot={l.id === hover} onHover={setHover} onPick={onPick} />
      ))}
      <div style={{ height: (list.length - to) * CARD_H }} />
    </div>
  )
}

function Card({ l, hot, onHover, onPick }: { l: Listing; hot: boolean; onHover: (id: string | null) => void; onPick: (id: string) => void }) {
  const b = buildingById(l.id)
  return (
    <button className={`z-card${hot ? ' hot' : ''}`} style={{ height: CARD_H - 10 }} onPointerEnter={() => onHover(l.id)} onPointerLeave={() => onHover(null)} onClick={() => onPick(l.id)}>
      <Thumb spec={thumbs.building(b)} w={360} h={140} className="z-pic">
        {l.buildingKind === 'hacker_house' ? <span className="thumb-tag hh">Hacker house</span> : <span className={`thumb-tag ${l.tier === 'luxury' ? 'gold' : l.tier === 'sketchy' ? 'red' : ''}`}>{TIER_NAME[l.tier] ?? l.tier}</span>}
        <span className="z-new">{l.listed <= 2 ? 'New' : `${l.listed}d on Zillow`}</span>
      </Thumb>
      <span className="z-price">
        {range(l)}
        <small>/mo</small>
      </span>
      <span className="z-line">
        <b>{bedsLine(l)}</b> · {l.free} free · {l.name}
      </span>
      <span className="z-line muted">
        {l.blurb ?? `${l.district} · ${l.commute.minutes} min to ${l.commute.to === 'office' ? 'the office' : 'downtown'} · ${money(l.commute.fare)}`}
      </span>
      <span className="z-chips">
        {l.pros.slice(0, 2).map((p) => (
          <span key={p} className="z-pro">
            {p}
          </span>
        ))}
        {l.cons.slice(0, 2).map((c) => (
          <span key={c} className="z-con">
            {c}
          </span>
        ))}
      </span>
    </button>
  )
}

// ---------------------------------------------------------------- one building

const SAFETY = { safe: 'Safe', ok: 'OK', rough: 'Rough' } as const
const NOISE = { quiet: 'Quiet', normal: 'City normal', loud: 'Freeway noise' } as const

function Detail({ id, kind, onBack, onChanged }: { id: string; kind: Kind; onBack: () => void; onChanged: () => void }) {
  const [l, setL] = useState<Listing | null>(null)
  const negs = useUi((s) => s.fta.negs)
  useEffect(() => {
    setL(null)
    void net.act('homes', { building: id }).then((r) => r.ok && setL(r.data as Listing))
  }, [id])
  const b = buildingById(id)
  const pics = useMemo(() => (l ? l.units.filter((u) => u.free).slice(0, 3) : []), [l])
  if (!l) return <Empty>Opening the listing…</Empty>
  const ride = quoteTo(l.x, l.y)
  const free = l.units.filter((u) => u.free)
  const talkingTo = (unit: string) => Object.values(negs).find((n) => n.target === unit && !/accept|closed|signed|done|declin|walk/.test(n.status ?? ''))
  return (
    <div className="z-detail scroll">
      <div className="row">
        <button className="back" onClick={onBack}>
          ‹ All listings
        </button>
        <span className="grow" />
        <button className="btn small" onClick={() => void waymo({ to: 'building', id: l.id, label: l.name })}>
          Go · {money(ride.fare)}
        </button>
      </div>
      <div className="z-pics">
        <Thumb spec={thumbs.building(b)} w={300} h={180} className="z-hero" />
        <div className="z-pics-side">
          {pics.map((u) => (
            <Thumb key={u.id} spec={thumbs.interior(u.id)} w={140} h={56}>
              <span className="thumb-tag">{u.label}</span>
            </Thumb>
          ))}
        </div>
      </div>
      <div>
        <span className="z-price big">
          {range(l)}
          <small>/mo</small>
        </span>
        <h2>{l.name}</h2>
        <span className="muted">
          {[l.address, l.district].filter(Boolean).join(' · ')} · {l.buildingKind === 'hacker_house' && <span className="tag hh">Hacker house</span>} <span className={`tag tier-${l.tier}`}>{TIER_NAME[l.tier] ?? l.tier}</span> · {l.floors} floors
        </span>
        {l.blurb && <p className="z-blurb">{l.blurb} Rooms by the month, bunks and shared desks, founders building all day.</p>}
      </div>
      <div className="z-facts">
        <div>
          <span>{l.commute.to === 'office' ? 'To the office' : 'To downtown'}</span>
          <b>
            {l.commute.minutes} min · {money(l.commute.fare)}
          </b>
        </div>
        <div>
          <span>Transit</span>
          <b>{l.transit ? `${l.transit.name} ${l.transit.line} · ${l.transit.walk} min walk` : 'None close'}</b>
        </div>
        <div>
          <span>Safety</span>
          <b className={l.safety === 'rough' ? 'bad' : l.safety === 'safe' ? 'good' : ''}>{SAFETY[l.safety]}</b>
        </div>
        <div>
          <span>Noise</span>
          <b className={l.noise === 'loud' ? 'bad' : l.noise === 'quiet' ? 'good' : ''}>{NOISE[l.noise]}</b>
        </div>
      </div>
      <div className="z-chips">
        {l.amenities.map((a) => (
          <span key={a} className="tag">
            {a}
          </span>
        ))}
      </div>
      <div className="z-pc">
        <div>
          {l.pros.map((p) => (
            <span key={p} className="z-pro">
              {p}
            </span>
          ))}
        </div>
        <div>
          {l.cons.map((c) => (
            <span key={c} className="z-con">
              {c}
            </span>
          ))}
          {!l.cons.length && <span className="muted small">No big downsides.</span>}
        </div>
      </div>
      <h3>
        {free.length} of {l.units.length} {kind === 'home' ? 'units' : 'suites'} free
      </h3>
      <div className="z-units">
        {l.units.map((u) => {
          const neg = talkingTo(u.id)
          return (
            <div key={u.id} className={`z-unit${u.free ? '' : ' taken'}${u.mine ? ' mine' : ''}`}>
              <b>{u.label}</b>
              <span>{sizeName(u, kind)}</span>
              <span className="muted">Floor {u.floor + 1}</span>
              <span className="price">{money(u.rent)}</span>
              {u.mine ? (
                <span className="tag gold">Yours</span>
              ) : u.free ? (
                <button className={`btn small${neg ? ' green' : ''}`} onClick={() => (neg ? setUi({ neg: neg.id }) : void negotiate(kind === 'home' ? 'rent' : 'office', u.id, `${u.label}, ${l.name}`).then(onChanged))}>
                  {neg ? `Talking · ${money(theirOffer(neg))}` : 'Message landlord'}
                </button>
              ) : (
                <span className="muted small">{u.occupant ?? 'Taken'}</span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
