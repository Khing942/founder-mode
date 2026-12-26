// Builds and restores complete saves on the server. A save is the player, their company, their
// module rows (FTA), leased units and NPC memories. Restoring is strict about shape, lenient about
// older versions (the normal normalizers fill missing fields), and never lets a save take over
// another founder's company or rented unit.

import { randomLook } from '../src/engine/art/people'
import { worldTime } from '../src/shared/clock'
import type { Company, Player } from '../src/shared/model'
import { SAVE_APP, SAVE_VERSION, checkSave, type GameSave, type SavedMemory, type SavedUnit } from '../src/shared/save'
import type { UnitState } from '../src/worlds/sf/maps'
import { newPlayer, normalizeCompany, normalizePlayer } from '../src/worlds/sf/sim'
import { unitDirectory } from '../src/worlds/sf/units'
import { cf, pf, store } from './fta-core'
import type { NpcMemory } from './prompts'
import type { World } from './world'

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Everything needed to bring this founder back exactly where they were. */
export function collectSave(w: World, p: Player): GameSave {
  w.flush()
  const c = w.company(p)
  const ids = new Set<string>()
  if (p.home) ids.add(p.home)
  if (c) for (const id of [c.office, ...(c.extraOffices ?? [])]) if (id) ids.add(id)
  for (const u of w.units.values()) {
    if (u.tenant?.id === p.id || (c && u.tenant?.companyId === c.id)) ids.add(u.id)
  }
  const units: SavedUnit[] = []
  for (const id of ids) {
    const u = w.units.get(id) ?? unitDirectory().get(id)
    if (u) units.push({ id, data: copy(u) })
  }
  const owner = c?.id ?? p.id
  const memories: SavedMemory[] = w.store.memories(owner).map((m) => ({ npc: m.npc, data: copy(m.data) }))
  return {
    app: SAVE_APP,
    version: SAVE_VERSION,
    savedAt: Date.now(),
    player: copy(p),
    company: c ? copy(c) : null,
    playerFta: copy(pf(w, p)),
    ...(c ? { companyFta: copy(cf(w, c)) } : {}),
    units,
    memories,
  }
}

export type RestoreResult = { ok: true; player: Player; company: Company | null; created: boolean } | { ok: false; msg: string }

function cleanName(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 18) : ''
  const n = s.length >= 2 && /^[\p{L}\p{N} _-]+$/u.test(s) ? s : fallback
  return n.trim().slice(0, 18) || fallback
}

function uniqueName(w: World, name: string, selfId: string): string {
  const taken = (n: string) => [...w.players.values()].some((p) => p.id !== selfId && p.name.toLowerCase() === n.toLowerCase())
  if (!taken(name)) return name
  for (let i = 2; i < 1000; i++) {
    const suffix = ` ${i}`
    const next = `${name.slice(0, 18 - suffix.length)}${suffix}`
    if (!taken(next)) return next
  }
  return name.slice(0, 14) + Math.floor(Math.random() * 9000 + 1000)
}

function safeLook(raw: unknown, seed: string): Player['look'] {
  const base = randomLook(seed)
  if (!isObj(raw)) return base
  return { ...base, ...(raw as unknown as Player['look']) }
}

function playerFrom(save: GameSave, id: string, name: string, look: Player['look'], day: number): Player {
  const base = newPlayer(id, name, look, Date.now(), day)
  const imported = normalizePlayer({ ...base, ...copy(save.player), id, name, look } as Player)
  imported.lastSeen = Date.now()
  imported.home = typeof imported.home === 'string' ? imported.home : null
  if (imported.home && !unitDirectory().has(imported.home)) imported.home = null
  if (!imported.pos || typeof imported.pos.map !== 'string' || !Number.isFinite(imported.pos.x) || !Number.isFinite(imported.pos.y)) imported.pos = { ...base.pos }
  return imported
}

function tenantFor(p: Player, c: Company | null): UnitState['tenant'] {
  return { id: p.id, name: p.name, ...(c ? { company: c.name, companyId: c.id } : {}) }
}

/** Copies saved furniture for units this founder may use. Never takes a unit from someone else. */
function restoreUnits(w: World, save: GameSave, p: Player, c: Company | null): void {
  const dir = unitDirectory()
  for (const entry of save.units ?? []) {
    const known = dir.get(entry.id)
    if (!known || !isObj(entry.data)) continue
    const old = w.units.get(entry.id)
    const theirs = old?.tenant && old.tenant.id !== p.id && (!c || old.tenant.companyId !== c.id)
    if (theirs) continue
    const d = entry.data as Partial<UnitState>
    const furniture = Array.isArray(d.furniture) ? copy(d.furniture) : []
    const state: UnitState = { ...copy(known), ...copy(d), id: entry.id, tenant: tenantFor(p, c), furniture }
    w.saveUnit(state)
    w.broadcast({ t: 'unit', unit: state })
  }
}

function restoreMemories(w: World, save: GameSave, owner: string): void {
  for (const m of save.memories ?? []) {
    if (typeof m.npc === 'string' && m.npc && isObj(m.data)) w.saveMemory(owner, m.npc, copy(m.data) as unknown as NpcMemory)
  }
}

function restoreFta(w: World, save: GameSave, p: Player, c: Company | null): void {
  const st = store(w)
  if (save.playerFta !== undefined) st.put(`p:${p.id}`, copy(save.playerFta))
  else pf(w, p)
  if (c) {
    if (save.companyFta !== undefined) st.put(`c:${c.id}`, copy(save.companyFta))
    else cf(w, c)
  }
}

function freeUnitForCompany(w: World, cid: string): void {
  for (const u of [...w.units.values()]) {
    if (u.tenant?.companyId === cid) {
      const next: UnitState = { id: u.id, furniture: [] }
      w.saveUnit(next)
      w.broadcast({ t: 'unit', unit: next })
    }
  }
}

