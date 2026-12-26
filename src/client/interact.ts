// Street play on the page, and the one object game.ts calls into (`play`, every hook marked
// `// play:` there): knocking on doors, breaking in (a door's rows from doorActions, shown in the
// door's picker under the places inside; the minigames, alarms, guards), taking what's inside, carrying lobby furniture out (slower, the piece
// over your head) to drop or place at home, the pawn shop, plus the employees walking the city
// (walkers.ts), Midnight Runners (runners.ts), finds and events (discover.ts), gigs, quick theft
// (steal.ts) and the Dallas Farmers Market (market.ts).
import { type Actor, makeActor, moveActor, say, tileOf } from '../engine/actors'
import { pixToCanvas, type Canvas } from '../engine/art/canvas'
import type { Extra } from '../engine/render'
import { randomLook } from '../engine/art/people'
import { Pix } from '../engine/art/pix'
import { hash01, hashStr, rng } from '../engine/math'
import { Cell, DIRS, type Door, type GameMap, TILE } from '../engine/types'
import type { CrimeView } from '../shared/fta'
import { worldTime } from '../shared/clock'
import { type BreakMethod, breakRule, FINDS, findSpot, isFence, lockedNow, lockPins, lootSpots, type PlayPush, safeRounds } from '../shared/play'
import type { Building } from '../worlds/sf/city'
import { entryOptions, getMap, streetExit } from '../worlds/sf/maps'
import type { NpcProfile } from '../worlds/sf/npcs'
import { objectKind } from '../worlds/sf/objects'
import { personFromKey } from '../worlds/sf/people'
import { buildingById } from '../worlds/sf/regions'
import { discover } from './discover'
import { heist } from './heist'
import { market } from './market'
import type { Game, Interaction } from './game'
import { net } from './net'
import { midnightRunners } from './runners'
import { steal } from './steal'
import { getUi, setUi, toast } from './store'
import { gigs, startGig } from './ui/play/gigs'
import { sfx } from './ui/play/sound'
import { entryUi } from './ui/EntryPicker'
import { type DoorRow, getPlay, setPlay } from './ui/play/state'
import { walkers } from './walkers'
import { rivalFolk } from './rivalfolk' // fta: rival founders in the world

let game: Game | null = null
let crime: CrimeView | null = null

net.on((m) => {
  if (m.t === 'ext' && m.ns === 'play') onPush(m.data as PlayPush)
  else if (m.t === 'fta' && m.m.k === 'state') crime = m.m.s.crime
  else if (m.t === 'fta' && m.m.k === 'crime') crime = m.m.crime
})

function onPush(m: PlayPush): void {
  if (m.k === 'state') setPlay({ view: m.s })
  else if (m.k === 'found') setPlay({ found: { name: m.name, line: m.line, reward: m.reward, found: m.found, total: m.total, at: Date.now() } })
  else if (m.k === 'paid') setPlay({ paid: { title: m.title, lines: m.lines, at: Date.now() } })
}

// ---------------------------------------------------------------- the place card

export interface DoorState {
  hour: number
  /** Lockpicking level, 0..5. */
  level: number
  /** Where the player is standing: the street door, the back door or the side window. */
  at: 'front' | 'back' | 'window'
  /** Knocked here today already. */
  knocked: boolean
  /** Broken in already and still inside the window. */
  entry: boolean
}

/**
 * What you can do at a place's door, as rows for its card: Knock, Pick the lock, Jimmy the back
 * door, Climb in the window, Smash a window, Leave. Pure: the rows' run() calls back here.
 */
export function doorActions(b: Building, st: DoorState): DoorRow[] {
  const rows: DoorRow[] = []
  const locked = lockedNow(b, st.hour)
  if (st.entry) rows.push({ id: 'enter', title: 'Slip back inside', sub: 'You got in earlier', chip: 'quiet', run: () => act(b, 'enter', st.at) })
  if (b.residential && st.at === 'front')
    rows.push({ id: 'knock', title: b.kind === 'apartments' ? 'Buzz a neighbour' : 'Knock', sub: 'See who answers', locked: st.knocked ? 'Knocked today' : undefined, chip: 'friendly', run: () => act(b, 'knock', st.at) })
  const ways: [BreakMethod, string, string, string][] = [
    ['pick', 'Pick the lock', st.at === 'front' ? `${lockPins(b.security ?? 2)} pins` : 'At the front door', '5s · quiet'],
    ['jimmy', 'Jimmy the back door', st.at === 'back' ? 'Pry it open' : 'Round the back', '3s · some noise'],
    ['window', 'Climb in the window', st.at === 'window' ? 'Slide it up' : 'Round the side or back', '4s · quiet'],
    ['smash', 'Smash a window', 'Fast, and everyone hears', 'instant · loud'],
  ]
  for (const [m, title, sub, chip] of ways) {
    const rule = breakRule(m, b, st.level)
    const why = !locked ? 'Open now' : rule.reason
    rows.push({ id: m, title, sub, chip, locked: why, run: () => act(b, m, st.at) })
  }
  rows.push({ id: 'leave', title: 'Leave', sub: 'Walk away', run: () => entryUi.close() })
  return rows
}

/** What each spot offers: a window is climbed or smashed, a back door jimmied; the street door, everything. */
const AT_WINDOW = new Set(['enter', 'window', 'smash', 'leave'])
const AT_BACK = new Set(['enter', 'jimmy', 'leave'])

