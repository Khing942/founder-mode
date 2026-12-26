// X (the feed, posting as you or the company, replies, likes, reposts, DMs) and LinkedIn (find
// anyone in Dallas, DM them, the model answers in character; meet them, hire them). Every post,
// reply, DM and pitch offers ready-made words to tap first; "Other…" types your own.
import { useEffect, useMemo, useState } from 'react'
import { pixToDataUrl } from '../../../engine/art/canvas'
import { type Look, paintPortrait } from '../../../engine/art/people'
import type { Contact, DmMsg, LiCard, LiProfile, Meeting, PlaceRef, XAuthor, XPost } from '../../../shared/fta'
import { money } from '../../game'
import { net } from '../../net'
import { toast, useUi } from '../../store'
import { act, untilLabel, useAct, waymo } from '../act'
import { Choices, Composer, Empty, Tabs, Thread, useDrafts } from './kit'
import { negotiate } from './negotiate'
import { MeetingsMap } from '../CityMap'
import { openEmployeeChat } from '../../walkers'
import { rivalFolk } from '../../rivalfolk'
import { LiRivals } from './rivals' // fta: the Rivals tab
import { PlayerPanel } from './players' // fta: other real players

const faces = new Map<string, string>()
export function Face({ look, id, size = 40 }: { look?: Look; id: string; size?: number }) {
  let url = faces.get(id)
  if (!url && look) {
    url = pixToDataUrl(paintPortrait(look), 2)
    faces.set(id, url)
  }
  return url ? <img className="pix face" src={url} width={size} height={size} alt="" /> : <span className="face blank" style={{ width: size, height: size }} />
}

const ago = (at: number) => {
  const m = Math.max(0, (net.now() - at) / 60_000)
  return m < 1 ? 'now' : m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}
