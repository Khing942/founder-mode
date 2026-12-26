// AI rival startups: a dozen fictional founders each running a real company in the shared world (on
// the leaderboard, in the news and on X), in archetypes that overlap the players'. Once a game day
// the model picks each rival's move from what the rules allow it (raise, launch, build, hire, post,
// poach a player's employee, cut prices against a player, propose a partnership, sue, pivot), and
// the rules carry it out; companies that run out of money die and new founders take their place.
// Their founders keep a schedule around the city (a café in the morning, work, SHACK15 and
// meetups in the evening) so players can find them, talk, haggle, partner or pick a fight.

import { hashStr, money, rng } from '../src/engine/math'
import { worldTime } from '../src/shared/clock'
import type { RivalRelation, RivalView } from '../src/shared/fta'
import type { Company, Lawsuit, Player } from '../src/shared/model'
import { archetypeOf } from '../src/worlds/sf/archetypes'
import { buildCity } from '../src/worlds/sf/city'
import { eventsOn, warmEvents } from '../src/worlds/sf/events'
import { personFromKey } from '../src/worlds/sf/people'
import { VC_FIRMS } from '../src/worlds/sf/places'
import { districtById } from '../src/worlds/sf/regions'
import { suitCooldown, suitDamages } from '../src/worlds/sf/economy'
import { RIVAL_DEFS, rivalKey } from '../src/worlds/sf/rivals'
import { addProgress, archetypeThesis, burnOf, dealId, newCompany, normalizeCompany, simulateDay, valuationOf } from '../src/worlds/sf/sim'
import { pushAgents, recOf } from './agents'
import { ask, asStr, textScore } from './fta-ai'
import { type Args, aiOk, cf, clamp, fail, hoursMs, ok, pushAll, pushCompany, type Result, saveCf, store, str, uid, yieldTick } from './fta-core'
import { record, timed } from './perf'
import { addLeads, candidateFrom, employeeOf } from './fta-leads'
import { nearestOfKind, snapOpen } from './fta-places'
import { companyPost, dmFrom } from './social'
import type { Session, World } from './world'

/** How many rival startups the city keeps going. */
export const RIVAL_TARGET = 10
/** A rival's offer to one of your people stands this long. */
const POACH_HOURS = 6
/** Moves that touch a player: at most this many a day across all rivals, one per player company. */
const PLAYER_MOVES_PER_DAY = 3
/** Partnership proposals and poaching attempts: at most one of each a day across all rivals. */
const PARTNERS_PER_DAY = 1
const POACHES_PER_DAY = 1

type Move = 'raise' | 'launch' | 'build' | 'hire' | 'post' | 'poach' | 'cut_prices' | 'partner' | 'sue' | 'pivot'
const AT_PLAYERS: Move[] = ['poach', 'cut_prices', 'partner', 'sue']

interface Slot {
  def: number
  company: string
  since: number
  last: string
  /** `${move}|${target}` -> the game day it may happen again. */
  cool: Record<string, number>
  partners: string[]
}

interface Poach {
  co: string
  key: string
  rival: string
  salary: number
  until: number
}

interface RivalsState {
  slots: Slot[]
  poaches: Poach[]
  day: number
  /** Player company id -> the game day a rival last proposed a partnership to it. */
  pitched?: Record<string, number>
}

const KEY = 'rivals'

export function rivalsState(w: World): RivalsState {
  let st = store(w).get<RivalsState>(KEY)
  if (!st) store(w).put(KEY, (st = { slots: [], poaches: [], day: -1 }))
  return st
}
const save = (w: World) => store(w).mark(KEY)

const founderId = (def: number) => `npc_rv_${def}`
export const isRival = (c: Company | undefined | null): boolean => !!c && c.founders.some((f) => f.startsWith('npc_rv_'))
const slotOf = (w: World, companyId: string) => rivalsState(w).slots.find((s) => s.company === companyId)
const alive = (w: World) => rivalsState(w).slots.filter((s) => w.companies.get(s.company)?.stage !== 'dead' && w.companies.has(s.company))

/** The players' live companies (not rivals, a player founder still around). */
export const playerCompanies = (w: World): Company[] => [...w.companies.values()].filter((c) => !isRival(c) && c.stage !== 'dead' && c.founders.some((f) => w.players.has(f)))

// ---------------------------------------------------------------- founding

function rivalEmployee(c: Company, def: number, n: number, day: number, role = 'engineer') {
  const npc = personFromKey(`ag|rv${def}|${n}|${role === 'engineer' ? 'engineer' : 'employee'}`)!
  const cand = candidateFrom(npc, role, c.name)
  return employeeOf(cand, day)
}

/** Starts a rival company: `seasoned` ones (the first batch) are spread across stages. */
export function foundRival(w: World, def: number, day: number, seasoned: boolean): Company {
  const d = RIVAL_DEFS[def]!
  const id = `rv_${def}_${uid().slice(0, 4)}`
  const r = rng(`${id}|seed`)
  const thesis = archetypeThesis(d.archetype, r.int(45, 82), '', d.oneLiner)
  const founder = { id: founderId(def), name: d.founder } as Player
  const c = normalizeCompany(newCompany(id, founder, d.company, d.oneLiner, `${d.oneLiner}. ${archetypeOf(d.archetype).blurb}`, thesis, day, d.archetype))
  const stage = seasoned ? r.int(0, 2) : 0
  c.cash = Math.round([150_000, 700_000, 2_800_000][stage]! * r.range(0.7, 1.4))
  c.hype = 12 + stage * 14 + r.int(0, 12)
  c.log.push({ day, text: `${c.name} incorporated in Delaware.` })
  if (stage >= 1) {
    const amt = Math.round(r.range(500_000, 1_500_000) / 50_000) * 50_000
    c.raised = amt
    c.rounds.push({ day: day - 20, name: 'Pre-seed', amount: amt, postMoney: amt * 8, investors: [d.style === 'hype' ? 'Y Combinator' : r.pick(VC_FIRMS)] })
    c.postMoney = amt * 8
    c.product.version = 1
    c.product.launched = true
    c.product.launchDay = day - r.int(3, 25)
    c.stage = 'launched'
    if (thesis.customer === 'consumer' || thesis.customer === 'developer') c.users = r.int(300, 4000)
    else c.customers = r.int(1, 8)
  }
  if (stage === 2) {
    const amt = Math.round(r.range(2_500_000, 6_000_000) / 100_000) * 100_000
    c.raised += amt
    c.rounds.push({ day: day - 5, name: 'Seed', amount: amt, postMoney: amt * 5, investors: [r.pick(VC_FIRMS)] })
    c.postMoney = amt * 5
  }
  const team = [r.int(1, 2), r.int(2, 4), r.int(5, 8)][stage]!
  for (let n = 0; n < team; n++) c.employees.push(rivalEmployee(c, def, n, day, n % 4 === 3 ? 'sales' : 'engineer'))
  c.valuation = valuationOf(c)
  w.companies.set(c.id, c)
  w.saveCompany(c)
  return c
}

