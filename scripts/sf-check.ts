// Builds San Francisco headlessly, prints how long each stage took and what's in it, and writes
// pictures to look at: the whole map (aerial and road-map styles) and close-ups at the game's
// default zoom.
//   bun scripts/sf-check.ts [out dir] [--art prefix] [--roads prefix] [--fix prefix [--flat-glow]] [--terrain prefix] [--facades prefix [--only names]]
// With --art, it writes only the neighbourhood close-ups (Sunset, Haight, Pacific Heights...),
// named <prefix>-<place>.png, for comparing building art before and after a change; with --roads,
// the trickiest streets (Twin Peaks, the Hospital Curve, the Bay Bridge approach, Lombard...).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Pix } from '../src/engine/art/pix'
import { encodePng } from './png'

const artIdx = process.argv.indexOf('--art')
const artPrefix = artIdx >= 0 ? process.argv[artIdx + 1] : undefined
const terrIdx = process.argv.indexOf('--terrain')
const terrPrefix = terrIdx >= 0 ? process.argv[terrIdx + 1] : undefined
const fixIdx = process.argv.indexOf('--fix')
const fixPrefix = fixIdx >= 0 ? process.argv[fixIdx + 1] : undefined
const facIdx = process.argv.indexOf('--facades')
const facPrefix = facIdx >= 0 ? process.argv[facIdx + 1] : undefined
const roadIdx = process.argv.indexOf('--roads')
const roadPrefix = roadIdx >= 0 ? process.argv[roadIdx + 1] : undefined
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'artboard/sf'
mkdirSync(out, { recursive: true })
const t0 = performance.now()
const { buildCity } = await import('../src/worlds/sf/city')
const tImport = performance.now()
const city = buildCity()
const tBuild = performance.now()
const { unitDirectory } = await import('../src/worlds/sf/units')
const units = [...unitDirectory().values()]
const tUnits = performance.now()
const { ll } = await import('../src/worlds/sf/geo')
const { overview } = await import('../src/worlds/sf/overview')
const { drawMapRegion } = await import('../src/worlds/sf/preview')

