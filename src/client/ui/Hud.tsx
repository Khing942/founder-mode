// The HUD, drawn straight on the city: the company in one line top left (name, cash, revenue,
// team) with where you are and the clock, a challenges chip and alert chips under it; a slim objective
// banner at the top; a leaderboard chip top right; a minimap bottom right; and the live boosts and cash
// over the hotbar.
import { introduce } from './intros'
import { worldTime } from '../../shared/clock'
import { eventsOn } from '../../worlds/sf/events'
import { useEffect, useMemo, useRef, useState } from 'react'
import { pixToCanvas } from '../../engine/art/canvas'
import { type Boost, liveBoosts } from '../../shared/boosts'
import type { Alert, Challenge, Hud as HudState } from '../../shared/model'
import { APP_NAMES, logoDataUrl } from '../../worlds/sf/art/logos'
import { archetypeOf, placeMatches } from '../../worlds/sf/archetypes'
import { buildCity } from '../../worlds/sf/city'
import { districtAt } from '../../worlds/sf/geo'
import { PENINSULA_DISTRICTS } from '../../worlds/sf/peninsula'
import { buildingById, regionFor } from '../../worlds/sf/regions'
import { overview } from '../../worlds/sf/overview'
import { chapterForStep, STORY } from '../../worlds/sf/story'
import { money } from '../game'
import { net } from '../net'
import { announce, getUi, introOn, NONE, pushMoment, setUi, touchCopy, useUi } from '../store'
import { appIdOf, goTarget, hereTile, nearestBy, offMap, openApp, quoteTo, skipConfirmed, targetBuilding, waymo, whereSpot } from './act'
import { game } from './GameView'
import { openScene, refreshDepth } from './Scene'
import { openStory, StoryHere } from './StoryScene'
import { standingAt } from './apps/depth'
import { pressAction } from './keys'
import { icon } from './icons'
import { cardHere, placeKey } from './places'
import { openPlaceCard } from './PlaceCard'
import { GOAL_ICON, iconThumb, Thumb, type ThumbSpec, thumbs } from './thumbs'
import { usePlay } from './play/state'
import { RollingMoney, useCash } from './Effects'
import { openTycoon, useRevenue } from './Tycoon'
import { drawPinInView, MARKET_PIN, type PinKind } from './pins'
import { useAreaTitle } from '../where'

/** A challenge's picture: the place it sends you to, or the app that does it. */
export function challengeThumb(c: Challenge): ThumbSpec | null {
  if (c.place) {
    const b = nearestBy(`p|${c.place}`, (x) => placeMatches(c.place!, x.kind))
    if (b) return thumbs.building(b)
  }
  return iconThumb(GOAL_ICON[c.type] ?? 'star')
}

export const rewardLine = (r: { cash?: number; xp?: number; hype?: number } | null | undefined) => (r ? [r.cash ? `+${money(r.cash)}` : '', r.xp ? `+${r.xp} XP` : '', r.hype ? `+${r.hype} hype` : ''].filter(Boolean).join(' · ') : '')

/** The only money there is: the company's account (0 before the idea founds it). */
export const cashOf = (hud: HudState | null) => hud?.company?.cash ?? 0

export function Hud() {
  const hud = useUi((s) => s.hud)
  const me = useUi((s) => s.me)
  const mobile = useUi((s) => s.mobile)
  const [fold, setFold] = useState(true)
  useObjectiveTakeover(hud)
  if (!hud || !me) return null
  const alerts = hud.alerts.filter((a) => relevant(a, hud))
  // The guided start keeps the screen to the money: challenges, finds, events and alerts come after it.
  const guided = hud.objective.target?.app === 'tycoon' && hud.objective.index < GUIDED_GOALS
  return (
    <>
      <Objective hud={hud} />
      <StoryGuide />
      <div className={`hud-left${mobile && fold ? ' folded' : ''}`}>
        {mobile && fold ? (
          <CompanyChip hud={hud} alerts={alerts.length + hud.challenges.length} onOpen={() => setFold(false)} />
        ) : (
          <>
            <CompanyLine hud={hud} />
            {!guided && (
              <>
                <Challenges hud={hud} />
                <Discovered />
                <EventNearby />
                <Alerts alerts={alerts} />
              </>
            )}
            {mobile && (
              <button className="hud-chip fold-btn" onClick={() => setFold(true)}>
                Hide ▴
              </button>
            )}
          </>
        )}
        {mobile && <VitalRings />}
      </div>
      <Minimap hud={hud} />
      <StoryHere />
      <AreaTitle />
    </>
  )
}

/** The money game's guided start: goals before this one keep the HUD to the essentials (server/tycoon.ts GUIDED_GOALS). */
const GUIDED_GOALS = 10

