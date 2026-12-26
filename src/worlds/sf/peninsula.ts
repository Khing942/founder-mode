// North Austin and Round Rock, twenty minutes up the CapMetro Red Line: The Domain's shops and
// offices, Rock Rose's restaurants, Round Rock's old Main Street, the Tech Ridge campuses, the
// Hill Country oaks where Austin's venture firms keep low offices, Concordia University and the
// Walnut Creek greenbelt. Drawn in tile coordinates (it is a stylised map, not to scale with the city).

import { MAT } from '../../engine/ground'
import { buildRegion, type City, type FixedPlace, type RegionSpec } from './city'
import type { Area, District } from './geo'

const W = 150
const H = 110
const rect = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1]

const DOMAIN = ['#e8d2b6', '#f0e2c8', '#c9dbe8', '#e6dfb8', '#d8c8e6']
const SANDSTONE = ['#d8c09a', '#e0cba6', '#cdb58c']

export const PENINSULA_DISTRICTS: District[] = [
  { id: 'domain', name: 'The Domain', rect: [86, 38, 128, 70], grid: [10, 9], character: 'mixed', styles: ['storefront', 'storefront', 'modern_house', 'glass'], tier: 5, floors: [1, 3], corridors: ['Domain Drive'], industries: ['ai', 'venture', 'saas', 'consumer', 'fintech'], palette: DOMAIN },
  { id: 'rockrose', name: 'Rock Rose', rect: [86, 70, 124, 80], grid: [10, 9], character: 'residential', styles: ['modern_house', 'victorian', 'marina'], tier: 5, floors: [2, 2], industries: ['education', 'health', 'venture'], palette: DOMAIN },
  { id: 'roundrock', name: 'Round Rock', rect: [70, 0, 124, 38], grid: [10, 9], character: 'residential', styles: ['modern_house', 'marina', 'mansion'], tier: 5, floors: [1, 2], corridors: ['Main Street'], industries: ['venture', 'social', 'philanthropy'], palette: DOMAIN },
  { id: 'techridge', name: 'Tech Ridge', rect: [86, 80, 124, 110], grid: [10, 9], character: 'campus', styles: ['glass', 'glass', 'modern_house'], tier: 4, floors: [2, 5], corridors: ['Tech Ridge Boulevard'], industries: ['ai', 'data', 'infra', 'hardware'], palette: ['#7a9ab8', '#8aa8c0', '#e8d2b6'] },
  { id: 'hillcountry', name: 'Hill Country', rect: [0, 0, 70, 50], grid: [16, 14], character: 'park', styles: ['vc_office', 'vc_office', 'modern_house'], tier: 5, floors: [1, 2], industries: ['venture', 'finance', 'philanthropy'], palette: SANDSTONE },
  { id: 'concordia', name: 'Concordia University', rect: [0, 50, 86, 110], grid: [16, 14], character: 'campus', styles: ['marina', 'stone'], tier: 4, floors: [2, 3], industries: ['ai', 'education', 'biotech', 'robotics'], palette: SANDSTONE },
  { id: 'walnutcreek', name: 'Walnut Creek', rect: [124, 0, 150, 110], grid: [16, 14], character: 'park', styles: ['industrial'], tier: 3, floors: [1, 1], industries: ['climate', 'education'], palette: SANDSTONE },
]

const AREAS: Area[] = [
  { name: 'Hill Country oaks', mat: MAT.dry, noStreets: true, pts: rect(0, 0, 68, 48), trees: { kinds: ['tree_street', 'tree_pine', 'tree_cypress'], density: 0.05 } },
  { name: 'Concordia campus', mat: MAT.lawn, noStreets: true, pts: rect(10, 50, 84, 106), trees: { kinds: ['tree_eucalyptus', 'tree_palm', 'tree_street'], density: 0.04 } },
  { name: 'The Quad', mat: MAT.grass, noStreets: true, pts: rect(56, 60, 66, 66) },
  { name: 'Concordia Plaza', mat: MAT.plaza, noStreets: true, pts: rect(38, 80, 60, 90) },
  { name: 'Walnut Creek greenbelt', mat: MAT.marsh, noStreets: true, pts: [126, 0, 136, 0, 142, 110, 128, 110], trees: { kinds: ['tall_grass'], density: 0.02 } },
  { name: 'Northwest Park', mat: MAT.lawn, noStreets: true, pts: rect(112, 100, 128, 110), trees: { kinds: ['tree_pine'], density: 0.04 } },
  { name: 'Tech Ridge campus', mat: MAT.lawn, noStreets: true, pts: rect(104, 82, 124, 98), trees: { kinds: ['tree_street', 'tree_blossom'], density: 0.03 } },
]

