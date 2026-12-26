// Everything with a price: coffee and burritos, Equinox memberships, Patagonia vests, MacBooks,
// drones, Teslas, lawyers, billboards. Food and drink, and outings, give a productivity boost sized
// by the price (shared/boosts.ts); other effects are health and skill experience. `company` items
// are paid from the company's account. Cars, Oscar health plans and Lemonade car cover have their
// own tables below.

import { type Boost, boostText, foodBoost, pricedBoost } from '../../shared/boosts'
import type { Skill } from '../../shared/model'

export type ItemKind = 'food' | 'drink' | 'membership' | 'wear' | 'laptop' | 'vehicle' | 'book' | 'ticket' | 'service' | 'campaign' | 'collectible' | 'consumable' | 'stay' | 'gadget' | 'stolen' | 'key'

export interface ItemDef {
  id: string
  name: string
  price: number
  kind: ItemKind
  /** One emoji-free word for the icon painter. */
  icon?: string
  /** Caffeinated: its boost is the coffee one, which stacks with a meal's. */
  coffee?: boolean
  /** An outing (a class, a game, a show): a fun boost, like a meal's. */
  fun?: boolean
  health?: number
  xp?: Partial<Record<Skill, number>>
  /** Membership length in game days. */
  days?: number
  /** Worn items change the look and lift a skill while worn. */
  wear?: { slot: 'top' | 'shoes' | 'hat' | 'glasses' | 'extra'; patch: Record<string, unknown>; boost?: Partial<Record<Skill, number>> }
  /** Laptops: work speed multiplier. */
  speed?: number
  /** Paid by the company, not the player. */
  company?: boolean
  note?: string
  /** Kept in the inventory (consumed later) rather than used on the spot. */
  keep?: boolean
  /** Stolen: sells only at a discount, and being caught with it is a crime. */
  stolen?: boolean
  /** Can't be sold (keys, services). */
  bound?: boolean
}

