// LinkedIn and X. LinkedIn: search Dallas's people (generated per neighbourhood, the same
// people everywhere), read profiles, DM them; the model answers in character and a DM can turn
// into a meeting at a place and time, a candidate to hire, or an investor intro. X: a shared
// timeline of posts by people, companies and the press, written from what's happening in the
// world; the players' own posts climb (or don't) by content and follower count over a minute,
// and hype from them feeds the company's fundraising and sales.

import { hashStr, money, rng } from '../src/engine/math'
import { GAME_HOUR_MS, worldTime } from '../src/shared/clock'
import type { DmMsg, LiCard, LiProfile, Meeting, XAuthor, XMe, XPost } from '../src/shared/fta'
import type { Company, Player } from '../src/shared/model'
import { HIRE_LEVELS, INDUSTRIES, type NpcProfile } from '../src/worlds/sf/npcs'
import { linkedInPeople, liDistrict, personFromKey } from '../src/worlds/sf/people'
import { asNum, ask, askWith, asStr, honestChoices, NONSENSE_RULE, textScore } from './fta-ai'
import { type Args, aiOk, cf, clamp, fail, hoursMs, num, ok, pf, push, pushAll, pushCompany, type Result, saveCf, savePf, store, str, uid, whereIs } from './fta-core'
import { addCandidate, addLeads, asRole, candidateFrom, storyDiscount } from './fta-leads'
import { findPlace, placeForRole } from './fta-places'
import { asLines, fillChoices, npcCard, trueNumbers } from './prompts'
import { recordLine } from './crime'
import type { Session, World } from './world'

// ---------------------------------------------------------------- LinkedIn

const connections = (key: string) => 40 + (hashStr(`${key}|conn`) % 520)

export function liCard(n: NpcProfile): LiCard {
  const h = n.hire
  return {
    key: n.key,
    name: n.name,
    headline: n.title,
    // Someone on the market lists where they worked.
    employer: h?.open && n.employer && n.title.endsWith(`ex-${n.employer}`) ? `ex-${n.employer}` : n.employer,
    industry: INDUSTRIES[n.industry]?.label ?? n.industry,
    hood: liDistrict(n.key)?.name ?? 'Dallas',
    openToWork: !!h?.open,
    investor: !!n.investor,
    look: n.look,
    connections: connections(n.key),
    ask: h ? h.salary : null,
    ...(h?.level ? { level: HIRE_LEVELS[h.level].label } : {}),
    ...(h?.hourly ? { hourly: h.hourly, hours: h.hours } : {}),
  }
}

export function liProfile(n: NpcProfile): LiProfile {
  const skills = Object.entries(n.skills)
    .filter(([, v]) => (v ?? 0) >= 30)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(([k, v]) => [k, v ?? 0] as [string, number])
  return {
    ...liCard(n),
    age: n.age,
    about: `${n.title}. ${n.quirk.charAt(0).toUpperCase()}${n.quirk.slice(1)}. Into ${n.interests.join(', ')}.`,
    skills,
    interests: n.interests,
    check: n.investor ? n.investor.check : null,
  }
}

const C_SUITE = /\b(founder|co-?founder|ceo|cto|coo|cfo|cso|cmo|cro|cpo|cdo|cio|chief|president|managing partner|general partner|owner|publisher|superintendent)\b/i
const titled = (n: NpcProfile, re: RegExp) => !C_SUITE.test(n.title) && re.test(n.title)

/** What each role chip means: the job people actually do, by title, never a founder's spare skill. */
export const LI_ROLES: Record<string, (n: NpcProfile) => boolean> = {
  investor: (n) => !!n.investor,
  engineer: (n) => n.role === 'engineer' ? !C_SUITE.test(n.title) : n.industry !== 'real estate' && titled(n, /\b(engineer|developer|sre|programmer|machine learning|data scientist|researcher)\b|\b(cs|computer science|robotics)\b/i),
  design: (n) => titled(n, /design/i),
  sales: (n) => titled(n, /\b(sales|account exec|account executive|sdr|bdr|business development|revenue)\b/i),
  marketing: (n) => titled(n, /\b(marketing|marketer|growth|brand|content|community)\b/i),
  product: (n) => titled(n, /\bproduct (manager|designer|lead)|\bpm\b/i),
  founder: (n) => n.role === 'founder' || /\bfounder\b/i.test(n.title),
  // Hiring chips: people at those levels who are looking.
  junior: (n) => !!n.hire?.open && JUNIOR.includes(n.hire.level ?? ''),
  contractor: (n) => !!n.hire?.open && n.hire.level === 'contractor',
}

const JUNIOR = ['intern', 'new_grad', 'bootcamp', 'junior']

