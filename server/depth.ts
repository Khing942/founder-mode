// After the first hour: set pieces in real places. Each company walks its archetype's chain
// (chains.ts: City Hall's RFP, a Navy pilot, Pier 70 to the port, a sponsor bank, YC office hours to
// a Show HN, a viral week, a SMU Southwestern pilot), books partner meetings into real VC offices, pitches YC
// Demo Day against a two-minute clock, moves up office tiers, throws an offsite or a launch party,
// and ends with an IPO road show and pricing day, or a big-tech offer it can negotiate. A scene is a
// short conversation the model judges answer by answer (the rules stand in when it's away) or a
// decision; the rules decide passing, pay each reward once and move the company on. The state is
// the company's (`c.ext.depth`), shared by cofounders; a conversation in progress lives in memory.

import { money } from '../src/engine/math'
import { GAME_DAY_MS, GAME_HOUR_MS, timeAt, worldTime } from '../src/shared/clock'
import type { Look } from '../src/engine/art/people'
import type { Company, Deal, Player, Skill, Target } from '../src/shared/model'
import { archetypeOf, placeMatches, unlocksOf } from '../src/worlds/sf/archetypes'
import type { Building } from '../src/worlds/sf/city'
import { ACQUIRERS, ACQUISITION, ASKS, chainFor, CULTURE, type CultureKind, cultureCost, DEMO_DAY, type Effect, officeTier, OFFICE_TIERS, PARTNER_MEETING, PRICE_TERMS, PRICING, ROADSHOW, type SceneDef, sceneById, type ScenePlace } from '../src/worlds/sf/chains'
import { personFromKey } from '../src/worlds/sf/people'
import { buildingById } from '../src/worlds/sf/regions'
import { ECON, sheetAmount } from '../src/worlds/sf/economy'
import { investorBoost } from '../src/shared/packs'
import { dealId, fairPostMoney, ipoGaps, valuationOf } from '../src/worlds/sf/sim'
import { unitDirectory } from '../src/worlds/sf/units'
import { bookDeal, signedWith } from './actions'
import type { ChatMessage } from './ai'
import { askWith, asNum, asStr, honestChoices, NONSENSE_RULE, textScore } from './fta-ai'
import { cf, pf, push, savePf } from './fta-core'
import { refOf } from './fta-places'
import { type ActCtx, aiAllowed, type Args, buildingOf, buildingsOf, clamp, credit, fail, gainXp, type ModuleObjective, num, ok, registerModule, type Result, str, whereIs } from './kit'
import { asLines, companyFacts, fillChoices, readMessage, trueNumbers } from './prompts'
import type { DepthView, LiveView, PartnerMeeting, SceneCard, SceneKind, SceneLine, Verdict } from '../src/shared/depth'
import type { Session, World } from './world'

// ---------------------------------------------------------------- state

export interface Depth {
  /** The archetype's chain, the next scene in it, scenes passed, and when a failed one may be retried. */
  chain: string
  step: number
  passed: string[]
  retry: Record<string, number>
  meetings: PartnerMeeting[]
  demo: { opens: number; closes: number; done: boolean } | null
  /** Road show meetings passed (0..3) and the pricing chosen (PRICE_TERMS index). */
  road: number
  priced: number | null
  acquirer: { name: string; offer: number; negotiated: boolean; closed: boolean } | null
  /** Game day each culture event was last held. */
  culture: Partial<Record<CultureKind, number>>
  /** When partner meetings were last booked. */
  bookedAt?: number
  /** The best office tier already celebrated (`tierSeen`: set once, so an old save's office isn't news). */
  tier: number
  tierSeen?: boolean
}

export function depthOf(c: Company): Depth {
  let d = c.ext.depth as Depth | undefined
  if (!d) {
    d = { chain: chainFor(c.archetype).id, step: 0, passed: [], retry: {}, meetings: [], demo: null, road: 0, priced: null, acquirer: null, culture: {}, tier: 0 }
    c.ext.depth = d
  }
  return d
}

/** A conversation in progress: one per player, kept in memory (a restart ends it). */
interface Live {
  scene: string
  meeting?: string
  key: string
  name: string
  look: Look
  lines: SceneLine[]
  scores: number[]
  strikes: number
  started: number
  deadline: number | null
  offline: boolean
  result: Verdict | null
  /** Answers to tap for the question on the table. */
  replies?: string[]
}

const live = new Map<string, Live>()

// ---------------------------------------------------------------- what's on offer

/** The first hour is done: v1 is out and someone has paid for it. */
export const afterFirstHour = (c: Company) => c.product.version >= 1 && c.customers + c.paying >= 1

const card = (sc: SceneDef, kind: SceneKind, label: string, extra: Partial<SceneCard> = {}): SceneCard => ({ id: sc.id, kind, title: sc.title, how: sc.how, label, place: sc.place ?? null, via: sc.via ?? null, person: sc.person, opensAt: null, ...extra })