/** The rows worth showing at a spot: only what that spot offers, nothing that isn't there. */
function wayRows(b: Building, at: DoorState['at']): DoorRow[] {
  const rows = doorActions(b, doorState(b, at))
  if (at === 'window') return rows.filter((r) => AT_WINDOW.has(r.id))
  if (at === 'back') return rows.filter((r) => AT_BACK.has(r.id))
  return rows.filter((r) => r.locked !== 'Open now' && r.locked !== 'No back door' && r.locked !== 'No side window')
}

/** Whether a spot has anything to do now: locked, and at least one way in that isn't. */
function wayOpen(b: Building, at: DoorState['at']): boolean {
  return lockedNow(b, worldTime(net.now()).hour) && wayRows(b, at).some((r) => r.id !== 'leave' && !r.locked)
}

function doorState(b: Building, at: DoorState['at']): DoorState {
  const v = getPlay().view
  const t = worldTime(net.now())
  return { hour: t.hour, level: v?.lockLevel ?? 0, at, knocked: knockedToday.has(`${b.id}:${t.day}`), entry: !!v?.entries.some((e) => e.building === b.id && e.until > net.now()) }
}

const hourLabel = (h: number) => {
  const hh = ((Math.floor(h) % 24) + 24) % 24
  return hh === 0 ? 'midnight' : hh === 12 ? 'noon' : `${hh % 12} ${hh < 12 ? 'am' : 'pm'}`
}

/** Opens the door's picker for a building's front door, back door or window, with just its rows. */
export function openCard(b: Building, at: DoorState['at']): void {
  if (!game || (at !== 'front' && !wayOpen(b, at))) return
  game.me.moving = false
  const sec = b.security ?? 2
  const t = worldTime(net.now())
  const closed = !b.residential && lockedNow(b, t.hour)
  entryUi.open({
    title: b.name || b.address || 'A building',
    subtitle: [at === 'back' ? 'Back door' : at === 'window' ? 'Window' : b.district, `Security ${sec}`, closed ? (b.hours ? `Closed · opens ${hourLabel(b.hours[0])}` : 'Closed') : ''].filter(Boolean).join(' · '),
    options: [],
    rows: wayRows(b, at),
    building: b,
    go: () => entryUi.close(),
    close: () => entryUi.close(),
  })
}

const knockedToday = new Set<string>()

function act(b: Building, id: string, at: DoorState['at']): void {
  entryUi.close()
  if (id === 'knock') return void knock(b)
  if (id === 'enter') return enterBroken(b, `b:${b.id}:0`, false, false)
  const m = id as BreakMethod
  if (m === 'jimmy' && at !== 'back') return guideTo(b.backDoor, 'The back door is marked. Go round.')
  if (m === 'window' && at !== 'window') return guideTo(b.window, 'The side window is marked.')
  if (m === 'pick' && at !== 'front') return guideTo(b.door ?? undefined, 'The front door is marked.')
  const sec = b.security ?? 2
  const level = getPlay().view?.lockLevel ?? 0
  if (m === 'pick') setPlay({ game: { kind: 'lock', security: sec, level, done: (s) => finishGame(b, m, s) } })
  else if (m === 'window') setPlay({ game: { kind: 'window', security: sec, done: (s) => finishGame(b, m, s) } })
  else if (m === 'jimmy') setPlay({ game: { kind: 'jimmy', secs: breakRule(m, b, level).secs, done: (s) => finishGame(b, m, s) } })
  else void tryBreak(b, m, 1)
}

function finishGame(b: Building, m: BreakMethod, score: number): void {
  setPlay({ game: null })
  if (score < 0) return
  void tryBreak(b, m, score)
}

let marker: { x: number; y: number; until: number } | null = null
function guideTo(t: { x: number; y: number } | undefined, msg: string): void {
  if (!t) return
  marker = { x: t.x, y: t.y, until: performance.now() + 20_000 }
  toast(msg, 'info')
}

async function tryBreak(b: Building, m: BreakMethod, score: number): Promise<void> {
  const rule = breakRule(m, b, getPlay().view?.lockLevel ?? 0)
  const r = await net.act('break_in', { building: b.id, method: m, result: score, witnesses: witnesses(rule.noise) })
  if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  const d = r.data as { enter?: string; alarm?: boolean; guard?: boolean } | undefined
  if (!r.ok || !d?.enter) return sfx.miss()
  if (m === 'smash') ((shake = performance.now()), sfx.smash())
  else sfx.open()
  enterBroken(b, d.enter, !!d.alarm, !!d.guard)
}

/** Goes in through the way you broke: the lights are off, nobody's at work, maybe a guard. */
export function enterBroken(b: Building, mapId: string, alarm: boolean, guard: boolean): void {
  const g = game
  if (!g) return
  const m = getMap(mapId, g.ctx)
  if (!m) return
  const t = worldTime(net.now())
  const keep = m.npcs
  const home = b.residential && t.hour >= 8 && t.hour < 21
  m.npcs = home ? keep?.slice(0, 1) : []
  g.enter(mapId)
  m.npcs = keep
  // Someone's home: they see you come in.
  const there = home ? g.npcsHere()[0] : undefined
  if (there) {
    say(there, 'Hey! Who are you? Get out!', performance.now(), 4)
    void net.act('crime', { kind: 'trespass', witnesses: 1 }).then((r) => {
      const seen = (r.data as { response?: string } | undefined)?.response
      toast(!seen || seen === 'none' ? 'Someone’s home, and they saw you.' : (r.msg ?? 'They saw you.'), 'bad')
    })
  }
  inside = { building: b.id, map: mapId, alarm, guard: null, guardAt: guard ? performance.now() + 3500 : 0, spots: null }
  if (alarm) sfx.alarm()
}

