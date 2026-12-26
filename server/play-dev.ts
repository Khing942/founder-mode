// Development only: start a Midnight Runners run in 20 seconds to test it without waiting for 6 PM, and
// jump a company past its first hour to a set piece (to see its room and scene). Refused in production
// (the Dockerfile sets NODE_ENV=production) and from anywhere but this machine.

import { chainFor } from '../src/worlds/sf/chains'
import { depthOf } from './depth'
import { isLocal } from './client-ip'
import { pushAll } from './fta-core'
import { type Args, fail, ok, registerModule } from './kit'
import { mrDevStart, mrLive } from './runs'


registerModule({
  name: 'play-dev',
  actions: {
    dev_mr_now: (ctx) => {
      if (process.env.NODE_ENV === 'production' || !isLocal(ctx.s.ws.data.ip, ctx.s.ws.data.peer ?? ctx.s.ws.data.ip)) return fail('Not here.')
      mrDevStart(Date.now() + 20_000)
      const mr = mrLive(Date.now())
      pushAll(ctx.w, { k: 'mr', mr })
      return ok('Midnight Runners sets off in 20 seconds.', { mr })
    },
    /** Past the first hour (v1 out, a paying customer), as an archetype, at a step of its chain. */
    dev_depth: (ctx, args: Args) => {
      if (process.env.NODE_ENV === 'production' || !isLocal(ctx.s.ws.data.ip, ctx.s.ws.data.peer ?? ctx.s.ws.data.ip)) return fail('Not here.')
      const c = ctx.c
      if (!c) return fail('Start a company first.')
      if (typeof args.archetype === 'string') c.archetype = args.archetype as typeof c.archetype
      c.product.version = Math.max(1, c.product.version)
      c.customers = Math.max(1, c.customers)
      const d = depthOf(c)
      d.chain = chainFor(c.archetype).id
      d.step = Math.max(0, Math.floor(Number(args.step ?? 0)))
      d.retry = {}
      return ok(`${d.chain}, scene ${d.step + 1}.`)
    },
  },
})