/** Level words in a query ("junior engineer", "intern", "senior"): a strict filter, not a keyword. */
const LEVEL_WORDS: [RegExp, string[]][] = [
  [/\b(interns?|internship)\b/, ['intern']],
  [/\b(new ?grads?|graduates?)\b/, ['new_grad']],
  [/\bbootcamp\b/, ['bootcamp']],
  [/\b(junior|jr\.?|entry[- ]level|entry)\b/, JUNIOR],
  [/\b(mid[- ]level|mid)\b/, ['mid']],
  [/\b(senior|sr\.?)\b/, ['senior']],
  [/\b(staff|principal)\b/, ['staff']],
  [/\b(contractors?|freelancers?|freelance|part[- ]time)\b/, ['contractor']],
]

const STOP = new Set(['a', 'an', 'at', 'in', 'of', 'the', 'for', 'and', 'or', 'to', 'who', 'with', 'on'])
const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}&+#.-]+/u).filter((t) => t.length > 1 && !STOP.has(t))

/** Everyone on LinkedIn with what a search reads, worked out once (a search used to rebuild it per person). */
interface LiEntry {
  n: NpcProfile
  name: string
  nameWords: string[]
  hood: string
  roleHay: string
  employer: string
  hay: string
  tokens: string[]
}
let liIndex: LiEntry[] | null = null
/** Every word anyone's card has, and whose cards have it: a query reads only the people it could match. */
let liWords: { list: string[]; who: Map<string, LiEntry[]> } | null = null
function peopleIndex(): LiEntry[] {
  if (liIndex) return liIndex
  liIndex = linkedInPeople().map((n) => {
    const hood = (liDistrict(n.key)?.name ?? '').toLowerCase()
    const level = n.hire?.level ? HIRE_LEVELS[n.hire.level].label : ''
    const hay = `${n.title} ${n.employer} ${INDUSTRIES[n.industry]?.label ?? n.industry} ${hood} ${n.role} ${level} ${n.investor ? 'investor vc angel' : ''} ${n.hire?.open ? 'open to work' : ''}`.toLowerCase()
    const name = n.name.toLowerCase()
    return { n, name, nameWords: name.split(' '), hood, roleHay: `${n.title} ${n.role}`.toLowerCase(), employer: n.employer.toLowerCase(), hay, tokens: words(hay) }
  })
  const who = new Map<string, LiEntry[]>()
  for (const e of liIndex)
    for (const t of new Set([...e.tokens, ...e.nameWords])) {
      const list = who.get(t)
      if (list) list.push(e)
      else who.set(t, [e])
    }
  liWords = { list: [...who.keys()], who }
  return liIndex
}

/** The people whose card has a word starting with one of these terms (everyone a query could score). */
function candidates(terms: string[]): LiEntry[] {
  peopleIndex()
  const out = new Set<LiEntry>()
  for (const t of terms) for (const word of liWords!.list) if (word.startsWith(t)) for (const e of liWords!.who.get(word)!) out.add(e)
  return [...out]
}

/** At boot: LinkedIn's people and their search index, so the first search after a deploy is as quick as the rest. */
export function warmLinkedIn(): void {
  peopleIndex()
}

/**
 * Search by free text and filters: role, skill, company, neighbourhood, open to work, a pay
 * ceiling. A name finds that person first, among everyone on LinkedIn and everyone you know.
 */
export function liSearch(args: Args, known: LiCard[] = []): LiCard[] {
  const q = str(args.q, 80).toLowerCase().trim()
  const role = str(args.role, 40).toLowerCase()
  const skill = str(args.skill, 30).toLowerCase()
  const company = str(args.company, 40).toLowerCase()
  const hood = str(args.hood, 40).toLowerCase()
  const open = args.open === true
  const max = num(args.max)
  let rest = q
  let levels: string[] | null = null
  for (const [re, ls] of LEVEL_WORDS)
    if (re.test(rest)) {
      levels = [...(levels ?? []), ...ls]
      rest = rest.replace(re, ' ')
    }
  const terms = words(rest)
  const need = Math.max(1, Math.ceil(terms.length * 0.6))
  const roleTest = LI_ROLES[role]
  const scoreOf = (name: string, hay: string, base: number, tokens?: string[], nameWords?: string[]): number | null => {
    if (!terms.length) return base
    const nm = name.toLowerCase()
    if (nm === q) return 1000 + base
    let hits = 0
    let score = base
    // Whole words or their starts ("engineer" finds "engineering", never "bioengineering").
    tokens ??= words(hay)
    nameWords ??= nm.split(' ')
    for (const t of terms) {
      if (nameWords.includes(t)) {
        hits++
        score += 30
      } else if (tokens.some((x) => x.startsWith(t)) || (t.includes(' ') && hay.includes(t))) {
        hits++
        score += 10
      }
    }
    return hits >= need ? score : null
  }
  // Scores and names; a card is built only for the thirty shown.
  const out: [number, string, () => LiCard][] = []
  const seen = new Set<string>()
  for (const k of known) {
    const hay = `${k.name} ${k.headline} ${k.employer} ${k.hood} ${k.player ? 'player' : ''}`.toLowerCase()
    if (role && k.name.toLowerCase() !== q && !hay.includes(role)) continue
    const sc = scoreOf(k.name, hay, 50)
    if (sc === null || (!terms.length && !role)) continue
    out.push([sc, k.name, () => ({ ...k, known: k.known ?? true })])
    seen.add(k.key)
  }
  // With words to match, only people with one of them can score; an exact name is one of them too.
  const multiWord = terms.some((t) => t.includes(' '))
  for (const e of terms.length && !multiWord ? candidates(terms) : peopleIndex()) {
    const n = e.n
    if (seen.has(n.key)) continue
    // Someone's exact name finds them whatever chips are on.
    if (e.name !== q) {
      if (roleTest ? !roleTest(n) : role && !e.roleHay.includes(role)) continue
      if (company && !e.employer.includes(company)) continue
      if (hood && !e.hood.includes(hood)) continue
      if (open && !n.hire?.open) continue
      if (max > 0 && !(n.hire && n.hire.salary <= max)) continue
      if (levels && !levels.includes(n.hire?.level ?? '')) continue
      if (skill && ((n.skills as Record<string, number | undefined>)[skill] ?? 0) < 50) continue
    }
    const sc = scoreOf(n.name, e.hay, n.seniority + (n.hire?.open ? (levels ? 6 : open ? 2 : 0) : 0), e.tokens, e.nameWords)
    if (sc === null) continue
    out.push([sc, n.name, () => liCard(n)])
  }
  out.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  return out.slice(0, 30).map(([, , card]) => card())
}

