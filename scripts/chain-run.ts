// A scripted run of one archetype's set-piece chain through the real server, with no model (the
// rules judge): found a company, skip the first hour, then walk into each scene's place, open it,
// answer, and print what was said, the objective, the verdict and the money. Then the fundraising
// events: book partner meetings, pitch one, and see the term sheet land in the offers.
//   bun scripts/chain-run.ts [archetype idea]   (default: a GovTech company, City Hall's RFP)

import { TILE } from '../src/engine/types'
import type { ServerMsg } from '../src/shared/protocol'
import { buildCity } from '../src/worlds/sf/city'
import { chainFor, sceneById } from '../src/worlds/sf/chains'
import { buildingById } from '../src/worlds/sf/regions'
import { Store } from '../server/db'
import { depthOf } from '../server/depth'
import { buildingsOf } from '../server/kit'
import { World } from '../server/world'

delete process.env.FREEBUFF_API_KEY
const idea = process.argv.slice(2).join(' ') || 'Permitting software for San Francisco City Hall: one queue for every municipal permit.'

/** Answers aimed at each scene's rubric, as a player who read the brief would write them. */
const ANSWERS: Record<string, string[]> = {
  rfp_find: ['We sell permit-tracking software to the Department of Building Inspection, which needs one queue for every permit. Which RFP covers permit intake, and when does it close?'],
  rfp_draft: ['The price is $12,000 a month for a 90-day pilot with DBI: scope is intake and status for building permits, live in six weeks.', 'References: our first customer, a permit expediter, will vouch. Security: SOC 2 in progress, data stays in a US region, and support is a 24/7 on-call rotation with a 2am phone line.'],
  rfp_present: ['We are small, true: one paying customer today. That is why the pilot is 90 days with a fixed price, and the code is escrowed if we go under, so the city never loses its data.', 'Support is a named engineer on call around the clock. The risk is our size, and the escrow and the 90-day exit cover it honestly.'],
}

const w = new World(new Store(':memory:'))
buildCity()
const inbox: ServerMsg[] = []
const s = w.open({ send: (raw: string) => inbox.push(JSON.parse(raw) as ServerMsg), data: { ip: '127.0.0.1' } } as never)
let n = 1
async function act(a: string, p: Record<string, unknown> = {}) {
  const id = n++
  await w.message(s, JSON.stringify({ t: 'act', id, a, p }))
  const r = inbox.find((m): m is Extract<ServerMsg, { t: 'res' }> => m.t === 'res' && m.id === id)
  if (!r) throw new Error(`no answer to ${a}`)
  return r
}
const goTo = async (building: string, floor = 0) => {
  await w.message(s, JSON.stringify({ t: 'pos', map: `b:${building}:${floor}`, x: 5 * TILE, y: 5 * TILE, dir: 0, pose: 'walk', ride: null, moving: false }))
}

await w.message(s, JSON.stringify({ t: 'hello', key: 'r'.repeat(40) }))
await w.message(s, JSON.stringify({ t: 'create', name: 'Rae', look: {} }))
const created = await act('company_create', { name: 'PermitFlow', oneLiner: 'One queue for every city permit', idea })
if (!created.ok) throw new Error(created.msg)
await act('land')
const p = w.players.get(s.player!)!
const c = w.company(p)!
// The first hour, skipped: v1 out, a first customer, incorporated.
c.product.version = 1
c.product.launched = true
c.customers = 1
c.mrr = 900
c.log.push({ day: 0, text: `${c.name} incorporated in Delaware.` })
const chain = chainFor(c.archetype)
console.log(`${c.name} (${c.archetype}): ${chain.name}, ${chain.scenes.length} scenes. Cash ${c.cash}, MRR ${c.mrr}.\n`)

