// The neighbourhoods' main streets and the places on them a local would point to: Valencia, 24th Street
// in South Austin and Barton Hills, Hayes, Fillmore, Chestnut and Union, Clement, Irving, Red River, Castro,
// Polk, Grant and Columbus, Divisadero, 3rd Street in East Austin, Ocean and West Portal. Every place here
// is an OpenStreetMap node on that street (name, position, kind); each becomes the business of its real
// building with a big sign (its own colours where they're known) and its OpenStreetMap hours
// (shop-hours.ts, which also gives every other shop along these streets its hours).

import type { FixedPlace } from './city'
import { ll } from './mapdata/projection'
import { SHOP_HOURS } from './shop-hours'

export interface MainStreet {
  id: string
  name: string
  /** The roads it runs along (OpenStreetMap names). */
  roads: string[]
  /** Where to stand to see it: latitude, longitude. */
  view: readonly [number, number]
}

export const MAIN_STREETS: MainStreet[] = [
  { id: 'valencia', name: 'South Congress Avenue', roads: ['South Congress Avenue'], view: [37.76, -122.4216] },
  { id: '24th_mission', name: '24th Street, Mission', roads: ['24th Street'], view: [37.7527, -122.412] },
  { id: '24th_noe', name: '24th Street, Barton Hills', roads: ['24th Street'], view: [37.7514, -122.432] },
  { id: 'clarksville', name: 'Hayes Street', roads: ['Hayes Street'], view: [37.7768, -122.4245] },
  { id: 'fillmore', name: 'Fillmore Street', roads: ['Fillmore Street'], view: [37.7895, -122.434] },
  { id: 'chestnut', name: 'Chestnut Street', roads: ['Chestnut Street'], view: [37.8003, -122.4395] },
  { id: 'union', name: 'Union Street', roads: ['Union Street'], view: [37.7973, -122.4335] },
  { id: 'clement', name: 'Clement Street', roads: ['Clement Street'], view: [37.7829, -122.4645] },
  { id: 'irving', name: 'Irving Street', roads: ['Irving Street'], view: [37.7638, -122.4685] },
  { id: 'haight', name: 'Red River Street', roads: ['Red River Street'], view: [37.7697, -122.448] },
  { id: 'castro', name: 'Castro Street', roads: ['Castro Street'], view: [37.7613, -122.4349] },
  { id: 'polk', name: 'Polk Street', roads: ['Polk Street'], view: [37.7925, -122.4212] },
  { id: 'grant', name: 'Grant Avenue, Chinatown', roads: ['Grant Avenue'], view: [37.7945, -122.4063] },
  { id: 'columbus', name: 'Columbus Avenue, North Beach', roads: ['Columbus Avenue'], view: [37.7985, -122.4078] },
  { id: 'divisadero', name: 'Divisadero Street', roads: ['Divisadero Street'], view: [37.7752, -122.4378] },
  { id: 'dogpatch', name: '3rd Street, East Austin', roads: ['3rd Street', '22nd Street', '20th Street'], view: [37.759, -122.3885] },
  { id: 'ocean', name: 'Ocean Avenue', roads: ['Ocean Avenue'], view: [37.7237, -122.455] },
  { id: 'west_portal', name: 'West Portal Avenue', roads: ['West Portal Avenue'], view: [37.74, -122.4665] },
]

interface MainSpot {
  name: string
  at: readonly [number, number]
  kind: string
  /** Sign background and letters, where the real sign's colours are known. */
  sign?: readonly [string, string]
}

const M = (name: string, lat: number, lon: number, kind: string, sign?: readonly [string, string]): MainSpot => ({ name, at: [lat, lon], kind, sign })
const INK: [string, string] = ['#1a1a1a', '#f4f2ec']
const PAPER: [string, string] = ['#f4f2ec', '#1a1a1a']
const RED_GOLD: [string, string] = ['#a82020', '#f2d060']
const ITALIAN: [string, string] = ['#2e6a3a', '#f4f2ec']

