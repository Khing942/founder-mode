// Everything a player can do that touches money or the shared world, checked and applied here:
// buying, eating, furnishing, working, resting, talking to people, closing deals, hiring, launching,
// marketing, suing, going to court, going public. The page asks; the server decides. Modules
// (kit.ts) add their own actions: each is imported below with one line, and act() runs their
// guards and handlers before the built-in actions.

import { menuOf } from '../src/worlds/sf/cuisines'
import { IKEA } from '../src/worlds/sf/ikea'
import { hashStr, money, rng } from '../src/engine/math'
import { TILE } from '../src/engine/types'
import { addBoost, boostText, foodBoost, restBoost, workoutBoost } from '../src/shared/boosts'
import { worldTime } from '../src/shared/clock'
import type { Company, Deal, Employee, Player, Skill } from '../src/shared/model'
import { objectKind } from '../src/worlds/sf/objects'
import { buildCity, type Building } from '../src/worlds/sf/city'
import { eventsOn } from '../src/worlds/sf/events'
import { buildingById, districtIdByName, regionFor } from '../src/worlds/sf/regions'
import { ECON, raiseRoom, suitCooldown, suitDamages } from '../src/worlds/sf/economy'
import { AMAZON_CATALOG, carDef, DELIVERY_FEE, DELIVERY_MENU, FURNITURE_PREFIX, isFurniture, itemDef, TRANSIT } from '../src/worlds/sf/items'
import { getMap, type UnitState } from '../src/worlds/sf/maps'
import { generateNpc, type NpcProfile } from '../src/worlds/sf/npcs'
import { crowdDistrict, crowdIn, npcFromKey, roomEmployer, type Scouted } from '../src/worlds/sf/people'
import { addProgress, applyDeal, dealId, fairPostMoney, founderWorkHour, hasDemo, HOME_MEAL_PRICE, ipoGaps, newCompany, valuationOf } from '../src/worlds/sf/sim'
import { investorBoost } from '../src/shared/packs'
import { unitDirectory } from '../src/worlds/sf/units'
import { ll } from '../src/worlds/sf/geo'
import { aiAvailable } from './ai'
import { noteEvent } from './founding'
import { type ActCtx, aiAllowed, type Args, buildingOf, cheer, clamp, credit, ctxFor, fail, gainXp, incorporated, moduleAction, moneyNote, modules, num, ok, pay, placeKindOf, type Result, str } from './kit'
import { addItem, cantPlace, consume, orderDelivery, workPlaceOf } from './life'
import { ftaAct, ftaNpc } from './fta' // fta:
import { ruling } from './mp' // fta: one ruling per case
import { findPerson, judge, judgeIdea, type NpcMemory, readMessage, talk } from './prompts'
import type { Session, World } from './world'

// ---------------------------------------------------------------- modules
// One import per module; each calls registerModule() (kit.ts) with its actions and hooks.
import './founding'
import './life'
import './negotiate' // neg: haggling with landlords, candidates, customers and investors
import './breakin' // play: knocking, break-ins, loot, the pawn shop
import './discover' // play: the city's hidden finds
import './gigs' // play: quick gigs
import './heist' // play: capers at real tech HQs and VC offices
import './market' // the Dallas Farmers Market: sell anything in one click, stolen cars to the chop shop
import './play-dev' // play: dev-only Midnight Runners start
import './tycoon' // the money game: website, price, channels, hires, investors
import './packs' // optional crypto support packs: on-chain checked, one-time bonuses
import './saves' // anonymous browser save export/import
import './storylines' // chapter-tied story meetings with named characters and side stories
import { ipoTerms } from './depth' // depth: set pieces, fundraising events, the road show and pricing

export type { Result } from './kit'

function sells(map: string, item: string): boolean {
  const b = buildingOf(map)
  if (map === 'sfo') return ['latte', 'drip', 'croissant', 'sandwich', 'energy_drink', 'snacks'].includes(item)
  if (!b) return false
  if (b.sells.includes(item)) return true
  if (b.kind === 'furniture' && item === 'furniture') return true
  // A restaurant serves its own cuisine's dishes.
  return !!menuOf(b)?.some(([id]) => id === item)
}

// ---------------------------------------------------------------- NPC lookup

const npcCache = new Map<string, NpcProfile>()

/** Rebuilds the NPC a key names, as the page sees it, or null if it isn't near this player. */
export function resolveNpc(w: World, s: Session, p: Player, key: string): NpcProfile | null { // neg: exported
  { const f = ftaNpc(key, w, p); if (f || /^(li|rc|mr|xn|ag|rv)\|/.test(key)) return f } // fta: people from LinkedIn, X, runs, errands and meetings
  const c = w.company(p)
  const bias = { owner: w.owner(p), industries: c?.thesis.industries ?? [] }
  const cacheKey = `${bias.owner}|${key}`
  const hit = npcCache.get(cacheKey)
  if (hit) return hit
  let npc: NpcProfile | null = null
  if (key.startsWith('c|')) {
    const [, owner, day, cx, cy] = key.split('|')
    const region = regionFor(s.map)
    if (owner !== bias.owner || !region) return null
    const t = worldTime(Date.now())
    if (Math.abs(Number(day) - t.day) > 1) return null
    const spawn = crowdIn(region, bias, Number(day), Number(cx), Number(cy)).find((n) => n.key === key)
    const role = spawn?.role ?? 'customer'
    npc = npcFromKey(key, bias, { role, district: crowdDistrict(region, key) })
  } else if (key.startsWith('x|')) {
    const sc = p.scouting.find((x) => x.key === key)
    if (!sc) return null
    const scouted: Scouted = { key, title: sc.desc.split('|')[0] ?? 'Professional', industry: sc.desc.split('|')[1] ?? 'saas', map: sc.map, x: sc.x, y: sc.y }
    npc = npcFromKey(key, bias, { role: 'executive', scouted })
  } else {
    const mapId = key.split('#')[0]!
    if (mapId !== s.map) return null
    const salt = key.split('@')[1]
    const day = salt && /^\d+$/.test(salt) ? Number(salt) : worldTime(Date.now()).day
    const map = getMap(mapId, ctxFor(w, day))
    let spawn = map?.npcs?.find((n) => n.key === key)
    // Someone answering their apartment door after a knock in the hallway.
    const knock = /#k(\d+)$/.exec(key)
    if (!spawn && knock && map?.doors.some((d) => d.x === Number(knock[1]) && unitDirectory().get(d.to)?.npc)) spawn = { key, x: Number(knock[1]), y: 2, role: 'resident' }
    if (!spawn) return null
    const b = buildingOf(mapId)
    const unit = mapId.startsWith('s:') ? unitDirectory().get(mapId) : undefined
    const work = roomEmployer(spawn.role ?? 'customer', b, unit)
    const district = b ? districtIdOf(b) : undefined
    npc = npcFromKey(key, bias, { role: spawn.role ?? 'customer', district, ...work })
    if (b?.kind === 'vc_firm' && npc.investor) npc.investor.firm = b.name
  }
  if (npc) {
    npcCache.set(cacheKey, npc)
    if (npcCache.size > 4000) npcCache.delete(npcCache.keys().next().value!)
  }
  return npc
}

const districtIdOf = (b: Building) => districtIdByName(b.district)

/** What a fare shows as on the HUD. */
const RIDE_NAMES: Record<string, string> = { bart: 'DART Rail', caltrain: 'DART Red Line', ferry: 'Ferry', cable: 'Cable car', waymore: 'Waymo', muni: 'DART', rideshare: 'Ride', intercity: 'Bus' }

export function employeeFrom(npc: NpcProfile, salary: number, equity: number, day: number): Employee { // neg: exported
  const as = npc.hire?.as ?? 'engineer'
  const sk = { ...npc.skills }
  const main: Record<string, Skill> = { engineer: 'engineering', designer: 'design', sales: 'sales', marketing: 'marketing', ops: 'finance', product: 'product' }
  const m = main[as] ?? 'engineering'
  sk[m] = Math.max(sk[m] ?? 0, 45 + npc.seniority * 10 + npc.smarts * 2)
  if (as === 'product') sk.engineering = Math.max(sk.engineering ?? 0, 35)
  const titles: Record<string, string> = { engineer: 'Founding Engineer', designer: 'Founding Designer', sales: 'Account Executive', marketing: 'Head of Growth', ops: 'Operations Lead', product: 'Product Manager' }
  return { key: npc.key, name: npc.name, role: as, title: titles[as] ?? 'Employee', look: npc.look, skills: sk, salary, equity, morale: 80, performance: 1, hired: day, contribution: { eng: 0, sales: 0, marketing: 0, other: 0 } }
}

