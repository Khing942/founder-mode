// Negotiating: a chat with whoever holds the price (a landlord, a hire, a customer, an investor),
// the list price against their current offer, quick moves to tap (the numbers, and a line or two
// the server suggests; "Other…" types your own), Accept, and every other open offer of the same
// kind next to it, so you can play them against each other. The four calls below are the whole
// contract with the server's negotiation module.
import { useState } from 'react'
import { money } from '../../game'
import { net } from '../../net'
import { getUi, type Negotiation, type NegKind, setUi, toast, upsertNeg, useUi } from '../../store'
import { Face } from './social'

// ---------------------------------------------------------------- the contract

/** The server writes the player's lines as `me`; this panel reads them as `you`. */
export function normNeg<T extends { thread?: { who: string }[] }>(d: T | null | undefined): T | null {
  if (!d) return null
  if (Array.isArray(d.thread)) d.thread = d.thread.map((l) => (l.who === 'me' ? { ...l, who: 'you' } : l))
  return d
}

/** Replies may be the whole thread, or { thread } / { threads }: take either. */
function asNeg(data: unknown, prev?: Negotiation): Negotiation | null {
  const d = normNeg(data as Partial<Negotiation> & { thread?: Negotiation['thread'] })
  if (!d) return null
  if (d.id) return { ...prev, ...d } as Negotiation
  if (prev && Array.isArray(d.thread)) return { ...prev, thread: d.thread, status: d.status ?? prev.status }
  return null
}

export async function negOpen(kind: NegKind, target: string, label?: string): Promise<Negotiation | null> {
  const r = await net.act('neg_open', { kind, target })
  if (!r.ok) {
    toast(r.msg ?? 'They’re not taking offers right now.', 'bad')
    return null
  }
  const n = asNeg(r.data)
  if (n) upsertNeg({ ...n, kind: n.kind ?? kind, target: n.target ?? target, label: n.label ?? label })
  return n
}

export async function negSay(id: string, text: string, offer?: number): Promise<boolean> {
  const prev = getUi().fta.negs[id]
  const r = await net.act('neg_say', { id, text, offer })
  if (!r.ok) {
    toast(r.msg ?? 'Not delivered.', 'bad')
    return false
  }
  const n = asNeg(r.data, prev)
  if (n) upsertNeg(n)
  return true
}

export async function negAccept(id: string): Promise<boolean> {
  const prev = getUi().fta.negs[id]
  const r = await net.act('neg_accept', { id })
  if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  if (!r.ok) return false
  upsertNeg({ ...prev!, ...(asNeg(r.data, prev) ?? {}), status: 'accepted' })
  return true
}

export async function negWalk(id: string): Promise<boolean> {
  const prev = getUi().fta.negs[id]
  const r = await net.act('neg_walk', { id })
  if (r.msg) toast(r.msg, r.ok ? 'info' : 'bad')
  if (!r.ok) return false
  upsertNeg({ ...prev!, ...(asNeg(r.data, prev) ?? {}), status: 'walked' })
  return true
}

export async function negList(kind?: NegKind): Promise<Negotiation[]> {
  const r = await net.act('neg_list', kind ? { kind } : {})
  if (!r.ok) return []
  const list = (Array.isArray(r.data) ? r.data : ((r.data as { threads?: Negotiation[] })?.threads ?? [])) as Negotiation[]
  for (const n of list) upsertNeg(normNeg(n)!)
  return list
}

/** Opens (or reopens) a negotiation and puts it on screen. */
export async function negotiate(kind: NegKind, target: string, label?: string): Promise<void> {
  const open = Object.values(getUi().fta.negs).find((n) => n.kind === kind && n.target === target && !closed(n))
  const n = open ?? (await negOpen(kind, target, label))
  if (n) setUi({ neg: n.id })
}

// ---------------------------------------------------------------- reading a thread

const closed = (n: Negotiation) => /accept|closed|signed|done|declin|walk/.test(n.status ?? '')
const UNIT: Record<NegKind, string> = { rent: '/mo', office: '/mo', hire: '/yr', contract: '/mo', invest: '' }
const WHAT: Record<NegKind, string> = { rent: 'Rent', office: 'Rent', hire: 'Salary', contract: 'Contract', invest: 'Valuation' }
/** Lower is better for you when you pay (rent, salary); higher when you're paid (contracts, valuation). */
const youPay = (k: NegKind) => k === 'rent' || k === 'office' || k === 'hire'