/** Every set piece open to the company now or soon, most pressing first. */
export function cardsFor(c: Company, now = Date.now()): SceneCard[] {
  const d = depthOf(c)
  const out: SceneCard[] = []
  if (d.demo && !d.demo.done && now < d.demo.closes) out.push(card(DEMO_DAY, 'demo', 'Y Combinator Demo Day', { opensAt: now < d.demo.opens ? d.demo.opens : null }))
  if (d.acquirer && !d.acquirer.negotiated && !d.acquirer.closed) out.push(card(ACQUISITION, 'acquire', `${d.acquirer.name} offers ${money(d.acquirer.offer)}`))
  if (!c.ipo && c.stage !== 'dead' && !d.acquirer?.closed && !ipoGaps(c).length) {
    if (d.road < ROADSHOW.length) out.push(card(ROADSHOW[d.road]!, 'road', `IPO road show · ${d.road + 1} of ${ROADSHOW.length}`))
    else if (d.priced === null) out.push(card(PRICING, 'price', 'IPO pricing day'))
  }
  const chain = chainFor(c.archetype)
  const sc = chain.scenes[d.step]
  if (sc && afterFirstHour(c)) out.push(card(sc, 'chain', `${chain.name} · ${d.step + 1} of ${chain.scenes.length}`, { opensAt: (d.retry[sc.id] ?? 0) > now ? d.retry[sc.id]! : null }))
  for (const m of d.meetings)
    if (!m.done && now < m.until) out.push(card(PARTNER_MEETING, 'partner', `with ${m.name}`, { place: { building: m.building, label: m.firm }, person: `${m.name}, ${m.title}`, meeting: m.key, opensAt: now < m.at ? m.at : null }))
  return out
}

/** Where a scene happens, as an objective's target: the building itself, or the nearest of its kind. */
function targetOf(w: World, p: Player, sc: SceneCard): Target | null {
  if (!sc.place) return { app: 'calendar' }
  const b = sc.place.building ? buildingById(sc.place.building) : undefined
  if (b?.door) return { building: b.id, kind: b.kind, label: sc.place.label }
  if (!sc.place.group) return null
  const s = w.online.get(p.id)
  const near = buildingsOf(sc.place.group, s ? whereIs(s) : null)[0]
  return near ? { building: near.id, kind: near.kind, label: near.name } : { kind: sc.place.group, label: sc.place.label }
}

/** Is the player standing where a scene happens? */
function atPlace(s: Session, place: ScenePlace | null): boolean {
  if (!place) return true
  const b = buildingOf(s.map)
  if (!b) return false
  const floor = Number(s.map.split(':')[2] ?? 0)
  if (place.building && buildingById(place.building)) return b.id === place.building && (place.floor === undefined || floor === place.floor)
  return !!place.group && placeMatches(place.group, b.kind)
}

// ---------------------------------------------------------------- the people in them

/** A scene's person: a stable name and face for this company (resolvable anywhere, for a term sheet). */
function personFor(c: Company, sc: SceneDef): { key: string; name: string; look: Look } {
  const key = `ag|sc|${sc.id}-${c.id}|${sc.role}`
  const npc = personFromKey(key)!
  return { key, name: npc.name, look: npc.look }
}

/** A partner at a real firm: an investor whose firm is that office's, with a partner's title if one turns up. */
function partnerAt(w: World, b: Building, c: Company, salt: string): { key: string; name: string; title: string } {
  let pick: { key: string; name: string; title: string } | null = null
  for (let n = 0; n < 60; n++) {
    const key = `ag|${salt}|${b.id}-${c.id}-${n}|investor`
    const npc = personFromKey(key)
    // A partner who already invested sends a colleague next time.
    if (!npc?.investor || signedWith(w, c, key, 'invest')) continue
    const mine = npc.investor.firm === b.name
    const one = { key, name: npc.name, title: mine ? npc.title : `Partner at ${b.name}` }
    if (mine && /partner/i.test(npc.title)) return one
    pick ??= one
  }
  return pick ?? { key: `ag|${salt}|${b.id}-${c.id}-0|investor`, name: 'A partner', title: `Partner at ${b.name}` }
}

// ---------------------------------------------------------------- rewards

const skillOf = (c: Company): Skill => (archetypeOf(c.archetype).thesis.skills[0] as Skill | undefined) ?? 'charisma'

/** A term sheet into the player's offers, sized to the company's stage (the negotiation module haggles it). */
/**
 * A term sheet into the player's offers, sized from traction (economy.ts `sheetAmount`: revenue,
 * less what's raised; a fixed amount is the most it can be). Null when the partner passes.
 * The negotiation module haggles it.
 */
function termSheet(p: Player, c: Company, from: { key: string; name: string; role: string }, fixed: number, score: number): Deal | null {
  // Term sheets already in hand count against the room, so three meetings can't triple it.
  const pending = p.offers.filter((o) => o.kind === 'invest' && o.from.key !== from.key).reduce((s, o) => s + o.amount, 0)
  const sheet = sheetAmount({ mrr: c.mrr, raised: c.raised + pending }, fixed > 0 ? fixed : Infinity)
  // Big investors (optional support pack): term sheets are 25% bigger too.
  const amount = Math.round((sheet * investorBoost(c)) / 1000) * 1000
  if (!sheet) return null
  const post = Math.max(amount * 4, Math.round((fairPostMoney(c) * (0.85 + clamp(score - 60, -20, 40) / 200)) / 50_000) * 50_000)
  const day = worldTime(Date.now()).day
  const deal: Deal = { id: dealId(), kind: 'invest', from, amount, terms: post, note: `Term sheet: ${money(amount)} at ${money(post)} post`, expires: day + 3 }
  p.offers = p.offers.filter((o) => !(o.kind === 'invest' && o.from.key === from.key)).concat(deal)
  return deal
}

