import { useState } from 'react'
import type { Thesis } from '../../shared/model'
import { buildCity } from '../../worlds/sf/city'
import { allStations, buildingById } from '../../worlds/sf/regions'
import { itemDef, itemEffects } from '../../worlds/sf/items'
import { actOfChapter, chapterForStep, STORY, STORY_ACTS, STORY_CAST, STORY_CHAPTERS, STORY_SIDES } from '../../worlds/sf/story'
import { STORY_EVENTS } from '../../shared/storylines'
import { unitDirectory } from '../../worlds/sf/units'
import { money, report } from '../game'
import { net } from '../net'
import { askConfirm, setUi, useUi } from '../store'
import { act, moveOutLines, openApp, waymo } from './act'
import { Composer, useDrafts } from './apps/kit'
import { game } from './GameView'
import { cashOf, rewardLine } from './Hud'
import { Furnish } from './Furnish'
import { PlaceCard } from './PlaceCard'
import { ScenePanel } from './Scene'
import { StoryPanel } from './StoryScene'
import { SellList } from './Market'
import { MARKET } from '../../shared/market'
import { Thumb, thumbs } from './thumbs'
import { challengeThumb } from './Hud'
import { CityMap, fitView, type MapPin, type MapView, startView } from './CityMap'
import { nearestBy } from './act'
import { placeMatches } from '../../worlds/sf/archetypes'
import { worldTime } from '../../shared/clock'
import { BART_LINES, nextBart } from '../../worlds/sf/transit'
import type { LineOption } from '../transit'

function Modal({ title, children, wide, onClose }: { title: string; children: React.ReactNode; wide?: boolean; onClose?: () => void }) {
  const close = onClose ?? (() => setUi({ panel: null }))
  return (
    <div className="modal-wrap" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`box modal${wide ? ' wide' : ''}`} onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="x" onClick={close}>
            ×
          </button>
        </div>
        <div className="col scroll" style={{ minHeight: 0 }}>
          {children}
        </div>
      </div>
    </div>
  )
}

export function Panels() {
  const panel = useUi((s) => s.panel)
  if (!panel) return null
  switch (panel.kind) {
    case 'goals':
      return <Goals />
    case 'scene':
      return <ScenePanel />
    case 'story':
      return <StoryPanel />
    case 'place':
      return <PlaceCard map={panel.map} />
    case 'furnish':
      return <Furnish shop={panel.shop} />
    case 'sit':
      return (
        <Modal title={panel.title}>
          <div className="list">
            {panel.options.map((o) => (
              <button key={o.action} className={`btn${o.action === 'stand' ? ' ghost' : ''}`} onClick={() => game?.sitAction(o.action)}>
                {o.label}
              </button>
            ))}
          </div>
        </Modal>
      )
    case 'shop':
      return <Shop title={panel.title} items={panel.items} dishes={panel.dishes} />
    case 'market':
      return (
        <Modal title={MARKET.name} wide>
          <span className="small muted">Stolen goods at a fence’s price, your own things at half what they cost. Drive a stolen car up for the chop shop.</span>
          <SellList via="market" />
        </Modal>
      )
    case 'plan':
      return <PlanCompany />
    case 'thesis':
      return <ThesisCard />
    case 'meeting':
      return <Meeting />
    case 'transit':
      return <Transit line={panel.line} from={panel.from} />
    case 'line':
      return <LinePanel options={panel.options} />
    case 'elevator':
      return <Elevator building={panel.building} floors={panel.floors} current={panel.current} />
    case 'rideshare':
      return <Rideshare />
    case 'unit':
      return <Unit unit={panel.unit} />
    default:
      return null
  }
}

