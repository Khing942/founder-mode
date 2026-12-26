// The page's connection to the world: one WebSocket that reconnects, a key kept in
// localStorage (who you are, without a sign-in), request/response for actions, and the peer
// table: the server sends peer changes (`pv`) at a steady rate; this keeps every peer's latest
// state and hands listeners both the change and a full `peers` list.
import type { ClientMsg, PeerPos, ServerMsg } from '../shared/protocol'
import { anonymousId } from './anon'

/** The anonymous player ID (first-party cookie, mirrored in localStorage). */
export function deviceKey(): string {
  return anonymousId()
}

const VERSION_KEY = 'fta.version'

/**
 * True when this tab already saw a different server version (so it should reload). Remembers the
 * new one first, and reloads at most once a minute, so a reload can never loop.
 */
function staleBuild(version: string | undefined): boolean {
  if (!version) return false
  try {
    const seen = sessionStorage.getItem(VERSION_KEY)
    sessionStorage.setItem(VERSION_KEY, version)
    if (!seen || seen === version) return false
    const last = Number(sessionStorage.getItem(`${VERSION_KEY}.at`) ?? 0)
    if (Date.now() - last < 60_000) return false
    sessionStorage.setItem(`${VERSION_KEY}.at`, String(Date.now()))
    return true
  } catch {
    return false
  }
}

export interface ActResult {
  ok: boolean
  msg?: string
  data?: unknown
}

export class Net {
  private ws: WebSocket | null = null
  private nextId = 1
  private waiting = new Map<number, (r: ActResult) => void>()
  private listeners = new Set<(m: ServerMsg) => void>()
  private retry = 0
  /** The server's clock minus ours. */
  skew = 0
  connected = false
  onStatus: ((connected: boolean) => void) | null = null
  private wantChar: string | null = null
  /** Peers near you on `peerMap`, by id: their latest state. */
  readonly peerTable = new Map<string, PeerPos>()
  peerMap = ''
  /** The last batch's sequence number and server time. */
  peerSeq = 0
  peerAt = 0

  connect(): void {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(`${proto}//${location.host}/ws`)
    this.ws = ws
    ws.onopen = () => {
      this.connected = true
      this.retry = 0
      this.onStatus?.(true)
      this.send({ t: 'hello', key: deviceKey() })
    }
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as ServerMsg
      if (m.t === 'hello' || m.t === 'joined' || m.t === 'time') this.skew = m.now - Date.now()
      // A new server build or world: reload once, before joining, so the page and the world agree.
      if ((m.t === 'hello' || m.t === 'joined') && staleBuild(m.version)) return location.reload()
      if (m.t === 'hello' && this.wantChar) this.send({ t: 'select', id: this.wantChar })
      if (m.t === 'joined') this.wantChar = m.me.id
      if (m.t === 'res') {
        const done = this.waiting.get(m.id)
        this.waiting.delete(m.id)
        done?.({ ok: m.ok, msg: m.msg, data: m.data })
        return
      }
      for (const l of this.listeners) l(m)
      if (m.t === 'pv') {
        this.applyPeers(m)
        const list = [...this.peerTable.values()]
        for (const l of this.listeners) l({ t: 'peers', map: m.map, list })
      }
    }
    ws.onclose = () => {
      this.connected = false
      this.peerTable.clear()
      this.peerMap = ''
      this.onStatus?.(false)
      for (const [, done] of this.waiting) done({ ok: false, msg: 'Connection lost.' })
      this.waiting.clear()
      const delay = Math.min(10_000, 500 * 2 ** this.retry++)
      setTimeout(() => this.connect(), delay)
    }
  }

  /** Forget the character to rejoin after a reconnect (back at the title screen). */
  forget(): void {
    this.wantChar = null
  }

  private applyPeers(m: Extract<ServerMsg, { t: 'pv' }>): void {
    if (m.reset || m.map !== this.peerMap) {
      this.peerTable.clear()
      this.peerMap = m.map
    }
    for (const e of m.up) this.peerTable.set(e[0], e)
    for (const id of m.gone) this.peerTable.delete(id)
    this.peerSeq = m.seq
    this.peerAt = m.at
  }

  on(fn: (m: ServerMsg) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  send(m: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m))
  }

  act(a: string, p: Record<string, unknown> = {}): Promise<ActResult> {
    if (!this.connected) return Promise.resolve({ ok: false, msg: 'Not connected. Reconnecting…' })
    const id = this.nextId++
    return new Promise((resolve) => {
      this.waiting.set(id, resolve)
      this.send({ t: 'act', id, a, p })
      setTimeout(() => {
        if (this.waiting.delete(id)) resolve({ ok: false, msg: 'The server took too long.' })
      }, 45_000)
    })
  }

  now(): number {
    return Date.now() + this.skew
  }
}

export const net = new Net()
