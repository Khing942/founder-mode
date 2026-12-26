// Anonymous, account-free saves. The browser keeps the latest complete game save in IndexedDB
// (with a synchronous localStorage mirror so a tab closing or a phone locking cannot lose the
// last change). A first-party cookie holds only the anonymous player ID, never the game.
// Nothing here asks for a name, email, password or sign-in.

import { useSyncExternalStore } from 'react'
import type { FtaSnapshot } from '../shared/fta'
import { checkSave, parseSaveText, SAVE_APP, SAVE_MAX_BYTES, SAVE_VERSION, type GameSave } from '../shared/save'
import { anonymousId } from './anon'
import { net } from './net'
import { applyFta, getUi, toast } from './store'

const DB_NAME = 'founder-mode'
const DB_STORE = 'saves'
const DB_KEY = 'latest'
const LS_KEY = 'fm.save.v1'

export interface SaveStatus {
  savedAt: number | null
  source: 'local' | 'server' | null
  notice: string | null
  ready: boolean
}

let status: SaveStatus = { savedAt: null, source: null, notice: null, ready: false }
let current: GameSave | null = null
let loadPromise: Promise<void> | null = null
let started = false
let pendingLocal: ReturnType<typeof setTimeout> | null = null
let pendingExport: ReturnType<typeof setTimeout> | null = null
const subs = new Set<() => void>()

function emit(patch: Partial<SaveStatus>): void {
  status = { ...status, ...patch }
  for (const fn of subs) fn()
}

export function useSaveStatus(): SaveStatus {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    () => status,
  )
}

export function currentSave(): GameSave | null {
  return current
}

/** This browser's anonymous ID. Displayed only so a player can tell devices apart. */
export function playerTag(): string {
  return anonymousId()
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest
    try {
      req = indexedDB.open(DB_NAME, 1)
    } catch {
      resolve(null)
      return
    }
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(null)
    req.onblocked = () => resolve(null)
  })
}

async function idbGet(): Promise<unknown> {
  const db = await openDb()
  if (!db) return undefined
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readonly')
      const req = tx.objectStore(DB_STORE).get(DB_KEY)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(undefined)
      tx.oncomplete = () => db.close()
    } catch {
      db.close()
      resolve(undefined)
    }
  })
}

async function idbPut(save: GameSave): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readwrite')
      tx.objectStore(DB_STORE).put(save, DB_KEY)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

async function idbDelete(): Promise<void> {
  const db = await openDb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, 'readwrite')
      tx.objectStore(DB_STORE).delete(DB_KEY)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

function readLsRaw(): string | null {
  try {
    return localStorage.getItem(LS_KEY)
  } catch {
    return null
  }
}

function removeLs(): void {
  try {
    localStorage.removeItem(LS_KEY)
  } catch {
    /* storage blocked */
  }
}

interface Decoded {
  save: GameSave | null
  notice: string | null
  keep: boolean
  corrupt: boolean
}

function decode(raw: unknown): Decoded {
  if (raw === null || raw === undefined) return { save: null, notice: null, keep: false, corrupt: false }
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return { save: null, notice: 'The saved game on this device was damaged. Start a new founder or import a backup.', keep: false, corrupt: true }
    }
  }
  const c = checkSave(value)
  if (c.ok) return { save: c.save, notice: null, keep: true, corrupt: false }
  if (c.reason === 'newer') return { save: null, notice: c.msg, keep: true, corrupt: false }
  return { save: null, notice: c.reason === 'not-save' ? 'The saved game on this device was not readable. Start a new founder or import a backup.' : c.msg, keep: false, corrupt: true }
}

/** Loads the local save (localStorage now, IndexedDB too) before the title decides what to open. */
export function initSave(): Promise<void> {
  if (loadPromise) return loadPromise
  loadPromise = (async () => {
    let lsNotice: string | null = null
    const ls = decode(readLsRaw())
    if (ls.save) current = ls.save
    else if (ls.corrupt) {
      removeLs()
      lsNotice = ls.notice
    } else if (ls.notice) lsNotice = ls.notice

    const idb = decode(await idbGet())
    if (idb.save && (!current || idb.save.savedAt > current.savedAt)) {
      current = idb.save
      writeLsOnly(current)
    } else if (idb.corrupt) {
      void idbDelete()
    }
    if (current) emit({ savedAt: current.savedAt, source: 'local', notice: null })
    else if (lsNotice || idb.notice) emit({ notice: lsNotice ?? idb.notice })
    emit({ ready: true })
  })()
  return loadPromise
}

export const saveReady = () => loadPromise ?? initSave()

function writeLsOnly(save: GameSave): void {
  try {
    const json = JSON.stringify(save)
    if (json.length <= SAVE_MAX_BYTES) localStorage.setItem(LS_KEY, json)
  } catch {
    /* storage blocked: IndexedDB is still tried */
  }
}

function writeLocal(save: GameSave): void {
  current = save
  emit({ savedAt: save.savedAt, source: 'local', notice: null })
  writeLsOnly(save)
  void idbPut(save)
}

