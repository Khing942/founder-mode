// Real players in each other's game: found on LinkedIn, X, Contacts and the Rivals tab, messaged
// in-game (live when both are online, the inbox otherwise), and dealt with: a partnership, a paid
// contract for a founder, an investment for equity, an intro to an investor, an invitation to
// co-found. A deal is an offer in Gmail with exact terms; either side may counter (a new version,
// the old one can't be accepted any more), the other side accepts that exact version, and money
// moves once, from the company that agreed to pay. Same-market players eat each other's share,
// a case between them is ruled once, TechCrunch names a Founder of the Month, and
// anyone can block or report anyone. Every handler that moves money is synchronous from its checks
// to its writes, so two answers to one offer can't both land.

import { EPOCH, GAME_DAY_MS, worldTime } from '../src/shared/clock'
import type { Contact, DmMsg, LiCard, LiProfile, PDealKind, PDealView, PlayerInfo, RivalRelation, RivalView } from '../src/shared/fta'
import type { Company, Deal, Player } from '../src/shared/model'
import { archetypeOf } from '../src/worlds/sf/archetypes'
import { addProgress, dealId, valuationOf } from '../src/worlds/sf/sim'
import { type Args, cf, clamp, fail, ok, pf, push, type Result, savePf, store, str, toast, yieldTick } from './fta-core'
import { timed } from './perf'
import { addLeads, pushLeads } from './fta-leads'
import { gainXp, moneyNote, num } from './kit'
import { pressStory } from './press'
import { readMessage } from './prompts'
import { isRival } from './rivals'
import type { Session, World } from './world'

const KEY = 'mp'
/** A deal waits this many game days for an answer. */
const DEAL_DAYS = 3
/** Open deals one player may have waiting on others. */
const MAX_OPEN = 6
/** Players who can found a company together. */
const MAX_FOUNDERS = 4

interface PDeal {
  id: string
  kind: PDealKind
  version: number
  /** Made the current version (it waits on `to`). */
  from: string
  to: string
  /** Whose company pays `amount` (a player id), or null when no money moves. */
  payer: string | null
  amount: number
  pct: number
  note: string
  /** contract: the task; intro: the lead's key. */
  task: string
  /** intro: the player whose investor lead it is. */
  giver?: string
  status: PDealView['status']
  /** Game day it lapses. */
  expires: number
  at: number
  history: { by: string; amount: number; pct: number; at: number }[]
}

interface Report {
  by: string
  about: string
  why: string
  at: number
}

interface MpState {
  deals: PDeal[]
  /** Blocker -> the players they blocked. */
  blocks: Record<string, string[]>
  reports: Report[]
  /** Player -> other players they've messaged or dealt with, and when. */
  met: Record<string, Record<string, { at: number; how: 'linkedin' | 'deal' }>>
  /** `${holder company}|${company}` -> percent owned. */
  stakes: Record<string, number>
  /** `${a}|${b}` (sorted company ids): partnered once. */
  partners: string[]
  /** `${plaintiff}|${defendant}` -> game day filed. */
  suits: Record<string, number>
  /** Months (YYYY-MM) whose Founder of the Month is named, and the month last seen. */
  months: string[]
  month: string | null
}

function state(w: World): MpState {
  let st = store(w).get<MpState>(KEY)
  if (!st) store(w).put(KEY, (st = { deals: [], blocks: {}, reports: [], met: {}, stakes: {}, partners: [], suits: {}, months: [], month: null }))
  return st
}
const save = (w: World) => store(w).mark(KEY)

export const playerKey = (id: string) => `pl|${id}`
export const isPlayerKey = (key: string) => key.startsWith('pl|')
const idOf = (key: string) => key.slice(3)
const today = () => worldTime(Date.now()).day

export function playerOf(w: World, key: string): Player | undefined {
  return isPlayerKey(key) ? w.players.get(idOf(key)) : undefined
}

/** A company with a real founder (not a rival, not dead). */
const liveCo = (w: World, p: Player | undefined): Company | null => {
  const c = p ? w.company(p) : null
  return c && c.stage !== 'dead' && !isRival(c) ? c : null
}

export const blocked = (w: World, by: string, who: string) => (state(w).blocks[by] ?? []).includes(who)
const eitherBlocked = (w: World, a: string, b: string) => blocked(w, a, b) || blocked(w, b, a)

// ---------------------------------------------------------------- limits and manners

const sends = new Map<string, number[]>()
const strikes = new Map<string, number[]>()
const pausedUntil = new Map<string, number>()

/** Per player: a gap between messages, a burst a minute and a cap an hour. Returns why not, or null. */
function rate(p: Player, kind: 'dm' | 'deal', now = Date.now()): string | null {
  if ((pausedUntil.get(p.id) ?? 0) > now) return 'You’re muted for a few minutes after those messages. Cool off.'
  const k = `${kind}|${p.id}`
  const list = (sends.get(k) ?? []).filter((t) => t > now - 3_600_000)
  const [gap, perMin, perHour] = kind === 'dm' ? [1_500, 8, 120] : [3_000, 4, 12]
  if (list.length && now - list[list.length - 1]! < gap) return 'Give them a second.'
  if (list.filter((t) => t > now - 60_000).length >= perMin) return 'Slow down: that’s a lot of messages in a minute.'
  if (list.length >= perHour) return kind === 'dm' ? 'That’s enough messages for now. Try again later.' : 'That’s enough deals for now. Try again later.'
  list.push(now)
  sends.set(k, list)
  return null
}

/** Rude, gibberish or a repeat: not sent. Three strikes in an hour mute the sender for ten minutes. */
function screen(p: Player, text: string, previous?: string, now = Date.now()): string | null {
  const read = readMessage(text, previous)
  const why = read.rude ? 'Keep it civil: that one wasn’t sent.' : read.gibberish ? 'That doesn’t read as a message.' : read.repeat ? 'You just sent that.' : null
  if (!why) return null
  if (read.rude || read.gibberish) {
    const list = (strikes.get(p.id) ?? []).filter((t) => t > now - 3_600_000)
    list.push(now)
    strikes.set(p.id, list)
    if (list.length >= 3) pausedUntil.set(p.id, now + 600_000)
  }
  return why
}

