// Employees as agents, run from Slack. The founder writes to an employee in plain words; the
// model, playing that employee, answers in character and, for a request, plans it as steps with
// the tools a person has in the city: walk somewhere, buy things, talk to or sell to someone,
// recruit, hand Claude Code a change, post on X, run a campaign, research, (if they're that kind
// of person) hack, and report back. The server walks them across the map and works each step over
// real minutes, with outcomes shaped by their skills and character: speed sets the pace, honesty
// whether some of the cash sticks to their fingers, loyalty what they'll refuse. Every step change
// is pushed to the founders so the page can draw them like another player.

import { an } from '../src/shared/text'
import { hashStr, money, rng } from '../src/engine/math'
import { worldTime } from '../src/shared/clock'
import { AGENT_TOOLS, type AgentLive, type AgentStats, type AgentStep, type AgentTool, type SlackMsg } from '../src/shared/fta'
import type { Company, Employee, Player } from '../src/shared/model'
import { ITEMS, itemDef } from '../src/worlds/sf/items'
import { hireAt, type HireLevel } from '../src/worlds/sf/npcs'
import { personFromKey } from '../src/worlds/sf/people'
import { asNum, askWith, asStr, NONSENSE_RULE, textScore } from './fta-ai'
import { type AgentRec, type Args, aiOk, cf, clamp, fail, homeBase, num, ok, pushCompany, type Result, saveCf, store, str, uid } from './fta-core'
import type { CompanyFta } from './fta-core'
import { addCandidate, addLeads, affordable, asRole, candidateFrom, employeeOf, pushLeads, winLead } from './fta-leads'
import { findPlace, nearestOfKind, placeForRole, sellerOf, streetRoute } from './fta-places'
import { HACK_TARGETS, runHack } from './crime'
import { CHANNELS, runCampaign } from './marketing'
import { ccFromAgent } from './product'
import { companyFacts } from './prompts'
import { xPost } from './social'
import type { Session, World } from './world'

const MAX_STEPS = 6
const MAX_QUEUE = 2
/** Spending cap per errand unless the founder sets a budget. */
const DEFAULT_BUDGET = 500
const MAX_BUDGET = 25_000
/** Route lengths (tiles) past which they take a Lime, then a Waymo; speeds in tiles a second. */
const WALK_FAR = 100
const WAYMO_FAR = 320
const LIME_SPEED = 17
const WAYMO_SPEED = 26
/** Unlocking a scooter, waiting for a car to pull up (ms). */
const LIME_WAIT = 2500
const WAYMO_WAIT = 5000
const BUYABLE = ITEMS.filter((i) => ['food', 'drink', 'book', 'laptop', 'consumable'].includes(i.kind) && !i.company && i.price <= 2000).map((i) => i.id)
const WORK_MS: Record<AgentTool, number> = { go_to: 0, buy: 6000, talk_to: 15_000, sell_to: 20_000, recruit: 20_000, build: 12_000, fix: 12_000, post_x: 6000, campaign: 10_000, research: 18_000, hack: 15_000, report: 2500 }

/** Deterministic character for an employee: the same person is the same every time. */
export function agentStats(key: string): AgentStats {
  const r = rng(hashStr(`${key}|agent`))
  return { speed: r.int(3, 10), honesty: r.weighted([[2, 1], [4, 1.5], [6, 3], [8, 4], [10, 2]]), loyalty: r.int(3, 10) }
}

export function recOf(w: World, c: Company, e: Employee): AgentRec {
  const st = cf(w, c)
  let r = st.agents[e.key]
  if (!r) {
    const [x, y] = homeBase(w, c)
    r = st.agents[e.key] = { key: e.key, stats: agentStats(e.key), status: 'idle', task: null, queue: [], x, y, move: null, dest: null, doing: 'At the office', say: '', pocketed: 0, pocketedTotal: 0, awayUntil: 0 }
    saveCf(w, c)
  }
  return r
}

/** Where they are now: along their route at a steady pace (standing still while a ride pulls up). */
function posNow(r: AgentRec, now: number): [number, number] {
  const m = r.move
  if (!m) return [r.x, r.y]
  const t = clamp((now - m.t0) / Math.max(1, m.t1 - m.t0), 0, 1)
  const pts = m.path && m.path.length > 1 ? m.path : [m.from, m.to]
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1])
  let left = total * t
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!
    const [bx, by] = pts[i]!
    const seg = Math.hypot(bx - ax, by - ay)
    if (left <= seg || i === pts.length - 1) {
      const k = seg ? Math.min(1, left / seg) : 1
      return [Math.round(ax + (bx - ax) * k), Math.round(ay + (by - ay) * k)]
    }
    left -= seg
  }
  return [Math.round(m.to[0]), Math.round(m.to[1])]
}

export function agentsView(w: World, c: Company): AgentLive[] {
  const now = Date.now()
  return c.employees.map((e) => {
    const r = recOf(w, c, e)
    const [x, y] = posNow(r, now)
    const t = r.task
    const offer = r.offer && r.offer.until > now ? { rival: r.offer.rival, salary: r.offer.salary, until: r.offer.until } : null
    return { key: e.key, name: e.name, title: e.title, look: e.look, status: r.status, task: t?.text ?? null, steps: t?.steps ?? [], step: t?.step ?? 0, doing: r.doing, say: r.say, map: 'sf', x, y, move: r.move, dest: r.dest, progress: t ? clamp(t.step / Math.max(1, t.steps.length), 0, 1) : 0, stats: r.stats, queued: r.queue.length, morale: Math.round(e.morale), moraleWhy: r.moraleWhy ?? '', offer, oneOnOne: r.oneOnOne ? 'open' : oneOnOneDue(e, r) ? 'due' : null }
  })
}

export const pushAgents = (w: World, c: Company) => pushCompany(w, c, { k: 'agents', list: agentsView(w, c) })

// ---------------------------------------------------------------- Slack

const slackKey = (c: Company, key: string) => `slack:${c.id}:${key}`

export function slackThread(w: World, c: Company, key: string): SlackMsg[] {
  return store(w).get<SlackMsg[]>(slackKey(c, key)) ?? []
}

function say(w: World, c: Company, e: Employee | { key: string; name: string }, from: SlackMsg['from'], text: string, model?: SlackMsg['model']): void {
  const list = slackThread(w, c, e.key)
  const msg: SlackMsg = { from, name: from === 'bot' ? 'Slackbot' : e.name, text: text.slice(0, 600), at: Date.now(), ...(model !== undefined ? { model } : {}) }
  list.push(msg)
  if (list.length > 60) list.splice(0, list.length - 60)
  store(w).put(slackKey(c, e.key), list)
  pushCompany(w, c, { k: 'slack', employee: e.key, msg })
}

interface Plan {
  reply: string
  steps: AgentStep[]
  budget: number
  refuse: boolean
  question?: string
}

