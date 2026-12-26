// A founder's life outside the company: injuries and the hospital (Baylor University Medical Center or Baylor; Oscar pays
// past the deductible, otherwise the bill becomes medical debt), cars (Tesla, a used Prius) with
// damage, repairs and Lemonade cover, skipping time (a shift, a hospital stay, building), eating
// (a productivity boost), month-to-month homes and offices (haggled with the landlord in
// negotiate.ts, then signed here at the agreed rent), Waymo rides anywhere, and the inventory
// (sell, carry furniture, place it). skip(), consume() and hurtPlayer() are exported for modules.

import { money } from '../src/engine/math'
import { Cell, TILE } from '../src/engine/types'
import { addBoost, boostText, HOME_BOOST } from '../src/shared/boosts'
import { GAME_HOUR_MS } from '../src/shared/clock'
import { rideQuote } from '../src/shared/rides'
import { GAME_MONTH_S } from '../src/shared/tycoon'
import type { Company, Delivery, Player } from '../src/shared/model'
import { carDef, CARS, FURNITURE_PREFIX, HEALTH_PLANS, INVENTORY_SLOTS, isFurniture, itemBoost, type ItemDef, itemDef, resaleValue, SFO_FOOD_COURT } from '../src/worlds/sf/items'
import { getMap, streetExit, type UnitState } from '../src/worlds/sf/maps'
import { objectKind } from '../src/worlds/sf/objects'
import { buildingById } from '../src/worlds/sf/regions'
import { carRepair, carValue, homeTier, hospitalBill, payMedicalBill, type SkipActivity, type SkipResult, skipHours, type WorkPlace } from '../src/worlds/sf/sim'
import { unitDirectory } from '../src/worlds/sf/units'
import { noteEvent } from './founding'
import { homeDetail, listHomes, pickHome } from './housing'
import { type ActCtx, type Args, buildingOf, buildingsOf, clamp, credit, ctxFor, fail, FF_SPENT, ffLeft, frontOf, moduleAction, moneyNote, num, ok, onStreet, pay, registerModule, spawnIn, standable, str, today, useFf, warp, whereIs } from './kit' // neg: moduleAction
import type { Session, World } from './world'

/** Monthly rent the player pays for their home (0 without one). */
export function homeRent(w: World, p: Player): number {
  if (!p.home) return 0
  const u = w.units.get(p.home)
  return u?.tenant?.id === p.id ? (u.rent ?? 0) : 0
}

// ---------------------------------------------------------------- health and the hospital

/** Hours a stay lasts. */
const STAY_HOURS = 18

/** Takes a player to the nearest hospital: the bill is settled on admission. */
export function admit(w: World, p: Player, reason: string): void {
  if (p.hospital) return
  const s = w.online.get(p.id)
  const near = s ? whereIs(s) : null
  const all = buildingsOf('hospital', near)
  const b = all.find((x) => x.kind === 'hospital') ?? all[0]
  const now = Date.now()
  const bill = hospitalBill(STAY_HOURS)
  const c = w.company(p)
  const paid = c ? payMedicalBill(p, c, bill, today()) : { paid: 0, covered: 0, debt: 0 }
  if (c) w.saveCompany(c)
  const name = b?.name ?? 'Baylor University Medical Center'
  p.hospital = { building: b?.id ?? '', name, admitted: now, until: now + STAY_HOURS * GAME_HOUR_MS, reason, bill, paid: paid.paid }
  p.health = Math.max(p.health, 5)
  if (b) {
    const map = `b:${b.id}:0`
    warp(w, p, { map, ...spawnIn(w, map) }, `You ${reason}. An ambulance took you to ${name}.`)
  }
  const who = paid.covered ? `Oscar paid ${money(paid.covered)}; the company paid ${money(paid.paid)}${paid.debt ? ` and owes ${money(paid.debt)}` : ''}.` : `No insurance: ${money(bill)} added to the company’s medical debt.`
  w.toast(p, `Admitted to ${name}. Bill ${money(bill)}. ${who}`, 'bad')
  w.savePlayer(p)
  w.sendMe(p)
  if (c) w.sendCompany(c)
}

/** Lets a player out, patched up. */
export function discharge(w: World, p: Player, early = false): void {
  if (!p.hospital) return
  if (!early) p.health = Math.max(p.health, 75)
  const name = p.hospital.name
  p.hospital = null
  w.toast(p, early ? `You checked yourself out of ${name}.` : `Discharged from ${name}. Take it easy.`, 'good')
  w.savePlayer(p)
  w.sendMe(p)
}

/** Damage from anything (a crash, a car, the police): health 0 means the hospital. */
export function hurtPlayer(w: World, p: Player, hp: number, reason: string): void {
  if (p.hospital || hp <= 0) return
  p.health = Math.max(0, p.health - hp)
  if (p.health <= 0) admit(w, p, reason)
  else {
    w.savePlayer(p)
    w.sendMe(p)
  }
}

/** Damage a page may report per event (walking, in a car), per minute, and how often. */
const HURT = { walking: 30, inCar: 15, perMinute: 60, gapMs: 1200 }

