// Background game music and the city around you, made with WebAudio (no audio files).
// The music is a light chiptune theme with drums, bass, chords and a melody that moves through
// A, B and C sections so it stays lively without looping the same four bars. The city noise
// follows where you stand: Downtown traffic, quiet Lake Highlands, a café, a bar, an office,
// a hospital, a factory or a park each have their own mix and small sounds.
import type { GameMap } from '../engine/types'
import { TILE } from '../engine/types'
import { buildCity } from '../worlds/sf/city'
import { districtAt } from '../worlds/sf/geo'

const KEY = 'fm.ambient'

export interface AmbientProfile {
  id: string
  name: string
  /** 0..1 levels for the music and steady city layers. */
  music: number
  traffic: number
  crowd: number
  hum: number
  humHz: number
  /** Approximate events per second. */
  birds: number
  cars: number
  chatter: number
  clinks: number
  beats: number
  beeps: number
  machine: number
  water: number
}

const base = (id: string, name: string, o: Partial<AmbientProfile>): AmbientProfile => ({
  id,
  name,
  music: 0.5,
  traffic: 0.3,
  crowd: 0.18,
  hum: 0.08,
  humHz: 60,
  birds: 0.12,
  cars: 0.15,
  chatter: 0.06,
  clinks: 0,
  beats: 0,
  beeps: 0,
  machine: 0,
  water: 0,
  ...o,
})

// ---------------------------------------------------------------- where you are

const OUTDOOR: Record<string, Partial<AmbientProfile>> = {
  downtown: { music: 0.55, traffic: 0.75, crowd: 0.35, hum: 0.12, birds: 0.04, cars: 0.55, chatter: 0.16, clinks: 0.04 },
  uptown: { music: 0.55, traffic: 0.5, crowd: 0.45, birds: 0.08, cars: 0.35, chatter: 0.22, clinks: 0.08 },
  deepellum: { music: 0.65, traffic: 0.22, crowd: 0.4, birds: 0.02, cars: 0.12, chatter: 0.15, clinks: 0.06, beats: 0.35 },
  lowergreenville: { music: 0.6, traffic: 0.25, crowd: 0.35, birds: 0.05, cars: 0.14, chatter: 0.18, clinks: 0.1, beats: 0.12 },
  bishoparts: { music: 0.58, traffic: 0.25, crowd: 0.35, birds: 0.16, cars: 0.12, chatter: 0.13, clinks: 0.05 },
  oaklawn: { music: 0.55, traffic: 0.42, crowd: 0.32, birds: 0.08, cars: 0.25, chatter: 0.13, clinks: 0.05 },
  fairpark: { music: 0.55, traffic: 0.35, crowd: 0.25, birds: 0.22, cars: 0.16, chatter: 0.08 },
  trinitygrove: { music: 0.5, traffic: 0.28, crowd: 0.18, birds: 0.2, cars: 0.14, chatter: 0.06, machine: 0.08 },
  eastdallas: { music: 0.52, traffic: 0.32, crowd: 0.22, birds: 0.25, cars: 0.18, chatter: 0.08 },
  smu: { music: 0.55, traffic: 0.16, crowd: 0.35, birds: 0.25, cars: 0.08, chatter: 0.16 },
  whiterock: { music: 0.42, traffic: 0.07, crowd: 0.07, birds: 0.65, cars: 0.03, chatter: 0.03, water: 0.55, hum: 0.02 },
  prestonhollow: { music: 0.44, traffic: 0.12, crowd: 0.05, birds: 0.45, cars: 0.06, chatter: 0.02, hum: 0.03 },
  highlandpark: { music: 0.45, traffic: 0.14, crowd: 0.06, birds: 0.4, cars: 0.07, chatter: 0.02, hum: 0.03 },
  lakehighlands: { music: 0.46, traffic: 0.14, crowd: 0.08, birds: 0.5, cars: 0.07, chatter: 0.04, hum: 0.03 },
  cedarcrest: { music: 0.44, traffic: 0.18, crowd: 0.08, birds: 0.35, cars: 0.1, chatter: 0.03, machine: 0.06 },
  southdallas: { music: 0.38, traffic: 0.24, crowd: 0.08, birds: 0.14, cars: 0.14, chatter: 0.03, machine: 0.18 },
  lovefield: { music: 0.34, traffic: 0.55, crowd: 0.22, hum: 0.25, humHz: 55, birds: 0, cars: 0.2, chatter: 0.08, machine: 0.12, beeps: 0.05 },
  addison: { music: 0.46, traffic: 0.42, crowd: 0.15, birds: 0.12, cars: 0.28, chatter: 0.05 },
  northpark: { music: 0.46, traffic: 0.42, crowd: 0.2, birds: 0.1, cars: 0.28, chatter: 0.06 },
  richardson: { music: 0.46, traffic: 0.4, crowd: 0.14, birds: 0.12, cars: 0.26, chatter: 0.05 },
  plano: { music: 0.46, traffic: 0.4, crowd: 0.16, birds: 0.1, cars: 0.26, chatter: 0.05 },
}