export const theirOffer = (n: Negotiation) => (n as { them?: number }).them ?? [...n.thread].reverse().find((l) => l.who !== 'you' && l.offer !== undefined)?.offer ?? n.ask
const yourOffer = (n: Negotiation) => [...n.thread].reverse().find((l) => l.who === 'you' && l.offer !== undefined)?.offer

function moves(n: Negotiation, others: Negotiation[]): { label: string; text: string; offer?: number }[] {
  const cur = theirOffer(n)
  const best = others.length ? (youPay(n.kind) ? Math.min(...others.map(theirOffer)) : Math.max(...others.map(theirOffer))) : null
  const pct = (f: number) => Math.round((cur * f) / (cur > 20_000 ? 1000 : 25)) * (cur > 20_000 ? 1000 : 25)
  const rival = best !== null ? `I have another offer at ${money(best)}${UNIT[n.kind]}.` : 'I’m talking to a few others too.'
  switch (n.kind) {
    case 'rent':
    case 'office':
      return [
        { label: 'Offer 15% less', text: `Would you take ${money(pct(0.85))} a month?`, offer: pct(0.85) },
        { label: 'Mention another offer', text: rival, offer: best !== null && best < cur ? best : undefined },
        { label: 'Ask about move-in deals', text: 'Any move-in deals? A free first month, or no deposit?' },
      ]
    case 'hire':
      return [
        { label: 'Offer 10% less', text: `Could you do ${money(pct(0.9))} with more equity?`, offer: pct(0.9) },
        // A real number: the server trades equity above their ask for salary.
        { label: 'Offer more equity', text: `I can add equity: ${Math.round((((n as { equity?: number }).equity ?? 0) + 1) * 4) / 4}% instead, for a little less cash.` },
        { label: 'Sell the mission', text: 'Here’s why this matters, and why now.' },
      ]
    case 'contract':
      return [
        { label: 'Ask 20% more', text: `It’s worth ${money(pct(1.2))} a month. Can you get there?`, offer: pct(1.2) },
        { label: 'Offer an annual deal', text: 'Sign for a year and I’ll hold this price.' },
        { label: 'Mention another customer', text: rival },
      ]
    case 'invest':
      return [
        { label: 'Ask for a higher valuation', text: `We’re raising at ${money(pct(1.25))}.`, offer: pct(1.25) },
        { label: 'Mention another term sheet', text: rival },
        { label: 'Show traction', text: 'Here are our real numbers this month.' },
      ]
  }
}

// ---------------------------------------------------------------- the panel

