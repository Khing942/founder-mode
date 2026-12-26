// Place cards: walk into a place that matters and get a short card of things to do there to grow
// the startup. One table, keyed by your home, your office and building kinds. Each row says
// what it does in a few words, why it's locked ("Build first", "$2K") and how much time it skips
// ("8h", "1d"); the row that moves your objective is highlighted. Extras sit behind "More".
import { type Boost, foodBoost, restBoost, workoutBoost } from '../../shared/boosts'
import { worldTime } from '../../shared/clock'
import type { Company, Hud, Player } from '../../shared/model'
import { archetypeOf, placeMatches } from '../../worlds/sf/archetypes'
import { CULTURE, type ScenePlace } from '../../worlds/sf/chains'
import { buildCity, type Building } from '../../worlds/sf/city'
import { eventsOn } from '../../worlds/sf/events'
import { hackerHouseBlurb } from '../../worlds/sf/places'
import { buildingById } from '../../worlds/sf/regions'
import { HOME_MEAL_PRICE, ipoGaps } from '../../worlds/sf/sim'
import { itemBoost, itemDef } from '../../worlds/sf/items'
import { FOUNDER_SPOTS } from '../../worlds/sf/founder-spots'
import { spotKey } from '../where'
import { FENCE_RATE, isFence } from '../../shared/play'
import { brokeInto } from '../interact'
import { money } from '../game'
import { net } from '../net'
import { type FtaState, getUi, setUi, toast } from '../store'
import { act, openApp, skipConfirmed } from './act'
import { game } from './GameView'
import { cashOf } from './Hud'
import { openScene } from './Scene'

export interface PlaceCtx {
  me: Player
  co: Company | null
  hud: Hud | null
  fta: FtaState
  map: string
  building: Building | undefined
  kind: string
}

export interface Row {
  id: string
  title: string
  /** A few words: what it does (or worked out from the state). */
  sub: string | ((c: PlaceCtx) => string)
  /** Why it can't be done now, as a chip ("Build first"), or nothing. */
  lock?: (c: PlaceCtx) => string | null | false | undefined
  /** How much time it skips ("4h", "1d"). */
  time?: string
  /** What it moves: goal types (ship, hire, raise...) and the app it opens. */
  goals?: string[]
  /** Behind "More". */
  more?: boolean
  /** It starts a conversation with someone in one of these roles (the card shows their face). */
  who?: string[]
  run: (c: PlaceCtx) => unknown
}

export interface Place {
  title: (c: PlaceCtx) => string
  status: (c: PlaceCtx) => string
  rows: Row[]
}

// ---------------------------------------------------------------- what rows do

const skip = (activity: string, hours: number) => () => skipConfirmed('skip', { activity, hours })
const furnish = () => setUi({ panel: { kind: 'furnish' } })
/** A home with nothing but the air mattress it came with. */
const bare = (c: PlaceCtx) => (game?.units.get(c.map)?.furniture.length ?? 0) <= 1
const app = (id: string) => () => openApp(id)
const shop = () => () => {
  setUi({ panel: null })
  game?.openShop()
}

/** The nearest person here in one of these roles (anyone, for none). */
export function nearestWith(roles: string[]) {
  const g = game
  if (!g) return undefined
  const role = (a: { data?: unknown }) => String((a.data as { spawn?: { role?: string } } | undefined)?.spawn?.role ?? '')
  let best: ReturnType<typeof g.npcsHere>[number] | undefined
  let bestD = Infinity
  for (const a of g.npcsHere()) {
    if (roles.length && !roles.includes(role(a))) continue
    const d = Math.hypot(a.x - g.me.x, a.y - g.me.y)
    if (d < bestD) {
      bestD = d
      best = a
    }
  }
  return best
}

/** Starts a conversation with the nearest person here in one of these roles, and opens with a line. */
function talk(roles: string[], opener?: (c: PlaceCtx) => string) {
  return (c: PlaceCtx) => {
    const g = game
    if (!g) return
    const who = nearestWith(roles)
    if (!who) return toast(`No ${roles[0] ?? 'one'} around right now. Try another spot.`, 'info')
    setUi({ panel: null })
    g.openDialog(who)
    const line = opener?.(c)
    if (!line) return
    // Say the opener once they've finished greeting you.
    const t0 = Date.now()
    const wait = setInterval(() => {
      const d = getUi().dialog
      if (!d || d.key !== who.id || Date.now() - t0 > 20_000) return clearInterval(wait)
      if (d.busy) return
      clearInterval(wait)
      void g.say(line)
    }, 250)
  }
}

/** Today's live event in this building, if any. */
function liveEvent(c: PlaceCtx) {
  if (!c.building) return undefined
  const t = worldTime(net.now())
  return eventsOn(buildCity(), t.day).find((e) => e.building === c.building!.id && t.hour >= e.start && t.hour < e.end)
}

const attend = () => (c: PlaceCtx) => {
  const e = liveEvent(c)
  if (e) return act('event', { id: e.id })
}

// ---------------------------------------------------------------- locks

const needCo = (c: PlaceCtx) => !c.co && 'Pitch first'
const needV1 = (c: PlaceCtx) => needCo(c) || ((c.co!.product.version ?? 0) < 1 && 'Build first')
const needTeam = (c: PlaceCtx) => needCo(c) || (!c.co!.employees.length && 'Hire first')
const needDemo = (c: PlaceCtx) => needCo(c) || (c.co!.product.version < 1 && c.co!.users + c.co!.customers === 0 && 'Need a demo')
const needEvent = (c: PlaceCtx) => !liveEvent(c) && 'No event now'
const needPeople = (roles: string[]) => () => !nearestWith(roles) && 'Nobody here'
const needCash = (n: number) => (c: PlaceCtx) => (c.hud?.company?.cash ?? 0) < n && money(n)

const pitchLine = (c: PlaceCtx) => (c.co ? `Let me pitch you ${c.co.name}: ${c.co.oneLiner}. ${c.co.users ? `${c.co.users.toLocaleString('en-US')} users` : 'Pre-launch'}${c.co.mrr ? `, ${money(c.co.mrr)} MRR` : ''}.` : 'Can I pitch you my startup idea?')

// ---------------------------------------------------------------- rows shared by several places

const pct = (b: Boost) => Math.round((b.mult - 1) * 100)
const REST_SUB = `+${pct(restBoost(0))}% productivity`

/** What a place's coffee or food does for you: "+10–30% productivity", from what it sells. */
function menuRange(c: PlaceCtx, coffee: boolean, fallback: string): string {
  const v = (c.building?.sells ?? [])
    .map((id) => itemDef(id))
    .map((d) => (d ? itemBoost(d, 0) : null))
    .filter((b): b is Boost => b?.id === (coffee ? 'coffee' : 'food'))
    .map(pct)
  if (!v.length) return fallback
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  return `+${lo}${hi > lo ? `–${hi}` : ''}% productivity`
}

/** Work: a shift at your job when it's here, otherwise hours of building the product. */
const WORK = (h: number): Row => ({
  id: 'work',
  title: 'Work',
  sub: (c) => (jobHere(c) ? `Shift at ${c.me.job!.employer}: paid hourly` : c.co ? `Build ${c.co.name}: v${c.co.product.version + 1} gets closer` : 'Pitch an idea first'),
  time: `${h}h`,
  goals: ['ship', 'work', 'earn'],
  lock: (c) => !c.co && !jobHere(c) && 'Pitch first',
  run: (c) => skipConfirmed('skip', { activity: jobHere(c) ? 'work' : 'build', hours: h }),
})
const jobHere = (c: PlaceCtx) => !!c.me.job && (!c.me.job.building || c.me.job.building === c.building?.id)