/** Keeps RIVAL_TARGET rivals going: fills empty seats with founders not already in the city. */
export function ensureRivals(w: World, day: number): Company[] {
  const st = rivalsState(w)
  const made: Company[] = []
  const live = alive(w)
  st.slots = st.slots.filter((s) => live.includes(s) || day - s.since < 30).slice(-40)
  const used = new Set(live.map((s) => s.def))
  const seasoned = !st.slots.length
  const r = rng(`rivals|${day}|${st.slots.length}`)
  const free = r.shuffle(RIVAL_DEFS.map((_, i) => i).filter((i) => !used.has(i)))
  while (alive(w).length < RIVAL_TARGET && free.length) {
    const def = free.shift()!
    const c = foundRival(w, def, day, seasoned)
    st.slots.push({ def, company: c.id, since: day, last: seasoned ? 'Heads down, building.' : 'Just founded.', cool: {}, partners: [] })
    made.push(c)
    if (!seasoned) w.addNews(`${RIVAL_DEFS[def]!.founder} founds ${c.name}: ${c.oneLiner}`, 'world')
  }
  save(w)
  return made
}

// ---------------------------------------------------------------- what they may do

interface Option {
  move: Move
  targets?: string[]
}

const COOL: Partial<Record<Move, number>> = { raise: 4, poach: 3, cut_prices: 3, partner: 5, sue: 5, pivot: 10, hire: 1 }
const cooled = (s: Slot, move: Move, target: string, day: number) => (s.cool[`${move}|${target}`] ?? -1) <= day

/**
 * The players' companies a rival's day considers: those with a founder online first, then the most
 * valuable (at most 50), read a few hundred at a time between steps.
 */
async function inPlay(w: World): Promise<Company[]> {
  const all = [...w.companies.values()]
  const picked: { c: Company; on: number; v: number }[] = []
  for (let i = 0; i < all.length; i += 100) {
    await yieldTick()
    timed('fta.rivals.players', () => {
      for (const c of all.slice(i, i + 100))
        // c.valuation: the sim's daily figure (recomputing a thousand is slow).
        if (!isRival(c) && c.stage !== 'dead' && c.founders.some((f) => w.players.has(f))) picked.push({ c, on: c.founders.some((f) => w.online.has(f)) ? 1 : 0, v: c.valuation || 0 })
    })
  }
  return picked
    .sort((a, b) => b.on - a.on || b.v - a.v)
    .slice(0, 50)
    .map((x) => x.c)
}

/** At most this many targets per move, so the model's brief stays small in a city of a thousand companies. */
const TARGETS = 6

function options(w: World, s: Slot, c: Company, day: number, players: Company[]): Option[] {
  const st = rivalsState(w)
  const burn = Math.max(1, burnOf(c).total)
  const out: Option[] = [{ move: 'build' }, { move: 'post' }]
  if (nextRound(c) && (c.cash < burn * 12 || c.hype > 45) && cooled(s, 'raise', '', day)) out.push({ move: 'raise' })
  if (!c.product.launched && c.product.version >= 1) out.push({ move: 'launch' })
  if (c.cash > burn * 8 && c.employees.length < 25 && cooled(s, 'hire', '', day)) out.push({ move: 'hire' })
  if (c.age > 8 && c.users < 60 && c.customers < 2 && cooled(s, 'pivot', '', day)) out.push({ move: 'pivot' })
  const style = RIVAL_DEFS[s.def]!.style
  const same = players.filter((p) => p.archetype === c.archetype)
  const poachable = players.filter((p) => p.employees.length && (p.archetype === c.archetype || style === 'aggressive') && !st.poaches.some((x) => x.co === p.id) && cooled(s, 'poach', p.id, day))
  if (poachable.length && c.cash > burn * 6) out.push({ move: 'poach', targets: poachable.map((p) => p.id) })
  const undercut = same.filter((p) => p.product.launched && c.product.launched && cooled(s, 'cut_prices', p.id, day))
  if (undercut.length) out.push({ move: 'cut_prices', targets: undercut.map((p) => p.id) })
  // A player hears at most one partnership pitch every three days, from anyone.
  const partners = players.filter((p) => p.archetype !== c.archetype && !s.partners.includes(p.id) && (p.product.launched || p.hype > 20) && cooled(s, 'partner', p.id, day) && day - (st.pitched?.[p.id] ?? -99) >= 3)
  if (partners.length && style !== 'aggressive') out.push({ move: 'partner', targets: partners.map((p) => p.id) })
  const suable = same.filter((p) => (valuationOf(p) > valuationOf(c) * 0.5 || p.users > c.users) && !p.lawsuits.some((l) => l.vs === c.id && l.status === 'filed') && cooled(s, 'sue', p.id, day))
  if (suable.length && style === 'aggressive' && c.cash > 100_000) out.push({ move: 'sue', targets: suable.map((p) => p.id) })
  for (const o of out) if (o.targets) o.targets = o.targets.slice(0, TARGETS)
  return out
}