function Shop({ title, items, dishes = [] }: { title: string; items: string[]; dishes?: [string, string][] }) {
  const hud = useUi((s) => s.hud)
  const [busy, setBusy] = useState(false)
  const buy = async (id: string, dish?: string) => {
    setBusy(true)
    report(await net.act('buy', { item: id, dish }))
    setBusy(false)
  }
  // This place's dishes (by its names), then everything else it sells.
  const rows: [string, string | undefined][] = [...dishes.map(([id, name]): [string, string] => [id, name]), ...items.map((id): [string, undefined] => [id, undefined])]
  return (
    <Modal title={title}>
      <div className="small muted">{hud?.company ? `${hud.company.name} has ${money(cashOf(hud))}.` : ''}</div>
      <div className="list">
        {rows.map(([id, dish]) => {
          const d = itemDef(id)
          if (!d) return null
          return (
            <div key={`${id}|${dish ?? ''}`} className="item">
              <Thumb spec={thumbs.item(id)} w={40} h={40} />
              <div className="name">
                <div>{dish ?? d.name}</div>
                {d.note && <div className="small muted">{d.note}</div>}
                {itemEffects(d) && <div className="small muted">{itemEffects(d)}</div>}
              </div>
              <span className="price">{money(d.price)}</span>
              <button className="btn" disabled={busy} onClick={() => buy(id, dish)}>
                Buy
              </button>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}

function PlanCompany() {
  const [name, setName] = useState('')
  const [oneLiner, setOneLiner] = useState('')
  const [idea, setIdea] = useState('')
  const [busy, setBusy] = useState(false)
  const [join, setJoin] = useState('')
  const go = async () => {
    setBusy(true)
    const r = await net.act('company_create', { name, oneLiner, idea })
    setBusy(false)
    if (!r.ok) return report(r)
    setUi({ panel: { kind: 'thesis' } })
  }
  return (
    <Modal title="Plan your company" wide>
      <p className="small muted">Write it like you’d explain it to a sharp friend. The judge reads it and decides what kind of company it is, who buys it, how hard it is and how long the first version takes. Consumer apps need marketing; enterprise needs selling door to door; weird markets (fishing, law, logistics) are welcome.</p>
      <input className="field" placeholder="Company name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      <input className="field" placeholder="One-liner: “Stripe for dog walkers”" maxLength={140} value={oneLiner} onChange={(e) => setOneLiner(e.target.value)} />
      <textarea className="field" placeholder="The plan: who has the problem, what you build, how you make money, why now." maxLength={2000} value={idea} onChange={(e) => setIdea(e.target.value)} rows={6} />
      <div className="row">
        <button className="btn" disabled={busy || name.length < 2 || oneLiner.length < 8 || idea.length < 20} onClick={go}>
          {busy ? 'The judge is reading…' : 'Found it'}
        </button>
        <span className="small muted">One company per character.</span>
      </div>
      <hr style={{ border: 0, borderTop: '2px solid var(--line)', width: '100%' }} />
      <div className="small muted">Or join a friend’s company as a cofounder with their invite code:</div>
      <div className="row">
        <input className="field" placeholder="INVITE" maxLength={8} value={join} onChange={(e) => setJoin(e.target.value.toUpperCase())} style={{ width: 140 }} />
        <button
          className="btn ghost"
          disabled={join.length < 6}
          onClick={async () => {
            const r = await net.act('company_join', { code: join })
            report(r)
            if (r.ok) setUi({ panel: null })
          }}
        >
          Join as cofounder
        </button>
      </div>
    </Modal>
  )
}

export function ThesisView({ t }: { t: Thesis }) {
  return (
    <div className="col small">
      <div className="kpis">
        <div className="kpi">
          <b>{t.score}/100</b>
          <span>Idea score</span>
        </div>
        <div className="kpi">
          <b>{t.difficulty}/10</b>
          <span>Difficulty</span>
        </div>
        <div className="kpi">
          <b>{t.buildDays} days</b>
          <span>To a first version</span>
        </div>
        <div className="kpi">
          <b>{money(t.price)}/mo</b>
          <span>Price per {t.customer === 'consumer' || t.customer === 'developer' ? 'user' : 'customer'}</span>
        </div>
      </div>
      <div>
        <span className="tag">{t.category}</span> <span className="tag">sells to {t.customer}</span> <span className="tag">{t.motion}-led</span>
      </div>
      <div>
        <b>Who to find:</b> {t.idealCustomer}
      </div>
      <div>
        <b>Opening line:</b> “{t.pitchHook}”
      </div>
      <div className="muted">“{t.critique}”</div>
      <div>
        <b>Strengths:</b> {t.strengths.join(' · ')}
      </div>
      <div>
        <b>Risks:</b> {t.risks.join(' · ')}
      </div>
      <div>
        <b>Skills that matter:</b> {t.skills.join(', ')}
      </div>
    </div>
  )
}

function ThesisCard() {
  const co = useUi((s) => s.company)
  if (!co) return null
  return (
    <Modal title={`${co.name} is born`} wide>
      <div className="muted">{co.oneLiner}</div>
      <ThesisView t={co.thesis} />
      <p className="small">Next: make it official (incorporate), then build the first version. Invite friends as cofounders with code <b style={{ color: 'var(--gold)' }}>{co.inviteCode}</b>.</p>
      <button className="btn" onClick={() => setUi({ panel: null })}>
        Get to work
      </button>
    </Modal>
  )
}

function Meeting() {
  const [focus, setFocus] = useState('product')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ headline: string; summary: string; reactions: string[]; score: number } | null>(null)
  const plans = useDrafts('plan', { focus })
  const hold = async (text: string) => {
    setBusy(true)
    const r = await net.act('plan', { focus, text })
    setBusy(false)
    if (!r.ok) {
      report(r)
      return false
    }
    setResult(r.data as typeof result)
  }
  return (
    <Modal title="Planning meeting" wide>
      <p className="small muted">Set the focus for the next few days and pick a plan, or write your own. A good plan, grounded in your real numbers, boosts the team’s output in that area.</p>
      <div className="chips">
        {['product', 'sales', 'marketing', 'fundraising', 'hiring'].map((f) => (
          <span key={f} className={`chip${focus === f ? ' on' : ''}`} onClick={() => setFocus(f)}>
            {f}
          </span>
        ))}
      </div>
      <Composer placeholder="Priorities, owners, what success looks like by Friday…" cta="Hold the meeting" rows={5} max={1500} min={15} busy={busy} options={plans} onSubmit={hold} />
      {result && (
        <div className="paper" style={{ padding: 10 }}>
          <b>
            {result.headline} ({result.score}/100)
          </b>
          <p className="small">{result.summary}</p>
          {result.reactions.map((r, i) => (
            <div key={i} className="small">
              “{r}”
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

const LINE_NAME = { bart: 'DART Rail', caltrain: 'DART Red Line', ferry: 'Ferry', muni: 'DART' } as const

/** drive: a transit line from where you stand: the route on the map, then pick a stop and ride (or skip ahead). */
function LinePanel({ options }: { options: LineOption[] }) {
  const [pick, setPick] = useState(0)
  const [view, setView] = useState<MapView | null>(null)
  const [busy, setBusy] = useState(false)
  const o = options[pick] ?? options[0]
  const d = o ? game?.transit.describe(o) : null
  if (!o || !d) return null
  const { b, run } = d
  const line = b.line
  const ahead = run.stops.slice(o.from + 1)
  const from = run.stops[o.from]!
  const path: [number, number][] = []
  for (let i = 0; i < run.pts.length; i += 2) if (i % 6 === 0 || i + 2 >= run.pts.length) path.push([run.pts[i]! / 32, run.pts[i + 1]! / 32])
  const pins: MapPin[] = run.stops.map((st, i) => ({ id: `s${i}`, x: st.x, y: st.y, kind: 'station', label: st.name, chip: i === o.from ? 'You' : undefined, tone: i === o.from ? 't-luxury' : undefined }))
  const fare = line.mode === 'cable' ? 8 : line.mode === 'ferry' ? (line.id === 'alcatraz' ? 45 : 12) : 3
  const minutes = (s: number) => Math.max(1, Math.round((s - from.s) / 32 / line.speed / 6))
  const ride = async (i: number) => {
    setBusy(true)
    await game?.transit.board(o, o.from + 1 + i)
    setBusy(false)
  }
  return (
    <Modal title={`${line.name} · to ${line.dest[o.dir]}`} wide>
      {options.length > 1 && (
        <div className="row wrap">
          {options.map((x, i) => {
            const xb = game?.transit.describe(x)?.b.line
            return (
              <button key={`${x.line}${x.dir}${x.run}`} className={`chip${i === pick ? ' on' : ''}`} onClick={() => (setPick(i), setView(null))}>
                {xb ? `${xb.name} → ${xb.dest[x.dir]}` : x.line}
              </button>
            )
          })}
        </div>
      )}
      <CityMap view={view ?? fitView(path.map(([x, y]) => ({ x, y })), 760, 230) ?? startView(1)} setView={setView} pins={pins} path={path} mine={false} hint={`From ${from.name}`} className="goal-map" />
      <div className="small muted">
        {line.mode === 'ferry' ? 'Board the ferry' : line.mode === 'cable' ? 'Hop on the cable car' : 'Tap your DART fare card'}: {money(fare)}. Pick your stop; you can skip the ride once you’re on, at no extra cost.
      </div>
      <div className="list">
        {ahead.map((st, i) => (
          <button key={`${st.idx}-${i}`} className="item pick" disabled={busy} onClick={() => void ride(i)}>
            <span className="line-dot" style={{ background: line.color }} />
            <div className="name">
              <b>{st.name}</b>
              <span className="muted">
                {i + 1} stop{i ? 's' : ''} · about {minutes(st.s)} min{line.offMap && i === ahead.length - 1 ? ' · and back' : ''}
              </span>
            </div>
          </button>
        ))}
        {!ahead.length && <span className="muted">This is the end of the line. Cross the street for the other direction.</span>}
      </div>
    </Modal>
  )
}

function Transit({ line, from }: { line: 'bart' | 'caltrain' | 'ferry' | 'muni'; from: string }) {
  const city = buildCity()
  const minute = Math.floor((worldTime(net.now()).hour * 60) % 1440)
  // drive: DART stops include stations several lines share (Butler Trail is DART Rail and DART).
  const stops = [...(line === 'bart' ? [{ id: 'sfo', name: 'Dallas Love Field (DAL)', x: 0, y: 0, region: 'sfo' }] : []), ...allStations().filter((s) => s.line === line || (line === 'muni' && s.lines?.includes('muni')))].filter((s) => s.id !== from)
  return (
    <Modal title={LINE_NAME[line]}>
      <div className="small muted">{line === 'bart' ? 'Tap your DART fare card. Fares go up with distance; DAL costs extra.' : 'Pick your stop.'}</div>
      {line === 'bart' && (
        // drive: the four lines through the city and when the next train comes.
        <div className="bart-lines">
          {BART_LINES.map((l, i) => (
            <span key={l.id} className="bart-line" style={{ background: l.color, color: l.ink }}>
              <b>{l.dest[0]}</b> <span>{nextBart(from, i, minute)} min</span>
            </span>
          ))}
        </div>
      )}
      <div className="list">
        {stops.map((s) => (
          <button key={s.id} className="item pick" onClick={() => void game?.travel(line, from, s.id)}>
            <Thumb spec={s.region === 'sf' ? thumbs.aerial(s.x, s.y) : s.region === 'sfo' ? thumbs.car('plane') : thumbs.icon('ticket')} w={96} h={64} />
            <div className="name">
              <b>{s.name}</b>
              <span className="muted">{s.region === 'sf' ? (city.districtAt(s.x, s.y)?.name ?? 'Dallas') : s.region === 'sfo' ? 'Dallas Love Field' : 'North Texas'}</span>
            </div>
          </button>
        ))}
      </div>
    </Modal>
  )
}

function Elevator({ building, floors, current }: { building: string; floors: number; current: number }) {
  const b = buildingById(building)
  const units = [...unitDirectory().values()].filter((u) => u.building === building)
  const n = Math.max(1, floors)
  return (
    <Modal title={`${b?.name ?? 'Elevator'} · directory`}>
      <div className="list">
        {Array.from({ length: n }, (_, f) => n - 1 - f).map((f) => {
          const here = units.filter((u) => u.floor === f && f > 0)
          const label = f === 0 ? (b?.name ?? 'Lobby') : b?.company ? `${b.company.name} · floor ${f + 1}` : here.length ? here.map((u) => (u.npc ? u.occupant : u.label)).join(', ') : `Floor ${f + 1}`
          return (
            <button key={f} className={`item pick${f === current ? ' on' : ''}`} disabled={f === current} onClick={() => game?.goFloor(f)}>
              <Thumb spec={thumbs.interior(`b:${building}:${f}`)} w={96} h={64}>
                <span className="thumb-tag">{f === 0 ? 'L' : f + 1}</span>
              </Thumb>
              <div className="name">
                <b>{f === 0 ? 'Lobby' : `Floor ${f + 1}`}</b>
                <span className="muted">{f === current ? 'You are here' : label}</span>
              </div>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}

function Rideshare() {
  const city = buildCity()
  const spot = (id: string) => city.stations.find((s) => s.id === id)?.exit ?? city.spawn
  return (
    <Modal title="Waymo to the city">
      <div className="small muted">About 25 minutes up I-35. Or DART Rail from the back of the terminal.</div>
      <div className="list">
        {[
          ['Dallas Farmers Market (Powell St)', 'powell'],
          ['The Mission (16th St)', '16th'],
          ['Downtown (Montgomery)', 'montgomery'],
          ['Butler Trail', 'embarcadero'],
        ].map(([label, id]) => {
          const s = spot(id!)
          return (
            <button key={id} className="item pick" onClick={() => void waymo({ to: 'place', x: s.x, y: s.y, label })}>
              <Thumb spec={thumbs.aerial(s.x, s.y)} w={96} h={64} />
              <div className="name">
                <b>{label}</b>
                <span className="muted">{city.districtAt(s.x, s.y)?.name ?? 'Dallas'}</span>
              </div>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}

function Unit({ unit }: { unit: string }) {
  const info = unitDirectory().get(unit)
  const st = game?.units.get(unit)
  const me = useUi((s) => s.me)
  const co = useUi((s) => s.company)
  if (!info) return null
  const b = buildingById(info.building)
  const office = info.kind === 'office'
  const mine = st?.tenant && (st.tenant.id === me?.id || (st.tenant.companyId && st.tenant.companyId === co?.id))
  // A rented unit costs what its tenant agreed, not the listing's price.
  const rent = (st?.tenant && st.rent) || info.rent
  const deposit = mine ? (me?.deposits[unit] ?? co?.deposits[unit] ?? rent) : info.rent
  return (
    <Modal title={`${info.label} · ${b?.name ?? ''}`}>
      <div className="kpis">
        <div className="kpi">
          <b>{money(rent)}/mo</b>
          <span>{mine && rent !== info.rent ? `Rent (listed ${money(info.rent)})` : 'Rent'}</span>
        </div>
        <div className="kpi">
          <b>{info.capacity}</b>
          <span>{office ? 'Desks' : info.kind === 'room' ? 'Bed (shared house)' : 'Beds'}</span>
        </div>
      </div>
      <div className="small muted">
        {b?.district} · {info.size.replace('_', ' ')}
        {office ? ' office suite' : ''}. Month to month, no lease. {mine ? `Deposit held: ${money(deposit)}, back when you move out.` : `Deposit: one month, paid by the company and refunded when you move out.`}
      </div>
      {st?.tenant ? (
        <div>{mine ? 'This is yours.' : `Rented by ${st.tenant.company ?? st.tenant.name}.`}</div>
      ) : (
        <button
          className="btn"
          onClick={async () => {
            const r = await net.act('rent', { unit })
            report(r)
            if (r.ok) setUi({ panel: null })
          }}
        >
          Rent it
        </button>
      )}
      {mine && (
        <div className="row">
          <button className="btn" onClick={() => openApp('amazon')}>
            Furnish it
          </button>
          <button
            className="btn red"
            onClick={async () => {
              if (!(await askConfirm({ title: 'Move out?', lines: moveOutLines(unit), cta: 'Move out', danger: true }))) return
              report(await net.act('move_out', { unit }))
              setUi({ panel: null })
            }}
          >
            Move out
          </button>
        </div>
      )}
    </Modal>
  )
}

/** Every objective so far and the live challenges, with a swap for each challenge. */
function Goals() {
  const hud = useUi((s) => s.hud)
  const me = useUi((s) => s.me)
  const [busy, setBusy] = useState(false)
  if (!hud) return null
  const o = hud.objective
  const chapter = chapterForStep(o.index)
  const chapterAct = actOfChapter(chapter)
  const decisions = STORY_EVENTS.flatMap((e) => {
    const id = me?.story.flags[e.flag]
    const c = typeof id === 'string' ? e.choices.find((x) => x.id === id) : undefined
    return c ? [{ e, c }] : []
  })
  const active = (hud.missions ?? []).filter((m) => m.available)
  return (
    <Modal title="Objectives & story" wide>
      <div className="story-card">
        <span className="story-kicker">Act {chapterAct.roman} · {chapterAct.title}</span>
        <h3>{chapter.title}</h3>
        <p>{chapter.summary}</p>
        <span className="muted small">{chapterAct.subtitle}</span>
      </div>
      <details className="story-more">
        <summary>All chapters, people & side stories</summary>
        <div className="story-chapters">
          {STORY_CHAPTERS.map((c) => {
            const open = o.index >= c.minStep
            const a = actOfChapter(c)
            return (
              <div key={c.number} className={`story-row${open ? ' open' : ''}${c.number === chapter.number ? ' now' : ''}`}>
                <span className="mark">{open ? '◆' : c.number}</span>
                <div className="col tight grow">
                  <span className="story-act">Act {a.roman} · Chapter {c.number}</span>
                  <b>{c.title}</b>
                  {open && <span className="muted small">{c.summary}</span>}
                </div>
              </div>
            )
          })}
        </div>
        <h3>People of Dallas</h3>
        <div className="story-cast">
          {STORY_CAST.map((p) => (
            <div key={p.name} className="story-person">
              <b>{p.name}</b>
              <span className="story-role">{p.role}</span>
              <span className="muted small">{p.text}</span>
            </div>
          ))}
        </div>
        <h3>Side stories</h3>
        <div className="story-sides">
          {STORY_SIDES.map((s) => (
            <div key={s.title} className="story-side">
              <b>{s.title}</b>
              <span className="muted small">{s.text}</span>
            </div>
          ))}
        </div>
        <p className="muted small">
          {STORY_ACTS.length} acts. Your choices, relationships and reputation are saved with your founder.
        </p>
      </details>
      {active.length > 0 && (
        <>
          <h3>Meetings on the map</h3>
          <div className="story-sides">
            {active.map((m) => (
              <div key={m.id} className={`story-side mission ${m.kind}`}>
                <b>{m.title}</b>
                <span className="story-role">
                  Chapter {m.chapter} · {m.personName} · {m.place.label}
                </span>
                <span className="muted small">{m.blurb} Open Maps (M) to see the pin and go there.</span>
              </div>
            ))}
          </div>
        </>
      )}
      {decisions.length > 0 && (
        <>
          <h3>Your decisions</h3>
          <div className="story-sides">
            {decisions.map(({ e, c }) => (
              <div key={e.id} className={`story-side mission ${e.kind}`}>
                <b>{e.title}</b>
                <span className="muted small">{c.label}</span>
                <span className="story-role">Saved: {e.flag} = {c.id}</span>
              </div>
            ))}
          </div>
        </>
      )}
      <h3>Objectives</h3>
      <div className="goal-list">
        {STORY.map((s, i) => (
          <div key={i} className={`goal-row${i < o.index ? ' done' : i === o.index ? ' now' : ''}`}>
            <span className="mark">{i < o.index ? '✓' : i + 1}</span>
            <div className="col tight grow">
              <b>{s.title}</b>
              {i === o.index && <span className="muted">{o.how}</span>}
            </div>
            {s.reward && <span className="obj-reward">{rewardLine(s.reward)}</span>}
          </div>
        ))}
      </div>
      <h3>Challenges</h3>
      <ChallengeMap />
      {hud.challenges.map((c) => (
        <div key={c.id} className="item">
          <Thumb spec={challengeThumb(c)} w={56} h={48} />
          <div className="name">
            <b>{c.title}</b>
            <span className="muted">{c.how}</span>
          </div>
          <span className="muted small">
            {Math.min(c.progress, c.need)}/{c.need}
          </span>
          {rewardLine(c.reward) && <span className="obj-reward">{rewardLine(c.reward)}</span>}
          <button
            className="btn ghost small"
            disabled={busy}
            title="Swap for a new one"
            onClick={async () => {
              setBusy(true)
              await act('challenge_reroll', { id: c.id })
              setBusy(false)
            }}
          >
            Swap
          </button>
        </div>
      ))}
      {!hud.challenges.length && <div className="muted">New challenges are on the way.</div>}
    </Modal>
  )
}

/** The places your challenges send you, pinned (the objective's star comes with the map). */
function ChallengeMap() {
  const hud = useUi((s) => s.hud)
  const [view, setView] = useState<MapView | null>(null)
  const pins: MapPin[] = []
  for (const c of hud?.challenges ?? []) {
    if (!c.place) continue
    const b = nearestBy(`p|${c.place}`, (x) => placeMatches(c.place!, x.kind))
    if (b?.door) pins.push({ id: c.id, x: b.door.x, y: b.door.y, kind: 'place', icon: 'star', chip: c.title, label: `${c.title}: ${b.name}` })
  }
  if (!pins.length) return null
  return <CityMap view={view ?? fitView(pins) ?? startView(1.2)} setView={setView} pins={pins} hint="Where your challenges are" className="goal-map" />
}