const PARK = (id: string, name: string) => base(id, name, { music: 0.44, traffic: 0.06, crowd: 0.1, birds: 0.65, cars: 0.02, chatter: 0.05, water: 0.35, hum: 0.02 })

const INTERIORS: Record<string, Partial<AmbientProfile>> = {
  cafe: { music: 0.5, traffic: 0.06, crowd: 0.5, hum: 0.05, birds: 0, cars: 0, chatter: 0.35, clinks: 0.5, machine: 0.06 },
  bar: { music: 0.65, traffic: 0.08, crowd: 0.55, hum: 0.05, birds: 0, cars: 0, chatter: 0.35, clinks: 0.45, beats: 0.55 },
  restaurant: { music: 0.48, traffic: 0.06, crowd: 0.45, hum: 0.05, birds: 0, cars: 0, chatter: 0.32, clinks: 0.4, machine: 0.04 },
  office: { music: 0.42, traffic: 0.04, crowd: 0.16, hum: 0.25, humHz: 60, birds: 0, cars: 0, chatter: 0.14, clinks: 0.06 },
  formal: { music: 0.4, traffic: 0.04, crowd: 0.14, hum: 0.22, humHz: 60, birds: 0, cars: 0, chatter: 0.12, clinks: 0.04 },
  hospital: { music: 0.25, traffic: 0.03, crowd: 0.1, hum: 0.26, humHz: 120, birds: 0, cars: 0, chatter: 0.08, beeps: 0.22 },
  factory: { music: 0.28, traffic: 0.1, crowd: 0.08, hum: 0.35, humHz: 90, birds: 0, cars: 0, chatter: 0.04, machine: 0.55 },
  venue: { music: 0.65, traffic: 0.05, crowd: 0.55, hum: 0.08, birds: 0, cars: 0, chatter: 0.3, clinks: 0.1, beats: 0.5 },
  transit: { music: 0.36, traffic: 0.35, crowd: 0.35, hum: 0.25, humHz: 70, birds: 0, cars: 0, chatter: 0.16, beeps: 0.12, machine: 0.12 },
  shop: { music: 0.5, traffic: 0.03, crowd: 0.2, hum: 0.08, birds: 0, cars: 0, chatter: 0.1, clinks: 0.1 },
  home: { music: 0.5, traffic: 0.02, crowd: 0.02, hum: 0.08, birds: 0.04, cars: 0, chatter: 0, clinks: 0.04 },
  indoor: { music: 0.44, traffic: 0.02, crowd: 0.12, hum: 0.16, birds: 0, cars: 0, chatter: 0.08 },
}