const BUILD: Row = { id: 'build', title: 'Build', sub: 'Pick what to ship', goals: ['ship', 'claude'], lock: needCo, run: app('claude') }
const GRIND = (h: number): Row => ({ id: `grind${h}`, title: 'Heads down', sub: 'Code it yourself', time: `${h}h`, goals: ['ship', 'work'], lock: needCo, run: skip('build', h) })
const LAUNCH: Row = { id: 'launch', title: 'Launch', sub: 'Product Hunt, one shot', goals: ['launch', 'producthunt', 'users'], lock: needV1, run: app('producthunt') }
const POST: Row = { id: 'post', title: 'Post on X', sub: 'Tell the city', goals: ['post', 'x'], run: app('x') }
const HIRE: Row = { id: 'hire', title: 'Hire', sub: 'LinkedIn, open to work', goals: ['hire', 'team', 'linkedin'], lock: needCo, run: app('linkedin') }
const COFFEE_CHAT: Row = { id: 'chat', title: 'Coffee chat', sub: 'Meet a regular', goals: ['talk_to', 'sell'], lock: needPeople(['customer', 'founder', 'engineer', 'investor', 'resident']), who: ['customer', 'founder', 'engineer', 'investor', 'resident'], run: talk(['customer', 'founder', 'engineer', 'investor', 'resident']) }
const PITCH_INVESTOR: Row = { id: 'pitch', title: 'Pitch the investor', sub: 'There’s one here', goals: ['raise'], lock: (c) => needCo(c) || needPeople(['investor'])(), who: ['investor'], run: talk(['investor'], pitchLine) }
const RECRUIT: Row = { id: 'recruit', title: 'Recruit someone', sub: 'Ask them to join', goals: ['hire', 'team'], lock: (c) => needCo(c) || needPeople(['engineer', 'founder'])(), who: ['engineer', 'founder'], run: talk(['engineer', 'founder'], (c) => `Want to join ${c.co?.name ?? 'my startup'}? We're hiring.`) }

const quip = (c: PlaceCtx, lines: string[]) => lines[Math.abs(Math.floor(net.now() / 60_000 + c.map.length)) % lines.length]!

// ---------------------------------------------------------------- the table

const HOME: Place = {
  title: () => 'Your apartment',
  status: (c) => {
    if (c.co && c.co.product.version < 1) return 'Nothing shipped yet. The laptop is warm.'
    if (c.co?.mrr) return `${money(c.co.mrr)} a month and counting.`
    return 'The ramen supply is holding steady.'
  },
  rows: [
    WORK(4),
    BUILD,
    LAUNCH,
    POST,
    HIRE,
    { id: 'nap', title: 'Nap', sub: REST_SUB, run: () => act('rest') },
    { id: 'eat', title: 'Cook at home', sub: `+${pct(foodBoost(HOME_MEAL_PRICE, false, 0))}% productivity · cheaper than DoorDash`, more: true, lock: (c) => !c.me.memberships.groceries && 'Groceries first', run: () => act('eat_home') },
    { id: 'food', title: 'Order food', sub: 'DoorDash to the door', more: true, run: app('doordash') },
    { id: 'decorate', title: 'Furnish', sub: (c) => (bare(c) ? 'It’s empty: IKEA or Amazon, then place it' : 'IKEA or Amazon, then place it'), goals: ['furnish'], run: furnish },
  ],
}

const OFFICE: Place = {
  title: () => 'Your office',
  status: (c) => {
    if (!c.co) return 'Quiet in here.'
    const team = c.co.founders.length + c.co.employees.length
    if (team > c.co.seats) return `${team} people, ${c.co.seats} desks. Someone’s working from the floor.`
    if (c.co.cash < 0) return 'The bank called. Twice.'
    return quip(c, [`${team} people, ${c.co.seats} desks. Someone took the good chair.`, 'The whiteboard says “ship it”. Nobody remembers writing it.', 'Snacks are low. Morale is high.'])
  },
  rows: [
    { id: 'standup', title: 'Stand-up', sub: 'Delegate to the team', goals: ['slack'], lock: needTeam, run: app('slack') },
    BUILD,
    HIRE,
    { id: 'expand', title: 'Expand', sub: 'A bigger suite', goals: ['office', 'zillow'], lock: needCo, run: app('zillow') },
    { id: 'plan', title: 'Planning meeting', sub: 'Set the week’s focus', lock: needCo, run: () => setUi({ panel: { kind: 'meeting' } }) },
    { ...WORK(4), more: true },
    { ...LAUNCH, more: true },
    { id: 'decorate', title: 'Furnish', sub: 'Desks, chairs, a kegerator: morale goes up', goals: ['furnish'], run: furnish },
  ],
}

const CAFE: Place = {
  title: (c) => c.building?.name ?? 'Café',
  status: (c) => quip(c, ['Every table is a pitch meeting.', 'Three founders, one outlet.', 'Someone is demoing an agent to their mom.']),
  rows: [
    WORK(3),
    COFFEE_CHAT,
    { id: 'cofounder', title: 'Find a cofounder', sub: 'Founders at the next table', goals: ['hire', 'team'], lock: needPeople(['founder', 'engineer']), who: ['founder', 'engineer'], run: talk(['founder', 'engineer'], () => 'I’m looking for a cofounder. What are you working on?') },
    { id: 'coffee', title: 'Coffee', sub: (c) => menuRange(c, true, 'A coffee boost'), goals: ['buy'], run: shop() },
    { ...PITCH_INVESTOR, more: true },
  ],
}

const BAR: Place = {
  title: (c) => c.building?.name ?? 'Bar',
  status: (c) => quip(c, ['Half the room is raising. The other half is hiring.', 'Someone just said “agentic” unironically.', 'The bartender has a seed fund.']),
  rows: [
    { id: 'network', title: 'Network', sub: 'Work the room', goals: ['talk_to', 'sell'], lock: needPeople(['customer', 'founder', 'investor', 'engineer']), who: ['customer', 'founder', 'investor', 'engineer'], run: talk(['customer', 'founder', 'investor', 'engineer']) },
    { id: 'pitchnight', title: 'Pitch night', sub: 'Today’s event', goals: ['attend'], lock: needEvent, run: attend() },
    PITCH_INVESTOR,
    { id: 'round', title: 'Buy a round', sub: 'Friends are cheap here', run: shop() },
  ],
}

const CITY_HALL: Place = {
  title: () => 'Dallas City Hall',
  status: (c) => (['govtech', 'defense'].includes(c.co?.archetype ?? '') ? 'Procurement is open. Bring a demo.' : 'Procurement moves at the speed of paper.'),
  rows: [
    { id: 'bid', title: 'Bid on a city contract', sub: 'Pitch procurement', goals: ['sell', 'talk_to'], lock: needDemo, who: ['official', 'clerk', 'executive', 'manager'], run: talk(['official', 'clerk', 'executive', 'manager'], (c) => `I'd like to bid on a city contract. ${c.co?.oneLiner ?? ''}`) },
    { id: 'rules', title: 'Ask how buying works', sub: 'A clerk explains', goals: ['talk_to'], lock: needPeople(['clerk', 'official']), who: ['clerk', 'official'], run: talk(['clerk', 'official'], () => 'How does the city buy software? Who decides?') },
    { id: 'permit', title: 'Talk to anyone', sub: 'Officials, lobbyists', goals: ['talk_to'], who: [], run: talk([]) },
  ],
}

