// The other side of the city: Court (contesting an DPD fine: the hearing as a chat where you tap
// or type your defense, the verdict; the company's lawsuits) and the Hacker kit (pick a target,
// pick or describe your approach, live with the outcome).
import { useEffect, useState } from 'react'
import type { CourtCase, CrimeView, HackTarget, Verdict } from '../../../shared/fta'
import { lootPrice } from '../../../shared/market'
import { worldTime } from '../../../shared/clock'
import { money } from '../../game'
import { net } from '../../net'
import { setFta, useUi } from '../../store'
import { untilLabel, useAct, waymo } from '../act'
import { game } from '../GameView'
import { iconThumb, Thumb } from '../thumbs'
import { Choices, Composer, Empty, Stat, Stats, Tabs, Thread, useDrafts } from './kit'
import { HackPuzzle, PUZZLE_OF } from '../play/HackPuzzles' // play:
import { HeistBoard } from '../play/HeistBoard' // play:

const REWARD_ICON = { money: 'cash', leads: 'chart', data: 'gadget', access: 'key', rides: 'waymo' } as const

const OUTCOME: Record<Verdict['outcome'], string> = { dismissed: 'Dismissed', fine: 'Fined', probation: 'Probation', jail: 'Jail' }

export function CourtApp() {
  const crime = useUi((s) => s.fta.crime)
  const co = useUi((s) => s.company)
  const [tab, setTab] = useState<'case' | 'lawsuits' | 'record'>(crime?.case && crime.case.status !== 'closed' ? 'case' : co?.lawsuits.length ? 'lawsuits' : 'case')
  return (
    <div className="col">
      <Tabs tabs={[['case', 'Criminal'], ['lawsuits', `Lawsuits (${co?.lawsuits.filter((l) => l.status === 'filed').length ?? 0})`], ['record', 'Record']] as const} on={tab} set={setTab} />
      {tab === 'case' && <CriminalCase crime={crime} />}
      {tab === 'lawsuits' && <Lawsuits />}
      {tab === 'record' && <Record crime={crime} />}
    </div>
  )
}

function CriminalCase({ crime }: { crime: CrimeView | null }) {
  const [busy, run] = useAct()
  const cs = crime?.case ?? null
  const set = (c: CourtCase | undefined, v?: CrimeView) => {
    if (v) setFta({ crime: v })
    else if (c && crime) setFta({ crime: { ...crime, case: c } })
  }
  const pursuit = crime?.pursuit
  const jail = crime?.jail ?? null
  // Why the last court action was refused, shown on the case (a toast is easy to miss under the phone).
  const [err, setErr] = useState('')
  const go = async <T,>(name: string, then: (d: T) => void) => {
    setErr('')
    const r = await run<T>(name, {}, true)
    if (r.ok) then(r.data)
    else setErr(r.msg ?? 'The court said no.')
  }
  return (
    <>
      {jail && (
        <div className="hero court-hero hot">
          <b>In jail: {jail.charge}</b>
          <span>{jail.bail ? `Bail is ${money(jail.bail)}, or wait it out (out ${untilLabel(jail.releaseAt)}).` : `Serving your sentence: out ${untilLabel(jail.releaseAt)}.`}</span>
          <div className="row">
            {jail.bail > 0 && (
              <button className="btn small green" disabled={busy} onClick={() => void go<{ crime: CrimeView }>('post_bail', (d) => set(undefined, d.crime))}>
                Post bail {money(jail.bail)}
              </button>
            )}
            <button className="btn small" disabled={busy} onClick={() => void go<{ crime: CrimeView }>('jail_wait', (d) => set(undefined, d.crime))}>
              Wait it out
            </button>
          </div>
        </div>
      )}
      {pursuit && pursuit.response !== 'none' && (
        <div className="hero court-hero hot">
          <b>{pursuit.response === 'drones' ? 'Drones are up.' : pursuit.response === 'chase' ? 'Police are chasing you.' : 'Police are looking for you.'}</b>
          <span>Break line of sight, or turn yourself in.</span>
          <button className="btn small" disabled={busy} onClick={() => void run('surrender')}>
            Surrender
          </button>
        </div>
      )}
      {!cs || cs.status === 'closed' ? (
        <>
          {cs?.verdict && <VerdictCard v={cs.verdict} />}
          {cs?.verdict && cs.transcript.length > 0 && (
            <details className="transcript">
              <summary className="muted small">The hearing</summary>
              {cs.transcript.map((l, i) => (
                <p key={i} className="small">
                  <b>{l.who === 'judge' ? `Judge ${l.name}` : l.name}:</b> {l.text}
                </p>
              ))}
            </details>
          )}
          <Empty>No open case. Keep it that way: the watchlist is at {crime?.watch.level ?? 0}/5.</Empty>
        </>
      ) : (
        <>
          <div className="hero court-hero">
            <b>People v. you</b>
            <span>
              {cs.charges.join(', ')} · {cs.status === 'hearing' ? 'in session' : cs.status === 'warrant' ? 'warrant out' : cs.courtAt > net.now() ? `hearing ${untilLabel(cs.courtAt)}` : 'contest it now'}
              {cs.bailPaid ? ` · ${money(cs.bailPaid)} paid, back if you win` : ''}
            </span>
          </div>
          {cs.status === 'hearing' ? (
            <Thread
              lines={cs.transcript.map((l) => ({ mine: l.who === 'you', name: l.who === 'judge' ? `Judge ${l.name}` : l.name, text: l.text }))}
              busy={busy}
              typing="The court deliberates"
              placeholder="Your defense, your honor…"
              options={cs.choices ?? []}
              onSend={async (text) => {
                const r = await run<{ case: CourtCase; crime?: CrimeView }>('court_defend', { text }, true)
                if (r.ok) set(r.data.case, r.data.crime)
              }}
            />
          ) : (
            <div className="row">
              <button
                className="btn"
                disabled={busy}
                onClick={() => void go<{ case: CourtCase }>('court_start', (d) => set(d.case))}
              >
                Start the hearing
              </button>
              {cs.courtAt > net.now() && (
                <button className="btn ghost" disabled={busy} onClick={() => void go<{ crime: CrimeView }>('court_wait', (d) => set(undefined, d.crime))}>
                  Skip to court day
                </button>
              )}
              {cs.status === 'warrant' && (
                <button className="btn red" disabled={busy} onClick={() => void run('surrender')}>
                  Turn yourself in
                </button>
              )}
            </div>
          )}
          {err && <div className="note bad">{err}</div>}
          <span className="muted small">
            Optional: leave it and the fine simply stands. Be specific, be consistent, don’t lie about what they can check.
          </span>
        </>
      )}
    </>
  )
}

