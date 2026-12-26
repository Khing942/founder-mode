// Getting noticed and funded: Product Hunt (launch, and every other marketing channel), Y
// Combinator (apply, then an AI interview) and TechCrunch (the news and the leaderboard). Every
// launch, ad, application and answer offers ready-made words to tap; "Other…" types your own.
import { useEffect, useState } from 'react'
import type { CampaignResult, Channel, YcView } from '../../../shared/fta'
import { archetypeOf } from '../../../worlds/sf/archetypes'
import { money } from '../../game'
import { net } from '../../net'
import { setUi, useUi } from '../../store'
import { openApp, untilLabel, useAct } from '../act'
import { Composer, Empty, Stat, Stats, Tabs, Thread, useDrafts } from './kit'

function Result({ r }: { r: CampaignResult }) {
  return (
    <div className="result-card">
      <div className="row">
        <b className="grow">{r.headline}</b>
        <span className={`tag ${r.score >= 65 ? 'green' : r.score < 35 ? 'red' : ''}`}>{r.score}/100</span>
      </div>
      <span className="muted">{[r.users ? `+${r.users} users` : '', r.leads ? `+${r.leads} leads` : '', `+${r.hype} hype`].filter(Boolean).join(' · ')}</span>
      {r.reactions.map((x, i) => (
        <span key={i} className="reaction">
          “{x}”
        </span>
      ))}
    </div>
  )
}

export function ProductHuntApp() {
  const co = useUi((s) => s.company)
  const product = useUi((s) => s.fta.product)
  const [tab, setTab] = useState<'launch' | 'grow' | 'history'>('launch')
  const [channels, setChannels] = useState<Channel[]>([])
  const [history, setHistory] = useState<CampaignResult[]>([])
  const [channel, setChannel] = useState('x_ads')
  const [budget, setBudget] = useState('')
  const [result, setResult] = useState<CampaignResult | null>(null)
  const [busy, run] = useAct()
  const [ran, setRan] = useState(0)
  const blurbs = useDrafts(tab === 'launch' && co && co.product.version >= 1 ? 'launch' : null, { release: product?.release }, ran)
  const creatives = useDrafts(tab === 'grow' && co ? 'campaign' : null, { channel }, ran)
  useEffect(() => {
    void net.act('mkt_channels', {}).then((r) => r.ok && setChannels((r.data as { channels: Channel[] }).channels))
  }, [])
  useEffect(() => {
    if (tab === 'history') void net.act('mkt_history', {}).then((r) => r.ok && setHistory((r.data as { campaigns: CampaignResult[] }).campaigns))
  }, [tab])
  if (!co) return <Empty>Pitch your idea first: then launch it here.</Empty>
  const ph = channels.find((c) => c.id === 'product_hunt')
  const ch = channels.find((c) => c.id === channel)
  const launch = async (id: string, text: string, amount: number) => {
    const r = await run<CampaignResult>('mkt_run', { channel: id, budget: amount, text }, true)
    if (!r.ok) return false
    setResult(r.data)
    setRan((n) => n + 1)
  }
  return (
    <div className="col">
      <Tabs tabs={[['launch', 'Launch'], ['grow', 'Grow'], ['history', 'History']] as const} on={tab} set={setTab} />
      {tab === 'launch' &&
        (co.product.version < 1 ? (
          <div className="col">
            <Empty>Ship v1 before you launch: {Math.round((co.product.progress / Math.max(0.01, co.product.needed)) * 100)}% built.</Empty>
            <button className="btn" onClick={() => openApp('claude')}>
              Open Claude Code
            </button>
          </div>
        ) : (
          <>
            <div className="hero ph-hero">
              <b>
                Launch {co.name} {product?.release ?? `v${co.product.version}`}
              </b>
              <span>One shot per release. Say who it’s for and what it does.</span>
            </div>
            <Composer placeholder={`${co.name}: ${co.oneLiner}`} cta={busy ? 'Launching…' : 'Launch'} rows={4} min={20} busy={busy} options={blurbs} onSubmit={(text) => launch('product_hunt', text, Number(budget) || 0)} />
            <div className="row">
              <span className="muted grow">Hunter and launch video (optional)</span>
              <span className="muted">$</span>
              <input className="field narrow" placeholder="0" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ''))} />
              <span className="muted small">max {money(ph?.max ?? 5000)}</span>
            </div>
          </>
        ))}
      {tab === 'grow' && (
        <>
          <div className="list">
            {channels
              .filter((c) => c.id !== 'product_hunt')
              .map((c) => (
                <button key={c.id} className={`item channel${channel === c.id ? ' on' : ''}`} onClick={() => setChannel(c.id)}>
                  <div className="name">
                    <b>{c.name}</b>
                    <span className="muted">{c.blurb}</span>
                  </div>
                  <span className="price">
                    {money(c.min)}–{money(c.max)}
                  </span>
                </button>
              ))}
          </div>
          {ch && (
            <>
              <Composer placeholder={`Your ${ch.name} creative`} cta="Run it" rows={3} min={8} max={400} busy={busy} options={creatives} onSubmit={(text) => launch(ch.id, text, Number(budget) || ch.min)} />
              <div className="row">
                <span className="muted grow">Budget, from {co.name}’s {money(co.cash)}</span>
                <span className="muted">$</span>
                <input className="field narrow" placeholder={String(ch.min)} value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ''))} />
              </div>
            </>
          )}
        </>
      )}
      {tab === 'history' && (
        <div className="col">
          {history.map((r) => (
            <Result key={r.id} r={r} />
          ))}
          {!history.length && <Empty>No campaigns yet.</Empty>}
        </div>
      )}
      {result && tab !== 'history' && <Result r={result} />}
    </div>
  )
}

