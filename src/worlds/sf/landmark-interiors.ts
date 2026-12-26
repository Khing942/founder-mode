// The insides of the landmarks worth walking into, each laid out like the real place and filled with
// the people a founder comes for: the Dallas Farmers Market's marketplace (SHACK15 upstairs), the Transit
// Center's Grand Hall, bus deck and Trinity Greenway on its roof, the Convention Center's three halls (dressed for the
// event on: venues.ts), Y Combinator's office, The Landing's lobby and roof deck, American Airlines Center's
// concourse and bowl (and its suite), Oracle Park's concourse, the Exploratorium, City Hall's rotunda,
// a venture firm's office, Reunion Tower, the Castro, the Academy of Sciences, City Lights, Vesuvio,
// Boudin and the Tea Garden's tea house, and the Internet Archive's Great Room. Each is an interior
// layout like the ones in interiors.ts; this module adds them to that table when it loads.
// `landmarkFloor` says which floors are rooms of their own (SHACK15, the roof deck, the suite, the
// bus deck and the park) and who is there.

import { type Rng } from '../../engine/math'
import { FLOOR, type Room } from '../../engine/room'
import { signVariant } from './art/interior-props'
import { labelVariant } from './art/venue-props'
import { INTERIORS, type InteriorDef } from './interiors'
import { objectKind } from './objects'
import { venueDress } from './venues'

/** Standing room: people loiter on free tiles in a rectangle. */
function stands(r: Room, rand: Rng, n: number, x0: number, y0: number, x1: number, y1: number): void {
  for (let i = 0; i < n * 5 && n > 0; i++) {
    const x = rand.int(x0, x1)
    const y = rand.int(y0, y1)
    if (!r.free(x, y)) continue
    r.spot(x, y, 'stand', rand.pick([0, 1, 2, 3] as const))
    n--
  }
}

/** A row of seats (benches), each with a seat spot facing `dir`, skipping the exit column. */
function seats(r: Room, x0: number, x1: number, y: number, dir: 0 | 3, skip = -1): void {
  for (let x = x0; x + 2 <= x1; x += 3) {
    if (skip >= x && skip <= x + 2) continue
    if (!r.free(x, y, 3, 1)) continue
    r.put('court_bench', x, y, 3, 1)
    r.spot(x + 1, y, 'seat', dir)
  }
}

/** A table for two to four, chairs round it, the seats a group (people there talk to each other). */
function table(r: Room, x: number, y: number, kind = 'cafe_table'): void {
  if (!r.free(x - 1, y, 3, 1)) return
  r.put(kind, x, y)
  const g = r.newGroup()
  r.put('dining_chair', x - 1, y, 1, 1, 1, true)
  r.put('dining_chair', x + 1, y, 1, 1, 0, true)
  r.spot(x - 1, y, 'seat', 2, g)
  r.spot(x + 1, y, 'seat', 1, g)
}

/** A sofa facing a coffee table, its seats one group. */
function lounge(r: Room, x: number, y: number): void {
  if (!r.free(x, y, 2, 2)) return
  r.put('couch', x, y, 2, 1)
  r.put('coffee_table', x, y + 1, 2, 1)
  const g = r.newGroup()
  r.spot(x, y, 'seat', 3, g)
  r.spot(x + 1, y, 'seat', 3, g)
}

const sign = (r: Room, text: string, x: number, wide = false) => r.onWall(wide ? 'stall_sign_wide' : 'stall_sign', x, signVariant(text))

/** Puts a thing down solid over its whole footprint (stairs, stands, tables), as objects.ts sizes it. */
function fit(r: Room, kind: string, x: number, y: number, variant = 0): void {
  const [fw, fh] = objectKind(kind)?.foot ?? [1, 1]
  r.put(kind, x, y, fw, fh, variant)
}

/** A stall under its sign on the back wall: the counter or case, the stallholder behind it. */
function stall(r: Room, text: string, kind: string, x: number, w: number, variant = 0): void {
  sign(r, text, x)
  if (w > 1 && objectKind(kind)?.foot[0] === 1) for (let k = 0; k < w; k++) r.put(kind, x + k, 3, 1, 1, variant)
  else r.put(kind, x, 3, w, 1, variant)
  r.spot(x + Math.floor((w - 1) / 2), 2, 'staff', 0)
}

/** Rows of seats facing `dir`, a bench every three tiles, leaving the `aisles` (columns) clear. */
function rows(r: Room, x0: number, x1: number, ys: number[], dir: 0 | 3, aisles: number[]): void {
  for (const y of ys)
    for (let x = x0; x + 2 <= x1; x += 3) {
      if (aisles.some((a) => a >= x && a <= x + 2)) {
        x -= 2
        continue
      }
      if (!r.free(x, y, 3, 1)) continue
      r.put('court_bench', x, y, 3, 1)
      r.spot(x + 1, y, 'seat', dir)
    }
}

const BRICK_OFFICE = { wall: 'brick' as const, wallColor: '#9a5442', floor: FLOOR.oak, windows: 3, view: 'trees' as const }

/** A government office: the front desk, a conference room (flags, maps, the official at the head of the table), the security desk. */
function govOffice(r: Room, rand: Rng, name: string): void {
  sign(r, name, 2, true)
  for (let x = 3; x < 6; x++) r.put('counter', x, 4, 1, 1, 2)
  r.spot(4, 3, 'staff', 3)
  r.put('plant_fiddle', 1, 3)
  // The conference room behind glass.
  r.wallV(8, 2, 8, [6])
  r.wall(9, 8, r.w - 2, [12])
  for (const x of [11, 15]) r.put('flag_indoor', x, 2)
  r.onWall('framed_art', 13, 2)
  r.put('meeting_table', 11, 4)
  r.spot(15, 4, 'staff', 1)
  for (const x of [11, 13]) r.spot(x, 6, 'seat', 0)
  r.spot(10, 4, 'seat', 2)
  r.put('filing_cabinet', r.w - 2, 3)
  r.put('filing_cabinet', r.w - 2, 4)
  // Security, by the door.
  r.put('desk', r.w - 5, r.h - 3)
  r.spot(r.w - 5, r.h - 4, 'staff', 3)
  r.put('court_bench', 2, r.h - 3)
  r.spot(3, r.h - 3, 'seat', 3)
  stands(r, rand, 2, 2, 7, 7, r.h - 3)
}

