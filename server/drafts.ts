// Ready-made words for every box that asks the player to write: a post, a reply, a first DM, a
// partnership pitch, a launch, an ad, a YC application, what to build, an errand, a plan, a
// lawsuit, a hack. The model writes four in one short call (thinking off, few tokens) from the
// company's TRUE numbers; the rules write them when it is away, over budget or wrong, and alone
// for hacks, cons, suits, court arguments and Slack small talk. The player taps one, or picks
// "Other…" and types.

import { hashStr, money, rng } from '../src/engine/math'
import type { Company, Player } from '../src/shared/model'
import { archetypeOf } from '../src/worlds/sf/archetypes'
import type { NpcProfile } from '../src/worlds/sf/npcs'
import { personFromKey } from '../src/worlds/sf/people'
import { contactProfile } from './contacts'
import { HACK_TARGETS } from './crime'
import { askWith, honestChoices } from './fta-ai'
import { type Args, aiOk, cf, ok, type Result, store, str } from './fta-core'
import { CHANNELS } from './marketing'
import { dmThread } from './social'
import { asLines, companyFacts, fillChoices, trueNumbers } from './prompts'
import type { Session, World } from './world'

export const DRAFT_KINDS = ['x_post', 'x_reply', 'dm', 'rival_pitch', 'launch', 'campaign', 'yc_app', 'build', 'delegate', 'slack', 'plan', 'sue', 'lawsuit', 'hack', 'con'] as const
export type DraftKind = (typeof DRAFT_KINDS)[number]

/** Each box's length limits, so a tapped option always goes through. */
const LIMITS: Record<DraftKind, [number, number]> = {
  x_post: [3, 280],
  x_reply: [1, 280],
  dm: [2, 300],
  rival_pitch: [15, 500],
  launch: [20, 400],
  campaign: [8, 400],
  yc_app: [40, 600],
  build: [6, 160],
  delegate: [6, 160],
  slack: [2, 200],
  plan: [15, 400],
  sue: [5, 200],
  lawsuit: [20, 400],
  hack: [12, 200],
  con: [12, 200],
}

/** Output tokens for the model's options, by kind: enough for four, never a long essay. */
const TOKENS: Partial<Record<DraftKind, number>> = { x_post: 360, yc_app: 480, plan: 360, rival_pitch: 360 }

/** Kinds the rules alone write: crime and court (where the model's words could be a how-to or a lie), and Slack small talk. */
const RULES_ONLY = new Set<DraftKind>(['sue', 'lawsuit', 'hack', 'con', 'slack'])