const KIND_PROFILE: Record<string, keyof typeof INTERIORS> = {
  cafe: 'cafe',
  bakery: 'cafe',
  boba: 'cafe',
  dessert: 'cafe',
  bar: 'bar',
  night_club: 'bar',
  restaurant: 'restaurant',
  taqueria: 'restaurant',
  fine_dining: 'restaurant',
  food_court: 'restaurant',
  office: 'office',
  coworking: 'office',
  accelerator: 'office',
  hacker_house: 'office',
  vc_firm: 'formal',
  bank: 'formal',
  exchange: 'formal',
  law_firm: 'formal',
  courthouse: 'formal',
  city_hall: 'formal',
  government: 'formal',
  real_estate: 'formal',
  hospital: 'hospital',
  pharmacy: 'hospital',
  factory: 'factory',
  warehouse: 'factory',
  warehouse_floor: 'factory',
  shipping: 'factory',
  gym: 'venue',
  arena: 'venue',
  stadium: 'venue',
  expo: 'venue',
  expo_hall: 'venue',
  club: 'venue',
  station: 'transit',
  caltrain_station: 'transit',
  transit_center: 'transit',
  shop: 'shop',
  store: 'shop',
  bookstore: 'shop',
  pawn_shop: 'shop',
  apple_store: 'shop',
  market: 'shop',
  grocery: 'shop',
  retail: 'shop',
}

/** The sound profile for the map and tile the player is on. */
export function ambientProfileFor(map: GameMap | null, px = 0, py = 0): AmbientProfile {
  if (!map) return base('dallas', 'Dallas', { traffic: 0.2, birds: 0.2, crowd: 0.06, music: 0.5 })
  if (map.outdoor) {
    const where = `${map.area ?? ''} ${map.name ?? ''}`
    if (/park|lake|trail|greenway|arboretum|garden|plaza/i.test(where)) return PARK(`out:park:${map.id}`, 'A Dallas park')
    if (map.id === 'sf') {
      const d = districtAt(Math.floor(px / TILE), Math.floor(py / TILE))
      if (d) {
        if (d.id === 'whiterock') return PARK('out:whiterock', d.name)
        return base(`out:${d.id}`, d.name, OUTDOOR[d.id] ?? {})
      }
    }
    return base(`out:${map.id}`, map.name || 'Dallas', {})
  }
  const id = map.id ?? ''
  if (id.startsWith('b:')) {
    const b = buildCity().byId.get(id.split(':')[1] ?? '')
    if (b) {
      const kind = KIND_PROFILE[b.kind] ?? 'indoor'
      return base(`in:${b.id}`, `${b.name} · ${b.kind.replace(/_/g, ' ')}`, INTERIORS[kind]!)
    }
  }
  if (id.startsWith('u:')) return base(`in:${id}`, 'Home', INTERIORS.home!)
  const area = `${map.area ?? ''} ${map.name ?? ''}`
  if (/station|transit|platform/i.test(area)) return base(`in:${id}`, map.area ?? map.name, INTERIORS.transit!)
  if (/hospital|clinic/i.test(area)) return base(`in:${id}`, map.area ?? map.name, INTERIORS.hospital!)
  if (/cafe|coffee|bakery/i.test(area)) return base(`in:${id}`, map.area ?? map.name, INTERIORS.cafe!)
  if (/bar|club|lounge/i.test(area)) return base(`in:${id}`, map.area ?? map.name, INTERIORS.bar!)
  if (/office|tower|floor/i.test(area)) return base(`in:${id}`, map.area ?? map.name, INTERIORS.office!)
  return base(`in:${id || 'indoor'}`, map.area ?? map.name ?? 'Inside', INTERIORS.indoor!)
}

// ---------------------------------------------------------------- the game theme

type Section = 'A' | 'B' | 'C'

