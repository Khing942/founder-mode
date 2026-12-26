// Every map in the Dallas world by id, built on demand:
//   sf                       the city
//   b:<building>:<floor>     a floor of a building (0 is the street floor); a business inside a
//                            building is a building of its own (b:<building>~<n>:0)
//   u:<building>:<floor>:<n> an apartment or hacker-house room
//   s:<building>:<floor>:<n> an office suite
//   station:<id>             a DART Rail, DART or DART Red Line station
//   sfo                      the airport, where everyone arrives
// Units a player rents are furnished from the server's copy of the world (MapContext).

import { unitSizeName } from '../../shared/text'
import { hex, type Pix } from '../../engine/art/pix'
import { hashStr, rng } from '../../engine/math'
import { CELL_TILES, type Drawable, type DrawableSource } from '../../engine/render'
import { FLOOR, Room, type RoomStyle } from '../../engine/room'
import { Cell, type GameMap, type ObjectKind, type Placed, TILE } from '../../engine/types'
import { type BuildingLook, buildingSize, facadeHeight, paintBuilding, paintBuildingGlow } from './art/buildings'
import { footSprite, lookFor as footLook } from './art/footprints'
import { landmark } from './art/landmarks'
import { buildCity, type Building, type City, lookOf, shortStreet, topAligned } from './city'
import { eventAt } from './events'
import { landmarkFloor } from './landmark-interiors' // lm:
import { venueEvent } from './venues' // venues:
import { buildInterior, UNIT_SIZES, UNIT_STYLE } from './interiors'
import { objectKind } from './objects'
import { aerialBackdrop, windowView } from './overview'
import { buildingById, regionFor } from './regions'
import { type UnitInfo, unitDirectory, unitsOf } from './units'

/** What the server knows about a unit a player rents. */
export interface UnitState {
  id: string
  tenant?: { id: string; name: string; company?: string; companyId?: string }
  furniture: Placed[]
  /** Monthly rent while leased. */
  rent?: number
}

export interface MapContext {
  unit(id: string): UnitState | undefined
  /** Today's game day, so cafe guests change day to day. */
  day: number
}

const cache = new Map<string, GameMap>()

export function city(): City {
  return buildCity()
}

export function getMap(id: string, ctx: MapContext): GameMap | null {
  const unitMap = id.startsWith('u:') || id.startsWith('s:')
  const key = unitMap ? `${id}|${JSON.stringify(ctx.unit(id) ?? null)}` : id.startsWith('b:') ? `${id}|${ctx.day}` : id
  const hit = cache.get(key)
  if (hit) return hit
  const m = build(id, ctx)
  if (m) {
    if (cache.size > 80) cache.delete(cache.keys().next().value!)
    cache.set(key, m)
  }
  return m
}

function build(id: string, ctx: MapContext): GameMap | null {
  const region = regionFor(id)
  if (region) return outdoor(region)
  if (id === 'sfo') return sfo()
  const parts = id.split(':')
  if (parts[0] === 'b') {
    const b = buildingById(parts[1]!)
    return b ? buildingFloor(b, Number(parts[2] ?? 0), ctx) : null
  }
  if (parts[0] === 'u' || parts[0] === 's') {
    const u = unitDirectory().get(id)
    return u ? unit(u, ctx.unit(id)) : null
  }
  if (parts[0] === 'station') return station(parts[1]!)
  return null
}

const outdoors = new Map<string, GameMap>()

function outdoor(c: City): GameMap {
  const hit = outdoors.get(c.id)
  if (hit) return hit
  const m: GameMap = {
    id: c.id,
    name: c.name,
    w: c.w,
    h: c.h,
    outdoor: true,
    ground: c.ground,
    cells: c.cells,
    objects: c.props,
    doors: c.doors,
    spawn: c.spawn,
    labels: c.labels,
  }
  outdoors.set(c.id, m)
  return m
}

/** Where you come out of a building onto the street: the sidewalk in front of its door. */
export function streetExit(b: Building): { x: number; y: number } {
  if (!b.door) return { x: b.x + Math.floor(b.w / 2), y: b.y + b.d }
  const f = b.face ?? 'S'
  const out = { x: b.door.x + (f === 'E' ? 1 : f === 'W' ? -1 : 0), y: b.door.y + (f === 'S' ? 1 : f === 'N' ? -1 : 0) }
  // A real building on an angled street can face its door straight onto the road: the sidewalk beside it, then.
  const region = regionFor(b.map)
  if (!region) return out
  const free = (x: number, y: number) => {
    const k = y * region.w + x
    return x >= 0 && y >= 0 && x < region.w && y < region.h && region.cells[k] === Cell.Open && !region.owner[k] && region.ground.tileMat(x, y) !== 'road'
  }
  if (free(out.x, out.y)) return out
  let best: { x: number; y: number } | null = null
  let bestD = Infinity
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      const x = b.door.x + dx
      const y = b.door.y + dy
      const d = Math.hypot(x - out.x, y - out.y) + Math.hypot(dx, dy) * 0.5
      if (d < bestD && free(x, y)) ((best = { x, y }), (bestD = d))
    }
  return best ?? out
}