export const ITEMS: ItemDef[] = [
  // coffee and snacks
  { id: 'latte', name: 'Oat milk latte', price: 7, kind: 'drink', coffee: true },
  { id: 'drip', name: 'Drip coffee', price: 4, kind: 'drink', coffee: true },
  { id: 'coffee', name: 'Ascension Coffee cold brew', price: 6, kind: 'drink', coffee: true, keep: true },
  { id: 'matcha', name: 'Iced matcha', price: 8, kind: 'drink', coffee: true },
  { id: 'boba', name: 'Brown sugar boba', price: 7, kind: 'drink' },
  { id: 'smoothie', name: 'Protein smoothie', price: 14, kind: 'drink', health: 2 },
  { id: 'energy_drink', name: 'Celsius', price: 4, kind: 'drink', coffee: true, keep: true },
  { id: 'croissant', name: 'Arsicault croissant', price: 6, kind: 'food' },
  { id: 'avocado_toast', name: 'Avocado toast', price: 16, kind: 'food' },
  { id: 'cookie', name: 'Cookie', price: 4, kind: 'food' },
  { id: 'sourdough', name: 'Easy Tiger sourdough', price: 12, kind: 'food', keep: true },
  { id: 'sandwich', name: 'Deli sandwich', price: 13, kind: 'food' },
  { id: 'snacks', name: 'Snacks', price: 6, kind: 'food', keep: true },
  { id: 'soylent', name: 'Soylent', price: 4, kind: 'food', keep: true },
  // meals
  { id: 'burrito', name: 'Dallas burrito', price: 14, kind: 'food' },
  { id: 'tacos', name: 'Tacos al pastor', price: 12, kind: 'food' },
  { id: 'horchata', name: 'Horchata', price: 4, kind: 'drink' },
  { id: 'lunch_bowl', name: 'Sweetgreen bowl', price: 18, kind: 'food', health: 2 },
  { id: 'dinner', name: 'Dinner', price: 45, kind: 'food' },
  { id: 'ramen', name: 'Ramen', price: 19, kind: 'food' },
  { id: 'pizza_slice', name: 'Pizza slice', price: 6, kind: 'food' },
  { id: 'tasting_menu', name: 'Tasting menu', price: 380, kind: 'food', note: 'Bring an investor: dinners make them like you.' },
  { id: 'wine_pairing', name: 'Wine pairing', price: 220, kind: 'drink' },
  { id: 'beer', name: 'Pint', price: 9, kind: 'drink' },
  { id: 'cocktail', name: 'Cocktail', price: 18, kind: 'drink' },
  { id: 'mocktail', name: 'Mocktail', price: 12, kind: 'drink' },
  { id: 'clam_chowder', name: 'Clam chowder in a bread bowl', price: 15, kind: 'food' },
  { id: 'crab', name: 'Dungeness crab', price: 55, kind: 'food' },
  { id: 'oysters', name: 'Half dozen oysters', price: 32, kind: 'food' },
  { id: 'cheese_plate', name: 'Cheese plate', price: 28, kind: 'food' },
  { id: 'hot_fudge_sundae', name: 'Ghirardelli sundae', price: 16, kind: 'food' },
  { id: 'garlic_fries', name: 'Garlic fries', price: 12, kind: 'food' },
  { id: 'groceries_week', name: 'A week of H-E-B groceries', price: 140, kind: 'food', keep: false, note: 'Fills your fridge: meals at home cost nothing for 7 days.', days: 7 },
  { id: 'meal_kit', name: 'Meal kit', price: 70, kind: 'food' },
  // memberships and classes
  { id: 'gym_day', name: 'Day pass', price: 40, kind: 'ticket', note: 'Work out here today.' },
  { id: 'gym_month', name: 'Equinox membership', price: 260, kind: 'membership', days: 30, note: 'Work out any day: a workout boost.' },
  { id: 'climb_day', name: 'Climbing day pass', price: 32, kind: 'ticket' },
  { id: 'climb_month', name: 'Dallas Bouldering Project membership', price: 120, kind: 'membership', days: 30 },
  { id: 'yoga_class', name: 'Yoga class', price: 30, kind: 'ticket', fun: true, health: 3 },
  { id: 'desk_day', name: 'Coworking day pass', price: 35, kind: 'ticket', note: 'A desk for today: work faster, meet founders.' },
  { id: 'desk_month', name: 'Coworking membership', price: 450, kind: 'membership', days: 30, company: true, note: 'Desks for your team without an office.' },
  { id: 'cover', name: 'Club cover', price: 25, kind: 'ticket', fun: true },
  { id: 'museum_ticket', name: 'Museum ticket', price: 30, kind: 'ticket', fun: true, xp: { design: 15 } },
  { id: 'ballgame_ticket', name: 'Giants ticket', price: 45, kind: 'ticket', fun: true },
  { id: 'concert_ticket', name: 'Concert ticket', price: 110, kind: 'ticket', fun: true },
  { id: 'tower_ticket', name: 'Tower ticket', price: 10, kind: 'ticket', fun: true },
  { id: 'hotel_night', name: 'Hotel suite for the afternoon', price: 420, kind: 'stay', note: 'A nap in a real bed: a big rest boost.' },
  { id: 'souvenir', name: 'I ♥ Dallas hoodie', price: 35, kind: 'wear', wear: { slot: 'top', patch: { top: 'hoodie', topColor: '#c8463a' } } },
  // clothes
  { id: 'vest', name: 'Patagonia vest', price: 159, kind: 'wear', wear: { slot: 'top', patch: { top: 'vest', topColor: '#2f3b52', topColor2: '#7aa6d6' }, boost: { fundraising: 8 } }, note: 'The midlayer uniform. Investors trust it.' },
  { id: 'hoodie', name: 'Company hoodie', price: 75, kind: 'wear', wear: { slot: 'top', patch: { top: 'hoodie', topColor: '#1f2228' }, boost: { engineering: 3, leadership: 2 } } },
  { id: 'wool_sneakers', name: 'Allbirds Wool Runners', price: 110, kind: 'wear', wear: { slot: 'shoes', patch: { shoes: 'wool', shoeColor: '#8a8f99' }, boost: { charisma: 2 } } },
  { id: 'suit', name: 'Tailored suit', price: 1400, kind: 'wear', wear: { slot: 'top', patch: { top: 'suit', topColor: '#23283a', topColor2: '#8c1f2b' }, boost: { sales: 6, fundraising: 4 } }, note: 'Government and enterprise buyers like a suit.' },
  { id: 'cap', name: 'YC cap', price: 30, kind: 'wear', wear: { slot: 'hat', patch: { hat: 'cap', hatColor: '#f26522' } } },
  { id: 'sunglasses', name: 'Ray-Bans', price: 180, kind: 'wear', wear: { slot: 'glasses', patch: { glasses: 'sun' }, boost: { charisma: 3 } } },
  { id: 'backpack', name: 'Laptop backpack', price: 120, kind: 'wear', wear: { slot: 'extra', patch: { extras: ['backpack'] } } },
  { id: 'helmet', name: 'Bike helmet', price: 70, kind: 'wear', wear: { slot: 'hat', patch: { hat: 'helmet', hatColor: '#e6c26a' } } },
  // tech and gadgets
  { id: 'laptop_air', name: 'MacBook Air', price: 1099, kind: 'laptop', speed: 1.25 },
  { id: 'laptop_pro', name: 'MacBook Pro', price: 1999, kind: 'laptop', speed: 1.55 },
  { id: 'laptop_max', name: 'MacBook Pro Max', price: 3999, kind: 'laptop', speed: 1.9 },
  { id: 'phone', name: 'iPhone 17 Pro', price: 1099, kind: 'gadget' },
  { id: 'airpods', name: 'AirPods Pro', price: 249, kind: 'wear', wear: { slot: 'extra', patch: { extras: ['airpods'] }, boost: { engineering: 1 } } },
  { id: 'monitor', name: 'Studio Display', price: 1599, kind: 'laptop', speed: 0.15, note: 'Adds to your laptop’s speed at home and at the office.' },
  { id: 'drone', name: 'DJI Mini 4 Pro', price: 759, kind: 'gadget', keep: true, xp: { engineering: 10 }, note: 'Fly it in a park. Drone companies build faster with one.' },
  { id: 'vr_headset', name: 'Meta Quest 3', price: 499, kind: 'gadget', keep: true, xp: { design: 10 }, note: 'A demo anyone can try.' },
  { id: 'vision_pro', name: 'Apple Vision Pro', price: 3499, kind: 'gadget', keep: true, xp: { design: 20 }, note: 'The demo that makes investors lean in.' },
  { id: 'robot_kit', name: 'Robot dev kit', price: 349, kind: 'gadget', keep: true, xp: { engineering: 20 }, note: 'Servos, a Raspberry Pi and a weekend.' },
  { id: 'car_keys', name: 'Car keys', price: 0, kind: 'key', bound: true, note: 'Your car. Find it on the map.' },
  // vehicles (cars are bought with car_buy; see CARS)
  { id: 'ebike', name: 'E-bike', price: 2200, kind: 'vehicle', note: 'Your own bike: no docks, faster than walking.' },
  // stolen goods: worth something to a fence, trouble if you're caught with them
  { id: 'stolen_laptop', name: 'A laptop that isn’t yours', price: 600, kind: 'stolen', keep: true, stolen: true },
  { id: 'stolen_phone', name: 'A phone that isn’t yours', price: 350, kind: 'stolen', keep: true, stolen: true },
  { id: 'stolen_bike', name: 'A hot e-bike', price: 900, kind: 'stolen', keep: true, stolen: true },
  { id: 'stolen_art', name: 'Lobby art', price: 2500, kind: 'stolen', keep: true, stolen: true },
  { id: 'stolen_server', name: 'A rack server', price: 1800, kind: 'stolen', keep: true, stolen: true },
  { id: 'stolen_badge', name: 'Cloned badge', price: 200, kind: 'stolen', keep: true, stolen: true, note: 'Opens one office after hours.' },
  { id: 'stolen_leads', name: 'A drive of sales leads', price: 1200, kind: 'stolen', keep: true, stolen: true },
  // books
  { id: 'book_sales', name: 'The Challenger Sale', price: 28, kind: 'book', xp: { sales: 120 } },
  { id: 'book_fundraising', name: 'Venture Deals', price: 32, kind: 'book', xp: { fundraising: 120, finance: 40 } },
  { id: 'book_engineering', name: 'Designing Data-Intensive Applications', price: 45, kind: 'book', xp: { engineering: 140 } },
  { id: 'book_management', name: 'High Output Management', price: 26, kind: 'book', xp: { leadership: 130 } },
  // services
  { id: 'checkup', name: 'Checkup', price: 120, kind: 'service', health: 25 },
  { id: 'er_visit', name: 'Urgent care', price: 900, kind: 'service', health: 60 },
  { id: 'business_license', name: 'Dallas business registration', price: 95, kind: 'service', company: true, note: 'Required to sell in the city.' },
  { id: 'incorporate', name: 'Delaware incorporation (Stripe Atlas)', price: 500, kind: 'service', note: 'Makes it a real company: you can raise money.' },
  { id: 'legal_retainer', name: 'Startup lawyer retainer', price: 5000, kind: 'service', company: true, note: 'Better terms, safer contracts, a lawyer in court.' },
  { id: 'lawsuit_file', name: 'File a lawsuit', price: 15000, kind: 'service', company: true },
  { id: 'loan_small', name: 'Small business loan', price: 0, kind: 'service', note: '$50K at 12%: paid back over 120 days.' },
  { id: 'venture_debt', name: 'Venture debt', price: 0, kind: 'service', note: 'Up to a third of your last round, at 14%.' },
  { id: 'recruit_search', name: 'Recruiter search', price: 25000, kind: 'service', company: true, note: 'A recruiter sends you three strong candidates.' },
  { id: 'bail', name: 'Bail', price: 0, kind: 'service' },
  // marketing campaigns, paid by the company
  { id: 'campaign_billboard', name: 'Billboard on I-35', price: 30000, kind: 'campaign', company: true, note: 'Two weeks of drivers on I-35. Great for consumer apps.' },
  { id: 'campaign_social', name: 'X and Instagram ads', price: 8000, kind: 'campaign', company: true, note: 'Targeted ads: steady users if the message lands.' },
  { id: 'campaign_influencer', name: 'Influencer deal', price: 15000, kind: 'campaign', company: true, note: 'A creator posts about you. High variance.' },
  { id: 'campaign_pr', name: 'PR push', price: 20000, kind: 'campaign', company: true, note: 'TechCrunch coverage if the story is good: hype and inbound.' },
]

