// Who an NPC is, generated from a key and where you met them: a name, a face, a job at a
// company in some industry, net worth and income, how smart and how warm, what they're good
// at, and whether they'd buy, invest or work for you. Deterministic, so the page and the server
// agree on every number without sending them. The model later adds a voice and a backstory.
//
// The crowd leans toward the player's market: building for logistics, you meet more
// dispatchers at the port; building for lawyers, more associates in the Downtown.

import { type Look, randomLook } from '../../engine/art/people'
import { hashStr, rng, type Rng } from '../../engine/math'
import type { Skill, Skills } from '../../shared/model'
import { BIG_TECH, VC_FIRMS } from './places'
import { npcStartupName } from './units'

export interface NpcProfile {
  key: string
  name: string
  age: number
  look: Look
  role: string
  title: string
  employer: string
  industry: string
  /** 0 entry .. 4 partner, C-suite. */
  seniority: number
  netWorth: number
  income: number
  smarts: number
  personality: { warmth: number; skepticism: number; energy: number; humor: number; ego: number }
  quirk: string
  interests: string[]
  skills: Partial<Skills>
  investor: { check: [number, number]; style: string; quality: number; firm: string } | null
  buyer: { budget: number; decider: boolean; pain: string } | null
  hire: HireTerms | null
  greeting: string
}

/** Career levels people hire at, with Dallas pay (a year; hourly ones are paid by the hour). */
export const HIRE_LEVELS = {
  intern: { label: 'Intern', pay: [22, 32], hourly: true, hours: 40, skill: 32, taste: 0.35 },
  bootcamp: { label: 'Bootcamp grad', pay: [68_000, 92_000], hourly: false, hours: 40, skill: 40, taste: 0.5 },
  new_grad: { label: 'New grad', pay: [88_000, 120_000], hourly: false, hours: 40, skill: 44, taste: 0.6 },
  contractor: { label: 'Part-time contractor', pay: [45, 110], hourly: true, hours: 20, skill: 58, taste: 0.2 },
  junior: { label: 'Junior', pay: [105_000, 135_000], hourly: false, hours: 40, skill: 52, taste: 0.5 },
  mid: { label: 'Mid-level', pay: [135_000, 175_000], hourly: false, hours: 40, skill: 62, taste: 0.45 },
  senior: { label: 'Senior', pay: [175_000, 230_000], hourly: false, hours: 40, skill: 74, taste: 0.4 },
  staff: { label: 'Staff', pay: [230_000, 300_000], hourly: false, hours: 40, skill: 84, taste: 0.35 },
} as const
export type HireLevel = keyof typeof HIRE_LEVELS

/** What it takes to hire someone: open to it or not, pay (a year), the job, the level. */
export interface HireTerms {
  open: boolean
  /** A year: salary, or the hourly rate times their hours for 52 weeks. */
  salary: number
  as: string
  level?: HireLevel
  /** Hourly people: the rate and hours a week. */
  hourly?: number
  hours?: number
  /** 0..1: how much salary they'd trade for equity. */
  equityTaste?: number
}

/** Terms at a level, from a seed: the pay band, hours, and how much they care about equity. */
export function hireAt(seed: string, level: HireLevel, as: string, open: boolean, tasteBoost = 0): HireTerms {
  const r = rng(hashStr(`${seed}|level|${level}`))
  const L = HIRE_LEVELS[level]
  const equityTaste = Math.round(Math.max(0.05, Math.min(1, L.taste + tasteBoost + r.range(-0.15, 0.25))) * 100) / 100
  if (L.hourly) {
    const hourly = Math.round(r.range(L.pay[0], L.pay[1]))
    return { open, salary: hourly * L.hours * 52, as, level, hourly, hours: L.hours, equityTaste }
  }
  return { open, salary: roundTo(r.range(L.pay[0], L.pay[1]), 1000), as, level, equityTaste }
}

/** Engineers' titles by level. */
const ENG_TITLE: Record<HireLevel, string> = { intern: 'Software Engineering Intern', new_grad: 'Software Engineer (new grad)', bootcamp: 'Junior Developer', junior: 'Junior Software Engineer', mid: 'Software Engineer', senior: 'Senior Software Engineer', staff: 'Staff Engineer', contractor: 'Freelance Software Engineer' }
const STUDENTISH = /student|undergrad|phd|mba|intern/i

// fta: a made-up person is never an executive of a real, named company (that would be a real
// person): C-level, VP, president, founder or owner titles go to people at made-up companies only.
const EXEC = /\b(chief|ceo|cto|cfo|coo|cso|cmo|cro|cpo|cio|vp|vice president|president|founder|owner|general partner|managing partner|senior partner|publisher|superintendent|label head|studio head|exec|group ceo)\b/i

