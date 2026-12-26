// FTA's entry points into the world: one action dispatcher (every name below is an `act`), a
// per-second tick, the join snapshot, and the NPC lookup for social keys so the ordinary `talk`
// action works with anyone met on LinkedIn, X, a run or an errand. Helpers other modules may
// call (background checks, free rides, after-hours access) are re-exported at the bottom.

import { GAME_HOUR_MS, worldTime } from '../src/shared/clock'
import type { FtaSnapshot, LiCard } from '../src/shared/fta'
import type { Player } from '../src/shared/model'
import type { NpcProfile } from '../src/worlds/sf/npcs'
import { personFromKey } from '../src/worlds/sf/people'
import { agentStop, agentsDue, agentsTick, agentsView, hire, moraleDay, oneOnOneStart, slack, slackList, slackThread } from './agents'
import { arrest, courtDefend, courtStart, courtWait, crimeJoin, crimeTick, crimeView, evade, HACK_TARGETS, hack, jailWait, lootPlace, lootSell, postBail, reportCrime, backgroundCheck } from './crime'
import { type Args, cf, type CompanyFta, fail, ok, pf, type Result, store, str, yieldTick } from './fta-core'
import { contactProfile, contactsOf, knownCards, meetContact, meetingProfile, noteContact, syncContacts } from './contacts'
import { leadsHour } from './fta-leads'
import './fta-dev'
import { stories, pressTick } from './press'
import { answerPartnerOffer, matchOffer, proposePartnership, rivalsDay, rivalsFor, rivalsTick, rivalsView, warmDay } from './rivals'
import { answerPlayerOffer, hiddenAuthors, isPlayerKey, MP_ACTIONS, mpDay, playerCards, playerDm, playerProfile, playerRivals } from './mp'
import { ycAnswer, ycApply, ycView } from './fundraise'
import { channelsView, runCampaign } from './marketing'
import { ccCancel, ccPrompt, ccSkip, productTick, productView } from './product'
import { mrCheckin, mrJoin, mrLeave, mrLive, mrPersonLive, runFinish, runJoin, runQuit, runsTick, stravaView } from './runs'
import { dm, dmThread, liProfile, liSearch, npcAuthor, npcByHandle, seedTimeline, xFeed, xLike, xMe, xPost, xReply, xThread, xTick } from './social'
import { drafts } from './drafts'
import { timed } from './perf'
import { resetRouteBudget } from './fta-places'
import type { Session, World } from './world'

type Handler = (w: World, s: Session, p: Player, args: Args) => Result | Promise<Result>

const needCompany = (w: World, p: Player) => w.company(p)