/** People who'd see or hear it: strangers and players within `noise` tiles. */
function witnesses(noise: number): number {
  const g = game
  if (!g) return 0
  // drive: the game counts strangers and players (game.witnessesAt, shared with car theft); add this module's people.
  let n = g.witnessesAt(g.me.x, g.me.y, noise).count
  const r = noise * TILE
  for (const a of discover.actors()) if (Math.hypot(a.x - g.me.x, a.y - g.me.y) < r) n++
  return n
}

/** The game's own strangers and the other players here. */
const gameNpcs = (g: Game): Actor[] => [...g.npcsHere(), ...g.peersHere()]

// ---------------------------------------------------------------- knocking

let resident: { actor: Actor; building: string; until: number } | null = null

async function knock(b: Building): Promise<void> {
  const g = game
  if (!g?.map.outdoor || !b.door) return
  const r = await net.act('knock', { building: b.id })
  knockedToday.add(`${b.id}:${worldTime(net.now()).day}`)
  if (!r.ok) return void (r.msg && toast(r.msg, 'bad'))
  const d = r.data as { outcome: string; key?: string; line: string; situation?: string; enter?: string; sold?: number }
  const now = performance.now()
  if (d.outcome === 'away' || !d.key) return void say(g.me, d.line, now, 3)
  const npc = personFromKey(d.key)
  if (!npc) return
  // They step out onto the doorstep; you stand a step back, facing them.
  const e = streetExit(b)
  const out = { x: e.x - b.door.x, y: e.y - b.door.y }
  const a = makeActor(d.key, npc.name, npc.look, e.x * TILE + 16, e.y * TILE + 20)
  a.dir = (out.y > 0 ? 0 : out.y < 0 ? 3 : out.x > 0 ? 2 : 1) as Actor['dir']
  a.tag = npc.name.split(' ')[0]
  a.tagColor = '#ffe9a8'
  const [sx, sy] = [e.x + out.x, e.y + out.y]
  if (g.map.cells[sy * g.map.w + sx] === Cell.Open) {
    g.me.x = sx * TILE + 16
    g.me.y = sy * TILE + 20
    g.me.path = undefined
  } else moveActor(g.map, g.me, out.x * TILE, out.y * TILE)
  g.me.dir = (out.y > 0 ? 3 : out.y < 0 ? 0 : out.x > 0 ? 1 : 2) as Actor['dir']
  a.data = { spawn: { key: d.key, x: b.door.x, y: b.door.y, role: npc.role, still: true }, homeX: b.door.x, homeY: b.door.y, next: 0, talking: false, situation: d.situation }
  resident = { actor: a, building: b.id, until: now + (d.outcome === 'slam' || d.outcome === 'cops' ? 2200 : 60_000) }
  say(a, d.line, now, 4)
  if (r.msg) toast(r.msg, d.outcome === 'cops' ? 'bad' : 'good')
  if (d.outcome === 'slam' || d.outcome === 'cops') return sfx.miss()
  if (d.sold) sfx.cash()
  if (d.outcome === 'invite' && d.enter) {
    const to = d.enter
    setTimeout(() => {
      resident = null
      if (game?.map.outdoor) game.enter(to)
    }, 1400)
    return
  }
  if (d.outcome === 'hire') toast(`${npc.name.split(' ')[0]} is open to work. Ask them to join.`, 'good')
  setTimeout(() => {
    if (resident?.actor !== a || !game) return
    game.openDialog(a, d.situation)
    // Without a model they open with their own line instead of a shrug.
    const dlg = getUi().dialog
    if (dlg?.key === a.id && !getUi().ai) setUi({ dialog: { ...dlg, turns: [{ who: 'npc', text: d.line }] } })
  }, 700)
}

// ---------------------------------------------------------------- inside a place you broke into

let inside: { building: string; map: string; alarm: boolean; guard: Actor | null; guardAt: number; spots: { i: number; x: number; y: number }[] | null } | null = null
let lastAlarm = 0

/** Where today's loot sits in this room: open floor, near the furniture, away from the door. */
function spotsIn(map: GameMap, b: Building, day: number): { i: number; x: number; y: number }[] {
  const list = lootSpots(b, day)
  const exit = map.doors.find((d) => d.kind === 'exit')
  const open: [number, number][] = []
  for (let y = 3; y < map.h - 1; y++)
    for (let x = 1; x < map.w - 1; x++) {
      if (map.cells[y * map.w + x] !== Cell.Open) continue
      if (exit && Math.hypot(exit.x - x, exit.y - y) < 3) continue
      if (map.doors.some((d) => d.x === x && d.y === y)) continue
      const byThing = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => map.cells[(y + dy!) * map.w + x + dx!] === Cell.Solid)
      open.push([x, y])
      if (byThing) open.push([x, y], [x, y])
    }
  const r = rng(hashStr(`spots|${b.id}|${day}`))
  const out: { i: number; x: number; y: number }[] = []
  const used = new Set<string>()
  for (const s of list) {
    for (let tries = 0; tries < 40 && open.length; tries++) {
      const [x, y] = r.pick(open)
      if ([...used].some((u) => Math.hypot(Number(u.split(',')[0]) - x, Number(u.split(',')[1]) - y) < 2)) continue
      used.add(`${x},${y}`)
      out.push({ i: s.i, x, y })
      break
    }
  }
  return out
}

