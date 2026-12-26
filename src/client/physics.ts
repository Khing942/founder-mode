// Simple, steady physics for what the player drives and bumps into: a car body (throttle, brakes,
// reverse, steering that tightens at low speed and loosens at high speed, a handbrake that lets the back
// slide, momentum) against the tile grid, car-on-car shoves, and loose things on the sidewalk (trash cans,
// newspaper boxes, parked scooters) that slide when pushed and tip over when hit hard.

import { Cell, type GameMap, TILE } from '../engine/types'

export interface CarBody {
  /** Centre of the footprint, px. */
  x: number
  y: number
  /** Heading, radians (0 east, y down). */
  h: number
  /** Velocity, px/s. */
  vx: number
  vy: number
  /** Footprint, px. */
  len: number
  wid: number
  /** Top speed forward, px/s. */
  top: number
  /** 0..100. */
  health: number
  /** Spin from a knock, rad/s (dies away). */
  spin: number
}

export interface CarControls {
  /** -1 (brake, then reverse) .. 1 (accelerate). */
  throttle: number
  /** -1 left .. 1 right. */
  steer: number
  handbrake: boolean
}

export interface Impact {
  /** Speed lost into whatever was hit, px/s (0: nothing). */
  speed: number
  x: number
  y: number
}

const ACCEL = 10 * TILE
const BRAKE = 26 * TILE
const REVERSE_TOP = 8 * TILE
const DRAG = 0.35
const ROLL = 1.2 * TILE
const GRIP = 14
const SLIDE_GRIP = 1.6
const TURN = 2.9

export function makeCar(x: number, y: number, h: number, len: number, wid: number, top = 28 * TILE): CarBody {
  return { x, y, h, vx: 0, vy: 0, len, wid, top, health: 100, spin: 0 }
}

/** Signed speed along the heading, px/s. */
export const forwardSpeed = (b: CarBody) => b.vx * Math.cos(b.h) + b.vy * Math.sin(b.h)

/** Whether a point is somewhere no car can be: buildings, walls, water. */
export function solidAt(map: GameMap, px: number, py: number): boolean {
  const tx = Math.floor(px / TILE)
  const ty = Math.floor(py / TILE)
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return true
  return map.cells[ty * map.w + tx] !== Cell.Open
}

// The eight points around a footprint that are tested against the grid (scratch), as signs along and across.
const PTS = new Float32Array(16)
const OFFS = [1, 1, 1, -1, -1, 1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1]

function corners(x: number, y: number, h: number, len: number, wid: number): Float32Array {
  const c = Math.cos(h)
  const s = Math.sin(h)
  const l = len / 2
  const w = wid / 2
  for (let k = 0; k < 16; k += 2) {
    const a = OFFS[k]!
    const b = OFFS[k + 1]!
    PTS[k] = x + c * l * a - s * w * b
    PTS[k + 1] = y + s * l * a + c * w * b
  }
  return PTS
}

function hits(map: GameMap, x: number, y: number, h: number, len: number, wid: number): number {
  const p = corners(x, y, h, len, wid)
  for (let i = 0; i < 8; i++) if (solidAt(map, p[i * 2]!, p[i * 2 + 1]!)) return i
  return -1
}

/**
 * Advances a car body by dt seconds. Collisions with the grid stop the car along the blocked axis with a
 * small bounce; the returned impact is how hard it hit.
 */
