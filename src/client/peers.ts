// Other players near you, moving smoothly. The server sends their states in batches (`pv`, 12 a second),
// each stamped with when the player reported it. Peers are drawn about 100 ms in the past, between the two
// reports around that moment; across a short gap they carry on at their last velocity. They fade in when
// they arrive and out when they leave, and their vehicles turn with their direction of travel.

import { type Actor, makeActor } from '../engine/actors'
import type { Look } from '../engine/art/people'
import { TILE } from '../engine/types'
import type { PeerPos, ServerMsg } from '../shared/protocol'
import { baseFor, enclosed, facingFor } from './vehicle'

/** How far behind the server's clock peers are drawn, ms. */
const DELAY = 110
/** Longest a peer keeps moving on its last velocity with no news, ms. */
const EXTRAPOLATE = 250
const FADE_MS = 300
const KEEP = 12

interface Sample {
  t: number
  x: number
  y: number
  vx: number
  vy: number
  dir: number
  pose: string
  ride: string | null
  moving: boolean
}

interface Peer {
  a: Actor
  samples: Sample[]
  /** performance.now() when it arrived (fading in) or left (fading out; 0 while here). */
  born: number
  gone: number
}

export interface PeerInfo {
  name: string
  look: Look
  company: string | null
}

export class Peers {
  /** Actors to draw, by player id (includes ones fading out). */
  readonly actors = new Map<string, Actor>()
  private peers = new Map<string, Peer>()
  readonly info = new Map<string, PeerInfo>()
  private map = ''
  /** Server clock minus performance.now(), tracked from the quickest batches. */
  private off = NaN

  clear(): void {
    this.peers.clear()
    this.actors.clear()
    this.map = ''
  }

  /** A `peer` card: name, look and company. */
  card(m: Extract<ServerMsg, { t: 'peer' }>): void {
    this.info.set(m.id, { name: m.name, look: m.look, company: m.company })
    const p = this.peers.get(m.id)
    if (p) this.label(p.a, this.info.get(m.id)!)
  }

  private label(a: Actor, info: PeerInfo): void {
    a.name = info.name
    a.look = info.look
    a.tag = info.company ? `${info.name} · ${info.company}` : info.name
    a.tagColor = '#a8e6ff'
    a.player = true
  }

  /** A batch of peer changes for the map we're on. */
  ingest(m: Extract<ServerMsg, { t: 'pv' }>, myMap: string): void {
    const now = performance.now()
    const off = m.at - now
    if (Number.isNaN(this.off) || off > this.off) this.off = off
    else this.off += (off - this.off) * 0.02
    if (m.map !== myMap) return
    if (m.reset || m.map !== this.map) {
      for (const p of this.peers.values()) if (!p.gone) p.gone = now
      this.map = m.map
    }
    for (const e of m.up) this.sample(e, m.at, now)
    for (const id of m.gone) {
      const p = this.peers.get(id)
      if (p && !p.gone) p.gone = now
    }
  }

  private sample(e: PeerPos, at: number, now: number): void {
    const [id, x, y, dir, pose, ride, moving, vx, vy, age] = e
    const info = this.info.get(id)
    if (!info) return
    const t = at - age
    let p = this.peers.get(id)
    if (!p || p.gone) {
      const a = p?.a ?? makeActor(id, info.name, info.look, x, y)
      a.ghost = true
      a.x = x
      a.y = y
      a.alpha = 0
      this.label(a, info)
      p = { a, samples: [], born: now, gone: 0 }
      this.peers.set(id, p)
      this.actors.set(id, a)
    }
    const s = p.samples
    const last = s[s.length - 1]
    if (last && t <= last.t) {
      // Same moment re-sent (a look change): take the newer fields.
      last.dir = dir
      last.pose = pose
      last.ride = ride
      last.moving = moving
      return
    }
    // A long jump (a ride, a door) starts the track over instead of sliding across the map.
    if (last && Math.hypot(x - last.x, y - last.y) > 12 * TILE) s.length = 0
    s.push({ t, x, y, vx, vy, dir, pose, ride, moving })
    if (s.length > KEEP) s.shift()
  }

  /** Moves every peer to where it was DELAY ms ago (by the server's clock). */
  update(dt: number, now: number): void {
    const T = now + (Number.isNaN(this.off) ? 0 : this.off) - DELAY
    for (const [id, p] of this.peers) {
      const a = p.a
      if (p.gone) {
        a.alpha = Math.max(0, 1 - (now - p.gone) / FADE_MS)
        if (a.alpha <= 0) {
          this.peers.delete(id)
          this.actors.delete(id)
        }
        continue
      }
      a.alpha = Math.min(1, (now - p.born) / FADE_MS)
      const s = p.samples
      if (!s.length) continue
      let tx: number
      let ty: number
      let cur = s[s.length - 1]!
      if (T <= s[0]!.t) {
        cur = s[0]!
        tx = cur.x
        ty = cur.y
      } else if (T >= cur.t) {
        // Past the newest report: keep going a little on its velocity if it was moving.
        const ahead = cur.moving ? Math.min(T - cur.t, EXTRAPOLATE) / 1000 : 0
        tx = cur.x + cur.vx * ahead
        ty = cur.y + cur.vy * ahead
      } else {
        let i = s.length - 2
        while (i > 0 && s[i]!.t > T) i--
        const s0 = s[i]!
        const s1 = s[i + 1]!
        const k = (T - s0.t) / Math.max(1, s1.t - s0.t)
        tx = s0.x + (s1.x - s0.x) * k
        ty = s0.y + (s1.y - s0.y) * k
        cur = k < 0.5 ? s0 : s1
      }
      const dx = tx - a.x
      const dy = ty - a.y
      const jump = Math.hypot(dx, dy)
      // Small corrections ease in (so a late batch never makes them hop); big ones snap.
      if (jump > 6 * TILE) {
        a.x = tx
        a.y = ty
      } else {
        const k = 1 - Math.exp(-dt * 22)
        a.x += dx * k
        a.y += dy * k
      }
      const moved = Math.hypot(a.x - (a.data?.px as number ?? a.x), a.y - (a.data?.py as number ?? a.y))
      a.walk += moved / (7 * TILE)
      if (!a.data) a.data = {}
      a.data.px = a.x
      a.data.py = a.y
      a.pose = cur.pose === 'sit' || cur.pose === 'swim' ? cur.pose : 'walk'
      a.ride = cur.ride
      a.moving = cur.moving
      if (enclosed(a.ride)) {
        // A car turns with its direction of travel.
        const sp = Math.hypot(cur.vx, cur.vy)
        if (sp > TILE) {
          const want = Math.atan2(cur.vy, cur.vx)
          let h = a.heading ?? want
          let diff = want - h
          while (diff > Math.PI) diff -= Math.PI * 2
          while (diff < -Math.PI) diff += Math.PI * 2
          h += diff * Math.min(1, dt * 8)
          a.heading = h
        } else if (a.heading === undefined) a.heading = [Math.PI / 2, Math.PI, 0, -Math.PI / 2][cur.dir & 3]!
        a.dir = facingFor(a.heading, a.dir)
        a.baseOff = baseFor(a.heading, 66)
      } else {
        a.heading = undefined
        a.baseOff = undefined
        a.dir = (cur.dir & 3) as Actor['dir']
      }
    }
  }
}