/** For tests: forget the limits. */
export function resetLimits(): void {
  sends.clear()
  strikes.clear()
  pausedUntil.clear()
}

function meet(w: World, a: Player, b: Player, how: 'linkedin' | 'deal'): void {
  const st = state(w)
  const now = Date.now()
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const m = (st.met[x.id] ??= {})
    m[y.id] = { at: now, how: m[y.id]?.how === 'deal' ? 'deal' : how }
  }
  save(w)
}

// ---------------------------------------------------------------- DMs

const threadKey = (p: Player, key: string) => `dm:${p.id}:${key}`
const titleOf = (w: World, p: Player) => {
  const c = w.company(p)
  return c && c.stage !== 'dead' ? `Founder of ${c.name}` : 'Founder'
}

function append(w: World, owner: Player, key: string, msg: DmMsg, name: string, channel: 'linkedin' | 'x'): DmMsg[] {
  const thread = store(w).get<DmMsg[]>(threadKey(owner, key)) ?? []
  thread.push(msg)
  if (thread.length > 60) thread.splice(0, thread.length - 60)
  store(w).put(threadKey(owner, key), thread)
  const st = pf(w, owner)
  st.inbox = st.inbox.filter((x) => x.key !== key).concat({ key, name, channel, last: msg.text.slice(0, 80), at: msg.at }).slice(-60)
  savePf(w, owner)
  return thread
}

/** A message to another player: into both threads and inboxes, and live if they're online. */
export function playerDm(w: World, p: Player, key: string, raw: string, channel: 'linkedin' | 'x' = 'linkedin'): Result {
  const to = playerOf(w, key)
  if (!to || to.id === p.id) return fail('No such person.')
  if (blocked(w, p.id, to.id)) return fail(`You blocked ${to.name.split(' ')[0]}. Unblock them on their profile first.`)
  if (blocked(w, to.id, p.id)) return fail(`${to.name.split(' ')[0]} isn’t taking messages from you.`)
  const text = str(raw, 600)
  if (text.length < 2) return fail('Write something.')
  const mine = store(w).get<DmMsg[]>(threadKey(p, key)) ?? []
  const why = screen(p, text, [...mine].reverse().find((m) => m.from === 'you')?.text)
  if (why) return fail(why)
  const limit = rate(p, 'dm')
  if (limit) return fail(limit)
  const at = Date.now()
  const thread = append(w, p, key, { from: 'you', text, at }, to.name, channel)
  append(w, to, playerKey(p.id), { from: 'them', text, at }, p.name, channel)
  meet(w, p, to, 'linkedin')
  const live = w.online.has(to.id)
  if (live) {
    push(w, to, { k: 'pdm', key: playerKey(p.id), name: p.name, msg: { from: 'them', text, at } })
    toast(w, to, `${p.name}: ${text.length > 60 ? `${text.slice(0, 57)}…` : text}`, 'info')
  }
  return ok(undefined, { thread, live, action: 'none' })
}

// ---------------------------------------------------------------- deals

const offerId = (d: PDeal) => `${d.id}.${d.version}`
const LABEL: Record<PDealKind, string> = { partner: 'Partnership', contract: 'Contract', invest: 'Investment', intro: 'Intro', cofound: 'Co-founder invite' }

/** What the offer says in Gmail: who pays whom, for what. */
function describe(w: World, d: PDeal, viewer: string): string {
  const other = w.players.get(d.from === viewer ? d.to : d.from)
  const youPay = d.payer === viewer
  const amt = d.amount ? `$${Math.round(d.amount).toLocaleString('en-US')}` : ''
  const leadName = d.kind === 'intro' ? (introLead(w, d)?.name ?? 'an investor') : ''
  const line =
    d.kind === 'partner'
      ? `Partnership${d.amount ? `: ${youPay ? 'you pay' : 'they pay'} ${amt} up front` : ', no money changes hands'}`
      : d.kind === 'contract'
        ? `${youPay ? 'You hire' : 'Hires'} ${youPay ? (other?.name ?? 'them') : 'you'} as a contractor for ${amt}: ${d.task}`
        : d.kind === 'invest'
          ? `${youPay ? 'You invest' : 'Invests'} ${amt} for ${d.pct}% (${`$${Math.round((d.amount / Math.max(0.01, d.pct)) * 100).toLocaleString('en-US')}`} post-money)`
          : d.kind === 'intro'
            ? `Intro to ${leadName}${d.amount ? ` for ${amt} (${youPay ? 'you pay' : 'they pay'})` : ', free'}`
            : cofoundLine(w, d)
  return d.note ? `${line}. “${d.note}”` : line
}

function cofoundLine(w: World, d: PDeal): string {
  const host = liveCo(w, w.players.get(d.history[0]!.by))
  const joiner = w.players.get(d.history[0]!.by === d.from ? d.to : d.from)
  const folding = liveCo(w, joiner)
  return `Join ${host?.name ?? 'their company'} as a co-founder${folding ? ` (${folding.name} folds in: its cash, team and users)` : ''}`
}

/** The offer in the answering player's Gmail: answering it is answering this exact version. */
function postOffer(w: World, d: PDeal): void {
  const to = w.players.get(d.to)
  const from = w.players.get(d.from)
  if (!to || !from) return
  const offer: Deal = {
    id: offerId(d),
    kind: d.kind === 'invest' ? 'invest' : d.kind === 'intro' ? 'intro' : 'partner',
    from: { key: playerKey(from.id), name: from.name, role: titleOf(w, from) },
    amount: d.amount,
    terms: d.kind === 'invest' ? Math.round((d.amount / Math.max(0.01, d.pct)) * 100) : 0,
    note: describe(w, d, to.id),
    expires: d.expires,
    data: { pdeal: d.id, v: d.version, kind: d.kind },
  }
  to.offers = to.offers.filter((o) => (o.data as { pdeal?: string } | undefined)?.pdeal !== d.id).concat(offer)
  w.savePlayer(to)
  w.sendMe(to)
}

