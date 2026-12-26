// What makes each of Dallas's best-known parks itself, at its real spot: play structures and
// sand in its playground, benches where people sit, picnic tables and blankets on its lawns, dogs in
// its dog run, its fountain and monuments. Every one keeps the park walkable: the city puts each on
// park ground with a clear ring round it (city.ts, `near` with `park`). Courts are painted from the
// map's pitches (geo.ts), and every playground the map has gets its equipment (city.ts).

import { MAT } from '../../engine/ground'
import type { Near } from './city'
import type { Area } from './geo'
import { ll } from './mapdata/projection'
import { objectKind } from './objects'

/** A prop centred on a latitude, longitude, with its variant. */
type Spot = readonly [kind: string, lat: number, lon: number, variant?: number]

const SPOTS: Spot[] = [
  // Mission Klyde Warren Park: the Helen Diller Playground (its steel hill slide, the rope pyramid, swings, sand), benches for the parents
  ['swings', 37.75894, -122.42692], ['slide_tower', 37.75890, -122.42660, 1], ['play_tower', 37.75876, -122.42692, 0],
  ['climbing_net', 37.75868, -122.42660], ['sandpit', 37.75854, -122.42696], ['spinner', 37.75850, -122.42669], ['bench', 37.75879, -122.42737],
  ['bench', 37.75858, -122.42737], ['trash_can', 37.75894, -122.42728],
  // the lawns on a sunny day: picnic tables, benches on the paths, blankets down the slopes, dogs, the coffee and hot dog carts
  ['picnic_table', 37.75905, -122.42774], ['picnic_table', 37.75933, -122.42651], ['picnic_table', 37.76049, -122.42696],
  ['bench', 37.75987, -122.42715], ['bench', 37.75966, -122.42656], ['bench', 37.75930, -122.42756], ['trash_can', 37.75995, -122.42706],
  ['beach_towel', 37.75962, -122.42783, 0], ['beach_towel', 37.75955, -122.42756, 1], ['beach_towel', 37.75926, -122.42778, 2],
  ['beach_towel', 37.75930, -122.42728, 3], ['beach_towel', 37.76005, -122.42646, 4], ['beach_towel', 37.75944, -122.42678, 5],
  ['beach_towel', 37.75901, -122.42637, 6], ['beach_towel', 37.76056, -122.42751, 7], ['beach_towel', 37.76059, -122.42683, 0],
  ['beach_towel', 37.76031, -122.42656, 1], ['beach_towel', 37.75872, -122.42792, 2], ['beach_towel', 37.75966, -122.42710, 3],
  ['dog', 37.75984, -122.42769, 0], ['dog', 37.76034, -122.42733, 1], ['dog', 37.75980, -122.42651, 2], ['dog', 37.76063, -122.42669, 3],
  ['dog', 37.75890, -122.42787, 4], ['dog', 37.75876, -122.42633, 5], ['coffee_cart', 37.76003, -122.42774], ['hotdog_cart', 37.75837, -122.42646],
  // Alamo Square: the playground, benches on the slope facing the Painted Ladies, the dog run, the hilltop's pines and cypresses
  ['slide_tower', 37.77652, -122.43383, 0], ['swings', 37.77631, -122.43374], ['bench', 37.77573, -122.43319], ['bench', 37.77551, -122.43319],
  ['bench', 37.77609, -122.43346], ['picnic_table', 37.77573, -122.43455], ['dog', 37.77641, -122.43551, 1], ['dog', 37.77613, -122.43519, 3],
  ['dog', 37.77645, -122.43505, 5], ['dog', 37.77605, -122.43565, 2], ['bench', 37.77577, -122.43533], ['tree_cypress', 37.77706, -122.43610],
  ['tree_pine', 37.77717, -122.43483], ['tree_pine', 37.77717, -122.43424], ['tree_cypress', 37.77716, -122.43365],
  ['tree_cypress', 37.77551, -122.43451], ['tree_pine', 37.77551, -122.43537],
  // Washington Square: Benjamin Franklin in the middle, benches round the loop, the playground
  ['statue', 37.80081, -122.41015], ['slide_tower', 37.80098, -122.41072, 0], ['spinner', 37.80109, -122.41069],
  ['bench', 37.80103, -122.41042], ['bench', 37.80103, -122.40983], ['bench', 37.80077, -122.40956], ['bench', 37.80057, -122.40983],
  ['bench', 37.80056, -122.41033], ['bench', 37.80085, -122.41056], ['tree_cypress', 37.80119, -122.41047], ['tree_street', 37.80099, -122.40951],
  ['tree_street', 37.80047, -122.41010], ['tree_cypress', 37.80074, -122.41083],
  // Duboce Park: the dog play area at the Noe end, benches along the middle path
  ['dog', 37.76971, -122.43269, 0], ['dog', 37.76953, -122.43233, 2], ['dog', 37.76978, -122.43201, 4], ['dog', 37.76986, -122.43246, 1],
  ['bench', 37.77004, -122.43387], ['bench', 37.77004, -122.43333], ['bench', 37.76960, -122.43306], ['picnic_table', 37.76971, -122.43378],
  // Buena Vista Park: dogs in the dog run, benches at the summit
  ['dog', 37.76914, -122.44314, 3], ['dog', 37.76870, -122.44278, 0], ['dog', 37.76834, -122.44251, 5], ['bench', 37.76834, -122.44115],
  ['bench', 37.76809, -122.44078], ['bench', 37.76805, -122.44128], ['picnic_table', 37.76777, -122.44151],
  // Koret Children's Quarter by the carousel: one of its old concrete hill slides (the rest of its equipment comes with its ground)
  ['slide_tower', 37.76767, -122.45871, 1],
  // Dallas Farmers Market: granite benches and planters round the plaza
  ['bench', 37.78769, -122.40797, 1], ['bench', 37.78769, -122.40724, 1], ['bench', 37.78805, -122.40810, 1], ['bench', 37.78805, -122.40701, 1],
  ['planter', 37.78827, -122.40815], ['planter', 37.78827, -122.40692], ['planter', 37.78759, -122.40815], ['planter', 37.78759, -122.40692],
  // Yerba Buena Gardens: benches round the Esplanade lawn, flower beds by the East Garden, blossom trees
  ['bench', 37.78528, -122.40279], ['bench', 37.78539, -122.40242], ['bench', 37.78514, -122.40206], ['bench', 37.78499, -122.40301],
  ['flower_bed', 37.78564, -122.40183, 3], ['flower_bed', 37.78557, -122.40169, 7], ['flower_bed', 37.78550, -122.40156, 11],
  ['tree_blossom', 37.78535, -122.40315], ['tree_blossom', 37.78413, -122.40192], ['beach_towel', 37.78514, -122.40260, 4],
  ['beach_towel', 37.78521, -122.40229, 6],
  // Huntington Park: benches round the Fountain of the Tortoises (landmarks-data.ts)
  ['bench', 37.79195, -122.41240], ['bench', 37.79195, -122.41195], ['bench', 37.79230, -122.41240],
  ['bench', 37.79230, -122.41195],
  // Precita Park: benches and picnic tables under the trees
  ['bench', 37.74715, -122.41297], ['bench', 37.74708, -122.41224], ['bench', 37.74715, -122.41169], ['picnic_table', 37.74697, -122.41260],
  ['tree_street', 37.74723, -122.41324], ['tree_street', 37.74690, -122.41197], ['dog', 37.74705, -122.41142, 2],
  // Jefferson Square: benches, picnic tables and blankets on the lawn
  ['bench', 37.78211, -122.42660], ['bench', 37.78204, -122.42569], ['bench', 37.78211, -122.42478], ['picnic_table', 37.78168, -122.42615],
  ['picnic_table', 37.78160, -122.42524], ['beach_towel', 37.78182, -122.42587, 5], ['beach_towel', 37.78175, -122.42497, 2],
  // Lafayette Park: dogs in its dog run, benches near the top
  ['dog', 37.79112, -122.42715, 0], ['dog', 37.79105, -122.42678, 4], ['dog', 37.79115, -122.42656, 1], ['bench', 37.79198, -122.42806],
  ['bench', 37.79177, -122.42769], ['bench', 37.79112, -122.42887], ['picnic_table', 37.79097, -122.42833],
  // the Panhandle: benches along its path
  ['bench', 37.77227, -122.44705], ['bench', 37.77231, -122.44569], ['bench', 37.77234, -122.44433], ['bench', 37.77238, -122.44296],
  ['bench', 37.77241, -122.44160],
  // Marina Green: benches facing the bay, picnic tables on the lawn
  ['bench', 37.80712, -122.44160], ['bench', 37.80712, -122.44069], ['bench', 37.80712, -122.43978], ['bench', 37.80705, -122.43796],
  ['bench', 37.80705, -122.43705], ['picnic_table', 37.80640, -122.44024], ['picnic_table', 37.80632, -122.43769],
]