const ROADS: RegionSpec['roads'] = [
  { name: 'Interstate 35', style: 'highway', kind: 'trunk', w: 4, walk: 0.6, z: 1, pts: [70, 0, 74, 55, 82, 110] },
  { name: 'CapMetro Red Line', style: 'rail', w: 1.2, walk: 0, pts: [82, 0, 88, 55, 106, 110] },
  { name: 'Domain Drive', style: 'arterial', w: 3, walk: 1.5, pts: [72, 52, 128, 52] },
  { name: 'Burnet Road', style: 'boulevard', w: 3, walk: 0.5, pts: [72, 54, 56, 72, 50, 78] },
  { name: 'Loop 360', style: 'arterial', w: 3, walk: 1, pts: [72, 44, 56, 40, 40, 34, 24, 30, 4, 22] },
  { name: 'Concordia Loop', style: 'street', w: 2, walk: 0.5, pts: [30, 60, 66, 60, 66, 96, 30, 96, 30, 60] },
  { name: 'Jollyville Road', style: 'arterial', w: 3, walk: 1, pts: [110, 0, 112, 110] },
  { name: 'Braker Lane', style: 'arterial', w: 3, walk: 1, pts: [74, 76, 128, 76] },
  { name: 'Howard Lane', style: 'arterial', w: 3, walk: 1, pts: [70, 14, 128, 16] },
  { name: 'Main Street', style: 'street', w: 2, walk: 1.5, pts: [70, 28, 108, 28] },
  { name: 'Tech Ridge Boulevard', style: 'street', w: 2, walk: 1.5, pts: [96, 80, 96, 110] },
  { name: 'Wells Branch Parkway', style: 'arterial', w: 3, walk: 1, pts: [124, 70, 126, 110] },
  { name: 'Walnut Creek Trail', style: 'path', w: 1, walk: 0, pts: [130, 4, 134, 60, 138, 106] },
]

/** The Hill Country firms: building id (kept from older saves), name, where. */
const VC: [string, string, number, number][] = [
  ['redwoodcapital', 'Lone Star Ventures', 60, 37],
  ['a17z', 'Hill Country Capital', 48, 34],
  ['kleinerperks', 'Longhorn Partners', 36, 29],
  ['benchpresscapital', 'Capitol Angel Fund', 26, 26],
  ['greylatch', 'Barton Springs Ventures', 14, 21],
  ['accelerando', 'Pecan Grove Capital', 54, 46],
  ['warpspeedventures', 'Armadillo Ventures', 40, 42],
  ['generalcatalyzt', 'Rock Rose Capital', 30, 37],
]

