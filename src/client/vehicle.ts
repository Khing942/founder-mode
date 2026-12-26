// How any vehicle on screen is drawn. Cars, robotaxis, DPD, DART buses and Metro cars are voxel models
// (worlds/sf/art/fleet3d.ts) drawn turned to their heading in 32 steps, so one on a diagonal street lies along
// it. Lime and Bay Wheels (drawn with their rider) and the older sheet's cable cars, ferries and trains face one
// of four ways, the enclosed ones turned in between with a skew.
import type { Actor } from '../engine/actors'
import { rgb, type Pix } from '../engine/art/pix'
import { paintVox, voxFrame } from '../engine/art/vox'
import type { VehicleSprite } from '../engine/render'
import type { Dir } from '../engine/types'
import { FLEET, type FleetId, fleetSize, paintFleet } from '../worlds/sf/art/fleet'
import { fleetModel, MODELLED } from '../worlds/sf/art/fleet3d'
import { paintVehicle, type VehicleKind, vehicleSize } from '../worlds/sf/art/vehicles'

/** Headings a modelled vehicle is drawn at, and how tall its heights stand on screen. */
const TURNS = 32
const KZ = 1.25
const OUTLINE = rgb(28, 22, 38)
const SHADOW = rgb(0, 0, 0, 72)

/** Fleet ids that are driven (the rest are ridden standing or pedalling). */
const ENCLOSED = new Set(['waymo', 'zoox', 'cybercab', 'muni', 'lrv', 'police', 'model3', 'modely', 'cybertruck', 'prius', 'cable_car', 'ferry', 'bart_train'])
/** Vehicles from the older sheet (vehicles.ts) still in use: cable cars, ferries, DART Rail trains. */
const OLD_KINDS = new Set<string>(['cable_car', 'ferry', 'bart_train', 'sailboat', 'container_ship', 'caltrain'])
const oldKind = (id: string): VehicleKind => (OLD_KINDS.has(id) ? (id as VehicleKind) : 'cable_car')

/** Older ride names the server or saved state may still use. */
const LEGACY: Record<string, string> = { scooter: 'lime', bike: 'lyft', ebike: 'lyft', waymore: 'waymo', car: 'model3', tezla: 'model3', cyberbruck: 'cybertruck', bus: 'muni' }

export const fleetOf = (ride: string): string => LEGACY[ride] ?? ride
export const isFleet = (id: string): id is FleetId => id in FLEET
export const enclosed = (ride: string | null): boolean => !!ride && ENCLOSED.has(fleetOf(ride))

/** Sprite size [w, h] for a ride facing `dir`. */
export function rideSize(ride: string, dir: Dir): readonly [number, number] {
  const id = fleetOf(ride)
  if (isFleet(id)) return fleetSize(id, dir)
  return vehicleSize(oldKind(id), dir)
}

/** Ground footprint [length, width] in px: what collides. */
export function footprint(ride: string): [number, number] {
  const id = fleetOf(ride)
  if (id === 'muni' || id === 'lrv') return [136, 40]
  if (id === 'cable_car') return [92, 40]
  if (id === 'ferry') return [190, 64]
  if (id === 'bart_train') return [250, 44]
  if (id === 'lime' || id === 'lyft') return [26, 12]
  if (id === 'drone') return [24, 24]
  const [side] = isFleet(id) ? FLEET[id].sizes : [[72, 50]]
  return [side[0] - 10, 30]
}

/** The heading a facing points along (0 east, y down). */
export const headingOf = (dir: Dir): number => (dir === 2 ? 0 : dir === 0 ? Math.PI / 2 : dir === 1 ? Math.PI : -Math.PI / 2)

/** How far below its centre a vehicle's front edge on the ground sits, for depth sorting (Actor.baseOff). */
export const baseFor = (heading: number, len: number): number => Math.abs(Math.sin(heading)) * len * 0.42 + Math.abs(Math.cos(heading)) * 14

/** The facing for a heading, sticking with the current one until the heading is clearly past 45°. */
export function facingFor(heading: number, current: Dir): Dir {
  const c = Math.cos(heading)
  const s = Math.sin(heading)
  const want: Dir = Math.abs(c) >= Math.abs(s) ? (c < 0 ? 1 : 2) : s < 0 ? 3 : 0
  if (want === current) return want
  // Hysteresis: the current facing holds out to 52° off its axis.
  const off = residual(heading, current)
  return Math.abs(off) < 0.9 ? current : want
}

/** Angle between a heading and a facing's axis, in (-π, π]. */
function residual(heading: number, dir: Dir): number {
  const axis = dir === 2 ? 0 : dir === 0 ? Math.PI / 2 : dir === 1 ? Math.PI : -Math.PI / 2
  let r = heading - axis
  while (r > Math.PI) r -= Math.PI * 2
  while (r <= -Math.PI) r += Math.PI * 2
  return r
}

/** The skew that turns a sprite drawn facing `dir` to `heading` (keeping its vertical edges upright), into `out`. */
export function skewFor(heading: number, dir: Dir, out: [number, number, number, number]): [number, number, number, number] | undefined {
  const r = residual(heading, dir)
  if (Math.abs(r) < 0.03) return undefined
  if (dir === 1 || dir === 2) {
    out[0] = Math.cos(r)
    out[1] = Math.sin(r)
    out[2] = 0
  } else {
    out[0] = 1
    out[1] = 0
    out[2] = -Math.sin(r)
  }
  out[3] = 1
  return out
}

interface BaseSprite {
  key: string
  w: number
  h: number
  paint: (p: Pix) => void
  lift: number
  enclosed: boolean
}