/** I–V–vi–IV in C: bright, friendly and easy to remember. */
const CHORDS = [
  { root: 36, pool: [72, 74, 76, 79, 81, 84], stab: [60, 64, 67] }, // C
  { root: 43, pool: [71, 74, 76, 79, 81, 83], stab: [59, 62, 67] }, // G
  { root: 45, pool: [69, 72, 74, 76, 79, 81], stab: [57, 60, 64] }, // Am
  { root: 41, pool: [69, 72, 74, 76, 77, 81], stab: [57, 60, 65] }, // F
]

/** 16 bars: A and B trade places with a C bridge so the tune keeps changing. */
const SONG: Section[] = ['A', 'A', 'B', 'A', 'C', 'A', 'B', 'A', 'A', 'B', 'A', 'C', 'B', 'A', 'C', 'B']

/** Each bar is 16 sixteenth steps; numbers pick a note from the chord's pool, null is a rest. */
const MELODY: Record<Section, (number | null)[][]> = {
  A: [
    [0, null, 2, null, 3, null, 2, null, 1, null, 0, 2, 3, null, 4, null],
    [2, null, 3, null, 4, null, 3, 2, null, 1, null, 2, 3, null, 2, null],
    [0, null, 1, 2, null, 3, null, 2, 1, null, 0, null, 2, null, 3, 2],
    [1, null, 2, null, 3, null, 4, 3, 2, null, 3, null, 4, null, 3, 2],
  ],
  B: [
    [3, null, 4, 3, null, 2, null, 4, null, 5, 4, null, 3, null, 2, null],
    [4, null, 3, 2, null, 4, null, 5, 4, null, 2, null, 3, 4, null, 2],
    [2, 3, null, 4, 2, null, 3, null, 4, 5, null, 4, 3, null, 2, null],
    [3, null, 4, null, 5, null, 4, 3, null, 2, null, 1, 2, 3, 4, null],
  ],
  C: [
    [0, 2, 4, 2, 0, 2, 4, 2, 1, 3, 5, 3, 1, 3, 5, 3],
    [1, 3, 5, 3, 1, 3, 5, 3, 2, 4, 5, 4, 2, 4, 5, 4],
    [0, 2, 4, 2, 0, 2, 4, 2, 1, 3, 5, 3, 1, 3, 5, 3],
    [2, null, null, 4, null, null, 3, null, null, 5, null, 4, null, 3, null, 2],
  ],
}

const BASS_STEPS: Record<Section, { step: number; note: number }[]> = {
  A: [{ step: 0, note: 0 }, { step: 2, note: 0 }, { step: 4, note: 7 }, { step: 6, note: 0 }, { step: 8, note: 0 }, { step: 10, note: 12 }, { step: 12, note: 7 }, { step: 14, note: 0 }],
  B: [{ step: 0, note: 0 }, { step: 3, note: 0 }, { step: 4, note: 7 }, { step: 6, note: 0 }, { step: 8, note: 0 }, { step: 10, note: 7 }, { step: 11, note: 12 }, { step: 14, note: 7 }],
  C: [{ step: 0, note: 0 }, { step: 2, note: 0 }, { step: 4, note: 7 }, { step: 6, note: 0 }, { step: 8, note: 0 }, { step: 10, note: 7 }, { step: 12, note: 12 }, { step: 14, note: 7 }],
}

const KICK_STEPS: Record<Section, number[]> = {
  A: [0, 4, 8, 12],
  B: [0, 4, 7, 8, 12, 14],
  C: [0, 4, 8, 12],
}

const SNARE_STEPS = [4, 12]
const STAB_STEPS: Record<Section, number[]> = {
  A: [0, 8],
  B: [0, 6, 10],
  C: [0, 8],
}

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12)

function tempoFor(p: AmbientProfile): number {
  if (/deepellum|bar|venue|club|arena|stadium/.test(p.id)) return 116
  if (/park|whiterock|lakehighlands|residential|prestonhollow|highlandpark|home|hospital/.test(p.id)) return 102
  return 108
}

// ---------------------------------------------------------------- the audio graph

const TICK = 0.35

function readPref(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}

