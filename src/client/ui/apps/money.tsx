// Money and life admin: Mercury (both bank accounts, payroll, debt), Gmail (offers, meetings,
// mail), Calendar, Oscar (health cover), Lemonade (car cover) and Tesla (buy, sell, repair).
import { useState } from 'react'
import { worldTime } from '../../../shared/clock'
import { buildCity } from '../../../worlds/sf/city'
import { eventsOn } from '../../../worlds/sf/events'
import { CAR_DEDUCTIBLE, CARS, carDef, HEALTH_PLANS } from '../../../worlds/sf/items'
import { burnOf } from '../../../worlds/sf/sim'
import { money } from '../../game'
import { net } from '../../net'
import { askConfirm, setUi, useUi } from '../../store'
import { openApp, untilLabel, useAct, waymo } from '../act'
import { game } from '../GameView'
import { cashOf } from '../Hud'
import { Thumb, thumbs } from '../thumbs'
import { Bar, Empty, Stat, Stats, Tabs } from './kit'
import { negotiate, OpenDeals } from './negotiate'
import { MeetingsMap } from '../CityMap'
import { NextUp } from './depth'
import { PDealCounter } from './players' // fta: counters to other players' offers

function Amount({ label, cta, onGo, initial, busy }: { label: string; cta: string; onGo: (n: number) => void; initial: number; busy?: boolean }) {
  const [v, setV] = useState(String(Math.max(0, Math.round(initial))))
  return (
    <div className="row">
      <span className="grow">{label}</span>
      <span className="muted">$</span>
      <input className="field narrow" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ''))} />
      <button className="btn small" disabled={busy || !Number(v)} onClick={() => onGo(Number(v))}>
        {cta}
      </button>
    </div>
  )
}

export function MercuryApp() {
  const co = useUi((s) => s.company)
  const [busy, run] = useAct()
  const hudCo = useUi((s) => s.hud?.company)
  const burn = co ? burnOf(co) : null
  // Everything that leaves the account, the founders' rent and cover included (the server's figure).
  const living = hudCo?.living ?? 0
  return (
    <div className="col">
      {co && co.debt > 0 && <Amount label={`Pay medical debt (${money(co.debt)})`} cta="Pay" initial={Math.min(co.debt, Math.max(0, co.cash))} busy={busy} onGo={(amount) => void run('pay_debt', { amount })} />}
      {co ? (
        <>
          <div className={`bank-card company${co.cash < 0 ? ' red' : ''}`}>
            <span>{co.name}</span>
            <b>{money(co.cash)}</b>
            <span className="muted">Costs {money(burn!.total + living)}/mo</span>
          </div>
          <Stats>
            <Stat label="MRR" value={money(co.mrr)} tone={co.mrr ? 'good' : undefined} />
            <Stat label="Raised" value={money(co.raised)} />
            <Stat label="Founders own" value={`${co.founderPct.toFixed(1)}%`} />
            <Stat label="Users" value={co.users.toLocaleString('en-US')} />
          </Stats>
          {co.history.length > 1 && <Spark values={co.history.map((h) => h.cash)} />}
          <span className="muted small">
            Costs: salaries {money(burn!.salaries)}, office rent {money(burn!.rent)}, your rent and cover {money(living)}, cloud {money(burn!.cloud)}, tools {money(burn!.tools)}
            {burn!.debt ? `, loan ${money(burn!.debt)}` : ''}. Cofounder invite code <b className="gold">{co.inviteCode}</b>.
          </span>
          {co.employees.length > 0 && <h3>Payroll</h3>}
          <div className="list">
            {co.employees.map((e) => (
              <div key={e.key} className="item">
                <div className="name">
                  <b>{e.name}</b>
                  <span className="muted">
                    {e.title} · {money(e.salary)}/yr · {e.equity}% · morale {Math.round(e.morale)}
                  </span>
                </div>
                <button className="btn ghost small" disabled={busy} onClick={() => void run('raise_pay', { key: e.key, pct: 10 })}>
                  +10%
                </button>
                <button className="btn red small" disabled={busy} onClick={async () => (await askConfirm({ title: `Let ${e.name} go?`, lines: [`Severance: ${money(Math.round(e.salary / 12))}`, 'Team morale drops'], cta: 'Let them go', danger: true })) && void run('fire', { key: e.key })}>
                  Fire
                </button>
              </div>
            ))}
          </div>
          {co.rounds.length > 0 && <h3>Rounds</h3>}
          {co.rounds.map((r, i) => (
            <div key={i} className="muted small">
              {r.name}: {money(r.amount)} at {money(r.postMoney)} post · {r.investors.join(', ')}
            </div>
          ))}
        </>
      ) : (
        <Empty>No company account yet.</Empty>
      )}
    </div>
  )
}

