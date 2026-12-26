// Dallas, Texas: the Silicon Prairie. A hand-drawn region (tile coordinates, one tile is 8 m, 220 x 180 tiles):
// Downtown Dallas and the Arts District, Uptown and Oak Lawn, Deep Ellum, the Design District and Trinity Grove,
// Fair Park, Bishop Arts and Oak Cliff, Lake Highlands, White Rock Lake, SMU and Highland Park, and the North Dallas corridor
// from Preston Hollow and NorthPark up through Richardson's Telecom Corridor to Plano's Legacy West, with
// Love Field on the west side. Built by the same city generator as any other region (city.ts, buildRegion),
// with every place the game's systems look for (City Hall, the courthouse, the Stock Exchange, The DEC
// Network, the Convention Center, the hospital, the makerspace, the accelerator and the tech offices) at a
// fixed spot.

import { MAT } from '../../engine/ground'
import type { BuildingStyle } from './art/buildings'
import type { FixedPlace, RegionSpec, Stop } from './city'
import type { Area, District } from './geo'

export const DALLAS_W = 220
export const DALLAS_H = 180

const rect = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1]

const PASTEL = ['#e8c4c4', '#e6dfb8', '#c8e0c8', '#e8d2b6', '#f0e2c8', '#bcd8d6', '#f2c9a8', '#e0e0d4']
const BRICK = ['#9a5a48', '#8a4e3e', '#a8664e', '#7e4a3c', '#b07058']
const GLASS = ['#7a9ab8', '#6f8fa8', '#8aa8c0', '#5f7f98', '#9ab0c0']
const STONE = ['#d8c8a8', '#c8b898', '#e0d4b8', '#b8a888']
const LIMESTONE = ['#e8dcc0', '#dbcba8', '#efe6cc', '#d2c09c', '#e4d6b4']