for (const scene of chain.scenes) {
  const o = w.hud(p).objective
  console.log(`OBJECTIVE  ${o.title} — ${o.text}\n           ${o.how} → ${o.target?.label ?? o.target?.app ?? '-'}`)
  if (scene.place) {
    const b = scene.place.building && buildingById(scene.place.building) ? scene.place.building : buildingsOf(scene.place.group ?? '')[0]?.id
    await goTo(b!, scene.place.floor ?? 0)
  }
  const opened = await act('scene_open', { id: scene.id })
  if (!opened.ok) throw new Error(`${scene.id}: ${opened.msg}`)
  const view = (opened.data as { live: { person: { name: string; title: string }; lines: { who: string; text: string }[] } }).live
  console.log(`SCENE      ${scene.title} at ${scene.place?.label ?? scene.via}, with ${view.person.name} (${view.person.title})`)
  console.log(`  them: ${view.lines[0]!.text}`)
  type Said = { live: { lines: { who: string; text: string }[]; result: { passed: boolean; score: number; lines: string[] } | null } }
  let last: Said | null = null
  if (scene.choices) {
    const r = await act('scene_choose', { i: 0 })
    last = r.data as Said
    console.log(`  you:  ${scene.choices[0]!.label}`)
  } else
    for (const text of ANSWERS[scene.id] ?? [`We sell ${c.oneLiner.toLowerCase()} to ${c.thesis.customer} customers for ${c.thesis.price} dollars a month.`]) {
      const before = last?.live.lines.length ?? 1
      const r = await act('scene_say', { text })
      if (!r.ok) throw new Error(`${scene.id}: ${r.msg}`)
      last = r.data as Said
      console.log(`  you:  ${text}`)
      for (const l of last!.live.lines.slice(before + 1)) console.log(`  them: ${l.text}`)
    }
  const res = last!.live.result!
  console.log(`VERDICT    ${res.passed ? 'passed' : 'failed'} (${res.score}/${sceneById(scene.id)!.pass || '-'}): ${res.lines.join('; ')}`)
  console.log(`           cash ${Math.round(c.cash)}, MRR ${c.mrr}, customers ${c.customers}, hype ${Math.round(c.hype)}, unlocks [${c.unlocks.join(', ')}]\n`)
  if (!res.passed) process.exit(1)
}
console.log(`Chain done: step ${depthOf(c).step} of ${chain.scenes.length}, passed [${depthOf(c).passed.join(', ')}].\n`)

// Fundraising: the story asks for a raise; book partner meetings and pitch the first.
c.raised = 0
console.log(`OBJECTIVE  ${w.hud(p).objective.title} — ${w.hud(p).objective.how}`)
const booked = await act('book_partners')
console.log(`BOOKED     ${booked.msg}`)
const m = depthOf(c).meetings[0]!
m.at = Date.now() - 1 // the first is on now
await goTo(m.building)
const o2 = w.hud(p).objective
console.log(`OBJECTIVE  ${o2.title} — ${o2.text} → ${o2.target?.label}`)
const pm = await act('scene_open', { id: 'partner', meeting: m.key })
if (!pm.ok) throw new Error(pm.msg)
console.log(`  them: ${(pm.data as { live: { lines: { text: string }[] } }).live.lines[0]!.text}`)
for (const text of [
  `Honest numbers: ${c.customers + 1} customers and $${c.mrr.toLocaleString('en-US')} MRR, growing because every department that sees the City Hall pilot asks for it.`,
  `Burn is low and runway is long: we raise $500K to hire two engineers and sell to three more cities, because procurement cycles are long and we want to be ready.`,
  'Competition is spreadsheets and a legacy vendor. Why now: the city mandated online permits this year, and we already won the first contract.',
]) {
  const r = await act('scene_say', { text })
  const v = (r.data as { live: { lines: { text: string }[]; result: { passed: boolean; score: number; lines: string[] } | null } }).live
  console.log(`  you:  ${text}\n  them: ${v.lines[v.lines.length - 1]!.text}`)
  if (v.result) console.log(`VERDICT    ${v.result.passed ? 'passed' : 'failed'} (${v.result.score}): ${v.result.lines.join('; ')}`)
}
const ts = p.offers.find((x) => x.kind === 'invest')
console.log(ts ? `OFFERS     ${ts.from.name} (${ts.from.role}): ${ts.note}` : 'OFFERS     none')