const PLAN_SCHEMA = {
  type: 'object' as const,
  properties: {
    reply: { type: 'string', description: 'Your Slack reply, in character, one or two short sentences.' },
    steps: {
      type: 'array',
      description: `For a request: 1-${MAX_STEPS} steps you will actually do, in order, ending with report. For chat that asks for nothing: an empty list.`,
      items: {
        type: 'object',
        properties: {
          tool: { type: 'string', enum: [...AGENT_TOOLS] },
          place: { type: 'string', description: 'go_to: a named place or a kind (cafe, coworking, vc_firm, bank, grocery, city_hall, accelerator, office).' },
          item: { type: 'string', description: `buy: one of ${BUYABLE.join(', ')}` },
          qty: { type: 'integer' },
          role: { type: 'string', description: 'talk_to / sell_to / recruit: who (e.g. "investor", "restaurant owner", "engineer").' },
          text: { type: 'string', description: 'build/fix: the change; post_x: the post; campaign: the creative; research: the topic; talk_to: the goal; report: the summary.' },
          channel: { type: 'string', enum: CHANNELS.map((x) => x.id) },
          budget: { type: 'number', description: 'campaign: dollars.' },
          target: { type: 'string', enum: HACK_TARGETS.map((t) => t.id) },
        },
        required: ['tool'],
      },
    },
    budget: { type: 'number', description: 'Total dollars of company money the steps need.' },
    refuse: { type: 'boolean', description: 'True if you won’t do it (illegal and you’re honest, insulting, impossible).' },
    question: { type: 'string', description: 'If the request is too vague to act on (no clear what, who or where), ONE short clarifying question instead of a plan (steps empty). Otherwise empty.' },
  },
  required: ['reply', 'steps', 'budget', 'refuse'],
}

function persona(c: Company, e: Employee, r: AgentRec): string {
  const n = personFromKey(e.key)
  const traits = `${r.stats.honesty <= 3 ? 'You cut corners and quietly expense things for yourself.' : r.stats.honesty >= 8 ? 'You are scrupulously honest and refuse anything illegal.' : 'You are mostly honest.'} ${r.stats.loyalty >= 8 ? 'You are fiercely loyal to the founders.' : r.stats.loyalty <= 4 ? 'You are half looking for your next job.' : ''} ${r.stats.speed >= 8 ? 'You move fast.' : r.stats.speed <= 4 ? 'You take your time.' : ''}`
  const skills = Object.entries(e.skills).filter(([, v]) => (v ?? 0) > 20).map(([k, v]) => `${k} ${v}`).join(', ')
  return `You are ${e.name}, ${e.title} at ${c.name}. Skills (0-100): ${skills || 'generalist'}. Morale ${Math.round(e.morale)}/100. ${traits}${n ? ` Quirk: ${n.quirk}.` : ''}\nYou chat with your founder on Slack and do real errands in Dallas with these tools: go_to, buy, talk_to, sell_to, recruit, build, fix (both hand work to Claude Code), post_x, campaign, research, hack (only if you'd really do it), report. Plan only what a person could do in a couple of hours. It is ${worldTime(Date.now()).label} (game time).\n\n${companyFacts(c)}\nCompany cash: ${money(c.cash)}.`
}

