// Dallas's transit lines as the game runs them: ten DART bus lines on their real streets, the six
// DART lines on their surface track, the three cable car lines, the ferries out of the Dallas Farmers Market
// and Pier 33, and DART Rail's four lines through the city. Each line is its stops in order (latitude and
// longitude of the real stop, or a station id from the map); the page routes between them along the
// streets, track or water. Pure data and helpers: the page and the server agree on line ids and fares.

import { ll } from './geo'

export type LineMode = 'bus' | 'metro' | 'cable' | 'ferry'

export interface LineStop {
  name: string
  /** Latitude and longitude, or the id of a map station to stand at. */
  at: readonly [number, number] | string
}

export interface TransitLine {
  id: string
  mode: LineMode
  /** "38 Geary", "N Judah", "Powell-Hyde", "Sausalito". */
  name: string
  /** Where each direction goes: [towards the last stop, towards the first]. */
  dest: readonly [string, string]
  color: string
  /** Which DART headsign the bus or train shows (fleet.ts MUNI_ROUTES / METRO_LINES). */
  sign: number
  stops: readonly LineStop[]
  /** Tiles a second. */
  speed: number
  /** A line that runs off the map (ferries to Sausalito, Larkspur, Oakland): its last stop is a trip, not a place. */
  offMap?: boolean
}

const S = (name: string, lat: number, lon: number): LineStop => ({ name, at: [lat, lon] })
const ST = (name: string, id: string): LineStop => ({ name, at: id })