/** The round a company's traction can carry, or null: no Series A on a few hundred users. */
function nextRound(c: Company): { name: string; lo: number; hi: number; multiple: number } | null {
  const traction = c.mrr >= 40_000 || c.users >= 15_000 || c.customers >= 12
  const early = c.mrr >= 4_000 || c.users >= 1_000 || c.customers >= 3
  if (c.raised < 2_000_000) return { name: c.raised ? 'Pre-seed extension' : 'Pre-seed', lo: 300_000, hi: 1_500_000, multiple: 8 }
  if (c.raised < 8_000_000) return c.product.launched && early ? { name: 'Seed', lo: 2_000_000, hi: 5_000_000, multiple: 6 } : null
  if (c.raised < 40_000_000) return traction ? { name: 'Series A', lo: 8_000_000, hi: 18_000_000, multiple: 5 } : null
  return null
}

const WEIGHTS: Record<RivalDefStyle, Partial<Record<Move, number>>> = {
  hype: { raise: 3, post: 3, launch: 6, hire: 2, partner: 1.2, poach: 1, build: 2, pivot: 1 },
  aggressive: { sue: 1.2, poach: 1.5, cut_prices: 2, raise: 2, build: 1.5, post: 1, launch: 6, hire: 1, pivot: 1 },
  careful: { build: 4, launch: 6, partner: 2, hire: 2, raise: 1.5, post: 1, pivot: 1 },
  scrappy: { build: 3, launch: 6, post: 2, partner: 1.5, hire: 1, raise: 1.5, cut_prices: 1, pivot: 1.5 },
}
type RivalDefStyle = (typeof RIVAL_DEFS)[number]['style']

function ruleMove(s: Slot, opts: Option[], day: number, budget: { left: number; partners: number; poaches: number; hit: Set<string> }): { move: Move; target?: string } {
  const r = rng(`${s.company}|${day}|move`)
  const w8 = WEIGHTS[RIVAL_DEFS[s.def]!.style]
  const usable = opts.filter((o) => (o.move !== 'partner' || budget.partners > 0) && (o.move !== 'poach' || budget.poaches > 0) && (!AT_PLAYERS.includes(o.move) || (budget.left > 0 && o.targets!.some((t) => !budget.hit.has(t)))))
  const move = r.weighted(usable.map((o) => [o.move, w8[o.move] ?? 0.5] as const))
  const opt = usable.find((o) => o.move === move)!
  const target = opt.targets ? r.pick(opt.targets.filter((t) => !budget.hit.has(t))) : undefined
  return { move, target }
}

// ---------------------------------------------------------------- the model's day

interface ModelMove {
  company: string
  move: string
  target: string
  line: string
}

async function modelMoves(w: World, list: { s: Slot; c: Company; opts: Option[] }[]): Promise<ModelMove[] | null> {
  // Only the players' companies some rival may target today.
  const named = new Set(list.flatMap((x) => x.opts.flatMap((o) => o.targets ?? [])))
  const players = [...named].map((id) => w.companies.get(id)).filter((c): c is Company => !!c)
  const name = (id: string) => w.companies.get(id)?.name ?? id
  const brief = list.map(({ s, c, opts }) => {
    const d = RIVAL_DEFS[s.def]!
    const runway = burnOf(c).total > c.mrr ? Math.round(c.cash / Math.max(1, burnOf(c).total - c.mrr)) : 99
    return `- ${c.name} (${d.founder}, ${d.style}; ${archetypeOf(c.archetype).name}; ${c.product.launched ? `launched, ${c.users} users, ${c.customers} customers, MRR ${money(c.mrr)}` : 'not launched'}; cash ${money(c.cash)}, raised ${money(c.raised)}, runway ${runway} months; ${c.employees.length} employees). Allowed: ${opts.map((o) => (o.targets ? `${o.move} [${o.targets.map(name).join(' | ')}]` : o.move)).join(', ')}.`
  })
  const out = await ask<{ moves: ModelMove[] }>(
    `You run the AI rival startups in FTA's Dallas. Today is ${worldTime(Date.now()).label}. Pick ONE move per rival from its allowed list (a target from the brackets when there are some), the move its founder would really make given their style and numbers. Make the city feel alive: rivalries with the players' companies, opportunism, some drama, all plausible. At most ${PLAYER_MOVES_PER_DAY} moves in total may target players. Write each 'line': one specific, funny sentence (under 110 characters) for the news or X, true to the move.\nPlayers' companies: ${players.map((p) => `${p.name} (${archetypeOf(p.archetype).name}, ${p.stage}, ${p.users} users, MRR ${money(p.mrr)}, ${p.employees.length} employees)`).join('; ') || 'none yet'}.\nRivals:\n${brief.join('\n')}`,
    [],
    '(Decide today’s moves.)',
    { name: 'moves', description: 'One move per rival.', schema: { type: 'object', properties: { moves: { type: 'array', items: { type: 'object', properties: { company: { type: 'string' }, move: { type: 'string' }, target: { type: 'string', description: 'A player company name from the brackets, or empty.' }, line: { type: 'string' } }, required: ['company', 'move', 'target', 'line'] } } }, required: ['moves'] } },
    { maxTokens: 1200, temperature: 0.9 },
  )
  return out && Array.isArray(out.moves) ? out.moves : null
}

const daily = new WeakMap<World, number>()

/**
 * A game day for the rivals: each runs a day of business (the same sim as the players'), dead ones
 * are replaced, and each makes one move. Returns what happened, one line per rival.
 */
