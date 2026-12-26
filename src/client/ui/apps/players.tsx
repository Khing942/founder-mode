// Another real player, from their LinkedIn profile: their company and what's between you (stakes,
// open deals), a deal to propose (partnership, contract, investment, intro, co-founder invite),
// and block or report. Deals land in their Gmail; the counter for one sent to you is here too.
import { useEffect, useState } from 'react'
import type { Deal } from '../../../shared/model'
import type { LiProfile, PDealKind, PDealView, PlayerInfo } from '../../../shared/fta'
import { money } from '../../game'
import { net } from '../../net'
import { useAct } from '../act'

const KINDS: [PDealKind | 'ask', string][] = [
  ['partner', 'Partner'],
  ['contract', 'Hire as contractor'],
  ['invest', 'Invest'],
  ['ask', 'Ask to invest'],
  ['intro', 'Intro'],
  ['cofound', 'Invite as co-founder'],
]

const STATUS: Record<PDealView['status'], string> = { open: 'Open', accepted: 'Agreed', declined: 'Declined', withdrawn: 'Withdrawn', expired: 'Expired' }

function dealLine(d: PDealView, name: string): string {
  const pay = d.payer === 'you' ? 'you pay' : d.payer === 'them' ? `${name} pays` : ''
  if (d.kind === 'partner') return `Partnership${d.amount ? `, ${pay} ${money(d.amount)}` : ''}`
  if (d.kind === 'contract') return `Contract: ${d.task} · ${money(d.amount)} (${pay})`
  if (d.kind === 'invest') return `Investment: ${money(d.amount)} for ${d.pct}% (${pay})`
  if (d.kind === 'intro') return `Intro to ${d.task}${d.amount ? ` · ${money(d.amount)} (${pay})` : ', free'}`
  return 'Co-founder invite'
}

