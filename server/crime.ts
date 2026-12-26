// The FTA layer: crimes the page saw the player commit raise heat on a 0-5 watchlist that cools
// off quickly; heat and a police witness send DPD (a patrol, a car chase, then drones). A catch
// is GTA's "busted": a fine on the spot and a few game minutes in a cell at the Hall of Justice,
// never a long lockout. The fine can be contested in court, where a model-played judge and
// prosecutor hear the player's defense (win and it comes back); left alone, it simply stands.
// Verdicts land on a record investors and landlords can check. Shoplifting, snatching, hacking and
// lobby furniture theft pay in loot, cash, leads, data and access; loot sells at the Dallas Farmers Market
// Market (market.ts). All game-abstract: no real techniques.

import { money } from '../src/engine/math'
import { Cell, TILE } from '../src/engine/types'
import { EPOCH, GAME_DAY_MS, GAME_HOUR_MS, worldTime } from '../src/shared/clock'
import { CRIMES, type CourtCase, type CrimeKind, type Incident, type CrimeView, type HackTarget, type Loot, type Pursuit, type RecordEntry, type Response, type Verdict } from '../src/shared/fta'
import type { Player } from '../src/shared/model'
import { ECON } from '../src/worlds/sf/economy'
import { itemDef } from '../src/worlds/sf/items'
import { getMap, streetExit, type UnitState } from '../src/worlds/sf/maps'
import { objectKind } from '../src/worlds/sf/objects'
import { buildingById } from '../src/worlds/sf/regions'
import { skillLevel } from '../src/worlds/sf/sim'
import { CHOP } from '../src/shared/market'
import { pocketable } from '../src/shared/play'
import { asNum, ask, askWith, asStr, honestChoices, textScore } from './fta-ai'
import { type Args, aiOk, buildingOfMap, clamp, fail, hoursMs, ok, pf, type PlayerFta, push, type Result, savePf, str, uid, whereIs } from './fta-core'
import { addLeads } from './fta-leads'
import { credit, pay, warp } from './kit'
import { nearestOfKind, snapOpen } from './fta-places'
import { asLines, fillChoices } from './prompts'
import { skipHours } from './fta-skip'
import type { Session, World } from './world'

const BASE_HEAT: Record<CrimeKind, number> = { board_car: 4, mischief: 4, trespass: 6, shoplift: 6, snatch: 6, furniture_theft: 8, hack: 14, car_theft: 16, burglary: 10 }
const SEVERITY: Record<CrimeKind, number> = { board_car: 1, mischief: 1, trespass: 2, shoplift: 2, snatch: 2, furniture_theft: 3, hack: 4, car_theft: 5, burglary: 4 }
export const CHARGE: Record<CrimeKind, string> = {
  board_car: 'fare evasion (riding a Waymo uninvited)',
  mischief: 'public mischief',
  trespass: 'trespassing',
  shoplift: 'shoplifting',
  furniture_theft: 'petty theft (lobby furniture)',
  hack: 'unauthorized computer access',
  car_theft: 'grand theft auto',
  burglary: 'burglary', // play: break-ins (server/breakin.ts)
  snatch: 'petty theft',
}
/** Heat at which each eye on the watchlist opens. */
const THRESHOLDS = [10, 25, 45, 65, 85]
/** Heat lost per real minute with nobody chasing (half on probation). */
const COOL_PER_MIN = 15
/** Game hours a fine stays open to contest in court before it simply stands. */
const COURT_WINDOW_H = 12
/** Busted: a fine between these, and this many game minutes in a cell (plus 10 a watchlist level, at most an hour). */
const FINE_MIN = 100
const FINE_MAX = 2_500
const STAY_MIN = 20
const HALL = 'hall_of_justice'

/** What a snatch can be: a laptop or phone off a table indoors, or a bag through a parked car's window. */
const SNATCH: Record<string, { item: string; name: string; lo: number; hi: number; indoors: boolean }> = {
  laptop: { item: 'laptop_air', name: 'A laptop (not yours)', lo: 350, hi: 900, indoors: true },
  phone: { item: 'phone', name: 'A phone (not yours)', lo: 180, hi: 450, indoors: true },
  bag: { item: 'backpack', name: 'A bag from a parked car', lo: 60, hi: 600, indoors: false },
}

export const watchLevel = (heat: number) => THRESHOLDS.filter((t) => heat >= t).length

export const HACK_TARGETS: HackTarget[] = [
  { id: 'office_wifi', name: 'Open office Wi-Fi', security: 2, reward: 'leads', blurb: 'Skim a coworking network for who is building what, and for whom.' },
  { id: 'parking_kiosk', name: 'Parking kiosk', security: 3, reward: 'money', blurb: 'A the Deep Ellum lot kiosk that has seen better firmware.' },
  { id: 'smart_lock', name: 'Smart lock', security: 4, reward: 'access', blurb: 'An app-controlled door. The app has opinions.' },
  { id: 'receptionist', name: 'Front desk (social engineering)', security: 4, reward: 'access', blurb: 'Talk your way past a receptionist with a clipboard and confidence.' },
  { id: 'badge_access', name: 'Building badge reader', security: 5, reward: 'access', blurb: 'After-hours access to an office building, lobby furniture included.' },
  { id: 'waymo_spoof', name: 'Waymo ride spoof', security: 6, reward: 'rides', blurb: 'Convince the fleet you already paid. For a day.' },
  { id: 'atm_kiosk', name: 'ATM-style kiosk', security: 7, reward: 'money', blurb: 'A cash kiosk in a hotel lobby. Loud if it goes wrong.' },
  { id: 'competitor_db', name: 'A rival’s staging server', security: 8, reward: 'data', blurb: 'Their customer list and roadmap, left on staging. Sells well, burns hot.' },
]

// ---------------------------------------------------------------- views

export function crimeView(w: World, p: Player): CrimeView {
  const st = pf(w, p).crime
  const now = Date.now()
  return {
    watch: { level: watchLevel(st.heat), heat: Math.round(st.heat), probationUntil: st.probationUntil },
    pursuit: st.pursuit,
    jail: st.jail ? { charge: st.jail.charge, since: st.jail.since, releaseAt: st.jail.releaseAt, bail: st.jail.sentence ? 0 : st.jail.bail } : null,
    case: st.case,
    record: st.record,
    loot: st.loot,
    access: st.access.filter((a) => a.until > now),
    freeRidesUntil: st.freeRidesUntil,
  }
}

const pushCrime = (w: World, p: Player) => push(w, p, { k: 'crime', crime: crimeView(w, p) })