/** The verdict: the outcome, what it costs, and the judge's one-line reason. */
function VerdictCard({ v }: { v: Verdict }) {
  const cost = [v.fine ? `Fine ${money(v.fine)}` : '', v.jailHours ? `${v.jailHours}h in jail` : '', v.probationDays ? `${v.probationDays} days probation` : ''].filter(Boolean).join(' · ')
  return (
    <div className={`result-card verdict ${v.outcome}`}>
      <span className="muted small">Verdict</span>
      <b className="big">{OUTCOME[v.outcome]}</b>
      {cost && <b>{cost}</b>}
      <span>{v.reason ?? v.summary}</span>
    </div>
  )
}

function Lawsuits() {
  const co = useUi((s) => s.company)
  const board = useUi((s) => s.board)
  const [busy, run] = useAct()
  const [target, setTarget] = useState('')
  const [claim, setClaim] = useState('')
  const day = worldTime(net.now()).day
  const due = !!co?.lawsuits.some((l) => l.status === 'filed' && l.hearing <= day)
  const atCourt = !!game?.map?.id.startsWith('b:hall_of_justice')
  const args = useDrafts(due && atCourt ? 'lawsuit' : null)
  const claims = useDrafts(co ? 'sue' : null)
  if (!co) return <Empty>No company, no lawsuits.</Empty>
  const sue = (text: string) => void run('sue', { company: target, claim: text })
  const others = board.filter((r) => r.id !== co.id && r.stage !== 'dead')
  return (
    <>
      {co.lawsuits.map((l) => (
        <div key={l.id} className="item">
          <div className="name">
            <b>
              {l.plaintiff} v. {l.defendant}
            </b>
            <span className="muted">
              {l.claim} · {money(l.damages)} · {l.status === 'filed' ? (l.hearing <= day ? 'hearing today' : `hearing day ${l.hearing}`) : l.status}
            </span>
          </div>
        </div>
      ))}
      {!co.lawsuits.length && <Empty>No lawsuits.</Empty>}
      {due &&
        (atCourt ? (
          <Composer placeholder="Your honor…" cta="Argue" rows={4} min={20} busy={busy} options={args} onSubmit={async (text) => (await run('court', { text })).ok || false} />
        ) : (
          <button className="btn" onClick={() => void waymo({ to: 'building', id: 'hall_of_justice', label: 'the Hall of Justice' })}>
            Waymo to the Hall of Justice
          </button>
        ))}
      {others.length > 0 && (
        <>
          <h3>Sue a company ($15K)</h3>
          <select className="field" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Choose a company…</option>
            {others.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.founders.join(', ')})
              </option>
            ))}
          </select>
          {target && (
            <Choices
              options={claims}
              busy={busy}
              onPick={sue}
              other={
                <>
                  <input className="field" placeholder="For what? They copied our product…" value={claim} maxLength={200} onChange={(e) => setClaim(e.target.value)} autoFocus />
                  <button className="btn red" disabled={busy || claim.length < 5} onClick={() => sue(claim)}>
                    File it
                  </button>
                </>
              }
            />
          )}
        </>
      )}
    </>
  )
}