export function PlayerPanel({ profile }: { profile: LiProfile }) {
  const [pl, setPl] = useState<PlayerInfo>(profile.pl!)
  const [busy, run] = useAct()
  const [kind, setKind] = useState<PDealKind | 'ask'>('partner')
  const [amount, setAmount] = useState('')
  const [pct, setPct] = useState('')
  const [task, setTask] = useState('')
  const [lead, setLead] = useState(pl.leads[0]?.key ?? '')
  const [note, setNote] = useState('')
  const [why, setWhy] = useState('')
  const first = profile.name.split(' ')[0]!
  const reload = () => void net.act('li_profile', { key: profile.key }).then((r) => r.ok && (r.data as LiProfile).pl && setPl((r.data as LiProfile).pl!))
  // A deal answered on their side moves money: the company update is the cue to look again (once a second at most).
  useEffect(() => {
    let last = 0
    return net.on((m) => {
      if (m.t !== 'co' || Date.now() - last < 1000) return
      last = Date.now()
      reload()
    })
  }, [profile.key])
  const after = <T,>(r: { ok: boolean; data?: T }) => {
    if (r.ok) reload()
    return r.ok
  }
  const propose = async () => {
    const args: Record<string, unknown> = { to: profile.key, kind: kind === 'ask' ? 'invest' : kind, note }
    if (kind === 'ask') args.dir = 'ask'
    if (kind !== 'cofound') args.amount = Number(amount) || 0
    if (kind === 'invest' || kind === 'ask') args.pct = Number(pct) || 0
    if (kind === 'contract') args.task = task
    if (kind === 'intro') args.lead = lead
    if (after(await run('mp_propose', args))) {
      setAmount('')
      setPct('')
      setTask('')
      setNote('')
    }
  }
  return (
    <div className="col tight">
      <span className="muted small">
        {pl.online ? 'Online now' : 'Offline'}
        {pl.company ? ` · ${pl.company}: ${pl.stage}, ${pl.archetype}, ${pl.users.toLocaleString('en-US')} users, ${money(pl.mrr)} MRR, valued ~${money(pl.valuation)}` : ' · between companies'}
        {pl.founders.length > 1 ? ` · founders ${pl.founders.join(', ')}` : ''}
      </span>
      {(pl.stake > 0 || pl.theirStake > 0) && (
        <span className="small">
          {pl.stake > 0 ? `You own ${pl.stake}% of ${pl.company}. ` : ''}
          {pl.theirStake > 0 ? `${pl.company} owns ${pl.theirStake}% of yours.` : ''}
        </span>
      )}
      {pl.teammate && <span className="tag green">Your co-founder</span>}
      {pl.blockedYou && <span className="muted">{first} isn’t taking messages or deals from you.</span>}
      {pl.deals.length > 0 && (
        <div className="list">
          {pl.deals.map((d) => (
            <div key={d.id} className="item">
              <div className="name">
                <b>
                  {dealLine(d, first)} <span className={`tag${d.status === 'accepted' ? ' green' : ''}`}>{STATUS[d.status]}</span>
                </b>
                {d.note && <span className="muted small">“{d.note}”</span>}
                {d.status === 'open' && <span className="muted small">{d.mine ? `Waiting on ${first}.` : 'Waiting on you: answer it in Gmail.'}</span>}
              </div>
              {d.status === 'open' && d.mine && (
                <button className="btn small ghost" disabled={busy} onClick={() => void run('mp_withdraw', { id: d.id }).then(after)}>
                  Withdraw
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {!pl.teammate && !pl.blocked && !pl.blockedYou && (
        <>
          <div className="filters">
            {KINDS.map(([k, label]) => (
              <button key={k} className={`chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>
                {label}
              </button>
            ))}
          </div>
          <div className="row">
            {kind !== 'cofound' && <input className="field" type="number" min={0} placeholder={kind === 'partner' ? 'Fee you pay ($, optional)' : kind === 'intro' ? 'Fee they pay ($, optional)' : 'Amount ($)'} value={amount} onChange={(e) => setAmount(e.target.value)} />}
            {(kind === 'invest' || kind === 'ask') && <input className="field" type="number" min={0.5} max={25} step={0.5} placeholder="Equity %" value={pct} onChange={(e) => setPct(e.target.value)} />}
          </div>
          {kind === 'contract' && <input className="field" placeholder={`What ${first} would build or do`} value={task} maxLength={200} onChange={(e) => setTask(e.target.value)} />}
          {kind === 'intro' &&
            (pl.leads.length ? (
              <select className="field" value={lead} onChange={(e) => setLead(e.target.value)}>
                {pl.leads.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.name} ({l.title})
                  </option>
                ))}
              </select>
            ) : (
              <span className="muted small">You have no investor leads to introduce.</span>
            ))}
          <div className="row">
            <input className="field grow" placeholder={kind === 'cofound' ? `Why ${first} should join you` : 'A line about it'} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
            <button className="btn small" disabled={busy || (kind === 'intro' && !pl.leads.length)} onClick={() => void propose()}>
              Send
            </button>
          </div>
          {kind === 'invest' && Number(amount) > 0 && Number(pct) > 0 && <span className="muted small">That values {pl.company} at {money((Number(amount) / Number(pct)) * 100)} post-money.</span>}
        </>
      )}
      <div className="row">
        <button className="btn small ghost" disabled={busy} onClick={() => void run('mp_block', { key: profile.key, on: !pl.blocked }).then(after)}>
          {pl.blocked ? 'Unblock' : 'Block'}
        </button>
        <input className="field grow" placeholder="Report: what happened?" value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
        <button className="btn small red" disabled={busy || why.trim().length < 5} onClick={() => void run('mp_report', { key: profile.key, why }).then((r) => after(r) && setWhy(''))}>
          Report
        </button>
      </div>
    </div>
  )
}

/** A counter to another player's offer, from its Gmail row. */
export function PDealCounter({ o }: { o: Deal }) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState(String(o.amount || ''))
  const [pct, setPct] = useState(o.kind === 'invest' && o.terms ? String(Math.round((o.amount / o.terms) * 1000) / 10) : '')
  const [busy, run] = useAct()
  const kind = (o.data as { kind?: PDealKind } | undefined)?.kind
  if (kind === 'cofound') return null
  if (!open)
    return (
      <button className="btn small ghost" onClick={() => setOpen(true)}>
        Counter
      </button>
    )
  return (
    <span className="row">
      <input className="field" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 110 }} />
      {kind === 'invest' && <input className="field" type="number" min={0.5} max={25} step={0.5} value={pct} onChange={(e) => setPct(e.target.value)} style={{ width: 70 }} />}
      <button className="btn small" disabled={busy} onClick={() => void run('mp_counter', { id: o.id, amount: Number(amount) || 0, pct: Number(pct) || 0 }).then((r) => r.ok && setOpen(false))}>
        Send
      </button>
    </span>
  )
}