function hurt(ctx: ActCtx, args: Args) {
  const { w, s, p, now } = ctx
  const sev = clamp(num(args.severity), 0, 1)
  if (!sev || p.hospital || p.jail || p.intro.phase !== 'done') return ok()
  s.hurt = s.hurt.filter(([t]) => t > now - 60_000)
  const last = s.hurt[s.hurt.length - 1]
  if (last && last[0] > now - HURT.gapMs) return ok()
  const inCar = args.car === true && !!p.car
  const recent = s.hurt.reduce((a, [, h]) => a + h, 0)
  const hp = Math.min(Math.max(1, Math.round(sev * (inCar ? HURT.inCar : HURT.walking))), Math.max(0, HURT.perMinute - recent))
  const cause = ['crash', 'hit', 'fall', 'fight', 'drone'].includes(str(args.cause, 10)) ? str(args.cause, 10) : 'hit'
  let note: string | undefined
  if (inCar && p.car) {
    p.car.damage = Math.min(100, p.car.damage + Math.round(sev * 35))
    if (p.car.damage >= 100) note = totalCar(w, p)
  }
  if (hp > 0) {
    s.hurt.push([now, hp])
    hurtPlayer(w, p, hp, cause === 'crash' ? 'crashed' : cause === 'hit' ? 'were hit by a car' : 'got hurt')
  }
  return ctx.done(ok(note, { health: Math.round(p.health), car: p.car?.damage ?? null, hospital: !!p.hospital }))
}

/** A car past saving: Lemonade pays out its value if insured. */
function totalCar(w: World, p: Player): string {
  const car = p.car!
  const def = CARS[car.model]
  const payout = car.insured ? Math.round((def?.price ?? 0) * 0.6) : 0
  credit(w, p, payout, 'Lemonade payout')
  p.car = null
  if (p.vehicle && CARS[p.vehicle]) p.vehicle = null
  p.items = p.items.filter((i) => i.id !== 'car_keys')
  w.toast(p, `Your ${def?.name ?? 'car'} is totaled.${payout ? ` Lemonade paid ${money(payout)}.` : ' No insurance.'}`, 'bad')
  return payout ? `Totaled. Lemonade paid ${money(payout)}.` : 'Totaled, and uninsured.'
}

function leaveHospital(ctx: ActCtx) {
  if (!ctx.p.hospital) return fail('You’re not in hospital.')
  discharge(ctx.w, ctx.p, true)
  return ctx.done(ok('Checked out against medical advice.'))
}

function insure(ctx: ActCtx, args: Args) {
  const { p, day } = ctx
  const kind = str(args.kind, 10)
  if (kind === 'health') {
    const plan = str(args.plan, 10)
    if (plan === 'none') {
      if (!p.insurance.health) return fail('You don’t have Oscar.')
      p.insurance.health = null
      return ctx.done(ok('Oscar cancelled.'))
    }
    if (plan !== 'bronze' && plan !== 'gold') return fail('Pick Bronze or Gold.')
    const def = HEALTH_PLANS[plan]
    if (p.insurance.health?.plan === plan) return fail(`You already have ${def.name}.`)
    const err = pay(ctx.w, p, def.premium, `Oscar ${def.name}`)
    if (err) return fail(`${def.name} is ${money(def.premium)} a month. ${err}`)
    const prev = p.insurance.health
    p.insurance.health = { plan, deductibleLeft: prev ? Math.min(prev.deductibleLeft, def.deductible) : def.deductible, resets: prev?.resets ?? day + 30, paidTo: day + 30 }
    return ctx.done(ok(`${def.name}: ${money(def.premium)} a month, ${money(def.deductible)} deductible.`))
  }
  if (kind === 'car') {
    if (!p.car) return fail('You don’t own a car.')
    const on = args.on !== false
    const def = CARS[p.car.model]!
    if (!on) {
      p.car.insured = false
      return ctx.done(ok('Lemonade cancelled.'))
    }
    if (p.car.insured) return fail('Already insured with Lemonade.')
    const err = pay(ctx.w, p, def.insurance, 'Lemonade')
    if (err) return fail(`Lemonade is ${money(def.insurance)} a month. ${err}`)
    p.car.insured = true
    p.car.insuredTo = day + 30
    return ctx.done(ok(`Lemonade: ${money(def.insurance)} a month. Claims over $500 are covered.`))
  }
  return fail('Insure what?')
}

function payDebt(ctx: ActCtx, args: Args) {
  const { c } = ctx
  if (!c || c.debt <= 0) return fail('The company doesn’t owe anything.')
  const want = num(args.amount) || c.debt
  const amount = Math.floor(Math.min(want, c.debt, Math.max(0, c.cash)))
  if (amount <= 0) return fail(`${c.name} has ${money(c.cash)}.`)
  c.cash -= amount
  c.debt -= amount
  moneyNote(ctx.w, c, -amount, 'Medical debt')
  return ctx.done(ok(c.debt ? `Paid ${money(amount)}. ${money(c.debt)} to go.` : `Paid ${money(amount)}. Debt free.`))
}

// ---------------------------------------------------------------- cars

/** Where a new or towed car is left: next to you outdoors, or outside the building you're in. */
function curbside(s: Session): { map: string; x: number; y: number } | null {
  if (s.map === 'sf' || s.map === 'peninsula') return { map: s.map, x: s.x + 2 * TILE, y: s.y }
  const b = buildingOf(s.map)
  if (!b) return null
  const e = streetExit(b)
  return { map: b.map, x: e.x * TILE + 16, y: e.y * TILE + 16 }
}