const BY_ID = new Map(ITEMS.map((i) => [i.id, i]))
/** Old ids that saves and shop lists may still name. */
const ALIASES: Record<string, string> = { tezla: 'model3', cyberbruck: 'cybertruck', car_used: 'prius' }

export const itemDef = (id: string): ItemDef | undefined => BY_ID.get(ALIASES[id] ?? id)

/** The boost having it starts: a meal's or a coffee's, an outing's, a hotel nap's; null for anything else. */
export function itemBoost(d: ItemDef, now: number): Boost | null {
  if (d.fun) return pricedBoost('fun', 'Fun', d.price, now)
  if (d.kind === 'stay') return pricedBoost('rest', 'Rested', d.price, now)
  return (d.kind === 'food' || d.kind === 'drink') && !d.days ? foodBoost(d.price, d.coffee, now) : null
}

/** What having it does, for a shop row: "+15% productivity for 2 min · Health +3". */
export function itemEffects(d: ItemDef): string {
  const b = itemBoost(d, 0)
  return [b ? boostText(b, 0) : '', d.health ? `Health ${d.health > 0 ? '+' : ''}${d.health}` : ''].filter(Boolean).join(' · ')
}

/** Adds an item on the server at runtime (a module's own goods). The page won't know its name. */
export function registerItem(def: ItemDef): void {
  BY_ID.set(def.id, def)
}

