// The AI rival startups' founders: fictional people running fictional companies across the city's
// archetypes. Shared by the page and the server, so `rv|<n>` is the same person everywhere: their
// name, face, company and where they hang out. The server decides what each company does each day.

export interface RivalDef {
  founder: string
  company: string
  oneLiner: string
  archetype: string
  /** Neighbourhood id (geo.ts DISTRICTS) they live and work in. */
  hood: string
  /** How they play: raise and post, sue and poach, build and partner, or hustle. */
  style: 'hype' | 'aggressive' | 'careful' | 'scrappy'
  quirk: string
}

export const RIVAL_DEFS: RivalDef[] = [
  { founder: 'Mara Okonkwo', company: 'Quorum', oneLiner: 'AI agents that run your back office', archetype: 'ai_agents', hood: 'deepellum', style: 'hype', quirk: 'answers every question with a demo' },
  { founder: 'Theo Lindqvist', company: 'Patchwork', oneLiner: 'CI that writes its own tests', archetype: 'devtools', hood: 'bishoparts', style: 'careful', quirk: 'still ships on Fridays' },
  { founder: 'Priya Raman', company: 'Ledgerline', oneLiner: 'Corporate cards for restaurants', archetype: 'fintech', hood: 'downtown', style: 'aggressive', quirk: 'quotes her burn multiple unprompted' },
  { founder: 'Diego Alvarez', company: 'Skyhaul', oneLiner: 'Drone delivery for hospital labs', archetype: 'drones', hood: 'trinitygrove', style: 'scrappy', quirk: 'flies a prototype in every meeting' },
  { founder: 'Hana Sato', company: 'Bramble', oneLiner: 'Group chats for run clubs', archetype: 'consumer_social', hood: 'uptown', style: 'hype', quirk: 'has run every Midnight Runners route' },
  { founder: 'Owen Brightwater', company: 'Civic Stack', oneLiner: 'Building permits in a week, not a year', archetype: 'govtech', hood: 'eastdallas', style: 'careful', quirk: 'knows every clerk at City Hall by name' },
  { founder: 'Zara Haddad', company: 'Kiln', oneLiner: 'A desktop 3D printer for metal', archetype: 'hardware', hood: 'trinitygrove', style: 'scrappy', quirk: 'carries a printed titanium spork' },
  { founder: 'Felix Moreau', company: 'Plateful', oneLiner: 'Ghost kitchens run by robot arms', archetype: 'food', hood: 'bishoparts', style: 'aggressive', quirk: 'brings samples nobody asked for' },
  { founder: 'Ines Ortega', company: 'Tidewater', oneLiner: 'Swappable batteries for harbor tugboats', archetype: 'climate', hood: 'lovefield', style: 'careful', quirk: 'measures everything in tons of CO2' },
  { founder: 'Kofi Mensah', company: 'Sentinel Works', oneLiner: 'Counter-drone radar for ports and stadiums', archetype: 'defense', hood: 'highlandpark', style: 'aggressive', quirk: 'never says who the customer is' },
  { founder: 'Lena Park', company: 'Stackhouse', oneLiner: 'Scheduling software for dental clinics', archetype: 'saas', hood: 'uptown', style: 'careful', quirk: 'has a spreadsheet for her spreadsheets' },
  { founder: 'Ravi Iyer', company: 'Lumen Health', oneLiner: 'AI scribes for night-shift nurses', archetype: 'health', hood: 'cedarcrest', style: 'hype', quirk: 'used to be an ER nurse and says so' },
  { founder: 'Jae Kim', company: 'Headroom', oneLiner: 'VR rehearsal rooms for stage fright', archetype: 'vr', hood: 'lowergreenville', style: 'scrappy', quirk: 'wears the headset to coffee' },
  { founder: 'Ada Novak', company: 'Hatchery', oneLiner: 'A marketplace for used lab equipment', archetype: 'marketplace', hood: 'richardson', style: 'aggressive', quirk: 'negotiates the price of everything, including coffee' },
  { founder: 'Marcus Reyes', company: 'Classwise', oneLiner: 'AI tutors for community college', archetype: 'edtech', hood: 'whiterock', style: 'careful', quirk: 'grades your pitch out loud' },
  { founder: 'Nia Abebe', company: 'Mint & Ink', oneLiner: 'A growth agency that only takes equity', archetype: 'agency', hood: 'addison', style: 'hype', quirk: 'has a slogan for your company before you finish' },
  { founder: 'Sven Larsen', company: 'Gasless', oneLiner: 'Stablecoin payroll for remote teams', archetype: 'crypto', hood: 'plano', style: 'aggressive', quirk: 'pays for lunch in USDC' },
]

export const rivalKey = (i: number) => `rv|${i}`
export const rivalIndex = (key: string): number | null => {
  const m = /^rv\|(\d+)$/.exec(key)
  const i = m ? Number(m[1]) : NaN
  return Number.isInteger(i) && RIVAL_DEFS[i] ? i : null
}