export function YcApp() {
  const co = useUi((s) => s.company)
  const yc = useUi((s) => s.fta.yc)
  const [busy, run] = useAct()
  const [app, setApp] = useState('')
  const apps = useDrafts(co && !yc ? 'yc_app' : null)
  useEffect(() => {
    if (co) void net.act('yc_status', {}).then((r) => r.ok && setUi((s) => ({ fta: { ...s.fta, yc: r.data as YcView | null } })))
  }, [co?.id])
  useEffect(() => {
    if (co && !app) setApp(`${co.name}: ${co.oneLiner}. ${co.users ? `${co.users.toLocaleString('en-US')} users` : 'Pre-launch'}${co.mrr ? `, ${money(co.mrr)} MRR` : ''}. Team of ${co.founders.length + co.employees.length}. `)
  }, [co?.id])
  if (!co) return <Empty>Y Combinator funds companies. Pitch your idea first.</Empty>
  const t = co.thesis
  const answer = async (text: string) => {
    const r = await run<YcView>('yc_answer', { text }, true)
    if (r.ok) setUi((s) => ({ fta: { ...s.fta, yc: r.data } }))
  }
  return (
    <div className="col">
      <div className="hero yc-hero">
        <b>{co.name}</b>
        <span>
          {archetypeOf(co.archetype).name} · idea {t.score}/100 · sells to {t.customer}
        </span>
      </div>
      {!yc && (
        <>
          <span className="muted">$500K for 7%. Ten minutes on video with two partners. Be specific and true.</span>
          <Composer
            placeholder="What you’re building, who for, traction, why you."
            cta="Apply"
            rows={5}
            min={40}
            busy={busy}
            value={app}
            setValue={setApp}
            options={apps}
            onSubmit={async (text) => {
              const r = await run<YcView>('yc_apply', { app: text }, true)
              if (!r.ok) return false
              setUi((s) => ({ fta: { ...s.fta, yc: r.data } }))
            }}
          />
        </>
      )}
      {yc && (
        <>
          <div className="row">
            <b className="grow">{yc.batch} interview</b>
            {yc.status === 'interview' && (
              <span className="tag">
                Question {yc.asked}/{yc.total}
              </span>
            )}
            {yc.status === 'accepted' && <span className="tag green">Accepted{yc.funded ? ' · $500K' : ''}</span>}
            {yc.status === 'rejected' && <span className="tag red">Not this batch</span>}
          </div>
          <Thread lines={yc.transcript.map((l) => ({ mine: l.who === 'you', name: l.name, text: l.text }))} busy={busy} typing="The partners are conferring" placeholder="Your answer…" onSend={(text) => void answer(text)} disabled={yc.status !== 'interview'} options={yc.choices ?? []} />
          {yc.feedback && <div className="note">{yc.feedback}</div>}
          {yc.status === 'rejected' && <span className="muted">Apply again {untilLabel(yc.retryAt)}.</span>}
        </>
      )}
      <h3>Your thesis</h3>
      <div className="thesis">
        <span>“{t.critique}”</span>
        <span className="muted">Who to find: {t.idealCustomer}</span>
        <span className="muted">Opening line: “{t.pitchHook}”</span>
      </div>
    </div>
  )
}

const NEWS_TAG: Record<string, string> = { raise: 'Funding', launch: 'Launch', ipo: 'IPO', dead: 'Shutdown', lawsuit: 'Legal', hire: 'Hiring', world: 'City', jail: 'Crime', rival: 'Rivals' }

export function NewsApp() {
  const news = useUi((s) => s.news)
  const board = useUi((s) => s.board)
  const mine = useUi((s) => s.me?.companyId)
  const [tab, setTab] = useState<'news' | 'board'>('news')
  return (
    <div className="col">
      <Tabs tabs={[['news', 'Latest'], ['board', 'Leaderboard']] as const} on={tab} set={setTab} />
      {tab === 'news' && (
        <div className="news">
          {news
            .slice()
            .reverse()
            .map((n, i) => (
              <div key={i} className={`headline${i === 0 ? ' top' : ''}`}>
                <span className="tag">{NEWS_TAG[n.kind] ?? 'News'}</span>
                <b>{n.text}</b>
                <span className="muted small">Day {n.day}</span>
              </div>
            ))}
          {!news.length && <Empty>Quiet day in tech. Make some news.</Empty>}
        </div>
      )}
      {tab === 'board' && (
        <div className="list">
          {board.map((r, i) => (
            <div key={r.id} className={`item${r.id === mine ? ' mine' : ''}`}>
              <b className="rank">{i + 1}</b>
              <div className="name">
                <b>
                  {r.name} <span className="tag">{archetypeOf(r.archetype).name}</span>
                </b>
                <span className="muted">
                  {r.founders.join(', ')} · {r.employees} people · MRR {money(r.mrr)}
                </span>
              </div>
              <span className="price">{money(r.valuation)}</span>
            </div>
          ))}
          {!board.length && <Empty>Nobody yet. Be first.</Empty>}
        </div>
      )}
      <Stats>
        <Stat label="Companies" value={board.length} />
        <Stat label="Top valuation" value={money(board[0]?.valuation ?? 0)} tone="gold" />
      </Stats>
    </div>
  )
}