const VC: Place = {
  title: (c) => c.building?.name ?? 'VC firm',
  status: (c) => (c.co && c.co.product.version < 1 && !c.co.users ? 'They’ll want a demo.' : quip(c, ['Kombucha on tap. Checks on request.', 'The partners are “heads down on a deal”.'])),
  rows: [
    { id: 'pitch', title: 'Pitch a partner', sub: 'Show real numbers', goals: ['raise'], lock: needDemo, who: ['investor', 'partner', 'executive'], run: talk(['investor', 'partner', 'executive'], pitchLine) },
    { id: 'intro', title: 'Ask for an intro', sub: 'Who else should you meet?', goals: ['talk_to'], lock: needCo, who: ['investor', 'partner', 'executive'], run: talk(['investor', 'partner', 'executive'], () => 'Who else should I be talking to?') },
    { id: 'yc', title: 'Apply to YC first', sub: '$500K, ten minutes', goals: ['raise', 'yc'], lock: needCo, run: app('yc') },
  ],
}

const YC: Place = {
  title: () => 'The DEC Network',
  status: (c) => (c.fta.yc?.status === 'accepted' ? 'You’re in. Demo Day is coming.' : 'Make something people want.'),
  rows: [
    { id: 'apply', title: 'Apply', sub: '$500K for 7%, one interview', goals: ['raise', 'yc'], lock: needCo, run: app('yc') },
    { id: 'hours', title: 'Office hours', sub: 'Ask a partner', goals: ['talk_to'], who: ['partner', 'founder', 'investor'], run: talk(['partner', 'founder', 'investor']) },
    { id: 'batch', title: 'Meet the batch', sub: 'Founders like you', goals: ['talk_to', 'hire'], who: ['founder', 'engineer'], run: talk(['founder', 'engineer']) },
  ],
}

const BANK: Place = {
  title: (c) => c.building?.name ?? 'Bank',
  status: () => 'They love lending to people who don’t need it.',
  rows: [
    { id: 'loan', title: 'Small business loan', sub: '$50K at 12%', goals: ['raise'], lock: needCo, run: () => act('loan', {}) },
    { id: 'venture', title: 'Venture debt', sub: 'A third of what you raised', lock: (c) => needCo(c) || (c.co!.raised < 1_000_000 && 'Raise $1M first'), run: () => act('loan', { kind: 'venture' }) },
    { id: 'debt', title: 'Pay medical debt', sub: 'In Mercury', lock: (c) => (c.hud?.company?.debt ?? 0) <= 0 && 'No debt', run: app('mercury') },
  ],
}

const HOSPITAL: Place = {
  title: (c) => c.building?.name ?? 'Hospital',
  status: (c) => (c.me.insurance.health ? 'Oscar has you covered.' : 'Bring your insurance card. You don’t have one.'),
  rows: [
    { id: 'oscar', title: 'Get covered', sub: 'Oscar health', lock: (c) => !!c.me.insurance.health && 'Covered', run: app('oscar') },
    { id: 'bills', title: 'Pay the bills', sub: 'Medical debt', lock: (c) => (c.hud?.company?.debt ?? 0) <= 0 && 'No debt', run: app('mercury') },
  ],
}

const GROCERY: Place = {
  title: (c) => c.building?.name ?? 'H-E-B',
  status: () => 'A week of groceries keeps the fridge full.',
  rows: [
    { id: 'groceries', title: 'Groceries', sub: 'Cook at home all week', goals: ['buy'], run: shop() },
    { id: 'snacks', title: 'Office snacks', sub: 'Morale, in bulk', run: shop() },
  ],
}

const GYM: Place = {
  title: (c) => c.building?.name ?? 'Gym',
  status: () => 'Founders who lift raise faster. Allegedly.',
  rows: [
    { id: 'workout', title: 'Work out', sub: `+${pct(workoutBoost(0))}% productivity`, run: (c) => act('exercise', { kind: c.kind === 'climbing' ? 'climb' : c.kind === 'yoga' ? 'yoga' : 'gym' }) },
    { id: 'pass', title: 'Day pass', sub: 'Members only', run: shop() },
    { id: 'runclub', title: 'Run club', sub: 'Strava schedule', goals: ['attend'], run: app('strava') },
  ],
}

const DEALERSHIP: Place = {
  title: (c) => c.building?.name ?? 'Tesla',
  status: (c) => (c.me.car ? 'Upgrade? The salesperson can smell it.' : 'Zero to sixty. Zero to broke.'),
  rows: [
    { id: 'car', title: 'Buy a car', sub: 'Delivered to the curb', lock: needCash(11_500), run: app('tesla') },
    { id: 'insure', title: 'Insure it', sub: 'Lemonade, instant', lock: (c) => !c.me.car && 'No car', run: app('lemonade') },
  ],
}

const PAWN: Place = {
  title: (c) => c.building?.name ?? 'Pawn shop',
  status: () => 'No questions asked.',
  rows: [
    // play: stolen goods and furniture at the fence's rate, paid to the company (data still sells on the phone).
    { id: 'fence', title: 'Fence goods', sub: `${Math.round(FENCE_RATE * 100)}% for stolen goods, no questions`, lock: (c) => !c.fta.crime?.loot.some((l) => l.kind !== 'data') && 'Nothing to sell', run: () => act('fence') },
  ],
}

const COWORKING: Place = {
  title: (c) => c.building?.name ?? 'Coworking',
  status: (c) => quip(c, ['Hot desks, cold brew.', 'Every phone booth is a sales call.']),
  rows: [
    { ...WORK(4), lock: (c) => (!c.co && !jobHere(c) && 'Pitch first') || (!c.me.memberships.desk_day && !c.me.memberships.desk_month && 'Day pass first') },
    { id: 'pass', title: 'Day pass', sub: 'At the front desk', run: shop() },
    RECRUIT,
    COFFEE_CHAT,
  ],
}

const HACKER_HOUSE: Place = {
  title: (c) => c.building?.name ?? 'Hacker house',
  status: (c) => `Hacker house. ${(c.building && hackerHouseBlurb(c.building.id)) ?? 'Twelve founders, one bathroom.'}`,
  rows: [
    WORK(4),
    RECRUIT,
    COFFEE_CHAT,
    // 'expand' shows Zillow's logo on the row.
    { id: 'expand', title: 'Rent a room', sub: 'A bunk here, month to month', goals: ['home', 'zillow'], run: app('zillow') },
  ],
}

const RESTAURANT: Place = {
  title: (c) => c.building?.name ?? 'Restaurant',
  status: () => 'Deals close over dessert.',
  rows: [{ id: 'eat', title: 'Eat', sub: (c) => menuRange(c, false, 'A food boost'), goals: ['buy'], run: shop() }, PITCH_INVESTOR, COFFEE_CHAT],
}

const EXCHANGE: Place = {
  title: (c) => c.building?.name ?? 'Stock exchange',
  status: (c) => (c.co?.ipo ? 'You rang the bell. Frame it.' : 'The bell is right there.'),
  rows: [{ id: 'ipo', title: 'Ring the bell', sub: 'Take it public', goals: ['ipo'], lock: (c) => needCo(c) || (!!c.co!.ipo && 'Public') || (ipoGaps(c.co!).length > 0 && `Need ${ipoGaps(c.co!)[0]}`), run: () => act('ipo') }],
}