/** Furniture carried in the inventory: `furn:<object kind>`. */
export const FURNITURE_PREFIX = 'furn:'
export const isFurniture = (id: string) => id.startsWith(FURNITURE_PREFIX)

/** What a used item fetches: 40% of its price, a quarter for stolen goods. */
export const resaleValue = (def: ItemDef) => (def.bound ? 0 : Math.round(def.price * (def.stolen ? 0.25 : 0.4)))

export const INVENTORY_SLOTS = 30

// ---------------------------------------------------------------- cars and cover

export interface CarDef {
  id: string
  name: string
  price: number
  /** Lemonade car insurance, USD a month. */
  insurance: number
  /** Top speed, tiles a second. */
  speed: number
  seats: number
}

export const CARS: Record<string, CarDef> = {
  model3: { id: 'model3', name: 'Tesla Model 3', price: 42_490, insurance: 165, speed: 28, seats: 5 },
  modely: { id: 'modely', name: 'Tesla Model Y', price: 46_630, insurance: 180, speed: 27, seats: 5 },
  cybertruck: { id: 'cybertruck', name: 'Tesla Cybertruck', price: 79_990, insurance: 290, speed: 26, seats: 5 },
  prius: { id: 'prius', name: 'Used Toyota Prius (2014)', price: 11_500, insurance: 95, speed: 22, seats: 5 },
}

