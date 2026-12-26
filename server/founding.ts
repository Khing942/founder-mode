// The flight in and the challenge engine. On the plane the player pitches an idea (typed, or one
// of the chips): the model names the company, picks its archetype, gives a one-line critique and
// the first three challenges, and the company is founded and incorporated on the spot. Then an
// optional call with Uncle Ray, who wires $0-$5K once, and landing at DAL.
//
// Challenges are goals the server can check: events counted by noteEvent() (a talk, a sale, a
// hire, a visit) or the company's state (raised, team size, MRR). When one is done the player gets
// its reward and the model proposes the next from the archetype and the company's real state; the
// archetype's templates fill in when the model is away. Modules count their own events with
// noteEvent(w, p, 'do', { event: 'hack' }) and may add goal events with DO_EVENTS.

import { an } from '../src/shared/text'
import { money } from '../src/engine/math'
import type { Challenge, Company, Player } from '../src/shared/model'
import { archetypeOf, CHALLENGE_ROLES, type ChallengeTemplate, fromTemplate, IDEA_CHIPS, PLACE_GROUPS, placeMatches } from '../src/worlds/sf/archetypes'
import { itemDef } from '../src/worlds/sf/items'
import { applyDeal, dealId, newCompany, START_POS } from '../src/worlds/sf/sim'
import { challengeProgress, roleAt, STATE_GOALS, stateValue } from '../src/worlds/sf/story'
import { aiAvailable } from './ai'
import { type ActCtx, aiAllowed, clamp, credit, fail, gainXp, num, ok, placeExists, registerModule, str, today, warp } from './kit'
import { assessIdea, isModelGoal, proposeChallenges, type ProposedChallenge, readMessage, UNCLE, uncleChoices, uncleTalk } from './prompts'
import type { World } from './world'

const MAX_ACTIVE = 3

/** Module events a challenge of type 'do' may count (crime and agents add theirs). */
export const DO_EVENTS = new Set<string>()

// ---------------------------------------------------------------- counting progress

export interface EventDetail {
  role?: string
  place?: string
  item?: string
  event?: string
  /** How many (hours worked, dollars earned). Default 1. */
  n?: number
}

/** What happened → which challenge type it counts for. */
const EVENT_GOAL: Record<string, string> = { talk: 'talk_to', sell: 'sell', hire: 'hire', campaign: 'campaign', attend: 'attend', post: 'post', visit: 'visit', buy: 'buy', work: 'work', earn: 'earn', do: 'do' }

/** Counts something the player did toward their live challenges. */
export function noteEvent(w: World, p: Player, kind: string, d: EventDetail = {}): void {
  const goal = EVENT_GOAL[kind]
  if (!goal) return
  let hit = false
  for (const ch of p.challenges.active) {
    if (ch.type !== goal || STATE_GOALS.has(ch.type)) continue
    if (ch.role && d.role !== undefined && !roleMatches(ch.role, d.role)) continue
    if (ch.role && d.role === undefined && (goal === 'talk_to' || goal === 'hire')) continue
    if (ch.place && !placeMatches(ch.place, d.place)) continue
    if (ch.item && ch.item !== d.item) continue
    if (goal === 'do' && ch.event !== d.event) continue
    ch.have += d.n ?? 1
    hit = true
  }
  if (hit) {
    w.savePlayer(p)
    checkChallenges(w, p)
  }
}

/** An NPC role or a hire's job matches a challenge's role. */
function roleMatches(want: string, got: string): boolean {
  if (want === got) return true
  const same: Record<string, string[]> = { engineer: ['engineer', 'designer', 'product'], investor: ['investor', 'vc', 'partner', 'associate'], customer: ['customer', 'resident', 'student'], official: ['official', 'clerk'], marketer: ['marketing', 'marketer'], recruiter: ['recruiter', 'sales'] }
  return !!same[want]?.includes(got)
}

// ---------------------------------------------------------------- completing and refilling