/** What a background check (an investor's, a landlord's) finds. */
export function backgroundCheck(w: World, playerId: string): { clean: boolean; convictions: number; pending: boolean; watch: number; lines: string[] } {
  const p = w.players.get(playerId)
  if (!p) return { clean: true, convictions: 0, pending: false, watch: 0, lines: [] }
  const st = pf(w, p).crime
  const convictions = st.record.filter((r) => r.outcome !== 'dismissed' && r.outcome !== 'pending').length
  const pending = st.record.some((r) => r.outcome === 'pending') || (!!st.case && st.case.status !== 'closed')
  const lines = st.record.slice(-5).map((r) => `${r.charges.join(', ')}: ${r.outcome}${r.fine ? ` (${money(r.fine)} fine)` : ''}`)
  return { clean: !convictions && !pending, convictions, pending, watch: watchLevel(st.heat), lines }
}

/** One line for a prompt: what a character who checked would know. */
export function recordLine(w: World, playerId: string): string {
  const b = backgroundCheck(w, playerId)
  if (b.clean && !b.watch) return 'Criminal record: clean.'
  return `Criminal record: ${b.convictions} conviction(s)${b.pending ? ', a case pending' : ''}${b.watch ? `, on the DPD watchlist (${b.watch}/5)` : ''}. ${b.lines.join('; ')}`
}

export const freeRides = (w: World, p: Player) => pf(w, p).crime.freeRidesUntil > Date.now()
export const hasAccess = (w: World, p: Player, building: string) => pf(w, p).crime.access.some((a) => a.building === building && a.until > Date.now())

// ---------------------------------------------------------------- heat and police

function responseFor(level: number, police: boolean, kind: CrimeKind | null): Response {
  let r: Response = level >= 5 ? 'drones' : level >= 3 ? 'chase' : level === 2 ? 'patrol' : level === 1 ? 'notice' : 'none'
  if (police && kind === 'car_theft' && (r === 'none' || r === 'notice' || r === 'patrol')) r = 'chase'
  if (police && (r === 'none' || r === 'notice')) r = 'patrol'
  return r
}

const RANK: Record<Response, number> = { none: 0, notice: 1, patrol: 2, chase: 3, drones: 4 }

function unitsFor(response: Response, level: number, x: number, y: number): Pursuit['units'] {
  const cars = response === 'patrol' ? 1 : response === 'chase' ? (level >= 4 ? 3 : 2) : response === 'drones' ? 4 : 0
  const drones = response === 'drones' ? 3 : response === 'chase' && level >= 4 ? 1 : 0
  const out: Pursuit['units'] = []
  for (let i = 0; i < cars + drones; i++) {
    const a = (i / Math.max(1, cars + drones)) * Math.PI * 2 + 0.6
    const d = i < cars ? 26 : 16
    const [ux, uy] = i < cars ? snapOpen(x + Math.cos(a) * d, y + Math.sin(a) * d) : [Math.round(x + Math.cos(a) * d), Math.round(y + Math.sin(a) * d)]
    out.push({ id: `sfpd_${uid()}`, kind: i < cars ? 'police' : 'drone', x: ux, y: uy })
  }
  return out
}

const escapeMs = (response: Response, level: number) => (response === 'patrol' ? 5000 : response === 'chase' ? 12_000 : response === 'drones' ? 20_000 : 0) + level * 1000

/** Adds heat for a crime and decides what DPD sends. */
// play: exported for break-ins and knocks (server/breakin.ts)
export function addHeat(w: World, p: Player, kind: CrimeKind, witnesses: number, police: boolean, value: number): Response {
  const st = pf(w, p).crime
  const now = Date.now()
  const probation = st.probationUntil > now
  let heat = BASE_HEAT[kind] * (0.3 + 0.1 * Math.min(witnesses, 10)) + (police ? 15 : 0)
  if (probation) heat *= 1.25
  st.heat = clamp(st.heat + heat, 0, 100)
  st.at = now
  st.open.push({ kind, heat: Math.round(heat), police, witnesses, value, at: now })
  if (st.open.length > 20) st.open.shift()
  const level = watchLevel(st.heat)
  const response = responseFor(level, police, kind)
  const at = whereIs(w, p)
  if (RANK[response] >= 2) {
    const prev = st.pursuit
    const up = !prev || RANK[response] > RANK[prev.response]
    st.pursuit = {
      response: up ? response : prev!.response,
      units: up ? unitsFor(response, level, at.x, at.y) : prev!.units,
      last: at,
      since: now,
      escapeMs: escapeMs(up ? response : prev!.response, level),
    }
  }
  p.stats.crimes = (p.stats.crimes ?? 0) + 1
  savePf(w, p)
  return response
}