// ---------------------------------------------------------------- DMs (LinkedIn and X)

interface DmReply {
  reply: string
  interest: number
  action: 'none' | 'meet' | 'join' | 'intro' | 'ghost'
  place: string
  inHours: number
  salary: number
  /** What the player could send next. */
  choices?: string[]
}

const DM_SCHEMA = {
  type: 'object' as const,
  properties: {
    reply: { type: 'string', description: 'Your DM back, in character, 1-3 short sentences. Real people on LinkedIn are busy and a little guarded with strangers.' },
    interest: { type: 'integer', description: '0..100: how interested you are in what they want.' },
    action: { type: 'string', enum: ['none', 'meet', 'join', 'intro', 'ghost'], description: 'meet: agree to meet in person; join: agree to join their company (only if you are open to a job and convinced); intro: introduce them to an investor you know; ghost: stop answering.' },
    place: { type: 'string', description: 'meet: where in Dallas (a real cafe, a park, an office).' },
    inHours: { type: 'integer', description: 'meet: in how many hours, 1..24.' },
    salary: { type: 'number', description: 'join: yearly salary you want.' },
    choices: { type: 'array', items: { type: 'string' }, description: '3 or 4 short messages the player could send back next (first person, under 20 words each), each a different move: push for what they want, ask something, offer something, or a joke. Only the company’s true numbers.' },
  },
  required: ['reply', 'interest', 'action', 'place', 'inHours', 'salary', 'choices'],
}

/** What the player could send back, by rules: what they'd want from this person next. */
function dmChoices(n: NpcProfile, res: DmReply, c: Company | null): string[] {
  const them = n.name.split(' ')[0]
  if (res.action === 'ghost') return []
  if (res.action === 'meet') return ['See you there!', 'Perfect. I’ll bring the demo.', 'Can we make it sooner?', 'Coffee’s on me.']
  if (res.action === 'join') return ['Deal. Sending the offer now.', 'Welcome aboard!', 'Could you start this week?']
  return [
    n.investor ? `Could I show you ${c?.name ?? 'what we’re building'} over coffee?` : n.hire?.open ? `Would you join ${c?.name ?? 'us'} early?` : `Coffee this week, ${them}?`,
    c ? `${c.name} is ${c.oneLiner.charAt(0).toLowerCase()}${c.oneLiner.slice(1)}. Who should I talk to?` : 'What should a new founder in Dallas know?',
    'What are you working on these days?',
    'Ha. Fair enough.',
  ]
}

const threadKey = (p: Player, key: string) => `dm:${p.id}:${key}`

export function dmThread(w: World, p: Player, key: string): DmMsg[] {
  return store(w).get<DmMsg[]>(threadKey(p, key)) ?? []
}

