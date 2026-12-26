// Set pieces: after the first hour, each kind of company has a chain of real scenes in real
// places (City Hall's procurement office, Pier 70's workshops, YC's office hours, a sponsor
// bank, SMU Southwestern), plus fundraising (partner meetings in VC offices, YC Demo Day), culture (an
// offsite at Ocean Beach, a launch party at The Battery), the IPO road show and an acquisition
// offer. A scene is a place, a person and a short conversation the model judges (or a decision);
// the server's rules decide the outcome and pay a quick reward. A scene with no place is done from
// the phone (a Show HN post, a post on X, a Product Hunt launch), judged the same way.

import type { Building } from './city'
import { ECON } from './economy'
import type { Company, Player } from '../../shared/model'

export interface ScenePlace {
  /** A building id (any floor, unless `floor` is given)... */
  building?: string
  floor?: number
  /** ...or any building of a place group or kind (archetypes.ts PLACE_GROUPS). */
  group?: string
  label: string
}

/** What a scene pays when it goes well (or what a choice does). Money goes to the company. */
export interface Effect {
  cash?: number
  /** A contract: one more business customer at this much a month. */
  contract?: number
  users?: number
  hype?: number
  morale?: number
  xp?: number
  unlock?: string
  /** A term sheet from the person: dollars at the fair post-money (the negotiation module haggles it). */
  termSheet?: number
  fraud?: number
}

export interface SceneDef {
  id: string
  /** Six words at most. */
  title: string
  /** One line. */
  how: string
  /** Where it happens; absent for one done from the phone (`via` names where). */
  place?: ScenePlace
  via?: string
  /** Who they are, in a few words: "the procurement officer"; `role` picks their face and name. */
  person: string
  role: string
  /** Their situation and what they want, for the model. */
  brief: string
  /** What a strong answer shows. */
  rubric: string
  /** Player messages before the verdict (a decision is one). */
  turns: number
  /** Score (0-100) to pass. */
  pass: number
  /** What they say first. */
  opener: string
  /** Real seconds to answer in (Demo Day's two minutes). */
  seconds?: number
  /** A decision: the player picks one; no verdict, the choice's effect applies. */
  choices?: { label: string; effect: Effect; line: string }[]
  reward: Effect
  /** One line said on a pass. */
  win: string
  /** Game hours before another try after a fail. */
  retryHours: number
}

export interface ChainDef {
  id: string
  name: string
  archetypes: string[]
  scenes: SceneDef[]
}

const S = (s: Omit<SceneDef, 'retryHours'> & { retryHours?: number }): SceneDef => ({ retryHours: 6, ...s })

