// Heists: an after-hours caper at a real tech HQ or VC office, five quick steps in about five
// minutes. Case the place from the street (the guard's round, where the badge reader is), get a
// cloned badge (a terminal puzzle in the Hacker app, or a line to an employee at the bar down the
// street that the model judges), swipe in at the reader after hours (cameras still see you), grab
// the prize (a prototype for a fence, a pitch deck or a server drive for a rival), and get out.
// One a game day; the prize is capped; the guard catching you blows it.

import { money } from '../src/engine/math'
import { GAME_HOUR_MS } from '../src/shared/clock'
import { fencePrice, HEIST_MS, HEIST_PRIZE_CAP, type Heist, heistPrize, heistTarget, lockedNow } from '../src/shared/play'
import { type Building, buildCity } from '../src/worlds/sf/city'
import { streetExit } from '../src/worlds/sf/maps'
import { buildingById } from '../src/worlds/sf/regions'
import { addHeat, crimeView } from './crime'
import { asNum, asStr, ask, textScore } from './fta-ai'
import { aiOk, pf, push, savePf, uid } from './fta-core'
import { addLeads } from './fta-leads'
import { DO_EVENTS, noteEvent } from './founding'
import { type ActCtx, type Args, buildingOf, clamp, fail, gainXp, num, ok, registerModule, str, whereIs } from './kit'
import { insideOf, playRow, pruneDays, pushPlayState, savePlay, tilesFrom } from './play-core'

DO_EVENTS.add('heist')

const BARS = new Set(['bar', 'night_club'])

/** The targets nearest a point. */
function targetsNear(at: { x: number; y: number }, n: number): Building[] {
  const list = [...buildCity().byId.values()].filter((b) => heistTarget(b) && b.map === 'sf')
  return list.sort((a, b) => Math.hypot(a.door!.x - at.x, a.door!.y - at.y) - Math.hypot(b.door!.x - at.x, b.door!.y - at.y)).slice(0, n)
}

/** The player's caper, cleared once its window has passed. */
function current(ctx: ActCtx): Heist | null {
  const r = playRow(ctx.w, ctx.p)
  if (r.heist && ctx.now > r.heist.deadline) {
    r.heist = null
    savePlay(ctx.w, ctx.p)
  }
  return r.heist ?? null
}

function finish(ctx: ActCtx, res: ReturnType<typeof ok>) {
  savePlay(ctx.w, ctx.p)
  pushPlayState(ctx.w, ctx.p, ctx.day)
  return ctx.done(res)
}

function list(ctx: ActCtx) {
  const at = whereIs(ctx.s) ?? { x: 1300, y: 600 }
  const r = playRow(ctx.w, ctx.p)
  const targets = targetsNear(at, 4).map((b) => ({ id: b.id, name: b.name, kind: b.kind, district: b.district, prize: heistPrize(b, ctx.day), x: b.door!.x, y: b.door!.y, tiles: Math.round(Math.hypot(b.door!.x - at.x, b.door!.y - at.y)) }))
  return ok(undefined, { targets, heist: current(ctx), done: (r.tally[`heist:${ctx.day}`] ?? 0) > 0 })
}

function start(ctx: ActCtx, args: Args) {
  const { w, p, c, day, now } = ctx
  if (!c) return fail('Pitch your idea first: the take goes through the company.')
  if (current(ctx)) return fail('You’re already on a job.')
  const r = playRow(w, p)
  pruneDays(r, day)
  if (r.tally[`heist:${day}`]) return fail('One caper a day. Lie low until tomorrow.')
  const b = buildingById(str(args.building, 80))
  if (!b || !heistTarget(b)) return fail('Not worth a caper.')
  const out = streetExit(b)
  const reader = b.backDoor ?? out
  let bar: Heist['bar'] = null
  let best = Infinity
  for (const x of buildCity().buildings) {
    if (!BARS.has(x.kind) || !x.door || x.map !== 'sf') continue
    const d = Math.hypot(x.door.x - b.door!.x, x.door.y - b.door!.y)
    if (d < best && d < 260) {
      best = d
      const e = streetExit(x)
      bar = { building: x.id, name: x.name || 'a bar', x: e.x, y: e.y }
    }
  }
  r.heist = { building: b.id, name: b.name, prize: heistPrize(b, day), step: 'case', reader: { x: reader.x, y: reader.y }, bar, startedAt: now, deadline: now + HEIST_MS }
  return finish(ctx, ok(`The ${b.name} job. Case it first: stand across the street and watch.`, { heist: r.heist }))
}

