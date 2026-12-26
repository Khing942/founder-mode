// Little effects that make a moment land: sparks and debris from a crash, smoke from a hurt engine, skid
// marks on the road, and a crunch you can hear (moderate volume, mutable from Settings). Particles live in
// fixed pools, so a pile-up never allocates.

import { TILE } from '../engine/types'
import { wakeAmbient } from './ambient'

interface Particle {
  x: number
  y: number
  /** Height above the ground, px (debris arcs up and falls). */
  z: number
  vx: number
  vy: number
  vz: number
  life: number
  max: number
  kind: 0 | 1 | 2
  color: string
  size: number
}

interface Skid {
  x0: number
  y0: number
  x1: number
  y1: number
  life: number
}

const SPARK = 0
const DEBRIS = 1
const SMOKE = 2
const MAX_PARTICLES = 400
const MAX_SKIDS = 600
const SKID_LIFE = 9

export class Fx {
  private parts: Particle[] = []
  private nParts = 0
  private skids: Skid[] = []
  private nSkids = 0
  private skidAt = 0

  constructor() {
    for (let i = 0; i < MAX_PARTICLES; i++) this.parts.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, kind: 0, color: '#fff', size: 1 })
    for (let i = 0; i < MAX_SKIDS; i++) this.skids.push({ x0: 0, y0: 0, x1: 0, y1: 0, life: 0 })
  }

  clear(): void {
    this.nParts = 0
    this.nSkids = 0
  }

  private spawn(kind: 0 | 1 | 2, x: number, y: number, vx: number, vy: number, vz: number, life: number, color: string, size: number): void {
    if (this.nParts >= MAX_PARTICLES) return
    const p = this.parts[this.nParts++]!
    p.kind = kind
    p.x = x
    p.y = y
    p.z = kind === SMOKE ? 8 : 4
    p.vx = vx
    p.vy = vy
    p.vz = vz
    p.life = life
    p.max = life
    p.color = color
    p.size = size
  }

  /** A crash at (x, y): sparks, bits of car and a puff of smoke, scaled by how hard (px/s). */
  crash(x: number, y: number, speed: number, body = '#c8c8d0'): void {
    const k = Math.min(1, speed / (20 * TILE))
    const n = 8 + Math.round(26 * k)
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const v = (80 + Math.random() * 360) * (0.4 + k)
      this.spawn(SPARK, x, y, Math.cos(a) * v, Math.sin(a) * v * 0.6, 40 + Math.random() * 160, 0.25 + Math.random() * 0.35, Math.random() < 0.5 ? '#fff27a' : '#ffae42', 3)
    }
    const m = 3 + Math.round(9 * k)
    for (let i = 0; i < m; i++) {
      const a = Math.random() * Math.PI * 2
      const v = (40 + Math.random() * 160) * (0.5 + k)
      this.spawn(DEBRIS, x, y, Math.cos(a) * v, Math.sin(a) * v * 0.6, 80 + Math.random() * 180, 1.2 + Math.random() * 1.2, Math.random() < 0.55 ? body : Math.random() < 0.5 ? '#2a2830' : '#9fc4dc', 3 + Math.round(Math.random() * 2))
    }
    for (let i = 0; i < 2 + Math.round(4 * k); i++) this.smoke(x + (Math.random() - 0.5) * 20, y + (Math.random() - 0.5) * 12, 0.6 + k * 0.6, '#d8d6dc')
    // A flash at the point of impact.
    const f = this.flashes[this.nFlash++ % this.flashes.length]!
    f.x = x
    f.y = y
    f.life = 0.14
    f.r = (18 + 30 * k) * 1
    crunch(k)
  }

  /** One puff of smoke (a damaged engine, a crash). */
  smoke(x: number, y: number, scale = 1, color = '#8a8890'): void {
    this.spawn(SMOKE, x, y, (Math.random() - 0.5) * 18, -10 - Math.random() * 14, 18 + Math.random() * 10, 1.1 + Math.random() * 0.7, color, 6 * scale)
  }

  /** Tyre marks from a car's rear wheels while it slides (call every step; it spaces them out). */
  skid(x: number, y: number, h: number, len: number, wid: number, now: number): void {
    if (now - this.skidAt < 30) return
    this.skidAt = now
    const c = Math.cos(h)
    const s = Math.sin(h)
    for (let side = -1; side <= 1; side += 2) {
      const rx = x - c * len * 0.32 - s * wid * 0.32 * side
      const ry = y - s * len * 0.32 + c * wid * 0.32 * side
      const sk = this.skids[this.nSkids % MAX_SKIDS]!
      const prev = this.lastSkid[side > 0 ? 1 : 0]
      sk.x0 = prev && now - prev.t < 120 ? prev.x : rx
      sk.y0 = prev && now - prev.t < 120 ? prev.y : ry
      sk.x1 = rx
      sk.y1 = ry
      sk.life = SKID_LIFE
      this.lastSkid[side > 0 ? 1 : 0] = { x: rx, y: ry, t: now }
      this.nSkids++
    }
  }
  private lastSkid: ({ x: number; y: number; t: number } | null)[] = [null, null]
  private flashes = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, life: 0, r: 0 }))
  private nFlash = 0

  update(dt: number): void {
    let j = 0
    for (let i = 0; i < this.nParts; i++) {
      const p = this.parts[i]!
      p.life -= dt
      if (p.life <= 0) continue
      p.x += p.vx * dt
      p.y += p.vy * dt
      if (p.kind === SMOKE) {
        p.z += p.vz * dt
        p.size += dt * 10
        p.vx *= 0.98
      } else {
        p.z += p.vz * dt
        p.vz -= 520 * dt
        if (p.z <= 0) {
          // Bounce, then skid to a stop on the road.
          p.z = 0
          p.vz = -p.vz * 0.35
          p.vx *= 0.6
          p.vy *= 0.6
        }
        if (p.kind === SPARK) {
          p.vx *= 0.96
          p.vy *= 0.96
        }
      }
      // Keep live particles packed at the front (swap, no allocation).
      if (i !== j) {
        const t = this.parts[j]!
        this.parts[j] = p
        this.parts[i] = t
      }
      j++
    }
    this.nParts = j
    const n = Math.min(this.nSkids, MAX_SKIDS)
    for (let i = 0; i < n; i++) this.skids[i]!.life -= dt
    for (const f of this.flashes) f.life -= dt
  }

  /** Skid marks, under everything that stands. */
  drawUnder(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number): void {
    const n = Math.min(this.nSkids, MAX_SKIDS)
    if (!n) return
    ctx.lineWidth = Math.max(1, 3 * z)
    ctx.lineCap = 'round'
    for (let i = 0; i < n; i++) {
      const s = this.skids[i]!
      if (s.life <= 0) continue
      ctx.strokeStyle = `rgba(20, 18, 24, ${Math.min(0.45, (s.life / SKID_LIFE) * 0.5)})`
      ctx.beginPath()
      ctx.moveTo(sx(s.x0), sy(s.y0))
      ctx.lineTo(sx(s.x1), sy(s.y1))
      ctx.stroke()
    }
  }

  /** Sparks, debris and smoke, over the world. */
  draw(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number): void {
    for (const f of this.flashes) {
      if (f.life <= 0) continue
      const x = sx(f.x)
      const y = sy(f.y)
      const r = f.r * z * (1.4 - f.life * 3)
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, `rgba(255, 252, 220, ${Math.min(1, f.life * 7)})`)
      g.addColorStop(1, 'rgba(255, 200, 80, 0)')
      ctx.globalCompositeOperation = 'lighter'
      ctx.fillStyle = g
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
      ctx.globalCompositeOperation = 'source-over'
    }
    for (let i = 0; i < this.nParts; i++) {
      const p = this.parts[i]!
      const a = Math.max(0, p.life / p.max)
      const x = sx(p.x)
      const y = sy(p.y - p.z)
      if (p.kind === SMOKE) {
        ctx.globalAlpha = a * 0.55
        ctx.fillStyle = p.color
        const r = p.size * z
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fill()
      } else {
        ctx.globalAlpha = p.kind === SPARK ? Math.min(1, a * 2) : Math.min(1, a * 3)
        ctx.fillStyle = p.color
        const s = Math.max(2, Math.round(p.size * z))
        if (p.kind === SPARK) {
          // A short bright streak along its flight.
          ctx.globalCompositeOperation = 'lighter'
          ctx.fillRect(x, y, s, s)
          ctx.fillRect(x - Math.round(p.vx * 0.015 * z), y - Math.round(p.vy * 0.015 * z), s, s)
          ctx.fillRect(x - Math.round(p.vx * 0.03 * z), y - Math.round(p.vy * 0.03 * z), Math.max(1, s - 1), Math.max(1, s - 1))
          ctx.globalCompositeOperation = 'source-over'
        } else {
          ctx.fillRect(x, y, s, s)
          ctx.fillStyle = 'rgba(20, 18, 24, 0.6)'
          ctx.fillRect(x, y + s, s, 1)
        }
      }
    }
    ctx.globalAlpha = 1
  }
}

