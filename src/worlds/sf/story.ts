// The storyline: short, fast and startup-first. Pitch an idea on the flight in, win over your
// uncle, land, move in somewhere, ship v1, close a customer, hire, raise, move into an office, grow the
// team, raise again, ring the IPO bell. Each step has a title of six words or fewer, a one-line
// how-to, a target for the HUD arrow and a quick reward. Adaptive challenges run alongside it.

import type { Alert, Challenge, Company, Player, Target } from '../../shared/model'
import { an } from '../../shared/text'
import { archetypeOf, PLACE_GROUPS } from './archetypes'
import { ipoGaps, valuationOf } from './sim'

export type { Target } from '../../shared/model'

export interface Step {
  /** Six words at most. */
  title: string
  /** One line: why. */
  text: string
  /** One line: how. */
  hint: string
  /** A how-to that depends on the company (its archetype's venues). */
  howFor?(p: Player, c: Company | null): string
  done(p: Player, c: Company | null): boolean
  target?(p: Player, c: Company | null): Target | null
  reward?: { xp?: number; cash?: number }
  /** The server points the arrow at a real building of this step's venue that is open now. */
  venue?: boolean
  /** The server shows the build in progress (Claude Code's current job) on the objective. */
  build?: boolean
}

const team = (c: Company | null) => (c ? c.founders.length + c.employees.length : 0)

/** Words in an idea that say where its first customers are. */
const VENUE_WORDS: [string, RegExp][] = [
  ['city_hall', /\b(muni|sfmta|bart|city hall|permits?|government|civic|mayor|311|transit agency|public works|the city)\b/i],
  ['hospital', /\b(hospitals?|patients?|clinics?|nurses?|doctors?|ucsf)\b/i],
  ['port', /\b(port|cargo|shipping|containers?|docks?|freight)\b/i],
  ['university', /\b(students?|campus|universit(y|ies)|colleges?|schools?)\b/i],
  ['restaurant', /\b(restaurants?|chefs?|kitchens?|diners?|cafes?)\b/i],
  ['retail', /\b(shops?|stores?|retail|boutiques?)\b/i],
  ['factory', /\b(factor(y|ies)|manufactur\w*|warehouses?)\b/i],
  ['bank', /\b(banks?|lending|loans?)\b/i],
]

/** Who to talk to at each kind of place. */
const PLACE_ROLE: Record<string, string> = { city_hall: 'official', court: 'clerk', hospital: 'doctor', pharmacy: 'customer', factory: 'manager', port: 'manager', retail: 'customer', electronics: 'customer', university: 'professor', defense: 'executive', office: 'manager', coworking: 'founder', vc_firm: 'investor', accelerator: 'founder', bank: 'banker', cafe: 'customer', restaurant: 'cook', bar: 'customer', grocery: 'vendor', hacker_house: 'engineer', expo: 'executive', museum: 'customer', hotel: 'executive', gym: 'customer', law_firm: 'lawyer', station: 'official', park: 'customer' }

export interface Venue {
  /** A place group (archetypes.ts PLACE_GROUPS). */
  group: string
  role: string
  /** The model's own how-to, when the venue came from its first challenge. */
  how?: string
}

/**
 * Where this company's first customer is: the model's own first challenge for it (saved when the
 * idea was pitched), else what the idea's words point at, else the archetype's first venue.
 */
export function firstVenue(c: Company | null): Venue {
  const own = c?.ext?.firstVenue as Venue | undefined
  if (own?.group && PLACE_GROUPS[own.group]) return own
  const a = archetypeOf(c?.archetype)
  const text = c ? `${c.idea} ${c.oneLiner}` : ''
  const word = VENUE_WORDS.find(([, re]) => re.test(text))
  if (word) return { group: word[0], role: PLACE_ROLE[word[0]] ?? 'customer' }
  const g = a.venues[0] ?? 'office'
  return { group: g, role: a.roles[0] ?? PLACE_ROLE[g] ?? 'customer' }
}

export const placeLabel = (group: string) => group.replace(/_/g, ' ')

/** The place kind where this company's first customers are, for the arrow. */
export function venueKind(c: Company | null): string {
  const group = firstVenue(c).group
  return PLACE_GROUPS[group]?.[0] ?? group
}

