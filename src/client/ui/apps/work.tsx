// The company's tools: Slack (each employee is a chat; delegate in plain words, or tap a ready
// errand, and watch it run), Claude Code (tap or prompt what to build, fast-forward it) and
// Strava (runs and Midnight Runners).
import { useEffect, useMemo, useState } from 'react'
import type { AgentLive, AgentStep, Candidate, SlackMsg } from '../../../shared/fta'
import { money } from '../../game'
import { net } from '../../net'
import { setUi, useUi } from '../../store'
import { setPlay, usePlay } from '../play/state' // play: a click on a walking employee opens their chat
import { midnightRunners } from '../../runners'
import { openApp, skipConfirmed, untilLabel, useAct, waymo } from '../act'
import { Bar, Composer, Empty, Stat, Stats, Tabs, Thread, useDrafts } from './kit'
import { negotiate } from './negotiate'
import { Face } from './social'
import { TeamPage } from './depth'
import { Thumb, thumbs } from '../thumbs'
import { CityMap, fitView, type MapPin, type MapView, startView } from '../CityMap'
import type { MrLive, StravaView } from '../../../shared/fta'

const stepLabel = (s: AgentStep) => {
  switch (s.tool) {
    case 'go_to':
      return `Go to ${s.place ?? 'a place'}`
    case 'buy':
      return `Buy ${s.qty && s.qty > 1 ? `${s.qty} × ` : ''}${s.item ?? 'supplies'}`
    case 'talk_to':
      return `Talk to ${s.role ?? 'someone'}`
    case 'sell_to':
      return `Sell to ${s.role ?? 'a customer'}`
    case 'recruit':
      return `Recruit ${s.role ?? 'a hire'}`
    case 'build':
      return `Build ${s.text ?? 'a feature'}`
    case 'fix':
      return `Fix ${s.text ?? 'a bug'}`
    case 'post_x':
      return 'Post on X'
    case 'campaign':
      return `Run ${s.channel?.replace(/_/g, ' ') ?? 'a campaign'}`
    case 'research':
      return `Research ${s.text ?? ''}`.trim()
    case 'hack':
      return `Hack ${s.target?.replace(/_/g, ' ') ?? 'a target'}`
    case 'report':
      return 'Report back'
  }
}

// ---------------------------------------------------------------- Slack

interface SlackRow {
  key: string
  name: string
  title: string
  last: SlackMsg | null
}

/** The team page's channel id in the sidebar. */
const TEAM = '#team'

export function SlackApp() {
  const co = useUi((s) => s.company)
  const agents = useUi((s) => s.fta.agents)
  const candidates = useUi((s) => s.fta.candidates)
  const pushed = useUi((s) => s.fta.slack)
  const [list, setList] = useState<SlackRow[] | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const want = usePlay((s) => s.slackWith)
  useEffect(() => {
    if (!want) return
    setPick(want)
    setPlay({ slackWith: null })
  }, [want])
  useEffect(() => {
    if (!co) return
    void net.act('slack_list', {}).then((r) => setList(r.ok ? (r.data as { employees: SlackRow[] }).employees : []))
  }, [co?.employees.length])
  if (!co) return <Empty>No company, no Slack. Pitch your idea first.</Empty>
  const sel = pick ?? list?.[0]?.key ?? null
  return (
    <div className="slack">
      <aside className="slack-side">
        <b className="ws">{co.name}</b>
        <button className={`slack-chan${sel === TEAM ? ' on' : ''}`} onClick={() => setPick(TEAM)}>
          <span className="grow">
            <b># team</b>
            <span className="muted small"> roles, desks, office</span>
          </span>
        </button>
        <span className="muted small">Team</span>
        {list?.map((e) => {
          const a = agents.find((x) => x.key === e.key)
          const last = pushed[e.key]?.at(-1) ?? e.last
          return (
            <button key={e.key} className={`slack-chan${sel === e.key ? ' on' : ''}`} onClick={() => setPick(e.key)}>
              <i className={`presence ${a?.status ?? 'idle'}`} />
              <span className="grow">
                <b>{e.name.split(' ')[0]}</b>
                <span className="muted small"> {a?.status === 'idle' || !a ? e.title : a.doing}</span>
              </span>
              {last && last.from === 'them' && <span className="dot" />}
            </button>
          )
        })}
        {list && !list.length && <span className="muted small">Nobody yet.</span>}
        <Candidates list={candidates} />
        <button className="btn ghost small" onClick={() => openApp('linkedin')}>
          Find people on LinkedIn
        </button>
      </aside>
      <section className="slack-main">{sel === TEAM ? <TeamPage /> : sel ? <Channel key={sel} employee={sel} agent={agents.find((a) => a.key === sel) ?? null} /> : <Empty>Hire someone, then tell them what to do in plain words: “go sell to three cafes in Bishop Arts”.</Empty>}</section>
    </div>
  )
}