export async function rivalsDay(w: World, day: number, useModel = true): Promise<string[]> {
  const st = rivalsState(w)
  if (st.day >= day) return []
  st.day = day
  // The day runs in small steps, each in its own turn of the event loop (never inside a tick).
  await yieldTick()
  timed('fta.rivals.found', () => ensureRivals(w, day))
  const lines: string[] = []
  for (const s of alive(w)) {
    await yieldTick()
    const c = w.companies.get(s.company)
    if (!c) continue
    timed('fta.rivals.sim', () => {
      if (c.simDay < day) {
        simulateDay(c, day, 12)
        c.underwater = c.cash < 0 ? c.underwater + 1 : 0
        if (c.underwater > 3) {
          c.stage = 'dead'
          c.valuation = 0
          w.addNews(`${c.name} shuts down after running out of cash`, 'dead')
          s.last = 'Shut down.'
          lines.push(`${c.name}: shut down`)
          companyPost(w, c, `It’s been a wild ride. ${c.name} is winding down. Thank you to everyone who believed.`)
        }
        w.saveCompany(c)
      }
      answerSuits(w, c)
    })
  }
  const players = await inPlay(w)
  const live = alive(w).map((s) => ({ s, c: w.companies.get(s.company)!, opts: [] as Option[] }))
  for (const x of live) {
    await yieldTick()
    timed('fta.rivals.options', () => (x.opts = options(w, x.s, x.c, day, players)))
  }
  const picked = useModel && w.online.size && (daily.get(w) ?? -1) < day ? await modelMoves(w, live) : null
  daily.set(w, day)
  const budget = { left: PLAYER_MOVES_PER_DAY, partners: PARTNERS_PER_DAY, poaches: POACHES_PER_DAY, hit: new Set<string>() }
  for (const { s, c, opts } of live) {
    await yieldTick()
    if (c.stage === 'dead') continue
    const t0 = performance.now()
    // Whatever came back: only well-formed moves naming this rival count; anything else and the rules decide.
    const m = picked?.find((x) => !!x && typeof x === 'object' && typeof x.company === 'string' && x.company.toLowerCase() === c.name.toLowerCase())
    let move: Move | null = null
    let target: string | undefined
    let line = ''
    if (m) {
      const opt = opts.find((o) => o.move === m.move)
      const t = typeof m.target === 'string' ? opt?.targets?.find((id) => w.companies.get(id)?.name.toLowerCase() === m.target.toLowerCase()) : undefined
      const atPlayer = !!opt && AT_PLAYERS.includes(opt.move)
      if (opt && (!opt.targets || t) && (!atPlayer || (budget.left > 0 && !budget.hit.has(t!))) && (opt.move !== 'partner' || budget.partners > 0) && (opt.move !== 'poach' || budget.poaches > 0)) {
        move = opt.move
        target = t
        line = asStr(m.line, 160)
      }
    }
    if (!move) ({ move, target } = ruleMove(s, opts, day, budget))
    if (AT_PLAYERS.includes(move) && target) {
      budget.left--
      budget.hit.add(target)
    }
    if (move === 'partner') budget.partners--
    if (move === 'poach') budget.poaches--
    const told = act(w, s, c, move, target, line, day)
    s.last = told
    if (COOL[move]) s.cool[`${move}|${target ?? ''}`] = day + COOL[move]!
    lines.push(`${c.name}: ${told}`)
    w.saveCompany(c)
    record('fta.rivals.act', performance.now() - t0)
  }
  save(w)
  await yieldTick()
  timed('fta.rivals.push', () => pushRivals(w))
  await yieldTick()
  timed('fta.rivals.board', () => w.pushBoard())
  return lines
}

/** A rival answers a lawsuit against it, so the judge can rule when the player argues. */
function answerSuits(w: World, c: Company): void {
  for (const l of c.lawsuits) {
    if (l.status !== 'filed' || l.ours !== 'defendant' || l.statements?.defendant) continue
    const text = `${c.name} built its product independently. The claim is a competitor trying to win in court what it couldn’t win in the market.`
    l.statements = { ...l.statements, defendant: text }
    const other = l.vs ? w.companies.get(l.vs) : undefined
    const theirs = other?.lawsuits.find((x) => x.id === l.id)
    if (theirs) {
      theirs.statements = { ...theirs.statements, defendant: text }
      w.saveCompany(other!)
    }
  }
}

// ---------------------------------------------------------------- doing it