/** The views out of a building's windows and the city behind its rooms, by building and floor. */
function cityViews(b: Building, floor: number, roomW: number, style: RoomStyle): { backdrop: GameMap['backdrop'] } {
  const region = regionFor(b.map)
  if (!region || region.id !== 'sf') return { backdrop: undefined }
  const cx = b.x + b.w / 2
  const cy = b.y + b.d / 2
  if (style.windows) {
    // Painted the first time a window is drawn, not when the map is built.
    let view: RoomStyle['viewPix']
    Object.defineProperty(style, 'viewPix', { get: () => (view ??= windowView(region, cx, b.y, roomW * TILE, 2 * TILE, floor)), enumerable: false })
  }
  const w = 240
  const h = 160
  return { backdrop: { key: `${b.id}`, w: w * 2, h: h * 2, paint: (p: Pix) => p.data.set(aerialBackdrop(region, cx, cy, w, h).data) } }
}

function buildingFloor(b: Building, floor: number, ctx: MapContext): GameMap | null {
  const mapId = `b:${b.id}:${floor}`
  const units = unitsOf(b)
  const floors = Math.max(1, b.floors)
  let layout = b.interior ?? 'office_lobby'
  let unitDoors: { to: string; label: string }[] | undefined
  const special = landmarkFloor(b.id, floor) // lm: SHACK15, the roof deck, the suite, the set pieces' rooms
  if (special) layout = special.layout // lm:
  else if (floor > 0) {
    const here = units.filter((u) => u.floor === floor)
    if (b.id === 'hall_of_justice') layout = 'jail'
    else if (b.tags.includes('lease_home')) layout = 'apartment_hall'
    else if (here.length) layout = 'suite_hall'
    else layout = b.kind === 'hotel' ? 'apartment_hall' : 'office_floor'
    unitDoors = here.map((u) => ({ to: u.id, label: `${u.label}${u.npc ? ` · ${u.occupant}` : tenantLabel(ctx.unit(u.id))}` }))
  }
  const staffSalt = layout === 'office_floor' || layout === 'apartment_hall' ? 'staff' : String(ctx.day)
  const event = b.map === 'sf' ? venueEvent(b.id, (id) => eventAt(city(), ctx.day, id)?.name) : undefined // venues: what the Convention Center (and the Exploratorium) is dressed for today; festivals.ts can pass its own key here
  const r = buildInterior(layout, mapId, { floors, unitDoors, company: b.company?.name, event })
  const out = streetExit(b)
  if (floor === 0) {
    r.exit(Math.floor(r.w / 2), b.map, exitLabel(b), { tx: out.x, ty: out.y })
    for (const d of r.doors) if (d.kind === 'exit') ((d.tx = out.x), (d.ty = out.y))
  } else {
    // Upper floors: you arrive by the elevator.
    r.spawn = { x: 2, y: 3 }
    if (layout === 'office_floor' || layout === 'jail') r.spawn = { x: 3, y: r.h - 3 }
  }
  // The hacker house's rooms are doors in its back wall.
  if (floor === 0 && b.tags.includes('lease_room')) {
    units.filter((u) => u.kind === 'room').forEach((u, i) => r.wallDoor(r.w - 4 - i * 2, u.id, `${u.label}${u.npc ? ' · taken' : tenantLabel(ctx.unit(u.id))}`))
  }
  // lm: a door straight out to another landmark's spot on the street (Trinity Greenway's gondola down to Mission St).
  for (const d of r.doors) {
    const via = typeof d.data?.street === 'string' ? buildingById(d.data.street) : undefined
    if (via) ({ x: d.tx, y: d.ty } = streetExit(via))
  }
  const ev = floor === 0 && b.map === 'sf' ? eventAt(city(), ctx.day, b.id) : undefined
  if (ev)
    for (let i = 0; i < 40; i++) {
      const sx = 2 + ((i * 5) % Math.max(3, r.w - 4))
      const sy = 3 + ((i * 3) % Math.max(2, r.h - 5))
      if (r.free(sx, sy)) r.spot(sx, sy, 'stand', (i % 4) as 0)
    }
  r.people(mapId, special ? special.people : floor === 0 ? (ev ? [...b.people, ...ev.people] : b.people) : layout === 'office_floor' ? [['employee', 8], ['manager', 1], ['executive', 1]] : layout === 'jail' ? [['guard', 1]] : [['resident', 1]], staffSalt)
  const parent = b.parent ? buildingById(b.parent) : undefined
  const area = floor > 0 ? `${b.name}, floor ${floor + 1}` : parent ? `${b.name}, ${parent.name || parent.address || b.district}` : b.name
  const views = cityViews(b, floor, r.w, r.style)
  return r.build(mapId, b.name, { area, world: { map: b.map, x: b.door?.x ?? b.x, y: b.door?.y ?? b.y }, backdrop: views.backdrop, data: { building: b.id, floor, floors, kind: b.kind, company: b.company?.name, event: ev?.name, exit: out } })
}