const ACTIONS: Record<string, Handler> = {
  fta_state: (w, _s, p) => ok(undefined, snapshot(w, p)),
  // Ready-made words for any box that asks for them (server/drafts.ts)
  drafts: (w, s, p, a) => drafts(w, s, p, a),
  // Slack and employees
  slack: (w, s, p, a) => slack(w, s, p, a),
  delegate: (w, s, p, a) => slack(w, s, p, a, true),
  slack_list: (w, _s, p) => {
    const c = needCompany(w, p)
    return c ? ok(undefined, { employees: slackList(w, c) }) : fail('No company, no Slack.')
  },
  slack_history: (w, _s, p, a) => {
    const c = needCompany(w, p)
    return c ? ok(undefined, { thread: slackThread(w, c, str(a.employee, 120)) }) : fail('No company.')
  },
  agent_stop: (w, _s, p, a) => agentStop(w, p, str(a.employee, 120)),
  hire: (w, _s, p, a) => hire(w, p, str(a.key, 120)),
  candidates: (w, _s, p) => {
    const c = needCompany(w, p)
    return c ? ok(undefined, { candidates: cf(w, c).candidates, leads: cf(w, c).leads }) : fail('No company.')
  },
  // LinkedIn
  // Players, contacts and rival founders only match a query or a chip: an empty search skips building them.
  li_search: (w, _s, p, a) => ok(undefined, { people: liSearch(a, str(a.q, 80) || str(a.role, 40) ? [...playerCards(w, p, str(a.q, 80), str(a.role, 40)), ...knownCards(w, p), ...rivalCards(w)] : []) }),
  // Rival startups (and other players' companies), employees' 1:1s and poaching, the press
  rival_list: (w, _s, p) => ok(undefined, { rivals: [...rivalsFor(w, p), ...playerRivals(w, p)] }),
  rival_partner: (w, s, p, a) => proposePartnership(w, s, p, a),
  match_offer: (w, _s, p, a) => matchOffer(w, p, str(a.employee, 120)),
  one_on_one: (w, s, p, a) => oneOnOneStart(w, s, p, str(a.employee, 120)),
  stories: (w) => ok(undefined, { stories: stories(w) }),
  li_profile: (w, _s, p, a) => {
    const key = str(a.key, 120)
    if (isPlayerKey(key)) {
      const pr = playerProfile(w, p, key)
      return pr ? ok(undefined, pr) : fail('No such person.')
    }
    const n = personFromKey(key)
    return n ? ok(undefined, liProfile(n)) : fail('No such person.')
  },
  li_dm: (w, s, p, a) => (isPlayerKey(str(a.key, 120)) ? playerDm(w, p, str(a.key, 120), str(a.text, 600)) : dm(w, s, p, str(a.key, 120), str(a.text, 600), 'linkedin', contactProfile(w, p, str(a.key, 120)))),
  // Other players: deals, blocking and reports (server/mp.ts)
  ...MP_ACTIONS,
  // Contacts: everyone you've met, been introduced to or messaged.
  contacts: (w, s, p) => {
    syncContacts(w, p, s)
    return ok(undefined, { contacts: contactsOf(w, p) })
  },
  contact_note: (w, _s, p, a) => noteContact(w, p, str(a.key, 120), str(a.note, 400)),
  contact_meet: (w, _s, p, a) => meetContact(w, p, str(a.key, 120)),
  dm_thread: (w, _s, p, a) => ok(undefined, { thread: dmThread(w, p, str(a.key, 120)) }),
  inbox: (w, _s, p) => ok(undefined, { inbox: [...pf(w, p).inbox].reverse(), meetings: pf(w, p).meetings.filter((m) => m.until > Date.now()) }),
  // X
  x_feed: (w, _s, p, a) => {
    const hidden = hiddenAuthors(w, p)
    return ok(undefined, { posts: hidden.size ? xFeed(w, a).filter((x) => !hidden.has(x.author.id)) : xFeed(w, a) })
  },
  x_post: (w, s, p, a) => xPost(w, s, p, str(a.text, 280), str(a.as, 10) === 'company' ? 'company' : 'me'),
  x_reply: (w, _s, p, a) => xReply(w, p, str(a.post, 20), str(a.text, 280)),
  x_like: (w, _s, p, a) => xLike(w, p, str(a.post, 20), false),
  x_repost: (w, _s, p, a) => xLike(w, p, str(a.post, 20), true),
  x_thread: (w, _s, _p, a) => xThread(w, str(a.post, 20)),
  x_profile: (w, _s, p, a) => {
    const handle = str(a.handle, 40)
    const key = npcByHandle(w, handle)
    const posts = xFeed(w, { handle })
    const author = key ? npcAuthor(key) : (posts[0]?.author ?? null)
    if (!author && handle.toLowerCase() !== xMe(w, p).handle.toLowerCase()) return fail('No such account.')
    // Another player (or their company's account): DMs go to them.
    const founder = author?.kind === 'player' ? author.id : author?.kind === 'company' ? w.companies.get(author.id)?.founders.find((f) => w.players.has(f)) : undefined
    const dmKey = key ?? (founder && founder !== p.id ? `pl|${founder}` : null)
    return ok(undefined, { author: author ?? { id: p.id, kind: 'player', name: p.name, handle, verified: false, followers: xMe(w, p).followers }, posts, dmKey })
  },
  x_dm: (w, s, p, a) => {
    const key = str(a.key, 120) || npcByHandle(w, str(a.handle, 40))
    if (key && isPlayerKey(key)) return playerDm(w, p, key, str(a.text, 600), 'x')
    return key ? dm(w, s, p, key, str(a.text, 600), 'x') : fail('Their DMs are closed.')
  },
  // Y Combinator
  yc_status: (w, _s, p) => {
    const c = needCompany(w, p)
    return ok(undefined, c ? ycView(w, c) : null)
  },
  yc_apply: (w, s, p, a) => ycApply(w, s, p, a),
  yc_answer: (w, s, p, a) => ycAnswer(w, s, p, str(a.text, 800)),
  // Marketing
  mkt_channels: () => ok(undefined, { channels: channelsView() }),
  mkt_run: (w, s, p, a) => runCampaign(w, s, p, a),
  mkt_history: (w, _s, p) => {
    const c = needCompany(w, p)
    return ok(undefined, { campaigns: c ? [...cf(w, c).campaigns].reverse() : [] })
  },
  // Strava and Midnight Runners
  strava: (w, _s, p) => ok(undefined, stravaView(w, p)),
  run_join: (w, _s, p, a) => runJoin(w, p, a),
  run_finish: (w, _s, p) => runFinish(w, p),
  run_quit: (w, _s, p) => runQuit(w, p),
  mr_status: () => ok(undefined, { mr: mrLive(Date.now()) }),
  mr_join: (w, _s, p) => mrJoin(w, p),
  mr_checkin: (w, _s, p) => mrCheckin(w, p),
  mr_leave: (w, _s, p) => mrLeave(w, p),
  // Claude Code
  cc_status: (w, _s, p) => {
    const c = needCompany(w, p)
    return c ? ok(undefined, productView(w, c)) : fail('Start a company first.')
  },
  cc_prompt: (w, s, p, a) => ccPrompt(w, s, p, str(a.text, 600)),
  cc_skip: (w, _s, p, a) => ccSkip(w, p, a.quote === true),
  cc_cancel: (w, _s, p, a) => ccCancel(w, p, str(a.id, 20)),
  // Crime
  crime: (w, s, p, a) => reportCrime(w, s, p, a),
  evade: (w, _s, p) => evade(w, p),
  arrested: (w, _s, p) => arrest(w, p),
  surrender: (w, _s, p) => arrest(w, p, true),
  post_bail: (w, _s, p) => postBail(w, p),
  jail_wait: (w, _s, p) => jailWait(w, p),
  court_wait: (w, _s, p) => courtWait(w, p),
  court_start: (w, s, p) => courtStart(w, s, p),
  court_defend: (w, s, p, a) => courtDefend(w, s, p, str(a.text, 900)),
  record: (w, _s, p, a) => {
    const name = str(a.name, 40).toLowerCase()
    const who = name ? [...w.players.values()].find((x) => x.name.toLowerCase() === name) : p
    if (!who) return fail('No one by that name.')
    return ok(undefined, who.id === p.id ? { ...backgroundCheck(w, p.id), crime: crimeView(w, p) } : { name: who.name, ...backgroundCheck(w, who.id) })
  },
  hack_targets: () => ok(undefined, { targets: HACK_TARGETS }),
  hack: (w, s, p, a) => hack(w, s, p, a),
  loot_sell: (w, _s, p, a) => lootSell(w, p, str(a.id, 20)),
  loot_place: (w, _s, p, a) => lootPlace(w, p, a),
}