/** Rewards for a challenge, by the server's rules (the model never sets money). */
function rewardFor(type: string, c: Company | null): Challenge['reward'] {
  const big = (c?.raised ?? 0) >= 1_000_000 ? 3 : (c?.raised ?? 0) > 0 ? 2 : 1
  const r: Record<string, Challenge['reward']> = {
    talk_to: { xp: 40, cash: 150 },
    visit: { xp: 25, cash: 100 },
    buy: { xp: 25 },
    post: { xp: 30, hype: 3 },
    attend: { xp: 40, hype: 3 },
    campaign: { xp: 50, hype: 5 },
    work: { xp: 40, cash: 200 },
    earn: { xp: 40 },
    sell: { xp: 80, cash: 400, hype: 4 },
    hire: { xp: 70, cash: 300 },
    ship: { xp: 80, cash: 300, hype: 4 },
    launch: { xp: 80, hype: 8 },
    raise: { xp: 120, hype: 6 },
    team: { xp: 90, cash: 500 },
    office: { xp: 80 },
    users: { xp: 80, cash: 300, hype: 5 },
    mrr: { xp: 100, cash: 500, hype: 5 },
    do: { xp: 60, cash: 300 },
  }
  const base = r[type] ?? { xp: 40 }
  return { ...base, cash: base.cash ? base.cash * big : undefined }
}

/** Pays out finished challenges, grants the archetype's unlock at three done, and refills the list. */
export function checkChallenges(w: World, p: Player): void {
  const c = w.company(p)
  const done = p.challenges.active.filter((ch) => challengeProgress(ch, c).done)
  if (done.length) {
    const lines: string[] = []
    for (const ch of done) {
      p.challenges.active = p.challenges.active.filter((x) => x !== ch)
      p.challenges.done++
      p.challenges.recent = [...p.challenges.recent, ch.title].slice(-12)
      if (ch.reward.cash) credit(w, p, ch.reward.cash, `Challenge: ${ch.title}`)
      if (ch.reward.xp) gainXp(p, { [archetypeOf(c?.archetype).thesis.skills[0] ?? 'charisma']: ch.reward.xp })
      if (ch.reward.hype && c) c.hype = clamp(c.hype + ch.reward.hype, 0, 100)
      lines.push(`${ch.title}: ${[ch.reward.cash ? `+${money(ch.reward.cash)}` : '', ch.reward.xp ? `+${ch.reward.xp} XP` : '', ch.reward.hype ? `+${ch.reward.hype} hype` : ''].filter(Boolean).join(' ')}`)
    }
    if (c && p.challenges.done >= 3) {
      for (const u of archetypeOf(c.archetype).unlocks) {
        if (c.unlocks.includes(u.id)) continue
        c.unlocks.push(u.id)
        if (u.hype) c.hype = clamp(c.hype + u.hype, 0, 100)
        if (u.mrr) applyDeal(c, { id: dealId(), kind: 'buy', from: { key: 'unlock', name: u.name, role: 'Contract' }, amount: u.mrr, terms: 0, note: u.name, expires: today() }, today())
        c.log.push({ day: today(), text: `Unlocked: ${u.name}. ${u.blurb}` })
        lines.push(`Unlocked ${u.name}: ${u.blurb}`)
        w.addNews(`${c.name} lands ${an(u.name.toLowerCase())}`, 'world')
      }
      w.saveCompany(c)
      w.sendCompany(c)
    }
    const s = w.online.get(p.id)
    if (s) w.send(s, { t: 'reward', title: done.length === 1 ? 'Challenge done' : `${done.length} challenges done`, lines })
    w.savePlayer(p)
    w.sendMe(p)
  }
  if (p.challenges.active.length < MAX_ACTIVE && (p.companyId || p.intro.idea)) refill(w, p)
}

const asking = new Set<string>()
const askedAt = new Map<string, number>()
/** The model is asked for challenges at most this often per player; the templates fill in between. */
const ASK_EVERY_MS = 60_000

