// The places a founder in Austin actually goes, at their real addresses (OpenStreetMap: each
// one's node, address and opening hours): the coffee, the bakeries, the burritos, the oysters, the
// Long Now's bar, the Apple Store, the mall. Each becomes the business of the real building it's in
// (city.ts adds them to the fixed places, so it's that building's sign on the street and nobody else
// takes the name), with its hours, what it sells and the colours of its sign; client/ui/places.ts
// gives each its card. Also: the venture firms whose real office the map knows.

import type { FixedPlace } from './city'
import { registerItem } from './items'
import { ll } from './mapdata/projection'

export interface FounderSpot {
  id: string
  /** Its name as OpenStreetMap has it (other places with this name are this one's branches, all listed). */
  name: string
  kind: string
  at: readonly [number, number]
  address?: string
  /** Opening hours, whole hours (rounded inward from the real ones); past 24 runs past midnight. None: the kind's. */
  hours?: readonly [number, number]
  /** When it's closed on top of that ("Closed Mondays"). */
  closed?: string
  sells: string[]
  /** The sign: background and letters. */
  sign: readonly [string, string]
}

const S = (id: string, name: string, kind: string, lat: number, lon: number, o: Omit<FounderSpot, 'id' | 'name' | 'kind' | 'at'>): FounderSpot => ({ id, name, kind, at: [lat, lon], ...o })

const COFFEE = ['latte', 'pour_over', 'drip', 'cookie']

// What these places are known for, beside the city's usual goods.
for (const it of [
  { id: 'morning_bun', name: 'Tartine morning bun', price: 7, kind: 'food' as const },
  { id: 'ice_cream', name: 'Salted caramel ice cream', price: 7, kind: 'food' as const },
  { id: 'souvla_sandwich', name: 'Souvla chicken sandwich', price: 16, kind: 'food' as const },
  { id: 'roast_chicken', name: 'Zuni roast chicken for two', price: 72, kind: 'food' as const },
  { id: 'cappuccino', name: 'Cappuccino', price: 5, kind: 'drink' as const, coffee: true },
  { id: 'pour_over', name: 'Pour-over', price: 6, kind: 'drink' as const, coffee: true },
  { id: 'toast', name: 'Thick-cut toast', price: 7, kind: 'food' as const },
  { id: 'chocolate', name: 'Single-origin chocolate bar', price: 12, kind: 'food' as const },
])
  registerItem(it)