function act(w: World, s: Slot, c: Company, move: Move, targetId: string | undefined, line: string, day: number): string {
  const d = RIVAL_DEFS[s.def]!
  const r = rng(`${c.id}|${day}|act`)
  const target = targetId ? w.companies.get(targetId) : undefined
  const consumer = c.thesis.customer === 'consumer' || c.thesis.customer === 'developer'
  switch (move) {
    case 'raise': {
      const chance = clamp(0.25 + c.hype / 200 + (c.product.launched ? 0.15 : 0) + (c.users > 1000 || c.customers > 4 ? 0.1 : 0), 0.1, 0.85)
      if (!r.chance(chance)) {
        const out = line || `${c.name}’s raise stalls: investors want more traction.`
        companyPost(w, c, `Taking meetings this week. ${c.oneLiner}. DMs open.`)
        return out
      }
      const round = nextRound(c)
      if (!round) return 'Taking meetings.'
      const name = round.name
      const amt = Math.round(r.range(round.lo, round.hi) / 50_000) * 50_000
      const firm = r.pick(VC_FIRMS)
      const post = Math.round((amt * round.multiple * r.range(0.8, 1.25)) / 100_000) * 100_000
      c.cash += amt
      c.raised += amt
      c.postMoney = Math.max(c.postMoney, post)
      c.rounds.push({ day, name, amount: amt, postMoney: post, investors: [firm] })
      c.hype = clamp(c.hype + 8, 0, 100)
      c.valuation = valuationOf(c)
      w.addNews(`${c.name} raises a ${money(amt)} ${name} led by ${firm}`, 'raise')
      companyPost(w, c, line || `Thrilled to share: ${c.name} raised ${money(amt)} led by ${firm}. We’re hiring.`)
      return `Raised ${money(amt)} (${name}).`
    }
    case 'launch': {
      c.product.launched = true
      c.product.launchDay = day
      if (c.stage === 'building') c.stage = 'launched'
      if (consumer) c.users += r.int(200, 2000)
      else c.customers += r.int(1, 3)
      c.hype = clamp(c.hype + 10, 0, 100)
      w.addNews(`${c.name} launches: ${c.oneLiner}`, 'launch')
      companyPost(w, c, line || `Today we launch ${c.name}: ${c.oneLiner}. Try it.`)
      return 'Launched.'
    }
    case 'build': {
      const before = c.product.version
      addProgress(c, 1.5 + c.employees.length * 0.6)
      if (c.product.version === before) return 'Heads down, building.'
      const v = `${c.name} ${c.product.version === 1 ? 'v1 is ready to launch' : `v${c.product.version} shipped`}`
      companyPost(w, c, line || `${v}. ${c.oneLiner}.`)
      return `${v}.`
    }
    case 'hire': {
      const e = rivalEmployee(c, s.def, c.employees.length + r.int(10, 999), day, r.chance(0.7) ? 'engineer' : r.pick(['sales', 'marketing', 'designer']))
      c.employees.push(e)
      if (r.chance(0.5)) w.addNews(`${e.name} joins ${c.name} as ${e.title}`, 'hire')
      return `Hired ${e.name} (${e.title}).`
    }
    case 'post': {
      const text = line || r.pick([`${c.users ? `${c.users.toLocaleString('en-US')} people use ${c.name} now.` : `${c.name} is coming.`} ${c.oneLiner}.`, `Hot take: everyone building ${archetypeOf(c.archetype).name.toLowerCase()} is too slow. We ship daily.`, `Hiring founding engineers at ${c.name}. Come build ${c.oneLiner.toLowerCase()}.`])
      companyPost(w, c, text)
      c.hype = clamp(c.hype + 1.5, 0, 100)
      return 'Posted on X.'
    }
    case 'poach': {
      if (!target) return 'Looked at résumés.'
      const e = [...target.employees].sort((a, b) => a.morale - b.morale || (b.skills.engineering ?? 0) - (a.skills.engineering ?? 0))[0]
      if (!e) return 'Nobody to poach.'
      const salary = Math.round((e.salary * r.range(1.15, 1.35)) / 1000) * 1000
      const until = Date.now() + hoursMs(POACH_HOURS)
      rivalsState(w).poaches.push({ co: target.id, key: e.key, rival: c.id, salary, until })
      const rec = recOf(w, target, e)
      rec.offer = { rival: c.name, rivalId: c.id, salary, until }
      slackFrom(w, target, e.key, e.name, `Heads up: ${d.founder} from ${c.name} offered me ${money(salary)} (+${Math.round((salary / e.salary - 1) * 100)}%). I’d rather stay. Can you match it?`)
      for (const f of target.founders) {
        const fp = w.players.get(f)
        if (fp) w.toast(fp, `${c.name} is trying to poach ${e.name}. Match their offer in Slack.`, 'bad')
      }
      saveCf(w, target)
      pushAgents(w, target)
      return line || `Made ${e.name} at ${target.name} an offer.`
    }
    case 'cut_prices': {
      if (!target) return 'Repriced.'
      const comp = target.competitors.find((x) => x.name === c.name)
      if (comp) comp.share = Math.min(0.3, comp.share + 0.03)
      // aggression 0: the sim invents no raises or suits for a company that makes its own moves.
      else target.competitors.push({ name: c.name, blurb: `${c.oneLiner} (${d.founder})`, strength: r.int(4, 8), cash: c.cash, aggression: 0, share: 0.06 })
      c.mrr = Math.round(c.mrr * 0.92)
      c.hype = clamp(c.hype + 3, 0, 100)
      w.addNews(`${c.name} slashes prices to undercut ${target.name}`, 'rival')
      companyPost(w, c, line || `New pricing: ${c.name} is now the cheapest way to ${c.oneLiner.toLowerCase()}. You’re welcome, ${target.name} customers.`)
      for (const f of target.founders) {
        const fp = w.players.get(f)
        if (!fp) continue
        w.toast(fp, `${c.name} cut prices to steal your customers.`, 'bad')
        dmFrom(w, fp, rivalKey(s.def), r.pick([`Nothing personal. Your customers just like paying less. — ${d.founder.split(' ')[0]}`, `Saw ${target.name} at ${money(target.thesis.price)}/mo. We're cheaper now. Good luck!`, `Price war? Price war.`]))
      }
      w.saveCompany(target)
      w.sendCompany(target)
      return `Undercut ${target.name}.`
    }
    case 'partner': {
      if (!target) return 'Looked for partners.'
      const st = rivalsState(w)
      st.pitched = { ...st.pitched, [target.id]: day }
      const kind = r.pick(['co-marketing', 'an integration', 'a bundle'])
      for (const f of target.founders) {
        const fp = w.players.get(f)
        if (!fp) continue
        fp.offers = fp.offers.filter((o) => o.expires >= day).concat({ id: dealId(), kind: 'partner', from: { key: rivalKey(s.def), name: d.founder, role: `Founder & CEO of ${c.name}` }, amount: 0, terms: 0, note: `Proposes ${kind}: ${line || `${c.name} and ${target.name} share customers`}`, expires: day + 2, data: { rival: c.id, kind } })
        w.toast(fp, `${d.founder} (${c.name}) proposes ${kind}. Check Gmail.`, 'good')
        dmFrom(w, fp, rivalKey(s.def), `Hey! ${d.founder.split(' ')[0]} from ${c.name}. I think ${kind} between us makes sense: ${line || `${c.name} and ${target.name} share customers`}. Offer's in your inbox.`)
        w.savePlayer(fp)
        w.sendMe(fp)
      }
      return `Proposed ${kind} to ${target.name}.`
    }
    case 'sue': {
      if (!target) return 'Called the lawyers.'
      // The same rule as a player's suit (economy.ts): capped damages, and a while between suits.
      if (suitCooldown(c.lawsuits.filter((l) => l.vs === target.id && l.ours === 'plaintiff').map((l) => l.hearing), day)) return 'Called the lawyers.'
      const claim = line && line.length < 90 ? line : r.pick(['copying our onboarding flow', 'poaching staff under NDA', 'misusing our trade secrets', 'false advertising'])
      const id = uid().slice(0, 7)
      const damages = suitDamages(target.cash)
      const statement = `${target.name} copied what ${c.name} built and is selling it to our customers: ${claim}.`
      const mine: Lawsuit = { id, plaintiff: c.name, defendant: target.name, claim, damages, hearing: day + 2, status: 'filed', ours: 'plaintiff', vs: target.id, statements: { plaintiff: statement } }
      c.lawsuits.push(mine)
      target.lawsuits.push({ ...mine, ours: 'defendant', vs: c.id, statements: { plaintiff: statement } })
      target.log.push({ day, text: `${c.name} sued ${target.name} for ${claim}. Hearing in 2 days at the Hall of Justice.` })
      w.addNews(`${c.name} sues ${target.name} for ${claim}`, 'lawsuit')
      for (const f of target.founders) {
        const fp = w.players.get(f)
        if (!fp) continue
        w.toast(fp, `${c.name} is suing you for ${claim}. Hearing in 2 days at the Hall of Justice.`, 'bad')
        dmFrom(w, fp, rivalKey(s.def), `See you at the Hall of Justice. We could settle this over coffee, but you'd have to stop ${claim}.`)
      }
      w.saveCompany(target)
      w.sendCompany(target)
      return `Sued ${target.name}.`
    }
    case 'pivot': {
      const to = line && line.length < 80 ? line : r.pick([`AI copilots for ${archetypeOf(c.archetype).thesis.idealCustomer}`, `the same thing, but for enterprises`, `${c.oneLiner.toLowerCase()}, on the blockchain`])
      c.oneLiner = to.replace(/^pivot(s|ing)? to /i, '')
      c.hype = clamp(c.hype - 5, 0, 100)
      w.addNews(`${c.name} pivots: now ${c.oneLiner}`, 'rival')
      companyPost(w, c, `Big news: ${c.name} is now ${c.oneLiner}. Same team, sharper focus.`)
      return 'Pivoted.'
    }
  }
}