export const DALLAS_DISTRICTS: District[] = [
  // North Dallas: the top row of the map.
  { id: 'addison', name: 'Addison / Galleria', rect: [0, 0, 56, 48], grid: [11, 10], character: 'mixed', styles: ['glass', 'storefront', 'tower', 'modern_house'], tier: 4, floors: [2, 14], palette: GLASS, industries: ['retail', 'tech', 'finance', 'food'], corridors: ['Belt Line Road', 'Preston Road'] },
  { id: 'northpark', name: 'NorthPark', rect: [56, 0, 116, 48], grid: [11, 10], character: 'mixed', styles: ['glass', 'storefront', 'tower', 'stone'], tier: 5, floors: [2, 16], palette: [...STONE, ...GLASS], industries: ['retail', 'finance', 'tech', 'health'], corridors: ['Northwest Highway', 'Hillcrest Road'] },
  { id: 'richardson', name: 'Telecom Corridor', rect: [116, 0, 168, 48], grid: [11, 10], character: 'mixed', styles: ['glass', 'glass', 'storefront', 'modern_house'], tier: 4, floors: [2, 12], palette: GLASS, industries: ['hardware', 'telecom', 'software', 'ai', 'engineering'], corridors: ['Central Expressway'] },
  { id: 'plano', name: 'Legacy West', rect: [168, 0, 220, 48], grid: [11, 10], character: 'mixed', styles: ['glass', 'storefront', 'tower', 'modern_house'], tier: 5, floors: [3, 20], palette: GLASS, industries: ['enterprise', 'hardware', 'finance', 'retail', 'tech'], corridors: ['Belt Line Road'] },
  // North Dallas, second row: the Park Cities, SMU, Old East Dallas, Lake Highlands, Lower Greenville and White Rock Lake.
  { id: 'prestonhollow', name: 'Preston Hollow', rect: [0, 48, 52, 96], grid: [12, 11], character: 'residential', styles: ['mansion', 'modern_house', 'edwardian', 'cottage', 'storefront'], tier: 5, floors: [2, 3], palette: PASTEL, industries: ['finance', 'venture', 'philanthropy', 'law'], corridors: ['Preston Road'], housing: 'luxury' },
  { id: 'highlandpark', name: 'Highland Park', rect: [52, 48, 84, 96], grid: [11, 10], character: 'residential', styles: ['mansion', 'edwardian', 'cottage', 'victorian', 'storefront'], tier: 5, floors: [2, 3], palette: PASTEL, industries: ['philanthropy', 'finance', 'law', 'education'], corridors: ['Mockingbird Lane', 'Preston Road'], housing: 'luxury' },
  { id: 'smu', name: 'SMU', rect: [84, 48, 112, 96], grid: [11, 10], character: 'campus', styles: ['stone', 'stone', 'glass'], tier: 4, floors: [2, 8], palette: LIMESTONE, industries: ['education', 'law', 'engineering', 'arts', 'business'], corridors: ['Hillcrest Road'] },
  { id: 'eastdallas', name: 'Old East Dallas', rect: [112, 48, 148, 96], grid: [11, 10], character: 'mixed', styles: ['storefront', 'cottage', 'warehouse', 'modern_house', 'glass'], tier: 3, floors: [1, 5], palette: PASTEL, industries: ['food', 'art', 'music', 'design', 'media'], corridors: ['Ross Avenue', 'Gaston Avenue'] },
  { id: 'lakehighlands', name: 'Lake Highlands', rect: [148, 48, 220, 68], grid: [12, 3], character: 'residential', styles: ['cottage', 'storefront', 'stone', 'modern_house'], tier: 4, floors: [1, 3], palette: PASTEL, industries: ['retail', 'food', 'health', 'education', 'real estate'], corridors: ['Walnut Hill Lane', 'Skillman Street'], housing: 'standard' },
  { id: 'lowergreenville', name: 'Lower Greenville', rect: [148, 68, 184, 96], grid: [11, 8], character: 'mixed', styles: ['storefront', 'storefront', 'cottage', 'modern_house', 'warehouse'], tier: 4, floors: [2, 6], palette: PASTEL, industries: ['nightlife', 'food', 'music', 'retail', 'design'], corridors: ['Greenville Avenue'] },
  { id: 'whiterock', name: 'White Rock Lake', rect: [184, 68, 220, 96], grid: [12, 8], character: 'park', styles: ['cottage', 'stone', 'modern_house'], tier: 4, floors: [1, 2], palette: PASTEL, industries: ['tourism', 'food', 'arts'], corridors: [] },
  // The core, third row: Love Field, Oak Lawn, Uptown, Downtown, Deep Ellum and Fair Park.
  { id: 'lovefield', name: 'Love Field', rect: [0, 96, 38, 136], grid: [12, 11], character: 'port', styles: ['industrial', 'warehouse', 'glass'], tier: 2, floors: [1, 3], palette: BRICK, industries: ['aviation', 'logistics', 'shipping', 'manufacturing', 'hardware'], corridors: ['Denton Drive'], housing: 'outskirts' },
  { id: 'oaklawn', name: 'Oak Lawn', rect: [38, 96, 72, 136], grid: [11, 10], character: 'mixed', styles: ['storefront', 'glass', 'apartment', 'modern_house', 'storefront'], tier: 4, floors: [2, 10], palette: PASTEL, industries: ['health', 'nightlife', 'food', 'design'], corridors: ['Cedar Springs Road', 'Oak Lawn Avenue'] },
  { id: 'uptown', name: 'Uptown', rect: [72, 96, 104, 136], grid: [11, 10], character: 'mixed', styles: ['glass', 'storefront', 'tower', 'apartment', 'modern_house'], tier: 5, floors: [2, 18], palette: [...STONE, ...GLASS], industries: ['finance', 'consulting', 'law', 'real estate', 'food', 'retail'], corridors: ['McKinney Avenue', 'Oak Lawn Avenue'] },
  { id: 'downtown', name: 'Downtown Dallas', rect: [104, 96, 148, 136], grid: [11, 10], character: 'downtown', styles: ['tower', 'tower', 'glass', 'stone'], tier: 5, floors: [6, 40], palette: [...STONE, ...GLASS], industries: ['finance', 'enterprise', 'law', 'consulting', 'venture', 'energy', 'ai'], corridors: ['Main Street', 'Commerce Street', 'Elm Street', 'Ross Avenue'] },
  { id: 'deepellum', name: 'Deep Ellum', rect: [148, 96, 180, 136], grid: [11, 10], character: 'soma', styles: ['warehouse', 'warehouse', 'warehouse', 'glass', 'storefront', 'glass'], tier: 4, floors: [2, 10], palette: [...BRICK, ...GLASS], industries: ['music', 'art', 'food', 'design', 'media', 'ai', 'saas'], corridors: ['Elm Street', 'Main Street'] },
  { id: 'fairpark', name: 'Fair Park', rect: [180, 96, 220, 136], grid: [11, 10], character: 'mixed', styles: ['stone', 'storefront', 'warehouse', 'cottage'], tier: 3, floors: [1, 5], palette: [...STONE, ...PASTEL], industries: ['tourism', 'arts', 'education', 'food'], corridors: ['Parry Avenue', 'Grand Avenue'] },
  // South of the river and I-30: Oak Cliff, Trinity Grove, Cedar Crest and South Dallas.
  { id: 'bishoparts', name: 'Bishop Arts / Oak Cliff', rect: [0, 136, 68, 180], grid: [11, 10], character: 'mixed', styles: ['storefront', 'storefront', 'cottage', 'modern_house', 'stone'], tier: 4, floors: [2, 5], palette: PASTEL, industries: ['retail', 'food', 'art', 'music', 'design', 'tourism'], corridors: ['Bishop Avenue', 'Jefferson Boulevard'], housing: 'standard' },
  { id: 'trinitygrove', name: 'Trinity Grove', rect: [68, 136, 104, 180], grid: [11, 10], character: 'mixed', styles: ['warehouse', 'modern_house', 'storefront', 'glass', 'glass'], tier: 3, floors: [2, 10], palette: [...BRICK, ...GLASS], industries: ['design', 'media', 'food', 'ai', 'saas'], corridors: ['Singleton Boulevard'] },
  { id: 'cedarcrest', name: 'Cedar Crest', rect: [104, 136, 148, 180], grid: [11, 10], character: 'residential', styles: ['cottage', 'sunset', 'cottage', 'storefront', 'modern_house'], tier: 2, floors: [1, 3], palette: PASTEL, industries: ['construction', 'health', 'education', 'food'], corridors: ['MLK Boulevard'], housing: 'outskirts' },
  { id: 'southdallas', name: 'South Dallas', rect: [148, 136, 220, 180], grid: [12, 11], character: 'industrial', styles: ['warehouse', 'industrial', 'storefront'], tier: 2, floors: [1, 3], palette: BRICK, industries: ['manufacturing', 'logistics', 'food', 'climate'], corridors: ['MLK Boulevard'], housing: 'outskirts' },
]

