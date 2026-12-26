// Strava: run clubs that meet at real spots on a weekly game-time schedule (show up at the start,
// run the loop, finish for fitness, kudos, a workout boost and three new contacts), and Midnight Runners:
// every other evening ~100 runners and a speaker crew run a route between real landmarks, stopping
// at each so everyone can talk. The event's timeline is a pure function of the clock and the
// route, so every page and the server agree on where the crowd is.

import { hashStr, rng } from '../src/engine/math'
import { addBoost, boostText, workoutBoost } from '../src/shared/boosts'
import { GAME_HOUR_MS, timeAt, worldTime } from '../src/shared/clock'
import type { MrLive, MrStop, RunnerCard, RunSession, StravaView } from '../src/shared/fta'
import type { Player } from '../src/shared/model'
import { personFromKey } from '../src/worlds/sf/people'
import { type Args, clamp, fail, ok, pf, push, pushAll, type Result, savePf, str, whereIs } from './fta-core'
import { LANDMARKS, landmark, snapOpen } from './fta-places'
import type { World } from './world'

interface Club {
  id: string
  name: string
  spot: string
  /** Weekdays it meets (0 Mon .. 6 Sun) and the hour. */
  days: number[]
  hour: number
  km: number
  pace: string
  size: number
}

export const CLUBS: Club[] = [
  { id: 'zilker', name: 'Klyde Warren Park Run Club', spot: 'zilker_park', days: [6, 2], hour: 8, km: 5, pace: '5:30/km', size: 60 },
  { id: 'shores', name: 'Trinity Greenway Run Club', spot: 'auditorium_shores', days: [2, 4], hour: 18.5, km: 5, pace: '5:45/km', size: 45 },
  { id: 'capitol', name: 'Old Red Run Club', spot: 'capitol', days: [5, 1], hour: 9, km: 6, pace: '5:15/km', size: 35 },
  { id: 'bridge', name: 'Trinity Bridge Sunrise Miles', spot: 'congress_bridge', days: [1, 3], hour: 7, km: 5, pace: '5:00/km', size: 40 },
  { id: 'butler', name: 'Butler Trail Run Club', spot: 'butler_park', days: [0, 3], hour: 18, km: 7, pace: '5:20/km', size: 30 },
  { id: 'mueller', name: 'White Rock Lake Loop', spot: 'mueller_lake', days: [5, 2], hour: 7.5, km: 6, pace: '6:00/km', size: 25 },
  { id: 'soco', name: 'Bishop Arts Run Club', spot: 'south_congress', days: [4, 0], hour: 17.5, km: 5, pace: '5:40/km', size: 50 },
  { id: 'ut', name: 'SMU Campus Loop', spot: 'ut_mall', days: [6, 3], hour: 10, km: 5, pace: '5:50/km', size: 40 },
]

const weekday = (day: number) => ((day % 7) + 8) % 7
/** Joinable from two game hours before the start to four after. */
const EARLY_H = 2
const LATE_H = 4
const NEAR_TILES = 40
const RUN_MS_PER_KM = 9000

function sessionsOn(day: number): RunSession[] {
  const out: RunSession[] = []
  for (const c of CLUBS) {
    if (!c.days.includes(weekday(day))) continue
    const at = timeAt(day, c.hour)
    out.push({ id: `${c.id}:${day}`, club: c.name, kind: 'club', spot: landmark(c.spot), at, label: worldTime(at).label, km: c.km, pace: c.pace, size: c.size })
  }
  if (isMrDay(day)) {
    const route = MR_ROUTES[mrRouteIndex(day)]!
    const at = timeAt(day, MR_HOUR)
    out.push({ id: `mr:${day}`, club: `Midnight Runners: ${route.name}`, kind: 'midnight', spot: landmark(route.stops[0]!), at, label: worldTime(at).label, km: routeKm(route.stops), pace: 'party pace', size: MR_RUNNERS })
  }
  return out
}