/** The rules' planner: keywords to steps, when there's no model. */
export function rulePlan(text: string, c: Company): Plan {
  const t = text.toLowerCase()
  const steps: AgentStep[] = []
  const team = c.employees.length + c.founders.length
  const quoted = /"([^"]{3,240})"/.exec(text)?.[1]
  const food: [RegExp, string][] = [[/latte|coffee/, 'latte'], [/boba/, 'boba'], [/burrito/, 'burrito'], [/pizza/, 'pizza_slice'], [/sandwich|lunch/, 'sandwich'], [/snack/, 'snacks'], [/monitor/, 'monitor'], [/book/, 'book_sales']]
  for (const [re, item] of food) if (re.test(t)) {
    steps.push({ tool: 'buy', item, qty: /monitor|book/.test(item) ? 1 : team })
    break
  }
  if (/\b(sell|customers?|leads?|sales|close|deals?|pilot)\b/.test(t)) steps.push({ tool: 'sell_to', role: c.thesis.idealCustomer || 'customer' }, { tool: 'sell_to', role: c.thesis.idealCustomer || 'customer' })
  if (/investor|fundrais|raise money|\bvc\b/.test(t)) steps.push({ tool: 'talk_to', role: 'investor', text: 'pitch the company' })
  if (/hire|recruit|find (us )?(an?|some)/.test(t)) steps.push({ tool: 'recruit', role: /design/.test(t) ? 'designer' : /sales/.test(t) ? 'sales' : /market/.test(t) ? 'marketing' : 'engineer' })
  if (/\bfix\b|\bbug/.test(t)) steps.push({ tool: 'fix', text })
  else if (/build|feature|ship|code|implement|\badd\b/.test(t)) steps.push({ tool: 'build', text })
  if (/\bpost\b|tweet|on x\b/.test(t)) steps.push({ tool: 'post_x', text: quoted ?? `${c.name}: ${c.oneLiner}` })
  const ch = /billboard/.test(t) ? 'billboard_101' : /podcast/.test(t) ? 'podcast' : /product hunt/.test(t) ? 'product_hunt' : /linkedin/.test(t) ? 'linkedin_ads' : /stunt|guerrilla/.test(t) ? 'guerrilla' : /\bads?\b|campaign|marketing/.test(t) ? 'x_ads' : null
  if (ch) steps.push({ tool: 'campaign', channel: ch, text: quoted ?? c.oneLiner })
  if (/research|look into|find out|competitor|market size/.test(t)) steps.push({ tool: 'research', text })
  if (/hack|break into|wi-?fi|kiosk|database/.test(t)) steps.push({ tool: 'hack', target: /wi-?fi/.test(t) ? 'office_wifi' : /kiosk|parking/.test(t) ? 'parking_kiosk' : /database|competitor/.test(t) ? 'competitor_db' : 'badge_access' })
  const go = /(?:go|walk|head) to ([\w' .-]{3,40})/.exec(t)?.[1]
  if (go) steps.unshift({ tool: 'go_to', place: go })
  if (steps.length) steps.push({ tool: 'report', text: 'Done.' })
  const r = rng(hashStr(text))
  const chat = text.trim().endsWith('?') ? ['Going well. What should I take on next?', 'Pretty good! Ready for a task.', 'Busy but fun. Need anything?'] : ['Ha, yeah.', 'Totally.', 'Want me to do something about it?', 'Noted.']
  // "Handle it", "work on growth": too vague to act on, so they ask.
  if (!steps.length && /\b(handle|deal with|sort out|take care|work on|help with|figure out|grow|fix things|do something|make it happen)\b/.test(t))
    return { reply: '', steps, budget: 0, refuse: false, question: r.pick(['Happy to. What exactly: sell to customers, build a feature, recruit, or research?', 'On it, but what does done look like? A number, a person, a feature?', 'Sure. Who should I go after, and how much can I spend?']) }
  return { reply: steps.length ? r.pick(['On it.', 'Sure thing.', 'Heading out now.', 'Got it, will report back.']) : r.pick(chat), steps, budget: 0, refuse: false }
}

function cleanSteps(raw: unknown): AgentStep[] {
  if (!Array.isArray(raw)) return []
  const out: AgentStep[] = []
  for (const s of raw.slice(0, MAX_STEPS)) {
    if (!s || typeof s !== 'object') continue
    const o = s as Record<string, unknown>
    const tool = o.tool as AgentTool
    if (!AGENT_TOOLS.includes(tool)) continue
    out.push({ tool, place: asStr(o.place, 60) || undefined, item: asStr(o.item, 40) || undefined, qty: o.qty !== undefined ? Math.round(asNum(o.qty, 1, 20, 1)) : undefined, role: asStr(o.role, 60) || undefined, text: asStr(o.text, 280) || undefined, channel: asStr(o.channel, 30) || undefined, budget: o.budget !== undefined ? asNum(o.budget, 0, MAX_BUDGET, 0) : undefined, target: asStr(o.target, 30) || undefined })
  }
  if (out.length && out[out.length - 1]!.tool !== 'report') {
    if (out.length >= MAX_STEPS) out.pop()
    out.push({ tool: 'report', text: 'Done.' })
  }
  return out
}

/** A message to an employee on Slack; a request becomes an errand. `force`: always plan steps. */
export async function slack(w: World, s: Session, p: Player, args: Args, force = false): Promise<Result> {
  const c = w.company(p)
  if (!c) return fail('No company, no Slack.')
  const e = c.employees.find((x) => x.key === str(args.employee, 120))
  if (!e) return fail('They don’t work here.')
  const text = str(args.text, 600)
  if (text.length < 2) return fail('Write something.')
  const r = recOf(w, c, e)
  if (r.oneOnOne) return oneOnOneTurn(w, s, p, c, e, r, text)
  say(w, c, e, 'you', text)
  const history = slackThread(w, c, e.key).slice(-12, -1).map((m) => ({ role: m.from === 'you' ? ('user' as const) : ('assistant' as const), content: m.text }))
  const asked = aiOk(s, p) ? await askWith<Plan>(`${persona(c, e, r)}\n\n${NONSENSE_RULE}`, history, force ? `(Task from your founder: do this.) ${text}` : text, { name: 'slack_reply', description: 'Your Slack reply and your plan, if any.', schema: PLAN_SCHEMA }, { maxTokens: 700, temperature: 0.8 }) : { data: null, model: null }
  const out = asked.data
  const model = out ? asked.model : null
  const rules = rulePlan(text, c)
  let plan: Plan = out ? { reply: asStr(out.reply, 400) || rules.reply, steps: cleanSteps(out.steps), budget: asNum(out.budget, 0, MAX_BUDGET, 0), refuse: out.refuse === true, question: asStr(out.question, 240) } : rules
  // A vague ask gets a question back, not a guess (the founder's answer comes back as the next message).
  if (plan.question && !plan.steps.length && !plan.refuse) {
    say(w, c, e, 'them', plan.question, model)
    saveCf(w, c)
    return ok(undefined, { reply: plan.question, task: null, question: true, thread: slackThread(w, c, e.key), model, offline: !model })
  }
  if (force && !plan.steps.length && !plan.refuse) plan = { ...plan, steps: rules.steps.length ? rules.steps : [{ tool: 'research', text }, { tool: 'report', text: 'Done.' }] }
  say(w, c, e, 'them', plan.reply, model)
  if (plan.refuse || !plan.steps.length) return ok(undefined, { reply: plan.reply, task: null, thread: slackThread(w, c, e.key), model, offline: !model })
  if (r.status === 'away') return ok(undefined, { reply: `${plan.reply} (They’re unavailable for now.)`, task: null, model, offline: !model })
  const budget = Math.round(clamp(num(args.budget) || plan.budget || DEFAULT_BUDGET, 0, Math.min(MAX_BUDGET, Math.max(0, c.cash))))
  if (r.task) {
    if (r.queue.length >= MAX_QUEUE) return ok(undefined, { reply: `${plan.reply} (Their plate is full: ${r.queue.length} errands queued.)`, task: r.task, model, offline: !model })
    r.queue.push({ owner: p.id, text, steps: plan.steps, budget })
  } else start(w, c, e, r, { owner: p.id, text, steps: plan.steps, budget }, Date.now())
  saveCf(w, c)
  pushAgents(w, c)
  return ok(undefined, { reply: plan.reply, task: r.task, queued: r.queue.length, thread: slackThread(w, c, e.key), model, offline: !model })
}

export function agentStop(w: World, p: Player, key: string): Result {
  const c = w.company(p)
  const e = c?.employees.find((x) => x.key === key)
  if (!c || !e) return fail('They don’t work here.')
  const r = recOf(w, c, e)
  const here = posNow(r, Date.now())
  r.x = here[0]
  r.y = here[1]
  r.task = null
  r.queue = []
  r.status = 'idle'
  r.move = null
  r.doing = 'Waiting for instructions'
  r.say = 'Okay, dropping it.'
  saveCf(w, c)
  pushAgents(w, c)
  return ok(`${e.name.split(' ')[0]} dropped what they were doing.`)
}

// ---------------------------------------------------------------- hiring

/** Hires a candidate (or anyone on LinkedIn who's open to work, at a premium for skipping the chat). */
export function hire(w: World, p: Player, key: string): Result {
  const c = w.company(p)
  if (!c) return fail('Start a company first.')
  if (c.stage === 'dead') return fail(`${c.name} has shut down.`)
  if (c.employees.some((e) => e.key === key)) return fail('They already work for you.')
  const st = cf(w, c)
  let cand = st.candidates.find((x) => x.key === key)
  if (!cand && key.startsWith('li|')) {
    const n = personFromKey(key)
    if (!n?.hire?.open) return fail('They’re not looking. DM them first.')
    cand = candidateFrom(n, asRole(n.hire.as), 'LinkedIn', 1.1)
  }
  if (!cand) return fail('They haven’t agreed to join.')
  if (c.cash < cand.salary / 12) return fail(`You need a month of salary in the bank: ${money(cand.salary / 12)}.`)
  const day = worldTime(Date.now()).day
  const e = employeeOf(cand, day)
  c.employees.push(e)
  c.founderPct = Math.max(1, c.founderPct - cand.equity)
  c.log.push({ day, text: `${e.name} joined as ${e.title} (${money(e.salary)}, ${cand.equity}%).` })
  st.candidates = st.candidates.filter((x) => x.key !== key)
  recOf(w, c, e)
  w.addNews(`${e.name} joins ${c.name} as ${e.title}`, 'hire')
  pushCompany(w, c, { k: 'cheer', kind: 'hire', title: e.name, sub: e.title })
  say(w, c, e, 'them', `Hi! ${e.name.split(' ')[0]} here. Excited to start. What should I do first?`)
  p.xp.leadership += 30
  saveCf(w, c)
  w.saveCompany(c)
  w.sendCompany(c)
  w.savePlayer(p)
  pushLeads(w, c)
  pushAgents(w, c)
  return ok(`${e.name} joined ${c.name}. Give them something to do in Slack.`, { employee: e })
}

// ---------------------------------------------------------------- running errands

function start(w: World, c: Company, e: Employee, r: AgentRec, t: { owner: string; text: string; steps: AgentStep[]; budget: number }, now: number): void {
  today(r)
  r.task = { id: uid(), owner: t.owner, text: t.text, steps: expand(c, r, t.steps), step: 0, budget: t.budget, spent: 0, log: [], stepEnds: now, started: now }
  begin(w, c, e, r, now)
}

/** Puts a walk before each step that happens somewhere, unless they're already headed there. */
function expand(c: Company, r: AgentRec, steps: AgentStep[]): AgentStep[] {
  const out: AgentStep[] = []
  for (const s of steps) {
    const prev = out[out.length - 1]
    if (s.tool !== 'go_to' && prev?.tool !== 'go_to') {
      const via = whereFor(c, r, s)
      if (via) out.push({ tool: 'go_to', place: placeWords(via), via })
    }
    out.push(s)
  }
  return out.slice(0, MAX_STEPS * 2)
}

/** What a place the server looks up reads as in a step: "a shop that sells Oat milk latte". */
function placeWords(via: string): string {
  if (via === '@office') return 'the office'
  if (via.startsWith('@sells:')) return `a shop that sells ${itemDef(via.slice(7))?.name ?? via.slice(7).replace(/_/g, ' ')}`
  if (via.startsWith('@role:')) return `somewhere to meet ${an(via.slice(6))}`
  if (via.startsWith('@hack:')) return `somewhere near ${an((HACK_TARGETS.find((t) => t.id === via.slice(6))?.name ?? 'target').toLowerCase())}`
  return via
}

function whereFor(c: Company, r: AgentRec, s: AgentStep): string | null {
  switch (s.tool) {
    case 'buy':
      return s.item && sellerOf(s.item, r.x, r.y) ? `@sells:${s.item}` : null
    case 'talk_to':
    case 'sell_to':
    case 'recruit':
      return `@role:${s.role ?? 'customer'}`
    case 'hack':
      return `@hack:${s.target ?? 'office_wifi'}`
    case 'build':
    case 'fix':
    case 'research':
      return c.office ? '@office' : null
    default:
      return null
  }
}

function resolvePlace(w: World, c: Company, r: AgentRec, q: string, seed: number) {
  if (q.startsWith('@sells:')) return sellerOf(q.slice(7), r.x, r.y)
  if (q.startsWith('@role:')) return placeForRole(q.slice(6), c.thesis.industries, r.x, r.y, seed % 3)
  if (q === '@office') {
    const [x, y] = homeBase(w, c)
    return { name: 'the office', kind: 'office', map: 'sf', x, y }
  }
  if (q.startsWith('@hack:')) {
    const t = q.slice(6)
    const kinds = t === 'office_wifi' ? ['coworking', 'cafe'] : t === 'atm_kiosk' ? ['hotel', 'bank'] : t === 'smart_lock' ? ['apartments', 'house'] : t === 'parking_kiosk' ? ['office', 'grocery'] : ['office', 'startup_loft']
    return nearestOfKind(kinds, r.x, r.y, seed % 2)
  }
  return findPlace(q, r.x, r.y)
}

const SAY: Partial<Record<AgentTool, string[]>> = {
  buy: ['One sec, ordering.', 'Can I get those to go?', 'Company card, please.'],
  talk_to: ['Hey, got a minute?', 'Hi! Quick question for you.', 'Mind if I join you?'],
  sell_to: ['Can I show you something?', 'Ten minutes, I promise it’s worth it.', 'What’s the most annoying part of your week?'],
  recruit: ['We’re hiring. Interested?', 'Ever thought about a startup?', 'You’d love our team.'],
  build: ['Prompting Claude Code…', 'Shipping it.', 'Opening the repo.'],
  fix: ['Found it, I think.', 'Reproducing the bug…', 'Claude Code, fix this.'],
  post_x: ['Posting…', 'This one’s going to do numbers.'],
  campaign: ['Launching the campaign.', 'Setting up the targeting.'],
  research: ['Reading up on it.', 'Digging in.', 'Pulling numbers.'],
  hack: ['Just checking the Wi-Fi…', 'Don’t mind me.', 'Nothing to see here.'],
  report: ['Done. Notes in Slack.', 'All wrapped up.'],
}

/** At most `max` corners of a route, keeping both ends (a long trip's wire size stays small). */
function thin(pts: [number, number][], max: number): [number, number][] {
  if (pts.length <= max) return pts
  const step = (pts.length - 1) / (max - 1)
  const out: [number, number][] = []
  for (let i = 0; i < max; i++) out.push(pts[Math.round(i * step)]!)
  return out
}

/** Starts the current step: a walk, or work at a spot. */
function begin(w: World, c: Company, e: Employee, r: AgentRec, now: number): void {
  const t = r.task!
  const s = t.steps[t.step]
  if (!s) return finish(w, c, e, r, now)
  const pace = 1.4 - r.stats.speed * 0.06
  const rr = rng(hashStr(`${t.id}|${t.step}`))
  r.move = null
  if (s.tool === 'go_to') {
    const dest = resolvePlace(w, c, r, s.via ?? s.place ?? '', hashStr(t.id) + t.step)
    // The step now names the real place it found.
    if (dest) s.place = dest.name
    if (!dest) {
      t.log.push(`Couldn’t find ${s.place}.`)
      t.step++
      return begin(w, c, e, r, now)
    }
    // Along real streets at a person's pace: on foot, a Lime across a neighbourhood, a Waymo across town.
    const route = streetRoute([r.x, r.y], [dest.x, dest.y], true)
    if (route === undefined) {
      // The tick's route budget is spent: look at the map again next tick.
      r.routing = true
      r.doing = `Checking the map for ${dest.name}`
      t.stepEnds = now
      return
    }
    r.routing = false
    const len = route?.len ?? Math.hypot(dest.x - r.x, dest.y - r.y) * 1.3
    const mode: 'walk' | 'lime' | 'waymo' = len > WAYMO_FAR ? 'waymo' : len > WALK_FAR ? 'lime' : 'walk'
    const speed = mode === 'waymo' ? WAYMO_SPEED : mode === 'lime' ? LIME_SPEED : 4 + r.stats.speed * 0.4
    const wait = mode === 'waymo' ? WAYMO_WAIT : mode === 'lime' ? LIME_WAIT : 0
    const ms = Math.round(Math.max(1500, (len / speed) * 1000))
    const path = route ? thin(route.pts, 300) : undefined
    r.move = { from: [r.x, r.y], to: [dest.x, dest.y], t0: now + wait, t1: now + wait + ms, mode, ...(path ? { path } : {}) }
    r.dest = dest
    r.status = 'walking'
    r.doing = `${mode === 'waymo' ? 'Taking a Waymo' : mode === 'lime' ? 'Scooting' : 'Walking'} to ${dest.name}`
    r.say = mode === 'waymo' ? 'Calling a Waymo.' : mode === 'lime' ? 'Grabbing a Lime.' : rr.pick(['On my way.', 'Be right there.', 'Walking over.'])
    t.stepEnds = now + wait + ms
  } else {
    r.status = s.tool === 'talk_to' || s.tool === 'sell_to' || s.tool === 'recruit' ? 'talking' : 'working'
    r.doing = describe(s)
    r.say = rr.pick(SAY[s.tool] ?? ['Working on it.'])
    t.stepEnds = now + Math.round(WORK_MS[s.tool] * pace)
  }
  saveCf(w, c)
  pushAgents(w, c)
}

function describe(s: AgentStep): string {
  switch (s.tool) {
    case 'buy':
      return `Buying ${s.qty ?? 1} × ${itemDef(s.item ?? '')?.name ?? s.item ?? 'supplies'}`
    case 'talk_to':
      return `Talking to ${an(s.role ?? 'stranger')}`
    case 'sell_to':
      return `Pitching ${an(s.role ?? 'customer')}`
    case 'recruit':
      return `Recruiting ${an(s.role ?? 'engineer')}`
    case 'build':
      return `Building: ${(s.text ?? 'a feature').slice(0, 40)}`
    case 'fix':
      return `Fixing: ${(s.text ?? 'a bug').slice(0, 40)}`
    case 'post_x':
      return 'Posting on X'
    case 'campaign':
      return `Running ${CHANNELS.find((x) => x.id === s.channel)?.name ?? 'a campaign'}`
    case 'research':
      return `Researching ${(s.text ?? 'the market').slice(0, 40)}`
    case 'hack':
      return 'Doing something with a laptop'
    case 'report':
      return 'Writing it up'
    default:
      return 'Working'
  }
}

/** The level to recruit at: what they asked for, else what the company can pay for a while. */
export function recruitLevel(c: Company, role: string, r: () => number): HireLevel {
  const t = role.toLowerCase()
  const asked: [RegExp, HireLevel][] = [[/intern/, 'intern'], [/new grad|graduate/, 'new_grad'], [/bootcamp/, 'bootcamp'], [/contract|freelanc|part.?time/, 'contractor'], [/junior/, 'junior'], [/staff|principal/, 'staff'], [/senior|lead/, 'senior'], [/mid/, 'mid']]
  for (const [re, l] of asked) if (re.test(t)) return l
  const can = affordable(c)
  const want: HireLevel[] = c.cash < 150_000 ? ['intern', 'bootcamp', 'new_grad', 'contractor'] : c.cash < 1_000_000 ? ['new_grad', 'junior', 'mid', 'contractor'] : ['mid', 'senior', 'junior']
  const pool = want.filter((l) => can.includes(l))
  const list = pool.length ? pool : can.length ? can : (['intern'] as HireLevel[])
  return list[Math.floor(r() * list.length)]!
}

/** Charges the company for something an employee bought; a dishonest one pads the bill. */
export function spend(c: Company, r: AgentRec, amount: number, seed: string): { charged: number; skim: number } {
  const t = r.task!
  const room = Math.max(0, t.budget - t.spent)
  const cost = Math.min(amount, room, Math.max(0, c.cash))
  if (cost <= 0) return { charged: 0, skim: 0 }
  const rr = rng(hashStr(`${seed}|skim`))
  const h = r.stats.honesty
  const skims = h <= 2 || rr.chance(Math.max(0, (10 - h) / 30))
  const skim = skims ? Math.min(Math.max(0, c.cash - cost), Math.round(cost * (0.1 + rr() * 0.3))) : 0
  c.cash -= cost + skim
  t.spent += cost + skim
  r.pocketed += skim
  r.pocketedTotal += skim
  return { charged: cost + skim, skim }
}

/** Applies a finished step's outcome. Returns a line for the report. */
async function apply(w: World, c: Company, e: Employee, r: AgentRec, s: AgentStep): Promise<string> {
  const t = r.task!
  today(r)
  const owner = w.players.get(t.owner) ?? w.players.get(c.founders[0] ?? '')
  const seed = `${t.id}|${t.step}`
  const rr = rng(hashStr(seed))
  const sk = (k: keyof Employee['skills']) => e.skills[k] ?? 0
  switch (s.tool) {
    case 'go_to':
      if (r.move) [r.x, r.y] = r.move.to
      r.move = null
      return `Got to ${r.dest?.name ?? 'the place'}.`
    case 'buy': {
      const def = itemDef(s.item ?? '')
      if (!def || !BUYABLE.includes(def.id)) return `Couldn’t buy ${s.item ?? 'that'}.`
      const qty = Math.round(clamp(s.qty ?? 1, 1, 20))
      const n = Math.min(qty, Math.floor(Math.max(0, t.budget - t.spent) / def.price))
      if (!n) return `Over budget for ${def.name}.`
      const { charged } = spend(c, r, def.price * n, seed)
      if (charged) r.today!.wins++
      if (!charged) return `${c.name} couldn’t pay for ${def.name}.`
      const items = cf(w, c).items
      if (def.kind === 'food' || def.kind === 'drink') c.morale = clamp(c.morale + Math.min(10, n * 0.8), 0, 100)
      else {
        const it = items.find((i) => i.id === def.id)
        if (it) it.qty += n
        else items.push({ id: def.id, qty: n })
      }
      return `Bought ${n} × ${def.name} for ${money(charged)}.`
    }
    case 'talk_to': {
      const investor = /invest|vc|angel/.test((s.role ?? '').toLowerCase())
      if (rr.chance(0.35 + sk('charisma') / 250 + sk('sales') / 400)) {
        const [lead] = addLeads(w, c, 1, e.name, investor ? 'investor' : 'customer', s.role ?? 'customer')
        tally(t, 'leads', 1)
        return lead ? `Met ${lead.name} (${lead.title})${investor ? ': open to hearing your pitch' : ''}. Added to leads.` : 'Had a nice chat.'
      }
      r.today!.misses++
      return `Talked to ${an(s.role ?? 'stranger')}. Nothing came of it.`
    }
    case 'sell_to': {
      const st = cf(w, c)
      if (!c.product.launched) {
        addLeads(w, c, 1, e.name, 'customer', s.role ?? 'customer')
        tally(t, 'leads', 1)
        return 'They want it when it launches: added to leads.'
      }
      const open = st.leads.find((l) => l.stage === 'lead' && l.kind === 'customer')
      const chance = 0.12 + sk('sales') / 220 + c.product.quality / 300 + (open ? 0.1 : 0)
      if (rr.chance(chance)) {
        const lead = open ?? addLeads(w, c, 1, e.name, 'customer', s.role ?? 'customer')[0]!
        tally(t, 'won', 1)
        tally(t, 'mrr', lead.value)
        r.today!.wins += 2
        return winLead(w, c, lead, e.name)
      }
      if (!open) {
        addLeads(w, c, 1, e.name, 'customer', s.role ?? 'customer')
        tally(t, 'leads', 1)
      }
      r.today!.misses++
      return `Pitched ${an(s.role ?? 'customer')}. Not yet: follow-up in leads.`
    }
    case 'recruit': {
      if (!rr.chance(0.5 + sk('charisma') / 200)) return `No luck finding ${an(s.role ?? 'hire')} today.`
      const as = asRole(s.role ?? 'engineer')
      const npc = personFromKey(`ag|${t.id}|${t.step}|${as === 'engineer' ? 'engineer' : 'employee'}`)!
      npc.hire = hireAt(npc.key, recruitLevel(c, s.role ?? '', rr), as, true)
      const cand = candidateFrom(npc, as, e.name)
      addCandidate(w, c, cand)
      tally(t, 'hires', 1)
      r.today!.wins++
      const pay = cand.hourly ? `$${cand.hourly}/hour, ${cand.hours}h a week` : `${money(cand.salary)} a year`
      return `Found ${cand.name}, ${cand.level ?? cand.title}: would join as ${as} for ${pay}. Say the word and I’ll hire them.`
    }
    case 'build':
    case 'fix': {
      const job = ccFromAgent(w, c, s.text ?? t.text, e.name, s.tool === 'fix' ? 'fix' : undefined)
      if (typeof job !== 'string') tally(t, 'builds', 1)
      return typeof job === 'string' ? job : `Handed Claude Code “${job.title}” (${job.hours}h).`
    }
    case 'post_x': {
      if (!owner) return 'Couldn’t post.'
      const res = await xPost(w, undefined, owner, s.text ?? c.oneLiner, 'company', { name: e.name, marketing: sk('marketing') })
      if (res.ok) tally(t, 'posts', 1)
      return res.ok ? `Posted on X: “${(s.text ?? c.oneLiner).slice(0, 80)}”. ${res.msg ?? ''}` : (res.msg ?? 'Couldn’t post.')
    }
    case 'campaign': {
      if (!owner) return 'Couldn’t run it.'
      const ch = CHANNELS.find((x) => x.id === s.channel) ?? CHANNELS[0]!
      const room = Math.max(0, t.budget - t.spent)
      const budget = Math.min(room, s.budget ?? ch.min)
      if (budget < ch.min) return `${ch.name} needs at least ${money(ch.min)}; the budget was ${money(room)}.`
      const res = await runCampaign(w, undefined, owner, { channel: ch.id, budget, text: s.text ?? c.oneLiner }, { name: e.name, marketing: sk('marketing') })
      if (res.ok) t.spent += budget
      return res.msg ?? 'Campaign done.'
    }
    case 'research': {
      // The real rivals in this market first: the AI startups going after the same customers.
      const real = [...w.companies.values()].filter((x) => x.id !== c.id && x.stage !== 'dead' && x.archetype === c.archetype && x.founders.some((f) => f.startsWith('npc_rv_')))
      if (/compet|rival|market/.test((s.text ?? '').toLowerCase()) && real.length)
        return real.slice(0, 2).map((x) => `${x.name} (${x.founderNames[0]}): ${x.users.toLocaleString('en-US')} users, ${money(x.mrr)} MRR, raised ${money(x.raised)}${x.product.launched ? '' : ', not launched'}.`).join(' ')
      const rival = c.competitors[0]
      if (/compet|rival/.test((s.text ?? '').toLowerCase()) && rival) return `${rival.name}: about ${Math.round(rival.share * 100)}% of the market, ${money(rival.cash)} in the bank, ${rival.blurb}.`
      if (owner) owner.xp.product += 10
      return rr.pick([`The market is about ${money(c.thesis.market)} a year; ${c.thesis.idealCustomer || 'our buyers'} care most about speed.`, `Users churn when onboarding takes more than a day. Worth fixing.`, `Three rivals raised this quarter. Pricing at ${money(c.thesis.price)}/mo is fine.`])
    }
    case 'hack': {
      const target = HACK_TARGETS.find((x) => x.id === s.target) ?? HACK_TARGETS[0]!
      if (!owner) return 'Couldn’t.'
      if (r.stats.honesty >= 7 && r.stats.loyalty < 9) return 'I’m not doing that. Ask me something legal.'
      const res = await runHack(w, undefined, owner, target, s.text ?? 'quietly, with a laptop', Math.round(sk('engineering') / 10), r.dest?.building ?? '', e.name)
      const data = res.data as { detected?: boolean } | undefined
      if (data?.detected && rr.chance(0.5)) {
        r.status = 'away'
        r.awayUntil = Date.now() + 90_000
        return `${res.msg} DPD detained ${e.name.split(' ')[0]} for questioning.`
      }
      return res.msg ?? 'Done.'
    }
    case 'report':
      return ''
  }
}

function finish(w: World, c: Company, e: Employee, r: AgentRec, now: number): void {
  const t = r.task!
  const lines = t.log.filter((l) => l && !l.startsWith('Got to '))
  say(w, c, e, 'them', lines.length ? lines.join(' ') : 'Done.')
  const rules = report(t, e)
  const owner = w.players.get(t.owner)
  const s = owner ? w.online.get(owner.id) : undefined
  if (owner && s && aiOk(s, owner))
    void askWith<{ report: string }>(`${persona(c, e, r)}\n\nYou just finished an errand: "${t.text}". What happened: ${lines.join(' ') || 'nothing much'}. The numbers (use exactly these, invent none): ${rules.replace('Report: ', '')}`, [], '(Write your Slack report: what you got done in numbers, then one specific next task you suggest.)', { name: 'report', description: 'Your report.', schema: { type: 'object', properties: { report: { type: 'string', description: 'Two or three short sentences.' } }, required: ['report'] } }, { maxTokens: 220, temperature: 0.7 })
      .then((x) => say(w, c, e, 'them', asStr(x.data?.report, 400) || rules, x.data?.report ? x.model : null))
      .catch(() => say(w, c, e, 'them', rules))
  else say(w, c, e, 'them', rules)
  today(r)
  r.today!.tasks++
  // Receipts get checked now and then.
  if (r.pocketed > 0 && rng(hashStr(`${t.id}|audit`)).chance(0.25)) {
    say(w, c, e, 'bot', `Expense check: ${e.name}'s receipts are ${money(r.pocketed)} short.`)
    r.pocketed = 0
  }
  r.task = null
  r.say = 'Done!'
  r.doing = 'Waiting for instructions'
  r.status = r.status === 'away' ? 'away' : 'idle'
  const next = r.queue.shift()
  if (next && r.status !== 'away') start(w, c, e, r, next, now)
  saveCf(w, c)
  w.saveCompany(c)
  w.sendCompany(c)
  pushAgents(w, c)
}

const busy = new WeakSet<AgentRec>()

/** Every second: steps that are due finish and the next begin. */
/** Whether any employee has a step due or is back from a break: checked before agentsTick, which costs a promise. */
export function agentsDue(st: CompanyFta, now: number): boolean {
  for (const r of Object.values(st.agents)) if (r.status === 'away' ? now >= r.awayUntil : !!r.task && now >= r.task.stepEnds) return true
  return false
}

export async function agentsTick(w: World, c: Company, now: number): Promise<void> {
  const st = cf(w, c)
  for (const key of Object.keys(st.agents)) if (!c.employees.some((e) => e.key === key)) delete st.agents[key]
  for (const e of c.employees) {
    const r = st.agents[e.key]
    if (!r || busy.has(r)) continue
    if (r.status === 'away' && now >= r.awayUntil) {
      r.status = 'idle'
      r.say = 'Back. That was a lot.'
      const next = r.queue.shift()
      if (next) start(w, c, e, r, next, now)
      else pushAgents(w, c)
      continue
    }
    const t = r.task
    if (!t || now < t.stepEnds || r.status === 'away') continue
    if (r.routing) {
      begin(w, c, e, r, now)
      continue
    }
    const s = t.steps[t.step]
    if (!s) {
      finish(w, c, e, r, now)
      continue
    }
    busy.add(r)
    try {
      const line = await apply(w, c, e, r, s)
      if (r.task !== t) continue
      if (line) t.log.push(line)
      t.step++
      if ((r.status as string) === 'away') finish(w, c, e, r, now)
      else begin(w, c, e, r, Date.now())
    } finally {
      busy.delete(r)
    }
  }
}

export const agentItems = (w: World, c: Company) => cf(w, c).items
export const pocketedBy = (w: World, c: Company, key: string) => cf(w, c).agents[key]?.pocketedTotal ?? 0
export const slackList = (w: World, c: Company) => c.employees.map((e) => ({ key: e.key, name: e.name, title: e.title, last: slackThread(w, c, e.key).slice(-1)[0] ?? null }))

// ---------------------------------------------------------------- results, morale and 1:1s

type Tally = { leads: number; won: number; mrr: number; hires: number; posts: number; builds: number }

function tally(t: NonNullable<AgentRec['task']>, k: keyof Tally, n: number): void {
  const x = ((t as { tally?: Tally }).tally ??= { leads: 0, won: 0, mrr: 0, hires: 0, posts: 0, builds: 0 })
  x[k] += n
}

/** The errand in numbers, and what they'd do next. */
export function report(t: NonNullable<AgentRec['task']>, e: Employee): string {
  const x = (t as { tally?: Tally }).tally ?? { leads: 0, won: 0, mrr: 0, hires: 0, posts: 0, builds: 0 }
  const parts = [x.won ? `${x.won} customer${x.won > 1 ? 's' : ''} signed (+${money(x.mrr)}/mo)` : '', x.leads ? `${x.leads} new lead${x.leads > 1 ? 's' : ''}` : '', x.hires ? `${x.hires} candidate${x.hires > 1 ? 's' : ''} found` : '', x.builds ? `${x.builds} change${x.builds > 1 ? 's' : ''} queued in Claude Code` : '', x.posts ? `${x.posts} post${x.posts > 1 ? 's' : ''} on X` : '', t.spent ? `${money(t.spent)} spent` : '']
  const done = parts.filter(Boolean).join(', ') || 'nothing to show yet'
  const next = x.leads && !x.won ? 'Want me to follow up with the leads tomorrow?' : x.hires ? 'Say “hire” and I’ll bring them in.' : x.won ? 'I could ask them for intros to two more like them.' : x.builds ? 'I can tell the leads once it ships.' : 'I could try another neighbourhood or a different pitch.'
  return `Report: ${done}. ${next}`.replace(`${e.name}: `, '')
}

function today(r: AgentRec): void {
  const day = worldTime(Date.now()).day
  if (!r.today || r.today.day !== day) r.today = { day, tasks: 0, wins: 0, misses: 0 }
}

const WEEK = 7

export const oneOnOneDue = (e: Employee, r: AgentRec): boolean => {
  const day = worldTime(Date.now()).day
  return day - (r.lastOneOnOne ?? e.hired) >= WEEK
}

/**
 * Once a game day: each employee's morale moves toward what their job is like: pay against what
 * people at their level ask, the day's wins and misses, an office (and how nice it is), overwork,
 * and a good 1:1. The biggest reason is kept for the page.
 */
export function moraleDay(w: World, c: Company): string[] {
  const out: string[] = []
  for (const e of c.employees) {
    const r = recOf(w, c, e)
    today(r)
    const ask = personFromKey(e.key)?.hire?.salary ?? e.salary
    const factors: [string, number][] = [
      [e.salary < ask * 0.9 ? 'underpaid' : e.salary > ask * 1.1 ? 'well paid' : 'fairly paid', clamp(((e.salary - ask) / Math.max(1, ask)) * 60, -15, 10)],
      [r.today!.wins > r.today!.misses ? 'on a roll' : r.today!.misses > r.today!.wins ? 'striking out' : 'steady', clamp(r.today!.wins * 3 - r.today!.misses * 2, -8, 10)],
      [c.office ? 'likes the office' : 'no office', (c.office ? 4 : -4) + w.comfortOf(c) / 8],
      ['overworked', -Math.max(0, r.today!.tasks - 4) * 4],
      ['a good 1:1', r.lastOneOnOne !== undefined && worldTime(Date.now()).day - r.lastOneOnOne <= 2 ? 5 : 0],
      ['no 1:1 in weeks', oneOnOneDue(e, r) && worldTime(Date.now()).day - (r.lastOneOnOne ?? e.hired) > 14 ? -5 : 0],
    ]
    const target = 62 + factors.reduce((s2, [, v]) => s2 + v, 0)
    const before = e.morale
    e.morale = Math.round(clamp(e.morale + (target - e.morale) * 0.3, 0, 100))
    r.moraleWhy = [...factors].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0]![0]
    r.today = { day: worldTime(Date.now()).day, tasks: 0, wins: 0, misses: 0 }
    if (before >= 35 && e.morale < 35) {
      say(w, c, e, 'bot', `${e.name}’s morale is low (${e.morale}): ${r.moraleWhy}. A 1:1 or a raise would help.`)
      out.push(e.key)
    }
    if (oneOnOneDue(e, r) && !r.oneOnOne) say(w, c, e, 'bot', `Your weekly 1:1 with ${e.name.split(' ')[0]} is due. Start it from their chat.`)
  }
  saveCf(w, c)
  w.saveCompany(c)
  w.sendCompany(c)
  pushAgents(w, c)
  return out
}