let enabled = readPref()
let ctx: AudioContext | null = null
let master: GainNode | null = null
let musicFilter: BiquadFilterNode | null = null
let musicGain: GainNode | null = null
let trafficFilter: BiquadFilterNode | null = null
let trafficGain: GainNode | null = null
let crowdFilter: BiquadFilterNode | null = null
let crowdGain: GainNode | null = null
let humOsc: OscillatorNode | null = null
let humGain: GainNode | null = null
let white: AudioBuffer | null = null
let brown: AudioBuffer | null = null
let timer: ReturnType<typeof setInterval> | null = null
let musicTimer: ReturnType<typeof setInterval> | null = null
let nextMusicAt = 0
let musicStep = 0
let current: AmbientProfile | null = null
let started = false
let gesturesBound = false

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches
}

/** Plays one silent sample right inside a user tap/click. Mobile browsers (iOS Safari, in-app
 *  browsers) use this to mark the audio context as unlocked. */
function ping(a: AudioContext): void {
  try {
    const b = a.createBuffer(1, 1, a.sampleRate)
    const s = a.createBufferSource()
    s.buffer = b
    s.connect(a.destination)
    s.start(0)
  } catch {
    /* no audio */
  }
}

function bindGestures(): void {
  if (gesturesBound || typeof document === 'undefined') return
  gesturesBound = true
  const wake = () => wakeAmbient()
  // Capture on document so every tap, lift, click and key wakes the audio, even when a button
  // stops the event from bubbling. Mobile browsers can differ on which event counts as a gesture,
  // so listen to all of them.
  for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'keydown'] as const) {
    document.addEventListener(ev, wake, { capture: true, passive: true })
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) wakeAmbient()
  })
}

function ensureGraph(): AudioContext | null {
  if (ctx) return ctx
  if (typeof window === 'undefined') return null
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  try {
    ctx = new AC()
    master = ctx.createGain()
    master.gain.value = 0
    master.connect(ctx.destination)
    const sr = ctx.sampleRate
    const len = Math.floor(sr * 4)
    white = ctx.createBuffer(1, len, sr)
    brown = ctx.createBuffer(1, len, sr)
    const wd = white.getChannelData(0)
    const bd = brown.getChannelData(0)
    let last = 0
    for (let i = 0; i < len; i++) {
      const n = Math.random() * 2 - 1
      wd[i] = n
      last = (last + 0.02 * n) / 1.02
      bd[i] = last * 3.2
    }
    // Street rumble: brown noise through a lowpass.
    const ts = ctx.createBufferSource()
    ts.buffer = brown
    ts.loop = true
    trafficFilter = ctx.createBiquadFilter()
    trafficFilter.type = 'lowpass'
    trafficFilter.frequency.value = 320
    trafficFilter.Q.value = 0.4
    trafficGain = ctx.createGain()
    trafficGain.gain.value = 0
    ts.connect(trafficFilter).connect(trafficGain).connect(master)
    ts.start()
    // Crowd murmur: white noise through a bandpass.
    const cs = ctx.createBufferSource()
    cs.buffer = white
    cs.loop = true
    crowdFilter = ctx.createBiquadFilter()
    crowdFilter.type = 'bandpass'
    crowdFilter.frequency.value = 650
    crowdFilter.Q.value = 0.7
    crowdGain = ctx.createGain()
    crowdGain.gain.value = 0
    cs.connect(crowdFilter).connect(crowdGain).connect(master)
    cs.start()
    // Room tone: a quiet low sine.
    humOsc = ctx.createOscillator()
    humOsc.type = 'sine'
    humOsc.frequency.value = 60
    humGain = ctx.createGain()
    humGain.gain.value = 0
    humOsc.connect(humGain).connect(master)
    humOsc.start()
    // Music bus: a gentle lowpass keeps the square lead warm, then the music volume fader.
    musicFilter = ctx.createBiquadFilter()
    musicFilter.type = 'lowpass'
    musicFilter.frequency.value = 2600
    musicFilter.Q.value = 0.4
    musicGain = ctx.createGain()
    musicGain.gain.value = 0
    musicFilter.connect(musicGain).connect(master)
    nextMusicAt = ctx.currentTime + 0.12
    musicStep = 0
    if (!timer) timer = setInterval(tick, TICK * 1000)
    if (!musicTimer) musicTimer = setInterval(scheduleMusic, 25)
    if (current) applyProfile(current)
  } catch {
    ctx = null
    master = null
  }
  return ctx
}