const AREAS: Area[] = [
  // Parks, gardens and plazas first; the water is painted over them.
  { name: 'Trinity River Greenway', cat: 'park', mat: MAT.grass, noStreets: true, trees: { kinds: ['tree_street', 'tree_cypress', 'tree_palm', 'tree_blossom'], density: 0.05 }, pts: rect(68, 138, 90, 176) },
  { name: 'White Rock Park', cat: 'park', mat: MAT.grass, noStreets: true, trees: { kinds: ['tree_street', 'tree_cypress', 'tree_palm'], density: 0.05 }, pts: rect(184, 68, 220, 92) },
  { name: 'Dallas Arboretum', cat: 'garden', mat: MAT.flowers, noStreets: true, trees: { kinds: ['tree_street', 'tree_blossom'], density: 0.04 }, pts: rect(186, 70, 204, 78) },
  { name: 'Klyde Warren Park', cat: 'park', mat: MAT.lawn, noStreets: true, trees: { kinds: ['tree_street', 'tree_blossom'], density: 0.03 }, pts: rect(100, 102, 116, 108) },
  { name: 'Dealey Plaza', cat: 'plaza', mat: MAT.plaza, noStreets: true, pts: rect(104, 124, 110, 129) },
  { name: 'Pioneer Plaza', cat: 'plaza', mat: MAT.plaza, noStreets: true, pts: rect(136, 122, 142, 127) },
  { name: 'Dallas Farmers Market', cat: 'plaza', mat: MAT.plaza, noStreets: true, pts: rect(136, 128, 146, 134) },
  { name: 'Fair Park', cat: 'park', mat: MAT.lawn, noStreets: true, trees: { kinds: ['tree_street', 'tree_cypress'], density: 0.04 }, pts: rect(188, 104, 212, 130) },
  { name: 'SMU Main Quad', cat: 'park', mat: MAT.lawn, noStreets: true, trees: { kinds: ['tree_street', 'tree_blossom'], density: 0.04 }, pts: rect(90, 60, 106, 74) },
  { name: 'Lake Cliff Park', cat: 'park', mat: MAT.grass, noStreets: true, trees: { kinds: ['tree_street', 'tree_cypress'], density: 0.05 }, pts: rect(16, 142, 36, 150) },
  { name: 'Bachman Lake Park', cat: 'park', mat: MAT.grass, noStreets: true, trees: { kinds: ['tree_street', 'tree_cypress'], density: 0.05 }, pts: rect(2, 100, 18, 112) },
  // Water: the Trinity River, White Rock Lake, Lake Cliff and Bachman Lake.
  { name: 'Trinity River', cat: 'water', mat: MAT.water, noStreets: true, pts: [67, 48, 69, 64, 68, 80, 66, 96, 68, 112, 73, 128, 79, 142, 86, 158, 90, 172, 89, 180, 72, 180, 75, 164, 68, 148, 62, 134, 56, 118, 54, 104, 55, 88, 59, 72, 60, 56, 59, 48] },
  { name: 'White Rock Lake', cat: 'water', mat: MAT.water, noStreets: true, pts: [190, 74, 200, 70, 212, 74, 216, 82, 212, 88, 200, 90, 190, 88, 186, 80] },
  { name: 'Lake Cliff', cat: 'water', mat: MAT.water, noStreets: true, pts: rect(20, 144, 30, 148) },
  { name: 'Bachman Lake', cat: 'water', mat: MAT.water, noStreets: true, pts: rect(5, 102, 15, 108) },
]

