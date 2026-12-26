// The money game's panel (server/tycoon.ts, shared/tycoon.ts), always on the right: the cash ticking
// up, what a sale is worth, where to sell, and what money buys next: one home, one office, one product
// step and one thing for you at a time, then hires, channels and investors. The guided start shows a
// tab at a time. The server pushes the numbers every second; between pushes the counter runs on at the
// background rate.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { type ChannelView, LADDERS, type TycoonView, type UpgradeView } from '../../shared/tycoon'
import { buildCity, type Building } from '../../worlds/sf/city'
import { districtAt, ll } from '../../worlds/sf/geo'
import { money } from '../game'
import { net } from '../net'
import { getUi, setUi, toast, useUi } from '../store'
import { act, goTarget, hereTile, openApp, waymo } from './act'
import { game } from './GameView'
import { setPerkSpeed } from '../perks'
import { explainCash } from './Effects'
import './tycoon.css'

// ---------------------------------------------------------------- the store

let view: TycoonView | null = null
let at = 0
/** Open unless folded before; on a phone it starts folded, so the city stays in view. */
let open = (() => {
  try {
    const saved = localStorage.getItem('fta.tycoon.open')
    if (saved !== null) return saved === '1'
  } catch {
    // private mode
  }
  return typeof matchMedia === 'undefined' || !matchMedia('(max-width: 760px)').matches
})()
const subs = new Set<() => void>()
let snap: { view: TycoonView | null; at: number; open: boolean } = { view, at, open }
const emit = () => {
  snap = { view, at, open }
  for (const f of subs) f()
}

/** A push from the server (`ext` 'tycoon'): the panel's numbers, and the HUD's cash kept in step. */
export function setTycoon(v: TycoonView | null): void {
  const was = view
  view = v
  at = performance.now()
  // Revenue and sales the server added are explained here, so the HUD doesn't pop a coin every second.
  if (was && v && v.earned > was.earned) explainCash(v.earned - was.earned)
  const ui = getUi()
  if (v && ui.company && ui.company.cash !== v.cash) setUi({ company: { ...ui.company, cash: v.cash } })
  setPerkSpeed(1 + (v?.perks.speed ?? 0))
  emit()
}

/** The money game's numbers for components outside the panel (the tour); null before they arrive. */
export const useTycoonView = (): TycoonView | null => useTycoon().view

/** Whether the panel is showing unfolded (the page moves its cards and toasts out of its way). */
export const useTycoonOpen = (): boolean => {
  const s = useTycoon()
  return s.open && !!s.view
}

/** Revenue a second right now, outside React (ride quotes). */
export const revenueNow = (): number => view?.perSec ?? 0

/** Revenue a second for the HUD's company line (null before the money game knows). */
export const useRevenue = (): number | null => useTycoon().view?.perSec ?? null

export function openTycoon(state = true): void {
  open = state
  try {
    localStorage.setItem('fta.tycoon.open', open ? '1' : '0')
  } catch {
    // private mode
  }
  emit()
}

const useTycoon = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => snap,
  )

const rate = (n: number) => `${money(n)}/sec`
const perMin = (v: number) => (v >= 1 ? `${v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1)}/s` : `${(v * 60).toFixed(v * 60 >= 10 ? 0 : 1)}/min`)

// ---------------------------------------------------------------- the counter

/** Cash right now: the last push plus the revenue since, so it ticks up smoothly. */
function LiveCash({ v, since }: { v: TycoonView; since: number }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 100)
    return () => clearInterval(id)
  }, [])
  const dt = Math.min(1.5, (performance.now() - since) / 1000)
  const cash = v.cash + v.perSec * dt
  return <span className="ty-cash">{cash < 1e6 ? `$${Math.floor(cash).toLocaleString('en-US')}` : money(cash)}</span>
}
function useRun(): [string | null, (key: string, name: string, args?: Record<string, unknown>) => Promise<void>] {
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (key: string, name: string, args: Record<string, unknown> = {}) => {
    setBusy(key)
    try {
      await act(name, args)
    } finally {
      setBusy(null)
    }
  }
  return [busy, run]
}