/** What someone on the market is hired as, by level: titles that fit the level and its pay. */
const AS_NOUN: Record<string, string> = { engineer: 'Software Engineer', designer: 'Product Designer', sales: 'Account Executive', marketing: 'Marketing Manager', ops: 'Operations Manager', product: 'Product Manager' }
function levelTitle(level: HireLevel, as: string): string {
  if (as === 'engineer' || !AS_NOUN[as]) return ENG_TITLE[level]
  const noun = AS_NOUN[as]!
  return { intern: `${noun} Intern`, new_grad: `${noun} (new grad)`, bootcamp: `Junior ${noun}`, junior: `Junior ${noun}`, mid: noun, senior: `Senior ${noun}`, staff: as === 'sales' ? `Principal ${noun}` : `Staff ${noun}`, contractor: `Freelance ${noun}` }[level]
}

/** The level someone hires at, from who they are: students intern, juniors are cheap, staff aren't. */
function levelFor(key: string, role: string, seniority: number): HireLevel {
  const r = rng(hashStr(`${key}|lvl`))
  if (role === 'student') return r.chance(0.6) ? 'intern' : 'new_grad'
  if (role === 'professor') return 'staff'
  if (role === 'founder') return r.chance(0.6) ? 'contractor' : 'senior'
  const w: Record<number, [HireLevel, number][]> = {
    0: [['intern', 1], ['new_grad', 3], ['bootcamp', 2.5], ['junior', 1.5], ['contractor', 1.5]],
    1: [['junior', 3], ['mid', 1.5], ['contractor', 1.5], ['bootcamp', 0.5]],
    2: [['mid', 3], ['senior', 1.5], ['contractor', 1]],
    3: [['senior', 3], ['staff', 1.5]],
    4: [['staff', 2], ['senior', 1]],
  }
  return r.weighted(w[Math.max(0, Math.min(4, seniority))]!)
}

export interface NpcContext {
  role: string
  district?: string
  tier?: number
  /** The district's own industries. */
  industries?: readonly string[]
  /** The player's company's target industries and how hard to lean toward them (0..1). */
  bias?: readonly string[]
  biasStrength?: number
  /** The place they're in (an office of a named company, a VC firm). */
  employer?: string
  employerIndustry?: string
}

const FIRST = ['Maya', 'Jordan', 'Priya', 'Alex', 'Sam', 'Wei', 'Diego', 'Aisha', 'Noah', 'Lena', 'Kai', 'Sofia', 'Ethan', 'Zara', 'Mateo', 'Hana', 'Omar', 'Chloe', 'Ravi', 'Ines', 'Theo', 'Amara', 'Lucas', 'Mei', 'Jonah', 'Yara', 'Felix', 'Nia', 'Arjun', 'Elena', 'Marcus', 'Leila', 'Ben', 'Sana', 'Isaac', 'Talia', 'Dev', 'Ruby', 'Hugo', 'Ana', 'Kenji', 'Fatima', 'Ezra', 'Lucia', 'Tariq', 'Nora', 'Malik', 'Ivy', 'Rohan', 'Clara', 'Jae', 'Bea', 'Andre', 'Mira', 'Owen', 'Zoe', 'Luis', 'Grace', 'Emeka', 'Freya', 'Kofi', 'Ada', 'Viktor', 'Tess', 'Ming', 'Rosa', 'Nikhil', 'June', 'Paolo', 'Esme', 'Dmitri', 'Layla', 'Sven', 'Abby', 'Chidi', 'Mina', 'Rafael', 'Quinn', 'Hiro', 'Jade']
const LAST = ['Chen', 'Patel', 'Garcia', 'Kim', 'Nguyen', 'Okafor', 'Rossi', 'Cohen', 'Silva', 'Novak', 'Haddad', 'Tanaka', 'Murphy', 'Singh', 'Lopez', 'Park', 'Mensah', 'Larsen', 'Ivanova', 'Ali', 'Fischer', 'Moreau', 'Sato', 'Reyes', 'Shah', 'Kowalski', 'Adeyemi', 'Wong', 'Bauer', 'Costa', 'Huang', 'Ortiz', 'Levi', 'Das', 'Andersen', 'Yamamoto', 'Ruiz', 'Byrne', 'Osei', 'Petrov', 'Lin', 'Kaur', 'Vargas', 'Schmidt', 'Abebe', 'Morales', 'Zhou', 'Romero', 'Iyer', 'Brennan']