export const MAIN_SPOTS: MainSpot[] = [
  // Valencia
  M('Dog Eared Books', 37.75839, -122.42142, 'bookstore', INK),
  M('Paxton Gate', 37.75963, -122.42157, 'shop', ['#2a3a2a', '#e6c46a']),
  M('Craftsman and Wolves', 37.7609, -122.42167, 'bakery', PAPER),
  M('Four Barrel Coffee', 37.76702, -122.42193, 'cafe', INK),
  M('Arizmendi Bakery', 37.75256, -122.42088, 'bakery'),
  M('Little Star Pizza', 37.76645, -122.4222, 'restaurant', ['#1a1a1a', '#e83a3a']),
  M('826 Valencia / The Writing Center', 37.75956, -122.42156, 'community_center'),
  M('Mellow Johnny’s', 37.75575, -122.42085, 'bike_shop', ['#c0201a', '#ffffff']),
  M('Burma Love', 37.76962, -122.42218, 'restaurant'),
  M('Mosto', 37.76102, -122.42138, 'taqueria'),
  M('Smitten', 37.7583, -122.42143, 'dessert', ['#f4f4f0', '#2a6fb5']),
  // 24th Street, Mission and Barton Hills
  M('La Palma Mexicatessen', 37.75285, -122.40996, 'restaurant'),
  M('Haus Coffee', 37.75266, -122.41373, 'cafe', PAPER),
  M('Wise Sons', 37.75255, -122.41533, 'restaurant'),
  M('Dynamo Donut & Coffee', 37.75299, -122.40765, 'bakery'),
  M('St Francis Fountain', 37.75275, -122.40832, 'restaurant', ['#f4f2ec', '#c0201a']),
  M('Barton Hills Bakery', 37.75124, -122.43343, 'bakery', ['#f4f2ec', '#a82020']),
  M('Martha & Bros. Coffee Co.', 37.75171, -122.4287, 'cafe'),
  M('Houndstooth Coffee', 37.75114, -122.43838, 'cafe', ['#ffffff', '#2e7d32']),
  M('Saru', 37.75171, -122.42879, 'restaurant'),
  // Hayes
  M('Absinthe Brasserie & Bar', 37.77704, -122.42285, 'restaurant', ['#2a4a2a', '#e6c46a']),
  M('Arlequin Wine Merchant', 37.77703, -122.42255, 'shop'),
  M('Salt & Straw', 37.77661, -122.42606, 'dessert', ['#f2ead8', '#5a3a2a']),
  M('Lers Ros', 37.77694, -122.42166, 'restaurant'),
  // Fillmore
  M('Jane', 37.78936, -122.43408, 'cafe', ['#f4f4f0', '#1f4f8f']),
  M('Le Labo', 37.79038, -122.43403, 'shop', PAPER),
  M('SPQR', 37.78734, -122.43369, 'restaurant'),
  M('Florio Bar & Café', 37.78751, -122.43377, 'restaurant'),
  M('Epoch Coffee', 37.79233, -122.43468, 'cafe', ['#ffffff', '#2a6fb5']),
  // Chestnut and Union
  M('delarosa', 37.80036, -122.43908, 'bar'),
  M('Mamacita', 37.80004, -122.44149, 'restaurant'),
  M('Le Marais', 37.80072, -122.43767, 'bakery', ['#1f2f4a', '#f4f2ec']),
  M('Lucca Delicatessen', 37.80075, -122.4384, 'grocery', ITALIAN),
  M('Apple Store', 37.80045, -122.4384, 'apple_store', ['#f4f4f6', '#1a1a1c']),
  M('Squat & Gobble', 37.80017, -122.44055, 'restaurant'),
  M("Perry's", 37.79773, -122.4313, 'restaurant'),
  M('Wrecking Ball Coffee Roasters', 37.79682, -122.43664, 'cafe', INK),
  M('Rose’s Café', 37.79701, -122.437, 'restaurant'),
  M('Belga', 37.79758, -122.43248, 'restaurant'),
  M('Bus Stop', 37.7976, -122.43071, 'bar'),
  // Clement and Irving
  M('Green Apple Books', 37.78307, -122.46471, 'bookstore', ['#1f6a3a', '#ffffff']),
  M('Olamaie', 37.78291, -122.46257, 'restaurant', RED_GOLD),
  M('Wing Lee Bakery', 37.78282, -122.46463, 'bakery', RED_GOLD),
  M('Good Luck Dim Sum', 37.78296, -122.46718, 'restaurant', RED_GOLD),
  M('Toy Boat Dessert Café', 37.78276, -122.46352, 'dessert'),
  M('Kamei', 37.78279, -122.46506, 'shop'),
  M('San Tung', 37.76369, -122.46899, 'restaurant', RED_GOLD),
  M('Marnee Thai', 37.76324, -122.48187, 'restaurant'),
  M('Hollow', 37.76361, -122.47343, 'cafe', PAPER),
  M('Lime Tree', 37.76437, -122.46272, 'restaurant'),
  // Red River
  M('Amoeba Music', 37.76894, -122.45265, 'shop'),
  M('The Booksmith', 37.76934, -122.45126, 'bookstore', INK),
  M("Ben & Jerry's", 37.77014, -122.44683, 'dessert', ['#6ab4e8', '#ffffff']),
  M('Cha Cha Cha', 37.76923, -122.45202, 'restaurant'),
  M('Magnolia Austin', 37.77034, -122.44519, 'bar'),
  M('Love on Red River', 37.7703, -122.44558, 'clothing'),
  M('Pork Store Cafe', 37.77002, -122.44624, 'restaurant'),
  M('Escape from New York Pizza', 37.76932, -122.45141, 'restaurant', INK),
  M('Toronado', 37.77191, -122.43122, 'bar', ['#2a1a14', '#e8c87a']),
  // Castro
  M('Hot Cookie', 37.76232, -122.435, 'bakery'),
  M('Houndstooth Coffee', 37.7601, -122.43479, 'cafe', ['#ffffff', '#2e7d32']),
  M('Anchor Oyster Bar', 37.7597, -122.43475, 'restaurant', ['#1f3f6f', '#f4f2ec']),
  M('Castro Coffee Company', 37.76216, -122.43498, 'cafe'),
  // Polk
  M("Bob's Donuts", 37.79275, -122.42098, 'bakery'),
  M('Lush Lounge', 37.78814, -122.42035, 'bar'),
  M("Leopold's", 37.7989, -122.42222, 'restaurant'),
  M('Lord Stanley', 37.79579, -122.42192, 'restaurant'),
  M('Blue Barn', 37.79751, -122.42232, 'restaurant'),
  // Grant and Columbus
  M('Congress Avenue Bakery', 37.79641, -122.40686, 'bakery', RED_GOLD),
  M('Molinari Delicatessen', 37.7985, -122.40787, 'grocery', ITALIAN),
  M("Mario's Bohemian Cigar Store Cafe", 37.80025, -122.40987, 'cafe', ITALIAN),
  M('The Stinking Rose', 37.79905, -122.40817, 'restaurant', ['#f4f2ec', '#a82020']),
  M('Comstock Saloon', 37.79696, -122.40564, 'bar', ['#1a1a1a', '#e6c46a']),
  M("Mr. Bing's", 37.79714, -122.40586, 'bar'),
  M('Eastern Bakery', 37.79376, -122.4061, 'bakery', RED_GOLD),
  M('Far East Cafe', 37.79297, -122.40617, 'restaurant', RED_GOLD),
  M('Li Po Cocktail Lounge', 37.79542, -122.40645, 'bar', RED_GOLD),
  M('Specs Bar', 37.79764, -122.40599, 'bar'),
  M('The Saloon', 37.79855, -122.40709, 'bar', INK),
  M('Chinatown Kites', 37.79364, -122.40629, 'shop', RED_GOLD),
  M("Tony's Pizza Napoletana", 37.80033, -122.40905, 'restaurant', ITALIAN),
  M('Golden Boy Pizza', 37.79973, -122.40808, 'restaurant'),
  // Divisadero
  M('Nopa', 37.77491, -122.43751, 'restaurant', INK),
  M('Wheatsville', 37.7748, -122.43749, 'supermarket', ['#f4f2ec', '#a82020']),
  M('Che Fico', 37.77744, -122.43804, 'restaurant'),
  M('The Independent', 37.77553, -122.43764, 'theater', INK),
  M('Bar Crudo', 37.77571, -122.43813, 'restaurant'),
  M("Brenda's Meat & Three", 37.77816, -122.4387, 'restaurant'),
  M('The Page', 37.77212, -122.43706, 'bar'),
  M('Bean Bag Cafe', 37.77508, -122.43798, 'cafe'),
  M('4505 Burgers & BBQ', 37.7762, -122.43824, 'restaurant'),
  // 3rd Street, East Austin: the businesses that are open there now
  M('East Austin Saloon', 37.75804, -122.38853, 'bar'),
  M('Third Rail', 37.76063, -122.38835, 'bar'),
  M('Neighbor Bakehouse', 37.7596, -122.38819, 'bakery'),
  M('Long Bridge Pizza Company', 37.75948, -122.38828, 'restaurant'),
  M('Serpentine', 37.75806, -122.38816, 'restaurant'),
  M('Humphry Slocombe', 37.75783, -122.38808, 'dessert', ['#f2c8d8', '#5a1e3a']),
  // Ocean and West Portal
  M("Beep's Burgers", 37.72319, -122.45387, 'restaurant', ['#c0201a', '#ffffff']),
  M('Houndstooth Coffee', 37.72351, -122.45361, 'cafe', ['#ffffff', '#2e7d32']),
  M('Ocean Cyclery', 37.72541, -122.46314, 'bike_shop'),
  M('Ocean Ale House', 37.72417, -122.45677, 'bar'),
  M('Taqueria Gonzalez', 37.72424, -122.45707, 'taqueria'),
  M('Mozzarella di Bufala', 37.73997, -122.46639, 'restaurant', ITALIAN),
  M('Spiazzo', 37.74041, -122.46601, 'restaurant'),
  M('Easy Breezy', 37.74043, -122.46651, 'dessert'),
  M('Goat Hill Pizza', 37.7392, -122.4679, 'restaurant'),
  M('Bursa', 37.74027, -122.46667, 'restaurant'),
  M("Peet's Coffee", 37.74033, -122.46661, 'cafe', ['#3e2a1e', '#f2e6c8']),
]

