// The money game: a startup as a tycoon, and selling is the click. You sell to people in the city
// (the richer the person and the fresher the neighbourhood, the bigger and likelier the sale); your
// home and office make you more productive, so each sale is worth more; engineers and the product
// make each sale worth more again; sales and marketing hires and the website sell in the background,
// every second; investors put in cash for a stake. The rules live here so the server and the page
// show the same numbers; the server (server/tycoon.ts) is the only one that moves money.

/** Real seconds in a game day (shared/clock.ts) and in a game month: MRR is a month of today's rate. */
export const GAME_MONTH_S = 30 * 360

export interface ChannelDef {
  id: string
  name: string
  blurb: string
  /** Visitors a second per level (before multipliers), at the default $20 price point. */
  visitors: number
  /** Cost of the first level; each level after costs CHANNEL_GROWTH more. */
  cost: number
}

export type UpgradeGroup = 'team' | 'product' | 'office' | 'home' | 'gear'

export interface UpgradeDef {
  id: string
  name: string
  blurb: string
  group: UpgradeGroup
  cost: number
  /** Hires repeat (each costs HIRE_GROWTH more); everything else is bought once. */
  repeat: boolean
  /** Revenue a second one level earns by itself in the background (sales and marketing hires), before the office. */
  revenue?: number
  /** What one level adds: shares of visitors who buy and of visitors, the price customers accept, everything. */
  conversion?: number
  visitors?: number
  pricePower?: number
  all?: number
  /** Each sale in person is worth this much more (0.5 = +50%), added up. */
  sale?: number
  /** Perks: better odds pitching, bigger cheques, faster walking, more earned while away, stronger boosts. */
  pitch?: number
  cheque?: number
  speed?: number
  away?: number
  boost?: number
  /** Unlocks once you own `n` (default 1) of another upgrade. */
  needs?: { id?: string; n?: number }
  /** A home or an office: buying it moves you into a real place in this neighbourhood (`rank` 0..1: how nice, among its free units). */
  place?: { district: string; rank: number }
}

/** Groups bought one step at a time, in order: the panel only ever shows the next one. */
export const LADDERS: readonly UpgradeGroup[] = ['home', 'office', 'product', 'gear']

/**
 * How much dearer each next level is. A hire adds a share of all revenue, so hires climb faster than
 * channels: otherwise late in the game a hire pays for itself in seconds and growth runs away.
 */
export const CHANNEL_GROWTH = 1.2
export const HIRE_GROWTH = 1.6

/** Where visitors come from, cheapest first: each tier pays itself back more slowly, as in a clicker. The first SEO level is free, then they cost SEO_COST and up. */
export const SEO_COST = 150
export const CHANNELS: readonly ChannelDef[] = [
  { id: 'seo', name: 'SEO blog', blurb: 'Posts that rank on Google: a trickle', visitors: 0.5, cost: 0 },
  { id: 'x', name: 'Posts on X', blurb: 'Build in public, daily', visitors: 3, cost: 500 },
  { id: 'reddit', name: 'Reddit', blurb: 'Helpful answers in the right subreddits', visitors: 5, cost: 1_500 },
  { id: 'producthunt', name: 'Product Hunt', blurb: 'Launch day and the weekly list', visitors: 9, cost: 4_000 },
  { id: 'linkedin', name: 'LinkedIn', blurb: 'Founder posts and sponsored InMail', visitors: 25, cost: 20_000 },
  { id: 'google', name: 'Google Ads', blurb: 'Search ads on what people type', visitors: 80, cost: 120_000 },
  { id: 'tiktok', name: 'TikTok creators', blurb: 'Creators who use it on camera', visitors: 300, cost: 700_000 },
  { id: 'youtube', name: 'YouTube sponsors', blurb: 'Reads on the tech channels', visitors: 1_200, cost: 4_000_000 },
  { id: 'billboard', name: 'Billboards on I-35', blurb: 'The whole Central Texas drives past', visitors: 5_000, cost: 25_000_000 },
  { id: 'superbowl', name: 'Super Bowl ad', blurb: 'Thirty seconds, a hundred million viewers', visitors: 25_000, cost: 200_000_000 },
]

