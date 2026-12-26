// Y Combinator, in the yc app: a short written application, then a ten-minute interview of four
// pointed questions from two (fictional) group partners, played by the model. The partners score
// each answer; the rules add what's true about the company and decide. Accepted companies get the
// standard deal once ever: $125K for 7% plus a $375K uncapped MFN SAFE. Rejected ones may apply
// to the next batch. Other investors are B1's: wary, and talked to in person.

import { money, rng } from '../src/engine/math'
import { EPOCH, GAME_DAY_MS, worldTime } from '../src/shared/clock'
import type { YcView } from '../src/shared/fta'
import type { Company, Player } from '../src/shared/model'
import { valuationOf } from '../src/worlds/sf/sim'
import { asNum, askWith, asStr, honestChoices, textScore } from './fta-ai'
import { type Args, aiOk, cf, clamp, type CompanyFta, fail, ok, pushCompany, type Result, saveCf, str } from './fta-core'
import { backgroundCheck } from './crime'
import { asLines, companyFacts, fillChoices, trueNumbers } from './prompts'
import type { Session, World } from './world'

export const YC_DEAL = { amount: 500_000, safe: 125_000, pct: 7, mfn: 375_000 }
const QUESTIONS = 4
const PASS = 60
const PARTNERS = ['Maya Lindqvist', 'Tomas Reyes', 'Priya Haldane', 'Owen Achebe', 'Hana Kowal', 'Jules Moreau']
const FALLBACK_QUESTIONS = [
  'What are you building, in one sentence a ten-year-old would get?',
  'Who needs this so badly they’d use a broken version today? Name one.',
  'How many users or customers do you have, and how fast is that growing week over week?',
  'Why you? What do you know that nobody else does?',
]

/** The batch applications go to now, by the game calendar: the next quarter's (W, X for spring, S, F). */
export function batchName(now = Date.now()): string {
  const d = new Date(EPOCH + Math.max(0, worldTime(now).day) * 86_400_000)
  const q = Math.floor(d.getUTCMonth() / 3) + 1
  return `${['W', 'X', 'S', 'F'][q % 4]}${String((d.getUTCFullYear() + (q === 4 ? 1 : 0)) % 100).padStart(2, '0')}`
}

const partnersOf = (batch: string) => {
  const r = rng(`yc|${batch}`)
  const a = r.int(0, PARTNERS.length - 1)
  return [PARTNERS[a]!, PARTNERS[(a + 1 + r.int(0, PARTNERS.length - 2)) % PARTNERS.length]!]
}

export function ycView(w: World, c: Company): YcView | null {
  const y = cf(w, c).yc
  if (!y) return null
  const choices = y.status !== 'interview' ? [] : y.choices?.length ? y.choices : ycChoices(c, y.transcript.at(-1)?.text ?? '')
  return { status: y.status, batch: y.batch, transcript: y.transcript, asked: y.asked, total: y.total, funded: y.funded, feedback: y.feedback, retryAt: y.retryAt, choices }
}

/**
 * Answers to the partners' question, by rules: only what's true about the company (its pitch,
 * who pays and its real numbers), so a tap never lies to Y Combinator.
 */
export function ycChoices(c: Company, question: string): string[] {
  const q = question.toLowerCase()
  const buyer = c.thesis.idealCustomer
  const traction = c.users || c.customers ? `${c.users.toLocaleString('en-US')} users, ${c.customers} paying customers and ${money(c.mrr)} MRR.` : `No users yet. ${c.product.version >= 1 ? 'v1 is live and we’re selling it now.' : 'We ship v1 this week.'}`
  const what = `${c.name} is ${c.oneLiner.charAt(0).toLowerCase()}${c.oneLiner.slice(1).replace(/[.!?]+$/, '')}.`
  const who = `${buyer.charAt(0).toUpperCase()}${buyer.slice(1)}. They pay ${money(c.thesis.price)} a month because today they do it by hand.`
  const why = 'I’ve lived this problem, and we ship faster than anyone chasing it.'
  const order = /user|customer|traction|grow|revenue|mrr/.test(q) ? [traction, who, why] : /why you|team|know/.test(q) ? [why, who, traction] : /who|need|pay/.test(q) ? [who, traction, why] : [what, who, traction]
  return [...order, 'Honestly? We’re early, but we learn faster than anyone.']
}

const pushYc = (w: World, c: Company) => {
  const v = ycView(w, c)
  if (v) pushCompany(w, c, { k: 'yc', yc: v })
}

interface Turn {
  score: number
  reaction: string
  next: string
  feedback: string
  choices?: unknown
}

const CHOICES_SCHEMA = { type: 'array', items: { type: 'string' }, description: '3 or 4 answers the founder could give to your question, first person, under 30 words each, in random order and NOT all equally strong: one specific and honest, one vague, one that dodges or overclaims. Only the true numbers you were given.' }