function Spark({ values }: { values: number[] }) {
  const v = values.slice(-30)
  const max = Math.max(1, ...v.map(Math.abs))
  return (
    <div className="spark">
      {v.map((x, i) => (
        <i key={i} className={x < 0 ? 'neg' : ''} style={{ height: `${Math.max(4, (Math.abs(x) / max) * 100)}%` }} />
      ))}
    </div>
  )
}

const offerLine = (kind: string, amount: number, terms: number) =>
  kind === 'invest' ? `Invests ${money(amount)} at ${money(terms)} post-money (${((amount / Math.max(1, terms)) * 100).toFixed(1)}% dilution)` : kind === 'buy' ? `Buys for ${money(amount)} a month` : kind === 'hire' ? `Joins for ${money(amount)}/yr + ${terms}%` : kind === 'job' ? `Hires you at ${money(amount)} an hour` : kind === 'loan' ? `Lends ${money(amount)} at ${terms}%` : money(amount)

export function GmailApp() {
  const me = useUi((s) => s.me)!
  const co = useUi((s) => s.company)
  const meetings = useUi((s) => s.fta.meetings)
  const [tab, setTab] = useState<'offers' | 'deals' | 'meetings' | 'mail'>(me.offers.length ? 'offers' : 'mail')
  const [busy, run] = useAct()
  const mail = (co?.log ?? []).filter((l) => !l.text.startsWith('DEBT:')).slice(-20).reverse()
  return (
    <div className="col">
      <Tabs tabs={[['offers', `Offers (${me.offers.length})`], ['deals', 'Negotiations'], ['meetings', `Meetings (${meetings.length})`], ['mail', 'Inbox']] as const} on={tab} set={setTab} />
      {tab === 'deals' && <OpenDeals />}
      {tab === 'offers' && (
        <div className="list">
          {me.offers.map((o) => (
            <div key={o.id} className="item mail">
              <div className="name">
                <b>{o.from.name}</b>
                <span className="muted">{o.from.role}</span>
                {(o.data as { pdeal?: string } | undefined)?.pdeal ? (
                  // fta: another player's deal says who pays whom from your side ("You invest…").
                  <span className="gold">{o.note}</span>
                ) : (
                  <>
                    <span className="gold">{offerLine(o.kind, o.amount, o.terms)}</span>
                    {o.note && <span className="muted small">{o.note}</span>}
                  </>
                )}
              </div>
              {(o.data as { pdeal?: string } | undefined)?.pdeal ? <PDealCounter o={o} /> /* fta: another player's offer */ : (o.kind === 'buy' || o.kind === 'invest' || o.kind === 'hire') && (
                <button className="btn small ghost" onClick={() => void negotiate(o.kind === 'buy' ? 'contract' : o.kind === 'invest' ? 'invest' : 'hire', o.id, o.from.name)}>
                  Negotiate
                </button>
              )}
              <button className="btn small green" disabled={busy} onClick={() => void run('offer', { id: o.id, answer: 'accept' })}>
                Accept
              </button>
              <button className="btn small ghost" disabled={busy} onClick={() => void run('offer', { id: o.id, answer: 'decline' })}>
                Decline
              </button>
            </div>
          ))}
          {!me.offers.length && <Empty>No offers. Investors, customers and hires make them when they’re convinced.</Empty>}
        </div>
      )}
      {tab === 'meetings' && meetings.length > 0 && <MeetingsMap meetings={meetings} />}
      {tab === 'meetings' && (
        <div className="list">
          {meetings.map((m) => (
            <div key={m.key} className="item">
              <div className="name">
                <b>{m.name}</b>
                <span className="muted">
                  {m.title} · {m.place.name} · {untilLabel(m.at)}
                </span>
              </div>
              <button className="btn small" onClick={() => void (m.place.building ? waymo({ to: 'building', id: m.place.building, label: m.place.name }) : waymo({ to: 'place', x: m.place.x, y: m.place.y, label: m.place.name }))}>
                Waymo
              </button>
            </div>
          ))}
          {!meetings.length && <Empty>No meetings. DM people on LinkedIn to set some up.</Empty>}
        </div>
      )}
      {tab === 'mail' && (
        <div className="list">
          {mail.map((l, i) => (
            <div key={i} className="item mail">
              <div className="name">
                <b>{co?.name}</b>
                <span>{l.text}</span>
              </div>
              <span className="muted small">Day {l.day}</span>
            </div>
          ))}
          {!mail.length && <Empty>Inbox zero.</Empty>}
        </div>
      )}
    </div>
  )
}