export const UPGRADES: readonly UpgradeDef[] = [
  // Engineers and designers: a better product, so every sale is worth more. Three of a rank open the next.
  { id: 'intern', name: 'Engineering intern', blurb: 'Fixes the bugs customers trip on', group: 'team', cost: 250, repeat: true, sale: 0.2, conversion: 0.015 },
  { id: 'engineer', name: 'Engineer', blurb: 'A better product: every sale is worth more', group: 'team', cost: 1_200, repeat: true, sale: 0.5, conversion: 0.04 },
  { id: 'senior_engineer', name: 'Senior engineer', blurb: 'Ships in a day what took a week', group: 'team', cost: 15_000, repeat: true, sale: 3, conversion: 0.08, needs: { id: 'engineer', n: 3 } },
  { id: 'staff_engineer', name: 'Staff engineer', blurb: 'Makes every engineer faster', group: 'team', cost: 250_000, repeat: true, sale: 25, conversion: 0.2, needs: { id: 'senior_engineer', n: 3 } },
  { id: 'principal_engineer', name: 'Principal engineer', blurb: 'Rewrote the core in a weekend', group: 'team', cost: 4_000_000, repeat: true, sale: 200, conversion: 0.5, needs: { id: 'staff_engineer', n: 3 } },
  { id: 'distinguished_engineer', name: 'Distinguished engineer', blurb: 'Invented the thing you build on', group: 'team', cost: 70_000_000, repeat: true, sale: 1_500, conversion: 1.2, needs: { id: 'principal_engineer', n: 3 } },
  { id: 'designer', name: 'Designer', blurb: 'A product people trust on sight', group: 'team', cost: 900, repeat: true, sale: 0.35, conversion: 0.03 },
  { id: 'senior_designer', name: 'Senior designer', blurb: 'Every screen feels obvious', group: 'team', cost: 12_000, repeat: true, sale: 2.5, conversion: 0.06, needs: { id: 'designer', n: 3 } },
  { id: 'design_director', name: 'Design director', blurb: 'A brand people screenshot', group: 'team', cost: 200_000, repeat: true, sale: 18, conversion: 0.15, needs: { id: 'senior_designer', n: 3 } },
  { id: 'cdo', name: 'Chief design officer', blurb: 'Ex-Apple. Says no to everything', group: 'team', cost: 3_500_000, repeat: true, sale: 150, conversion: 0.4, needs: { id: 'design_director', n: 2 } },
  // Sales and marketing: they sell for you in the background, every second.
  { id: 'sdr', name: 'Sales development rep', blurb: 'Sells for you while you walk', group: 'team', cost: 400, repeat: true, revenue: 1 },
  { id: 'sales', name: 'Sales rep', blurb: 'Closes deals while you’re out', group: 'team', cost: 1_500, repeat: true, revenue: 4 },
  { id: 'account_exec', name: 'Account executive', blurb: 'Closes the big ones', group: 'team', cost: 20_000, repeat: true, revenue: 45, needs: { id: 'sales', n: 3 } },
  { id: 'sales_director', name: 'Sales director', blurb: 'A whole team that closes', group: 'team', cost: 300_000, repeat: true, revenue: 550, needs: { id: 'account_exec', n: 3 } },
  { id: 'cro', name: 'Chief revenue officer', blurb: 'Revenue is a machine now', group: 'team', cost: 5_000_000, repeat: true, revenue: 6_500, needs: { id: 'sales_director', n: 2 } },
  { id: 'marketing_intern', name: 'Marketing intern', blurb: 'Posts every day, everywhere', group: 'team', cost: 300, repeat: true, revenue: 0.8, visitors: 0.02 },
  { id: 'marketer', name: 'Growth marketer', blurb: 'Every channel brings more', group: 'team', cost: 1_200, repeat: true, revenue: 3, visitors: 0.06 },
  { id: 'senior_marketer', name: 'Senior growth marketer', blurb: 'Knows which ads actually work', group: 'team', cost: 25_000, repeat: true, revenue: 50, visitors: 0.12, needs: { id: 'marketer', n: 3 } },
  { id: 'head_growth', name: 'Head of growth', blurb: 'Turns every user into two', group: 'team', cost: 400_000, repeat: true, revenue: 600, visitors: 0.3, needs: { id: 'senior_marketer', n: 3 } },
  { id: 'vp_marketing', name: 'VP of marketing', blurb: 'Your name on every podcast', group: 'team', cost: 6_000_000, repeat: true, revenue: 7_000, visitors: 0.7, needs: { id: 'head_growth', n: 2 } },
  { id: 'cmo', name: 'Chief marketing officer', blurb: 'The brand everyone knows', group: 'team', cost: 100_000_000, repeat: true, revenue: 100_000, visitors: 1.8, needs: { id: 'vp_marketing', n: 2 } },
  { id: 'chief_of_staff', name: 'Chief of staff', blurb: 'Runs things while you’re out', group: 'team', cost: 150_000, repeat: false, away: 0.1, pitch: 0.03 },
  { id: 'head_people', name: 'Head of people', blurb: 'A team that stays and shows up', group: 'team', cost: 500_000, repeat: false, all: 1.05, needs: { id: 'chief_of_staff' } },
  { id: 'cfo', name: 'CFO', blurb: 'A model investors believe', group: 'team', cost: 1_000_000, repeat: false, cheque: 0.15, pitch: 0.05, needs: { id: 'chief_of_staff' } },
  // The product, one step at a time: each makes every sale (and the website's) worth more.
  { id: 'onboarding', name: 'Onboarding flow', blurb: 'New customers get it in a minute', group: 'product', cost: 600, repeat: false, conversion: 0.05, pricePower: 1.25 },
  { id: 'mobile', name: 'Mobile app', blurb: 'On the App Store and Google Play', group: 'product', cost: 5_000, repeat: false, conversion: 0.05, pricePower: 1.25, needs: { id: 'onboarding' } },
  { id: 'ai', name: 'AI copilot', blurb: 'Claude inside the product', group: 'product', cost: 35_000, repeat: false, conversion: 0.06, pricePower: 1.3, needs: { id: 'mobile' } },
  { id: 'teams', name: 'Team plans', blurb: 'Whole companies sign up at once', group: 'product', cost: 200_000, repeat: false, conversion: 0.05, pricePower: 1.3, needs: { id: 'ai' } },
  { id: 'integrations', name: 'Integrations', blurb: 'Slack, Salesforce, Stripe and the rest', group: 'product', cost: 1_200_000, repeat: false, conversion: 0.05, pricePower: 1.3, needs: { id: 'teams' } },
  { id: 'enterprise', name: 'Enterprise tier', blurb: 'SSO, audit logs, six-figure deals', group: 'product', cost: 8_000_000, repeat: false, conversion: 0.05, pricePower: 1.35, needs: { id: 'integrations' } },
  { id: 'platform', name: 'API platform', blurb: 'Other startups build on you', group: 'product', cost: 50_000_000, repeat: false, conversion: 0.06, pricePower: 1.35, needs: { id: 'enterprise' } },
  { id: 'global', name: 'Global launch', blurb: 'Twelve languages, five data centers', group: 'product', cost: 300_000_000, repeat: false, conversion: 0.08, pricePower: 1.4, needs: { id: 'platform' } },
  // Where you live, one step at a time: better sleep, a clearer head, more productive. Each makes every sale worth more.
  { id: 'home_room', name: 'Room in a shared flat', blurb: 'A bed and a door in Cedar Crest', group: 'home', cost: 120, repeat: false, all: 1.5, place: { district: 'cedarcrest', rank: 0.2 } },
  { id: 'home_studio', name: 'Studio in Bishop Arts', blurb: 'Your own kitchen, taquerias downstairs', group: 'home', cost: 900, repeat: false, all: 1.4, needs: { id: 'home_room' }, place: { district: 'bishoparts', rank: 0.4 } },
  { id: 'home_1br', name: 'One-bedroom in Uptown', blurb: 'Light, and a desk by the window', group: 'home', cost: 6_000, repeat: false, all: 1.4, needs: { id: 'home_studio' }, place: { district: 'uptown', rank: 0.5 } },
  { id: 'home_loft', name: 'Loft in Deep Ellum', blurb: 'Brick walls and room to pace', group: 'home', cost: 40_000, repeat: false, all: 1.5, needs: { id: 'home_1br' }, place: { district: 'deepellum', rank: 0.7 } },
  { id: 'home_victorian', name: 'Bungalow in Preston Hollow', blurb: 'A porch, a garden and a home office', group: 'home', cost: 250_000, repeat: false, all: 1.5, needs: { id: 'home_loft' }, place: { district: 'prestonhollow', rank: 0.85 } },
  { id: 'home_mansion', name: 'Highland Park mansion', blurb: 'Park Cities views from every room', group: 'home', cost: 2_000_000, repeat: false, all: 1.6, needs: { id: 'home_victorian' }, place: { district: 'highlandpark', rank: 0.95 } },
  { id: 'home_estate', name: 'Highland Park estate', blurb: 'Gates, a garden, total quiet', group: 'home', cost: 15_000_000, repeat: false, all: 1.6, needs: { id: 'home_mansion' }, place: { district: 'highlandpark', rank: 1 } },
  { id: 'home_penthouse', name: 'Penthouse in Highland Park', blurb: 'The whole skyline at your feet', group: 'home', cost: 120_000_000, repeat: false, all: 1.8, needs: { id: 'home_estate' }, place: { district: 'highlandpark', rank: 1 } },
  // Where you work, one step at a time: each makes you and the team more productive.
  { id: 'wework', name: 'Hot desk at a coworking space', blurb: 'Wi-Fi, coffee, other founders', group: 'office', cost: 300, repeat: false, all: 1.4, place: { district: 'deepellum', rank: 0.15 } },
  { id: 'office_room', name: 'Private room at the coworking space', blurb: 'A door and a whiteboard', group: 'office', cost: 2_500, repeat: false, all: 1.4, needs: { id: 'wework' }, place: { district: 'deepellum', rank: 0.35 } },
  { id: 'loft', name: 'Startup office in Deep Ellum', blurb: 'Room for the team, your logo on the door', group: 'office', cost: 20_000, repeat: false, all: 1.5, needs: { id: 'office_room' }, place: { district: 'deepellum', rank: 0.7 } },
  { id: 'office_fidi', name: 'Office floor Downtown', blurb: 'Next door to the big customers', group: 'office', cost: 150_000, repeat: false, all: 1.5, needs: { id: 'loft' }, place: { district: 'downtown', rank: 0.6 } },
  { id: 'mission_bay', name: 'Old East Dallas campus', blurb: 'Your name on the building', group: 'office', cost: 1_200_000, repeat: false, all: 1.6, needs: { id: 'office_fidi' }, place: { district: 'eastdallas', rank: 0.9 } },
  { id: 'salesforce', name: 'Floors in a downtown tower', blurb: 'The tallest address in town', group: 'office', cost: 10_000_000, repeat: false, all: 1.6, needs: { id: 'mission_bay' }, place: { district: 'downtown', rank: 0.95 } },
  { id: 'hq', name: 'Your own tower', blurb: 'A new skyline for Dallas', group: 'office', cost: 80_000_000, repeat: false, all: 1.8, needs: { id: 'salesforce' }, place: { district: 'downtown', rank: 1 } },
  // You, one step at a time: get places faster, close more, raise more.
  { id: 'shoes', name: 'Running shoes', blurb: 'Get to the next customer faster', group: 'gear', cost: 60, repeat: false, speed: 0.1 },
  { id: 'macbook', name: 'MacBook Pro', blurb: 'Demo it on the spot', group: 'gear', cost: 1_500, repeat: false, sale: 0.5, needs: { id: 'shoes' } },
  { id: 'vest', name: 'Patagonia vest', blurb: 'The founder uniform: people trust it', group: 'gear', cost: 5_000, repeat: false, pitch: 0.05, sale: 0.3, needs: { id: 'macbook' } },
  { id: 'suit', name: 'Tailored suit', blurb: 'For the boardroom', group: 'gear', cost: 30_000, repeat: false, pitch: 0.05, cheque: 0.05, sale: 1, needs: { id: 'vest' } },
  { id: 'assistant', name: 'Executive assistant', blurb: 'Keeps money coming while you’re away', group: 'gear', cost: 200_000, repeat: false, away: 0.1, needs: { id: 'suit' } },
  { id: 'pitch_coach', name: 'Pitch coach', blurb: 'Your story in ninety seconds', group: 'gear', cost: 1_000_000, repeat: false, pitch: 0.08, sale: 5, needs: { id: 'assistant' } },
  { id: 'jet_card', name: 'Private jet card', blurb: 'Meetings anywhere, by lunch', group: 'gear', cost: 12_000_000, repeat: false, cheque: 0.15, away: 0.05, sale: 20, needs: { id: 'pitch_coach' } },
  { id: 'yacht', name: 'A yacht on Lake Lewisville', blurb: 'Where the biggest deals get done', group: 'gear', cost: 80_000_000, repeat: false, pitch: 0.05, cheque: 0.1, sale: 100, needs: { id: 'jet_card' } },
]