function dropOffers(w: World, d: PDeal): void {
  for (const id of [d.from, d.to]) {
    const p = w.players.get(id)
    if (!p) continue
    const before = p.offers.length
    p.offers = p.offers.filter((o) => (o.data as { pdeal?: string } | undefined)?.pdeal !== d.id)
    if (p.offers.length !== before) {
      w.savePlayer(p)
      w.sendMe(p)
    }
  }
}

/** The investor an intro is to, while they're still the giver's lead. */
function introLead(w: World, d: PDeal) {
  const c = d.giver ? liveCo(w, w.players.get(d.giver)) : null
  return c ? cfLeads(w, c).find((l) => l.key === d.task && l.kind === 'investor') : undefined
}

const cfLeads = (w: World, c: Company) => cf(w, c).leads

/** The terms of a new version, checked: amounts in range, who pays, what's needed. */
function terms(w: World, kind: PDealKind, me: Player, them: Player, a: Args, payerIsMe: boolean): { amount: number; pct: number; note: string; task: string } | string {
  const note = str(a.note, 300)
  const amount = Math.round(num(a.amount))
  const pct = Math.round(num(a.pct) * 10) / 10
  const task = str(a.task, 200)
  const myCo = liveCo(w, me)
  const payerCo = liveCo(w, payerIsMe ? me : them)
  if (kind === 'partner') {
    if (amount < 0 || amount > 1_000_000) return 'A partnership fee is between $0 and $1M.'
    if (note.length < 10) return 'Say what you’d do together.'
  } else if (kind === 'contract') {
    if (amount < 1_000 || amount > 500_000) return 'A contract pays between $1K and $500K.'
    if (task.length < 10) return 'Describe the task.'
  } else if (kind === 'invest') {
    if (amount < 1_000 || amount > 5_000_000) return 'An investment is between $1K and $5M.'
    if (pct < 0.5 || pct > 25) return 'Equity is between 0.5% and 25%.'
  } else if (kind === 'intro') {
    if (amount < 0 || amount > 50_000) return 'An intro fee is between $0 and $50K.'
  }
  if (payerIsMe && amount > 0 && (!payerCo || payerCo.cash < amount)) return `${myCo?.name ?? 'Your company'} doesn’t have ${`$${amount.toLocaleString('en-US')}`}.`
  return { amount, pct, note, task }
}

/** Proposes a deal to another player: an offer in their Gmail. */
export function propose(w: World, p: Player, a: Args): Result {
  const them = playerOf(w, str(a.to, 80))
  const kind = str(a.kind, 12) as PDealKind
  if (!['partner', 'contract', 'invest', 'intro', 'cofound'].includes(kind)) return fail('What kind of deal?')
  if (!them || them.id === p.id) return fail('Deal with whom?')
  // Two characters of one account are one person: no moving money between your own companies.
  if (w.accountOf.get(p.id) && w.accountOf.get(p.id) === w.accountOf.get(them.id)) return fail('That’s your own character.')
  if (eitherBlocked(w, p.id, them.id)) return fail(blocked(w, p.id, them.id) ? 'You blocked them.' : `${them.name.split(' ')[0]} isn’t taking deals from you.`)
  const myCo = liveCo(w, p)
  const theirCo = liveCo(w, them)
  if (!myCo) return fail('Start a company first.')
  if (theirCo?.id === myCo.id) return fail('You already run it together.')
  if (kind !== 'cofound' && !theirCo) return fail(`${them.name.split(' ')[0]} doesn’t run a company yet.`)
  const st = state(w)
  const open = st.deals.filter((d) => d.status === 'open')
  if (open.some((d) => d.kind === kind && ((d.from === p.id && d.to === them.id) || (d.from === them.id && d.to === p.id)))) return fail(`There’s already an open ${LABEL[kind].toLowerCase()} between you.`)
  if (open.filter((d) => d.from === p.id).length >= MAX_OPEN) return fail('You have enough deals waiting on answers.')
  // Who pays, for every version of the deal: the proposer for a partnership fee, a contract or an
  // offer to invest; the other side when you ask them to invest or charge them for an intro.
  const payerIsMe = kind === 'partner' || kind === 'contract' || (kind === 'invest' && str(a.dir, 6) !== 'ask')
  if (kind === 'partner' && theirCo && st.partners.includes(pairKey(myCo.id, theirCo.id))) return fail(`${myCo.name} and ${theirCo.name} are already partners.`)
  if (kind === 'intro') {
    const lead = cfLeads(w, myCo).find((l) => l.key === str(a.lead, 120) && l.kind === 'investor')
    if (!lead) return fail('Pick one of your investor leads.')
    a = { ...a, task: lead.key }
  }
  if (kind === 'cofound') {
    if (myCo.founders.length >= MAX_FOUNDERS) return fail(`${myCo.name} already has ${MAX_FOUNDERS} founders.`)
    if (theirCo && theirCo.founders.length > 1) return fail(`${them.name.split(' ')[0]} runs ${theirCo.name} with co-founders.`)
  }
  const t = kind === 'cofound' ? { amount: 0, pct: 0, note: str(a.note, 300), task: '' } : terms(w, kind, p, them, a, payerIsMe)
  if (typeof t === 'string') return fail(t)
  if (t.note) {
    const why = screen(p, t.note)
    if (why) return fail(why)
  }
  const limit = rate(p, 'deal')
  if (limit) return fail(limit)
  const now = Date.now()
  const payer = kind === 'cofound' ? null : payerIsMe ? p.id : them.id
  const d: PDeal = { id: `pd_${dealId()}`, kind, version: 1, from: p.id, to: them.id, payer, ...t, ...(kind === 'intro' ? { giver: p.id } : {}), status: 'open', expires: today() + DEAL_DAYS, at: now, history: [{ by: p.id, amount: t.amount, pct: t.pct, at: now }] }
  st.deals.push(d)
  if (st.deals.length > 300) st.deals = st.deals.filter((x) => x.status === 'open' || x.at > now - 7 * GAME_DAY_MS).slice(-300)
  save(w)
  postOffer(w, d)
  meet(w, p, them, 'deal')
  toast(w, them, `${p.name} sent you a ${LABEL[kind].toLowerCase()}. It’s in Gmail.`, 'info')
  return ok(`Sent to ${them.name.split(' ')[0]}. It’s in their Gmail.`, { deal: view(w, d, p.id) })
}