/** The next sessions, starting with any still joinable. */
export function schedule(now: number, n = 12): RunSession[] {
  const today = worldTime(now).day
  const out: RunSession[] = []
  for (let d = today - 1; d <= today + 4 && out.length < n * 2; d++) out.push(...sessionsOn(d).filter((s) => s.at + LATE_H * GAME_HOUR_MS > now))
  return out.sort((a, b) => a.at - b.at).slice(0, n)
}

export function stravaView(w: World, p: Player): StravaView {
  const st = pf(w, p).strava
  return { fitness: Math.round(st.fitness), km: Math.round(st.km * 10) / 10, runs: st.runs, kudos: st.kudos, schedule: schedule(Date.now()), active: st.active ? { session: st.active.session, name: st.active.name, route: st.active.route, endsAt: st.active.endsAt, km: st.active.km } : null, log: st.log.slice(-10) }
}

const pushStrava = (w: World, p: Player) => push(w, p, { k: 'strava', strava: stravaView(w, p) })

/** A loop around a club's spot (tiles, 8 m each), snapped to open tiles. */
function loopRoute(spot: string, km: number, seed: string): [number, number][] {
  const [, sx, sy] = LANDMARKS[spot] ?? LANDMARKS.ferry_building!
  const rad = Math.min(80, (km * 1000) / 8 / (2 * Math.PI))
  const turn = rng(hashStr(seed)).range(0, Math.PI)
  const pts: [number, number][] = []
  for (let i = 0; i <= 4; i++) {
    const a = turn + (i / 4) * Math.PI * 2
    pts.push(snapOpen(sx + (Math.cos(a) - Math.cos(turn)) * rad, sy + (Math.sin(a) - Math.sin(turn)) * rad))
  }
  return pts
}

function runnersAt(prefix: string, n: number): RunnerCard[] {
  const out: RunnerCard[] = []
  for (let i = 0; i < n; i++) {
    const key = `${prefix}|${i}`
    const npc = personFromKey(key)!
    out.push({ key, name: npc.name, title: npc.title, look: npc.look })
  }
  return out
}

export function runJoin(w: World, p: Player, args: Args): Result {
  const id = str(args.session, 40)
  const [clubId, dayStr] = id.split(':')
  const club = CLUBS.find((c) => c.id === clubId)
  const day = Number(dayStr)
  if (!club || !Number.isInteger(day) || !club.days.includes(weekday(day))) return fail(clubId === 'mr' ? 'Midnight Runners: use Join on the event.' : 'No such run.')
  const st = pf(w, p).strava
  const now = Date.now()
  const at = timeAt(day, club.hour)
  if (st.active) return fail('Finish the run you’re on first.')
  if (st.done.includes(id)) return fail('You already ran this one.')
  if (now < at - EARLY_H * GAME_HOUR_MS) return fail(`${club.name} meets ${worldTime(at).label}.`)
  if (now > at + LATE_H * GAME_HOUR_MS) return fail('You missed it. Next one’s on the schedule.')
  const spot = landmark(club.spot)
  const here = whereIs(w, p)
  if (Math.hypot(here.x - spot.x, here.y - spot.y) > NEAR_TILES) return fail(`They meet at ${spot.name}. Get there first.`)
  const route = loopRoute(club.spot, club.km, id)
  st.active = { session: id, name: club.name, route, startedAt: now, endsAt: now + club.km * RUN_MS_PER_KM, km: club.km, size: club.size }
  savePf(w, p)
  pushStrava(w, p)
  return ok(`${club.name}: ${club.km} km at ${club.pace}. Stay with the pack.`, { active: stravaView(w, p).active, runners: runnersAt(`rc|${id}`, 8) })
}

