// Talking to someone: their latest words front and centre, the model's suggested replies as
// buttons (one tap says it; "Other…" types your own), and the moves that matter (ask for a job,
// offer one, pitch, ask for money). Offers they make show up right here to accept.
import { useEffect, useMemo, useRef, useState } from 'react'
import { pixToDataUrl } from '../../engine/art/canvas'
import { paintPortrait } from '../../engine/art/people'
import { money } from '../game'
import { getUi, NONE, setUi, useUi } from '../store'
import { act, openApp } from './act'
import { Choices } from './apps/kit'
import { negotiate } from './apps/negotiate'
import { game } from './GameView'
import { SellCard } from './Sell'

const offerLine = (kind: string, amount: number, terms: number) =>
  kind === 'invest' ? `Invests ${money(amount)} at ${money(terms)} post` : kind === 'buy' ? `Buys for ${money(amount)}/mo` : kind === 'hire' ? `Joins for ${money(amount)}/yr + ${terms}%` : kind === 'job' ? `Job: ${money(amount)}/hour` : kind === 'loan' ? `Lends ${money(amount)} at ${terms}%` : money(amount)

export function Dialog() {
  const d = useUi((s) => s.dialog)
  const co = useUi((s) => s.company)
  const offers = useUi((s) => s.me?.offers ?? NONE)
  const [text, setText] = useState('')
  const [hiring, setHiring] = useState(false)
  const [salary, setSalary] = useState('')
  const [equity, setEquity] = useState('0.5')
  const [busy, setBusy] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const sayRef = useRef<HTMLDivElement>(null)
  const portrait = useMemo(() => (d ? pixToDataUrl(paintPortrait(d.npc.look), 4) : ''), [d?.key])
  useEffect(() => {
    logRef.current?.scrollTo(0, 1e6)
  }, [d?.turns.length])
  useEffect(() => {
    const b = bodyRef.current
    if (!b) return
    const last = d?.turns[d.turns.length - 1]
    if (last?.who === 'npc' && sayRef.current) {
      const top = sayRef.current.getBoundingClientRect().top - b.getBoundingClientRect().top + b.scrollTop - 8
      b.scrollTop = Math.max(0, top)
    } else {
      b.scrollTop = b.scrollHeight
    }
  }, [d?.turns.length, d?.key])
  useEffect(() => {
    setHiring(false)
    setText('')
  }, [d?.key])
  if (!d) return null
  const n = d.npc
  const first = n.name.split(' ')[0]
  const say = (t: string) => {
    if (!t.trim()) return
    void game?.say(t)
    setText('')
  }
  const system = (line: string) => {
    const cur = getUi().dialog
    if (cur?.key === d.key) setUi({ dialog: { ...cur, turns: [...cur.turns, { who: 'system', text: line }] } })
  }
  const run = async (name: string, args: Record<string, unknown>) => {
    setBusy(true)
    const r = await act(name, args, true)
    setBusy(false)
    if (r.msg) system(r.msg)
    return r
  }
  const ask = n.hire?.salary ?? Math.round((70_000 + n.seniority * 30_000 + n.smarts * 3_000) / 5_000) * 5_000
  const lastNpc = [...d.turns].reverse().find((t) => t.who === 'npc')
  const at = lastNpc ? d.turns.lastIndexOf(lastNpc) : -1
  const history = at > 0 ? d.turns.slice(0, at) : []
  const after = d.turns.slice(at + 1)
  const theirs = offers.filter((o) => o.from.key === d.key)
  return (
    <div className="dialog-wrap">
      <div className="box dialog" onKeyDown={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          <img className="portrait pix" src={portrait} alt="" />
          <div className="who">
            <b className="nm">{d.known ? n.name : 'Stranger'}</b>
            <span className="muted">{d.known ? `${n.title} · ${n.age}` : 'Ask who they are'}</span>
            {d.known && (
              <span className="meters">
                {d.trust !== undefined && <Gauge label="Trust" v={d.trust} />}
                {d.interest !== undefined && <Gauge label="Interest" v={d.interest} />}
                {n.investor && <span className="tag gold">Investor</span>}
                {n.hire?.open && <span className="tag green">Open to work</span>}
                {n.buyer?.decider && n.seniority >= 2 && <span className="tag">Decision maker</span>}
              </span>
            )}
          </div>
          <button className="x" onClick={() => game?.closeDialog()} aria-label="Close">
            ×
          </button>
        </div>
        <div className="dialog-body scroll" ref={bodyRef}>
          <SellCard npc={d.key} investor={!!n.investor} />
          {history.length > 0 && (
            <div className="dialog-log scroll" ref={logRef}>
              {history.map((t, i) => (
                <div key={i} className={`turn ${t.who}`}>
                  {t.who === 'player' ? `You: ${t.text}` : t.text}
                </div>
              ))}
            </div>
          )}
          <div className="dialog-say" ref={sayRef}>
            {d.busy && !lastNpc ? <span className="typing">{first} is thinking</span> : <q>{lastNpc?.text}</q>}
          </div>
        {after.map((t, i) => (
          <div key={i} className={`turn ${t.who}`}>
            {t.who === 'player' ? `You: ${t.text}` : t.text}
          </div>
        ))}
        {d.busy && lastNpc && <div className="turn muted typing">{d.known ? `${first} is thinking` : 'They’re thinking'}</div>}
        {d.evidence && (
          <div className="evidence">
            {co && co.product.version >= 1 ? (
              <>
                <span>They want traction: users, revenue or a customer who vouches for you.</span>
                <button className="btn small ghost" onClick={() => openApp(co.product.launchDay === null ? 'producthunt' : 'linkedin')}>
                  {co.product.launchDay === null ? 'Launch it' : 'Find customers'}
                </button>
              </>
            ) : (
              <>
                <span>They want proof: build a demo first.</span>
                <button className="btn small ghost" onClick={() => openApp('claude')}>
                  Claude Code
                </button>
              </>
            )}
          </div>
        )}
        {theirs.map((o) => (
          <div key={o.id} className="offer-card">
            <span>{offerLine(o.kind, o.amount, o.terms)}</span>
            <button
              className="btn small green"
              onClick={async () => {
                const r = await act('offer', { id: o.id, answer: 'accept' }, true)
                system(r.msg ?? (r.ok ? 'Done.' : 'That didn’t work.'))
              }}
            >
              Accept
            </button>
            {(o.kind === 'buy' || o.kind === 'invest' || o.kind === 'hire') && (
              <button className="btn small ghost" onClick={() => void negotiate(o.kind === 'buy' ? 'contract' : o.kind === 'invest' ? 'invest' : 'hire', o.id, o.from.name)}>
                Negotiate
              </button>
            )}
            <button className="btn small ghost" onClick={() => void act('offer', { id: o.id, answer: 'decline' }, true)}>
              Decline
            </button>
          </div>
        ))}
        <Choices
          options={d.choices}
          busy={d.busy}
          onPick={say}
          other={
            <div className="row">
              <input
                className="field grow"
                placeholder={`Say anything to ${d.known ? first : 'them'}…`}
                value={text}
                maxLength={600}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') say(text)
                }}
                autoFocus
              />
              <button className="btn" disabled={d.busy || !text.trim()} onClick={() => say(text)}>
                Say
              </button>
            </div>
          }
        />
        <div className="moves">
          {co && n.investor && (
            <button
              className="move on"
              disabled={d.busy || busy}
              onClick={async () => {
                const r = await act('tycoon_pitch', { investor: d.key }, true)
                const cur = getUi().dialog
                if (cur && r.msg) setUi({ dialog: { ...cur, turns: [...cur.turns, { who: 'system', text: r.msg }] } })
              }}
            >
              Ask them to invest
            </button>
          )}
          <button className="move" disabled={d.busy || busy} onClick={() => say(co ? `Let me pitch you ${co.name}: ${co.oneLiner}` : 'Can I pitch you my startup idea?')}>
            Pitch
          </button>
          <button className="move" disabled={d.busy || busy} onClick={() => say(co ? `Would you put some money into ${co.name}? Even a small check helps.` : 'Could you spare some cash to help me get started?')}>
            Ask for money
          </button>
          <button className="move" disabled={d.busy || busy} onClick={() => void run('ask_job', { npc: d.key })}>
            Ask for a job
          </button>
          {co && !n.investor && (
            <button
              className={`move${hiring ? ' on' : ''}`}
              disabled={d.busy || busy}
              onClick={() => {
                setSalary(String(ask))
                setHiring(!hiring)
              }}
            >
              Offer a job
            </button>
          )}
          {d.known && n.investor && (
            <button
              className="move"
              disabled={d.busy || busy}
              onClick={async () => {
                setUi({ fade: 'Dinner at Benu: a tasting menu and a long talk…' })
                await new Promise((r) => setTimeout(r, 1800))
                const r = await act<{ trust: number }>('dinner', { npc: d.key }, true)
                setUi({ fade: null })
                const cur = getUi().dialog
                if (cur) setUi({ dialog: { ...cur, trust: r.ok ? r.data.trust : cur.trust, turns: [...cur.turns, { who: 'system', text: r.msg ?? '' }] } })
              }}
            >
              Dinner ($760)
            </button>
          )}
        </div>
        {hiring && (
          <div className="row hire-row">
            <span>Salary</span>
            <input className="field" value={salary} onChange={(e) => setSalary(e.target.value.replace(/\D/g, ''))} />
            <span>Equity %</span>
            <input className="field narrow" value={equity} onChange={(e) => setEquity(e.target.value.replace(/[^\d.]/g, ''))} />
            <button
              className="btn small"
              disabled={busy}
              onClick={async () => {
                const r = await run('hire_now', { npc: d.key, salary: Number(salary), equity: Number(equity) })
                if (r.ok) setHiring(false)
              }}
            >
              Hire {first}
            </button>
            <span className="muted">They’ll want about {money(ask)}.</span>
          </div>
        )}
        </div>
      </div>
    </div>
  )
}

function Gauge({ label, v }: { label: string; v: number }) {
  return (
    <span className="gauge" title={`${label} ${Math.round(v)}/100`}>
      {label}
      <span className="ch-bar">
        <i style={{ width: `${Math.max(0, Math.min(100, v))}%` }} />
      </span>
    </span>
  )
}
