// FTA's own rows in the world's SQLite file: one JSON blob per player and per company (crime,
// Strava, X account; employees' errands, the product, leads, Y Combinator), chat threads (Slack,
// LinkedIn and X DMs) and the X timeline. Live copies stay in memory; changed ones are written
// within a few seconds, and right after any action that moves money.

import type { Database } from 'bun:sqlite'
import type { XPost } from '../src/shared/fta'

/** A key known not to be in the table, so asking again costs nothing. */
const MISS = Symbol('miss')

export class FtaStore {
  private readonly cache = new Map<string, unknown>()
  private readonly dirty = new Set<string>()
  /** The X timeline, newest last. */
  readonly posts: XPost[]

  constructor(readonly db: Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS fta_kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS fta_posts (id TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS fta_posts_at ON fta_posts(at);
    `)
    this.posts = (db.query('SELECT data FROM fta_posts ORDER BY at DESC LIMIT 400').all() as { data: string }[]).map((r) => JSON.parse(r.data) as XPost).reverse()
  }

  get<T>(k: string): T | undefined {
    if (this.cache.has(k)) {
      const v = this.cache.get(k)
      return v === MISS ? undefined : (v as T)
    }
    const row = this.db.query('SELECT v FROM fta_kv WHERE k = ?').get(k) as { v: string } | null
    const v = row ? (JSON.parse(row.v) as T) : undefined
    this.cache.set(k, v === undefined ? MISS : v)
    if (this.cache.size > 20_000) for (const key of this.cache.keys()) if (!this.dirty.has(key)) { this.cache.delete(key); break }
    return v
  }

  /** Stores a value (written at the next flush). */
  put(k: string, v: unknown): void {
    this.cache.set(k, v)
    this.dirty.add(k)
  }

  mark(k: string): void {
    if (this.cache.has(k) && this.cache.get(k) !== MISS) this.dirty.add(k)
  }

  del(k: string): void {
    this.cache.delete(k)
    this.dirty.delete(k)
    this.db.query('DELETE FROM fta_kv WHERE k = ?').run(k)
  }

  savePost(post: XPost): void {
    this.db.query('INSERT INTO fta_posts (id, at, data) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?3').run(post.id, post.at, JSON.stringify(post))
  }

  prunePosts(keep: number): void {
    this.db.query('DELETE FROM fta_posts WHERE at < (SELECT at FROM fta_posts ORDER BY at DESC LIMIT 1 OFFSET ?)').run(keep)
  }

  /** Writes changed rows: all of them, or as many as fit in `budgetMs` (the rest go next time). */
  flush(budgetMs = Infinity): void {
    if (!this.dirty.size) return
    const q = this.db.query('INSERT INTO fta_kv (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = ?2')
    const deadline = performance.now() + budgetMs
    this.db.transaction(() => {
      for (const k of this.dirty) {
        if (performance.now() > deadline) break
        const v = this.cache.get(k)
        if (v !== undefined && v !== MISS) q.run(k, JSON.stringify(v))
        this.dirty.delete(k)
      }
    })()
  }
}