export const LANDMARK_INTERIORS: Record<string, InteriorDef> = {
  /**
   * The Dallas Farmers Market's nave, north (left) to south: the stairs up to SHACK15, then the stalls in the
   * order OpenStreetMap has them (Ascension Coffee, Jeni’s Splendid Ice Creams, Heath, Hog Island, Acme; Book Passage,
   * the wine merchant, Imperial Tea Court, Recchiuti, Far West Fungi, Red Bay), the clock tower over the
   * main doors in the middle, café tables down the nave.
   */
  lm_ferry: {
    size: () => [46, 13],
    style: () => ({ wall: 'stone', wallColor: '#d8d0bc', floor: FLOOR.terrazzo, windows: 4, view: 'bay' }),
    layout: (r, rand) => {
      sign(r, 'SHACK15', 1)
      fit(r, 'stairs_up', 2, 2)
      const mid = Math.floor(r.w / 2)
      // The clock tower over the doors, a marble path to them down the middle of the nave.
      r.onWall('ferry_clock', mid - 2)
      r.floor(mid - 1, 2, 2, r.h - 3, FLOOR.marble)
      const stalls: [string, string, number, number?][] = [
        ['BLUE BOTTLE', 'coffee_counter', 3, 1],
        ['HUMPHRY SLOCOMBE', 'ice_cream_case', 2],
        ['HEATH CERAMICS', 'display_table', 2],
        ['HOG ISLAND OYSTER CO', 'oyster_bar', 3],
        ['ACME BREAD', 'bread_rack', 2],
      ]
      let x = 5
      for (const [text, kind, w, v] of stalls) (stall(r, text, kind, x, w, v), (x += w + 1))
      x = mid + 3
      const south: [string, string, number, number?][] = [
        ['BOOK PASSAGE', 'bookshelf', 2],
        ['FERRY PLAZA WINE MERCHANT', 'bar_counter', 2, 1],
        ['IMPERIAL TEA COURT', 'counter', 2, 2],
        ['RECCHIUTI CONFECTIONS', 'display_table', 2],
        ['FAR WEST FUNGI', 'produce_bin', 2],
        ['RED BAY COFFEE', 'coffee_counter', 2, 1],
      ]
      for (const [text, kind, w, v] of south) (stall(r, text, kind, x, w, v), (x += w + 1))
      for (const tx of [6, 11, 16, mid + 5, mid + 10, mid + 15]) table(r, tx, 7)
      for (const bx of [4, 14, mid + 8, mid + 18])
        if (r.free(bx, r.h - 3, 2, 1)) {
          r.put('bench', bx, r.h - 3, 2, 1)
          r.spot(bx, r.h - 3, 'seat', 3)
        }
      r.put('plant_fiddle', 1, r.h - 3)
      r.put('plant_monstera', r.w - 2, r.h - 3)
      stands(r, rand, 8, 2, 5, r.w - 3, r.h - 3)
    },
  },
  /** SHACK15 upstairs: the members' club for founders, the Bay Bridge out of every window, the bar, the lounges, a long table of laptops and a stage for the fireside chat. */
  lm_shack15: {
    size: () => [26, 12],
    style: () => ({ wall: 'brick', wallColor: '#6a4a3a', floor: FLOOR.walnut, windows: 2, view: 'bay', light: 0.85 }),
    layout: (r, rand) => {
      fit(r, 'stairs_down', 3, 2)
      sign(r, 'SHACK15', 6, true)
      r.put('bar_counter', 12, 3, 4, 1)
      r.onWall('liquor_shelf', 12)
      r.spot(13, 2, 'staff', 0)
      for (const lx of [3, 7]) lounge(r, lx, 6)
      // The long table: founders heads-down, investors dropping by.
      if (r.free(12, 7, 8, 1)) {
        for (let k = 0; k < 8; k += 2) r.put('dining_table', 12 + k, 7, 2, 1)
        for (let k = 0; k < 8; k += 2) {
          const g = r.newGroup()
          r.spot(12 + k, 6, 'seat', 0, g)
          r.spot(13 + k, 8, 'seat', 3, g)
        }
      }
      r.put('stage', 21, 2, 4, 2, 0, false)
      r.put('podium', 22, 3)
      r.spot(23, 3, 'staff', 3)
      r.put('phone_booth_office', r.w - 2, 6)
      r.put('phone_booth_office', r.w - 2, 8)
      stands(r, rand, 5, 3, 9, r.w - 4, r.h - 2)
    },
  },
  /** Trinity Greenway, five storeys up on the Transit Center: the gondola up from Mission St, lawns and gardens, the long fountain the buses set off, the amphitheater, people out on their lunch break, the stairs down to the bus deck. */
  lm_salesforce_park: {
    size: () => [32, 15],
    style: () => ({ wall: 'glass', wallColor: '#e8f0f4', floor: FLOOR.turf, view: 'sky', windows: 2 }),
    layout: (r, rand) => {
      // You step out of the gondola here (maps.ts puts its door's street end at the station on Mission St).
      r.wallDoor(2, 'sf', 'Gondola down to Mission St', { street: 'salesforce_gondola' })
      fit(r, 'gondola_cabin', 3, 2)
      fit(r, 'stairs_down', r.w - 4, 2)
      sign(r, 'SALESFORCE PARK', 7, true)
      r.floor(1, 7, r.w - 2, 1, FLOOR.concrete)
      r.floor(Math.floor(r.w / 2), 2, 1, r.h - 3, FLOOR.concrete)
      // The fountain: a long shallow channel with jets.
      r.floor(3, 9, 12, 1, FLOOR.pool)
      r.put('fountain', 16, 9, 2, 2)
      for (let x = 2; x < r.w - 2; x += 4) if (x < 12 || x > 20) r.put(rand.pick(['tree_street', 'tree_blossom', 'tree_palm']), x, 4)
      // The amphitheater's steps.
      for (const y of [11, 12]) seats(r, 19, r.w - 2, y, 0)
      for (let x = 3; x < 15; x += 4)
        if (r.free(x, 11, 2, 1)) {
          r.put('bench', x, 11, 2, 1)
          const g = r.newGroup()
          r.spot(x, 11, 'seat', 0, g)
          r.spot(x + 1, 11, 'seat', 0, g)
        }
      r.put('coffee_cart', 24, 4, 2, 1)
      r.spot(25, 3, 'staff', 0)
      stands(r, rand, 7, 2, 5, r.w - 3, r.h - 3)
    },
  },
  /** Y Combinator: Tuesday dinner's long tables, the Demo Day stage, the office-hours rooms where partners sit, the wall that says what to do. */
  lm_yc: {
    size: () => [26, 15],
    style: () => ({ wall: 'paint', wallColor: '#f2efe8', floor: FLOOR.concrete, windows: 4, view: 'city' }),
    layout: (r, rand) => {
      sign(r, 'MAKE SOMETHING PEOPLE WANT', 2, true)
      sign(r, 'DEMO DAY', 10)
      r.put('stage', 9, 2, 6, 2, 0, false)
      r.put('podium', 11, 3)
      r.spot(12, 2, 'staff', 0)
      r.onWall('whiteboard', 16)
      for (let y = 6; y < r.h - 3; y += 3)
        for (let x = 2; x + 5 < 17; x += 7) {
          if (!r.free(x, y, 6, 1)) continue
          for (let k = 0; k < 6; k += 2) r.put('dining_table', x + k, y, 2, 1)
          for (let k = 0; k < 6; k += 2) {
            const g = r.newGroup()
            r.spot(x + k, y - 1, 'seat', 0, g)
            r.spot(x + k + 1, y + 1, 'seat', 3, g)
          }
        }
      // Office hours: three glass rooms down the east side, a partner in each.
      sign(r, 'OFFICE HOURS', r.w - 6)
      r.wallV(r.w - 7, 4, r.h - 2, [5, 9, 12])
      for (const y of [4, 8, 11]) {
        r.wall(y + 2 < r.h - 1 ? y + 2 : y, r.w - 6, r.w - 2, [])
        if (r.free(r.w - 5, y, 2, 1)) {
          r.put('meeting_table', r.w - 5, y, 2, 1)
          const g = r.newGroup()
          r.spot(r.w - 3, y, 'staff', 2)
          r.spot(r.w - 6, y, 'seat', 1, g)
        }
      }
      // Tuesday dinner: the buffet along the back of the hall.
      sign(r, 'TUESDAY DINNER', 7)
      r.put('counter', 2, r.h - 3)
      r.put('counter', 4, r.h - 3)
      r.put('coffee_counter', 16, r.h - 3, 1, 1, 2)
      r.put('snack_wall', 17, r.h - 3)
      stands(r, rand, 3, 2, 4, 16, r.h - 3)
    },
  },
  /** The Landing's lobby: the concierge, mailboxes, packages piling up, sofas of founders on laptops, a ping-pong table, the lift up to the roof deck. */
  lm_landing: {
    size: () => [24, 12],
    style: () => ({ wall: 'paint', wallColor: '#e8e6e0', floor: FLOOR.concrete, windows: 3, view: 'city' }),
    layout: (r, rand) => {
      sign(r, 'THE LANDING', 9, true)
      r.put('reception_desk', 10, 4, 4, 1)
      r.spot(11, 3, 'staff', 0)
      r.onWall('mailboxes', 2)
      r.put('crate_stack', 2, 4)
      r.put('crate_stack', 3, 4)
      for (const lx of [3, 6]) lounge(r, lx, 7)
      r.put('ping_pong_table', 16, 7, 3, 2)
      r.spot(15, 7, 'stand', 1)
      r.spot(19, 8, 'stand', 2)
      r.onWall('whiteboard', 16)
      r.wallDoor(r.w - 3, 'b:n_the_landing:99', 'Roof deck')
      r.put('plant_monstera', r.w - 2, 4)
      stands(r, rand, 4, 2, 5, r.w - 3, r.h - 3)
    },
  },
  /** The roof deck: string lights, a grill, sofas and the skyline, founders arguing about agents all day. */
  lm_landing_roof: {
    size: () => [22, 11],
    style: () => ({ wall: 'glass', wallColor: '#dfe8ee', floor: FLOOR.oak, view: 'city', windows: 1 }),
    layout: (r, rand) => {
      r.wallDoor(2, 'b:n_the_landing:0', 'Down to the lobby')
      r.onWall('string_lights', 5)
      r.onWall('string_lights', 12)
      r.floor(13, 2, 8, 8, FLOOR.turf)
      r.put('bbq_grill', 5, 4)
      r.spot(6, 4, 'staff', 2)
      r.put('bonfire_ring', 16, 6, 2, 2)
      for (const [x, y] of [[15, 4], [18, 5], [15, 8], [19, 8]] as const) {
        r.put('beanbag', x, y)
        r.spot(x, y, 'seat', 0)
      }
      lounge(r, 4, 7)
      stands(r, rand, 5, 2, 3, r.w - 3, r.h - 2)
    },
  },
  /** American Airlines Center: the concourse (the box office, the Warriors Shop, Taco Primo, the escalator up to the suites), the rail at the top of the bowl, the Warriors' court with its blue keys and the seats all round it. */
  lm_chase: {
    size: () => [30, 18],
    style: () => ({ wall: 'concrete', wallColor: '#2c3442', floor: FLOOR.concrete, light: 0.9 }),
    layout: (r, rand) => {
      const mid = Math.floor(r.w / 2)
      stall(r, 'BOX OFFICE', 'counter', 2, 2, 2)
      sign(r, 'WARRIORS SHOP', 6, true)
      fit(r, 'clothing_rack', 6, 3)
      fit(r, 'clothing_rack', 8, 3, 1)
      r.put('cash_register', 10, 3)
      r.spot(10, 2, 'staff', 0)
      sign(r, 'WARRIORS', 12, true)
      stall(r, 'TACO PRIMO', 'counter', 17, 2)
      sign(r, 'CHASE SUITE', r.w - 7)
      fit(r, 'stairs_up', r.w - 5, 2)
      r.put('plant_fiddle', r.w - 2, 3)
      // The rail along the top of the bowl, a portal down to the seats at either end.
      for (let x = 1; x < r.w - 1; x++) if (x !== 4 && x !== r.w - 4) r.put('railing', x, 5)
      // The bowl: the court, a tier of seats above and below it, benches along its sides.
      r.floor(mid - 5, 8, 11, 6, FLOOR.oak, true)
      r.put('court_lines', mid - 5, 8, 11, 6, 0, false)
      rows(r, 7, r.w - 7, [6, 7], 0, [])
      rows(r, 7, r.w - 7, [14, 15], 3, [mid])
      for (const y of [8, 10, 12]) {
        if (r.free(mid - 9, y, 3, 1)) (r.put('court_bench', mid - 9, y, 3, 1), r.spot(mid - 7, y, 'seat', 2))
        if (r.free(mid + 6, y, 3, 1)) (r.put('court_bench', mid + 6, y, 3, 1), r.spot(mid + 6, y, 'seat', 1))
      }
      stands(r, rand, 5, 2, 4, r.w - 3, 4)
      stands(r, rand, 3, 1, 6, 5, r.h - 2)
    },
  },
  /** The Chase Suite: carpet, a glass front over the court, a bar and the people who buy suites. */
  lm_chase_suite: {
    size: () => [18, 16],
    style: () => ({ wall: 'glass', wallColor: '#dfe6ee', floor: FLOOR.carpetBlue, windows: 1, view: 'city', light: 0.9 }),
    layout: (r, rand) => {
      fit(r, 'stairs_down', 3, 2)
      sign(r, 'CHASE SUITE', 6)
      r.put('bar_counter', 11, 3, 4, 1)
      r.spot(12, 2, 'staff', 0)
      for (const lx of [3, 7]) lounge(r, lx, 5)
      // The suite's own seats at the glass, and the court down below it.
      seats(r, 2, r.w - 2, 7, 3)
      for (let x = 1; x < r.w - 1; x++) r.put('railing', x, 8)
      r.floor(1, 9, r.w - 2, r.h - 10, FLOOR.walnut, true)
      r.put('court_lines', 4, 9, 11, 6, 0, false)
      stands(r, rand, 4, 2, 4, r.w - 3, 6)
    },
  },
  /** Oracle Park: the concourse (garlic fries, the Giants Dugout Store, a beer stand), the field below its rail, the glove and the Coke bottle past left field, the arcade over McCovey Cove in right. */
  lm_oracle: {
    size: () => [32, 18],
    style: () => ({ wall: 'brick', wallColor: '#8a4434', floor: FLOOR.concrete, windows: 3, view: 'bay' }),
    layout: (r, rand) => {
      const mid = Math.floor(r.w / 2)
      sign(r, 'GARLIC FRIES', 2, true)
      for (let x = 2; x < 5; x++) r.put('counter', x, 3, 1, 1, 0)
      r.spot(3, 2, 'staff', 0)
      sign(r, 'GIANTS DUGOUT STORE', 7, true)
      fit(r, 'clothing_rack', 7, 3)
      fit(r, 'clothing_rack', 9, 3, 2)
      r.put('cash_register', 11, 3)
      r.spot(11, 2, 'staff', 0)
      sign(r, 'GIANTS', 13, true)
      stall(r, 'BEER', 'bar_counter', 18, 2)
      r.put('kegerator', 20, 3)
      sign(r, 'MCCOVEY COVE', r.w - 7, true)
      // The rail at the front of the concourse, a way down at the left-field end and along the arcade.
      for (let x = 1; x < r.w - 8; x++) if (x !== 3) r.put('railing', x, 5)
      // The field: the outfield grass, the infield dirt, the mound, home plate nearest the seats.
      r.floor(4, 6, 18, 7, FLOOR.turf, true)
      r.floor(9, 8, 8, 5, FLOOR.dirt, true)
      r.floor(10, 9, 6, 3, FLOOR.turf, true)
      r.floor(12, 10, 2, 1, FLOOR.stone, true)
      r.floor(12, 12, 2, 1, FLOOR.stone, true)
      fit(r, 'giant_glove', 1, 7)
      r.put('coke_bottle', 2, 10)
      rows(r, 5, r.w - 10, [13, 14], 3, [mid])
      // The arcade along right field, the cove past its rail: kayaks waiting for a splash hit.
      r.floor(r.w - 10, 6, 2, 9, FLOOR.brick)
      for (let y = 6; y < 15; y++) r.put('railing', r.w - 8, y)
      r.floor(r.w - 7, 6, 6, r.h - 7, FLOOR.pool, true)
      r.put('boat_fishing', r.w - 6, 9, 3, 2, 0, false)
      r.put('buoy', r.w - 5, 7, 1, 1, 0, false)
      r.put('buoy', r.w - 3, 13, 1, 1, 0, false)
      r.spot(r.w - 9, 8, 'stand', 2)
      r.spot(r.w - 9, 12, 'stand', 2)
      stands(r, rand, 4, 2, 4, r.w - 10, 4)
      stands(r, rand, 3, 2, 15, r.w - 9, r.h - 2)
    },
  },
  /** City Hall's rotunda: the grand staircase (a wedding on it, cameras at its foot), the procurement office behind glass, the permit counter. */
  lm_city_hall: {
    size: () => [25, 14],
    style: () => ({ wall: 'stone', wallColor: '#e6e0d0', floor: FLOOR.marble, light: 1 }),
    layout: (r, rand) => {
      const mid = Math.floor(r.w / 2)
      // The grand staircase up to the hearing rooms, a red carpet from the doors to its foot.
      fit(r, 'stairs_up', mid - 2, 2)
      fit(r, 'stairs_up', mid, 2)
      r.floor(mid - 3, 4, 6, 1, FLOOR.stone)
      r.floor(mid - 1, 5, 2, r.h - 6, FLOOR.carpetRed)
      r.put('wedding_arch', mid - 1, 5, 2, 1)
      r.put('flag_indoor', mid - 4, 2)
      r.put('flag_indoor', mid + 3, 2)
      r.put('podium', mid, 8)
      r.spot(mid, 9, 'stand', 0)
      r.put('press_camera', mid - 2, 10)
      r.put('press_camera', mid + 2, 10)
      // Procurement: the clerk's counter in the west wing.
      sign(r, 'PROCUREMENT', 2)
      r.wallV(7, 2, 7, [5])
      for (let x = 2; x < 5; x++) r.put('counter', x, 4, 1, 1, 2)
      r.spot(3, 3, 'staff', 3)
      r.put('filing_cabinet', 5, 3)
      r.put('dining_chair', 3, 5)
      r.spot(3, 5, 'seat', 0)
      // Permits: the counter in the east wing.
      sign(r, 'PERMITS', r.w - 6)
      for (let x = r.w - 6; x < r.w - 2; x++) r.put('counter', x, 5, 1, 1, 2)
      r.spot(r.w - 5, 4, 'staff', 0)
      r.spot(r.w - 3, 4, 'staff', 0)
      for (const x of [3, r.w - 6]) {
        r.put('court_bench', x, r.h - 3, 3, 1)
        r.spot(x + 1, r.h - 3, 'seat', 3)
      }
      stands(r, rand, 5, 3, 7, r.w - 4, r.h - 3)
    },
  },
  /** A venture firm's office, Hill Country in a brick the Deep Ellum loft: the partners' wall, reception, the glass pitch room with its screen, partners' desks, kombucha. */
  lm_vc: {
    size: () => [24, 13],
    style: () => ({ wall: 'brick', wallColor: '#8a5a48', floor: FLOOR.oak, windows: 3, view: 'city' }),
    layout: (r, rand) => {
      sign(r, 'PARTNERS', 2, true)
      r.put('reception_desk', 3, 4, 3, 1)
      r.spot(4, 3, 'staff', 0)
      r.put('plant_fiddle', 1, 3)
      lounge(r, 2, 8)
      // The pitch room: glass on two sides, the long table, the screen.
      sign(r, 'PITCH ROOM', 12)
      r.wallV(10, 2, 8, [6])
      r.wall(8, 10, 18, [14])
      r.onWall('monitor_wall', 13)
      if (r.free(12, 4, 4, 2)) {
        r.put('meeting_table', 12, 4)
        // The partners along the far side (most of the room's seats, so that's where they sit), the founder facing them.
        const g = r.newGroup()
        for (let k = 0; k < 4; k++) r.spot(12 + k, 3, 'seat', 3, g)
        r.spot(16, 4, 'seat', 2, g)
        r.spot(13, 6, 'seat', 0)
      }
      // Partners' desks by the windows, the bookshelf, the kombucha.
      for (const x of [r.w - 4]) for (const y of [3, 6]) {
        r.put('desk', x, y, 2, 1, 2)
        r.spot(x + 2, y, 'staff', 1)
      }
      r.put('bookshelf', r.w - 2, 9)
      r.put('kombucha_tap', 8, r.h - 3)
      r.onWall('framed_art', 6, 1)
      stands(r, rand, 3, 2, 10, r.w - 3, r.h - 2)
    },
  },
  lm_coit: {
    size: () => [13, 9],
    style: () => ({ wall: 'paint', wallColor: '#e8dcc0', floor: FLOOR.stone }),
    layout: (r, rand) => {
      for (let x = 1; x < r.w - 1; x += 2) if (x !== 6) r.onWall('framed_art', x, x % 4)
      r.put('elevator', 6, 2)
      r.put('telescope', 2, 4)
      r.put('telescope', r.w - 3, 4)
      r.put('cash_register', 2, r.h - 3)
      r.spot(3, r.h - 3, 'staff', 2)
      stands(r, rand, 3, 2, 4, r.w - 3, r.h - 3)
    },
  },
  lm_castro: {
    size: () => [21, 15],
    style: () => ({ wall: 'paint', wallColor: '#7a2a2a', floor: FLOOR.carpetRed, light: 0.75 }),
    layout: (r) => {
      const mid = Math.floor(r.w / 2)
      r.floor(4, 2, r.w - 8, 2, FLOOR.stage, true)
      r.onWall('monitor_wall', mid - 1)
      r.put('piano', 2, 3)
      r.spot(2, 4, 'staff', 0)
      for (let y = 5; y < r.h - 4; y += 2) {
        for (const x of [3, mid + 1]) {
          if (!r.free(x, y, 6, 1)) continue
          r.put('airport_seating', x, y, 3, 1)
          r.put('airport_seating', x + 3, y, 3, 1)
          for (let k = 0; k < 6; k += 2) r.spot(x + k, y, 'seat', 0)
        }
      }
      r.put('coffee_counter', r.w - 3, r.h - 3, 1, 1, 0)
      r.spot(r.w - 3, r.h - 4, 'staff', 3)
    },
  },
  lm_cal_academy: {
    size: () => [25, 15],
    style: () => ({ wall: 'glass', wallColor: '#e8f0f0', floor: FLOOR.terrazzo, windows: 3, view: 'trees' }),
    layout: (r, rand) => {
      for (let x = 2; x < 10; x += 2) r.put('aquarium', x, 3, 2, 1, x / 2)
      for (let i = 0; i < 6; i++) r.put(rand.pick(['plant_monstera', 'plant_fiddle', 'plant_wall']), 15 + (i % 3) * 2, 3 + Math.floor(i / 3) * 2)
      r.put('globe', 12, 7)
      r.put('statue', 5, 8)
      r.floor(17, 9, 4, 2, FLOOR.pool)
      r.put('reception_desk', 2, r.h - 3, 3, 1)
      r.spot(3, r.h - 4, 'staff', 3)
      r.put('court_bench', 10, 10, 3, 1)
      r.spot(11, 10, 'seat', 0)
      stands(r, rand, 5, 2, 5, r.w - 3, r.h - 3)
    },
  },
  /** City Lights: shelves to the ceiling, tables of new books down the middle, the till by the Columbus Avenue door, the poetry room's sign at the back. */
  lm_citylights: {
    size: () => [15, 11],
    style: () => ({ wall: 'wood', wallColor: '#6a4a32', floor: FLOOR.oak, light: 0.85 }),
    layout: (r, rand) => {
      sign(r, 'POETRY ROOM', 2)
      for (let x = 5; x + 1 < r.w - 1; x += 2) r.put('bookshelf', x, 2, 2, 1, x % 3)
      for (const y of [5, 7]) for (const x of [2, 6, 10]) if (r.free(x, y, 2, 1)) r.put('bookshelf', x, y, 2, 1, (x + y) % 3)
      r.put('display_table', 6, r.h - 3, 2, 1)
      r.put('armchair', 2, r.h - 3, 1, 1, 0)
      r.spot(2, r.h - 3, 'seat', 1)
      r.put('floor_lamp', 3, r.h - 3)
      r.put('counter', r.w - 4, r.h - 3, 2, 1)
      r.put('cash_register', r.w - 3, r.h - 3)
      r.spot(r.w - 3, r.h - 4, 'staff', 3)
      r.onWall('framed_art', r.w - 3, 1)
      stands(r, rand, 4, 2, 4, r.w - 3, r.h - 3)
    },
  },
  /** Vesuvio: the bar along the back, stools, booths under the beat-era photos, the stained-glass windows' light. */
  lm_vesuvio: {
    size: () => [13, 10],
    style: () => ({ wall: 'wood', wallColor: '#4a2e22', floor: FLOOR.checker, light: 0.7 }),
    layout: (r, rand) => {
      sign(r, 'VESUVIO', 8)
      r.onWall('liquor_shelf', 2)
      r.onWall('liquor_shelf', 4)
      r.onWall('liquor_shelf', 6)
      for (let x = 2; x <= 8; x++) r.put('bar_counter', x, 3, 1, 1, x === 3 || x === 6 ? 1 : x === 8 ? 2 : 0)
      r.spot(5, 2, 'staff', 0)
      for (let x = 2; x <= 8; x += 2) {
        r.put('stool', x, 4, 1, 1, 0, false)
        r.spot(x, 4, 'seat', 3, x < 6 ? 101 : 102)
      }
      for (let x = 2; x + 1 < r.w - 1; x += 4) {
        if (!r.free(x, r.h - 2, 2, 1)) continue
        r.put('booth', x, r.h - 2, 2, 1)
        const g = r.newGroup()
        r.spot(x, r.h - 2, 'seat', 3, g)
        r.spot(x + 1, r.h - 2, 'seat', 3, g)
      }
      r.onWall('framed_art', r.w - 2, 3)
      r.put('record_player', r.w - 2, 4)
      stands(r, rand, 3, 2, 5, r.w - 3, r.h - 4)
    },
  },
  /** The Japanese Tea Garden's tea house: low tables on mats, the tea counter, bonsai, open to the pond. */
  /** The Internet Archive's Great Room: the church's pews facing the stage, the ceramic archivists along the walls, racks of servers humming, the Wayback Machine on a desk. */
  lm_archive: {
    size: () => [21, 14],
    style: () => ({ wall: 'paint', wallColor: '#e8e0cc', floor: FLOOR.walnut, windows: 4, view: 'trees', light: 0.85 }),
    layout: (r, rand) => {
      sign(r, 'INTERNET ARCHIVE', 2, true)
      sign(r, 'WAYBACK MACHINE', r.w - 6, true)
      r.floor(7, 2, 7, 2, FLOOR.stage, true)
      r.put('podium', 10, 3)
      r.spot(10, 2, 'staff', 3)
      // The archivists in ceramic, a row down each side; the servers at the back.
      for (let y = 5; y < r.h - 3; y += 2) {
        r.put('statue', 1, y)
        r.put('statue', r.w - 2, y)
      }
      for (let x = 3; x < r.w - 3; x += 2) if (r.free(x, r.h - 3)) r.put('server_rack', x, r.h - 3)
      for (let y = 6; y < r.h - 4; y += 2) seats(r, 3, r.w - 4, y, 0, 10)
      r.put('desk', 15, 3, 2, 1, 2)
      r.put('gaming_pc', 16, 3)
      r.spot(15, 4, 'stand', 0)
      stands(r, rand, 3, 3, 5, r.w - 4, r.h - 5)
    },
  },
  /** City Hall's committee hearing room upstairs: the supervisors at the dais, the clerk, the lectern for public comment, the public's benches. */
  lm_city_hall_hearing: {
    size: () => [24, 14],
    style: () => ({ wall: 'wood', wallColor: '#6e4a32', floor: FLOOR.carpetBlue, windows: 2, view: 'city', light: 0.85 }),
    layout: (r, rand) => {
      sign(r, 'COMMITTEE HEARING', 8, true)
      fit(r, 'stairs_down', 3, 2)
      // The dais: three supervisors behind the bench, flags either side.
      r.floor(5, 2, 15, 4, FLOOR.walnut)
      for (const x of [6, 10, 14]) {
        r.put('judge_bench', x, 4, 3, 2)
        r.spot(x + 1, 3, 'staff', 3)
      }
      for (const x of [5, 19]) r.put('flag_indoor', x, 3)
      // The clerk's desk below the dais, and the lectern facing it.
      r.put('desk', 4, 7)
      r.spot(4, 6, 'staff', 3)
      r.put('podium', 12, 7)
      r.spot(12, 8, 'stand', 0)
      r.onWall('monitor_wall', 20)
      // The public: rows of benches with an aisle down the middle.
      for (let y = 9; y < r.h - 1; y += 2)
        for (const x0 of [3, 13]) {
          for (let x = x0; x + 2 < x0 + 9; x += 3) {
            if (!r.free(x, y, 3, 1)) continue
            r.put('court_bench', x, y)
            r.spot(x + 1, y, 'seat', 0)
          }
        }
      stands(r, rand, 2, 2, 7, r.w - 3, 8)
    },
  },
  /** Pier 70's shipyard hall: brick walls, steel columns down the bay, workbenches, a prototype on the floor, crates and the forklift. */
  lm_pier70: {
    size: () => [30, 16],
    style: () => ({ wall: 'brick', wallColor: '#8a5040', floor: FLOOR.concrete, windows: 4, view: 'bay', light: 0.8 }),
    layout: (r, rand) => {
      sign(r, 'PIER 70 WORKSHOPS', 2, true)
      // Two rows of the old steel columns.
      for (const x of [7, 14, 21]) for (const y of [6, 11]) r.wallV(x, y, y)
      // The shop: benches with stools along the north wall, the shop lead standing at each.
      for (const x of [9, 13, 17, 21]) {
        r.put('desk', x, 3)
        r.put('stool', x, 4, 1, 1, 0, false)
        r.spot(x, 4, 'seat', 0)
        r.spot(x + 1, 4, 'stand', 0)
      }
      r.onWall('whiteboard', 25)
      // The prototype under work lights in the middle of the bay.
      r.put('car_display', 12, 8)
      r.spot(11, 9, 'stand', 1)
      r.spot(16, 9, 'stand', 2)
      // Crates, pallets and the forklift by the big door.
      for (const [x, y] of [[2, 4], [3, 4], [2, 5], [26, 12], [27, 12], [26, 13]] as const) r.put(rand.pick(['crate_stack', 'pallet_stack']), x, y)
      r.put('forklift', 24, 12)
      r.put('server_rack', r.w - 2, 4)
      stands(r, rand, 4, 3, 7, r.w - 4, r.h - 3)
    },
  },
  /** A North Dallas office in the old brick barracks: the front desk, the conference room with its flags and maps, the security desk. */
  lm_presidio_office: { size: () => [20, 12], style: () => ({ ...BRICK_OFFICE }), layout: (r, rand) => govOffice(r, rand, 'PRESIDIO TRUST') },
  /** The Army's office: the same rooms, its own sign. */
  lm_army_office: { size: () => [20, 12], style: () => ({ ...BRICK_OFFICE }), layout: (r, rand) => govOffice(r, rand, 'U.S. ARMY') },
  /** A ward at SMU Southwestern Old East Dallas: the department's glass conference room, the nurses' station, beds in their bays. */
  lm_ucsf: {
    size: () => [26, 14],
    style: () => ({ wall: 'paint', wallColor: '#e2ecec', floor: FLOOR.lino, windows: 3, view: 'city', light: 1 }),
    layout: (r, rand) => {
      sign(r, 'SMU Southwestern HEALTH', 2, true)
      // The conference room: the chair at the head, the review board across the table.
      r.wallV(10, 2, 6, [5])
      r.wall(7, 1, 10, [5])
      r.put('meeting_table', 3, 3)
      r.spot(7, 3, 'staff', 1)
      r.spot(7, 4, 'staff', 1)
      for (const x of [3, 5]) r.spot(x, 5, 'seat', 0)
      r.onWall('monitor_wall', 4)
      // The nurses' station in the middle of the ward.
      sign(r, 'NURSES STATION', 13)
      for (let x = 13; x < 19; x++) r.put('counter', x, 6, 1, 1, 2)
      for (const x of [14, 17]) r.spot(x, 5, 'staff', 3)
      r.put('gaming_pc', 19, 6)
      // Beds in their bays along the south and east walls, curtains between.
      for (let x = 3; x + 1 < r.w - 2; x += 3) {
        r.put('hospital_bed', x, r.h - 3)
        if (x + 2 < r.w - 2) r.put('cubicle_wall', x + 2, r.h - 2)
      }
      for (const y of [3, 6]) r.put('hospital_bed', r.w - 2, y)
      r.put('plant_snake', 11, 9)
      stands(r, rand, 3, 2, 9, r.w - 3, r.h - 5)
    },
  },
  /** The exchange floor: the bell on its balcony, the ticker, the trading desks, the bankers' pricing table. */
  lm_exchange: {
    size: () => [24, 14],
    style: () => ({ wall: 'stone', wallColor: '#e8e2d4', floor: FLOOR.marble, windows: 2, view: 'city', light: 1 }),
    layout: (r, rand) => {
      sign(r, 'LONG-TERM STOCK EXCHANGE', 2, true)
      // The balcony with the bell.
      r.put('stage', 10, 2)
      r.put('opening_bell', 11, 2)
      r.spot(10, 3, 'staff', 3)
      for (const x of [9, 14]) r.put('flag_indoor', x, 2)
      r.onWall('monitor_wall', 16)
      r.onWall('monitor_wall', 19)
      // The bankers' table, where the price is set.
      r.put('meeting_table', 17, 5)
      r.spot(21, 5, 'staff', 1)
      for (const x of [17, 19]) r.spot(x, 7, 'seat', 0)
      // Rows of trading desks.
      for (let y = 9; y < r.h - 2; y += 2)
        for (let x = 3; x + 1 < r.w - 3; x += 4) {
          if (!r.free(x, y, 3, 1)) continue
          r.put('desk', x, y)
          r.put('gaming_pc', x + 2, y)
          r.spot(x, y + 1, 'seat', 0)
        }
      stands(r, rand, 4, 2, 5, 15, 8)
    },
  },
  lm_teahouse: {
    size: () => [13, 9],
    style: () => ({ wall: 'paint', wallColor: '#efe6cf', floor: FLOOR.oak, windows: 3, view: 'trees' }),
    layout: (r, rand) => {
      for (let x = 2; x <= 4; x++) r.put('coffee_counter', x, 3, 1, 1, x === 3 ? 0 : 3)
      r.spot(3, 2, 'staff', 0)
      r.put('plant_succulent', r.w - 2, 3)
      r.put('plant_snake', 6, 3)
      for (const [x, y] of [[3, 6], [7, 6], [10, 4]] as const) table(r, x, y, 'cafe_table')
      stands(r, rand, 2, 2, 4, r.w - 3, r.h - 2)
    },
  },
  /** Boudin at the Wharf: the bakery behind glass along the back (ovens, racks of sourdough), the counter, café tables by the windows. */
  lm_boudin: {
    size: () => [17, 11],
    style: () => ({ wall: 'brick', wallColor: '#a8644a', floor: FLOOR.terrazzo, windows: 3, view: 'bay' }),
    layout: (r, rand) => {
      sign(r, 'BOUDIN BAKERY', 2, true)
      sign(r, 'SOURDOUGH SINCE 1849', 8, true)
      for (const x of [2, 4, 6]) r.put('stove', x, 3)
      for (const x of [8, 10, 12]) r.put('bread_rack', x, 3, 2, 1)
      for (const x of [3, 9, 12]) r.spot(x, 4, 'staff', 0)
      for (const x of [2, 4]) r.put('counter', x, 6, 2, 1)
      r.put('cash_register', 6, 6)
      r.put('espresso_machine', 7, 6)
      r.spot(6, 5, 'staff', 3)
      for (let tx = 3; tx < r.w - 3; tx += 5) table(r, tx, r.h - 3, 'cafe_table')
      stands(r, rand, 4, 2, 7, r.w - 3, r.h - 2)
    },
  },
  // venues: the big venues' rooms. the Convention Center's are dressed for the event on (venues.ts): its banner on the screens, its names on the booths.
  /** the Convention Center West on Disrupt's terms: the stage under its screens, the Startup Battlefield judges at their table, rows of audience, cameras either side, registration in the lobby. */
  lm_moscone_west: {
    size: () => [30, 19],
    style: () => ({ wall: 'concrete', wallColor: '#2a2e38', floor: FLOOR.carpetBlue, light: 0.85 }),
    layout: (r, rand, o) => {
      const d = venueDress(o.event)
      const mid = Math.floor(r.w / 2)
      sign(r, 'MOSCONE WEST', 1, true)
      r.floor(5, 2, 20, 3, FLOOR.stage)
      r.onWall('monitor_wall', 7)
      r.onWall('keynote_screen', mid - 3, labelVariant(o.event ? d.banner : 'MOSCONE WEST'))
      r.onWall('monitor_wall', mid + 6)
      if (d.stage) r.onWall('event_banner', r.w - 6, labelVariant(d.stage))
      fit(r, 'podium', 10, 3)
      r.spot(10, 4, 'stand', 0)
      // The judges: four at a table on the stage, facing the room.
      r.put('dining_table', 18, 4, 2, 1)
      r.put('dining_table', 20, 4, 2, 1)
      for (let x = 18; x < 22; x++) r.spot(x, 3, 'staff', 0)
      rows(r, 2, r.w - 2, [7, 9, 11], 3, [mid])
      r.put('press_camera', 1, 9)
      r.put('press_camera', r.w - 2, 9)
      // The lobby: registration either side of the doors.
      r.wall(14, 1, r.w - 2, [3, mid - 1, mid, mid + 1, r.w - 4])
      for (const x of [3, r.w - 6]) {
        for (let k = 0; k < 3; k++) r.put('counter', x + k, 16, 1, 1, 2)
        r.spot(x + 1, 15, 'staff', 0)
      }
      r.put('plant_fiddle', 1, 15)
      r.put('plant_fiddle', r.w - 2, 15)
      stands(r, rand, 4, 2, 5, r.w - 3, 12)
      stands(r, rand, 3, 2, 17, r.w - 3, 17)
    },
  },
  /** the Convention Center North's exhibit hall: registration by the doors, rows of booths with someone at each, the way under Howard St to the Convention Center South. */
  lm_moscone_north: {
    size: () => [34, 17],
    style: () => ({ wall: 'concrete', wallColor: '#4a4f5a', floor: FLOOR.concrete, light: 0.95 }),
    layout: (r, rand, o) => {
      const d = venueDress(o.event)
      sign(r, 'MOSCONE NORTH', 2, true)
      r.onWall('event_banner', 13, labelVariant(d.banner))
      sign(r, 'REGISTRATION', 20)
      sign(r, 'UNDER HOWARD ST', r.w - 7)
      r.wallDoor(r.w - 4, 'b:moscone_s:0', 'Under Howard St to the Convention Center South')
      // Registration first: its clerks take the first staff spots.
      for (let k = 0; k < 4; k++) r.put('counter', 3 + k, 14, 1, 1, 2)
      r.spot(4, 13, 'staff', 0)
      r.spot(5, 13, 'staff', 0)
      let i = 0
      for (const y of [4, 9])
        for (let x = 2; x + 3 <= r.w - 2; x += 5) {
          if (!r.free(x, y, 3, 2)) continue
          if (d.booths.length) r.put('venue_booth', x, y, 3, 2, labelVariant(d.booths[i % d.booths.length]!))
          else r.put('expo_booth', x, y, 3, 2, rand.int(0, 3))
          r.spot(x + 1, y + 2, 'staff', 0)
          i++
        }
      stands(r, rand, 10, 2, 2, r.w - 3, 13)
    },
  },
  /** the Convention Center South's keynote hall: the stage, the big screen and two more either side, rows of seats with aisles, the cameras and the sound desk at the back. */
  lm_moscone_south: {
    size: () => [34, 18],
    style: () => ({ wall: 'concrete', wallColor: '#23262e', floor: FLOOR.carpet, light: 0.8 }),
    layout: (r, rand, o) => {
      const d = venueDress(o.event)
      r.wallDoor(2, 'b:moscone_n:0', 'Under Howard St to the Convention Center North')
      sign(r, 'UNDER HOWARD ST', 3)
      sign(r, 'MOSCONE SOUTH', r.w - 6, true)
      r.floor(7, 2, 20, 4, FLOOR.stage)
      r.onWall('monitor_wall', 9)
      r.onWall('keynote_screen', 14, labelVariant(d.banner))
      r.onWall('monitor_wall', 23)
      fit(r, 'podium', 16, 4)
      r.spot(16, 3, 'stand', 0)
      rows(r, 2, r.w - 2, [7, 8, 9, 10, 11], 3, [11, 21, 22])
      // The back of the room: cameras on their riser, the sound desk between them.
      r.put('press_camera', 12, 13)
      r.put('desk', 15, 13, 2, 1)
      r.put('gaming_pc', 17, 13)
      r.put('press_camera', 21, 13)
      r.put('plant_fiddle', 1, r.h - 3)
      r.put('plant_fiddle', r.w - 2, r.h - 3)
      stands(r, rand, 5, 2, 14, r.w - 3, r.h - 2)
    },
  },
  /** The Transit Center's Grand Hall: the light column coming down from the park into the middle of the terrazzo, the food hall along the north side (Ascension Coffee, ¡Venga!, Tycoon Kitchen, Modi, Barebottle), ticket machines and the escalators up to the bus deck. */
  lm_transit_hall: {
    size: () => [36, 15],
    style: () => ({ wall: 'paint', wallColor: '#eef0f0', floor: FLOOR.terrazzo, windows: 3, view: 'city', light: 1 }),
    layout: (r, rand) => {
      const mid = Math.floor(r.w / 2)
      sign(r, 'SALESFORCE TRANSIT CENTER', 2, true)
      stall(r, 'PHILZ COFFEE', 'coffee_counter', 7, 2, 1)
      stall(r, 'VENGA EMPANADAS', 'counter', 10, 2)
      stall(r, 'TYCOON KITCHEN', 'counter', 13, 2)
      // The light column, the floor inlaid round it.
      r.floor(mid - 3, 2, 6, 6, FLOOR.marble)
      r.floor(mid - 2, 3, 4, 4, FLOOR.stone)
      fit(r, 'light_column', mid - 1, 3)
      stall(r, 'MODI', 'counter', mid + 4, 2)
      stall(r, 'BAREBOTTLE BREW CO', 'bar_counter', mid + 7, 2, 2)
      r.put('kegerator', mid + 9, 3)
      sign(r, 'BUS DECK', r.w - 6)
      fit(r, 'stairs_up', r.w - 4, 2)
      r.put('ticket_machine', r.w - 4, 6)
      r.put('ticket_machine', r.w - 3, 6)
      for (const bx of [mid - 6, mid + 4])
        if (r.free(bx, 9, 2, 1)) {
          r.put('bench', bx, 9, 2, 1)
          const g = r.newGroup()
          r.spot(bx, 9, 'seat', 3, g)
          r.spot(bx + 1, 9, 'seat', 3, g)
        }
      for (const [tx, ty] of [[4, 8], [8, 8], [4, 11], [8, 11]] as const) table(r, tx, ty)
      stands(r, rand, 8, 2, 5, r.w - 3, r.h - 3)
    },
  },
  /** The bus deck: AC Transit, DART, Main Street Transit and Greyhound in their bays, the platform edge, benches, Greyhound's counter, the stairs down to the hall and up to the park. */
  lm_bus_deck: {
    size: () => [36, 14],
    style: () => ({ wall: 'concrete', wallColor: '#5a5e66', floor: FLOOR.concrete, windows: 4, view: 'city', light: 0.85 }),
    layout: (r, rand) => {
      sign(r, 'BUS DECK', 1)
      fit(r, 'stairs_down', 3, 2)
      fit(r, 'stairs_up', r.w - 4, 2)
      // The bus lane, a bus in each bay under its sign; the platform edge with a gap at each door.
      r.floor(5, 2, r.w - 9, 3, FLOOR.rubber, true)
      const bays = ['AC TRANSIT', 'MUNI', 'GOLDEN GATE TRANSIT', 'GREYHOUND']
      bays.forEach((text, i) => {
        const x = 6 + i * 7
        sign(r, text, x + 1)
        r.put('deck_bus', x, 2, 5, 2, i, false)
      })
      for (let x = 5; x < r.w - 4; x++) if ((x - 7) % 7 !== 0) r.put('bollard', x, 5)
      for (const x of [3, 7, 22, 26]) {
        r.put('airport_seating', x, 8, 3, 1)
        r.spot(x + 1, 8, 'seat', 3)
      }
      // Greyhound's ticket counter.
      for (let k = 0; k < 3; k++) r.put('counter', 30 + k, 9, 1, 1, 2)
      r.spot(31, 10, 'staff', 3)
      stands(r, rand, 8, 2, 6, r.w - 3, r.h - 2)
    },
  },
  /** The Exploratorium on Pier 15: Seismic Joint Café by the door, exhibits down the hall (the tornado, the Bernoulli blower, the shadow box), the Tinkering Studio's benches, the Tactile Dome, telescopes in the Bay Observatory; on After Dark evenings a bar and lights. */
  lm_exploratorium: {
    size: () => [36, 15],
    style: () => ({ wall: 'concrete', wallColor: '#3a3a40', floor: FLOOR.concrete, windows: 4, view: 'bay', light: 0.95 }),
    layout: (r, rand, o) => {
      const mid = Math.floor(r.w / 2)
      // The guard by the doors first: the first staff spot.
      r.spot(mid + 2, r.h - 3, 'staff', 2)
      sign(r, 'EXPLORATORIUM', 2, true)
      stall(r, 'SEISMIC JOINT CAFE', 'coffee_counter', 7, 2, 1)
      for (const [x, y, v] of [[11, 4, 0], [15, 4, 1], [6, 8, 2], [10, 8, 1], [14, 8, 0], [21, 8, 2], [25, 8, 0]] as const) fit(r, 'exhibit', x, y, v)
      sign(r, 'TINKERING STUDIO', 19, true)
      for (const x of [19, 22]) {
        fit(r, 'study_table', x, 4)
        for (const k of [0, 1]) (r.put('stool', x + k, 5), r.spot(x + k, 5, 'seat', 3))
      }
      r.onWall('whiteboard', 24)
      sign(r, 'TACTILE DOME', 27)
      fit(r, 'exhibit', 27, 2, 3)
      sign(r, 'BAY OBSERVATORY', r.w - 6, true)
      r.floor(r.w - 7, 2, 6, r.h - 3, FLOOR.oak)
      r.put('telescope', r.w - 6, 3)
      r.put('telescope', r.w - 3, 3)
      fit(r, 'aquarium', r.w - 6, 7)
      r.put('globe', r.w - 3, 8)
      // After Dark: a bar by the doors, lights strung over the hall.
      if (o.event === 'exploratorium_after_dark') {
        sign(r, 'AFTER DARK', 11)
        r.onWall('string_lights', 13)
        for (let k = 0; k < 3; k++) r.put('bar_counter', 2 + k, r.h - 4)
        r.spot(3, r.h - 5, 'staff', 0)
      }
      stands(r, rand, 6, 2, 6, r.w - 3, r.h - 2)
    },
  },
}