const DEFENSE: Place = {
  title: (c) => c.building?.name ?? 'Defense contractor',
  status: () => 'Badges, clearances, eighteen-month sales cycles.',
  rows: [
    { id: 'rfp', title: 'Bid on Klyde Warren Park RFP', sub: 'Pitch the program office', goals: ['sell', 'talk_to'], lock: needDemo, who: ['executive', 'official', 'officer', 'engineer'], run: talk(['executive', 'official', 'officer', 'engineer'], (c) => `We'd like to bid on your next RFP. ${c.co?.oneLiner ?? ''}`) },
    { id: 'partner', title: 'Partner with a prime', sub: 'Sub on their contract', goals: ['talk_to'], lock: needCo, who: ['executive'], run: talk(['executive'], () => 'Would you sub part of a contract to a startup?') },
  ],
}

const FACTORY: Place = {
  title: (c) => c.building?.name ?? 'Factory',
  status: () => 'Hardware is hard. That’s the moat.',
  rows: [
    { ...GRIND(4), id: 'proto', title: 'Prototype run', sub: 'Machine a v1' },
    { id: 'supplier', title: 'Find a supplier', sub: 'Talk to the floor', goals: ['talk_to'], who: ['worker', 'manager', 'executive', 'engineer'], run: talk(['worker', 'manager', 'executive', 'engineer']) },
  ],
}

const EXPO: Place = {
  title: (c) => c.building?.name ?? 'Expo hall',
  status: () => 'Big screens, bigger crowds.',
  rows: [
    { id: 'demo', title: 'Demo booth', sub: 'Show it to strangers', goals: ['sell', 'users'], lock: needV1, who: ['customer', 'founder', 'investor'], run: talk(['customer', 'founder', 'investor'], (c) => `Want to try ${c.co?.name ?? 'our demo'}? Takes a minute.`) },
    { id: 'floor', title: 'Work the floor', sub: 'Today’s event', goals: ['attend'], lock: needEvent, run: attend() },
    COFFEE_CHAT,
  ],
}

const LAW: Place = {
  title: (c) => c.building?.name ?? 'Law firm',
  status: () => 'Billable hours start at the door.',
  rows: [{ id: 'court', title: 'Cases and lawsuits', sub: 'Court app', run: app('court') }, { id: 'advice', title: 'Free advice', sub: 'Five minutes, max', goals: ['talk_to'], who: ['lawyer', 'partner'], run: talk(['lawyer', 'partner']) }],
}

const BIZ: Place = {
  title: (c) => c.building?.company?.name ?? c.building?.name ?? 'Office',
  status: (c) => quip(c, ['Somebody in here has your problem.', 'Badge readers, kombucha, and a budget.']),
  rows: [
    { id: 'sell', title: 'Sell to a manager', sub: 'Pitch who has the problem', goals: ['sell'], lock: needCo, who: ['manager', 'executive', 'employee', 'engineer'], run: talk(['manager', 'executive', 'employee', 'engineer'], pitchLine) },
    { id: 'interview', title: 'Find a painful workflow', sub: 'Ask what eats their week', goals: ['talk_to'], who: ['manager', 'employee', 'engineer', 'executive'], run: talk(['manager', 'employee', 'engineer', 'executive'], () => 'What part of your week do you hate most?') },
    RECRUIT,
  ],
}

const PORT: Place = {
  title: (c) => c.building?.name ?? 'The port',
  status: () => 'Cranes, containers, and a test range nobody guards.',
  rows: [
    { id: 'harbor', title: 'Talk to the harbor crew', sub: 'Who runs this place?', goals: ['talk_to', 'sell'], who: ['worker', 'manager', 'vendor', 'executive'], run: talk(['worker', 'manager', 'vendor', 'executive']) },
    { id: 'demo', title: 'Field test', sub: 'Run the prototype here', time: '4h', goals: ['ship', 'work'], lock: needCo, run: skip('build', 4) },
  ],
}

const RECRUITER: Place = {
  title: (c) => c.building?.name ?? 'Recruiter',
  status: () => 'They have a spreadsheet of everyone who might leave their job.',
  rows: [
    { ...HIRE, sub: 'Candidates, ready now' },
    { id: 'talent', title: 'Ask for a shortlist', sub: 'Three people, this week', goals: ['hire', 'team'], lock: needCo, who: [], run: talk([], (c) => `I need my first hires at ${c.co?.name ?? 'my startup'}. Who should I meet?`) },
  ],
}

const CAMPUS: Place = {
  title: (c) => c.building?.name ?? 'Campus',
  status: () => 'Every student here has a side project. Some are good.',
  rows: [
    { ...RECRUIT, title: 'Recruit a student', sub: 'Interns are cheap, hungry', who: ['student', 'engineer', 'founder'], run: talk(['student', 'engineer', 'founder'], (c) => `Want to intern at ${c.co?.name ?? 'my startup'}?`) },
    { id: 'prof', title: 'Ask a professor', sub: 'Research, advice, intros', goals: ['talk_to'], who: ['professor'], run: talk(['professor'], () => 'What problem in your field nobody has solved yet?') },
    COFFEE_CHAT,
  ],
}

// ---------------------------------------------------------------- the landmarks' own cards

/** A row that joins the place's event when one is on now (games, founder nights, office hours). */
const EVENT = (title: string, sub: string): Row => ({ id: 'event', title, sub: (c) => liveEvent(c)?.name ?? sub, goals: ['attend', 'talk_to'], lock: needEvent, run: attend() })
const NETWORK = (roles: string[], title = 'Network', sub = 'Work the room'): Row => ({ id: 'network', title, sub, goals: ['talk_to', 'sell'], lock: needPeople(roles), who: roles, run: talk(roles) })

const FERRY: Place = {
  title: () => 'Founder Club',
  status: (c) => (liveEvent(c) ? 'Founder night upstairs. The investors are here.' : quip(c, ['Tacos at eleven. Nobody judges.', 'Half the line at the espresso bar is pitching the other half.', 'The founder lounge is up the stairs at the north end.'])),
  rows: [
    { id: 'coffee', title: 'Espresso bar', sub: 'A coffee boost', goals: ['buy'], run: shop() },
    { id: 'oysters', title: 'Lunch counter', sub: 'Lunch with a view', goals: ['buy'], run: shop() },
    COFFEE_CHAT,
    EVENT('Founder night', 'Upstairs, after 6 pm'),
    { ...PITCH_INVESTOR, more: true },
    { id: 'cofounder', title: 'Find a cofounder', sub: 'Founders at the café tables', more: true, goals: ['hire', 'team'], lock: needPeople(['founder', 'engineer']), who: ['founder', 'engineer'], run: talk(['founder', 'engineer'], () => 'What are you building? I’m looking for a cofounder.') },
  ],
}

const SHACK15: Place = {
  title: () => 'Founder Club',
  status: (c) => (liveEvent(c) ? 'Founder night: investors at the bar.' : quip(c, ['Laptops, the Trinity River Bridge, and a bar that takes Mercury.', 'Somebody just closed a seed round by the window.'])),
  rows: [
    NETWORK(['founder', 'investor', 'engineer'], 'Network', 'Founders and investors'),
    { id: 'join', title: 'Join the Founder Club', sub: 'A desk for the day, or a membership', goals: ['buy', 'office'], run: shop() },
    PITCH_INVESTOR,
    RECRUIT,
    EVENT('Founder night', 'Investors after 6 pm'),
    { ...WORK(3), more: true },
  ],
}