/** What every upgrade owned adds up to. */
export interface Effects {
  /** Revenue a second the team earns by itself, before multipliers. */
  revenue: number
  /** Multiply visitors who buy, visitors, the price customers accept, and everything. */
  conversion: number
  visitors: number
  power: number
  all: number
  /** Where you live and work, multiplied up: the home makes you more productive, the office you and the team. */
  home: number
  office: number
  /** Each sale in person is worth 1 + this. */
  sale: number
  pitch: number
  cheque: number
  speed: number
  away: number
  boost: number
}

/** Upgrade levels into effects (perks capped where more would break the game: odds, speed). */
export function effectsOf(levels: Record<string, number>): Effects {
  const e: Effects = { revenue: 0, conversion: 1, visitors: 1, power: 1, all: 1, home: 1, office: 1, sale: 0, pitch: 0, cheque: 0, speed: 0, away: 0, boost: 0 }
  for (const u of UPGRADES) {
    const n = levels[u.id] ?? 0
    if (!n) continue
    e.revenue += (u.revenue ?? 0) * n
    e.conversion += (u.conversion ?? 0) * n
    e.visitors += (u.visitors ?? 0) * n
    if (u.pricePower) e.power *= u.pricePower ** n
    if (u.all) {
      if (u.group === 'home') e.home *= u.all ** n
      else if (u.group === 'office') e.office *= u.all ** n
      else e.all *= u.all ** n
    }
    e.sale += (u.sale ?? 0) * n
    e.pitch += (u.pitch ?? 0) * n
    e.cheque += (u.cheque ?? 0) * n
    e.speed += (u.speed ?? 0) * n
    e.away += (u.away ?? 0) * n
    e.boost += (u.boost ?? 0) * n
  }
  e.pitch = Math.min(0.4, e.pitch)
  e.speed = Math.min(0.4, e.speed)
  e.away = Math.min(0.5, e.away)
  return e
}