/** The page saw the player commit a crime. */
export function reportCrime(w: World, s: Session, p: Player, args: Args): Result {
  const kind = str(args.kind, 20) as CrimeKind
  if (!CRIMES.includes(kind) || kind === 'hack') return fail('Unknown crime.')
  const st = pf(w, p).crime
  const now = Date.now()
  // A second report of the same crime within a moment counts once; a second grab is refused, so nothing vanishes for nothing.
  if ((st.cooldowns[`c:${kind}`] ?? 0) > now) return kind === 'shoplift' || kind === 'snatch' ? fail('Easy. One thing at a time.') : ok(undefined, { crime: crimeView(w, p) })
  st.cooldowns[`c:${kind}`] = now + 1500
  const witnesses = Math.round(clamp(Number(args.witnesses) || 0, 0, 30))
  const police = args.police === true
  let value = 0
  let note = ''
  if (kind === 'furniture_theft') {
    const b = buildingOfMap(s.map)
    if (!b || !s.map.startsWith('b:')) return fail('There’s nothing to take here.')
    const k = objectKind(str(args.item, 40))
    if (!k || k.price === undefined || k.tags?.includes('wall')) return fail('That doesn’t come off the wall.')
    const day = worldTime(now).day
    const here = `t:${b.id}:${day}`
    const all = `t:${day}`
    if ((st.tally[here] ?? 0) >= 2) return fail('Security is watching this lobby now.')
    if ((st.tally[all] ?? 0) >= 8) return fail('That’s enough furniture for one day. Tomorrow.')
    st.tally[here] = (st.tally[here] ?? 0) + 1
    st.tally[all] = (st.tally[all] ?? 0) + 1
    pruneTally(st, day)
    value = k.price
    st.loot.push({ id: uid(), kind: 'furniture', item: k.id, name: k.name, value, from: b.name, at: now })
    note = `${k.name} from ${b.name}.`
  } else if (kind === 'shoplift') {
    // Off the shelf and into your pockets: loot worth its price, sold at the market.
    const b = buildingOfMap(s.map)
    const id = str(args.item, 40)
    const def = itemDef(id)
    if (!b || !def || !b.sells.includes(id) || !pocketable(def)) return fail('Nothing to pocket here.')
    const day = worldTime(now).day
    if ((st.tally[`s:${day}`] ?? 0) >= ECON.crime.shopliftDayCap) return fail('The staff know your face today.')
    if (st.loot.length >= 40) return fail('Your pockets are full. Sell something at the market first.')
    st.tally[`s:${day}`] = (st.tally[`s:${day}`] ?? 0) + 1
    pruneTally(st, day)
    value = def.price
    st.loot.push({ id: uid(), kind: 'goods', item: id, name: def.name, value, from: b.name, at: now })
    note = `${def.name} (${money(value)}), pocketed.`
  } else if (kind === 'snatch') {
    const what = SNATCH[str(args.item, 10)]
    const indoors = s.map.startsWith('b:')
    if (!what || what.indoors !== indoors) return fail('Nothing to grab here.')
    const day = worldTime(now).day
    if ((st.tally[`n:${day}`] ?? 0) >= ECON.crime.snatchDayCap) return fail('You’ve pushed your luck enough today.')
    if (st.loot.length >= 40) return fail('Your pockets are full. Sell something at the market first.')
    st.tally[`n:${day}`] = (st.tally[`n:${day}`] ?? 0) + 1
    pruneTally(st, day)
    value = Math.round((what.lo + Math.random() * (what.hi - what.lo)) / 10) * 10
    st.loot.push({ id: uid(), kind: 'goods', item: what.item, name: what.name, value, from: indoors ? (buildingOfMap(s.map)?.name ?? 'a table') : 'a parked car', at: now })
    note = `${what.name}, worth about ${money(value)}.`
  } else if (kind === 'car_theft') {
    // The chop shop at the market buys the last car you took (one at a time).
    const model = str(args.model, 20)
    if (CHOP[model]) {
      st.hotCar = { model, at: now }
      value = CHOP[model]!
    }
  }
  const response = addHeat(w, p, kind, witnesses, police, value)
  const level = watchLevel(st.heat)
  const lines: Record<Response, string> = {
    none: note || 'Nobody noticed.',
    notice: `${note} People are filming. You’re on the DPD watchlist.`.trim(),
    patrol: `${note} DPD is sending a patrol car.`.trim(),
    chase: `${note} DPD units are chasing you. Lose them.`.trim(),
    drones: `${note} Police drones are up. Run.`.trim(),
  }
  if (st.probationUntil > now && level >= 3) w.addNews(`${p.name} violates probation`, 'jail')
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  return ok(lines[response], { response, crime: crimeView(w, p) })
}

/** Drops the per-day tallies older than yesterday. */
export function pruneTally(st: PlayerFta['crime'], day: number): void {
  for (const k of Object.keys(st.tally)) {
    const d = Number(k.split(':').pop())
    if (isFinite(d) && d < day - 1) delete st.tally[k]
  }
}

/** The page says the player broke line of sight long enough. */
export function evade(w: World, p: Player): Result {
  const st = pf(w, p).crime
  if (!st.pursuit) return ok('Nobody’s after you.')
  if (Date.now() - st.pursuit.since < st.pursuit.escapeMs) return fail('They’re still on you.')
  st.pursuit = null
  st.heat = Math.max(0, st.heat - 5)
  savePf(w, p)
  pushCrime(w, p)
  return ok('You lost them. Lie low while the heat cools.', { crime: crimeView(w, p) })
}

// ---------------------------------------------------------------- arrest, jail, the fine

function jailPlayer(w: World, p: Player, hours: number, bail: number, charge: string, sentence: boolean, why: string): void {
  const st = pf(w, p).crime
  const now = Date.now()
  st.jail = { charge, since: now, releaseAt: now + hoursMs(hours), bail, sentence }
  p.jail = { until: worldTime(st.jail.releaseAt).day, bail: sentence ? 1e12 : bail, charge, court: false }
  const s = w.online.get(p.id)
  if (s) w.send(s, { t: 'warp', map: `b:${HALL}:1`, x: 6 * TILE + 16, y: 7 * TILE + 20, why })
}

/** Out of jail: onto the street outside the Hall of Justice's door (snapped to open pavement). */
function release(w: World, p: Player, why: string): void {
  const st = pf(w, p).crime
  st.jail = null
  p.jail = null
  const s = w.online.get(p.id)
  const b = buildingById(HALL)
  const inside = (s?.map ?? p.pos.map).startsWith(`b:${HALL}`)
  if (b && inside) {
    const out = streetExit(b)
    warp(w, p, { map: b.map, x: out.x * TILE + 16, y: out.y * TILE + 16 }, why)
  }
}

/**
 * DPD caught the player (the page says so; it never helps them): a fine on the spot, taken once,
 * and a few game minutes in a cell. The fine sits on an open case the player may contest in court.
 */
export function arrest(w: World, p: Player, surrender = false): Result {
  const st = pf(w, p).crime
  const now = Date.now()
  if (st.jail) return fail('You’re already inside.')
  const level = watchLevel(st.heat)
  // An old bench warrant (none are issued any more) still gets you picked up.
  const warrant = st.case?.status === 'warrant'
  if (!warrant && !st.pursuit && level < 2) return fail('Nobody’s after you.')
  const kinds = [...new Set(st.open.map((o) => o.kind as CrimeKind))]
  const charges = kinds.map((k) => CHARGE[k] ?? k)
  if (!st.pursuit && !surrender && !warrant) charges.push('resisting arrest')
  // What really happened, for the court: each crime with its time, witnesses and police.
  const incidents: Incident[] = st.open.map((o) => ({ what: CHARGE[o.kind as CrimeKind] ?? o.kind, when: whenOf(o.at), witnesses: o.witnesses, police: o.police, value: o.value }))
  if (charges.includes('resisting arrest')) incidents.push({ what: 'resisting arrest', when: whenOf(now), witnesses: 0, police: true, value: 0 })
  const severity = kinds.reduce((sum, k) => sum + (SEVERITY[k] ?? 1), 0) || 1
  const value = st.open.reduce((sum, o) => sum + o.value, 0)
  // The evidence, 0-100 from the heat each crime drew (police sightings count more): a good defense is needed to beat it.
  const evidence = clamp(Math.round(st.open.reduce((sum, o) => sum + o.heat * (o.police ? 1.4 : 1), 0) / 0.6), 10, 100)
  // Turning yourself in halves the fine and the stay.
  const half = surrender ? 0.5 : 1
  const fine = Math.round((clamp((FINE_MIN + level * 150 + value * 0.2 + severity * 40) * half, FINE_MIN, FINE_MAX)) / 50) * 50
  const minutes = Math.round((Math.min(60, STAY_MIN + level * 10) * half) / 5) * 5
  credit(w, p, -fine, 'DPD fine')
  if (st.case && st.case.status !== 'closed') {
    st.case.charges = [...new Set([...st.case.charges, ...charges])]
    st.case.incidents = [...(st.case.incidents ?? []), ...incidents].slice(-20)
    st.case.status = 'pending'
    st.case.courtAt = now
    st.case.bailPaid += fine
  } else {
    st.case = { id: `Dallas-${uid().slice(0, 6).toUpperCase()}`, charges: charges.length ? charges : ['disorderly conduct'], courtAt: now, status: 'pending', transcript: [], round: 0, bailPaid: fine, verdict: null, incidents: incidents.length ? incidents : [{ what: 'disorderly conduct', when: whenOf(now), witnesses: 0, police: true, value: 0 }] }
    st.record.push({ at: now, charges: st.case.charges, outcome: 'pending', fine: 0 })
  }
  st.evidence = clamp(Math.max(st.evidence, evidence), 0, 100)
  st.defense = []
  st.open = []
  st.heat = 0
  st.pursuit = null
  st.hotCar = null
  const charge = st.case.charges[0]!
  jailPlayer(w, p, minutes / 60, 0, charge, true, `Busted for ${charge}: a ${money(fine)} fine and ${minutes} minutes in a cell.`)
  p.stats.arrests = (p.stats.arrests ?? 0) + 1
  const c = w.company(p)
  if (c) {
    c.reputation = Math.max(0, c.reputation - 2)
    w.saveCompany(c)
  }
  w.addNews(`DPD arrests ${p.name}${c ? ` of ${c.name}` : ''} for ${charge}`, 'jail')
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  return ok(`Busted: a ${money(fine)} fine, and you’re out in ${minutes} game minutes. Think it’s unfair? Contest it in the Court app.`, { crime: crimeView(w, p), fine })
}