function Candidates({ list }: { list: Candidate[] }) {
  const [busy, run] = useAct()
  if (!list.length) return null
  return (
    <>
      <span className="muted small">Ready to join</span>
      {list.map((c) => (
        <div key={c.key} className="cand">
          <Face look={c.look} id={c.key} size={28} />
          <span className="grow">
            <b>{c.name.split(' ')[0]}</b>
            <span className="muted small">
              {' '}
              {c.level ?? c.as} · {c.hourly ? `$${c.hourly}/h, ${c.hours}h/wk` : `${money(c.salary)}/yr`}
            </span>
          </span>
          <button className="btn small ghost" onClick={() => void negotiate('hire', c.key, c.as)} title="Negotiate salary and equity">
            $
          </button>
          <button className="btn small green" disabled={busy} onClick={() => void run('hire', { key: c.key })}>
            Hire
          </button>
        </div>
      ))}
    </>
  )
}

function Channel({ employee, agent }: { employee: string; agent: AgentLive | null }) {
  const pushed = useUi((s) => s.fta.slack[employee])
  const co = useUi((s) => s.company)
  const [base, setBase] = useState<SlackMsg[]>([])
  const [busy, setBusy] = useState(false)
  const [delegate, setDelegate] = useState(true)
  const [budget, setBudget] = useState('500')
  const [, run] = useAct()
  const [sent, setSent] = useState(0)
  const ideas = useDrafts(delegate ? 'delegate' : 'slack', { employee }, sent)
  useEffect(() => {
    void net.act('slack_history', { employee }).then((r) => r.ok && setBase((r.data as { thread: SlackMsg[] }).thread))
  }, [employee])
  const thread = useMemo(() => {
    const seen = new Set(base.map((m) => `${m.at}|${m.text}`))
    return [...base, ...(pushed ?? []).filter((m) => !seen.has(`${m.at}|${m.text}`))]
  }, [base, pushed])
  const e = co?.employees.find((x) => x.key === employee)
  const send = async (text: string) => {
    setBusy(true)
    const r = await net.act(delegate ? 'delegate' : 'slack', { employee, text, budget: delegate ? Number(budget) || 0 : undefined })
    setBusy(false)
    if (r.ok) setSent((n) => n + 1)
    if (r.ok && (r.data as { thread?: SlackMsg[] }).thread) setBase((r.data as { thread: SlackMsg[] }).thread)
  }
  return (
    <div className="col fill">
      <div className="agent-head">
        <Face look={e?.look ?? agent?.look} id={employee} size={44} />
        <div className="col tight grow">
          <b>{e?.name ?? agent?.name}</b>
          <span className="muted">
            {e?.title} · speed {agent?.stats.speed ?? '?'} · honesty {agent?.stats.honesty ?? '?'} · loyalty {agent?.stats.loyalty ?? '?'}
          </span>
        </div>
        {agent?.task && (
          <button className="btn ghost small" onClick={() => void run('agent_stop', { employee })}>
            Stop
          </button>
        )}
      </div>
      {agent && (
        <div className="row small">
          <span className={`tag ${agent.morale < 35 ? 'red' : agent.morale >= 70 ? 'green' : ''}`}>Morale {agent.morale}</span>
          {agent.moraleWhy && <span className="muted grow">{agent.moraleWhy}</span>}
          {agent.oneOnOne === 'open' ? (
            <span className="tag">1:1 in progress</span>
          ) : (
            <button className={`btn small ${agent.oneOnOne === 'due' ? '' : 'ghost'}`} onClick={() => void run('one_on_one', { employee })}>
              {agent.oneOnOne === 'due' ? '1:1 due' : '1:1'}
            </button>
          )}
        </div>
      )}
      {agent?.offer && (
        <div className="note row">
          <span className="grow">
            {agent.offer.rival} offered {money(agent.offer.salary)}/yr. Decide {untilLabel(agent.offer.until)}.
          </span>
          <button className="btn small green" onClick={() => void run('match_offer', { employee })}>
            Match
          </button>
        </div>
      )}
      {agent?.task && (
        <div className="task">
          <div className="row">
            <b className="grow">“{agent.task}”</b>
            <span className="muted small">{Math.round(agent.progress * 100)}%</span>
          </div>
          <Bar v={agent.progress * 100} />
          <span className="muted">
            {agent.doing}
            {agent.dest ? ` · ${agent.dest.name}` : ''}
            {agent.queued ? ` · ${agent.queued} queued` : ''}
          </span>
          <ol className="steps">
            {agent.steps.map((s, i) => (
              <li key={i} className={i < agent.step ? 'done' : i === agent.step ? 'now' : ''}>
                {stepLabel(s)}
              </li>
            ))}
          </ol>
          {agent.dest && (
            <button className="btn ghost small" onClick={() => void (agent.dest!.building ? waymo({ to: 'building', id: agent.dest!.building, label: agent.dest!.name }) : waymo({ to: 'place', x: agent.dest!.x, y: agent.dest!.y, label: agent.dest!.name }))}>
              Waymo to {agent.name.split(' ')[0]}
            </button>
          )}
        </div>
      )}
      <Thread
        lines={thread.map((m) => ({ mine: m.from === 'you', name: m.name, text: m.text }))}
        busy={busy}
        typing={`${(e?.name ?? 'They').split(' ')[0]} is typing`}
        placeholder={delegate ? 'Tell them what to do: “sell to three cafes in Bishop Arts”' : 'Chat…'}
        options={ideas}
        onSend={(t) => void send(t)}
        footer={
          <div className="row small">
            <Tabs tabs={[['do', 'Delegate'], ['chat', 'Chat']] as const} on={delegate ? 'do' : 'chat'} set={(t) => setDelegate(t === 'do')} />
            {delegate && (
              <>
                <span className="muted">Budget $</span>
                <input className="field narrow" value={budget} onChange={(ev) => setBudget(ev.target.value.replace(/\D/g, ''))} />
              </>
            )}
          </div>
        }
      />
    </div>
  )
}