const n = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}K` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : String(v))

// ---------------------------------------------------------------- X

type XView = { kind: 'feed' } | { kind: 'thread'; post: XPost } | { kind: 'profile'; handle: string } | { kind: 'dm'; key: string; name: string }

export function XApp() {
  const me = useUi((s) => s.fta.x)
  const pushed = useUi((s) => s.fta.feed)
  const co = useUi((s) => s.company)
  const [view, setView] = useState<XView>({ kind: 'feed' })
  const [posts, setPosts] = useState<XPost[] | null>(null)
  const [as, setAs] = useState<'me' | 'company'>('me')
  const [busy, run] = useAct()
  const [last, setLast] = useState<{ score: number; viral: boolean } | null>(null)
  const [posted, setPosted] = useState(0)
  const ideas = useDrafts(view.kind === 'feed' ? 'x_post' : null, { as }, posted)
  useEffect(() => {
    void net.act('x_feed', {}).then((r) => setPosts(r.ok ? ((r.data as { posts: XPost[] }).posts ?? []) : []))
  }, [])
  const feed = useMemo(() => {
    const seen = new Set<string>()
    return [...pushed, ...(posts ?? [])].filter((p) => !p.replyTo && !seen.has(p.id) && !!seen.add(p.id)).sort((a, b) => b.at - a.at)
  }, [pushed, posts])
  const update = (p: XPost) => setPosts((list) => (list ?? []).map((x) => (x.id === p.id ? p : x)))
  if (view.kind === 'thread') return <XThread post={view.post} back={() => setView({ kind: 'feed' })} onProfile={(h) => setView({ kind: 'profile', handle: h })} />
  if (view.kind === 'profile') return <XProfile handle={view.handle} back={() => setView({ kind: 'feed' })} onDm={(key, name) => setView({ kind: 'dm', key, name })} />
  if (view.kind === 'dm') return <Dm channel="x" personKey={view.key} name={view.name} back={() => setView({ kind: 'feed' })} />
  return (
    <div className="col">
      {me && (
        <div className="x-me">
          <b>@{me.handle}</b> <span className="muted">{n(me.followers)} followers</span>
          {me.company && (
            <span className="muted">
              {' '}
              · @{me.company.handle} {n(me.company.followers)}
            </span>
          )}
        </div>
      )}
      <Composer
        placeholder={as === 'company' && co ? `What’s new at ${co.name}?` : 'What’s happening in Dallas?'}
        cta="Post"
        max={280}
        busy={busy}
        options={ideas}
        onSubmit={async (text) => {
          const r = await run<{ post: XPost; score: number; viral: boolean }>('x_post', { text, as })
          if (!r.ok) return false
          setLast({ score: r.data.score, viral: r.data.viral })
          setPosts((list) => [r.data.post, ...(list ?? [])])
          setPosted((n) => n + 1)
        }}
      />
      <div className="row">
        {co && <Tabs tabs={[['me', 'As me'], ['company', `As ${co.name}`]] as const} on={as} set={setAs} />}
        {last && <span className={`tag ${last.viral ? 'gold' : ''}`}>{last.viral ? 'Going viral' : `Score ${last.score}`}</span>}
      </div>
      {!posts && <Empty>Loading the timeline…</Empty>}
      <div className="feed">
        {feed.map((p) => (
          <Post key={p.id} p={p} onOpen={() => setView({ kind: 'thread', post: p })} onProfile={() => setView({ kind: 'profile', handle: p.author.handle })} onUpdate={update} />
        ))}
      </div>
    </div>
  )
}

function Post({ p, onOpen, onProfile, onUpdate }: { p: XPost; onOpen?: () => void; onProfile?: () => void; onUpdate?: (p: XPost) => void }) {
  const [liked, setLiked] = useState(false)
  const [reposted, setReposted] = useState(false)
  const hit = async (name: 'x_like' | 'x_repost') => {
    const r = await act<{ post?: XPost }>(name, { post: p.id }, true)
    if (r.ok && r.data?.post) onUpdate?.(r.data.post)
    if (name === 'x_like') setLiked(true)
    else setReposted(true)
  }
  return (
    <div className="post">
      <button className="post-face" onClick={onProfile}>
        <Face look={p.author.look} id={p.author.id} size={40} />
      </button>
      <div className="post-body">
        <div className="post-head">
          <button className="link" onClick={onProfile}>
            <b>{p.author.name}</b>
          </button>
          {p.author.verified && <span className="verified">✓</span>}
          {p.author.player && <span className="tag gold">Player</span>}
          <span className="muted">
            @{p.author.handle} · {ago(p.at)}
          </span>
        </div>
        <div className="post-text" onClick={onOpen}>
          {p.text}
        </div>
        <div className="post-actions">
          <button onClick={onOpen}>Reply {n(p.replies)}</button>
          <button className={reposted ? 'on' : ''} onClick={() => void hit('x_repost')}>
            Repost {n(p.reposts)}
          </button>
          <button className={liked ? 'on' : ''} onClick={() => void hit('x_like')}>
            Like {n(p.likes)}
          </button>
          <span className="muted">{n(p.views)} views</span>
        </div>
      </div>
    </div>
  )
}

function XThread({ post, back, onProfile }: { post: XPost; back: () => void; onProfile: (handle: string) => void }) {
  const [replies, setReplies] = useState<XPost[]>([])
  const [busy, run] = useAct()
  const [sent, setSent] = useState(0)
  const ideas = useDrafts('x_reply', { post: post.id }, sent)
  const load = () => void net.act('x_thread', { post: post.id }).then((r) => r.ok && setReplies((r.data as { replies: XPost[] }).replies))
  useEffect(load, [post.id])
  return (
    <div className="col">
      <button className="back" onClick={back}>
        ‹ Timeline
      </button>
      <Post p={post} onProfile={() => onProfile(post.author.handle)} />
      <Composer
        placeholder="Post your reply"
        cta="Reply"
        max={280}
        rows={2}
        busy={busy}
        options={ideas}
        onSubmit={async (text) => {
          const r = await run('x_reply', { post: post.id, text })
          if (!r.ok) return false
          load()
          setSent((n) => n + 1)
        }}
      />
      <div className="feed">
        {replies.map((p) => (
          <Post key={p.id} p={p} onProfile={() => onProfile(p.author.handle)} />
        ))}
        {!replies.length && <Empty>No replies yet.</Empty>}
      </div>
    </div>
  )
}

function XProfile({ handle, back, onDm }: { handle: string; back: () => void; onDm: (key: string, name: string) => void }) {
  const [data, setData] = useState<{ author: XAuthor; posts: XPost[]; dmKey: string | null } | null>(null)
  useEffect(() => {
    void net.act('x_profile', { handle }).then((r) => {
      if (r.ok) setData(r.data as typeof data)
      else {
        toast(r.msg ?? 'No such account.', 'bad')
        back()
      }
    })
  }, [handle])
  if (!data) return <Empty>Loading @{handle}…</Empty>
  const a = data.author
  return (
    <div className="col">
      <button className="back" onClick={back}>
        ‹ Timeline
      </button>
      <div className="profile">
        <Face look={a.look} id={a.id} size={64} />
        <div className="col tight grow">
          <b className="big">
            {a.name} {a.verified && <span className="verified">✓</span>}
          </b>
          <span className="muted">
            @{a.handle} · {n(a.followers)} followers
          </span>
        </div>
        {data.dmKey && (
          <button className="btn" onClick={() => onDm(data.dmKey!, a.name)}>
            Message
          </button>
        )}
      </div>
      <div className="feed">
        {data.posts.map((p) => (
          <Post key={p.id} p={p} />
        ))}
      </div>
    </div>
  )
}

/** A DM thread on X or LinkedIn: the model answers in character and may agree to meet or join. */
function Dm({ channel, personKey, name, back, card }: { channel: 'x' | 'linkedin'; personKey: string; name: string; back: () => void; card?: LiProfile | null }) {
  const [thread, setThread] = useState<DmMsg[]>([])
  const [notes, setNotes] = useState<string[]>([])
  const [meeting, setMeeting] = useState<Meeting | null>(null)
  const [canHire, setCanHire] = useState(false)
  const [busy, setBusy] = useState(false)
  const [, run] = useAct()
  // What to say next: their reply's suggestions once they've answered, openers before that.
  const [next, setNext] = useState<string[] | null>(null)
  const openers = useDrafts(next ? null : 'dm', { key: personKey, channel })
  useEffect(() => {
    void net.act('dm_thread', { key: personKey }).then((r) => r.ok && setThread((r.data as { thread: DmMsg[] }).thread))
    // Another player writing back, live.
    return net.on((m) => {
      if (m.t === 'fta' && m.m.k === 'pdm' && m.m.key === personKey) {
        const msg = m.m.msg
        setThread((t) => [...t, msg])
      }
    })
  }, [personKey])
  const send = async (text: string) => {
    setBusy(true)
    setThread((t) => [...t, { from: 'you', text, at: net.now() }])
    const r = await net.act(channel === 'x' ? 'x_dm' : 'li_dm', { key: personKey, text })
    setBusy(false)
    if (!r.ok) return toast(r.msg ?? 'Not delivered.', 'bad')
    const d = r.data as { thread: DmMsg[]; note?: string; meeting?: Meeting | null; action?: string; model?: string | null; choices?: string[] }
    setThread(d.thread)
    if (d.choices?.length) setNext(d.choices)
    if (d.note) setNotes((x) => [...x, d.note!])
    if (d.meeting) setMeeting(d.meeting)
    if (d.action === 'join') setCanHire(true)
  }
  return (
    <div className="col fill">
      <button className="back" onClick={back}>
        ‹ Back
      </button>
      <div className="profile">
        <Face look={card?.look} id={personKey} size={48} />
        <div className="col tight grow">
          <b>{name}</b>
          {card && <span className="muted">{card.headline}</span>}
        </div>
      </div>
      <Thread
        lines={thread.map((m) => ({ mine: m.from === 'you', text: m.text }))}
        busy={busy}
        typing={`${name.split(' ')[0]} is typing`}
        placeholder={`Message ${name.split(' ')[0]}…`}
        options={next ?? openers}
        onSend={(t) => void send(t)}
        footer={
          <>
            {notes.map((x, i) => (
              <div key={i} className="note">
                {x}
              </div>
            ))}
            {meeting && (
              <div className="note row">
                <span className="grow">
                  Meet at {meeting.place.name}, {untilLabel(meeting.at)}
                </span>
                <button className="btn small" onClick={() => void (meeting.place.building ? waymo({ to: 'building', id: meeting.place.building, label: meeting.place.name }) : waymo({ to: 'place', x: meeting.place.x, y: meeting.place.y, label: meeting.place.name }))}>
                  Waymo there
                </button>
              </div>
            )}
            {canHire && (
              <button className="btn green" onClick={() => void run('hire', { key: personKey })}>
                Hire {name.split(' ')[0]}
              </button>
            )}
          </>
        }
      />
    </div>
  )
}

// ---------------------------------------------------------------- LinkedIn

const QUICK = [
  ['', 'Everyone'],
  ['investor', 'Investors'],
  ['engineer', 'Engineers'],
  ['design', 'Designers'],
  ['sales', 'Sales'],
  ['marketing', 'Marketing'],
  ['junior', 'Juniors'],
  ['contractor', 'Contractors'],
  ['founder', 'Founders'],
  ['player', 'Players'],
] as const

/** What someone wants to join: "$95K/yr · New grad", "$60/h · 20h/wk". */
const payOf = (c: { ask: number | null; level?: string; hourly?: number; hours?: number }) => (c.ask === null ? '' : `${c.hourly ? `$${c.hourly}/h · ${c.hours}h/wk` : `${money(c.ask)}/yr`}${c.level ? ` · ${c.level}` : ''}`)

/** Sends a Waymo to a place. */
const ride = (pl: PlaceRef) => void (pl.building ? waymo({ to: 'building', id: pl.building, label: pl.name }) : waymo({ to: 'place', x: pl.x, y: pl.y, label: pl.name }))

type LiView = { kind: 'list' } | { kind: 'profile'; key: string } | { kind: 'dm'; key: string; name: string; card: LiProfile | null }

export function LinkedInApp() {
  // The phone's "contacts" opens LinkedIn on Contacts.
  const fromContacts = useUi((s) => s.phone) === 'contacts'
  const [tab, setTab] = useState<'search' | 'inbox' | 'network' | 'rivals'>(fromContacts ? 'network' : 'search')
  const [view, setView] = useState<LiView>({ kind: 'list' })
  if (view.kind === 'profile') return <LiProfileView personKey={view.key} back={() => setView({ kind: 'list' })} onDm={(card) => setView({ kind: 'dm', key: card.key, name: card.name, card })} />
  if (view.kind === 'dm') return <Dm channel="linkedin" personKey={view.key} name={view.name} card={view.card} back={() => setView({ kind: 'list' })} />
  return (
    <div className="col">
      <Tabs tabs={[['search', 'Find people'], ['inbox', 'Messages'], ['network', 'Contacts'], ['rivals', 'Rivals']] as const} on={tab} set={setTab} />
      {tab === 'search' && <LiSearch onOpen={(key) => setView({ kind: 'profile', key })} />}
      {tab === 'inbox' && <LiInbox onOpen={(key, name) => setView({ kind: 'dm', key, name, card: null })} />}
      {tab === 'network' && <Contacts onMessage={(key, name) => setView({ kind: 'dm', key, name, card: null })} />}
      {tab === 'rivals' && <LiRivals onOpen={(key) => setView({ kind: 'profile', key })} />}
    </div>
  )
}

function LiSearch({ onOpen }: { onOpen: (key: string) => void }) {
  const [q, setQ] = useState('')
  const [role, setRole] = useState('')
  const [open, setOpen] = useState(false)
  const [people, setPeople] = useState<LiCard[] | null>(null)
  useEffect(() => {
    const t = setTimeout(() => void net.act('li_search', { q, role, open }).then((r) => setPeople(r.ok ? (r.data as { people: LiCard[] }).people : [])), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q, role, open])
  return (
    <>
      <input className="field" placeholder="Search: “seed investor in fintech”, “ML engineer Mission”…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="filters">
        {QUICK.map(([id, label]) => (
          <button key={id} className={`chip${role === id ? ' on' : ''}`} onClick={() => setRole(id)}>
            {label}
          </button>
        ))}
        <button className={`chip${open ? ' on' : ''}`} onClick={() => setOpen(!open)}>
          Open to work
        </button>
      </div>
      {!people && <Empty>Searching…</Empty>}
      {people && !people.length && <Empty>{q.trim() ? 'No one matches. Try fewer words.' : 'No one here yet. Try another role.'}</Empty>}
      <div className="list">
        {people?.slice(0, 30).map((p) => (
          <button key={p.key} className="item person" onClick={() => onOpen(p.key)}>
            <Face look={p.look} id={p.key} />
            <div className="name">
              <b>
                {p.name} {p.player && <span className="tag gold">Player</span>} {p.known && <span className="tag">Contact</span>} {p.investor && <span className="tag gold">Investor</span>} {p.openToWork && <span className="tag green">Open to work</span>}
              </b>
              <span className="muted">{p.headline}</span>
              {p.openToWork && p.ask !== null && <span className="small">{payOf(p)}</span>}
              <span className="muted small">
                {p.employer} · {p.hood} · {p.connections}+ connections
              </span>
            </div>
          </button>
        ))}
      </div>
    </>
  )
}

function LiProfileView({ personKey, back, onDm }: { personKey: string; back: () => void; onDm: (card: LiProfile) => void }) {
  const [p, setP] = useState<LiProfile | null>(null)
  const [busy, run] = useAct()
  useEffect(() => {
    void net.act('li_profile', { key: personKey }).then((r) => r.ok && setP(r.data as LiProfile))
  }, [personKey])
  if (!p) return <Empty>Loading profile…</Empty>
  return (
    <div className="col">
      <button className="back" onClick={back}>
        ‹ Search
      </button>
      <div className="profile">
        <Face look={p.look} id={p.key} size={72} />
        <div className="col tight grow">
          <b className="big">{p.name}</b>
          <span>{p.headline}</span>
          <span className="muted">
            {p.employer} · {p.hood}
            {p.age ? ` · ${p.age}` : ''}
          </span>
        </div>
      </div>
      <p className="about">{p.about}</p>
      <div className="filters">
        {p.skills.slice(0, 6).map(([s, lv]) => (
          <span key={s} className="tag">
            {s} {lv}
          </span>
        ))}
      </div>
      {p.check && (
        <span className="muted">
          Writes checks of {money(p.check[0])}–{money(p.check[1])}
        </span>
      )}
      {p.openToWork && p.ask !== null && <span className="muted">Would join for {payOf(p)}.</span>}
      {p.key.startsWith('rv|') && <PitchRival personKey={p.key} />}
      {p.pl && <PlayerPanel profile={p} />}
      <div className="row">
        <button className="btn" onClick={() => onDm(p)}>
          Message
        </button>
        {p.openToWork && (
          <>
            <button className="btn ghost" onClick={() => void negotiate('hire', p.key, p.headline)}>
              Negotiate salary
            </button>
            <button className="btn green" disabled={busy} onClick={() => void run('hire', { key: p.key })}>
              Hire now{p.ask ? ` · ${p.hourly ? `$${Math.round(p.hourly * 1.1)}/h` : money(p.ask * 1.1)}` : ''}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/** A rival founder's profile: their company's numbers, and a pitch to team up. */
function PitchRival({ personKey }: { personKey: string }) {
  const r = rivalFolk.list().find((x) => x.key === personKey)
  const [pitch, setPitch] = useState('')
  const [busy, run] = useAct()
  const ideas = useDrafts(r ? 'rival_pitch' : null, { rival: r?.companyId })
  if (!r) return null
  const send = (text: string) => void run('rival_partner', { rival: r.companyId, pitch: text }).then((x) => x.ok && setPitch(''))
  return (
    <div className="col tight">
      <span className="muted small">
        {r.company}: {r.stage} · {r.users.toLocaleString('en-US')} users · {money(r.mrr)} MRR · raised {money(r.raised)} · {r.last}
      </span>
      <Choices
        options={ideas}
        busy={busy}
        onPick={send}
        other={
          <div className="row">
            <input className="field grow" placeholder="Pitch a partnership: what you’d do together, and why both win" value={pitch} maxLength={500} onChange={(e) => setPitch(e.target.value)} autoFocus />
            <button className="btn small" disabled={busy || pitch.trim().length < 15} onClick={() => send(pitch)}>
              Pitch
            </button>
          </div>
        }
      />
    </div>
  )
}

function LiInbox({ onOpen }: { onOpen: (key: string, name: string) => void }) {
  const [data, setData] = useState<{ inbox: { key: string; name: string; channel: string; last: string; at: number }[]; meetings: Meeting[] } | null>(null)
  useEffect(() => {
    void net.act('inbox', {}).then((r) => setData(r.ok ? (r.data as typeof data) : { inbox: [], meetings: [] }))
  }, [])
  if (!data) return <Empty>Loading…</Empty>
  return (
    <>
      {data.meetings.length > 0 && <MeetingsMap meetings={data.meetings} />}
      {data.meetings.map((m) => (
        <div key={m.key} className="item">
          <div className="name">
            <b>Meeting: {m.name}</b>
            <span className="muted">
              {m.place.name} · {untilLabel(m.at)}
            </span>
          </div>
          <button className="btn small" onClick={() => void (m.place.building ? waymo({ to: 'building', id: m.place.building, label: m.place.name }) : waymo({ to: 'place', x: m.place.x, y: m.place.y, label: m.place.name }))}>
            Waymo
          </button>
        </div>
      ))}
      {!data.inbox.length && <Empty>No messages yet. Find someone and say hi.</Empty>}
      <div className="list">
        {data.inbox.map((m) => (
          <button key={m.key} className="item person" onClick={() => onOpen(m.key, m.name)}>
            <div className="name">
              <b>
                {m.name} <span className="muted small">{m.channel === 'x' ? 'on X' : ''}</span>
              </b>
              <span className="muted">{m.last}</span>
            </div>
            <span className="muted small">{ago(m.at)}</span>
          </button>
        ))}
      </div>
    </>
  )
}

const HOW: Record<Contact['how'], string> = { met: 'Met', intro: 'Introduced', linkedin: 'LinkedIn', x: 'X', run: 'Ran with', deal: 'Deal', team: 'Your team' }

/** Everyone you know: where and when you met, your note, Message and Meet. */
function Contacts({ onMessage }: { onMessage: (key: string, name: string) => void }) {
  const [list, setList] = useState<Contact[] | null>(null)
  const [busy, run] = useAct()
  const load = () => void net.act('contacts', {}).then((r) => setList(r.ok ? (r.data as { contacts: Contact[] }).contacts : []))
  useEffect(load, [])
  if (!list) return <Empty>Loading…</Empty>
  if (!list.length) return <Empty>Talk to people, knock on doors, DM, haggle or hire: everyone shows up here.</Empty>
  return (
    <div className="list">
      {list.map((c) => (
        <div key={c.key} className="item person">
          <Face look={c.look} id={c.key} />
          <div className="name grow">
            <b>{c.name}</b>
            <span className="muted">{c.title}</span>
            <span className="muted small">
              {HOW[c.how]} · {c.where} · {ago(c.at)}
            </span>
            {c.meeting && <span className="small">Meeting at {c.meeting.place.name}, {untilLabel(c.meeting.at)}</span>}
            {!c.meeting && c.place && <span className="small">At {c.place.name} now</span>}
            <input
              className="field small"
              placeholder="Add a note…"
              defaultValue={c.note}
              maxLength={200}
              onBlur={(e) => e.target.value !== c.note && void net.act('contact_note', { key: c.key, note: e.target.value })}
            />
          </div>
          <div className="col tight">
            <button className="btn small" onClick={() => (c.employee ? openEmployeeChat(c.key) : onMessage(c.key, c.name))}>
              {c.employee ? 'Slack' : 'Message'}
            </button>
            {c.neg && (
              <button className="btn small ghost" onClick={() => void negotiate(c.neg!.kind, c.neg!.target, c.name)}>
                Haggle
              </button>
            )}
            {c.meeting || c.place ? (
              <button className="btn small ghost" onClick={() => ride((c.meeting?.place ?? c.place)!)}>
                Waymo
              </button>
            ) : (
              c.canMeet && (
                <button className="btn small ghost" disabled={busy} onClick={() => void run('contact_meet', { key: c.key }).then((r) => r.ok && load())}>
                  Meet
                </button>
              )
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