function slackFrom(w: World, c: Company, key: string, name: string, text: string): void {
  const k = `slack:${c.id}:${key}`
  const list = store(w).get<{ from: string; name: string; text: string; at: number }[]>(k) ?? []
  const msg = { from: 'them' as const, name, text, at: Date.now() }
  list.push(msg)
  if (list.length > 60) list.splice(0, list.length - 60)
  store(w).put(k, list)
  pushCompany(w, c, { k: 'slack', employee: key, msg })
}

/** Development (fta-dev.ts): a live rival makes one move now against a company, through the same rules. */
export function devMove(w: World, move: Move, targetId: string): string {
  const day = worldTime(Date.now()).day
  const s = alive(w).find((x) => {
    const c = w.companies.get(x.company)!
    return move !== 'partner' || c.archetype !== w.companies.get(targetId)?.archetype
  })
  if (!s) return 'No rivals.'
  const c = w.companies.get(s.company)!
  const told = act(w, s, c, move, targetId, '', day)
  s.last = told
  save(w)
  pushRivals(w)
  return `${c.name}: ${told}`
}

// ---------------------------------------------------------------- poaching: match or lose them

/** The founder matches a rival's offer: the salary goes up to it and they stay. */
export function matchOffer(w: World, p: Player, key: string): Result {
  const c = w.company(p)
  const e = c?.employees.find((x) => x.key === key)
  if (!c || !e) return fail('They don’t work here.')
  const st = rivalsState(w)
  const offer = st.poaches.find((x) => x.co === c.id && x.key === key && x.until > Date.now())
  if (!offer) return fail('Nobody is trying to poach them right now.')
  st.poaches = st.poaches.filter((x) => x !== offer)
  e.salary = offer.salary
  e.morale = clamp(e.morale + 8, 0, 100)
  const rec = recOf(w, c, e)
  rec.offer = null
  rec.stats.loyalty = clamp(rec.stats.loyalty + 1, 1, 10)
  const rival = w.companies.get(offer.rival)
  slackFrom(w, c, key, e.name, `Thank you. I’m staying${rival ? `. Tell ${rival.name} I said no` : ''}.`)
  c.log.push({ day: worldTime(Date.now()).day, text: `${e.name} stayed: salary matched at ${money(offer.salary)}.` })
  save(w)
  saveCf(w, c)
  w.saveCompany(c)
  w.sendCompany(c)
  pushAgents(w, c)
  return ok(`${e.name.split(' ')[0]} stays at ${money(offer.salary)} a year.`)
}

/** Offers past their time: they take it (more likely if unhappy, unloyal and the raise is big) or stay. */
function settlePoaches(w: World, now: number): void {
  const st = rivalsState(w)
  const due = st.poaches.filter((x) => x.until <= now)
  if (!due.length) return
  st.poaches = st.poaches.filter((x) => x.until > now)
  for (const x of due) {
    const c = w.companies.get(x.co)
    const rival = w.companies.get(x.rival)
    const e = c?.employees.find((y) => y.key === x.key)
    if (!c || !e) continue
    const rec = recOf(w, c, e)
    rec.offer = null
    const raise = x.salary / Math.max(1, e.salary) - 1
    const p = clamp(0.25 + (60 - e.morale) / 80 + (raise - 0.15) * 1.5 - (rec.stats.loyalty - 5) * 0.05, 0.05, 0.9)
    if (rival && rival.stage !== 'dead' && rng(hashStr(`${x.key}|${x.until}`)).chance(p)) {
      c.employees = c.employees.filter((y) => y !== e)
      rival.employees.push({ ...e, salary: x.salary, morale: 80, hired: worldTime(now).day })
      delete cf(w, c).agents[e.key]
      c.log.push({ day: worldTime(now).day, text: `${e.name} left for ${rival.name} (${money(x.salary)}).` })
      w.addNews(`${rival.name} poaches ${e.name} from ${c.name}`, 'rival')
      for (const f of c.founders) {
        const fp = w.players.get(f)
        if (fp) w.toast(fp, `${e.name} left for ${rival.name}.`, 'bad')
      }
      w.saveCompany(rival)
    } else {
      e.morale = clamp(e.morale + 3, 0, 100)
      slackFrom(w, c, e.key, e.name, `I told ${rival?.name ?? 'them'} no. I’m staying.`)
    }
    saveCf(w, c)
    w.saveCompany(c)
    w.sendCompany(c)
    pushAgents(w, c)
  }
  save(w)
}

// ---------------------------------------------------------------- partnerships