const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h % 24 < 12 ? 'am' : 'pm'}`

export function CalendarApp() {
  const meetings = useUi((s) => s.fta.meetings)
  const strava = useUi((s) => s.fta.strava)
  const cs = useUi((s) => s.fta.crime?.case ?? null)
  const co = useUi((s) => s.company)
  const city = buildCity()
  const t = worldTime(net.now())
  return (
    <div className="col">
      <NextUp />
      {[t.day, t.day + 1].map((d) => (
        <div key={d} className="col">
          <h3>{d === t.day ? `Today · ${t.weekday}` : 'Tomorrow'}</h3>
          {d === t.day && cs && cs.status !== 'closed' && (
            <div className="item cal court">
              <span className="when">Court</span>
              <div className="name">
                <b>Hearing: {cs.charges.join(', ')}</b>
                <span className="muted">Hall of Justice · {untilLabel(cs.courtAt)}</span>
              </div>
              <button className="btn small" onClick={() => openApp('court')}>
                Open
              </button>
            </div>
          )}
          {d === t.day &&
            meetings.map((m) => (
              <div key={m.key} className="item cal">
                <span className="when">{untilLabel(m.at)}</span>
                <div className="name">
                  <b>Meet {m.name}</b>
                  <span className="muted">{m.place.name}</span>
                </div>
              </div>
            ))}
          {co?.lawsuits
            .filter((l) => l.status === 'filed' && l.hearing === d)
            .map((l) => (
              <div key={l.id} className="item cal court">
                <span className="when">Court</span>
                <div className="name">
                  <b>
                    {l.plaintiff} v. {l.defendant}
                  </b>
                  <span className="muted">Hall of Justice</span>
                </div>
              </div>
            ))}
          {eventsOn(city, d).map((e) => {
            const b = city.byId.get(e.building)
            const live = d === t.day && t.hour >= e.start && t.hour < e.end
            return (
              <div key={e.id} className="item cal">
                <span className="when">{hourLabel(e.start)}</span>
                <Thumb spec={b ? thumbs.building(b) : null} w={56} h={44} />
                <div className="name">
                  <b>
                    {e.name} {live && <span className="tag green">Live</span>}
                  </b>
                  <span className="muted">
                    {e.where} · {e.blurb}
                  </span>
                </div>
                {b?.door && d === t.day && (
                  <button className="btn small ghost" onClick={() => void waymo({ to: 'building', id: b.id, label: e.name })}>
                    Go
                  </button>
                )}
              </div>
            )
          })}
        </div>
      ))}
      {strava && strava.schedule.length > 0 && (
        <>
          <h3>Runs</h3>
          {strava.schedule.slice(0, 4).map((s) => (
            <div key={s.id} className="item cal">
              <span className="when">{s.label}</span>
              <div className="name">
                <b>{s.club}</b>
                <span className="muted">
                  {s.km} km · {s.spot.name}
                </span>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  )
}

export function OscarApp() {
  const me = useUi((s) => s.me)!
  const co = useUi((s) => s.company)
  const [busy, run] = useAct()
  const cur = me.insurance.health
  return (
    <div className="col">
      <div className="hero oscar-hero">
        <b>{cur ? HEALTH_PLANS[cur.plan].name : 'You’re uninsured.'}</b>
        <span>{cur ? `${money(cur.deductibleLeft)} of the deductible left this month.` : 'One crash and the ER bill goes straight to medical debt.'}</span>
      </div>
      <div className="plans">
        {(['bronze', 'gold'] as const).map((id) => {
          const p = HEALTH_PLANS[id]
          const on = cur?.plan === id
          return (
            <div key={id} className={`plan${on ? ' on' : ''}`}>
              <b>{p.name}</b>
              <span className="big-num">
                {money(p.premium)}
                <small>/mo</small>
              </span>
              <span className="muted">{money(p.deductible)} deductible</span>
              <button className="btn" disabled={busy || on} onClick={() => void run('insure', { kind: 'health', plan: id })}>
                {on ? 'Your plan' : 'Choose'}
              </button>
            </div>
          )
        })}
      </div>
      {cur && (
        <button className="btn ghost small" disabled={busy} onClick={() => void run('insure', { kind: 'health', plan: 'none' })}>
          Cancel cover
        </button>
      )}
      {(co?.debt ?? 0) > 0 && (
        <div className="row">
          <span className="grow">Medical debt: {money(co!.debt)}</span>
          <button className="btn small" onClick={() => openApp('mercury')}>
            Pay in Mercury
          </button>
        </div>
      )}
    </div>
  )
}

export function LemonadeApp() {
  const car = useUi((s) => s.me?.car ?? null)
  const [busy, run] = useAct()
  if (!car) return <Empty>No car to insure. Buy one in Tesla.</Empty>
  const def = carDef(car.model)
  return (
    <div className="col">
      <div className="hero lemonade-hero">
        <b>{car.insured ? 'You’re covered.' : 'Your car isn’t insured.'}</b>
        <span>
          {def?.name} · {car.plate} · claims over {money(CAR_DEDUCTIBLE)} paid instantly
        </span>
      </div>
      <div className="row">
        <span className="big-num grow">
          {money(def?.insurance ?? 0)}
          <small>/mo</small>
        </span>
        <button className={`btn${car.insured ? ' ghost' : ''}`} disabled={busy} onClick={() => void run('insure', { kind: 'car', on: !car.insured })}>
          {car.insured ? 'Cancel' : 'Insure it'}
        </button>
      </div>
    </div>
  )
}

export function TeslaApp() {
  const car = useUi((s) => s.me?.car ?? null)
  const cash = useUi((s) => cashOf(s.hud))
  const [busy, run] = useAct()
  const mine = car ? carDef(car.model) : undefined
  return (
    <div className="col">
      {car && mine && (
        <div className="car-card">
          <Thumb spec={thumbs.car(car.model)} w={160} h={90} />
          <div className="row">
            <b className="grow">{mine.name}</b>
            <span className="tag">{car.plate}</span>
            <span className={`tag ${car.insured ? 'green' : ''}`}>{car.insured ? 'Insured' : 'Uninsured'}</span>
          </div>
          <span className="muted">Damage {Math.round(car.damage)}%</span>
          <Bar v={100 - car.damage} tone={car.damage >= 60 ? 'bad' : ''} />
          <div className="row">
            <button
              className="btn small"
              disabled={!car.parked}
              onClick={() => {
                // drive: your car drives itself to the kerb beside you.
                setUi({ phone: null })
                void game?.summonCar()
              }}
            >
              Summon
            </button>
            <button className="btn small" disabled={busy || car.damage <= 0} onClick={() => void run('car_repair')}>
              Repair
            </button>
            <button className="btn ghost small" disabled={busy} onClick={async () => (await askConfirm({ title: `Sell your ${mine.name}?`, lines: ['The money goes to the company', 'Lemonade cover ends with it'], cta: 'Sell it', danger: true })) && void run('car_sell')}>
              Sell
            </button>
            {!car.insured && (
              <button className="btn ghost small" onClick={() => openApp('lemonade')}>
                Insure with Lemonade
              </button>
            )}
          </div>
        </div>
      )}
      <span className="muted">Delivered to the curb. You have {money(cash)}.</span>
      <div className="list">
        {Object.values(CARS).map((c) => (
          <div key={c.id} className="item">
            <Thumb spec={thumbs.car(c.id)} w={96} h={56} />
            <div className="name">
              <b>{c.name}</b>
              <span className="muted">
                Top speed {c.speed} · {c.seats} seats · insurance {money(c.insurance)}/mo
              </span>
            </div>
            <span className="price">{money(c.price)}</span>
            <button className="btn small" disabled={busy || car?.model === c.id} onClick={() => void run('car_buy', { model: c.id })}>
              {car?.model === c.id ? 'Yours' : car ? 'Trade in' : 'Buy'}
            </button>
          </div>
        ))}
      </div>
      <Stats>
        <Stat label="Waymo instead" value="from $9" />
        <Stat label="Lime, Lyft" value="free" tone="good" />
      </Stats>
    </div>
  )
}