/** What a jailed player can still do. */
const IN_JAIL = new Set(['fta_state', 'post_bail', 'jail_wait', 'court_wait', 'court_start', 'court_defend', 'record', 'strava', 'mr_status', 'cc_status', 'yc_status', 'slack_list', 'slack_history'])

/** Handles an FTA action, or returns null for any other action name. */
export async function ftaAct(w: World, s: Session, p: Player, a: string, args: Args): Promise<Result | null> {
  // A rival's partnership offer in the inbox is answered here; every other offer goes to the core.
  if (a === 'offer') {
    const r = answerPartnerOffer(w, p, args) ?? answerPlayerOffer(w, p, args)
    if (r) store(w).flush()
    return r
  }
  const h = ACTIONS[a]
  if (!h) return null
  if ((pf(w, p).crime.jail || p.jail) && !IN_JAIL.has(a)) return fail('You’re in jail. Post bail, wait it out, or win your hearing.')
  try {
    return await h(w, s, p, args)
  } finally {
    store(w).flush()
    w.savePlayer(p)
  }
}

export function snapshot(w: World, p: Player): FtaSnapshot {
  const c = w.company(p)
  const now = Date.now()
  return {
    crime: crimeView(w, p),
    agents: c ? agentsView(w, c) : [],
    product: c ? productView(w, c) : null,
    x: xMe(w, p),
    yc: c ? ycView(w, c) : null,
    strava: stravaView(w, p),
    mr: mrLive(now),
    leads: c ? cf(w, c).leads : [],
    candidates: c ? cf(w, c).candidates : [],
    meetings: pf(w, p).meetings.filter((m) => m.until > now),
    rivals: rivalsView(w),
    stories: stories(w).slice(0, 10),
  }
}

/** Sends the joining player everything FTA knows about them. */
export function ftaJoin(w: World, s: Session, p: Player): void {
  seedTimeline(w)
  crimeJoin(w, p)
  w.send(s, { t: 'fta', m: { k: 'state', s: snapshot(w, p) } })
}