export function stepCar(b: CarBody, ctl: CarControls, dt: number, map: GameMap, out: Impact): Impact {
  out.speed = 0
  const c = Math.cos(b.h)
  const s = Math.sin(b.h)
  let fwd = b.vx * c + b.vy * s
  let lat = -b.vx * s + b.vy * c
  // Engine, brakes and reverse.
  if (ctl.throttle > 0) {
    if (fwd < -1) fwd = Math.min(0, fwd + BRAKE * dt)
    else fwd += ACCEL * ctl.throttle * dt * (1 - Math.max(0, fwd) / b.top)
  } else if (ctl.throttle < 0) {
    if (fwd > 1) fwd = Math.max(0, fwd - BRAKE * dt * -ctl.throttle)
    else fwd = Math.max(-REVERSE_TOP, fwd - ACCEL * 0.6 * dt)
  } else {
    // Coasting: drag and rolling resistance bring it to rest.
    const drop = (ROLL + Math.abs(fwd) * DRAG) * dt
    fwd = Math.abs(fwd) <= drop ? 0 : fwd - Math.sign(fwd) * drop
  }
  if (ctl.handbrake) {
    const drop = BRAKE * 0.35 * dt
    fwd = Math.abs(fwd) <= drop ? 0 : fwd - Math.sign(fwd) * drop
  }
  // Steering: no turning on the spot, sharpest around 6 tiles/s, gentler at speed; reversing turns the other way.
  const sp = Math.abs(fwd) / TILE
  const bite = sp < 6 ? sp / 6 : Math.max(0.45, 1 - (sp - 6) / 40)
  const yaw = ctl.steer * TURN * bite * (ctl.handbrake ? 1.35 : 1) * Math.sign(fwd || 1)
  // Grip kills sideways sliding; the handbrake lets the back step out.
  lat *= Math.exp(-(ctl.handbrake ? SLIDE_GRIP : GRIP) * dt)
  let nh = b.h + (yaw + b.spin) * dt
  b.spin *= Math.exp(-2.6 * dt)
  if (Math.abs(b.spin) < 0.02) b.spin = 0
  if (ctl.handbrake && sp > 6) lat += yaw * Math.abs(fwd) * 0.12 * dt
  const nc = Math.cos(nh)
  const ns = Math.sin(nh)
  let vx = fwd * nc - lat * ns
  let vy = fwd * ns + lat * nc
  // Turning into a wall: don't.
  if (hits(map, b.x, b.y, nh, b.len, b.wid) >= 0) {
    nh = b.h
    if (hits(map, b.x, b.y, nh, b.len, b.wid) >= 0) {
      // Already overlapping (spawned or shoved into a corner): back out along the way it came.
      unstick(b, map)
    }
  }
  b.h = nh
  // Move, one axis at a time, so a glancing hit slides along the wall.
  const nx = b.x + vx * dt
  if (hits(map, nx, b.y, b.h, b.len, b.wid) < 0) b.x = nx
  else {
    out.speed = Math.max(out.speed, Math.abs(vx))
    out.x = b.x + Math.sign(vx) * b.len * 0.5
    out.y = b.y
    // A glancing blow twists the car towards the wall's line; a hard one bounces it back.
    b.spin += (Math.sign(nc * Math.sign(ns)) || (Math.random() < 0.5 ? -1 : 1)) * Math.min(3.5, (Math.abs(vx) / TILE) * 0.12) * (Math.abs(nc) > 0.92 ? 0.3 : 1)
    vx = -vx * (Math.abs(vx) > 10 * TILE ? 0.35 : 0.25)
  }
  const ny = b.y + vy * dt
  if (hits(map, b.x, ny, b.h, b.len, b.wid) < 0) b.y = ny
  else {
    if (Math.abs(vy) > out.speed) {
      out.speed = Math.abs(vy)
      out.x = b.x
      out.y = b.y + Math.sign(vy) * b.len * 0.5
    }
    b.spin += (Math.sign(-ns * Math.sign(nc)) || (Math.random() < 0.5 ? -1 : 1)) * Math.min(3.5, (Math.abs(vy) / TILE) * 0.12) * (Math.abs(ns) > 0.92 ? 0.3 : 1)
    vy = -vy * (Math.abs(vy) > 10 * TILE ? 0.35 : 0.25)
  }
  b.vx = vx
  b.vy = vy
  return out
}

/** Nudges a body out of whatever it overlaps (small spiral search). */
export function unstick(b: CarBody, map: GameMap): void {
  if (hits(map, b.x, b.y, b.h, b.len, b.wid) < 0) return
  for (let r = 4; r <= 4 * TILE; r += 4)
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2
      const x = b.x + Math.cos(a) * r
      const y = b.y + Math.sin(a) * r
      if (hits(map, x, y, b.h, b.len, b.wid) < 0) {
        b.x = x
        b.y = y
        return
      }
    }
}

/** Whether a footprint fits at a spot. */
export const fits = (map: GameMap, x: number, y: number, h: number, len: number, wid: number) => hits(map, x, y, h, len, wid) < 0