const ROADS: RegionSpec['roads'] = [
  { name: 'Interstate 35E', style: 'highway', kind: 'trunk', w: 3.4, walk: 0.5, z: 1, pts: [96, 0, 96, 34, 97, 48, 98, 72, 100, 92, 104, 96, 104, 136, 100, 160, 98, 180] },
  { name: 'Central Expressway', style: 'highway', kind: 'trunk', w: 3.2, walk: 0.5, z: 1, pts: [128, 0, 128, 34, 130, 48, 132, 72, 136, 92, 138, 98] },
  { name: 'Interstate 30', style: 'highway', kind: 'trunk', w: 3.2, walk: 0.5, z: 1, pts: [0, 140, 40, 142, 72, 146, 104, 148, 148, 144, 180, 138, 220, 134] },
  { name: 'Interstate 635', style: 'highway', kind: 'trunk', w: 3.2, walk: 0.5, z: 1, pts: [0, 34, 56, 34, 96, 34, 128, 34, 168, 34, 220, 34] },
  { name: 'Dallas North Tollway', style: 'highway', kind: 'trunk', w: 2.8, walk: 0.5, z: 1, pts: [34, 0, 36, 34, 40, 56, 50, 80, 64, 96, 74, 104] },
  { name: 'Woodall Rodgers Freeway', style: 'highway', kind: 'trunk', w: 2.6, walk: 0.5, z: 1, pts: [70, 96, 84, 96, 100, 96, 116, 96, 132, 98, 148, 100] },
  { name: 'Main Street', style: 'boulevard', w: 3, walk: 1.1, pts: [86, 112, 104, 112, 124, 112, 148, 112, 168, 112] },
  { name: 'Commerce Street', style: 'street', w: 2.2, walk: 1, pts: [88, 116, 104, 116, 124, 116, 148, 116] },
  { name: 'Elm Street', style: 'arterial', w: 2.4, walk: 1, pts: [88, 108, 104, 108, 126, 108, 148, 108, 168, 106] },
  { name: 'Akard Street', style: 'street', w: 2, walk: 0.8, pts: [116, 98, 116, 112, 116, 136] },
  { name: 'Griffin Street', style: 'street', w: 2, walk: 0.8, pts: [108, 98, 108, 112, 108, 136] },
  { name: 'Lamar Street', style: 'street', w: 2, walk: 0.8, pts: [122, 112, 122, 124, 122, 136] },
  { name: 'Ross Avenue', style: 'arterial', w: 2.6, walk: 1, pts: [110, 100, 128, 100, 148, 98, 166, 94] },
  { name: 'McKinney Avenue', style: 'boulevard', w: 2.8, walk: 1.2, pts: [60, 108, 76, 108, 92, 110, 102, 112] },
  { name: 'Cedar Springs Road', style: 'arterial', w: 2.4, walk: 1, pts: [40, 102, 54, 104, 68, 106, 80, 108] },
  { name: 'Oak Lawn Avenue', style: 'street', w: 2.2, walk: 1, pts: [42, 114, 60, 114, 78, 114] },
  { name: 'Preston Road', style: 'boulevard', w: 2.8, walk: 1.1, pts: [26, 0, 26, 34, 28, 52, 32, 72, 40, 92, 50, 104, 58, 114] },
  { name: 'Hillcrest Road', style: 'arterial', w: 2.4, walk: 1, pts: [72, 0, 72, 34, 74, 52, 78, 70, 86, 88, 96, 96] },
  { name: 'Denton Drive', style: 'arterial', w: 2.4, walk: 1, pts: [10, 34, 12, 52, 14, 80, 16, 100, 18, 120, 20, 136] },
  { name: 'Northwest Highway', style: 'arterial', w: 2.6, walk: 1, pts: [0, 52, 26, 52, 56, 52, 84, 52, 112, 52, 146, 56, 178, 60] },
  { name: 'Mockingbird Lane', style: 'arterial', w: 2.4, walk: 1, pts: [38, 84, 62, 84, 84, 86, 112, 86, 140, 84, 164, 82] },
  { name: 'Belt Line Road', style: 'arterial', w: 2.4, walk: 1, pts: [0, 16, 30, 16, 72, 16, 110, 16, 150, 16, 188, 16, 220, 16] },
  { name: 'Greenville Avenue', style: 'arterial', w: 2.4, walk: 1, pts: [190, 54, 176, 72, 164, 88, 156, 102, 152, 112] },
  { name: 'Skillman Street', style: 'street', w: 2, walk: 0.9, pts: [154, 48, 156, 58, 158, 68, 160, 80, 162, 96] },
  { name: 'Gaston Avenue', style: 'street', w: 2.2, walk: 1, pts: [146, 100, 162, 100, 178, 98, 196, 94] },
  { name: 'Bishop Avenue', style: 'street', w: 2.2, walk: 1.2, pts: [26, 154, 42, 154, 58, 152] },
  { name: 'Jefferson Boulevard', style: 'arterial', w: 2.4, walk: 1, pts: [14, 160, 34, 158, 54, 156, 70, 152] },
  { name: 'Zang Boulevard', style: 'arterial', w: 2.4, walk: 1, pts: [86, 136, 82, 150, 78, 166, 76, 180] },
  { name: 'Singleton Boulevard', style: 'street', w: 2, walk: 0.9, pts: [68, 142, 86, 144, 104, 146] },
  { name: 'Martin Luther King Junior Boulevard', style: 'arterial', w: 2.4, walk: 1, pts: [100, 134, 112, 140, 132, 146, 160, 146, 186, 142, 214, 140] },
  { name: 'Parry Avenue', style: 'street', w: 2, walk: 0.9, pts: [178, 100, 194, 102, 212, 100] },
  { name: 'Grand Avenue', style: 'street', w: 2, walk: 1, pts: [186, 112, 200, 112, 214, 112] },
  { name: 'Katy Trail', style: 'path', w: 1, walk: 0, pts: [64, 96, 70, 108, 78, 118, 84, 130] },
  { name: 'Trinity Skyline Trail', style: 'path', w: 1, walk: 0, pts: [72, 140, 80, 152, 86, 166, 88, 178] },
  { name: 'DART Light Rail', style: 'rail', w: 1.1, walk: 0, pts: [124, 0, 124, 20, 120, 34, 122, 52, 126, 72, 130, 88, 128, 100, 122, 108, 118, 118, 116, 136, 112, 156, 108, 180] },
]

type FOpts = Partial<Pick<FixedPlace, 'foot' | 'interior' | 'floors' | 'sells' | 'tags' | 'company' | 'industry' | 'address' | 'color' | 'hours' | 'local' | 'solid'>> & { address?: string }
const F = (id: string, kind: string, name: string, x: number, y: number, style: BuildingStyle, people: [string, number][], o: FOpts = {}): FixedPlace => ({
  id, kind, name, at: [x, y], style, people, foot: o.foot ?? [5, 4], floors: o.floors ?? 2, interior: o.interior, sells: o.sells, tags: o.tags, company: o.company, industry: o.industry, address: o.address, color: o.color, hours: o.hours, local: o.local, solid: o.solid,
})

const COFFEE = ['latte', 'drip', 'croissant', 'cookie']