function updateInside(g: Game, dt: number, now: number): void {
  if (!inside) return
  if (g.map.id !== inside.map) {
    inside = null
    if (getPlay().alarm) setPlay({ alarm: false })
    return
  }
  const b = buildingById(inside.building)
  if (!b) return
  if (!inside.spots) inside.spots = spotsIn(g.map, b, worldTime(net.now()).day)
  if (inside.alarm !== getPlay().alarm) setPlay({ alarm: inside.alarm })
  if (inside.alarm && now - lastAlarm > 2400) {
    lastAlarm = now
    sfx.alarm()
  }
  // The guard comes for you, slower than you run.
  if (inside.guardAt && !inside.guard && now > inside.guardAt) {
    // From the far side of the room.
    let spot: [number, number] | null = null
    let far = 0
    const [px, py] = tileOf(g.me)
    for (let y = 3; y < g.map.h - 1; y++)
      for (let x = 1; x < g.map.w - 1; x++) {
        const d = Math.hypot(x - px, y - py)
        if (d > far && g.map.cells[y * g.map.w + x] === Cell.Open) ((far = d), (spot = [x, y]))
      }
    if (spot) {
      const a = makeActor('guard', 'Security', randomLook(`guard|${inside.building}`, { formal: 1 }), spot[0] * TILE + 16, spot[1] * TILE + 20)
      a.tag = 'Security'
      a.tagColor = '#ff9a9a'
      a.speed = 3.4
      say(a, 'Hey! Stop right there!', now, 3)
      inside.guard = a
    }
  }
  const gd = inside.guard
  if (gd) {
    const dx = g.me.x - gd.x
    const dy = g.me.y - gd.y
    const d = Math.hypot(dx, dy)
    if (d < 18) {
      const id = inside.building
      inside.guard = null
      inside.guardAt = 0
      setPlay({ game: null })
      void net.act('guard_caught', { building: id }).then((r) => {
        if (r.msg) toast(r.msg, 'bad')
        game?.exitToStreet()
      })
      return
    }
    const step = gd.speed * TILE * dt
    const nx = gd.x + (dx / d) * step
    const ny = gd.y + (dy / d) * step
    const ok = (x: number, y: number) => g.map.cells[Math.floor(y / TILE) * g.map.w + Math.floor(x / TILE)] === Cell.Open
    if (ok(nx, gd.y)) gd.x = nx
    if (ok(gd.x, ny)) gd.y = ny
    gd.moving = true
    gd.walk += dt
    gd.dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 3 : 0
  }
}

function lootHere(g: Game): Interaction | null {
  if (!inside?.spots) return null
  const b = buildingById(inside.building)
  if (!b) return null
  const day = worldTime(net.now()).day
  const taken = new Set(getPlay().view?.taken[b.id] ?? [])
  const list = lootSpots(b, day)
  const me = { x: g.me.x / TILE, y: g.me.y / TILE }
  let best: { i: number; x: number; y: number } | null = null
  let bd = 1.5
  for (const s of inside.spots) {
    if (taken.has(s.i)) continue
    const d = Math.hypot(s.x + 0.5 - me.x, s.y + 0.5 - me.y)
    if (d < bd) {
      bd = d
      best = s
    }
  }
  if (!best) return null
  const spot = list[best.i]!
  const i = best.i
  if (spot.kind === 'safe')
    return { label: `Crack ${spot.name.toLowerCase()}`, run: () => setPlay({ game: { kind: 'safe', rounds: safeRounds(b.security ?? 2), done: (s) => crackSafe(b, i, s) } }) }
  return { label: `Take ${spot.name.replace(/^An? /, 'the ').toLowerCase()}`, run: () => void takeLoot(b, i) }
}

async function takeLoot(b: Building, i: number): Promise<void> {
  const r = await net.act('loot', { building: b.id, spot: i })
  if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  if (r.ok) sfx.cash()
}

async function crackSafe(b: Building, i: number, score: number): Promise<void> {
  setPlay({ game: null })
  if (score < 0) return
  const r = await net.act('crack', { building: b.id, spot: i, result: score })
  if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  if (r.ok) sfx.cash()
  else {
    sfx.alarm()
    if (inside) inside.alarm = true
  }
}

/** True while you're inside a place you broke into (its usual place card stays shut). */
export const brokeInto = (map: string) => inside?.map === map

// ---------------------------------------------------------------- carrying furniture

/** Fixtures nobody walks off with, even when they're for sale. */
const NOT_LOOSE = /counter|fridge|stove|toilet|shower|sink|bathtub|rug|server_rack|piano|aquarium|kegerator|meeting_table|ping_pong|desk_pod|monitor_wall|plant_wall|neon_sign|whiteboard|poster|framed_art|mirror|clock|snack_wall|trophy_case|booth|bunk_bed|bed_|wardrobe|sectional/
let dropped: { map: string; x: number; y: number; kind: string; name: string; loot?: string }[] = []

function looseFurniture(g: Game, fx: number, fy: number) {
  if (!g.map.id.startsWith('b:') || inside) return null
  for (const o of g.map.objects) {
    const k = objectKind(o.kind)
    if (!k || k.price === undefined || k.layer === 'floor' || k.tags?.includes('wall') || o.data?.wall || NOT_LOOSE.test(k.id)) continue
    if (k.foot[0] * k.foot[1] > 4 || k.foot[1] > 2) continue
    // Indoors you can reach one tile further up, as for the game's own objects.
    if (fx >= o.x && fx < o.x + k.foot[0] && fy >= o.y && fy <= o.y + k.foot[1]) return { o, k }
  }
  return null
}

