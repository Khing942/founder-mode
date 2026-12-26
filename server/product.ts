// Claude Code: each company's product as code. The founder types what to build or change; the
// model sizes it (engineer-hours, complexity) and writes the changelog; the team builds it at its
// engineering rate (Claude Code doubles it, tech debt slows it), in real time while a founder is
// online or at once with a fast-forward that charges the skipped hours' costs. Shipped work moves
// the company's product: features, bugs, tech debt, quality (which drives conversions) and the
// engineering days toward each version.

import { rng } from '../src/engine/math'
import { GAME_HOUR_MS, worldTime } from '../src/shared/clock'
import type { Bug, BuildJob, ProductView } from '../src/shared/fta'
import type { Company, Player } from '../src/shared/model'
import { addProgress, skillLevel } from '../src/worlds/sf/sim'
import { asList, asNum, ask, asStr, clip } from './fta-ai'
import { aiOk, cf, clamp, type CompanyFta, fail, ok, pushCompany, type Result, saveCf, str, uid } from './fta-core'
import { MAX_SKIP_HOURS, skipHours } from './fta-skip'
import { FF_SPENT, ffLeft, useFf } from './kit'
import { quoteLine, quoteSkip } from './life'
import type { Session, World } from './world'

const MAX_QUEUE = 3
/** Claude Code writes most of the code: the team's engineering hours count double. */
const CLAUDE_BOOST = 2
/** Engineer-hours per engineering day of the sim's version progress (Claude Code makes them count more). */
const HOURS_PER_DAY = 4

export function teamRate(w: World, c: Company): number {
  let rate = 0
  for (const f of c.founders) {
    const p = w.players.get(f)
    if (p) rate += 0.25 + skillLevel(p, 'engineering') * 0.12 * (p.laptop || 1)
  }
  for (const e of c.employees) rate += ((e.skills.engineering ?? 0) / 100) * 1.2 * e.performance * (e.morale / 80)
  const debt = cf(w, c).product.debt
  return Math.max(0.5, Math.round(((rate * CLAUDE_BOOST) / (1 + debt / 120)) * 100) / 100)
}

export function productView(w: World, c: Company): ProductView {
  const st = cf(w, c).product
  const rate = teamRate(w, c)
  // The current job's hours left, and everything queued behind it, in game hours at the team's rate.
  const left = st.job ? Math.max(0, st.job.hours - st.job.done) : 0
  const queued = st.queue.reduce((s, j) => s + j.hours, 0)
  return { release: st.release, quality: Math.round(c.product.quality), debt: Math.round(st.debt), features: st.features, bugs: st.bugs, job: st.job, queue: st.queue, changelog: st.changelog.slice(-12), rate, eta: Math.round((left / rate) * 10) / 10, etaQueue: Math.round(((left + queued) / rate) * 10) / 10 }
}

const pushProduct = (w: World, c: Company) => pushCompany(w, c, { k: 'product', product: productView(w, c) })

interface Estimate {
  reply: string
  title: string
  kind: BuildJob['kind']
  hours: number
  complexity: number
  changelog: string[]
  features: { name: string; desc: string }[]
  fixes: string[]
}

const ESTIMATE_SCHEMA = {
  type: 'object' as const,
  properties: {
    reply: { type: 'string', description: 'Claude Code’s terse reply in the terminal: what it will change and how, one or two sentences, under 50 words.' },
    title: { type: 'string', description: 'The change in at most 7 words.' },
    kind: { type: 'string', enum: ['feature', 'fix', 'refactor', 'polish'] },
    hours: { type: 'integer', description: 'Engineer-hours for a strong engineer using Claude Code, 1..80. Small tweaks 1-4, features 4-24, big systems 24-80.' },
    complexity: { type: 'integer', description: '1..5' },
    changelog: { type: 'array', items: { type: 'string' }, description: '2-4 short changelog lines.' },
    features: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, desc: { type: 'string' } }, required: ['name', 'desc'] }, description: 'User-facing features this adds or changes (0-2).' },
    fixes: { type: 'array', items: { type: 'string' }, description: 'Ids of the open bugs this fixes.' },
  },
  required: ['reply', 'title', 'kind', 'hours', 'complexity', 'changelog', 'features', 'fixes'],
}