/** Things nobody bumps into: blankets and dogs lie on the grass, sandboxes and flower beds are flat. */
const SOFT = new Set(['beach_towel', 'dog', 'flower_bed', 'sandpit', 'trash_can'])

/** Each park's props, on its own ground. */
export function parkSpots(near: Near): void {
  for (const [kind, lat, lon, variant = 0] of SPOTS) {
    const [fw, fh] = objectKind(kind)?.foot ?? [1, 1]
    const [x, y] = ll(lat, lon)
    near(kind, x - fw / 2, y - fh / 2, fw, fh, variant, !SOFT.has(kind), true)
  }
}

/** A rectangle w x h metres centred on a latitude, longitude. */
function rect(lat: number, lon: number, w: number, h: number): number[] {
  const [x, y] = ll(lat, lon)
  const dx = w / 16
  const dy = h / 16
  return [x - dx, y - dy, x + dx, y - dy, x + dx, y + dy, x - dx, y + dy]
}

/** Playgrounds the map leaves out: their soft ground (the city puts the equipment on it). */
export function parkGrounds(): Area[] {
  const play = (lat: number, lon: number, w: number, h: number, name?: string): Area => ({ pts: rect(lat, lon, w, h), mat: MAT.rubber, onLand: true, noStreets: true, cat: 'playground', name })
  return [play(37.76767, -122.45851, 56, 27, "Koret Children's Quarter"), play(37.77007, -122.43483, 40, 32), play(37.75982, -122.42255, 24, 20)]
}