/** The Slow Streets (OpenStreetMap: local traffic only), end to end in tiles: a sign at each end. */
export const SLOW_STREETS: [string, number, number, number, number][] = [
  ['12th Avenue', 526.1, 947.1, 531.9, 1050.2],
  ['Somerset Street', 1188.1, 1425.5, 1220.3, 1523.4],
  ['Congress Avenue Avenue', 707.3, 792.7, 850.0, 769.8],
  ['23rd Avenue', 379.3, 668.1, 388.3, 825.0],
  ['Minnesota Street', 1393.5, 968.0, 1400.3, 1061.0],
  ['Lyon Street', 811.7, 762.3, 830.4, 879.1],
  ['Lane Street', 1435.0, 1370.7, 1376.0, 1454.6],
  ['Noe Street', 923.1, 899.5, 927.6, 956.4],
  ['Shotwell Street', 1108.7, 909.1, 1128.2, 1189.4],
  ['Sanchez Street', 964.7, 1121.7, 976.6, 1277.0],
  ['Page Street', 701.4, 886.5, 1028.4, 834.0],
  ['Lake Street', 322.1, 671.3, 640.3, 653.2],
  ['Cabrillo Street', 129.1, 839.9, 388.3, 825.0],
  ['Cayuga Avenue', 965.0, 1422.7, 748.9, 1661.5],
  ['20th Street', 1118.8, 1042.8, 1216.7, 1035.4],
]