const bases = new Map<string, BaseSprite & { anchor?: readonly [number, number] }>()
// One sprite record and matrix, reused: the renderer draws each vehicle right away.
const scratch: VehicleSprite & { skew?: [number, number, number, number]; anchor?: readonly [number, number] } = { key: '', w: 0, h: 0, paint: () => {}, lift: 0 }
const matrix: [number, number, number, number] = [1, 0, 0, 1]

/** How far past halfway to the next turn a heading must go before the drawn turn changes, in turns. */
const HOLD = 0.2

/** Each modelled vehicle's drawn turn (of TURNS), and its own animation clock (seconds) and when it last ran. */
const drawn = new WeakMap<Actor, { turn: number; t: number; at: number }>()

/**
 * The turn to draw a heading at: the nearest, except that the one drawn last holds until the heading is
 * a little past halfway to the next, so a heading wavering on the line between two can't flicker.
 */
function turnFor(last: number, heading: number): number {
  const u = (heading / (Math.PI * 2)) * TURNS
  if (last >= 0) {
    let off = u - last
    off -= Math.round(off / TURNS) * TURNS
    if (Math.abs(off) < 0.5 + HOLD) return last
  }
  return ((Math.round(u) % TURNS) + TURNS) % TURNS
}

/** A modelled vehicle's sprite at one of TURNS headings. */
function modelSprite(id: string, turn: number, frame: number, variant: number, siren: number): BaseSprite & { anchor: readonly [number, number] } {
  const ck = `vox|${id}|${turn}|${frame}|${variant}|${siren}`
  const hit = bases.get(ck)
  if (hit?.anchor) return hit as BaseSprite & { anchor: readonly [number, number] }
  const h = (turn / TURNS) * Math.PI * 2
  const f = voxFrame(fleetModel(id, frame, variant, !!siren)!, h, KZ)
  // The model is looked up again when painting (the renderer may repaint an evicted sprite): models are an LRU.
  const paint = (p: Pix) => paintVox(p, fleetModel(id, frame, variant, !!siren)!, h, f.ax, f.ay, { kz: KZ, outline: OUTLINE, shadow: SHADOW })
  const b = { key: ck, w: f.w, h: f.h, paint, lift: 0, enclosed: true, anchor: [f.ax, f.ay] as const }
  bases.set(ck, b)
  return b
}

/** The renderer's vehicle sprite for an actor riding or driving something. */
export function vehicleSprite(a: Actor, now: number): VehicleSprite | null {
  if (!a.ride) return null
  const id = fleetOf(a.ride)
  const dir = a.dir
  const fleet = isFleet(id)
  const k = fleet ? FLEET[id] : null
  const frames = k?.frames ?? 2
  const fps = k?.fps ?? 6
  const anim = a.moving || id === 'drone' || (id === 'police' && a.data?.siren !== false)
  const frame = anim ? Math.floor((now / 1000) * fps) % frames : 0
  const variant = a.rideVariant ?? 0
  const siren = id === 'police' || id === 'drone' ? (a.data?.siren === false ? 0 : 1) : 0
  if (MODELLED.has(id)) {
    let seen = drawn.get(a)
    if (!seen) drawn.set(a, (seen = { turn: -1, t: now / 1000, at: now }))
    seen.turn = turnFor(seen.turn, a.heading ?? headingOf(dir))
    // Its lights pause while it stands and carry on from there (snapping back to the first frame blinks while it creeps in a queue).
    if (anim) seen.t += Math.min(250, Math.max(0, now - seen.at)) / 1000
    seen.at = now
    // Only lights animate on a model (a siren, a lidar, sensor pods); a wheel's glint isn't worth a second sprite.
    const lit = id === 'police' || id === 'waymo' || id === 'zoox'
    const b = modelSprite(id, seen.turn, lit ? Math.floor(seen.t * fps) % frames : 0, Math.abs(variant | 0) % k!.variants.length, siren)
    scratch.key = b.key
    scratch.w = b.w
    scratch.h = b.h
    scratch.paint = b.paint
    scratch.lift = 0
    scratch.enclosed = true
    scratch.skew = undefined
    scratch.anchor = b.anchor
    return scratch
  }
  const ck = `${id}|${dir}|${frame}|${variant}|${siren}`
  let b = bases.get(ck)
  if (!b) {
    const [w, h] = rideSize(id, dir)
    b = {
      key: `fleet|${ck}`,
      w,
      h,
      paint: fleet ? (p: Pix) => paintFleet(p, id, dir, frame, variant, { siren: !!siren }) : (p: Pix) => paintVehicle(p, oldKind(id), dir, frame, variant),
      lift: k?.lift ?? 0,
      enclosed: ENCLOSED.has(id) || id === 'drone',
    }
    bases.set(ck, b)
  }
  scratch.key = b.key
  scratch.w = b.w
  scratch.h = b.h
  scratch.paint = b.paint
  scratch.lift = b.lift
  scratch.enclosed = b.enclosed
  scratch.skew = b.enclosed && a.heading !== undefined ? skewFor(a.heading, dir, matrix) : undefined
  scratch.anchor = undefined
  return scratch
}

/** A parked Lime or Bay Wheels bike as a sprite key and painter. */
export function parkedSprite(id: 'lime' | 'lyft', dir: Dir): { key: string; w: number; h: number; paint: (p: Pix) => void } {
  const [w, h] = fleetSize(id, dir)
  return { key: `parked|${id}|${dir}`, w, h, paint: (p) => paintFleet(p, id, dir, 0, 0, { parked: true }) }
}
