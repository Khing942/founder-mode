// Selling to the person you're talking to (server/tycoon.ts sellOpen/sell): who they are, what a sale
// to them brings, how tired this place is of you, and three things to say (one is best for them), or
// your own words. A sale pays at once; a no tells you why, and when to move on.
import { useEffect, useState } from 'react'
import { powerSigns, type SellOpen, type SellResult } from '../../shared/tycoon'
import { money } from '../game'
import { net } from '../net'
import { setUi } from '../store'
import { useTycoonView } from './Tycoon'

const freshness = (t: number) => (t < 0.3 ? 'Fresh crowd' : t < 0.7 ? 'Heard of you' : 'Tapped out')

export function SellCard({ npc, investor }: { npc: string; investor: boolean }) {
  const v = useTycoonView()
  const live = !!v?.site
  const [open, setOpen] = useState<SellOpen | null>(null)
  const [why, setWhy] = useState<string | null>(null)
  const [res, setRes] = useState<SellResult | null>(null)
  const [other, setOther] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setOpen(null)
    setWhy(null)
    setRes(null)
    setOther(false)
    setText('')
    if (!live || investor) return
    let gone = false
    void net.act('tycoon_sell_open', { npc }).then((r) => {
      if (gone) return
      if (r.ok) setOpen(r.data as SellOpen)
      else setWhy(r.msg ?? 'Not now.')
    })
    return () => {
      gone = true
    }
  }, [npc, live, investor])
  if (!live || investor) return null
  const say = async (args: { pick?: number; text?: string }) => {
    setBusy(true)
    const r = await net.act('tycoon_sell', { npc, ...args })
    setBusy(false)
    if (r.ok) setRes(r.data as SellResult)
    else setWhy(r.msg ?? 'Not now.')
  }
  if (res)
    return (
      <div className={`sell-card ${res.sold ? 'won' : 'lost'}`}>
        <b>{res.sold ? `Sold! +${money(res.amount)}` : 'No sale'}</b>
        <q>{res.reply}</q>
        {res.hint && <span className="small muted">{res.hint}</span>}
        <button className="btn small" onClick={() => setUi({ dialog: null })}>
          Next person
        </button>
      </div>
    )
  if (why && !open) return <div className="sell-card muted small">{why}</div>
  return (
    <div className="sell-card" data-tut="ty-sell-card">
      <div className="row">
        <b className="grow">Sell to them</b>
        {open && (
          <span className="tag" title="How much they can spend">
            {powerSigns(open.power)} · {money(open.value)}
          </span>
        )}
        {open && <span className={`tag${open.area.tired >= 0.7 ? ' red' : open.area.tired >= 0.3 ? ' gold' : ' green'}`}>{freshness(open.area.tired)}</span>}
      </div>
      {!open ? (
        <span className="small muted typing">Thinking of what to say</span>
      ) : other ? (
        <div className="row">
          <input
            className="field grow"
            autoFocus
            maxLength={240}
            placeholder="Your pitch, in your words"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter' && text.trim()) void say({ text })
            }}
          />
          <button className="btn small" disabled={busy || !text.trim()} onClick={() => void say({ text })}>
            Say it
          </button>
        </div>
      ) : (
        <div className="choices">
          {open.options.map((o, i) => (
            <button key={i} className="choice" disabled={busy} onClick={() => void say({ pick: i })}>
              {o}
            </button>
          ))}
          <button className="choice ghost" disabled={busy} onClick={() => setOther(true)}>
            Other…
          </button>
        </div>
      )}
      {why && <span className="small muted">{why}</span>}
    </div>
  )
}