const LANDING: Place = {
  title: () => 'The Landing',
  status: (c) => (liveEvent(c) ? 'The roof deck is going. Everyone up there is hiring.' : quip(c, ['Packages from twelve startups in the lobby.', 'Someone is demoing on the ping-pong table.', 'A whiteboard in every unit, every one a roadmap.'])),
  rows: [
    { id: 'cofounder', title: 'Find a cofounder', sub: 'Founders live here', goals: ['hire', 'team'], lock: needPeople(['founder', 'engineer']), who: ['founder', 'engineer'], run: talk(['founder', 'engineer'], () => 'What are you building? I’m looking for a cofounder.') },
    RECRUIT,
    EVENT('Roof deck party', 'Fridays and Saturdays, late'),
    { id: 'rent', title: 'Rent here', sub: 'Units in Zillow', goals: ['home', 'zillow'], run: app('zillow') },
    { ...COFFEE_CHAT, more: true },
  ],
}

const CHASE: Place = {
  title: () => 'American Airlines Center',
  status: (c) => (liveEvent(c) ? 'Game night. The suite upstairs is full of buyers.' : quip(c, ['Mustangs merch, overpriced and sold out.', 'The suite is where the deals are.'])),
  rows: [
    { id: 'tickets', title: 'Tickets', sub: 'Today’s game or show', goals: ['buy'], run: shop() },
    EVENT('Game night', 'Mustangs at home'),
    { id: 'suite', title: 'Work the suite', sub: 'Executives with budgets', goals: ['sell', 'talk_to'], lock: (c) => needCo(c) || needPeople(['executive', 'investor'])(), who: ['executive', 'investor'], run: talk(['executive', 'investor'], pitchLine) },
    NETWORK(['customer', 'executive', 'investor']),
  ],
}

const ORACLE: Place = {
  title: () => 'Dell Diamond',
  status: (c) => (liveEvent(c) ? 'Game day. Hot dogs and home runs.' : quip(c, ['The lawn beyond right field is the best seat in the house.', 'Somebody’s chasing a foul ball down the berm.'])),
  rows: [
    { id: 'tickets', title: 'Tickets and hot dogs', sub: 'At the stand', goals: ['buy'], run: shop() },
    EVENT('Game day', 'Express at home'),
    NETWORK(['customer', 'executive', 'founder'], 'Talk on the berm', 'Strangers on the lawn'),
    { ...PITCH_INVESTOR, more: true },
  ],
}

const CITY_HALL_ROTUNDA: Place = {
  title: () => 'Dallas City Hall',
  status: (c) => (liveEvent(c) ? 'A wedding on the stairs, cameras at the bottom.' : ['govtech', 'defense'].includes(c.co?.archetype ?? '') ? 'Procurement is open. Bring a demo.' : 'Procurement moves at the speed of paper.'),
  rows: [
    { id: 'bid', title: 'Bid on a city contract', sub: 'The procurement office', goals: ['sell', 'talk_to'], lock: needDemo, who: ['official', 'clerk', 'executive'], run: talk(['official', 'clerk', 'executive'], (c) => `I'd like to bid on a city contract. ${c.co?.oneLiner ?? ''}`) },
    { id: 'permits', title: 'Permits and incorporation', sub: 'At the permit counter', goals: ['buy'], run: shop() },
    { id: 'press', title: 'Press on the steps', sub: 'Announce it where the cameras are', goals: ['post', 'x'], lock: needCo, run: app('x') },
    EVENT('Weddings', 'Fridays on the grand staircase'),
    { id: 'rules', title: 'Ask how buying works', sub: 'A clerk explains', more: true, goals: ['talk_to'], lock: needPeople(['clerk', 'official']), who: ['clerk', 'official'], run: talk(['clerk', 'official'], () => 'How does the city buy software? Who decides?') },
  ],
}

const YC_OFFICE: Place = {
  title: () => 'The DEC Network',
  status: (c) => (c.fta.yc?.status === 'accepted' ? 'You’re in. Demo Day is coming.' : liveEvent(c) ? `${liveEvent(c)!.name}: the partners are in.` : 'Make something people want.'),
  rows: [
    { id: 'hours', title: 'Office hours', sub: 'Twenty minutes with a partner', goals: ['talk_to', 'raise'], lock: needPeople(['partner']), who: ['partner'], run: talk(['partner'], (c) => (c.co ? `Office hours: we're ${c.co.name}. ${c.co.oneLiner}. What should we do next?` : 'Can I ask you about an idea?')) },
    { id: 'apply', title: 'Apply', sub: '$500K for 7%, one interview', goals: ['raise', 'yc'], lock: needCo, run: app('yc') },
    EVENT('Demo Day', 'Investors with checkbooks'),
    { id: 'dinner', title: 'Tuesday dinner', sub: 'Meet the batch', goals: ['talk_to', 'hire'], who: ['founder', 'engineer'], run: talk(['founder', 'engineer']) },
  ],
}

const CITY_LIGHTS: Place = {
  title: () => 'City Lights',
  status: (c) => quip(c, ['Poetry upstairs, the Beats on the walls.', 'A founder is reading Howl between investor calls.', 'The best books on raising money are by the till.']),
  rows: [
    { id: 'books', title: 'Buy a book', sub: 'Fundraising, sales, engineering', goals: ['buy'], run: shop() },
    { id: 'read', title: 'Read in the poetry room', sub: REST_SUB, run: () => act('rest') },
    NETWORK(['customer', 'founder'], 'Talk books', 'Strangers in the stacks'),
    { ...COFFEE_CHAT, more: true },
  ],
}

const VESUVIO: Place = {
  title: () => 'Vesuvio',
  status: (c) => quip(c, ['Kerouac drank here. So does your competitor.', 'Stained glass, cheap wine, big ideas.', 'Somebody is sketching an org chart on a napkin.']),
  rows: [
    NETWORK(['customer', 'founder', 'investor', 'engineer']),
    { id: 'round', title: 'Buy a round', sub: 'Upstairs by the window', run: shop() },
    PITCH_INVESTOR,
    { id: 'alley', title: 'Write in the alley', sub: 'Jack Kerouac Alley, notebook out', time: '2h', more: true, goals: ['ship', 'work'], lock: needCo, run: skip('build', 2) },
  ],
}

const BOUDIN: Place = {
  title: () => 'Easy Tiger',
  status: (c) => quip(c, ['Sourdough since 1849. The starter is older than California.', 'A turtle made of bread is watching you.', 'Tourists, chowder, and one founder on a laptop.']),
  rows: [
    { id: 'bread', title: 'Chowder in a bread bowl', sub: 'At the counter', goals: ['buy'], run: shop() },
    COFFEE_CHAT,
    { id: 'watch', title: 'Watch the bakers', sub: REST_SUB, more: true, run: () => act('rest') },
  ],
}

const CASTRO_THEATRE: Place = {
  title: () => 'Paramount Theatre',
  status: (c) => quip(c, ['The organ rises out of the floor before the film.', 'Sing-along today. Everyone knows the words.']),
  rows: [
    { id: 'tickets', title: 'Tickets', sub: 'A film or a show today', goals: ['buy'], run: shop() },
    NETWORK(['customer', 'founder'], 'Talk in the lobby', 'Before the show starts'),
    { id: 'watch', title: 'Watch the film', sub: REST_SUB, more: true, run: () => act('rest') },
  ],
}