/** A partnership between a player's company and a rival: shared customers and attention, once per pair. */
function partner(w: World, c: Company, rival: Company, kind: string): string {
  const s = slotOf(w, rival.id)
  // Once per pair: the slot remembers, and a rival without one (gone from the city) pays nothing.
  if (!s) return `${rival.name} isn’t taking partners any more.`
  if (s.partners.includes(c.id)) return `${c.name} and ${rival.name} already work together.`
  s.partners.push(c.id)
  const consumer = c.thesis.customer === 'consumer' || c.thesis.customer === 'developer'
  const users = consumer && c.product.launched ? Math.round(Math.min(1500, rival.users * 0.04 + 30)) : 0
  c.users += users
  c.hype = clamp(c.hype + 4, 0, 100)
  rival.hype = clamp(rival.hype + 3, 0, 100)
  const leads = consumer ? 0 : addLeads(w, c, 1, rival.name).length
  c.log.push({ day: worldTime(Date.now()).day, text: `Partnered with ${rival.name} (${kind}).` })
  w.addNews(`${c.name} and ${rival.name} team up on ${kind}`, 'world')
  companyPost(w, rival, `Excited to team up with ${c.name} on ${kind}.`)
  save(w)
  w.saveCompany(c)
  w.saveCompany(rival)
  w.sendCompany(c)
  return `Partnership signed with ${rival.name}: +4 hype${users ? `, +${users} users` : ''}${leads ? `, ${leads} lead` : ''}.`
}

/** Answers a rival's partnership offer from the inbox; null when the offer isn't one. */
export function answerPartnerOffer(w: World, p: Player, args: Args): Result | null {
  const d = p.offers.find((o) => o.id === str(args.id, 20))
  if (!d || d.kind !== 'partner' || typeof d.data?.rival !== 'string') return null
  p.offers = p.offers.filter((o) => o !== d)
  w.savePlayer(p)
  w.sendMe(p)
  if (str(args.answer, 10) !== 'accept') return ok('Declined.')
  const c = w.company(p)
  const rival = w.companies.get(d.data.rival)
  if (!c || !rival || rival.stage === 'dead') return fail('That offer is gone.')
  return ok(partner(w, c, rival, String(d.data.kind ?? 'co-marketing')))
}

/** A player pitches a rival on working together; the founder (the model, or the rules) decides. */
export async function proposePartnership(w: World, s: Session, p: Player, args: Args): Promise<Result> {
  const c = w.company(p)
  if (!c) return fail('Start a company first.')
  const rival = w.companies.get(str(args.rival, 40))
  const slot = rival ? slotOf(w, rival.id) : undefined
  if (!rival || !slot || rival.stage === 'dead') return fail('No such startup.')
  const pitch = str(args.pitch, 500)
  if (pitch.length < 15) return fail('Pitch it: what do you build together, and why both win?')
  const day = worldTime(Date.now()).day
  if (!cooled(slot, 'partner', c.id, day)) return fail(`${RIVAL_DEFS[slot.def]!.founder.split(' ')[0]} wants a few days before talking partnerships again.`)
  slot.cool[`partner|${c.id}`] = day + 2
  const d = RIVAL_DEFS[slot.def]!
  const same = c.archetype === rival.archetype
  const out = aiOk(s, p)
    ? await ask<{ accept: boolean; reply: string; kind: string }>(
        `You are ${d.founder}, founder of ${rival.name} ("${rival.oneLiner}", ${rival.stage}, ${rival.users} users, MRR ${money(rival.mrr)}). Style: ${d.style}; ${d.quirk}. A founder pitches you a partnership. Say yes only if it clearly helps ${rival.name}; you don't help direct competitors.${same ? ' They compete with you directly.' : ''} Their company: ${c.name} ("${c.oneLiner}", ${c.stage}, ${c.users} users, MRR ${money(c.mrr)}, hype ${Math.round(c.hype)}/100).`,
        [],
        pitch,
        { name: 'decide', description: 'Your answer.', schema: { type: 'object', properties: { accept: { type: 'boolean' }, reply: { type: 'string', description: 'Your answer in one or two sentences.' }, kind: { type: 'string', description: 'If yes: what kind (co-marketing, an integration, a bundle).' } }, required: ['accept', 'reply', 'kind'] } },
        { maxTokens: 250 },
      )
    : null
  const score = textScore(pitch) + c.hype / 2 + (c.product.launched ? 10 : 0) + (same ? -30 : 10) + (d.style === 'aggressive' ? -15 : d.style === 'careful' ? 5 : 0)
  const yes = out ? out.accept === true && !same : score >= 60
  const reply = asStr(out?.reply, 300) || (yes ? `Let’s do it. ${rival.name} and ${c.name} make sense together.` : same ? 'We compete. Hard pass.' : 'Not now. Come back with more users.')
  save(w)
  if (!yes) return ok(reply, { accepted: false, reply })
  return ok(`${reply} ${partner(w, c, rival, asStr(out?.kind, 40) || 'co-marketing')}`, { accepted: true, reply })
}

// ---------------------------------------------------------------- where the founders are

interface Spot {
  building: string
  map: string
  name: string
  x: number
  y: number
}

const haunts = new Map<string, Spot[]>()
/** Where a founder stands outside a place: the open tile below its door (worked out once per place). */
const standAt = new Map<string, [number, number]>()
const spotStand = (at: Spot): [number, number] => {
  let xy = standAt.get(at.building)
  if (!xy) standAt.set(at.building, (xy = snapOpen(at.x, at.y + 1)))
  return xy
}

/** At boot: every rival's haunts and where they stand there, and the calendar's venues, so no tick looks them up. */
export function warmRivals(now = Date.now()): void {
  warmEvents(buildCity())
  const day = worldTime(now).day
  warmDay(day)
  warmDay(day + 1)
  for (let def = 0; def < RIVAL_DEFS.length; def++) {
    for (const [kinds, tag] of HAUNTS) for (const at of hauntsOf(def, kinds, tag)) spotStand(at)
    personFromKey(rivalKey(def))
  }
}

/** A day's calendar and where a founder would stand outside each of its events (a day ahead, off the tick). */
export function warmDay(day: number): void {
  const city = buildCity()
  for (const e of eventsOn(city, day)) {
    const b = e.building ? city.byId.get(e.building) : undefined
    if (b?.door) spotStand({ building: b.id, map: '', name: '', x: b.door.x, y: b.door.y })
  }
}