function fallbackDm(n: NpcProfile, text: string, thread: DmMsg[], c: Company | null): DmReply {
  const r = rng(hashStr(`${n.key}|${thread.length}|${text}`))
  const t = text.toLowerCase()
  const quality = textScore(text)
  const wantsJob = /join|hire|hiring|role|job|position|work with us|founding/.test(t)
  const wantsMeet = /coffee|meet|chat|grab|lunch|walk/.test(t)
  const wantsMoney = /invest|raise|raising|round|check/.test(t)
  const interest = clamp(Math.round(quality * 0.6 + (n.hire?.open && wantsJob ? 25 : 0) + (n.personality.warmth - 5) * 3 + r.range(-10, 10)), 0, 100)
  if (thread.length > 10 && interest < 40) return { reply: 'I think I’m good, thanks!', interest, action: 'ghost', place: '', inHours: 0, salary: 0 }
  if (wantsJob && n.hire?.open && c && interest >= 50) return { reply: `Honestly, I’ve been looking. ${c.name} sounds fun. If the offer’s around ${money(n.hire.salary)}, I’m in.`, interest, action: 'join', place: '', inHours: 0, salary: n.hire.salary }
  if (wantsMoney && n.investor && interest >= 45) return { reply: 'Happy to hear more in person. Coffee?', interest, action: 'meet', place: 'a cafe', inHours: r.int(2, 8), salary: 0 }
  if (wantsMoney && !n.investor && interest >= 55) return { reply: 'Not my thing, but I know someone who writes checks. Intro coming.', interest, action: 'intro', place: '', inHours: 0, salary: 0 }
  if (wantsMeet && interest >= 40) return { reply: r.pick(['Sure, let’s grab a coffee.', 'Down. I can do a walk in Klyde Warren Park.', 'Coffee works. I’ll be the one in the vest.']), interest, action: 'meet', place: r.pick(['a cafe', 'Klyde Warren Park', 'a cafe']), inHours: r.int(1, 6), salary: 0 }
  return { reply: r.pick([`Thanks for reaching out! What are you working on?`, 'Hey! Good to hear from you. What’s up?', 'Appreciate the note. Busy week, but tell me more.', 'Interesting. Say more?']), interest, action: 'none', place: '', inHours: 0, salary: 0 }
}

/** A DM to someone on LinkedIn or X: they answer in character and may meet, join or intro. */
export async function dm(w: World, s: Session, p: Player, key: string, raw: string, channel: 'linkedin' | 'x', who?: NpcProfile | null): Promise<Result> {
  const n = who ?? personFromKey(key)
  if (!n) return fail('No such person.')
  const text = str(raw, 600)
  if (text.length < 2) return fail('Write something.')
  const thread = dmThread(w, p, key)
  if (thread.length && thread[thread.length - 1]!.from === 'you' && thread.filter((m) => m.from === 'you').length > 2 && Date.now() - thread[thread.length - 1]!.at < 2000) return fail('Give them a second.')
  const c = w.company(p)
  const asked = aiOk(s, p)
    ? await askWith<DmReply>(
        `You are a person in Dallas answering a ${channel === 'x' ? 'DM on X' : 'LinkedIn message'} from a stranger. Stay in character, be brief and real. Money and jobs are serious: only agree to join if you're open to a job and convinced; meeting for a coffee is easy if they're specific and polite. Equity and a strong company story (Y Combinator, money raised, real users) can make you take less cash. ${NONSENSE_RULE} (To end it, ghost them.) It is ${worldTime(Date.now()).label} (game time).\n\n${npcCard(n, undefined)}\n\nThey are ${p.name}. ${c ? `Founder of ${c.name}: "${c.oneLiner}" (${c.stage}, ${c.employees.length} employees, raised ${money(c.raised)}).` : 'No company yet.'} ${recordLine(w, p.id)}`,
        thread.slice(-10).map((m) => ({ role: m.from === 'you' ? ('user' as const) : ('assistant' as const), content: m.text })),
        text,
        { name: 'reply', description: 'Your DM reply and what you decide.', schema: DM_SCHEMA },
        { maxTokens: 350 },
      )
    : { data: null, model: null }
  const out = asked.data
  const model = out ? asked.model : null
  const rules = fallbackDm(n, text, thread, c)
  const res: DmReply = out
    ? { reply: asStr(out.reply, 400) || rules.reply, interest: Math.round(asNum(out.interest, 0, 100, rules.interest)), action: ['none', 'meet', 'join', 'intro', 'ghost'].includes(out.action) ? out.action : 'none', place: asStr(out.place, 80), inHours: Math.round(asNum(out.inHours, 1, 24, 3)), salary: asNum(out.salary, 0, 1e6, 0) }
    : rules
  const choices = res.action === 'ghost' ? [] : fillChoices(honestChoices(asLines(out?.choices, 160), trueNumbers(c)), dmChoices(n, res, c))
  const now = Date.now()
  thread.push({ from: 'you', text, at: now }, { from: 'them', text: res.reply, at: now, model })
  if (thread.length > 40) thread.splice(0, thread.length - 40)
  store(w).put(threadKey(p, key), thread)
  const st = pf(w, p)
  st.inbox = st.inbox.filter((x) => x.key !== key).concat({ key, name: n.name, channel, last: res.reply.slice(0, 80), at: now }).slice(-60)
  let meeting: Meeting | null = null
  let note: string | undefined
  if (res.action === 'meet') {
    const at = whereIs(w, p)
    const place = (res.place && findPlace(res.place, at.x, at.y)) || placeForRole(n.investor ? 'investor' : n.role, c?.thesis.industries ?? [], at.x, at.y) || findPlace('cafe', at.x, at.y)
    if (place) {
      const start = now + hoursMs(clamp(res.inHours || 2, 1, 24))
      meeting = { key, name: n.name, title: n.title, place, at: start, until: start + hoursMs(4) }
      st.meetings = st.meetings.filter((m) => m.until > now && m.key !== key).concat(meeting).slice(-8)
      push(w, p, { k: 'meeting', meeting })
      note = `Meeting: ${n.name.split(' ')[0]} at ${place.name}, ${worldTime(start).label}.`
    }
  } else if (res.action === 'join') {
    if (!c) note = 'They’d join, but you don’t have a company yet.'
    else if (!n.hire?.open) note = undefined
    else {
      const ask = n.hire.salary
      const cand = candidateFrom(n, asRole(n.hire.as), channel === 'x' ? 'X DM' : 'LinkedIn')
      // A good story (YC, money, traction) buys some salary down; hourly people keep their rate.
      if (!cand.hourly) cand.salary = Math.round(clamp(res.salary || ask, ask * (0.8 - storyDiscount(c)), ask * 1.3) / 1000) * 1000
      addCandidate(w, c, cand)
      note = `${n.name.split(' ')[0]} will join for ${cand.hourly ? `$${cand.hourly}/hour, ${cand.hours}h a week` : `${money(cand.salary)} a year`}. Hire them in Slack.`
    }
  } else if (res.action === 'intro' && c) {
    const [lead] = addLeads(w, c, 1, n.name, 'investor')
    note = lead ? `${n.name.split(' ')[0]} introduced you to ${lead.name} (${lead.title}).` : undefined
  }
  savePf(w, p)
  return ok(undefined, { reply: res.reply, interest: res.interest, action: res.action, thread, meeting, note, choices, model, offline: !model })
}