async function pickUp(g: Game, o: GameMap['objects'][number]): Promise<void> {
  const k = objectKind(o.kind)!
  const r = await net.act('crime', { kind: 'furniture_theft', item: o.kind, witnesses: witnesses(6), police: g.witnessesAt(g.me.x, g.me.y, 6).police })
  if (!r.ok) return void (r.msg && toast(r.msg, 'bad'))
  const cv = (r.data as { crime?: CrimeView } | undefined)?.crime
  if (cv) crime = cv
  const loot = cv?.loot.filter((l) => l.kind === 'furniture' && l.item === o.kind).pop()
  // Take it off the floor here (and free the tiles it stood on).
  const map = g.map
  map.objects = map.objects.filter((x) => x !== o)
  if (k.solid !== false) for (let y = o.y; y < o.y + k.foot[1]; y++) for (let x = o.x; x < o.x + k.foot[0]; x++) map.cells[y * map.w + x] = Cell.Open
  g.enter(map.id, g.me.x, g.me.y, true)
  setPlay({ carry: { name: k.name, kind: k.id, loot: loot?.id } })
  toast(r.msg ?? `You pick up the ${k.name.toLowerCase()}.`, 'info')
}

function ownUnit(g: Game): boolean {
  const u = g.units.get(g.map.id)
  const p = g.player
  return !!u?.tenant && (u.tenant.id === p.id || (!!p.companyId && u.tenant.companyId === p.companyId))
}

function carryInteraction(g: Game, fx: number, fy: number): Interaction | null {
  const c = getPlay().carry
  if (!c || c.gig) return null
  const name = c.name.toLowerCase()
  if ((g.map.id.startsWith('u:') || g.map.id.startsWith('s:')) && ownUnit(g) && c.loot)
    return {
      label: `Place the ${name} here`,
      run: () =>
        void net.act('loot_place', { id: c.loot, unit: g.map.id, x: fx, y: fy }).then((r) => {
          if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
          if (r.ok) setPlay({ carry: null })
        }),
    }
  const b = g.buildingHere()
  if (b && isFence(b) && c.loot)
    return {
      label: `Sell the ${name} to the pawn shop`,
      run: () =>
        void net.act('fence', { id: c.loot }).then((r) => {
          if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
          if (r.ok) (setPlay({ carry: null }), sfx.cash())
        }),
    }
  return {
    label: `Put the ${name} down`,
    run: () => {
      const [tx, ty] = tileOf(g.me)
      dropped.push({ map: g.map.id, x: tx, y: ty, kind: c.kind, name: c.name, loot: c.loot })
      setPlay({ carry: null })
    },
  }
}

// ---------------------------------------------------------------- back doors and windows

/** Back doors and windows by tile; one tile can be a window of one house and the back door of the next. */
let ways: Map<number, { id: string; at: 'back' | 'window' }[]> | null = null
/** The way in the prompt points at (drawn), and since when the player has stood still. */
let activeWay: { x: number; y: number; at: 'back' | 'window' } | null = null
let stillSince = 0

/** The back door or window at a tile that belongs to this building. */
function wayAt(g: Game, x: number, y: number, building: string): { b: Building; at: 'back' | 'window' } | null {
  const city = g.regionHere()
  if (!city || !g.map.outdoor) return null
  if (!ways) {
    ways = new Map()
    const add = (t: { x: number; y: number }, id: string, at: 'back' | 'window') => {
      const k = t.y * city.w + t.x
      const list = ways!.get(k)
      if (list) list.push({ id, at })
      else ways!.set(k, [{ id, at }])
    }
    for (const b of city.buildings) {
      if (!b.interior) continue
      if (b.backDoor) add(b.backDoor, b.id, 'back')
      if (b.window) add(b.window, b.id, 'window')
    }
  }
  const w = ways.get(y * city.w + x)?.find((e) => e.id === building)
  const b = w ? buildingById(w.id) : undefined
  return b && w ? { b, at: w.at } : null
}

// ---------------------------------------------------------------- talking to play people

function talkable(): Actor[] {
  return [...midnightRunners.people(), ...discover.actors(), ...rivalFolk.actors(), ...(resident ? [resident.actor] : [])]
}

function inFront(g: Game, list: Actor[], reach = 44): Actor | null {
  const ahead = { x: g.me.x + DIRS[g.me.dir]![0]! * 20, y: g.me.y + DIRS[g.me.dir]![1]! * 20 }
  let best: Actor | null = null
  let bd = reach
  for (const a of list) {
    const d = Math.hypot(a.x - ahead.x, a.y - ahead.y)
    if (d < bd) {
      bd = d
      best = a
    }
  }
  return best
}

/** A stranger who could use a hand (about 1 in 14, outdoors). */
const needsHand = (a: Actor) => a.id.startsWith('c|') && hash01(hashStr(`${a.id}|hand`)) < 0.07

// ---------------------------------------------------------------- drawing helpers

const sprites = new Map<string, Canvas>()
function objectSprite(kind: string): Canvas | null {
  const hit = sprites.get(kind)
  if (hit) return hit
  const k = objectKind(kind)
  if (!k) return null
  const p = new Pix(k.size[0], k.size[1])
  k.paint(p, 0, 0)
  const c = pixToCanvas(p)
  sprites.set(kind, c)
  return c
}

const LOOT_COLOR: Record<string, [string, string]> = {
  laptop: ['#c9cdd6', '#5aa0ff'],
  monitor: ['#2b2b33', '#7cc7ff'],
  documents: ['#fff6e9', '#c8c0a8'],
  cash: ['#5fd6a4', '#2e8c55'],
  safe: ['#4a4a58', '#ff9a4d'],
  goods: ['#d9a066', '#8a5a2b'],
  packages: ['#c8925a', '#ffe9a8'],
}

