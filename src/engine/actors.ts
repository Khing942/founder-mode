// People and vehicles that move around a map: smooth pixel movement against the tile grid,
// facing, a walk cycle, swimming in shallow water, riding a scooter, speech bubbles.

import type { Look } from './art/people'
import { Cell, type Dir, type GameMap, TILE, cellAt } from './types'

/** Feet hitbox, pixels, centred on the actor's position. */
export const HALF_W = 9
export const HALF_H = 5
/** Longest single move tested against the grid, px (keeps fast movers from skipping a wall). */
const SUBSTEP = 6
/** How far a blocked mover may be eased sideways around a corner or into a doorway, px. */
const CORNER = 14

/** A vehicle someone is riding or driving: a fleet id ('lime', 'waymo', 'model3'...) or an older kind. */
export type Ride = string | null

export interface Actor {
  id: string
  name: string
  look: Look
  /** Position of the feet, map pixels. */
  x: number
  y: number
  dir: Dir
  moving: boolean
  /** Walk-cycle clock: seconds of walking at 7 tiles a second (it runs faster when sprinting). */
  walk: number
  /** Tiles per second. */
  speed: number
  pose: 'walk' | 'sit' | 'swim'
  ride: Ride
  /** A car's colour or kind when riding one. */
  rideVariant?: number
  bubble?: { text: string; until: number }
  /** Shown above the head: a player's gamertag, an NPC's role. */
  tag?: string
  tagColor?: string
  /** A real player (you or someone online): their tag is drawn bigger than an NPC's. */
  player?: boolean
  /** Tiles to walk, front first. */
  path?: [number, number][]
  /** Players can swim; NPCs stay ashore. */
  swims?: boolean
  /** Ignores collisions (a car driving the street grid, a cutscene). */
  ghost?: boolean
  /** 0..1 when fading in or out; drawn solid when unset. */
  alpha?: number
  /** Knocked down until this time (performance.now() ms): drawn lying on the ground. */
  fallen?: number
  /** Staggering until this time (performance.now() ms): drawn swaying. */
  wobble?: number
  /** Drawn only between these map x's (a train coming out of a station wall). */
  clip?: readonly [number, number]
  /** Hidden (sitting inside a bus or a Waymo). */
  hidden?: boolean
  /** Vehicle heading in radians (0 east, y down) for drawing it turned between its four facings. */
  heading?: number
  /** Added to y when sorting by depth (a vehicle's position is its centre, not its front bumper). */
  baseOff?: number
  data?: Record<string, unknown>
}

export function makeActor(id: string, name: string, look: Look, x: number, y: number): Actor {
  return { id, name, look, x, y, dir: 0, moving: false, walk: 0, speed: 4.2, pose: 'walk', ride: null }
}

export const tileOf = (a: Actor): [number, number] => [Math.floor(a.x / TILE), Math.floor(a.y / TILE)]

/** Whether the actor's feet would overlap anything solid at (x, y). */
export function blocked(map: GameMap, a: Actor, x: number, y: number): boolean {
  if (a.ghost) return false
  const x0 = Math.floor((x - HALF_W) / TILE)
  const x1 = Math.floor((x + HALF_W) / TILE)
  const y0 = Math.floor((y - HALF_H) / TILE)
  const y1 = Math.floor((y + HALF_H) / TILE)
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const c = cellAt(map, tx, ty)
      if (c === Cell.Solid || c === Cell.Deep) return true
      if (c === Cell.Swim && (!a.swims || a.ride)) return true
    }
  return false
}

/** Moves along one axis as far as it can (up to contact); returns the distance covered. */
function axis(map: GameMap, a: Actor, d: number, horizontal: boolean): number {
  if (d === 0) return 0
  const tx = horizontal ? a.x + d : a.x
  const ty = horizontal ? a.y : a.y + d
  if (!blocked(map, a, tx, ty)) {
    if (horizontal) a.x = tx
    else a.y = ty
    return Math.abs(d)
  }
  // Creep up to the wall a pixel at a time so nobody stops short of a doorway.
  const s = Math.sign(d)
  let moved = 0
  for (let i = 1; i <= Math.ceil(Math.abs(d)); i++) {
    const step = Math.min(1, Math.abs(d) - moved) * s
    const nx = horizontal ? a.x + step : a.x
    const ny = horizontal ? a.y : a.y + step
    if (blocked(map, a, nx, ny)) break
    a.x = nx
    a.y = ny
    moved += Math.abs(step)
  }
  return moved
}

/**
 * The sideways nudge (px, signed) that would let a mover blocked along one axis get past: a corner
 * it clipped, a doorway a little off to one side. 0 when there is none within CORNER px.
 */
function cornerNudge(map: GameMap, a: Actor, d: number, horizontal: boolean): number {
  const probe = Math.sign(d) * Math.max(2, Math.min(Math.abs(d), 4))
  for (let n = 2; n <= CORNER; n += 2)
    for (const side of [1, -1]) {
      const o = n * side
      const sx = horizontal ? a.x : a.x + o
      const sy = horizontal ? a.y + o : a.y
      if (blocked(map, a, sx, sy)) continue
      // Every step of the shift must be free too, or we'd slide through a wall's corner.
      let clear = true
      for (let k = 2; k < n && clear; k += 2) if (blocked(map, a, horizontal ? a.x : a.x + k * side, horizontal ? a.y + k * side : a.y)) clear = false
      if (!clear) continue
      if (!blocked(map, a, horizontal ? sx + probe : sx, horizontal ? sy : sy + probe)) return o
    }
  return 0
}

