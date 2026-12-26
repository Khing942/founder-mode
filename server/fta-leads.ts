// Leads and candidates: people a campaign, an employee's errand, a hack or a DM turned up for
// the company. Leads close into customers over game hours, faster with a better product; the
// founders can also talk to any of them (their keys resolve to the same person everywhere).

import { rng } from '../src/engine/math'
import { GAME_DAY_MS, GAME_HOUR_MS, worldTime } from '../src/shared/clock'
import type { Candidate, Lead } from '../src/shared/fta'
import type { Company, Employee } from '../src/shared/model'
import { generateNpc, HIRE_LEVELS, type HireLevel, type HireTerms, type NpcProfile } from '../src/worlds/sf/npcs'
import { personFromKey } from '../src/worlds/sf/people'
import { applyDeal, dealId } from '../src/worlds/sf/sim'
import { cf, type CompanyFta, pushCompany, saveCf, uid } from './fta-core'
import type { World } from './world'

const MAX_LEADS = 40
/** Leads go cold after this many game days. */
const LEAD_DAYS = 3

export const isBusiness = (c: Company) => c.thesis.customer !== 'consumer' && c.thesis.customer !== 'developer'

/** Monthly value of one customer of this company. */
export function leadValue(c: Company, seed: string): number {
  const r = rng(`${seed}|value`)
  return Math.max(5, Math.round(c.thesis.price * (isBusiness(c) ? r.range(0.6, 1.6) : r.range(1, 4))))
}

/** Adds `n` new people to the company's leads; returns them. */
export function addLeads(w: World, c: Company, n: number, from: string, kind: Lead['kind'] = 'customer', role = 'customer'): Lead[] {
  const st = cf(w, c)
  const out: Lead[] = []
  for (let i = 0; i < n; i++) {
    const key = `ag|${uid()}|${i}|${kind === 'investor' ? 'investor' : role.replace(/[^a-z_]/g, '') || 'customer'}`
    const npc = personFromKey(key)!
    const lead: Lead = { key, name: npc.name, title: npc.title, kind, value: kind === 'investor' ? (npc.investor?.check[1] ?? 50_000) : leadValue(c, key), stage: 'lead', from, at: Date.now() }
    st.leads.push(lead)
    out.push(lead)
  }
  trimLeads(st)
  c.pipeline = st.leads.filter((l) => l.stage === 'lead' && l.kind === 'customer').length
  saveCf(w, c)
  pushLeads(w, c)
  return out
}

function trimLeads(st: CompanyFta): void {
  if (st.leads.length <= MAX_LEADS) return
  const keep = st.leads.filter((l) => l.stage === 'lead').slice(-MAX_LEADS)
  st.leads = [...st.leads.filter((l) => l.stage !== 'lead').slice(-(MAX_LEADS - keep.length)), ...keep].slice(-MAX_LEADS)
}

export function pushLeads(w: World, c: Company): void {
  const st = cf(w, c)
  pushCompany(w, c, { k: 'leads', leads: st.leads, candidates: st.candidates })
}

/** Closes a lead as a customer: the money goes through the same deal rules as a handshake. */
export function winLead(w: World, c: Company, lead: Lead, by: string): string {
  lead.stage = 'won'
  const line = applyDeal(c, { id: dealId(), kind: 'buy', from: { key: lead.key, name: lead.name, role: lead.title }, amount: lead.value, terms: 0, note: `Closed by ${by}`, expires: 0 }, worldTime(Date.now()).day)
  c.log.push({ day: worldTime(Date.now()).day, text: `${line} (${by})` })
  c.pipeline = cf(w, c).leads.filter((l) => l.stage === 'lead' && l.kind === 'customer').length
  pushCompany(w, c, { k: 'cheer', kind: 'deal', title: 'Customer signed', sub: lead.name, amount: lead.value })
  return line
}

/** Once a game hour: some open leads close (a launched, better product closes more), old ones go cold. */
export function leadsHour(w: World, c: Company): void {
  const st = cf(w, c)
  if (!st.leads.some((l) => l.stage === 'lead')) return
  const r = rng(`${c.id}|leads|${Math.floor(Date.now() / GAME_HOUR_MS)}`)
  const q = c.product.quality / 100
  let changed = false
  for (const l of st.leads) {
    if (l.stage !== 'lead' || l.kind !== 'customer') continue
    if (Date.now() - l.at > LEAD_DAYS * GAME_DAY_MS) {
      l.stage = 'lost'
      changed = true
      continue
    }
    if (!c.product.launched) continue
    if (r.chance(0.015 + q * 0.03)) {
      const line = winLead(w, c, l, 'inbound')
      for (const f of c.founders) {
        const fp = w.players.get(f)
        if (fp) w.toast(fp, line, 'good')
      }
      changed = true
    }
  }
  if (changed) {
    saveCf(w, c)
    w.saveCompany(c)
    w.sendCompany(c)
    pushLeads(w, c)
  }
}

// ---------------------------------------------------------------- candidates and hiring

