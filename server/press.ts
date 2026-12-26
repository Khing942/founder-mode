// The living press: twice a game day TechCrunch writes up what players and rivals actually did
// (raises, launches, arrests, verdicts, lawsuits, shutdowns, poaching), short and funny, from the
// day's real news items only; on Demo Day it covers the companies that pitched. Good coverage lifts
// a company's hype and can bring an investor to the door; bad coverage costs hype. The stories go
// on X (@TechCrunch) and in the news app.

import { rng } from '../src/engine/math'
import { worldTime } from '../src/shared/clock'
import type { Story } from '../src/shared/fta'
import type { Company, NewsItem } from '../src/shared/model'
import { buildCity } from '../src/worlds/sf/city'
import { eventsOn } from '../src/worlds/sf/events'
import { ask, asStr } from './fta-ai'
import { clamp, type CompanyFta, pushAll, store, uid, yieldTick } from './fta-core'
import { timed } from './perf'
import { addLeads } from './fta-leads'
import { isRival } from './rivals'
import { brandPost } from './social'
import type { World } from './world'

const KEY = 'press'
const MAX_STORIES = 40
/** Editions: the morning one from 9, the evening one from 17 (game hours). */
const EDITIONS = [9, 17]
const NEWSY: NewsItem['kind'][] = ['raise', 'launch', 'ipo', 'dead', 'lawsuit', 'jail', 'rival', 'hire']

interface PressState {
  stories: Story[]
  /** The newest news item already written up (ms). */
  covered: number
  /** Editions published, as `${day}|${hour}`; the last Demo Day covered. */
  done: string[]
  demo: number
}

function state(w: World): PressState {
  let st = store(w).get<PressState>(KEY)
  if (!st) store(w).put(KEY, (st = { stories: [], covered: Date.now() - 60_000, done: [], demo: -1 }))
  return st
}

export const stories = (w: World): Story[] => [...state(w).stories].reverse()

const companyNamed = (w: World, name: string): Company | undefined => {
  const n = name.toLowerCase().trim()
  return n ? [...w.companies.values()].find((c) => c.name.toLowerCase() === n && c.stage !== 'dead') : undefined
}

/** Publishes a story: X, the news app, everyone's screen, and its effect on the company. */
/** Another module's story (Founder of the Month): published like any edition's. */
export function pressStory(w: World, headline: string, blurb: string, about: string | null, tone: Story['tone'] = 'good'): Story {
  const s: Story = { id: uid(), headline, blurb, about, tone, at: Date.now() }
  publish(w, s)
  return s
}

function publish(w: World, s: Story): void {
  const st = state(w)
  st.stories.push(s)
  if (st.stories.length > MAX_STORIES) st.stories.splice(0, st.stories.length - MAX_STORIES)
  store(w).mark(KEY)
  const text = `${s.headline}${/[.!?:]$/.test(s.headline) ? '' : '.'} ${s.blurb}`
  brandPost(w, 'techcrunch', text.slice(0, 280), s.tone === 'good' ? 78 : 66)
  // The news app is TechCrunch: the story is its own item (kind 'world', so never news to write up again).
  w.addNews(text, 'world')
  pushAll(w, { k: 'story', story: s })
  const c = s.about ? companyNamed(w, s.about) : undefined
  if (!c) return
  c.hype = clamp(c.hype + (s.tone === 'good' ? 5 : s.tone === 'bad' ? -5 : 1), 0, 100)
  // Coverage brings inbound: sometimes an investor who read it gets in touch.
  if (s.tone === 'good' && !isRival(c) && rng(`${s.id}|inbound`).chance(0.35)) {
    const [lead] = addLeads(w, c, 1, 'TechCrunch', 'investor')
    for (const f of c.founders) {
      const fp = w.players.get(f)
      if (fp && lead) w.toast(fp, `TechCrunch wrote about ${c.name}. ${lead.name} (${lead.title}) reached out.`, 'good')
    }
  }
  w.saveCompany(c)
  w.sendCompany(c)
}