function carBuy(ctx: ActCtx, args: Args) {
  const { w, s, p, day } = ctx
  const def = carDef(str(args.model, 20))
  if (!def) return fail('Pick a Model 3, Model Y, Cybertruck or a used Prius.')
  const trade = p.car ? carValue(p.car.model, p.car.damage) : 0
  if (p.car?.model === def.id) return fail(`You already drive a ${def.name}.`)
  const net = def.price - trade
  const err = net > 0 ? pay(w, p, net, def.name) : null
  if (err) return fail(`The ${def.name} is ${money(def.price)}${trade ? ` (${money(trade)} for your old car)` : ''}. ${err}`)
  if (net < 0) credit(w, p, -net, 'Trade-in')
  const plate = `${Math.floor(Math.random() * 9) + 1}${'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(Math.random() * 23)]}${'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(Math.random() * 23)]}${'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(Math.random() * 23)]}${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`
  p.car = { model: def.id, damage: 0, insured: false, insuredTo: 0, plate, parked: curbside(s), bought: day }
  p.vehicle = def.id
  if (!p.items.some((i) => i.id === 'car_keys')) p.items.push({ id: 'car_keys', qty: 1 })
  p.stats.cars = (p.stats.cars ?? 0) + 1
  noteEvent(w, p, 'buy', { item: def.id })
  return ctx.done(ok(`${def.name} delivered${trade ? `, old car traded in for ${money(trade)}` : ''}. It’s parked outside.`, { car: p.car }))
}

function carSell(ctx: ActCtx) {
  const { p } = ctx
  if (!p.car) return fail('You don’t own a car.')
  const value = carValue(p.car.model, p.car.damage)
  const name = CARS[p.car.model]?.name ?? 'car'
  credit(ctx.w, p, value, `Sold the ${name}`)
  p.car = null
  if (p.vehicle && CARS[p.vehicle]) p.vehicle = null
  p.items = p.items.filter((i) => i.id !== 'car_keys')
  return ctx.done(ok(`Sold your ${name} for ${money(value)}.`))
}

function carPark(ctx: ActCtx, args: Args) {
  const { p } = ctx
  if (!p.car) return fail('You don’t own a car.')
  const map = str(args.map, 20)
  if (map !== 'sf' && map !== 'peninsula') return fail('Park it outside.')
  const x = num(args.x)
  const y = num(args.y)
  if (!x || !y) return fail('Where?')
  p.car.parked = { map, x: Math.round(x), y: Math.round(y) }
  return ctx.done(ok())
}

function carRepairAction(ctx: ActCtx) {
  const { s, p } = ctx
  if (!p.car) return fail('You don’t own a car.')
  if (p.car.damage <= 0) return fail('It’s fine.')
  const r = carRepair(p.car.model, p.car.damage, p.car.insured)
  // Fixed remotely: towed to Tesla service (or a body shop) and brought back to you.
  const total = r.pay + 150
  const err = pay(ctx.w, p, total, 'Repair and tow')
  if (err) return fail(`The repair is ${money(r.cost)}; you pay ${money(r.pay)} plus a ${money(150)} tow. ${err}`)
  p.car.damage = 0
  p.car.parked = curbside(s) ?? p.car.parked
  return ctx.done(ok(p.car.insured ? `Repaired. Lemonade paid ${money(r.cost - r.pay)}.` : `Repaired for ${money(r.cost)}.`))
}

// ---------------------------------------------------------------- skipping time

/** Where founder work happens, for its speed. */
export function workPlaceOf(_w: World, s: Session, p: Player, c: Company): WorkPlace {
  const b = buildingOf(s.map)
  if (s.map === c.office || c.extraOffices?.includes(s.map)) return 'office'
  if (s.map === p.home) return 'home'
  if (b?.kind === 'coworking') return 'coworking'
  if (b?.kind === 'hacker_house' || s.map.startsWith('u:')) return 'hacker_house'
  if (b?.kind === 'cafe') return 'cafe'
  if (s.map === 'sf') return 'park'
  return 'other'
}

/**
 * Skips `hours` of an activity for one player: wages, product, healing, the company's costs and the
 * player's living costs for those hours, then a short animation on their page. Modules call it
 * for their own waits (jail: activity 'jail').
 */
export function skip(w: World, p: Player, hours: number, activity: SkipActivity, o: { where?: WorkPlace; wage?: number; label?: string } = {}): SkipResult {
  const c = w.company(p)
  let h = clamp(Math.round(hours), 1, 72)
  if (activity === 'hospital' && p.hospital) h = clamp(Math.ceil((p.hospital.until - Date.now()) / GAME_HOUR_MS), 1, 72)
  const res = skipHours(p, c, h, activity, { rent: homeRent(w, p), day: today(), wage: o.wage ?? (activity === 'work' ? p.job?.wage : undefined), where: o.where })
  if (activity === 'hospital' && p.hospital) discharge(w, p)
  if (activity === 'work' && p.job) p.job.hours += res.hours
  if ((activity === 'work' || activity === 'build') && res.hours) noteEvent(w, p, 'work', { n: res.hours })
  if (res.earned) noteEvent(w, p, 'earn', { n: res.earned })
  if (res.shipped && c) {
    c.log.push({ day: today(), text: res.shipped })
    w.toast(p, res.shipped, 'good')
  }
  const lines: string[] = []
  if (res.earned) lines.push(`+${money(res.earned)} wages`)
  if (res.built && c) lines.push(`Built ${Math.round(res.built * 10) / 10} days of product`)
  if (res.shipped) lines.push(res.shipped)
  if (res.living) lines.push(`−${money(res.living)} rent and bills`)
  if (res.burn && c) lines.push(`−${money(res.burn)} ${c.name} costs`)
  if (res.earned) moneyNote(w, c, res.earned, `Wages${p.job ? `, ${p.job.employer}` : ''}`)
  if (res.living + res.burn) moneyNote(w, c, -(res.living + res.burn), res.burn ? 'Rent, bills and company costs' : 'Rent and bills')
  const s = w.online.get(p.id)
  if (s) w.send(s, { t: 'skip', activity: o.label ?? activity, hours: res.hours, lines })
  w.savePlayer(p)
  w.sendMe(p)
  if (c) {
    w.saveCompany(c)
    w.sendCompany(c)
  }
  return res
}

