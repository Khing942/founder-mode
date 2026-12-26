// Homes and offices you can rent, month to month. Every apartment building has units above the
// lobby (a named complex like The Landing has dozens; a Cedar Crest SRO rents rooms cheap; the
// outskirts cost less), every office building has suites; some are already lived in or worked in
// by the city's own people (so housing really is limited), the rest are free until a player rents.

import { hash01, hashStr, rng } from '../../engine/math'
import { regions } from './regions'
import type { Building } from './city'
import type { UnitSize } from './interiors'

export interface UnitInfo {
  id: string
  building: string
  floor: number
  n: number
  label: string
  kind: 'home' | 'office' | 'room'
  size: UnitSize
  /** Monthly rent, USD. */
  rent: number
  /** Desks it holds (offices) or beds (homes). */
  capacity: number
  /** Taken by someone who isn't a player. */
  npc: boolean
  /** The NPC company or household there. */
  occupant?: string
}

const HOME_BASE = [0, 1850, 2300, 2850, 3350, 3950]
const OFFICE_TIER = [0, 0.7, 0.85, 1, 1.2, 1.45]
const HOME_FACTOR: Record<string, number> = { studio: 1, one_bed: 1.35, two_bed: 1.85, penthouse: 3.4 }
const SUITE_BASE: Record<string, number> = { suite_small: 4200, suite_medium: 9800, suite_floor: 24000 }
export const SUITE_DESKS: Record<string, number> = { suite_small: 6, suite_medium: 14, suite_floor: 32 }
const HOME_BEDS: Record<string, number> = { studio: 1, one_bed: 2, two_bed: 3, penthouse: 4 }

const STARTUP_A = ['Hyper', 'Quantum', 'Neural', 'Cloud', 'Meta', 'Flux', 'Nova', 'Vector', 'Prism', 'Orbit', 'Pulse', 'Lumen', 'Atlas', 'Forge', 'Signal']
const STARTUP_B = ['ly', 'ify', 'Labs', 'AI', 'HQ', 'Stack', 'Base', 'Loop', 'Works', 'Dash', 'Grid', 'Hub', 'io', 'OS', 'Kit']

export function npcStartupName(seed: string): string {
  const r = rng(seed)
  const a = r.pick(STARTUP_A)
  const b = r.pick(STARTUP_B)
  return b.length <= 3 && b !== 'HQ' && b !== 'OS' && b !== 'AI' ? `${a}${b}` : `${a} ${b}`
}