/** Pays an effect into the company (and the player's skills); returns the lines that say what happened. */
function applyEffect(w: World, p: Player, c: Company, e: Effect, from: { key: string; name: string; role: string }, why: string, score = 60): string[] {
  const lines: string[] = []
  const day = worldTime(Date.now()).day
  if (e.cash && e.cash > 0) {
    credit(w, p, e.cash, why)
    lines.push(`+${money(e.cash)}`)
  } else if (e.cash && e.cash < 0) {
    c.cash = Math.round(c.cash + e.cash)
    lines.push(`${money(e.cash)} held in reserve`)
  }
  if (e.contract) {
    bookDeal(w, p, c, { id: dealId(), kind: 'buy', from, amount: e.contract, terms: 0, note: why, expires: day }, day)
    lines.push(`Contract: +${money(e.contract)} a month`)
  }
  if (e.users) {
    c.users += e.users
    lines.push(`+${e.users.toLocaleString('en-US')} users`)
  }
  if (e.hype) {
    c.hype = clamp(c.hype + e.hype, 0, 100)
    lines.push(`${e.hype > 0 ? '+' : ''}${e.hype} hype`)
  }
  if (e.morale) {
    c.morale = clamp(c.morale + e.morale, 0, 100)
    for (const em of c.employees) em.morale = clamp(em.morale + e.morale, 0, 100)
    lines.push(`Team morale ${e.morale > 0 ? '+' : ''}${e.morale}`)
  }
  if (e.xp) {
    gainXp(p, { [skillOf(c)]: e.xp })
    lines.push(`+${e.xp} XP`)
  }
  if (e.unlock) {
    // A chain several kinds of company share grants each its own milestone.
    const u = unlocksOf(c.archetype, [e.unlock])[0] ?? archetypeOf(c.archetype).unlocks[0]
    if (u && !c.unlocks.includes(u.id)) {
      c.unlocks.push(u.id)
      c.log.push({ day, text: `Unlocked: ${u.name}. ${u.blurb}` })
      w.addNews(`${c.name} lands ${/^[aeiou]/i.test(u.name) ? 'an' : 'a'} ${u.name.toLowerCase()}`, 'world')
      lines.push(`Unlocked ${u.name}`)
    }
  }
  if (e.termSheet) {
    const t = termSheet(p, c, from, e.termSheet, score)
    lines.push(t ? `Term sheet: ${money(t.amount)} at ${money(t.terms)} post (in your offers)` : 'They like it, but want to see more revenue before they invest.')
  }
  w.saveCompany(c)
  w.sendCompany(c)
  w.savePlayer(p)
  return lines
}

// ---------------------------------------------------------------- judging

/** The parts of a rubric ("a real price, a pilot scope, a timeline") and the words that show each. */
function rubricParts(rubric: string): { text: string; words: string[] }[] {
  return rubric
    .replace(/\.$/, '')
    .split(/,|;| and /)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => ({ text: t.replace(/^(a|an|the)\s+/i, ''), words: t.toLowerCase().split(/[^a-z]+/).filter((x) => x.length >= 5) }))
}

/** Without the model: length and specifics, plus each part of the rubric the answer touches; the next question is the scene's own. */
function ruleTurn(sc: SceneDef, said: string, turn: number, last: boolean, passing: boolean): { reply: string; score: number } {
  const lower = said.toLowerCase()
  const hits = rubricParts(sc.rubric).filter((r) => r.words.some((x) => lower.includes(x))).length
  const score = textScore(said, Math.min(4, hits) * 5)
  if (last) return { reply: passing ? 'That works for me.' : 'Not convinced yet. Come back when you can show it.', score }
  return { reply: `Okay. ${ASKS[sc.id]?.[turn - 1] ?? 'What’s the hardest part, honestly?'}`, score }
}

const JUDGE_FN = {
  name: 'judge',
  description: 'Your reply in character, and a score for the founder’s latest answer.',
  schema: {
    type: 'object',
    properties: {
      reply: { type: 'string', description: 'One or two short sentences.' },
      score: { type: 'integer', description: '0..100 for their latest answer against the rubric.' },
      replies: { type: 'array', items: { type: 'string' }, description: '3 or 4 answers the founder could give to your follow-up question, first person, under 35 words each, in random order and NOT all equally good: one strong and specific, one vague, one that dodges or overpromises. Only the TRUE numbers. Empty if this was their last answer.' },
    },
    required: ['reply', 'score', 'replies'],
  },
} as const

/**
 * Answers to tap, by rules: what it is and what it costs, the true traction, candor, and a
 * question back. Never the rubric's own words, so a tap is a choice and not the answer key.
 */
