// Renders every app logo and every fleet vehicle (all facings, frames and variants) into one PNG sheet:
//   bun scripts/fta-art.ts [--out <file>] [--scale <n>]
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { Pix, hex } from '../src/engine/art/pix'
import type { Dir } from '../src/engine/types'
import { APP_IDS, APP_NAMES, paintLogo } from '../src/worlds/sf/art/logos'
import { FLEET, FLEET_IDS, type FleetOpts, WINDOW_SEAT, fleetPix, paintWindowSeat } from '../src/worlds/sf/art/fleet'
import { encodePng } from './png'

const args = process.argv.slice(2)
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1]! : fallback
}
const out = flag('--out', 'artboard/fta-art.png')
const scale = Number(flag('--scale', '2'))

const W = 1500
const INK = hex('#f2f2f2')
const DIM = hex('#a9acb4')
type Item = { pix: Pix; label?: string }
const rows: { title: string; items: Item[]; bg?: number }[] = []

// Logos: native 24 px on a light and a dark ground, then natively at 48 px.
rows.push({ title: 'APPS 24', bg: hex('#d9dbe0'), items: APP_IDS.map((id) => ({ pix: logo(id, 24) })) })
rows.push({ title: 'APPS 24', items: APP_IDS.map((id) => ({ pix: logo(id, 24) })) })
rows.push({ title: 'APPS 48', items: APP_IDS.map((id) => ({ pix: logo(id, 48), label: APP_NAMES[id] })) })

function logo(id: (typeof APP_IDS)[number], size: number): Pix {
  const p = new Pix(size, size)
  paintLogo(p, id, size)
  return p
}

// Vehicles: every facing and frame of the first variant, then each other variant (and option) side-on.
for (const id of FLEET_IDS) {
  const k = FLEET[id]
  const items: Item[] = []
  for (const dir of [0, 1, 2, 3] as Dir[]) for (let f = 0; f < k.frames; f++) items.push({ pix: fleetPix(id, dir, f), label: f ? undefined : ['DOWN', 'LEFT', 'RIGHT', 'UP'][dir] })
  for (let v = 1; v < k.variants.length; v++) items.push({ pix: fleetPix(id, 1, 0, v), label: k.variants[v]!.toUpperCase() })
  const extra: [string, FleetOpts][] = id === 'lime' || id === 'lyft' ? [['PARKED', { parked: true }]] : id === 'police' || id === 'drone' ? [['DARK', { siren: false }]] : []
  for (const [label, opts] of extra) for (const dir of [0, 1, 3] as Dir[]) items.push({ pix: fleetPix(id, dir, 0, 0, opts), label: dir === 0 ? label : undefined })
  rows.push({ title: `${id} - ${k.name} (${k.variants[0]})`, items })
}

// The window seat, with a stand-in city drawn behind its pane.
const seat = new Pix(WINDOW_SEAT.w, WINDOW_SEAT.h)
for (let y = 0; y < seat.h; y++) for (let x = 0; x < seat.w; x++) seat.data[y * seat.w + x] = (x >> 3) % 3 && (y >> 3) % 2 ? hex('#7d8a9c') : hex('#4f6d8f')
for (let f = 0; f < WINDOW_SEAT.frames; f++) {
  const frame = new Pix(WINDOW_SEAT.w, WINDOW_SEAT.h)
  paintWindowSeat(frame, f)
  const shown = new Pix(WINDOW_SEAT.w, WINDOW_SEAT.h)
  shown.blit(seat, 0, 0).blit(frame, 0, 0)
  if (f === 0) rows.push({ title: 'window seat', items: [{ pix: frame, label: 'FRAME' }, { pix: shown, label: 'OVER A CITY' }] })
}

// Lay rows out left to right, wrapping; items on a line share a baseline, labels go under it.
const GAP = 8
const placed: [Pix, number, number][] = []
const texts: [string, number, number, number][] = []
const bands: [number, number, number][] = []
let y = 4
for (const row of rows) {
  texts.push([row.title.toUpperCase(), 4, y, INK])
  y += 9
  const top = y
  let line: [Item, number][] = []
  let x = 4
  const flush = () => {
    const h = Math.max(0, ...line.map(([it]) => it.pix.h))
    for (const [it, lx] of line) {
      placed.push([it.pix, lx, y + h - it.pix.h])
      if (it.label) texts.push([it.label.slice(0, Math.max(3, Math.floor((it.pix.w + GAP) / 4))), lx, y + h + 2, DIM])
    }
    y += h + 10
    line = []
    x = 4
  }
  for (const it of row.items) {
    if (x + it.pix.w > W - 4) flush()
    line.push([it, x])
    x += it.pix.w + GAP
  }
  flush()
  if (row.bg !== undefined) bands.push([top - 2, y - top - 6, row.bg])
  y += 2
}

const sheet = new Pix(W, y + 4).fill(hex('#4b4e57'))
for (const [by, bh, c] of bands) sheet.rect(0, by, W, bh, c)
for (const [p, px, py] of placed) sheet.blit(p, px, py)
for (const [s, tx, ty, c] of texts) sheet.text(s, tx, ty, c)

mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, encodePng(sheet, scale))
console.log(`${out} (${sheet.w} x ${sheet.h} art px, x${scale})`)