/** The rules' estimate when there's no model: keywords for the kind, length for the size. */
export function ruleEstimate(text: string, st: CompanyFta['product']): Estimate {
  const t = text.toLowerCase()
  const kind: BuildJob['kind'] = /\b(fix|bug|crash|broken|error)/.test(t) ? 'fix' : /refactor|clean ?up|tech debt|rewrite|migrat/.test(t) ? 'refactor' : /polish|design|ui\b|ux\b|faster|speed|onboarding copy/.test(t) ? 'polish' : 'feature'
  const words = t.split(/\s+/).filter(Boolean).length
  const complexity = clamp(1 + (words > 12 ? 1 : 0) + (/\b(ai|ml|realtime|real-time|payments?|integration|sync|offline|mobile app|marketplace)\b/.test(t) ? 2 : 0), 1, 5)
  const hours = Math.round(clamp((kind === 'feature' ? 4 : 2) + words / 3, 2, 40) * (0.6 + complexity * 0.3))
  const title = text.replace(/[.!?].*$/, '').split(/\s+/).slice(0, 7).join(' ') || 'Small change'
  const fixes = kind === 'fix' ? [...st.bugs].sort((a, b) => b.severity - a.severity).slice(0, 2).map((b) => b.id) : []
  return {
    reply: `On it: ${title.toLowerCase()}.`,
    title: title.charAt(0).toUpperCase() + title.slice(1),
    kind,
    hours,
    complexity,
    changelog: [kind === 'fix' ? `Fixed: ${title}` : kind === 'refactor' ? `Refactored: ${title}` : kind === 'polish' ? `Polished: ${title}` : `New: ${title}`],
    features: kind === 'feature' ? [{ name: title, desc: clip(text, 160) }] : [],
    fixes,
  }
}

function jobFrom(text: string, e: Estimate, by: string, debt: number): BuildJob {
  return {
    id: uid(),
    prompt: text.slice(0, 400),
    kind: e.kind,
    title: clip(e.title, 60),
    hours: Math.round(e.hours * (1 + debt / 150) * 10) / 10,
    done: 0,
    complexity: e.complexity,
    changelog: e.changelog.slice(0, 4),
    features: e.features.slice(0, 2),
    fixes: e.fixes,
    by,
    started: Date.now(),
  }
}

/** Starts the job or queues it behind the current one. */
export function enqueue(w: World, c: Company, job: BuildJob): string | null {
  const st = cf(w, c).product
  if (!st.job) {
    st.job = job
    st.at = Date.now()
  } else if (st.queue.length >= MAX_QUEUE) return 'The build queue is full. Ship what’s in it first.'
  else st.queue.push(job)
  saveCf(w, c)
  pushProduct(w, c)
  return null
}

/** The founder asks Claude Code for a change. */
export async function ccPrompt(w: World, s: Session, p: Player, raw: string): Promise<Result> {
  const c = w.company(p)
  if (!c) return fail('Start a company first: Claude Code needs a repo.')
  if (c.stage === 'dead') return fail(`${c.name} has shut down.`)
  const text = str(raw, 600)
  if (text.length < 6) return fail('Tell Claude Code what to build.')
  const st = cf(w, c).product
  if (st.job && st.queue.length >= MAX_QUEUE) return fail('The build queue is full. Ship what’s in it first.')
  const bugs = st.bugs.map((b) => `${b.id}: ${b.title} (severity ${b.severity})`).join('; ') || 'none'
  const out = aiOk(s, p)
    ? await ask<Estimate>(
        `You are Claude Code, the coding agent in this company's terminal. Size the requested change honestly for this product and write its changelog. Product: ${c.name}, "${c.oneLiner}". Release ${st.release}, quality ${Math.round(c.product.quality)}/100, tech debt ${Math.round(st.debt)}/100. Features: ${st.features.map((f) => f.name).join(', ') || 'none yet'}. Open bugs: ${bugs}.`,
        [],
        text,
        { name: 'plan_change', description: 'Your estimate and changelog.', schema: ESTIMATE_SCHEMA },
        { maxTokens: 500, temperature: 0.6 },
      )
    : null
  const rules = ruleEstimate(text, st)
  const e: Estimate = out
    ? {
        reply: asStr(out.reply, 600) || rules.reply,
        title: asStr(out.title, 60) || rules.title,
        kind: ['feature', 'fix', 'refactor', 'polish'].includes(out.kind) ? out.kind : rules.kind,
        hours: Math.round(asNum(out.hours, 1, 80, rules.hours)),
        complexity: Math.round(asNum(out.complexity, 1, 5, rules.complexity)),
        changelog: asList(out.changelog, 4, 160).length ? asList(out.changelog, 4, 160) : rules.changelog,
        features: (Array.isArray(out.features) ? out.features : []).map((f) => ({ name: asStr(f?.name, 50), desc: asStr(f?.desc, 160) })).filter((f) => f.name).slice(0, 2),
        fixes: asList(out.fixes, 5, 20).filter((id) => st.bugs.some((b) => b.id === id)),
      }
    : rules
  const job = jobFrom(text, e, p.name, st.debt)
  const err = enqueue(w, c, job)
  if (err) return fail(err)
  const rate = teamRate(w, c)
  return ok(e.reply, { job, product: productView(w, c), etaHours: Math.round(((job.hours - job.done) / rate) * 10) / 10 })
}