/** The story meeting you are heading to: where it is, how far, and the next step. */
function StoryGuide() {
  const missions = useUi((s) => s.hud?.missions ?? NONE)
  const guide = useUi((s) => s.guide)
  const m = guide ? missions.find((x) => x.id === guide && x.available) : undefined
  const b = m ? buildingById(m.place.building) : undefined
  const [where, setWhere] = useState<{ kind: 'out' | 'door' | 'inside' | 'other'; m: number }>({ kind: 'out', m: 0 })
  useEffect(() => {
    const put = (kind: 'out' | 'door' | 'inside' | 'other', n: number) => setWhere((w) => (w.kind === kind && w.m === n ? w : { kind, m: n }))
    const read = () => {
      const g = game
      if (!b) return
      const mapId = g?.map?.id ?? ''
      if (mapId.startsWith(`b:${b.id}:`)) return put('inside', 0)
      const at = g?.map?.outdoor ? hereTile() : null
      if (at && b.door) {
        const d = Math.hypot(at.x - b.door.x, at.y - b.door.y)
        return put(d <= 3 ? 'door' : 'out', Math.round(d * 8))
      }
      return put('other', 0)
    }
    read()
    const t = setInterval(read, 400)
    return () => clearInterval(t)
  }, [b?.id, guide])
  if (!m || !b) return null
  const first = m.personName.split(' ')[0]
  const [head, todo] =
    where.kind === 'inside'
      ? [`${first} is here`, `${m.place.label}. Tap Meet ${first} below.`]
      : where.kind === 'door'
        ? [`${first} is inside ${b.name}`, touchCopy('Press F at the door to go in.')]
        : where.kind === 'other'
          ? [`Find ${m.personName} at ${b.name}`, 'Take the exit. Then follow the gold arrow.']
          : [`Go to ${m.personName} · ${where.m} m`, `Follow the gold arrow to ${m.place.label}.`]
  return (
    <div className={`story-guide ${m.kind}`}>
      <span className="sg-kind">{m.kind === 'character' ? 'Story meeting' : 'Side story'}</span>
      <b>{head}</b>
      <span className="sg-todo">{todo}</span>
      {where.kind === 'inside' && (
        <button className="btn small" onClick={() => void openStory(m.id)}>
          Meet {first}
        </button>
      )}
      <button className="sg-x" onClick={() => setUi({ guide: null })} aria-label="Stop tracking">
        ×
      </button>
    </div>
  )
}

/** A calm title as you walk into a new park, landmark or neighbourhood. */
function AreaTitle() {
  const t = useAreaTitle()
  if (!t) return null
  return (
    <div key={t.id} className="area-title" aria-live="polite">
      <b>{t.name}</b>
      <span>{t.sub}</span>
    </div>
  )
}

/** A new objective takes the screen for a moment, then settles into the banner. */
function useObjectiveTakeover(hud: HudState | null): void {
  const last = useRef<number | null>(null)
  const lastTitle = useRef('')
  const o = hud?.objective
  useEffect(() => {
    if (!o) return
    const was = last.current
    const wasTitle = lastTitle.current
    last.current = o.index
    lastTitle.current = o.title
    if (was === null || o.index <= was || introOn(getUi())) return
    // The money game counts its own goals: the one just finished gets its card.
    const money = o.target?.app === 'tycoon'
    if (money) {
      if (wasTitle && announce(wasTitle)) pushMoment({ kind: 'reward', title: `Done: ${wasTitle}`, lines: [] })
    } else
      // Every goal finished on the way gets its own card, even two at once (6 to 8 says what 7 was).
      for (let i = was; i < o.index; i++) {
        const step = STORY[i]
        if (step && announce(step.title)) pushMoment({ kind: 'reward', title: `Done: ${step.title}`, lines: rewardLine(step.reward) ? [rewardLine(step.reward)] : [] })
      }
    // A set piece standing in for the story's step says which (its chain and step), not "7/19".
    const piece = !money && STORY[o.index]?.title !== o.title
    pushMoment({ kind: 'objective', index: o.index, total: o.total, title: o.title, how: o.how, reward: rewardLine(o.reward), kicker: piece && o.text ? o.text : undefined })
  }, [o?.index])
}

/** The ride button says what you're on: a bus, a train, a bike, a scooter, a robotaxi or your car. */
const RIDE_LABEL: Record<string, string> = { muni: 'Get off the bus', lrv: 'Get off the train', cable_car: 'Hop off', lyft: 'Park the bike', ebike: 'Park the bike', lime: 'Park the scooter', waymo: 'Get out', zoox: 'Get out', cybercab: 'Get out' }
const rideLabel = (ride: string) => RIDE_LABEL[ride] ?? 'Park the car'