interface OneOnOne {
  reply: string
  moraleDelta: number
  wants: 'none' | 'raise' | 'promotion' | 'less_work' | 'more_ownership' | 'leave'
  raisePct: number
  done: boolean
}

const ONE_SCHEMA = {
  type: 'object' as const,
  properties: {
    reply: { type: 'string', description: 'What you say in the 1:1, honest and specific, one to three sentences.' },
    moraleDelta: { type: 'integer', description: '-15..15: how much this exchange changed how you feel about the job.' },
    wants: { type: 'string', enum: ['none', 'raise', 'promotion', 'less_work', 'more_ownership', 'leave'] },
    raisePct: { type: 'integer', description: 'If you want a raise: the percent.' },
    done: { type: 'boolean', description: 'True when you’ve said what you needed to (by the third exchange).' },
  },
  required: ['reply', 'moraleDelta', 'wants', 'raisePct', 'done'],
}

/** Starts the weekly 1:1: they open with what's on their mind. */
export async function oneOnOneStart(w: World, s: Session, p: Player, key: string): Promise<Result> {
  const c = w.company(p)
  const e = c?.employees.find((x) => x.key === key)
  if (!c || !e) return fail('They don’t work here.')
  const r = recOf(w, c, e)
  if (r.oneOnOne) return ok(undefined, { open: true, thread: slackThread(w, c, e.key) })
  const day = worldTime(Date.now()).day
  if ((r.lastOneOnOne ?? -99) > day - 2) return fail(`You just had a 1:1 with ${e.name.split(' ')[0]}. Weekly is plenty.`)
  r.oneOnOne = { turns: 0, delta: 0 }
  say(w, c, e, 'bot', `1:1 with ${e.name.split(' ')[0]} started. Ask how it’s going; it ends after a few exchanges.`)
  const opener = await oneOnOneLine(w, s, p, c, e, r, '(The 1:1 starts. Say what is on your mind this week.)')
  say(w, c, e, 'them', opener.reply, opener.model)
  saveCf(w, c)
  pushAgents(w, c)
  return ok(undefined, { open: true, thread: slackThread(w, c, e.key) })
}