export function runFinish(w: World, p: Player): Result {
  const st = pf(w, p).strava
  const a = st.active
  if (!a) return fail('You’re not on a run.')
  const now = Date.now()
  if (now < a.endsAt - 2000) return fail('Keep going, you’re not done.')
  const end = a.route[a.route.length - 1]!
  const here = whereIs(w, p)
  if (Math.hypot(here.x - end[0], here.y - end[1]) > NEAR_TILES * 1.5) return fail('Finish with the group.')
  st.active = null
  st.done = [...st.done, a.session].slice(-30)
  const r = rng(hashStr(`${a.session}|${p.id}`))
  const kudos = Math.round(a.size * r.range(0.1, 0.4))
  st.runs++
  st.km += a.km
  st.kudos += kudos
  st.fitness = clamp(st.fitness + a.km * 0.8 * (1 - st.fitness / 120), 0, 100)
  st.log.push({ name: a.name, km: a.km, at: now, kudos })
  if (st.log.length > 30) st.log.shift()
  const boost = boostText(addBoost(p, workoutBoost(now), now), now)
  p.xp.charisma += 10
  p.xp.leadership += 4
  const met = runnersAt(`rc|${a.session}`, 8).slice(0, 3)
  const day = worldTime(now).day
  for (const m of met) if (!p.contacts.some((c) => c.key === m.key)) p.contacts.push({ key: m.key, name: m.name, role: m.title, where: a.name, met: day })
  if (p.contacts.length > 200) p.contacts.splice(0, p.contacts.length - 200)
  pf(w, p).x.followers += Math.round(kudos / 3)
  p.stats.runs = (p.stats.runs ?? 0) + 1
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushStrava(w, p)
  return ok(`${a.km} km done: ${boost}. ${kudos} kudos. You met ${met.map((m) => m.name.split(' ')[0]).join(', ')}.`, { strava: stravaView(w, p), met })
}

export function runQuit(w: World, p: Player): Result {
  const st = pf(w, p).strava
  st.active = null
  savePf(w, p)
  pushStrava(w, p)
  return ok('Run stopped.')
}

// ---------------------------------------------------------------- Midnight Runners

const MR_HOUR = 18
const MR_GATHER_H = 4
const MR_RUNNERS = 100
const MR_CROWD = 10
/** The crowd's pace in tiles per second: a brisk walk keeps up, a sprint passes them. */
const MR_SPEED = 6.5
const MR_HOLD_MS = 35_000
const MR_TAIL_MS = 30_000
const NEAR_STOP = 30

export const MR_ROUTES: { name: string; stops: string[] }[] = [
  { name: 'Old Red to the Lake', stops: ['capitol', 'republic_square', 'city_hall', 'auditorium_shores', 'butler_park', 'zilker_park'] },
  { name: 'Bishop Arts to Old East Dallas', stops: ['south_congress', 'continental_club', 'congress_bridge', 'rainey', 'east_sixth', 'mueller_lake'] },
  { name: 'Campus to Old Red Courthouse', stops: ['ut_mall', 'ut_tower', 'hall_of_justice', 'capitol', 'republic_square', 'city_hall'] },
]
const PLAYLIST = ['Warehouse house set', 'Texas country classics', '2000s pop-punk', 'Drum and bass sprint', 'Disco edits', 'Afrobeats warm-down']

// play: a dev-only start time (server/play-dev.ts `dev_mr_now`, refused in production).
let devStart: { day: number; at: number } | null = null
export function mrDevStart(at: number): void {
  devStart = { day: worldTime(at).day, at }
  timelines.clear()
  lastPhase = ''
}

/** Fridays, as the Calendar lists it (events.ts). */
const isMrDay = (day: number) => ((day % 7) + 8) % 7 === 4 || devStart?.day === day
const mrRouteIndex = (day: number) => Math.floor(day / 7) % MR_ROUTES.length

function routeKm(stops: string[]): number {
  let m = 0
  for (let i = 1; i < stops.length; i++) {
    const [, x1, y1] = LANDMARKS[stops[i - 1]!]!
    const [, x2, y2] = LANDMARKS[stops[i]!]!
    m += Math.hypot(x2 - x1, y2 - y1) * 8
  }
  return Math.round(m / 100) / 10
}

interface Timeline {
  id: string
  day: number
  name: string
  stops: MrStop[]
  startAt: number
  /** For each stop i > 0: arrive and leave (ms). */
  arrive: number[]
  leave: number[]
  endAt: number
}

const timelines = new Map<number, Timeline>()