/** Someone writes to the player first (a rival founder after a move): into the thread and the inbox. */
export function dmFrom(w: World, p: Player, key: string, text: string, channel: 'linkedin' | 'x' = 'linkedin'): void {
  const n = personFromKey(key)
  if (!n) return
  const thread = dmThread(w, p, key)
  const now = Date.now()
  thread.push({ from: 'them', text: text.slice(0, 400), at: now })
  if (thread.length > 40) thread.splice(0, thread.length - 40)
  store(w).put(threadKey(p, key), thread)
  const st = pf(w, p)
  st.inbox = st.inbox.filter((x) => x.key !== key).concat({ key, name: n.name, channel, last: text.slice(0, 80), at: now }).slice(-60)
  savePf(w, p)
}

/** Someone a player is meeting is where they said they'd be, for the meeting's window. */
export function meetingWith(w: World, p: Player, key: string): Meeting | undefined {
  const now = Date.now()
  return pf(w, p).meetings.find((m) => m.key === key && m.at - GAME_HOUR_MS <= now && m.until >= now)
}

// ---------------------------------------------------------------- X

const BRANDS: Record<string, XAuthor> = {
  techcrunch: { id: 'brand:techcrunch', kind: 'npc', name: 'TechCrunch', handle: 'TechCrunch', verified: true, followers: 10_400_000 },
  sfpd: { id: 'brand:sfpd', kind: 'npc', name: 'DPD', handle: 'DPD', verified: true, followers: 312_000 },
  yc: { id: 'brand:yc', kind: 'npc', name: 'Y Combinator', handle: 'ycombinator', verified: true, followers: 1_900_000 },
  producthunt: { id: 'brand:producthunt', kind: 'npc', name: 'Product Hunt', handle: 'ProductHunt', verified: true, followers: 650_000 },
}

const NPC_ACCOUNTS = 300

export function npcAuthor(key: string): XAuthor {
  const n = personFromKey(key)!
  const r = rng(hashStr(`${key}|x`))
  const followers = Math.round((200 + n.seniority * n.seniority * 900) * r.range(0.4, 3) * (n.investor ? 4 : 1))
  return { id: key, kind: 'npc', name: n.name, handle: `${n.name.replace(/[^A-Za-z]/g, '').toLowerCase()}${r.int(1, 99)}`, verified: r.chance(0.25 + n.seniority * 0.1), followers, look: n.look }
}

function playerAuthor(w: World, p: Player): XAuthor {
  const x = pf(w, p).x
  return { id: p.id, kind: 'player', player: true, name: p.name, handle: x.handle, verified: x.followers > 5000, followers: x.followers, look: p.look }
}

function companyAuthor(w: World, c: Company): XAuthor {
  const x = cf(w, c).x
  // A real player's company (rival startups' founders are npc_ ids).
  const player = c.founders.some((f) => !f.startsWith('npc_'))
  return { id: c.id, kind: 'company', ...(player ? { player } : {}), name: c.name, handle: x.handle, verified: x.followers > 2000, followers: x.followers }
}

export function xMe(w: World, p: Player): XMe {
  const x = pf(w, p).x
  const c = w.company(p)
  return { handle: x.handle, followers: x.followers, posts: x.posts, company: c ? { handle: cf(w, c).x.handle, followers: cf(w, c).x.followers } : null }
}

