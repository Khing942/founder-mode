// What kind of company an idea makes, and how the city bends around it: where its customers are
// (place kinds), who matters (NPC roles), who regulates it, what it can unlock, and the challenges
// it is given when the model is away. The model picks an archetype from this list; the rules pick
// one by keywords.

import type { Challenge, GoalType, Thesis } from '../../shared/model'

/** Place groups a challenge or venue may name: a building matches when its kind is in the group. */
export const PLACE_GROUPS: Record<string, readonly string[]> = {
  city_hall: ['city_hall'],
  court: ['courthouse'],
  hospital: ['hospital', 'clinic'],
  pharmacy: ['pharmacy'],
  factory: ['factory'],
  port: ['shipping', 'fish_market', 'port'],
  retail: ['clothing', 'grocery', 'pear_store', 'apple_store', 'bodega', 'furniture', 'pharmacy', 'bookstore', 'bike_shop', 'dealership', 'retail'],
  electronics: ['pear_store', 'apple_store', 'electronics'],
  university: ['university', 'campus', 'college'],
  defense: ['defense', 'military', 'lab'],
  office: ['office', 'startup_loft'],
  coworking: ['coworking', 'startup_loft'],
  vc_firm: ['vc_firm'],
  accelerator: ['accelerator'],
  bank: ['bank', 'exchange'],
  cafe: ['cafe', 'boba', 'bakery'],
  restaurant: ['restaurant', 'taqueria', 'fine_dining', 'market_hall'],
  bar: ['bar', 'night_club'],
  grocery: ['grocery', 'bodega', 'market_hall'],
  hacker_house: ['hacker_house'],
  expo: ['expo'],
  museum: ['museum'],
  hotel: ['hotel'],
  gym: ['gym', 'climbing', 'yoga'],
  law_firm: ['law_firm'],
  station: ['station', 'transit_center'],
  park: ['park'],
}

export const placeMatches = (group: string, kind: string | undefined): boolean => !!kind && (group === kind || !!PLACE_GROUPS[group]?.includes(kind))

/** NPC roles a challenge may name. */
export const CHALLENGE_ROLES = ['investor', 'founder', 'engineer', 'executive', 'manager', 'official', 'clerk', 'doctor', 'nurse', 'officer', 'lawyer', 'banker', 'customer', 'resident', 'worker', 'student', 'professor', 'vendor', 'cook', 'marketer', 'recruiter', 'partner'] as const

export interface ChallengeTemplate {
  type: GoalType
  title: string
  how: string
  n?: number
  role?: string
  place?: string
  item?: string
  /** do: the module event it counts. */
  event?: string // neg:
  /** Only once the product exists (v1 shipped). */
  needsProduct?: boolean
}

export interface Unlock {
  id: string
  name: string
  /** What it does, one line. */
  blurb: string
  /** Faster building. */
  buildSpeed?: number
  /** A contract worth this much a month, added once. */
  mrr?: number
  hype?: number
  /** Counts as a live demo for investors. */
  demo?: boolean
}

export interface Archetype {
  id: string
  name: string
  blurb: string
  /** Words in an idea that point here. */
  words: string[]
  thesis: Pick<Thesis, 'category' | 'customer' | 'motion' | 'industries' | 'difficulty' | 'market' | 'buildDays' | 'price' | 'grossMargin' | 'viral' | 'regulatory' | 'skills' | 'idealCustomer'>
  /** Where its customers are, best first (place groups). */
  venues: string[]
  /** Who matters (NPC roles), best first. */
  roles: string[]
  regulators: string[]
  risks: string[]
  /** Unlocked by its milestone challenges. */
  unlocks: Unlock[]
  /** Items that help it (items.ts ids). */
  items: string[]
  challenges: ChallengeTemplate[]
}

const T = (type: GoalType, title: string, how: string, extra: Partial<ChallengeTemplate> = {}): ChallengeTemplate => ({ type, title, how, ...extra })