/** Pays bail from the company for a stay that has one (an arrest's few minutes don't): out now, back if the court dismisses. */
export function postBail(w: World, p: Player): Result {
  const st = pf(w, p).crime
  if (!st.jail) return fail('You’re not in jail.')
  if (st.jail.sentence || !st.jail.bail) return fail('No bail needed: you’re out in a few minutes. Wait it out.')
  const bail = st.jail.bail
  const err = pay(w, p, bail, 'Bail')
  if (err) return fail(`Bail is ${money(bail)}. ${err}`)
  if (st.case) st.case.bailPaid += bail
  release(w, p, 'Bail posted. Don’t miss court.')
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  return ok(`Bail paid: ${money(bail)}. It all comes back if the court dismisses your case.`, { crime: crimeView(w, p) })
}

/** Fast-forwards the rest of the stay: hours pass for the player (meals provided). */
export function jailWait(w: World, p: Player): Result {
  const st = pf(w, p).crime
  if (!st.jail) return fail('You’re not in jail.')
  const hours = Math.max(0, (st.jail.releaseAt - Date.now()) / GAME_HOUR_MS)
  const skipped = skipHours(w, p, hours, 'jail', 'In jail')
  release(w, p, 'Time served.')
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  return ok(`${skipped.hours} hours later, the door buzzes open.`, { crime: crimeView(w, p), hours: skipped.hours })
}

/** Fast-forwards to the court date, for a case heard later (an arrest's fine can be contested at once). */
export function courtWait(w: World, p: Player): Result {
  const st = pf(w, p).crime
  const cs = st.case
  if (!cs || (cs.status !== 'pending' && cs.status !== 'warrant')) return fail('No court date.')
  if (st.jail && !st.jail.sentence) return fail('Post bail or wait out your stay first.')
  const hours = Math.max(0, (cs.courtAt - Date.now()) / GAME_HOUR_MS)
  const skipped = skipHours(w, p, hours, 'wait', 'Waiting for court')
  cs.courtAt = Date.now()
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  return ok(`${skipped.hours} hours pass. Court is in session.`, { crime: crimeView(w, p) })
}

// ---------------------------------------------------------------- court

/** Names as the transcript shows them (the court app titles the judge itself), and as the model plays them. */
const JUDGE = 'Alvarez-Kim'
const DA = 'ADA Pell'
const ROLES = `Judge ${JUDGE} (dry, fair, a little impatient) and ${DA}, the prosecutor (sharp, a little theatrical)`

/** A courtroom line without a speaker label the model added ("ADA Pell:", "Judge Alvarez-Kim —"). */
export function unlabel(text: string): string {
  let t = text.trim()
  for (let i = 0; i < 3; i++) {
    const next = t.replace(/^\**\s*(?:the\s+)?(?:honou?rable\s+)?(?:judge|court|prosecutor|prosecution|ada|assistant district attorney|da|ms\.?|mr\.?)?\s*(?:alvarez-kim|pell)?\s*\**\s*[:—–-]\**\s+/i, '').trim()
    if (next === t || !next) break
    t = next
  }
  return t.replace(/^["“]|["”]$/g, '').trim()
}

/** The transcript as the model's earlier answers: the courtroom's lines as JSON, the defense as the user. */
function courtHistory(cs: CourtCase): { role: 'user' | 'assistant'; content: string }[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = []
  let turn: Record<string, string> = {}
  const flush = () => {
    if (Object.keys(turn).length) out.push({ role: 'assistant', content: JSON.stringify(turn) })
    turn = {}
  }
  for (const l of cs.transcript) {
    if (l.who === 'you') {
      flush()
      out.push({ role: 'user', content: l.text })
    } else turn[l.who] = turn[l.who] ? `${turn[l.who]} ${l.text}` : l.text
  }
  flush()
  return out
}
const ROUNDS = 3

interface CourtTurn {
  judge: string
  prosecutor: string
  defenseScore: number
  done: boolean
  summary: string
  choices?: unknown
}

const DEFENSE_CHOICES = { type: 'array', items: { type: 'string' }, description: '3 or 4 things the defendant could say next, first person, 12 to 40 words each, each a different defense (contrition, a real doubt about the evidence, restitution, a little charm). True to the record: never deny what police saw or invent facts.' }

/**
 * What the defendant could say next, by rules: honest moves only. Doubt about the evidence is
 * offered only when it is weak, and the record decides whether "first offense" is true.
 */
export function defenseChoices(w: World, p: Player, cs: CourtCase): string[] {
  const st = pf(w, p).crime
  const priors = st.record.some((r) => r.outcome !== 'pending' && r.outcome !== 'dismissed')
  const seen = (cs.incidents ?? []).some((x) => x.police)
  const c = w.company(p)
  return [
    'I’m sorry, Your Honor. It was stupid, I’ll make it right, and it won’t happen again.',
    st.evidence < 60 && !seen ? 'No officer saw it, Your Honor, and no one can put me there for certain.' : 'I don’t dispute what happened. I ask the court to weigh that I came here and owned it.',
    priors ? 'I’ve made mistakes before. Since then I’ve been building something real, and I won’t throw it away.' : `It’s my first offense, Your Honor${c ? `, and I run ${c.name} here in the city` : ''}.`,
    'I’ll pay full restitution today and do community service, whatever the court thinks is fair.',
  ]
}