function caseIt(ctx: ActCtx) {
  const h = current(ctx)
  if (!h || h.step !== 'case') return fail('Nothing to case.')
  const b = buildingById(h.building)
  if (!b?.door) return fail('It’s gone.')
  if (ctx.s.map !== 'sf' || tilesFrom(ctx.s, 'sf', b.door.x, b.door.y) > 14) return fail(`Get eyes on ${b.name} from the street.`)
  h.step = 'badge'
  gainXp(ctx.p, { engineering: 5 })
  const where = b.backDoor ? 'by the back door' : 'at the front door'
  return finish(ctx, ok(`One guard walks the floor on a loop. The badge reader is ${where}. Now get a badge: clone one in the Hacker app, or chat up someone from ${b.company?.name ?? b.name} at ${h.bar?.name ?? 'a bar nearby'}.`, { heist: h }))
}

const CON_SCHEMA = {
  type: 'object' as const,
  properties: {
    score: { type: 'integer', description: '0..100: how believable and charming the line is to a tired employee at a bar.' },
    reply: { type: 'string', description: 'What the employee says back, one short line.' },
  },
  required: ['score', 'reply'],
}

async function badge(ctx: ActCtx, args: Args) {
  const { w, s, p, now } = ctx
  const h = current(ctx)
  if (!h || h.step !== 'badge') return fail('No badge to get right now.')
  const r = playRow(w, p)
  const cd = r.cooldowns.heist_badge ?? 0
  if (cd > now) return fail('Give it a moment.')
  const method = str(args.method, 8)
  let got = false
  let line = ''
  if (method === 'hack') {
    got = clamp(num(args.puzzle), 0, 1) >= 0.8
    line = got ? 'The clone reads clean: a badge on your phone.' : 'The clone won’t take. Try again.'
  } else if (method === 'con') {
    const here = buildingOf(s.map)
    if (!here || !BARS.has(here.kind)) return fail(`Find someone from ${h.name} at a bar${h.bar ? `: ${h.bar.name}` : ''}.`)
    const said = str(args.line, 300)
    if (said.length < 12) return fail('Say something to them.')
    const judged = aiOk(s, p) ? await ask<{ score: number; reply: string }>(`An employee of ${h.name} is having a drink after work. The player tries to charm or con them into lending their badge "just for a minute". Judge the line.`, [], said, { name: 'con', description: 'How the line lands.', schema: CON_SCHEMA }, { maxTokens: 150 }) : null
    const score = judged ? asNum(judged.score, 0, 100, 40) : textScore(said)
    got = score >= 45
    line = asStr(judged?.reply, 200) || (got ? '“Sure, just bring it back.” They slide it over.' : '“Nice try.” They pocket it and leave.')
  } else return fail('Hack it or con it.')
  if (!got) {
    r.cooldowns.heist_badge = now + (method === 'con' ? 20_000 : 8000)
    return finish(ctx, fail(line))
  }
  h.step = 'in'
  return finish(ctx, ok(`${line} Wait for closing (5pm), then swipe in at the reader.`, { heist: h }))
}