// ---------------------------------------------------------------- Claude Code

export function ClaudeApp() {
  const co = useUi((s) => s.company)
  const product = useUi((s) => s.fta.product)
  const [busy, run] = useAct()
  const [reply, setReply] = useState<string | null>(null)
  const [tab, setTab] = useState<'build' | 'features' | 'changelog'>('build')
  const [built, setBuilt] = useState(0)
  const asks = useDrafts(co ? 'build' : null, {}, built)
  useEffect(() => {
    if (co) void net.act('cc_status', {}).then((r) => r.ok && setUi((s) => ({ fta: { ...s.fta, product: r.data as typeof product } })))
  }, [co?.id])
  if (!co) return <Empty>Claude Code needs a repo: pitch your idea first.</Empty>
  if (!product) return <Empty>Opening the terminal…</Empty>
  const job = product.job
  return (
    <div className="col claude">
      <Stats>
        <Stat label="Release" value={product.release} />
        <Stat label="Quality" value={`${Math.round(co.product.quality)}/100`} tone={co.product.quality >= 60 ? 'good' : undefined} />
        <Stat label="Tech debt" value={`${Math.round(product.debt)}/100`} tone={product.debt > 60 ? 'bad' : undefined} />
        <Stat label="Open bugs" value={product.bugs.length} tone={product.bugs.length ? 'bad' : undefined} />
      </Stats>
      <div className="term">
        {reply && <div className="term-out">{reply}</div>}
        <div className="term-in">
        <span className="prompt-sign">&gt;</span>
        <Composer
          placeholder="What should we build? “Add Stripe checkout”, “fix the login bug”, “make onboarding one screen”"
          cta="Build it"
          rows={2}
          min={6}
          busy={busy}
          options={asks}
          onSubmit={async (text) => {
            const r = await run<{ etaHours: number; model?: string | null }>('cc_prompt', { text }, true)
            if (!r.ok) {
              setReply(r.msg ?? 'That didn’t work.')
              return false
            }
            setReply(`${r.msg ?? 'On it.'} About ${r.data.etaHours}h of work.`)
            setBuilt((n) => n + 1)
          }}
        />
        </div>
      </div>
      {job ? (
        <div className="task">
          <div className="row">
            <b className="grow">
              {job.title} <span className="tag">{job.kind}</span>
            </b>
            <span className="muted small">
              {Math.round(job.done * 10) / 10} of {job.hours}h · {Math.round(product.eta)}h left
            </span>
          </div>
          <Bar v={(job.done / Math.max(0.1, job.hours)) * 100} />
          {co.product.version < 1 && job.kind === 'feature' && <span className="small gold">v1 goes live when this ships.</span>}
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => void skipConfirmed('cc_skip')}>
              Fast-forward
            </button>
            <button className="btn ghost small" disabled={busy} onClick={() => void run('cc_cancel', { id: job.id })}>
              Cancel
            </button>
            <span className="muted small">Skipping ahead pays those hours’ costs.</span>
          </div>
          {product.queue.map((q) => (
            <div key={q.id} className="muted small">
              Next: {q.title}
            </div>
          ))}
        </div>
      ) : (
        <Empty>{co.product.version < 1 ? 'Nothing building. Prompt a feature above: v1 goes live when it ships.' : 'Nothing building. Prompt a feature above.'}</Empty>
      )}
      <Tabs tabs={[['build', `Bugs (${product.bugs.length})`], ['features', `Features (${product.features.length})`], ['changelog', 'Changelog']] as const} on={tab} set={setTab} />
      {tab === 'build' && (
        <div className="list">
          {product.bugs.map((b) => (
            <div key={b.id} className="item">
              <span className={`sev s${b.severity}`}>S{b.severity}</span>
              <div className="name">{b.title}</div>
            </div>
          ))}
          {!product.bugs.length && <Empty>No known bugs.</Empty>}
        </div>
      )}
      {tab === 'features' && (
        <div className="list">
          {product.features.map((f) => (
            <div key={f.name} className="item">
              <div className="name">
                <b>{f.name}</b>
                <span className="muted">
                  {f.desc} · {f.v}
                </span>
              </div>
            </div>
          ))}
          {!product.features.length && <Empty>Nothing shipped yet.</Empty>}
        </div>
      )}
      {tab === 'changelog' && (
        <div className="col">
          {product.changelog
            .slice()
            .reverse()
            .map((c) => (
              <div key={c.v} className="changelog">
                <b>{c.v}</b>
                {c.lines.map((l, i) => (
                  <span key={i}>· {l}</span>
                ))}
              </div>
            ))}
          {!product.changelog.length && <Empty>No releases yet.</Empty>}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- Strava

/** Runs on the map: the club meeting spots, Midnight Runners' stops, and the route you're on. */
function RunMap({ strava, mr }: { strava: StravaView; mr: MrLive | null }) {
  const [view, setView] = useState<MapView>(() => fitView([...(strava.active?.route ?? []).map(([x, y]) => ({ x, y })), ...strava.schedule.map((r) => r.spot), ...(mr?.stops ?? [])]) ?? startView(1.4))
  const route = strava.active?.route?.length ? strava.active.route : mr?.stops.length ? mr.stops.map((s) => [s.x, s.y] as [number, number]) : null
  const pins: MapPin[] = [
    ...strava.schedule.filter((r) => r.kind === 'club').map((r) => ({ id: r.id, x: r.spot.x, y: r.spot.y, kind: 'place' as const, icon: 'energy' as const, chip: r.label.split(' ').slice(1).join(' '), label: `${r.club} · ${r.km} km · ${r.spot.name}` })),
    ...(mr?.stops ?? []).map((st, i) => ({ id: `mr|${i}`, x: st.x, y: st.y, kind: 'meeting' as const, chip: `${i + 1}`, label: `Midnight Runners stop ${i + 1}: ${st.name}` })),
  ]
  return <CityMap view={view} setView={setView} pins={pins} path={route} hint={strava.active ? `${strava.active.name}: your route` : mr ? 'Midnight Runners route' : 'Run clubs'} className="run-map" />
}

export function StravaApp() {
  const strava = useUi((s) => s.fta.strava)
  const mr = useUi((s) => s.fta.mr)
  const [busy, run] = useAct()
  useEffect(() => {
    void net.act('strava', {}).then((r) => r.ok && setUi((s) => ({ fta: { ...s.fta, strava: r.data as typeof strava } })))
    void net.act('mr_status', {}).then((r) => r.ok && setUi((s) => ({ fta: { ...s.fta, mr: (r.data as { mr: typeof mr }).mr } })))
  }, [])
  if (!strava) return <Empty>Loading…</Empty>
  const active = strava.active
  return (
    <div className="col">
      <Stats>
        <Stat label="Fitness" value={strava.fitness} />
        <Stat label="km run" value={Math.round(strava.km)} />
        <Stat label="Runs" value={strava.runs} />
        <Stat label="Kudos" value={strava.kudos} tone="gold" />
      </Stats>
      <RunMap strava={strava} mr={mr} />
      <div className="mr-card">
        <div className="row">
          <b className="grow">Midnight Runners</b>
          {mr && <span className="tag gold">{mr.phase === 'gathering' ? `Starts ${untilLabel(mr.startAt)}` : mr.phase}</span>}
        </div>
        {mr ? (
          <>
            <span>{mr.msg}</span>
            <span className="muted small">
              {mr.runners} runners · {mr.stops.map((s) => s.name).join(' → ')}
            </span>
            {mr.playlist.length > 0 && <span className="muted small">Playlist: {mr.playlist.slice(0, 3).join(', ')}</span>}
            <div className="row">
              <button className="btn" disabled={busy || mr.phase === 'finished'} onClick={() => void midnightRunners.join()}>
                Join the run
              </button>
              <button className="btn ghost small" disabled={busy} onClick={() => void run('mr_checkin')}>
                Check in
              </button>
              <button className="btn ghost small" disabled={busy} onClick={() => void midnightRunners.leave()}>
                Leave
              </button>
              {mr.stops[mr.stop] && (
                <button className="btn ghost small" onClick={() => void waymo({ to: 'place', x: mr.stops[mr.stop]!.x, y: mr.stops[mr.stop]!.y, label: mr.stops[mr.stop]!.name })}>
                  Waymo to the crowd
                </button>
              )}
            </div>
          </>
        ) : (
          <span className="muted">A hundred runners and a speaker, every other evening at 6 PM.</span>
        )}
      </div>
      {active && (
        <div className="task">
          <b>
            {active.name} · {active.km} km
          </b>
          <span className="muted">Ends {untilLabel(active.endsAt)}. Stay with the pack.</span>
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => void run('run_finish')}>
              Finish
            </button>
            <button className="btn ghost small" disabled={busy} onClick={() => void run('run_quit')}>
              Quit
            </button>
          </div>
        </div>
      )}
      <h3>Run clubs</h3>
      <div className="list">
        {strava.schedule.map((s) => (
          <div key={s.id} className="item">
            <Thumb spec={thumbs.aerial(s.spot.x, s.spot.y, 'map', 64)} w={84} h={56} />
            <div className="name">
              <b>{s.club}</b>
              <span className="muted">
                {s.label} · {s.km} km · {s.pace} · {s.size} runners · {s.spot.name}
              </span>
            </div>
            {s.kind === 'club' && (
              <>
                <button className="btn ghost small" onClick={() => void (s.spot.building ? waymo({ to: 'building', id: s.spot.building, label: s.spot.name }) : waymo({ to: 'place', x: s.spot.x, y: s.spot.y, label: s.spot.name }))}>
                  Go
                </button>
                <button className="btn small" disabled={busy} onClick={() => void run('run_join', { session: s.id })}>
                  Join
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      {strava.log.length > 0 && (
        <>
          <h3>Your runs</h3>
          {strava.log.slice(0, 5).map((l, i) => (
            <div key={i} className="muted small">
              {l.name} · {l.km} km · {l.kudos} kudos
            </div>
          ))}
        </>
      )}
    </div>
  )
}