/** A save made from what the page already has (instant, before the next server export). */
function snapshotFromUi(): GameSave | null {
  const s = getUi()
  if (!s.me) return null
  const base = current && current.player.id === s.me.id ? current : null
  const sameCompany = !!base?.company && !!s.company && base.company.id === s.company.id
  return {
    app: SAVE_APP,
    version: SAVE_VERSION,
    savedAt: Date.now(),
    player: s.me,
    company: s.company,
    ...(base?.playerFta !== undefined ? { playerFta: base.playerFta } : {}),
    ...(sameCompany && base?.companyFta !== undefined ? { companyFta: base.companyFta } : {}),
    ...(sameCompany && base?.units ? { units: base.units } : {}),
    ...(sameCompany && base?.memories ? { memories: base.memories } : {}),
  }
}

/** Writes the current character to the browser right now. Safe to call when no one is playing. */
export function saveNow(): GameSave | null {
  const next = snapshotFromUi()
  if (!next) return current
  writeLocal(next)
  return next
}

/** Pulls the complete save (including module rows) from the server and stores it. */
export async function exportFromServer(quiet = true): Promise<GameSave | null> {
  if (!getUi().me || !net.connected) return current
  const r = await net.act('save_export', {})
  if (r.ok && r.data && typeof r.data === 'object') {
    const checked = checkSave((r.data as { save?: unknown }).save)
    if (checked.ok) {
      const save = { ...checked.save, savedAt: Date.now() }
      current = save
      emit({ savedAt: save.savedAt, source: 'server', notice: null })
      writeLsOnly(save)
      void idbPut(save)
      return save
    }
  }
  if (!quiet && r.msg) toast(r.msg, 'bad')
  return current
}

function later(fn: () => void, ms: number): void {
  if (pendingLocal) clearTimeout(pendingLocal)
  pendingLocal = setTimeout(() => {
    pendingLocal = null
    fn()
  }, ms)
}

function laterExport(ms: number): void {
  if (pendingExport) clearTimeout(pendingExport)
  pendingExport = setTimeout(() => {
    pendingExport = null
    if (getUi().me) void exportFromServer(true)
  }, ms)
}

/**
 * Called by the page when progress changes. Important events save at once and refresh the module
 * state; ordinary changes are grouped for a moment so a busy action does not write ten times.
 */
export function noteGameChange(important = false): void {
  if (!getUi().me) return
  if (important) {
    if (pendingLocal) clearTimeout(pendingLocal)
    saveNow()
    laterExport(900)
  } else {
    later(() => saveNow(), 450)
  }
}

/** Starts periodic saves and saves on tab hide/close. Call once at page start. */
export function startAutoSave(): void {
  if (started) return
  started = true
  initSave()
  setInterval(() => {
    if (!getUi().me) return
    saveNow()
    void exportFromServer(true)
  }, 20_000)
  const flush = () => {
    if (getUi().me) saveNow()
  }
  addEventListener('pagehide', flush)
  addEventListener('beforeunload', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
}

/** The full save as text for a manual backup. */
export async function saveAsText(): Promise<string | null> {
  const save = getUi().me ? (await exportFromServer(true)) ?? saveNow() : current
  if (!save) return null
  const checked = checkSave(save)
  if (!checked.ok) return null
  return JSON.stringify({ ...checked.save, savedAt: Date.now() }, null, 2)
}

export function saveFileName(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `founder-mode-save-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`
}

export interface LoadResult {
  ok: boolean
  msg: string
  save?: GameSave
}

/** Loads a parsed save into the game: into the current founder, or as a restore from the title. */
export async function loadSaveObject(raw: unknown): Promise<LoadResult> {
  const checked = checkSave(raw)
  if (!checked.ok) return { ok: false, msg: checked.msg }
  const save = checked.save
  if (!getUi().me) {
    net.send({ t: 'save_restore', save })
    return { ok: true, msg: 'Restoring your saved founder…', save }
  }
  const r = await net.act('save_import', { save })
  if (!r.ok) return { ok: false, msg: r.msg ?? 'Could not load that save.' }
  let loaded = save
  const data = r.data as { save?: unknown } | undefined
  if (data?.save) {
    const again = checkSave(data.save)
    if (again.ok) loaded = again.save
  }
  writeLocal({ ...loaded, savedAt: Date.now() })
  // Module views (crime, X, agents...) come from a fresh snapshot after an import.
  const f = await net.act('fta_state', {})
  if (f.ok && f.data) applyFta({ k: 'state', s: f.data as FtaSnapshot })
  toast('Saved game loaded.', 'good')
  return { ok: true, msg: 'Saved game loaded.', save: loaded }
}

/** Reads and validates a backup file chosen by the player. */
export async function readSaveFile(file: File): Promise<LoadResult> {
  if (file.size > SAVE_MAX_BYTES) return { ok: false, msg: 'That save file is too large to be a Founder Mode save.' }
  let text = ''
  try {
    text = await file.text()
  } catch {
    try {
      text = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader()
        fr.onload = () => resolve(String(fr.result ?? ''))
        fr.onerror = () => reject(new Error('read failed'))
        fr.readAsText(file)
      })
    } catch {
      return { ok: false, msg: 'Could not read that file.' }
    }
  }
  const checked = parseSaveText(text)
  if (!checked.ok) return { ok: false, msg: checked.msg }
  return loadSaveObject(checked.save)
}

/** Forgets a deleted character's local backup, so an automatic restore cannot bring it back. */
export function forgetSaveFor(playerId: string): void {
  if (current?.player.id !== playerId) return
  current = null
  removeLs()
  void idbDelete()
  emit({ savedAt: null, source: null, notice: null })
}

/** Makes a backup file download on desktop and mobile. */
export function downloadSave(text: string): void {
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = saveFileName()
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