function sceneReplies(c: Company): string[] {
  const buyer = c.thesis.idealCustomer
  return [
    `${c.name} is ${c.oneLiner.charAt(0).toLowerCase()}${c.oneLiner.slice(1).replace(/[.!?]+$/, '')}, at ${money(c.thesis.price)} a month for ${buyer}.`,
    c.users || c.customers ? `Today: ${c.users.toLocaleString('en-US')} users, ${c.customers} paying customers, ${money(c.mrr)} MRR.` : 'No paying customers yet. That’s exactly what I’m here to change.',
    'Honestly? We’re early, and I’d rather tell you that than oversell it.',
    'What would make this a yes for you?',
  ]
}

async function judgeTurn(s: Session, p: Player, c: Company, sc: SceneDef, L: Live, said: string, last: boolean): Promise<{ reply: string; score: number; model: string | null; replies?: string[] }> {
  const turn = L.lines.filter((l) => l.who === 'you').length
  const avg = (L.scores.reduce((a, b) => a + b, 0) + ruleTurn(sc, said, turn, false, false).score) / (L.scores.length + 1)
  const rules = () => ({ ...ruleTurn(sc, said, turn, last, avg >= sc.pass), model: null })
  if (!aiAllowed(s, p)) return rules()
  const system = [
    `You are ${L.name}, ${sc.person}.`,
    sc.brief,
    `What a strong answer shows: ${sc.rubric}`,
    companyFacts(c),
    'Score the founder’s latest answer 0-100 against that. A claim that contradicts the TRUE numbers scores under 20; a vague one under 40; a specific, honest one 70 or more.',
    NONSENSE_RULE,
    last ? 'That was their last answer: give your decision in one or two short sentences, in character.' : 'Reply in character in one or two short sentences, then ask exactly one pointed follow-up question.',
  ].join('\n')
  const history: ChatMessage[] = L.lines.slice(0, -1).map((l) => ({ role: l.who === 'you' ? 'user' : 'assistant', content: l.text }))
  const res = await askWith<{ reply?: unknown; score?: unknown; replies?: unknown }>(system, history, said, JUDGE_FN as never, { maxTokens: 420, temperature: 0.7 })
  if (!res.data) return rules()
  const reply = asStr(res.data.reply, 320)
  if (!reply) return rules()
  // A one-liner can't carry a meeting, whatever the model says (a term sheet can hang on this).
  const score = Math.round(asNum(res.data.score, 0, 100, 50))
  const words = said.trim().split(/\s+/).filter(Boolean).length
  return { reply, score: words < 5 ? Math.min(30, score) : score, model: res.model, replies: honestChoices(asLines(res.data.replies, 240), trueNumbers(c)) }
}

// ---------------------------------------------------------------- the view

function liveView(L: Live | undefined, c: Company): LiveView | null {
  const sc = L ? sceneById(L.scene) : undefined
  if (!L || !sc) return null
  const used = L.lines.filter((l) => l.who === 'you').length
  const m = L.meeting ? depthOf(c).meetings.find((x) => x.key === L.meeting) : undefined
  return { scene: sc.id, title: sc.title, person: { name: L.name, title: m ? m.title : sc.person, look: L.look }, lines: L.lines, turnsLeft: Math.max(0, sc.turns - used), deadline: L.deadline, choices: sc.choices && !L.result ? sc.choices.map((x) => x.label) : null, decision: !!sc.choices, result: L.result, offline: L.offline, replies: L.result || sc.choices ? [] : (L.replies ?? sceneReplies(c)) }
}

function founders(w: World, c: Company): Player[] {
  return c.founders.map((f) => w.players.get(f)).filter((x): x is Player => !!x)
}

export function depthView(w: World, p: Player, c: Company, now = Date.now()): DepthView {
  const d = depthOf(c)
  const chain = chainFor(c.archetype)
  const cards = cardsFor(c, now)
  const team = c.founders.length + c.employees.length
  const tier = officeTier(c, founders(w, c), (id) => unitDirectory().get(id), buildingById)
  return {
    chain: { name: chain.name, step: Math.min(d.step, chain.scenes.length), total: chain.scenes.length },
    next: cards.find((x) => !x.opensAt) ?? null,
    cards,
    meetings: d.meetings.filter((m) => now < m.until + GAME_DAY_MS),
    demo: d.demo,
    road: d.road,
    priced: d.priced,
    acquirer: d.acquirer,
    culture: { offsite: { cost: cultureCost('offsite', team), readyDay: (d.culture.offsite ?? -99) + CULTURE.offsite.days }, party: { cost: cultureCost('party', team), readyDay: (d.culture.party ?? -99) + CULTURE.party.days } },
    tier,
    tierName: OFFICE_TIERS[tier]!,
    live: liveView(live.get(p.id), c),
  }
}

/** Tells every founder online what changed. */
function pushView(w: World, c: Company): void {
  for (const f of c.founders) {
    const p = w.players.get(f)
    if (p && w.online.has(f)) w.sendExt(p, 'depth', depthView(w, p, c))
  }
}

const moment = (w: World, p: Player, title: string, lines: string[]) => {
  const s = w.online.get(p.id)
  if (s) w.send(s, { t: 'reward', title, lines })
}

// ---------------------------------------------------------------- scenes