const INTERNET_ARCHIVE: Place = {
  title: () => 'Internet Archive',
  status: (c) => (liveEvent(c) ? 'Friday lunch: the archivists are giving the tour.' : quip(c, ['A church full of servers holding most of the web’s past.', 'The archivists stand along the walls in clay, one for each who served three years.'])),
  rows: [
    { id: 'wayback', title: 'Dig through the Wayback Machine', sub: 'Your competitors’ old landing pages', time: '2h', goals: ['ship', 'work'], lock: needCo, run: skip('build', 2) },
    { id: 'archivist', title: 'Talk to an archivist', sub: 'Ask what they keep and why', goals: ['talk_to'], lock: needPeople(['clerk', 'engineer']), who: ['clerk', 'engineer'], run: talk(['clerk', 'engineer'], () => 'How do you decide what to keep?') },
    EVENT('Friday lunch and tour', 'Fridays at noon, anyone can come'),
    { id: 'books', title: 'Take a book', sub: 'From the shelves by the door', goals: ['buy'], more: true, run: shop() },
    { id: 'sit', title: 'Sit in the Great Room', sub: REST_SUB, more: true, run: () => act('rest') },
  ],
}

// ---------------------------------------------------------------- the places founders go (founder-spots.ts)

/** Each founder spot's card: what you come for, and what the regulars say. Branches share their name's card. */
const SPOT_CARDS: Record<string, { buy: [string, string]; quips: string[]; base: 'cafe' | 'food' | 'bar' | 'shop' | 'apple' }> = {
  'La Casita Bakeshop': { buy: ['Morning bun and a coffee', 'Before the line reaches the corner'], quips: ['The bread comes out late afternoon and is gone soon after.', 'Two founders at the window table, whispering about a term sheet.'], base: 'cafe' },
  'Jeni’s Splendid Ice Creams': { buy: ['Salted caramel, a double', 'Eat it on the hill at Klyde Warren Park'], quips: ['The line goes round the corner on any warm day.', 'Klyde Warren Park is a block away: take it to the hill.'], base: 'cafe' },
  'Ascension Coffee': { buy: ['A pour-over', 'Valencia’s third-wave original'], quips: ['The red flag on Valencia since 2005.', 'Half the room is writing a pitch deck.'], base: 'cafe' },
  'Empire Baking Co': { buy: ['Croissants, warm', 'Once named the best new bakery in America'], quips: ['The croissants are gone by noon.', 'A line down the block at eight on a Saturday.'], base: 'cafe' },
  'Al Biernat’s': { buy: ['The roast chicken for two', 'It takes an hour; it’s worth it'], quips: ['The copper bar, oysters and the brick oven since 1979.', 'Order the chicken first: it takes an hour.'], base: 'food' },
  'Fuel City Tacos': { buy: ['A super burrito', 'Foil-wrapped, the size of your forearm'], quips: ['The line moves faster than it looks.', 'The line is half founders, half everyone else.'], base: 'food' },
  'S&D Oyster Company': { buy: ['Oysters and crab', 'Eighteen stools at the marble counter'], quips: ['Shucking at this counter since 1912.', 'The line forms before it opens.'], base: 'food' },
  'Davis Street Espresso': { buy: ['A cappuccino', 'The West Coast’s first espresso house'], quips: ['Espresso since 1956.', 'The family sings opera here on Saturday afternoons.'], base: 'cafe' },
  'Figure 8 Coffee': { buy: ['A latte at the bar', 'Light wood, quiet, Polk Street'], quips: ['The quietest good coffee on Polk.', 'A laptop at every seat by nine.'], base: 'cafe' },
  'Réveille Coffee Co.': { buy: ['A latte in the flatiron', 'The narrow corner on Columbus'], quips: ['North Beach’s wedge of a coffee bar.', 'Uptown’s investors walk over at ten.'], base: 'cafe' },
  'Mudsmith': { buy: ['Toast and a pour-over', 'The famous toast, thick-cut'], quips: ['The toast that started an argument about Dallas.', 'Bread baked in the back, coffee roasted across town.'], base: 'cafe' },
  'CocoAndré Chocolatier': { buy: ['Hot chocolate and a bar', 'Bean to bar, made right here'], quips: ['You can watch them make the chocolate.', 'The drinking chocolate is mostly chocolate.'], base: 'cafe' },
  'The Interval': { buy: ['A drink under the clock', 'The Long Now’s bar at Fort Mason'], quips: ['The 10,000-year clock’s prototype hangs over the bar.', 'Books on every wall: the Manual for Civilization.'], base: 'bar' },
  'Apple Dallas Farmers Market': { buy: ['Buy a laptop', 'Or the phone, or the headphones'], quips: ['The glass box on Dallas Farmers Market, the plaza out back.', 'Genius Bar appointments are booked out.'], base: 'apple' },
  'Westfield Dallas Centre': { buy: ['Shop what’s left', 'A hoodie, sneakers, sunglasses'], quips: ['Most of the storefronts are papered over now.', 'The dome is still beautiful. The escalators still spiral.'], base: 'shop' },
}

function spotCard(name: string): Place | undefined {
  const s = SPOT_CARDS[name]
  if (!s) return undefined
  const spot = FOUNDER_SPOTS.find((f) => f.name === name)
  const buy: Row = { id: 'buy', title: s.buy[0], sub: s.buy[1], goals: ['buy'], run: shop() }
  const rest: Row[] =
    s.base === 'cafe'
      ? [COFFEE_CHAT, { ...PITCH_INVESTOR, more: true }, { ...WORK(2), more: true }]
      : s.base === 'food'
        ? [{ ...COFFEE_CHAT, id: 'lunch', title: 'Lunch meeting', sub: 'Someone at the next table' }, { ...PITCH_INVESTOR, more: true }]
        : s.base === 'bar'
          ? [NETWORK(['customer', 'founder', 'investor', 'engineer']), PITCH_INVESTOR]
          : s.base === 'apple'
            ? [{ id: 'genius', title: 'Ask a Genius', sub: 'Someone in a blue shirt', goals: ['talk_to'], lock: needPeople(['clerk']), who: ['clerk'], run: talk(['clerk'], () => 'Which laptop should my startup buy?') }]
            : []
  return { title: () => name, status: (c) => `${quip(c, s.quips)}${spot?.closed ? ` ${spot.closed}` : ''}`, rows: [buy, ...rest] }
}
const BY_NAME: Record<string, Place> = Object.fromEntries(Object.keys(SPOT_CARDS).map((n) => [n, spotCard(n)!]))

// ---------------------------------------------------------------- parks and plazas (cards outdoors, by the named place you stand in)

const LAWN = (title: string): Row => ({ id: 'rest', title, sub: REST_SUB, run: () => act('rest') })
const STRANGER = (title: string, sub: string, roles = ['founder', 'engineer', 'investor', 'customer']): Row => ({ id: 'chat', title, sub, goals: ['talk_to', 'sell'], lock: needPeople(roles), who: roles, run: talk(roles) })
const PHOTO = (title: string): Row => ({ id: 'post', title, sub: 'Post it on X', goals: ['post', 'x'], run: app('x') })
const history = (lines: string[]) => () => toast(lines.join(' '), 'info')

