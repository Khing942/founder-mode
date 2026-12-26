// Development only: FTA's rivals and press on demand, to test them in a browser without waiting for
// a game day. Refused in production (the Dockerfile sets NODE_ENV=production) and from anywhere but
// this machine, like play-dev.ts.

import { TILE } from '../src/engine/types'
import { worldTime } from '../src/shared/clock'
import { isLocal } from './client-ip'
import { fail, ok, registerModule, warp } from './kit'
import { devEdition } from './press'
import { devMove, rivalsDay, rivalsState, rivalsView } from './rivals'
import { moraleDay } from './agents'

const allowed = (data: { ip: string; peer?: string }) => process.env.NODE_ENV !== 'production' && isLocal(data.ip, data.peer ?? data.ip)

registerModule({
  name: 'fta-dev',
  actions: {
    /** Runs the rivals' next day now. */
    dev_fta_rivals_day: async (ctx) => {
      if (!allowed(ctx.s.ws.data)) return fail('Not here.')
      const lines = await rivalsDay(ctx.w, Math.max(rivalsState(ctx.w).day + 1, worldTime(Date.now()).day))
      // The day's morale too, for the caller's team.
      if (ctx.c?.employees.length) moraleDay(ctx.w, ctx.c)
      return ok(`${lines.length} rival moves.`, { lines })
    },
    /** A rival makes a move against your company now: poach, cut_prices, partner or sue. */
    dev_fta_rival_move: (ctx, args) => {
      if (!allowed(ctx.s.ws.data)) return fail('Not here.')
      if (!ctx.c) return fail('No company.')
      const move = String(args.move ?? 'poach') as 'poach' | 'cut_prices' | 'partner' | 'sue'
      if (!['poach', 'cut_prices', 'partner', 'sue'].includes(move)) return fail('Which move?')
      return ok(devMove(ctx.w, move, ctx.c.id))
    },
    /** TechCrunch writes an edition now from the latest news. */
    dev_fta_press: async (ctx) => {
      if (!allowed(ctx.s.ws.data)) return fail('Not here.')
      return ok(`${await devEdition(ctx.w)} stories.`)
    },
    /** Puts you next to a rival founder who's out in the city (or on the street tile you name, to stand in front of them). */
    dev_fta_rival_near: (ctx, args) => {
      if (!allowed(ctx.s.ws.data)) return fail('Not here.')
      const r = rivalsView(ctx.w).find((x) => x.at && x.at.map.endsWith(':0'))
      if (!r?.at) return fail('Every founder is home. Try again in a game hour.')
      const tx = typeof args.x === 'number' ? args.x : r.at.x
      const ty = typeof args.y === 'number' ? args.y : r.at.y + 1
      warp(ctx.w, ctx.p, { map: 'sf', x: tx * TILE + 16, y: ty * TILE + 20 }, `Next to ${r.founder} at ${r.at.name}.`)
      return ok(`${r.founder} (${r.company}) is at ${r.at.name}.`, { rival: r })
    },
  },
})