function open(ctx: ActCtx, args: Args): Result {
  const { s, p, c, now } = ctx
  if (!c) return fail('Start a company first.')
  const id = str(args.id, 40)
  const was = live.get(p.id)
  if (was && was.scene === id && !was.result) return ok(undefined, { live: liveView(was, c) })
  const sc = sceneById(id)
  const offer = cardsFor(c, now).find((x) => x.id === id && (!args.meeting || x.meeting === str(args.meeting, 160)))
  if (!sc || !offer) return fail('That isn’t on right now.')
  if (offer.opensAt) return fail(offer.kind === 'chain' ? `Not yet: try again ${worldTime(offer.opensAt).label}.` : `It starts ${worldTime(offer.opensAt).label}.`)
  if (!atPlace(s, offer.place)) return fail(`That happens at ${offer.place?.label ?? 'another place'}.`)
  const m = offer.meeting ? depthOf(c).meetings.find((x) => x.key === offer.meeting) : undefined
  const who = m ? { key: m.key, name: m.name, look: personFromKey(m.key)?.look ?? personFor(c, sc).look } : personFor(c, sc)
  const L: Live = { scene: sc.id, meeting: m?.key, key: who.key, name: who.name, look: who.look, lines: [{ who: 'them', text: sc.opener }], scores: [], strikes: 0, started: now, deadline: sc.seconds ? now + sc.seconds * 1000 : null, offline: !aiAllowed(s, p), result: null }
  live.set(p.id, L)
  return ok(undefined, { live: liveView(L, c) })
}

/** Marks a scene passed or failed and moves the company on; pays a passed one's reward once. */
function finish(w: World, p: Player, c: Company, sc: SceneDef, L: Live, score: number, now: number): Verdict {
  const d = depthOf(c)
  const passed = score >= sc.pass
  const m = L.meeting ? d.meetings.find((x) => x.key === L.meeting) : undefined
  const from = { key: L.key, name: L.name, role: m?.title ?? sc.person }
  const lines: string[] = []
  if (sc.id === PARTNER_MEETING.id) {
    // Every firm is its own meeting: each one that goes well sends a term sheet, once.
    const fresh = !!m && !m.done
    if (m) m.done = true
    if (passed && fresh) lines.push(...applyEffect(w, p, c, sc.reward, from, `Partner meeting at ${m?.firm ?? 'a firm'}`, score))
  } else if (sc.id === DEMO_DAY.id) {
    if (!d.demo || d.demo.done) return { passed: false, score, lines: ['Demo Day is over.'], retryAt: null }
    d.demo = { ...d.demo, done: true }
    lines.push(...applyEffect(w, p, c, passed ? sc.reward : { xp: 40 }, from, 'YC Demo Day', score))
    lines.push(...demoFollowUps(w, p, c, score, now))
  } else if (sc.id === ACQUISITION.id && d.acquirer) {
    if (d.acquirer.negotiated || d.acquirer.closed) return { passed: false, score, lines: [`${d.acquirer.name} already gave its final number.`], retryAt: null }
    d.acquirer.negotiated = true
    if (passed) {
      const better = Math.round((d.acquirer.offer * (1 + clamp((score - 50) / 250, 0.04, 0.2))) / 1e6) * 1e6
      d.acquirer.offer = better
      for (const f of founders(w, c)) for (const o of f.offers) if (o.kind === 'acquire' && o.from.name === d.acquirer.name) o.amount = better
      lines.push(...applyEffect(w, p, c, sc.reward, from, sc.title, score), `${d.acquirer.name} raises its offer to ${money(better)}. Accept it in your offers, or keep going.`)
    } else lines.push(`${d.acquirer.name} holds at ${money(d.acquirer.offer)}: take it or leave it.`)
  } else if (passed && !d.passed.includes(sc.id)) {
    lines.push(...applyEffect(w, p, c, sc.reward, from, sc.title, score))
    d.passed.push(sc.id)
    const chain = chainFor(c.archetype)
    if (chain.scenes[d.step]?.id === sc.id) d.step++
    if (ROADSHOW[d.road]?.id === sc.id) d.road++
  }
  let retryAt: number | null = null
  if (!passed && sc.retryHours > 0 && sc.id !== PARTNER_MEETING.id) {
    retryAt = now + sc.retryHours * GAME_HOUR_MS
    d.retry[sc.id] = retryAt
  }
  w.saveCompany(c)
  return { passed, score, lines, retryAt }
}