interface Ctx {
  w: World
  p: Player
  c: Company | null
  a: Args
  r: ReturnType<typeof rng>
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const first = (name: string) => name.split(' ')[0]!
const buyerOf = (c: Company | null) => c?.thesis.idealCustomer ?? 'the people who need it'
const latest = (w: World) => [...w.news].reverse().find((n) => n.kind !== 'jail')?.text

const SF_LINES = [
  'The heat rolled in at 4pm and my productivity rolled out with it.',
  'Every founder in Uptown is building an agent for something.',
  'Overheard at Bennett’s Coffee: "we’re pre-revenue but post-vibes."',
  'If your demo needs a disclaimer, it isn’t ready.',
  'Took a Waymo two blocks to a meeting. No regrets.',
  'Hot take: your startup doesn’t need a Series A, it needs customers.',
]

function person(x: Ctx): NpcProfile | null {
  const key = str(x.a.key, 120)
  return key ? (personFromKey(key) ?? contactProfile(x.w, x.p, key)) : null
}

/** The rules' four, by kind: specific to the company, true numbers only. */
function rules(kind: DraftKind, x: Ctx): string[] {
  const { w, c, a, r } = x
  const name = c?.name ?? 'my startup'
  const buyer = buyerOf(c)
  switch (kind) {
    case 'x_post': {
      const news = latest(w)
      const asCo = str(a.as, 10) === 'company' && c
      return [
        c ? (asCo ? `${c.name}: ${c.oneLiner}. Built for ${buyer}. DMs open.` : `Building ${c.name}: ${c.oneLiner}. If you’re ${buyer}, my DMs are open.`) : 'Just landed in Dallas with an idea and a carry-on. Who should I meet?',
        c && c.users > 0 ? `${c.name} just passed ${c.users.toLocaleString('en-US')} users. Thank you, Dallas.` : c ? `Shipping ${c.name} before the fog lifts. Who wants early access?` : r.pick(SF_LINES),
        news ? `${news}. Wild week in Dallas.` : r.pick(SF_LINES),
        c ? `${cap(c.thesis.pitchHook.replace(/[.!?]+$/, ''))}. That’s the whole pitch.` : r.pick(SF_LINES),
      ]
    }
    case 'x_reply': {
      const post = store(w).posts.find((q) => q.id === str(a.post, 20))
      return [r.pick(['This is the way.', 'Saving this for later.', 'Underrated take.']), r.pick(['Counterpoint: no.', 'Respectfully, ratio.', 'Source?']), c ? `We see the same thing at ${c.name}.` : 'Same energy here.', post && post.author.kind !== 'player' ? `@${post.author.handle} coffee this week?` : 'Coffee this week?']
    }
    case 'dm': {
      const n = person(x)
      const them = n ? first(n.name) : 'there'
      if (n?.investor) return [`Hi ${them}, I’m building ${name}: ${c?.oneLiner ?? 'something new'}. Coffee this week?`, `${them}, would you take a 15-minute look at ${name}? It’s for ${buyer}.`, `Saw you invest in ${n.industry}. Can I show you what we’re building?`, 'Big fan of your checks. Can I buy you a cortado?']
      if (n?.hire?.open) return [`Hi ${them}! We’re hiring at ${name}. Want to hear about it?`, `${them}, you’d be early at ${name}. Coffee to talk about joining?`, 'Saw you’re open to work. What are you looking for next?', 'We pay in cash, equity and very good snacks. Interested?']
      if (n?.buyer?.decider) return [`Hi ${them}, does ${n.buyer.pain} eat your week too?`, `${them}, ${name} is built for people like you. Could I show you in 10 minutes?`, 'Quick question about how your team handles this today?', 'Coffee on me if you’ll tell me what’s broken at work.']
      return [`Hey ${them}! Good to connect. Coffee sometime?`, `Hi ${them}, I’m building ${name}. Who should I talk to?`, 'Loved your profile. What are you working on?', 'Fellow San Franciscan here. Any tips for a new founder?']
    }
    case 'rival_pitch': {
      const other = w.companies.get(str(a.rival, 40))
      const o = other?.name ?? 'your company'
      return [`Let’s bundle ${name} with ${o}: your users get us free for a month, we both grow.`, `Refer your customers who need ${c?.oneLiner.toLowerCase() ?? 'this'} to us, and we’ll send ours to ${o}.`, `Co-host a demo night with ${o} at a the Deep Ellum bar: twice the crowd, half the bar tab.`, `Integrate ${name} into ${o} and split the revenue it brings in.`]
    }
    case 'launch':
      if (!c) return []
      return [`${c.name}: ${c.oneLiner}. Built for ${buyer}. Try it today.`, `Meet ${c.name}. ${cap(c.thesis.pitchHook)}`, c.users > 0 ? `${c.name} is live and ${c.users.toLocaleString('en-US')} people already use it. ${c.oneLiner}.` : `We built ${c.name} because ${buyer} deserve better. ${c.oneLiner}.`, `${c.name}: ${c.oneLiner}. Made in Dallas, fueled by Ascension Coffee.`]
    case 'campaign': {
      if (!c) return []
      const ch = str(a.channel, 30)
      if (ch === 'billboard_101') return [`${c.name}. ${c.oneLiner}.`, `Stuck in traffic? ${c.name} isn’t.`, `${cap(buyer)}: meet ${c.name}.`, `Your competitors already use ${c.name}. Probably.`]
      if (ch === 'podcast') return [`This episode is brought to you by ${c.name}: ${c.oneLiner}.`, `Hosts love ${c.name}. ${cap(buyer)} love it more.`, `${c.name}: ${c.oneLiner}. Use code Dallas for a month free.`, `Before the next AGI argument: ${c.name}, built for ${buyer}.`]
      if (ch === 'guerrilla') return [`Chalk ${c.name}’s logo down Bishop Arts Ave.`, `A mascot handing out ${c.name} stickers at the Dallas Farmers Market.`, `Free coffee in Uptown for anyone who tries ${c.name}.`, `A sign on Market St: “${c.oneLiner}.”`]
      return [`${c.name}: ${c.oneLiner}. Try it free.`, `${cap(buyer)}, stop doing it the hard way. ${c.name}.`, `${c.thesis.pitchHook}`, `The tool ${buyer} keep quiet about: ${c.name}.`]
    }
    case 'yc_app': {
      if (!c) return []
      const n = c.founders.length + c.employees.length
      const team = n === 1 ? 'Solo founder' : `Team of ${n}`
      const all = n === 1 ? 'Just me, all in' : `${n} of us, all in`
      const traction = c.users || c.customers ? `${c.users.toLocaleString('en-US')} users, ${c.customers} paying customers, ${money(c.mrr)} MRR` : 'pre-launch, no users yet'
      return [
        `${c.name}: ${c.oneLiner}. For ${buyer}, at ${money(c.thesis.price)} a month. Traction: ${traction}. ${team}.`,
        `We’re building ${c.name} because ${buyer} still do this by hand. ${c.oneLiner}. ${cap(traction)}. We move fast and ship weekly.`,
        `${c.name} sells to ${buyer} at ${money(c.thesis.price)} a month. ${cap(traction)}. ${all}, in Dallas.`,
      ]
    }
    case 'build': {
      if (!c) return []
      const st = cf(w, c).product
      const bugs = [...st.bugs].sort((x1, x2) => x2.severity - x1.severity).slice(0, 2).map((b) => `Fix ${b.title.replace(/^fix\s+/i, '')}`)
      const has = (f: string) => st.features.some((q) => q.name.toLowerCase().includes(f))
      const ideas = [
        c.product.version < 1 ? `Build the first version: ${c.oneLiner}` : '',
        !has('checkout') && !has('stripe') ? 'Add Stripe checkout' : '',
        !has('onboarding') ? 'Make onboarding one screen' : '',
        `A dashboard for ${buyer.split(' ').slice(0, 4).join(' ')}`,
        'Make it twice as fast',
        'Add an invite-your-team button',
      ].filter(Boolean)
      return [...bugs, ...ideas].slice(0, 4)
    }
    case 'delegate': {
      if (!c) return []
      const e = c.employees.find((q) => q.key === str(a.employee, 120))
      const arch = archetypeOf(c.archetype)
      const venue = (arch.venues[0] ?? 'cafe').replace(/_/g, ' ')
      const role = (arch.roles[0] ?? 'customer').replace(/_/g, ' ')
      const job = `${e?.role ?? ''} ${e?.title ?? ''}`.toLowerCase()
      if (/engineer|develop|design|product/.test(job)) return ['Fix the worst open bug and ship it', 'Build Stripe checkout', `Research what ${buyer} complain about`, 'Make onboarding one screen']
      if (/market|growth|brand|content|community/.test(job)) return [`Post about ${c.name} on X`, 'Run a guerrilla stunt in Bishop Arts', `Find ${buyer} at a ${venue}`, 'Run X ads for a week']
      if (/recruit|people|talent/.test(job)) return ['Recruit an engineer', 'Recruit a salesperson', 'Find a designer at a Uptown cafe', 'Talk to students at Concordia']
      return [`Sell to three ${venue} ${role}s`, `Find two ${role}s who would pilot it`, `Talk to ${buyer}`, `Research what ${buyer} pay for today`]
    }
    case 'slack':
      return ['How’s it going?', 'What do you need from me?', 'Great work this week.', 'Anything blocking you?']
    case 'plan': {
      if (!c) return []
      const f = str(a.focus, 20) || 'product'
      const by: Record<string, string[]> = {
        product: [`Ship v${c.product.version + 1} by Friday: fix the top bugs, then one feature ${buyer} asked for.`, 'Everyone pairs on onboarding until a new user gets value in five minutes.'],
        sales: [`Each founder books five calls with ${buyer} this week. Success: two paid pilots by Friday.`, `Close the warmest leads first; nobody builds anything a customer didn’t ask for.`],
        marketing: [`One post a day on X, one stunt in Bishop Arts, and a launch when v${Math.max(1, c.product.version)} ships.`, `Find where ${buyer} hang out online and show up there every day.`],
        fundraising: [`Meet ten investors in Uptown with our real numbers: ${c.users.toLocaleString('en-US')} users, ${money(c.mrr)} MRR.`, 'Warm intros only. Pitch deck done by Wednesday, first meetings Thursday.'],
        hiring: ['Hire one engineer this week. Founders run every interview, offers go out the same day.', 'Post the role on LinkedIn and ask every contact for one referral.'],
      }
      return [...(by[f] ?? by.product!), 'Talk to customers every day, ship every day, and write down what we learn.']
    }
    case 'sue':
      return ['They copied our product', 'They poached our engineers', 'They trashed us on X with lies', 'They stole our customer list']
    case 'lawsuit': {
      const ours = c?.lawsuits.find((l) => l.status === 'filed')
      const plaintiff = ours?.ours === 'plaintiff'
      return plaintiff
        ? [`They copied our work, Your Honor, and the timeline proves we had it first.`, `Our customers left for them the week they launched the same thing. That’s no coincidence.`, `We only want what ${ours?.defendant ?? 'they'} took from us. Nothing more.`]
        : [`We built this ourselves, Your Honor. Our changelog shows every step.`, `Competition isn’t a crime. Customers chose us because we’re better.`, `This suit is a stunt to slow us down. There’s no evidence of any wrongdoing.`]
    }
    case 'hack': {
      // Game terms only, never a how-to.
      const t = (HACK_TARGETS.find((q) => q.id === str(a.target, 30))?.name ?? 'target').toLowerCase()
      return [`Pose as the IT contractor sent to fix the ${t}`, `Wait for the lunch rush and work the ${t} while nobody looks`, `Use the kit’s oldest trick on the ${t}, quietly`, 'Walk in with a clipboard, a lanyard and total confidence']
    }
    case 'con':
      return ['“Hey, I think I left my laptop charger in your lobby…”', '“I’m the new hire, they told me to grab a badge from you.”', '“Your boss asked me to drop these files upstairs. Mind?”', '“I’m doing the fire inspection. Just need to get in quickly.”']
  }
}

/** What the model is asked for, by kind. Null: the rules alone. */
function brief(kind: DraftKind, x: Ctx): string | null {
  const { w, p, c, a } = x
  const facts = companyFacts(c)
  switch (kind) {
    case 'x_post': {
      const asCo = str(a.as, 10) === 'company' && c
      const news = w.news.slice(-5).map((n) => n.text).join(' | ')
      return `Write 4 posts on X for ${asCo ? `${c!.name}'s company account` : `${p.name}, a founder`}, each under 240 characters: one about the product, one Dallas founder life, one hot take, one reacting to a headline (${news || 'a quiet day'}). Funny, specific, never cringe. No hashtags.\n\n${facts}`
    }
    case 'x_reply': {
      const post = store(w).posts.find((q) => q.id === str(a.post, 20))
      if (!post) return null
      return `Write 4 replies ${p.name} could post to this on X, each under 160 characters, each a different tone (agree, push back, joke, a plug or an ask): @${post.author.handle} wrote: "${post.text}"\n\n${facts}`
    }
    case 'dm': {
      const n = person(x)
      if (!n) return null
      const so = dmThread(w, p, str(a.key, 120)).slice(-4)
      if (so.length) return `Write 4 messages ${p.name} could send next to ${n.name}, ${n.title}, each under 200 characters and each a different move (push for what they want, ask, offer, joke). The conversation so far:\n${so.map((m) => `${m.from === 'you' ? p.name : n.name}: ${m.text}`).join('\n')}\n\n${facts}`
      return `Write 4 opening DMs ${p.name} could send to ${n.name}, ${n.title}${n.investor ? ` (an investor, checks ${money(n.investor.check[0])}-${money(n.investor.check[1])})` : ''}${n.hire?.open ? ' (open to a new job)' : ''}${n.buyer?.decider ? ` (could buy; their pain: ${n.buyer.pain})` : ''}, each under 200 characters: friendly, specific to them, each wanting something different (a coffee, a deal, advice, a hire).\n\n${facts}`
    }
    case 'rival_pitch': {
      const o = w.companies.get(str(a.rival, 40))
      if (!o || !c) return null
      return `Write 4 partnership pitches from ${c.name} to ${o.name} ("${o.oneLiner}"), each one or two sentences: what they'd do together and why both win.\n\n${facts}`
    }
    case 'launch':
      return c ? `Write 4 Product Hunt launch blurbs for ${c.name}, each 1-2 sentences: who it's for and what it does, one funny.\n\n${facts}` : null
    case 'campaign': {
      const ch = CHANNELS.find((q) => q.id === str(a.channel, 30))
      return c && ch ? `Write 4 creatives for a ${ch.name} campaign (${ch.blurb}), each under 160 characters, made for that channel and for who buys this.\n\n${facts}` : null
    }
    case 'yc_app':
      return c ? `Write 3 short Y Combinator applications for ${c.name} (2-3 sentences each, under 450 characters): what it is, who for, traction, why this team. Use ONLY the true numbers below; if there are no users, say so.\n\n${facts}` : null
    case 'build': {
      if (!c) return null
      const st = cf(w, c).product
      return `Write 4 requests ${p.name} could type into Claude Code next, each under 80 characters, like "Add Stripe checkout" or "Fix the login bug": what this product most needs now. Shipped: ${st.features.map((f) => f.name).join(', ') || 'nothing yet'}. Open bugs: ${st.bugs.map((b) => b.title).join(', ') || 'none'}.\n\n${facts}`
    }
    case 'delegate': {
      const e = c?.employees.find((q) => q.key === str(a.employee, 120))
      if (!c || !e) return null
      return `Write 4 errands ${p.name} could give ${e.name}, ${e.title}, each under 70 characters, in plain words like "sell to three cafes in Bishop Arts" or "recruit an engineer": real places in Dallas, what this company needs now.\n\n${facts}`
    }
    case 'plan':
      return c ? `Write 3 plans for this week's ${str(a.focus, 20) || 'product'} focus at ${c.name}, each 1-2 sentences: priorities, owners, what success looks like by Friday, grounded in the true numbers.\n\n${facts}` : null
    default:
      return null
  }
}

const SCHEMA = { type: 'object' as const, properties: { options: { type: 'array', items: { type: 'string' }, description: 'The options, each complete and ready to send as is.' } }, required: ['options'] }

/** Options for one box. Model first (one short call), rules to fill; every one fits the box. */
export async function drafts(w: World, s: Session | undefined, p: Player, a: Args): Promise<Result> {
  const kind = str(a.for, 20) as DraftKind
  if (!DRAFT_KINDS.includes(kind)) return ok(undefined, { options: [], model: null })
  const c = w.company(p)
  const x: Ctx = { w, p, c, a, r: rng(hashStr(`${p.id}|${kind}|${Math.floor(Date.now() / 60_000)}`)) }
  const [min, max] = LIMITS[kind]
  const fits = (o: string) => o.length >= min && o.length <= max
  const rule = rules(kind, x).filter(fits)
  const ask = RULES_ONLY.has(kind) ? null : brief(kind, x)
  let model: string | null = null
  let theirs: string[] = []
  if (ask && aiOk(s, p)) {
    const out = await askWith<{ options?: unknown }>(`${ask}\n\nWrite in the player's own voice, first person where it fits. Never invent a figure: any number must be one of the true numbers above.`, [], '(Write the options.)', { name: 'options', description: 'Ready-to-send options.', schema: SCHEMA }, { maxTokens: TOKENS[kind] ?? 300, temperature: 0.95 })
    theirs = honestChoices(asLines(out.data?.options, max), trueNumbers(c)).filter(fits)
    if (theirs.length) model = out.model
  }
  return ok(undefined, { options: fillChoices(theirs, rule), model })
}