/** The model's defenses to tap (true amounts only), topped up by the rules'. */
const defenses = (w: World, p: Player, cs: CourtCase, theirs: unknown) => fillChoices(honestChoices(asLines(theirs, 240), [cs.bailPaid, ...(cs.incidents ?? []).map((x) => x.value)]).filter((x) => x.length >= 12), defenseChoices(w, p, cs))

const COURT_SCHEMA = {
  type: 'object' as const,
  properties: {
    prosecutor: { type: 'string', description: 'The prosecutor’s reply to the defense, one or two sharp sentences.' },
    judge: { type: 'string', description: 'The judge’s next question, or the ruling’s wording if done. One or two dry sentences.' },
    choices: { ...DEFENSE_CHOICES, description: `${DEFENSE_CHOICES.description} Answers to the judge’s new question; empty if done.` },
    defenseScore: { type: 'integer', description: '0..100: how convincing the latest defense is against the evidence. Honest contrition, real doubts about the evidence and restitution score well; lies, insults and nonsense score badly.' },
    done: { type: 'boolean', description: 'True when the judge has heard enough (never before the second defense).' },
    summary: { type: 'string', description: 'If done: one sentence on the strongest point for or against the defense, as the judge would put it. No verdict words (guilty, dismissed, sentence).' },
  },
  required: ['prosecutor', 'judge', 'defenseScore', 'done', 'summary', 'choices'],
}

/** A moment on the game calendar: "Thu Jan 4, 1:20 AM". */
export function whenOf(at: number): string {
  const t = worldTime(at)
  const d = new Date(EPOCH + t.day * 86_400_000)
  return `${t.weekday} ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${t.label.split(' ').slice(1).join(' ')}`
}