async function say(ctx: ActCtx, args: Args): Promise<Result> {
  const { w, s, p, c, now } = ctx
  if (!c) return fail('Start a company first.')
  const L = live.get(p.id)
  const sc = L ? sceneById(L.scene) : undefined
  if (!L || !sc) return fail('Nobody is listening.')
  if (L.result) return ok(undefined, { live: liveView(L, c) })
  if (sc.choices) return fail('Pick one.')
  const text = str(args.text, 900)
  if (!text) return fail('Say something.')
  L.lines.push({ who: 'you', text })
  const used = L.lines.filter((l) => l.who === 'you').length
  const read = readMessage(text)
  const nonsense = read.gibberish || read.rude
  L.strikes = nonsense ? L.strikes + 1 : 0
  const last = used >= sc.turns || L.strikes >= 2
  const t = await judgeTurn(s, p, c, sc, L, text, last)
  // Another message in this scene (a second tab) finished it while the judge read this one.
  if (L.result || live.get(p.id) !== L) return ok(undefined, { live: liveView(live.get(p.id), c) })
  let score = nonsense ? Math.min(t.score, 8) : t.score
  // Demo Day's clock: running over gets you played off.
  const late = L.deadline !== null && now > L.deadline + 10_000
  if (late) score = Math.min(score, 35)
  L.scores.push(score)
  L.lines.push({ who: 'them', text: L.strikes >= 2 ? `${t.reply} We’re done here.` : late ? `${t.reply} (The music played you off: you ran over two minutes.)` : t.reply, model: t.model })
  L.replies = fillChoices(t.replies ?? [], sceneReplies(c))
  if (t.model) L.offline = false
  if (last) {
    const final = Math.round(L.scores.reduce((a, b) => a + b, 0) / L.scores.length)
    L.result = finish(w, p, c, sc, L, L.strikes >= 2 ? Math.min(final, 10) : final, now)
    if (L.result.passed && sc.win) L.lines.push({ who: 'them', text: sc.win })
    moment(w, p, L.result.passed ? `${sc.title}: done` : `${sc.title}: not this time`, L.result.lines.length ? L.result.lines : [L.result.retryAt ? `Try again ${worldTime(L.result.retryAt).label}.` : 'That chance has passed.'])
    pushView(w, c)
  }
  return ctx.done(ok(undefined, { live: liveView(L, c) }))
}

function choose(ctx: ActCtx, args: Args): Result {
  const { w, p, c } = ctx
  if (!c) return fail('Start a company first.')
  const L = live.get(p.id)
  const sc = L ? sceneById(L.scene) : undefined
  if (!L || !sc?.choices) return fail('Nothing to decide.')
  if (L.result) return ok(undefined, { live: liveView(L, c) })
  const i = Math.floor(num(args.i))
  const pick = sc.choices[i]
  if (!pick) return fail('Pick one.')
  const d = depthOf(c)
  if (pick.effect.cash && pick.effect.cash < 0 && c.cash < -pick.effect.cash) return fail(`That takes ${money(-pick.effect.cash)} in the bank. ${c.name} has ${money(c.cash)}.`)
  if (d.passed.includes(sc.id) || (sc.id === PRICING.id && d.priced !== null)) return fail('Already decided.')
  L.lines.push({ who: 'you', text: pick.label }, { who: 'them', text: pick.line })
  const lines = applyEffect(w, p, c, pick.effect, { key: L.key, name: L.name, role: sc.person }, sc.title)
  d.passed.push(sc.id)
  if (sc.id === PRICING.id) {
    d.priced = i
    lines.push(`It raises ${Math.round(PRICE_TERMS[i]!.raise * 100)}% of the valuation. Ring the bell at the exchange.`)
  }
  const chain = chainFor(c.archetype)
  if (chain.scenes[d.step]?.id === sc.id) d.step++
  L.result = { passed: true, score: 100, lines, retryAt: null }
  w.saveCompany(c)
  moment(w, p, sc.title, lines)
  pushView(w, c)
  return ctx.done(ok(undefined, { live: liveView(L, c) }))
}

function leave(ctx: ActCtx): Result {
  live.delete(ctx.p.id)
  return ok()
}

// ---------------------------------------------------------------- fundraising

const MEETINGS = 3

/** Books three partner meetings at the nearest VC offices, a game hour apart, each open for a day. */
function book(ctx: ActCtx): Result {
  const { w, s, p, c, now } = ctx
  if (!c) return fail('Start a company first.')
  if (c.product.version < 1) return fail('Ship v1 first: partners want to see it.')
  const d = depthOf(c)
  if (d.meetings.some((m) => !m.done && now < m.until)) return fail('You already have partner meetings booked: check your calendar.')
  const again = (d.bookedAt ?? 0) + ECON.raise.bookCooldownHours * GAME_HOUR_MS
  if (now < again) return fail(`Partners take a day to answer: book again ${worldTime(again).label}.`)
  d.bookedAt = now
  const firms = buildingsOf('vc_firm', whereIs(s)).filter((b, i, all) => all.findIndex((x) => x.name === b.name) === i).slice(0, MEETINGS)
  if (!firms.length) return fail('No venture firms nearby.')
  d.meetings = firms.map((b, i) => {
    const who = partnerAt(w, b, c, 'vc')
    const at = now + (0.5 + i) * GAME_HOUR_MS
    return { key: who.key, firm: b.name, building: b.id, name: who.name, title: who.title, at, until: at + GAME_DAY_MS, done: false }
  })
  calendar(w, p, d.meetings)
  w.saveCompany(c)
  pushView(w, c)
  return ctx.done(ok(`Booked: ${d.meetings.map((m) => `${m.firm} ${worldTime(m.at).label}`).join(', ')}.`, { meetings: d.meetings }))
}

/** Puts partner meetings in the player's calendar (and on the map). */
function calendar(w: World, p: Player, list: PartnerMeeting[]): void {
  const st = pf(w, p)
  for (const m of list) {
    const b = buildingById(m.building)
    if (!b) continue
    const meeting = { key: m.key, name: m.name, title: m.title, place: refOf(b), at: m.at, until: m.until }
    st.meetings = st.meetings.filter((x) => x.key !== m.key && x.until > Date.now()).concat(meeting).slice(-8)
    push(w, p, { k: 'meeting', meeting })
  }
  savePf(w, p)
}