const tenantLabel = (s: UnitState | undefined) => (s?.tenant ? ` · ${s.tenant.company ?? s.tenant.name}` : ' · for rent')

/** The street a building's door opens onto ("Irving St"), from its address or the road outside. */
export function streetOf(b: Building): string {
  const fromAddress = b.address?.replace(/^\d+[A-Z]?\s+/, '')
  if (fromAddress && fromAddress !== b.address) return fromAddress
  const region = regionFor(b.map)
  const out = streetExit(b)
  if (!region) return ''
  for (let r = 0; r <= 3; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const name = region.ground.roadOfTile(out.x + dx, out.y + dy)?.name
        if (name) return shortStreet(name)
      }
  return ''
}

const exitLabel = (b: Building) => {
  const street = streetOf(b)
  return street ? `Exit to ${street}` : 'Exit to the street'
}

function unit(u: UnitInfo, state: UnitState | undefined): GameMap {
  const [w, h] = UNIT_SIZES[u.size]
  const office = u.kind === 'office'
  const style = UNIT_STYLE(u.id, office)
  const r = new Room(w, h, style)
  const back = `b:${u.building}:${u.kind === 'room' ? 0 : u.floor}`
  r.exit(Math.floor(w / 2), back, u.kind === 'room' ? 'Back to the house' : u.floor > 0 ? 'Hallway · elevator down' : 'Hallway')
  builtIns(r, u)
  if (state?.furniture.length) {
    for (const f of state.furniture) {
      const k = objectKind(f.kind)
      if (!k) continue
      if (k.tags?.includes('wall')) r.onWall(f.kind, f.x, f.variant ?? 0)
      else r.put(f.kind, f.x, f.y, k.foot[0], k.foot[1], f.variant ?? 0, k.solid !== false)
    }
  } else if (u.npc && office) {
    // Another company's office: desks, a meeting table, people to sell to.
    r.onWall('whiteboard', 2)
    r.onWall(rng(u.id).pick(['monitor_wall', 'neon_sign', 'framed_art']), w - 4)
    for (let x = 2; x + 1 < w - 1; x += 4)
      for (let y = 4; y + 1 < h - 2; y += 4) {
        if (!r.free(x, y, 2, 2)) continue
        r.put('desk_pod', x, y, 2, 2)
        r.spot(x, y - 1, 'seat', 0)
        r.spot(x + 1, y + 2, 'seat', 3)
      }
    if (r.free(w - 3, h - 3)) r.put('plant_fiddle', w - 3, h - 3)
    r.spot(w - 3, 3, 'stand', 1)
    r.spot(3, h - 3, 'stand', 0)
    r.people(u.id, [['manager', 1], ['employee', 4], ['executive', 1]], 'staff')
  } else if (u.npc && u.kind === 'room') livedInRoom(r, u)
  else if (u.npc) livedInHome(r, u)
  else if (!state?.tenant) {
    // Empty, ready to rent: bare floors and the landlord's note.
    r.onWall('rent_note', Math.max(1, Math.floor(w / 2) - 2))
  }
  const b = buildingById(u.building)
  const title = u.npc && office ? `${u.occupant}, ${u.label}` : `${u.label}, ${b?.name || b?.address || ''}`
  const views = b ? cityViews(b, u.floor, w, style) : { backdrop: undefined }
  return r.build(u.id, title, {
    area: title,
    world: b ? { map: b.map, x: b.door?.x ?? b.x, y: b.door?.y ?? b.y } : undefined,
    backdrop: views.backdrop,
    data: { unit: u.id, office, rent: u.rent, capacity: u.capacity, tenant: state?.tenant, occupant: u.npc ? u.occupant : undefined, building: u.building, exit: b ? streetExit(b) : undefined },
  })
}

/** What every apartment comes with: a kitchenette on the back wall and, from a one-bedroom up, a bathroom. */
function builtIns(r: Room, u: UnitInfo): void {
  if (u.kind !== 'home') return
  r.put('counter', 1, 2, 1, 1, 0)
  r.put('stove', 2, 2)
  r.put('fridge', 3, 2)
  if (u.size === 'studio') return
  r.wallV(r.w - 4, 2, 4, [4])
  r.put('toilet', r.w - 2, 2)
  r.put('sink_bath', r.w - 3, 2)
  r.put('shower', r.w - 2, 4)
}