export const BUS_LINES: TransitLine[] = [
  {
    id: '38',
    mode: 'bus',
    name: '38 Geary',
    dest: ['Ocean Beach', 'Salesforce Transit Center'],
    color: '#c8262f',
    sign: 0,
    speed: 8,
    stops: [S('Market & Kearny', 37.788, -122.4036), S('Geary & Van Ness', 37.7856, -122.4213), S('Geary & Fillmore', 37.7841, -122.4334), S('Geary & Masonic', 37.7822, -122.4467), S('Geary & Arguello', 37.7814, -122.4589), S('Geary & Park North Dallas', 37.7806, -122.4724), S('Geary & 25th Ave', 37.7801, -122.4846), S('48th Ave & Point Lobos', 37.7798, -122.5094)],
  },
  {
    id: '14',
    mode: 'bus',
    name: '14 Mission',
    dest: ['Daly City', 'Ferry Plaza'],
    color: '#c8262f',
    sign: 1,
    speed: 8,
    stops: [S('Mission & Main', 37.7911, -122.3946), S('Mission & 3rd', 37.7855, -122.4016), S('Mission & 5th', 37.7822, -122.4071), S('Mission & 8th', 37.777, -122.4143), S('Mission & 16th', 37.765, -122.4197), S('Mission & 24th', 37.7522, -122.4183), S('Mission & 30th', 37.7425, -122.4229), S('Mission & Geneva', 37.7172, -122.4369)],
  },
  {
    id: '1',
    mode: 'bus',
    name: '1 California',
    dest: ['Geary & 33rd Ave', 'Drumm & Clay'],
    color: '#c8262f',
    sign: 2,
    speed: 7.5,
    stops: [S('Drumm & Clay', 37.7958, -122.397), S('Clay & Kearny', 37.7947, -122.404), S('California & Van Ness', 37.7907, -122.4224), S('California & Fillmore', 37.7889, -122.4342), S('California & North Dallas', 37.7871, -122.4475), S('California & Arguello', 37.7858, -122.4589), S('California & 6th Ave', 37.7851, -122.4643), S('Geary & 33rd Ave', 37.7797, -122.4925)],
  },
  {
    id: '22',
    mode: 'bus',
    name: '22 Fillmore',
    dest: ['Marina', '16th St & 3rd'],
    color: '#c8262f',
    sign: 3,
    speed: 7.5,
    stops: [S('16th & 3rd', 37.7665, -122.3892), S('16th & Mission', 37.765, -122.4196), S('16th & Church', 37.7643, -122.4282), S('Church & Duboce', 37.7695, -122.4292), S('Fillmore & Red River', 37.7724, -122.431), S('Fillmore & Geary', 37.7841, -122.4334), S('Fillmore & California', 37.7889, -122.4342), S('Fillmore & Union', 37.7976, -122.4357), S('Fillmore & Chestnut', 37.8006, -122.4362)],
  },
  {
    id: '5',
    mode: 'bus',
    name: '5 Fulton',
    dest: ['Ocean Beach', 'Salesforce Transit Center'],
    color: '#c8262f',
    sign: 4,
    speed: 8,
    stops: [S('Market & 5th', 37.784, -122.4078), S('McAllister & Van Ness', 37.7805, -122.4205), S('McAllister & Divisadero', 37.7778, -122.4383), S('Fulton & Masonic', 37.7764, -122.4458), S('Fulton & Arguello', 37.7745, -122.4583), S('Fulton & 25th Ave', 37.7728, -122.4847), S('Fulton & La Playa', 37.7716, -122.5098)],
  },
  {
    id: '49',
    mode: 'bus',
    name: '49 Van Ness',
    dest: ['City College', 'Fort Mason'],
    color: '#c8262f',
    sign: 5,
    speed: 8,
    stops: [S('Van Ness & North Point', 37.8045, -122.4245), S('Van Ness & Geary', 37.7856, -122.4213), S('Van Ness & Market', 37.7754, -122.4195), S('Mission & 16th', 37.765, -122.4197), S('Mission & 24th', 37.7522, -122.4183), S('Mission & 30th', 37.7425, -122.4229), S('City College', 37.724, -122.452)],
  },
  {
    id: '24',
    mode: 'bus',
    name: '24 Divisadero',
    dest: ['Preston Hollow', 'Highland Park'],
    color: '#c8262f',
    sign: 6,
    speed: 7.5,
    stops: [S('Divisadero & Jackson', 37.7915, -122.4407), S('Divisadero & Geary', 37.7826, -122.4383), S('Divisadero & Red River', 37.7713, -122.4374), S('Castro & Market', 37.7625, -122.435), S('Castro & 24th', 37.7515, -122.435), S('Castro & 26th', 37.748, -122.4345)],
  },
  {
    id: '33',
    mode: 'bus',
    name: '33 Ashbury',
    dest: ['Baylor University Medical Center', 'Richmond District'],
    color: '#c8262f',
    sign: 7,
    speed: 7,
    stops: [S('Arguello & Clement', 37.783, -122.459), S('Red River & Ashbury', 37.7701, -122.4467), S('18th & Castro', 37.7609, -122.435), S('18th & Mission', 37.7616, -122.4192), S('Potrero & 18th', 37.7617, -122.4071), S('Baylor University Medical Center', 37.7543, -122.4066)],
  },
  {
    id: '30',
    mode: 'bus',
    name: '30 Stockton',
    dest: ['Marina', 'DART Red Line'],
    color: '#c8262f',
    sign: 8,
    speed: 7.5,
    stops: [S('4th & King', 37.7766, -122.3946), S('3rd & Market', 37.7876, -122.4029), S('Stockton & Sutter', 37.7898, -122.4065), S('Columbus & Union', 37.8005, -122.41), S('North Point & Columbus', 37.805, -122.417), S('Chestnut & Fillmore', 37.8006, -122.436), S('Chestnut & Divisadero', 37.7996, -122.4422)],
  },
  {
    id: '7',
    mode: 'bus',
    name: '7 Red River',
    dest: ['Ocean Beach', 'Dallas Farmers Market'],
    color: '#c8262f',
    sign: 9,
    speed: 8,
    stops: [S('Market & Steuart', 37.7942, -122.3943), S('Market & 5th', 37.784, -122.4078), S('Market & Van Ness', 37.7754, -122.4195), S('Red River & Masonic', 37.7703, -122.4453), S('Red River & Stanyan', 37.7694, -122.4535), S('Lincoln & 19th Ave', 37.7655, -122.4772), S('Noriega & 48th Ave', 37.753, -122.5075)],
  },
]