/** People from LinkedIn, X, run clubs, errands and (while it runs) Midnight Runners, by key. */
export function ftaNpc(key: string, w?: World, p?: Player): NpcProfile | null {
  if (key.startsWith('mr|') && !mrPersonLive(key, Date.now())) return null
  return personFromKey(key) ?? (w && p ? meetingProfile(w, p, key) : null)
}

const clock = new WeakMap<World, { flush: number; hour: number; day?: number }>()
const seenLists = new Map<string, string>()

/** Every second from the world's tick. */
export function ftaTick(w: World, now = Date.now()): void {
  // Never let FTA stop the world's own clock.
  try {
    tick(w, now)
  } catch (e) {
    console.error('[fta tick]', e)
  }
}

function tick(w: World, now: number): void {
  let k = clock.get(w)
  if (!k) clock.set(w, (k = { flush: now, hour: Math.floor(now / GAME_HOUR_MS) }))
  resetRouteBudget()
  // A new game day: the rivals make their moves; morale settles for teams with a founder online.
  const day = worldTime(now).day
  if (k.day !== day) {
    const first = k.day === undefined
    k.day = day
    // The day's work runs in small steps off the tick: the rivals' day, players' competition, then each team's morale.
    timed('fta.rivals.day', () => rivalsDay(w, day).catch((e) => console.error('[fta rivals]', e)))
    timed('fta.mp', () => mpDay(w, day).catch((e) => console.error('[fta mp]', e)))
    if (!first) void moraleDays(w).catch((e) => console.error('[fta morale]', e))
    // Tomorrow's calendar, worked out now in its own step.
    void yieldTick().then(() => timed('fta.warm', () => warmDay(day + 1)))
  }
  timed('fta.rivals', () => rivalsTick(w, now))
  timed('fta.press', () => pressTick(w, now).catch((e) => console.error('[fta press]', e)))
  timed('fta.runs', () => runsTick(w, now))
  timed('fta.x', () => xTick(w, now))
  // A few contact books a tick: a crowd reconnecting after a deploy is read over a few seconds.
  let books = 0
  for (const [id, s] of w.online) {
    const p = w.players.get(id)
    if (!p) continue
    timed('fta.crime', () => crimeTick(w, p, now))
    // New people met or introduced: into the contacts while they can still be rebuilt.
    const mark = `${p.contacts.length}|${p.contacts[p.contacts.length - 1]?.key ?? ''}|${p.scouting.length}|${p.scouting[p.scouting.length - 1]?.key ?? ''}`
    if (seenLists.get(p.id) !== mark && books++ < 8) {
      seenLists.set(p.id, mark)
      timed('fta.contacts', () => syncContacts(w, p, s))
    }
  }
  const hour = Math.floor(now / GAME_HOUR_MS)
  const newHour = hour !== k.hour
  k.hour = hour
  const running = new Set<string>()
  for (const id of w.online.keys()) {
    const cid = w.players.get(id)?.companyId
    if (cid) running.add(cid)
  }
  timed('fta.companies', () => {
    for (const c of w.companies.values()) {
      if (c.stage === 'dead') continue
      // Only companies with a founder online or an employee mid-errand have anything to do.
      const live = running.has(c.id)
      if (!live && !c.employees.length) continue
      const st = store(w).get<CompanyFta>(`c:${c.id}`)
      if (!st) continue
      if (c.employees.length && agentsDue(st, now)) timed('fta.agents', () => agentsTick(w, c, now).catch((e) => console.error('[fta agents]', e)))
      if (live) {
        timed('fta.product', () => productTick(w, c, now))
        if (newHour) timed('fta.leads', () => leadsHour(w, c))
      }
    }
  })
}

/** Each team with a founder online settles its morale for the day, one company per step. */
async function moraleDays(w: World): Promise<void> {
  const teams = [...w.companies.values()].filter((c) => c.stage !== 'dead' && c.employees.length && c.founders.some((f) => w.online.has(f)))
  for (const c of teams) {
    await yieldTick()
    if (c.stage !== 'dead') timed('fta.morale', () => moraleDay(w, c))
  }
}

/** Rival founders as LinkedIn cards: searchable by name or company. */
function rivalCards(w: World): LiCard[] {
  return rivalsView(w).map((r) => ({ key: r.key, name: r.founder, headline: `Founder & CEO of ${r.company}`, employer: r.company, industry: r.oneLiner, hood: r.at?.name ?? 'Dallas', openToWork: false, investor: false, look: r.look, connections: 500, ask: null, known: false }))
}

/** For the rest of the server: what FTA knows that other rules care about. */
export { backgroundCheck, recordLine, freeRides, hasAccess, watchLevel } from './crime'