/** A car by id (or an old shop id for one). */
export const carDef = (id: string): CarDef | undefined => CARS[ALIASES[id] ?? id]

/** Lemonade: what you pay on a claim before it pays the rest. */
export const CAR_DEDUCTIBLE = 500

/** Oscar health plans: a monthly premium and a deductible per plan month (30 game days). */
export const HEALTH_PLANS = {
  bronze: { name: 'Oscar Bronze', premium: 340, deductible: 6_000 },
  gold: { name: 'Oscar Gold', premium: 610, deductible: 1_000 },
} as const

/** Transit fares and speeds (tiles per second; a tile is 8 m). Lime and Lyft bikes are free. */
export const TRANSIT = {
  walk: { speed: 7, run: 12 },
  scooter: { unlock: 0, perMinute: 0, speed: 18 },
  bike: { perRide: 0, speed: 15 },
  ebike: { speed: 16 },
  car: { speed: 28, parking: 6 },
  /** Waymo: a base fare and a rate per mile, with a minimum. */
  waymo: { base: 6, perMile: 2.2, min: 9 },
  /** The old per-tile Waymo fare the page's `fare` action still sends. */
  waymore: { base: 6, perTile: 0.011, wait: 1 },
  muni: { fare: 3 },
  bart: { base: 2.4, perStop: 0.45, sfo: 10.95 },
  caltrain: { fare: 9.5 },
  ferry: { fare: 12, alcatraz: 45 },
  cable: { fare: 8 },
} as const

/** What DoorDash and Amazon sell from the phone. */
export const DELIVERY_MENU = ['burrito', 'ramen', 'lunch_bowl', 'pizza_slice', 'tacos', 'boba', 'dinner', 'coffee'] as const
export const DELIVERY_FEE = 9
/** The International Terminal's own counters at DAL: what DoorDash brings you before you're in the city. */
export const SFO_FOOD_COURT = [
  { id: 'sfo_tomokazu', name: 'Sky House Kitchen', food: 'japanese' },
  { id: 'sfo_napa_farms', name: 'Dallas Farmers Market To Go', food: 'market' },
  { id: 'sfo_gotts', name: 'Whataburger', food: 'burgers' },
  { id: 'sfo_andale', name: 'Fuel City Tacos Express', food: 'mexican' },
  { id: 'sfo_peets', name: 'Ascension Coffee', food: 'coffee' },
] as const
export const AMAZON_CATALOG = ['snacks', 'soylent', 'energy_drink', 'backpack', 'airpods', 'monitor', 'book_sales', 'book_fundraising', 'book_engineering', 'book_management', 'wool_sneakers', 'hoodie', 'drone', 'vr_headset', 'robot_kit', 'laptop_air', 'laptop_pro', 'phone'] as const
/** @deprecated The old name the page still imports. */
export const AMAZIN_CATALOG = AMAZON_CATALOG