/**
 * Eats, drinks or goes to something now: its boost starts (items.ts itemBoost: a meal's or a
 * coffee's, an outing's, sized by the price) and health items heal. Returns "+20% productivity
 * for 3 min", or null when it gives no boost.
 */
export function consume(p: Player, def: ItemDef, now: number): string | null {
  if (def.health) p.health = clamp(p.health + def.health, 0, 100)
  const b = itemBoost(def, now)
  return b ? boostText(addBoost(p, b, now), now) : null
}

export interface SkipQuote {
  hours: number
  burn: number
  living: number
  earned: number
}

/** What a skip would cost, worked out on a copy: nothing changes. For a confirm before the real one. */
export function quoteSkip(w: World, p: Player, hours: number, activity: SkipActivity, o: { where?: WorkPlace; wage?: number } = {}): SkipQuote {
  const me = structuredClone(p)
  const c = w.company(p)
  const co = c ? structuredClone(c) : null
  const h = activity === 'hospital' && p.hospital ? clamp(Math.ceil((p.hospital.until - Date.now()) / GAME_HOUR_MS), 1, 72) : clamp(Math.round(hours), 1, 72)
  const r = skipHours(me, co, h, activity, { rent: homeRent(w, p), day: today(), wage: o.wage ?? (activity === 'work' ? p.job?.wage : undefined), where: o.where })
  return { hours: r.hours, burn: r.burn, living: r.living, earned: r.earned }
}

/** One line for a confirm: "8h · costs $420 · bills $33 · wages +$240". */
export const quoteLine = (q: SkipQuote) => [`${q.hours}h`, q.burn ? `costs ${money(q.burn)}` : '', q.living ? `bills ${money(q.living)}` : '', q.earned ? `wages +${money(q.earned)}` : ''].filter(Boolean).join(' · ')

const SKIPPABLE = ['work', 'build', 'hospital', 'wait'] as const

function skipAction(ctx: ActCtx, args: Args) {
  const { w, s, p, c, now, day } = ctx
  const activity = str(args.activity, 12) as (typeof SKIPPABLE)[number]
  if (!SKIPPABLE.includes(activity)) return fail('Skip what?')
  if (now - s.lastSkip < 2_000) return fail('One moment.')
  let hours = clamp(Math.round(num(args.hours) || 8), 1, 24)
  // Working a job or building is fast-forwarded a day's worth at most each day; waiting is free.
  const counted = activity === 'work' || activity === 'build'
  if (counted) {
    const left = ffLeft(p, day)
    if (left <= 0) return fail(FF_SPENT)
    hours = Math.min(hours, left)
  }
  let where: WorkPlace | undefined
  if (activity === 'hospital' && !p.hospital) return fail('You’re not in hospital.')
  if (p.hospital && activity !== 'hospital') return fail('You’re in hospital. Skip the stay first.')
  if (activity === 'work') {
    if (!p.job) return fail('No job. Ask anyone if they’re hiring.')
    const b = buildingOf(s.map)
    if (p.job.building && b?.id !== p.job.building) return fail(`Your shifts are at ${p.job.employer}. Take a Waymo there.`)
  }
  if (activity === 'build') {
    if (!c) return fail('Pitch your idea first.')
    if (c.stage === 'dead') return fail(`${c.name} has shut down.`)
    where = workPlaceOf(w, s, p, c)
    if (where === 'coworking' && !p.memberships.desk_day && !p.memberships.desk_month) return fail('Members only. Buy a day pass at the front desk.')
  }
  // `quote: true` prices it without running it, for the confirm.
  if (args.quote === true) {
    const q = quoteSkip(w, p, hours, activity, { where })
    return ok(quoteLine(q), q)
  }
  s.lastSkip = now
  const res = skip(w, p, hours, activity, { where })
  if (counted) useFf(p, day, res.hours)
  return ok(undefined, { hours: res.hours, earned: res.earned, living: res.living, burn: res.burn, built: res.built, shipped: res.shipped })
}

function quitJob(ctx: ActCtx) {
  if (!ctx.p.job) return fail('You don’t have a job.')
  const was = ctx.p.job.employer
  ctx.p.job = null
  return ctx.done(ok(`You quit ${was}.`))
}

// ---------------------------------------------------------------- homes and offices

/** Every free home (or office) for rent, with its tier, neighbourhood and price, nearest first. */
/**
 * Zillow: every building with something free, its units grouped under it, with the commute,
 * transit, safety, noise, amenities, pros and cons (housing.ts). `building` returns one with all
 * its units; `flat` returns the old one-row-per-unit list.
 */