/** Tops the list up: the model's picks when it answers, the archetype's templates otherwise. */
function refill(w: World, p: Player): void {
  const k = MAX_ACTIVE - p.challenges.active.length
  if (k <= 0 || asking.has(p.id)) return
  const c = w.company(p)
  const now = Date.now()
  if (!aiAvailable() || now - (askedAt.get(p.id) ?? 0) < ASK_EVERY_MS) return addChallenges(w, p, ruleChallenges(p, c, k))
  askedAt.set(p.id, now)
  if (askedAt.size > 5_000) askedAt.delete(askedAt.keys().next().value!)
  asking.add(p.id)
  void proposeChallenges(p, c, k, archetypeOf(c?.archetype).items)
    .then((got) => {
      const fresh = (got ?? []).map((x) => sanitizeChallenge(x, p, w.company(p))).filter((x): x is Challenge => !!x)
      const need = MAX_ACTIVE - p.challenges.active.length
      const picked = fresh.slice(0, need)
      addChallenges(w, p, picked.length >= need ? picked : [...picked, ...ruleChallenges(p, w.company(p), need - picked.length)])
    })
    .catch(() => addChallenges(w, p, ruleChallenges(p, w.company(p), MAX_ACTIVE - p.challenges.active.length)))
    .finally(() => asking.delete(p.id))
}

function addChallenges(w: World, p: Player, list: Challenge[]): void {
  const room = MAX_ACTIVE - p.challenges.active.length
  const titles = new Set(p.challenges.active.map((x) => x.title.toLowerCase()))
  const add = list.filter((x) => !titles.has(x.title.toLowerCase())).slice(0, Math.max(0, room))
  if (!add.length) return
  p.challenges.active.push(...add)
  w.savePlayer(p)
  w.sendMe(p)
}

/** The archetype's own templates that make sense now, then stage-based ones. */
export function ruleChallenges(p: Player, c: Company | null, k: number): Challenge[] {
  const a = archetypeOf(c?.archetype ?? p.intro.idea?.archetype)
  const day = today()
  const seen = new Set([...p.challenges.recent, ...p.challenges.active.map((x) => x.title)].map((t) => t.toLowerCase()))
  const built = (c?.product.version ?? 0) >= 1
  const usable = (t: ChallengeTemplate) => !seen.has(t.title.toLowerCase()) && (!t.needsProduct || built) && (!t.place || placeExists(t.place)) && (t.type !== 'ship' || !built || (c?.product.version ?? 0) < 4) && (t.type !== 'launch' || (built && c?.product.launchDay === null))
  const pool: ChallengeTemplate[] = a.challenges.filter(usable)
  if (pool.length < k && c) {
    const team = c.founders.length + c.employees.length
    const extra: ChallengeTemplate[] = [
      { type: 'team', title: `Grow to ${team + 2} people`, how: 'Hire on the spot: ask anyone to join.', n: team + 2 },
      { type: 'raise', title: `Raise ${money(Math.max(250_000, c.raised))} more`, how: 'Pitch investors with real numbers.', n: Math.max(250_000, c.raised) },
      { type: 'mrr', title: `Reach ${money(Math.max(1_000, c.mrr * 2))} MRR`, how: 'Sell, market, ship.', n: Math.max(1_000, Math.round(c.mrr * 2)), needsProduct: true },
      { type: 'ship', title: `Ship v${c.product.version + 1}`, how: 'Build in Claude Code, or have engineers do it.', n: 1 },
      { type: 'campaign', title: 'Run an ad campaign', how: 'Buy ads from the phone.', n: 1, needsProduct: true },
      { type: 'attend', title: 'Work the room at an event', how: 'Any event on the calendar.', n: 1 },
      { type: 'talk_to', title: 'Pitch a new investor', how: 'Find an investor and show your numbers.', role: 'investor' },
      { type: 'office', title: `Get ${Math.max(6, c.seats + 6)} desks`, how: 'Rent a bigger suite in Zillow.', n: Math.max(6, c.seats + 6) },
    ]
    pool.push(...extra.filter(usable))
  }
  if (!c) pool.push(...[{ type: 'talk_to', title: 'Meet three locals', how: 'Talk to anyone on the street.', n: 3 } as ChallengeTemplate].filter(usable))
  return pool.slice(0, k).map((t) => fromTemplate(t, day, STATE_GOALS.has(t.type) ? stateValue(t.type, c) : 0, rewardFor(t.type, c)))
}

/** Turns a model proposal into a challenge the server can check, or null. */
const FILLER = new Set(['to', 'the', 'a', 'an', 'of', 'and', 'for', 'with', 'in', 'on', 'at', 'by', 'from', 'into', 'or'])
const NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
const COUNT_RE = new RegExp(`\\b(\\d+|${NUM_WORDS.slice(2).join('|')})\\b`, 'i')