function dropCompany(w: World, c: Company): void {
  freeUnitForCompany(w, c.id)
  w.companies.delete(c.id)
  w.store.deleteCompany(c.id)
}

function companyForExisting(w: World, p: Player, save: GameSave, cur: Company | null): { ok: true; company: Company | null } | { ok: false; msg: string } {
  const sc = save.company
  const shared = !!cur && cur.founders.some((f) => f !== p.id)
  if (sc) {
    if (cur && cur.id === sc.id) {
      const merged = normalizeCompany({ ...copy(sc), id: cur.id } as Company)
      if (shared) {
        merged.founders = cur.founders
        merged.founderNames = cur.founderNames.length === cur.founders.length ? cur.founderNames : cur.founders.map((f) => w.players.get(f)?.name ?? 'Founder')
      } else {
        merged.founders = [p.id]
        merged.founderNames = [p.name]
      }
      merged.id = cur.id
      Object.assign(cur, merged)
      if (!cur.office || !unitDirectory().has(cur.office)) cur.office = null
      cur.extraOffices = (cur.extraOffices ?? []).filter((id) => unitDirectory().has(id))
      return { ok: true, company: cur }
    }
    if (shared) return { ok: false, msg: 'You share this company with another founder. Switch to a founder who owns the other save before importing.' }
    const clash = w.companies.get(sc.id)
    const clashShared = !!clash && clash.founders.some((f) => f !== p.id)
    const id = clashShared || !/^[A-Za-z0-9_-]{3,60}$/.test(sc.id) ? `c_${crypto.randomUUID().slice(0, 10)}` : sc.id
    if (cur) dropCompany(w, cur)
    const target = w.companies.get(id)
    const company = normalizeCompany({ ...copy(sc), id, founders: [p.id], founderNames: [p.name] } as Company)
    if (target && target.id === id) Object.assign(target, company)
    else w.companies.set(id, company)
    if (!company.office || !unitDirectory().has(company.office)) company.office = null
    company.extraOffices = (company.extraOffices ?? []).filter((x) => unitDirectory().has(x))
    return { ok: true, company: target && target.id === id ? target : company }
  }
  if (cur) {
    if (shared) return { ok: false, msg: 'This save has no company, but you share one with another founder.' }
    dropCompany(w, cur)
  }
  return { ok: true, company: null }
}

function applyExisting(w: World, existing: Player, save: GameSave): RestoreResult {
  const cur = w.company(existing)
  const nextCompany = companyForExisting(w, existing, save, cur)
  if (!nextCompany.ok) return nextCompany
  const company = nextCompany.company
  const day = worldTime(Date.now()).day
  const name = uniqueName(w, cleanName(save.player.name, existing.name), existing.id)
  const imported = playerFrom(save, existing.id, name, existing.look, day)
  // Keep the same look unless the save carries a valid one.
  imported.look = safeLook(save.player.look, existing.id)
  imported.companyId = company?.id ?? null
  if (company) {
    const i = company.founders.indexOf(existing.id)
    if (i < 0) {
      company.founders.unshift(existing.id)
      company.founderNames.unshift(name)
    } else company.founderNames[i] = name
  }
  Object.assign(existing, imported)
  restoreUnits(w, save, existing, company)
  restoreMemories(w, save, company?.id ?? existing.id)
  restoreFta(w, save, existing, company)
  w.savePlayer(existing)
  w.savePos(existing)
  if (company) w.saveCompany(company)
  w.flush()
  return { ok: true, player: existing, company, created: false }
}

function createNew(w: World, account: string, save: GameSave): RestoreResult {
  const day = worldTime(Date.now()).day
  let id = `p_${crypto.randomUUID().slice(0, 12)}`
  const savedId = save.player.id
  if (/^[A-Za-z0-9_-]{3,60}$/.test(savedId) && !w.players.has(savedId)) id = savedId
  const name = uniqueName(w, cleanName(save.player.name, 'Founder'), id)
  const look = safeLook(save.player.look, id)
  const p = playerFrom(save, id, name, look, day)
  const sc = save.company
  let company: Company | null = null
  if (sc) {
    const clash = w.companies.get(sc.id)
    const idFree = /^[A-Za-z0-9_-]{3,60}$/.test(sc.id) && (!clash || !clash.founders.length)
    const cid = idFree ? sc.id : `c_${crypto.randomUUID().slice(0, 10)}`
    company = normalizeCompany({ ...copy(sc), id: cid, founders: [id], founderNames: [name] } as Company)
    if (!company.office || !unitDirectory().has(company.office)) company.office = null
    company.extraOffices = (company.extraOffices ?? []).filter((x) => unitDirectory().has(x))
    w.companies.set(cid, company)
    w.saveCompany(company)
  }
  p.companyId = company?.id ?? null
  w.players.set(id, p)
  w.accountOf.set(id, account)
  restoreUnits(w, save, p, company)
  restoreMemories(w, save, company?.id ?? id)
  restoreFta(w, save, p, company)
  w.savePlayer(p)
  w.savePos(p)
  w.rebuildBoard()
  w.flush()
  return { ok: true, player: p, company, created: true }
}

/**
 * Restores a save for an account. With `existing`, the selected character is updated in place;
 * without it, a new character (and company) is made for that anonymous account.
 */
export function restoreSave(w: World, account: string, raw: unknown, existing?: Player): RestoreResult {
  const checked = checkSave(raw)
  if (!checked.ok) return { ok: false, msg: checked.msg }
  const save = checked.save
  return existing ? applyExisting(w, existing, save) : createNew(w, account, save)
}
