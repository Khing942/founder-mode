// Marketing campaigns: a channel (X ads, LinkedIn ads, a billboard on I-35, a Product Hunt
// launch, a podcast, a guerrilla stunt), a budget and the creative. The model judges the
// creative; the rules turn it into users, leads and hype by how well the channel fits who the
// company sells to, at once, plus a few days of paid reach for the daily sim.

import { money } from '../src/engine/math'
import { worldTime } from '../src/shared/clock'
import type { CampaignResult, Channel } from '../src/shared/fta'
import type { Player, Thesis } from '../src/shared/model'
import { ECON } from '../src/worlds/sf/economy'
import { asList, asNum, ask, asStr, textScore } from './fta-ai'
import { type Args, aiOk, cf, clamp, fail, num, ok, pushCompany, type Result, saveCf, str, uid } from './fta-core'
import { addLeads, isBusiness } from './fta-leads'
import { stuntHeat } from './crime'
import { companyPost } from './social'
import type { Session, World } from './world'

type Fit = Record<Thesis['customer'], number>

interface ChannelDef extends Channel {
  fit: Fit
  /** How many days of paid reach it leaves behind. */
  days: number
  hype: number
}

export const CHANNELS: ChannelDef[] = [
  { id: 'x_ads', name: 'X ads', min: 500, max: 50_000, blurb: 'Promoted posts on the timeline. Cheap reach, fickle crowd.', fit: { consumer: 1, developer: 0.9, smb: 0.5, enterprise: 0.25, government: 0.1 }, days: 5, hype: 1 },
  { id: 'linkedin_ads', name: 'LinkedIn ads', min: 1000, max: 80_000, blurb: 'Sponsored posts to job titles. Where B2B buyers scroll.', fit: { enterprise: 1, smb: 0.8, government: 0.5, developer: 0.4, consumer: 0.2 }, days: 7, hype: 0.6 },
  { id: 'billboard_101', name: 'Billboard on I-35', min: 20_000, max: 120_000, blurb: 'Two weeks in front of every commuter heading to the Peninsula.', fit: { developer: 0.9, enterprise: 0.8, consumer: 0.8, smb: 0.4, government: 0.3 }, days: 14, hype: 2.2 },
  { id: 'product_hunt', name: 'Product Hunt launch', min: 0, max: 5000, blurb: 'One shot per release. Budget buys a hunter and a launch video.', fit: { developer: 1, consumer: 0.8, smb: 0.5, enterprise: 0.3, government: 0.1 }, days: 3, hype: 2 },
  { id: 'podcast', name: 'Podcast sponsorship', min: 2000, max: 40_000, blurb: 'A host reads your ad between two founders arguing about AGI.', fit: { developer: 0.8, smb: 0.7, enterprise: 0.7, consumer: 0.6, government: 0.3 }, days: 7, hype: 1 },
  { id: 'guerrilla', name: 'Guerrilla stunt', min: 200, max: 10_000, blurb: 'Chalk, stickers, a mascot on Market St. DPD may have notes.', fit: { consumer: 0.9, developer: 0.7, smb: 0.5, enterprise: 0.4, government: 0.2 }, days: 2, hype: 1.6 },
]

export const channelsView = (): Channel[] => CHANNELS.map(({ id, name, min, max, blurb }) => ({ id, name, min, max, blurb }))

interface Judged {
  score: number
  headline: string
  reactions: string[]
}