/** The role to talk to at a place group. */
export const roleAt = (group: string) => PLACE_ROLE[group] ?? 'customer'

export const STORY: Step[] = [
  {
    title: 'Pitch your big idea',
    text: 'You’re flying into Dallas with nothing but a dream.',
    hint: 'Who it’s for and what it does.',
    done: (p) => !!p.intro.idea || !!p.companyId,
    target: () => ({ app: 'idea' }),
    reward: { xp: 30 },
  },
  {
    title: 'Win over your rich uncle',
    text: 'He has money and doubts. Optional.',
    hint: 'Pitch Uncle Ray in up to ten messages. He wires up to $500.',
    done: (p) => p.intro.phase === 'landing' || p.intro.phase === 'done',
    target: () => ({ app: 'uncle' }),
  },
  {
    title: 'Land at DAL',
    text: 'Welcome to Dallas.',
    hint: 'Tap Land.',
    done: (p) => p.intro.phase === 'done',
    target: () => ({ app: 'land' }),
    reward: { xp: 10 },
  },
  {
    title: 'Find a place to live',
    text: 'A home adds 10% to everything. Month to month.',
    hint: 'Zillow: tap Move in now. Or DM landlords and haggle for a deal.', // neg:
    done: (p) => !!p.home,
    target: () => ({ tag: 'lease_home', app: 'zillow' }),
    reward: { xp: 40 },
  },
  {
    title: 'Build v1',
    text: 'Ship something people can use.',
    hint: 'Open Claude Code and build. Skip ahead to ship faster.',
    done: (_p, c) => (c?.product.version ?? 0) >= 1,
    target: (p) => (p.home ? { map: p.home, app: 'claude' } : { kind: 'cafe', app: 'claude' }),
    build: true,
    reward: { xp: 60, cash: 250 },
  },
  {
    title: 'Land your first customer',
    text: 'Revenue beats everything.',
    hint: 'Walk up to someone who has the problem and sell.',
    howFor: (_p, c) => {
      const v = firstVenue(c)
      return v.how ?? `Find ${an(v.role)} at ${an(placeLabel(v.group))} and sell.`
    },
    done: (_p, c) => !!c && c.customers + c.paying >= 1,
    target: (_p, c) => ({ kind: venueKind(c), label: placeLabel(firstVenue(c).group) }),
    venue: true,
    reward: { xp: 80, cash: 500 },
  },
  {
    title: 'Make your first hire',
    text: 'You can’t do it all yourself.',
    hint: 'Ask anyone “want a job?”, or DM someone on LinkedIn.',
    done: (_p, c) => (c?.employees.length ?? 0) >= 1,
    target: () => ({ kind: 'coworking', app: 'linkedin' }),
    reward: { xp: 60 },
  },
  {
    title: 'Raise a pre-seed',
    text: 'Hype is easy. Proof closes.',
    hint: 'Pitch an investor with your real numbers and a demo.',
    done: (_p, c) => (c?.raised ?? 0) > 0,
    target: () => ({ kind: 'vc_firm' }),
    reward: { xp: 100 },
  },
  {
    title: 'Move into an office',
    text: 'Your team needs desks.',
    hint: 'Zillow → Offices → DM the landlord. Empty suites go cheap.', // neg:
    done: (_p, c) => !!c?.office,
    target: () => ({ tag: 'lease_office', app: 'zillow' }),
    reward: { xp: 60 },
  },
  {
    title: 'Grow to a team of 5',
    text: 'Founders plus employees.',
    hint: 'Hire on the spot: ask anyone to join.',
    done: (_p, c) => team(c) >= 5,
    target: () => ({ app: 'linkedin' }),
    reward: { xp: 120, cash: 1_000 },
  },
  {
    title: 'Raise a $1M seed',
    text: 'Partners write bigger checks.',
    hint: 'Show revenue and a team. Take a partner to dinner.',
    done: (_p, c) => (c?.raised ?? 0) >= 1_000_000,
    target: () => ({ kind: 'vc_firm' }),
    reward: { xp: 150 },
  },
  {
    title: 'Get a 14-desk office',
    text: 'Room for the next hires.',
    hint: 'Rent a medium suite, or a second one.',
    done: (_p, c) => (c?.seats ?? 0) >= 14,
    target: () => ({ tag: 'lease_office', app: 'zillow' }),
    reward: { xp: 100 },
  },
  {
    title: 'Grow to a team of 12',
    text: 'Now it’s a company.',
    hint: 'Hire engineers to build and salespeople to sell.',
    done: (_p, c) => team(c) >= 12,
    target: () => ({ app: 'linkedin' }),
    reward: { xp: 150, cash: 2_500 },
  },
  {
    title: 'Raise a Series A',
    text: '$6M raised in total.',
    hint: 'Growth funds want $50K+ MRR. Show the curve.',
    done: (_p, c) => (c?.raised ?? 0) >= 6_000_000,
    target: () => ({ kind: 'vc_firm' }),
    reward: { xp: 200 },
  },
  {
    title: 'Reach $1M ARR',
    text: '$83K a month in revenue.',
    hint: 'Campaigns, sales hires, a better product.',
    done: (_p, c) => !!c && c.mrr * 12 >= 1_000_000,
    reward: { xp: 200, cash: 5_000 },
  },
  {
    title: 'Fill a whole floor',
    text: 'Thirty people, thirty desks.',
    hint: 'Rent a full floor and hire into it.',
    done: (_p, c) => team(c) >= 30 && (c?.seats ?? 0) >= 30,
    target: () => ({ tag: 'lease_office', app: 'zillow' }),
    reward: { xp: 250 },
  },
  {
    title: 'Become a unicorn',
    text: 'A $1B valuation.',
    hint: 'Growth and hype drive valuation.',
    done: (_p, c) => !!c && valuationOf(c) >= 1_000_000_000,
    reward: { xp: 300 },
  },
  {
    title: 'Ring the IPO bell',
    text: 'Take it public.',
    hint: 'Meet the checklist, then go to the exchange in Downtown.',
    done: (_p, c) => !!c?.ipo,
    target: () => ({ kind: 'exchange' }),
    reward: { xp: 500 },
  },
  {
    title: 'Founder mode, forever',
    text: 'The city is yours.',
    hint: 'Keep growing, or start again with a new character.',
    done: () => false,
  },
]