/** The negotiation on screen, over whatever app opened it. */
export function NegotiationPanel() {
  const id = useUi((s) => s.neg)
  const negs = useUi((s) => s.fta.negs)
  const n = id ? negs[id] : null
  const [text, setText] = useState('')
  const [offer, setOffer] = useState('')
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  if (!n) return null
  const others = Object.values(negs).filter((x) => x.kind === n.kind && x.id !== n.id && !closed(x))
  // They said yes: the number is set, and the only moves left are signing it or walking away.
  const agreed = n.status === 'agreed'
  const cur = agreed ? ([...n.thread].reverse().find((l) => l.who !== 'you' && l.offer !== undefined)?.offer ?? theirOffer(n)) : theirOffer(n)
  const mine = yourOffer(n)
  const done = closed(n)
  const send = async (t: string, o?: number) => {
    if (!t.trim() || busy) return
    setBusy(true)
    upsertNeg({ ...n, thread: [...n.thread, { who: 'you', text: t, offer: o }] })
    const ok = await negSay(n.id, t, o)
    setBusy(false)
    if (ok) {
      setText('')
      setOffer('')
    }
  }
  const close = () => setUi({ neg: null })
  const saving = youPay(n.kind) ? n.ask - cur : cur - n.ask
  return (
    <div className="modal-wrap neg-wrap" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="box neg" onKeyDown={(e) => e.stopPropagation()}>
        <div className="neg-head">
          <Face look={n.with.look} id={`neg|${n.id}`} size={56} />
          <div className="col tight grow">
            <b className="big">{n.with.name}</b>
            <span className="muted">
              {n.with.role}
              {n.label ? ` · ${n.label}` : ''}
            </span>
          </div>
          <button className="x" onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <div className="neg-prices">
          <div className="stat">
            <span>List price</span>
            <b>
              {money(n.ask)}
              <small>{UNIT[n.kind]}</small>
            </b>
          </div>
          <div className={`stat ${saving > 0 ? 'win' : ''}`}>
            <span>Their offer</span>
            <b>
              {money(cur)}
              <small>{UNIT[n.kind]}</small>
            </b>
            {saving > 0 && <em>{youPay(n.kind) ? `${money(saving)} less` : `${money(saving)} more`}</em>}
          </div>
          {mine !== undefined && (
            <div className="stat">
              <span>Your offer</span>
              <b>
                {money(mine)}
                <small>{UNIT[n.kind]}</small>
              </b>
            </div>
          )}
        </div>
        <div className="neg-body">
          <div className="thread-log scroll">
            {n.thread.map((l, i) => (
              <div key={i} className={`bubble ${l.who === 'you' ? 'me' : 'them'}`}>
                {l.text}
                {l.offer !== undefined && (
                  <span className="offer-chip">
                    {WHAT[n.kind]} {money(l.offer)}
                    {UNIT[n.kind]}
                  </span>
                )}
              </div>
            ))}
            {busy && <div className="bubble them typing">{n.with.name.split(' ')[0]} is typing</div>}
          </div>
          {others.length > 0 && (
            <aside className="neg-compare">
              <b className="small">Other offers</b>
              {[n, ...others]
                .sort((a, b) => (youPay(n.kind) ? theirOffer(a) - theirOffer(b) : theirOffer(b) - theirOffer(a)))
                .map((x, i) => (
                  <button key={x.id} className={`cmp${x.id === n.id ? ' on' : ''}`} onClick={() => setUi({ neg: x.id })}>
                    <span className="grow">
                      {i === 0 && <span className="tag green">Best</span>} {x.with.name}
                      {x.label && <span className="muted small"> · {x.label}</span>}
                    </span>
                    <b>
                      {money(theirOffer(x))}
                      {UNIT[x.kind]}
                    </b>
                  </button>
                ))}
            </aside>
          )}
        </div>
        {done ? (
          <div className="note">Deal closed{n.status ? `: ${n.status}` : ''}.</div>
        ) : agreed ? (
          <>
            <div className="note">
              {n.with.name.split(' ')[0]} agreed to {money(cur)}
              {UNIT[n.kind]}. Sign it, or walk away.
            </div>
            <div className="row">
              <button className="btn green big grow" disabled={busy} onClick={async () => (await negAccept(n.id)) && close()}>
                Accept {money(cur)}
                {UNIT[n.kind]}
              </button>
              <button className="btn ghost" disabled={busy} onClick={async () => (await negWalk(n.id)) && close()}>
                Walk away
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="opts">
              {[...moves(n, others), ...((n as { choices?: string[] }).choices ?? []).slice(0, 1).map((t) => ({ label: t, text: t, offer: undefined }))].map((m) => (
                <button key={m.label} className="opt" disabled={busy} onClick={() => void send(m.text, m.offer)}>
                  {m.text}
                </button>
              ))}
              <button className={`opt other${typing ? ' on' : ''}`} onClick={() => setTyping(!typing)}>
                Other…
              </button>
            </div>
            {typing && (
              <div className="row">
                <input className="field grow" placeholder="Say something…" value={text} maxLength={400} autoFocus onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void send(text, Number(offer) || undefined)} />
                <span className="muted">$</span>
                <input className="field narrow" placeholder="Offer" value={offer} onChange={(e) => setOffer(e.target.value.replace(/\D/g, ''))} />
                <button className="btn" disabled={busy || !text.trim()} onClick={() => void send(text, Number(offer) || undefined)}>
                  Send
                </button>
              </div>
            )}
            <div className="row">
              <button className="btn green big grow" disabled={busy} onClick={async () => (await negAccept(n.id)) && close()}>
                Accept {money(cur)}
                {UNIT[n.kind]}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** Every open negotiation, for Gmail's Deals tab. */
export function OpenDeals() {
  const negs = useUi((s) => s.fta.negs)
  const list = Object.values(negs).filter((n) => !closed(n))
  if (!list.length) return <div className="empty">No open negotiations. Message a landlord on Zillow, or negotiate an offer.</div>
  return (
    <div className="list">
      {list.map((n) => (
        <button key={n.id} className="item pick" onClick={() => setUi({ neg: n.id })}>
          <Face look={n.with.look} id={`neg|${n.id}`} size={40} />
          <div className="name">
            <b>{n.with.name}</b>
            <span className="muted">
              {WHAT[n.kind]}
              {n.label ? ` · ${n.label}` : ''}
            </span>
          </div>
          <span className="price">
            {money(theirOffer(n))}
            {UNIT[n.kind]}
          </span>
        </button>
      ))}
    </div>
  )
}