function timeline(day: number): Timeline {
  const hit = timelines.get(day)
  if (hit) return hit
  const route = MR_ROUTES[mrRouteIndex(day)]!
  const id = `mr${day}`
  const stops = route.stops.map((s, i) => {
    const pl = landmark(s)
    return { name: pl.name, x: pl.x, y: pl.y, crowd: runnersAt(`mr|${id}|${i}`, MR_CROWD) }
  })
  const startAt = devStart?.day === day ? devStart.at : timeAt(day, MR_HOUR) // play: dev start
  const arrive = [startAt]
  const leave = [startAt]
  for (let i = 1; i < stops.length; i++) {
    const legMs = clamp((Math.hypot(stops[i]!.x - stops[i - 1]!.x, stops[i]!.y - stops[i - 1]!.y) / MR_SPEED) * 1000, 12_000, 60_000)
    arrive.push(leave[i - 1]! + legMs)
    leave.push(arrive[i]! + (i === stops.length - 1 ? 0 : MR_HOLD_MS))
  }
  const t: Timeline = { id, day, name: route.name, stops, startAt, arrive, leave, endAt: leave[leave.length - 1]! }
  timelines.set(day, t)
  if (timelines.size > 8) timelines.delete(timelines.keys().next().value!)
  return t
}

/** Builds the recent and next events' timelines at startup, so the first ticks only read them. */
export function warmRuns(now = Date.now()): void {
  const today = worldTime(now).day
  for (let d = today - 2; d <= today + 1; d++) if (isMrDay(d)) timeline(d)
}

/** The event that's live now (gathering through a short tail after the finish), if any. */
function liveTimeline(now: number): Timeline | null {
  const today = worldTime(now).day
  const dev = devStart && timeline(devStart.day) // play: a dev run wins while it's on
  if (dev && now >= dev.startAt - MR_GATHER_H * GAME_HOUR_MS && now <= dev.endAt + MR_TAIL_MS) return dev
  for (let d = today - 2; d <= today; d++) {
    if (!isMrDay(d)) continue
    const t = timeline(d)
    if (now >= t.startAt - MR_GATHER_H * GAME_HOUR_MS && now <= t.endAt + MR_TAIL_MS) return t
  }
  return null
}

export function mrLive(now: number): MrLive | null {
  const t = liveTimeline(now)
  if (!t) return null
  const base = { id: t.id, name: `Midnight Runners: ${t.name}`, startAt: t.startAt, stops: t.stops, runners: MR_RUNNERS, seed: t.id, playlist: PLAYLIST }
  const last = t.stops.length - 1
  if (now < t.startAt) return { ...base, phase: 'gathering', stop: 0, leg: null, holdUntil: t.startAt, msg: `Midnight Runners meets at ${t.stops[0]!.name}. Speakers on at ${worldTime(t.startAt).label}.` }
  if (now >= t.endAt) return { ...base, phase: 'finished', stop: last, leg: null, holdUntil: 0, msg: `Finished at ${t.stops[last]!.name}. ${routeKm(MR_ROUTES[mrRouteIndex(t.day)]!.stops)} km with ${MR_RUNNERS} runners. See you next time.` }
  for (let i = 1; i <= last; i++) {
    if (now < t.arrive[i]!) {
      const a = t.stops[i - 1]!
      const b = t.stops[i]!
      return { ...base, phase: 'running', stop: i, leg: { from: [a.x, a.y], to: [b.x, b.y], t0: t.leave[i - 1]!, t1: t.arrive[i]! }, holdUntil: 0, msg: `Running to ${b.name}. Now playing: ${PLAYLIST[i % PLAYLIST.length]}.` }
    }
    if (now < t.leave[i]!) return { ...base, phase: 'stop', stop: i, leg: null, holdUntil: t.leave[i]!, msg: `Stop ${i}: ${t.stops[i]!.name}. Catch your breath and say hi.` }
  }
  return { ...base, phase: 'finished', stop: last, leg: null, holdUntil: 0, msg: 'Finished.' }
}