// ---------------------------------------------------------------- the story bible in play
// The six acts and twelve chapters from STORY.md. The objectives are the playable beats; these
// give each stretch of the game its act name, chapter card, cast and side stories.

export interface StoryAct {
  number: number
  roman: string
  title: string
  subtitle: string
}

export interface StoryChapter {
  number: number
  act: number
  title: string
  summary: string
  /** Story step at which this chapter unlocks. */
  minStep: number
}

export interface StoryCast {
  name: string
  role: string
  text: string
}

export interface StorySide {
  title: string
  text: string
}

export const STORY_ACTS: StoryAct[] = [
  { number: 1, roman: 'I', title: 'The Nobody', subtitle: 'Arrive with nothing. Become a founder.' },
  { number: 2, roman: 'II', title: 'The Hustle', subtitle: 'Build a team. Learn who wants a piece.' },
  { number: 3, roman: 'III', title: 'The Inner Circle', subtitle: 'Enter the rooms where power is traded.' },
  { number: 4, roman: 'IV', title: 'Betrayal', subtitle: 'Trust breaks. Enemies surround you.' },
  { number: 5, roman: 'V', title: 'Power', subtitle: 'Decide who leads Dallas.' },
  { number: 6, roman: 'VI', title: 'The Empire', subtitle: 'Take the company public. Keep building.' },
]