const pairKey = (a: string, b: string) => [a, b].sort().join('|')

function findOpen(w: World, id: string): PDeal | undefined {
  return state(w).deals.find((d) => d.id === id)
}

/** A new version from the side the deal waits on: the old offer can't be accepted any more. */
export function counter(w: World, p: Player, a: Args): Result {
  const [id, v] = str(a.id, 60).split('.')
  const d = id ? findOpen(w, id) : undefined
  if (!d || d.status !== 'open') return fail('That deal is closed.')
  if (d.to !== p.id) return fail('It’s their move.')
  if (String(d.version) !== v) return fail('They changed the terms: look at the new version.')
  if (d.kind === 'cofound') return fail('Accept or decline the invitation.')
  const them = w.players.get(d.from)
  if (!them) return fail('They’re gone.')
  if (eitherBlocked(w, p.id, them.id)) return fail('You can’t deal with them.')
  // A counter changes the numbers; the pitch and the task carry over unless rewritten.
  const t = terms(w, d.kind, p, them, { ...a, note: str(a.note, 300) || d.note, task: d.kind === 'contract' ? str(a.task, 200) || d.task : d.task }, d.payer === p.id)
  if (typeof t === 'string') return fail(t)
  if (t.note && t.note !== d.note) {
    const why = screen(p, t.note)
    if (why) return fail(why)
  }
  const limit = rate(p, 'deal')
  if (limit) return fail(limit)
  dropOffers(w, d)
  d.version++
  d.from = p.id
  d.to = them.id
  d.amount = t.amount
  d.pct = d.kind === 'invest' ? t.pct : 0
  d.note = t.note
  if (d.kind === 'contract') d.task = t.task
  d.expires = today() + DEAL_DAYS
  d.at = Date.now()
  d.history.push({ by: p.id, amount: d.amount, pct: d.pct, at: d.at })
  save(w)
  postOffer(w, d)
  toast(w, them, `${p.name} countered your ${LABEL[d.kind].toLowerCase()}. It’s in Gmail.`, 'info')
  return ok(`Countered. ${them.name.split(' ')[0]} has it.`, { deal: view(w, d, p.id) })
}

/** The side that made the current version takes it back. */
export function withdraw(w: World, p: Player, a: Args): Result {
  const d = findOpen(w, str(a.id, 60).split('.')[0] ?? '')
  if (!d || d.status !== 'open') return fail('That deal is closed.')
  if (d.from !== p.id) return fail('It’s waiting on you: accept or decline it.')
  d.status = 'withdrawn'
  save(w)
  dropOffers(w, d)
  toast(w, d.to, `${p.name} withdrew their ${LABEL[d.kind].toLowerCase()}.`, 'info')
  return ok('Withdrawn.')
}

/** Moves money between two companies, once, with a line in each ledger. */
function transfer(w: World, from: Company, to: Company, amount: number, why: string): void {
  if (amount <= 0) return
  from.cash = Math.round((from.cash - amount) * 100) / 100
  to.cash = Math.round((to.cash + amount) * 100) / 100
  moneyNote(w, from, -amount, `${why}: ${to.name}`)
  moneyNote(w, to, amount, `${why}: ${from.name}`)
}

function saveCos(w: World, ...cos: (Company | null | undefined)[]): void {
  for (const c of cos) {
    if (!c) continue
    w.saveCompany(c)
    w.sendCompany(c)
  }
}