// ---------------------------------------------------------------- sound

const SFX_KEY = 'fta.sfxMuted'
let sfxMuted = (() => {
  try {
    return localStorage.getItem(SFX_KEY) === '1'
  } catch {
    return false
  }
})()

/** Whether crash sounds are muted (for the Settings app). */
export const soundMuted = () => sfxMuted
export function setSoundMuted(m: boolean): void {
  sfxMuted = m
  try {
    localStorage.setItem(SFX_KEY, m ? '1' : '0')
  } catch {
    /* storage blocked */
  }
}

let audio: AudioContext | null = null
let noise: AudioBuffer | null = null

function ensureAudio(): AudioContext | null {
  // A tap that plays a crash or pickup sound also wakes the background music and city sounds on phones.
  wakeAmbient()
  if (!audio) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    audio = new AC()
    noise = audio.createBuffer(1, audio.sampleRate * 0.5, audio.sampleRate)
    const d = noise.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2)
  }
  if (audio.state === 'suspended') void audio.resume()
  return audio
}

/** A crunch: a burst of filtered noise over a low thump, louder for a harder hit (k 0..1). */
export function crunch(k: number): void {
  if (sfxMuted) return
  try {
    const audio = ensureAudio()
    if (!audio) return
    const t = audio.currentTime
    const vol = 0.06 + 0.12 * k
    const src = audio.createBufferSource()
    src.buffer = noise
    const bp = audio.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 900 + 900 * Math.random()
    bp.Q.value = 0.8
    const g = audio.createGain()
    g.gain.setValueAtTime(vol, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35)
    src.connect(bp)
    bp.connect(g)
    g.connect(audio.destination)
    src.start(t)
    src.stop(t + 0.4)
    const osc = audio.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(120, t)
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.2)
    const og = audio.createGain()
    og.gain.setValueAtTime(vol * 1.2, t)
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.25)
    osc.connect(og)
    og.connect(audio.destination)
    osc.start(t)
    osc.stop(t + 0.3)
  } catch {
    /* no audio */
  }
}