export const CHAINS: ChainDef[] = [
  {
    id: 'city_rfp',
    name: 'Win a City Hall contract',
    archetypes: ['govtech'],
    scenes: [
      S({ id: 'rfp_find', title: 'Find the open RFP', how: 'Ask the procurement clerk at City Hall.', place: { building: 'city_hall', label: 'City Hall procurement' }, person: 'a procurement clerk at City Hall', role: 'clerk', brief: 'You know every open Request for Proposals. One fits this company and closes in two weeks. Explain it if they say clearly what they sell and to which department.', rubric: 'Says plainly what they sell, which department it helps, and asks a useful question about the RFP.', turns: 1, pass: 35, opener: 'Procurement counter. Which RFP are you here about?', reward: { xp: 40, cash: 300 }, win: 'Here it is: RFP 26-114, closing in two weeks. Don’t forget the insurance forms.' }),
      S({ id: 'rfp_draft', title: 'Draft the proposal', how: 'A GovTech advisor at SHACK15 tears it apart.', place: { building: 'founder_club', floor: 1, label: 'Founder Club' }, person: 'a former city CIO who advises GovTech founders, at the Founder Club', role: 'executive', brief: 'They describe their draft proposal. Push on price, references, security and how they support the city at 2am. Blunt and useful.', rubric: 'A real price, a pilot scope, a timeline, references (or a plan for them), security and support.', turns: 2, pass: 55, opener: 'Show me the proposal. What are you charging the city, and for what exactly?', reward: { xp: 60, hype: 4 }, win: 'That’s a proposal a city can sign. Submit it.' }),
      S({ id: 'rfp_present', title: 'Present to procurement', how: 'Pitch the selection panel at City Hall.', place: { building: 'city_hall', label: 'City Hall procurement' }, person: 'the RFP selection panel chair at City Hall', role: 'official', brief: 'You chair the panel. Ask pointed questions from the company’s TRUE numbers: customers, team size, cash, what happens if it goes under. Score fairly.', rubric: 'Specific answers that match the true numbers, a credible support plan, honesty about risks.', turns: 2, pass: 60, opener: 'You have ten minutes. Why should the City of Dallas bet on a company your size?', reward: { contract: 12_000, hype: 10, xp: 100, unlock: 'city_contract' }, win: 'The panel recommends award. The contract’s yours.', retryHours: 12 }),
    ],
  },
  {
    id: 'navy_pilot',
    name: 'Land a defense pilot',
    archetypes: ['defense'],
    scenes: [
      S({ id: 'def_proto', title: 'Prototype at the Makerspace', how: 'Work it through with the shop lead at the Makerspace.', place: { building: 'maker_shop', label: 'Makerspace' }, person: 'the workshop lead at the Makerspace, an ex-shop machinist', role: 'engineer', brief: 'You help founders build hardware. Ask what it has to survive (salt, vibration, jamming) and what they test first.', rubric: 'A concrete prototype, a test plan, the hard environment named.', turns: 1, pass: 40, opener: 'Bench three is free. What are we building, and what’s going to try to break it?', reward: { xp: 50, cash: 500 }, win: 'It held up in the tank. Take it to the program office.' }),
      S({ id: 'def_pitch', title: 'Pitch the program office', how: 'Meet the program officer at the Texas Military Department.', place: { building: 'army_office', group: 'office', label: 'Texas Military Department' }, person: 'a program officer taking meetings at the Texas Military Department', role: 'official', brief: 'You fund pilots under an OTA. Ask what mission problem it solves, how fast they can field it, and the unit price. You dislike hype.', rubric: 'A mission problem, a fielding timeline, a unit price, no hype.', turns: 2, pass: 55, opener: 'I have thirty minutes and a stack of decks. What mission does this solve?', reward: { xp: 80, hype: 6 }, win: 'I can fund a pilot. It has to clear a security review first.' }),
      S({ id: 'def_security', title: 'Pass the security review', how: 'Answer the security officer at the Texas Military Department.', place: { building: 'army_office', group: 'office', label: 'Texas Military Department' }, person: 'a security review officer', role: 'officer', brief: 'You check foreign ownership, who can touch the data, export controls (ITAR) and the supply chain. Probe their real investors and team.', rubric: 'Clear answers on investors, data access, ITAR and suppliers; nothing hidden.', turns: 2, pass: 60, opener: 'Before anything ships: who owns this company, and who can touch the data?', reward: { xp: 80 }, win: 'Cleared. Go sign the pilot terms.', retryHours: 12 }),
      S({ id: 'def_terms', title: 'Choose the pilot terms', how: 'Pick the pilot deal at the Texas Military Department.', place: { building: 'army_office', group: 'office', label: 'Texas Military Department' }, person: 'the program officer', role: 'official', brief: 'You offer two pilot structures.', rubric: '', turns: 1, pass: 0, opener: 'Two options: $25K a month and you keep the IP, or $40K a month with a two-year exclusive.', choices: [
        { label: '$25K a month, keep the IP', effect: { contract: 25_000, unlock: 'defense_rfp', hype: 8 }, line: 'Good. You keep what you build. The pilot starts Monday.' },
        { label: '$40K a month, two-year exclusive', effect: { contract: 40_000, unlock: 'defense_rfp', hype: 4, morale: -5 }, line: 'Done. You’re ours for two years. The team won’t love that.' },
      ], reward: {}, win: '' }),
    ],
  },
  {
    id: 'pier70_demo',
    name: 'Prototype to port demo',
    archetypes: ['drones', 'hardware', 'climate'],
    scenes: [
      S({ id: 'hw_proto', title: 'Prototype at the Makerspace', how: 'Build it with the shop lead at the Makerspace.', place: { building: 'maker_shop', label: 'Makerspace' }, person: 'the workshop lead at the Makerspace', role: 'engineer', brief: 'You run the shared workshop. Ask what the prototype does, what it’s made of and what fails first.', rubric: 'A specific build, materials, the failure they expect and how they’ll test it.', turns: 1, pass: 40, opener: 'Welcome to the shop. What are we making, and what fails first?', reward: { xp: 50, cash: 500 }, win: 'It works on the bench. Now show someone who’d buy it.' }),
      S({ id: 'hw_port', title: 'Demo it at the port', how: 'Show an operations manager at a Port warehouse.', place: { group: 'port', label: 'Port of Dallas' }, person: 'an operations manager at the Port of Dallas', role: 'manager', brief: 'You run cranes and warehouses. You care about downtime, safety and union rules. Ask what it saves per week and what it costs.', rubric: 'A saving in hours or dollars, a price, safety, and how workers use it.', turns: 2, pass: 55, opener: 'Ten minutes before the next ship. What does it save me?', reward: { contract: 6_000, xp: 80, hype: 6 }, win: 'Leave one here for a month. If it works, we buy ten.' }),
      S({ id: 'hw_signoff', title: 'Get the safety sign-off', how: 'Clear it with a permits official at City Hall.', place: { building: 'city_hall', label: 'City Hall permits' }, person: 'a permits official at City Hall', role: 'official', brief: 'You sign off on equipment used in public (airspace for drones, emissions for energy). Ask about certification, insurance and incidents.', rubric: 'Certification, insurance, an incident plan.', turns: 2, pass: 55, opener: 'Permits. What do you want to run, where, and what happens when it fails?', reward: { xp: 60, unlock: 'drone_lab' }, win: 'Signed off. You can deploy citywide.' }),
    ],
  },
  {
    id: 'sponsor_bank',
    name: 'Sponsor bank and compliance',
    archetypes: ['fintech', 'crypto'],
    scenes: [
      S({ id: 'fin_bank', title: 'Find a sponsor bank', how: 'Pitch a bank’s partnerships lead.', place: { group: 'bank', label: 'A bank' }, person: 'the partnerships lead at a sponsor bank', role: 'banker', brief: 'You sponsor fintech programs. Ask about volumes, fraud losses, who the users are and how they make money. Conservative.', rubric: 'Expected volumes, a fraud plan, the users, the revenue model.', turns: 2, pass: 55, opener: 'We sponsor three programs a year. Why should yours be one?', reward: { xp: 70, hype: 4 }, win: 'We’re interested. Compliance will want a word.' }),
      S({ id: 'fin_compliance', title: 'Pass the compliance check', how: 'Answer the bank’s compliance officer.', place: { group: 'bank', label: 'A bank' }, person: 'the bank’s chief compliance officer', role: 'banker', brief: 'You check KYC, AML monitoring, money transmitter licences and complaints. Probe the company’s real state; a lie is fatal.', rubric: 'A KYC and AML plan, licensing, complaints handling, honesty.', turns: 2, pass: 60, opener: 'Walk me through how you know your customers, and what you do when one launders money.', reward: { xp: 80, unlock: 'bank_partner' }, win: 'Approved. You can move money.', retryHours: 12 }),
      S({ id: 'fin_terms', title: 'Pick the program terms', how: 'Choose how the bank shares revenue.', place: { group: 'bank', label: 'A bank' }, person: 'the partnerships lead', role: 'banker', brief: 'You offer two revenue shares.', rubric: '', turns: 1, pass: 0, opener: 'Two ways to do this: we take 30% of interchange and you launch next week, or 15% if you hold a $50K reserve with us.', choices: [
        { label: '30% share, launch next week', effect: { contract: 8_000, hype: 6 }, line: 'Launching next week. Welcome aboard.' },
        { label: '15% share, $50K reserve', effect: { cash: -50_000, contract: 14_000 }, line: 'Reserve’s in. Better economics for you.' },
      ], reward: {}, win: '' }),
    ],
  },
  {
    id: 'yc_launch',
    name: 'YC office hours to launch',
    archetypes: ['devtools', 'ai_agents', 'saas', 'agency', 'edtech'],
    scenes: [
      S({ id: 'yc_hours', title: 'YC office hours', how: 'Get a partner’s critique at Y Combinator.', place: { building: 'why_combinator', label: 'The DEC Network' }, person: 'a The DEC Network partner holding office hours', role: 'partner', brief: 'Blunt office hours. Push on whether users actually want it, what the one metric is, and whether they’re building or just talking. Use their TRUE numbers.', rubric: 'Talks about users and one metric, takes the critique, names a next step.', turns: 2, pass: 55, opener: 'Fifteen minutes. How many people used it this week, and how do you know they love it?', reward: { xp: 80, hype: 6 }, win: 'Good. Now launch it on Hacker News and see what they say.' }),
      S({ id: 'yc_hn', title: 'Launch on Hacker News', how: 'Write your Show HN post.', via: 'Hacker News', person: 'the Hacker News front page', role: 'engineer', brief: 'You are the Hacker News crowd reading a Show HN post. You love technical substance and honesty; you hate marketing speak. React as the top comment.', rubric: 'A plain title, what it does, how it works, an honest limitation, a link to try it.', turns: 1, pass: 55, opener: 'Show HN: … (a title, then a few lines on what it does and how it works)', reward: { users: 300, hype: 10, xp: 80 }, win: 'Front page. The comments are mostly kind.' }),
      S({ id: 'yc_dinner', title: 'Demo at the partner dinner', how: 'Demo to the cohort at The DEC Network’s partner dinner.', place: { building: 'why_combinator', label: 'The DEC Network' }, person: 'a founder from the cohort at the partner dinner', role: 'founder', brief: 'A sharp founder in the batch. React to a short demo; ask the one question everyone asks.', rubric: 'A crisp demo line, a real user story, a number.', turns: 1, pass: 50, opener: 'Thirty seconds, go. What did you ship this week?', reward: { users: 150, xp: 60, termSheet: 500_000 }, win: 'A partner in the room wants to invest: there’s a term sheet in your offers.' }),
    ],
  },
  {
    id: 'viral',
    name: 'Go viral',
    archetypes: ['consumer_social', 'marketplace', 'vr', 'food'],
    scenes: [
      S({ id: 'vir_post', title: 'Have a viral moment', how: 'Post something sharp about it on X.', via: 'X', person: 'the timeline on X', role: 'marketer', brief: 'You are the X timeline. A post goes viral when it is specific, funny or surprising and shows the product. React as the top quote-post.', rubric: 'Short, specific, a hook, shows the product, no corporate voice.', turns: 1, pass: 60, opener: 'What’s happening? (one post, under 280 characters)', reward: { users: 200, hype: 12, xp: 60 }, win: 'It took off. A creator wants to meet.' }),
      S({ id: 'vir_creator', title: 'Meet the creator', how: 'Meet the creator at Klyde Warren Park.', place: { building: 'zilker_club', label: 'Klyde Warren Park' }, person: 'a creator with two million followers, at Klyde Warren Park', role: 'marketer', brief: 'You only post what your audience will love. Ask why your followers would care, what’s in it for you, and whether it’s real.', rubric: 'Why the audience cares, an honest offer, the product shown.', turns: 2, pass: 55, opener: 'My DMs are full of founders. Why would my followers care about yours?', reward: { users: 800, hype: 10, xp: 70 }, win: 'I’ll post it Thursday. Be ready for the traffic.' }),
      S({ id: 'vir_ph', title: 'Win Product Hunt day', how: 'Write your Product Hunt launch.', via: 'Product Hunt', person: 'Product Hunt voters', role: 'founder', brief: 'You are Product Hunt on launch day. You upvote clear taglines, a great first comment from the maker, and something you can try now.', rubric: 'A tagline, what it does, who it’s for, a maker’s note, an offer to try it.', turns: 1, pass: 55, opener: 'Tagline and maker’s first comment:', reward: { users: 600, hype: 12, xp: 80, termSheet: 750_000 }, win: 'Product of the Day. An investor wants in: check your offers.' }),
    ],
  },
  {
    id: 'ucsf_pilot',
    name: 'Run a SMU Southwestern pilot',
    archetypes: ['health'],
    scenes: [
      S({ id: 'hl_nurse', title: 'Shadow a Baylor nurse', how: 'Ask a charge nurse at Baylor University Medical Center about the shift.', place: { building: 'hospital', label: 'Baylor University Medical Center' }, person: 'a charge nurse at Baylor University Medical Center', role: 'nurse', brief: 'You run a busy ward. Tell them what actually wastes your time if they ask good questions.', rubric: 'Good questions about the workflow, listening, no pitch.', turns: 1, pass: 40, opener: 'I have five minutes between rounds. What do you want to know?', reward: { xp: 50 }, win: 'Fix the handoff notes and I’ll get you in front of the chair.' }),
      S({ id: 'hl_chair', title: 'Pitch the department chair', how: 'Pitch the chair of medicine at Baylor.', place: { building: 'hospital', label: 'Baylor University Medical Center' }, person: 'the chair of the department of medicine at Baylor University Medical Center', role: 'doctor', brief: 'You approve pilots. Ask about patient safety, evidence and cost. Skeptical of startups.', rubric: 'Patient safety, evidence or a study design, cost, the nurse’s problem.', turns: 2, pass: 55, opener: 'Every month someone promises to fix our workflows. What’s the evidence yours is safe?', reward: { xp: 80, hype: 6 }, win: 'One ward, if it clears the IRB and HIPAA review.' }),
      S({ id: 'hl_irb', title: 'Clear the IRB and HIPAA', how: 'Answer the review board at Baylor.', place: { building: 'hospital', label: 'Baylor University Medical Center' }, person: 'the chair of the IRB and HIPAA review at Baylor University Medical Center', role: 'doctor', brief: 'You review data handling, consent, PHI storage and BAAs. Probe hard.', rubric: 'Consent, PHI storage, a BAA, access controls.', turns: 2, pass: 60, opener: 'Where does patient data live, who can see it, and what did patients agree to?', reward: { contract: 10_000, unlock: 'clinical_pilot', hype: 8, xp: 100 }, win: 'Approved. The pilot starts next week.', retryHours: 12 }),
    ],
  },
]