/** The rules' story about one news item, when the model is away. */
function ruleStory(w: World, n: NewsItem): Story {
  const r = rng(`${n.at}|story`)
  const about = [...w.companies.values()].filter((c) => n.text.includes(c.name)).sort((a, b) => b.name.length - a.name.length)[0]?.name ?? null
  const tone: Story['tone'] = n.kind === 'raise' || n.kind === 'launch' || n.kind === 'ipo' || n.kind === 'hire' ? 'good' : n.kind === 'dead' || n.kind === 'jail' || n.kind === 'lawsuit' ? 'bad' : 'neutral'
  const blurbs: Record<Story['tone'], string[]> = {
    good: ['Investors are calling it the deal of the week; their competitors are calling it lucky.', 'The fog parted, briefly, for a press release.', 'Expect the LinkedIn posts to start in three, two, one.'],
    bad: ['Nobody at the company returned our calls. One of them blocked us on X.', 'Sources say the vibes at the office are “fine.”', 'The founder’s Strava, notably, still shows a 6 a.m. run.'],
    neutral: ['Dallas, as ever, has opinions.', 'We’ll be watching, mostly from Bennett’s Coffee.', 'The group chats are already busy.'],
  }
  // A kicker, so the story never reads as a copy of the plain news line beside it.
  const kicker: Record<NewsItem['kind'], string> = { raise: 'Scoop', launch: 'Now live', ipo: 'IPO', dead: 'RIP', lawsuit: 'In court', jail: 'Busted', rival: 'Startup wars', hire: 'Talent watch' } as Record<NewsItem['kind'], string>
  return { id: uid(), headline: `${kicker[n.kind] ?? 'Scoop'}: ${n.text.charAt(0).toUpperCase() + n.text.slice(1)}`, blurb: r.pick(blurbs[tone]), about, tone, at: Date.now() }
}

interface ModelStory {
  headline: string
  blurb: string
  about: string
  tone: string
}

async function edition(w: World, fresh: NewsItem[]): Promise<Story[]> {
  const out = w.online.size
    ? await ask<{ stories: ModelStory[] }>(
        `You write TechCrunch's Dallas startup coverage in FTA. From today's REAL news items below, write 1 to 3 stories about the most newsworthy ones (raises, launches, arrests, verdicts, lawsuits, shutdowns, poaching). Short and funny, with a straight face. Use only the facts in the items: never invent numbers, investors, quotes from real people or events. 'about' is the company the story is about (exactly as named), or empty.\nToday's items:\n${fresh.map((n) => `- (${n.kind}) ${n.text}`).join('\n')}`,
        [],
        '(Write today’s stories.)',
        { name: 'stories', description: 'The stories.', schema: { type: 'object', properties: { stories: { type: 'array', items: { type: 'object', properties: { headline: { type: 'string', description: 'Under 90 characters.' }, blurb: { type: 'string', description: 'One or two sentences, under 220 characters.' }, about: { type: 'string' }, tone: { type: 'string', enum: ['good', 'bad', 'neutral'] } }, required: ['headline', 'blurb', 'about', 'tone'] } } }, required: ['stories'] } },
        { maxTokens: 700, temperature: 0.9 },
      )
    : null
  const made = (out && Array.isArray(out.stories) ? out.stories : [])
    .map((s) => ({ id: uid(), headline: asStr(s?.headline, 110), blurb: asStr(s?.blurb, 240), about: asStr(s?.about, 60) || null, tone: (['good', 'bad', 'neutral'].includes(s?.tone) ? s.tone : 'neutral') as Story['tone'], at: Date.now() }))
    .filter((s) => s.headline)
    // A story is about a company in today's items, and each company gets one story an edition.
    .map((s) => (s.about && fresh.some((n) => n.text.toLowerCase().includes(s.about!.toLowerCase())) ? s : { ...s, about: null }))
    .filter((s, i, all) => !s.about || all.findIndex((x) => x.about?.toLowerCase() === s.about!.toLowerCase()) === i)
    .slice(0, 3)
  if (made.length) return made
  // The rules: the two biggest items, money and trouble first.
  const rank = (n: NewsItem) => ({ ipo: 9, raise: 8, jail: 7, dead: 6, lawsuit: 5, launch: 4, rival: 3, hire: 2 } as Record<string, number>)[n.kind] ?? 1
  return [...fresh].sort((a, b) => rank(b) - rank(a)).slice(0, 2).map((n) => ruleStory(w, n))
}