function lootIcon(ctx: CanvasRenderingContext2D, x: number, y: number, kind: string, z: number, now: number): void {
  const [a, b] = LOOT_COLOR[kind] ?? LOOT_COLOR.goods!
  const s = Math.max(1, z * 2)
  const bob = Math.sin(now / 350 + x) * s
  ctx.fillStyle = 'rgba(255, 233, 168, 0.35)'
  ctx.fillRect(x - 7 * s, y - 7 * s + bob, 14 * s, 12 * s)
  ctx.fillStyle = '#1c1626'
  ctx.fillRect(x - 6 * s, y - 6 * s + bob, 12 * s, 10 * s)
  ctx.fillStyle = a
  ctx.fillRect(x - 5 * s, y - 5 * s + bob, 10 * s, 8 * s)
  ctx.fillStyle = b
  if (kind === 'safe') ctx.fillRect(x - 1 * s, y - 2 * s + bob, 2 * s, 2 * s)
  else if (kind === 'documents') for (let i = 0; i < 3; i++) ctx.fillRect(x - 3 * s, y - 4 * s + i * 2 * s + bob, 6 * s, s)
  else ctx.fillRect(x - 3 * s, y - 3 * s + bob, 6 * s, 4 * s)
}

let shake = 0
let myTag = ''

// ---------------------------------------------------------------- the hooks game.ts calls