/** After Demo Day: term sheets from the investors who liked it, and meetings with the two keenest. */
function demoFollowUps(w: World, p: Player, c: Company, score: number, now: number): string[] {
  const n = score >= 80 ? 4 : score >= 65 ? 3 : score >= 50 ? 2 : score >= 35 ? 1 : 0
  if (!n) return ['No investor followed up.']
  const firms = buildingsOf('vc_firm').filter((b, i, all) => all.findIndex((x) => x.name === b.name) === i)
  const lines: string[] = []
  const booked: PartnerMeeting[] = []
  for (let i = 0; i < n && firms.length; i++) {
    const b = firms[(c.id.length * 7 + i * 5) % firms.length]!
    const who = partnerAt(w, b, c, 'dd')
    const t = termSheet(p, c, { key: who.key, name: who.name, role: who.title }, [250_000, 500_000, 1_000_000, 2_000_000][Math.min(3, n - 1 - i)]!, score)
    lines.push(t ? `${b.name}: ${money(t.amount)} at ${money(t.terms)} post` : `${b.name}: wants to see more revenue first`)
    if (i < 2) booked.push({ key: who.key, firm: b.name, building: b.id, name: who.name, title: who.title, at: now + (1 + i) * GAME_HOUR_MS, until: now + (1 + i) * GAME_HOUR_MS + GAME_DAY_MS, done: false })
  }
  const d = depthOf(c)
  d.meetings = [...d.meetings.filter((m) => !m.done && now < m.until), ...booked]
  calendar(w, p, booked)
  return [`${n} investor${n === 1 ? '' : 's'} followed up:`, ...lines]
}

/** Accepted into YC: Demo Day is the next game day, from 10am, open for a day and a half. */
function scheduleDemo(w: World, c: Company, now = Date.now()): void {
  const d = depthOf(c)
  if (d.demo || cf(w, c).yc?.status !== 'accepted') return
  const t = worldTime(now)
  const opens = timeAt(t.hour < 10 ? t.day : t.day + 1, 10)
  d.demo = { opens, closes: opens + 1.5 * GAME_DAY_MS, done: false }
  w.saveCompany(c)
  for (const p of founders(w, c)) w.toast(p, `YC Demo Day: ${worldTime(opens).label} at Y Combinator. Two minutes on stage.`, 'good')
}

// ---------------------------------------------------------------- culture

function culture(ctx: ActCtx, args: Args): Result {
  const { w, s, p, c, day } = ctx
  if (!c) return fail('Start a company first.')
  const kind = str(args.kind, 10) as CultureKind
  const def = CULTURE[kind]
  if (!def) return fail('Which event?')
  if (!atPlace(s, def.place)) return fail(`That’s at ${def.place.label}.`)
  if (!c.employees.length) return fail('Hire someone first: it’s for the team.')
  const d = depthOf(c)
  const last = d.culture[kind]
  if (last !== undefined && day < last + def.days) return fail(`You held one ${day - last === 0 ? 'today' : `${day - last} day${day - last === 1 ? '' : 's'} ago`}. Again in ${last + def.days - day} days.`)
  const team = c.founders.length + c.employees.length
  const cost = cultureCost(kind, team)
  if (c.cash < cost) return fail(`It costs ${money(cost)} for ${team}. ${c.name} has ${money(c.cash)}.`)
  c.cash = Math.round(c.cash - cost)
  d.culture[kind] = day
  const lines = [`-${money(cost)} for ${team} people`, ...applyEffect(w, p, c, { morale: def.morale, hype: def.hype || undefined, xp: 30 }, { key: 'culture', name: def.title, role: 'Event' }, def.title)]
  c.log.push({ day, text: `${def.title}: the whole team came.` })
  if (kind === 'party') w.addNews(`${c.name} throws a launch party at The Battery`, 'world')
  moment(w, p, def.title, lines)
  pushView(w, c)
  return ctx.done(ok(`${def.title}: ${lines.join(', ')}.`))
}

// ---------------------------------------------------------------- the IPO and an exit

/** What the IPO raises and how the first trade goes, or why it can't happen yet. */
export function ipoTerms(c: Company): { raise: number; pop: number } | string {
  const d = depthOf(c)
  if (d.road < ROADSHOW.length) return `Do the road show first: ${ROADSHOW.length - d.road} investor meeting${ROADSHOW.length - d.road === 1 ? '' : 's'} left (see your calendar).`
  if (d.priced === null) return 'Price it first, with the bankers here at the exchange.'
  return PRICE_TERMS[d.priced]!
}