async function oneOnOneLine(w: World, s: Session, p: Player, c: Company, e: Employee, r: AgentRec, said: string): Promise<OneOnOne & { model: string | null }> {
  const ask = personFromKey(e.key)?.hire?.salary ?? e.salary
  const facts = `Your pay: ${money(e.salary)} a year (people at your level ask about ${money(ask)}). Morale ${Math.round(e.morale)}/100, mostly because: ${r.moraleWhy || 'nothing in particular'}. Errands today: ${r.today?.tasks ?? 0}.${r.offer && r.offer.until > Date.now() ? ` ${r.offer.rival} offered you ${money(r.offer.salary)}; your founder may not know.` : ''}`
  const history = slackThread(w, c, e.key).slice(-8).map((m) => ({ role: m.from === 'you' ? ('user' as const) : ('assistant' as const), content: m.text }))
  const asked = aiOk(s, p)
    ? await askWith<OneOnOne>(`${persona(c, e, r)}\n\nThis is your weekly 1:1 with your founder, ${p.name}. Be a real employee: say what's working and what isn't, ask for what you need. If they listen and act (pay, ownership, less overtime, real praise), you feel better; if they brush you off, worse. ${facts}`, history, said, { name: 'one_on_one', description: 'Your side of the 1:1.', schema: ONE_SCHEMA }, { maxTokens: 400, temperature: 0.85 })
    : { data: null, model: null }
  const o = asked.data
  if (o && typeof o.reply === 'string') return { reply: asStr(o.reply, 400), moraleDelta: Math.round(asNum(o.moraleDelta, -15, 15, 0)), wants: ['none', 'raise', 'promotion', 'less_work', 'more_ownership', 'leave'].includes(o.wants) ? o.wants : 'none', raisePct: Math.round(asNum(o.raisePct, 0, 30, 0)), done: o.done === true, model: asked.model }
  // The rules: their main worry first; a founder who names it and offers something helps.
  const t = said.toLowerCase()
  const worry = e.salary < ask * 0.9 ? 'raise' : (r.today?.tasks ?? 0) > 4 ? 'less_work' : e.morale > 70 ? 'more_ownership' : 'none'
  const addressed = (worry === 'raise' && /raise|pay|salary|equity|bonus/.test(t)) || (worry === 'less_work' && /time off|break|less|hire|help/.test(t)) || (worry === 'more_ownership' && /own|lead|responsib|promot/.test(t))
  const opening = r.oneOnOne?.turns === 0 && said.startsWith('(')
  const lines: Record<string, string> = { raise: `Honestly? I’m paid under what people at my level get. ${money(ask)} would feel fair.`, less_work: 'I’m running every errand. I’d like fewer, done better.', more_ownership: 'Things are good. I’d like to own something end to end.', none: 'Pretty good week. Keep the tasks clear and I’m happy.' }
  return { reply: opening ? lines[worry]! : addressed ? 'That helps. Thanks for listening.' : textScore(said) > 45 ? 'Okay. I appreciate it.' : 'Sure. I guess.', moraleDelta: opening ? 0 : addressed ? 10 : textScore(said) > 45 ? 3 : -4, wants: worry as OneOnOne['wants'], raisePct: worry === 'raise' ? Math.round(((ask - e.salary) / Math.max(1, e.salary)) * 100) : 0, done: !opening && (addressed || (r.oneOnOne?.turns ?? 0) >= 2), model: null }
}