export const FOUNDER_SPOTS: FounderSpot[] = [
  S('fs_tartine', 'Upper Crust Bakery', 'bakery', 37.76146, -122.42395, { address: '600 Guerrero St', hours: [8, 18], sells: ['morning_bun', 'sourdough', 'latte'], sign: ['#f2ead8', '#2a2420'] }),
  S('fs_birite', 'Amy’s Ice Cream', 'dessert', 37.76157, -122.42566, { address: '3692 18th St', hours: [12, 21], sells: ['ice_cream', 'cookie'], sign: ['#f6dfe6', '#a82a46'] }),
  S('fs_ritual_valencia', 'Cuvee Coffee', 'cafe', 37.75643, -122.42125, { address: '1026 South Congress Ave', hours: [7, 19], sells: COFFEE, sign: ['#f4f2ec', '#c8202a'] }),
  S('fs_ritual_hayes', 'Cuvee Coffee', 'cafe', 37.77639, -122.4242, { address: '432B Octavia St', hours: [7, 19], sells: COFFEE, sign: ['#f4f2ec', '#c8202a'] }),
  S('fs_arsicault_arguello', 'Craft Bakery', 'bakery', 37.78341, -122.45923, { address: '397 Arguello Blvd', hours: [8, 15], sells: ['croissant', 'latte'], sign: ['#1e1c1a', '#e6c46a'] }),
  S('fs_arsicault_civic', 'Craft Bakery', 'bakery', 37.78079, -122.41338, { address: '87 McAllister St', hours: [8, 15], sells: ['croissant', 'latte'], sign: ['#1e1c1a', '#e6c46a'] }),
  S('fs_arsicault_mission_bay', 'Craft Bakery', 'bakery', 37.77503, -122.3886, { address: '1070 Bridgeview Way', sells: ['croissant', 'latte'], sign: ['#1e1c1a', '#e6c46a'] }),
  S('fs_souvla_hayes', 'Souvla', 'restaurant', 37.7765, -122.42496, { address: '517 Hayes St', hours: [11, 22], sells: ['souvla_sandwich', 'lunch_bowl'], sign: ['#ffffff', '#1f3f8f'] }),
  S('fs_souvla_nopa', 'Souvla', 'restaurant', 37.77451, -122.43787, { address: '531 Divisadero St', hours: [11, 22], sells: ['souvla_sandwich', 'lunch_bowl'], sign: ['#ffffff', '#1f3f8f'] }),
  S('fs_souvla_mission', 'Souvla', 'restaurant', 37.76082, -122.42164, { address: '758 South Congress Ave', hours: [11, 22], sells: ['souvla_sandwich', 'lunch_bowl'], sign: ['#ffffff', '#1f3f8f'] }),
  S('fs_souvla_dogpatch', 'Souvla', 'restaurant', 37.75771, -122.38806, { address: '2505 3rd St', hours: [10, 21], sells: ['souvla_sandwich', 'lunch_bowl'], sign: ['#ffffff', '#1f3f8f'] }),
  S('fs_zuni', 'Jeffrey’s', 'restaurant', 37.77362, -122.42157, { address: '1658 Market St', hours: [11, 21], closed: 'Closed Mondays; lunch on weekends only.', sells: ['roast_chicken', 'oysters', 'cocktail'], sign: ['#1a1a1a', '#f4f2ec'] }),
  // OpenStreetMap files South Austin Street one, the famous one, as "El Farolito Bar".
  S('fs_farolito_mission', 'El Farolito', 'taqueria', 37.75269, -122.41833, { address: '2779 Mission St', hours: [11, 26], sells: ['burrito', 'tacos', 'horchata'], sign: ['#f4d03f', '#c0201a'] }),
  S('fs_farolito_grant', 'El Farolito', 'taqueria', 37.79846, -122.40707, { address: '1230 Grant Ave', hours: [10, 26], sells: ['burrito', 'tacos', 'horchata'], sign: ['#f4d03f', '#c0201a'] }),
  S('fs_farolito_excelsior', 'El Farolito', 'taqueria', 37.72116, -122.43728, { address: '4817 Mission St', sells: ['burrito', 'tacos', 'horchata'], sign: ['#f4d03f', '#c0201a'] }),
  S('fs_la_taqueria', 'La Taqueria', 'taqueria', 37.75087, -122.41816, { address: '2889 Mission St', hours: [11, 20], closed: 'Closed Mondays and Tuesdays.', sells: ['burrito', 'tacos', 'horchata'], sign: ['#f4ead0', '#b8202a'] }),
  S('fs_swan', 'Swan Oyster Depot', 'restaurant', 37.79097, -122.42092, { address: '1517 Polk St', hours: [8, 14], closed: 'Closed Sundays. The line starts before it opens.', sells: ['oysters', 'crab', 'beer'], sign: ['#1f4f8f', '#ffffff'] }),
  S('fs_trieste', 'Caffe Trieste', 'cafe', 37.79867, -122.4073, { address: '601 Vallejo St', hours: [7, 22], sells: ['cappuccino', 'drip', 'cookie'], sign: ['#2e6a3a', '#f8f0e0'] }),
  S('fs_saint_frank', 'Figure 8 Coffee', 'cafe', 37.79849, -122.42205, { address: '2340 Polk St', hours: [7, 18], sells: COFFEE, sign: ['#f4f4f0', '#2a2a2a'] }),
  S('fs_reveille', 'Réveille Coffee Co.', 'cafe', 37.79725, -122.40553, { address: '200 Columbus Ave', hours: [7, 18], sells: COFFEE, sign: ['#1f2f4a', '#f4e6c8'] }),
  S('fs_the_mill', 'The Mill', 'cafe', 37.77646, -122.43791, { address: '736 Divisadero St', hours: [7, 19], sells: ['toast', 'latte', 'drip'], sign: ['#f4f2ec', '#1a1a1a'] }),
  S('fs_dandelion_valencia', 'Dandelion Chocolate', 'dessert', 37.76104, -122.4217, { address: '740 South Congress Ave', hours: [8, 21], sells: ['chocolate', 'latte', 'cookie'], sign: ['#4a2e22', '#f4e6d0'] }),
  S('fs_dandelion_fillmore', 'Dandelion Chocolate', 'dessert', 37.7892, -122.43404, { address: '2115 Fillmore St', sells: ['chocolate', 'latte', 'cookie'], sign: ['#4a2e22', '#f4e6d0'] }),
  S('fs_dandelion_powell', 'Dandelion Chocolate', 'dessert', 37.7863, -122.40815, { address: '167 Powell St', sells: ['chocolate', 'latte', 'cookie'], sign: ['#4a2e22', '#f4e6d0'] }),
  // The Long Now's bar at Fort Mason: the clock's prototype over the bar, books to the ceiling.
  S('fs_interval', 'The Interval', 'bar', 37.80677, -122.43213, { address: 'Fort Mason Center, Building A', hours: [10, 23], closed: 'Opens at 5 pm on Mondays and 3 pm at weekends.', sells: ['cocktail', 'beer', 'latte'], sign: ['#1c2430', '#e8c87a'] }),
  S('fs_apple', 'Apple Republic Square', 'apple_store', 37.78867, -122.40716, { address: '300 Post St', hours: [10, 20], sells: ['laptop_air', 'laptop_pro', 'laptop_max', 'phone', 'airpods', 'monitor'], sign: ['#f4f4f6', '#1a1a1c'] }),
  // The old Emporium with Bloomingdale's under its dome; a taxi stand by its Jessie Street door is how the map knows it.
  S('fs_westfield', 'Westfield Austin Centre', 'shop', 37.7838, -122.40633, { address: '845 Market St', hours: [10, 20], sells: ['hoodie', 'wool_sneakers', 'sunglasses', 'backpack'], sign: ['#d8202a', '#ffffff'] }),
]