/** Demo Day: the companies in Y Combinator pitch, the press covers it, investors notice. */
async function demoDay(w: World): Promise<Story | null> {
  // A city of a thousand companies is read a hundred at a time.
  const all = [...w.companies.values()]
  const presenters: Company[] = []
  for (let i = 0; i < all.length; i += 100) {
    await yieldTick()
    timed('fta.press.demo', () => {
      // A peek at the FTA row (cf would create one for every company that never had one).
      for (const c of all.slice(i, i + 100)) if (c.stage !== 'dead' && (c.rounds.some((r) => r.investors.includes('Y Combinator')) || store(w).get<CompanyFta>(`c:${c.id}`)?.yc?.status === 'accepted')) presenters.push(c)
    })
  }
  if (!presenters.length) return null
  const names = presenters.map((c) => c.name)
  const list = names.length > 2 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join(' and ')
  for (const c of presenters) {
    c.hype = clamp(c.hype + 8, 0, 100)
    if (!isRival(c)) {
      const [lead] = addLeads(w, c, 1, 'Demo Day', 'investor')
      for (const f of c.founders) {
        const fp = w.players.get(f)
        if (fp && lead) w.toast(fp, `Demo Day: ${lead.name} (${lead.title}) wants a follow-up with ${c.name}.`, 'good')
      }
    }
    w.saveCompany(c)
  }
  return { id: uid(), headline: `YC Demo Day: ${list} pitch a packed room`, blurb: `${names.length} startups, two minutes each, one very loud investor in the back row.`, about: names.length === 1 ? names[0]! : null, tone: 'good', at: Date.now() }
}

/** Development (fta-dev.ts): an edition now, from the latest news, whatever the hour. */
export async function devEdition(w: World): Promise<number> {
  const st = state(w)
  const fresh = w.news.filter((n) => n.at > st.covered && NEWSY.includes(n.kind)).slice(-5)
  if (!fresh.length) return 0
  st.covered = Math.max(...fresh.map((n) => n.at))
  store(w).mark(KEY)
  const made = await edition(w, fresh)
  for (const s of made) publish(w, s)
  return made.length
}

const busy = new WeakSet<World>()

/**
 * Every second: decides whether an edition is due (its hour came and there's news) or Demo Day is
 * on, and starts it. The writing and publishing run in small steps off the tick.
 */
export async function pressTick(w: World, now: number): Promise<void> {
  if (busy.has(w)) return
  const st = state(w)
  const t = worldTime(now)
  const city = buildCity()
  const demo = eventsOn(city, t.day).find((e) => /demo day/i.test(e.name))
  if (demo && t.hour >= demo.start && st.demo !== t.day) {
    st.demo = t.day
    store(w).mark(KEY)
    busy.add(w)
    try {
      const s = await demoDay(w)
      await yieldTick()
      if (s) timed('fta.press.publish', () => publish(w, s))
    } finally {
      busy.delete(w)
    }
    return
  }
  const hour = [...EDITIONS].reverse().find((h) => t.hour >= h)
  if (hour === undefined) return
  const key = `${t.day}|${hour}`
  if (st.done.includes(key)) return
  const all = w.news.filter((n) => n.at > st.covered && NEWSY.includes(n.kind))
  // Hires only make the paper on a slow day.
  const big = all.filter((n) => n.kind !== 'hire')
  const fresh = (big.length ? big : all).slice(-10)
  if (!fresh.length) return
  st.done = [...st.done, key].slice(-10)
  st.covered = Math.max(...all.map((n) => n.at))
  store(w).mark(KEY)
  busy.add(w)
  try {
    await yieldTick()
    const made = await edition(w, fresh)
    for (const s of made) {
      await yieldTick()
      timed('fta.press.publish', () => publish(w, s))
    }
  } finally {
    busy.delete(w)
  }
}