/** Gmail's Accept or Decline on a player's offer. Null for any other offer. */
export function answerPlayerOffer(w: World, p: Player, args: Args): Result | null {
  const oid = str(args.id, 60)
  const offer = p.offers.find((o) => o.id === oid)
  const pid = (offer?.data as { pdeal?: string } | undefined)?.pdeal ?? (oid.startsWith('pd_') ? oid.split('.')[0] : undefined)
  if (!pid) return null
  const d = findOpen(w, pid)
  if (!offer || !d) return fail('That offer is gone.')
  if (d.status !== 'open') {
    dropOffers(w, d)
    return fail(d.status === 'withdrawn' ? 'They withdrew it.' : 'That deal is closed.')
  }
  if (offerId(d) !== oid) return fail('They changed the terms: look at the new version.')
  if (d.to !== p.id) return fail('It’s their move.')
  const them = w.players.get(d.from)
  if (str(args.answer, 10) !== 'accept') {
    d.status = 'declined'
    save(w)
    dropOffers(w, d)
    if (them) toast(w, them, `${p.name} declined your ${LABEL[d.kind].toLowerCase()}.`, 'info')
    return ok('Declined.')
  }
  if (d.expires < today()) {
    d.status = 'expired'
    save(w)
    dropOffers(w, d)
    return fail('That offer expired.')
  }
  if (!them) return fail('They’re gone.')
  if (eitherBlocked(w, p.id, them.id)) return fail('You can’t deal with them.')
  const myCo = liveCo(w, p)
  const theirCo = liveCo(w, them)
  // Everything that could fail is checked before anything is written.
  const payerCo = d.payer ? liveCo(w, w.players.get(d.payer)) : null
  const payeeCo = d.payer ? (d.payer === p.id ? theirCo : myCo) : null
  if (d.payer && (!payerCo || !payeeCo)) return fail('One of the companies is gone.')
  if (payerCo && payeeCo && payerCo.id === payeeCo.id) return fail('You already run it together.')
  if (payerCo && payerCo.cash < d.amount) return fail(`${payerCo.name} doesn’t have $${d.amount.toLocaleString('en-US')} any more.`)
  const st = state(w)
  let pre: string | null = null
  if (d.kind === 'partner' && myCo && theirCo && st.partners.includes(pairKey(myCo.id, theirCo.id))) pre = 'You’re already partners.'
  if (d.kind !== 'cofound' && (!myCo || !theirCo)) pre = 'One of the companies is gone.'
  const lead = d.kind === 'intro' ? introLead(w, d) : undefined
  if (d.kind === 'intro' && !lead) pre = 'That investor isn’t a lead any more.'
  const host = d.kind === 'cofound' ? liveCo(w, w.players.get(d.history[0]!.by)) : null
  const joiner = d.kind === 'cofound' ? (d.history[0]!.by === p.id ? them : p) : null
  const folding = joiner ? liveCo(w, joiner) : null
  if (d.kind === 'cofound') {
    if (!host || !joiner) pre = 'That company is gone.'
    else if (host.founders.length >= MAX_FOUNDERS) pre = `${host.name} already has ${MAX_FOUNDERS} founders.`
    else if (host.founders.includes(joiner.id)) pre = 'Already a co-founder.'
    else if (folding && folding.founders.length > 1) pre = `${folding.name} has other founders.`
    else if (folding && folding.cash < 0) pre = `${folding.name} owes money: settle its debts first.`
  }
  if (pre) return fail(pre)
  // Agreed: the terms are locked and the money moves, once.
  d.status = 'accepted'
  save(w)
  dropOffers(w, d)
  const day = today()
  let msg = 'Done.'
  if (d.kind === 'partner' && myCo && theirCo) {
    st.partners.push(pairKey(myCo.id, theirCo.id))
    if (payerCo && payeeCo) transfer(w, payerCo, payeeCo, d.amount, 'Partnership')
    for (const [c, o] of [[myCo, theirCo], [theirCo, myCo]] as const) {
      c.hype = clamp(c.hype + 4, 0, 100)
      c.users += clamp(Math.round(o.users * 0.05), 20, 1500)
      c.log.push({ day, text: `Partnership with ${o.name}${d.note ? `: ${d.note}` : ''}.` })
      addLeads(w, c, 1, `Partner: ${o.name}`)
      pushLeads(w, c)
    }
    w.addNews(`${myCo.name} and ${theirCo.name} team up`, 'world')
    msg = `Partners with ${theirCo.name}.`
  } else if (d.kind === 'contract' && payerCo && payeeCo) {
    transfer(w, payerCo, payeeCo, d.amount, 'Contract')
    const contractor = d.payer === p.id ? them : p
    // About $3K buys a founder-day of building.
    addProgress(payerCo, clamp(d.amount / 3_000, 0.5, 30))
    gainXp(contractor, { engineering: Math.round(d.amount / 500), product: Math.round(d.amount / 1000) })
    payerCo.log.push({ day, text: `${contractor.name} (${payeeCo.name}) took a contract: ${d.task}.` })
    payeeCo.log.push({ day, text: `Contract for ${payerCo.name}: ${d.task}.` })
    w.savePlayer(contractor)
    msg = d.payer === p.id ? `${contractor.name.split(' ')[0]} is on it.` : `You’re on it. ${payerCo.name} paid ${payeeCo.name}.`
  } else if (d.kind === 'invest' && payerCo && payeeCo) {
    transfer(w, payerCo, payeeCo, d.amount, 'Investment')
    const post = Math.round((d.amount / d.pct) * 100)
    payeeCo.raised += d.amount
    payeeCo.postMoney = Math.max(payeeCo.postMoney, post)
    payeeCo.founderPct = Math.round(payeeCo.founderPct * (1 - d.pct / 100) * 100) / 100
    payeeCo.rounds.push({ day, name: 'Strategic', amount: d.amount, postMoney: post, investors: [payerCo.name] })
    const k = `${payerCo.id}|${payeeCo.id}`
    st.stakes[k] = Math.round(((st.stakes[k] ?? 0) + d.pct) * 10) / 10
    payerCo.log.push({ day, text: `Invested $${d.amount.toLocaleString('en-US')} in ${payeeCo.name} for ${d.pct}%.` })
    payeeCo.log.push({ day, text: `${payerCo.name} invested $${d.amount.toLocaleString('en-US')} for ${d.pct}%.` })
    w.addNews(`${payerCo.name} invests $${(d.amount / 1000).toFixed(0)}K in ${payeeCo.name}`, 'raise')
    msg = d.payer === p.id ? `You own ${st.stakes[k]}% of ${payeeCo.name}.` : `${payerCo.name} invested $${d.amount.toLocaleString('en-US')}.`
  } else if (d.kind === 'intro' && lead && myCo && theirCo) {
    const giverCo = d.giver === p.id ? myCo : theirCo
    const getterCo = giverCo === myCo ? theirCo : myCo
    if (payerCo && payeeCo) transfer(w, payerCo, payeeCo, d.amount, 'Intro fee')
    const leads = cfLeads(w, getterCo)
    if (!leads.some((l) => l.key === lead.key)) leads.push({ ...lead, stage: 'lead', from: `Intro from ${giverCo.name}`, at: Date.now() })
    pushLeads(w, getterCo)
    getterCo.log.push({ day, text: `${giverCo.name} introduced you to ${lead.name} (${lead.title}).` })
    msg = giverCo === myCo ? `Introduced ${theirCo.name} to ${lead.name}.` : `${lead.name} is in your leads.`
  } else if (d.kind === 'cofound' && host && joiner) {
    if (folding) {
      transfer(w, folding, host, Math.max(0, folding.cash), `${folding.name} folds in`)
      for (const e of folding.employees) if (!host.employees.some((x) => x.key === e.key)) host.employees.push(e)
      host.users += folding.users
      host.customers += folding.customers
      const leads = cfLeads(w, host)
      for (const l of cfLeads(w, folding)) if (!leads.some((x) => x.key === l.key)) leads.push(l)
      folding.employees = []
      folding.founders = []
      folding.stage = 'dead'
      folding.log.push({ day, text: `Merged into ${host.name}.` })
    }
    host.founders.push(joiner.id)
    host.founderNames.push(joiner.name)
    host.log.push({ day, text: `${joiner.name} joined as a cofounder${folding ? `, folding in ${folding.name}` : ''}.` })
    joiner.companyId = host.id
    w.addNews(folding ? `${joiner.name} folds ${folding.name} into ${host.name} and joins as a cofounder` : `${joiner.name} joins ${host.name} as a cofounder`, 'hire')
    w.savePlayer(joiner)
    w.sendMe(joiner)
    saveCos(w, folding)
    msg = joiner.id === p.id ? `Welcome to ${host.name}!` : `${joiner.name} joined ${host.name}.`
  }
  save(w)
  saveCos(w, myCo, theirCo, host)
  meet(w, p, them, 'deal')
  toast(w, them, `${p.name} accepted your ${LABEL[d.kind].toLowerCase()}.`, 'good')
  return ok(msg)
}