function applyProfile(p: AmbientProfile): void {
  current = p
  if (!ctx || !master || !musicGain || !trafficGain || !crowdGain || !humGain || !humOsc || !trafficFilter || !crowdFilter || !musicFilter) return
  const t = ctx.currentTime
  master.gain.setTargetAtTime(enabled ? 1 : 0, t, 0.2)
  musicGain.gain.setTargetAtTime(p.music * 0.4, t, 0.8)
  musicFilter.frequency.setTargetAtTime(p.music < 0.35 ? 1800 : 3000, t, 0.8)
  trafficGain.gain.setTargetAtTime(p.traffic * 0.34, t, 0.8)
  trafficFilter.frequency.setTargetAtTime(180 + p.traffic * 290, t, 0.8)
  crowdGain.gain.setTargetAtTime(p.crowd * 0.17, t, 0.7)
  crowdFilter.frequency.setTargetAtTime(p.crowd > 0.3 ? 850 : 520, t, 0.8)
  humGain.gain.setTargetAtTime(p.hum * 0.14, t, 0.8)
  humOsc.frequency.setTargetAtTime(p.humHz, t, 0.8)
}

/** Tells the ambient system which place the player is in now. */
export function setAmbientProfile(p: AmbientProfile): void {
  if (current?.id !== p.id) applyProfile(p)
}

// ---------------------------------------------------------------- music voices

function voice(midi: number, when: number, dur: number, type: OscillatorType, vol: number, out: AudioNode | null, slideTo?: number): void {
  if (!ctx || !out) return
  const o = ctx.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(midiHz(midi), when)
  if (slideTo) o.frequency.exponentialRampToValueAtTime(midiHz(slideTo), when + dur)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, when)
  g.gain.exponentialRampToValueAtTime(vol, when + 0.012)
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur)
  o.connect(g).connect(out)
  o.start(when)
  o.stop(when + dur + 0.03)
}

function noiseHit(when: number, dur: number, vol: number, freq: number, type: BiquadFilterType, q: number, out: AudioNode | null): void {
  if (!ctx || !out || !white) return
  const src = ctx.createBufferSource()
  src.buffer = white
  src.loop = true
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.setValueAtTime(freq, when)
  f.Q.value = q
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, when)
  g.gain.exponentialRampToValueAtTime(vol, when + 0.006)
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur)
  src.connect(f).connect(g).connect(out)
  src.start(when)
  src.stop(when + dur + 0.03)
}

function kick(when: number): void {
  if (!ctx || !musicGain) return
  const o = ctx.createOscillator()
  o.type = 'sine'
  o.frequency.setValueAtTime(150, when)
  o.frequency.exponentialRampToValueAtTime(46, when + 0.15)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.36, when)
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.2)
  o.connect(g).connect(musicGain)
  o.start(when)
  o.stop(when + 0.22)
}

function snare(when: number, vol = 0.2): void {
  if (!ctx || !musicGain) return
  noiseHit(when, 0.11, vol, 1900, 'bandpass', 0.7, musicGain)
  voice(54, when, 0.08, 'triangle', vol * 0.35, musicGain, 47)
}

function hat(when: number, open = false): void {
  if (!ctx || !musicGain) return
  noiseHit(when, open ? 0.13 : 0.035, open ? 0.055 : 0.045, 7500, 'highpass', 0.7, musicGain)
}