/** Someone's apartment: a bed, a sofa and a rug, a table, a desk, plants and pictures, and them at home. */
function livedInHome(r: Room, u: UnitInfo): void {
  const rand = rng(`${u.id}|home`)
  const { w, h } = r
  const door = Math.floor(w / 2)
  const put = (kind: string, x: number, y: number, fw = 1, fh = 1, variant = 0, solid = true) => {
    // Never in front of the door.
    if (x <= door && door < x + fw && y + fh >= h - 3) return false
    if (solid && !r.free(x, y, fw, fh)) return false
    r.put(kind, x, y, fw, fh, variant, solid)
    return true
  }
  // Bed and nightstand: top right in a studio, left of the bathroom otherwise.
  const bedX = u.size === 'studio' ? w - 3 : w - 6
  put(u.size === 'penthouse' ? 'bed_luxury' : u.size === 'studio' ? rand.pick(['bed_double', 'futon']) : 'bed_double', bedX, 2, 2, 2, rand.int(0, 3))
  put('nightstand', bedX - 1, 2)
  // Dining: a table for two under the kitchen.
  if (put('dining_table', 1, 4, 2, 1)) {
    put('dining_chair', 3, 4, 1, 1, 1)
    r.spot(3, 4, 'seat', 1, 801)
  }
  // Living: a rug, a sofa facing the TV.
  const ly = h - 3
  put('rug', 1, ly - 1, 3, 2, rand.int(0, 3), false)
  if (put(u.size === 'studio' ? 'armchair' : rand.pick(['couch', 'sectional']), 1, ly, u.size === 'studio' ? 1 : 3, 1, rand.int(0, 2))) r.spot(1, ly, 'seat', 0, 802)
  if (u.size !== 'studio') put('tv_stand', 1, h - 2, 2, 1)
  // A desk by the window, and whatever they're into.
  const dx = w - 3
  if (put('desk', dx, ly, 2, 1, rand.int(0, 2))) {
    put('office_chair', dx, ly - 1, 1, 1, 0, false)
    r.spot(dx, ly - 1, 'seat', 3)
  }
  put(rand.pick(['plant_monstera', 'plant_fiddle', 'plant_snake']), w - 2, h - 2)
  put(rand.pick(['bookshelf', 'dresser', 'wardrobe']), bedX, h - 2, 2, 1)
  if (u.size === 'two_bed' || u.size === 'penthouse') {
    put(rand.pick(['bed_single', 'bunk_bed']), w - 8, 2, 1, 2)
    put(rand.pick(['piano', 'aquarium', 'ping_pong_table']), 5, 5, 2, 1)
  }
  if (rand.chance(0.5)) put(rand.pick(['cat_tree', 'dog_bed', 'record_player', 'guitar_stand', 'floor_lamp']), 4, ly)
  r.onWall(rand.pick(['framed_art', 'poster', 'clock', 'mirror']), Math.min(w - 5, 4), rand.int(0, 5))
  r.spot(door, ly - 1, 'stand', 3)
  r.people(u.id, [['resident', rand.int(1, 2)]], 'home')
}

/** A taken room in a hacker house: a bunk, a desk with a laptop going, a beanbag, its founder. */
function livedInRoom(r: Room, u: UnitInfo): void {
  const rand = rng(`${u.id}|room`)
  r.put('bunk_bed', 1, 2, 1, 2)
  r.put('desk', r.w - 3, 2, 2, 1, rand.int(0, 2))
  r.put('gaming_chair', r.w - 3, 3, 1, 1, 0, false)
  r.spot(r.w - 3, 3, 'seat', 0)
  r.put('beanbag', 2, r.h - 3, 1, 1, rand.int(0, 3))
  r.put(rand.pick(['plant_snake', 'mini_fridge', 'floor_lamp']), r.w - 2, r.h - 2)
  r.onWall(rand.pick(['poster', 'whiteboard', 'neon_sign']), 3, rand.int(0, 5))
  r.people(u.id, [[rand.pick(['founder', 'engineer']), 1]], 'room')
}

const LINE_STYLE: Record<string, { wall: string; name: string }> = {
  bart: { wall: '#c8b88a', name: 'DART Rail' },
  muni: { wall: '#c9463d', name: 'DART' },
  caltrain: { wall: '#b8c4cc', name: 'DART Red Line' },
}