export const play = {
  attach(g: Game): void {
    game = g
    // For scripted play-testing from the console, next to window.pixelworld.
    ;(window as unknown as { ftaPlay: unknown }).ftaPlay = { getPlay, setPlay, openCard, entryUi, inside: () => inside, walkerActors: () => walkers.actors(), findSpot: (id: string) => findSpot(FINDS.find((f) => f.id === id)!) }
    void net.act('play_state').then((r) => r.ok && r.data && setPlay({ view: r.data as never }))
    void net.act('fta_state').then((r) => {
      if (!r.ok || !r.data) return
      const s = r.data as { crime: CrimeView }
      crime = s.crime
    })
  },

  update(dt: number, now: number): void {
    const g = game
    if (!g?.map) return
    if (g.me.moving || g.me.ride) stillSince = now
    walkers.update(g, now)
    rivalFolk.update(g)
    midnightRunners.update(g, dt, now)
    discover.update(g, now)
    gigs.update(g, now)
    heist.update(g, dt, now)
    steal.update(g, dt, now)
    market.update(g)
    updateInside(g, dt, now)
    // Someone you're talking to stops talking when the dialog closes; a resident goes back in.
    const dlg = getUi().dialog
    for (const a of talkable()) if (a.data && (a.data as { talking?: boolean }).talking && dlg?.key !== a.id) (a.data as { talking?: boolean }).talking = false
    if (resident && (now > resident.until || !g.map.outdoor || Math.hypot(resident.actor.x - g.me.x, resident.actor.y - g.me.y) > TILE * 5) && dlg?.key !== resident.actor.id) resident = null
    if (dropped.length && dropped[0]!.map !== g.map.id) dropped = dropped.filter((d) => d.map === g.map.id)
    // Sold or placed some other way (the pawn shop's card, the phone): it's gone from your hands.
    const held = getPlay().carry
    if (held?.loot && crime && !crime.loot.some((l) => l.id === held.loot)) setPlay({ carry: null })
    if (crime && dropped.some((d) => d.loot && !crime!.loot.some((l) => l.id === d.loot))) dropped = dropped.filter((d) => !d.loot || crime!.loot.some((l) => l.id === d.loot))
    // The piece you carry sits where your name tag goes.
    const carrying = !!getPlay().carry
    if (carrying && g.me.tag) ((myTag = g.me.tag), (g.me.tag = undefined))
    else if (!carrying && !g.me.tag && myTag) ((g.me.tag = myTag), (myTag = ''))
  },

  actors(): Actor[] {
    const g = game
    if (!g) return []
    const out = [...walkers.actors(), ...midnightRunners.actors(g), ...discover.actors(), ...rivalFolk.actors()]
    if (resident) out.push(resident.actor)
    if (inside?.guard) out.push(inside.guard)
    out.push(...heist.actors())
    return out
  },

  /** What E does here, checked before the game's own: null lets the game decide. */
  interaction(): Interaction | null {
    const g = game
    if (!g?.map || g.player?.jail) return null
    const [mx, my] = tileOf(g.me)
    const [dx, dy] = DIRS[g.me.dir]!
    const fx = mx + dx!
    const fy = my + dy!
    const carry = carryInteraction(g, fx, fy)
    if (carry) return carry
    const caper = heist.interaction(g)
    if (caper) return caper
    const sale = market.carSale(g)
    if (sale) return sale
    if (midnightRunners.canJoin(g)) return { label: 'Join Midnight Runners', run: () => void midnightRunners.join() }
    const npc = inFront(g, gameNpcs(g))
    const mine = inFront(g, talkable())
    // fta: the nearer one wins, so a rival founder at a busy café door isn't hidden by the crowd.
    const ahead = (a: Actor) => Math.hypot(a.x - (g.me.x + DIRS[g.me.dir]![0]! * 20), a.y - (g.me.y + DIRS[g.me.dir]![1]! * 20))
    if (npc && (!mine || ahead(npc) <= ahead(mine))) {
      if (g.map.outdoor && needsHand(npc) && !getPlay().view?.gig) return { label: '“Need a hand?” Help move a couch', run: () => void startGig({ npc: npc.id }) }
      return null
    }
    if (mine) {
      const prof = personFromKey(mine.id)
      return { label: `Talk to ${prof?.name.split(' ')[0] ?? 'them'}`, run: () => g.openDialog(mine, String((mine.data as { situation?: string })?.situation ?? '')) }
    }
    const grab = steal.interaction(g) ?? market.stalls(g)
    if (grab) return grab
    const loot = lootHere(g)
    if (loot) return loot
    const find = discover.interaction(g)
    if (find) return find
    const pick = looseFurniture(g, fx, fy)
    if (pick) return { label: `Take the ${pick.k.name.toLowerCase()}`, run: () => void pickUp(g, pick.o) }
    const drop = dropped.find((d) => d.map === g.map.id && Math.hypot(d.x - fx, d.y - fy) < 1.2)
    if (drop) return { label: `Pick up the ${drop.name.toLowerCase()}`, run: () => ((dropped = dropped.filter((d) => d !== drop)), setPlay({ carry: { name: drop.name, kind: drop.kind, loot: drop.loot } })) }
    const here = g.buildingHere()
    if (here && isFence(here) && crime?.loot.some((l) => l.kind !== 'data'))
      return { label: 'Sell stolen goods to the pawn shop', run: () => void net.act('fence').then((r) => (r.msg && toast(r.msg, r.ok ? 'good' : 'bad'), r.ok && sfx.cash())) }
    return null
  },

  /** A house's front door (the game asks when it's the nearest thing): knock, or the ways in. */
  knockAt(door: Door): Interaction | null {
    const b = door.data?.building ? buildingById(String(door.data.building)) : undefined
    if (!b || !game?.map.outdoor || game.player?.jail) return null
    return { label: `${b.name || b.address || 'A house'} · Knock or get in`, run: () => openCard(b, 'front') }
  },

  /**
   * A back door or side window: last of all (after vehicles, people and doors), and only when you
   * stand still at it facing the wall, on foot, with the place locked and a way in that works.
   */
  wayIn(): Interaction | null {
    const g = game
    activeWay = null
    if (!g?.map?.outdoor || g.player?.jail || g.me.ride || g.me.moving || performance.now() - stillSince < 250) return null
    const [mx, my] = tileOf(g.me)
    const city = g.regionHere()
    if (!city) return null
    // The wall you face, and its building's back door or window under your feet.
    const [dx, dy] = DIRS[g.me.dir]!
    const faced = city.owner[(my + dy!) * city.w + mx + dx!]
    const facing = faced ? city.buildings[faced - 1] : undefined
    const way = facing ? wayAt(g, mx, my, facing.id) : null
    if (!way || !wayOpen(way.b, way.at)) return null
    activeWay = { x: mx, y: my, at: way.at }
    return { label: `${way.at === 'back' ? 'Back door' : 'Window'} · ${way.b.name || way.b.address || 'a building'}`, run: () => openCard(way.b, way.at) }
  },

  /** A building door's rows for the game's own picker (buildings with places inside). */
  doorRows(b: Building): DoorRow[] {
    return b.residential || lockedNow(b, worldTime(net.now()).hour) ? wayRows(b, 'front').filter((r) => r.id !== 'leave') : []
  },

  /** Walking into a door: a business that's closed for the day is locked (its picker opens). */
  useDoor(door: Door): boolean {
    const g = game
    if (!g?.map.outdoor || door.kind !== 'door' || g.player?.jail) return false
    const b = door.data?.building ? buildingById(String(door.data.building)) : undefined
    if (!b || b.residential) return false
    const t = worldTime(net.now())
    if (!lockedNow(b, t.hour)) return false
    if (crime?.access.some((a) => a.building === b.id && a.until > Date.now())) return false
    if (entryOptions(b, g.ctx, { id: g.player.id, companyId: g.player.companyId }).some((o) => o.mine)) return false
    openCard(b, 'front')
    return true
  },

  /** Things drawn among the people outdoors: the market's tents. */
  extras(): readonly Extra[] {
    return game ? market.extras(game) : []
  },

  /** Carrying something heavy slows you down. */
  speedMul(): number {
    return getPlay().carry ? 0.6 : 1
  },

  /** People met on LinkedIn, X, runs, errands, knocks and events: the same person the server sees. */
  profile(key: string): NpcProfile | null {
    return /^(li|rc|mr|xn|ag|rv)\|/.test(key) ? personFromKey(key) : null
  },

  /** A click in the world (map pixels): an employee opens their Slack. */
  click(mx: number, my: number): boolean {
    return walkers.click(mx, my)
  },

  draw(now: number): void {
    const g = game
    if (!g?.map) return
    const c = g.renderer.canvas
    const ctx = c.getContext('2d')!
    const dpr = c.width / c.clientWidth
    const z = g.renderer.zoom
    const toScreen = (x: number, y: number) => {
      const [sx, sy] = g.renderer.mapToScreen(x, y)
      return [sx * dpr, sy * dpr] as const
    }
    ctx.save()
    if (shake && now - shake < 300) ctx.translate((Math.random() - 0.5) * 8 * dpr, (Math.random() - 0.5) * 8 * dpr)
    // Loot inside a place you broke into.
    if (inside?.spots) {
      const b = buildingById(inside.building)
      const taken = new Set(getPlay().view?.taken[inside.building] ?? [])
      const list = b ? lootSpots(b, worldTime(net.now()).day) : []
      for (const s of inside.spots) {
        if (taken.has(s.i) || !list[s.i]) continue
        const [x, y] = toScreen(s.x * TILE + 16, s.y * TILE + 16)
        lootIcon(ctx, x, y, list[s.i]!.kind, z, now)
      }
    }
    // The back door or window you're at, and a way in you were pointed to.
    if (g.map.outdoor) {
      if (activeWay) {
        const [x, y] = toScreen(activeWay.x * TILE + 16, activeWay.y * TILE + 16)
        ctx.fillStyle = activeWay.at === 'back' ? 'rgba(255, 211, 74, 0.5)' : 'rgba(142, 203, 255, 0.5)'
        ctx.fillRect(x - 6 * z, y - 6 * z, 12 * z, 12 * z)
      }
      if (marker && now < marker.until) {
        const [x, y] = toScreen(marker.x * TILE + 16, marker.y * TILE + 16)
        const r = (10 + Math.sin(now / 200) * 3) * z * 2
        ctx.strokeStyle = '#ff9a4d'
        ctx.lineWidth = 3 * dpr
        ctx.strokeRect(x - r / 2, y - r / 2, r, r)
      }
    }
    // Things you put down here.
    for (const d of dropped) {
      if (d.map !== g.map.id) continue
      const s = objectSprite(d.kind)
      if (!s) continue
      const k = objectKind(d.kind)!
      const [x, y] = toScreen(d.x * TILE + 16 - k.size[0] / 2, (d.y + 1) * TILE - k.size[1])
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(s as CanvasImageSource, x, y, k.size[0] * z, k.size[1] * z)
    }
    // What you're carrying, over your head (where your name tag was).
    const carry = getPlay().carry
    if (carry) {
      const s = objectSprite(carry.kind)
      const k = objectKind(carry.kind)
      if (s && k) {
        const scale = Math.min(1.2, 40 / Math.max(k.size[0], k.size[1]))
        const w = k.size[0] * scale
        const h = k.size[1] * scale
        const bob = g.me.moving ? Math.sin(now / 90) * 1.5 : 0
        const [x, y] = toScreen(g.me.x - w / 2, g.me.y - 40 - h + bob)
        ctx.imageSmoothingEnabled = false
        ctx.fillStyle = 'rgba(16, 14, 24, 0.45)'
        ctx.fillRect(x - 2 * dpr, y - 2 * dpr, w * z + 4 * dpr, h * z + 4 * dpr)
        ctx.drawImage(s as CanvasImageSource, x, y, w * z, h * z)
      }
    }
    // Employees' errands: a ring at where each is headed.
    if (g.map.id === 'sf')
      for (const r of walkers.rings()) {
        const [x, y] = toScreen(r.x * TILE + 16, r.y * TILE + 16)
        if (x < -60 || y < -60 || x > c.width + 60 || y > c.height + 60) continue
        ring(ctx, x, y, r.progress, `${r.name}: ${r.label}`, dpr)
      }
    // The gig's next stop, the caper's, or the market when you asked the way.
    const tg = heist.target(g) ?? gigs.target(g) ?? market.target(g)
    if (tg) arrow(ctx, g, tg, now, dpr)
    heist.draw(g, ctx, now, dpr)
    steal.draw(g, ctx, now, dpr)
    market.draw(g, ctx, now, dpr)
    discover.draw(g, ctx, now, dpr)
    ctx.restore()
  },
}

