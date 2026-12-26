// Small pieces the app screens share: tabs, stat tiles, a chat thread with a composer, and the
// ready answers every box that asks for words offers first.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { net } from '../../net'

export function Tabs<T extends string>({ tabs, on, set }: { tabs: readonly (T | [T, string])[]; on: T; set: (t: T) => void }) {
  return (
    <div className="tabs">
      {tabs.map((t) => {
        const [id, label] = Array.isArray(t) ? t : [t, t]
        return (
          <button key={id} className={`tab${on === id ? ' on' : ''}`} onClick={() => set(id)}>
            {label}
          </button>
        )
      })}
    </div>
  )
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'good' | 'bad' | 'gold' }) {
  return (
    <div className="stat">
      <b className={tone ?? ''}>{value}</b>
      <span>{label}</span>
    </div>
  )
}

export function Stats({ children }: { children: ReactNode }) {
  return <div className="stats">{children}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

export function Bar({ v, tone }: { v: number; tone?: string }) {
  return (
    <span className={`ch-bar wide ${tone ?? ''}`}>
      <i style={{ width: `${Math.max(0, Math.min(100, v))}%` }} />
    </span>
  )
}

export interface Line {
  mine: boolean
  name?: string
  text: string
}

/**
 * Ready answers: each is one tap (it says, sends or posts it) and "Other…" opens `other`, a box
 * for your own words. `options` is null while they're being written; with none, the box is all.
 */
export function Choices({ options, busy, onPick, other }: { options: string[] | null; busy?: boolean; onPick: (text: string) => unknown; other: ReactNode }) {
  const [typing, setTyping] = useState(false)
  if (options && !options.length) return <>{other}</>
  return (
    <>
      <div className="opts">
        {options ? (
          options.map((o) => (
            <button key={o} className="opt" disabled={busy} onClick={() => void onPick(o)}>
              {o}
            </button>
          ))
        ) : (
          <span className="opt wait typing">Writing options</span>
        )}
        <button className={`opt other${typing ? ' on' : ''}`} onClick={() => setTyping(!typing)}>
          Other…
        </button>
      </div>
      {typing && other}
    </>
  )
}

const drafted = new Map<string, { at: number; got: Promise<string[]> }>()
/** How long a screen's options are reused when it opens again. */
const DRAFTS_MS = 90_000

/**
 * Options for a box that asks for words (`kind` is the server's drafts kind: x_post, launch,
 * build…), written by the model or the rules. Null while they come; a new `nonce` asks again.
 */
export function useDrafts(kind: string | null, args: Record<string, unknown> = {}, nonce = 0): string[] | null {
  const key = kind ? `${kind}|${JSON.stringify(args)}|${nonce}` : ''
  const [got, setGot] = useState<{ key: string; options: string[] } | null>(null)
  useEffect(() => {
    if (!kind) return
    let live = true
    const now = Date.now()
    let hit = drafted.get(key)
    if (!hit || now - hit.at > DRAFTS_MS) {
      hit = {
        at: now,
        got: net.act('drafts', { ...args, for: kind }).then((r) => {
          if (!r.ok) drafted.delete(key)
          return r.ok ? ((r.data as { options?: string[] }).options ?? []) : []
        }),
      }
      drafted.set(key, hit)
      if (drafted.size > 60) drafted.delete(drafted.keys().next().value!)
    }
    void hit.got.then((options) => live && setGot({ key, options }))
    return () => {
      live = false
    }
  }, [key])
  if (!kind) return []
  return got?.key === key ? got.options : null
}

/** A chat thread and a box to answer in; with `options`, ready answers come first and the box sits behind "Other…". */
export function Thread({ lines, busy, placeholder, onSend, typing, disabled, footer, options }: { lines: Line[]; busy?: boolean; placeholder: string; onSend: (text: string) => void; typing?: string; disabled?: boolean; footer?: ReactNode; options?: string[] | null }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollTo(0, 1e6)
  }, [lines.length, busy])
  const send = () => {
    if (!text.trim() || busy) return
    onSend(text.trim())
    setText('')
  }
  return (
    <div className="thread">
      <div className="thread-log scroll" ref={ref}>
        {lines.map((l, i) => (
          <div key={i} className={`bubble ${l.mine ? 'me' : 'them'}`}>
            {l.name && !l.mine && <b className="from">{l.name}</b>}
            {l.text}
          </div>
        ))}
        {busy && <div className="bubble them typing">{typing ?? 'Typing'}</div>}
      </div>
      {footer}
      {!disabled &&
        (() => {
          const box = (
            <div className="row">
              <input className="field grow" placeholder={placeholder} value={text} maxLength={600} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} autoFocus={options !== undefined} />
              <button className="btn" disabled={busy || !text.trim()} onClick={send}>
                Send
              </button>
            </div>
          )
          return options === undefined ? box : <Choices options={options} busy={busy} onPick={(t) => onSend(t)} other={box} />
        })()}
    </div>
  )
}

/** A text box with a submit button, for prompts and posts; with `options`, a tap on one submits it and the box sits behind "Other…". */
export function Composer({ placeholder, cta, busy, onSubmit, rows = 3, max = 600, min = 3, value, setValue, options }: { placeholder: string; cta: string; busy?: boolean; onSubmit: (text: string) => unknown; rows?: number; max?: number; min?: number; value?: string; setValue?: (s: string) => void; options?: string[] | null }) {
  const [own, setOwn] = useState('')
  const text = value ?? own
  const set = setValue ?? setOwn
  if (options !== undefined) {
    const box = <Composer placeholder={placeholder} cta={cta} busy={busy} onSubmit={onSubmit} rows={rows} max={max} min={min} value={value} setValue={setValue} />
    return (
      <div className="composer">
        <Choices options={options && options.filter((o) => o.length >= min && o.length <= max)} busy={busy} onPick={onSubmit} other={box} />
      </div>
    )
  }
  return (
    <div className="composer">
      <textarea className="field" rows={rows} maxLength={max} placeholder={placeholder} value={text} onChange={(e) => set(e.target.value)} />
      <div className="row">
        <span className="muted small grow">{max - text.length}</span>
        <button
          className="btn"
          disabled={busy || text.trim().length < min}
          onClick={async () => {
            // A submit that answers false keeps the text, to fix and try again.
            if ((await onSubmit(text.trim())) !== false) set('')
          }}
        >
          {busy ? '…' : cta}
        </button>
      </div>
    </div>
  )
}