function station(id: string): GameMap | null {
  if (id === 'sfo') return sfo()
  for (const c of [buildCity(), regionFor('peninsula')!]) {
    const s = c.stations.find((st) => st.id === id)
    if (!s) continue
    const look = LINE_STYLE[s.line] ?? LINE_STYLE.bart!
    const r = new Room(18, 10, { wall: 'tile', wallColor: look.wall, floor: FLOOR.terrazzo, light: 0.9 })
    r.floor(1, 2, 16, 2, FLOOR.track)
    r.floor(1, 4, 16, 1, FLOOR.tactile)
    // DART Rail and DART platforms get real trains (client/transit.ts); DART Red Line's still has one standing.
    const served = s.lines ?? [s.line]
    if (!served.includes('bart') && !served.includes('muni')) {
      r.put('train_doors', 3, 2, 4, 2, 0, true, { line: s.line })
      r.put('train_doors', 10, 2, 4, 2, 0, true, { line: s.line })
    }
    r.put('ticket_machine', 2, 7, 1, 1, 0, true, { line: s.line })
    r.put('ticket_machine', 3, 7, 1, 1, 0, true, { line: s.line })
    r.put('airport_seating', 8, 6, 3, 1)
    r.onWall('departure_board', 7, 0, { line: s.line })
    r.exit(14, c.id, 'Up to the street', { tx: s.exit.x, ty: s.exit.y })
    for (const d of r.doors) if (d.kind === 'exit') ((d.tx = s.exit.x), (d.ty = s.exit.y))
    r.spot(15, 6, 'staff', 1)
    r.spot(6, 6, 'stand', 0)
    r.spot(12, 5, 'stand', 3)
    r.people(`station:${id}`, [['officer', 1], ['customer', 3], ['engineer', 1]], 'x')
    const lines = (s.lines ?? [s.line]).map((l) => LINE_STYLE[l]?.name ?? l).join(' · ')
    return r.build(`station:${id}`, `${s.name} ${look.name}`, { area: `${s.name} station · ${lines}`, world: { map: c.id, x: s.x, y: s.y }, data: { station: id, line: s.line, lines: s.lines ?? [s.line], exit: s.exit } })
  }
  return null
}

function sfo(): GameMap {
  const r = new Room(30, 16, { wall: 'glass', wallColor: '#dfe8ee', floor: FLOOR.terrazzo, windows: 3, view: 'sky' })
  r.onWall('departure_board', 4, 0, { line: 'sfo' })
  r.onWall('departure_board', 14, 0, { line: 'sfo' })
  r.put('luggage_carousel', 3, 5, 4, 2)
  r.put('luggage_carousel', 9, 5, 4, 2)
  for (let x = 16; x < 28; x += 4) r.put('airport_seating', x, 5, 3, 1)
  for (let x = 16; x < 28; x += 4) r.put('airport_seating', x, 9, 3, 1)
  r.put('coffee_counter', 3, 10, 1, 1, 2)
  r.put('coffee_counter', 4, 10, 1, 1, 1)
  r.put('coffee_counter', 5, 10, 1, 1, 3)
  r.spot(4, 9, 'staff', 0)
  r.put('reception_desk', 10, 10, 3, 1)
  r.spot(11, 9, 'staff', 0)
  r.put('plant_fiddle', 14, 3)
  r.put('plant_fiddle', 1, 3)
  // The way into the city: a big DART Rail sign over the gates and a turnstile either side of the door.
  r.onWall('bart_sign', 21, 0)
  r.put('turnstile', 25, 2)
  r.put('turnstile', 27, 2)
  r.wallDoor(26, 'station:sfo_bart', 'DART Rail to the city')
  for (const d of r.doors) if (d.to === 'station:sfo_bart') d.kind = 'station'
  r.exit(20, '', 'Rideshare pickup', { rideshare: true })
  for (let i = 0; i < 9; i++) r.spot(2 + ((i * 7) % 24), 7 + (i % 3) * 2, 'stand', (i % 4) as 0)
  r.people('sfo', [['officer', 1], ['barista', 1], ['clerk', 1], ['customer', 6], ['founder', 2], ['investor', 1]], 'x')
  r.spawn = { x: 6, y: 9 }
  return r.build('sfo', 'Dallas Love Field', { area: 'DAL', data: { airport: true } })
}

/** Units for sale in a building, with what the server says about each. */
export function listings(b: Building, ctx: MapContext): (UnitInfo & { tenant?: UnitState['tenant'] })[] {
  return unitsOf(b).map((u) => ({ ...u, tenant: ctx.unit(u.id)?.tenant }))
}

// ---------------------------------------------------------------- the door: where do you want to go?

export interface EntryOption {
  /** Map id to go to. */
  to: string
  label: string
  /** "Studio · $2,450/mo", "Coffee shop". */
  detail: string
  /** Someone lives or works there already. */
  taken: boolean
  /** Yours (your home or your company's office). */
  mine?: boolean
  kind: 'lobby' | 'business' | 'home' | 'office' | 'room' | 'floor'
}