function homes(ctx: ActCtx, args: Args) {
  const { w, p, c, day } = ctx
  const kind = str(args.kind, 10) === 'office' ? 'office' : 'home'
  if (str(args.building, 80)) {
    const one = homeDetail(w, p, c, str(args.building, 80), day)
    return one ? ok(undefined, one) : fail('No such building.')
  }
  if (args.flat !== true) {
    const bbox = Array.isArray(args.bbox) && args.bbox.length === 4 && args.bbox.every((v) => typeof v === 'number' && isFinite(v)) ? (args.bbox as [number, number, number, number]) : undefined
    const sort = str(args.sort, 10)
    return ok(undefined, listHomes(w, p, c, { kind, tier: str(args.tier, 12) || undefined, max: num(args.max) || undefined, beds: typeof args.beds === 'number' ? num(args.beds) : undefined, hood: str(args.hood, 40) || undefined, commute: num(args.commute) || undefined, bbox, sort: sort === 'commute' || sort === 'newest' || sort === 'price' ? sort : 'best', limit: num(args.limit) || undefined }, day))
  }
  return flatHomes(ctx, args)
}

/** The old list: one row per free unit. */
function flatHomes(ctx: ActCtx, args: Args) {
  const { w, s } = ctx
  const office = str(args.kind, 10) === 'office'
  const tier = str(args.tier, 12)
  const max = num(args.max) || Infinity
  // Off the map (DAL, a station, indoors elsewhere) there is no "nearest": list by price instead.
  const here = whereIs(s) ?? { map: '', x: 0, y: 0 }
  const rows = []
  for (const u of unitDirectory().values()) {
    if (u.npc || w.units.get(u.id)?.tenant) continue
    if (office !== (u.kind === 'office')) continue
    if (u.rent > max) continue
    const b = buildingById(u.building)
    if (!b?.door) continue
    const t = office ? (b.tier >= 4 ? 'luxury' : b.tier <= 1 ? 'sketchy' : 'standard') : homeTier(b, u.rent)
    if (tier && t !== tier) continue
    rows.push({ id: u.id, label: u.label, kind: u.kind, size: u.size, building: b.name, buildingId: b.id, district: b.district, tier: t, rent: u.rent, capacity: u.capacity, dist: b.map === here.map ? Math.round(Math.hypot(b.door.x - here.x, b.door.y - here.y)) : 99_999, x: b.door.x, y: b.door.y, map: b.map })
  }
  rows.sort((a, b) => a.dist - b.dist || a.rent - b.rent)
  // A few from every tier, so the cheap rooms and the penthouses both show.
  const per: Record<string, number> = {}
  const out = rows.filter((r) => (per[r.tier] = (per[r.tier] ?? 0) + 1) <= (tier ? 40 : 12))
  return ok(undefined, out)
}

/** Ends a rental: the deposit comes back, the furniture goes to the curb. */
function vacate(w: World, p: Player, c: Company | null, id: string): number {
  const st = w.units.get(id)
  const office = id.startsWith('s:')
  let refund = 0
  if (office && c) {
    refund = c.deposits[id] ?? 0
    delete c.deposits[id]
    c.cash += refund
    moneyNote(w, c, refund, 'Deposit back')
    const info = unitDirectory().get(id)
    c.rent = Math.max(0, c.rent - (st?.rent ?? info?.rent ?? 0))
    c.seats = Math.max(0, c.seats - (info?.capacity ?? 0))
    if (c.office === id) c.office = c.extraOffices?.shift() ?? null
    else c.extraOffices = (c.extraOffices ?? []).filter((x) => x !== id)
    w.saveCompany(c)
  } else {
    refund = p.deposits[id] ?? 0
    delete p.deposits[id]
    credit(w, p, refund, 'Deposit back')
    if (p.home === id) p.home = null
  }
  const state: UnitState = { id, furniture: [] }
  w.saveUnit(state)
  w.broadcast({ t: 'unit', unit: state })
  return refund
}

// neg: split out of rent, so negotiate.ts can check before haggling.
/** Why this player can't rent a unit at any price, or null. */
export function leaseRefusal(w: World, _p: Player, c: Company | null, id: string): string | null {
  const u = unitDirectory().get(id)
  if (!u) return 'No such place.'
  if (u.npc) return `${u.occupant ?? 'Someone'} lives there.`
  const st = w.units.get(id)
  if (st?.tenant) return `${st.tenant.company ?? st.tenant.name} already rents it.`
  if (u.kind === 'office') {
    if (!c) return 'Offices are rented by companies. Pitch your idea first.'
    if (c.office && (c.extraOffices?.length ?? 0) >= 5) return `${c.name} already rents six suites.`
  }
  return null
}

// neg: no instant leases: the landlord haggles first (server/negotiate.ts), whose neg_accept signs with signLease.
function rent(ctx: ActCtx, args: Args) {
  const id = str(args.unit, 80)
  const why = leaseRefusal(ctx.w, ctx.p, ctx.c, id)
  if (why) return fail(why)
  const u = unitDirectory().get(id)!
  const open = moduleAction('neg_open')
  return open ? open(ctx, { kind: u.kind === 'office' ? 'office' : 'rent', target: id }) : signLease(ctx, id, u.rent)
}

