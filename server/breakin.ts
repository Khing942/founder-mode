// Knocking and breaking in. A knock at a home brings someone to the door (who, and how it goes, is
// seeded by the home and the day; the model voices them through `talk`): they chat,
// invite you in, slam the door, call the cops, buy your product or turn out to be hireable. A
// locked door, a back door or a side window can be picked, jimmied, climbed or smashed: the server
// rolls it against the building's security and the player's lockpicking, sets off alarms and
// cameras, and reports witnesses to the watchlist (crime.ts). Inside, what's worth taking is
// seeded per building and day (shared/play.ts); safes are cracked; a pawn shop fences the goods.

import { money, rng } from '../src/engine/math'
import { GAME_HOUR_MS } from '../src/shared/clock'
import type { Loot } from '../src/shared/fta'
import { alarmChance, BREAK_METHODS, type BreakMethod, breakChance, breakRule, CASH_DAY_CAP, fencePrice, FENCE_DAY_CAP, isFence, knockOutcome, lockedNow, lockLevel, LOOT_DAY_CAP, lootSpots, safeRounds } from '../src/shared/play'
import { type Building } from '../src/worlds/sf/city'
import { personFromKey } from '../src/worlds/sf/people'
import { buildingById } from '../src/worlds/sf/regions'
import { applyDeal, dealId } from '../src/worlds/sf/sim'
import { addHeat, crimeView, watchLevel } from './crime'
import { DO_EVENTS, noteEvent } from './founding'
import { pf, push, savePf, uid } from './fta-core'
import { addLeads } from './fta-leads'
import { type ActCtx, type Args, buildingOf, cheer, clamp, credit, fail, gainXp, num, ok, registerModule, str } from './kit'
import { insideOf, playRow, playView, pruneDays, pushPlayState, savePlay, tilesFrom } from './play-core'

DO_EVENTS.add('break_in')

const pushCrime = (ctx: ActCtx) => push(ctx.w, ctx.p, { k: 'crime', crime: crimeView(ctx.w, ctx.p) })

/** Everything a module action ends with: the row saved, the play state and the player sent. */
function finish(ctx: ActCtx, r: ReturnType<typeof ok>): ReturnType<typeof ok> {
  savePlay(ctx.w, ctx.p)
  pushPlayState(ctx.w, ctx.p, ctx.day)
  return ctx.done(r)
}

// ---------------------------------------------------------------- knocking

const SITUATION: Record<string, string> = {
  chat: 'You answered your front door to a stranger. You are curious and happy to chat on the doorstep for a minute.',
  invite: 'You answered your front door to a stranger and liked them at once. You invite them in for tea.',
  buyer: 'You answered your front door; the stranger pitched you their product and you just bought it. You are excited to try it.',
  hire: 'You answered your front door. You are a software engineer, bored at your job and open to joining a startup: if they offer you a job, you say yes.',
}
const LINE: Record<string, string> = {
  away: '*knock knock* … nobody home.',
  slam: 'Not interested. *slams the door*',
  cops: 'I’m calling the police. Get off my porch.',
  chat: 'Hi! Can I help you?',
  invite: 'Oh, hello! Come in, come in.',
  buyer: 'Wait, you make that? I’ll take one.',
  hire: 'Hey. Are you the startup person? I’ve been meaning to quit.',
}

