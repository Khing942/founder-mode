// Street-play sounds, made on the fly with WebAudio (no files): a lock pin clicking, a window
// smashing, an alarm, a cash register, and Midnight Runners' beat (124 BPM house: kick, hats,
// bass, a chord stab) that swells as you get near the pack. Everything respects the mute flag.
import { wakeAmbient } from '../../ambient'
import { getPlay } from './state'

let ctx: AudioContext | null = null
let master: GainNode | null = null

function audio(): AudioContext | null {
  // Every game tap also unlocks the background music and city sounds on phones.
  wakeAmbient()
  if (getPlay().muted) return null
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx = new AC()
    master = ctx.createGain()
    master.gain.value = 0.5
    master.connect(ctx.destination)
  }
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

function tone(freq: number, dur: number, type: OscillatorType, vol: number, at = 0, slide?: number): void {
  const a = audio()
  if (!a || !master) return
  const t = a.currentTime + at
  const o = a.createOscillator()
  const g = a.createGain()
  o.type = type
  o.frequency.setValueAtTime(freq, t)
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur)
  g.gain.setValueAtTime(vol, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(master)
  o.start(t)
  o.stop(t + dur + 0.02)
}

let noiseBuf: AudioBuffer | null = null
function noise(dur: number, vol: number, hp: number, at = 0, out?: AudioNode): void {
  const a = audio()
  if (!a || !master) return
  if (!noiseBuf) {
    noiseBuf = a.createBuffer(1, a.sampleRate, a.sampleRate)
    const d = noiseBuf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }
  const t = a.currentTime + at
  const src = a.createBufferSource()
  src.buffer = noiseBuf
  const f = a.createBiquadFilter()
  f.type = 'highpass'
  f.frequency.value = hp
  const g = a.createGain()
  g.gain.setValueAtTime(vol, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(f).connect(g).connect(out ?? master)
  src.start(t)
  src.stop(t + dur + 0.02)
}

export const sfx = {
  pin: () => (tone(1800, 0.05, 'square', 0.08), tone(900, 0.06, 'triangle', 0.06, 0.02)),
  miss: () => tone(160, 0.18, 'sawtooth', 0.07, 0, 90),
  open: () => (tone(520, 0.08, 'square', 0.07), tone(780, 0.12, 'square', 0.07, 0.08)),
  smash: () => {
    noise(0.5, 0.5, 1200)
    for (let i = 0; i < 6; i++) tone(2000 + Math.random() * 3000, 0.08, 'triangle', 0.05, 0.04 + i * 0.05)
  },
  cash: () => (tone(1320, 0.07, 'square', 0.06), tone(1760, 0.18, 'square', 0.06, 0.07)),
  find: () => [660, 880, 1100, 1320].forEach((f, i) => tone(f, 0.16, 'triangle', 0.06, i * 0.07)),
  alarm: () => {
    for (let i = 0; i < 4; i++) tone(i % 2 ? 700 : 950, 0.22, 'square', 0.05, i * 0.22)
  },
}

// ---------------------------------------------------------------- the Midnight Runners beat

const BPM = 124
const STEP = 60 / BPM / 4
const BASS = [41, 41, 0, 41, 0, 44, 0, 41, 39, 39, 0, 39, 0, 36, 0, 39]
let beat: { gain: GainNode; timer: ReturnType<typeof setInterval>; next: number; step: number } | null = null

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12)

/** Sets how loud the run's music is, 0 (off) to 1 (in the middle of the pack). */
export function setBeat(level: number): void {
  const want = getPlay().muted ? 0 : Math.max(0, Math.min(1, level))
  if (!want && !beat) return
  const a = audio()
  if (!a || !master) return
  if (!beat) {
    const gain = a.createGain()
    gain.gain.value = 0
    gain.connect(master)
    beat = { gain, next: a.currentTime + 0.05, step: 0, timer: setInterval(schedule, 50) }
  }
  beat.gain.gain.setTargetAtTime(want * 0.32, a.currentTime, 0.4)
  if (!want && beat.gain.gain.value < 0.003) {
    clearInterval(beat.timer)
    beat.gain.disconnect()
    beat = null
  }
}

function schedule(): void {
  const a = ctx
  if (!a || !beat) return
  while (beat.next < a.currentTime + 0.15) {
    const t = beat.next - a.currentTime
    const s = beat.step % 16
    const out = beat.gain
    if (s % 4 === 0) kick(a, beat.next, out)
    if (s % 4 === 2) noise(0.05, 0.25, 7000, t, out)
    if (s % 2 === 1) noise(0.02, 0.1, 9000, t, out)
    if (s === 4 || s === 12) noise(0.12, 0.25, 1800, t, out)
    const n = BASS[s]!
    if (n) synth(a, beat.next, hz(n), STEP * 1.6, 'sawtooth', 0.22, out, 500)
    if (s === 0 || s === 10) for (const m of [65, 68, 72]) synth(a, beat.next, hz(m), STEP * 2, 'square', 0.04, out, 2400)
    beat.next += STEP
    beat.step++
  }
}

function kick(a: AudioContext, t: number, out: AudioNode): void {
  const o = a.createOscillator()
  const g = a.createGain()
  o.frequency.setValueAtTime(140, t)
  o.frequency.exponentialRampToValueAtTime(45, t + 0.12)
  g.gain.setValueAtTime(0.9, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + 0.3)
}

function synth(a: AudioContext, t: number, f: number, dur: number, type: OscillatorType, vol: number, out: AudioNode, cut: number): void {
  const o = a.createOscillator()
  const flt = a.createBiquadFilter()
  const g = a.createGain()
  o.type = type
  o.frequency.value = f
  flt.type = 'lowpass'
  flt.frequency.value = cut
  g.gain.setValueAtTime(vol, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(flt).connect(g).connect(out)
  o.start(t)
  o.stop(t + dur + 0.02)
}