function view(w: World, d: PDeal, viewer: string): PDealView {
  const lead = d.kind === 'intro' ? introLead(w, d) : undefined
  return {
    id: offerId(d),
    deal: d.id,
    kind: d.kind,
    version: d.version,
    mine: d.from === viewer,
    payer: d.payer === null ? null : d.payer === viewer ? 'you' : 'them',
    amount: d.amount,
    pct: d.pct,
    note: d.note,
    task: d.kind === 'intro' ? (lead?.name ?? 'an investor') : d.task,
    status: d.status,
  }
}

// ---------------------------------------------------------------- blocking and reports

export function block(w: World, p: Player, key: string, on: boolean): Result {
  const them = playerOf(w, key)
  if (!them || them.id === p.id) return fail('Block whom?')
  const st = state(w)
  const list = new Set(st.blocks[p.id] ?? [])
  if (on) list.add(them.id)
  else list.delete(them.id)
  st.blocks[p.id] = [...list]
  // Blocking closes what's open between you.
  if (on)
    for (const d of st.deals)
      if (d.status === 'open' && ((d.from === p.id && d.to === them.id) || (d.from === them.id && d.to === p.id))) {
        d.status = 'withdrawn'
        dropOffers(w, d)
      }
  save(w)
  return ok(on ? `Blocked ${them.name}. They can’t message you or send you deals.` : `Unblocked ${them.name}.`)
}

export function report(w: World, p: Player, key: string, raw: string): Result {
  const them = playerOf(w, key)
  if (!them || them.id === p.id) return fail('Report whom?')
  const why = str(raw, 300)
  if (why.length < 5) return fail('Say what happened.')
  const st = state(w)
  const now = Date.now()
  if (st.reports.filter((r) => r.by === p.id && r.at > now - 3_600_000).length >= 5) return fail('You’ve sent several reports already. We’re on it.')
  st.reports.push({ by: p.id, about: them.id, why, at: now })
  if (st.reports.length > 500) st.reports.splice(0, st.reports.length - 500)
  console.warn(`[fta report] ${p.id} reported ${them.id}: ${why.slice(0, 120)}`)
  save(w)
  block(w, p, key, true)
  return ok(`Thanks. ${them.name.split(' ')[0]} is blocked, and the report is logged.`)
}

// ---------------------------------------------------------------- how players see each other

function stakeOf(w: World, holder: Company | null, of: Company | null): number {
  return holder && of ? (state(w).stakes[`${holder.id}|${of.id}`] ?? 0) : 0
}

export function playerInfo(w: World, p: Player, them: Player): PlayerInfo {
  const c = w.company(them)
  const co = c && c.stage !== 'dead' ? c : null
  const mine = liveCo(w, p)
  return {
    id: them.id,
    company: co?.name ?? null,
    companyId: co?.id ?? null,
    stage: co?.stage ?? null,
    archetype: co ? archetypeOf(co.archetype).name : null,
    valuation: co ? valuationOf(co) : 0,
    users: co?.users ?? 0,
    mrr: co?.mrr ?? 0,
    founders: co?.founderNames ?? [them.name],
    online: w.online.has(them.id),
    blocked: blocked(w, p.id, them.id),
    blockedYou: blocked(w, them.id, p.id),
    teammate: !!co && co.id === mine?.id,
    deals: state(w)
      .deals.filter((d) => (d.from === p.id && d.to === them.id) || (d.from === them.id && d.to === p.id))
      .slice(-8)
      .reverse()
      .map((d) => view(w, d, p.id)),
    stake: stakeOf(w, mine, co),
    theirStake: stakeOf(w, co, mine),
    leads: mine ? cfLeads(w, mine).filter((l) => l.kind === 'investor' && l.stage === 'lead').map((l) => ({ key: l.key, name: l.name, title: l.title })) : [],
  }
}

function playerCard(w: World, p: Player, them: Player): LiCard {
  const c = w.company(them)
  const co = c && c.stage !== 'dead' ? c : null
  return { key: playerKey(them.id), name: them.name, headline: co ? `Founder of ${co.name} · ${co.stage} · ${archetypeOf(co.archetype).name}` : 'Founder, between companies', employer: co?.name ?? '', industry: co ? archetypeOf(co.archetype).name : '', hood: w.online.has(them.id) ? 'Online now' : 'Dallas', openToWork: false, investor: false, look: them.look, connections: Object.keys(state(w).met[them.id] ?? {}).length, ask: null, known: !!state(w).met[p.id]?.[them.id], player: true }
}