const BY_ARCHETYPE = new Map<string, ChainDef>()
for (const c of CHAINS) for (const a of c.archetypes) BY_ARCHETYPE.set(a, c)
export const chainFor = (archetype: string): ChainDef => BY_ARCHETYPE.get(archetype) ?? CHAINS.find((c) => c.id === 'yc_launch')!
export const chainById = (id: string) => CHAINS.find((c) => c.id === id)

// ---------------------------------------------------------------- fundraising, the IPO, an exit

export const PARTNER_MEETING: SceneDef = S({ id: 'partner', title: 'Partner meeting', how: 'Pitch the partners in their office.', place: { group: 'vc_firm', label: 'A VC office' }, person: 'a general partner at this venture firm, in the glass pitch room', role: 'investor', brief: 'You lead rounds. Ask three pointed questions straight from the company’s TRUE numbers (growth, revenue, what the money buys, why now, competition). A lie about the numbers kills the deal.', rubric: 'Honest, specific answers that match the true numbers, and a clear use of the money.', turns: 3, pass: 60, opener: 'Thanks for coming in. Start with the numbers: what does growth look like?', reward: { termSheet: -1, xp: 120 }, win: 'We’d like to lead. The term sheet is in your offers: negotiate it.', retryHours: 24 })

export const DEMO_DAY: SceneDef = S({ id: 'demo_day', title: 'Pitch Demo Day', how: 'Two minutes on the Demo Day stage at The DEC Network.', place: { building: 'why_combinator', label: 'Demo Day stage at The DEC Network' }, person: 'the Demo Day room of investors', role: 'investor', brief: 'You are a room of investors hearing two-minute pitches. Judge clarity, traction from the TRUE numbers, and ambition. React as the room.', rubric: 'What it is in one line, real traction, why now, the ask.', turns: 1, pass: 50, seconds: 120, opener: 'You’re up. Two minutes, starting now.', reward: { hype: 15, xp: 150 }, win: 'The room liked it: investors are asking for meetings.', retryHours: 0 })