/** Signs a month-to-month lease at an agreed monthly rent: a month's deposit unless a home's `deposit` says otherwise. */
export function signLease(ctx: ActCtx, id: string, price: number, deposit = price) {
  const { w, p, c, day } = ctx
  const why = leaseRefusal(w, p, c, id)
  if (why) return fail(why)
  const u = unitDirectory().get(id)!
  const st = w.units.get(id)
  const b = buildingById(u.building)
  const office = u.kind === 'office'
  const monthly = Math.round(price) // neg: the agreed rent, not the listing's
  if (office) {
    const err = pay(w, p, monthly, 'Office deposit (refundable)')
    if (err) return fail(`The deposit is one month, ${money(monthly)}. ${err}`)
    c!.deposits[id] = monthly
  } else {
    const refund = p.home ? (p.deposits[p.home] ?? 0) : 0
    if (!c || c.cash + refund < deposit) return fail(`The deposit is ${money(deposit)}. ${c ? `${c.name} has ${money(c.cash)}.` : 'Pitch your idea first.'}`)
    if (p.home) vacate(w, p, c, p.home)
    if (deposit) {
      c.cash -= deposit
      moneyNote(w, c, -deposit, 'Move-in deposit (refundable)')
      p.deposits[id] = deposit
    }
  }
  const state: UnitState = { id, tenant: { id: p.id, name: p.name, company: c?.name, companyId: c?.id }, furniture: st?.furniture ?? [], rent: monthly }
  if (!office && !state.furniture.length) state.furniture = [{ kind: 'air_mattress', x: 2, y: 3 }]
  if (office && !state.furniture.length) state.furniture = [{ kind: 'desk', x: 2, y: 4, variant: 1 }, { kind: 'desk', x: 5, y: 4, variant: 1 }, { kind: 'whiteboard', x: 3, y: 1 }]
  w.saveUnit(state)
  const where = b?.name ?? 'the city'
  if (office && c!.office) {
    c!.extraOffices = [...(c!.extraOffices ?? []), id]
    c!.rent += monthly
    c!.seats += u.capacity
    c!.log.push({ day, text: `${c!.name} expanded into ${u.label}, ${where}.` })
  } else if (office) {
    c!.office = id
    c!.rent = monthly
    c!.seats = u.capacity
    c!.log.push({ day, text: `${c!.name} moved into ${u.label}, ${where}.` })
    w.addNews(`${c!.name} opens an office at ${where}`, 'world')
  } else p.home = id
  w.broadcast({ t: 'unit', unit: state })
  const held = (office ? c?.deposits[id] : p.deposits[id]) ?? 0
  const terms = `${money(monthly)} a month, no lease. ${held ? `Deposit ${money(held)} held, back when you move out.` : 'No deposit.'}`
  return ctx.done(ok(`${office ? 'Office' : 'Home'}: ${u.label}, ${where}. ${terms}${office ? '' : ` Home boost: +${Math.round((HOME_BOOST.mult - 1) * 100)}% productivity while you live here.`}`, { unit: id, rent: monthly, deposit: held }))
}

/**
 * The money game's ladder (server/tycoon.ts): its price is paid there, so moving in costs nothing
 * here: out of the old place (any deposit back), into the new one. Null when it worked, or why not.
 */
export function settleInto(ctx: ActCtx, id: string): string | null {
  const { w, p, c } = ctx
  const why = leaseRefusal(w, p, c, id)
  if (why) return why
  const u = unitDirectory().get(id)!
  const office = u.kind === 'office'
  if (office) {
    for (const old of [c?.office, ...(c?.extraOffices ?? [])]) if (old) vacate(w, p, c, old)
  } else if (p.home) vacate(w, p, c, p.home)
  const st = w.units.get(id)
  const state: UnitState = { id, tenant: { id: p.id, name: p.name, company: c?.name, companyId: c?.id }, furniture: st?.furniture ?? [], rent: 0 }
  if (!office && !state.furniture.length) state.furniture = [{ kind: 'air_mattress', x: 2, y: 3 }]
  if (office && !state.furniture.length) state.furniture = [{ kind: 'desk', x: 2, y: 4, variant: 1 }, { kind: 'desk', x: 5, y: 4, variant: 1 }, { kind: 'whiteboard', x: 3, y: 1 }]
  w.saveUnit(state)
  if (office && c) {
    c.office = id
    c.rent = 0
    c.seats = u.capacity
  } else p.home = id
  w.broadcast({ t: 'unit', unit: state })
  return null
}

/**
 * Move in now: one tap rents the best home the company can afford near you (housing.ts pickHome)
 * at the listed rent, no haggling. A month's deposit when the company has it; without, none.
 */
function moveIn(ctx: ActCtx) {
  const { w, s, p, c } = ctx
  if (!c) return fail('Pitch your idea first.')
  if (p.home) return fail('You already have a home. Pick another in Zillow to move.')
  const u = pickHome(w, whereIs(s), c.cash)
  if (!u) return fail('Nothing is free right now. Try again in a minute.')
  return signLease(ctx, u.id, u.rent, c.cash >= u.rent ? u.rent : 0)
}

function moveOut(ctx: ActCtx, args: Args) {
  const { w, p, c } = ctx
  const id = str(args.unit, 80) || p.home || ''
  const st = w.units.get(id)
  if (!st?.tenant) return fail('Nobody rents that.')
  const office = id.startsWith('s:')
  if (office ? st.tenant.companyId !== p.companyId : st.tenant.id !== p.id) return fail('That isn’t yours.')
  const refund = vacate(w, p, c, id)
  return ctx.done(ok(`Moved out.${refund ? ` Deposit back: ${money(refund)}.` : ''}`))
}

// ---------------------------------------------------------------- Waymo