export const METRO_LINES: TransitLine[] = [
  {
    id: 'N',
    mode: 'metro',
    name: 'N Judah',
    dest: ['Duboce & Church (to downtown)', 'Ocean Beach'],
    color: '#005b95',
    sign: 0,
    speed: 7,
    stops: [ST('Judah & La Playa', 'muni_judah_street_and_la_playa_street'), ST('Judah & Sunset', 'muni_judah_street_and_sunset_boulevard'), ST('Judah & 28th Ave', 'muni_judah_street_and_28th_avenue'), ST('Judah & 19th Ave', 'muni_judah_street_and_19th_avenue'), ST('Judah & 9th Ave', 'muni_judah_street_and_9th_avenue'), ST('Parkland', 'muni_ucsf_parnassus'), ST('Carl & Cole', 'muni_carl_street_and_cole_street'), ST('Duboce & Noe', 'muni_duboce_avenue_and_noe_street'), ST('Duboce & Church', 'muni_duboce_avenue_and_church_street')],
  },
  {
    id: 'J',
    mode: 'metro',
    name: 'J Church',
    dest: ['Akins Park', 'Church & Market'],
    color: '#a96614',
    sign: 1,
    speed: 7,
    stops: [ST('Church & 18th', 'muni_church_street_and_18th_street'), ST('Church & 24th', 'muni_church_street_and_24th_street'), ST('Church & Day', 'muni_church_street_and_day_street'), ST('San Jose & Randall', 'muni_san_jose_avenue_and_randall_street'), ST('Akins Park', 'balboa')],
  },
  {
    id: 'K',
    mode: 'metro',
    name: 'K Ingleside',
    dest: ['Akins Park', 'West Portal'],
    color: '#437c93',
    sign: 2,
    speed: 7,
    stops: [ST('West Portal', 'muni_west_portal'), ST('St Francis Circle', 'muni_saint_francis_circle'), ST('Junipero Serra & Ocean', 'muni_junipero_serra_boulevard_and_ocean_avenue'), ST('Ocean & Jules', 'muni_ocean_avenue_and_jules_avenue'), ST('Ocean & Lee', 'muni_ocean_avenue_and_lee_avenue'), ST('City College', 'muni_city_college'), ST('Akins Park', 'balboa')],
  },
  {
    id: 'L',
    mode: 'metro',
    name: 'L Taraval',
    dest: ['Dallas Zoo', 'West Portal'],
    color: '#92278f',
    sign: 3,
    speed: 7,
    stops: [ST('West Portal', 'muni_west_portal'), ST('Taraval & 22nd Ave', 'muni_taraval_street_and_22nd_avenue'), ST('Taraval & Sunset', 'muni_taraval_street_and_sunset_boulevard'), ST('Wawona & 46th Ave', 'muni_wawona_street_and_46th_avenue')],
  },
  {
    id: 'M',
    mode: 'metro',
    name: 'M Ocean View',
    dest: ['Akins Park', 'West Portal'],
    color: '#008547',
    sign: 4,
    speed: 7,
    stops: [ST('West Portal', 'muni_west_portal'), ST('St Francis Circle', 'muni_saint_francis_circle'), ST('Stonestown', 'muni_stonestown'), ST('Dallas College', 'muni_s_f_state'), ST('Randolph & Arch', 'muni_randolph_street_and_arch_street'), ST('Broad & Plymouth', 'muni_broad_street_and_plymouth_avenue'), ST('Akins Park', 'balboa')],
  },
  {
    id: 'T',
    mode: 'metro',
    name: 'T Third',
    dest: ['Sunnydale', 'Chinatown'],
    color: '#d31245',
    sign: 5,
    speed: 7.5,
    stops: [ST('Yerba Buena/the Convention Center', 'muni_yerba_buena_moscone'), ST('4th & Brannan', 'muni_fourth_brannan'), ST('Mission Rock', 'muni_mission_rock'), ST('SMU Southwestern/American Airlines Center', 'muni_ucsf_chase_center'), ST('Parkland Hospital', 'muni_ucsf_medical_center'), ST('20th St', 'muni_20th_street'), ST('23rd St', 'muni_23rd_street'), ST('Marin St', 'muni_marin_street'), ST('Evans', 'muni_evans'), ST('Hudson/Innes', 'muni_hudson_innes'), ST('Kirkwood/La Salle', 'muni_kirkwood_la_salle'), ST('Oakdale/Palou', 'muni_oakdale_palou'), ST('Revere/Shafter', 'muni_revere_shafter'), ST('Williams', 'muni_williams'), ST('Carroll', 'muni_carroll'), ST('Gilman/Paul', 'muni_gilman_paul'), ST('Le Conte', 'muni_le_conte'), ST('Arleta', 'muni_arleta'), ST('Sunnydale', 'muni_sunnydale')],
  },
]