function scheduleStep(step: number, when: number, dur: number): void {
  const p = current
  if (!p || !musicFilter || !musicGain) return
  const bar = Math.floor(step / 16) % SONG.length
  const s = step % 16
  const chordIndex = bar % 4
  const chord = CHORDS[chordIndex]!
  const section = SONG[bar]!
  const energy = Math.max(0.35, Math.min(1, p.music * 1.5))
  const leadType: OscillatorType = /cafe|park|home|whiterock|lakehighlands|prestonhollow|highlandpark|hospital/.test(p.id) ? 'triangle' : 'square'
  const leadVol = (section === 'C' ? 0.095 : 0.13) * (0.75 + energy * 0.35)

  // Drums.
  if (KICK_STEPS[section].includes(s)) kick(when)
  if (s === 0 || s === 8) hat(when, false)
  if (s % 2 === 0) hat(when, s === 14 && bar % 4 === 3)
  if (SNARE_STEPS.includes(s) && section !== 'C') snare(when, 0.18 * (0.7 + energy * 0.4))
  // A short fill at the end of every eight bars.
  if (bar % 8 === 7 && (s === 13 || s === 15)) snare(when, 0.14)

  // Bass line.
  const b = BASS_STEPS[section].find((x) => x.step === s)
  if (b) voice(chord.root + b.note, when, dur * 1.55, 'triangle', 0.22 * (0.8 + energy * 0.3), musicFilter)

  // Chord stabs give the tune its lift.
  if (STAB_STEPS[section].includes(s)) {
    for (const n of chord.stab) voice(n, when, dur * 1.8, 'triangle', 0.052, musicFilter)
  }

  // Lead melody: pick from this chord's note pool.
  const pick = MELODY[section][chordIndex]![s]
  if (pick !== null && pick !== undefined) {
    const note = chord.pool[pick]!
    const len = dur * (section === 'C' ? 1.15 : 1.7)
    voice(note, when, len, leadType, leadVol, musicFilter)
    // Soft echo on the held notes.
    if (s % 4 === 0) voice(note, when + dur * 1.5, len * 0.9, 'triangle', leadVol * 0.35, musicFilter)
  }
}

function scheduleMusic(): void {
  if (!ctx || !current || !enabled || ctx.state !== 'running') return
  try {
    const now = ctx.currentTime
    if (nextMusicAt < now) nextMusicAt = now + 0.05
    const dur = 60 / (tempoFor(current) * 4)
    while (nextMusicAt < now + 0.14) {
      scheduleStep(musicStep, nextMusicAt, dur)
      nextMusicAt += dur
      musicStep = (musicStep + 1) % (16 * 16)
    }
  } catch {
    /* audio blocked */
  }
}

// ---------------------------------------------------------------- city one-shots

function blip(freq: number, dur: number, type: OscillatorType, vol: number, slide?: number, at = 0): void {
  if (!ctx || !master) return
  const t = ctx.currentTime + at
  const o = ctx.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(freq, t)
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + 0.015)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(master)
  o.start(t)
  o.stop(t + dur + 0.03)
}

function noiseBurst(dur: number, vol: number, freq: number, type: BiquadFilterType = 'bandpass', q = 0.8, sweepTo?: number): void {
  if (!ctx || !master || !white) return
  const t = ctx.currentTime
  const src = ctx.createBufferSource()
  src.buffer = white
  src.loop = true
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.setValueAtTime(freq, t)
  f.Q.value = q
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.06, dur * 0.3))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(f).connect(g).connect(master)
  src.start(t)
  src.stop(t + dur + 0.05)
}