/** An hourly wage someone's employer would pay the player. */
const wageOf = (npc: NpcProfile) => clamp(Math.round(20 + npc.seniority * 9 + npc.smarts), 18, 95)

/** Whether this person already became the company's customer (`buy`) or investor (`invest`): each does once. */
export function signedWith(w: World, c: Company, key: string, kind: 'buy' | 'invest'): boolean {
  return !!w.memory(c.id, key)?.deals.includes(`${kind} signed`)
}

// neg: shared by the `offer` action and negotiate.ts's accept.
/** Books an accepted deal on the company: the money, the log, experience, news and challenge events. */
export function bookDeal(w: World, p: Player, c: Company, d: Deal, day: number, employee?: Employee): string {
  const line = applyDeal(c, d, day, employee)
  if (d.kind === 'buy' || d.kind === 'invest') {
    // Remembered by the company, so the same person can't sign the same deal twice by any route.
    const mem: NpcMemory = w.memory(c.id, d.from.key) ?? { met: 1, trust: 40, notes: [], deals: [], history: [] }
    if (!mem.deals.includes(`${d.kind} signed`)) mem.deals.push(`${d.kind} signed`)
    w.saveMemory(c.id, d.from.key, mem)
  }
  if (d.data?.fraud) {
    c.fraud = clamp(c.fraud + 18 + d.amount / 200_000, 0, 100)
    c.log.push({ day, text: `You told ${d.from.name} something that wasn’t true (${String(d.data.fraud).slice(0, 80)}).` })
  }
  c.log.push({ day, text: line })
  if (d.kind === 'invest') {
    gainXp(p, { fundraising: 60 + d.amount / 20_000 })
    w.addNews(`${c.name} raises ${money(d.amount)} from ${d.from.name}`, 'raise')
    moneyNote(w, c, d.amount, `${d.from.name} invested`, d.amount >= 250_000 ? 'round' : 'raise')
  } else if (d.kind === 'buy') {
    gainXp(p, { sales: 40 })
    noteEvent(w, p, 'sell')
    cheer(w, c, 'deal', 'Customer signed', d.from.name, d.amount)
  } else if (d.kind === 'hire') {
    gainXp(p, { leadership: 40 })
    w.addNews(`${d.from.name} joins ${c.name} as ${employee?.title}`, 'hire')
    noteEvent(w, p, 'hire', { role: employee?.role })
    cheer(w, c, 'hire', d.from.name, employee?.title)
  } else if (d.kind === 'loan') moneyNote(w, c, d.amount, `Loan from ${d.from.name}`)
  else if (d.kind === 'acquire') moneyNote(w, c, d.amount, `Acquired by ${d.from.name}`, 'ipo')
  return line
}

/** Actions a jailed player may still take (modules may allow more with a guard). */
const JAIL_OK = new Set(['bail', 'court', 'talk', 'chat', 'story', 'challenges'])

// ---------------------------------------------------------------- the actions