function Record({ crime }: { crime: CrimeView | null }) {
  if (!crime) return <Empty>Clean.</Empty>
  return (
    <>
      <Stats>
        <Stat label="Watchlist" value={`${crime.watch.level}/5`} tone={crime.watch.level >= 3 ? 'bad' : undefined} />
        <Stat label="Heat" value={Math.round(crime.watch.heat)} />
        <Stat label="Convictions" value={crime.record.filter((r) => r.outcome !== 'dismissed' && r.outcome !== 'pending').length} />
      </Stats>
      {crime.record.map((r, i) => (
        <div key={i} className="item">
          <div className="name">
            <b>{r.charges.join(', ')}</b>
            <span className="muted">
              {r.outcome}
              {r.fine ? ` · ${money(r.fine)}` : ''}
            </span>
          </div>
        </div>
      ))}
      {!crime.record.length && <Empty>A clean record. Investors run background checks.</Empty>}
    </>
  )
}

interface HackOutcome {
  success: boolean
  detected: boolean
  response: string
  gained: unknown
  crime: CrimeView
}

export function HackApp() {
  const crime = useUi((s) => s.fta.crime)
  const [targets, setTargets] = useState<HackTarget[]>([])
  const [pick, setPick] = useState<string | null>(null)
  const [out, setOut] = useState<{ msg: string; r: HackOutcome } | null>(null)
  const [puzzle, setPuzzle] = useState(0) // play: the terminal puzzle's score
  const [busy, run] = useAct()
  const approaches = useDrafts(pick ? 'hack' : null, { target: pick })
  useEffect(() => {
    void net.act('hack_targets', {}).then((r) => r.ok && setTargets((r.data as { targets: HackTarget[] }).targets))
  }, [])
  const t = targets.find((x) => x.id === pick)
  return (
    <div className="col hack">
      <div className="term-head">
        <span>exploit-kit v0.9 · watchlist {crime?.watch.level ?? 0}/5</span>
        {crime && crime.freeRidesUntil > net.now() && <span className="tag green">Free Waymos {untilLabel(crime.freeRidesUntil)}</span>}
      </div>
      <HeistBoard />
      <div className="list">
        {targets.map((x) => (
          <button key={x.id} className={`item target${pick === x.id ? ' on' : ''}`} onClick={() => (setPick(x.id), setPuzzle(0))}>
            <Thumb spec={iconThumb(REWARD_ICON[x.reward] ?? 'key')} w={40} h={40} />
            <div className="name">
              <b>{x.name}</b>
              <span className="muted">{x.blurb}</span>
            </div>
            <span className="sec">
              {'▮'.repeat(x.security)}
              <span className="dim">{'▮'.repeat(10 - x.security)}</span>
            </span>
            <span className="tag">{x.reward}</span>
          </button>
        ))}
      </div>
      {t && (
        <>
          {PUZZLE_OF[t.id] && <HackPuzzle key={t.id} kind={PUZZLE_OF[t.id]!} security={t.security} onDone={setPuzzle} />}
          <span className="muted">Pick your approach, or describe your own. Specific and plausible beats loud.</span>
          <Composer
            placeholder={`How do you get into the ${t.name.toLowerCase()}?`}
            cta="Run it"
            rows={3}
            min={12}
            busy={busy}
            options={approaches}
            onSubmit={async (approach) => {
              const r = await run<HackOutcome>('hack', { target: t.id, approach, building: game?.buildingHere()?.id, puzzle }, true)
              if (!r.ok) return false
              setOut({ msg: r.msg ?? '', r: r.data })
              setFta({ crime: r.data.crime })
            }}
          />
        </>
      )}
      {out && (
        // The result scrolls into view: it lands under the puzzle and the approach box.
        <div className={`term-out ${out.r.success ? 'ok' : 'fail'}`} ref={(el) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}>
          <b>{out.r.success ? 'ACCESS GRANTED' : 'FAILED'}</b>
          {out.r.detected && <span className="bad"> · DETECTED ({out.r.response})</span>}
          <div>{out.msg}</div>
        </div>
      )}
      {crime && crime.loot.length > 0 && (
        <>
          <h3>Loot</h3>
          {crime.loot.map((l) => (
            <div key={l.id} className="item">
              <div className="name">
                <b>{l.name}</b>
                <span className="muted">
                  {l.kind} · from {l.from}
                </span>
              </div>
              <button className="btn small" disabled={busy} onClick={() => void run('market_sell', { ref: `loot:${l.id}`, via: 'phone' })}>
                Sell {money(lootPrice(l, 'phone'))}
              </button>
            </div>
          ))}
        </>
      )}
      {crime && crime.access.length > 0 && <span className="muted small">After-hours access: {crime.access.map((a) => `${a.name} ${untilLabel(a.until)}`).join(', ')}</span>}
    </div>
  )
}