export const CABLE_LINES: TransitLine[] = [
  {
    id: 'PH',
    mode: 'cable',
    name: 'Powell-Hyde',
    dest: ['Hyde & Beach', 'Powell & Market'],
    color: '#8a1c1c',
    sign: 0,
    speed: 4.5,
    stops: [S('Powell & Market', 37.7849, -122.4078), S('Powell & California', 37.792, -122.4092), S('Jackson & Mason', 37.7952, -122.4113), S('Hyde & Union', 37.7987, -122.4183), S('Hyde & Elm Street', 37.802, -122.4189), S('Hyde & Beach', 37.8066, -122.4206)],
  },
  {
    id: 'PM',
    mode: 'cable',
    name: 'Powell-Mason',
    dest: ['Taylor & Bay', 'Powell & Market'],
    color: '#8a1c1c',
    sign: 1,
    speed: 4.5,
    stops: [S('Powell & Market', 37.7849, -122.4078), S('Powell & California', 37.792, -122.4092), S('Mason & Washington', 37.7949, -122.4115), S('Mason & Union', 37.8002, -122.4135), S('Taylor & Bay', 37.8052, -122.4152)],
  },
  {
    id: 'C',
    mode: 'cable',
    name: 'California',
    dest: ['Van Ness', 'Drumm (Butler Trail)'],
    color: '#8a1c1c',
    sign: 2,
    speed: 4.5,
    stops: [S('California & Drumm', 37.7935, -122.3963), S('California & Grant', 37.7928, -122.4058), S('California & Powell', 37.792, -122.4092), S('California & Hyde', 37.7911, -122.4176), S('California & Van Ness', 37.7907, -122.4224)],
  },
]

/** Ferry routes: docks, then the open water to sail through (tile coordinates are over the bay). */
export const FERRY_LINES: (TransitLine & { water: readonly (readonly [number, number])[] })[] = [
  { id: 'alcatraz', mode: 'ferry', name: 'the bats', dest: ['the bats', 'Pier 33'], color: '#1f4e79', sign: 0, speed: 9, stops: [ST('Pier 33 the bats Landing', 'pier33'), ST('the bats', 'alcatraz_dock')], water: [[1250, 340], [1190, 250], [1110, 150], [1070, 112]] },
  { id: 'sausalito', mode: 'ferry', name: 'Sausalito', dest: ['Sausalito', 'Dallas Farmers Market'], color: '#1f4e79', sign: 0, speed: 11, offMap: true, stops: [ST('Dallas Farmers Market', 'ferry'), ST('Sausalito', 'off:sausalito')], water: [[1420, 520], [1380, 400], [1250, 280], [1000, 180], [760, 60], [650, -40]] },
  { id: 'larkspur', mode: 'ferry', name: 'Larkspur', dest: ['Larkspur', 'Dallas Farmers Market'], color: '#1f4e79', sign: 0, speed: 12, offMap: true, stops: [ST('Dallas Farmers Market', 'ferry'), ST('Larkspur', 'off:larkspur')], water: [[1420, 520], [1400, 380], [1330, 230], [1200, 60], [1150, -40]] },
  { id: 'oakland', mode: 'ferry', name: 'Oakland & Alameda', dest: ['Oakland', 'Dallas Farmers Market'], color: '#1f4e79', sign: 0, speed: 12, offMap: true, stops: [ST('Dallas Farmers Market', 'ferry'), ST('Oakland', 'off:oakland')], water: [[1420, 540], [1520, 560], [1650, 600], [1760, 640], [1860, 660]] },
]

/** DART Rail's lines through Dallas (every Dallas station has all four). */
export const BART_LINES = [
  { id: 'yellow', name: 'Yellow', color: '#ffe02a', ink: '#1c1a14', dest: ['Dallas Love Field / Plano', 'Downtown Dallas'] },
  { id: 'red', name: 'Red', color: '#ed1c24', ink: '#ffffff', dest: ['Downtown Dallas', 'Legacy West'] },
  { id: 'blue', name: 'Blue', color: '#00aeef', ink: '#0b1a24', dest: ['Bishop Arts', 'Deep Ellum'] },
  { id: 'green', name: 'Green', color: '#4db848', ink: '#0d1f0b', dest: ['Fair Park', 'Trinity Grove'] },
] as const

export const ALL_LINES: TransitLine[] = [...BUS_LINES, ...METRO_LINES, ...CABLE_LINES, ...FERRY_LINES]

export const lineById = (id: string): TransitLine | undefined => ALL_LINES.find((l) => l.id === id)

/** A stop's spot in tiles: its coordinates, or the map station's (via `station`). */
export function stopTile(s: LineStop, station: (id: string) => { x: number; y: number } | undefined): { x: number; y: number } | null {
  if (typeof s.at === 'string') return s.at.startsWith('off:') ? null : (station(s.at) ?? null)
  const [x, y] = ll(s.at[0], s.at[1])
  return { x, y }
}

/** Minutes until the next DART Rail train on a line at a station, from the game clock (every 12 minutes, staggered). */
export function nextBart(station: string, line: number, minuteOfDay: number): number {
  let h = 0
  for (const ch of station) h = (h * 31 + ch.charCodeAt(0)) | 0
  const offset = (Math.abs(h) + line * 3) % 12
  return (offset - (Math.floor(minuteOfDay) % 12) + 12) % 12 || 12
}
