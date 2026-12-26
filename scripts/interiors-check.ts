// Pictures of the landmarks' insides as you walk in: the floor, the walls, everything placed and the
// people at their spots, one PNG each plus a contact sheet.
//   bun scripts/interiors-check.ts [--out <dir>] [--day <game day>] [map id...]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PERSON_H, PERSON_W, paintPerson, randomLook } from '../src/engine/art/people'
import { Pix, rgb } from '../src/engine/art/pix'
import { TILE } from '../src/engine/types'
import { encodePng } from './png'

const args = process.argv.slice(2)
const out = args.includes('--out') ? args[args.indexOf('--out') + 1]! : '/tmp/fta-interiors'
const day = args.includes('--day') ? Number(args[args.indexOf('--day') + 1]) : 10
const ids = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--day')
const MAPS = ids.length ? ids : ['b:ferry_building:0', 'b:ferry_building:1', 'b:transit_center:0', 'b:why_combinator:0', 'b:n_the_landing:0', 'b:n_the_landing:99', 'b:arena:0', 'b:arena:1', 'b:ballpark:0', 'b:city_hall:0', 'b:vc_andreessenhorowitz:0']

const { getMap, drawablesFor } = await import('../src/worlds/sf/maps')
mkdirSync(out, { recursive: true })
const sheet: Pix[] = []
for (const id of MAPS) {
  const m = getMap(id, { unit: () => undefined, day })
  if (!m) {
    console.log(`  ! ${id}: no map`)
    continue
  }
  const p = new Pix(m.w * TILE, m.h * TILE)
  m.ground.paint(p, 0, 0, 0)
  const ds = drawablesFor(m)
  const list = Array.isArray(ds) ? ds : []
  const items: { base: number; draw: () => void }[] = []
  for (const d of list) {
    const draw = () => {
      const s = new Pix(d.w, d.h)
      d.paint(s, 0)
      p.blit(s, Math.round(d.x), Math.round(d.y))
    }
    if (d.floor) draw()
    else items.push({ base: d.base, draw })
  }
  for (const n of m.npcs ?? []) {
    const x = n.x * TILE + TILE / 2
    const y = n.y * TILE + TILE - 2
    items.push({ base: y, draw: () => {
      const s = new Pix(PERSON_W, PERSON_H)
      paintPerson(s, randomLook(n.key), n.dir ?? 0, 0, 'walk')
      p.blit(s, Math.round(x - PERSON_W / 2), Math.round(y - PERSON_H))
    } })
  }
  items.sort((a, b) => a.base - b.base)
  for (const it of items) it.draw()
  const name = id.replace(/[^a-z0-9]+/gi, '_')
  writeFileSync(join(out, `${name}.png`), encodePng(p))
  sheet.push(p)
  console.log(`${id}: ${m.name}, ${m.w}x${m.h}, ${m.npcs?.length ?? 0} people, ${m.doors.length} doors`)
}
// The sheet: every room shrunk to fit a 560 px column, stacked two across.
const C = 560
const rows: Pix[] = sheet.map((p) => {
  const k = Math.min(1, C / p.w)
  const o = new Pix(Math.round(p.w * k), Math.round(p.h * k))
  for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) o.data[y * o.w + x] = p.data[Math.floor(y / k) * p.w + Math.floor(x / k)]!
  return o
})
const H = rows.reduce((a, r, i) => (i % 2 ? a : a + Math.max(r.h, rows[i + 1]?.h ?? 0) + 8), 0)
const s = new Pix(C * 2 + 8, H).fill(rgb(20, 20, 26))
let y = 0
for (let i = 0; i < rows.length; i += 2) {
  s.blit(rows[i]!, 0, y)
  if (rows[i + 1]) s.blit(rows[i + 1]!, C + 8, y)
  y += Math.max(rows[i]!.h, rows[i + 1]?.h ?? 0) + 8
}
writeFileSync(join(out, 'contact.png'), encodePng(s))