export const STORY_CHAPTERS: StoryChapter[] = [
  { number: 1, act: 1, title: 'Welcome to Dallas', minStep: 0, summary: 'You step off the plane at Dallas Love Field with an idea and almost no money. Find a place to stay, earn your first dollars, meet the startup scene and land your first customer.' },
  { number: 2, act: 1, title: 'The First Dollar', minStep: 4, summary: 'You have a company, but no proof. Visit businesses across Dallas, pitch your service, find a partner, rent your first office and make the business real.' },
  { number: 3, act: 2, title: 'Everybody Wants a Piece', minStep: 9, summary: 'Hire your first team and grow the product. Costs rise, rivals appear, and a wealthy entrepreneur offers to introduce you to investors.' },
  { number: 4, act: 2, title: 'The Wrong People', minStep: 11, summary: 'A trusted person shares company secrets. An employee acts strangely. Victoria Hayes notices your company and sends an invitation.' },
  { number: 5, act: 3, title: 'The Invitation', minStep: 12, summary: 'A private dinner in Uptown opens the door to The Circle: wealthy investors, politicians and founders who trade access. Everyone wants something.' },
  { number: 6, act: 3, title: 'Money Changes Everything', minStep: 13, summary: 'A serious investment changes your company and your relationships. Take a large cheque and give up ownership, or keep growing on your own.' },
  { number: 7, act: 4, title: 'The Backstabber', minStep: 14, summary: 'Someone close works against you. Protect the company, choose who to trust and decide who stays in your life.' },
  { number: 8, act: 4, title: 'Enemies Everywhere', minStep: 15, summary: 'A rival attacks your customers and employees. Build alliances, hold your team together and show Dallas that your company is strong.' },
  { number: 9, act: 5, title: 'The Takeover', minStep: 16, summary: 'You can acquire smaller firms. Victoria asks you to help remove a powerful member of The Circle. Both sides want your loyalty.' },
  { number: 10, act: 5, title: 'The Power Broker', minStep: 16, summary: 'You are one of the most influential people in Dallas. Buy businesses, invest in founders, build a portfolio and compete for control of The Circle.' },
  { number: 11, act: 6, title: 'The Final Deal', minStep: 16, summary: 'The Circle splits into factions. Your relationships, reputation and past decisions decide which way you can push it.' },
  { number: 12, act: 6, title: 'The IPO', minStep: 17, summary: 'Your company is ready to go public. Meet the bankers, face the cameras and ring the opening bell at the exchange. The game keeps going after.' },
]

export const STORY_CAST: StoryCast[] = [
  { name: 'Victoria Hayes', role: 'The power player', text: 'A wealthy venture capitalist: charming, strategic and ruthless when she must be. She may become your mentor, investor, ally, rival or enemy.' },
  { name: 'Marcus Reed', role: 'The cofounder', text: 'A talented entrepreneur who helps build your first company. He wants recognition and control, and his loyalty is tested by success.' },
  { name: 'Sophia Bennett', role: 'The rival', text: 'A competitive founder with a strong company of her own. She can become a business rival, an ally, an enemy or something more.' },
  { name: 'Richard Cole', role: 'The billionaire', text: 'One of the most powerful members of The Circle, with reach into business, politics and real estate. He sees you as an asset or a threat.' },
  { name: 'Daniel Brooks', role: 'The loyal employee', text: 'An early believer who can become a key executive. His loyalty depends on how you treat him and the rest of the team.' },
  { name: 'Alex Morgan', role: 'The wildcard', text: 'A mysterious programmer around Deep Ellum, with links to the underground and secrets about Dallas businesses. Their offers carry risk.' },
]

export const STORY_SIDES: StorySide[] = [
  { title: 'The Love Story', text: 'Meet someone at a coffee shop in Uptown. Build a relationship and decide how much of your life the company may take.' },
  { title: 'The Fallen Founder', text: 'A former millionaire lost everything. Help them rebuild, learn what happened and maybe bring them into your company.' },
  { title: 'The Local Legend', text: 'Help a struggling Deep Ellum musician find an audience, and maybe invest in the music business.' },
  { title: 'The Real Estate Game', text: 'A property investor introduces you to Dallas real estate: buy, rent, renovate and build a portfolio.' },
  { title: 'The Political Connection', text: 'A local political figure needs the business community. Your choices can bring contracts, influence or a scandal.' },
  { title: 'The Underground Network', text: 'Discover criminals, scammers and hackers around the city. Take optional risky jobs, with arrest and reputation at stake.' },
  { title: 'The Startup Rivalry', text: 'Help a struggling founder compete with a much larger company. They may end up your closest friend or your strongest rival.' },
]

/** Which chapter a story step belongs to (0-based index into STORY_CHAPTERS). */
const CHAPTER_AT_STEP = [0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 11, 11]