export async function act(w: World, s: Session, p: Player, a: string, args: Args): Promise<Result> {
  { const fta = await ftaAct(w, s, p, a, args); if (fta) return fta } // fta: FTA actions (server/fta.ts)
  const now = Date.now()
  const t = worldTime(now)
  const day = t.day
  const c = w.company(p)
  const done = (r: Result): Result => {
    w.savePlayer(p)
    w.sendMe(p)
    if (c) {
      w.saveCompany(c)
      w.sendCompany(c)
    }
    return r
  }
  const ctx: ActCtx = { w, s, p, c, now, day, hour: t.hour, done }
  let allowed = false
  for (const m of modules()) {
    const g = m.guard?.(ctx, a)
    if (g === 'allow') allowed = true
    else if (g) return fail(g)
  }
  if (!allowed && p.jail && !JAIL_OK.has(a)) return fail('You’re in jail. Pay bail or win your hearing first.')
  const handler = moduleAction(a)
  if (handler) return handler(ctx, args)

  switch (a) {
    case 'buy': {
      const id = str(args.item, 40)
      if (carDef(id)) return moduleAction('car_buy')!(ctx, { model: id })
      if (isFurniture(id)) {
        // Furniture to carry: from a furniture store, or delivered by IKEA.
        const k = objectKind(id.slice(FURNITURE_PREFIX.length))
        if (!k || k.price === undefined) return fail('Not for sale.')
        if (str(args.via, 20) !== 'phone' && buildingOf(s.map)?.kind !== 'furniture') return fail('Buy furniture at a furniture store, or from IKEA on the phone.')
        const err = pay(w, p, k.price, k.name)
        if (err) return fail(err)
        if (!addItem(p, id)) {
          credit(w, p, k.price, 'Refund')
          return fail('Your inventory is full.')
        }
        noteEvent(w, p, 'buy', { item: id })
        return done(ok(`${k.name}: ${money(k.price)}. It’s in your inventory.`))
      }
      const def = itemDef(id)
      if (!def || def.stolen || def.bound) return fail('Not for sale.')
      const where = str(args.via, 20)
      if (where !== 'phone' && !sells(s.map, id)) return fail('They don’t sell that here.')
      if (where === 'phone' && ![...DELIVERY_MENU, ...AMAZON_CATALOG].includes(id as never) && !['incorporate', 'campaign_social'].includes(id)) return fail('Not available on the phone.')
      let price = def.price + (where === 'phone' && def.kind === 'food' ? DELIVERY_FEE : 0)
      if (id === 'incorporate' && !c) return fail('Plan your company first.')
      if (id === 'incorporate' && incorporated(c)) return fail(`${c!.name} is already incorporated.`)
      if (def.kind === 'campaign') return fail('Use the campaign planner for that.')
      if (id === 'bail' || id === 'loan_small' || id === 'venture_debt') return fail('Talk to the banker about that.')
      if (id === 'lawsuit_file') return fail('Choose who to sue from your phone (Legal).')
      const err = pay(w, p, price, where === 'phone' && def.kind === 'food' ? `DoorDash: ${def.name}` : def.name)
      if (err) return fail(err)
      // DoorDash: a courier brings it; it's eaten when they arrive, not when you order.
      if (where === 'phone' && (DELIVERY_MENU as readonly string[]).includes(id)) {
        const d = orderDelivery(w, s, p, id, str(args.dish, 60), str(args.from, 80))
        p.stats.spent = (p.stats.spent ?? 0) + price
        noteEvent(w, p, 'buy', { item: id })
        return done(ok(`${d.dish} is on its way: ${money(Math.round(price))}.`, { delivery: d }))
      }
      const tier = def.kind === 'laptop' ? Math.max(p.laptop, def.speed ?? 1) : 0
      let boost: string | null = null
      switch (def.kind) {
        case 'membership':
          p.memberships[id] = { until: day + (def.days ?? 30) }
          break
        case 'wear':
          if (!p.items.some((i) => i.id === id)) p.items.push({ id, qty: 1 })
          p.wearing = p.wearing.filter((x) => itemDef(x)?.wear?.slot !== def.wear!.slot).concat(id)
          w.forgetPeer(p.id)
          break
        case 'laptop':
          p.laptop = id === 'monitor' ? Math.round((p.laptop + 0.15) * 100) / 100 : tier
          break
        case 'vehicle':
          p.vehicle = id
          break
        case 'book':
          gainXp(p, def.xp ?? {})
          break
        case 'stay':
          boost = consume(p, def, now)
          break
        default:
          // Groceries and snacks bought in person keep; a meal, a drink or an outing is had now.
          if (def.keep) {
            const it = p.items.find((i) => i.id === id)
            if (it) it.qty++
            else p.items.push({ id, qty: 1 })
          } else {
            boost = consume(p, def, now)
            if (def.xp) gainXp(p, def.xp)
          }
      }
      if (id === 'incorporate') {
        c!.log.push({ day, text: `${c!.name} incorporated in Delaware.` })
        gainXp(p, { finance: 40 })
      }
      if (id === 'groceries_week') p.memberships.groceries = { until: day + 7 }
      if (id === 'gym_day' || id === 'climb_day' || id === 'desk_day') p.memberships[id] = { until: day }
      p.stats.spent = (p.stats.spent ?? 0) + price
      price = Math.round(price)
      noteEvent(w, p, 'buy', { item: id })
      // At a restaurant the dish has this place's name for it ("Pho bo", not "Ramen").
      const b = buildingOf(s.map)
      const dish = b && menuOf(b)?.find(([mid, name]) => mid === id && name === str(args.dish, 60))?.[1]
      return done(ok(boost ? `${dish ?? def.name}: ${boost} (${money(price)}).` : `${dish ?? def.name}: ${money(price)}.`))
    }
    case 'use': {
      const id = str(args.item, 40)
      const it = p.items.find((i) => i.id === id)
      const def = itemDef(id)
      if (!it || !def) return fail('You don’t have that.')
      if (def.kind === 'wear') {
        const on = p.wearing.includes(id)
        p.wearing = on ? p.wearing.filter((x) => x !== id) : p.wearing.filter((x) => itemDef(x)?.wear?.slot !== def.wear!.slot).concat(id)
        w.forgetPeer(p.id)
        return done(ok(on ? `Took off ${def.name}.` : `Wearing ${def.name}.`))
      }
      it.qty--
      if (it.qty <= 0) p.items = p.items.filter((i) => i !== it)
      const boost = consume(p, def, now)
      if (def.xp) gainXp(p, def.xp)
      return done(ok(boost ? `${def.name}: ${boost}.` : `${def.name}.`))
    }
    case 'eat_home': {
      if (!p.memberships.groceries) return fail('Your fridge is empty. A week of groceries from H-E-B fills it.')
      gainXp(p, { product: 2 })
      return done(ok(`A home-cooked meal: ${boostText(addBoost(p, foodBoost(HOME_MEAL_PRICE, false, now), now), now)}.`))
    }
    case 'rest': {
      // A nap in a bed, a bench in the sun, a quiet hour somewhere nice.
      const line = boostText(addBoost(p, restBoost(now), now), now)
      p.stats.rests = (p.stats.rests ?? 0) + 1
      return done(ok(str(args.where, 20) === 'bench' ? `You doze on the bench. A seagull watches. ${line}.` : `Rested: ${line}.`))
    }
    case 'work': {
      if (!c) return fail('Pitch your idea first.')
      if (c.stage === 'dead') return fail(`${c.name} has shut down.`)
      if (now - s.lastWork < 12_000) return fail('Keep going…')
      s.lastWork = now
      const where = workPlaceOf(w, s, p, c)
      if (where === 'coworking' && !p.memberships.desk_day && !p.memberships.desk_month) return fail('This is a members-only desk. Buy a day pass at the front desk.')
      const h = founderWorkHour(c, p, where)
      const shipped = addProgress(c, h.days)
      gainXp(p, h.xp)
      p.stats.workHours = (p.stats.workHours ?? 0) + 1
      if (shipped) {
        c.log.push({ day, text: shipped })
        w.toast(p, shipped, 'good')
      }
      return done(ok(undefined, { progress: c.product.progress, needed: c.product.needed, version: c.product.version, days: h.days }))
    }
    case 'exercise': {
      const kind = str(args.kind, 12)
      const b = buildingOf(s.map)
      if (kind === 'gym' && !(p.memberships.gym_month || p.memberships.gym_day) && b?.kind !== 'hotel') return fail('Members only. Buy a day pass or a membership at the front desk.')
      if (kind === 'climb' && !(p.memberships.climb_month || p.memberships.climb_day)) return fail('Get a day pass at the front desk first.')
      if ((p.stats.lastWorkout ?? 0) > now - 30_000) return fail('Give your muscles a minute.')
      p.stats.lastWorkout = now
      const line = boostText(addBoost(p, workoutBoost(now), now), now)
      gainXp(p, { charisma: 6, leadership: 3 })
      p.stats.workouts = (p.stats.workouts ?? 0) + 1
      return done(ok(`${kind === 'swim' ? 'The bay is freezing. You feel incredible' : kind === 'cold_plunge' ? 'Two minutes at 39°F. Your thoughts are very clear now' : 'Good workout'}: ${line}.`))
    }
    case 'fare': {
      const mode = str(args.mode, 12)
      const tiles = clamp(num(args.tiles), 0, 4000)
      const stops = clamp(num(args.stops), 0, 30)
      const fares: Record<string, number> = {
        bart: str(args.to, 40) === 'sfo' || str(args.from, 40) === 'sfo' ? TRANSIT.bart.sfo : TRANSIT.bart.base + stops * TRANSIT.bart.perStop,
        caltrain: TRANSIT.caltrain.fare,
        ferry: str(args.to, 40).includes('alcatraz') ? TRANSIT.ferry.alcatraz : TRANSIT.ferry.fare,
        cable: TRANSIT.cable.fare,
        waymore: TRANSIT.waymore.base + tiles * TRANSIT.waymore.perTile,
        muni: TRANSIT.muni.fare,
        rideshare: 68,
        intercity: 95,
      }
      // Lime scooters and Lyft bikes are free.
      if (mode === 'bike' || mode === 'scooter') return ok('free', { fare: 0 })
      const fare = Math.round((fares[mode] ?? 0) * 100) / 100
      if (!fare) return fail('Unknown ride.')
      const err = pay(w, p, fare, RIDE_NAMES[mode] ?? 'Fare')
      if (err) return fail(`The fare is ${money(fare)}. ${err}`)
      p.stats.rides = (p.stats.rides ?? 0) + 1
      return done(ok(`${money(fare)}`, { fare }))
    }
    case 'units': {
      const b = buildingById(str(args.building, 60))
      if (!b) return fail('No such building.')
      const out: UnitState[] = []
      for (const u of unitDirectory().values()) if (u.building === b.id) out.push(w.units.get(u.id) ?? { id: u.id, furniture: [] })
      return ok(undefined, out)
    }
    case 'listings':
      // The old name for Zillow's list; homes (life.ts) adds tiers.
      return moduleAction('homes')!(ctx, args)
    case 'furnish': {
      const id = str(args.unit, 80)
      const st = w.units.get(id)
      if (!st?.tenant) return fail('Rent it first.')
      const office = id.startsWith('s:')
      if (st.tenant.id !== p.id && !(st.tenant.companyId && st.tenant.companyId === p.companyId)) return fail('You can only decorate your own place.')
      const k = objectKind(str(args.kind, 40))
      if (!k || k.price === undefined) return fail('That isn’t for sale.')
      if (st.furniture.length >= 120) return fail('There’s no more room.')
      const x = Math.round(num(args.x))
      const y = Math.round(num(args.y))
      const wall = !!k.tags?.includes('wall')
      const bad = cantPlace(w, id, k.id, x, y)
      if (bad) return fail(bad)
      const err = pay(w, p, k.price, `${k.name}, IKEA`)
      if (err) return fail(err)
      st.furniture.push({ kind: k.id, x, y: wall ? 1 : y, variant: Math.max(0, Math.min(9, Math.round(num(args.variant)))) })
      w.saveUnit(st)
      w.broadcast({ t: 'unit', unit: st })
      if (office && c) c.morale = clamp(c.morale + (k.comfort ?? 1) * 0.5, 0, 100)
      return done(ok(`${IKEA[k.id] ?? k.name} delivered by IKEA.`))
    }
    case 'unfurnish': {
      const id = str(args.unit, 80)
      const st = w.units.get(id)
      if (!st?.tenant || (st.tenant.id !== p.id && st.tenant.companyId !== p.companyId)) return fail('Not yours.')
      const i = Math.round(num(args.index))
      const f = st.furniture[i]
      if (!f) return fail('Nothing there.')
      st.furniture.splice(i, 1)
      const k = objectKind(f.kind)
      const refund = Math.round((k?.price ?? 0) * 0.4)
      credit(w, p, refund, `${k?.name ?? 'Furniture'} sold on Craigslist`)
      w.saveUnit(st)
      w.broadcast({ t: 'unit', unit: st })
      return done(ok(`Sold it on Craigslist for ${money(refund)}.`))
    }
    case 'company_create': {
      if (c) return fail(`You already run ${c.name}. One company per character: make a new character to start another.`)
      const name = str(args.name, 40)
      const oneLiner = str(args.oneLiner, 140)
      const idea = str(args.idea, 2000)
      if (name.length < 2 || oneLiner.length < 8 || idea.length < 20) return fail('Give it a name, a one-liner and a few sentences about the idea.')
      if ([...w.companies.values()].some((x) => x.name.toLowerCase() === name.toLowerCase() && x.stage !== 'dead')) return fail('A company with that name already exists in this world.')
      if (!aiAllowed(s, p)) return fail('The judge needs a minute.')
      s.busy = true
      const thesis = await judgeIdea(name, oneLiner, idea).finally(() => (s.busy = false))
      const co = newCompany(`c_${crypto.randomUUID().slice(0, 10)}`, p, name, oneLiner, idea, thesis, day)
      w.companies.set(co.id, co)
      p.companyId = co.id
      p.stats.founded = day
      gainXp(p, { product: 40, leadership: 20 })
      w.saveCompany(co)
      w.addNews(`${p.name} founds ${co.name}: ${co.oneLiner}`, 'world')
      w.savePlayer(p)
      w.sendMe(p)
      w.sendCompany(co)
      return ok('Founded.', { thesis })
    }
    case 'company_join': {
      if (c) return fail('You already have a company.')
      const code = str(args.code, 10).toUpperCase()
      const co = [...w.companies.values()].find((x) => x.inviteCode === code && x.stage !== 'dead')
      if (!co) return fail('No company with that invite code.')
      if (co.founders.length >= 4) return fail(`${co.name} already has four founders.`)
      co.founders.push(p.id)
      co.founderNames.push(p.name)
      co.log.push({ day, text: `${p.name} joined as a cofounder.` })
      p.companyId = co.id
      w.addNews(`${p.name} joins ${co.name} as a cofounder`, 'hire')
      w.saveCompany(co)
      w.savePlayer(p)
      w.sendMe(p)
      w.sendCompany(co)
      return ok(`Welcome to ${co.name}!`)
    }
    case 'plan': {
      if (!c) return fail('No company yet.')
      const focus = ['product', 'sales', 'marketing', 'fundraising', 'hiring'].includes(str(args.focus, 20)) ? str(args.focus, 20) : 'product'
      const text = str(args.text, 1500)
      if (text.length < 15) return fail('Write down the plan: priorities, owners, what success looks like.')
      if (c.focus && c.focus.until > day && (p.stats.lastPlan ?? 0) > now - 60_000) return fail('You just had a planning meeting.')
      if (!aiAllowed(s, p)) return fail('Take a breath first.')
      p.stats.lastPlan = now
      const j = await judge('plan', `Focus chosen: ${focus}. Team: ${c.employees.map((e) => e.title).join(', ') || 'just founders'}.`, text, c)
      c.focus = { area: focus, until: day + 5, boost: 1 + j.score / 200 }
      c.morale = clamp(c.morale + (j.score - 40) / 8, 0, 100)
      gainXp(p, { leadership: 20 + j.score / 4, product: 10 })
      c.log.push({ day, text: `Planning meeting (${focus}): ${j.headline}` })
      return done(ok(j.headline, j))
    }
    case 'launch': {
      if (!c) return fail('No company yet.')
      if (c.product.launchDay !== null) return fail('Already launched on Product Hunt. Ship v2 and announce it with a campaign.')
      if (c.product.version < 1) return fail(`The first version isn’t ready: ${Math.round((c.product.progress / c.product.needed) * 100)}% built.`)
      const text = str(args.text, 1500)
      if (text.length < 20) return fail('Write a real launch post.')
      if (!aiAllowed(s, p)) return fail('One moment.')
      const j = await judge('launch', `Launching on Product Hunt and Hacker News. Quality ${Math.round(c.product.quality)}/100.`, text, c)
      // A cofounder's launch landed while the judges read this one: the launch happened once.
      if (c.product.launchDay !== null) return fail('Already launched on Product Hunt.')
      c.product.launched = true
      c.product.launchDay = day
      c.stage = 'launched'
      const burst = Math.round((j.score / 100) ** 2 * (c.thesis.customer === 'consumer' ? 900 : c.thesis.customer === 'developer' ? 500 : 60) * (0.5 + c.thesis.score / 100))
      c.users += burst
      c.hype = clamp(c.hype + j.score / 2.5, 0, 100)
      c.reputation = clamp(c.reputation + j.score / 10, 0, 100)
      gainXp(p, { marketing: 30 + j.score / 3, product: 20 })
      c.log.push({ day, text: `Launched on Product Hunt! ${j.headline} (+${burst} users)` })
      w.addNews(`${c.name} launches on Product Hunt: ${j.headline}`, 'launch')
      return done(ok(j.headline, { ...j, burst }))
    }
    case 'campaign': {
      if (!c) return fail('No company yet.')
      const id = str(args.channel, 30)
      const def = itemDef(id)
      if (!def || def.kind !== 'campaign') return fail('Pick a channel.')
      if (!c.product.launched) return fail('Launch first: ads for a product nobody can use burn money.')
      const text = str(args.text, 600)
      if (text.length < 8) return fail('What does the ad say?')
      const err = pay(w, p, def.price, `${def.name} campaign`)
      if (err) return fail(err)
      if (!aiAllowed(s, p)) return fail('One moment.')
      const j = await judge('campaign', `Channel: ${def.name}. Budget ${money(def.price)}.`, text, c)
      const consumer = c.thesis.customer === 'consumer' || c.thesis.customer === 'developer'
      const reach = Math.round((def.price / (id === 'campaign_billboard' ? 25 : 12)) * (j.score / 60) * (consumer ? 1 : 0.35))
      c.marketing = { budget: 0, reach: Math.max(c.marketing.until >= day ? c.marketing.reach : 0, reach), until: day + (id === 'campaign_billboard' ? 14 : 7) }
      c.hype = clamp(c.hype + j.score / (id === 'campaign_pr' ? 3 : 8), 0, 100)
      if (!consumer) c.pipeline += Math.round(j.score / 20)
      gainXp(p, { marketing: 25 + j.score / 4 })
      c.log.push({ day, text: `${def.name}: ${j.headline}` })
      if (id === 'campaign_billboard') w.addNews(`${c.name} puts up a billboard on I-35: "${text.slice(0, 60)}"`, 'world')
      noteEvent(w, p, 'campaign')
      return done(ok(j.headline, j))
    }
    case 'post': {
      const text = str(args.text, 280)
      if (text.length < 3) return fail('Say something.')
      if ((p.stats.lastPost ?? 0) > now - 20_000) return fail('Don’t be that person who posts every minute.')
      if (!aiAllowed(s, p)) return fail('One moment.')
      p.stats.lastPost = now
      const j = await judge('post', `Rivals: ${c?.competitors.map((r) => r.name).join(', ') || 'none'}.`, text, c)
      if (c) {
        c.hype = clamp(c.hype + (j.score - 45) / 6, 0, 100)
        for (const r of c.competitors) if (text.toLowerCase().includes(r.name.toLowerCase())) r.share = Math.max(0.01, r.share - j.score / 2000)
      }
      // Naming another player's company: a good dunk costs them hype, and they hear about it.
      for (const other of w.companies.values()) {
        if (other.id === c?.id || other.stage === 'dead' || other.name.length < 3) continue
        if (!new RegExp(`\\b${other.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) continue
        if (j.score > 50) other.hype = clamp(other.hype - (j.score - 50) / 4, 0, 100)
        w.saveCompany(other)
        w.sendCompany(other)
        for (const f of other.founders) {
          const fp = w.players.get(f)
          if (fp) w.toast(fp, `${p.name} posted about ${other.name} on X: “${text.slice(0, 90)}”`, j.score > 50 ? 'bad' : 'info')
        }
        if (j.score > 75) w.addNews(`${p.name}${c ? ` of ${c.name}` : ''} dunks on ${other.name}: “${text.slice(0, 70)}”`, 'rival')
      }
      gainXp(p, { marketing: 8, charisma: 5 })
      noteEvent(w, p, 'post')
      return done(ok(j.headline, j))
    }
    case 'talk': {
      const key = str(args.npc, 120)
      const opening = args.open === true
      const said = opening ? '' : str(args.text, 600)
      if (!said && !opening) return fail('Say something.')
      const npc = resolveNpc(w, s, p, key)
      if (!npc) return fail('They’re not here anymore.')
      const partnerKey = str(args.partner, 120)
      const partner = partnerKey ? resolveNpc(w, s, p, partnerKey) ?? undefined : undefined
      const owner = w.owner(p)
      const memory: NpcMemory = w.memory(owner, key) ?? { met: 0, trust: 35 + npc.personality.warmth * 2, notes: [], deals: [], history: [] }
      if (!aiAllowed(s, p) && aiAvailable()) return fail(`${npc.name.split(' ')[0]} is waiting for you to slow down.`)
      const kindHere = placeKindOf(s.map)
      const place = str(args.place, 120) || 'Dallas'
      const situation = str(args.situation, 200)
      const news = w.news.slice(-6).map((n) => n.text)
      const read = opening ? null : readMessage(said, [...memory.history].reverse().find((h) => h.who === 'player')?.text)
      const res = await talk({ npc, memory, player: p, company: c, place, situation, said, partner, opening, news })
      const by = { byModel: !!res.byModel, model: res.model ?? null, offline: !res.model }
      if (opening) {
        // They spoke first: remember what they said, nothing else changes yet.
        memory.met++
        memory.history.push({ who: 'npc', text: res.reply })
        if (memory.history.length > 16) memory.history.splice(0, memory.history.length - 16)
        w.saveMemory(owner, key, memory)
        return done(ok(undefined, { reply: res.reply, mood: res.mood, choices: res.choices, interest: res.interest, trust: memory.trust, ...by }))
      }
      if (memory.met === 0) memory.met = 1
      // Gibberish and rudeness always cost trust; twice in a row and they walk away.
      memory.strikes = read?.gibberish || read?.rude ? (memory.strikes ?? 0) + 1 : 0
      memory.trust = clamp(memory.trust + (read?.gibberish || read?.rude ? Math.min(res.trustDelta, read.rude ? -10 : -4) : res.trustDelta), 0, 100)
      if (res.claims?.length) memory.claims = [...(memory.claims ?? []), ...res.claims].slice(-8)
      // A lie is remembered by the person and counts against the company even without a deal.
      if (res.liedAbout) {
        memory.lies = (memory.lies ?? 0) + 1
        memory.trust = clamp(memory.trust - 10, 0, 100)
        p.stats.lies = (p.stats.lies ?? 0) + 1
        if (c && npc.investor) c.fraud = clamp(c.fraud + 4, 0, 100)
      }
      noteEvent(w, p, 'talk', { role: npc.role, place: kindHere })
      memory.history.push({ who: 'player', text: said }, { who: 'npc', text: res.reply })
      if (memory.history.length > 16) memory.history.splice(0, memory.history.length - 16)
      if (res.note) memory.notes.push(res.note)
      if (memory.notes.length > 8) memory.notes.shift()
      gainXp(p, { [res.skill]: Math.round(4 + res.quality / 8), charisma: 2 })
      if (!p.contacts.some((x) => x.key === key)) {
        p.contacts.push({ key, name: npc.name, role: npc.title, where: place, met: day })
        if (p.contacts.length > 200) p.contacts.shift()
        p.stats.met = (p.stats.met ?? 0) + 1
      }
      // Turn the character's decision into something the player can accept.
      let deal: Deal | null = null
      let note: string | undefined
      const act = res.action ?? { type: 'none' }
      if (act.type === 'offer_invest') {
        if (!npc.investor) note = undefined
        else if (!c) note = 'You need a company before anyone can invest.'
        else if (!incorporated(c)) note = 'They want to invest, but your company isn’t incorporated yet (Stripe Atlas, or City Hall).'
        else if (res.interest >= 50 + (c.debt > 25_000 ? 10 : 0)) {
          const [lo, hi] = npc.investor.check
          // Without evidence (a demo, users or revenue) an investor writes their smallest check at a lower price.
          const proof = hasDemo(c) || c.users + c.customers > 0
          // And no more than revenue leaves room for (economy.ts), counting term sheets already in hand.
          const pending = p.offers.filter((o) => o.kind === 'invest' && o.from.key !== key).reduce((s, o) => s + o.amount, 0)
          const room = raiseRoom(c, pending)
          const base = Math.round(Math.min(room, clamp(proof ? num(act.amount) || (lo + hi) / 2 : lo, lo, hi)) / 1000) * 1000
          // Big investors (optional support pack): every cheque is 25% bigger.
          const amount = Math.round((base * investorBoost(c)) / 1000) * 1000
          const fair = fairPostMoney(c)
          const valuation = Math.round(clamp(num(act.valuation) || fair, fair * 0.6, fair * (proof ? 1.3 : 0.8)) / 50_000) * 50_000
          if (base < lo) note = `${npc.name.split(' ')[0]} wants to see more revenue before investing.`
          else deal = { id: dealId(), kind: 'invest', from: { key, name: npc.name, role: npc.title }, amount, terms: Math.max(valuation, amount * 4), note: act.reason ?? 'Investment', expires: day + 3, data: res.liedAbout ? { fraud: res.liedAbout } : undefined }
        }
      } else if (act.type === 'offer_buy') {
        if (!c?.product.launched) note = 'They’d buy, but your product isn’t live yet.'
        else if (npc.buyer) {
          const consumer = c.thesis.customer === 'consumer' || c.thesis.customer === 'developer'
          const cap = consumer ? c.thesis.price * 4 : Math.max(c.thesis.price * 0.3, npc.buyer.decider ? npc.buyer.budget : 0)
          if (!npc.buyer.decider && !consumer) note = 'They like it, but their boss decides. Ask for an intro.'
          else {
            const amount = Math.round(clamp(num(act.amount) || c.thesis.price, Math.min(c.thesis.price, cap) * 0.3, Math.max(c.thesis.price * 0.3, Math.min(cap, c.thesis.price * 2.5))))
            deal = { id: dealId(), kind: 'buy', from: { key, name: npc.name, role: npc.title }, amount, terms: 0, note: act.reason ?? 'Customer', expires: day + 3, data: res.liedAbout ? { fraud: res.liedAbout } : undefined }
          }
        }
      } else if (act.type === 'offer_join' && npc.hire) {
        if (!c) note = 'They’d join, but you don’t have a company yet.'
        else {
          const ask = npc.hire.salary
          const salary = Math.round(clamp(num(act.salary) || ask, ask * 0.75, ask * 1.3) / 1000) * 1000
          const equity = Math.round(clamp(num(act.equity) || 0.5, 0, 6) * 100) / 100
          deal = { id: dealId(), kind: 'hire', from: { key, name: npc.name, role: npc.title }, amount: salary, terms: equity, note: `Wants to join as ${npc.hire.as}`, expires: day + 3 }
        }
      } else if (act.type === 'offer_job') {
        if (npc.investor || !npc.employer) note = undefined
        else if (p.job?.key === key) note = 'You already work for them.'
        else {
          const wage = Math.round(clamp(num(act.wage) || wageOf(npc), 18, Math.max(18, wageOf(npc) * 1.3)))
          const b = buildingOf(s.map)
          deal = { id: dealId(), kind: 'job', from: { key, name: npc.name, role: npc.title }, amount: wage, terms: 0, note: `${money(wage)}/hour at ${npc.employer}`, expires: day + 2, data: { employer: npc.employer, title: `${npc.employer} crew`, building: b && roomEmployer(npc.role, b, undefined).employer ? b.id : null } }
        }
      } else if (act.type === 'give_money') {
        // They hand over cash: a sliver of what they make, once per person, and strangers' gifts
        // add up to at most the day's cap.
        const already = (memory.gave ?? 0) > 0 || memory.deals.includes(`gave day ${day}`)
        const given = p.stats[`gifts:${day}`] ?? 0
        const cap = Math.round(Math.min(npc.income / 25, npc.netWorth / 200, 500 + memory.trust * 60, ECON.talk.giftDayCap - given))
        const amount = Math.round(clamp(num(act.amount), 0, Math.max(0, cap)))
        if (!already && amount >= 1) {
          credit(w, p, amount, `${npc.name.split(' ')[0]} chipped in`)
          for (const k of Object.keys(p.stats)) if (k.startsWith('gifts:') && Number(k.slice(6)) < day - 1) delete p.stats[k]
          p.stats[`gifts:${day}`] = given + amount
          memory.gave = (memory.gave ?? 0) + amount
          memory.deals.push(`gave day ${day}`)
          noteEvent(w, p, 'earn', { n: amount })
          if (res.liedAbout) p.stats.conned = (p.stats.conned ?? 0) + amount
          note = `${npc.name.split(' ')[0]} handed you ${money(amount)}.`
        }
      } else if (act.type === 'intro') {
        const desc = str(act.introTo, 120)
        if (desc && p.scouting.length < 12) {
          const person = await findPerson(desc, c)
          const spot = placeFor(person.place, p, s)
          if (spot) {
            const n = (p.stats.scouted ?? 0) + 1
            p.stats.scouted = n
            const sk = `x|${p.id}|${n}`
            p.scouting.push({ key: sk, desc: `${person.title}|${person.industry}`, map: spot.map, x: spot.x, y: spot.y, until: day + 3 })
            note = `${npc.name.split(' ')[0]} introduced you to ${person.title}. They’re at ${spot.label}: check your phone's contacts.`
          }
        }
      } else if (act.type === 'call_security' && s.map !== 'sf') {
        note = 'Security walks you out.'
      }
      if (deal && (deal.kind === 'buy' || deal.kind === 'invest') && c && signedWith(w, c, key, deal.kind)) {
        note = deal.kind === 'buy' ? `${npc.name.split(' ')[0]} is already a customer.` : `${npc.name.split(' ')[0]} already invested.`
        deal = null
      }
      if (deal) {
        // One open offer per person and kind: asking again replaces it, it doesn't stack.
        const k = deal.kind
        p.offers = p.offers.filter((o) => o.expires >= day && !(o.from.key === key && o.kind === k)).concat(deal)
        memory.deals.push(`${deal.kind} offered`)
      }
      w.saveMemory(owner, key, memory)
      const ended = act.type === 'end_conversation' || act.type === 'call_security' || (memory.strikes ?? 0) >= 2
      return done(ok(undefined, { reply: res.reply, mood: res.mood, choices: ended ? [] : res.choices, interest: res.interest, trust: memory.trust, ...by, ended, deal, note, liedAbout: res.liedAbout, asksEvidence: act.type === 'ask_evidence', kicked: act.type === 'call_security', profile: { name: npc.name, title: npc.title, age: npc.age, netWorth: npc.netWorth, income: npc.income, smarts: npc.smarts, investor: npc.investor, buyer: npc.buyer, hire: npc.hire, quirk: npc.quirk, interests: npc.interests } }))
    }
    case 'dinner': {
      const key = str(args.npc, 120)
      const npc = resolveNpc(w, s, p, key)
      if (!npc) return fail('They’re not here anymore.')
      const owner = w.owner(p)
      const memory: NpcMemory = w.memory(owner, key) ?? { met: 1, trust: 40, notes: [], deals: [], history: [] }
      if (memory.notes.some((n) => n === `dinner day ${day}`)) return fail('You already had dinner today. Twice would be weird.')
      const price = 760
      const err = pay(w, p, price, 'Dinner at Benu')
      if (err) return fail(`Dinner for two at Benu is ${money(price)}. ${err}`)
      memory.trust = clamp(memory.trust + 22, 0, 100)
      memory.notes.push(`dinner day ${day}`)
      memory.history.push({ who: 'player', text: '(We had a long dinner together at Benu: a tasting menu, wine, real talk about the company.)' }, { who: 'npc', text: 'That was a great dinner. I feel like I get what you are building now.' })
      w.saveMemory(owner, key, memory)
      gainXp(p, { fundraising: 35, charisma: 15 })
      const line = boostText(addBoost(p, foodBoost(price, false, now), now), now)
      return done(ok(`Dinner with ${npc.name.split(' ')[0]} at Benu: ${money(price)}. Trust is up, and ${line}.`, { trust: memory.trust }))
    }
    case 'offer': {
      const id = str(args.id, 20)
      const answer = str(args.answer, 10)
      const d = p.offers.find((o) => o.id === id)
      if (!d) return fail('That offer is gone.')
      p.offers = p.offers.filter((o) => o !== d)
      if (answer !== 'accept') return done(ok('Declined.'))
      if (d.kind === 'job') {
        if (d.expires < day) return done(fail('That offer expired.'))
        const data = (d.data ?? {}) as { employer?: string; title?: string; building?: string | null }
        p.job = { key: d.from.key, employer: data.employer ?? d.from.name, title: data.title ?? 'Crew', wage: d.amount, building: data.building ?? null, since: day, hours: 0 }
        return done(ok(`Hired at ${p.job.employer}: ${money(d.amount)} an hour. Work shifts with Skip.`))
      }
      if (!c) return fail('No company.')
      if (d.expires < day) return done(fail('That offer expired.'))
      if ((d.kind === 'buy' || d.kind === 'invest') && signedWith(w, c, d.from.key, d.kind)) return done(fail(d.kind === 'buy' ? `${d.from.name} is already a customer.` : `${d.from.name} already invested.`))
      let employee: Employee | undefined
      if (d.kind === 'hire') {
        const bias = { owner: w.owner(p), industries: c.thesis.industries }
        const npc = npcCache.get(`${bias.owner}|${d.from.key}`) ?? generateNpc(d.from.key, { role: 'engineer' })
        if (c.employees.some((e) => e.key === d.from.key)) return done(fail(`${d.from.name} already works for you.`))
        employee = employeeFrom(npc, d.amount, d.terms, day)
      }
      return done(ok(bookDeal(w, p, c, d, day, employee))) // neg: the booking is shared with negotiate.ts
    }
    case 'hire_now': {
      // Quick hiring: offer anyone a job on the spot. They say yes if the money is right and they're open to it.
      if (!c) return fail('Pitch your idea first: you need a company to hire.')
      if (c.stage === 'dead') return fail(`${c.name} has shut down.`)
      const key = str(args.npc, 120)
      const npc = resolveNpc(w, s, p, key)
      if (!npc) return fail('They’re not here anymore.')
      if (c.employees.some((e) => e.key === key)) return fail(`${npc.name} already works for you.`)
      if (npc.investor) return fail(`${npc.name.split(' ')[0]} writes checks, not code.`)
      const ask = npc.hire?.salary ?? Math.round((70_000 + npc.seniority * 30_000 + npc.smarts * 3_000) / 5_000) * 5_000
      const salary = Math.round(clamp(num(args.salary) || ask, 30_000, 600_000) / 1000) * 1000
      const equity = Math.round(clamp(num(args.equity), 0, 6) * 100) / 100
      const memory = w.memory(w.owner(p), key)
      const keen = (npc.hire?.open ? 25 : 0) + (memory?.trust ?? 40) / 2 + c.hype / 5 + equity * 6 + (salary / ask - 1) * 120
      if (salary < ask * 0.85 || keen < 35) return fail(`${npc.name.split(' ')[0]} passes. ${salary < ask * 0.85 ? `They want about ${money(ask)}.` : 'Build some trust first, or offer equity.'}`)
      const employee = employeeFrom(npc, salary, equity, day)
      const line = applyDeal(c, { id: dealId(), kind: 'hire', from: { key, name: npc.name, role: npc.title }, amount: salary, terms: equity, note: 'Hired on the spot', expires: day }, day, employee)
      c.log.push({ day, text: line })
      gainXp(p, { leadership: 40 })
      w.addNews(`${npc.name} joins ${c.name} as ${employee.title}`, 'hire')
      noteEvent(w, p, 'hire', { role: employee.role })
      noteEvent(w, p, 'hire', { role: npc.role })
      cheer(w, c, 'hire', npc.name, employee.title)
      return done(ok(`${npc.name} joins as ${employee.title}: ${money(salary)} a year${equity ? `, ${equity}%` : ''}.`, { employee }))
    }
    case 'ask_job': {
      // Asking anyone for work: their employer offers an hourly wage if they have one.
      const key = str(args.npc, 120)
      const npc = resolveNpc(w, s, p, key)
      if (!npc) return fail('They’re not here anymore.')
      if (npc.investor || !npc.employer) return fail(`${npc.name.split(' ')[0]} isn’t hiring.`)
      if (p.job?.key === key) return fail('You already work for them.')
      const memory = w.memory(w.owner(p), key)
      if ((memory?.trust ?? 40) < 30) return fail(`${npc.name.split(' ')[0]} doesn’t trust you enough.`)
      const wage = wageOf(npc)
      const b = buildingOf(s.map)
      const d: Deal = { id: dealId(), kind: 'job', from: { key, name: npc.name, role: npc.title }, amount: wage, terms: 0, note: `${money(wage)}/hour at ${npc.employer}`, expires: day + 2, data: { employer: npc.employer, title: `${npc.employer} crew`, building: b && roomEmployer(npc.role, b, undefined).employer ? b.id : null } }
      p.offers = p.offers.filter((o) => o.expires >= day).concat(d)
      return done(ok(`${npc.employer} offers ${money(wage)} an hour. Check your offers.`, { deal: d }))
    }
    case 'fire': {
      if (!c) return fail('No company.')
      const e = c.employees.find((x) => x.key === str(args.key, 120))
      if (!e) return fail('They don’t work here.')
      const severance = Math.round(e.salary / 12)
      c.cash -= severance
      moneyNote(w, c, -severance, `Severance: ${e.name}`)
      c.employees = c.employees.filter((x) => x !== e)
      c.morale = clamp(c.morale - 8, 0, 100)
      c.log.push({ day, text: `${e.name} was let go (${money(severance)} severance).` })
      return done(ok(`${e.name} has left the building.`))
    }
    case 'raise_pay': {
      if (!c) return fail('No company.')
      const e = c.employees.find((x) => x.key === str(args.key, 120))
      if (!e) return fail('They don’t work here.')
      const pct = clamp(num(args.pct), 0, 30)
      e.salary = Math.round((e.salary * (1 + pct / 100)) / 1000) * 1000
      e.morale = clamp(e.morale + pct * 1.5, 0, 100)
      return done(ok(`${e.name} now makes ${money(e.salary)}.`))
    }
    case 'sue': {
      if (!c) return fail('No company.')
      const target = str(args.company, 60)
      if (target) {
        // Another player's company: both sides get the case and both may argue.
        const other = w.companies.get(target)
        if (!other || other.stage === 'dead' || other.id === c.id) return fail('Sue whom?')
        const claim = str(args.claim, 200) || 'unfair competition'
        if (c.lawsuits.some((l) => l.vs === other.id && l.status === 'filed')) return fail(`You’re already in court with ${other.name}.`)
        // One rule for every suit (economy.ts): damages capped, and a while before suing them again.
        const wait = suitCooldown(c.lawsuits.filter((l) => l.vs === other.id && l.ours === 'plaintiff').map((l) => l.hearing), day)
        if (wait) return fail(`You just had ${other.name} in court. Try again in ${wait} days.`)
        const err = pay(w, p, ECON.lawsuits.fee, 'Legal fees')
        if (err) return fail(err)
        const id = Math.random().toString(36).slice(2, 9)
        const damages = suitDamages(other.cash)
        c.lawsuits.push({ id, plaintiff: c.name, defendant: other.name, claim, damages, hearing: day + 2, status: 'filed', ours: 'plaintiff', vs: other.id, statements: {} })
        other.lawsuits.push({ id, plaintiff: c.name, defendant: other.name, claim, damages, hearing: day + 2, status: 'filed', ours: 'defendant', vs: c.id, statements: {} })
        other.log.push({ day, text: `${c.name} sued ${other.name} for ${claim}. Hearing in 2 days at the Hall of Justice: show up and argue.` })
        w.saveCompany(other)
        w.sendCompany(other)
        for (const f of other.founders) {
          const fp = w.players.get(f)
          if (fp) w.toast(fp, `${c.name} is suing you for ${claim}. Hearing in 2 days at the Hall of Justice.`, 'bad')
        }
        w.addNews(`${c.name} sues ${other.name} for ${claim}`, 'lawsuit')
        return done(ok(`Filed against ${other.name}. Hearing in 2 days at the Hall of Justice. They can argue too.`))
      }
      const rival = c.competitors.find((r) => r.name === str(args.rival, 60))
      if (!rival) return fail('Sue whom?')
      const claim = str(args.claim, 200) || 'unfair competition'
      if (c.lawsuits.some((l) => l.defendant === rival.name && l.status === 'filed')) return fail('You’re already suing them.')
      // One suit per rival per stretch: a judgment (either way) is the end of it for a while.
      const wait = suitCooldown(c.lawsuits.filter((l) => l.defendant === rival.name && !l.vs).map((l) => l.hearing), day)
      if (wait) return fail(`You just had ${rival.name} in court. Try again in ${wait} days.`)
      const err = pay(w, p, ECON.lawsuits.fee, 'Legal fees')
      if (err) return fail(err)
      const damages = suitDamages(rival.cash)
      c.lawsuits.push({ id: Math.random().toString(36).slice(2, 9), plaintiff: c.name, defendant: rival.name, claim, damages, hearing: day + 2, status: 'filed', ours: 'plaintiff' })
      w.addNews(`${c.name} sues ${rival.name} for ${claim}`, 'lawsuit')
      return done(ok(`Filed. The hearing is in 2 days at the Hall of Justice. Bring your best argument.`))
    }
    case 'court': {
      if (!s.map.startsWith('b:hall_of_justice')) return fail('Court is at the Hall of Justice, 850 Bryant.')
      const text = str(args.text, 1500)
      if (text.length < 20) return fail('Make your argument.')
      if (!aiAllowed(s, p)) return fail('The court is in recess. One minute.')
      if (p.jail?.court) {
        const j = await judge('court', `Criminal hearing: ${p.jail.charge}. The player is the defendant. Company fraud risk ${c?.fraud ?? 0}/100 (higher means they really did lie).`, text, c)
        // Another argument (a second tab) got the ruling while the judge thought: it stands.
        if (!p.jail?.court) return fail('The court already ruled.')
        const guilty = j.score < 45 + (c?.fraud ?? 0) / 3
        if (guilty) {
          p.jail = { ...p.jail, court: false, until: day + 3 }
          if (c) {
            const fine = Math.round(Math.max(50_000, c.raised * 0.1))
            c.cash -= fine
            moneyNote(w, c, -fine, 'Court fine')
          }
          w.addNews(`${p.name} found guilty of ${p.jail.charge}`, 'jail')
          return done(ok(`Guilty. ${j.summary} Three more days inside, and a fine for the company.`, j))
        }
        p.jail = null
        if (c) c.fraud = Math.round(c.fraud * 0.6)
        return done(ok(`Not guilty. ${j.summary} You walk out into the fog, free.`, j))
      }
      const suit = c?.lawsuits.find((l) => l.status === 'filed' && l.hearing <= day)
      if (!suit || !c) return fail('No hearing for you today.')
      if (suit.vs) {
        const other = w.companies.get(suit.vs)
        const theirs = other?.lawsuits.find((l) => l.id === suit.id)
        suit.statements = { ...suit.statements, [suit.ours]: text }
        if (theirs) theirs.statements = { ...theirs.statements, [suit.ours]: text }
        const otherSide = suit.ours === 'plaintiff' ? 'defendant' : 'plaintiff'
        const theyArgued = !!suit.statements?.[otherSide]
        if (!theyArgued && day <= suit.hearing && other) {
          if (other) w.saveCompany(other)
          return done(ok(`Your argument is on the record. The judge rules when ${other.name} argues, or tomorrow if they don't show.`))
        }
        const record = `Plaintiff ${suit.plaintiff} argued: ${suit.statements?.plaintiff ?? '(did not appear)'}\n\nDefendant ${suit.defendant} argued: ${suit.statements?.defendant ?? '(did not appear)'}`
        // fta: one ruling per case: a second argument arriving while the judge thinks waits for that ruling instead of asking again.
        if (ruling.has(suit.id)) return fail('The judge is already ruling on this case.')
        ruling.add(suit.id)
        const j = await judge('court', `Civil case between two companies: ${suit.plaintiff} v. ${suit.defendant}, claim: ${suit.claim}, damages sought ${money(suit.damages)}. Score 50+ means the PLAINTIFF wins. Weigh both arguments.`, record, c).finally(() => ruling.delete(suit.id))
        if (suit.status !== 'filed') return fail('The judge already ruled.')
        const plaintiffWins = j.score >= 50
        const pCo = suit.ours === 'plaintiff' ? c : other
        const dCo = suit.ours === 'plaintiff' ? other : c
        const owed = plaintiffWins && dCo ? Math.min(suit.damages, Math.max(0, Math.round(dCo.cash * 0.25))) : 0
        if (pCo && dCo && owed) {
          pCo.cash += owed
          dCo.cash -= owed
          moneyNote(w, pCo, owed, `Won ${suit.plaintiff} v. ${suit.defendant}`)
          moneyNote(w, dCo, -owed, `Lost ${suit.plaintiff} v. ${suit.defendant}`)
        }
        for (const co of [pCo, dCo]) {
          if (!co) continue
          const l = co.lawsuits.find((x) => x.id === suit.id)
          if (l) l.status = plaintiffWins ? (l.ours === 'plaintiff' ? 'won' : 'lost') : l.ours === 'plaintiff' ? 'lost' : 'dismissed'
          co.log.push({ day, text: `Judgment in ${suit.plaintiff} v. ${suit.defendant}: ${plaintiffWins ? `${suit.plaintiff} wins ${money(owed)}` : 'case dismissed'}. ${j.summary}` })
          w.saveCompany(co)
          w.sendCompany(co)
        }
        w.addNews(`${suit.plaintiff} v. ${suit.defendant}: ${plaintiffWins ? suit.plaintiff : suit.defendant} wins${owed ? ` ${money(owed)}` : ''}`, 'lawsuit')
        const won = plaintiffWins === (suit.ours === 'plaintiff')
        return done(ok(`${won ? 'You won.' : 'You lost.'} ${j.summary}`, j))
      }
      const j = await judge('court', `Civil case: ${suit.plaintiff} v. ${suit.defendant}, claim: ${suit.claim}, damages sought ${money(suit.damages)}. The player is the ${suit.ours}.`, text, c)
      if (suit.status !== 'filed') return fail('The judge already ruled.')
      const win = j.score >= 50
      suit.status = win ? (suit.ours === 'plaintiff' ? 'won' : 'dismissed') : suit.ours === 'plaintiff' ? 'lost' : 'lost'
      if (suit.ours === 'plaintiff' && win) {
        // Damages come out of the rival's own cash, which a suit can't take below zero.
        const rv = c.competitors.find((r) => r.name === suit.defendant)
        const paid = Math.round(Math.max(0, Math.min(suit.damages, rv ? rv.cash : suit.damages)))
        c.cash += paid
        moneyNote(w, c, paid, `Damages from ${suit.defendant}`)
        if (rv) {
          rv.cash -= paid
          rv.share = Math.max(0.01, rv.share / 2)
        }
      }
      if (suit.ours === 'defendant' && !win) {
        c.cash -= suit.damages
        moneyNote(w, c, -suit.damages, `Damages to ${suit.plaintiff}`)
      }
      w.addNews(`${suit.plaintiff} v. ${suit.defendant}: ${win === (suit.ours === 'plaintiff') ? suit.plaintiff : suit.defendant} wins`, 'lawsuit')
      return done(ok(`${win ? 'You won.' : 'You lost.'} ${j.summary}`, j))
    }
    case 'bail': {
      if (!p.jail) return fail('You’re not in jail.')
      const err = pay(w, p, p.jail.bail, 'Bail')
      if (err) return fail(`Bail is ${money(p.jail.bail)}. ${err}`)
      p.jail = null
      return done(ok('Bail paid. Your hearing will be scheduled... eventually. Try not to lie to investors again.'))
    }
    case 'find_person': {
      const desc = str(args.desc, 300)
      if (desc.length < 6) return fail('Describe who you’re looking for.')
      if ((c?.cash ?? 0) < 30) return fail('LinkedIn Premium costs $30.')
      if (p.scouting.filter((x) => x.until >= day).length >= 6) return fail('Go meet the people you already found first.')
      if (!aiAllowed(s, p)) return fail('One moment.')
      pay(w, p, 30, 'LinkedIn Premium')
      const person = await findPerson(desc, c)
      const spot = placeFor(person.place, p, s)
      if (!spot) return done(fail('Nobody like that is around right now.'))
      const n = (p.stats.scouted ?? 0) + 1
      p.stats.scouted = n
      const key = `x|${p.id}|${n}`
      p.scouting = p.scouting.filter((x) => x.until >= day).concat({ key, desc: `${person.title}|${person.industry}`, map: spot.map, x: spot.x, y: spot.y, until: day + 3 })
      return done(ok(`Found: ${person.title}. ${person.why} They’re at ${spot.label}.`, { key, ...spot }))
    }
    case 'loan': {
      if (!c) return fail('Banks lend to companies.')
      if (!buildingOf(s.map) || buildingOf(s.map)!.kind !== 'bank') return fail('Visit a bank.')
      const venture = str(args.kind, 10) === 'venture'
      const amount = venture ? Math.round(c.raised / 3 / 10_000) * 10_000 : 50_000
      if (venture && c.raised < 1_000_000) return fail('Venture debt needs a priced round first.')
      if (c.log.some((l) => l.text.startsWith('DEBT:'))) return fail('Pay off your current loan first.')
      const d: Deal = { id: dealId(), kind: 'loan', from: { key: 'bank', name: buildingOf(s.map)!.name, role: 'Bank' }, amount, terms: venture ? 14 : 12, note: venture ? 'Venture debt' : 'Small business loan', expires: day + 2 }
      p.offers.push(d)
      return done(ok(`${d.from.name} offers ${money(amount)} at ${d.terms}%. Check your offers.`))
    }
    case 'acquire': {
      if (!c) return fail('No company.')
      const rival = c.competitors.find((r) => r.name === str(args.rival, 60))
      if (!rival) return fail('Acquire whom?')
      const price = Math.round(rival.cash * 1.5 + rival.share * valuationOf(c))
      if (c.cash < price) return fail(`${rival.name} wants ${money(price)}. You have ${money(c.cash)}.`)
      c.cash -= price
      moneyNote(w, c, -price, `Bought ${rival.name}`)
      c.competitors = c.competitors.filter((r) => r !== rival)
      c.users += Math.round(c.users * rival.share)
      c.mrr = Math.round(c.mrr * (1 + rival.share))
      w.addNews(`${c.name} acquires ${rival.name} for ${money(price)}`, 'rival')
      return done(ok(`You bought ${rival.name}. Their customers are yours.`))
    }
    case 'ipo': {
      if (!c) return fail('No company.')
      if (buildingOf(s.map)?.kind !== 'exchange' && buildingOf(s.map)?.id !== 'ltse') return fail('IPOs happen at the stock exchange in the Downtown.')
      if (c.ipo) return fail('Already public.')
      const gaps = ipoGaps(c)
      if (gaps.length) return fail(`The bankers say you still need: ${gaps.join(', ')}.`)
      // The road show and pricing day come first (depth.ts); the price chosen sets the raise and the pop.
      const terms = ipoTerms(c)
      if (typeof terms === 'string') return fail(terms)
      const v = valuationOf(c)
      const raised = Math.round(v * terms.raise)
      const price = Math.round((v / 100_000_000) * 100) / 100
      c.ipo = { day, price, raised }
      c.cash += raised
      moneyNote(w, c, raised, `${c.name} is public`, 'ipo')
      c.stage = 'public'
      c.hype = 100
      const move = `${terms.pop >= 0 ? 'up' : 'down'} ${Math.round(Math.abs(terms.pop) * 100)}% on the first trade`
      w.addNews(`${c.name} rings the bell! IPO raises ${money(raised)} at a ${money(v)} valuation, ${move}`, 'ipo')
      for (const f of c.founders) {
        const fs = w.online.get(f)
        if (fs) w.send(fs, { t: 'reward', title: 'You rang the bell', lines: [`${c.name} is public at $${price.toFixed(2)} a share, ${move}.`, `The IPO raised ${money(raised)}.`, 'Founder mode, forever.'] })
      }
      return done(ok(`You rang the bell. ${c.name} is public, raising ${money(raised)}, ${move}.`))
    }
    case 'event': {
      const id = str(args.id, 60)
      const key = `event_${id}_${day}`
      if (p.stats[key]) return ok()
      const ev = eventsOn(buildCity(), day).find((e) => e.id === id)
      if (!ev) return fail('No such event today.')
      if (ev.building && buildingOf(s.map)?.id !== ev.building) return fail(`It’s at ${ev.where}.`)
      if (ev.at && (s.map !== 'sf' || Math.hypot(s.x / TILE - ev.at.x, s.y / TILE - ev.at.y) > 40)) return fail(`Meet at ${ev.where}.`)
      p.stats[key] = 1
      gainXp(p, { charisma: 15, fundraising: 10 })
      if (c) c.hype = clamp(c.hype + 2, 0, 100)
      noteEvent(w, p, 'attend', { event: ev.name })
      return done(ok(ev.kind === 'run' ? 'You ran with the pack.' : 'You worked the room.'))
    }
    case 'read': {
      if ((p.stats.lastRead ?? 0) > now - 20_000) return fail('Your eyes need a break.')
      p.stats.lastRead = now
      gainXp(p, { [rng(hashStr(`${p.id}|${now}`)).pick(['leadership', 'product', 'finance', 'sales', 'design'] as const)]: 18 })
      return done(ok('You read for a while. A little wiser.'))
    }
    case 'play': {
      if ((p.stats.lastPlay ?? 0) > now - 8_000) return ok()
      p.stats.lastPlay = now
      const gong = str(args.kind, 20) === 'gong'
      if (gong && c && s.map === c.office) c.morale = clamp(c.morale + 2, 0, 100)
      return done(ok(gong ? 'BWONNNG. The team cheers.' : 'That was fun.'))
    }
    case 'story':
      return done(ok())
    default:
      return fail(`Unknown action ${a}.`)
  }
}

