// The money game (shared/tycoon.ts has the rules). Selling in person is the click: walk up to anyone,
// pick one of three things to say (the model writes them for that person; rules do when it can't),
// and a sale pays by how productive you are and how much they can spend. A place tires of you the
// more you pitch it. One tap builds the website; it, the marketing channels and the sales and
// marketing hires earn every second in the background while a founder is online (a quarter of it, up
// to eight hours, while they're away). Homes and offices are ladders bought once, each moving you into
// a real place and making every sale worth more. Investors buy a stake for cash. The company's cash is
// the only wallet, so everything else in the game spends this money too.

import { hashStr, money, rng } from '../src/engine/math'
import { liveBoosts } from '../src/shared/boosts'
import { investorBoost } from '../src/shared/packs'
import type { Company, Player } from '../src/shared/model'
import {
  AREA_CAP,
  AREA_FORGET_S,
  type AreaView,
  type BoostView,
  CHANNELS,
  type ChannelView,
  conversionAt,
  GAME_MONTH_S,
  HIRE_GROWTH,
  levelCost,
  ROUNDS,
  roundAmount,
  SALE_BASE,
  type SellOpen,
  type SellResult,
  SEO_COST,
  type SiteView,
  type TycoonView,
  UPGRADES,
  type UpgradeView,
  type UpgradeDef,
  type Effects,
  effectsOf,
  productivityOf,
  teamMults,
  unlocked,
  VALUE_SECONDS,
} from '../src/shared/tycoon'
import { districtAt } from '../src/worlds/sf/geo'
import type { NpcProfile } from '../src/worlds/sf/npcs'
import { buildingById } from '../src/worlds/sf/regions'
import { askWith, asStr } from './fta-ai'
import { resolveNpc } from './actions'
import { aiOk } from './fta-core'
import { ladderUnit } from './housing'
import { type ActCtx, type Args, buildingOf, cheer, fail, type ModuleObjective, moneyNote, ok, registerModule, str, whereIs } from './kit'
import { settleInto } from './life'
import type { Session, World } from './world'

export interface SiteCopy {
  headline: string
  subhead: string
  features: { title: string; text: string }[]
  quotes: { quote: string; who: string }[]
  cta: string
  accent: string
}

interface State {
  site: { copy: SiteCopy; at: number; byModel: boolean } | null
  channels: Record<string, number>
  upgrades: Record<string, number>
  earned: number
  sales: number
  /** Sales not yet whole. */
  carry: number
  round: number
  cooldown: number
  /** When the last round closed (server ms): the next one waits its `after` minutes. */
  lastRoundAt?: number
  raised: { name: string; amount: number; pct: number }[]
  /** Last time revenue was added (server ms): the offline catch-up starts here. */
  lastAt: number
  /** Sales made in person; who bought (they don't buy twice) and who just said no (server ms). */
  sold?: number
  buyers?: string[]
  refused?: Record<string, number>
  /** How much each place has heard of you, as of `at` (it fades AREA_FORGET_S a pitch). */
  areas?: Record<string, { h: number; at: number; name: string; cap: number }>
  /** The highest revenue-a-second milestone celebrated (MILESTONES index + 1). */
  milestone?: number
}

/** Revenue a second worth confetti, and lifetime revenue worth a headline. */
const MILESTONES = [1, 10, 100, 1_000, 10_000, 100_000, 1_000_000]

const BASE_CONVERSION = 0.03
/** Revenue lands only for this long without a tick (a hiccup), and offline at this share for at most this long. */
const MAX_STEP_S = 5
const AWAY_SHARE = 0.25
const AWAY_MAX_S = 8 * 3600
const PITCH_COOLDOWN_MS = 20_000
const ACCENTS = ['blue', 'green', 'orange', 'purple', 'pink', 'teal', 'red'] as const

const building = new Set<string>()

function st(c: Company): State {
  const ext = (c.ext ??= {})
  let s = ext.tycoon as State | undefined
  if (!s) {
    s = { site: null, channels: {}, upgrades: {}, earned: 0, sales: 0, carry: 0, round: 0, cooldown: 0, raised: [], lastAt: Date.now() }
    ext.tycoon = s
  }
  return s
}

/** The price customers are happiest at before any product steps: the idea's own price point. */
const basePrice = (c: Company) => Math.max(5, Math.min(50_000, Math.round(c.thesis?.price || 20)))
const business = (c: Company) => c.thesis?.customer === 'enterprise' || c.thesis?.customer === 'government' || c.thesis?.customer === 'smb'

/** Upgrade levels: hires count up; product and office steps are 0 or 1 and bought in order. */
const level = (s: State, id: string) => s.upgrades[id] ?? 0

const pct = (v: number) => `${Math.round(v * 100)}%`

/**
 * What one level of an upgrade does, in words: what kind of help it is and, for revenue, what share it
 * adds right now (`share`, with diminishing returns the same hire adds less the more you have).
 */