function knock(ctx: ActCtx, args: Args) {
  const { w, s, p, c, day } = ctx
  const b = buildingById(str(args.building, 80))
  if (!b?.door || !b.residential) return fail('Nobody lives there.')
  if (tilesFrom(s, b.map, b.door.x, b.door.y) > 4) return fail('Walk up to the door first.')
  const r = playRow(w, p)
  pruneDays(r, day)
  const tally = `knock:${b.id}:${day}`
  if (r.tally[tally]) return ok(undefined, { outcome: 'away', line: 'No answer this time. They saw you earlier.' })
  r.tally[tally] = 1
  const st = pf(w, p).crime
  const outcome = knockOutcome(`${p.id}|${b.id}|${day}`, b.housing, watchLevel(st.heat), !!c?.product.launched)
  const role = outcome === 'hire' ? 'engineer' : 'resident'
  let key = `ag|kn.${b.id}.${day}|0|${role}`
  if (outcome === 'hire')
    for (let n = 0; n < 12; n++) {
      const k = `ag|kn.${b.id}.${day}|${n}|engineer`
      if (personFromKey(k)?.hire?.open) {
        key = k
        break
      }
    }
  const npc = personFromKey(key)!
  const out: Record<string, unknown> = { outcome, key, name: npc.name, line: LINE[outcome], situation: SITUATION[outcome] }
  let msg: string | undefined
  if (outcome === 'cops') {
    const response = addHeat(w, p, 'mischief', 1, false, 0)
    savePf(w, p)
    pushCrime(ctx)
    out.response = response
    msg = response === 'none' ? 'They’re calling the cops. Time to go.' : 'They called the cops. DPD is on the way.'
  } else if (outcome === 'buyer') {
    if (c?.product.launched) {
      const amount = Math.max(5, Math.round(c.thesis.price * (c.thesis.customer === 'consumer' || c.thesis.customer === 'developer' ? 1 : 0.3)))
      const line = applyDeal(c, { id: dealId(), kind: 'buy', from: { key, name: npc.name, role: npc.title }, amount, terms: 0, note: 'Bought at the door', expires: day }, day)
      c.log.push({ day, text: line })
      noteEvent(w, p, 'sell')
      gainXp(p, { sales: 25 })
      out.sold = amount
      cheer(w, c, 'deal', 'Signed at the door', npc.name, amount)
      msg = `${npc.name.split(' ')[0]} signed up at the door: +${money(amount)} a month.`
    } else {
      out.line = 'Sounds cool. Come back when it’s live and I’ll buy one.'
      out.situation = SITUATION.chat
    }
  } else if (outcome === 'invite') out.enter = `b:${b.id}:0`
  gainXp(p, { charisma: 3 })
  return finish(ctx, ok(msg, out))
}

// ---------------------------------------------------------------- breaking in

/** The tile a method is tried from. */
function tileFor(b: Building, m: BreakMethod): { x: number; y: number } | null {
  if (m === 'jimmy') return b.backDoor ?? null
  if (m === 'window') return b.window ?? null
  return b.door
}

function breakIn(ctx: ActCtx, args: Args) {
  const { w, s, p, day, hour, now } = ctx
  const b = buildingById(str(args.building, 80))
  if (!b?.interior || !b.door) return fail('There’s no way in.')
  const m = str(args.method, 10) as BreakMethod
  if (!BREAK_METHODS.includes(m)) return fail('Pick a way in.')
  const r = playRow(w, p)
  pruneDays(r, day)
  const level = lockLevel(r.lockXp)
  const rule = breakRule(m, b, level)
  if (!rule.ok) return fail(rule.reason ?? 'Not that way.')
  if (!lockedNow(b, hour)) return fail('It’s open. Just walk in.')
  // A smashed window can be the front or the side one.
  const spots = m === 'smash' ? [b.door, b.window].filter((x): x is { x: number; y: number } => !!x) : [tileFor(b, m)].filter((x): x is { x: number; y: number } => !!x)
  if (!spots.some((t) => tilesFrom(s, b.map, t.x, t.y) <= 3)) return fail(m === 'jimmy' ? 'Go round the back first.' : m === 'window' ? 'Stand by the side window.' : 'Get closer.')
  const open = r.entries.find((e) => e.building === b.id && e.until > now)
  if (open) return ok('You’re already in.', { success: true, enter: `b:${b.id}:0`, alarm: open.alarm, guard: open.guard })
  const cd = r.cooldowns[`b:${b.id}`] ?? 0
  if (cd > now) return fail(`The lock’s jammed. Try again in ${Math.ceil((cd - now) / 1000)}s.`)
  const sec = b.security ?? 2
  const roll = rng(`${p.id}|${b.id}|${now}`)
  const success = roll() < breakChance(m, sec, level, num(args.result))
  const witnesses = Math.round(clamp(num(args.witnesses), 0, 12)) + (m === 'smash' ? 2 : 0)
  r.lockXp += m === 'pick' ? (success ? 12 + sec * 4 : 4) : success ? 4 : 1
  if (!success) {
    r.cooldowns[`b:${b.id}`] = now + 15_000
    let note = ''
    if (witnesses > 0 && m !== 'pick') {
      addHeat(w, p, 'trespass', witnesses, false, 0)
      savePf(w, p)
      pushCrime(ctx)
      note = ' Someone saw you.'
    }
    return finish(ctx, fail(`${m === 'pick' ? 'The pick slips. The lock holds.' : m === 'jimmy' ? 'The door won’t give.' : 'You can’t get a grip on the frame.'}${note}`))
  }
  const alarm = roll() < alarmChance(m, sec, level)
  const cameras = sec >= 3
  const guard = sec >= 4 && roll() < 0.6
  const seen = witnesses + (cameras ? 2 : 0) + (alarm ? 3 : 0)
  let response = 'none'
  if (seen > 0) {
    response = addHeat(w, p, 'burglary', seen, alarm && sec >= 3, 0)
    savePf(w, p)
    pushCrime(ctx)
  }
  r.entries = r.entries.filter((e) => e.building !== b.id).concat({ building: b.id, until: now + 3 * GAME_HOUR_MS, alarm, guard })
  p.stats.breakins = (p.stats.breakins ?? 0) + 1
  noteEvent(w, p, 'do', { event: 'break_in' })
  const lines = [m === 'smash' ? 'CRASH. You’re in.' : m === 'pick' ? 'Click. You’re in.' : m === 'jimmy' ? 'The back door pops.' : 'You slip through the window.']
  if (alarm) lines.push('An alarm is wailing.')
  else if (cameras) lines.push('A camera blinks in the corner.')
  if (guard) lines.push('There’s a guard on shift.')
  return finish(ctx, ok(lines.join(' '), { success: true, enter: `b:${b.id}:0`, alarm, cameras, guard, response }))
}