/** Somewhere a found person could plausibly be, near the player. */
function placeFor(place: string, p: Player, s: Session): { map: string; x: number; y: number; label: string } | null {
  const city = buildCity()
  const kinds: Record<string, string[]> = {
    cafe: ['cafe'],
    office: ['office', 'startup_loft'],
    bar: ['bar'],
    park: [],
    port: ['shipping', 'factory', 'fish_market'],
    factory: ['factory'],
    law_firm: ['law_firm'],
    vc_firm: ['vc_firm'],
    gym: ['gym', 'climbing'],
    coworking: ['coworking'],
    hacker_house: ['hacker_house'],
  }
  const want = kinds[place] ?? ['cafe']
  // Dallas Farmers Market when the player isn't outdoors in the city.
  const [ux, uy] = ll(37.788, -122.4075)
  const px = s.map === 'sf' ? s.x / TILE : ux
  const py = s.map === 'sf' ? s.y / TILE : uy
  const r = rng(hashStr(`${p.id}|${place}|${p.stats.scouted ?? 0}`))
  if (!want.length) {
    // A park bench: Dolores, the Panhandle, Trinity Greenway or Washington Square.
    const parks: [number, number, string][] = [
      [37.7596, -122.4269, 'Klyde Warren Park'],
      [37.7725, -122.4447, 'the Panhandle'],
      [37.8037, -122.4636, 'Trinity Greenway'],
      [37.8008, -122.4103, 'Washington Square'],
    ]
    const [lat, lon, label] = r.pick(parks)
    const [x, y] = ll(lat, lon)
    return { map: 'sf', x: Math.round(x) * TILE + 16, y: Math.round(y) * TILE + 16, label }
  }
  const options = city.buildings.filter((b) => want.includes(b.kind) && b.door).sort((a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py))
  const b = options[r.int(0, Math.min(4, options.length - 1))]
  if (!b) return null
  return { map: `b:${b.id}:0`, x: 5 * TILE + 16, y: 5 * TILE + 16, label: `${b.name} (${b.district})` }
}