const TITLES: Record<string, string> = { engineer: 'Founding Engineer', designer: 'Founding Designer', sales: 'Account Executive', marketing: 'Head of Growth', ops: 'Operations Lead', product: 'Product Manager' }
const MAIN: Record<string, keyof Employee['skills']> = { engineer: 'engineering', designer: 'design', sales: 'sales', marketing: 'marketing', ops: 'finance', product: 'product' }

/** The job someone would take, from a role word. */
export function asRole(role: string): string {
  const r = role.toLowerCase()
  if (/design/.test(r)) return 'designer'
  if (/sales|seller|ae\b|account/.test(r)) return 'sales'
  if (/market|growth|social|content/.test(r)) return 'marketing'
  if (/ops|operation|finance|admin/.test(r)) return 'ops'
  if (/product|pm\b/.test(r)) return 'product'
  return 'engineer'
}

/** Equity a hire expects, in percent: interns and contractors little, seniors more. */
export function equityAsk(h: HireTerms | null | undefined, seniority: number): number {
  const base: Partial<Record<HireLevel, number>> = { intern: 0, contractor: 0.05, bootcamp: 0.15, new_grad: 0.25, junior: 0.3, mid: 0.5, senior: 0.8, staff: 1.2 }
  return Math.round((h?.level ? (base[h.level] ?? 0.3) : 0.2 + seniority * 0.25) * 100) / 100
}

export function candidateFrom(npc: NpcProfile, as: string, from: string, premium = 1): Candidate {
  const h = npc.hire
  const hourly = h?.hourly ? Math.round(h.hourly * premium) : undefined
  const salary = hourly ? hourly * (h!.hours ?? 40) * 52 : Math.round(((h?.salary ?? 120_000) * premium) / 1000) * 1000
  return { key: npc.key, name: npc.name, title: npc.title, as, salary, equity: equityAsk(h, npc.seniority), look: npc.look, from, at: Date.now(), ...(h?.level ? { level: HIRE_LEVELS[h.level].label } : {}), ...(hourly ? { hourly, hours: h!.hours } : {}) }
}

/**
 * What a company's story is worth to a candidate, as a share of the salary they'd give up:
 * Y Combinator, money raised, a launched product with users, hype. At most 20%.
 */
export function storyDiscount(c: Company): number {
  const yc = c.rounds.some((r) => r.investors.includes('Y Combinator')) ? 0.06 : 0
  const raised = Math.min(0.06, Math.log10(1 + c.raised / 100_000) * 0.03)
  const traction = (c.product.launched ? 0.02 : 0) + Math.min(0.04, c.users / 25_000 + c.mrr / 250_000)
  const hype = (Math.max(0, Math.min(100, c.hype)) / 100) * 0.04
  return Math.round(Math.min(0.2, yc + raised + traction + hype) * 1000) / 1000
}

/** Salary given up for equity above what they asked: their taste for it times 6% a point, at most 30%. */
export const equityDiscount = (taste: number, asked: number, offered: number) => Math.round(Math.max(0, Math.min(0.3, (offered - asked) * taste * 0.06)) * 1000) / 1000

/** Levels a company can afford to hire now, with a month of pay in the bank. */
export function affordable(c: Company): HireLevel[] {
  return (Object.keys(HIRE_LEVELS) as HireLevel[]).filter((l) => {
    const L = HIRE_LEVELS[l]
    const year = L.hourly ? L.pay[0] * L.hours * 52 : L.pay[0]
    return c.cash >= year / 12
  })
}

export function addCandidate(w: World, c: Company, cand: Candidate): void {
  const st = cf(w, c)
  st.candidates = st.candidates.filter((x) => x.key !== cand.key).concat(cand).slice(-12)
  saveCf(w, c)
  pushLeads(w, c)
}

/** The employee a candidate becomes. */
export function employeeOf(cand: Candidate, day: number): Employee {
  const npc = personFromKey(cand.key) ?? generateNpc(cand.key, { role: cand.as === 'engineer' ? 'engineer' : 'employee' })
  const sk = { ...npc.skills }
  const m = MAIN[cand.as] ?? 'engineering'
  const level = (Object.keys(HIRE_LEVELS) as HireLevel[]).find((l) => HIRE_LEVELS[l].label === cand.level) ?? npc.hire?.level
  // Their main skill by level; part-timers work half the hours, so they get half as much done.
  sk[m] = Math.max(sk[m] ?? 0, level ? HIRE_LEVELS[level].skill + npc.smarts * 2 : 45 + npc.seniority * 10 + npc.smarts * 2)
  const title = level === 'intern' ? `${(TITLES[cand.as] ?? 'Employee').replace('Founding ', '').replace('Head of ', '')} Intern` : level === 'contractor' ? `Contract ${(TITLES[cand.as] ?? 'Employee').replace('Founding ', '')} (part-time)` : (TITLES[cand.as] ?? 'Employee')
  const part = (cand.hours ?? 40) < 40 ? (cand.hours ?? 40) / 40 : 1
  return { key: cand.key, name: cand.name, role: cand.as, title, look: cand.look, skills: sk, salary: cand.salary, equity: cand.equity, morale: 80, performance: part, hired: day, contribution: { eng: 0, sales: 0, marketing: 0, other: 0 } }
}