/**
 * Two footprints as pairs of circles: pushes them apart (b may be immovable) and returns the closing
 * speed, px/s (0 if they don't touch).
 */
export function shove(a: { x: number; y: number; h: number; len: number; wid: number; vx: number; vy: number }, b: { x: number; y: number; h: number; len: number; wid: number; vx: number; vy: number }, bMoves: boolean): number {
  const r = (a.wid + b.wid) / 2
  let hit = 0
  for (let sa = -1; sa <= 1; sa += 2)
    for (let sb = -1; sb <= 1; sb += 2) {
      const oa = (a.len - a.wid) / 2
      const ob = (b.len - b.wid) / 2
      const ax = a.x + Math.cos(a.h) * oa * sa
      const ay = a.y + Math.sin(a.h) * oa * sa
      const bx = b.x + Math.cos(b.h) * ob * sb
      const by = b.y + Math.sin(b.h) * ob * sb
      const dx = ax - bx
      const dy = ay - by
      const d = Math.hypot(dx, dy)
      if (d >= r || d < 1e-3) continue
      const nx = dx / d
      const ny = dy / d
      const push = r - d
      const close = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
      if (bMoves) {
        a.x += nx * push * 0.5
        a.y += ny * push * 0.5
        b.x -= nx * push * 0.5
        b.y -= ny * push * 0.5
      } else {
        a.x += nx * push
        a.y += ny * push
      }
      if (close > 0) {
        hit = Math.max(hit, close)
        // Trade momentum (equal masses), with a little lost to crumple.
        const j = close * 0.8
        if (bMoves) {
          a.vx += nx * j * 0.5
          a.vy += ny * j * 0.5
          b.vx -= nx * j * 0.5
          b.vy -= ny * j * 0.5
        } else {
          a.vx += nx * j
          a.vy += ny * j
        }
      }
    }
  return hit
}

// ---------------------------------------------------------------- loose things

export interface Loose {
  id: string
  kind: string
  x: number
  y: number
  vx: number
  vy: number
  /** Radius, px. */
  r: number
  /** Knocked over (drawn on its side). */
  tipped: boolean
  /** Where it started (it drifts back into place once you're far away). */
  homeX: number
  homeY: number
  /** Moved by someone: it stays where it was left while you're around. */
  moved: boolean
}

/** Moves loose things: friction, walls; bodies bump each other apart. */
export function stepLoose(list: readonly Loose[], dt: number, map: GameMap): void {
  for (const o of list) {
    if (o.vx === 0 && o.vy === 0) continue
    const f = Math.exp(-5 * dt)
    o.vx *= f
    o.vy *= f
    if (Math.abs(o.vx) < 2 && Math.abs(o.vy) < 2) {
      o.vx = 0
      o.vy = 0
      continue
    }
    const nx = o.x + o.vx * dt
    if (!solidAt(map, nx + Math.sign(o.vx) * o.r, o.y)) o.x = nx
    else o.vx = -o.vx * 0.4
    const ny = o.y + o.vy * dt
    if (!solidAt(map, o.x, ny + Math.sign(o.vy) * o.r)) o.y = ny
    else o.vy = -o.vy * 0.4
  }
}

/**
 * A mover of radius r at (x, y) going (vx, vy) px/s pushes loose things out of its way. Returns the
 * hardest hit (px/s) so the caller can slow down or make a noise.
 */
export function pushLoose(list: readonly Loose[], x: number, y: number, r: number, vx: number, vy: number, tipAt: number): number {
  let hardest = 0
  for (const o of list) {
    const dx = o.x - x
    const dy = o.y - y
    const rr = r + o.r
    if (dx * dx + dy * dy >= rr * rr) continue
    const d = Math.hypot(dx, dy) || 1
    const nx = dx / d
    const ny = dy / d
    o.x = x + nx * rr
    o.y = y + ny * rr
    const into = vx * nx + vy * ny
    if (into > 0) {
      o.vx = nx * into * 1.3 + vx * 0.2
      o.vy = ny * into * 1.3 + vy * 0.2
      if (into > tipAt) o.tipped = true
      hardest = Math.max(hardest, into)
    }
    o.moved = true
  }
  return hardest
}