// The civic buildings, landmarks and the places the story's chains and events look for (stable ids keep
// saved games and the server's lookups working; the names are Dallas's).
const CIVIC: FixedPlace[] = [
  F('texas_capitol', 'government', 'Old Red Courthouse', 112, 118, 'stone', [['official', 2], ['clerk', 2], ['customer', 3]], { foot: [10, 6], floors: 4, interior: 'city_hall', tags: ['civic', 'government'], sells: ['business_license', 'incorporate'] }),
  F('city_hall', 'city_hall', 'Dallas City Hall', 126, 114, 'stone', [['clerk', 2], ['official', 2], ['customer', 3]], { foot: [7, 5], floors: 4, interior: 'city_hall', tags: ['civic', 'government'], sells: ['business_license', 'incorporate'] }),
  F('hall_of_justice', 'courthouse', 'Frank Crowley Courts Building', 124, 120, 'stone', [['judge', 1], ['lawyer', 2], ['officer', 2]], { foot: [6, 5], floors: 2, interior: 'courthouse', tags: ['court', 'jail', 'police'], sells: ['bail', 'lawsuit_file'] }),
  F('ltse', 'exchange', 'Dallas Stock Exchange', 130, 116, 'tower', [['banker', 2], ['executive', 3], ['investor', 2]], { foot: [6, 5], floors: 14, interior: 'bank', tags: ['ipo'] }),
  F('why_combinator', 'accelerator', 'The DEC Network', 126, 104, 'glass', [['partner', 3], ['founder', 8], ['investor', 2]], { foot: [6, 5], floors: 4, interior: 'accelerator', tags: ['accelerator', 'network'] }),
  F('moscone', 'expo', 'Kay Bailey Hutchison Convention Center', 120, 130, 'glass', [['executive', 8], ['manager', 6], ['founder', 4], ['investor', 2]], { foot: [10, 7], floors: 3, interior: 'expo_hall', tags: ['conference', 'expo'] }),
  F('arena', 'arena', 'American Airlines Center', 78, 104, 'glass', [['customer', 8], ['executive', 3], ['investor', 2]], { foot: [8, 6], floors: 3, interior: 'arena' }),
  F('ballpark', 'stadium', 'Cotton Bowl Stadium', 198, 116, 'stone', [['customer', 8], ['executive', 2], ['founder', 2]], { foot: [8, 6], floors: 1, interior: 'arena' }),
  F('caltrain', 'station', 'Dallas Union Station', 106, 124, 'warehouse', [['officer', 1], ['customer', 4], ['student', 2]], { foot: [6, 3], floors: 1, interior: 'caltrain_station', tags: ['caltrain'] }),
  F('army_office', 'office', 'Texas Military Department', 138, 104, 'stone', [['official', 2], ['officer', 2], ['clerk', 1]], { foot: [5, 4], floors: 3, interior: 'office_lobby', industry: 'government', tags: ['government'] }),
  F('hospital', 'hospital', 'Baylor University Medical Center', 98, 120, 'glass', [['doctor', 2], ['nurse', 3], ['customer', 3]], { foot: [8, 6], floors: 6, interior: 'hospital', sells: ['checkup', 'er_visit'], tags: ['heal'] }),
  F('maker_shop', 'factory', 'Dallas Makerspace', 130, 24, 'warehouse', [['manager', 1], ['worker', 4], ['engineer', 2]], { foot: [7, 5], floors: 2, interior: 'warehouse_floor', industry: 'manufacturing', tags: ['customers'] }),
  F('ut_tower', 'viewpoint', 'Reunion Tower', 104, 128, 'stone', [['student', 3], ['customer', 2]], { foot: [4, 4], floors: 10, interior: 'viewpoint', tags: ['sight'] }),
  F('sellforce_tower', 'office', 'Bank of America Plaza', 134, 114, 'tower', [['receptionist', 1], ['employee', 4]], { foot: [6, 6], floors: 32, interior: 'office_lobby', company: 'Bank of America', industry: 'enterprise', tags: ['tenants', 'lease_office'] }),
  F('founder_club', 'coworking', 'Common Desk', 128, 106, 'warehouse', [['receptionist', 1], ['founder', 4], ['investor', 2], ['engineer', 2]], { foot: [5, 4], floors: 2, interior: 'coworking', sells: ['desk_day', 'desk_month'], tags: ['work_spot', 'network'] }),
  F('zilker_club', 'bar', 'The Rustic', 96, 106, 'warehouse', [['bartender', 1], ['customer', 5], ['founder', 2], ['investor', 1]], { foot: [5, 4], floors: 1, interior: 'bar', sells: ['beer', 'cocktail', 'mocktail'], tags: ['network'] }),
  F('the_belmont', 'bar', 'Katy Trail Ice House', 82, 100, 'stone', [['bartender', 2], ['customer', 6], ['founder', 2], ['investor', 1]], { foot: [6, 4], floors: 2, interior: 'bar', sells: ['beer', 'cocktail', 'mocktail'], tags: ['network'] }),
]

// Hacker houses: co-living for founders around the city (ids hh_<slug>, stable).
const HOUSES: FixedPlace[] = [
  F('hh_casa_founder', 'hacker_house', 'Deep Ellum Hacker House', 162, 104, 'warehouse', [['founder', 4], ['engineer', 3], ['investor', 1]], { foot: [4, 5], floors: 2, interior: 'hacker_house', tags: ['lease_room', 'network'], address: '2800 Elm St' }),
  F('hh_bouldin_bunk', 'hacker_house', 'Bishop Arts Bunkhouse', 40, 150, 'modern_house', [['founder', 4], ['engineer', 3], ['investor', 1]], { foot: [4, 5], floors: 2, interior: 'hacker_house', tags: ['lease_room', 'network'], address: '410 W Bishop Ave' }),
  F('hh_eastside', 'hacker_house', 'Old East Dallas Hack House', 130, 70, 'cottage', [['founder', 4], ['engineer', 3], ['investor', 1]], { foot: [4, 5], floors: 2, interior: 'hacker_house', tags: ['lease_room', 'network'], address: '5200 Live Oak St' }),
  F('hh_longhorn', 'hacker_house', 'Highland Park Hack House', 68, 72, 'victorian', [['founder', 4], ['engineer', 3], ['investor', 1]], { foot: [4, 5], floors: 3, interior: 'hacker_house', tags: ['lease_room', 'network'], address: '3400 Mockingbird Ln' }),
  F('hh_zilker', 'hacker_house', 'Trinity Grove Hack House', 86, 152, 'modern_house', [['founder', 4], ['engineer', 3], ['investor', 1]], { foot: [4, 5], floors: 2, interior: 'hacker_house', tags: ['lease_room', 'network'], address: '1200 Singleton Blvd' }),
  F('hh_domain', 'hacker_house', 'Legacy West Founders House', 192, 26, 'glass', [['founder', 4], ['engineer', 3], ['investor', 1]], { foot: [4, 5], floors: 3, interior: 'hacker_house', tags: ['lease_room', 'network'], address: '7600 Windrose Ave' }),
]

