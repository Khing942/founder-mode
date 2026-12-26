// Story meetings: the six named characters and seven side stories happen at real Dallas places,
// unlock with chapters, and save the player's choice in player.story.flags (which the save system
// carries with the founder). The page shows the live scene and the map pins.
import { money } from '../src/engine/math'
import { randomLook } from '../src/engine/art/people'
import type { StoryEventDef, StoryLive } from '../src/shared/storylines'
import { STORY_EVENT_BY_ID } from '../src/shared/storylines'
import type { Player } from '../src/shared/model'
import { personFromKey } from '../src/worlds/sf/people'
import { currentStep } from '../src/worlds/sf/story'
import { type ActCtx, type Args, buildingOf, clamp, credit, fail, gainXp, num, ok, registerModule, str } from './kit'

const contactKey = (ev: StoryEventDef) => `story|${ev.id}`

function lookOf(ev: StoryEventDef) {
  return personFromKey(`ag|story|${ev.id}|founder`)?.look ?? randomLook(ev.id)
}

function liveView(ev: StoryEventDef): StoryLive {
  return {
    event: ev.id,
    title: ev.title,
    kind: ev.kind,
    chapter: ev.chapter,
    person: { name: ev.person.name, title: ev.person.title, look: lookOf(ev) },
    place: ev.place.label,
    lines: [{ who: 'them', text: ev.opener }],
    choices: ev.choices.map((c) => ({ id: c.id, label: c.label })),
    result: null,
    flag: ev.flag,
  }
}

function stepOf(ctx: ActCtx): number {
  return currentStep(ctx.p, ctx.c).index
}

function done(p: Player, ev: StoryEventDef): boolean {
  return typeof p.story.flags[ev.flag] === 'string'
}

function hereAt(ctx: ActCtx, ev: StoryEventDef): boolean {
  return buildingOf(ctx.s.map)?.id === ev.place.building
}

function checkOpen(ctx: ActCtx, ev: StoryEventDef | undefined): { ev: StoryEventDef } | { msg: string } {
  if (!ev) return { msg: 'That meeting is not in Dallas.' }
  if (ctx.p.intro.phase !== 'done') return { msg: 'Land in Dallas first.' }
  if (done(ctx.p, ev)) return { msg: 'You already made this choice.' }
  if (stepOf(ctx) < ev.minStep) return { msg: `This meeting opens in Chapter ${ev.chapter}.` }
  if (!hereAt(ctx, ev)) {
    const first = ev.person.name.split(' ')[0]
    return { msg: `Go to ${ev.place.label} to meet ${first}.` }
  }
  return { ev }
}

function open(ctx: ActCtx, args: Args) {
  const ev = STORY_EVENT_BY_ID[str(args.id, 40)]
  const c = checkOpen(ctx, ev)
  if ('msg' in c) return fail(c.msg)
  return ok(undefined, { live: liveView(c.ev) })
}

function choose(ctx: ActCtx, args: Args) {
  const ev = STORY_EVENT_BY_ID[str(args.id, 40)]
  const c = checkOpen(ctx, ev)
  if ('msg' in c) return fail(c.msg)
  const pick = c.ev.choices[Math.floor(num(args.i))]
  if (!pick) return fail('Pick one.')
  const fx = pick.fx ?? {}
  if (fx.cash && fx.cash < 0 && ctx.c && ctx.c.cash < -fx.cash) return fail(`That takes ${money(-fx.cash)}. ${ctx.c.name} has ${money(ctx.c.cash)}.`)

  const lines: string[] = [pick.result]
  if (fx.cash && ctx.c) {
    credit(ctx.w, ctx.p, fx.cash, `Story: ${c.ev.title}`)
    lines.push(`${fx.cash > 0 ? '+' : ''}${money(fx.cash)} company cash.`)
  }
  if (ctx.c) {
    if (fx.reputation) {
      ctx.c.reputation = clamp(ctx.c.reputation + fx.reputation, 0, 100)
      lines.push(`${fx.reputation > 0 ? '+' : ''}${fx.reputation} reputation.`)
    }
    if (fx.morale) {
      ctx.c.morale = clamp(ctx.c.morale + fx.morale, 0, 100)
      lines.push(`${fx.morale > 0 ? '+' : ''}${fx.morale} team morale.`)
    }
  }
  if (fx.xp) {
    gainXp(ctx.p, fx.xp)
    const parts = Object.entries(fx.xp).map(([k, v]) => `${v} ${k}`)
    if (parts.length) lines.push(`Skill XP: ${parts.join(', ')}.`)
  }
  // The decision is the source of truth: story flags travel with the founder and the save file.
  ctx.p.story.flags[c.ev.flag] = pick.id
  ctx.p.story.flags[`${c.ev.flag}_chapter`] = c.ev.chapter
  if (!ctx.p.contacts.some((x) => x.key === contactKey(c.ev))) {
    ctx.p.contacts.push({ key: contactKey(c.ev), name: c.ev.person.name, role: c.ev.person.title, where: c.ev.place.label, met: ctx.now })
  }
  const live: StoryLive = {
    ...liveView(c.ev),
    lines: [
      { who: 'them', text: c.ev.opener },
      { who: 'you', text: pick.label },
      { who: 'them', text: pick.result },
    ],
    choices: null,
    result: { choice: pick.id, lines: [...lines, `Saved to story flags: ${c.ev.flag} = ${pick.id}`] },
  }
  ctx.w.savePlayer(ctx.p)
  return ctx.done(ok(undefined, { live }))
}

function leave(ctx: ActCtx) {
  return ctx.done(ok())
}

registerModule({
  name: 'storylines',
  actions: {
    story_open: open,
    story_choose: choose,
    story_leave: leave,
  },
})