export const ROADSHOW: SceneDef[] = [
  S({ id: 'road_1', title: 'Road show: the bankers', how: 'Walk the underwriters through the story at the exchange.', place: { building: 'ltse', label: 'Dallas Stock Exchange' }, person: 'the lead underwriter', role: 'banker', brief: 'You price IPOs. Ask about durable growth, margins and what could go wrong in the next four quarters.', rubric: 'Durable growth, margins, risks owned.', turns: 2, pass: 55, opener: 'Institutional buyers want one thing: will you hit your numbers for four quarters?', reward: { xp: 120 }, win: 'We can sell this. Two more meetings.' }),
  S({ id: 'road_2', title: 'Road show: a growth fund', how: 'Meet a crossover fund partner in a VC office.', place: { group: 'vc_firm', label: 'A VC office' }, person: 'a crossover fund partner', role: 'investor', brief: 'You buy big blocks in IPOs. Ask about competition, the moat and the founders’ plans after the lockup.', rubric: 'A moat, the competitive picture, commitment after the lockup.', turns: 2, pass: 55, opener: 'We’d take a big block. Why won’t a bigger company crush you in two years?', reward: { xp: 120 }, win: 'We’re in for a large allocation.' }),
  S({ id: 'road_3', title: 'Road show: the American Airlines Center suite', how: 'Close the big buyers in the American Airlines Center suite.', place: { building: 'arena', floor: 1, label: 'American Airlines Center suite' }, person: 'a pension fund CIO in the American Airlines Center suite', role: 'executive', brief: 'You manage a pension. Ask about governance, the board and how they treat shareholders.', rubric: 'Governance, an independent board, respect for shareholders.', turns: 2, pass: 55, opener: 'Nice view. I manage teachers’ pensions: why should they own you for ten years?', reward: { xp: 120 }, win: 'The book is covered. Go price it at the exchange.' }),
]