async function oneOnOneTurn(w: World, s: Session, p: Player, c: Company, e: Employee, r: AgentRec, text: string): Promise<Result> {
  const o = r.oneOnOne!
  say(w, c, e, 'you', text)
  const line = await oneOnOneLine(w, s, p, c, e, r, text)
  o.turns++
  o.delta += line.moraleDelta
  say(w, c, e, 'them', line.reply, line.model)
  if (line.done || o.turns >= 3) {
    e.morale = Math.round(clamp(e.morale + o.delta, 0, 100))
    r.stats.loyalty = clamp(r.stats.loyalty + (o.delta > 5 ? 1 : o.delta < -5 ? -1 : 0), 1, 10)
    if (o.delta > 5) e.performance = clamp(e.performance + 0.1, 0.4, 1.6)
    r.lastOneOnOne = worldTime(Date.now()).day
    r.oneOnOne = null
    const wants = line.wants === 'raise' && line.raisePct ? ` They’d like a ${line.raisePct}% raise.` : line.wants === 'leave' ? ' They’re thinking about leaving.' : line.wants === 'less_work' ? ' They want fewer errands.' : line.wants === 'more_ownership' ? ' They want to own something.' : ''
    say(w, c, e, 'bot', `1:1 done: morale ${o.delta >= 0 ? '+' : ''}${o.delta} (now ${e.morale}).${wants}`)
    w.saveCompany(c)
    w.sendCompany(c)
  }
  saveCf(w, c)
  pushAgents(w, c)
  return ok(undefined, { reply: line.reply, thread: slackThread(w, c, e.key), open: !!r.oneOnOne, model: line.model, offline: !line.model })
}