/** The model's answers to tap, true numbers only, topped up by the rules'. */
const answers = (c: Company, theirs: unknown, question: string) => fillChoices(honestChoices(asLines(theirs, 200), trueNumbers(c)).filter((x) => x.length >= 4), ycChoices(c, question))

function partnerBrief(w: World, c: Company, y: NonNullable<CompanyFta['yc']>): string {
  const [a, b] = partnersOf(y.batch)
  const bg = c.founders.map((f) => backgroundCheck(w, f)).filter((x) => !x.clean)
  return `You are ${a} and ${b}, group partners at Y Combinator, interviewing a startup for the ${y.batch} batch. Ten minutes, rapid fire, kind but blunt: you want to know whether real people need this, whether the founders move fast, and whether they tell the truth. Ask one pointed question at a time, specific to this company; never repeat one. Interest in a company is easy; acceptance is not.\n\nTheir application: ${y.app}\n\nWhat's actually true:\n${companyFacts(c)}${bg.length ? `\nBackground check: ${bg.map((x) => x.lines.join('; ')).join(' | ')}` : ''}`
}

/** Submits the application; the interview opens with the first question. */
export async function ycApply(w: World, s: Session, p: Player, args: Args): Promise<Result> {
  const c = w.company(p)
  if (!c) return fail('Y Combinator funds companies. Start one first.')
  const st = cf(w, c)
  const now = Date.now()
  if (st.yc?.status === 'accepted') return fail(`${c.name} is already in Y Combinator.`)
  if (st.yc?.status === 'interview') return ok(undefined, ycView(w, c))
  if (st.yc?.status === 'rejected' && st.yc.retryAt > now) return fail(`Apply to the next batch: applications reopen ${worldTime(st.yc.retryAt).label}.`)
  const app = [str(args.app, 1200), str(args.idea, 400), str(args.traction, 300), str(args.team, 300), str(args.why, 300)].filter(Boolean).join(' | ')
  if (app.length < 40) return fail('Tell them what you’re building, who it’s for, your traction and why you.')
  const batch = batchName(now)
  const y: NonNullable<CompanyFta['yc']> = { status: 'interview', batch, app, transcript: [], asked: 0, total: QUESTIONS, scores: [], funded: st.yc?.funded ?? false, feedback: '', retryAt: 0 }
  st.yc = y
  const [a] = partnersOf(batch)
  const first = aiOk(s, p) ? await askWith<{ question: string; choices?: unknown }>(partnerBrief(w, c, y), [], '(The video call connects. Ask your first question.)', { name: 'ask', description: 'Your first question.', schema: { type: 'object', properties: { question: { type: 'string' }, choices: CHOICES_SCHEMA }, required: ['question', 'choices'] } }, { maxTokens: 300 }) : { data: null, model: null }
  const q0 = asStr(first.data?.question, 300)
  y.transcript.push({ who: 'partner', name: a!, text: q0 || FALLBACK_QUESTIONS[0]!, model: q0 ? first.model : null })
  y.choices = answers(c, q0 ? first.data?.choices : null, q0 || FALLBACK_QUESTIONS[0]!)
  y.asked = 1
  saveCf(w, c)
  pushYc(w, c)
  return ok(`Interview for ${batch}. Answer fast and true.`, ycView(w, c))
}