/** Notes, each [start s, frequency Hz, length s], at a gentle volume. */
function notes(seq: readonly (readonly [number, number, number])[], type: OscillatorType = 'triangle', vol = 0.05): void {
  if (sfxMuted) return
  try {
    const a = ensureAudio()
    if (!a) return
    const t = a.currentTime
    for (const [at, f, len] of seq) {
      const osc = a.createOscillator()
      osc.type = type
      osc.frequency.setValueAtTime(f, t + at)
      const g = a.createGain()
      g.gain.setValueAtTime(0.0001, t + at)
      g.gain.exponentialRampToValueAtTime(vol, t + at + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + len)
      osc.connect(g)
      g.connect(a.destination)
      osc.start(t + at)
      osc.stop(t + at + len + 0.02)
    }
  } catch {
    /* no audio */
  }
}

/** A coin landing in the counter: one bright ping, a little higher each time in a run. */
export const coinPing = (i: number) => notes([[0, 1318 * Math.pow(2, Math.min(i, 7) / 12), 0.09]], 'square', 0.025)
/** Money out: a soft falling blip. */
export const spendBlip = () => notes([[0, 330, 0.08], [0.07, 247, 0.1]], 'triangle', 0.04)
/** A cheer: a short rising arpeggio (longer and brighter for bigger moments). */
export function cheerChime(size: 1 | 2 | 3): void {
  const base = [523, 659, 784, 1047, 1319]
  const n = size === 1 ? 3 : size === 2 ? 4 : 5
  notes(base.slice(0, n).map((f, i) => [i * 0.07, f, size === 3 && i === n - 1 ? 0.5 : 0.14] as const), size === 3 ? 'square' : 'triangle', size === 3 ? 0.035 : 0.05)
}