export function mrJoin(w: World, p: Player): Result {
  const live = mrLive(Date.now())
  if (!live || live.phase === 'finished') return fail(`No run on right now. Next: ${schedule(Date.now()).find((s) => s.kind === 'midnight')?.label ?? 'soon'}.`)
  const st = pf(w, p).strava
  if (st.mr?.event !== live.id) st.mr = { event: live.id, checkins: [], talked: 0 }
  savePf(w, p)
  const checked = mrCheckin(w, p)
  return ok(`You’re running with Midnight Runners. ${live.msg}`, { mr: live, checkins: checked.ok ? (checked.data as { checkins: number[] }).checkins : st.mr.checkins })
}

/** The player is at the crowd's stop: it counts toward the finish. */
export function mrCheckin(w: World, p: Player): Result {
  const live = mrLive(Date.now())
  const st = pf(w, p).strava
  if (!live || !st.mr || st.mr.event !== live.id) return fail('Join the run first.')
  const i = live.phase === 'running' ? -1 : live.stop
  const stop = live.stops[i]
  if (!stop) return fail('The crowd is still running. Catch them at the next stop.')
  const here = whereIs(w, p)
  if (Math.hypot(here.x - stop.x, here.y - stop.y) > NEAR_STOP) return fail(`The crowd is at ${stop.name}.`)
  if (!st.mr.checkins.includes(i)) st.mr.checkins.push(i)
  savePf(w, p)
  if (live.phase === 'finished') return mrFinish(w, p)
  return ok(`Checked in at ${stop.name}.`, { checkins: st.mr.checkins, crowd: stop.crowd })
}

function mrFinish(w: World, p: Player): Result {
  const st = pf(w, p).strava
  const mr = st.mr
  if (!mr) return fail('Join the run first.')
  st.mr = null
  const n = mr.checkins.length
  if (n < 2) {
    savePf(w, p)
    return ok('You drifted off before the finish. Next time, stay with the speakers.')
  }
  const day = Number(mr.event.slice(2))
  const route = MR_ROUTES[mrRouteIndex(day)]!
  const km = Math.round(routeKm(route.stops) * (n / route.stops.length) * 10) / 10
  const kudos = 10 * n + (hashStr(`${mr.event}|${p.id}`) % 25)
  st.runs++
  st.km += km
  st.kudos += kudos
  st.fitness = clamp(st.fitness + 4 * n * (1 - st.fitness / 120), 0, 100)
  st.log.push({ name: `Midnight Runners: ${route.name}`, km, at: Date.now(), kudos })
  if (st.log.length > 30) st.log.shift()
  const boost = boostText(addBoost(p, workoutBoost(Date.now()), Date.now()), Date.now())
  p.xp.charisma += 20
  pf(w, p).x.followers += Math.round(kudos / 2)
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushStrava(w, p)
  return ok(`Midnight Runners done: ${km} km, ${n} stops, ${kudos} kudos. ${boost}.`, { strava: stravaView(w, p) })
}

export function mrLeave(w: World, p: Player): Result {
  pf(w, p).strava.mr = null
  savePf(w, p)
  return ok('You peel off from the crowd.')
}

/** Resolves a crowd key only while that event is on (or just ended). */
export function mrPersonLive(key: string, now: number): boolean {
  const live = mrLive(now)
  return !!live && key.startsWith(`mr|${live.id}|`)
}

let lastPhase = ''

/** Every second: tells everyone when the crowd sets off, arrives or finishes; finishes joined players. */
export function runsTick(w: World, now: number): void {
  // Tomorrow's route is laid out a day ahead, one small build, never in the tick that needs it.
  const next = worldTime(now).day + 1
  if (isMrDay(next) && !timelines.has(next)) timeline(next)
  const live = mrLive(now)
  const phase = live ? `${live.id}|${live.phase}|${live.stop}` : ''
  if (phase === lastPhase) return
  lastPhase = phase
  pushAll(w, { k: 'mr', mr: live })
  if (live?.phase === 'finished')
    for (const id of w.online.keys()) {
      const p = w.players.get(id)
      if (!p || pf(w, p).strava.mr?.event !== live.id) continue
      // Finishing near the last stop counts as a check-in there.
      const checked = mrCheckin(w, p)
      const res = pf(w, p).strava.mr ? mrFinish(w, p) : checked
      if (res.msg) w.toast(p, res.msg, 'good')
    }
}