/** One answer; the last brings the decision. */
export async function ycAnswer(w: World, s: Session, p: Player, raw: string): Promise<Result> {
  const c = w.company(p)
  if (!c) return fail('No company.')
  const st = cf(w, c)
  const y = st.yc
  if (!y || y.status !== 'interview') return fail('No interview in progress.')
  const text = str(raw, 800)
  if (text.length < 4) return fail('Answer the question.')
  y.transcript.push({ who: 'you', name: p.name, text })
  const last = y.asked >= y.total
  const [a, b] = partnersOf(y.batch)
  const heard = aiOk(s, p)
    ? await askWith<Turn>(
        `${partnerBrief(w, c, y)}\n\nThis was answer ${y.asked} of ${y.total}.${last ? ' It was the last one: give your feedback.' : ' React in a few words and ask the next pointed question.'} An answer that is gibberish, rude or dodges the question scores near 0 and you say so.`,
        y.transcript.slice(0, -1).map((l) => ({ role: l.who === 'you' ? ('user' as const) : ('assistant' as const), content: l.text })),
        text,
        { name: 'interview', description: 'Your read of the answer.', schema: { type: 'object', properties: { score: { type: 'integer', description: '0..100: how strong, specific and honest the answer was. Claims that contradict the true numbers score near 0.' }, reaction: { type: 'string', description: 'A few words of reaction.' }, next: { type: 'string', description: 'Your next question (empty if this was the last answer).' }, feedback: { type: 'string', description: 'If last: one or two sentences of honest feedback.' }, choices: { ...CHOICES_SCHEMA, description: `${CHOICES_SCHEMA.description} Answers to your NEXT question; empty if this was the last answer.` } }, required: ['score', 'reaction', 'next', 'feedback', 'choices'] } },
        { maxTokens: 450, temperature: 0.8 },
      )
    : { data: null, model: null }
  const turn = heard.data
  const model = turn ? heard.model : null
  y.scores.push(turn ? Math.round(asNum(turn.score, 0, 100, 50)) : textScore(text))
  if (!last) {
    const who = y.asked % 2 ? b! : a!
    const reaction = asStr(turn?.reaction, 120)
    const q = asStr(turn?.next, 300) || FALLBACK_QUESTIONS[y.asked % FALLBACK_QUESTIONS.length]!
    y.transcript.push({ who: 'partner', name: who, text: reaction ? `${reaction} ${q}` : q, model: turn?.next || reaction ? model : null })
    y.choices = answers(c, turn?.next ? turn.choices : null, q)
    y.asked++
    saveCf(w, c)
    pushYc(w, c)
    return ok(undefined, ycView(w, c))
  }
  const score = decide(w, c, y.scores)
  const accepted = score >= PASS
  y.choices = []
  y.feedback = asStr(turn?.feedback, 300) || (accepted ? 'You know your users and you move fast. Welcome.' : 'We couldn’t see who needs this badly yet. Come back with users.')
  let msg: string
  if (accepted) {
    y.status = 'accepted'
    msg = fund(w, c, y) ?? `Accepted into ${y.batch}.`
    y.transcript.push({ who: 'partner', name: a!, text: `We’d like to fund you. ${y.feedback}` })
  } else {
    y.status = 'rejected'
    y.retryAt = Date.now() + 2 * GAME_DAY_MS
    msg = `Not this batch. ${y.feedback}`
    y.transcript.push({ who: 'partner', name: a!, text: `Unfortunately we’re not able to fund you this batch. ${y.feedback}` })
  }
  saveCf(w, c)
  pushYc(w, c)
  w.saveCompany(c)
  w.sendCompany(c)
  return ok(msg, { ...ycView(w, c), score })
}

/** The partners' scores, plus what's true: idea quality, launch, users, revenue, records. */
export function decide(w: World, c: Company, scores: number[]): number {
  const avg = scores.length ? scores.reduce((x, y) => x + y, 0) / scores.length : 0
  const convictions = c.founders.reduce((n, f) => n + backgroundCheck(w, f).convictions, 0)
  const traction = (c.product.launched ? 5 : 0) + Math.min(10, Math.log10(c.users + c.customers * 20 + 1) * 3) + (c.mrr > 0 ? 5 : 0)
  return Math.round(avg * 0.7 + c.thesis.score * 0.2 + traction - convictions * 8 - c.fraud / 5)
}

/** The standard deal, once per company ever. Returns the message, or null if it was already paid. */
export function fund(w: World, c: Company, y: NonNullable<CompanyFta['yc']>): string | null {
  if (y.funded || c.rounds.some((r) => r.investors.includes('Y Combinator'))) {
    y.funded = true
    return null
  }
  y.funded = true
  const day = worldTime(Date.now()).day
  const post = Math.round(YC_DEAL.safe / (YC_DEAL.pct / 100) / 10_000) * 10_000
  if (!c.log.some((l) => l.text.includes('incorporated'))) c.log.push({ day, text: `${c.name} incorporated in Delaware through Y Combinator.` })
  c.cash += YC_DEAL.amount
  c.raised += YC_DEAL.amount
  pushCompany(w, c, { k: 'money', delta: YC_DEAL.amount, reason: `Y Combinator ${y.batch}`, tier: 'round' })
  c.founderPct = clamp(c.founderPct * (1 - YC_DEAL.pct / 100), 1, 100)
  c.postMoney = Math.max(c.postMoney, post)
  c.rounds.push({ day, name: `YC ${y.batch}`, amount: YC_DEAL.amount, postMoney: post, investors: ['Y Combinator'] })
  c.hype = clamp(c.hype + 15, 0, 100)
  c.reputation = clamp(c.reputation + 10, 0, 100)
  c.valuation = valuationOf(c)
  c.log.push({ day, text: `Accepted into Y Combinator ${y.batch}: ${money(YC_DEAL.safe)} for ${YC_DEAL.pct}% plus a ${money(YC_DEAL.mfn)} uncapped MFN SAFE.` })
  w.addNews(`${c.name} gets into Y Combinator ${y.batch}`, 'raise')
  return `Accepted into ${y.batch}! ${money(YC_DEAL.amount)} is in the bank.`
}