/** The first-customer step: until it's done, only what's in the way of the objective gets a chip. */
const FIRST_CUSTOMER = STORY.findIndex((s) => /first customer/i.test(s.title))

/**
 * Whether an alert earns a chip yet. Nothing that repeats the objective (no home while it's "find a
 * place to live"), and furnishing waits until the first customer.
 */
function relevant(a: Alert, hud: HudState): boolean {
  const o = hud.objective
  if (a.id === 'home' && o.target?.tag === 'lease_home') return false
  const early = o.index <= FIRST_CUSTOMER
  return !(early && a.id === 'furnish')
}

export function Objective({ hud, compact }: { hud: HudState; compact?: boolean }) {
  useUi((s) => s.area)
  const mobile = useUi((s) => s.mobile)
  const [open, setOpen] = useState(false)
  // A new objective starts folded.
  useEffect(() => setOpen(false), [hud.objective.index])
  const me = useUi((s) => s.me)
  const co = useUi((s) => s.company)
  const o = hud.objective
  const t = o.target
  const app = appIdOf(t?.app ?? null)
  const flying = introOn(getUi())
  // A lease is found on Zillow, not by riding to some building.
  const place = !flying && !t?.tag?.startsWith('lease') ? targetBuilding(t) : undefined
  const reward = rewardLine(o.reward)
  const chapter = chapterForStep(o.index)
  // A set piece (a chain's scene, a partner meeting, Demo Day) stands in for the story's step: say which.
  const piece = t?.app !== 'tycoon' && STORY[o.index]?.title !== o.title
  const depth = useUi((s) => s.depth)
  const scene = piece && depth?.next && depth.next.title === o.title && !depth.next.opensAt ? depth.next : null
  const startHere = !!scene && standingAt(scene)
  // A set piece the client hasn't heard of yet (the server only pushes some changes): ask for it.
  const stale = piece && depth?.next?.title !== o.title
  useEffect(() => {
    if (stale) void refreshDepth()
  }, [stale, o.title])
  // The place whose card moves the objective: ride there, or open its card if you're in it.
  const mapHere = game?.map?.id ?? ''
  const own = t?.map && (t.map === me?.home ? 'home' : t.map === co?.office ? 'office' : null)
  const here = !!place && (placeKey(mapHere) === `b:${place.id}` || (!!t?.map && mapHere === t.map))
  // Standing at its door counts as there: no fare to pay for the last few steps.
  const at = game?.map?.outdoor ? hereTile() : null
  const atDoor = !here && !!place?.door && !!at && Math.hypot(at.x - place.door.x, at.y - place.door.y) < 8
  const go = () => (own ? void waymo({ to: own }) : goTarget({ ...t, app: undefined }))
  const work = t?.app !== 'tycoon' && /build|ship/i.test(o.title)
  return (
    <div className={`objective${compact ? ' compact' : ''}${mobile ? ` slim${open ? ' open' : ''}` : ''}`} data-tut="objective">
      {!compact && (place || app) && <Thumb spec={place ? thumbs.building(place) : iconThumb(app!)} w={40} h={40} className="obj-pic" />}
      <button className="obj-main" disabled={flying} onClick={() => (mobile ? setOpen(!open) : t?.app === 'tycoon' ? openTycoon(true) : setUi({ panel: { kind: 'goals' } }))} title={flying ? undefined : `${o.how} (all objectives)`} aria-expanded={mobile ? open : undefined}>
        <span className="obj-step">
          {piece && o.text ? o.text : `Objective ${o.index + 1}/${o.total} · Ch. ${chapter.number}`}
          {reward && <span className="obj-reward"> · {reward}</span>}
        </span>
        <span className="obj-title">{o.title}</span>
        <span className="obj-how">{o.progress ? o.progress.label : touchCopy(work && !compact ? `${o.how} Work at home, a café or coworking (F).` : o.how)}</span>
        {o.progress && o.progress.need > 0 && (
          <span className="obj-progress">
            <i style={{ width: `${Math.round(Math.min(1, o.progress.have / o.progress.need) * 100)}%` }} />
          </span>
        )}
        {mobile && <span className="obj-chev" aria-hidden="true">{open ? '▴' : '▾'}</span>}
      </button>
      {!compact && !flying && (
        <div className="obj-side">
          {startHere && (
            <button className="btn small go" onClick={() => void openScene(scene!.id, scene!.meeting)}>
              Start
            </button>
          )}
          {app && (
            <button className="btn small go" onClick={() => openApp(app)}>
              <img className="pix" src={logoDataUrl(app, 1)} alt="" width={18} height={18} />
              {APP_NAMES[app]}
            </button>
          )}
          {here && cardHere() && !startHere && (
            <button className="btn small ghost go" onClick={() => openPlaceCard()}>
              Do it here
            </button>
          )}
          {atDoor && !startHere && <span className="obj-here">You’re here · walk in</span>}
          {!here && !atDoor && !startHere && place?.door && (
            <button className="btn small ghost go" onClick={go} title={`Waymo to ${place.name}`}>
              {own === 'home' ? 'Home' : own === 'office' ? 'Office' : 'Go'} · {money(quoteTo(place.door.x, place.door.y).fare)}
            </button>
          )}
          {/* The way there first; the list of goals after it. */}
          {mobile && (
            <button className="btn small ghost go" onClick={() => setUi({ panel: { kind: 'goals' } })}>
              All goals
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** "Permitly · GovTech · $40K · +$12/s · 3 people", then where you are and the clock. */
function CompanyLine({ hud }: { hud: HudState }) {
  const co = useUi((s) => s.company)
  const clock = useUi((s) => s.clock)
  const area = useUi((s) => s.area)
  const c = hud.company
  const cash = useCash()
  const rate = useRevenue()
  return (
    <div className="hud-co" data-tut="company">
      {c ? (
        <button className="co-line" onClick={() => openApp('mercury')} title="Open Mercury">
          <b className="co-name">{c.name}</b>
          {co && <span className="tag">{archetypeOf(co.archetype).name}</span>}
          <RollingMoney value={cash} className={cash < 0 ? 'bad' : 'gold'} />
          {rate !== null && (
            <span className="co-rate" title="Revenue a second">
              +{money(rate)}/s
            </span>
          )}
          <span title="Team">
            <img className="pix" src={icon('team', 2)} alt="" /> {c.team}
          </span>
        </button>
      ) : (
        <span className="co-line muted">No company yet</span>
      )}
      <Where area={area} />
      <span className="hud-sub">{clock}</span>
    </div>
  )
}

/** Where you are, big: the street, park or landmark in white, the neighbourhood after it in gold. */
function Where({ area }: { area: string }) {
  if (!area) return null
  const cut = area.indexOf(' · ')
  return (
    <span className="hud-where">
      <img className="pix" src={icon('pin', 2)} alt="" />
      <b>{cut < 0 ? area : area.slice(0, cut)}</b>
      {cut >= 0 && <span className="hood">{area.slice(cut + 3)}</span>}
    </span>
  )
}

/** An event on now within a short walk: the chip appears (and events introduce themselves) only then. */
function EventNearby() {
  const clock = useUi((s) => s.clock)
  useUi((s) => s.area)
  const here = game?.map?.outdoor ? hereTile() : null
  const t = worldTime(net.now())
  const ev = useMemo(() => {
    if (!here) return null
    for (const e of eventsOn(buildCity(), t.day)) {
      if (t.hour < e.start || t.hour >= e.end) continue
      const b = e.building ? buildingById(e.building) : undefined
      const at = b?.door ?? e.at
      if (at && Math.hypot(at.x - here.x, at.y - here.y) < 30) return { e, at }
    }
    return null
  }, [clock, Math.round((here?.x ?? 0) / 6), Math.round((here?.y ?? 0) / 6)])
  useEffect(() => {
    if (ev) introduce('events')
  }, [!!ev])
  if (!ev) return null
  return (
    <div className="hud-chip-wrap">
      <button className="hud-chip event-chip" onClick={() => openApp(ev.e.app)} title={ev.e.blurb}>
        <img className="pix" src={icon('team', 2)} alt="" />
        Now: {ev.e.name} · {ev.e.where}
      </button>
    </div>
  )
}

/** play: how many of the city's hidden finds you've found (after the first). */
function Discovered() {
  const v = usePlay((s) => s.view)
  if (!v?.found.length) return null
  return (
    <div className="hud-chip-wrap">
      <span className="hud-chip" title="Hidden finds around the city: look for a sparkle">
        <img className="pix" src={icon('loot', 2)} alt="" />
        Discovered {v.found.length}/{v.total}
      </span>
    </div>
  )
}

function Challenges({ hud }: { hud: HudState }) {
  const [open, setOpen] = useState(false)
  const n = hud.challenges.length
  if (!n) return null
  return (
    <div className={`hud-chip-wrap${open ? ' open' : ''}`}>
      <button className="hud-chip" onClick={() => setOpen(!open)}>
        <img className="pix" src={icon('star', 2)} alt="" />
        {n} challenge{n === 1 ? '' : 's'}
        <span className="caret">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="drop">
          {hud.challenges.map((c) => {
            const pct = Math.min(100, (c.progress / Math.max(1, c.need)) * 100)
            return (
              <button key={c.id} className="challenge" title={c.how} onClick={() => setUi({ panel: { kind: 'goals' } })}>
                <Thumb spec={challengeThumb(c)} w={28} h={28} />
                <span className="col tight grow">
                  <span className="ch-title">{c.title}</span>
                  <span className="ch-bar wide">
                    <i style={{ width: `${pct}%` }} />
                  </span>
                </span>
                <span className="ch-n">{c.need > 1000 ? `${money(c.progress)}/${money(c.need)}` : `${Math.min(c.progress, c.need)}/${c.need}`}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

const FIX_SKIP: Record<string, [string, Record<string, unknown>]> = {
  hospital: ['Fast-forward', { activity: 'hospital' }],
}

function fixLabel(a: Alert): string | null {
  const f = a.fix
  if (!f) return null
  if (f.action === 'skip' && FIX_SKIP[a.id]) return FIX_SKIP[a.id]![0]
  if (f.app === 'furnish') return 'Furnish'
  const app = appIdOf(f.app ?? null)
  if (app) return APP_NAMES[app]
  // Say what the fix is, not how you get there.
  if (f.target) return f.target.kind === 'vc_firm' ? 'Pitch VCs' : 'Go there'
  return null
}

function fix(a: Alert): void {
  const f = a.fix
  if (!f) return
  if (f.action === 'skip' && FIX_SKIP[a.id]) {
    void skipConfirmed('skip', FIX_SKIP[a.id]![1])
    return
  }
  if (f.app === 'furnish') return setUi({ panel: { kind: 'furnish' } })
  if (f.app && appIdOf(f.app)) return openApp(f.app)
  goTarget(f.target)
}

/** Small chips: what's wrong, and the one tap that fixes it. */
function Alerts({ alerts }: { alerts: Alert[] }) {
  if (!alerts.length) return null
  return (
    <div className="alerts">
      {alerts.slice(0, 4).map((a) => {
        const [what] = a.text.split(' — ')
        const label = fixLabel(a)
        const app = appIdOf(a.fix?.app ?? null)
        return (
          <button key={a.id} className={`alert-chip ${a.level}`} onClick={() => fix(a)} title={a.text} disabled={!label}>
            {app && !(a.fix?.action === 'skip' && FIX_SKIP[a.id]) ? <img className="pix" src={logoDataUrl(app, 1)} alt="" width={18} height={18} /> : <img className="pix" src={icon(a.level === 'info' ? 'clock' : 'alert', 2)} alt="" />}
            <span>{what}</span>
            {label && <b>{label}</b>}
          </button>
        )
      })}
    </div>
  )
}

const MINI = { w: 184, h: 136 }
const MINI_K = 2
const clampMini = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const regionPics = new Map<string, { pic: CanvasImageSource & { width: number; height: number }; s: number }>()
/** The whole region at the smallest scale that covers the minimap, painted once. */
const regionPicture = (id: string) => {
  const r = regionFor(id)
  if (!r) return null
  const key = `${id}:${MINI.w}x${MINI.h}`
  let rec = regionPics.get(key)
  if (!rec) {
    const s = Math.min(r.w / MINI.w, r.h / MINI.h)
    const pic = pixToCanvas(overview(r, { ppt: 1 / s, style: 'map' })) as CanvasImageSource & { width: number; height: number }
    rec = { pic, s }
    regionPics.set(key, rec)
  }
  return rec
}

/** North-up, around you: the objective, home, office, stations and other players. Click for Maps. */
function Minimap({ hud }: { hud: HudState }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [hood, setHood] = useState('')
  const me = useUi((s) => s.me)
  const co = useUi((s) => s.company)
  const missions = hud.missions ?? []
  const missionKey = missions.filter((m) => m.available).map((m) => m.id).join(',')
  const unitB = (id: string | null | undefined) => (id ? buildingById(id.split(':')[1]!) : undefined)
  const home = unitB(me?.home)
  const office = unitB(co?.office)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')!
    // Drawn at twice the size it shows, so the pins stay crisp.
    const K = MINI_K
    const W = MINI.w * K
    const H = MINI.h * K
    const draw = () => {
      const g = game
      const spot = whereSpot()
      if (!spot) return
      const region = regionFor(spot.map) ? spot.map : 'sf'
      const reg = regionFor(region)!
      const rec = regionPicture(region)
      if (!rec) return
      const { pic, s } = rec
      const where = { x: spot.x, y: spot.y }
      // At DAL (off the map) the minimap shows the city's western edge at Love Field, and an arrow to it.
      const away = region === 'sf' && offMap(where)
      const here = away ? { x: clampMini(where.x, 0, reg.w), y: clampMini(where.y, 0, reg.h) } : where
      // Cover the whole minimap with the map: centre on you, but never leave a gap at the region's edge.
      const halfW = (MINI.w * s) / 2
      const halfH = (MINI.h * s) / 2
      const cx = clampMini(here.x, halfW, reg.w - halfW)
      const cy = clampMini(here.y, halfH, reg.h - halfH)
      const ox = cx - halfW
      const oy = cy - halfH
      const px = (x: number) => ((x - ox) / s) * K
      const py = (y: number) => ((y - oy) / s) * K
      ctx.imageSmoothingEnabled = false
      ctx.fillStyle = '#122522'
      ctx.fillRect(0, 0, W, H)
      ctx.drawImage(pic, px(0), py(0), pic.width * K, pic.height * K)
      const dot = (x: number, y: number, color: string, r = 2) => {
        const X = px(x)
        const Y = py(y)
        if (X < 0 || Y < 0 || X > W || Y > H) return
        ctx.fillStyle = '#122522'
        ctx.fillRect(X - (r + 1) * K, Y - (r + 1) * K, (r * 2 + 2) * K, (r * 2 + 2) * K)
        ctx.fillStyle = color
        ctx.fillRect(X - r * K, Y - r * K, r * 2 * K, r * 2 * K)
      }
      for (const s of regionFor(region)!.stations) if (s.line === 'bart' || s.line === 'muni' || s.line === 'caltrain') dot(s.x, s.y, '#3e9fdf', 1.5)
      if (g?.map?.outdoor) for (const p of net.peerTable.values()) dot(p[1] / 32, p[2] / 32, '#a8e6ff', 1.5)
      const goal = targetBuilding(getUi().hud?.objective.target)
      const pins: [PinKind, { door: { x: number; y: number } | null; map?: string } | undefined, string | undefined][] = [
        ['goal', goal, undefined],
        ['office', office, 'Office'],
        ['home', home, 'Home'],
        ['market', MARKET_PIN, 'Market'],
      ]
      for (const [kind, b, label] of pins) if (b?.door && (b.map ?? 'sf') === region) drawPinInView(ctx, kind, px(b.door.x + 0.5), py(b.door.y + 0.5), W, H, K, label)
      // Story meeting pins: gold for a character, pink for a side story.
      for (const m of missions) {
        if (!m.available) continue
        const b = buildingById(m.place.building)
        if (b?.door && (b.map ?? 'sf') === region) drawPinInView(ctx, m.kind === 'side' ? 'side' : 'story', px(b.door.x + 0.5), py(b.door.y + 0.5), W, H, K)
      }
      if (away) {
        // An arrow at the map's edge where DAL sits, pointing to it.
        const ex = clampMini(px(where.x), 26 * K, W - 26 * K)
        const ey = clampMini(py(where.y), 22 * K, H - 34 * K)
        const ang = Math.atan2(where.y - cy, where.x - cx)
        ctx.save()
        ctx.translate(ex, ey)
        ctx.scale(K, K)
        ctx.rotate(ang)
        ctx.beginPath()
        ctx.moveTo(8, 0)
        ctx.lineTo(-5, -6)
        ctx.lineTo(-5, 6)
        ctx.closePath()
        ctx.fillStyle = '#ff4a5a'
        ctx.strokeStyle = '#122522'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.fill()
        ctx.restore()
        ctx.font = `800 ${11 * K}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.lineWidth = 3 * K
        ctx.strokeStyle = '#ffffff'
        ctx.strokeText('DAL', ex, ey - 11 * K)
        ctx.fillStyle = '#122522'
        ctx.fillText('DAL', ex, ey - 11 * K)
        setHood('DAL · Love Field')
        return
      }
      // You: an arrow the way you face, at your place on the map.
      const dir = g?.me?.dir ?? 0
      const ang = [Math.PI / 2, Math.PI, 0, -Math.PI / 2][dir]!
      ctx.save()
      ctx.translate(px(here.x), py(here.y))
      ctx.scale(K, K)
      ctx.rotate(ang)
      ctx.beginPath()
      ctx.moveTo(7, 0)
      ctx.lineTo(-5, -5)
      ctx.lineTo(-2, 0)
      ctx.lineTo(-5, 5)
      ctx.closePath()
      ctx.fillStyle = '#ff4a5a'
      ctx.strokeStyle = '#122522'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.fill()
      ctx.restore()
      const district = region === 'sf' ? districtAt(here.x, here.y) : PENINSULA_DISTRICTS.find((d) => here.x >= d.rect[0] && here.x < d.rect[2] && here.y >= d.rect[1] && here.y < d.rect[3])
      setHood(district?.name ?? (region === 'peninsula' ? 'The Peninsula' : g?.map?.outdoor ? '' : (g?.map?.area ?? '')))
    }
    draw()
    const t = setInterval(draw, 400)
    return () => clearInterval(t)
  }, [me?.home, co?.office, hud.objective.index, missionKey])
  const tip = ['Open Maps (M)', home && `Home: ${home.name || home.address || home.district}`, office && `Office: ${office.name || office.address || office.district}`].filter(Boolean).join(' · ')
  return (
    <button className="minimap" onClick={() => openApp('maps')} title={tip}>
      <canvas ref={ref} width={MINI.w * MINI_K} height={MINI.h * MINI_K} style={{ width: MINI.w, height: MINI.h }} />
      <span className="mini-n">N</span>
      {hood && <span className="mini-hood">{hood}</span>}
    </button>
  )
}

/** The live boosts, health while you're hurt, and the company's cash over the hotbar. */
export function Vitals() {
  const hud = useUi((s) => s.hud)
  if (!hud) return null
  const n = hud.needs
  const co = hud.company
  return (
    <div className="vitals" data-tut="vitals">
      <div className="vitals-side">
        {n.health < 100 && <Meter v={n.health} />}
        <Boosts />
      </div>
      <div className="vitals-side">
        {(co?.debt ?? 0) > 0 && (
          <button className="chip-stat debt" title="Medical debt: pay it in Mercury" onClick={() => openApp('mercury')}>
            <img className="pix" src={icon('debt', 2)} alt="" />
            <b>-{money(co!.debt)}</b>
          </button>
        )}
        {n.watch > 0 && (
          <span className="chip-stat watch hot" title={`Watchlist ${n.watch}/5: how closely the city is watching you`}>
            <img className="pix" src={icon('watch', 2)} alt="" />
            <span className="pips">
              {[0, 1, 2, 3, 4].map((i) => (
                <i key={i} className={i < n.watch ? 'on' : ''} />
              ))}
            </span>
          </span>
        )}
      </div>
    </div>
  )
}

/** A phone's vitals: the live boosts, health as a ring while you're hurt, and the watchlist when it's up. */
function VitalRings() {
  const hud = useUi((s) => s.hud)
  if (!hud) return null
  const n = hud.needs
  const v = Math.max(0, Math.min(100, n.health))
  return (
    <div className="rings" data-tut="vitals">
      {v < 100 && (
        <span className={`ring health${healthLevel(v)}`} aria-label={`health ${Math.round(v)}`}>
          <svg viewBox="0 0 36 36" aria-hidden="true">
            <circle cx="18" cy="18" r="15" className="ring-bg" />
            <circle cx="18" cy="18" r="15" className="ring-v" pathLength="100" strokeDasharray={`${v} 100`} transform="rotate(-90 18 18)" />
          </svg>
          <img className="pix" src={icon('health', 2)} alt="" />
        </span>
      )}
      <Boosts />
      {n.watch > 0 && (
        <span className="ring watch hot" aria-label={`Watchlist ${n.watch} of 5`}>
          <img className="pix" src={icon('watch', 2)} alt="" />
          <b>{n.watch}</b>
        </span>
      )}
    </div>
  )
}

/** A phone's company line, folded: name and cash; tap for the rest (and the alerts, counted). */
function CompanyChip({ hud, alerts, onOpen }: { hud: HudState; alerts: number; onOpen: () => void }) {
  const cash = useCash()
  const c = hud.company
  return (
    <button className="co-chip" onClick={onOpen} aria-label="Company, challenges and alerts">
      <b className="co-name">{c?.name ?? 'No company yet'}</b>
      {c && <RollingMoney value={cash} className={cash < 0 ? 'bad' : 'gold'} />}
      {alerts > 0 && <span className="co-count">{alerts}</span>}
      <span className="obj-chev" aria-hidden="true">
        ▾
      </span>
    </button>
  )
}

/** Health after an injury: low under 35, critical under 15 (at 0 an ambulance comes). */
const healthLevel = (v: number) => (v < 15 ? ' crit' : v < 35 ? ' low' : '')

function Meter({ v }: { v: number }) {
  return (
    <div className={`meter health${healthLevel(v)}`} title="Health: you were hurt. It comes back on its own; at 0 an ambulance takes you to hospital.">
      <img className="pix" src={icon('health', 2)} alt="" />
      <span className="segs">
        {Array.from({ length: 10 }, (_, i) => {
          const fill = Math.max(0, Math.min(1, (v - i * 10) / 10))
          return <i key={i} style={{ ['--f' as string]: fill }} />
        })}
      </span>
      <b className="num">{Math.round(v)}</b>
    </div>
  )
}

const BOOST_ICON: Record<string, Parameters<typeof icon>[0]> = { food: 'food', coffee: 'coffee', rest: 'energy', workout: 'bolt', fun: 'ticket', home: 'house' }

/** "2:14" */
const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

/** The live productivity boosts, each a chip with what it adds and the time it has left. */
function Boosts() {
  const me = useUi((s) => s.me)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  if (!me) return null
  const now = net.now()
  const list: Boost[] = liveBoosts(me, now)
  if (!list.length) return null
  return (
    <span className="boosts">
      {list.map((b) => (
        <span key={b.id} className={`boost ${b.id}`} title={`${b.label}: revenue and your team’s work +${Math.round((b.mult - 1) * 100)}%`}>
          <img className="pix" src={icon(BOOST_ICON[b.id] ?? 'star', 2)} alt="" />
          <b>
            {b.label} +{Math.round((b.mult - 1) * 100)}%
          </b>
          {b.id !== 'home' && <span className="boost-t">{mmss(b.until - now)}</span>}
        </span>
      ))}
    </span>
  )
}

/** drive: DPD on your tail: how close they are to catching you, and how long until you've lost them. */
function Chase() {
  const c = useUi((s) => s.chase)
  if (!c?.level) return null
  const lost = Math.min(1, c.hiddenMs / Math.max(1, c.escapeMs))
  const left = Math.max(0, Math.ceil((c.escapeMs - c.hiddenMs) / 1000))
  return (
    <div className={`chase${c.seen ? ' seen' : ''}`} title="Stay out of sight to lose them">
      <img className="pix" src={icon('watch', 2)} alt="" />
      <b>{c.level === 'drones' ? 'DPD + drones' : c.level === 'chase' ? 'DPD chase' : 'DPD patrol'}</b>
      <span className="muted">{c.seen ? 'They see you' : `Hidden · ${left}s`}</span>
      <span className="ch-bar">
        <i style={{ width: `${Math.round(lost * 100)}%` }} />
      </span>
      {c.caught > 0.05 && (
        <span className="ch-bar bad" title="Getting caught">
          <i style={{ width: `${Math.round(c.caught * 100)}%` }} />
        </span>
      )}
    </div>
  )
}

/** drive: the car you're driving: its health (repair it in the Tesla app) and speed. */
function CarChip() {
  const car = useUi((s) => s.car)
  if (!car) return null
  return (
    <div className="car-chip" title={car.health <= 0 ? 'Wrecked: get out (F)' : 'Car health'}>
      <img className="pix" src={icon('car', 2)} alt="" />
      <b>{car.name}</b>
      <span className={`ch-bar${car.health < 35 ? ' bad' : ''}`}>
        <i style={{ width: `${Math.max(0, Math.round(car.health))}%` }} />
      </span>
      <span className="muted">{car.mph} mph</span>
    </div>
  )
}

/** What F does here, the work bar and the ride button. */
export function Prompt() {
  const decor = useUi((s) => !!s.decor)
  const prompt = useUi((s) => s.prompt)
  const work = useUi((s) => s.work)
  const ride = useUi((s) => s.ride)
  const touch = useUi((s) => s.touch)
  useUi((s) => s.area)
  const card = !prompt && !work ? cardHere() : null
  const tr = useUi((s) => s.transitRide)
  // Place mode has its own bar here.
  if (decor) return null
  return (
    <div className="prompt-stack">
      <Chase />
      <CarChip />
      {tr ? (
        // drive: on a bus, train, cable car or ferry: skip straight to your stop (no extra cost). It is F's
        // action too, so it stands in for the prompt.
        <button className="prompt" onClick={() => game?.skipRide()}>
          {!touch && <kbd>F</kbd>}
          Skip to {tr.to}
        </button>
      ) : prompt && (
        <button className="prompt" onClick={() => pressAction()}>
          {!touch && <kbd>{/^Enter\b/.test(prompt) ? 'E' : 'F'}</kbd>}
          {touchCopy(prompt)}
        </button>
      )}
      {card && (
        <button className="prompt" onClick={() => openPlaceCard()}>
          {!touch && <kbd>F</kbd>}
          Things to do · {card.title}
        </button>
      )}
      {work && (
        <div className="prompt work">
          <span>Building v{work.version + 1}</span>
          <span className="ch-bar wide">
            <i style={{ width: `${Math.round((work.progress / Math.max(0.01, work.needed)) * 100)}%` }} />
          </span>
          <span className="muted">Move to stop</span>
        </div>
      )}
      {ride && ride !== 'waymore' && (
        <button className="btn ghost small" onClick={() => game?.endRide()}>
          {rideLabel(ride)}
        </button>
      )}
    </div>
  )
}