const SOUTH_PARK: Place = {
  title: () => 'South Park',
  status: (c) => quip(c, ['Multimedia Gulch grew up round this oval in the nineties.', 'Twitter began a few doors down, as a side project at Odeo.', 'Kleiner Perkins, Accel and a dozen funds face the lawn now.']),
  rows: [
    { id: 'history', title: 'Read the startup history', sub: 'What started on this oval', run: history(['South Park was the front yard of the dot-com boom: Wired’s early offices, Multimedia Gulch.', 'Twitter was born here in 2006, a side project inside Odeo.', 'Today Kleiner Perkins, Accel, Coatue and South Park Commons are a short walk round the oval.']) },
    STRANGER('Coffee chat on the lawn', 'Founders and investors at lunch'),
    { ...PITCH_INVESTOR, sub: 'Half the benches are VCs on a break' },
    LAWN('Lie on the lawn'),
  ],
}
const YBG: Place = {
  title: () => 'Yerba Buena Gardens',
  status: (c) => quip(c, ['The waterfall is the Martin Luther King Jr. Memorial; his words are on the glass behind it.', 'Lunch on the lawn between the Convention Center talks.']),
  rows: [LAWN('Sit by the waterfall'), STRANGER('Meet someone from the conference', 'Badges still on', ['founder', 'executive', 'engineer', 'customer']), PHOTO('Post the waterfall')],
}
const UNION_SQUARE: Place = {
  title: () => 'Dallas Farmers Market',
  status: (c) => quip(c, ['Apple’s glass box, Macy’s red star, the cable cars at Powell.', 'An ice rink and a giant tree at Christmas.']),
  rows: [LAWN('People-watch from the steps'), STRANGER('Talk to a stranger', 'Tourists, shoppers, someone in a vest'), PHOTO('Post Dallas Farmers Market')],
}
const AREA: Record<string, Place> = {
  'South Park': SOUTH_PARK,
  'Yerba Buena Gardens': YBG,
  'Martin Luther King Jr. Memorial': { ...YBG, title: () => 'Martin Luther King Jr. Memorial' },
  'Dallas Farmers Market': UNION_SQUARE,
  "Patricia's Green": { title: () => 'Patricia’s Green', status: (c) => quip(c, ['A park where the Central Freeway used to run.', 'The art on the lawn changes every few months.']), rows: [LAWN('Sit on the green'), STRANGER('Chat over coffee', 'Uptown regulars')] },
  'North Dallas Tunnel Tops': { title: () => 'North Dallas Tunnel Tops', status: (c) => quip(c, ['Fourteen acres over Klyde Warren Park Parkway tunnels, the bridge in front of you.', 'Campfire Circle, the bridge, a picnic.']), rows: [LAWN('Sit facing the bridge'), STRANGER('Talk to a stranger', 'Families, runners, a founder on a walk'), PHOTO('Post the bridge')] },
  'Trinity Greenway': { title: () => 'Trinity Greenway', status: (c) => quip(c, ['The old airfield: a marsh, a beach and the best run in the city.', 'Run to the Warming Hut and back.']), rows: [LAWN('Run to the Warming Hut and back'), STRANGER('Run with founders', 'The Saturday morning crowd', ['founder', 'engineer']), PHOTO('Post the bridge')] },
  'Bernal Heights Park': { title: () => 'Bernal Heights', status: (c) => quip(c, ['Swing out over the whole city from the tree below the top.', 'Dogs off leash, the fog below you.']), rows: [LAWN('Take the swing'), PHOTO('Post the view')] },
  'Bernal Heights swing': { title: () => 'Bernal Heights swing', status: () => 'The whole city under your feet on the way out.', rows: [LAWN('Take the swing'), PHOTO('Post the view')] },
  'Christmas Tree Point': { title: () => 'Twin Peaks', status: (c) => quip(c, ['The whole city at your feet, Main Street running to the Dallas Farmers Market.', 'Bring a jacket: it’s colder up here.']), rows: [LAWN('Take in the view'), PHOTO('Post the view'), STRANGER('Talk to someone at the wall', 'Tourists and a few founders')] },
  'Yoda Fountain': { title: () => 'Yoda Fountain', status: () => 'Lucasfilm’s front yard, in Klyde Warren Park. Yes, you can take a picture.', rows: [PHOTO('Take a picture with Yoda'), STRANGER('Talk to someone from Lucasfilm', 'Badges on lanyards', ['engineer', 'employee', 'executive'])] },
  'Sunset Dunes': { title: () => 'Sunset Dunes', status: (c) => quip(c, ['The Upper Great Highway closed to cars in 2025; now it’s a park on the dunes.', 'Bikes, skaters and dog walkers where four lanes of traffic used to run.']), rows: [LAWN('Walk the dunes'), STRANGER('Talk to someone on the path', 'Runners, skaters, a founder on a walk'), PHOTO('Post the sunset')] },
  'Ocean Beach': { title: () => 'Ocean Beach', status: (c) => quip(c, ['Cold water, big surf, a bonfire ring or two.', 'Surfers in wetsuits at dawn; fog by four.']), rows: [LAWN('Sit on the sand'), PHOTO('Post the waves'), STRANGER('Talk to a surfer', 'Wetsuits and coffee', ['customer', 'founder', 'engineer'])] },
  'Powell & Market turnaround': { title: () => 'Powell & Market', status: (c) => quip(c, ['The gripmen turn the car round by hand on the turntable.', 'The line takes an hour on a summer Saturday.']), rows: [PHOTO('Post the turnaround'), STRANGER('Chat in line', 'Everyone has a while', ['customer', 'founder'])] },
}

// venues: the Exploratorium.
const EXPLORATORIUM: Place = {
  title: () => 'Exploratorium',
  status: (c) => (liveEvent(c) ? 'After Dark: a bar among the exhibits, adults only.' : quip(c, ['Put your hand through the tornado.', 'The Tinkering Studio is always building something.', 'Crawl through the Tactile Dome in the dark.'])),
  rows: [
    { id: 'tickets', title: 'Tickets', sub: 'At the front desk', goals: ['buy'], run: shop() },
    LAWN('Try the exhibits'),
    EVENT('After Dark', 'Thursday evenings, 6 to 9'),
    NETWORK(['engineer', 'founder', 'customer'], 'Talk at the exhibits', 'Engineers and the curious'),
  ],
}

/** The landmarks by building id, and floors that are places of their own by map id. */
const BY_ID: Record<string, Place> = { exploratorium: EXPLORATORIUM, ferry_building: FERRY, founder_club: FERRY, n_the_landing: LANDING, arena: CHASE, ballpark: ORACLE, city_hall: CITY_HALL_ROTUNDA, why_combinator: YC_OFFICE, city_lights: CITY_LIGHTS, vesuvio: VESUVIO, boudin: BOUDIN, castro_theatre: CASTRO_THEATRE, internet_archive: INTERNET_ARCHIVE }
const BY_MAP: Record<string, Place> = { 'b:founder_club:1': SHACK15, 'b:arena:1': { ...CHASE, title: () => 'American Airlines Center suite' }, 'b:n_the_landing:99': { ...LANDING, title: () => 'The Landing, roof deck' } }

const BY_KIND: Record<string, Place> = {
  recruiter: RECRUITER,
  agency: RECRUITER,
  university: CAMPUS,
  school: CAMPUS,
  office: BIZ,
  shipping: PORT,
  port: PORT,
  fish_market: PORT,
  cafe: CAFE,
  boba: CAFE,
  bakery: CAFE,
  bar: BAR,
  night_club: BAR,
  city_hall: CITY_HALL,
  vc_firm: VC,
  accelerator: YC,
  bank: BANK,
  hospital: HOSPITAL,
  clinic: HOSPITAL,
  grocery: GROCERY,
  supermarket: GROCERY,
  market: GROCERY,
  government: CITY_HALL,
  bodega: GROCERY,
  market_hall: GROCERY,
  gym: GYM,
  climbing: GYM,
  yoga: GYM,
  dealership: DEALERSHIP,
  pawn: PAWN,
  pawn_shop: PAWN,
  coworking: COWORKING,
  startup_loft: COWORKING,
  hacker_house: HACKER_HOUSE,
  restaurant: RESTAURANT,
  fine_dining: RESTAURANT,
  taqueria: RESTAURANT,
  exchange: EXCHANGE,
  defense: DEFENSE,
  military: DEFENSE,
  lab: FACTORY,
  factory: FACTORY,
  expo: EXPO,
  museum: EXPO,
  law_firm: LAW,
}

