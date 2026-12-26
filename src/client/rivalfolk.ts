// The rival startups' founders, out in the city where the server says they are (a café in the
// morning, their office, SHACK15 or a meetup in the evening): standing outside the door on the street, or
// inside when you're in the same room. Walk up and talk: they know their company's numbers and that
// you might compete or team up (the `rivals` push carries both).
import { type Actor, makeActor } from '../engine/actors'
import { Cell, TILE } from '../engine/types'
import type { RivalView } from '../shared/fta'
import { money } from './game'
import type { Game } from './game'
import { net } from './net'

let rivals: RivalView[] = []
const actors = new Map<string, Actor>()
/** Where each founder stands outdoors, kept while they're at the same place: `${building}|${x}|${y}`. */
const spots = new Map<string, { at: string; x: number; y: number; checked: number }>()

/** Outside a busy café the crowd stands at the door: a founder takes the nearest open tile nobody is on. */
function freeSpot(g: Game, x: number, y: number): [number, number] {
  const map = g.map!
  const crowd = g.npcsHere()
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [2, 0], [-2, 0], [1, 1], [-1, 1], [0, 1]] as const) {
    const tx = x + dx
    const ty = y + dy
    if (map.cells[ty * map.w + tx] !== Cell.Open) continue
    if (!crowd.some((a) => Math.hypot(a.x - (tx * TILE + 16), a.y - (ty * TILE + 20)) < TILE)) return [tx, ty]
  }
  return [x, y]
}

net.on((m) => {
  if (m.t !== 'fta') return
  if (m.m.k === 'state') rivals = m.m.s.rivals ?? []
  else if (m.m.k === 'rivals') rivals = m.m.list
})

/** What a rival founder knows about themselves, for the conversation. */
const situation = (r: RivalView) =>
  `You are ${r.founder}, founder and CEO of ${r.company} ("${r.oneLiner}"): ${r.stage}, ${r.users.toLocaleString('en-US')} users, ${money(r.mrr)} MRR, raised ${money(r.raised)}, ${r.employees} people. Lately: ${r.last} You're at ${r.at?.name ?? 'home'}. The player runs another startup in the city: you might compete with them or team up, and you protect your own company first.`

export const rivalFolk = {
  update(g: Game): void {
    const map = g.map
    const live = new Set<string>()
    if (!map) return
    let inside = 0
    for (const r of rivals) {
      const at = r.at
      if (!at) continue
      let tx: number
      let ty: number
      if (map.id === 'sf' && map.outdoor) {
        const sig = `${at.building}|${at.x}|${at.y}`
        let spot = spots.get(r.key)
        // A crowd that spawned after they took the spot: step aside (never mid-conversation).
        const talking = (actors.get(r.key)?.data as { talking?: boolean } | undefined)?.talking
        const now = performance.now()
        const crowded = !!spot && !talking && now - spot.checked > 3000 && ((spot.checked = now), g.npcsHere().some((a) => Math.hypot(a.x - (spot!.x * TILE + 16), a.y - (spot!.y * TILE + 20)) < TILE))
        if (spot?.at !== sig || crowded) {
          const [fx, fy] = freeSpot(g, at.x, at.y)
          spot = { at: sig, x: fx, y: fy, checked: now }
          spots.set(r.key, spot)
        }
        tx = spot.x
        ty = spot.y
      } else if (map.id === at.map) {
        // Inside the same room: near where you come in, side by side.
        tx = map.spawn.x + 2 + inside * 2
        ty = Math.max(1, map.spawn.y - 2)
        inside++
        if (map.cells[ty * map.w + tx] !== Cell.Open) tx = map.spawn.x
      } else continue
      live.add(r.key)
      let a = actors.get(r.key)
      if (!a) {
        a = makeActor(r.key, r.founder, r.look, tx * TILE + 16, ty * TILE + 20)
        actors.set(r.key, a)
      }
      a.x = tx * TILE + 16
      a.y = ty * TILE + 20
      a.tag = `${r.founder.split(' ')[0]} · ${r.company}`
      a.tagColor = '#ffe2a8'
      a.data = { ...(a.data as object), spawn: { key: r.key, x: tx, y: ty, role: 'founder', still: true }, homeX: tx, homeY: ty, next: 0, talking: (a.data as { talking?: boolean } | undefined)?.talking ?? false, situation: situation(r) }
    }
    for (const k of actors.keys()) if (!live.has(k)) actors.delete(k)
  },

  actors(): Actor[] {
    return [...actors.values()]
  },

  /** The rivals you can see right now, for the leaderboard and LinkedIn. */
  list(): readonly RivalView[] {
    return rivals
  },
}