/**
 * Other real players as LinkedIn cards: those whose name, company, market or stage has a word of
 * the query, or for the Players and Founders chips everyone (online first). At most 60, so a city of
 * a thousand founders searches as fast as an empty one.
 */
export function playerCards(w: World, p: Player, q = '', role = ''): LiCard[] {
  const terms = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1)
  if (!terms.length && role !== 'player' && role !== 'founder') return []
  const found: Player[] = []
  for (const them of w.players.values()) {
    if (them.id === p.id) continue
    if (terms.length) {
      const c = w.company(them)
      const hay = `${them.name} ${c && c.stage !== 'dead' ? `${c.name} ${archetypeOf(c.archetype).name} ${c.stage}` : ''}`.toLowerCase()
      if (!terms.some((t) => hay.includes(t))) continue
    }
    found.push(them)
  }
  return found
    .sort((a, b) => Number(w.online.has(b.id)) - Number(w.online.has(a.id)))
    .slice(0, 60)
    .map((them) => playerCard(w, p, them))
}

export function playerProfile(w: World, p: Player, key: string): LiProfile | null {
  const them = playerOf(w, key)
  if (!them || them.id === p.id) return null
  const card = playerCard(w, p, them)
  const info = playerInfo(w, p, them)
  const c = info.companyId ? w.companies.get(info.companyId) : null
  const top = Object.entries(them.xp)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([k, v]) => [k, Math.round(v)] as [string, number])
  return { ...card, age: 0, about: c ? `${c.oneLiner} · ${c.users.toLocaleString('en-US')} users · $${Math.round(c.mrr).toLocaleString('en-US')} MRR · raised $${Math.round(c.raised).toLocaleString('en-US')}` : 'Between companies.', skills: top, interests: [], check: null, pl: info }
}

/** Players you've messaged or dealt with, for Contacts. */
export function playerContacts(w: World, p: Player): Contact[] {
  const out: Contact[] = []
  const inbox = pf(w, p).inbox
  for (const [id, m] of Object.entries(state(w).met[p.id] ?? {})) {
    const them = w.players.get(id)
    if (!them) continue
    const key = playerKey(id)
    out.push({ key, name: them.name, title: titleOf(w, them), look: them.look, how: m.how, where: m.how === 'deal' ? 'A deal' : 'LinkedIn', at: m.at, note: inbox.find((x) => x.key === key)?.last ?? '', canMeet: false })
  }
  return out
}

/**
 * Other players' companies in the Rivals tab, with how they stand with you: the ones you have
 * something going with first, then your market's biggest, then whoever's online (at most 20).
 */
export function playerRivals(w: World, p: Player): RivalView[] {
  const mine = liveCo(w, p)
  const st = state(w)
  const ranked: { c: Company; rank: number }[] = []
  for (const c of w.companies.values()) {
    if (c.stage === 'dead' || isRival(c) || c.id === mine?.id || !c.founders.some((f) => w.players.has(f))) continue
    const tied = !!mine && (mine.lawsuits.some((l) => l.vs === c.id && l.status === 'filed') || st.partners.includes(pairKey(mine.id, c.id)) || !!st.stakes[`${mine.id}|${c.id}`] || !!st.stakes[`${c.id}|${mine.id}`] || st.deals.some((d) => d.status === 'open' && ((d.from === p.id && c.founders.includes(d.to)) || (d.to === p.id && c.founders.includes(d.from)))))
    const rank = tied ? 3e9 : mine && c.archetype === mine.archetype ? 2e9 + c.users : c.founders.some((f) => w.online.has(f)) ? 1e9 + c.users : c.users
    ranked.push({ c, rank })
  }
  ranked.sort((a, b) => b.rank - a.rank)
  const out: RivalView[] = []
  for (const { c } of ranked.slice(0, 20)) {
    const f = c.founders.map((id) => w.players.get(id)).find((x): x is Player => !!x)!
    out.push({ key: playerKey(f.id), founder: c.founderNames.join(' & '), company: c.name, companyId: c.id, oneLiner: c.oneLiner, archetype: c.archetype, style: 'player', look: f.look, stage: c.stage, users: c.users, mrr: c.mrr, raised: c.raised, valuation: valuationOf(c), employees: c.employees.length, last: c.log[c.log.length - 1]?.text ?? '', at: null, player: true, ...(mine ? { rel: playerRelation(w, p, mine, c) } : {}) })
  }
  return out
}

function playerRelation(w: World, p: Player, mine: Company, c: Company): RivalRelation {
  const suit = mine.lawsuits.find((l) => l.vs === c.id && l.status === 'filed')
  if (suit) return { tone: 'bad', text: suit.ours === 'defendant' ? `Suing you for $${suit.damages.toLocaleString('en-US')}: hearing day ${suit.hearing}` : `You're suing them: hearing day ${suit.hearing}` }
  const st = state(w)
  const open = st.deals.find((d) => d.status === 'open' && ((d.to === p.id && c.founders.includes(d.from)) || (d.from === p.id && c.founders.includes(d.to))))
  if (open) return { tone: 'good', text: open.to === p.id ? `Sent you a ${LABEL[open.kind].toLowerCase()}: answer in Gmail` : `Your ${LABEL[open.kind].toLowerCase()} is waiting on them` }
  const stake = stakeOf(w, mine, c)
  if (stake) return { tone: 'good', text: `You own ${stake}%` }
  if (st.partners.includes(pairKey(mine.id, c.id))) return { tone: 'good', text: 'Partners' }
  if (c.archetype === mine.archetype) return { tone: 'neutral', text: `Same market: ${archetypeOf(c.archetype).name}` }
  return { tone: 'neutral', text: 'Different market: a possible partner' }
}

/** Posts by players you blocked (and their companies) stay off your X. */
export function hiddenAuthors(w: World, p: Player): Set<string> {
  const out = new Set<string>()
  for (const id of state(w).blocks[p.id] ?? []) {
    out.add(id)
    const them = w.players.get(id)
    if (them?.companyId) out.add(them.companyId)
  }
  return out
}