/** Floors that are rooms of their own, and who is there (floor 0: a building whose ground floor is one of the set pieces' rooms). */
const FLOORS: Record<string, Record<number, { layout: string; people: [string, number][] }>> = {
  founder_club: { 1: { layout: 'lm_shack15', people: [['bartender', 1], ['founder', 6], ['investor', 3], ['engineer', 2], ['executive', 1]] } },
  n_the_landing: { 99: { layout: 'lm_landing_roof', people: [['founder', 6], ['engineer', 4], ['resident', 2]] } },
  arena: { 1: { layout: 'lm_chase_suite', people: [['bartender', 1], ['executive', 4], ['investor', 3]] } },
  // The set pieces' rooms (chains.ts): City Hall's hearing room, the exchange, Klyde Warren Park and Army offices.
  city_hall: { 1: { layout: 'lm_city_hall_hearing', people: [['official', 3], ['clerk', 1], ['customer', 6], ['executive', 1]] } },
  ltse: { 0: { layout: 'lm_exchange', people: [['banker', 2], ['executive', 4], ['investor', 3]] } },
  b642_456: { 0: { layout: 'lm_presidio_office', people: [['receptionist', 1], ['official', 2], ['employee', 3]] } },
  b1313_488: { 0: { layout: 'lm_army_office', people: [['receptionist', 1], ['official', 1], ['officer', 2], ['employee', 2]] } },
  // venues: the Transit Center's Grand Hall is its ground floor; the bus deck, then Trinity Greenway on the roof.
  transit_center: {
    1: { layout: 'lm_bus_deck', people: [['clerk', 1], ['customer', 8], ['employee', 4], ['resident', 3]] },
    2: { layout: 'lm_salesforce_park', people: [['barista', 1], ['customer', 6], ['founder', 3], ['engineer', 3], ['investor', 1]] },
  },
}