const FIXED: FixedPlace[] = [
  { id: 'caltrain_pa', kind: 'station', name: 'Round Rock Station', at: [95, 46], foot: [6, 3], style: 'warehouse', floors: 1, interior: 'caltrain_station', people: [['officer', 1], ['customer', 4], ['student', 2]], tags: ['caltrain'] },
  { id: 'caltrain_mv', kind: 'station', name: 'The Domain Station', at: [104, 78], foot: [6, 3], style: 'warehouse', floors: 1, interior: 'caltrain_station', people: [['officer', 1], ['customer', 3], ['engineer', 2]], tags: ['caltrain'] },
  { id: 'stanfurd_tower', kind: 'viewpoint', name: 'Concordia Tower', at: [52, 76], foot: [4, 4], style: 'stone', floors: 9, interior: 'viewpoint', people: [['student', 3], ['customer', 1]] },
  { id: 'stanfurd_quad', kind: 'university', name: 'Concordia Main Building', at: [48, 86], foot: [10, 4], style: 'marina', floors: 2, interior: 'library', people: [['student', 6], ['professor', 2], ['founder', 1]] },
  { id: 'stanfurd_cs', kind: 'university', name: 'Concordia Computer Science', at: [62, 92], foot: [7, 4], style: 'stone', floors: 3, interior: 'coworking', people: [['student', 6], ['professor', 2], ['engineer', 2], ['founder', 2]] },
  { id: 'stanfurd_gsb', kind: 'university', name: 'Concordia Business School', at: [36, 66], foot: [8, 4], style: 'glass', floors: 3, interior: 'accelerator', people: [['student', 6], ['professor', 1], ['vc', 2], ['executive', 2]] },
  { id: 'rosebud', kind: 'hotel', name: 'The Rock Rose Hotel', at: [64, 47], foot: [7, 4], style: 'modern_house', floors: 2, interior: 'hotel_lobby', people: [['receptionist', 1], ['vc', 4], ['executive', 2], ['founder', 2]], sells: ['cocktail', 'dinner', 'tasting_menu', 'hotel_night'], tags: ['investor_dinner'] },
  ...VC.map(([slug, name, x, y]): FixedPlace => ({ id: `sh_${slug}`, kind: 'vc_firm', name, at: [x, y], foot: [6, 4], style: 'vc_office', floors: 2, interior: 'vc_office', people: [['receptionist', 1], ['vc', 4], ['associate', 2]], tags: ['investors'] })),
  { id: 'hq_gargle', kind: 'office', name: 'Google Tech Ridge', at: [114, 88], foot: [8, 5], style: 'glass', floors: 6, company: 'Google', industry: 'ai' },
  { id: 'hq_facespace', kind: 'office', name: 'Meta Round Rock', at: [118, 8], foot: [8, 5], style: 'glass', floors: 4, company: 'Meta', industry: 'social' },
  { id: 'cuppa', kind: 'cafe', name: 'Rock Rose Coffee', at: [100, 48], foot: [4, 3], style: 'storefront', interior: 'cafe', people: [['barista', 1], ['founder', 3], ['vc', 2], ['student', 2]], sells: ['latte', 'drip', 'matcha', 'croissant', 'avocado_toast'], tags: ['work_spot', 'network'] },
]

export const PENINSULA_SPEC: RegionSpec = {
  id: 'peninsula',
  name: 'North Austin & Round Rock',
  prefix: 'p',
  w: W,
  h: H,
  land: [[0, 0, 136, 0, 140, 30, 144, 60, 146, 110, 0, 110]],
  areas: AREAS,
  roads: ROADS,
  districts: PENINSULA_DISTRICTS,
  fixed: FIXED,
  stops: [
    { id: 'roundrock', name: 'Round Rock', line: 'caltrain', at: [95, 46], building: 'caltrain_pa' },
    { id: 'domain', name: 'The Domain', line: 'caltrain', at: [104, 78], building: 'caltrain_mv' },
  ],
  grid: { gx: 10, gy: 9, ox: 3, oy: 2 },
  seed: 'north-austin',
  swimReach: 3,
  spawnStation: 'roundrock',
  palms: ['Burnet Road', 'Domain Drive'],
  kindBoost(d, kind) {
    if (d?.id === 'domain' && (kind === 'vc_firm' || kind === 'coworking')) return 4
    if (d?.id === 'techridge' && kind === 'office') return 8
    return 0
  },
  spots(near) {
    near('fountain', 49, 81, 2, 2)
    near('statue', 44, 82)
    near('statue', 56, 82, 1, 1, 1)
    near('tent_event', 58, 61, 3, 3, 1)
    near('telescope', 20, 14)
    near('telescope', 8, 30)
    for (let i = 0; i < 3; i++) near('bike_dock', 106 + i * 5, 99, 3, 1)
    near('food_truck', 116, 98, 3, 2, 1)
  },
}

export function buildPeninsula(): City {
  return buildRegion(PENINSULA_SPEC)
}
