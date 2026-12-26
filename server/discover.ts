// The city's hidden finds (shared/play.ts FINDS): a vintage Apple I in a Mission thrift store, a
// lost VC's card outside Bix, the speakeasy door, the view from Twin Peaks... Each pays once per player
// (cash, experience, a snack's boost) when they stand on it; the page shows "discovered x/y". Also sends
// the street-play state when a character joins.

import { money } from '../src/engine/math'
import { addBoost, boostText, foodBoost } from '../src/shared/boosts'
import { FINDS, findSpot } from '../src/shared/play'
import { DO_EVENTS, noteEvent } from './founding'
import { type ActCtx, type Args, credit, fail, gainXp, ok, registerModule, str, today } from './kit'
import { playRow, pushPlay, pushPlayState, savePlay, tilesFrom } from './play-core'

DO_EVENTS.add('discover')

function discover(ctx: ActCtx, args: Args) {
  const { w, s, p } = ctx
  const f = FINDS.find((x) => x.id === str(args.id, 40))
  if (!f) return fail('Nothing here.')
  const r = playRow(w, p)
  if (r.found.includes(f.id)) return fail('You found that already.')
  const spot = findSpot(f)
  if (!spot || tilesFrom(s, spot.map, spot.x, spot.y) > (spot.map === 'sf' ? 3 : 2.5) || (spot.map !== 'sf' && s.map !== spot.map)) return fail('It’s not here.')
  r.found.push(f.id)
  const parts: string[] = []
  if (f.cash && ctx.c) {
    credit(w, p, f.cash, f.name)
    parts.push(`+${money(f.cash)}`)
    noteEvent(w, p, 'earn', { n: f.cash })
  }
  if (f.xp) {
    gainXp(p, f.xp)
    for (const [k, v] of Object.entries(f.xp)) parts.push(`+${v} ${k}`)
  }
  const snack = f.food ?? f.energy
  if (snack) parts.push(boostText(addBoost(p, foodBoost(snack / 2, !f.food, ctx.now), ctx.now), ctx.now))
  p.stats.found = r.found.length
  noteEvent(w, p, 'do', { event: 'discover' })
  savePlay(w, p)
  const reward = parts.join(' · ')
  pushPlay(w, p, { k: 'found', id: f.id, name: f.name, line: f.line, reward, found: r.found.length, total: FINDS.length })
  pushPlayState(w, p, ctx.day)
  return ctx.done(ok(undefined, { id: f.id, name: f.name, line: f.line, reward, found: r.found.length, total: FINDS.length }))
}

registerModule({
  name: 'discover',
  actions: { discover },
  joined: (w, p) => pushPlayState(w, p, today()),
})