/**
 * Moves an actor by (dx, dy) in pixels, sliding along walls and easing round corners and into
 * doorways. Advances the walk cycle by the distance covered. Returns whether it moved.
 */
export function moveActor(map: GameMap, a: Actor, dx: number, dy: number): boolean {
  const dist = Math.hypot(dx, dy)
  if (dist === 0) return false
  const n = Math.max(1, Math.ceil(dist / SUBSTEP))
  const sx = dx / n
  const sy = dy / n
  let covered = 0
  for (let i = 0; i < n; i++) {
    const mx = axis(map, a, sx, true)
    const my = axis(map, a, sy, false)
    covered += Math.hypot(mx, my)
    // Pushing straight into something: ease sideways if a corner or a doorway is just off line.
    if (sx !== 0 && mx < Math.abs(sx) * 0.5 && Math.abs(sy) < Math.abs(sx) * 0.4) {
      const o = cornerNudge(map, a, sx, true)
      if (o) covered += axis(map, a, Math.sign(o) * Math.min(Math.abs(o), Math.abs(sx)), false)
    } else if (sy !== 0 && my < Math.abs(sy) * 0.5 && Math.abs(sx) < Math.abs(sy) * 0.4) {
      const o = cornerNudge(map, a, sy, false)
      if (o) covered += axis(map, a, Math.sign(o) * Math.min(Math.abs(o), Math.abs(sy)), true)
    }
  }
  a.walk += covered / (7 * TILE)
  // Water decides the pose.
  const inWater = cellAt(map, Math.floor(a.x / TILE), Math.floor(a.y / TILE)) === Cell.Swim
  if (inWater && a.pose !== 'swim') a.pose = 'swim'
  else if (!inWater && a.pose === 'swim') a.pose = 'walk'
  return covered > 0.01
}

/**
 * Hills and speed: a grade (rise over run) past `dead` starts to tell, and from `full` on a climb is
 * `up` slower and a descent `down` faster; wheels (bikes, scooters) feel it more than feet.
 */
const HILL = { dead: 0.015, full: 0.2, up: 0.35, down: 0.25, wheelUp: 0.45, wheelDown: 0.35 }
/** How far ahead of and behind a mover the ground is sampled, px: two tiles, smooth across tile edges. */
const HILL_REACH = 2 * TILE

/** How much the slope under a mover heading (dx, dy) scales its speed (1 on the flat or indoors). */
export function hillSpeed(map: GameMap, x: number, y: number, dx: number, dy: number, wheels = false): number {
  const g = map.ground
  const len = Math.hypot(dx, dy)
  if (!g.heightAt || !len) return 1
  const ux = (dx / len) * HILL_REACH
  const uy = (dy / len) * HILL_REACH
  // A tile is 8 m.
  const grade = (g.heightAt(x + ux, y + uy) - g.heightAt(x - ux, y - uy)) / ((2 * HILL_REACH * 8) / TILE)
  const t = Math.min(1, Math.max(0, (Math.abs(grade) - HILL.dead) / (HILL.full - HILL.dead)))
  if (grade > 0) return 1 - t * (wheels ? HILL.wheelUp : HILL.up)
  return 1 + t * (wheels ? HILL.wheelDown : HILL.down)
}

/** The facing for a direction of travel (the larger axis wins, with a little stickiness). */
export function facingOf(dx: number, dy: number, current: Dir): Dir {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  // Keep the current facing on near-diagonals so it doesn't flicker.
  if (ax > 0 && ay > 0 && Math.abs(ax - ay) < Math.max(ax, ay) * 0.15) {
    if ((current === 1 && dx < 0) || (current === 2 && dx > 0) || (current === 3 && dy < 0) || (current === 0 && dy > 0)) return current
  }
  return ax > ay ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0
}

/** Steps an actor along its path (if any). Returns true while it is walking one. */
export function followPath(map: GameMap, a: Actor, dt: number): boolean {
  if (!a.path?.length) return false
  const [tx, ty] = a.path[0]!
  const gx = tx * TILE + TILE / 2
  const gy = ty * TILE + TILE / 2 + 4
  const ddx = gx - a.x
  const ddy = gy - a.y
  const dist = Math.hypot(ddx, ddy)
  const step = a.speed * TILE * dt
  if (dist <= step + 0.5) {
    if (!blocked(map, a, gx, gy)) {
      a.walk += dist / (7 * TILE)
      a.x = gx
      a.y = gy
    }
    a.path.shift()
    if (!a.path.length) a.moving = false
    return true
  }
  const mx = (ddx / dist) * step
  const my = (ddy / dist) * step
  a.dir = facingOf(ddx, ddy, a.dir)
  const ok = moveActor(map, a, mx, my)
  a.moving = true
  if (!ok) {
    a.path = undefined
    a.moving = false
  }
  return true
}

/** The walk-cycle frame (0..3) to draw. */
export const walkFrame = (a: Actor) => (a.moving ? Math.floor(a.walk * (a.ride ? 4 : 8)) % 4 : 0)

export function say(a: Actor, text: string, now: number, seconds = 4): void {
  a.bubble = { text, until: now + seconds * 1000 }
}