/**
 * The team's and product's shares of more buyers and more visitors work with diminishing returns
 * (the sums to the power TEAM_RETURNS), as in a clicker: otherwise each hire multiplies everything before it and
 * late in the game every hire pays for itself in seconds.
 */
export const TEAM_RETURNS = 0.6
export const teamMults = (e: Effects) => ({ conversion: e.conversion ** TEAM_RETURNS, visitors: e.visitors ** TEAM_RETURNS })

/** How productive you are (boosts not included): your home, your office and the rest. Each sale is multiplied by it. */
export const productivityOf = (e: Effects) => e.home * e.office * e.all

/** Whether an upgrade is open to buy: what it needs is owned. */
export function unlocked(u: UpgradeDef, levels: Record<string, number>): boolean {
  return !u.needs?.id || (levels[u.needs.id] ?? 0) >= (u.needs.n ?? 1)
}

/** The next step of a ladder (home, office, product, gear): the first one not owned, or null at the top. */
export const nextStep = (group: UpgradeGroup, levels: Record<string, number>): UpgradeDef | null => UPGRADES.find((u) => u.group === group && !(levels[u.id] ?? 0)) ?? null

// ---------------------------------------------------------------- selling in person

/** One sale is worth SALE_BASE times how productive you are, the product, your team's share, and the buyer's spending power. */
export const SALE_BASE = 15
/** How much a place takes before people have all heard of you: an office's floor, or a neighbourhood's streets and parks. */
export const AREA_CAP = { inside: 5, outside: 10 }
/** Seconds for one pitch to be forgotten: a tired place is fresh again in a few minutes. */
export const AREA_FORGET_S = 30