const dateOf = (day: number) => new Date(EPOCH + day * 86_400_000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

/** Everything the court knows, and nothing else: the real incidents, priors and the defendant's company. */
function caseFacts(w: World, p: Player, cs: CourtCase): string {
  const st = pf(w, p).crime
  const priors = st.record.filter((r) => r.outcome !== 'pending' && r.outcome !== 'dismissed')
  const incidents = (cs.incidents ?? []).map((x, i) => `${i + 1}. ${x.what}, ${x.when}: ${x.witnesses ? `${x.witnesses} witness${x.witnesses === 1 ? '' : 'es'}` : 'no witnesses'}${x.police ? ', seen by police' : ''}${x.value ? `, worth ${money(x.value)}` : ''}.`)
  const c = w.company(p)
  const inc = c?.log.find((l) => l.text.includes('incorporated'))
  const company = c ? `The defendant runs ${c.name} ("${c.oneLiner}"), stage ${c.stage}, ${c.employees.length} employees, ${inc ? `incorporated ${dateOf(inc.day)}` : 'not incorporated'}.` : 'The defendant has no company.'
  return [
    `Case ${cs.id}, People v. ${p.name}, Dallas County District Court, Hall of Justice. Charges: ${cs.charges.join('; ')}.`,
    `The complete record of what happened (nothing else happened):\n${incidents.join('\n') || '1. ' + cs.charges.join('; ')}`,
    `Strength of the evidence: ${st.evidence}/100. Prior convictions: ${priors.length ? priors.map((r) => `${r.charges.join(', ')} (${r.outcome})`).join('; ') : 'none'}.${st.missed ? ' The defendant missed their first court date.' : ''}`,
    company,
    'Use only these facts. Never invent counts, dates, vehicles, places, victims, witnesses or earlier crimes, and never call the company anything but its name. If something isn’t in the record, it didn’t happen.',
  ].join('\n')
}

/** Opens the hearing: the judge calls the case and the prosecutor states it. */
export async function courtStart(w: World, s: Session, p: Player): Promise<Result> {
  const st = pf(w, p).crime
  const cs = st.case
  if (!cs || cs.status === 'closed') return fail('You have no case.')
  if (cs.status === 'hearing') return ok(undefined, { case: cs })
  if (st.jail) return fail(st.jail.bail && !st.jail.sentence ? 'Post bail or wait out your stay before your hearing.' : 'Wait out your few minutes first, then contest it.')
  if (Date.now() < cs.courtAt - GAME_HOUR_MS) return fail(`Your hearing is at ${worldTime(cs.courtAt).label}. Wait for it, or skip ahead.`)
  cs.status = 'hearing'
  cs.round = 0
  st.defense = []
  const facts = caseFacts(w, p, cs)
  const OPEN_SCHEMA = {
    type: 'object' as const,
    properties: {
      judge: { type: 'string', description: 'The judge calls the case in one or two sentences, without a speaker label.' },
      prosecutor: { type: 'string', description: 'The prosecutor states the case in two or three sentences (under 60 words), without a speaker label.' },
      ask: { type: 'string', description: 'The judge turns to the defendant and asks for their defense, one short sentence.' },
      choices: DEFENSE_CHOICES,
    },
    required: ['judge', 'prosecutor', 'ask', 'choices'],
  }
  const brief = `You play a Dallas courtroom: ${ROLES}. ${facts} Never put a speaker's name or title before a line: the transcript labels it.`
  let opened: { data: { judge: string; prosecutor: string; ask: string; choices?: unknown } | null; model: string | null } = { data: null, model: null }
  // The opener is worth one retry: it sets the tone for the whole hearing.
  for (let i = 0; i < 2 && !opened.data?.judge && aiOk(s, p); i++) opened = await askWith<{ judge: string; prosecutor: string; ask: string; choices?: unknown }>(brief, [], '(The hearing begins. Open it.)', { name: 'open', description: 'The judge calls the case, the prosecutor states it, the judge asks for the defense.', schema: OPEN_SCHEMA }, { maxTokens: 800 })
  const out = opened.data
  const jl = unlabel(asStr(out?.judge, 500))
  const pl = unlabel(asStr(out?.prosecutor, 600))
  const al = unlabel(asStr(out?.ask, 200))
  const by = (v: string) => (v ? opened.model : null)
  cs.transcript = [
    { who: 'judge', name: JUDGE, text: jl || `Case ${cs.id}, the People versus ${p.name}. ${cs.charges.join(', ')}. Ms. Pell?`, model: by(jl) },
    { who: 'prosecutor', name: DA, text: pl || `Your Honor, ${st.evidence > 60 ? 'officers saw it happen and we have it on camera' : 'several witnesses put the defendant at the scene'}. The People ask the court to take this seriously.`, model: by(pl) },
    { who: 'judge', name: JUDGE, text: al || 'Your defense?', model: by(al) },
  ]
  cs.choices = defenses(w, p, cs, out?.choices)
  savePf(w, p)
  push(w, p, { k: 'court', case: cs })
  return ok(undefined, { case: cs, model: opened.model, offline: !opened.model })
}

function ruleScore(text: string): number {
  const t = text.toLowerCase()
  let score = textScore(text) - 10
  if (/witness|evidence|camera|proof|alibi|identif/.test(t)) score += 10
  if (/sorry|apolog|restitution|pay (it )?back|community service|won.t happen again/.test(t)) score += 8
  if (/stupid|idiot|shut up|corrupt/.test(t)) score -= 25
  return clamp(score, 0, 100)
}

/** One round of the player's defense; the last round brings the verdict. */
export async function courtDefend(w: World, s: Session, p: Player, raw: string): Promise<Result> {
  const st = pf(w, p).crime
  const cs = st.case
  if (!cs || cs.status !== 'hearing') return fail('Court isn’t in session for you.')
  const text = str(raw, 900)
  if (text.length < 12) return fail('Say something in your defense.')
  cs.round++
  cs.transcript.push({ who: 'you', name: p.name, text })
  const facts = caseFacts(w, p, cs)
  const heard = aiOk(s, p)
    ? await askWith<CourtTurn>(
        `You play a Dallas courtroom: ${ROLES}. ${facts} This is defense round ${cs.round} of at most ${ROUNDS}. A defense that is gibberish, rude to the court or beside the point scores near 0, and the judge says so. Keep each line under 50 words and never put a speaker's name or title before it.`,
        courtHistory({ ...cs, transcript: cs.transcript.slice(0, -1) }),
        text,
        { name: 'hearing', description: 'The courtroom’s reply to the defense.', schema: COURT_SCHEMA },
        { maxTokens: 600, temperature: 0.8 },
      )
    : { data: null, model: null }
  // A second argument (another tab) closed the case while the court thought: its verdict stands.
  if (cs.status !== 'hearing' || st.case !== cs) return fail('The court already ruled.')
  const turn = heard.data
  const model = turn ? heard.model : null
  const score = turn ? Math.round(asNum(turn.defenseScore, 0, 100, 50)) : ruleScore(text)
  st.defense.push(score)
  const last = cs.round >= ROUNDS || (cs.round >= 2 && turn?.done === true)
  const QUESTIONS = ['Where were you when this happened?', 'Why should I believe you over the officers?', 'Anything else before I rule?']
  if (!last) {
    const pl = unlabel(asStr(turn?.prosecutor, 500))
    const jl = unlabel(asStr(turn?.judge, 500))
    cs.transcript.push(
      { who: 'prosecutor', name: DA, text: pl || (score > 55 ? 'A creative story, Your Honor. The evidence says otherwise.' : 'The defendant isn’t even denying it, Your Honor.'), model: pl ? model : null },
      { who: 'judge', name: JUDGE, text: jl || QUESTIONS[Math.min(cs.round - 1, 2)]!, model: jl ? model : null },
    )
    cs.choices = defenses(w, p, cs, jl ? turn?.choices : null)
    savePf(w, p)
    push(w, p, { k: 'court', case: cs })
    return ok(undefined, { case: cs, model, offline: !model })
  }
  cs.choices = []
  const verdict = decide(w, p, cs, unlabel(asStr(turn?.summary, 400)))
  // The rules decide the outcome, so the judge's last line is the verdict and its reason, never the model's guess.
  cs.transcript.push({ who: 'judge', name: JUDGE, text: `${verdict.summary} ${verdict.reason ?? ''}`.trim(), model: turn?.summary ? model : null })
  const msg = applyVerdict(w, p, cs, verdict)
  push(w, p, { k: 'court', case: cs })
  return ok(msg, { case: cs, verdict, crime: crimeView(w, p), model, offline: !model })
}

/** The court's rules: the model scored the defense; the evidence, priors and charges decide. Losing never costs more than the fine already paid. */
function decide(w: World, p: Player, cs: CourtCase, said: string): Verdict {
  const st = pf(w, p).crime
  const defense = st.defense.length ? st.defense.reduce((a, b) => a + b, 0) / st.defense.length : 40
  const priors = st.record.filter((r) => r.outcome !== 'pending' && r.outcome !== 'dismissed').length
  const severity = cs.charges.reduce((sum, ch) => sum + (SEVERITY[(Object.keys(CHARGE) as CrimeKind[]).find((k) => CHARGE[k] === ch) ?? 'mischief'] ?? 1), 0)
  const margin = defense - st.evidence * 0.6 - priors * 10 - (st.missed ? 15 : 0)
  const outcome: Verdict['outcome'] = margin >= 20 ? 'dismissed' : margin >= 0 ? 'fine' : margin >= -20 ? 'probation' : 'jail'
  const fine = outcome === 'dismissed' ? 0 : cs.bailPaid
  const jailHours = outcome === 'jail' ? Math.min(2, Math.max(1, Math.round(severity / 4))) : 0
  const probationDays = outcome === 'probation' ? 1 + Math.ceil(severity / 4) : 0
  const words: Record<Verdict['outcome'], string> = {
    dismissed: 'Case dismissed. The People didn’t prove it. Your fine comes back.',
    fine: `Guilty. The ${money(fine)} fine stands.`,
    probation: `Guilty. The fine stands, with ${probationDays} days of probation. Stay out of trouble.`,
    jail: `Guilty. The fine stands, and ${jailHours} more hour${jailHours === 1 ? '' : 's'} inside.`,
  }
  const why: Record<Verdict['outcome'], string> = {
    dismissed: 'The defense raised real doubt about the evidence.',
    fine: 'The evidence holds, but it’s a first offense and the defense was credible.',
    probation: 'The evidence is solid and the defense didn’t answer it.',
    jail: 'Strong evidence, a weak defense and the record speak for themselves.',
  }
  return { outcome, fine, jailHours, probationDays, summary: words[outcome], reason: said || why[outcome] }
}

/** Moves the money once: a dismissal gives back what was paid (the fine, or old bail); otherwise it stays paid. */
function applyVerdict(w: World, p: Player, cs: CourtCase, v: Verdict, quiet = false): string {
  const st = pf(w, p).crime
  const now = Date.now()
  const refund = v.outcome === 'dismissed' ? cs.bailPaid : 0
  cs.bailPaid = 0
  if (refund) credit(w, p, refund, 'Fine refunded')
  cs.verdict = v
  cs.status = 'closed'
  const rec = [...st.record].reverse().find((r) => r.outcome === 'pending')
  const entry: RecordEntry = { at: now, charges: cs.charges, outcome: v.outcome, fine: v.fine }
  if (rec) Object.assign(rec, entry)
  else st.record.push(entry)
  if (st.record.length > 30) st.record.shift()
  if (v.outcome === 'probation') st.probationUntil = now + v.probationDays * GAME_DAY_MS
  st.evidence = 0
  st.defense = []
  st.missed = false
  if (st.jail) release(w, p, 'Released by the court.')
  if (v.outcome === 'jail') jailPlayer(w, p, v.jailHours, 0, cs.charges[0] ?? 'sentence', true, `Sentenced: ${v.jailHours} hours.`)
  if (v.outcome !== 'dismissed' && !quiet) w.addNews(`${p.name} found guilty of ${cs.charges[0]}: ${v.outcome === 'jail' ? `${v.jailHours} hours in jail` : v.outcome}`, 'jail')
  // The closed case stays (with its verdict and transcript) until the next arrest, so the page shows it.
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  const money_ = refund ? `${money(refund)} back` : v.fine ? `${money(v.fine)} fine` : ''
  return `${v.summary}${v.reason ? ` ${v.reason}` : ''}${money_ ? ` (${money_}.)` : ''}`
}

// ---------------------------------------------------------------- hacking

interface HackJudged {
  quality: number
  noise: number
  narration: string
}

export async function hack(w: World, s: Session, p: Player, args: Args): Promise<Result> {
  const t = HACK_TARGETS.find((x) => x.id === str(args.target, 30))
  if (!t) return fail('Pick a target.')
  const approach = str(args.approach, 400)
  if (approach.length < 10) return fail('How are you going to do it?')
  const st = pf(w, p).crime
  const now = Date.now()
  if ((st.cooldowns[`h:${t.id}`] ?? 0) > now) return fail('Too soon. They’re watching their logs.')
  st.cooldowns[`h:${t.id}`] = now + hoursMs(ECON.crime.hackCooldownHours)
  // play: the Hacker app's terminal puzzle (0..1) makes it likelier and quieter.
  const puzzle = clamp(Number(args.puzzle) || 0, 0, 1)
  return runHack(w, s, p, t, approach, skillLevel(p, 'engineering') + Math.floor(st.hackXp / 150), str(args.building, 60), undefined, puzzle)
}

/** Runs a hack for the player or, with `by`, for an employee on an errand (heat still lands on the player). */
export async function runHack(w: World, s: Session | undefined, p: Player, t: HackTarget, approach: string, level: number, buildingId = '', by?: string, puzzle = 0): Promise<Result> {
  const st = pf(w, p).crime
  const now = Date.now()
  const judged =
    !by && aiOk(s, p)
      ? await ask<HackJudged>(
          `You referee a hacking move in a video game. Target: ${t.name} (security ${t.security}/10): ${t.blurb}. Judge the player's plan on cleverness and fit for this target, in game terms only. Never add real technical detail.`,
          [],
          approach,
          { name: 'referee', description: 'Your read of the plan.', schema: { type: 'object', properties: { quality: { type: 'integer', description: '0..100 how clever and fitting the plan is.' }, noise: { type: 'integer', description: '0..100 how loud and traceable it is.' }, narration: { type: 'string', description: 'Two short sentences of what happens, vague and funny, no real techniques.' } }, required: ['quality', 'noise', 'narration'] } },
          { maxTokens: 250 },
        )
      : null
  const quality = judged ? asNum(judged.quality, 0, 100, 50) : textScore(approach, -5)
  const noise = judged ? asNum(judged.noise, 0, 100, 50) : 45
  const chance = clamp(0.12 + quality / 160 + (level - t.security) * 0.06 + puzzle * 0.3, 0.05, 0.92)
  const success = Math.random() < chance
  const detected = Math.random() < clamp(0.08 + noise / 250 + t.security * 0.025 - level * 0.02 + (success ? 0 : 0.15) - puzzle * 0.1, 0.03, 0.85)
  st.hackXp += success ? 50 : 20
  const gained: { cash?: number; leads?: number; loot?: Loot; access?: string; rides?: boolean } = {}
  const lines: string[] = []
  const c = w.company(p)
  const day = worldTime(now).day
  const q = 0.5 + quality / 100
  if (success) {
    if (t.reward === 'money') {
      const [lo, hi] = t.id === 'atm_kiosk' ? [300, 2500] : [40, 400]
      const cap = Math.max(0, ECON.crime.hackCashDayCap - (st.tally[`cash:${day}`] ?? 0))
      const cash = Math.min(cap, Math.round((lo + Math.random() * (hi - lo)) * q))
      st.tally[`cash:${day}`] = (st.tally[`cash:${day}`] ?? 0) + cash
      credit(w, p, cash, t.name)
      gained.cash = cash
      lines.push(cash ? `${money(cash)} into the company account. Don’t ask.` : 'The kiosk is empty today.')
    } else if (t.reward === 'leads' || t.reward === 'data') {
      const big = t.reward === 'data'
      const value = Math.round((big ? 2000 + Math.random() * 18_000 : 200 + Math.random() * 1300) * q)
      const loot: Loot = { id: uid(), kind: 'data', item: t.id, name: big ? 'A competitor’s customer list' : 'Who-is-building-what notes', value, from: t.name, at: now }
      st.loot.push(loot)
      gained.loot = loot
      if (c) {
        const n = big ? 2 + Math.floor(Math.random() * 4) : 1 + Math.floor(Math.random() * 3)
        addLeads(w, c, n, by ?? 'a hack')
        gained.leads = n
        if (big && c.competitors[0]) c.competitors[0].share = Math.max(0.01, c.competitors[0].share - 0.02)
        w.saveCompany(c)
        w.sendCompany(c)
      }
      lines.push(`Data worth about ${money(value)}${gained.leads ? ` and ${gained.leads} leads` : ''}.`)
    } else if (t.reward === 'access') {
      const here = buildingById(buildingId) ?? buildingOfMap(s?.map ?? '')
      const at = whereIs(w, p)
      const ref = here ? { building: here.id, name: here.name } : (() => {
        const n = nearestOfKind(['office', 'startup_loft', 'coworking', 'apartments'], at.x, at.y)
        return n?.building ? { building: n.building, name: n.name } : null
      })()
      if (ref) {
        st.access = st.access.filter((a) => a.until > now && a.building !== ref.building).concat({ ...ref, until: now + GAME_DAY_MS })
        gained.access = ref.building
        lines.push(`You’re in: ${ref.name}, until tomorrow.`)
      }
      if (t.id === 'badge_access' && Math.random() < 0.4) {
        const loot: Loot = { id: uid(), kind: 'goods', item: 'monitor', name: 'A spare monitor', value: 400, from: ref?.name ?? t.name, at: now }
        st.loot.push(loot)
        gained.loot = loot
      }
    } else if (t.reward === 'rides') {
      st.freeRidesUntil = now + GAME_DAY_MS
      gained.rides = true
      lines.push('Waymo thinks you paid. Free rides until tomorrow.')
    }
  } else lines.push('It didn’t work.')
  pruneTally(st, day)
  if (st.loot.length > 40) st.loot.splice(0, st.loot.length - 40)
  let response: Response = 'none'
  if (detected) {
    response = addHeat(w, p, 'hack', 2 + Math.round(t.security / 3), false, gained.cash ?? 0)
    lines.push(by ? `It was traced back to your company.` : 'Someone noticed. You’re on the watchlist.')
  }
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  const narration = asStr(judged?.narration, 300) || (success ? 'You keep your head down and it just works.' : 'Something beeps. You walk away briskly.')
  return ok(`${narration} ${lines.join(' ')}`.trim(), { success, detected, response, gained, crime: crimeView(w, p) })
}

// ---------------------------------------------------------------- loot

/**
 * Sells stolen data to the phone's broker, at its value, up to the broker's cash for the day.
 * Goods and furniture sell at the Dallas Farmers Market or by phone (market.ts), or at a pawn shop.
 */
export function lootSell(w: World, p: Player, id: string): Result {
  const st = pf(w, p).crime
  const loot = st.loot.find((l) => l.id === id)
  if (!loot) return fail('You don’t have that.')
  if (loot.kind !== 'data') return fail('The broker only buys data. Sell goods at the Dallas Farmers Market, or from your phone (Amazon → Sell).')
  const day = worldTime(Date.now()).day
  const sold = st.tally[`broker:${day}`] ?? 0
  const pay = Math.min(Math.round(Math.max(0, loot.value)), ECON.crime.brokerDayCap - sold)
  if (pay <= 0) return fail('The broker is out of cash today. Try tomorrow.')
  st.tally[`broker:${day}`] = sold + pay
  pruneTally(st, day)
  st.loot = st.loot.filter((l) => l !== loot)
  credit(w, p, pay, `Sold ${loot.name.charAt(0).toLowerCase()}${loot.name.slice(1)}`)
  savePf(w, p)
  w.savePlayer(p)
  w.sendMe(p)
  pushCrime(w, p)
  return ok(`Sold ${loot.name} for ${money(pay)}. No questions asked.`, { crime: crimeView(w, p) })
}

/** Puts a stolen piece of furniture in the player's home or their company's office. */
export function lootPlace(w: World, p: Player, args: Args): Result {
  const st = pf(w, p).crime
  const loot = st.loot.find((l) => l.id === str(args.id, 20) && l.kind === 'furniture')
  if (!loot) return fail('You don’t have that.')
  const unitId = str(args.unit, 80)
  const us = w.units.get(unitId)
  if (!us?.tenant || (us.tenant.id !== p.id && !(us.tenant.companyId && us.tenant.companyId === p.companyId))) return fail('Only in your own place.')
  const k = objectKind(loot.item)
  const map = getMap(unitId, { unit: (id) => w.units.get(id), day: worldTime(Date.now()).day })
  if (!k || !map) return fail('It doesn’t fit there.')
  if (us.furniture.length >= 120) return fail('There’s no more room.')
  const x = Math.round(Number(args.x) || 0)
  const y = Math.round(Number(args.y) || 0)
  for (let yy = y; yy < y + k.foot[1]; yy++)
    for (let xx = x; xx < x + k.foot[0]; xx++) if (xx < 0 || yy < 0 || xx >= map.w || yy >= map.h - 1 || map.cells[yy * map.w + xx] !== Cell.Open) return fail('Something’s in the way.')
  const next: UnitState = { ...us, furniture: [...us.furniture, { kind: k.id, x, y }] }
  w.saveUnit(next)
  w.broadcast({ t: 'unit', unit: next })
  st.loot = st.loot.filter((l) => l !== loot)
  savePf(w, p)
  pushCrime(w, p)
  return ok(`${loot.name} looks right at home. Don’t ask where it came from.`, { crime: crimeView(w, p) })
}

// ---------------------------------------------------------------- the clock

/** Every second, for players online: heat cools, stays end, and a fine nobody contested stands. */
export function crimeTick(w: World, p: Player, now: number): void {
  const st = pf(w, p).crime
  const before = watchLevel(st.heat)
  let changed = false
  if (!st.pursuit && st.heat > 0) {
    const rate = st.probationUntil > now ? COOL_PER_MIN / 2 : COOL_PER_MIN
    st.heat = Math.max(0, st.heat - (rate * (now - st.at)) / 60_000)
  }
  st.at = now
  // A pursuit that never caught or lost them fades after a while.
  if (st.pursuit && now - st.pursuit.since > st.pursuit.escapeMs * 4) {
    st.pursuit = null
    changed = true
  }
  if (st.jail && !p.jail) {
    // Bail paid through the old bail desk.
    if (st.case && !st.jail.sentence) st.case.bailPaid += st.jail.bail
    st.jail = null
    changed = true
  }
  if (st.jail && now >= st.jail.releaseAt) {
    release(w, p, st.jail.sentence ? 'Sentence served.' : 'Released. Don’t miss court.')
    w.sendMe(p)
    changed = true
  }
  const cs = st.case
  if (cs && cs.status === 'pending' && !st.jail && now > cs.courtAt + hoursMs(COURT_WINDOW_H)) {
    applyVerdict(w, p, cs, { outcome: 'fine', fine: cs.bailPaid, jailHours: 0, probationDays: 0, summary: `No contest. The ${money(cs.bailPaid)} fine stands.` }, true)
    changed = true
  }
  if (changed || watchLevel(st.heat) !== before) {
    savePf(w, p)
    pushCrime(w, p)
  }
}

/** On join: no chase carries over; a hearing left half-done long ago can be started again. */
export function crimeJoin(w: World, p: Player): void {
  const st = pf(w, p).crime
  const now = Date.now()
  st.at = now
  st.pursuit = null
  if (st.case?.status === 'hearing' && now - (st.case.courtAt ?? 0) > hoursMs(48)) st.case.status = 'pending'
  savePf(w, p)
}

/** A marketing stunt that crossed a line: chalk on the sidewalk, a banner on a bridge. */
export function stuntHeat(w: World, p: Player, witnesses: number): Response {
  const r = addHeat(w, p, 'mischief', witnesses, false, 0)
  pushCrime(w, p)
  return r
}