function teleport(ctx: ActCtx, args: Args) {
  const { w, s, p, c } = ctx
  const to = str(args.to, 12)
  let dest: { map: string; x: number; y: number } | null = null
  let at: { map: string; x: number; y: number } | null = null
  let label = ''
  if (to === 'home' || to === 'office') {
    const unit = to === 'home' ? p.home : c?.office
    if (!unit) return fail(to === 'home' ? 'No home yet. Rent one in Zillow.' : 'No office yet.')
    const b = buildingById(unit.split(':')[1]!)
    if (!b?.door) return fail('That building is gone.')
    dest = { map: unit, ...spawnIn(w, unit) }
    at = { map: b.map, x: b.door.x, y: b.door.y }
    label = to === 'home' ? 'Home' : 'the office'
  } else if (to === 'building') {
    const b = buildingById(str(args.id, 60))
    if (!b?.door) return fail('No such place.')
    const e = frontOf(b)
    dest = { map: b.map, x: e.x * TILE + 16, y: e.y * TILE + 16 }
    at = { map: b.map, x: e.x, y: e.y }
    label = b.name
  } else if (to === 'place') {
    const spot = standable(num(args.x), num(args.y))
    dest = { map: 'sf', x: spot.x * TILE + 16, y: spot.y * TILE + 16 }
    at = { map: 'sf', ...spot }
    label = str(args.label, 40) || 'the pin'
  } else return fail('Where to?')
  const from = whereIs(s)
  // From DAL (or anywhere off the map): the ride up I-35.
  const tiles = !from ? 2_600 : from.map !== at.map ? 6_000 : Math.hypot(from.x - at.x, from.y - at.y)
  // The ride matches what the company earns (a Waymo, then Waymo Plus, a black car, a helicopter), priced by distance.
  const q = rideQuote(tiles, c ? (c.mrr ?? 0) / GAME_MONTH_S : 0)
  const ride = q.tier.name
  const err = pay(w, p, q.fare, ride)
  if (err) return fail(`The ${ride} is ${money(q.fare)}. ${err}`)
  p.stats.rides = (p.stats.rides ?? 0) + 1
  // Worked on the way: the better rides arrive with a few minutes of extra productivity.
  if (q.tier.boost > 1) addBoost(p, { id: 'ride', label: ride, mult: q.tier.boost, until: Date.now() + 3 * 60_000 }, Date.now())
  dest = onStreet(dest)
  warp(w, p, dest, `${ride} to ${label}`)
  return ctx.done(ok(`${ride} to ${label}: ${money(q.fare)}.`, { ...dest, fare: q.fare, minutes: q.minutes, miles: q.miles, ride, label }))
}

// ---------------------------------------------------------------- DoorDash

/** A courier's ride: a few seconds across the street, up to half a minute across the city. */
const courierMs = (tiles: number) => Math.round(clamp(3_000 + tiles * 22, 4_000, 30_000))

/**
 * Sends a courier with an order (already paid for) from a restaurant (a building id, or one of DAL's
 * counters) to where the player is now; the food is eaten when they arrive (`deliverDue`).
 */
export function orderDelivery(w: World, s: Session, p: Player, item: string, dish: string, from: string, now = Date.now()): Delivery {
  const here = whereIs(s)
  const sfo = SFO_FOOD_COURT.find((x) => x.id === from)
  const b = sfo ? undefined : buildingById(from)
  const src = sfo ? null : b?.door ? { name: b.name, x: b.door.x, y: b.door.y } : null
  const tiles = sfo || s.map === 'sfo' ? 30 : src && here ? Math.hypot(src.x - here.x, src.y - here.y) : 250
  const d: Delivery = { id: crypto.randomUUID().slice(0, 8), item, dish: dish || itemDef(item)?.name || item, from: sfo ? { name: sfo.name, x: 0, y: 0 } : src, to: here ? { x: here.x, y: here.y } : null, at: now, due: now + courierMs(tiles) }
  p.deliveries = [...(p.deliveries ?? []), d].slice(-4)
  w.savePlayer(p)
  return d
}

/** Couriers who have arrived: the food is eaten (its boost starts), and the page hears "Delivered". */
export function deliverDue(w: World, p: Player, now = Date.now()): void {
  const list = p.deliveries
  if (!list?.length || list[0]!.due > now) return
  const due = list.filter((d) => d.due <= now)
  p.deliveries = list.filter((d) => d.due > now)
  if (!p.deliveries.length) delete p.deliveries
  for (const d of due) {
    const def = itemDef(d.item)
    if (!def) continue
    const boost = consume(p, def, now)
    w.toast(p, `Delivered: ${d.dish}${boost ? `: ${boost}` : '. Eaten.'}`, 'good')
  }
  w.savePlayer(p)
  w.sendMe(p)
}

// ---------------------------------------------------------------- the inventory

export function addItem(p: Player, id: string, qty = 1): boolean {
  const it = p.items.find((i) => i.id === id)
  if (it) {
    it.qty += qty
    return true
  }
  if (p.items.length >= INVENTORY_SLOTS) return false
  p.items.push({ id, qty })
  return true
}

export function removeItem(p: Player, id: string, qty = 1): boolean {
  const it = p.items.find((i) => i.id === id)
  if (!it || it.qty < qty) return false
  it.qty -= qty
  if (it.qty <= 0) p.items = p.items.filter((i) => i !== it)
  return true
}