// Dallas's venture firms (ids vc_<name>): Uptown, Downtown and Deep Ellum.
const VCS: FixedPlace[] = [
  F('vc_s3ventures', 'vc_firm', 'Perot Jain', 108, 102, 'glass', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 3, tags: ['investors'] }),
  F('vc_liveoakventurepartners', 'vc_firm', 'Dallas Venture Capital', 111, 103, 'stone', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 3, tags: ['investors'] }),
  F('vc_silvertonpartners', 'vc_firm', 'Trail Blazer Capital', 114, 103, 'stone', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 3, tags: ['investors'] }),
  F('vc_austinventures', 'vc_firm', 'Health Wildcatters', 117, 103, 'glass', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 3, tags: ['investors'] }),
  F('vc_nextcoastventures', 'vc_firm', 'North Texas Angels', 120, 103, 'warehouse', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 2, tags: ['investors'] }),
  F('vc_truewealthventures', 'vc_firm', 'Park Cities Capital', 88, 102, 'stone', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 2, tags: ['investors'] }),
  F('vc_notleyventures', 'vc_firm', 'Preston Road Partners', 92, 102, 'stone', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 2, tags: ['investors'] }),
  F('vc_kdtventures', 'vc_firm', 'Trinity River Ventures', 112, 120, 'warehouse', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 2, tags: ['investors'] }),
  F('vc_centraltexasangels', 'vc_firm', 'Deep Ellum Ventures', 160, 100, 'warehouse', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 2, tags: ['investors'] }),
  F('vc_sputnikatx', 'vc_firm', 'Lone Star Seed Fund', 84, 102, 'stone', [['receptionist', 1], ['investor', 3], ['associate', 2]], { interior: 'vc_office', floors: 2, tags: ['investors'] }),
]

// Tech and big companies with Dallas-area offices (ids hq_<slug>, stable; the people inside work for them).
const HQS: FixedPlace[] = [
  F('hq_tesla', 'office', 'Toyota North America', 132, 22, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 6, interior: 'office_lobby', company: 'Toyota', industry: 'mobility' }),
  F('hq_oracle', 'office', 'AT&T', 128, 122, 'tower', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 12, interior: 'office_lobby', company: 'AT&T', industry: 'enterprise' }),
  F('hq_apple', 'office', 'Texas Instruments', 134, 16, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 8, interior: 'office_lobby', company: 'Texas Instruments', industry: 'hardware' }),
  F('hq_indeed', 'office', 'Match Group', 130, 56, 'tower', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 16, interior: 'office_lobby', company: 'Match Group', industry: 'social' }),
  F('hq_dell', 'office', 'PepsiCo', 190, 22, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 7, interior: 'office_lobby', company: 'PepsiCo', industry: 'consumer' }),
  F('hq_wholefoods', 'office', 'Neiman Marcus', 128, 118, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 6, interior: 'office_lobby', company: 'Neiman Marcus', industry: 'retail' }),
  F('hq_meta', 'office', 'JCPenney', 178, 22, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 9, interior: 'office_lobby', company: 'JCPenney', industry: 'retail' }),
  F('hq_google', 'office', 'Keurig Dr Pepper', 184, 42, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 10, interior: 'office_lobby', company: 'Keurig Dr Pepper', industry: 'consumer' }),
  F('hq_stripr', 'office', 'Comerica', 126, 114, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 8, interior: 'office_lobby', company: 'Comerica', industry: 'fintech' }),
  F('hq_bumble', 'office', 'Tenet Healthcare', 124, 106, 'tower', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 9, interior: 'office_lobby', company: 'Tenet Healthcare', industry: 'health' }),
  F('hq_cloudfare', 'office', 'CBRE', 122, 120, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 7, interior: 'office_lobby', company: 'CBRE', industry: 'real estate' }),
  F('hq_vercelt', 'office', 'Texas Capital Bank', 120, 114, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 5, interior: 'office_lobby', company: 'Texas Capital Bank', industry: 'fintech' }),
  F('hq_starlink', 'office', 'Southwest Airlines', 22, 114, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 4, interior: 'office_lobby', company: 'Southwest Airlines', industry: 'aviation' }),
  F('hq_ibm', 'office', 'ExxonMobil', 26, 104, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 8, interior: 'office_lobby', company: 'ExxonMobil', industry: 'energy' }),
  F('hq_amd', 'office', 'Celanese', 30, 112, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 7, interior: 'office_lobby', company: 'Celanese', industry: 'manufacturing' }),
  F('hq_samsung', 'office', '7-Eleven', 28, 124, 'glass', [['receptionist', 1], ['employee', 4]], { foot: [6, 5], floors: 6, interior: 'office_lobby', company: '7-Eleven', industry: 'retail' }),
]