function tick(): void {
  if (!ctx || !current || !enabled || ctx.state !== 'running') return
  const p = current
  const hit = (rate: number) => rate > 0 && Math.random() < rate * TICK
  if (hit(p.birds)) {
    const base = 1900 + Math.random() * 800
    for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++) blip(base + i * 160, 0.07, 'sine', 0.022, base + 650, i * 0.09)
  }
  if (hit(p.cars)) noiseBurst(1.2 + Math.random() * 0.5, 0.035 + Math.random() * 0.025, 520, 'bandpass', 0.5, 170)
  if (hit(p.chatter)) noiseBurst(0.32, 0.022, 460 + Math.random() * 280, 'bandpass', 1.1)
  if (hit(p.clinks)) blip(1700 + Math.random() * 900, 0.09, 'triangle', 0.02)
  if (hit(p.beats * 2.2)) {
    blip(82, 0.22, 'sine', 0.065, 44)
    noiseBurst(0.05, 0.015, 6000, 'highpass', 0.7)
  }
  if (hit(p.beeps)) {
    blip(880, 0.07, 'square', 0.016)
    blip(1040, 0.07, 'square', 0.016, undefined, 0.1)
  }
  if (hit(p.machine)) {
    blip(105, 0.14, 'sine', 0.045, 68)
    noiseBurst(0.16, 0.03, 220, 'lowpass', 1.1)
  }
  if (hit(p.water)) noiseBurst(0.7, 0.018, 900, 'bandpass', 0.4, 1400)
}

// ---------------------------------------------------------------- on, off, start, stop

export const ambientOn = (): boolean => enabled

/** Small status for debugging: whether the audio is on, awake and which place it follows. */
export const ambientState = () => ({ enabled, started, state: ctx?.state ?? 'none', profile: current?.id ?? null })

/** Turns the background music and city sounds on or off, remembered on this device. */
export function setAmbientOn(on: boolean): void {
  enabled = on
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* storage blocked */
  }
  if (on) {
    if (started) wakeAmbient()
    else {
      const a = ensureGraph()
      if (a) {
        if (a.state !== 'running') void a.resume()
        if (current) applyProfile(current)
      }
    }
  } else if (ctx && master) {
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.15)
    setTimeout(() => {
      if (!enabled && ctx?.state === 'running') void ctx.suspend()
    }, 400)
  }
}

/** Creates or wakes the sound inside a real user gesture. Safe to call from any tap or click. */
export function wakeAmbient(): void {
  if (!enabled || !started) return
  const a = ctx ?? ensureGraph()
  if (!a) return
  if (a.state !== 'running') {
    try {
      const p = a.resume()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch {
      /* audio blocked */
    }
  }
  if (current) applyProfile(current)
  ping(a)
}

/** Tries to resume after a phone call, app switch or silent moment. Called by the game's watcher. */
export function resumeAmbient(): void {
  if (!enabled || !started || !ctx) return
  if (ctx.state !== 'running') {
    try {
      const p = ctx.resume()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch {
      /* audio blocked */
    }
  }
  if (current) applyProfile(current)
}

/** Starts the ambient sound in the game (creates it on the first user gesture). */
export function startAmbient(): void {
  started = true
  bindGestures()
  if (!enabled) return
  // Phones and tablets must create the audio context inside a real tap. On desktop we can create
  // it now; the first key or click still unlocks it.
  if (!isTouchDevice()) {
    const a = ensureGraph()
    if (a) {
      if (!timer) timer = setInterval(tick, TICK * 1000)
      if (!musicTimer) musicTimer = setInterval(scheduleMusic, 25)
      if (a.state !== 'running') {
        try {
          const p = a.resume()
          if (p && typeof p.catch === 'function') p.catch(() => {})
        } catch {
          /* audio blocked */
        }
      }
      if (current) applyProfile(current)
    }
  }
}

/** Fades the ambient sound out when the game view closes. */
export function stopAmbient(): void {
  started = false
  if (timer) clearInterval(timer)
  if (musicTimer) clearInterval(musicTimer)
  timer = null
  musicTimer = null
  if (ctx && master) {
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.2)
    setTimeout(() => {
      if (!started && ctx?.state === 'running') void ctx.suspend()
    }, 450)
  }
}