interface Growth {
  target: { likes: number; reposts: number; replies: number; views: number }
  start: number
  dur: number
  owner: string
  company: string | null
  credited: { likes: number; reposts: number }
}

const growing = new WeakMap<World, Map<string, Growth>>()
const growthOf = (w: World) => {
  let g = growing.get(w)
  if (!g) growing.set(w, (g = new Map()))
  return g
}
const liked = new Set<string>()

function addPost(w: World, post: XPost): void {
  const st = store(w)
  st.posts.push(post)
  if (st.posts.length > 400) st.posts.splice(0, st.posts.length - 400)
  st.savePost(post)
  if (Math.random() < 0.05) st.prunePosts(500)
  pushAll(w, { k: 'x_post', post })
}

const findPost = (w: World, id: string) => store(w).posts.find((x) => x.id === id)

/** Engagement a post will reach, from how good it is and how many people follow its author. */
export function engagement(score: number, followers: number, seed: string): Growth['target'] & { viral: boolean } {
  const r = rng(hashStr(seed))
  const viral = score >= 75 && r.chance((score - 70) / 60)
  const views = Math.round((followers * r.range(0.4, 1.2) + 120) * (1 + score / 30) ** 2 * (viral ? 8 : 1))
  const likes = Math.round(views * r.range(0.015, 0.04) * (score / 60))
  const reposts = Math.round(likes * r.range(0.08, 0.2))
  const replies = Math.round(likes * r.range(0.03, 0.08))
  return { views, likes, reposts, replies, viral }
}

interface PostJudged {
  score: number
  replies: { who: string; text: string }[]
}

/** A player's post, as themselves or as their company (`as: 'company'`). */
export async function xPost(w: World, s: Session | undefined, p: Player, raw: string, as: 'me' | 'company', by?: { name: string; marketing: number }): Promise<Result> {
  const text = str(raw, 280)
  if (text.length < 3) return fail('Say something.')
  const c = w.company(p)
  if (as === 'company' && !c) return fail('No company account yet.')
  const now = Date.now()
  if (!by && (p.stats.lastX ?? 0) > now - 15_000) return fail('Don’t be that person who posts every minute.')
  if (!by) p.stats.lastX = now
  const author = as === 'company' ? companyAuthor(w, c!) : playerAuthor(w, p)
  const judged =
    !by && aiOk(s, p)
      ? await ask<PostJudged>(
          `You are the X timeline in Dallas reacting to a post by ${author.name} (@${author.handle}, ${author.followers} followers)${c ? `, founder of ${c.name} ("${c.oneLiner}", ${c.stage})` : ''}. Score how well it lands: funny, specific, timely and on-brand posts win; corporate fluff, cringe and spam lose.`,
          [],
          text,
          { name: 'react', description: 'How the timeline reacts.', schema: { type: 'object', properties: { score: { type: 'integer', description: '0..100' }, replies: { type: 'array', items: { type: 'object', properties: { who: { type: 'string', description: 'founder, vc, engineer, journalist, troll...' }, text: { type: 'string', description: 'A reply under 120 characters.' } }, required: ['who', 'text'] }, description: '1-3 replies.' } }, required: ['score', 'replies'] } },
          { maxTokens: 350 },
        )
      : null
  const score = judged ? Math.round(asNum(judged.score, 0, 100, 50)) : textScore(text, by ? by.marketing / 10 : 0)
  const post: XPost = { id: uid(), author, text, at: now, likes: 0, reposts: 0, replies: 0, views: 0, live: true }
  const target = engagement(score, author.followers, post.id)
  growthOf(w).set(post.id, { target, start: now, dur: 60_000, owner: p.id, company: as === 'company' ? c!.id : null, credited: { likes: 0, reposts: 0 } })
  addPost(w, post)
  const replies = judged ? (Array.isArray(judged.replies) ? judged.replies : []).slice(0, 3) : score > 60 ? [{ who: 'founder', text: 'this is the way' }] : score < 35 ? [{ who: 'troll', text: 'ratio' }] : []
  for (const [i, rp] of replies.entries()) {
    const txt = asStr(rp?.text, 160)
    if (!txt) continue
    const key = `xn|${hashStr(`${post.id}|${i}`) % NPC_ACCOUNTS}`
    addPost(w, { id: uid(), author: npcAuthor(key), text: txt, at: now + (i + 1) * 4000, likes: Math.round(target.likes * 0.05), reposts: 0, replies: 0, views: Math.round(target.views * 0.1), replyTo: post.id })
  }
  if (as === 'company') cf(w, c!).x.posts++
  else pf(w, p).x.posts++
  // Hype: founders' and companies' posts move the company.
  if (c) {
    const dh = clamp((score - 45) / 6, -5, 8) + (target.viral ? 6 : 0)
    c.hype = clamp(c.hype + dh, 0, 100)
    if (c.product.launched && (c.thesis.customer === 'consumer' || c.thesis.customer === 'developer')) c.users += Math.round(target.likes * 0.02)
    saveCf(w, c)
    w.saveCompany(c)
    w.sendCompany(c)
  }
  savePf(w, p)
  w.savePlayer(p)
  return ok(target.viral ? 'It’s taking off.' : score > 65 ? 'People like it.' : score < 35 ? 'Tumbleweeds.' : 'Posted.', { post, score, viral: target.viral })
}