/** The break-in the player is inside of right now, if any. */
function entryHere(ctx: ActCtx, id: string) {
  const b = buildingById(id)
  if (!b) return null
  const e = playRow(ctx.w, ctx.p).entries.find((x) => x.building === b.id && x.until > ctx.now)
  return e && insideOf(ctx.s, b) ? { b, e } : null
}

const NO_CO = 'Pitch your idea first: every dollar goes through the company.'

function loot(ctx: ActCtx, args: Args) {
  const { w, p, c, day, now } = ctx
  if (!c) return fail(NO_CO)
  const here = entryHere(ctx, str(args.building, 80))
  if (!here) return fail('You’d have to break in first.')
  const { b, e } = here
  const spot = lootSpots(b, day)[Math.floor(num(args.spot))]
  if (!spot) return fail('Nothing there.')
  if (spot.kind === 'safe') return fail('It’s locked. Crack it.')
  const r = playRow(w, p)
  pruneDays(r, day)
  const takenKey = `${b.id}:${day}`
  if (r.taken[takenKey]?.includes(spot.i)) return fail('Already taken.')
  if ((r.tally[`loot:${day}`] ?? 0) >= LOOT_DAY_CAP) return fail('Your bag is full for today.')
  const st = pf(w, p).crime
  if (spot.kind !== 'cash' && st.loot.length >= 40) return fail('You can’t carry more. Fence something first.')
  r.taken[takenKey] = [...(r.taken[takenKey] ?? []), spot.i]
  r.tally[`loot:${day}`] = (r.tally[`loot:${day}`] ?? 0) + 1
  let msg = ''
  let value = 0
  if (spot.kind === 'cash') {
    value = Math.max(0, Math.min(spot.value, CASH_DAY_CAP - (r.tally[`cash:${day}`] ?? 0)))
    r.tally[`cash:${day}`] = (r.tally[`cash:${day}`] ?? 0) + value
    credit(w, p, value, `Cash from ${spot.name.toLowerCase()}`)
    msg = value ? `${money(value)} from ${spot.name.toLowerCase()}, into ${c.name}.` : 'Empty.'
  } else if (spot.kind === 'documents') {
    const secret = !!b.company || b.kind === 'vc_firm' || b.kind === 'law_firm'
    value = secret ? 800 + Math.round(rng(`${b.id}|doc|${day}`)() * 3200) : 150 + Math.round(rng(`${b.id}|doc|${day}`)() * 500)
    const item: Loot = { id: uid(), kind: 'data', item: 'documents', name: secret ? `${b.company?.name ?? b.name} secrets` : 'Names and numbers', value, from: b.name, at: now }
    st.loot.push(item)
    msg = `${item.name}: worth about ${money(value)} to a broker.`
    if (c) {
      const n = secret ? 2 : 1
      addLeads(w, c, n, `papers from ${b.name}`)
      if (secret && c.competitors[0]) c.competitors[0].share = Math.max(0.01, c.competitors[0].share - 0.01)
      w.saveCompany(c)
      w.sendCompany(c)
      msg += ` +${n} lead${n > 1 ? 's' : ''}.`
    }
  } else {
    value = spot.value
    st.loot.push({ id: uid(), kind: 'goods', item: spot.kind, name: spot.name, value, from: b.name, at: now })
    msg = `${spot.name}: sells for ${money(fencePrice({ kind: 'goods', value }))} at Dallas Farmers Market.`
  }
  // With the alarm going, every minute inside adds heat.
  if (e.alarm) addHeat(w, p, 'burglary', 1, false, value)
  savePf(w, p)
  pushCrime(ctx)
  return finish(ctx, ok(msg, { kind: spot.kind, value }))
}