const roads = city.ground.def.roads
const streets = roads.filter((r) => r.style !== 'path' && r.style !== 'bikeway' && r.style !== 'rail')
const named = new Set(streets.filter((r) => r.name).map((r) => r.name))
const businesses = [...city.byId.values()].filter((b) => !['house', 'apartments', 'annex', 'office', 'startup_loft', 'factory', 'shipping', 'hacker_house'].includes(b.kind) || b.company)
const parks = city.spec.areas.filter((a) => a.cat === 'park' || a.cat === 'golf' || a.cat === 'wood')
const byLine: Record<string, number> = {}
for (const s of city.stations) byLine[s.line] = (byLine[s.line] ?? 0) + 1
console.log(`modules ${Math.round(tImport - t0)} ms, region ${Math.round(tBuild - tImport)} ms, units ${Math.round(tUnits - tBuild)} ms`)
console.log('stages (ms):', city.timings)
console.log(`streets ${streets.length} (named streets: ${named.size}), paths ${roads.filter((r) => r.style === 'path' || r.style === 'bikeway').length}, tracks ${roads.filter((r) => r.style === 'rail').length}`)
console.log(`buildings ${city.buildings.length} (+${city.byId.size - city.buildings.length} businesses inside others), businesses ${businesses.length}, doors ${city.doors.length}, props ${city.props.length}`)
console.log(`stations ${city.stations.length}`, byLine, `parks ${parks.length}, labels ${city.labels.length}`)
console.log(`units ${units.length} (homes ${units.filter((u) => u.kind === 'home').length}, offices ${units.filter((u) => u.kind === 'office').length}, free ${units.filter((u) => !u.npc).length})`)
const kinds: Record<string, number> = {}
for (const b of city.byId.values()) kinds[b.kind] = (kinds[b.kind] ?? 0) + 1
console.log(Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '))
for (const n of ['Y Combinator', 'OpenAI HQ', 'The Landing', 'Arsicault Bakery', 'La Casita Bakeshop Bakery', 'Ascension Coffee Coffee', 'Safeway', 'Salesforce Tower', 'NEMA North Tower', 'Fox Plaza', 'Millennium Tower'])
  console.log(`  ${n}: ${[...city.byId.values()].filter((b) => b.name === n).map((b) => `${b.id} ${b.kind} ${b.district}${b.door ? '' : ' (no door)'}`).slice(0, 3).join('; ') || 'missing'}`)

const save = (name: string, p: Pix, scale = 1) => {
  const file = join(out, `${name}.png`)
  writeFileSync(file, encodePng(p, scale))
  console.log(`${file} (${p.w} x ${p.h})`)
}
/** A close-up around a spot at about the game's default zoom (half resolution). */
function closeUp(name: string, lat: number, lon: number, w: number, h: number, step = 2, night = false, occlude = true) {
  const [x, y] = ll(lat, lon)
  const p = new Pix(Math.round((w * 32) / step), Math.round((h * 32) / step))
  const t = performance.now()
  drawMapRegion(city, p, Math.round(x - w / 2), Math.round(y - h / 2), step, { night, occlude })
  save(name, p)
  console.log(`  ${name}: ${Math.round(performance.now() - t)} ms`)
}
if (facPrefix) {
  // Real buildings up close: painted rows on every street orientation, the Sunset, the Marina, towers, a pavilion.
  const spots: [string, number, number, number][] = [
    ['alamo-square', 37.7760, -122.4335, 1], ['noe-valley', 37.7515, -122.4330, 1], ['outer-sunset', 37.7535, -122.4950, 1], ['marina', 37.8003, -122.4370, 1],
    ['fidi', 37.7925, -122.3990, 2], ['mission-bay', 37.7700, -122.3920, 2], ['strawberry-hill', 37.7686, -122.4745, 1], ['pac-heights', 37.7920, -122.4330, 1],
  ]
  const only = process.argv.includes('--only') ? spots.filter((s) => process.argv.includes(s[0])) : spots
  for (const [name, lat, lon, step] of only) closeUp(`${facPrefix}-${name}`, lat, lon, step === 1 ? 50 : 100, step === 1 ? 34 : 66, step)
  // Painting cost: every real building's sprite in a few neighbourhoods, painted fresh.
  const { footSprite } = await import('../src/worlds/sf/art/footprints')
  const near = (lat: number, lon: number, r: number) => {
    const [x, y] = ll(lat, lon)
    return city.buildings.filter((b) => b.poly && Math.abs(b.x - x) < r && Math.abs(b.y - y) < r)
  }
  for (const [name, lat, lon] of only) {
    const list = near(lat, lon, 40)
    let ms = 0
    let worst = 0
    for (const b of list) {
      const t = performance.now()
      const sp = footSprite(b, city)
      const q = new Pix(sp.w, sp.h)
      sp.paint(q)
      const d = performance.now() - t
      ms += d
      worst = Math.max(worst, d)
    }
    console.log(`  paint ${name}: ${list.length} buildings, ${(ms / Math.max(1, list.length)).toFixed(2)} ms each, worst ${worst.toFixed(1)} ms`)
  }
  process.exit(0)
}
if (terrPrefix) {
  // Hills, coast and parks: Twin Peaks, Lands End, Ocean Beach, Golden Gate Park, Dolores, Crissy Field, Fort Funston.
  const spots: [string, number, number, number][] = [
    ['twinpeaks', 37.7535, -122.4470, 2], ['twinpeaks-near', 37.7530, -122.4490, 1], ['landsend', 37.7845, -122.5060, 2], ['oceanbeach-windmill', 37.7697, -122.5075, 2], ['ggpark-stowlake', 37.7695, -122.4760, 2], ['ggpark-polo-spreckels', 37.7695, -122.4945, 2], ['ggpark-conservatory', 37.7705, -122.4590, 2], ['windmill-tulips', 37.7702, -122.5090, 1], ['oceanbeach-north', 37.7740, -122.5100, 2], ['oceanbeach-south', 37.7500, -122.5085, 2], ['stowlake-near', 37.7695, -122.4760, 1], ['beach-streak', 37.7660, -122.5118, 1], ['funston-bluff', 37.7150, -122.5030, 1], ['strawberry-pavilion', 37.7686, -122.4745, 1], ['bakerbeach', 37.7935, -122.4835, 2],
    ['dolores', 37.7597, -122.4270, 1], ['crissy-presidio', 37.8030, -122.4590, 2], ['presidio-forest', 37.7930, -122.4600, 2], ['fortfunston', 37.7160, -122.5010, 2], ['bernal-potrero', 37.7500, -122.4080, 4],
  ]
  if (process.argv.includes('--only')) spots.splice(0, spots.length, ...spots.filter((s) => process.argv.includes(s[0])))
  for (const [name, lat, lon, step] of spots) closeUp(`${terrPrefix}-${name}`, lat, lon, step === 1 ? 50 : step === 4 ? 200 : 100, step === 1 ? 34 : step === 4 ? 130 : 66, step)
  save(`${terrPrefix}-overview`, overview(city, { ppt: 1 }))
  process.exit(0)
}
if (fixPrefix) {
  // Day and night close-ups of the places that looked distorted (West Portal, diagonal streets).
  const spots: [string, number, number][] = [
    ['westportal', 37.7398, -122.4662], ['columbus', 37.7995, -122.4085], ['market-castro', 37.7638, -122.4325], ['portola', 37.7440, -122.4520], ['valencia', 37.7600, -122.4215],
  ]
  const occlude = !process.argv.includes('--flat-glow')
  for (const [name, lat, lon] of spots) {
    closeUp(`${fixPrefix}-${name}-day`, lat, lon, 50, 32, 1)
    closeUp(`${fixPrefix}-${name}-night`, lat, lon, 50, 32, 1, true, occlude)
  }
  process.exit(0)
}
if (roadPrefix) {
  const spots: [string, number, number, number][] = [
    ['twinpeaks-portola', 37.7515, -122.4475, 2], ['hospital-curve-101', 37.7515, -122.4055, 2], ['baybridge-approach', 37.7835, -122.3935, 2],
    ['lombard-crooked', 37.8021, -122.4187, 1], ['ggpark-drives', 37.7712, -122.4655, 2], ['market-octavia', 37.7722, -122.4232, 1],
  ]
  if (process.argv.includes('--only')) spots.splice(0, spots.length, ...spots.filter((s) => process.argv.includes(s[0])))
  for (const [name, lat, lon, step] of spots) closeUp(`${roadPrefix}-${name}`, lat, lon, step === 1 ? 50 : 100, step === 1 ? 34 : 66, step)
  process.exit(0)
}
if (artPrefix) {
  const spots: [string, number, number][] = [
    ['sunset', 37.7555, -122.4935], ['haight-alamo', 37.7745, -122.4385], ['pacific-heights', 37.7925, -122.4345], ['marina', 37.8015, -122.4375],
    ['chinatown-northbeach', 37.7975, -122.4075], ['tenderloin', 37.7840, -122.4140], ['soma-missionbay', 37.7745, -122.3940],
  ]
  for (const [name, lat, lon] of spots) closeUp(`${artPrefix}-${name}`, lat, lon, 60, 40, 1)
  process.exit(0)
}
let t = performance.now()
save('overview-aerial', overview(city, { ppt: 1 }))
console.log(`  whole map at 1 px per tile: ${Math.round(performance.now() - t)} ms`)
t = performance.now()
save('overview-map', overview(city, { ppt: 1, style: 'map' }))
console.log(`  road map: ${Math.round(performance.now() - t)} ms`)

closeUp('mission-valencia', 37.7615, -122.4205, 110, 80)
closeUp('fidi', 37.7925, -122.3985, 110, 80)
closeUp('golden-gate-park', 37.7695, -122.4725, 200, 110, 4)
closeUp('dogpatch-yc-landing', 37.7585, -122.3915, 110, 80)
closeUp('valencia-detail', 37.7645, -122.4217, 40, 26, 1)