/** What happens at the landmarks on a schedule (events.ts adds these to every day's calendar): weekday 0 (Monday) .. 6. */
export const LANDMARK_EVENTS: { key: string; name: string; blurb: string; building: string; days: number[]; start: number; end: number; people: [string, number][]; kind: 'meetup' | 'demo' | 'conference' }[] = [
  { key: 'shack15', name: 'Founder Club Night', blurb: 'Members upstairs at the Founder Club, investors after six. Bring a one-liner.', building: 'founder_club', days: [0, 1, 2, 3, 4], start: 18, end: 23, people: [['investor', 4], ['founder', 6]], kind: 'meetup' },
  { key: 'warriors', name: 'Mustangs game', blurb: 'Tip-off at American Airlines Center. The suite upstairs is full of people who sign checks.', building: 'arena', days: [1, 3, 5], start: 19, end: 22, people: [['customer', 10], ['executive', 3], ['investor', 2]], kind: 'meetup' },
  { key: 'giants', name: 'Express game', blurb: 'An evening at Dell Diamond: hot dogs, home runs, deals in the stands.', building: 'ballpark', days: [0, 2, 6], start: 13, end: 16, people: [['customer', 10], ['executive', 2], ['founder', 2]], kind: 'meetup' },
  { key: 'parklunch', name: 'Lunch at Klyde Warren Park', blurb: 'Half of downtown eats lunch on the Klyde Warren Park lawn. Easy coffee chats.', building: 'zilker_club', days: [0, 1, 2, 3, 4], start: 12, end: 14, people: [['engineer', 4], ['founder', 3], ['investor', 1], ['customer', 4]], kind: 'meetup' },
  { key: 'ychours', name: 'The DEC Network Office Hours', blurb: 'Partners in the glass rooms. Twenty minutes, bring your numbers.', building: 'why_combinator', days: [1, 4], start: 14, end: 17, people: [['partner', 3], ['founder', 6]], kind: 'meetup' },
  { key: 'weddings', name: 'Weddings at City Hall', blurb: 'Fridays on the grand staircase. The press is here too; so is procurement.', building: 'city_hall', days: [4], start: 11, end: 14, people: [['customer', 6], ['official', 2]], kind: 'meetup' },
  { key: 'iafriday', name: 'Friday lunch at the Internet Archive', blurb: 'Lunch in the Great Room, then a tour of the servers and the archivists in clay. Anyone can come.', building: 'internet_archive', days: [4], start: 12, end: 14, people: [['engineer', 3], ['founder', 2], ['customer', 4]], kind: 'meetup' },
  { key: 'afterdark', name: 'Exploratorium After Dark', blurb: 'Thursday evenings at the Exploratorium, adults only: the exhibits, a bar, half the labs in town.', building: 'exploratorium', days: [3], start: 18, end: 22, people: [['bartender', 1], ['engineer', 4], ['founder', 3], ['customer', 6]], kind: 'meetup' },
  { key: 'roofdeck', name: 'Roof deck at The Landing', blurb: 'Founders, a grill and the skyline. Everyone is hiring.', building: 'n_the_landing', days: [5, 6], start: 17, end: 21, people: [['founder', 6], ['engineer', 4]], kind: 'meetup' },
]

/** A building's own room for a floor (maps.ts asks on its `lm:` line). */
export const landmarkFloor = (building: string, floor: number) => FLOORS[building]?.[floor]

Object.assign(INTERIORS, LANDMARK_INTERIORS)