/** The chapter open at a story step. The last three chapters share the endgame step and all unlock there. */
export function chapterForStep(step: number): StoryChapter {
  const i = Math.max(0, Math.min(CHAPTER_AT_STEP.length - 1, Math.floor(step)))
  return STORY_CHAPTERS[CHAPTER_AT_STEP[i] ?? 0]!
}

/** The act a chapter belongs to. */
export function actOfChapter(ch: StoryChapter): StoryAct {
  return STORY_ACTS[Math.max(0, Math.min(STORY_ACTS.length - 1, ch.act - 1))]!
}

export function currentStep(p: Player, c: Company | null): { index: number; step: Step } {
  let i = Math.min(p.story.step, STORY.length - 1)
  // Skip steps already satisfied (a cofounder who joined late, someone who rented early).
  while (i < STORY.length - 1 && STORY[i]!.done(p, c)) i++
  return { index: i, step: STORY[i]! }
}

export const stepHow = (s: Step, p: Player, c: Company | null) => s.howFor?.(p, c) ?? s.hint

export function ipoChecklist(c: Company): string[] {
  return ipoGaps(c)
}

// ---------------------------------------------------------------- challenges

/** Goals the server reads from the company's state, not from things that happened. */
export const STATE_GOALS = new Set(['ship', 'launch', 'raise', 'team', 'office', 'users', 'mrr'])

/** The value a state goal measures now. */
export function stateValue(type: string, c: Company | null): number {
  if (!c) return 0
  switch (type) {
    case 'ship':
      return c.product.version
    case 'launch':
      return c.product.launchDay !== null ? 1 : 0
    case 'raise':
      return c.raised
    case 'team':
      return c.founders.length + c.employees.length
    case 'office':
      return c.seats
    case 'users':
      return c.users + c.customers
    case 'mrr':
      return c.mrr
    default:
      return 0
  }
}

/** Absolute goals (team of 5, $5K MRR) compare to the target; relative ones (ship one more version, raise $X more) to the start. */
const ABSOLUTE = new Set(['team', 'office', 'users', 'mrr', 'launch'])

/** How far along a challenge is: [have, need]. */
export function challengeProgress(ch: Challenge, c: Company | null): { have: number; need: number; done: boolean } {
  if (!STATE_GOALS.has(ch.type)) return { have: Math.min(ch.have, ch.n), need: ch.n, done: ch.have >= ch.n }
  const now = stateValue(ch.type, c)
  if (ABSOLUTE.has(ch.type)) {
    const need = ch.type === 'launch' ? 1 : ch.n
    return { have: Math.min(now, need), need, done: now >= need }
  }
  const have = Math.max(0, now - ch.have)
  return { have: Math.min(have, ch.n), need: ch.n, done: have >= ch.n }
}

// ---------------------------------------------------------------- alerts

/**
 * What's worth a tap now, worst first, each with a one-line fix. Money never nags: there is no
 * runway warning and no bankruptcy, and a home or insurance is a bonus, not a chore.
 */
export function alertsOf(p: Player, c: Company | null): Alert[] {
  const out: Alert[] = []
  if (p.intro.phase !== 'done') return out
  if (p.hospital) out.push({ id: 'hospital', level: 'info', text: 'In hospital — skip to recover', fix: { action: 'skip' } })
  if (!p.home) out.push({ id: 'home', level: 'info', text: 'No home — move in for +10%', fix: { app: 'zillow' } })
  if (c && c.debt > 0) out.push({ id: 'debt', level: 'info', text: 'Medical debt — pay it in Mercury', fix: { app: 'mercury', action: 'pay_debt' } })
  if (p.car && !p.car.insured) out.push({ id: 'lemonade', level: 'info', text: 'Car uninsured — get Lemonade', fix: { app: 'lemonade' } })
  if (p.car && p.car.damage >= 60) out.push({ id: 'car', level: 'warn', text: 'Car badly damaged — repair it in Tesla', fix: { app: 'tesla', action: 'car_repair' } })
  const rank = { bad: 0, warn: 1, info: 2 }
  return out.sort((a, b) => rank[a.level] - rank[b.level])
}