/** The website: the one-tap build, then a small live view of it. */
function Site({ v }: { v: TycoonView }) {
  const [busy, run] = useRun()
  if (!v.site)
    return (
      <div className="ty-card ty-step">
        <b>First, something to sell</b>
        <span className="muted small">Claude writes {v.company}'s website from your idea and puts it on Google. Free.</span>
        <button className="btn big" data-tut="ty-site" disabled={v.building || !!busy} onClick={() => void run('site', 'tycoon_site')}>
          {v.building || busy ? 'Claude is building it…' : 'Build my website'}
        </button>
      </div>
    )
  return (
    <div className="ty-card ty-site">
      <a className="ty-site-mini" href={v.site.url} target="_blank" rel="noreferrer" style={{ '--accent': v.site.accent } as React.CSSProperties}>
        <span className="ty-site-nav">
          <b>{v.site.title}</b>
          <i>{v.site.cta}</i>
        </span>
        <b className="ty-site-h">{v.site.tagline}</b>
        <span className="ty-site-sub">{v.site.subhead}</span>
        <span className="ty-site-feats">
          {v.site.features.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </span>
      </a>
      <div className="row">
        <span className="grow small muted">
          Your website · {Math.floor(v.sales).toLocaleString('en-US')} {Math.floor(v.sales) === 1 ? v.unit.replace(/s$/, '') : v.unit} so far
        </span>
        <a className="btn small ghost" href={v.site.url} target="_blank" rel="noreferrer">
          Open ↗
        </a>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- where to sell

const OFFICES = new Set(['office', 'startup_loft', 'coworking', 'vc_firm', 'law_firm', 'bank', 'agency', 'accelerator', 'exchange', 'recruiter', 'real_estate'])
const STREETS = new Set(['shop', 'clothing', 'cafe', 'restaurant', 'bar', 'bakery', 'boba', 'bookstore', 'market', 'market_hall', 'shops'])

/** Parks where people hang out, [name, lat, lon]. */
const PARKS: [string, number, number][] = [
  ['Klyde Warren Park', 32.7898, -96.8018],
  ['Dealey Plaza', 32.7787, -96.8082],
  ['Dallas Farmers Market', 32.7769, -96.7975],
  ['Pioneer Plaza', 32.7765, -96.8064],
  ['Trinity Greenway', 32.7795, -96.8155],
  ['SMU Main Quad', 32.841, -96.784],
  ['White Rock Park', 32.826, -96.711],
  ['Fair Park', 32.777, -96.762],
  ['Lake Cliff Park', 32.7459, -96.83],
  ['Bachman Lake Park', 32.855, -96.86],
]

interface Place {
  id: string
  name: string
  x: number
  y: number
}

/** The city's offices in rich neighbourhoods, its parks and its shopping streets, worked out once. */
let candidates: { office: Building[]; park: Place[]; street: Building[] } | null = null
function spotsList() {
  if (candidates) return candidates
  const all = buildCity().buildings.filter((b) => b.map === 'sf')
  candidates = {
    office: all.filter((b) => OFFICES.has(b.kind) && b.door && b.interior && b.tier >= 4),
    park: PARKS.map(([name, lat, lon]) => {
      const [x, y] = ll(lat, lon)
      return { id: name, name, x: Math.round(x), y: Math.round(y) }
    }),
    street: all.filter((b) => STREETS.has(b.kind) && b.door),
  }
  return candidates
}

interface Spot {
  key: string
  name: string
  why: string
  power: string
  go: () => void
}

const hoodId = (x: number, y: number) => districtAt(x, y)?.id ?? 'sf'

/** Where you are, as the server counts places: the room you're in, or the neighbourhood outside. */
function areaHere(): string | null {
  const id = game?.map?.id
  if (!id) return null
  if (id.includes(':')) return `b:${id.split(':')[1]}`
  const t = hereTile()
  return t ? `d:${hoodId(t.x, t.y)}` : null
}

/** Three places worth going to sell now: a fresh office, a fresh park and a fresh shopping street, nearest first. */
function spotsNow(v: TycoonView): Spot[] {
  const here = hereTile() ?? { x: buildCity().w / 2, y: buildCity().h / 2 }
  const tired = (id: string) => v.areas.find((a) => a.id === id)?.tired ?? 0
  const near = <T extends { x: number; y: number }>(list: T[], fresh: (b: T) => boolean) => {
    let best: T | null = null
    let bd = Infinity
    for (const b of list) {
      const d = Math.hypot(b.x - here.x, b.y - here.y)
      if (d < bd && d > 6 && fresh(b)) {
        best = b
        bd = d
      }
    }
    return best
  }
  const hereHood = hoodId(here.x, here.y)
  const c = spotsList()
  const out: Spot[] = []
  const office = near(c.office, (b) => tired(`b:${b.id}`) < 0.5)
  if (office) out.push({ key: 'office', name: office.name, why: 'Office workers: the biggest budgets', power: '$$$$', go: () => void waymo({ to: 'building', id: office.id, label: office.name }) })
  const park = near(c.park, (b) => tired(`d:${hoodId(b.x, b.y)}`) < 0.5)
  if (park) out.push({ key: 'park', name: park.name, why: 'Lots of people, easy to talk to', power: '$$', go: () => void waymo({ to: 'place', x: park.x, y: park.y, label: park.name }) })
  const street = near(c.street, (b) => hoodId(b.x, b.y) !== hereHood && tired(`d:${hoodId(b.x, b.y)}`) < 0.5)
  if (street) {
    const hood = districtAt(street.x, street.y)
    out.push({ key: 'street', name: `${hood?.name ?? 'Shops'} streets`, why: 'Shoppers with money to spend', power: '$'.repeat(Math.max(1, Math.min(4, hood?.tier ?? 2))), go: () => void waymo({ to: 'building', id: street.id, label: street.name }) })
  }
  return out
}

const tiredWord = (t: number) => (t < 0.3 ? 'fresh' : t < 0.7 ? 'people have heard of you' : 'tapped out: go somewhere else')

/** Selling, said plainly: walk up to anyone; this place's freshness; three places worth going next. */
function WhereToSell({ v }: { v: TycoonView }) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 3000)
    return () => clearInterval(id)
  }, [])
  const here = areaHere()
  const spots = useMemo(() => spotsNow(v), [tick, v.areas.map((a) => `${a.id}${a.tired}`).join()])
  const t = here ? (v.areas.find((a) => a.id === here)?.tired ?? 0) : 0
  return (
    <div className="ty-card ty-sellcard" data-tut="ty-sell">
      <b>Sell to people</b>
      <span className="small">
        Walk up to anyone and press <kbd>F</kbd>. Each sale ≈ <b className="ty-gain">{money(v.sale)}</b>, more from richer people.
      </span>
      <span className={`small ty-fresh${t >= 0.7 ? ' bad' : t >= 0.3 ? ' warn' : ''}`}>Here: {tiredWord(t)}</span>
      {spots.map((s) => (
        <div key={s.key} className="row ty-spotrow">
          <div className="grow col0">
            <b className="small">
              {s.name} <span className="ty-gain">{s.power}</span>
            </b>
            <span className="muted small">{s.why}</span>
          </div>
          <button className="btn small ghost" onClick={s.go}>
            Go
          </button>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- level up: one next step each

const LADDER_TITLE: Record<string, string> = { home: 'Home', office: 'Office', product: 'Product', gear: 'You' }

/** Each ladder's next step, and the one you have: a better home, a better office, a better product, better gear. */
function LevelUp({ v }: { v: TycoonView }) {
  const [busy, run] = useRun()
  return (
    <div className="ty-list">
      {LADDERS.map((g) => {
        const steps = v.upgrades.filter((u) => u.group === g)
        const next = steps.find((u) => !u.owned)
        const have = [...steps].reverse().find((u) => u.owned)
        const go = g === 'home' ? 'home' : g === 'office' ? 'office' : null
        return (
          <div key={g} className="ty-group">
            <div className="row">
              <span className="ty-group-title grow">
                {LADDER_TITLE[g]}
                {have ? `: ${have.name}` : g === 'home' ? ': a friend’s couch' : g === 'office' ? ': the coffee shop' : ''}
              </span>
              {go && have && (
                <button className="btn small ghost" onClick={() => void waymo({ to: go })}>
                  Go {go === 'home' ? 'home' : 'to work'}
                </button>
              )}
            </div>
            {next ? (
              <Row name={next.name} blurb={next.blurb} effect={next.effect} saleGain={next.saleGain} gain={next.gain} cost={next.cost} cash={v.cash} busy={busy === next.id} onBuy={() => void run(next.id, 'tycoon_upgrade', { id: next.id })} />
            ) : (
              <span className="muted small">The best there is.</span>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** How many locked hires to tease: what's coming next, not the whole catalogue. */
const TEASE = 2

/** Hires, in two kinds: those who make each sale worth more, and those who sell for you in the background. */
function Team({ v }: { v: TycoonView }) {
  const [busy, run] = useRun()
  const team = v.upgrades.filter((u) => u.group === 'team')
  const kinds: [string, (u: UpgradeView) => boolean][] = [
    ['Each sale worth more', (u) => u.saleGain > 0 || /engineer|design|cdo/.test(u.id)],
    ['Sell in the background', (u) => u.gain > 0 || /sdr|sales|account|cro|market|growth|cmo/.test(u.id)],
  ]
  const shown = new Set<string>()
  return (
    <div className="ty-list">
      {kinds.map(([title, is]) => {
        const all = team.filter((u) => !shown.has(u.id) && is(u))
        for (const u of all) shown.add(u.id)
        const open = all.filter((u) => !u.owned && !u.locked).sort((a, b) => a.cost - b.cost)
        const next = all.filter((u) => u.locked).sort((a, b) => a.cost - b.cost).slice(0, TEASE)
        return (
          <div key={title} className="ty-group">
            <span className="ty-group-title">{title}</span>
            {open.map((u) => (
              <Row key={u.id} name={u.name} blurb={u.blurb} effect={u.effect} saleGain={u.saleGain} gain={u.gain} level={u.level || undefined} cost={u.cost} cash={v.cash} busy={busy === u.id} onBuy={() => void run(u.id, 'tycoon_upgrade', { id: u.id })} />
            ))}
            {next.map((u) => (
              <Row key={u.id} name={u.name} blurb={u.blurb} effect={u.effect} cost={u.cost} cash={v.cash} locked={u.needs} busy={false} onBuy={() => {}} />
            ))}
          </div>
        )
      })}
      {(() => {
        const rest = team.filter((u) => !shown.has(u.id) && !u.owned && !u.locked)
        return rest.length ? (
          <div className="ty-group">
            <span className="ty-group-title">Leadership</span>
            {rest.map((u) => (
              <Row key={u.id} name={u.name} blurb={u.blurb} effect={u.effect} saleGain={u.saleGain} gain={u.gain} cost={u.cost} cash={v.cash} busy={busy === u.id} onBuy={() => void run(u.id, 'tycoon_upgrade', { id: u.id })} />
            ))}
          </div>
        ) : null
      })()}
    </div>
  )
}

interface RowProps {
  name: string
  blurb: string
  effect: string
  /** What one more adds to revenue a second in the background, and to each sale. */
  gain?: number
  saleGain?: number
  level?: number
  cost: number
  cash: number
  locked?: string | null
  onBuy: () => void
  busy: boolean
}

function Row({ name, blurb, effect, gain, saleGain, level, cost, cash, locked, onBuy, busy }: RowProps) {
  const short = !locked && cost > cash
  return (
    <div className={`ty-row${locked ? ' locked' : ''}`}>
      <div className="grow col0">
        <b>
          {name}
          {level ? <span className="tag">{level}</span> : null}
        </b>
        <span className="muted small">{blurb}</span>
        {saleGain ? <span className="ty-gain small">+{money(saleGain)} every sale</span> : null}
        {gain ? <span className="ty-gain small">+{money(gain)}/sec in the background</span> : null}
        {effect && <span className="ty-eff small">{effect}</span>}
        {locked && <span className="ty-needs small">🔒 {locked}</span>}
        {short && (
          <span className="ty-meter thin" title={`${Math.floor((cash / cost) * 100)}% of the way`}>
            <i style={{ width: `${Math.max(2, Math.min(100, (cash / cost) * 100))}%` }} />
          </span>
        )}
      </div>
      <button className={`btn small${cash >= cost && !locked ? '' : ' ghost'}`} disabled={!!locked || busy || cash < cost} onClick={onBuy}>
        {cost === 0 ? 'Free' : money(cost)}
      </button>
    </div>
  )
}

const channelEffect = (c: ChannelView) => `+${perMin(c.add)} visitors${c.now ? ` (now ${perMin(c.now)})` : ''}`

function Grow({ v }: { v: TycoonView }) {
  const [busy, run] = useRun()
  return (
    <div className="ty-list">
      {v.channels.map((c) => (
        <Row key={c.id} name={c.name} blurb={c.blurb} effect={channelEffect(c)} gain={c.gain} level={c.level} cost={c.cost} cash={v.cash} busy={busy === c.id} onBuy={() => void run(c.id, 'tycoon_channel', { id: c.id })} />
      ))}
    </div>
  )
}
function Raise({ v }: { v: TycoonView }) {
  const [busy, run] = useRun()
  const [, tick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [])
  const p = v.pitch
  // The cooldown is in server time; the page's clock is close enough for a countdown.
  const wait = p ? Math.max(0, Math.ceil((p.cooldownUntil - Date.now()) / 1000)) : 0
  return (
    <div className="ty-list">
      {p ? (
        <div className="ty-card">
          <b>
            {p.round}: {money(p.amount)} for {p.pct}%
          </b>
          <span className="muted small">
            Investors: {p.who}. They want to see {rate(p.need)} (you: {rate(v.perSec)}).
          </span>
          <div className="ty-meter">
            <i style={{ width: `${Math.round(p.chance * 100)}%` }} />
          </div>
          <span className="small">{Math.round(p.chance * 100)}% chance by email · better in person, and a bigger cheque</span>
          <button className="btn big" disabled={!!busy || wait > 0 || !v.site} onClick={() => void run('pitch', 'tycoon_pitch')}>
            {wait > 0 ? `Next meeting in ${wait >= 60 ? `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, '0')}` : `${wait}s`}` : `Pitch for ${p.round}`}
          </button>
          <button className="btn ghost" onClick={() => goTarget({ kind: 'vc_firm', label: 'the nearest VC firm' })}>
            Meet an investor in person
          </button>
        </div>
      ) : (
        <div className="ty-card">
          <b>{v.company} is public.</b>
        </div>
      )}
      {v.rounds.length > 0 && (
        <div className="ty-card">
          <b>Raised</b>
          {v.rounds.map((r, i) => (
            <span key={i} className="small">
              {r.name}: {money(r.amount)} for {r.pct}%
            </span>
          ))}
          <span className="muted small">You own {v.stake}% of a {money(v.valuation)} company.</span>
        </div>
      )}
    </div>
  )
}

const TABS = [
  ['sell', 'Sell'],
  ['level', 'Level up'],
  ['team', 'Team'],
  ['grow', 'Grow'],
  ['raise', 'Raise'],
] as const
type Tab = (typeof TABS)[number][0]

/** Which tabs the guided start has introduced, by goal index (server/tycoon.ts objective()). */
const TAB_AT: Record<Tab, number> = { sell: 3, level: 4, team: 7, raise: 8, grow: 10 }
/** From this goal on the panel shows everything (server/tycoon.ts GUIDED_GOALS). */
const GUIDED = 10

/** Where the goal list is (a money-game goal), or past the guided start when it's something else. */
function useStep(): { index: number; spot: string | null } {
  const o = useUi((s) => s.hud?.objective)
  if (!o || o.target?.app !== 'tycoon') return { index: GUIDED, spot: null }
  return { index: o.index, spot: o.target.spot ?? null }
}

/** The numbers that matter, introduced as they start to: what a sale brings, how productive you are, the background. */
function Stats({ v, step }: { v: TycoonView; step: number }) {
  return (
    <div className="ty-stats small" data-tut="ty-rate">
      {v.site && (
        <span>
          Each sale <b className="ty-gain">{money(v.sale)}</b>
        </span>
      )}
      {(step >= 4 || v.perks.productivity > 1) && (
        <span>
          Productivity <b>×{v.mult.toFixed(v.mult < 10 ? 2 : 0)}</b>
        </span>
      )}
      {v.perSec > 0 && (step >= 7 || v.teamRate > 0) && (
        <span>
          Background <b className="ty-gain">+{rate(v.perSec)}</b>
        </span>
      )}
    </div>
  )
}

export function Tycoon() {
  const { view: v, at: since, open: shown } = useTycoon()
  const co = useUi((s) => s.company)
  const step = useStep()
  const [tab, setTab] = useState<Tab>('sell')
  useEffect(() => {
    if (!co) return
    void net.act('tycoon_view', {}).then((r) => r.ok && r.data && setTycoon(r.data as TycoonView))
  }, [co?.id])
  // A goal that needs a tab opens it, so what it asks for is right there.
  useEffect(() => {
    const t = step.spot === 'ty-sell' ? 'sell' : step.spot?.startsWith('ty-tab-') ? (step.spot.slice(7) as Tab) : null
    if (t && TABS.some(([id]) => id === t)) setTab(t)
  }, [step.spot])
  if (!co || !v) return null
  if (!shown)
    return (
      <button className="box ty-mini" onClick={() => openTycoon(true)} title="Open your company">
        <LiveCash v={v} since={since} />
        {v.site && <span className="ty-rate">{money(v.sale)} a sale</span>}
      </button>
    )
  const full = step.index >= GUIDED
  const tabs = TABS.filter(([id]) => full || step.index >= TAB_AT[id])
  const on = tabs.some(([id]) => id === tab) ? tab : 'sell'
  return (
    <div className="box ty" onKeyDown={(e) => e.stopPropagation()}>
      <div className="row">
        <b className="grow ty-name">{v.company}</b>
        {full && (
          <button className="tag gold" title={`Net worth: cash plus your ${v.stake}% stake. Open the leaderboard`} onClick={() => openApp('news')}>
            #{v.rank} of {v.players}
          </button>
        )}
        <button className="x" onClick={() => openTycoon(false)} title="Fold">
          ▾
        </button>
      </div>
      <span data-tut="ty-cash">
        <LiveCash v={v} since={since} />
      </span>
      <Stats v={v} step={step.index} />
      {!v.site && <Site v={v} />}
      {v.site && tabs.length > 1 && (
        <div className="tabs ty-tabs">
          {tabs.map(([id, label]) => (
            <button key={id} data-tut={`ty-tab-${id}`} className={`tab${on === id ? ' on' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {v.site && (
        <div className="ty-body scroll">
          {on === 'sell' && (
            <div className="ty-list">
              <WhereToSell v={v} />
              <Site v={v} />
            </div>
          )}
          {on === 'level' && <LevelUp v={v} />}
          {on === 'team' && <Team v={v} />}
          {on === 'grow' && <Grow v={v} />}
          {on === 'raise' && <Raise v={v} />}
        </div>
      )}
    </div>
  )
}

/**
 * The goal's control, spotlit: a pulsing ring round the one button the current goal needs, until it's
 * done. Out of the way of the tour, apps and conversations.
 */
export function Spotlight() {
  const { spot } = useStep()
  const tour = useUi((s) => s.tutorial !== null)
  const covered = useUi((s) => !!(s.phone || s.panel || s.neg || s.dialog))
  const [rect, setRect] = useState<DOMRect | null>(null)
  useEffect(() => {
    if (!spot || tour || covered) return setRect(null)
    const find = () => {
      const el = document.querySelector(`[data-tut="${spot}"]`)
      let r = el?.getBoundingClientRect() ?? null
      // Inside a scrolling list, only the part you can see: none when it's scrolled away.
      const box = el?.closest('.scroll')?.getBoundingClientRect()
      if (r && box) {
        const top = Math.max(r.top, box.top)
        const bottom = Math.min(r.bottom, box.bottom)
        r = bottom - top < 12 ? null : new DOMRect(r.left, top, r.width, bottom - top)
      }
      setRect((was) => (!r ? null : was && Math.abs(was.left - r.left) < 1 && Math.abs(was.top - r.top) < 1 && Math.abs(was.width - r.width) < 1 ? was : r))
    }
    find()
    const id = setInterval(find, 400)
    return () => clearInterval(id)
  }, [spot, tour, covered])
  if (!rect) return null
  return <div className="ty-spot" style={{ left: rect.left - 5, top: rect.top - 5, width: rect.width + 10, height: rect.height + 10 }} />
}

/** Pitching an investor you met in person: better odds and a bigger cheque. */
export async function pitchInPerson(investor: string): Promise<void> {
  const r = await act('tycoon_pitch', { investor })
  if (!r.ok && !r.msg) toast('They passed.', 'bad')
}