/** Murals on the main streets where OpenStreetMap has them (tile x, y), painted on the wall by the sidewalk. */
export const MURALS: [string, number, number][] = [
  ['Jazz mural', 1214.3, 500.0],
  ['Harmony', 1226.3, 557.7],
  ['Brijean', 922.2, 651.0],
  ['Austin Japantown Sensu', 948.2, 678.4],
  ['Mr. Foggy’s Neighborhood', 620.3, 703.3],
  ['Harlem of the West', 859.9, 733.9],
  ['Harlem, Paris of the West', 895.0, 830.2],
  ['Wildwonder', 792.0, 887.6],
  ['The Red River Mural', 735.0, 893.3],
  ['Wiggle Bike Mural', 980.9, 896.3],
  ['Rio Rivera', 1068.4, 1023.3],
  ['Vamos Gigantes', 1070.1, 1025.5],
  ['I have a dream mural', 1079.8, 1088.8],
  ['Francisco Aquino', 1143.0, 1087.2],
  ['Balmy Alley', 1156.1, 1140.3],
  ['Climate change is real', 1184.9, 643.1],
]

/** The parklets OpenStreetMap maps (both on Valencia). */
export const PARKLETS: [string, number, number][] = [
  ['Luna Rienne Art Gallery Parklet', 1055.7, 1091.6],
  ['Deepistan National Parklet', 1060.2, 1056.5],
]

// ---------------------------------------------------------------- hours

let hours: Map<string, [number, number, number, number][]> | null = null
/** A shop's real daily hours (OpenStreetMap), found by its name near where it is. */
export function shopHours(name: string, x: number, y: number): readonly [number, number] | undefined {
  if (!hours) {
    hours = new Map()
    for (const line of SHOP_HOURS.split('\n')) {
      const [n, sx, sy, o, c] = line.split('|')
      if (!n) continue
      const l = hours.get(n) ?? []
      l.push([Number(sx) / 10, Number(sy) / 10, Number(o), Number(c)])
      hours.set(n, l)
    }
  }
  let best: readonly [number, number] | undefined
  let bestD = 2
  for (const [hx, hy, o, c] of hours.get(name) ?? []) {
    const d = Math.hypot(hx - x, hy - y)
    if (d < bestD) ((bestD = d), (best = [o, c]))
  }
  return best
}

/** The main streets' places as fixed places (city.ts): each the business of the real building at its point. */
export function mainStreetPlaces(): FixedPlace[] {
  return MAIN_SPOTS.map((s, i) => {
    const at = ll(s.at[0], s.at[1])
    return { id: `ms_${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${i}`, kind: s.kind, name: s.name, at, hours: shopHours(s.name, at[0], at[1]), local: true }
  })
}

const NAMES = new Set(MAIN_SPOTS.map((s) => s.name))
/** Whether a building's name is one of the main streets' places a local would point to. */
export const isMainSpot = (name: string | undefined) => !!name && NAMES.has(name)
const SIGNS = new Map(MAIN_SPOTS.filter((s) => s.sign).map((s) => [s.name, s.sign!]))
/** A main-street place's sign colours, where known. */
export const mainSign = (name: string) => SIGNS.get(name)