/** A place you have sold in, and how tired of you it is (0 fresh, 1 everyone has heard). */
export interface AreaView {
  id: string
  name: string
  tired: number
}

/** "$" to "$$$$$": how much someone can spend. */
export const powerSigns = (power: number) => '$'.repeat(power < 0.7 ? 1 : power < 1.3 ? 2 : power < 2.2 ? 3 : power < 3.5 ? 4 : 5)

/** Walking up to someone to sell: who they are, what a sale would bring, and three things to say. */
export interface SellOpen {
  name: string
  title: string
  power: number
  /** What a sale to them is worth. */
  value: number
  area: AreaView
  options: string[]
}

export interface SellResult {
  sold: boolean
  amount: number
  reply: string
  area: AreaView
  hint: string | null
}


export interface RoundDef {
  name: string
  /** Revenue a second investors want to see first. */
  need: number
  /** The smallest cheque, and the share they take: they pay that share of what the company is worth (VALUE_SECONDS of revenue). */
  floor: number
  pct: number
  who: string
  /** Minutes since the last round before they'll talk: traction takes a little time to show. */
  after: number
}

/** A company is worth this many seconds of today's revenue (under three hours): investors price rounds on it, founders count it as wealth. */
export const VALUE_SECONDS = 10_000

/** Funding rounds in order; after the IPO the stock does the talking. A cheque is ten minutes or so of revenue, never a jackpot. */
export const ROUNDS: readonly RoundDef[] = [
  { name: 'Pre-seed', need: 5, floor: 5_000, pct: 5, who: 'angels from the Y Combinator network', after: 0 },
  { name: 'Seed', need: 50, floor: 30_000, pct: 8, who: 'a seed fund in Uptown', after: 4 },
  { name: 'Series A', need: 500, floor: 300_000, pct: 10, who: 'a North Texas firm', after: 8 },
  { name: 'Series B', need: 3_000, floor: 1_800_000, pct: 8, who: 'a growth fund in Legacy West', after: 12 },
  { name: 'Series C', need: 15_000, floor: 9_000_000, pct: 6, who: 'crossover funds from New York', after: 16 },
  { name: 'Series D', need: 60_000, floor: 36_000_000, pct: 5, who: 'a sovereign wealth fund', after: 20 },
  { name: 'IPO', need: 300_000, floor: 180_000_000, pct: 5, who: 'the public markets, ringing the bell', after: 30 },
]