function enter(ctx: ActCtx) {
  const { w, p, hour, now } = ctx
  const h = current(ctx)
  if (!h || h.step !== 'in') return fail('You don’t have a way in yet.')
  const b = buildingById(h.building)
  if (!b) return fail('It’s gone.')
  if (!lockedNow(b, hour)) return fail('They’re still open. Come back after 5pm.')
  if (tilesFrom(ctx.s, 'sf', h.reader.x, h.reader.y) > 3) return fail('Stand at the badge reader.')
  const r = playRow(w, p)
  r.entries = r.entries.filter((e) => e.building !== b.id).concat({ building: b.id, until: now + 3 * GAME_HOUR_MS, alarm: false, guard: true })
  h.step = 'grab'
  let note = ''
  if ((b.security ?? 0) >= 3) {
    addHeat(w, p, 'burglary', 1, false, 0)
    savePf(w, p)
    push(w, p, { k: 'crime', crime: crimeView(w, p) })
    note = ' A camera blinks: keep your head down.'
  }
  return finish(ctx, ok(`Beep. Green light.${note} The ${h.prize.kind === 'deck' ? 'deck' : h.prize.kind === 'drive' ? 'drive' : 'prototype'} is at the back.`, { heist: h, enter: `b:${b.id}:0` }))
}

function grab(ctx: ActCtx) {
  const { w, p, c, now } = ctx
  const h = current(ctx)
  if (!h || h.step !== 'grab') return fail('Nothing to grab.')
  const b = buildingById(h.building)
  const entry = playRow(w, p).entries.find((e) => e.building === h.building && e.until > now)
  if (!b || !entry || !insideOf(ctx.s, b)) return fail(`It’s inside ${h.name}.`)
  const st = pf(w, p).crime
  const value = Math.min(HEIST_PRIZE_CAP, Math.max(0, h.prize.value))
  // Taking the prize spends the day's caper, however it ends (out, quit or the clock).
  const r = playRow(w, p)
  pruneDays(r, ctx.day)
  if (r.tally[`heist:${ctx.day}`]) return fail('One caper a day. Lie low until tomorrow.')
  r.tally[`heist:${ctx.day}`] = 1
  st.loot.push({ id: uid(), kind: h.prize.kind === 'prototype' ? 'goods' : 'data', item: h.prize.kind, name: h.prize.name, value, from: h.name, at: now })
  let leads = ''
  if (c && h.prize.kind !== 'prototype') {
    const n = h.prize.kind === 'drive' ? 3 : 2
    addLeads(w, c, n, `the ${h.name} job`, h.prize.kind === 'deck' ? 'investor' : 'customer', h.prize.kind === 'deck' ? 'investor' : 'customer')
    if (c.competitors[0]) c.competitors[0].share = Math.max(0.01, c.competitors[0].share - 0.02)
    w.saveCompany(c)
    w.sendCompany(c)
    leads = ` +${n} ${h.prize.kind === 'deck' ? 'investor ' : ''}leads.`
  }
  h.step = 'out'
  savePf(w, p)
  push(w, p, { k: 'crime', crime: crimeView(w, p) })
  const sell = h.prize.kind === 'prototype' ? `the Dallas Farmers Market pays ${money(fencePrice({ kind: 'goods', value }))}` : `a rival pays ${money(value)} (Hacker app)`
  return finish(ctx, ok(`${h.prize.name}: ${sell}.${leads} Now get out.`, { heist: h, value }))
}

function out(ctx: ActCtx) {
  const { w, p, day } = ctx
  const h = current(ctx)
  if (!h || h.step !== 'out') return fail('Not yet.')
  if (ctx.s.map !== 'sf') return fail('Get out to the street.')
  const r = playRow(w, p)
  r.heist = null
  r.tally[`heist:${day}`] = 1
  gainXp(p, { engineering: 40, leadership: 20 })
  p.stats.heists = (p.stats.heists ?? 0) + 1
  noteEvent(w, p, 'do', { event: 'heist' })
  return finish(ctx, ok(`Clean getaway from ${h.name}. Sell the take, then lie low.`, { done: true }))
}

function quit(ctx: ActCtx) {
  const r = playRow(ctx.w, ctx.p)
  if (!r.heist) return ok()
  r.heist = null
  return finish(ctx, ok('You walk away from the job.'))
}

registerModule({
  name: 'heist',
  actions: { heists: list, heist_start: start, heist_case: caseIt, heist_badge: badge, heist_enter: enter, heist_grab: grab, heist_out: out, heist_quit: quit },
})