/** An employee hands Claude Code a change (rule-based sizing: their plan already used the model). */
export function ccFromAgent(w: World, c: Company, text: string, by: string, kind?: BuildJob['kind']): BuildJob | string {
  const st = cf(w, c).product
  const e = ruleEstimate(kind === 'fix' && !/fix|bug/i.test(text) ? `fix ${text}` : text, st)
  const job = jobFrom(text, e, by, st.debt)
  return enqueue(w, c, job) ?? job
}

const BUGS = ['Login loops on mobile Safari', 'Timezones are off by one day', 'Dashboard crawls past 1,000 rows', 'Emails go out twice', 'Dark mode text is unreadable', 'Signup fails with a + in the email', 'CSV export drops the last row', 'Search ignores accents', 'Notifications arrive an hour late', 'Billing page 500s on retry']

function bumpRelease(v: string, kind: BuildJob['kind']): string {
  const [maj, min, pat] = v.split('.').map((n) => Number(n) || 0) as [number, number, number]
  return kind === 'feature' ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`
}

/** Ships the current job: features, fixes, bugs, debt, quality, version progress. */
function ship(w: World, c: Company, rushed: boolean): string {
  const st = cf(w, c).product
  const job = st.job!
  const r = rng(`${job.id}|ship`)
  const day = worldTime(Date.now()).day
  const engLevel = Math.max(1, ...c.founders.map((f) => w.players.get(f)).filter((p): p is Player => !!p).map((p) => skillLevel(p, 'engineering')), ...c.employees.map((e) => (e.skills.engineering ?? 0) / 10))
  let dq = 0
  if (job.kind === 'feature') dq += job.complexity * 1.2 + engLevel * 0.2 - 1
  if (job.kind === 'polish') dq += 4 + job.complexity
  if (job.kind === 'refactor') dq += 1
  const fixed = st.bugs.filter((b) => job.fixes.includes(b.id) || (job.kind === 'fix' && !job.fixes.length && b === st.bugs[0]))
  for (const b of fixed) dq += b.severity * 3
  st.bugs = st.bugs.filter((b) => !fixed.includes(b))
  st.debt = clamp(st.debt + (job.kind === 'feature' ? job.complexity * 2 + (rushed ? 3 : 0) : job.kind === 'refactor' ? -(10 + job.complexity * 4) : job.kind === 'fix' ? 1 : 0), 0, 100)
  const bugChance = clamp(0.1 + job.complexity * 0.08 + st.debt / 250 - engLevel * 0.02 + (rushed ? 0.08 : 0), 0.04, 0.7)
  let bug: Bug | null = null
  if (job.kind !== 'refactor' && r.chance(bugChance)) {
    bug = { id: `B${uid().slice(0, 4)}`, title: r.pick(BUGS), severity: r.weighted([[1, 5], [2, 3], [3, 1]]) as 1 | 2 | 3, at: Date.now() }
    st.bugs.push(bug)
    if (st.bugs.length > 12) st.bugs.shift()
    dq -= bug.severity * 3
  }
  c.product.quality = clamp(c.product.quality + dq, 5, 98)
  st.release = bumpRelease(st.release, job.kind)
  for (const f of job.features) {
    st.features = st.features.filter((x) => x.name.toLowerCase() !== f.name.toLowerCase()).concat({ ...f, v: st.release, at: Date.now() })
    if (!c.product.features.includes(f.name)) c.product.features.push(f.name)
  }
  if (st.features.length > 30) st.features.splice(0, st.features.length - 30)
  if (c.product.features.length > 30) c.product.features.splice(0, c.product.features.length - 30)
  const lines = [...job.changelog, ...fixed.map((b) => `Fixed ${b.title.toLowerCase()}`)]
  st.changelog.push({ v: st.release, at: Date.now(), lines })
  if (st.changelog.length > 40) st.changelog.shift()
  // The first feature to ship is v1, whatever the progress meter says: it goes live now.
  const add = (job.hours / HOURS_PER_DAY) * (job.kind === 'feature' ? 1 : 0.5)
  const days = c.product.version < 1 && job.kind === 'feature' ? Math.max(add, c.product.needed - c.product.progress) : add
  const shipped = addProgress(c, days, c.employees.reduce((s, e) => s + (e.skills.design ?? 0), 0) / Math.max(1, c.employees.length))
  if (shipped) c.log.push({ day, text: shipped })
  c.log.push({ day, text: `Claude Code shipped ${st.release}: ${job.title}.` })
  st.job = st.queue.shift() ?? null
  st.at = Date.now()
  saveCf(w, c)
  w.saveCompany(c)
  w.sendCompany(c)
  pushProduct(w, c)
  const tail = bug ? ` New bug: ${bug.title.toLowerCase()}.` : ''
  const msg = `Shipped ${st.release}: ${job.title}.${shipped ? ` ${shipped}` : ''}${tail}`
  for (const f of c.founders) {
    const fp = w.players.get(f)
    if (fp) w.toast(fp, msg, bug ? 'info' : 'good')
  }
  return msg
}

/** How far v1 is, for the objective: the build Claude Code is on (v1 ships with the first feature), or the work meter. */
export function buildProgress(w: World, c: Company): { have: number; need: number; label: string } {
  const job = cf(w, c).product.job
  if (job) {
    const have = Math.min(job.hours, Math.round(job.done * 10) / 10)
    // The numbers first: the objective shows one line and cuts the end.
    return { have, need: job.hours, label: `${have} of ${job.hours}h built · ${job.title}${job.kind === 'feature' ? ' · v1 ships with it' : ''}` }
  }
  const have = Math.round(c.product.progress * 10) / 10
  return { have, need: c.product.needed, label: `Nothing building yet: ask Claude Code for a feature (v1 ships with it)` }
}

/**
 * Fast-forwards the current build: never more hours than it needs (and at most one skip's worth).
 * `quote` prices it without running it.
 */
export function ccSkip(w: World, p: Player, quote = false): Result {
  const c = w.company(p)
  if (!c) return fail('No company.')
  const st = cf(w, c).product
  if (!st.job) return fail('Nothing is building.')
  const need = Math.max(1, Math.ceil((st.job.hours - st.job.done) / teamRate(w, c)))
  const day = worldTime(Date.now()).day
  const left = ffLeft(p, day)
  if (left <= 0) return fail(FF_SPENT)
  const hours = Math.min(MAX_SKIP_HOURS, need, left)
  if (quote) {
    const q = quoteSkip(w, p, hours, 'wait')
    return ok(`${quoteLine(q)}${need > hours ? ` (the build needs ${need}h)` : ''}`, { ...q, need })
  }
  const cost = skipHours(w, p, hours, 'wait', 'Building in Claude Code')
  useFf(p, day, cost.hours)
  if (cost.hours < need) st.job.done += cost.hours * teamRate(w, c)
  const finished = st.job.done >= st.job.hours || cost.hours >= need
  const msg = finished ? ship(w, c, true) : `${cost.hours}h in. Still building.`
  if (!finished) {
    saveCf(w, c)
    pushProduct(w, c)
  }
  w.savePlayer(p)
  w.sendMe(p)
  return ok(`${msg} (${cost.hours}h skipped, costs ${cost.burn ? `$${cost.burn.toLocaleString('en-US')}` : '$0'}.)`, { product: productView(w, c), ...cost })
}

export function ccCancel(w: World, p: Player, id: string): Result {
  const c = w.company(p)
  if (!c) return fail('No company.')
  const st = cf(w, c).product
  if (st.job?.id === id) st.job = st.queue.shift() ?? null
  else st.queue = st.queue.filter((j) => j.id !== id)
  saveCf(w, c)
  pushProduct(w, c)
  return ok('Cancelled.', { product: productView(w, c) })
}

/** Every second while a founder is online: the team builds. */
export function productTick(w: World, c: Company, now: number): void {
  const st = cf(w, c).product
  if (!st.job) return
  const dt = Math.min(60_000, now - st.at)
  st.at = now
  if (dt <= 0) return
  st.job.done += (teamRate(w, c) * dt) / GAME_HOUR_MS
  if (st.job.done >= st.job.hours) ship(w, c, false)
  else if (Math.floor((now - dt) / 10_000) !== Math.floor(now / 10_000)) {
    saveCf(w, c)
    pushProduct(w, c)
  }
}
