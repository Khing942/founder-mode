// The world on disk: one SQLite file (./data/world.db; mount a persistent disk at /app/data on
// Render). Players, companies, rented units and what NPCs remember are JSON rows; the server
// holds the live copies in memory and writes the changed ones back every few seconds. `meta`
// holds the world's version; `ext` holds modules' own rows (namespace, id, JSON); `positions` holds
// where each player last stood, a small row written every second while they move.

import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Company, NewsItem, Player } from '../src/shared/model'
import type { UnitState } from '../src/worlds/sf/maps'
import type { NpcMemory } from './prompts'

export class Store {
  readonly db: Database

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new Database(path, { create: true })
    // Smaller, more frequent WAL checkpoints: each one is a short pause instead of a long one.
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 256;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, account TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS players_account ON players(account);
      CREATE TABLE IF NOT EXISTS companies (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS units (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS memories (owner TEXT NOT NULL, npc TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (owner, npc));
      CREATE TABLE IF NOT EXISTS news (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ext (ns TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (ns, id));
      CREATE TABLE IF NOT EXISTS positions (id TEXT PRIMARY KEY, map TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL);
    `)
    // A WAL left by the last run is folded in now, not by the first save after a deploy.
    this.checkpoint()
  }

  /** Folds the write-ahead log into the database file (startup and shutdown). */
  checkpoint(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  }

  meta(key: string): string | undefined {
    return (this.db.query('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | null)?.value
  }
  setMeta(key: string, value: string): void {
    this.db.query('INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2').run(key, value)
  }
  /** Drops every rented unit: unit ids change when the map does. */
  clearUnits(): void {
    this.db.query('DELETE FROM units').run()
  }

  /** A module's row, or undefined. */
  ext<T>(ns: string, id: string): T | undefined {
    const row = this.db.query('SELECT data FROM ext WHERE ns = ? AND id = ?').get(ns, id) as { data: string } | null
    return row ? (JSON.parse(row.data) as T) : undefined
  }
  /** Every row of a module's namespace. */
  extAll<T>(ns: string): { id: string; data: T }[] {
    return (this.db.query('SELECT id, data FROM ext WHERE ns = ?').all(ns) as { id: string; data: string }[]).map((r) => ({ id: r.id, data: JSON.parse(r.data) as T }))
  }
  saveExt(ns: string, id: string, data: unknown): void {
    this.db.query('INSERT INTO ext (ns, id, data) VALUES (?1, ?2, ?3) ON CONFLICT(ns, id) DO UPDATE SET data = ?3').run(ns, id, JSON.stringify(data))
  }
  deleteExt(ns: string, id: string): void {
    this.db.query('DELETE FROM ext WHERE ns = ? AND id = ?').run(ns, id)
  }

  players(): { account: string; player: Player }[] {
    return (this.db.query('SELECT account, data FROM players').all() as { account: string; data: string }[]).map((r) => ({ account: r.account, player: JSON.parse(r.data) as Player }))
  }
  companies(): Company[] {
    return (this.db.query('SELECT data FROM companies').all() as { data: string }[]).map((r) => JSON.parse(r.data) as Company)
  }
  units(): UnitState[] {
    return (this.db.query('SELECT data FROM units').all() as { data: string }[]).map((r) => JSON.parse(r.data) as UnitState)
  }
  news(limit: number): NewsItem[] {
    return (this.db.query('SELECT data FROM news ORDER BY id DESC LIMIT ?').all(limit) as { data: string }[]).map((r) => JSON.parse(r.data) as NewsItem).reverse()
  }

  savePlayer(account: string, p: Player): void {
    this.db.query('INSERT INTO players (id, account, data, updated) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET data = ?3, updated = ?4').run(p.id, account, JSON.stringify(p), Date.now())
  }
  deletePlayer(id: string): void {
    this.db.query('DELETE FROM players WHERE id = ?').run(id)
    this.db.query('DELETE FROM positions WHERE id = ?').run(id)
  }
  positions(): { id: string; map: string; x: number; y: number }[] {
    return this.db.query('SELECT id, map, x, y FROM positions').all() as { id: string; map: string; x: number; y: number }[]
  }
  savePos(id: string, pos: { map: string; x: number; y: number }): void {
    this.db.query('INSERT INTO positions (id, map, x, y) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET map = ?2, x = ?3, y = ?4').run(id, pos.map, Math.round(pos.x), Math.round(pos.y))
  }
  deleteCompany(id: string): void {
    this.db.query('DELETE FROM companies WHERE id = ?').run(id)
  }
  saveCompany(c: Company): void {
    this.db.query('INSERT INTO companies (id, data, updated) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?2, updated = ?3').run(c.id, JSON.stringify(c), Date.now())
  }
  saveUnit(u: UnitState): void {
    if (!u.tenant && !u.furniture.length) this.db.query('DELETE FROM units WHERE id = ?').run(u.id)
    else this.db.query('INSERT INTO units (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2').run(u.id, JSON.stringify(u))
  }
  memory(owner: string, npc: string): NpcMemory | undefined {
    const row = this.db.query('SELECT data FROM memories WHERE owner = ? AND npc = ?').get(owner, npc) as { data: string } | null
    return row ? (JSON.parse(row.data) as NpcMemory) : undefined
  }
  saveMemory(owner: string, npc: string, m: NpcMemory): void {
    this.db.query('INSERT INTO memories (owner, npc, data) VALUES (?1, ?2, ?3) ON CONFLICT(owner, npc) DO UPDATE SET data = ?3').run(owner, npc, JSON.stringify(m))
  }
  /** Every NPC memory an owner (company or player) has. */
  memories(owner: string): { npc: string; data: NpcMemory }[] {
    return (this.db.query('SELECT npc, data FROM memories WHERE owner = ?').all(owner) as { npc: string; data: string }[]).map((r) => ({ npc: r.npc, data: JSON.parse(r.data) as NpcMemory }))
  }
  addNews(n: NewsItem): void {
    this.db.query('INSERT INTO news (data) VALUES (?)').run(JSON.stringify(n))
    // Keep the latest 500.
    this.db.query('DELETE FROM news WHERE id <= (SELECT MAX(id) - 500 FROM news)').run()
  }
  /** Deletes the news items whose text the test matches. */
  deleteNews(test: (text: string) => boolean): void {
    const rows = this.db.query('SELECT id, data FROM news').all() as { id: number; data: string }[]
    for (const r of rows) if (test((JSON.parse(r.data) as NewsItem).text)) this.db.query('DELETE FROM news WHERE id = ?').run(r.id)
  }
  transaction(fn: () => void): void {
    this.db.transaction(fn)()
  }
}