/** Industries and their job ladders: entry, mid, senior, exec. */
export const INDUSTRIES: Record<string, { label: string; jobs: [string, string, string, string]; companies: string[] }> = {
  ai: { label: 'AI', jobs: ['ML Engineer', 'Research Engineer', 'Staff Researcher', 'Chief Scientist'], companies: ['OpenAI', 'Scale AI', 'Gradient Labs', 'Tensor Co'] },
  saas: { label: 'SaaS', jobs: ['SDR', 'Account Executive', 'Director of Product', 'CEO'], companies: ['Slack', 'Notion', 'Dropbox', 'Salesforce'] },
  devtools: { label: 'developer tools', jobs: ['Developer Advocate', 'Software Engineer', 'Staff Engineer', 'CTO'], companies: ['Vercel', 'Cloudflare', 'Commitly', 'Stackwise'] },
  fintech: { label: 'fintech', jobs: ['Risk Analyst', 'Product Manager', 'Head of Payments', 'CFO'], companies: ['Stripe', 'Plaid', 'Ramp', 'Robinhood'] },
  crypto: { label: 'crypto', jobs: ['Community Mod', 'Solidity Engineer', 'Head of Growth', 'Founder'], companies: ['Coinbase', 'ChainLoop', 'Wagmi Labs', 'BlockFog'] },
  enterprise: { label: 'enterprise software', jobs: ['Solutions Engineer', 'Enterprise AE', 'VP Sales', 'Chief Revenue Officer'], companies: ['Salesforce', 'Databricks', 'Orbitek', 'Workday'] },
  media: { label: 'media', jobs: ['Producer', 'Reporter', 'Editor', 'Publisher'], companies: ['TechCrunch', 'The Information', 'D Magazine', 'KERA'] },
  social: { label: 'social apps', jobs: ['Community Manager', 'Growth PM', 'Head of Trust & Safety', 'Chief Product Officer'], companies: ['X', 'Pinterest', 'Discord', 'Vibez'] },
  design: { label: 'design', jobs: ['Junior Designer', 'Product Designer', 'Design Director', 'Chief Design Officer'], companies: ['Figma', 'Studio Fog', 'Pixel & Co', 'Kern Labs'] },
  consumer: { label: 'consumer products', jobs: ['Brand Associate', 'Brand Manager', 'Head of Marketing', 'Founder'], companies: ['Allbirds', 'Patagonia', 'Glossy', 'Sip Co'] },
  health: { label: 'healthcare', jobs: ['Nurse', 'Physician', 'Clinic Director', 'Chief Medical Officer'], companies: ['One Medical', 'SMU Southwestern Health', 'CareLoop', 'Pulse Health'] },
  biotech: { label: 'biotech', jobs: ['Lab Tech', 'Scientist', 'Principal Scientist', 'CSO'], companies: ['SMU Southwestern', 'CellForge', 'Helix Dallas', 'ProteinCo'] },
  education: { label: 'education', jobs: ['Teacher', 'Curriculum Lead', 'Principal', 'Superintendent'], companies: ['DISD', 'Woodrow Wilson High', 'Khan Academy', 'Varsity Tutors'] },
  food: { label: 'food and restaurants', jobs: ['Line Cook', 'Sous Chef', 'Restaurant Owner', 'Restaurant Group CEO'], companies: ['La Casita Bakeshop', 'Fuel City Tacos', 'Sweetgreen', 'Nick & Sam’s'] },
  retail: { label: 'retail', jobs: ['Sales Associate', 'Store Manager', 'Regional Manager', 'COO'], companies: ['Nordstrom', 'Whole Foods', 'Walgreens', 'Apple Store'] },
  fashion: { label: 'fashion', jobs: ['Stylist', 'Buyer', 'Creative Director', 'Founder'], companies: ['Everlane', 'Rag & Bone', 'Gap', 'Lululemon'] },
  'real estate': { label: 'real estate', jobs: ['Leasing Agent', 'Broker', 'Managing Broker', 'Developer'], companies: ['Craigslist', 'Zillow', 'Compass', 'Old Red Properties'] },
  law: { label: 'law', jobs: ['Paralegal', 'Associate', 'Senior Counsel', 'Managing Partner'], companies: ['Wilson Sonsini', 'Cooley', 'Gunderson Dettmer', 'Fenwick & West'] },
  finance: { label: 'finance', jobs: ['Analyst', 'Associate', 'Managing Director', 'CIO'], companies: ['Goldman Sachs', 'JPMorgan', 'Wells Fargo', 'Lone Star Capital'] },
  consulting: { label: 'consulting', jobs: ['Business Analyst', 'Consultant', 'Engagement Manager', 'Senior Partner'], companies: ['McKinsey', 'Bain & Company', 'Deloitte', 'Accenture'] },
  venture: { label: 'venture capital', jobs: ['Analyst', 'Associate', 'Principal', 'General Partner'], companies: [...VC_FIRMS] },
  logistics: { label: 'logistics', jobs: ['Dispatcher', 'Ops Manager', 'Director of Logistics', 'VP Supply Chain'], companies: ['Lone Star Freight', 'I-35 Logistics', 'Trinity Cold Storage', 'Texas Freight'] },
  shipping: { label: 'shipping', jobs: ['Longshore Worker', 'Terminal Supervisor', 'Port Operations Manager', 'Shipping Line Exec'], companies: ['Oceanic Container Co', 'Main Street Shipping', 'Dallas', 'Harbor Lines'] },
  manufacturing: { label: 'manufacturing', jobs: ['Machinist', 'Shift Supervisor', 'Plant Manager', 'CEO'], companies: ['Eastside Metalworks', 'Texas Fabrication', 'Trinity Robotics', 'Lone Star Foods'] },
  construction: { label: 'construction', jobs: ['Laborer', 'Foreman', 'Project Manager', 'General Contractor'], companies: ['Dallas Builders', 'Old Red Construction', 'Lone Star Concrete', 'Oak Cliff Homes'] },
  fishing: { label: 'fishing', jobs: ['Deckhand', 'Boat Captain', 'Fleet Manager', 'Seafood Wholesaler'], companies: ['Gulf Seafood Co', 'Quality Seafood', 'Gulf Shrimp Co', 'Gulf Crab Co'] },
  tourism: { label: 'tourism', jobs: ['Tour Guide', 'Hotel Concierge', 'Tour Company Owner', 'Tourism Board Director'], companies: ['Trinity Bat Tours', 'Trinity Bridge Bat Tours', 'White Rock Lake Cruises', 'Old Red Tours'] },
  hospitality: { label: 'hospitality', jobs: ['Front Desk Agent', 'Event Manager', 'Hotel GM', 'Hotel Group VP'], companies: ['The Adolphus', 'The Statler', 'Hotel ZaZa', 'The Joule'] },
  government: { label: 'city government', jobs: ['Clerk', 'Policy Analyst', 'Department Head', 'Supervisor'], companies: ['City of Dallas', 'DART', 'Planning Dept', 'Mayor’s Office'] },
  nonprofit: { label: 'nonprofits', jobs: ['Program Coordinator', 'Development Officer', 'Program Director', 'Executive Director'], companies: ['Caritas of Dallas', 'Central Texas Food Bank', 'Code for America', 'Cedar Crest Commons'] },
  art: { label: 'the arts', jobs: ['Gallery Assistant', 'Artist', 'Curator', 'Museum Director'], companies: ['Dallas Contemporary', 'Deep Ellum Murals', 'Deep Ellum Art Co', 'Old East Dallas Gallery'] },
  music: { label: 'music', jobs: ['Sound Engineer', 'Musician', 'Booking Agent', 'Label Head'], companies: ['Trees Dallas', 'Good Records', 'Deep Ellum Studios', 'Dallas Beats'] },
  sports: { label: 'sports', jobs: ['Trainer', 'Coach', 'Team Ops Director', 'Team President'], companies: ['Dallas Wings', 'SMU Mustangs', 'Dallas Run Club', 'Equilibrium'] },
  gaming: { label: 'games', jobs: ['QA Tester', 'Game Designer', 'Creative Director', 'Studio Head'], companies: ['Discord', 'Big D Games', 'Pixel Dallas Studios', 'Riot Games'] },
  climate: { label: 'climate tech', jobs: ['Field Engineer', 'Climate Analyst', 'Head of Deployment', 'CEO'], companies: ['Solar Dallas', 'Carbon Capture Co', 'GridWise', 'Heat Pump Labs'] },
  hardware: { label: 'hardware', jobs: ['Hardware Tech', 'EE Engineer', 'Head of Hardware', 'CEO'], companies: ['Apple', 'Old East Dallas Robotics', 'Circuitry', 'Dallas Drones'] },
  robotics: { label: 'robotics', jobs: ['Robot Operator', 'Robotics Engineer', 'Head of Autonomy', 'CTO'], companies: ['Waymo', 'Trinity Robotics', 'Big D Robotics', 'Starship'] },
  mobility: { label: 'mobility', jobs: ['Fleet Tech', 'Ops Analyst', 'City GM', 'VP Mobility'], companies: ['Uber', 'Lyft', 'Waymo', 'Lime'] },
  delivery: { label: 'delivery', jobs: ['Courier', 'Ops Lead', 'Head of Logistics', 'VP Operations'], companies: ['DoorDash', 'Instacart', 'Gopuff', 'Amazon'] },
  travel: { label: 'travel', jobs: ['Travel Agent', 'Host Ops', 'Head of Partnerships', 'CEO'], companies: ['Airbnb', 'Expedia', 'White Rock Lake Cruises', 'Hopper'] },
  events: { label: 'events', jobs: ['Event Staff', 'Event Producer', 'Head of Events', 'Founder'], companies: ['Dallas Startup Week', 'Dallas Tech Week', 'State Fair of Texas', 'Deep Ellum Arts Festival'] },
  data: { label: 'data infrastructure', jobs: ['Data Analyst', 'Data Engineer', 'Head of Data', 'CDO'], companies: ['Databricks', 'Snowflake', 'Fivetran', 'dbt Labs'] },
  infra: { label: 'cloud infrastructure', jobs: ['SRE', 'Platform Engineer', 'Head of Infra', 'CTO'], companies: ['Cloudflare', 'AWS', 'Vercel', 'Lone Star Cloud'] },
  import: { label: 'import and wholesale', jobs: ['Warehouse Clerk', 'Buyer', 'Import Manager', 'Owner'], companies: ['Lone Star Imports', 'Old Red Trading Co', 'Bishop Arts Wholesale', 'Jade Supply'] },
  philanthropy: { label: 'philanthropy', jobs: ['Program Officer', 'Grants Manager', 'Foundation Director', 'Philanthropist'], companies: ['Central Texas Foundation', 'Dallas Giving Fund', 'Moonshot Philanthropy', 'Dell Foundation'] },
  surfing: { label: 'surf shops', jobs: ['Surf Instructor', 'Shop Manager', 'Board Shaper', 'Shop Owner'], companies: ['Gulf Surf Co', 'White Rock Surf', 'Fog Boards', 'Lake Surf Co'] },
  sales: { label: 'sales', jobs: ['SDR', 'Account Executive', 'Sales Director', 'CRO'], companies: ['Gong', 'Outreach', 'Salesforce', 'Clari'] },
  marketing: { label: 'marketing', jobs: ['Marketing Coordinator', 'Growth Marketer', 'Head of Brand', 'CMO'], companies: ['Hype Machine Agency', 'Viral Loop Co', 'Brand New Brand', 'Growth Hackers Inc'] },
  insurance: { label: 'insurance', jobs: ['Claims Adjuster', 'Underwriter', 'Head of Underwriting', 'CEO'], companies: ['Lemonade', 'Fog Mutual', 'Bay Assurance', 'Root'] },
}