/** Runs a campaign paid by the company. `by`: an employee running it on an errand (no model call). */
export async function runCampaign(w: World, s: Session | undefined, p: Player, args: Args, by?: { name: string; marketing: number }): Promise<Result> {
  const c = w.company(p)
  if (!c) return fail('Start a company first.')
  if (c.stage === 'dead') return fail(`${c.name} has shut down.`)
  const ch = CHANNELS.find((x) => x.id === str(args.channel, 30))
  if (!ch) return fail('Pick a channel.')
  const budget = Math.round(clamp(num(args.budget) || ch.min, ch.min, ch.max))
  const text = str(args.text, 400)
  if (text.length < 8) return fail('What does the campaign say?')
  if (c.cash < budget) return fail(`${c.name} only has ${money(c.cash)}.`)
  const st = cf(w, c)
  const now = Date.now()
  const day = worldTime(now).day
  if (ch.id === 'product_hunt') {
    if (c.product.version < 1) return fail('Build a first version in Claude Code before you launch on Product Hunt.')
    if (st.launches.includes(st.product.release)) return fail(`You already launched ${st.product.release} on Product Hunt. Ship a new release first.`)
  }
  const judged =
    !by && aiOk(s, p)
      ? await ask<Judged>(
          `You are a skeptical growth marketer judging a ${ch.name} campaign for ${c.name}, "${c.oneLiner}" (sells to ${c.thesis.customer}, ${c.product.launched ? `launched, quality ${Math.round(c.product.quality)}/100` : 'not launched yet'}). Budget ${money(budget)}. Score how well this creative would work on this channel for this audience.`,
          [],
          text,
          { name: 'judge', description: 'Your read of the campaign.', schema: { type: 'object', properties: { score: { type: 'integer', description: '0..100' }, headline: { type: 'string', description: 'A short, funny result line.' }, reactions: { type: 'array', items: { type: 'string' }, description: '2-3 reactions from people who saw it.' } }, required: ['score', 'headline', 'reactions'] } },
          { maxTokens: 300 },
        )
      : null
  const score = judged ? Math.round(asNum(judged.score, 0, 100, 50)) : textScore(text, by ? by.marketing / 10 : 0)
  // While the judge read it, a cofounder may have spent the money or launched this release.
  if (c.cash < budget) return fail(`${c.name} only has ${money(c.cash)}.`)
  if (ch.id === 'product_hunt' && st.launches.includes(st.product.release)) return fail(`You already launched ${st.product.release} on Product Hunt.`)
  c.cash -= budget
  pushCompany(w, c, { k: 'money', delta: -budget, reason: `${ch.name} campaign` })
  const fit = ch.fit[c.thesis.customer] ?? 0.5
  const q = 0.5 + c.product.quality / 100
  const variance = 0.75 + Math.random() * 0.5
  const effect = ((budget + (ch.id === 'product_hunt' ? 2000 : 0)) / 1000) ** 0.85 * fit * (score / 60) ** 1.5 * q * variance
  const launched = c.product.launched || ch.id === 'product_hunt'
  let users = 0
  let leads = 0
  if (ch.id === 'product_hunt' && !c.product.launched) {
    c.product.launched = true
    c.product.launchDay = day
    if (c.stage === 'building') c.stage = 'launched'
  }
  const M = ECON.marketing
  if (launched && !isBusiness(c)) users = Math.round(effect * M.usersPerEffect)
  else leads = Math.round(clamp(effect * M.leadsPerEffect * (launched ? 1 : 0.67), 0, M.leadCap))
  if (users) c.users += users
  if (leads) addLeads(w, c, leads, ch.name)
  const hype = Math.round(clamp((score / 12) * fit * ch.hype + Math.log10(budget + 10) / 2, 0, 18) * 10) / 10
  c.hype = clamp(c.hype + hype, 0, 100)
  if (launched) c.marketing = { budget: 0, reach: Math.max(c.marketing.until >= day ? c.marketing.reach : 0, Math.round(effect * 40)), until: day + ch.days }
  if (ch.id === 'product_hunt') {
    st.launches.push(st.product.release)
    c.reputation = clamp(c.reputation + score / 12, 0, 100)
    companyPost(w, c, `We just launched ${c.name} ${st.product.release} on Product Hunt: ${text.slice(0, 180)}`)
  }
  const headline = asStr(judged?.headline, 140) || (score > 65 ? 'It landed.' : score > 40 ? 'Some people noticed.' : 'Crickets.')
  const reactions = judged ? asList(judged.reactions, 3, 140) : score > 60 ? ['ok this is clever', 'signed up'] : ['what is this for?']
  const result: CampaignResult = { id: uid(), channel: ch.id, budget, text, score, headline, users, leads, hype, reactions, at: now }
  st.campaigns.push(result)
  if (st.campaigns.length > 20) st.campaigns.shift()
  const gain = [users ? `+${users} users` : '', leads ? `+${leads} ${launched ? 'leads' : 'waitlist leads'}` : '', `+${hype} hype`].filter(Boolean).join(', ')
  c.log.push({ day, text: `${ch.name} (${money(budget)}${by ? `, run by ${by.name}` : ''}): ${headline} ${gain}.` })
  if (ch.id === 'billboard_101') w.addNews(`${c.name} puts up a billboard on I-35: "${text.slice(0, 60)}"`, 'world')
  if (ch.id === 'product_hunt') w.addNews(`${c.name} launches ${st.product.release} on Product Hunt: ${headline}`, 'launch')
  let note = ''
  if (ch.id === 'guerrilla' && Math.random() < 0.35 + budget / 40_000) {
    stuntHeat(w, p, 3 + Math.round(budget / 2000))
    note = ' DPD noticed the stunt.'
  }
  p.xp.marketing += Math.round(20 + score / 4)
  saveCf(w, c)
  w.saveCompany(c)
  w.sendCompany(c)
  w.savePlayer(p)
  w.sendMe(p)
  return ok(`${headline} ${gain}.${note}`, result)
}