/** A post by a press or institution account (TechCrunch, DPD, Y Combinator, Product Hunt), already read widely. */
export function brandPost(w: World, brand: string, text: string, score = 70): XPost | null {
  const author = BRANDS[brand]
  if (!author) return null
  const post: XPost = { id: uid(), author, text: text.slice(0, 280), at: Date.now(), likes: 0, reposts: 0, replies: 0, views: 0 }
  const t = engagement(score, author.followers / 400, post.id)
  Object.assign(post, { likes: t.likes, reposts: t.reposts, replies: t.replies, views: t.views })
  addPost(w, post)
  return post
}

/** A company's post (launches, employees on errands). */
export function companyPost(w: World, c: Company, text: string): XPost {
  const author = companyAuthor(w, c)
  const post: XPost = { id: uid(), author, text: text.slice(0, 280), at: Date.now(), likes: 0, reposts: 0, replies: 0, views: 0, live: true }
  growthOf(w).set(post.id, { target: engagement(textScore(text, c.hype / 10), author.followers, post.id), start: Date.now(), dur: 60_000, owner: c.founders[0] ?? '', company: c.id, credited: { likes: 0, reposts: 0 } })
  cf(w, c).x.posts++
  saveCf(w, c)
  addPost(w, post)
  return post
}

export function xReply(w: World, p: Player, id: string, raw: string): Result {
  const parent = findPost(w, id)
  if (!parent) return fail('That post is gone.')
  const text = str(raw, 280)
  if (text.length < 1) return fail('Say something.')
  if ((p.stats.lastX ?? 0) > Date.now() - 5000) return fail('Slow down.')
  p.stats.lastX = Date.now()
  parent.replies++
  store(w).savePost(parent)
  const post: XPost = { id: uid(), author: playerAuthor(w, p), text, at: Date.now(), likes: 0, reposts: 0, replies: 0, views: 1, replyTo: id }
  addPost(w, post)
  return ok(undefined, { post })
}

export function xLike(w: World, p: Player, id: string, repost: boolean): Result {
  const post = findPost(w, id)
  if (!post) return fail('That post is gone.')
  const k = `${p.id}|${id}|${repost ? 'r' : 'l'}`
  if (liked.has(k)) return ok()
  liked.add(k)
  if (liked.size > 50_000) liked.clear()
  if (repost) {
    post.reposts++
    post.views += Math.round(pf(w, p).x.followers * 0.3)
  } else post.likes++
  store(w).savePost(post)
  return ok(undefined, { post })
}

export function xFeed(w: World, args: Args): XPost[] {
  const before = Number(args.before) || Infinity
  const handle = str(args.handle, 40).toLowerCase()
  return store(w)
    .posts.filter((x) => !x.replyTo && x.at < before && (!handle || x.author.handle.toLowerCase() === handle))
    .slice(-40)
    .reverse()
}

export function xThread(w: World, id: string): Result {
  const post = findPost(w, id)
  if (!post) return fail('That post is gone.')
  return ok(undefined, { post, replies: store(w).posts.filter((x) => x.replyTo === id) })
}

/** The person behind an X handle, if they're someone you can DM. */
export function npcByHandle(w: World, handle: string): string | null {
  const h = handle.toLowerCase().replace(/^@/, '')
  for (const post of store(w).posts) if (post.author.kind === 'npc' && post.author.handle.toLowerCase() === h && post.author.id.startsWith('xn|')) return post.author.id
  return null
}

// ---------------------------------------------------------------- the timeline's clock

const meta = new WeakMap<World, { nextFeed: number; covered: number; tick: number }>()

/** Every second: posts climb; every couple of minutes while people play, the city posts. */
export function xTick(w: World, now: number): void {
  let m = meta.get(w)
  if (!m) meta.set(w, (m = { nextFeed: now + 20_000, covered: w.news[w.news.length - 1]?.at ?? 0, tick: 0 }))
  if (++m.tick % 3 === 0) grow(w, now)
  if (w.online.size && now >= m.nextFeed) {
    m.nextFeed = now + 150_000
    cityPosts(w, m).catch((e) => console.error('[fta x]', e))
  }
}