const GENERAL = Object.keys(INDUSTRIES)
const QUIRKS = [
  'quotes Paul Graham essays from memory',
  'has run every Bay to Breakers in costume',
  'only drinks oat-milk cortados',
  'brings up their sourdough starter constantly',
  'is training for an ultramarathon in Klyde Warren Park',
  'swears by cold plunges at 6am',
  'is "between startups" for the third year',
  'has opinions about every DART line',
  'collects vintage startup swag',
  'keeps a Notion doc of everyone they meet',
  'is suspicious of anything with "AI" in it',
  'thinks everything should be a DAO',
  'speaks almost entirely in acronyms',
  'won’t stop talking about their Waymo rides',
  'is secretly a brilliant poker player',
  'climbs at Reimers Ranch after work',
  'just got back from Burning Man and won’t shut up about it',
  'has a dog with its own social account',
  'still mourns the old Twitter',
  'is writing a book about "founder mode"',
  'does angel deals over boba',
  'measures everything in "ARR multiples"',
  'is extremely online and extremely kind',
  'runs a Sunday run club at Trinity Greenway',
]
const INTERESTS = ['running', 'climbing', 'AI', 'crypto', 'cooking', 'surfing', 'music', 'film', 'gaming', 'yoga', 'hiking', 'photography', 'poker', 'wine', 'coffee', 'fashion', 'politics', 'urbanism', 'longevity', 'chess', 'basketball', 'art']