/** What investors put in for a round at this revenue a second. */
export const roundAmount = (r: RoundDef, perSec: number) => Math.round(Math.max(r.floor, (r.pct / 100) * perSec * VALUE_SECONDS))

/** One live boost: food, a home, a good conversation. Multiplies revenue while it lasts. */
export interface BoostView {
  id: string
  label: string
  mult: number
  until: number
}

export interface ChannelView {
  id: string
  name: string
  blurb: string
  level: number
  cost: number
  /** Visitors a second this channel brings now, and one more level would add. */
  now: number
  add: number
  /** What one more level adds to revenue a second, now. */
  gain: number
}

export interface UpgradeView {
  id: string
  name: string
  blurb: string
  group: UpgradeDef['group']
  level: number
  cost: number
  /** Bought (one-time things), or not open yet: `needs` says what opens it. */
  owned: boolean
  locked: boolean
  needs: string | null
  /** What one more adds to revenue a second in the background, and to each sale in person, now. */
  gain: number
  saleGain: number
  /** What it does, in words: "+5% visitors who buy", "+8% walking speed". */
  effect: string
}

/** Everything the upgrades owned add up to, for the panel's stats and the page (walking speed). */
export interface PerksView {
  /** How productive you are from your home, office and the rest (boosts not included): each sale is multiplied by it. */
  productivity: number
  pitch: number
  cheque: number
  speed: number
  away: number
  boost: number
}

export interface SiteView {
  url: string
  title: string
  tagline: string
  /** The page's own words and colour, for the panel's small copy of it. */
  subhead: string
  features: string[]
  cta: string
  accent: string
  byModel: boolean
}

export interface PitchView {
  round: string
  need: number
  amount: number
  pct: number
  who: string
  /** 0..1 at today's traction (in person adds more). */
  chance: number
  /** Server ms when investors take the next meeting (after a pass, or a round's wait since the last). */
  cooldownUntil: number
}

export interface TycoonView {
  company: string
  cash: number
  /** Revenue a second right now, every multiplier and boost included: the website's sales plus the team's. */
  perSec: number
  siteRate: number
  teamRate: number
  visitors: number
  /** Share of visitors who buy, 0..1. */
  conversion: number
  price: number
  /** What one sale in person brings, before the buyer's spending power. */
  sale: number
  /** Sales made in person, and the places tired of you right now. */
  sold: number
  areas: AreaView[]
  mult: number
  boosts: BoostView[]
  earned: number
  sales: number
  mrr: number
  valuation: number
  /** Founders' stake, percent, and what it's worth plus the cash: the score. */
  stake: number
  netWorth: number
  site: SiteView | null
  building: boolean
  channels: ChannelView[]
  upgrades: UpgradeView[]
  perks: PerksView
  pitch: PitchView | null
  rounds: { name: string; amount: number; pct: number }[]
  /** Customers are "customers" for consumer products and "accounts" for business ones. */
  unit: string
  rank: number
  players: number
}

/** The next level's cost of something that grows `growth` a level. */
export const levelCost = (base: number, level: number, growth = CHANNEL_GROWTH) => Math.round(base * growth ** level)

/**
 * Share of visitors who buy at `price`, where `sweet` is the price they're happiest at: the
 * revenue per visitor (price x conversion) peaks there, so pricing far off either way earns less.
 */
export function conversionAt(price: number, sweet: number, base: number): number {
  const r = Math.max(0.05, price / Math.max(1, sweet))
  return Math.min(0.6, base * Math.E * Math.exp(-r))
}