/** A title of whole words, at most seven and 52 characters, never ending on "to" or "the". */
export function challengeTitle(raw: string): string {
  const words = raw.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const out: string[] = []
  for (const w of words) {
    if (out.length >= 7 || [...out, w].join(' ').length > 52) break
    out.push(w)
  }
  if (out.length < words.length) while (out.length > 1 && FILLER.has(out[out.length - 1]!.toLowerCase())) out.pop()
  return out.join(' ')
}

/** The count in a title ("Ask five owners") made to match what is really counted. */
export function titleCount(title: string, n: number): string {
  const word = n < NUM_WORDS.length ? NUM_WORDS[n]! : String(n)
  return title.replace(COUNT_RE, (m) => (/^\d+$/.test(m) ? String(n) : m[0] === m[0]!.toUpperCase() ? word[0]!.toUpperCase() + word.slice(1) : word))
}

export function sanitizeChallenge(x: ProposedChallenge, _p: Player, c: Company | null): Challenge | null {
  if (!x || typeof x !== 'object' || !isModelGoal(String(x.type))) return null
  const type = x.type as Challenge['type']
  const raw = challengeTitle(String(x.title ?? ''))
  if (!raw) return null
  const how = String(x.how ?? '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'You know what to do.'
  const role = x.role && (CHALLENGE_ROLES as readonly string[]).includes(x.role) ? x.role : undefined
  const place = x.place && PLACE_GROUPS[x.place] && placeExists(x.place) ? x.place : undefined
  if (type === 'visit' && !place) return null
  if (type === 'buy' && !(x.item && itemDef(x.item) && itemDef(x.item)!.price > 0 && !itemDef(x.item)!.stolen)) return null
  const built = (c?.product.version ?? 0) >= 1
  if (!c && ['sell', 'hire', 'ship', 'launch', 'raise', 'campaign', 'team', 'office', 'users', 'mrr'].includes(type)) return null
  if ((type === 'sell' || type === 'users' || type === 'mrr' || type === 'campaign' || type === 'launch') && !built) return null
  if (type === 'launch' && c?.product.launchDay !== null) return null
  const n0 = Math.round(num(x.n) || 1)
  const team = c ? c.founders.length + c.employees.length : 1
  const n = {
    talk_to: clamp(n0, 1, 3),
    sell: clamp(n0, 1, 5),
    hire: clamp(n0, 1, 3),
    ship: clamp(n0, 1, 2),
    launch: 1,
    raise: Math.round(clamp(n0, 25_000, Math.max(2_000_000, (c?.raised ?? 0) * 2)) / 5_000) * 5_000,
    campaign: clamp(n0, 1, 2),
    attend: clamp(n0, 1, 2),
    earn: Math.round(clamp(n0, 100, 20_000)),
    team: clamp(n0, team + 1, team + 4),
    office: clamp(n0, Math.max(1, (c?.seats ?? 0) + 1), 64),
    visit: 1,
    users: clamp(n0, Math.max(10, (c?.users ?? 0) + 10), Math.max(100, (c?.users ?? 0) * 3)),
    mrr: clamp(n0, Math.max(500, (c?.mrr ?? 0) + 500), Math.max(2_000, (c?.mrr ?? 0) * 3)),
    post: clamp(n0, 1, 3),
    buy: 1,
    work: clamp(n0, 2, 24),
    do: 1,
  }[type]
  // Counted goals say the number they count (money and state goals carry their own figures).
  const title = ['talk_to', 'sell', 'hire', 'ship', 'campaign', 'attend', 'post', 'visit', 'buy', 'do'].includes(type) ? titleCount(raw, n) : raw
  return { id: Math.random().toString(36).slice(2, 10), type, title, how, role, place, item: type === 'buy' ? x.item : undefined, n, have: STATE_GOALS.has(type) ? stateValue(type, c) : 0, reward: rewardFor(type, c), by: 'model', day: today() }
}

// ---------------------------------------------------------------- the actions

async function idea(ctx: ActCtx, args: Record<string, unknown>) {
  const { w, s, p, c, day } = ctx
  if (c) return fail(`You already run ${c.name}.`)
  if (p.intro.idea && p.companyId) return fail('You already pitched your idea.')
  const chip = typeof args.chip === 'number' ? IDEA_CHIPS[args.chip] : IDEA_CHIPS.find((x) => x.text === args.chip)
  const text = chip?.text ?? str(args.text, 600)
  if (text.length < 8) return fail('Say a bit more: who is it for, what does it do?')
  if (!aiAllowed(s, p)) return fail('One moment.')
  s.busy = true
  const a = await assessIdea(text).finally(() => (s.busy = false))
  if (p.companyId) return fail('You already have a company.')
  let name = str(args.name, 40) || a.name
  const taken = (n: string) => [...w.companies.values()].some((x) => x.name.toLowerCase() === n.toLowerCase() && x.stage !== 'dead')
  for (let i = 2; taken(name) && i < 50; i++) name = `${a.name} ${i}`
  const co = newCompany(`c_${crypto.randomUUID().slice(0, 10)}`, p, name, a.oneLiner, text, a.thesis, day, a.archetype)
  co.log.push({ day, text: `${co.name} incorporated in Delaware with Stripe Atlas, from seat 14C.` })
  w.companies.set(co.id, co)
  p.companyId = co.id
  p.stats.founded = day
  p.intro.idea = { text, archetype: a.archetype, name, oneLiner: a.oneLiner, critique: a.critique, score: a.score, byModel: a.byModel, model: a.model }
  if (p.intro.phase === 'flight') p.intro.phase = 'uncle'
  gainXp(p, { product: 30, leadership: 15 })
  const first = a.challenges.map((x) => sanitizeChallenge(x, p, co)).filter((x): x is Challenge => !!x).slice(0, MAX_ACTIVE)
  // The model's first place to find customers steers the first-customer objective.
  const lead = first.find((x) => x.place && (x.type === 'talk_to' || x.type === 'sell' || x.type === 'visit'))
  if (lead?.place) co.ext.firstVenue = { group: lead.place, role: lead.role ?? roleAt(lead.place), how: lead.how }
  p.challenges.active = first.length >= MAX_ACTIVE ? first : [...first, ...ruleChallenges(p, co, MAX_ACTIVE - first.length)]
  w.saveCompany(co)
  w.addNews(`${p.name} founds ${co.name}: ${co.oneLiner}`, 'world')
  w.sendCompany(co)
  const arch = archetypeOf(a.archetype)
  return ctx.done(ok(`${name}: ${arch.name}.`, { idea: p.intro.idea, archetype: { id: arch.id, name: arch.name, blurb: arch.blurb, venues: arch.venues, roles: arch.roles, regulators: arch.regulators }, thesis: a.thesis, challenges: p.challenges.active, company: co.id, model: a.model, offline: !a.model }))
}

async function uncle(ctx: ActCtx, args: Record<string, unknown>) {
  const { s, p } = ctx
  if (p.intro.uncle?.done) return fail(`${UNCLE.name} already made up his mind.`)
  if (args.skip === true) {
    p.intro.uncle = { turns: p.intro.uncle?.turns ?? [], conviction: p.intro.uncle?.conviction ?? 0, done: true, wired: 0 }
    if (p.intro.phase !== 'done') p.intro.phase = 'landing'
    return ctx.done(ok('You let him finish his golf game.'))
  }
  if (!p.intro.idea) return fail('Pitch your idea first.')
  const u = (p.intro.uncle ??= { turns: [], conviction: 30, done: false, wired: 0 })
  const facts = { price: ctx.c?.thesis.price, buyer: ctx.c?.thesis.idealCustomer, cash: ctx.c?.cash }
  // The replies to tap before the first message (and for saves from before there were any).
  if (args.peek === true) {
    if (!u.choices?.length && !u.done) u.choices = uncleChoices({ idea: p.intro.idea.text, name: ctx.c?.name, archetype: p.intro.idea.archetype, turns: u.turns, ...facts })
    return ctx.done(ok(undefined, { choices: u.done ? [] : u.choices }))
  }
  const said = str(args.text, 600)
  const final = args.done === true || u.turns.filter((t) => t.who === 'player').length + 1 >= UNCLE.turns
  if (!said && !final) return fail('Say something to him.')
  if (!aiAllowed(s, p)) return fail('He’s on another call. One moment.')
  const prev = [...u.turns].reverse().find((t) => t.who === 'player')?.text
  const read = said ? readMessage(said, prev, `${p.intro.idea.text} ${ctx.c?.name ?? ''}`) : null
  s.busy = true
  const res = await uncleTalk({ idea: p.intro.idea.text, name: ctx.c?.name, archetype: p.intro.idea.archetype, turns: u.turns, said: said || '(That’s my pitch. What do you think?)', final, conviction: u.conviction, strikes: u.strikes ?? 0, ...facts }).finally(() => (s.busy = false))
  // A second message raced in while the model answered: the first decision stands.
  if (u.done) return fail(`${UNCLE.name} already made up his mind.`)
  // Nonsense always costs conviction, whatever the model thought of it; twice in a row ends the call.
  let delta = clamp(res.conviction - u.conviction, -25, 25)
  if (read?.nonsense) delta = Math.min(delta, read.rude ? -20 : -12)
  u.conviction = clamp(u.conviction + delta, 0, 100)
  u.strikes = read?.nonsense ? (u.strikes ?? 0) + 1 : 0
  const hungUp = res.hangUp || u.strikes >= 2
  if (said) u.turns.push({ who: 'player', text: said })
  u.turns.push({ who: 'uncle', text: res.reply })
  u.choices = hungUp ? [] : res.choices
  let wired = 0
  if (final || res.decided || hungUp) {
    // His wire follows his conviction, whatever the model says: nothing below 35, $5K at most, nothing if he hung up.
    const cap = hungUp || u.conviction < 35 ? 0 : Math.round(((u.conviction / 100) * UNCLE.max) / UNCLE.step) * UNCLE.step
    wired = Math.round(clamp(Math.min(res.wire, cap), 0, UNCLE.max) / UNCLE.step) * UNCLE.step
    u.done = true
    u.hungUp = hungUp
    u.wired = wired
    u.choices = []
    credit(ctx.w, p, wired, `${UNCLE.name} wired it`, 'raise')
    if (p.intro.phase !== 'done') p.intro.phase = 'landing'
    const sess = ctx.w.online.get(p.id)
    if (sess && wired) ctx.w.send(sess, { t: 'reward', title: `${UNCLE.name} wired ${ctx.c?.name ?? 'the company'}`, lines: [`+${money(wired)} in Mercury`] })
  }
  const left = Math.max(0, UNCLE.turns - u.turns.filter((t) => t.who === 'player').length)
  return ctx.done(ok(undefined, { reply: res.reply, mood: res.mood, conviction: u.conviction, done: u.done, hungUp, wired, turnsLeft: u.done ? 0 : left, choices: u.choices, byModel: res.byModel, model: res.model, offline: !res.model }))
}

function land(ctx: ActCtx) {
  const { w, p } = ctx
  if (p.intro.phase === 'done') return fail('You already landed.')
  if (!p.companyId) return fail('Pitch your idea first: the company is your wallet.')
  if (p.intro.uncle && !p.intro.uncle.done) p.intro.uncle.done = true
  p.intro.phase = 'done'
  warp(w, p, { ...START_POS }, 'Welcome to Dallas.')
  return ctx.done(ok('Welcome to Dallas. Find a place to live.'))
}

function challenges(ctx: ActCtx) {
  const { p, c } = ctx
  return ok(undefined, { active: p.challenges.active.map((ch) => ({ ...ch, ...challengeProgress(ch, c) })), done: p.challenges.done, chips: IDEA_CHIPS })
}

/** Swaps a live challenge for a new one (once a game hour). */
function rerollChallenge(ctx: ActCtx, args: Record<string, unknown>) {
  const { w, p, now } = ctx
  if ((p.stats.lastReroll ?? 0) > now - 15_000) return fail('You just swapped one.')
  const id = str(args.id, 20)
  if (!p.challenges.active.some((x) => x.id === id)) return fail('No such challenge.')
  const gone = p.challenges.active.find((x) => x.id === id)!
  p.challenges.active = p.challenges.active.filter((x) => x.id !== id)
  p.challenges.recent = [...p.challenges.recent, gone.title].slice(-12)
  p.stats.lastReroll = now
  checkChallenges(w, p)
  return ctx.done(ok('Swapped.'))
}

registerModule({
  name: 'founding',
  actions: { idea, uncle, land, challenges, challenge_reroll: rerollChallenge },
})