function ring(ctx: CanvasRenderingContext2D, x: number, y: number, p: number, label: string, dpr: number): void {
  const r = 11 * dpr
  ctx.lineWidth = 4 * dpr
  ctx.strokeStyle = 'rgba(28, 22, 38, 0.8)'
  ctx.beginPath()
  ctx.arc(x, y - 30 * dpr, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = '#5fd6a4'
  ctx.beginPath()
  ctx.arc(x, y - 30 * dpr, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, Math.min(1, p)))
  ctx.stroke()
  ctx.font = `${Math.round(10 * dpr)}px "Pixelify Sans", monospace`
  ctx.textAlign = 'center'
  ctx.fillStyle = '#fff'
  ctx.strokeStyle = '#1c1626'
  ctx.lineWidth = 3 * dpr
  const t = label.length > 34 ? `${label.slice(0, 33)}…` : label
  ctx.strokeText(t, x, y - 46 * dpr)
  ctx.fillText(t, x, y - 46 * dpr)
}

function arrow(ctx: CanvasRenderingContext2D, g: Game, tg: { x: number; y: number; label: string }, now: number, dpr: number): void {
  const c = ctx.canvas
  const [sx, sy] = g.renderer.mapToScreen(tg.x, tg.y)
  const x = sx * dpr
  const y = sy * dpr
  const pad = 50 * dpr
  ctx.fillStyle = '#5fd6a4'
  ctx.strokeStyle = '#1c1626'
  ctx.lineWidth = 2 * dpr
  if (x > pad && y > pad && x < c.width - pad && y < c.height - pad) {
    const bob = Math.sin(now / 180) * 5 * dpr
    ctx.beginPath()
    ctx.moveTo(x, y - 26 * dpr + bob)
    ctx.lineTo(x - 9 * dpr, y - 42 * dpr + bob)
    ctx.lineTo(x + 9 * dpr, y - 42 * dpr + bob)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    return
  }
  const cx = c.width / 2
  const cy = c.height / 2
  const ang = Math.atan2(y - cy, x - cx)
  const r = Math.min(c.width, c.height) / 2 - pad * 1.4
  ctx.save()
  ctx.translate(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r)
  ctx.rotate(ang)
  ctx.beginPath()
  ctx.moveTo(14 * dpr, 0)
  ctx.lineTo(-7 * dpr, -10 * dpr)
  ctx.lineTo(-7 * dpr, 10 * dpr)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