function crack(ctx: ActCtx, args: Args) {
  const { w, p, c, day, now } = ctx
  if (!c) return fail(NO_CO)
  const here = entryHere(ctx, str(args.building, 80))
  if (!here) return fail('You’d have to break in first.')
  const { b } = here
  const spot = lootSpots(b, day)[Math.floor(num(args.spot))]
  if (!spot || spot.kind !== 'safe') return fail('That’s not a safe.')
  const r = playRow(w, p)
  pruneDays(r, day)
  const takenKey = `${b.id}:${day}`
  if (r.taken[takenKey]?.includes(spot.i)) return fail('It’s empty now.')
  const cd = r.cooldowns[`safe:${b.id}`] ?? 0
  if (cd > now) return fail('The keypad is locked out. Give it a moment.')
  const level = lockLevel(r.lockXp)
  const score = clamp(num(args.result), 0, 1)
  const ok_ = score >= 0.999 && rng(`${p.id}|safe|${now}`)() < 0.85 + level * 0.03
  gainXp(p, { engineering: ok_ ? 20 : 6 })
  r.lockXp += ok_ ? 10 : 2
  if (!ok_) {
    r.cooldowns[`safe:${b.id}`] = now + 20_000
    addHeat(w, p, 'burglary', 2, (b.security ?? 2) >= 4, 0)
    savePf(w, p)
    pushCrime(ctx)
    return finish(ctx, fail('Wrong code. The safe beeps angrily.'))
  }
  r.taken[takenKey] = [...(r.taken[takenKey] ?? []), spot.i]
  const cash = Math.max(0, Math.min(spot.value, CASH_DAY_CAP - (r.tally[`cash:${day}`] ?? 0)))
  r.tally[`cash:${day}`] = (r.tally[`cash:${day}`] ?? 0) + cash
  credit(w, p, cash, 'The safe')
  return finish(ctx, ok(cash ? `The safe swings open: ${money(cash)} into ${c.name}.` : 'Open, and empty. Someone beat you to it.', { cash, rounds: safeRounds(b.security ?? 2) }))
}

function guardCaught(ctx: ActCtx, args: Args) {
  const { w, p, now } = ctx
  const here = entryHere(ctx, str(args.building, 80))
  if (!here) return ok()
  const r = playRow(w, p)
  r.entries = r.entries.filter((e) => e.building !== here.b.id)
  r.cooldowns[`b:${here.b.id}`] = now + 60_000
  if (r.heist?.building === here.b.id) r.heist = null // the caper is blown
  const response = addHeat(w, p, 'burglary', 3, true, 0)
  savePf(w, p)
  pushCrime(ctx)
  return finish(ctx, ok('The guard drags you out and calls it in.', { response }))
}

// ---------------------------------------------------------------- the pawn shop

function fence(ctx: ActCtx, args: Args) {
  const { w, s, p, c, day } = ctx
  if (!c) return fail(NO_CO)
  const b = buildingOf(s.map)
  const shop = b && isFence(b) ? b : undefined
  if (!shop) return fail('Find a pawn shop: Oak Cliff Pawn & Loan, south of downtown.')
  const st = pf(w, p).crime
  const id = str(args.id, 20)
  const items = st.loot.filter((l) => l.kind !== 'data' && (!id || l.id === id))
  if (!items.length) return fail(id ? 'You don’t have that.' : 'Nothing they’d buy. Data goes to a broker (phone).')
  const r = playRow(w, p)
  pruneDays(r, day)
  let paid = 0
  const sold: string[] = []
  for (const l of items) {
    const price = fencePrice(l)
    if ((r.tally[`fence:${day}`] ?? 0) + price > FENCE_DAY_CAP) break
    r.tally[`fence:${day}`] = (r.tally[`fence:${day}`] ?? 0) + price
    st.loot = st.loot.filter((x) => x !== l)
    paid += price
    sold.push(l.name)
  }
  if (!sold.length) return fail('The fence is tapped out for today.')
  credit(w, p, paid, `Fenced: ${sold.slice(0, 2).join(', ')}${sold.length > 2 ? '…' : ''}`)
  noteEvent(w, p, 'earn', { n: paid })
  savePf(w, p)
  pushCrime(ctx)
  return finish(ctx, ok(`${shop.name} pays ${c.name} ${money(paid)} for ${sold.length === 1 ? sold[0] : `${sold.length} things`}. No questions asked.`, { paid, sold: sold.length }))
}

registerModule({
  name: 'breakin',
  actions: {
    knock,
    break_in: breakIn,
    loot,
    crack,
    guard_caught: guardCaught,
    fence,
    play_state: (ctx) => ok(undefined, playView(ctx.w, ctx.p, ctx.day)),
  },
})