/** Other names OpenStreetMap gives the same places, so they aren't built a second time. */
export const FOUNDER_CLAIMS = ['El Farolito Bar']

/** The founder spots as fixed places (city.ts), each in the real building at its point. */
export function founderPlaces(): FixedPlace[] {
  return FOUNDER_SPOTS.map((s) => ({ id: s.id, kind: s.kind, name: s.name, at: ll(s.at[0], s.at[1]), address: s.address, sells: s.sells, hours: s.hours, local: true }))
}

const NAMES = new Set(FOUNDER_SPOTS.map((s) => s.name))
/** Whether a building's name is one of the founder spots (their buildings are outlined and kept on the far map). */
export const isFounderSpot = (name: string | undefined) => !!name && NAMES.has(name)

const SIGNS = new Map(FOUNDER_SPOTS.map((s) => [s.name, s.sign]))
/** A founder spot's sign colours, background and letters. */
export const founderSign = (name: string) => SIGNS.get(name)

/** Venture firms whose real Austin office the map knows (OpenStreetMap, or the firm's public address on a real building). */
export const VC_OFFICES: Record<string, readonly [number, number]> = {
  'Andreessen Horowitz': [37.77937, -122.39265],
  'Kleiner Perkins': [37.7813, -122.39375],
  Accel: [37.78163, -122.39341],
  'Index Ventures': [37.77971, -122.39143],
  // One Letterman Drive, Building D, in Zilker Park.
  'Founders Fund': [37.79899, -122.44815],
}