export const ARCHETYPES: Archetype[] = [
  {
    id: 'defense',
    name: 'Defense tech',
    blurb: 'Autonomy, sensors and software for the military.',
    words: ['defense', 'defence', 'military', 'army', 'navy', 'air force', 'dod', 'pentagon', 'missile', 'weapon', 'border', 'soldier', 'battlefield', 'surveillance', 'national security', 'anduril', 'counter-drone'],
    thesis: { category: 'defense tech', customer: 'government', motion: 'partnerships', industries: ['hardware', 'robotics', 'government'], difficulty: 8, market: 60e9, buildDays: 30, price: 40_000, grossMargin: 0.55, viral: 0.02, regulatory: 0.7, skills: ['engineering', 'sales', 'fundraising'], idealCustomer: 'program officers and defense primes in Klyde Warren Park' },
    venues: ['defense', 'city_hall', 'port', 'factory'],
    roles: ['official', 'executive', 'engineer', 'officer'],
    regulators: ['ITAR export rules', 'DoD procurement (SBIR, OTAs)', 'security clearances'],
    risks: ['18-month sales cycles', 'one customer', 'protests'],
    unlocks: [{ id: 'defense_rfp', name: 'Defense RFP', blurb: 'A pilot contract from a program office.', mrr: 25_000, hype: 10 }],
    items: ['drone', 'suit'],
    challenges: [
      T('talk_to', 'Meet a defense contractor', 'Find an executive at a North Dallas defense firm.', { role: 'executive', place: 'defense' }),
      T('talk_to', 'Ask City Hall about procurement', 'Talk to an official at City Hall.', { role: 'official', place: 'city_hall' }),
      T('visit', 'Scout the port', 'Visit the port: ships, cranes, test sites.', { place: 'port' }),
      T('hire', 'Hire a cleared engineer', 'Hire an engineer.', { role: 'engineer' }),
      T('ship', 'Ship a field prototype', 'Build v1 in Claude Code.', { n: 1 }),
      T('raise', 'Raise $500K from believers', 'Pitch investors who back hard tech.', { n: 500_000 }),
      T('sell', 'Win a pilot contract', 'Close a deal with an official or executive.', { n: 1, needsProduct: true }),
    ],
  },
  {
    id: 'govtech',
    name: 'GovTech',
    blurb: 'Software the city buys: permits, transit, 311.',
    words: ['city hall', 'government', 'govtech', 'permit', 'municipal', 'city of', 'public sector', 'procurement', '311', 'voting', 'dmv', 'police', 'sfmta', 'muni', 'transit agency', 'civic'],
    thesis: { category: 'govtech', customer: 'government', motion: 'sales', industries: ['government', 'saas'], difficulty: 6, market: 12e9, buildDays: 14, price: 9_000, grossMargin: 0.75, viral: 0.02, regulatory: 0.5, skills: ['sales', 'product'], idealCustomer: 'department heads and procurement officers at City Hall' },
    venues: ['city_hall', 'court', 'station', 'office'],
    roles: ['official', 'clerk', 'officer', 'lawyer'],
    regulators: ['city procurement rules', 'RFP cycles', 'public records law'],
    risks: ['slow budgets', 'politics', 'incumbent vendors'],
    unlocks: [{ id: 'city_contract', name: 'City contract', blurb: 'Dallas signs a pilot.', mrr: 12_000, hype: 12 }],
    items: ['suit', 'laptop_air'],
    challenges: [
      T('talk_to', 'Pitch a City Hall official', 'Walk into City Hall and talk to an official.', { role: 'official', place: 'city_hall' }),
      T('talk_to', 'Learn the procurement rules', 'Ask a clerk at City Hall how buying works.', { role: 'clerk', place: 'city_hall' }),
      T('ship', 'Build the permit demo', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Win your first city pilot', 'Close an official at City Hall.', { n: 1, needsProduct: true }),
      T('attend', 'Work a civic meetup', 'Go to any event on the calendar.', { n: 1 }),
      T('hire', 'Hire an ex-city staffer', 'Hire anyone who knows the city.', { n: 1 }),
    ],
  },
  {
    id: 'fintech',
    name: 'Fintech',
    blurb: 'Cash flow, payments and banking software.',
    words: ['fintech', 'payment', 'payments', 'bank', 'banking', 'cash flow', 'cashflow', 'invoice', 'invoicing', 'payroll', 'accounting', 'bookkeeping', 'loan', 'lending', 'credit', 'card', 'treasury', 'tax', 'finance', 'expense'],
    thesis: { category: 'fintech', customer: 'smb', motion: 'sales', industries: ['fintech', 'finance', 'food'], difficulty: 6, market: 25e9, buildDays: 12, price: 400, grossMargin: 0.7, viral: 0.1, regulatory: 0.6, skills: ['finance', 'sales', 'engineering'], idealCustomer: 'owners of restaurants and shops who are always short on cash' },
    venues: ['restaurant', 'retail', 'bank', 'office'],
    roles: ['customer', 'banker', 'executive', 'vendor'],
    regulators: ['money transmitter licenses', 'KYC and AML rules', 'the CFPB'],
    risks: ['fraud losses', 'a bank partner pulling out', 'compliance cost'],
    unlocks: [{ id: 'bank_partner', name: 'Bank partner', blurb: 'A sponsor bank lets you move money.', hype: 8, demo: true }],
    items: ['suit', 'laptop_pro'],
    challenges: [
      T('talk_to', 'Interview a restaurant owner', 'Ask a restaurant owner about cash flow.', { role: 'customer', place: 'restaurant' }),
      T('talk_to', 'Find a sponsor bank', 'Talk to a banker at a bank.', { role: 'banker', place: 'bank' }),
      T('ship', 'Build the cash-flow dashboard', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Sign three shops', 'Sell to owners on a shopping street.', { n: 3, needsProduct: true }),
      T('mrr', 'Reach $2K MRR', 'Keep selling until revenue hits $2K a month.', { n: 2_000, needsProduct: true }),
      T('raise', 'Raise $750K', 'Fintech investors want traction. Show it.', { n: 750_000 }),
    ],
  },
  {
    id: 'agency',
    name: 'Services / agency',
    blurb: 'Do the work for clients: cash from day one.',
    words: ['agency', 'consulting', 'consultancy', 'services', 'freelance', 'studio', 'done-for-you', 'outsourc', 'dev shop', 'marketing agency', 'design agency', 'contractor', 'staffing'],
    thesis: { category: 'services', customer: 'smb', motion: 'sales', industries: ['marketing', 'saas', 'consumer'], difficulty: 3, market: 5e9, buildDays: 4, price: 3_000, grossMargin: 0.45, viral: 0.15, regulatory: 0.1, skills: ['sales', 'charisma', 'leadership'], idealCustomer: 'founders and marketing heads at funded startups' },
    venues: ['office', 'coworking', 'cafe', 'bar'],
    roles: ['founder', 'executive', 'marketer', 'manager'],
    regulators: ['contract law'],
    risks: ['low margins', 'hours do not scale', 'client churn'],
    unlocks: [{ id: 'retainer', name: 'Big retainer', blurb: 'A client pays you every month.', mrr: 6_000 }],
    items: ['laptop_air', 'vest'],
    challenges: [
      T('talk_to', 'Pitch a founder', 'Find a founder at a coworking space.', { role: 'founder', place: 'coworking' }),
      T('sell', 'Land a paying client', 'Close any founder or executive.', { n: 1, needsProduct: true }),
      T('work', 'Deliver 8 hours of work', 'Build for 8 hours (skip).', { n: 8 }),
      T('hire', 'Hire a freelancer', 'Hire anyone with the skills.', { n: 1 }),
      T('post', 'Post your case study on X', 'Post what you shipped.', { n: 1 }),
      T('mrr', 'Reach $10K a month', 'Stack retainers.', { n: 10_000, needsProduct: true }),
    ],
  },
  {
    id: 'drones',
    name: 'Drones',
    blurb: 'Flying robots: inspection, delivery, mapping.',
    words: ['drone', 'drones', 'uav', 'quadcopter', 'aerial', 'airspace', 'flying robot', 'delivery by air', 'inspection from the air'],
    thesis: { category: 'drones', customer: 'enterprise', motion: 'sales', industries: ['robotics', 'hardware', 'logistics'], difficulty: 7, market: 15e9, buildDays: 24, price: 6_000, grossMargin: 0.5, viral: 0.1, regulatory: 0.6, skills: ['engineering', 'sales'], idealCustomer: 'operations heads at ports, utilities and construction firms' },
    venues: ['port', 'factory', 'city_hall', 'park'],
    roles: ['engineer', 'official', 'worker', 'executive'],
    regulators: ['FAA Part 107', 'city airspace permits', 'privacy rules'],
    risks: ['crashes', 'permits', 'hardware margins'],
    unlocks: [{ id: 'drone_lab', name: 'Drone lab', blurb: 'A test bench and spare parts: building goes faster.', buildSpeed: 1.25, demo: true }],
    items: ['drone', 'laptop_pro'],
    challenges: [
      T('buy', 'Buy a test drone', 'Order a DJI drone on Amazon.', { item: 'drone' }),
      T('visit', 'Find a test site at the port', 'Visit the port.', { place: 'port' }),
      T('talk_to', 'Ask about airspace permits', 'Talk to an official at City Hall.', { role: 'official', place: 'city_hall' }),
      T('ship', 'Ship the flight software', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Sign an inspection pilot', 'Close an executive or manager.', { n: 1, needsProduct: true }),
      T('hire', 'Hire a robotics engineer', 'Hire an engineer.', { role: 'engineer' }),
    ],
  },
  {
    id: 'hardware',
    name: 'Hardware / robotics',
    blurb: 'Robots and devices built in a real factory.',
    words: ['hardware', 'robot', 'robots', 'robotics', 'device', 'sensor', 'factory', 'manufactur', 'humanoid', 'battery', 'chip', 'semiconductor', '3d print', 'wearable', 'gadget'],
    thesis: { category: 'hardware', customer: 'enterprise', motion: 'sales', industries: ['hardware', 'robotics', 'manufacturing'], difficulty: 8, market: 30e9, buildDays: 30, price: 8_000, grossMargin: 0.4, viral: 0.05, regulatory: 0.35, skills: ['engineering', 'finance'], idealCustomer: 'plant managers at Central Texas factories and warehouses' },
    venues: ['factory', 'port', 'retail', 'office'],
    roles: ['engineer', 'worker', 'manager', 'executive'],
    regulators: ['UL and FCC certification', 'workplace safety (OSHA)'],
    risks: ['inventory', 'supply chains', 'slow iteration'],
    unlocks: [{ id: 'robotics_lab', name: 'Robotics lab', blurb: 'A bench, a 3D printer, a soldering iron.', buildSpeed: 1.2, demo: true }],
    items: ['robot_kit', 'laptop_pro'],
    challenges: [
      T('buy', 'Buy a robot dev kit', 'Order one on Amazon.', { item: 'robot_kit' }),
      T('talk_to', 'Interview a plant manager', 'Find a manager at a factory.', { role: 'manager', place: 'factory' }),
      T('ship', 'Ship the first prototype', 'Build v1 in Claude Code.', { n: 1 }),
      T('hire', 'Hire a hardware engineer', 'Hire an engineer.', { role: 'engineer' }),
      T('sell', 'Sell a pilot unit', 'Close a factory or port buyer.', { n: 1, needsProduct: true }),
      T('raise', 'Raise $1M for tooling', 'Hardware eats cash. Raise it.', { n: 1_000_000 }),
    ],
  },
  {
    id: 'vr',
    name: 'VR / AR',
    blurb: 'Headsets, spatial apps, mixed reality.',
    words: [' vr', 'vr ', 'virtual reality', 'augmented reality', ' ar ', 'mixed reality', 'headset', 'vision pro', 'quest', 'metaverse', 'spatial', 'immersive', 'xr'],
    thesis: { category: 'VR/AR', customer: 'consumer', motion: 'marketing', industries: ['gaming', 'consumer', 'real estate'], difficulty: 6, market: 8e9, buildDays: 14, price: 15, grossMargin: 0.7, viral: 0.3, regulatory: 0.1, skills: ['engineering', 'design', 'marketing'], idealCustomer: 'early adopters at the Apple Store and gamers in the Deep Ellum' },
    venues: ['electronics', 'museum', 'expo', 'cafe'],
    roles: ['customer', 'engineer', 'founder', 'student'],
    regulators: ['app store review', 'privacy rules for eye tracking'],
    risks: ['tiny install base', 'platform owners', 'motion sickness'],
    unlocks: [{ id: 'vr_demo_rig', name: 'VR demo rig', blurb: 'Put a headset on anyone: investors see the product.', demo: true, hype: 6 }],
    items: ['vr_headset', 'vision_pro'],
    challenges: [
      T('buy', 'Get a VR headset', 'Order a Meta Quest on Amazon.', { item: 'vr_headset' }),
      T('ship', 'Ship the first VR build', 'Build v1 in Claude Code.', { n: 1 }),
      T('talk_to', 'Demo for a stranger', 'Let a customer at a cafe try it.', { role: 'customer', place: 'cafe' }),
      T('users', 'Get 100 users', 'Post, demo and run a campaign.', { n: 100, needsProduct: true }),
      T('attend', 'Demo at an event', 'Go to any event on the calendar.', { n: 1 }),
      T('hire', 'Hire a 3D designer', 'Hire anyone with design chops.', { n: 1 }),
    ],
  },
  {
    id: 'devtools',
    name: 'Devtools',
    blurb: 'Tools developers pay for.',
    words: ['developer', 'developers', 'devtool', 'devtools', 'api', 'sdk', 'ci/cd', 'debugging', 'database', 'infrastructure', 'deploy', 'open source', 'ide', 'code review', 'testing', 'observability'],
    thesis: { category: 'developer tools', customer: 'developer', motion: 'community', industries: ['devtools', 'infra', 'saas'], difficulty: 5, market: 20e9, buildDays: 8, price: 30, grossMargin: 0.8, viral: 0.25, regulatory: 0.05, skills: ['engineering', 'product', 'marketing'], idealCustomer: 'engineers at coworking spaces, hacker houses and big tech' },
    venues: ['coworking', 'hacker_house', 'office', 'cafe'],
    roles: ['engineer', 'founder', 'executive'],
    regulators: ['security reviews', 'SOC 2'],
    risks: ['free open-source rivals', 'big tech bundling'],
    unlocks: [{ id: 'oss_launch', name: 'Open-source hit', blurb: 'Your repo trends: developers come to you.', hype: 15 }],
    items: ['laptop_pro', 'monitor'],
    challenges: [
      T('talk_to', 'Interview three engineers', 'Ask engineers what slows them down.', { role: 'engineer', n: 3 }),
      T('ship', 'Ship the CLI', 'Build v1 in Claude Code.', { n: 1 }),
      T('launch', 'Launch on Product Hunt', 'Post your launch from the phone.', { needsProduct: true }),
      T('users', 'Get 200 developers', 'Post, demo, go to hackathons.', { n: 200, needsProduct: true }),
      T('attend', 'Go to a hackathon', 'Any event on the calendar counts.', { n: 1 }),
      T('hire', 'Hire a founding engineer', 'Hire an engineer.', { role: 'engineer' }),
    ],
  },
  {
    id: 'ai_agents',
    name: 'AI agents',
    blurb: 'Agents that do real work for companies.',
    words: ['agent', 'agents', 'ai ', ' ai', 'llm', 'gpt', 'claude', 'copilot', 'automation', 'automate', 'assistant', 'chatbot', 'machine learning', 'artificial intelligence'],
    thesis: { category: 'AI agents', customer: 'enterprise', motion: 'sales', industries: ['ai', 'saas', 'enterprise'], difficulty: 5, market: 50e9, buildDays: 10, price: 3_000, grossMargin: 0.6, viral: 0.15, regulatory: 0.2, skills: ['engineering', 'sales', 'product'], idealCustomer: 'operations leads drowning in repetitive work' },
    venues: ['office', 'coworking', 'accelerator', 'hacker_house'],
    roles: ['executive', 'engineer', 'manager', 'founder'],
    regulators: ['data privacy (CCPA)', 'AI rules in Sacramento'],
    risks: ['the labs ship your feature', 'inference costs', 'hallucinations'],
    unlocks: [{ id: 'gpu_credits', name: 'GPU credits', blurb: 'Cloud credits: cheaper inference, faster builds.', buildSpeed: 1.15, hype: 5 }],
    items: ['laptop_pro', 'monitor'],
    challenges: [
      T('talk_to', 'Find a painful workflow', 'Ask a manager at an office what eats their week.', { role: 'manager', place: 'office' }),
      T('ship', 'Ship the first agent', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Close a design partner', 'Sell to an executive or manager.', { n: 1, needsProduct: true }),
      T('visit', 'Drop by Y Combinator', 'Visit the accelerator.', { place: 'accelerator' }),
      T('hire', 'Hire an ML engineer', 'Hire an engineer.', { role: 'engineer' }),
      T('raise', 'Raise $1M on the AI wave', 'Investors love agents. Use it.', { n: 1_000_000 }),
    ],
  },
  {
    id: 'consumer_social',
    name: 'Consumer social',
    blurb: 'An app people use with their friends.',
    words: ['social', 'friends', 'dating', 'community', 'chat app', 'creator', 'influencer', 'feed', 'photos', 'meetup', 'run club', 'party', 'events app', 'game', 'gaming', 'fun'],
    thesis: { category: 'consumer social', customer: 'consumer', motion: 'marketing', industries: ['social', 'consumer'], difficulty: 6, market: 30e9, buildDays: 6, price: 8, grossMargin: 0.8, viral: 0.6, regulatory: 0.15, skills: ['marketing', 'design', 'product'], idealCustomer: 'twenty-somethings in Mission cafes and Klyde Warren Park' },
    venues: ['cafe', 'park', 'bar', 'university'],
    roles: ['customer', 'student', 'resident', 'founder'],
    regulators: ['app stores', 'privacy and kids rules'],
    risks: ['retention', 'fads', 'cold start'],
    unlocks: [{ id: 'viral_loop', name: 'Viral loop', blurb: 'Every user invites two: growth on autopilot.', hype: 15 }],
    items: ['phone', 'souvenir'],
    challenges: [
      T('talk_to', 'Ask strangers what they want', 'Talk to three people at cafes.', { role: 'customer', place: 'cafe', n: 3 }),
      T('ship', 'Ship the app', 'Build v1 in Claude Code.', { n: 1 }),
      T('post', 'Post the app on X', 'Post from the phone.', { n: 1 }),
      T('users', 'Get 50 users', 'Talk, post, launch.', { n: 50, needsProduct: true }),
      T('campaign', 'Run your first campaign', 'Buy ads from the phone.', { n: 1, needsProduct: true }),
      T('attend', 'Recruit at a run club', 'Any event on the calendar counts.', { n: 1 }),
    ],
  },
  {
    id: 'marketplace',
    name: 'Marketplace',
    blurb: 'Connect buyers and sellers, take a cut.',
    words: ['marketplace', 'buyers and sellers', 'two-sided', 'platform for', 'booking', 'rent out', 'resell', 'resale', 'gig', 'on-demand', 'vendors', 'listings', 'peer-to-peer', 'p2p'],
    thesis: { category: 'marketplace', customer: 'consumer', motion: 'marketing', industries: ['retail', 'consumer', 'food'], difficulty: 6, market: 20e9, buildDays: 8, price: 12, grossMargin: 0.65, viral: 0.35, regulatory: 0.2, skills: ['sales', 'marketing', 'product'], idealCustomer: 'vendors at the Dallas Farmers Market and shop owners in Bishop Arts' },
    venues: ['retail', 'restaurant', 'grocery', 'cafe'],
    roles: ['vendor', 'customer', 'resident', 'cook'],
    regulators: ['worker classification (AB5)', 'sales tax'],
    risks: ['chicken and egg', 'leakage', 'thin take rates'],
    unlocks: [{ id: 'supply_side', name: 'Supply locked in', blurb: 'Fifty sellers list only with you.', hype: 8, mrr: 2_000 }],
    items: ['phone', 'laptop_air'],
    challenges: [
      T('talk_to', 'Sign up a vendor', 'Talk to a vendor at a market or shop.', { role: 'vendor', place: 'grocery' }),
      T('talk_to', 'Talk to two buyers', 'Ask customers in shops what they would buy.', { role: 'customer', place: 'retail', n: 2 }),
      T('ship', 'Ship the listings page', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Make the first sale', 'Close anyone.', { n: 1, needsProduct: true }),
      T('users', 'Get 75 users', 'Supply first, then buyers.', { n: 75, needsProduct: true }),
      T('campaign', 'Run a launch campaign', 'Buy ads from the phone.', { n: 1, needsProduct: true }),
    ],
  },
  {
    id: 'health',
    name: 'Health / bio',
    blurb: 'Care, clinics, drugs and diagnostics.',
    words: ['health', 'healthcare', 'medical', 'clinic', 'hospital', 'patient', 'doctor', 'nurse', 'therapy', 'mental health', 'biotech', 'drug', 'pharma', 'diagnos', 'longevity', 'fitness', 'nutrition', 'telehealth'],
    thesis: { category: 'health', customer: 'enterprise', motion: 'sales', industries: ['health', 'biotech', 'insurance'], difficulty: 7, market: 40e9, buildDays: 16, price: 5_000, grossMargin: 0.65, viral: 0.05, regulatory: 0.8, skills: ['sales', 'engineering', 'leadership'], idealCustomer: 'doctors and nurses at Baylor University Medical Center and SMU Southwestern' },
    venues: ['hospital', 'pharmacy', 'university', 'office'],
    roles: ['doctor', 'nurse', 'executive', 'professor'],
    regulators: ['HIPAA', 'the FDA', 'state medical boards'],
    risks: ['slow hospital buying', 'liability', 'reimbursement'],
    unlocks: [{ id: 'clinical_pilot', name: 'Clinical pilot', blurb: 'A hospital ward runs your product.', mrr: 8_000, hype: 8, demo: true }],
    items: ['laptop_air', 'smoothie'],
    challenges: [
      T('talk_to', 'Shadow a nurse', 'Talk to a nurse at a hospital.', { role: 'nurse', place: 'hospital' }),
      T('talk_to', 'Pitch a doctor', 'Talk to a doctor at a hospital.', { role: 'doctor', place: 'hospital' }),
      T('ship', 'Ship a HIPAA-safe v1', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Sign a clinic pilot', 'Close a doctor or an executive.', { n: 1, needsProduct: true }),
      T('hire', 'Hire a clinical advisor', 'Hire anyone from health.', { n: 1 }),
      T('raise', 'Raise $1M', 'Hospitals buy slowly. Raise and hire ahead.', { n: 1_000_000 }),
    ],
  },
  {
    id: 'climate',
    name: 'Climate / energy',
    blurb: 'Clean power, batteries, carbon, grids.',
    words: ['climate', 'carbon', 'solar', 'wind', 'energy', 'grid', 'battery', 'ev charging', 'heat pump', 'emissions', 'clean', 'renewable', 'sustainab', 'recycl', 'water'],
    thesis: { category: 'climate', customer: 'enterprise', motion: 'partnerships', industries: ['climate', 'construction', 'government'], difficulty: 7, market: 50e9, buildDays: 18, price: 7_000, grossMargin: 0.5, viral: 0.05, regulatory: 0.55, skills: ['engineering', 'sales', 'fundraising'], idealCustomer: 'facility managers and city sustainability officers' },
    venues: ['city_hall', 'factory', 'port', 'office'],
    roles: ['official', 'engineer', 'executive', 'worker'],
    regulators: ['the CPUC', 'PG&E interconnection', 'city permits'],
    risks: ['project finance', 'utility timelines', 'policy swings'],
    unlocks: [{ id: 'utility_pilot', name: 'Utility pilot', blurb: 'PG&E tries it on one feeder.', mrr: 10_000, hype: 10 }],
    items: ['laptop_air', 'ebike'],
    challenges: [
      T('talk_to', 'Meet the sustainability office', 'Talk to an official at City Hall.', { role: 'official', place: 'city_hall' }),
      T('visit', 'Tour a factory floor', 'Visit a factory.', { place: 'factory' }),
      T('ship', 'Ship the energy model', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Land a building pilot', 'Close an executive or official.', { n: 1, needsProduct: true }),
      T('raise', 'Raise $750K', 'Climate funds are hunting. Pitch them.', { n: 750_000 }),
      T('hire', 'Hire a field engineer', 'Hire an engineer.', { role: 'engineer' }),
    ],
  },
  {
    id: 'edtech',
    name: 'Edtech',
    blurb: 'Learning for students, schools and workers.',
    words: ['education', 'edtech', 'learning', 'student', 'students', 'school', 'tutor', 'tutoring', 'course', 'teacher', 'university', 'college', 'classroom', 'homework', 'bootcamp'],
    thesis: { category: 'edtech', customer: 'consumer', motion: 'marketing', industries: ['education', 'consumer'], difficulty: 5, market: 10e9, buildDays: 8, price: 15, grossMargin: 0.75, viral: 0.3, regulatory: 0.25, skills: ['product', 'marketing', 'design'], idealCustomer: 'students at USF, Dallas College and SMU Southwestern, and their parents' },
    venues: ['university', 'cafe', 'retail', 'park'],
    roles: ['student', 'professor', 'customer', 'resident'],
    regulators: ['FERPA', 'school district procurement', 'kids privacy (COPPA)'],
    risks: ['seasonality', 'students do not pay', 'slow schools'],
    unlocks: [{ id: 'campus_pilot', name: 'Campus pilot', blurb: 'A whole department uses it.', mrr: 3_000, hype: 8 }],
    items: ['laptop_air', 'book_engineering'],
    challenges: [
      T('talk_to', 'Interview two students', 'Talk to students on campus or in cafes.', { role: 'student', n: 2 }),
      T('talk_to', 'Pitch a professor', 'Find a professor on campus.', { role: 'professor', place: 'university' }),
      T('ship', 'Ship the study app', 'Build v1 in Claude Code.', { n: 1 }),
      T('users', 'Get 60 students', 'Post, demo, launch.', { n: 60, needsProduct: true }),
      T('post', 'Post a study tip on X', 'Post from the phone.', { n: 1 }),
      T('campaign', 'Run a back-to-school campaign', 'Buy ads from the phone.', { n: 1, needsProduct: true }),
    ],
  },
  {
    id: 'food',
    name: 'Food / restaurant',
    blurb: 'Kitchens, delivery, food brands.',
    words: ['food', 'restaurant', 'kitchen', 'chef', 'meal', 'coffee', 'cafe', 'bakery', 'burrito', 'grocery', 'snack', 'drink', 'beverage', 'catering', 'pizza', 'taco', 'boba', 'ghost kitchen'],
    thesis: { category: 'food', customer: 'consumer', motion: 'marketing', industries: ['food', 'delivery', 'retail'], difficulty: 5, market: 10e9, buildDays: 6, price: 18, grossMargin: 0.35, viral: 0.3, regulatory: 0.35, skills: ['marketing', 'finance', 'leadership'], idealCustomer: 'hungry office workers in the Deep Ellum and Bishop Arts' },
    venues: ['restaurant', 'grocery', 'cafe', 'office'],
    roles: ['cook', 'vendor', 'customer', 'resident'],
    regulators: ['Dallas health department permits', 'food safety inspections'],
    risks: ['thin margins', 'rent', 'spoilage'],
    unlocks: [{ id: 'commercial_kitchen', name: 'Commercial kitchen', blurb: 'A shared commercial kitchen: cook at scale.', buildSpeed: 1.2, hype: 5 }],
    items: ['groceries_week', 'burrito'],
    challenges: [
      T('talk_to', 'Learn from a cook', 'Talk to a cook at a restaurant.', { role: 'cook', place: 'restaurant' }),
      T('visit', 'Scout a market stall', 'Visit a grocery or the Dallas Farmers Market.', { place: 'grocery' }),
      T('ship', 'Ship the menu and ordering', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Sell your first meal', 'Close any customer.', { n: 1, needsProduct: true }),
      T('users', 'Feed 80 people', 'Post, campaign, cater an event.', { n: 80, needsProduct: true }),
      T('attend', 'Cater an event', 'Show up at any event.', { n: 1 }),
    ],
  },
  {
    id: 'crypto',
    name: 'Crypto',
    blurb: 'Tokens, wallets, stablecoins, onchain.',
    words: ['crypto', 'blockchain', 'token', 'web3', 'nft', 'defi', 'wallet', 'stablecoin', 'bitcoin', 'ethereum', 'solana', 'onchain', 'dao', 'coin'],
    thesis: { category: 'crypto', customer: 'consumer', motion: 'community', industries: ['crypto', 'fintech'], difficulty: 6, market: 15e9, buildDays: 8, price: 10, grossMargin: 0.7, viral: 0.45, regulatory: 0.75, skills: ['engineering', 'marketing', 'fundraising'], idealCustomer: 'degens at the Deep Ellum meetups and fintech engineers' },
    venues: ['bar', 'coworking', 'bank', 'office'],
    roles: ['founder', 'investor', 'engineer', 'banker'],
    regulators: ['the SEC', 'FinCEN', 'state money transmitter laws'],
    risks: ['regulators', 'hacks', 'market cycles'],
    unlocks: [{ id: 'token_community', name: 'Community', blurb: 'A Discord that never sleeps: hype on tap.', hype: 18 }],
    items: ['laptop_pro', 'phone'],
    challenges: [
      T('attend', 'Go to a crypto meetup', 'Any event on the calendar counts.', { n: 1 }),
      T('talk_to', 'Ask a banker about stablecoins', 'Talk to a banker at a bank.', { role: 'banker', place: 'bank' }),
      T('ship', 'Ship the wallet', 'Build v1 in Claude Code.', { n: 1 }),
      T('post', 'Post on X', 'Post from the phone.', { n: 2 }),
      T('users', 'Get 150 wallets', 'Community, posts, a campaign.', { n: 150, needsProduct: true }),
      T('raise', 'Raise $500K', 'Crypto funds move fast. So should you.', { n: 500_000 }),
    ],
  },
  {
    id: 'saas',
    name: 'B2B SaaS',
    blurb: 'Software businesses pay for every month.',
    words: ['saas', 'b2b', 'software for', 'crm', 'workflow', 'dashboard', 'platform', 'enterprise', 'compliance', 'logistics', 'hr', 'recruiting', 'sales tool', 'analytics', 'scheduling'],
    thesis: { category: 'B2B SaaS', customer: 'enterprise', motion: 'sales', industries: ['saas', 'enterprise'], difficulty: 5, market: 20e9, buildDays: 12, price: 2_500, grossMargin: 0.8, viral: 0.1, regulatory: 0.15, skills: ['sales', 'engineering', 'product'], idealCustomer: 'managers at mid-size companies in the Deep Ellum and Downtown' },
    venues: ['office', 'coworking', 'expo', 'cafe'],
    roles: ['manager', 'executive', 'engineer', 'founder'],
    regulators: ['SOC 2', 'data privacy (CCPA)'],
    risks: ['long sales cycles', 'big incumbents'],
    unlocks: [{ id: 'enterprise_logo', name: 'Enterprise logo', blurb: 'A household name signs: everyone else follows.', mrr: 8_000, hype: 10 }],
    items: ['laptop_pro', 'suit'],
    challenges: [
      T('talk_to', 'Interview a manager', 'Ask a manager at an office about their pain.', { role: 'manager', place: 'office' }),
      T('ship', 'Ship the MVP', 'Build v1 in Claude Code.', { n: 1 }),
      T('sell', 'Close a design partner', 'Sell to a manager or executive.', { n: 1, needsProduct: true }),
      T('attend', 'Work a conference', 'Any event on the calendar counts.', { n: 1 }),
      T('mrr', 'Reach $5K MRR', 'Close more customers.', { n: 5_000, needsProduct: true }),
      T('hire', 'Hire an account executive', 'Hire a salesperson.', { n: 1 }),
    ],
  },
]

// neg: character-based haggles (server/negotiate.ts), in every archetype's pool: the rent one early,
// the salary one right after its first hire, the contract one right after its first sale.
const NEGOTIATIONS: ChallengeTemplate[] = [
  T('do', 'Get your rent 20% under list', 'DM two landlords on Zillow and play them off each other.', { event: 'neg_rent20' }),
  T('do', 'Hire an engineer under their ask', 'Haggle the salary before they sign.', { event: 'neg_hire_under' }),
  T('do', 'Close a customer above list', 'Hold your price; trade terms, not discounts.', { event: 'neg_close_above', needsProduct: true }),
]
for (const a of ARCHETYPES) {
  const after = (type: GoalType) => {
    const i = a.challenges.findIndex((t) => t.type === type)
    return i < 0 ? a.challenges.length : i + 1
  }
  a.challenges.splice(1, 0, NEGOTIATIONS[0]!)
  a.challenges.splice(after('hire'), 0, NEGOTIATIONS[1]!)
  a.challenges.splice(after('sell'), 0, NEGOTIATIONS[2]!)
}

const BY_ID = new Map(ARCHETYPES.map((a) => [a.id, a]))
export const archetypeOf = (id: string | undefined | null): Archetype => BY_ID.get(id ?? '') ?? BY_ID.get('saas')!
export const ARCHETYPE_IDS = ARCHETYPES.map((a) => a.id)

/** Picks the archetype an idea's words point to most. */
export function classifyIdea(text: string): string {
  const t = ` ${text.toLowerCase()} `
  let best = 'saas'
  let bestScore = 0
  for (const a of ARCHETYPES) {
    let score = 0
    for (const w of a.words) if (t.includes(w)) score += w.trim().length > 4 ? 2 : 1
    if (score > bestScore) {
      best = a.id
      bestScore = score
    }
  }
  return best
}

/** One-tap ideas for the flight in. */
export const IDEA_CHIPS: { text: string; archetype: string }[] = [
  { text: 'Drones that inspect the Trinity River Bridge', archetype: 'drones' },
  { text: 'An AI agent that does your taxes', archetype: 'ai_agents' },
  { text: 'Software that wins City Hall contracts', archetype: 'govtech' },
  { text: 'Cash-flow autopilot for restaurants', archetype: 'fintech' },
  { text: 'Autonomous patrol boats for the Navy', archetype: 'defense' },
  { text: 'VR open houses for Dallas apartments', archetype: 'vr' },
  { text: 'A marketplace for Bishop Arts street vendors', archetype: 'marketplace' },
  { text: 'A run club app that finds you a cofounder', archetype: 'consumer_social' },
]

/** The company's live unlocks, with their effects. */
export const unlocksOf = (archetype: string, ids: readonly string[]): Unlock[] => archetypeOf(archetype).unlocks.filter((u) => ids.includes(u.id))

/** A challenge from a template, stamped for a day. */
export function fromTemplate(t: ChallengeTemplate, day: number, have: number, reward: Challenge['reward'], by: Challenge['by'] = 'rules'): Challenge {
  return { id: Math.random().toString(36).slice(2, 10), type: t.type, title: t.title, how: t.how, role: t.role, place: t.place, item: t.item, event: t.event, n: t.n ?? 1, have, reward, by, day } // neg: event
}