/** The few places of a kind nearest a rival's neighbourhood (worked out once). */
function hauntsOf(def: number, kinds: string[], tag: string): Spot[] {
  const k = `${def}|${tag}`
  const hit = haunts.get(k)
  if (hit) return hit
  const d = districtById(RIVAL_DEFS[def]!.hood)
  const [cx, cy] = d?.at ?? (d ? [(d.rect[0] + d.rect[2]) / 2, (d.rect[1] + d.rect[3]) / 2] : [buildCity().spawn.x, buildCity().spawn.y])
  const out: Spot[] = []
  for (let i = 0; i < 3; i++) {
    const p = nearestOfKind(kinds, cx, cy, i)
    if (p?.building && p.name.trim() && !/^\d/.test(p.name) && !out.some((o) => o.building === p.building)) out.push({ building: p.building, map: `b:${p.building}:0`, name: p.name, x: p.x, y: p.y })
  }
  haunts.set(k, out)
  return out
}

const HAUNTS: [string[], string][] = [
  [['cafe', 'bakery'], 'cafe'],
  [['coworking', 'startup_loft', 'office'], 'work'],
  [['bar'], 'bar'],
]

/** Where a rival founder is at a game hour: a café, work, or an event or a bar in the evening. */
export function rivalSpot(def: number, day: number, hour: number): Spot | null {
  // One place per part of the day (café until 10, work until 6, out after), so they stay put while you go find them.
  const r = rng(`${def}|${day}|${hour < 10 ? 'am' : hour < 18 ? 'work' : 'night'}`)
  if (hour >= 18) {
    const city = buildCity()
    const on = eventsOn(city, day).filter((e) => e.building && e.start <= hour && hour < e.end)
    if (on.length && r.chance(0.6)) {
      const e = r.pick(on)
      const b = city.byId.get(e.building)
      if (b?.door) return { building: b.id, map: b.id === 'ferry_building' && /shack/i.test(e.name) ? 'b:ferry_building:1' : `b:${b.id}:0`, name: /shack/i.test(e.name) ? 'SHACK15' : e.name, x: b.door.x, y: b.door.y }
    }
    const bars = hauntsOf(def, ...HAUNTS[2])
    return bars.length ? r.pick(bars) : null
  }
  const list = hour < 10 ? hauntsOf(def, ...HAUNTS[0]) : hauntsOf(def, ...HAUNTS[1])
  return list.length ? r.pick(list) : null
}

export function rivalsView(w: World): RivalView[] {
  const t = worldTime(Date.now())
  return alive(w).map((s) => {
    const c = w.companies.get(s.company)!
    const d = RIVAL_DEFS[s.def]!
    const at = rivalSpot(s.def, t.day, t.hour)
    const look = personFromKey(rivalKey(s.def))!.look
    const [x, y] = at ? spotStand(at) : [0, 0]
    return { key: rivalKey(s.def), founder: d.founder, company: c.name, companyId: c.id, oneLiner: c.oneLiner, archetype: c.archetype, style: d.style, look, stage: c.stage, users: c.users, mrr: c.mrr, raised: c.raised, valuation: valuationOf(c), employees: c.employees.length, last: s.last, at: at ? { ...at, x, y } : null }
  })
}

/** How a rival stands with a company, the loudest thing first: a suit, a poach, a price war, a pitch, a partnership, the same market. */
function relation(w: World, s: Slot, c: Company, mine: Company, p: Player, day: number): RivalRelation {
  const suit = mine.lawsuits.find((l) => l.vs === c.id && l.status === 'filed')
  if (suit) return { tone: 'bad', text: suit.ours === 'defendant' ? `Suing you for ${money(suit.damages)}: hearing day ${suit.hearing}` : `You're suing them: hearing day ${suit.hearing}` }
  const poach = rivalsState(w).poaches.find((x) => x.co === mine.id && x.rival === c.id && x.until > Date.now())
  if (poach) return { tone: 'bad', text: `Trying to poach ${mine.employees.find((e) => e.key === poach.key)?.name ?? 'one of your people'} at ${money(poach.salary)}` }
  const recent = (move: Move) => (s.cool[`${move}|${mine.id}`] ?? -1) > day
  if (recent('cut_prices')) return { tone: 'bad', text: 'Undercutting your prices' }
  if (p.offers.some((o) => o.kind === 'partner' && (o.data as { rival?: string } | undefined)?.rival === c.id && o.expires >= day)) return { tone: 'good', text: 'Pitched you a partnership: answer in Gmail' }
  if (s.partners.includes(mine.id)) return { tone: 'good', text: 'Partners' }
  if (recent('sue') || recent('poach')) return { tone: 'bad', text: recent('sue') ? 'Sued you lately' : 'Went after your people lately' }
  if (c.archetype === mine.archetype) return { tone: 'neutral', text: `Same market: ${archetypeOf(c.archetype).name}` }
  return { tone: 'neutral', text: 'Different market: a possible partner' }
}

/** The rivals, each with how they stand with this player's company. */
export function rivalsFor(w: World, p: Player): RivalView[] {
  const mine = w.company(p)
  const day = worldTime(Date.now()).day
  const slots = new Map(alive(w).map((s) => [s.company, s]))
  return rivalsView(w).map((r) => {
    const s = slots.get(r.companyId)
    const c = w.companies.get(r.companyId)
    return mine && s && c ? { ...r, rel: relation(w, s, c, mine, p, day) } : r
  })
}

export const pushRivals = (w: World) => pushAll(w, { k: 'rivals', list: rivalsView(w) })

const lastSlot = new WeakMap<World, string>()

/** Every second: offers that ran out are settled; founders move when their part of the day changes. */
export function rivalsTick(w: World, now: number): void {
  settlePoaches(w, now)
  const t = worldTime(now)
  const k = `${t.day}|${Math.floor(t.hour)}`
  if (lastSlot.get(w) === k) return
  lastSlot.set(w, k)
  if (w.online.size && rivalsState(w).slots.length) pushRivals(w)
}