// ---------------------------------------------------------------- suits between players

// Filing, damages and the cooldown between suits are economy.ts's, for every suit.

/** Civil cases a judge is ruling on right now: one ruling per case, however many arguments arrive. */
export const ruling = new Set<string>()

// ---------------------------------------------------------------- the day: competition, lapses, Founder of the Month

/** Real competitors a company tracks: its market's biggest few. */
const REAL_RIVALS = 3

/**
 * Real players in the same market eat each other's share, like rivals do (with no made-up moves):
 * each launched company competes with its market's three biggest. A few hundred companies a step.
 */
export async function competeDay(w: World): Promise<void> {
  const live: Company[] = []
  const rivals = new Set<string>()
  for (const c of w.companies.values()) {
    if (isRival(c)) rivals.add(c.name)
    else if (c.stage !== 'dead' && c.founders.some((f) => w.players.has(f))) live.push(c)
  }
  const names = new Set(live.map((c) => c.name))
  const top = new Map<string, Company[]>()
  for (const c of live) {
    if (!c.product.launched) continue
    const list = top.get(c.archetype)
    if (list) list.push(c)
    else top.set(c.archetype, [c])
  }
  for (const [k, list] of top) top.set(k, list.sort((a, b) => b.users - a.users).slice(0, REAL_RIVALS + 1))
  for (let i = 0; i < live.length; i += 200) {
    await yieldTick()
    timed('fta.mp.compete', () => {
      for (const c of live.slice(i, i + 200)) competeWith(w, c, c.product.launched ? (top.get(c.archetype) ?? []).filter((o) => o !== c).slice(0, REAL_RIVALS) : [], names, rivals)
    })
  }
}

function competeWith(w: World, c: Company, same: Company[], names: Set<string>, rivals: Set<string>): void {
  const keep = new Set(same.map((o) => o.name))
  let changed = false
  const before = c.competitors.length
  c.competitors = c.competitors.filter((x) => !names.has(x.name) || keep.has(x.name) || rivals.has(x.name))
  if (c.competitors.length !== before) changed = true
  // Real companies (rival startups included) make their own moves: the sim invents none for them.
  for (const x of c.competitors)
    if (x.aggression && (names.has(x.name) || rivals.has(x.name))) {
      x.aggression = 0
      changed = true
    }
  for (const o of same) {
    const share = Math.round(clamp(0.04 + (0.3 * o.users) / (c.users + o.users + 200), 0.03, 0.3) * 1000) / 1000
    const strength = clamp(Math.round(o.product.quality / 10), 1, 10)
    const entry = c.competitors.find((x) => x.name === o.name)
    if (entry && entry.share === share && entry.strength === strength) continue
    if (entry) Object.assign(entry, { share, strength, cash: o.cash, aggression: 0 })
    else c.competitors.push({ name: o.name, blurb: `${o.oneLiner} (${o.founderNames.join(', ')}: a real founder)`, strength, cash: o.cash, aggression: 0, share })
    changed = true
  }
  if (changed) w.saveCompany(c)
}

const monthOf = (day: number) => new Date(EPOCH + day * 86_400_000).toISOString().slice(0, 7)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** The first day of a new game month: TechCrunch names last month's top real founder. */
export function monthDay(w: World, day: number): string | null {
  const st = state(w)
  const m = monthOf(day)
  if (st.month === m) return null
  const prev = st.month
  st.month = m
  save(w)
  if (!prev || st.months.includes(prev)) return null
  const top = [...w.companies.values()].filter((c) => c.stage !== 'dead' && !isRival(c) && c.founders.some((f) => w.players.has(f))).sort((a, b) => valuationOf(b) - valuationOf(a))[0]
  if (!top) return null
  st.months.push(prev)
  st.months = st.months.slice(-24)
  save(w)
  const who = top.founderNames.join(' and ')
  const month = MONTHS[Number(prev.slice(5)) - 1] ?? prev
  pressStory(w, `Founder of the Month: ${who} of ${top.name}`, `${month}'s fastest-rising real founder${top.founderNames.length > 1 ? 's' : ''}: ${top.oneLiner}, ${top.users.toLocaleString('en-US')} users, valued around $${(valuationOf(top) / 1e6).toFixed(1)}M.`, top.name, 'good')
  top.hype = clamp(top.hype + 8, 0, 100)
  addLeads(w, top, 1, 'Founder of the Month', 'investor')
  pushLeads(w, top)
  w.saveCompany(top)
  w.sendCompany(top)
  for (const f of top.founders) toast(w, f, `TechCrunch named you Founder of the Month.`, 'good')
  return top.name
}

/** Deals nobody answered lapse. */
export function lapseDeals(w: World, day = today()): void {
  let changed = false
  for (const d of state(w).deals)
    if (d.status === 'open' && d.expires < day) {
      d.status = 'expired'
      dropOffers(w, d)
      changed = true
    }
  if (changed) save(w)
}

/** Every game day, from FTA's tick. */
export async function mpDay(w: World, day: number): Promise<void> {
  await yieldTick()
  timed('fta.mp.lapse', () => lapseDeals(w, day))
  await competeDay(w)
  await yieldTick()
  timed('fta.mp.month', () => monthDay(w, day))
}

/** The page's actions. */
export const MP_ACTIONS: Record<string, (w: World, s: Session, p: Player, a: Args) => Result> = {
  mp_propose: (w, _s, p, a) => propose(w, p, a),
  mp_counter: (w, _s, p, a) => counter(w, p, a),
  mp_withdraw: (w, _s, p, a) => withdraw(w, p, a),
  mp_block: (w, _s, p, a) => block(w, p, str(a.key, 80), a.on !== false),
  mp_report: (w, _s, p, a) => report(w, p, str(a.key, 80), str(a.why, 300)),
}