function sell(ctx: ActCtx, args: Args) {
  const { w, p } = ctx
  const id = str(args.item, 60)
  const qty = clamp(Math.round(num(args.qty) || 1), 1, 99)
  const def = itemDef(id)
  const each = isFurniture(id) ? Math.round((objectKind(id.slice(FURNITURE_PREFIX.length))?.price ?? 0) * 0.4) : def ? resaleValue(def) : 0
  if (!each) return fail('Nobody wants that.')
  if (!removeItem(p, id, qty)) return fail('You don’t have that.')
  credit(w, p, each * qty, `Sold ${qty > 1 ? `${qty}× ` : ''}${def?.name ?? objectKind(id.slice(FURNITURE_PREFIX.length))?.name ?? 'it'}`)
  noteEvent(w, p, 'earn', { n: each * qty })
  return ctx.done(ok(`Sold for ${money(each * qty)}.`))
}

/** Why a piece can't go at x, y in a unit, or null. */
export function cantPlace(w: World, unitId: string, kindId: string, x: number, y: number): string | null {
  const k = objectKind(kindId)
  if (!k) return 'That isn’t furniture.'
  const map = getMap(unitId, ctxFor(w, today()))
  if (!map) return 'No such place.'
  if (k.tags?.includes('wall')) return x < 1 || x + k.foot[0] > map.w - 1 ? 'It doesn’t fit there.' : null
  for (let yy = y; yy < y + k.foot[1]; yy++) for (let xx = x; xx < x + k.foot[0]; xx++) if (map.cells[yy * map.w + xx] !== Cell.Open || yy >= map.h - 1) return 'Something’s in the way.'
  return null
}

const yours = (st: UnitState | undefined, p: Player) => !!st?.tenant && (st.tenant.id === p.id || (!!st.tenant.companyId && st.tenant.companyId === p.companyId))

function place(ctx: ActCtx, args: Args) {
  const { w, p, c } = ctx
  const id = str(args.item, 60)
  const unit = str(args.unit, 80)
  if (!isFurniture(id)) return fail('That isn’t furniture.')
  if (!p.items.some((i) => i.id === id)) return fail('You don’t have that.')
  const st = w.units.get(unit)
  if (!yours(st, p)) return fail('Rent it first.')
  if (st!.furniture.length >= 120) return fail('There’s no more room.')
  const kind = id.slice(FURNITURE_PREFIX.length)
  const x = Math.round(num(args.x))
  const y = Math.round(num(args.y))
  const err = cantPlace(w, unit, kind, x, y)
  if (err) return fail(err)
  removeItem(p, id)
  const k = objectKind(kind)!
  st!.furniture.push({ kind, x, y: k.tags?.includes('wall') ? 1 : y, variant: clamp(Math.round(num(args.variant)), 0, 9) })
  w.saveUnit(st!)
  w.broadcast({ t: 'unit', unit: st! })
  if (unit.startsWith('s:') && c) c.morale = clamp(c.morale + (k.comfort ?? 1) * 0.5, 0, 100)
  return ctx.done(ok(`${k.name} placed.`))
}

function pickup(ctx: ActCtx, args: Args) {
  const { w, p } = ctx
  const unit = str(args.unit, 80)
  const st = w.units.get(unit)
  if (!yours(st, p)) return fail('Not yours.')
  const i = Math.round(num(args.index))
  const f = st!.furniture[i]
  if (!f) return fail('Nothing there.')
  if (!addItem(p, `${FURNITURE_PREFIX}${f.kind}`)) return fail('Your hands are full.')
  st!.furniture.splice(i, 1)
  w.saveUnit(st!)
  w.broadcast({ t: 'unit', unit: st! })
  return ctx.done(ok(`Picked up the ${objectKind(f.kind)?.name ?? f.kind}.`))
}

// ---------------------------------------------------------------- registration

/** Not while you're on the plane. */
const GROUNDED = new Set(['teleport', 'fare', 'car_park', 'work', 'exercise', 'rest', 'event', 'dinner', 'talk', 'hurt'])
/** Not while you're in hospital. */
const WARD = new Set(['teleport', 'fare', 'car_park', 'car_repair', 'work', 'exercise', 'event', 'dinner', 'court', 'eat_home'])

registerModule({
  name: 'life',
  actions: {
    hurt,
    skip: skipAction,
    hospital_leave: leaveHospital,
    insure,
    pay_debt: payDebt,
    car_buy: carBuy,
    car_sell: carSell,
    car_park: carPark,
    car_repair: carRepairAction,
    homes,
    rent,
    lease: rent,
    move_in: moveIn,
    move_out: moveOut,
    unlease: moveOut,
    teleport,
    sell,
    place,
    pickup,
    job_quit: quitJob,
  },
  tick(w, now) {
    for (const id of w.online.keys()) {
      const p = w.players.get(id)
      if (p?.deliveries) deliverDue(w, p, now)
    }
  },
  joined(w, p) {
    if (p.deliveries) deliverDue(w, p)
  },
  guard(ctx, action) {
    if (ctx.p.intro.phase !== 'done' && GROUNDED.has(action)) return 'You’re still on the plane.'
    if (ctx.p.hospital && WARD.has(action)) return 'You’re in hospital. Skip the stay, or check out.'
    return undefined
  },
  alerts(w, p, c) {
    // A home with just the air mattress, an office with just the desks it came with: say how to fix it.
    const bare = (id: string | null | undefined, pieces: number) => !!id && (w.units.get(id)?.furniture.length ?? 0) <= pieces
    if (bare(p.home, 1)) return [{ id: 'furnish', level: 'info', text: 'Your place is empty — furnish it', fix: { app: 'furnish' } }]
    if (bare(c?.office, 3)) return [{ id: 'furnish', level: 'info', text: 'Your office is bare — furnish it', fix: { app: 'furnish' } }]
    return []
  },
})
