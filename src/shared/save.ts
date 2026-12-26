// A complete Founder Mode save: the same character and company the server keeps, plus the module
// state (FTA rows, owned units and NPC memories) needed to put a player back where they were.
// Saves live in the browser (IndexedDB + localStorage); nothing here identifies a person.

import type { Company, Player } from './model'

export const SAVE_APP = 'founder-mode'
export const SAVE_VERSION = 1
/** A save is a few dozen KB; this only stops a broken import from being treated as a save. */
export const SAVE_MAX_BYTES = 2_000_000

export interface SavedUnit {
  id: string
  data: unknown
}

export interface SavedMemory {
  npc: string
  data: unknown
}

export interface GameSave {
  app: typeof SAVE_APP
  version: number
  savedAt: number
  player: Player
  company: Company | null
  playerFta?: unknown
  companyFta?: unknown
  units?: SavedUnit[]
  memories?: SavedMemory[]
}

export type SaveCheck = { ok: true; save: GameSave } | { ok: false; reason: 'not-save' | 'corrupt' | 'newer' | 'missing'; msg: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Checks a value that should be a save and gives a plain explanation when it is not. Older
 * versions go through the server's normal normalizers; newer versions are kept but not loaded.
 */
export function checkSave(raw: unknown): SaveCheck {
  if (!isObj(raw)) return { ok: false, reason: 'not-save', msg: 'That file is not a Founder Mode save.' }
  if (raw.app !== SAVE_APP) return { ok: false, reason: 'not-save', msg: 'That file is not a Founder Mode save.' }
  const version = Number(raw.version)
  if (!Number.isFinite(version) || version < 1) return { ok: false, reason: 'corrupt', msg: 'This save is damaged: its version is missing.' }
  if (version > SAVE_VERSION) return { ok: false, reason: 'newer', msg: 'This save is from a newer version of Founder Mode. It was kept, but it cannot be loaded here.' }
  const p = raw.player
  if (!isObj(p) || typeof p.id !== 'string' || !p.id.trim() || p.id.length > 80 || typeof p.name !== 'string' || !p.name.trim() || !isObj(p.look)) {
    return { ok: false, reason: 'corrupt', msg: 'This save is damaged: the founder is missing.' }
  }
  if (raw.company !== null && raw.company !== undefined) {
    const c = raw.company
    if (!isObj(c) || typeof c.id !== 'string' || !c.id.trim() || typeof c.name !== 'string') {
      return { ok: false, reason: 'corrupt', msg: 'This save is damaged: the company is unreadable.' }
    }
  }
  const units: SavedUnit[] | undefined = Array.isArray(raw.units)
    ? raw.units.filter((u): u is SavedUnit => isObj(u) && typeof u.id === 'string' && isObj(u.data))
    : undefined
  const memories: SavedMemory[] | undefined = Array.isArray(raw.memories)
    ? raw.memories.filter((m): m is SavedMemory => isObj(m) && typeof m.npc === 'string' && isObj(m.data))
    : undefined
  return {
    ok: true,
    save: {
      app: SAVE_APP,
      version,
      savedAt: typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : Date.now(),
      player: p as unknown as Player,
      company: (raw.company as unknown as Company | null | undefined) ?? null,
      ...(raw.playerFta !== undefined ? { playerFta: raw.playerFta } : {}),
      ...(raw.companyFta !== undefined ? { companyFta: raw.companyFta } : {}),
      ...(units ? { units } : {}),
      ...(memories ? { memories } : {}),
    },
  }
}

/** Parses the text of an exported save file. */
export function parseSaveText(text: string): SaveCheck {
  const raw = text.trim()
  if (!raw) return { ok: false, reason: 'missing', msg: 'The file is empty.' }
  if (raw.length > SAVE_MAX_BYTES) return { ok: false, reason: 'corrupt', msg: 'That save file is too large to be a Founder Mode save.' }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'corrupt', msg: 'That file is not valid JSON. Choose a Founder Mode save file.' }
  }
  return checkSave(value)
}