/** Pricing day: what the IPO raises (a share of the valuation) and how the first trade goes. */
export const PRICING: SceneDef = S({ id: 'pricing', title: 'Price the IPO', how: 'Set the price with the bankers at the exchange.', place: { building: 'ltse', label: 'Dallas Stock Exchange' }, person: 'the lead underwriter', role: 'banker', brief: 'You set the IPO price.', rubric: '', turns: 1, pass: 0, opener: 'The book is ten times covered. Price it low and it pops; price it high and you raise more, if it holds.', choices: [
  { label: 'Price low: a big first-day pop', effect: { hype: 15 }, line: 'Low it is. Expect a pop at the open.' },
  { label: 'Price in the range', effect: { hype: 8 }, line: 'Right in the range. Clean.' },
  { label: 'Price high: raise the most', effect: { hype: -5 }, line: 'High. If it holds, you leave nothing on the table.' },
], reward: {}, win: '' })
/** What each pricing choice raises (share of the valuation) and the first day's move. */
export const PRICE_TERMS = [{ raise: 0.12, pop: 0.38 }, { raise: 0.15, pop: 0.12 }, { raise: 0.18, pop: -0.08 }] as const

export const ACQUISITION: SceneDef = S({ id: 'acquire', title: 'Negotiate the acquisition', how: 'Meet their corp dev head in the American Airlines Center suite.', place: { building: 'arena', floor: 1, label: 'American Airlines Center suite' }, person: 'the head of corporate development at the buyer', role: 'executive', brief: 'You want to buy this company cheaply. Push back on price; concede only to strong arguments about strategic value, competing interest or growth.', rubric: 'Strategic value to the buyer, a competing option, growth that justifies a premium.', turns: 2, pass: 55, opener: 'We like what you’ve built, and our offer is on the table. Why should we pay more?', reward: { xp: 150 }, win: 'Fine. We’ll improve the offer.', retryHours: 0 })