function grow(w: World, now: number): void {
  for (const [id, g] of growthOf(w)) {
    const post = findPost(w, id)
    if (!post) {
      growthOf(w).delete(id)
      continue
    }
    const t = Math.min(1, (now - g.start) / g.dur)
    const e = 1 - (1 - t) ** 3
    post.likes = Math.max(post.likes, Math.round(g.target.likes * e))
    post.reposts = Math.max(post.reposts, Math.round(g.target.reposts * e))
    post.views = Math.max(post.views, Math.round(g.target.views * e))
    post.replies = Math.max(post.replies, Math.round(g.target.replies * e))
    // New followers, from the likes and reposts since last time.
    const gain = Math.round((post.likes - g.credited.likes) * 0.06 + (post.reposts - g.credited.reposts) * 0.3)
    g.credited = { likes: post.likes, reposts: post.reposts }
    const c = g.company ? w.companies.get(g.company) : null
    const owner = w.players.get(g.owner)
    let followers = 0
    if (c) {
      cf(w, c).x.followers += gain
      followers = cf(w, c).x.followers
      saveCf(w, c)
    } else if (owner) {
      pf(w, owner).x.followers += gain
      followers = pf(w, owner).x.followers
      savePf(w, owner)
    }
    const stats = { k: 'x_stats' as const, id, likes: post.likes, reposts: post.reposts, replies: post.replies, views: post.views, followers }
    if (c) pushCompany(w, c, stats)
    else if (owner) push(w, owner, stats)
    if (t >= 1) {
      post.live = false
      growthOf(w).delete(id)
      store(w).savePost(post)
    }
  }
}

const GENERIC = [
  'The heat rolled in at 4pm and my productivity rolled out with it.',
  'Took a Waymo to a meeting two blocks away. No regrets.',
  'Every founder in Uptown is building an agent for something.',
  'Run club at Trinity Greenway was 300 people this morning. Dallas is so back.',
  'Hot take: your startup doesn’t need a Series A, it needs customers.',
  'Overheard at Bennett’s Coffee: "we’re pre-revenue but post-vibes."',
  'Hiring is easy. Hiring well is a full-time job.',
  'If your demo needs a disclaimer, it isn’t ready.',
  'Dallas rent going up again. My landlord wants equity now.',
  'Shipped on a Friday. Living dangerously.',
]

interface CityPost {
  who: 'founder' | 'vc' | 'engineer' | 'journalist' | 'sfpd' | 'yc' | 'producthunt'
  text: string
}

async function cityPosts(w: World, m: { covered: number }): Promise<void> {
  const fresh = w.news.filter((n) => n.at > m.covered).slice(-8)
  m.covered = w.news[w.news.length - 1]?.at ?? m.covered
  const day = worldTime(Date.now())
  const r = rng(`${day.day}|${Math.floor(Date.now() / 60_000)}`)
  const out = await ask<{ posts: CityPost[] }>(
    `Write the next few posts on X in Dallas right now (${day.label}). Mix reactions to these headlines with ordinary Dallas tech life. Each from a different kind of account. Under 200 characters each; no hashtags spam.\nHeadlines: ${fresh.map((n) => n.text).join(' | ') || 'a quiet day'}`,
    [],
    '(Write 4 to 6 posts.)',
    { name: 'timeline', description: 'New posts.', schema: { type: 'object', properties: { posts: { type: 'array', items: { type: 'object', properties: { who: { type: 'string', enum: ['founder', 'vc', 'engineer', 'journalist', 'sfpd', 'yc', 'producthunt'] }, text: { type: 'string' } }, required: ['who', 'text'] } } }, required: ['posts'] } },
    { maxTokens: 600 },
  )
  const posts: CityPost[] = out && Array.isArray(out.posts) ? out.posts.slice(0, 6) : []
  if (!posts.length) {
    for (const n of fresh.slice(-3)) posts.push({ who: n.kind === 'jail' ? 'sfpd' : n.kind === 'launch' ? 'producthunt' : 'journalist', text: n.kind === 'jail' ? `Arrest made. ${n.text}.` : n.text })
    posts.push({ who: r.pick(['founder', 'vc', 'engineer'] as const), text: r.pick(GENERIC) })
  }
  const now = Date.now()
  for (const [i, cp] of posts.entries()) {
    const text = asStr(cp?.text, 280)
    if (!text) continue
    const author = cp.who === 'journalist' ? BRANDS.techcrunch! : cp.who === 'sfpd' ? BRANDS.sfpd! : cp.who === 'yc' ? BRANDS.yc! : cp.who === 'producthunt' ? BRANDS.producthunt! : npcAuthor(`xn|${r.int(0, NPC_ACCOUNTS - 1)}`)
    const t = engagement(r.int(30, 85), author.followers, `${now}|${i}`)
    addPost(w, { id: uid(), author, text, at: now + i, likes: t.likes, reposts: t.reposts, replies: t.replies, views: t.views })
  }
}

/** Seeds an empty timeline so X never opens blank. */
export function seedTimeline(w: World): void {
  const st = store(w)
  if (st.posts.length) return
  const r = rng('x-seed')
  const now = Date.now()
  GENERIC.slice(0, 6).forEach((text, i) => {
    const author = npcAuthor(`xn|${r.int(0, NPC_ACCOUNTS - 1)}`)
    const t = engagement(r.int(35, 80), author.followers, `seed|${i}`)
    addPost(w, { id: uid(), author, text, at: now - (6 - i) * 60_000, likes: t.likes, reposts: t.reposts, replies: t.replies, views: t.views })
  })
}