/**
 * Everywhere a building's door can take you: the lobby, every business inside, and every home,
 * room and office suite (taken or free). Empty when there is only one place to go.
 */
export function entryOptions(b: Building, ctx: MapContext, me?: { id: string; companyId?: string | null }): EntryOption[] {
  const out: EntryOption[] = []
  const units = unitsOf(b)
  const tenants = (b.tenants ?? []).map((id) => buildingById(id)).filter((t): t is Building => !!t)
  if (!units.length && !tenants.length && b.floors <= 1) return out
  out.push({ to: `b:${b.id}:0`, label: b.interior && b.kind !== 'apartments' && b.kind !== 'office' ? b.name || 'Lobby' : 'Lobby', detail: placeLabel(b.kind), taken: false, kind: 'lobby' })
  for (const t of tenants) out.push({ to: `b:${t.id}:0`, label: t.name, detail: placeLabel(t.kind), taken: false, kind: 'business' })
  for (const u of units) {
    const st = ctx.unit(u.id)
    const mine = !!st?.tenant && (st.tenant.id === me?.id || (!!me?.companyId && st.tenant.companyId === me.companyId))
    const who = u.npc ? u.occupant : st?.tenant ? (st.tenant.company ?? st.tenant.name) : undefined
    // The same name Zillow and the lease use.
    const size = unitSizeName(u)
    out.push({ to: u.id, label: u.label, detail: `${size} · $${u.rent.toLocaleString('en-US')}/mo${who ? ` · ${who}` : ''}`, taken: !!who && !mine, mine, kind: u.kind === 'office' ? 'office' : u.kind === 'room' ? 'room' : 'home' })
  }
  const offices = b.kind === 'office' || b.kind === 'startup_loft' || b.kind === 'government' || b.kind === 'law_firm' || b.kind === 'hospital' || b.kind === 'university' || b.kind === 'hotel'
  if (!units.length && offices && b.floors > 1 && b.interior) for (let f = 1; f < Math.min(b.floors, 12); f++) out.push({ to: `b:${b.id}:${f}`, label: `Floor ${f + 1}`, detail: b.company ? b.company.name : 'Offices', taken: false, kind: 'floor' })
  return out.length > 1 ? out : []
}