// The coffee, bakeries, taquerias, barbecue and music venues a founder in Dallas actually goes to (ids fs_<slug>).
const SPOTS: FixedPlace[] = [
  F('fs_jos', 'cafe', 'Ascension Coffee', 124, 110, 'storefront', [['barista', 1], ['customer', 4], ['founder', 2], ['investor', 1]], { foot: [4, 3], floors: 1, interior: 'cafe', sells: COFFEE, local: true }),
  F('fs_houndstooth', 'cafe', 'La La Land Kind Cafe', 84, 112, 'storefront', [['barista', 1], ['customer', 4], ['founder', 2], ['investor', 1]], { foot: [3, 3], floors: 1, interior: 'cafe', sells: COFFEE, local: true }),
  F('fs_mozart', 'cafe', 'White Rock Coffee', 190, 92, 'storefront', [['barista', 1], ['customer', 4], ['founder', 2], ['investor', 1]], { foot: [4, 3], floors: 1, interior: 'cafe', sells: COFFEE, local: true }),
  F('fs_lakehighlands', 'cafe', 'Lake Highlands Coffee', 170, 58, 'storefront', [['barista', 1], ['customer', 4], ['founder', 1]], { foot: [4, 3], floors: 1, interior: 'cafe', sells: COFFEE, local: true }),
  F('fs_kerbey', 'cafe', 'Frogg Coffee Bar', 72, 64, 'storefront', [['barista', 1], ['customer', 4], ['student', 2], ['founder', 1]], { foot: [4, 3], floors: 1, interior: 'cafe', sells: ['latte', 'drip', 'croissant', 'cookie'], hours: [7, 22], local: true }),
  F('fs_torchy', 'taqueria', 'Fuel City Tacos', 156, 116, 'storefront', [['cook', 1], ['customer', 4]], { foot: [4, 3], floors: 1, interior: 'restaurant', sells: ['burrito', 'tacos', 'horchata'], local: true }),
  F('fs_franklin', 'restaurant', 'Pecan Lodge', 158, 110, 'storefront', [['waiter', 1], ['customer', 5], ['founder', 2]], { foot: [5, 4], floors: 1, interior: 'restaurant', sells: ['lunch_bowl', 'dinner'], hours: [11, 20], local: true }),
  F('fs_veracruz', 'taqueria', 'Taqueria La Ventana', 80, 116, 'storefront', [['cook', 1], ['customer', 4]], { foot: [4, 3], floors: 1, interior: 'restaurant', sells: ['burrito', 'tacos', 'horchata'], local: true }),
  F('fs_terryblack', 'restaurant', 'Lockhart Smokehouse', 42, 152, 'storefront', [['waiter', 1], ['customer', 5], ['founder', 2]], { foot: [5, 4], floors: 1, interior: 'restaurant', sells: ['lunch_bowl', 'dinner'], local: true }),
  F('fs_homeslice', 'restaurant', 'Cane Rosso', 160, 106, 'storefront', [['waiter', 1], ['customer', 5]], { foot: [4, 3], floors: 1, interior: 'restaurant', sells: ['pizza_slice', 'dinner'], local: true }),
  F('fs_amys', 'dessert', 'Jeni’s Splendid Ice Creams', 86, 110, 'storefront', [['barista', 1], ['customer', 3]], { foot: [3, 3], floors: 1, interior: 'cafe', sells: ['hot_fudge_sundae', 'cookie'], local: true }),
  F('fs_uchi', 'fine_dining', 'Nick & Sam’s', 84, 104, 'stone', [['waiter', 2], ['investor', 3], ['executive', 2]], { foot: [4, 4], floors: 1, interior: 'fine_dining', sells: ['tasting_menu', 'wine_pairing'], tags: ['investor_dinner'], local: true }),
  F('fs_matts', 'restaurant', 'Mi Cocina', 88, 108, 'storefront', [['waiter', 1], ['customer', 5]], { foot: [5, 4], floors: 1, interior: 'restaurant', sells: ['burrito', 'dinner', 'tacos'], local: true }),
  F('fs_pterrys', 'restaurant', 'Burger House', 108, 42, 'storefront', [['cook', 1], ['customer', 4]], { foot: [4, 3], floors: 1, interior: 'restaurant', sells: ['lunch_bowl', 'dinner'], local: true }),
  F('fs_bookpeople', 'bookstore', 'The Wild Detectives', 40, 148, 'storefront', [['clerk', 1], ['customer', 2]], { foot: [4, 3], floors: 1, interior: 'library', sells: ['book_sales', 'book_fundraising', 'book_engineering', 'book_management'], local: true }),
  F('fs_waterloo', 'shop', 'Good Records', 156, 102, 'storefront', [['clerk', 1], ['customer', 2]], { foot: [4, 3], floors: 1, interior: 'store', sells: ['souvenir', 'snacks', 'hoodie'], local: true }),
  F('fs_continental', 'bar', 'Club Dada', 160, 112, 'storefront', [['bartender', 1], ['customer', 5], ['founder', 2]], { foot: [4, 3], floors: 2, interior: 'bar', sells: ['beer', 'cocktail', 'mocktail'], tags: ['network'], local: true }),
  F('fs_brokenspoke', 'bar', 'Sons of Hermann Hall', 160, 118, 'storefront', [['bartender', 1], ['customer', 5]], { foot: [5, 4], floors: 1, interior: 'bar', sells: ['beer', 'cocktail', 'mocktail'], tags: ['network'], local: true }),
  F('fs_alamo', 'cinema', 'Texas Theatre', 36, 156, 'stone', [['vendor', 1], ['customer', 6]], { foot: [6, 5], floors: 2, interior: 'arena', sells: ['concert_ticket'], hours: [11, 25], local: true }),
  F('fs_cosmic', 'cafe', 'Cold Beer Company', 164, 110, 'storefront', [['barista', 1], ['customer', 4], ['founder', 2], ['investor', 1]], { foot: [5, 4], floors: 1, interior: 'cafe', sells: ['latte', 'drip', 'beer', 'cocktail'], local: true }),
  F('fs_capital_pawn', 'pawn_shop', 'Oak Cliff Pawn & Loan', 32, 154, 'storefront', [['clerk', 1], ['customer', 2]], { foot: [4, 3], floors: 1, interior: 'store', sells: ['souvenir', 'snacks', 'laptop'], local: true }),
  F('fs_apple_domain', 'apple_store', 'Apple NorthPark', 92, 30, 'glass', [['clerk', 3], ['customer', 5]], { foot: [6, 5], floors: 1, interior: 'pear_store', sells: ['laptop_air', 'laptop_pro', 'laptop_max', 'phone', 'airpods', 'monitor'], hours: [10, 21], local: true }),
]

export const DALLAS_FIXED: FixedPlace[] = [...CIVIC, ...HOUSES, ...VCS, ...HQS, ...SPOTS]