function effectText(u: UpgradeDef, share = 0): string {
  const kind = u.revenue ? 'sells in the background' : u.visitors && !u.sale ? 'more visitors' : ''
  return [
    kind && share > 0.0005 ? `${kind}: +${(share * 100).toFixed(share < 0.1 ? 1 : 0)}% background` : kind,
    u.all ? `×${u.all} productivity` : '',
    u.pricePower ? `+${pct(u.pricePower - 1)} a sale` : '',
    u.sale ? `+${pct(u.sale)} a sale` : '',
    u.pitch ? `+${pct(u.pitch)} pitch odds` : '',
    u.cheque ? `+${pct(u.cheque)} bigger cheques` : '',
    u.speed ? `+${pct(u.speed)} walking speed` : '',
    u.away ? `+${pct(u.away)} earned while away` : '',
    u.boost ? `boosts ${pct(u.boost)} stronger` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** What opens an upgrade: "Needs 3 Engineers", "Move into a home". */
function needsText(u: UpgradeDef): string {
  const parts: string[] = []
  if (u.needs?.id) {
    const d = UPGRADES.find((x) => x.id === u.needs!.id)
    const n = u.needs.n ?? 1
    parts.push(d ? (n > 1 ? `Needs ${n}× ${d.name}` : `Needs ${d.name}`) : 'Needs more first')
  }
  return parts.join(' · ')
}

/** Founders' live boosts (food, coffee, rest, a workout, a home): the best of each kind among those online. */
function boostsOf(w: World, c: Company, now: number): BoostView[] {
  const out = new Map<string, BoostView>()
  for (const f of c.founders) {
    const p = w.players.get(f)
    if (!p || !w.online.has(f)) continue
    for (const b of liveBoosts(p, now)) {
      const had = out.get(b.id)
      if (!had || had.mult < b.mult) out.set(b.id, { ...b, mult: Math.max(1, Math.min(2, b.mult)) })
    }
  }
  return [...out.values()]
}

interface Numbers {
  visitors: number
  conversion: number
  price: number
  mult: number
  perSec: number
  /** One sale in person, before the buyer's spending power. */
  sale: number
  boosts: BoostView[]
  e: Effects
  /** What the website's sales and the team each bring in a second (perSec is their sum). */
  site: number
  team: number
}

/** Everything the money depends on, from the state, the company and who is online (`levels`: try other upgrade levels). */
function numbers(w: World, c: Company, now: number, levels: Record<string, number> = st(c).upgrades, channels: Record<string, number> = st(c).channels): Numbers {
  const s = st(c)
  const p0 = basePrice(c)
  const scale = 20 / p0
  let visitors = 0
  for (const ch of CHANNELS) visitors += (channels[ch.id] ?? 0) * ch.visitors * scale
  const e = effectsOf(levels)
  // Boosts (food, coffee, rest, a home) are stronger with what you own that says so.
  const boosts = boostsOf(w, c, now).map((b) => ({ ...b, mult: 1 + (b.mult - 1) * (1 + e.boost) }))
  let boosted = 1
  for (const b of boosts) boosted *= b.mult
  // The price is always where price times buyers is highest; the product raises it.
  const price = Math.round(p0 * e.power * 100) / 100
  const tm = teamMults(e)
  const conversion = conversionAt(price, price, BASE_CONVERSION * tm.conversion)
  visitors *= tm.visitors
  const live = !!s.site
  // The background: the site's sales and what sales and marketing hires bring in, lifted by the office.
  const work = e.office * e.all * boosted
  const site = live ? visitors * conversion * price * work : 0
  const team = live ? e.revenue * work : 0
  const perSec = site + team
  // A sale in person: how productive you are (home, office, boosts), the product, and the team's share.
  const mult = productivityOf(e) * boosted
  const sale = Math.round(SALE_BASE * mult * e.power * (1 + e.sale) * 100) / 100
  return { visitors, conversion, price, mult, perSec, site, team, sale, boosts, e }
}

const roundOf = (s: State) => ROUNDS[s.round] ?? null

/** Odds a pitch lands: traction against the round's bar, in person or not, and how convincing your upgrades make you. */
function pitchChance(perSec: number, need: number, inPerson: boolean, bonus = 0): number {
  const ratio = perSec / Math.max(0.01, need)
  const base = ratio < 1 ? 0.08 + ratio * 0.25 : Math.min(0.9, 0.55 + (ratio - 1) * 0.15)
  return Math.min(0.97, base + (inPerson ? 0.25 : 0) + bonus)
}

function stakeOf(c: Company): number {
  return Math.max(0, Math.min(100, c.founderPct ?? 100))
}

function valuationNow(c: Company, perSec: number): number {
  return Math.round(Math.max(c.postMoney ?? 0, perSec * VALUE_SECONDS))
}

/** A place's pitches, faded by the time since: what it still remembers. */
function heard(s: State, id: string, now: number): number {
  const a = s.areas?.[id]
  return a ? Math.max(0, a.h - (now - a.at) / 1000 / AREA_FORGET_S) : 0
}

/** The places tired of you right now, most tired first. */
function areasNow(s: State, now: number): AreaView[] {
  const out: AreaView[] = []
  for (const [id, a] of Object.entries(s.areas ?? {})) {
    const tired = heard(s, id, now) / a.cap
    if (tired > 0.05) out.push({ id, name: a.name, tired: Math.round(Math.min(1, tired) * 100) / 100 })
  }
  return out.sort((x, y) => y.tired - x.tired).slice(0, 12)
}

export function tycoonView(w: World, c: Company, now = Date.now()): TycoonView {
  const s = st(c)
  const n = numbers(w, c, now)
  const p0 = basePrice(c)
  const scale = 20 / p0
  const vis = teamMults(n.e).visitors
  const channels: ChannelView[] = CHANNELS.map((ch) => {
    const lv = s.channels[ch.id] ?? 0
    const gain = s.site ? Math.max(0, numbers(w, c, now, s.upgrades, { ...s.channels, [ch.id]: lv + 1 }).perSec - n.perSec) : 0
    return { id: ch.id, name: ch.name, blurb: ch.blurb, level: lv, cost: ch.cost === 0 && lv === 0 ? 0 : levelCost(ch.cost || SEO_COST, lv), now: lv * ch.visitors * scale * vis, add: ch.visitors * scale * vis, gain: Math.round(gain * 100) / 100 }
  })
  const upgrades: UpgradeView[] = UPGRADES.map((u) => {
    const lv = level(s, u.id)
    const owned = !u.repeat && lv > 0
    const open = unlocked(u, s.upgrades)
    // What one more brings: in the background a second, and on every sale in person.
    const more = owned ? null : numbers(w, c, now, { ...s.upgrades, [u.id]: lv + 1 })
    const gain = more && s.site ? Math.max(0, more.perSec - n.perSec) : 0
    const saleGain = more ? Math.max(0, more.sale - n.sale) : 0
    return { id: u.id, name: u.name, blurb: u.blurb, group: u.group, level: lv, cost: u.repeat ? levelCost(u.cost, lv, HIRE_GROWTH) : u.cost, owned, locked: !open, needs: open ? null : needsText(u), gain: Math.round(gain * 100) / 100, saleGain: Math.round(saleGain * 100) / 100, effect: effectText(u, n.perSec > 0 ? gain / n.perSec : 0) }
  })
  const r = roundOf(s)
  const valuation = valuationNow(c, n.perSec)
  const stake = stakeOf(c)
  const netWorth = Math.round(c.cash + valuation * (stake / 100))
  // Rank among the other founders' companies (rivals and merged shells have no founders), by the same measure.
  const others = [...w.companies.values()].filter((x) => x.id !== c.id && x.stage !== 'dead' && x.founders.length > 0).map((x) => x.cash + (x.valuation ?? 0) * (stakeOf(x) / 100))
  const copy = s.site?.copy
  const site: SiteView | null = s.site && copy ? { url: `/site/${c.id}`, title: c.name, tagline: copy.headline, subhead: copy.subhead, features: copy.features.map((f) => f.title), cta: copy.cta, accent: ACCENT_HEX[copy.accent] ?? ACCENT_HEX.blue!, byModel: s.site.byModel } : null
  return {
    company: c.name,
    cash: Math.round(c.cash * 100) / 100,
    perSec: Math.round(n.perSec * 100) / 100,
    siteRate: Math.round(n.site * 100) / 100,
    teamRate: Math.round(n.team * 100) / 100,
    visitors: n.visitors,
    conversion: n.conversion,
    price: n.price,
    sale: n.sale,
    sold: s.sold ?? 0,
    areas: areasNow(s, now),
    mult: Math.round(n.mult * 100) / 100,
    boosts: n.boosts,
    earned: Math.round(s.earned),
    sales: Math.floor(s.sales),
    mrr: Math.round(n.perSec * GAME_MONTH_S),
    valuation,
    stake: Math.round(stake * 10) / 10,
    netWorth,
    site,
    building: building.has(c.id),
    channels,
    upgrades,
    perks: { productivity: Math.round(productivityOf(n.e) * 100) / 100, pitch: n.e.pitch, cheque: n.e.cheque, speed: n.e.speed, away: AWAY_SHARE + n.e.away, boost: n.e.boost },
    pitch: r ? { round: r.name, need: r.need, amount: Math.round(roundAmount(r, n.perSec) * (1 + n.e.cheque) * investorBoost(c)), pct: r.pct, who: r.who, chance: pitchChance(n.perSec, r.need, false, n.e.pitch), cooldownUntil: Math.max(s.cooldown, (s.lastRoundAt ?? 0) + r.after * 60_000) } : null,
    rounds: s.raised,
    unit: business(c) ? 'accounts' : 'customers',
    rank: 1 + others.filter((v) => v > netWorth).length,
    players: others.length + 1,
  }
}

/** Each founder's goal as last sent: when money moves it on (a buy, a revenue mark), the HUD hears at once. */
const sentGoal = new Map<string, string>()

function push(w: World, c: Company, now = Date.now()): void {
  let view: TycoonView | null = null
  for (const f of c.founders) {
    const p = w.players.get(f)
    if (!p || !w.online.has(f)) continue
    view ??= tycoonView(w, c, now)
    w.sendExt(p, 'tycoon', view)
    const g = objective(w, p, c)
    const key = g ? `${g.index}|${g.title}` : ''
    if (sentGoal.get(p.id) !== key) {
      sentGoal.set(p.id, key)
      w.sendMe(p)
    }
  }
}

/** Adds `dt` seconds of revenue (at `share` of the rate) and keeps the company's own numbers in step. */
function accrue(w: World, c: Company, dt: number, now: number, share = 1): number {
  const s = st(c)
  const n = numbers(w, c, now)
  const earned = n.perSec * dt * share
  if (earned > 0) {
    c.cash = Math.round((c.cash + earned) * 100) / 100
    s.earned += earned
    s.carry += n.site / Math.max(0.01, n.perSec) * earned / Math.max(0.01, n.price)
    const whole = Math.floor(s.carry)
    s.sales += whole
    s.carry -= whole
    c.customers = Math.max(c.customers ?? 0, Math.floor(s.sales))
    c.users = Math.max(c.users ?? 0, Math.floor(s.sales * 4))
    c.paying = Math.max(c.paying ?? 0, Math.floor(s.sales))
  }
  c.mrr = Math.round(n.perSec * GAME_MONTH_S)
  c.valuation = valuationNow(c, n.perSec)
  s.lastAt = now
  const reached = MILESTONES.filter((m) => n.perSec >= m).length
  if (reached > (s.milestone ?? 0)) {
    s.milestone = reached
    const m = MILESTONES[reached - 1]!
    cheer(w, c, 'objective', `${money(m)} a second!`, `${c.name} now makes ${money(m * 60)} a minute`)
    if (m >= 1_000) w.addNews(`${c.name} passes ${money(m * GAME_MONTH_S * 12)} in annual revenue`, 'launch')
  }
  return earned
}

// ---------------------------------------------------------------- the website

const SITE_FN = {
  name: 'write_site',
  description: "Write the startup's landing page copy.",
  schema: {
    type: 'object' as const,
    properties: {
      headline: { type: 'string', description: 'Up to 8 words: what it does for whom.' },
      subhead: { type: 'string', description: 'One sentence that sells it.' },
      features: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' } }, required: ['title', 'text'] }, description: 'Three features, each a short title and one line.' },
      quotes: { type: 'array', items: { type: 'object', properties: { quote: { type: 'string' }, who: { type: 'string', description: 'A fictional first name and job, e.g. "Priya, bakery owner in Bishop Arts".' } }, required: ['quote', 'who'] }, description: 'Two short customer quotes.' },
      cta: { type: 'string', description: 'The buy button, 2-4 words.' },
      accent: { type: 'string', enum: [...ACCENTS] },
    },
    required: ['headline', 'subhead', 'features', 'quotes', 'cta', 'accent'],
  },
}

function ruleSite(c: Company): SiteCopy {
  const one = (c.oneLiner || c.idea || c.name).replace(/\.$/, '')
  const idea = (c.idea || one).replace(/\.$/, '')
  const accent = ACCENTS[hashStr(c.id) % ACCENTS.length]!
  return {
    headline: one.length <= 90 ? one : c.name,
    subhead: `${idea.length <= 140 ? idea : one}. Set up in a minute, useful on day one.`,
    features: [
      { title: 'Works in a minute', text: 'Sign up, connect what you already use, done.' },
      { title: 'Made for the job', text: `Every screen is built around one thing: ${one.charAt(0).toLowerCase()}${one.slice(1)}.` },
      { title: 'Gets better every week', text: 'We ship new features every Friday from Dallas.' },
    ],
    quotes: [
      { quote: `I didn't know I needed ${c.name} until I used it.`, who: 'Maya, founder in the Deep Ellum' },
      { quote: 'Paid for itself in the first week.', who: 'Luis, shop owner in Bishop Arts' },
    ],
    cta: 'Get started',
    accent,
  }
}

async function writeSite(c: Company, p: Player, s: ActCtx['s']): Promise<{ copy: SiteCopy; byModel: boolean }> {
  const base = ruleSite(c)
  if (!aiOk(s, p)) return { copy: base, byModel: false }
  const brief = `Startup: ${c.name}\nOne-liner: ${c.oneLiner}\nIdea in the founder's words: ${c.idea}\nCategory: ${c.thesis?.category}\nWho buys it: ${c.thesis?.idealCustomer}`
  const out = await askWith<Partial<SiteCopy>>(
    'You are a sharp startup copywriter. Write a landing page for this startup: concrete, benefit-first, no buzzwords, no prices (the founder sets them), no real people.',
    [],
    brief,
    SITE_FN,
    { maxTokens: 700, temperature: 0.8 },
  )
  const d = out.data
  if (!d) return { copy: base, byModel: false }
  const features = Array.isArray(d.features) ? d.features.map((f) => ({ title: asStr(f?.title, 40), text: asStr(f?.text, 120) })).filter((f) => f.title && f.text).slice(0, 3) : []
  const quotes = Array.isArray(d.quotes) ? d.quotes.map((q) => ({ quote: asStr(q?.quote, 140), who: asStr(q?.who, 60) })).filter((q) => q.quote && q.who).slice(0, 2) : []
  return {
    copy: {
      headline: asStr(d.headline, 70) || base.headline,
      subhead: asStr(d.subhead, 180) || base.subhead,
      features: features.length === 3 ? features : base.features,
      quotes: quotes.length ? quotes : base.quotes,
      cta: asStr(d.cta, 28) || base.cta,
      accent: (ACCENTS as readonly string[]).includes(String(d.accent)) ? String(d.accent) : base.accent,
    },
    byModel: true,
  }
}

const esc = (t: string) => t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
const ACCENT_HEX: Record<string, string> = { blue: '#2f6bff', green: '#16a34a', orange: '#f97316', purple: '#7c3aed', pink: '#db2777', teal: '#0d9488', red: '#dc2626' }

/** The company's website as a page (GET /site/<company id>). Every word is escaped; there are no scripts. */
export function sitePage(w: World, id: string): string | null {
  const c = w.companies.get(id)
  if (!c) return null
  const s = st(c)
  if (!s.site) return null
  const copy = s.site.copy
  const n = numbers(w, c, Date.now())
  const a = ACCENT_HEX[copy.accent] ?? ACCENT_HEX.blue!
  const unit = business(c) ? '/month per company' : '/month'
  const price = n.price
  const features = copy.features.map((f) => `<div class="f"><h3>${esc(f.title)}</h3><p>${esc(f.text)}</p></div>`).join('')
  const quotes = copy.quotes.map((q) => `<blockquote>“${esc(q.quote)}”<cite>${esc(q.who)}</cite></blockquote>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.name)}: ${esc(copy.headline)}</title>
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#15171c;background:#fafafa}
header{display:flex;justify-content:space-between;align-items:center;padding:18px 28px;background:#fff;border-bottom:1px solid #eee}
.logo{font-weight:800;font-size:20px;color:${a}}.nav a{color:#555;margin-left:18px;text-decoration:none}
.hero{padding:72px 28px 56px;text-align:center;background:linear-gradient(180deg,#fff,${a}14)}
h1{font-size:clamp(32px,5vw,54px);line-height:1.08;margin:0 auto 16px;max-width:820px}
.sub{font-size:20px;color:#444;max-width:640px;margin:0 auto 28px}
.btn{display:inline-block;background:${a};color:#fff;padding:14px 26px;border-radius:12px;font-weight:700;text-decoration:none}
.proof{margin-top:16px;color:#666;font-size:14px}
.fs{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:18px;max-width:1000px;margin:0 auto;padding:48px 28px}
.f{background:#fff;border:1px solid #eee;border-radius:16px;padding:22px}.f h3{margin:0 0 6px}.f p{margin:0;color:#555}
.price{max-width:420px;margin:0 auto 48px;background:#fff;border:2px solid ${a};border-radius:20px;padding:28px;text-align:center}
.amt{font-size:44px;font-weight:800}.amt small{font-size:16px;color:#666;font-weight:500}
.qs{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px;max-width:900px;margin:0 auto;padding:0 28px 56px}
blockquote{margin:0;background:#fff;border-left:4px solid ${a};padding:16px 18px;border-radius:8px}cite{display:block;margin-top:8px;color:#666;font-size:14px;font-style:normal}
footer{text-align:center;color:#888;font-size:13px;padding:28px}
</style></head><body>
<header><div class="logo">${esc(c.name)}</div><div class="nav"><a href="#features">Features</a><a href="#pricing">Pricing</a></div></header>
<section class="hero"><h1>${esc(copy.headline)}</h1><p class="sub">${esc(copy.subhead)}</p><a class="btn" href="#pricing">${esc(copy.cta)}</a>
<div class="proof">${Math.floor(s.sales).toLocaleString('en-US')} ${business(c) ? 'companies' : 'people'} already use ${esc(c.name)}</div></section>
<section class="fs" id="features">${features}</section>
<section class="price" id="pricing"><div>${esc(c.name)}</div><div class="amt">${esc(money(price))}<small>${unit}</small></div><p>${esc(copy.subhead)}</p><a class="btn" href="#pricing">${esc(copy.cta)}</a></section>
<section class="qs">${quotes}</section>
<footer>${esc(c.name)} · Made in Dallas · A company in Founder Mode</footer>
</body></html>`
}

// ---------------------------------------------------------------- actions

const need = (ctx: ActCtx): Company | null => ctx.c

async function buildSite(ctx: ActCtx) {
  const c = need(ctx)
  if (!c) return fail('Pitch your idea first: the website sells your company.')
  if (building.has(c.id)) return fail('Claude is already building it.')
  const s = st(c)
  building.add(c.id)
  push(ctx.w, c)
  try {
    const { copy, byModel } = await writeSite(c, ctx.p, ctx.s)
    s.site = { copy, at: Date.now(), byModel }
    // Listing on the free channel comes with it: the site goes live and starts earning at once.
    if (!s.channels.seo) s.channels.seo = 1
    if (!c.product.launched) {
      c.product.launched = true
      c.product.launchDay = ctx.day
      c.product.version = Math.max(1, c.product.version)
      if (c.stage === 'building') c.stage = 'launched'
    }
    s.lastAt = Date.now()
  } finally {
    building.delete(c.id)
  }
  ctx.w.addNews(`${c.name} launches its website`, 'launch')
  ctx.done(ok())
  push(ctx.w, c)
  return ok(`${c.name}'s website is live, listed on Google, and earning.`, tycoonView(ctx.w, c))
}

function buyChannel(ctx: ActCtx, args: Args) {
  const c = need(ctx)
  if (!c) return fail('Pitch your idea first.')
  const s = st(c)
  if (!s.site) return fail('Build your website first: channels send people to it.')
  const def = CHANNELS.find((x) => x.id === str(args.id, 40))
  if (!def) return fail('No such channel.')
  const lv = s.channels[def.id] ?? 0
  const cost = def.cost === 0 && lv === 0 ? 0 : levelCost(def.cost || SEO_COST, lv)
  if (c.cash < cost) return fail(`${def.name} costs ${money(cost)}; you have ${money(c.cash)}.`)
  accrue(ctx.w, c, 0, Date.now())
  c.cash = Math.round((c.cash - cost) * 100) / 100
  s.channels[def.id] = lv + 1
  if (cost) moneyNote(ctx.w, c, -cost, def.name)
  ctx.w.saveCompany(c)
  push(ctx.w, c)
  return ok(lv ? `${def.name}: level ${lv + 1}.` : `Listed on ${def.name}.`)
}

function buyUpgrade(ctx: ActCtx, args: Args) {
  const c = need(ctx)
  if (!c) return fail('Pitch your idea first.')
  const s = st(c)
  const def = UPGRADES.find((x) => x.id === str(args.id, 40))
  if (!def) return fail('No such upgrade.')
  const lv = level(s, def.id)
  if (!def.repeat && lv) return fail(`You already have ${def.name}.`)
  if (!unlocked(def, s.upgrades)) return fail(`${def.name}: ${needsText(def)} first.`)
  const cost = def.repeat ? levelCost(def.cost, lv, HIRE_GROWTH) : def.cost
  if (c.cash < cost) return fail(`${def.name} costs ${money(cost)}; you have ${money(c.cash)}.`)
  // A home or an office is a real place: find a free one in its neighbourhood first, so nothing is paid for a place that isn't there.
  const kind = def.group === 'office' ? 'office' : 'home'
  const unit = def.place ? ladderUnit(ctx.w, kind, def.place.district, def.place.rank) : null
  if (def.place && !unit) return fail('Nothing is free there right now. Try again in a minute.')
  accrue(ctx.w, c, 0, Date.now())
  c.cash = Math.round((c.cash - cost) * 100) / 100
  s.upgrades[def.id] = lv + 1
  moneyNote(ctx.w, c, -cost, def.name)
  const why = unit ? settleInto(ctx, unit.id) : null
  ctx.w.saveCompany(c)
  ctx.w.savePlayer(ctx.p)
  push(ctx.w, c)
  if (unit && !why) ctx.w.sendMe(ctx.p)
  const moved = unit && !why ? ` Your ${kind}: ${unit.label}, ${buildingById(unit.building)?.name ?? 'Dallas'}. One tap takes you there.` : ''
  return ok(def.repeat ? `Hired: ${def.name} #${lv + 1}.` : `${def.name}: yours. ${effectText(def)}.${moved}`)
}

// ---------------------------------------------------------------- selling in person

/** Where someone is selling: an office floor (or any room) is its own small crowd; outdoors, the neighbourhood. */
interface Area {
  id: string
  name: string
  cap: number
  tier: number
  office: boolean
}

const OFFICES = new Set(['office', 'startup_loft', 'coworking', 'vc_firm', 'law_firm', 'bank', 'agency', 'accelerator', 'exchange', 'recruiter', 'real_estate', 'government', 'city_hall', 'courthouse'])

function areaOf(s: Session): Area {
  const b = buildingOf(s.map)
  if (b) return { id: `b:${b.id}`, name: b.name, cap: AREA_CAP.inside, tier: b.tier, office: OFFICES.has(b.kind) }
  const at = whereIs(s)
  const d = at && s.map === 'sf' ? districtAt(at.x, at.y) : undefined
  return d ? { id: `d:${d.id}`, name: d.name, cap: AREA_CAP.outside, tier: d.tier, office: false } : { id: `m:${s.map}`, name: 'Around here', cap: AREA_CAP.outside, tier: 3, office: false }
}

function hear(s: State, a: Area, add: number, now: number): void {
  const areas = (s.areas ??= {})
  areas[a.id] = { h: heard(s, a.id, now) + add, at: now, name: a.name, cap: a.cap }
  for (const id of Object.keys(areas)) if (heard(s, id, now) <= 0) delete areas[id]
}

const areaView = (s: State, a: Area, now: number): AreaView => ({ id: a.id, name: a.name, tired: Math.round(Math.min(1, heard(s, a.id, now) / a.cap) * 100) / 100 })

/**
 * How much someone can spend, about 0.3 to 6: their income, how rich the neighbourhood is, and where
 * you meet them. Business products sell best in offices; everything else sells anywhere.
 */
function powerOf(npc: NpcProfile, a: Area, biz: boolean): number {
  let p = Math.sqrt(Math.max(20_000, npc.income) / 100_000) * (0.55 + a.tier * 0.15)
  p *= a.office ? (biz ? 1.8 : 1.25) : biz ? 0.7 : 1
  if (npc.buyer?.decider) p *= 1.25
  return Math.round(Math.max(0.3, Math.min(6, p)) * 100) / 100
}

interface Lines {
  opts: { line: string; q: number }[]
  at: number
  power: number
}

/** The lines on offer to each person (and how good each is: never sent), for a few minutes. */
const offered = new Map<string, Lines>()
const LINES_MS = 5 * 60_000
/** Someone who said no won't hear the same pitch again for a minute; and one pitch at a time, however fast the page asks. */
const RETRY_MS = 60_000
const PITCH_GAP_MS = 1_500
const lastPitch = new Map<string, number>()
/** How good each kind of line is: the one about their own situation lands most. */
const Q = { fits: 0.85, generic: 0.5, pushy: 0.15 }

const PITCH_FN = {
  name: 'pitch_lines',
  description: 'Three things the founder could say to sell their product to this person, one line each.',
  schema: {
    type: 'object' as const,
    properties: {
      fits: { type: 'string', description: 'Up to 22 words: speaks to this person’s own work or life and what the product does for them. The best one.' },
      generic: { type: 'string', description: 'Up to 16 words: a fair pitch, but generic: it could be said to anyone.' },
      pushy: { type: 'string', description: 'Up to 14 words: pushy, vague or off-target. It would put them off.' },
    },
    required: ['fits', 'generic', 'pushy'],
  },
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

function ruleLines(c: Company, s: State, npc: NpcProfile, key: string): Record<keyof typeof Q, string> {
  const r = rng(`${key}|lines`)
  const what = s.site?.copy.headline ?? c.oneLiner
  const fits = npc.buyer?.pain
    ? `${cap(npc.buyer.pain)}? ${c.name} takes that off your plate. Try it today.`
    : npc.interests[0]
      ? `You’re into ${npc.interests[0]}? ${c.name} was made for people like you.`
      : `As a ${npc.title.toLowerCase()}, you’d get hours back every week with ${c.name}.`
  return {
    fits,
    generic: `${what.replace(/\.$/, '')}. Want to give it a try?`,
    pushy: r.pick(['Everyone needs this. Just buy it.', 'Trust me, you want this. Card?', 'It’s the next big thing. Don’t miss out.', 'Buy now, ask questions later.']),
  }
}

/** Three lines for this person: the model writes them when it can (and fast); the rules do otherwise. */
async function linesFor(ctx: ActCtx, c: Company, s: State, npc: NpcProfile, key: string): Promise<Record<keyof typeof Q, string>> {
  const rules = ruleLines(c, s, npc, key)
  if (!aiOk(ctx.s, ctx.p)) return rules
  const brief = `Product: ${c.name}: ${s.site?.copy.headline ?? c.oneLiner}\nWho it's for: ${c.thesis?.idealCustomer ?? 'anyone'}\nThe person: ${npc.name}, ${npc.age}, ${npc.title}${npc.employer ? ` at ${npc.employer}` : ''}. Into ${npc.interests.slice(0, 3).join(', ') || 'nothing in particular'}.${npc.buyer?.pain ? ` Their pain: ${npc.buyer.pain}.` : ''}`
  const out = await Promise.race([
    askWith<Partial<Record<keyof typeof Q, string>>>('You write what a founder could say, face to face, to sell their product to one stranger in Dallas. Plain spoken words, no hashtags, no emoji, no prices.', [], brief, PITCH_FN, { maxTokens: 220, temperature: 0.9 }),
    new Promise<null>((res) => setTimeout(() => res(null), 3500)),
  ])
  const d = out?.data
  return { fits: asStr(d?.fits, 160) || rules.fits, generic: asStr(d?.generic, 120) || rules.generic, pushy: asStr(d?.pushy, 100) || rules.pushy }
}

/** Who you can sell to: the person must be here, not an investor, not a customer already, not a fresh no. */
function sellable(ctx: ActCtx, s: State, key: string, now: number): { npc: NpcProfile } | { why: string } {
  if (!s.site) return { why: 'Build your website first: then you have something to sell.' }
  // In person only: someone in the street (a crowd key) or in this room, never a contact from your phone.
  const here = key.startsWith('c|') || key.split('#')[0] === ctx.s.map
  const npc = key && here ? resolveNpc(ctx.w, ctx.s, ctx.p, key) : null
  if (!npc) return { why: 'They’re not here anymore.' }
  const first = npc.name.split(' ')[0]
  if (npc.investor) return { why: `${first} invests rather than buys: ask them to invest.` }
  if (s.buyers?.includes(key)) return { why: `${first} already bought. Find someone new.` }
  const no = s.refused?.[key]
  if (no && now - no < RETRY_MS) return { why: `${first} just said no. Try someone else.` }
  return { npc }
}

/** Walking up to someone to sell: who they are, what a sale would bring, and three things to say. */
async function sellOpen(ctx: ActCtx, args: Args) {
  const c = need(ctx)
  if (!c) return fail('Pitch your idea first.')
  const s = st(c)
  const now = Date.now()
  const key = str(args.npc, 120)
  const ok0 = sellable(ctx, s, key, now)
  if ('why' in ok0) return fail(ok0.why)
  const npc = ok0.npc
  const area = areaOf(ctx.s)
  const n = numbers(ctx.w, c, now)
  const power = powerOf(npc, area, business(c))
  const id = `${c.id}|${key}`
  let l = offered.get(id)
  if (!l || now - l.at > LINES_MS) {
    const t = await linesFor(ctx, c, s, npc, key)
    // Shuffled by person, so the best line isn't always in the same place.
    const opts = (Object.keys(Q) as (keyof typeof Q)[]).map((k) => ({ line: t[k], q: Q[k] }))
    rng(`${id}|order`).shuffle(opts)
    l = { opts, at: now, power }
    offered.set(id, l)
    if (offered.size > 2000) for (const [k, v] of offered) if (now - v.at > LINES_MS) offered.delete(k)
  }
  const out: SellOpen = { name: npc.name, title: npc.title, power, value: Math.round(n.sale * power * 100) / 100, area: areaView(s, area, now), options: l.opts.map((o) => o.line) }
  return ok(undefined, out)
}

/** A line of their own: about them and the product helps; too short or rude doesn't. */
function judge(text: string, npc: NpcProfile, c: Company): number {
  const t = text.toLowerCase()
  const words = t.match(/[a-z]{3,}/g) ?? []
  if (words.length < 3 || /\b(stupid|idiot|shut up|or else|dumb)\b/.test(t)) return 0.1
  const theirs = new Set([npc.buyer?.pain ?? '', ...npc.interests, npc.title, npc.industry, npc.employer].join(' ').toLowerCase().match(/[a-z]{4,}/g) ?? [])
  const hits = new Set(words.filter((w) => theirs.has(w))).size
  return Math.min(0.8, 0.4 + hits * 0.15 + (t.includes(c.name.toLowerCase()) ? 0.05 : 0))
}

const YES = ['Okay, you got me. I’m in.', 'Honestly? That’s exactly my problem. Sign me up.', 'Fine, take my money.', 'Huh. Yeah, I’ll try it.', 'Send me the link. I’m buying.']
const TIRED = ['I’ve heard about it already. People around here say it’s not great.', 'You’re the third person pitching me this today.', 'Everyone here got that pitch. Hard pass.', 'My neighbour tried it. I’m good.']
const OFF = ['That’s a lot. No thanks.', 'Wow, okay. Not for me.', 'Please don’t.', 'I’ll pass.']
const MAYBE = ['Maybe later, but good luck.', 'Not right now.', 'Interesting. Not for me though.', 'I’ll think about it.']

/** Saying it: a sale (paid by how productive you are and what they can spend), or a no, and the place hears about it either way. */
function sell(ctx: ActCtx, args: Args) {
  const c = need(ctx)
  if (!c) return fail('Pitch your idea first.')
  const s = st(c)
  const now = Date.now()
  const key = str(args.npc, 120)
  const ok0 = sellable(ctx, s, key, now)
  if ('why' in ok0) return fail(ok0.why)
  const npc = ok0.npc
  const id = `${c.id}|${key}`
  const l = offered.get(id)
  if (!l) return fail('Walk up to them first.')
  const pick = Number(args.pick)
  const text = str(args.text, 240)
  const q = Number.isInteger(pick) && l.opts[pick] ? l.opts[pick]!.q : text ? judge(text, npc, c) : -1
  if (q < 0) return fail('Pick something to say.')
  if (now - (lastPitch.get(c.id) ?? 0) < PITCH_GAP_MS) return fail('One pitch at a time.')
  lastPitch.set(c.id, now)
  if (lastPitch.size > 5000) lastPitch.clear()
  offered.delete(id)
  const area = areaOf(ctx.s)
  const tired = heard(s, area.id, now) / area.cap
  const n = numbers(ctx.w, c, now)
  const chance = Math.max(0.03, Math.min(0.95, q * (1 - Math.min(0.92, tired)) + n.e.pitch * 0.5))
  const r = rng(`${id}|${now}`)
  const first = npc.name.split(' ')[0]
  let out: SellResult
  if (r() >= chance) {
    hear(s, area, 0.5, now)
    s.refused = Object.fromEntries(Object.entries({ ...(s.refused ?? {}), [key]: now }).filter(([, at]) => now - at < RETRY_MS))
    out = {
      sold: false,
      amount: 0,
      reply: r.pick(tired > 0.6 ? TIRED : q < 0.3 ? OFF : MAYBE),
      area: areaView(s, area, now),
      hint: tired > 0.6 ? `${area.name} has heard enough about ${c.name}. Sell somewhere else.` : q < 0.3 ? 'That put them off. The line about their own situation works best.' : null,
    }
  } else {
    accrue(ctx.w, c, 0, now)
    const amount = Math.round(n.sale * l.power * 100) / 100
    c.cash = Math.round((c.cash + amount) * 100) / 100
    s.earned += amount
    s.sales += 1
    s.sold = (s.sold ?? 0) + 1
    s.buyers = [...(s.buyers ?? []), key].slice(-500)
    c.customers = Math.max(c.customers ?? 0, Math.floor(s.sales))
    c.paying = Math.max(c.paying ?? 0, Math.floor(s.sales))
    hear(s, area, 1, now)
    moneyNote(ctx.w, c, amount, `Sold to ${first}`)
    ctx.p.stats.sold = (ctx.p.stats.sold ?? 0) + 1
    if (s.sold === 1) cheer(ctx.w, c, 'objective', 'Your first sale!', `${first} bought ${c.name}`)
    const after = heard(s, area.id, now) / area.cap
    out = { sold: true, amount, reply: r.pick(YES), area: areaView(s, area, now), hint: after > 0.7 ? `${area.name} is hearing a lot about you: move on soon.` : null }
  }
  ctx.w.saveCompany(c)
  push(ctx.w, c, now)
  return ok(undefined, out)
}

function pitch(ctx: ActCtx, args: Args) {
  const c = need(ctx)
  if (!c) return fail('Pitch your idea first.')
  const s = st(c)
  const r = roundOf(s)
  if (!r) return fail(`${c.name} is public: the market sets your price now.`)
  if (!s.site) return fail('Investors want to see a product: build your website first.')
  const now = Date.now()
  if (s.cooldown > now) return fail(`Investors will take another meeting in ${Math.ceil((s.cooldown - now) / 1000)}s.`)
  const opens = (s.lastRoundAt ?? 0) + r.after * 60_000
  if (opens > now) return fail(`${r.name} investors want to watch your growth a little longer: back in ${Math.ceil((opens - now) / 60_000)} min.`)
  const n = numbers(ctx.w, c, now)
  // In person: one of the city's investors, face to face. Better odds, a bigger cheque, more if they trust you.
  const key = str(args.investor, 120)
  let who = r.who
  let trust = 40
  if (key) {
    const npc = resolveNpc(ctx.w, ctx.s, ctx.p, key)
    if (!npc?.investor) return fail('They don’t write cheques.')
    who = `${npc.name} (${npc.investor.firm})`
    trust = ctx.w.memory(ctx.w.owner(ctx.p), key)?.trust ?? 40
  }
  const inPerson = !!key
  const chance = Math.min(0.97, pitchChance(n.perSec, r.need, inPerson, n.e.pitch) + (inPerson ? (trust - 40) / 400 : 0))
  const roll = (hashStr(`${c.id}|${s.round}|${now}`) % 1000) / 1000
  if (roll >= chance) {
    s.cooldown = now + PITCH_COOLDOWN_MS
    ctx.w.saveCompany(c)
    push(ctx.w, c, now)
    const why = n.perSec < r.need ? `they want to see ${money(r.need)}/sec first (you're at ${money(n.perSec)}/sec)` : 'they liked it but want to see a bit more growth'
    return fail(`${inPerson ? `${who.split(' (')[0]} passes` : `No ${r.name} yet`}: ${why}. Try again in 20s${inPerson ? '' : ', or pitch an investor in person for better odds'}.`)
  }
  accrue(ctx.w, c, 0, now)
  const amount = Math.round(roundAmount(r, n.perSec) * (1 + n.e.cheque) * investorBoost(c) * (inPerson ? 1.2 : 1))
  const pre = Math.max(valuationNow(c, n.perSec), Math.round(amount * (100 / r.pct - 1)))
  const post = pre + amount
  const pct = Math.round((amount / post) * 1000) / 10
  c.cash = Math.round((c.cash + amount) * 100) / 100
  c.raised = (c.raised ?? 0) + amount
  c.postMoney = post
  c.founderPct = Math.round(stakeOf(c) * (1 - pct / 100) * 10) / 10
  c.rounds.push({ name: r.name, amount, postMoney: post, day: ctx.day, investors: [who] })
  s.raised.push({ name: r.name, amount, pct })
  s.round++
  s.lastRoundAt = now
  s.cooldown = now + PITCH_COOLDOWN_MS
  if (r.name === 'IPO') {
    c.stage = 'public'
    c.ipo = { day: ctx.day, price: Math.round((post / 1e8) * 100) / 100, raised: amount }
  }
  moneyNote(ctx.w, c, amount, `${r.name} from ${who}`, r.name === 'IPO' ? 'ipo' : 'round')
  ctx.w.addNews(`${c.name} raises ${money(amount)} ${r.name} at ${money(post)}`, r.name === 'IPO' ? 'ipo' : 'raise')
  ctx.done(ok())
  push(ctx.w, c, now)
  return ok(`${r.name}: ${money(amount)} from ${who} for ${pct}%.`, { amount, pct, post })
}

function view(ctx: ActCtx) {
  const c = need(ctx)
  if (!c) return ok(undefined, null)
  return ok(undefined, tycoonView(ctx.w, c))
}

// ---------------------------------------------------------------- the objective

/** Lifetime earnings worth a goal, after the guided start. */
const EARN_GOALS = [10_000, 100_000, 1_000_000, 10_000_000, 100_000_000, 1_000_000_000]
/** The flight (pitch, land), the guided first steps, the earnings goals, then the open end. */
const FIRST_STEPS = 8
const GOALS = 2 + FIRST_STEPS + EARN_GOALS.length + 1
/** Where the guided steps end: the panel shows everything from here, and the HUD its extras. */
export const GUIDED_GOALS = 2 + FIRST_STEPS
const SELL_GOAL = 5

/**
 * The goal list, one at a time: the flight, then a guided start that introduces each way to make money
 * (the site, a first sale, a home, more sales, a hire, an office, investors, the product), each pointing
 * at the one control that does it, then bigger earnings goals.
 */
function objective(w: World, p: Player, c: Company | null): ModuleObjective | null {
  const at = (index: number, o: Omit<ModuleObjective, 'target' | 'reward' | 'index' | 'total'>, spot?: string): ModuleObjective => ({ ...o, index, total: GOALS, target: { app: 'tycoon', ...(spot ? { spot } : {}) }, reward: null })
  // The flight in counts as the first two goals, so the count runs one way from the plane to the end.
  if (!c) return p.intro.phase === 'done' ? null : at(0, { title: 'Pitch your big idea', text: 'Who it’s for and what it does: one line is enough.', how: 'Tap a space for a ready idea, or type your own.' })
  if (p.intro.phase !== 'done') return at(1, { title: 'Land in Dallas', text: `${c.name} is founded. The city is waiting.`, how: 'Tap "Land at DAL".' })
  const s = st(c)
  const sold = s.sold ?? 0
  if (!s.site) return at(2, { title: 'Launch your website', text: 'Now you have something to sell.', how: 'Tap "Build my website" (free, one tap).' }, 'ty-site')
  if (sold < 1) return at(3, { title: 'Make your first sale', text: 'Selling is how you make money. Walk up to anyone and press F, then pick what to say.', how: 'Walk up to someone and press F.' }, 'ty-sell')
  if (!level(s, 'home_room')) return at(4, { title: 'Get a place to live', text: 'Sleep somewhere real: you’ll be more productive, so every sale is worth more.', how: 'Level up → Room in a shared flat.' }, 'ty-tab-level')
  if (sold < SELL_GOAL) return at(5, { title: `Sell to ${SELL_GOAL} people`, text: 'Offices pay the most. A place gets tired of you, so keep moving.', how: `${sold} of ${SELL_GOAL} sold`, progress: { have: sold, need: SELL_GOAL, label: `${sold} of ${SELL_GOAL} sold` } }, 'ty-sell')
  if (!level(s, 'wework')) return at(6, { title: 'Get a desk', text: 'A desk at a coworking space: more productive again.', how: 'Level up → Hot desk.' }, 'ty-tab-level')
  if (!UPGRADES.some((u) => u.group === 'team' && level(s, u.id))) return at(7, { title: 'Hire your first employee', text: 'Engineers make every sale worth more. Sales and marketing hires sell for you in the background.', how: 'Team → hire someone.' }, 'ty-tab-team')
  const r = roundOf(s)
  const n = numbers(w, c, Date.now())
  if (r && s.round === 0) return at(8, { title: 'Raise from investors', text: `${r.name}: ${money(roundAmount(r, n.perSec) * (1 + n.e.cheque) * investorBoost(c))} once your background earns ${money(r.need)}/sec.`, how: 'Raise → pitch, or ask an investor in person for better odds.' }, 'ty-tab-raise')
  if (!UPGRADES.some((u) => u.group === 'product' && level(s, u.id))) return at(9, { title: 'Improve your product', text: 'A better product makes every sale worth more.', how: 'Level up → Onboarding flow.' }, 'ty-tab-level')
  const i = EARN_GOALS.findIndex((v) => s.earned < v)
  if (i >= 0) return at(2 + FIRST_STEPS + i, { title: `Earn ${money(EARN_GOALS[i]!)}`, text: 'Sell, then buy the next home, office and hires: each makes the next sale bigger.', how: `${money(s.earned)} earned so far`, progress: { have: Math.floor(s.earned), need: EARN_GOALS[i]!, label: `${money(s.earned)} of ${money(EARN_GOALS[i]!)}` } }, 'ty-best')
  return at(GOALS - 1, { title: 'Make as much money as possible', text: 'You are one of the richest founders in Dallas.', how: `Net worth ${money(c.cash + (c.valuation ?? 0) * (stakeOf(c) / 100))}` })
}

// ---------------------------------------------------------------- the clock

let lastPush = 0

function tick(w: World, now: number): void {
  const seen = new Set<string>()
  const pushNow = now - lastPush >= 1000
  if (pushNow) lastPush = now
  for (const id of w.online.keys()) {
    const p = w.players.get(id)
    const c = p ? w.company(p) : null
    if (!c || seen.has(c.id) || c.stage === 'dead') continue
    seen.add(c.id)
    const s = st(c)
    if (!s.site) continue
    const dt = Math.min(MAX_STEP_S, Math.max(0, (now - s.lastAt) / 1000))
    if (dt <= 0) continue
    accrue(w, c, dt, now)
    w.saveCompany(c)
    if (pushNow) push(w, c, now)
  }
}

/** Back after a while: a quarter of what the site would have earned, for up to eight hours. */
function joined(w: World, p: Player): void {
  const c = w.company(p)
  if (!c) return
  const s = st(c)
  const now = Date.now()
  if (s.site) {
    const away = Math.min(AWAY_MAX_S, Math.max(0, (now - s.lastAt) / 1000))
    if (away > 60) {
      const earned = accrue(w, c, away, now, AWAY_SHARE + effectsOf(s.upgrades).away)
      if (earned >= 1) {
        moneyNote(w, c, earned, 'While you were away')
        w.toast(p, `While you were away, ${c.name} earned ${money(earned)}.`, 'good')
      }
    } else s.lastAt = now
    w.saveCompany(c)
  }
  push(w, c, now)
}

registerModule({
  name: 'tycoon',
  actions: { tycoon_view: view, tycoon_site: buildSite, tycoon_channel: buyChannel, tycoon_upgrade: buyUpgrade, tycoon_sell_open: sellOpen, tycoon_sell: sell, tycoon_pitch: pitch },
  guard(_ctx, action) {
    // Selling and pitching work from anywhere, even in a cell or a hospital bed.
    return action.startsWith('tycoon_') ? 'allow' : undefined
  },
  tick,
  joined,
  objective,
  // Making money is the game: its objective comes before every story chain.
  objectivePriority: 10,
})