// ---------------------------------------------------------------- where you are

/** A stable key for the place a map belongs to (floors of one building share it). */
export function placeKey(map: string): string {
  if (map.startsWith('u:') || map.startsWith('s:')) return map
  if (map.startsWith('b:')) return `b:${map.split(':')[1]}`
  return map
}

function ctxFor(map: string): PlaceCtx | null {
  const s = getUi()
  if (!s.me) return null
  const building = map.includes(':') ? buildingById(map.split(':')[1]!) : undefined
  return { me: s.me, co: s.company, hud: s.hud, fta: s.fta, map, building, kind: building?.kind ?? map }
}

export interface Card {
  key: string
  ctx: PlaceCtx
  title: string
  area: string
  status: string
  rows: (Omit<Row, 'sub'> & { sub: string; locked: string | null; hot: boolean; challenge: string | null })[]
}

/** What the objective is about, as goal tags, to light up the row that moves it. */
function objectiveTags(hud: Hud | null): Set<string> {
  const out = new Set<string>()
  if (!hud) return out
  const o = hud.objective
  if (o.target?.app) out.add(o.target.app)
  const t = o.title.toLowerCase()
  if (/build|ship/.test(t)) out.add('ship')
  if (/customer|sell|arr|revenue/.test(t)) out.add('sell')
  if (/hire|team/.test(t)) out.add('hire')
  if (/raise|seed|series|unicorn/.test(t)) out.add('raise')
  if (/office|desk|floor/.test(t)) out.add('office')
  if (/launch/.test(t)) out.add('launch')
  if (/ipo|bell/.test(t)) out.add('ipo')
  return out
}

/** Is this place where a set piece happens (a building and floor, or any building of a kind)? */
function sceneHere(place: ScenePlace, c: PlaceCtx): boolean {
  if (!c.building) return false
  if (place.building && buildingById(place.building)) return c.building.id === place.building && (place.floor === undefined || Number(c.map.split(':')[2] ?? 0) === place.floor)
  return !!place.group && placeMatches(place.group, c.kind)
}

/** Set pieces and culture events that happen here, as rows at the top of the card. */
function depthRows(c: PlaceCtx): Row[] {
  const d = getUi().depth
  if (!d || !c.building || !c.co) return []
  const out: Row[] = []
  for (const sc of d.cards) {
    if (!sc.place || !sceneHere(sc.place, c)) continue
    const opens = sc.opensAt
    out.push({ id: `scene:${sc.id}:${sc.meeting ?? ''}`, title: sc.title, sub: opens ? `${sc.label} · ${sc.kind === 'chain' ? 'try again' : 'starts'} ${worldTime(opens).label}` : `${sc.label}. ${sc.how}`, lock: () => (opens ? (sc.kind === 'chain' ? 'Later' : 'Not yet') : null), goals: ['scene'], run: () => openScene(sc.id, sc.meeting) })
  }
  const day = worldTime(Date.now()).day
  for (const kind of ['offsite', 'party'] as const) {
    const def = CULTURE[kind]
    if (def.place.building !== c.building.id) continue
    const info = d.culture[kind]
    out.push({ id: `culture:${kind}`, title: def.title, sub: `${def.how} ${money(info.cost)} for the team · morale +${def.morale}${def.hype ? `, hype +${def.hype}` : ''}`, lock: () => (!c.co?.employees.length ? 'Hire first' : info.readyDay > day ? `In ${info.readyDay - day}d` : cashOf(c.hud) < info.cost ? money(info.cost) : null), goals: ['team'], run: () => act('culture', { kind }) })
  }
  return out
}

const hourText = (h: number) => {
  const hh = ((Math.floor(h) % 24) + 24) % 24
  return hh === 0 ? 'midnight' : hh === 12 ? 'noon' : `${hh % 12}${hh < 12 ? 'am' : 'pm'}`
}
/** "Open 7am–7pm", "Open all day". */
const hoursLine = ([a, b]: readonly [number, number]) => (b - a >= 24 ? 'Open all day' : `Open ${hourText(a)}–${hourText(b)}`)

/** The card for a map, or null when the place has none. */
export function cardFor(map: string): Card | null {
  const c = ctxFor(map)
  if (!c || brokeInto(map)) return null // play: nobody's serving you after a break-in
  const home = !!c.me.home && map === c.me.home
  const office = !!c.co && (map === c.co.office || !!c.co.extraOffices?.includes(map))
  const scenes = home || office ? [] : depthRows(c)
  let place = home ? HOME : office ? OFFICE : map.startsWith('b:') ? (c.building && isFence(c.building) ? PAWN : (BY_MAP[map] ?? (c.building && (BY_ID[c.building.id] ?? BY_NAME[c.building.name])) ?? BY_KIND[c.kind])) : map.startsWith('p:') ? AREA[map.slice(2)] : undefined // play: pawn shops; the landmarks' own cards; lm: founder spots, parks and plazas
  // A place with no card of its own still gets one when a set piece happens there.
  if (!place && scenes.length) place = { title: (x) => x.building?.name ?? 'Here', status: () => 'Someone here is expecting you.', rows: [] }
  if (!place) return null
  const tags = objectiveTags(c.hud)
  const live = c.hud?.challenges ?? []
  // Challenges that name this kind of place become rows of their own.
  const extra: Row[] = []
  if (c.building && !home && !office)
    for (const ch of live) {
      if (!ch.place || !placeMatches(ch.place, c.kind) || ch.type === 'visit') continue
      const roles = ch.role ? [ch.role] : archetypeOf(c.co?.archetype).roles
      const talks = ch.type !== 'buy' && ch.type !== 'attend'
      extra.push({ id: `ch:${ch.id}`, title: ch.title, sub: ch.how, goals: [ch.type], who: talks ? roles : undefined, run: ch.type === 'buy' ? shop() : ch.type === 'attend' ? attend() : talk(roles, ch.type === 'sell' || ch.type === 'talk_to' ? pitchLine : undefined) })
    }
  const next = getUi().depth?.next
  const rows = [...scenes, ...extra, ...place.rows].map((r) => {
    const locked = (r.lock?.(c) || null) as string | null
    const hot = (!!next && r.id === `scene:${next.id}:${next.meeting ?? ''}`) || (!r.id.startsWith('scene:') && !!r.goals?.some((g) => tags.has(g)))
    const ch = live.find((x) => r.goals?.includes(x.type))
    return { ...r, sub: typeof r.sub === 'function' ? r.sub(c) : r.sub, locked, hot, challenge: ch && !r.id.startsWith('ch:') ? ch.title : null }
  })
  // lm: the place's real hours beside the neighbourhood
  const area = [c.building?.district, c.building?.hours ? hoursLine(c.building.hours) : ''].filter(Boolean).join(' · ')
  return { key: placeKey(map), ctx: c, title: place.title(c), area, status: place.status(c), rows }
}

/** Where the player's card comes from: the map indoors; outdoors, the park, plaza or landmark you stand in if it has a card. */
export function placeMapHere(): string | null {
  const m = game?.map
  if (!m) return null
  if (!m.outdoor) return m.id
  const k = spotKey() // lm:
  return k.startsWith('p:') && AREA[k.slice(2)] ? k : m.id
}

/** The card for where the player is now. */
export const cardHere = (): Card | null => {
  const m = placeMapHere()
  return m ? cardFor(m) : null
}
