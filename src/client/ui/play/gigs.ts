// Gigs on the page: starting one (from the DoorDash app's gig list, or a stranger who needs a
// hand), stepping it when you reach each stop (automatic: walk up and it counts), the focus
// group's questions, the piece you carry on a moving gig, and the arrow to where you go next.
import { TILE } from '../../../engine/types'
import { FOCUS_MS, type Gig } from '../../../shared/play'
import { buildingById } from '../../../worlds/sf/regions'
import type { Game } from '../../game'
import { net } from '../../net'
import { setUi, toast } from '../../store'
import { openApp } from '../act'
import { sfx } from './sound'
import { getPlay, setPlay } from './state'

/** Opens the gig list: the DoorDash app, whose top section lists gigs near you. */
export function openGigBoard(): void {
  openApp('doordash')
}

export async function startGig(by: { id?: string; npc?: string }): Promise<boolean> {
  const r = await net.act('gig_start', by)
  toast(r.msg ?? (r.ok ? 'Gig on.' : 'No gig.'), r.ok ? 'good' : 'bad')
  if (r.ok) setUi({ phone: null })
  return r.ok
}

export async function quitGig(): Promise<void> {
  const r = await net.act('gig_quit')
  if (r.msg) toast(r.msg, 'info')
  if (getPlay().carry?.gig) setPlay({ carry: null })
}

const QUESTIONS = [
  ['Would you pay $9 a month for an app that waters your plants?', 'Yes', 'Maybe', 'Never'],
  ['Which logo feels more “trustworthy”?', 'The blue one', 'The other blue one', 'Neither'],
  ['How do you feel about AI agents booking your dinners?', 'Love it', 'Nervous', 'Who?'],
  ['Pick a name for an oat-milk energy drink.', 'Oatomic', 'Grainstorm', 'Mlk'],
  ['Would you wear a ring that tracks your sleep?', 'Already do', 'Maybe', 'No thanks'],
]

/** What a moving gig's piece looks like on your head. */
const MOVED: Record<string, string> = { couch: 'couch', 'standing desk': 'standing_desk', armchair: 'armchair', bookshelf: 'bookshelf', mattress: 'bed_single' }

let lastStep = 0
let stepping = false

/** The stop the gig wants next (dash and move go in order; flyers any not done). */
function nextStops(g: Gig) {
  if (g.kind === 'flyer') return g.stops.filter((_, i) => !g.done.includes(i))
  if (g.kind === 'focus') return g.done.length ? [] : [g.stops[0]!]
  const s = g.stops[g.done.length]
  return s ? [s] : []
}

function atStop(game: Game, s: Gig['stops'][number]): boolean {
  const b = s.building ? buildingById(s.building) : undefined
  const here = game.buildingHere()
  if (b && here && (here.id === b.id || here.parent === b.id)) return true
  if (game.map.id !== s.map) return false
  return Math.hypot(game.me.x / TILE - (s.x + 0.5), game.me.y / TILE - (s.y + 0.5)) <= 3.2
}

export const gigs = {
  update(game: Game, now: number): void {
    const g = getPlay().view?.gig
    const carry = getPlay().carry
    if (!g) {
      if (carry?.gig) setPlay({ carry: null })
      if (getPlay().focus) setPlay({ focus: null })
      return
    }
    // The couch rides on your head between the two stops of a moving gig.
    if (g.kind === 'move' && g.done.length === 1 && !carry) {
      const name = g.title.replace(/^Move /, '')
      setPlay({ carry: { name, kind: Object.entries(MOVED).find(([k]) => name.includes(k))?.[1] ?? 'couch', gig: true } })
    }
    if (g.kind === 'focus' && g.done.length === 1 && !getPlay().focus) {
      const start = Math.floor((g.sat ?? Date.now()) / 1000) % QUESTIONS.length
      setPlay({ focus: { questions: [0, 1, 2].map((i) => QUESTIONS[(start + i) % QUESTIONS.length]!.join('|')), until: (g.sat ?? net.now()) + FOCUS_MS } })
    }
    if (stepping || now - lastStep < 1200) return
    if (nextStops(g).some((s) => atStop(game, s))) {
      lastStep = now
      stepping = true
      void net.act('gig_step').then((r) => {
        stepping = false
        if (r.msg) toast(r.msg, r.ok ? 'good' : 'info')
        if (r.ok && (r.data as { pay?: number } | undefined)?.pay) {
          sfx.cash()
          if (getPlay().carry?.gig) setPlay({ carry: null })
        }
      })
    }
  },

  /** Ends the focus group with the player's answers. */
  async answer(answers: string[]): Promise<void> {
    const r = await net.act('gig_step', { answers: answers.join('; ') })
    if (r.ok) {
      setPlay({ focus: null })
      sfx.cash()
    }
    if (r.msg) toast(r.msg, r.ok ? 'good' : 'info')
  },

  /** Where the arrow points: the next stop on this map. */
  target(game: Game): { x: number; y: number; label: string } | null {
    const g = getPlay().view?.gig
    if (!g) return null
    const list = nextStops(g)
    if (!list.length) return null
    const me = { x: game.me.x / TILE, y: game.me.y / TILE }
    const s = list.slice().sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0]!
    if (game.map.id !== s.map) return null
    return { x: s.x * TILE + 16, y: s.y * TILE + 16, label: s.name }
  },
}