const STAFF_TITLES: Record<string, string> = {
  barista: 'Barista',
  cook: 'Cook',
  waiter: 'Server',
  bartender: 'Bartender',
  clerk: 'Clerk',
  receptionist: 'Receptionist',
  trainer: 'Personal Trainer',
  guard: 'Security Guard',
  officer: 'Police Officer',
  judge: 'Dallas County Court Judge',
  official: 'City Official',
  banker: 'Banker',
  doctor: 'Doctor',
  nurse: 'Nurse',
  vendor: 'Vendor',
  agent: 'Leasing Agent',
  salesperson: 'Sales Associate',
}

function pickIndustry(r: Rng, ctx: NpcContext): string {
  if (ctx.employerIndustry && r.chance(0.85)) return ctx.employerIndustry
  const lean = ctx.bias?.length ? (ctx.biasStrength ?? 0.3) : 0
  if (lean > 0 && r.chance(lean)) return r.pick(ctx.bias!)
  if (ctx.industries?.length && r.chance(0.65)) return r.pick(ctx.industries)
  return r.pick(GENERAL)
}

const roundTo = (n: number, step: number) => Math.round(n / step) * step

export function generateNpc(key: string, ctx: NpcContext): NpcProfile {
  const r = rng(hashStr(key))
  const tier = ctx.tier ?? 3
  const role = ctx.role
  const first = r.pick(FIRST)
  const last = r.pick(LAST)
  const name = `${first} ${last}`
  let industry = pickIndustry(r, ctx)
  let seniority = r.weighted([
    [0, 3],
    [1, 4],
    [2, 2.5],
    [3, 1 + tier * 0.2],
    [4, 0.3 + tier * 0.1],
  ])
  let title: string
  let employer = ctx.employer ?? ''
  let investor: NpcProfile['investor'] = null
  let hire: NpcProfile['hire'] = null
  const tech = ['ai', 'saas', 'devtools', 'fintech', 'crypto', 'enterprise', 'data', 'infra', 'social', 'design', 'gaming'].includes(industry)

  switch (role) {
    case 'investor':
    case 'vc':
    case 'partner':
    case 'associate': {
      industry = 'venture'
      const sandHill = role === 'vc'
      const kind =
        role === 'associate'
          ? 'associate'
          : r.weighted<'angel' | 'scout' | 'seed' | 'growth' | 'family'>([
              ['angel', sandHill ? 0.4 : 4],
              ['scout', sandHill ? 0 : 2],
              ['seed', role === 'partner' ? 1 : sandHill ? 4 : 3],
              ['growth', sandHill ? 3.5 : 1.2],
              ['family', 0.6],
            ])
      const firm = role === 'partner' ? 'Y Combinator' : ctx.employer ?? r.pick(VC_FIRMS)
      const ex = r.pick(BIG_TECH).name
      const ranges: Record<string, [number, number]> = { angel: [25_000, 250_000], scout: [10_000, 75_000], seed: [500_000, 3_000_000], growth: [5_000_000, 40_000_000], family: [250_000, 5_000_000], associate: [0, 0] }
      const titles: Record<string, string> = { angel: `Angel investor (ex-${ex})`, scout: `Scout for ${firm}`, seed: `Partner at ${firm}`, growth: `Growth Partner at ${firm}`, family: 'Runs a family office', associate: `Associate at ${firm}` }
      title = role === 'partner' ? 'Group Partner at Y Combinator' : sandHill && kind === 'angel' ? `Venture Partner at ${firm}` : titles[kind]!
      employer = kind === 'angel' && !sandHill ? '' : firm
      seniority = kind === 'associate' ? 1 : 4
      investor = kind === 'associate' ? null : { check: role === 'partner' ? [500_000, 500_000] : ranges[kind]!, style: r.pick(['thesis-driven', 'founder-first', 'momentum', 'contrarian', 'metrics-obsessed', 'vibes-based']), quality: r.int(3, 10), firm }
      break
    }
    case 'founder': {
      const startup = npcStartupName(`${key}|co`)
      title = r.chance(0.7) ? `Founder & CEO of ${startup}` : `Cofounder & CTO of ${startup}`
      employer = startup
      industry = r.chance(0.6) ? r.pick(['ai', 'saas', 'devtools', 'fintech', 'consumer', 'health', 'climate', 'crypto']) : industry
      seniority = 4
      if (r.chance(0.3)) investor = { check: [10_000, 100_000], style: 'founder angel', quality: r.int(4, 9), firm: '' }
      hire = { open: r.chance(0.25), salary: roundTo(r.range(150_000, 260_000), 5000), as: r.pick(['engineer', 'product', 'sales']) }
      break
    }
    case 'student': {
      industry = r.chance(0.7) ? 'ai' : r.pick(['biotech', 'robotics', 'climate', 'fintech'])
      title = r.pick(['PhD student in CS at Concordia', 'CS undergrad at Concordia (thinking of dropping out)', 'MBA student at Concordia Business School', 'Robotics PhD at Concordia', 'Bioengineering grad student at Concordia'])
      employer = 'Concordia'
      seniority = 0
      hire = { open: r.chance(0.7), salary: roundTo(r.range(120_000, 190_000), 5000), as: title.includes('MBA') ? r.pick(['sales', 'ops', 'product']) : 'engineer' }
      break
    }
    case 'professor': {
      industry = r.pick(['ai', 'education', 'biotech', 'robotics'])
      title = `Professor of ${r.pick(['Computer Science', 'Electrical Engineering', 'Bioengineering', 'Management Science'])} at Concordia`
      employer = 'Concordia'
      seniority = 4
      if (r.chance(0.5)) investor = { check: [25_000, 200_000], style: 'professor angel', quality: r.int(5, 10), firm: '' }
      hire = { open: r.chance(0.1), salary: roundTo(r.range(250_000, 400_000), 5000), as: 'engineer' }
      break
    }
    case 'engineer': {
      const big = r.pick(BIG_TECH)
      employer = r.chance(0.6) ? big.name : npcStartupName(`${key}|co`)
      industry = r.chance(0.6) ? big.industry : 'ai'
      const lvl = r.weighted([[0, 2], [1, 4], [2, 3], [3, 1]])
      title = `${['Software Engineer', 'Senior Engineer', 'Staff Engineer', 'Principal Engineer'][lvl]} at ${employer}`
      seniority = lvl
      hire = { open: r.chance(0.55), salary: roundTo([150_000, 210_000, 280_000, 360_000][lvl]! * r.range(0.9, 1.15), 5000), as: 'engineer' }
      break
    }
    case 'employee':
    case 'manager':
    case 'executive':
    case 'worker':
    case 'lawyer':
    case 'banker':
    case 'marketer':
    case 'recruiter':
    case 'fisher':
    case 'resident':
    case 'customer':
    default: {
      if (role === 'lawyer') industry = 'law'
      else if (role === 'banker') industry = 'finance'
      else if (role === 'marketer') industry = 'marketing'
      else if (role === 'recruiter') industry = 'sales'
      else if (role === 'fisher') industry = 'fishing'
      if (role === 'executive') seniority = r.int(3, 4)
      else if (role === 'manager') seniority = r.int(2, 3)
      else if (role === 'worker') seniority = r.int(0, 1)
      const ind = INDUSTRIES[industry] ?? INDUSTRIES.saas!
      if (!employer) employer = r.pick(ind.companies)
      let job = ind.jobs[Math.min(3, Math.max(0, seniority - (seniority === 4 ? 1 : 0)))]!
      // fta: an executive works at a made-up company; one placed at a real business (its building) is senior staff instead.
      if (EXEC.test(job) && employer) {
        if (ctx.employer) job = ind.jobs.slice(0, 3).reverse().find((j) => !EXEC.test(j)) ?? ind.jobs[0]
        else employer = npcStartupName(`${key}|exec`)
      }
      const staff = STAFF_TITLES[role]
      title = staff ? `${staff}${employer && role !== 'officer' && role !== 'judge' ? ` at ${employer}` : ''}` : seniority >= 4 && EXEC.test(job) ? `${job} of ${employer}` : `${job} at ${employer}`
      if (role === 'resident' && r.chance(0.2)) title = r.pick(['Retired teacher', 'Nurse at Baylor University Medical Center', 'DART operator', 'Freelance designer', 'Grad student at SMU Southwestern', 'Stay-at-home parent', 'Uber driver', 'Artist', 'Bartender', 'Software engineer (remote)'])
      if (tech || role === 'customer') hire = { open: r.chance(0.3), salary: roundTo(r.range(90_000, 240_000), 5000), as: r.pick(['engineer', 'designer', 'sales', 'marketing', 'ops', 'product']) }
      if (seniority >= 3 && r.chance(0.25)) investor = { check: [10_000, 150_000], style: 'angel on the side', quality: r.int(2, 8), firm: '' }
      break
    }
  }

  // Money: income from seniority and industry, net worth from income and age.
  const age = Math.round(r.normal(role === 'founder' ? 29 : seniority >= 3 ? 44 : 31, 8))
  const payBase = [70_000, 130_000, 210_000, 350_000, 600_000][seniority]!
  const income = roundTo(payBase * (tech || industry === 'finance' || industry === 'venture' ? 1.4 : industry === 'law' ? 1.3 : 0.8) * r.range(0.7, 1.4), 1000)
  let netWorth = roundTo(income * Math.max(0.2, (age - 22) * r.range(0.3, 1.6)) * (tier / 3), 1000)
  if (investor && investor.check[1] > 1_000_000) netWorth = Math.max(netWorth, investor.check[1] * r.range(20, 200))
  if (investor && role !== 'partner') netWorth = Math.max(netWorth, investor.check[1] * r.range(8, 40))

  // A buyer: everyone buys consumer things; managers and up buy for their companies.
  const decider = seniority >= 2 || role === 'resident' || role === 'customer'
  const pains: Record<string, string[]> = {
    logistics: ['trucks leave half empty', 'dispatch runs on spreadsheets', 'customers keep calling for ETAs'],
    law: ['billing hours is a nightmare', 'document review eats every weekend', 'clients want everything faster'],
    fishing: ['fuel costs are killing margins', 'nobody knows where the crab are this season', 'selling to restaurants is a phone tree'],
    food: ['delivery apps take 30%', 'staffing is impossible', 'food waste at closing'],
    health: ['charting takes longer than the visit', 'no-shows', 'insurance paperwork'],
    retail: ['inventory never matches the system', 'foot traffic is down', 'returns'],
    manufacturing: ['machines break without warning', 'supply chain delays', 'hiring skilled workers'],
    construction: ['permits take forever', 'subcontractors miss deadlines', 'cost overruns'],
    'real estate': ['vacancies downtown', 'tenants churn', 'listings take hours to write'],
    finance: ['compliance work', 'too many dashboards', 'clients want AI answers'],
  }
  const buyer: NpcProfile['buyer'] = {
    budget: roundTo((decider ? (seniority >= 3 ? income * 0.4 : income * 0.03) : income * 0.01) / 12, 10),
    decider,
    pain: r.pick(pains[industry] ?? ['too many tools that don’t talk to each other', 'not enough time', 'everything costs more than it should']),
  }

  const skills: Partial<Skills> = {}
  const add = (s: Skill, base: number) => (skills[s] = Math.round(Math.min(100, Math.max(5, r.normal(base, 15)))))
  const sm = r.int(3, 10)
  add('charisma', 40)
  if (['engineer', 'founder'].includes(role) || ['ai', 'devtools', 'infra', 'data'].includes(industry)) add('engineering', 55 + seniority * 8)
  if (['sales', 'enterprise', 'saas'].includes(industry) || role === 'salesperson') add('sales', 50 + seniority * 8)
  if (['marketing', 'consumer', 'media', 'social'].includes(industry) || role === 'marketer') add('marketing', 50 + seniority * 8)
  if (industry === 'design') add('design', 60 + seniority * 6)
  if (role === 'founder' || seniority >= 3) add('leadership', 50 + seniority * 6)
  if (industry === 'finance' || industry === 'venture') add('finance', 55 + seniority * 6)
  if (role === 'founder' || role === 'engineer') add('product', 45 + seniority * 5)

  const personality = { warmth: r.int(1, 10), skepticism: r.int(1, 10), energy: r.int(1, 10), humor: r.int(1, 10), ego: r.int(1, 10) }
  const tech2 = tech || role === 'founder' || role === 'engineer' || role === 'investor'
  const look = randomLook(`${key}|look`, { tech: tech2 ? 0.8 : 0.3, formal: industry === 'law' || industry === 'finance' || role === 'banker' ? 0.9 : role === 'investor' ? 0.4 : 0.15 })
  if (role === 'barista' || role === 'cook' || role === 'waiter' || role === 'bartender') {
    look.top = 'apron'
    look.topColor2 = '#f2f0ea'
  }
  if (role === 'officer' || role === 'guard') {
    look.top = 'suit'
    look.topColor = '#23324a'
    look.topColor2 = '#23324a'
    look.hat = role === 'officer' ? 'cap' : 'none'
    look.hatColor = '#23324a'
  }
  if (investor && role !== 'partner' && r.chance(0.6)) {
    look.top = 'vest'
    look.topColor = r.pick(['#2f3b52', '#46556f', '#1f2228', '#6b7a90'])
  }
  // Pay by level, from its own seed so the rest of who they are never changes. Early-career
  // people and contractors are more often looking; founders run their own company and aren't.
  // Engineers' titles follow their level, so a "Senior" is never an intern on the market.
  if (hire) {
    const level = levelFor(key, role, seniority)
    const keen = ['intern', 'new_grad', 'bootcamp', 'contractor'].includes(level) && rng(hashStr(`${key}|keen`)).chance(0.5)
    hire = hireAt(key, level, hire.as, role !== 'founder' && (hire.open || keen), role === 'founder' ? 0.3 : 0)
    // fta: on the market, a title fits the level and its pay, with where they worked: "Staff Engineer, ex-Stripe".
    if (hire.open && role !== 'founder' && role !== 'professor' && role !== 'student') title = level === 'contractor' || !employer ? levelTitle(level, hire.as) : `${levelTitle(level, hire.as)}, ex-${employer}`
    else if (role === 'engineer') title = level === 'contractor' ? 'Freelance Software Engineer' : `${ENG_TITLE[level]} at ${employer}`
    else if (role !== 'founder' && role !== 'professor' && !STUDENTISH.test(title)) {
      const job = title.split(' at ')[0]!
      const at = title.includes(' at ') ? title.slice(title.indexOf(' at ')) : ''
      if (level === 'intern') title = `${job} Intern${at}`
      else if (level === 'contractor') title = `Freelance ${job}`
      else if ((level === 'junior' || level === 'bootcamp') && !/junior|associate|assistant|coordinator/i.test(job)) title = `Junior ${job}${at}`
      else if (level === 'new_grad') title = `${job} (new grad)${at}`
    }
  }
  const greetings = [
    `Hey, I'm ${first}.`,
    `Oh, hi! ${first}. ${title.split(' at ')[0]}.`,
    `${first}. What's up?`,
    `Hi there — ${first}. Do I know you from somewhere?`,
    `Yo. ${first}.`,
  ]
  return {
    key,
    name,
    age: Math.max(19, Math.min(78, age)),
    look,
    role,
    title,
    employer,
    industry,
    seniority,
    netWorth,
    income,
    smarts: sm,
    personality,
    quirk: r.pick(QUIRKS),
    interests: r.shuffle([...INTERESTS]).slice(0, 3),
    skills,
    investor,
    buyer,
    hire,
    greeting: r.pick(greetings),
  }
}

/** One-line summary for lists and the model. */
export const npcLine = (n: NpcProfile) => `${n.name}, ${n.age}, ${n.title}`