/** Big-tech buyers, by archetype (an offer comes once a company is big enough). */
export const ACQUIRERS: Record<string, string> = { defense: 'Anduril', govtech: 'Salesforce', fintech: 'Stripe', crypto: 'Coinbase', devtools: 'GitHub', ai_agents: 'OpenAI', saas: 'Salesforce', agency: 'Accenture', consumer_social: 'Meta', marketplace: 'DoorDash', vr: 'Meta', health: 'Epic', edtech: 'Duolingo', food: 'DoorDash', drones: 'Zipline', hardware: 'Tesla', climate: 'Tesla' }
/** A buyer calls when the company is worth this much (economy.ts, with a revenue floor too). */
export const ACQUIRE_AT = ECON.acquire.at

/** The follow-up questions a scene's person asks when the model is away, one per later turn. */
export const ASKS: Record<string, string[]> = {
  rfp_draft: ['And references? Who vouches for you, and how do you handle security and a 2am outage?'],
  rfp_present: ['What happens to the city’s data and the service if you go under?'],
  def_pitch: ['How fast can you field it, and what does each unit cost?'],
  def_security: ['Any foreign investors? And where do your parts come from?'],
  hw_port: ['What does it cost, and how do my crews use it safely?'],
  hw_signoff: ['Is it certified and insured? What’s your incident plan?'],
  fin_bank: ['What fraud losses do you expect, and how do you make money?'],
  fin_compliance: ['Which licences do you hold, and how do you handle complaints?'],
  yc_hours: ['What’s the one metric you’d bet the company on, and what will you do this week to move it?'],
  vir_creator: ['What’s in it for me, and can my followers try it today?'],
  hl_chair: ['How would you measure that it works, and what does it cost the hospital?'],
  hl_irb: ['Do you sign a BAA? Who has access to the records?'],
  partner: ['What does this round buy, and how much faster does revenue grow?', 'Why now, and who else is going after this?'],
  road_1: ['What are your margins, and what could make you miss a quarter?'],
  road_2: ['And after the lockup: are you staying?'],
  road_3: ['Who’s on your board, and how independent are they?'],
  acquire: ['If we walk, what’s your other option?'],
}