/** A big company gets a call from a bigger one: an offer in every founder's inbox. */
function offerAcquisition(w: World, c: Company, day: number): void {
  const d = depthOf(c)
  if (d.acquirer || c.ipo || c.stage === 'dead' || valuationOf(c) < ECON.acquire.at || c.mrr * 12 < ECON.acquire.minArr) return
  const name = ACQUIRERS[c.archetype] ?? 'Salesforce'
  const offer = Math.round((valuationOf(c) * ECON.acquire.premium) / 1e6) * 1e6
  d.acquirer = { name, offer, negotiated: false, closed: false }
  for (const p of founders(w, c)) {
    p.offers = p.offers.filter((o) => o.kind !== 'acquire').concat({ id: dealId(), kind: 'acquire', from: { key: `acq|${name}`, name, role: 'Corporate development' }, amount: offer, terms: 0, note: `${name} wants to buy ${c.name} for ${money(offer)}`, expires: day + 14 })
    w.savePlayer(p)
    w.toast(p, `${name} wants to buy ${c.name} for ${money(offer)}. Negotiate in the American Airlines Center suite, or accept in your offers.`, 'good')
  }
  w.saveCompany(c)
}

/** The ending: the offer was accepted. */
function closeAcquisition(w: World, c: Company): void {
  const d = depthOf(c)
  if (!d.acquirer || d.acquirer.closed || !c.log.slice(-3).some((l) => l.text.includes(`${d.acquirer!.name} acquired`))) return
  d.acquirer.closed = true
  for (const f of founders(w, c)) {
    f.offers = f.offers.filter((o) => o.kind !== 'acquire')
    w.savePlayer(f)
  }
  const stake = Math.round((d.acquirer.offer * c.founderPct) / 100 / Math.max(1, c.founders.length))
  w.addNews(`${d.acquirer.name} acquires ${c.name} for ${money(d.acquirer.offer)}`, 'ipo')
  for (const f of founders(w, c)) moment(w, f, `${d.acquirer.name} bought ${c.name}`, [`${money(d.acquirer.offer)} for the company.`, `Your stake: about ${money(stake)}.`, 'Founder mode: keep playing, or start again.'])
  w.saveCompany(c)
}

// ---------------------------------------------------------------- the office

/** A move up the office ladder: a cheer, a morale bump and a little hype. */
function checkTier(w: World, p: Player, c: Company): void {
  const d = depthOf(c)
  const tier = officeTier(c, founders(w, c), (id) => unitDirectory().get(id), buildingById)
  if (!d.tierSeen) {
    d.tier = tier
    d.tierSeen = true
    w.saveCompany(c)
    return
  }
  if (tier === d.tier) return
  const up = tier > d.tier
  d.tier = tier
  w.saveCompany(c)
  if (!up || tier < 2) return
  const lines = applyEffect(w, p, c, { morale: 5, hype: 3 }, { key: 'office', name: OFFICE_TIERS[tier]!, role: 'Office' }, 'New office')
  moment(w, p, `New office: ${OFFICE_TIERS[tier]}`, [tier === 5 ? 'The top of Bank of America Plaza. The whole city below.' : 'More desks, more room to grow.', ...lines])
}

// ---------------------------------------------------------------- the module

registerModule({
  name: 'depth',
  actions: {
    depth: (ctx) => (ctx.c ? ok(undefined, depthView(ctx.w, ctx.p, ctx.c)) : fail('Start a company first.')),
    scene_open: open,
    scene_say: say,
    scene_choose: choose,
    scene_leave: leave,
    book_partners: book,
    culture,
  },
  objective(w, p, c, story) {
    if (!c || c.stage === 'dead') return null
    const now = Date.now()
    const next = cardsFor(c, now).find((x) => !x.opensAt)
    if (next) {
      const sc = sceneById(next.id)!
      return { title: next.title, text: next.label, how: next.place ? next.how : `${next.how} (from your phone: Calendar)`, target: targetOf(w, p, next), reward: sc.reward.cash || sc.reward.xp ? { cash: sc.reward.cash && sc.reward.cash > 0 ? sc.reward.cash : undefined, xp: sc.reward.xp } : null } satisfies ModuleObjective
    }
    // The story asks for a round and nothing is booked: book partner meetings.
    const d = depthOf(c)
    if (/^Raise/.test(story) && c.product.version >= 1 && !d.meetings.some((m) => !m.done && now < m.until)) return { title: 'Book partner meetings', text: 'Three VC offices, this week.', how: 'Calendar: book them, then pitch each partner in their office.', target: { app: 'calendar' }, reward: null }
    return null
  },
  joined(w, p) {
    const c = w.company(p)
    if (c) {
      scheduleDemo(w, c)
      offerAcquisition(w, c, worldTime(Date.now()).day)
    }
    w.sendExt(p, 'depth', c ? depthView(w, p, c) : null)
  },
  day(w, day) {
    // Companies with a founder online (the rest are checked when one joins): no reads for idle ones.
    const seen = new Set<string>()
    for (const id of w.online.keys()) {
      const c = w.company(w.players.get(id)!)
      if (!c || c.stage === 'dead' || seen.has(c.id)) continue
      seen.add(c.id)
      offerAcquisition(w, c, day)
      scheduleDemo(w, c)
    }
  },
  after(w, p, action) {
    const c = w.company(p)
    if (!c) return
    const before = JSON.stringify([depthOf(c).tier, depthOf(c).demo, depthOf(c).acquirer?.closed])
    scheduleDemo(w, c)
    checkTier(w, p, c)
    if (action === 'offer') closeAcquisition(w, c)
    if (JSON.stringify([depthOf(c).tier, depthOf(c).demo, depthOf(c).acquirer?.closed]) !== before) pushView(w, c)
  },
})