/** Every rentable unit in a building, stable for the building. */
export function unitsOf(b: Building): UnitInfo[] {
  const out: UnitInfo[] = []
  const tags = b.tags
  if (tags.includes('lease_home')) {
    // A named complex has many units on many floors; a walk-up has a couple per floor.
    const big = !!b.name && b.name !== b.address && (!!b.address || b.id.startsWith('n_') || b.housing === 'luxury' || b.housing === 'sketchy')
    const perFloor = big ? Math.max(2, Math.min(6, Math.round((b.w * b.d) / 8))) : Math.max(1, Math.min(3, Math.round((b.w * b.d) / 12)))
    const levels = Math.max(1, b.floors - 1)
    const shown = Math.min(levels, big ? 12 : 4)
    for (let k = 0; k < shown; k++) {
      // Spread the listed floors up the building, so the penthouse is still up top.
      const f = shown === levels ? k + 1 : 1 + Math.round((k * (levels - 1)) / Math.max(1, shown - 1))
      for (let n = 0; n < perFloor; n++) {
        const top = f === levels && n === perFloor - 1 && levels > 2
        const sro = b.housing === 'sketchy'
        const size: UnitSize = sro ? 'studio' : top ? 'penthouse' : (['studio', 'one_bed', 'studio', 'two_bed'] as const)[(n + f) % 4]!
        const id = `u:${b.id}:${f}:${n}`
        const occupied = hash01(hashStr(id)) < (sro ? 0.45 : 0.55)
        out.push({
          id,
          building: b.id,
          floor: f,
          n,
          label: sro ? `Room ${f + 1}${String(n + 1).padStart(2, '0')}` : `Unit ${f + 1}${String(n + 1).padStart(2, '0')}`,
          kind: 'home',
          size,
          rent: homeRent(b, size, f),
          capacity: HOME_BEDS[size]!,
          npc: occupied,
          occupant: occupied ? `${rng(id).pick(['Chen', 'Garcia', 'Patel', 'Nguyen', 'Kim', 'Johnson', 'Rossi', 'Okafor', 'Silva', 'Cohen', 'Novak', 'Haddad'])} household` : undefined,
        })
      }
    }
  }
  if (tags.includes('lease_room')) {
    for (let n = 0; n < 3; n++) {
      const id = `u:${b.id}:0:${n}`
      out.push({ id, building: b.id, floor: 0, n, label: `Room ${n + 1}`, kind: 'room', size: 'studio', rent: 900 + b.tier * 130, capacity: 1, npc: hash01(hashStr(id)) < 0.4 })
    }
  }
  // Bank of America Plaza is Salesforce's, all but its top floor: the one lease a founder works up to.
  if (b.id === 'sellforce_tower') {
    const f = Math.max(1, b.floors - 1)
    out.push({ id: `s:${b.id}:${f}:0`, building: b.id, floor: f, n: 0, label: `Top floor (${f + 1})`, kind: 'office', size: 'suite_floor', rent: 240_000, capacity: 80, npc: false })
  }
  if (tags.includes('lease_office') && !b.company) {
    for (let f = 1; f < Math.max(2, Math.min(b.floors, 21)); f++) {
      const perFloor = b.floors > 12 ? 2 : 3
      for (let n = 0; n < perFloor; n++) {
        const size: UnitSize = b.floors > 12 && n === 0 ? 'suite_floor' : n === perFloor - 1 ? 'suite_medium' : 'suite_small'
        const id = `s:${b.id}:${f}:${n}`
        const occupied = hash01(hashStr(id)) < 0.5
        const height = 1 + Math.min(0.6, f * 0.012)
        out.push({
          id,
          building: b.id,
          floor: f,
          n,
          label: `Suite ${f + 1}${String(n + 1).padStart(2, '0')}`,
          kind: 'office',
          size,
          rent: Math.round((SUITE_BASE[size]! * OFFICE_TIER[b.tier]! * height) / 50) * 50,
          capacity: SUITE_DESKS[size]!,
          npc: occupied,
          occupant: occupied ? npcStartupName(id) : undefined,
        })
      }
    }
  }
  return out
}

/** Month-to-month rent for a home: by neighbourhood tier, size and floor, and by the kind of place. */
function homeRent(b: Building, size: UnitSize, floor: number): number {
  const base = b.housing === 'sketchy' ? 820 : b.housing === 'luxury' ? Math.max(HOME_BASE[b.tier]!, 3400) * 1.45 : b.housing === 'outskirts' ? HOME_BASE[Math.max(1, b.tier)]! * 0.78 : HOME_BASE[b.tier]!
  const factor = b.housing === 'sketchy' ? 1 + (hash01(hashStr(b.id)) * 0.35) : HOME_FACTOR[size]!
  return Math.round((base * factor * (1 + floor * (b.housing === 'luxury' ? 0.012 : 0.02))) / 25) * 25
}

let directory: Map<string, UnitInfo> | undefined

/** All units in the world, by id, cheapest first. */
export function unitDirectory(): Map<string, UnitInfo> {
  if (directory) return directory
  const all: UnitInfo[] = []
  for (const r of regions()) for (const b of r.buildings) for (const u of unitsOf(b)) all.push(u)
  all.sort((a, b) => a.rent - b.rent)
  directory = new Map(all.map((u) => [u.id, u]))
  return directory
}

export const unitBuildingId = (unitId: string) => unitId.split(':')[1]!

const SUITE_INDUSTRIES = ['ai', 'saas', 'fintech', 'logistics', 'health', 'consumer', 'devtools', 'real estate', 'insurance', 'data', 'marketing', 'education', 'climate', 'manufacturing', 'law', 'media']
/** The industry of the company renting an office suite the city filled. */
export const suiteIndustry = (unitId: string) => rng(`${unitId}|ind`).pick(SUITE_INDUSTRIES)

/** Coworking desks: a monthly membership instead of a lease. */
export const COWORK_DESK_MONTH = 450