/** Every scene by id. */
const ALL = new Map<string, SceneDef>()
for (const s of [...CHAINS.flatMap((c) => c.scenes), PARTNER_MEETING, DEMO_DAY, ...ROADSHOW, PRICING, ACQUISITION]) ALL.set(s.id, s)
export const sceneById = (id: string) => ALL.get(id)

// ---------------------------------------------------------------- culture and the office

export type CultureKind = 'offsite' | 'party'
export const CULTURE: Record<CultureKind, { title: string; how: string; place: ScenePlace; perHead: number; fixed: number; morale: number; hype: number; days: number }> = {
  offsite: { title: 'Offsite at Klyde Warren Park', how: 'A day at North Dallas, a dip in White Rock Lake, the roadmap on a napkin.', place: { building: 'zilker_club', label: 'The Rustic, Klyde Warren Park' }, perHead: 150, fixed: 0, morale: 15, hype: 0, days: 7 },
  party: { title: 'Launch party at The Belmont', how: 'Drinks for the team and everyone who helped.', place: { building: 'the_belmont', label: 'The Belmont' }, perHead: 200, fixed: 2_000, morale: 8, hype: 10, days: 7 },
}
export const cultureCost = (kind: CultureKind, team: number) => CULTURE[kind].fixed + CULTURE[kind].perHead * team

/** Office tiers, from a desk in a hacker house to the top of Bank of America Plaza. */
export const OFFICE_TIERS = ['No office', 'Hacker house desk', 'Coworking', 'Loft', 'Tower floor', 'Bank of America Plaza top floor'] as const
/** How to reach the next tier, in a few words. */
export const NEXT_TIER = ['Live in a hacker house, or lease a desk', 'Lease a small suite or a coworking desk', 'Lease a loft or a medium suite', 'Lease a whole floor in a tower', 'Lease the top floor of Bank of America Plaza', ''] as const

/** Where a company works: its office's tier (the best of its suites). */
export function officeTier(c: Company, founders: Player[], unit: (id: string) => { building: string; size: string } | undefined, building: (id: string) => Building | undefined): number {
  let best = 0
  for (const id of [c.office, ...(c.extraOffices ?? [])]) {
    if (!id) continue
    const u = unit(id)
    const b = u ? building(u.building) : undefined
    if (!u || !b) continue
    const t = b.id === 'sellforce_tower' ? 5 : u.size === 'suite_floor' && b.floors > 12 ? 4 : b.kind === 'startup_loft' || u.size === 'suite_medium' || u.size === 'suite_floor' ? 3 : 2
    best = Math.max(best, t)
  }
  if (best) return best
  if (founders.some((p) => !!p.memberships.desk_day || !!p.memberships.desk_month)) return 2
  if (founders.some((p) => p.home && building(p.home.split(':')[1]!)?.kind === 'hacker_house')) return 1
  return 0
}
