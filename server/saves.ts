// Save actions: export the complete character for the browser to keep, and import a backup into
// the character being played. The browser save layer (src/client/save.ts) calls these; no account
// or login is involved.

import { type ActCtx, fail, ok, registerModule } from './kit'
import { collectSave, restoreSave } from './save-state'

registerModule({
  name: 'saves',
  objectivePriority: 0,
  guard: (_ctx: ActCtx, action: string) => (action === 'save_export' || action === 'save_import' ? 'allow' : undefined),
  actions: {
    save_export: (ctx) => ok(undefined, { save: collectSave(ctx.w, ctx.p) }),
    save_import: (ctx, args) => {
      const r = restoreSave(ctx.w, ctx.s.account ?? '', args.save, ctx.p)
      if (!r.ok) return fail(r.msg)
      const p = r.player
      const c = r.company
      ctx.w.savePlayer(p)
      if (c) ctx.w.saveCompany(c)
      ctx.w.flush()
      ctx.w.sendMe(p)
      if (c) ctx.w.sendCompany(c)
      // The page's own map state follows the restored position.
      ctx.s.map = p.pos.map
      ctx.s.x = p.pos.x
      ctx.s.y = p.pos.y
      ctx.s.known.clear()
      ctx.s.seen.clear()
      ctx.w.send(ctx.s, { t: 'warp', map: p.pos.map, x: p.pos.x, y: p.pos.y, why: 'Your saved game was loaded.' })
      return ok('Saved game loaded.', { save: collectSave(ctx.w, p) })
    },
  },
})