export const DALLAS_STOPS: Stop[] = [
  { id: 'downtown', name: 'Downtown Dallas', line: 'bart', at: [118, 110], subway: true, lines: ['bart'] },
  { id: 'uptown', name: 'Uptown', line: 'bart', at: [88, 104], subway: true, lines: ['bart'] },
  { id: 'deepellum', name: 'Deep Ellum', line: 'bart', at: [158, 104], subway: true, lines: ['bart'] },
  { id: 'caltrain', name: 'Dallas Union Station', line: 'caltrain', at: [106, 124], building: 'caltrain', lines: ['caltrain'] },
  { id: 'bus_northpark', name: 'NorthPark', line: 'muni', at: [100, 42], lines: ['muni'] },
  { id: 'bus_bishoparts', name: 'Bishop Arts', line: 'muni', at: [44, 154], lines: ['muni'] },
  { id: 'bus_fairpark', name: 'Fair Park', line: 'muni', at: [190, 112], lines: ['muni'] },
]

export function dallasSpec(): RegionSpec {
  return {
    id: 'sf',
    name: 'Dallas',
    prefix: 'b',
    w: DALLAS_W,
    h: DALLAS_H,
    land: [rect(0, 0, DALLAS_W, DALLAS_H)],
    areas: AREAS,
    roads: ROADS,
    districts: DALLAS_DISTRICTS,
    fixed: DALLAS_FIXED,
    stops: DALLAS_STOPS,
    grid: { gx: 16, gy: 14, ox: 5, oy: 4 },
    seed: 'dallas-texas',
    swimReach: 6,
    spawnStation: 'downtown',
    palms: ['Main Street', 'McKinney Avenue', 'Bishop Avenue'],
    kindBoost(d, kind) {
      if (kind === 'apartments') return 10
      if (kind === 'hacker_house') return d?.id === 'deepellum' ? 3 : d?.id === 'bishoparts' || d?.id === 'eastdallas' ? 2 : 0
      if (kind === 'vc_firm' && (d?.id === 'downtown' || d?.id === 'uptown')) return 3
      if (kind === 'coworking' && d?.id === 'deepellum') return 3
      if (kind === 'factory' && (d?.id === 'southdallas' || d?.id === 'lovefield')) return 4
      if (kind === 'shipping' && d?.id === 'lovefield') return 6
      if (kind === 'shipping' && d?.id === 'southdallas') return 4
      return 0
    },
    spots(near) {
      // Klyde Warren Park: benches, a food truck and the lawn between Uptown and Downtown.
      near('bench', 102, 105, 2, 1, 0, true, true)
      near('bench', 108, 106, 2, 1, 0, true, true)
      near('picnic_table', 112, 106, 2, 1, 0, true, true)
      near('statue', 106, 104, 1, 1, 0, true, false)
      near('food_truck', 104, 108, 3, 2, 0, true, false)
      near('dog', 110, 106, 1, 1, 1, false, true)
      // Lake Highlands: benches along Skillman Street and by the coffee shop.
      near('bench', 154, 58, 2, 1, 0, true, true)
      near('bench', 178, 58, 2, 1, 0, true, true)
      // White Rock Lake: sailboats, the lifeguard tower and benches on the shore.
      near('sailboat_moored', 196, 79, 2, 2, 0, false, false)
      near('sailboat_moored', 204, 78, 2, 2, 1, false, false)
      near('lifeguard_tower', 194, 89, 2, 2, 0, true, true)
      near('bench', 190, 86, 2, 1, 0, true, true)
      near('telescope', 200, 88, 1, 1, 0, true, true)
      // Dallas Arboretum: benches and a statue above the lake.
      near('bench', 190, 74, 2, 1, 0, true, true)
      near('statue', 196, 74, 1, 1, 0, true, true)
      // SMU campus: the fountain and benches on the Main Quad.
      near('fountain', 98, 66, 2, 2, 0, true, true)
      near('bench', 94, 70, 2, 1, 0, true, true)
      near('bench', 102, 70, 2, 1, 0, true, true)
      near('bike_dock', 92, 64, 2, 1, 0, false, false)
      // Dealey Plaza and Pioneer Plaza: statues and benches downtown.
      near('statue', 107, 126, 1, 1, 0, true, true)
      near('bench', 106, 124, 2, 1, 0, true, true)
      near('statue', 139, 124, 1, 1, 0, true, true)
      // Fair Park: the lawn, a festival tent and food trucks by the Cotton Bowl.
      near('statue', 192, 112, 1, 1, 0, true, true)
      near('tent_event', 206, 108, 3, 3, 0, true, false)
      near('food_truck', 204, 122, 3, 2, 1, true, false)
      near('bench', 194, 108, 2, 1, 0, true, true)
      // Trinity River Greenway: benches, a picnic table and a telescope over the skyline.
      near('bench', 76, 142, 2, 1, 0, true, true)
      near('picnic_table', 78, 150, 2, 1, 0, true, true)
      near('telescope', 84, 162, 1, 1, 0, true, true)
      near('dog', 74, 146, 1, 1, 1, false, true)
      // Deep Ellum: the food trucks, the festival tent and the rainbow flag.
      near('food_truck', 166, 114, 3, 2, 0, true, false)
      near('tent_event', 156, 120, 3, 3, 1, true, false)
      near('rainbow_flag', 158, 102, 1, 1, 0, false, false)
      // Bishop Arts and Lake Cliff: benches by the park.
      near('bench', 40, 146, 2, 1, 0, true, true)
      near('bench', 20, 142, 2, 1, 0, true, true)
      // Love Field: the cargo yard's containers.
      for (let i = 0; i < 4; i++) near('shipping_container', 4 + (i % 2) * 3, 124 + Math.floor(i / 2) * 2, 2, 1, i, true, false)
      // Park sign boards: variant indexes art/props.ts PARK_SIGNS.
      for (let i = 0; i < 7; i++) near('sign_board', [102, 190, 78, 100, 106, 156, 40][i]!, [103, 72, 138, 60, 123, 96, 148][i]!, 2, 1, i, true, false)
    },
  }
}