function placeLabel(kind: string): string {
  return kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

// ---------------------------------------------------------------- drawables

export function objectDrawable(o: Placed, k: ObjectKind): Drawable {
  const wall = !!o.data?.wall || !!k.tags?.includes('wall')
  const ox = k.offset ? k.offset[0] : (k.foot[0] * TILE - k.size[0]) / 2
  let oy = k.offset ? k.offset[1] : k.foot[1] * TILE - k.size[1]
  let base = (o.y + k.foot[1]) * TILE
  if (wall) {
    // Hung on the two-tile wall band: tall things stand on the floor line, small ones hang mid-wall.
    const top = k.size[1] >= 56 ? 2 * TILE - k.size[1] : Math.round((2 * TILE - k.size[1]) / 2) + 2
    oy = top - o.y * TILE
    base = 2 * TILE - 1
  }
  const x = o.x * TILE + ox
  const y = o.y * TILE + oy
  const v = o.variant ?? 0
  return {
    key: `o|${k.id}|${v}`,
    x,
    y,
    w: k.size[0],
    h: k.size[1],
    base: k.layer === 'floor' ? -1 : base,
    floor: k.layer === 'floor',
    frames: k.frames ?? 1,
    fps: k.fps ?? 4,
    paint: (p, f) => k.paint(p, f, v),
    glow: k.glow ? (p, f) => k.glow!(p, f, v) : undefined,
    light: k.light ? { x: x + (k.light.at ? k.light.at[0] : k.size[0] / 2), y: y + (k.light.at ? k.light.at[1] : k.size[1] / 3), radius: k.light.radius, color: cssColor(k.light.color) } : undefined,
  }
}

const cssColor = (c: number) => `rgba(${c & 255}, ${(c >>> 8) & 255}, ${(c >>> 16) & 255}, 1)`

const missing: ObjectKind = {
  id: 'missing',
  name: '?',
  foot: [1, 1],
  size: [24, 24],
  paint: (p) => p.rect(2, 2, 20, 20, 0xffff00ff),
}

/** How a building is drawn: its sprite (or landmark), where, and what it sorts by. */
export function buildingDrawable(b: Building, c?: City): Drawable | null {
  const baseY = (b.y + b.d) * TILE
  if (b.poly) return footDrawables(b, false, c)[0]!
  if (b.landmark) {
    const lm = landmark(b.landmark)
    if (!lm) return null
    return {
      key: `lm|${lm.id}`,
      x: b.x * TILE + (b.w * TILE - lm.size[0]) / 2,
      y: baseY - lm.size[1],
      w: lm.size[0],
      h: lm.size[1],
      base: b.solid ? baseY : baseY - TILE,
      frames: lm.frames ?? 1,
      fps: 3,
      paint: (p, f) => lm.paint(p, f),
      glow: lm.glow ? (p, f) => lm.glow!(p, f) : undefined,
      always: true,
    }
  }
  const look = lookOf(b, c)
  if (!look) return null
  const [w, h] = buildingSize(look)
  // North-facing lots hang their sprite from the lot's top edge, so the roof never covers the street.
  const top = topAligned(b) ? b.y * TILE : baseY - h
  return {
    key: `b|${b.id}`,
    x: b.x * TILE,
    y: top,
    w,
    h,
    base: top + h,
    frames: 1,
    fps: 1,
    paint: (p) => paintBuilding(p, look),
    glow: (p) => paintBuildingGlow(p, look),
    placeholder: '#a39c90',
    always: b.floors >= 20,
  }
}

/**
 * A real footprint's drawables: one sprite, drawn in vertical slices that each sort by where that
 * slice meets the ground, so people walk in front of a wall at any angle and behind the rest.
 */
function footDrawables(b: Building, sliced = true, c?: City): Drawable[] {
  const s = footSprite(b, c)
  const l = footLook(b, c)
  const common = {
    key: `f|${b.id}`,
    x: s.x,
    y: s.y,
    w: s.w,
    h: s.h,
    frames: 1,
    fps: 1,
    paint: s.paint,
    glow: s.glow,
    placeholder: `#${[l.roof & 255, (l.roof >>> 8) & 255, (l.roof >>> 16) & 255].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
    always: b.floors >= 20 || l.far,
  }
  if (!sliced) return [{ ...common, base: spriteBase(b) }]
  return s.strips.map(([x0, x1, base]) => ({ ...common, base, cut: [x0, x1] as const }))
}

/** Where a building's sprite meets the ground (its sort key; a footprint's lowest slice). */
function spriteBase(b: Building): number {
  const baseY = (b.y + b.d) * TILE
  if (b.poly) return footSprite(b).strips.reduce((m, t) => Math.max(m, t[2]), 0)
  if (b.landmark) return b.solid ? baseY : baseY - TILE
  if (!topAligned(b)) return baseY
  const fh = facadeHeight({ floors: b.floors } as BuildingLook)
  const d = Math.max(2, b.d - Math.round((fh - 16) / 32))
  return b.y * TILE + d * TILE - TILE / 2 + fh
}

/** Where a building's drawables meet the ground: its sprite (a footprint's slices), and its doorway, drawn just after it. */
function basesOf(b: Building): number[] {
  const base = spriteBase(b)
  if (b.poly) {
    // Every cell row its slices may fall in (inCell keeps each slice to its own row).
    const s = footSprite(b)
    const lo = s.strips.reduce((m, t) => Math.min(m, t[2]), Infinity)
    const out: number[] = []
    const CELL = CELL_TILES * TILE
    for (let y = Math.floor(lo / CELL) * CELL; y <= base; y += CELL) out.push(Math.max(lo, y))
    if (b.door && !s.doorShown) out.push(base + 0.5)
    return out
  }
  return b.door && b.face && b.face !== 'S' ? [base, base + 0.5] : [base]
}

/** A small doorway with an awning on the street side of a building that doesn't face south. */
function entranceDrawable(b: Building): Drawable | null {
  if (!b.door || !b.face || b.kind === 'annex') return null
  if (b.poly ? footSprite(b).doorShown : b.face === 'S') return null
  if (b.face === 'S') return null
  const f = b.face
  const x = b.door.x * TILE + (f === 'E' ? TILE - 14 : f === 'W' ? 0 : 6)
  const y = f === 'N' ? b.door.y * TILE : b.door.y * TILE + 6
  const w = f === 'N' ? 20 : 14
  const h = f === 'N' ? 14 : 24
  const awning = rng(hashStr(b.id)).pick(['#8a2b2b', '#2f5d50', '#1f3b5a', '#c49a3a', '#3a3a44'])
  return {
    key: `door|${f}|${awning}|${b.kind === 'house' ? 1 : 0}`,
    x,
    y,
    w,
    h,
    // Right after its own building, so the building never paints over its door.
    base: spriteBase(b) + 0.5,
    frames: 1,
    fps: 1,
    paint: (p) => paintEntrance(p, f, awning, b.kind === 'house'),
  }
}

function paintEntrance(p: Pix, f: 'N' | 'E' | 'W', awning: string, home: boolean): void {
  const dark = hex('#2a2430')
  const door = hex(home ? '#7a4a30' : '#3a4450')
  const aw = hex(awning)
  const step = hex('#b8b0a0')
  if (f === 'N') {
    p.rect(0, 0, 20, 4, aw)
    p.rect(0, 4, 20, 1, dark)
    p.rect(4, 5, 12, 7, dark)
    p.rect(5, 5, 10, 7, door)
    p.rect(2, 12, 16, 2, step)
  } else {
    const sx = f === 'E' ? 10 : 0
    p.rect(sx, 0, 4, 24, aw)
    p.rect(f === 'E' ? 2 : 4, 4, 8, 18, dark)
    p.rect(f === 'E' ? 3 : 5, 5, 6, 16, door)
    p.rect(f === 'E' ? 0 : 4, 21, 10, 3, step)
  }
}

const sources = new WeakMap<Placed[], DrawableSource>()

/** Everything the renderer draws on a city map besides the ground and the people, found by cell. */
function citySource(c: City, objects: Placed[]): DrawableSource {
  const hit = sources.get(objects)
  if (hit) return hit
  const CELL = CELL_TILES * TILE
  const cols = Math.ceil((c.w * TILE) / CELL) + 1
  const rows = Math.ceil((c.h * TILE) / CELL) + 64
  // Buildings (index b) and props (index -1 - i) per cell, by their base row and sprite span.
  const lists = new Map<number, number[]>()
  const add = (x0: number, x1: number, base: number, v: number) => {
    const cy = Math.max(0, Math.min(rows - 1, Math.floor(base / CELL)))
    for (let cx = Math.max(0, Math.floor(x0 / CELL)); cx <= Math.min(cols - 1, Math.floor(x1 / CELL)); cx++) {
      const k = cy * cols + cx
      const l = lists.get(k)
      if (l) l.push(v)
      else lists.set(k, [v])
    }
  }
  const always: Drawable[] = []
  const byBuilding = new Map<number, Drawable[]>()
  c.buildings.forEach((b, i) => {
    if (b.poly) {
      const s = footSprite(b, c)
      for (const base of basesOf(b)) add(s.x, s.x + s.w, base, i)
      if (b.floors >= 20 || footLook(b, c).far) {
        const ds = footDrawables(b, true, c)
        always.push(...ds)
        const e = entranceDrawable(b)
        byBuilding.set(i, e ? [...ds, e] : ds)
      }
      return
    }
    for (const base of basesOf(b)) add(b.x * TILE - 64, (b.x + b.w) * TILE + 64, base, i)
    if (b.landmark || b.floors >= 20) {
      const d = buildingDrawable(b, c)
      if (!d) return
      always.push(d)
      const e = entranceDrawable(b)
      byBuilding.set(i, e ? [d, e] : [d])
    }
  })
  objects.forEach((o, i) => add(o.x * TILE - 32, (o.x + 4) * TILE, (o.y + 1) * TILE, -1 - i))
  const made = new Map<number, Drawable[]>()
  const none: Drawable[] = []
  const noIdx: number[] = []
  const src: DrawableSource = {
    always: () => always,
    inCell(cx, cy) {
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) return none
      const k = cy * cols + cx
      const hit = made.get(k)
      if (hit) return hit
      const out: Drawable[] = []
      for (const v of lists.get(k) ?? noIdx) {
        if (v >= 0) {
          let ds = byBuilding.get(v)
          if (!ds) {
            const b = c.buildings[v]!
            ds = b.poly ? footDrawables(b, true, c) : []
            const d = b.poly ? null : buildingDrawable(b, c)
            if (d) ds.push(d)
            const e = entranceDrawable(b)
            if (e) ds.push(e)
            byBuilding.set(v, ds)
          }
          // Each drawable belongs to the cell its own base and span fall in.
          for (const d of ds) if (Math.floor(Math.max(0, d.base) / CELL) === cy) out.push(d)
        } else {
          const o = objects[-1 - v]!
          const kd = objectKind(o.kind) ?? { ...missing, id: o.kind }
          out.push(objectDrawable(o, kd))
        }
      }
      made.set(k, out)
      if (made.size > 1500) {
        made.delete(made.keys().next().value!)
      }
      return out
    },
  }
  sources.set(objects, src)
  return src
}

/** Everything the renderer draws for a map besides the ground and the people. */
export function drawablesFor(map: GameMap): Drawable[] | DrawableSource {
  const region = regionFor(map.id)
  if (region && map.outdoor) return citySource(region, map.objects)
  const out: Drawable[] = []
  for (const o of map.objects) out.push(objectDrawable(o, objectKind(o.kind) ?? { ...missing, id: o.kind }))
  return out
}

/** The NPC salt for outdoor crowds: they change every game day and differ per company. */
export const crowdSeed = (company: string, day: number) => hashStr(`${company}|${day}`)
