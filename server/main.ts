// The hosted game (Render web service, Dockerfile): the built page, the shared world over a
// WebSocket at /ws, a public leaderboard at /api/leaderboard, and /healthz. The world is saved to
// ./data/world.db every few seconds and on shutdown.
//   bun run build && bun run serve
// Never send X-Frame-Options or a frame-ancestors CSP: Community plays the game in a frame.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import { WORLD_VERSION } from '../src/shared/model'
import { PEER_HZ } from '../src/shared/protocol'
import { buildCity } from '../src/worlds/sf/city'
import { aiAvailable, aiStats } from './ai'
import { Store } from './db'
import { hookStats, resetPerf, timed } from './perf'
import { store as ftaStore } from './fta-core'
import { warmPlaces } from './fta-places'
import { warmRuns } from './runs'
import { warmGroups } from './kit'
import { warmHousing } from './housing'
import { warmRivals } from './rivals' // fta: rival haunts and the calendar's venues, worked out before the first tick
import { warmLinkedIn } from './social' // fta: LinkedIn's people and search index
import { clientIp } from './client-ip'
import { sitePage } from './tycoon'
import { type NetStats, type Session, type SocketData, World } from './world'

const MAX_SOCKETS = 800
/** How long one save slice may write (ms); the rest waits a second. */
const SAVE_SLICE_MS = 4
const SOCKETS_PER_IP = 12
const headers = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }

const pct = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]! * 100) / 100
}

/** Server health for /api/stats: tick and peer-pass times, CPU since the last call, memory, network. */
function perf(net: NetStats, last: { at: number; cpu: NodeJS.CpuUsage; bytes: number }) {
  const now = performance.now()
  const cpu = process.cpuUsage()
  const wall = Math.max(1, now - last.at) * 1000
  const used = cpu.user - last.cpu.user + (cpu.system - last.cpu.system)
  const mem = process.memoryUsage()
  const out = {
    tickP50: pct(net.tickMs, 0.5),
    tickP99: pct(net.tickMs, 0.99),
    peersP50: pct(net.peersMs, 0.5),
    peersP99: pct(net.peersMs, 0.99),
    cpuPct: Math.round((used / wall) * 1000) / 10,
    rssMB: Math.round(mem.rss / 1e6),
    heapMB: Math.round(mem.heapUsed / 1e6),
    bytesOut: net.bytes,
    bytesPerSec: Math.round(((net.bytes - last.bytes) * 1e6) / wall),
    batches: net.batches,
    dropped: net.dropped,
    slow: net.slow,
  }
  last.at = now
  last.cpu = cpu
  last.bytes = net.bytes
  return out
}

export function startServer(port: number, opts: { dataDir?: string; clientDir?: string } = {}) {
  const store = new Store(opts.dataDir === ':memory:' ? ':memory:' : join(opts.dataDir ?? join(process.cwd(), 'data'), 'world.db'))
  buildCity()
  warmPlaces()
  warmGroups()
  warmHousing()
  const world = new World(store)
  warmRuns()
  warmRivals() // fta:
  warmLinkedIn() // fta:
  // Companies with staff run errands from the first tick: their rows load now, not in that tick.
  for (const c of world.companies.values()) if (c.employees.length) ftaStore(world).get(`c:${c.id}`)
  const root = normalize(opts.clientDir ?? join(process.cwd(), 'dist', 'client'))
  // The page's build (its index.html names hashed assets) plus the world's shape: pages that saw
  // another version reload once.
  const index = join(root, 'index.html')
  const build = existsSync(index) ? createHash('sha256').update(readFileSync(index)).digest('hex').slice(0, 10) : 'dev'
  world.version = `${WORLD_VERSION}.${build}`
  const gzipped = new Map<string, Uint8Array<ArrayBuffer>>()
  const perIp = new Map<string, number>()
  const sessions = new WeakMap<object, Session>()
  const lastPerf = { at: performance.now(), cpu: process.cpuUsage(), bytes: 0 }

  async function page(request: Request): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers })
    let path: string
    try {
      path = decodeURIComponent(new URL(request.url).pathname)
    } catch {
      return new Response(null, { status: 400, headers })
    }
    let file = normalize(join(root, path === '/' ? 'index.html' : path))
    let isFile = file.startsWith(root + sep) && (await stat(file).then((s) => s.isFile(), () => false))
    if (!isFile && !path.includes('.')) {
      file = join(root, 'index.html')
      isFile = await stat(file).then((s) => s.isFile(), () => false)
    }
    if (!isFile) return new Response('Not found', { status: 404, headers })
    const found = Bun.file(file)
    const out: Record<string, string> = { ...headers, 'Content-Type': found.type, 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', Vary: 'Accept-Encoding' }
    if (!/\bgzip\b/.test(request.headers.get('accept-encoding') ?? '')) return new Response(request.method === 'HEAD' ? null : found, { headers: out })
    let body = gzipped.get(file)
    if (!body) gzipped.set(file, (body = Bun.gzipSync(new Uint8Array(await found.arrayBuffer()))))
    return new Response(request.method === 'HEAD' ? null : body, { headers: { ...out, 'Content-Encoding': 'gzip' } })
  }

  const server = Bun.serve<SocketData>({
    port,
    async fetch(request, srv) {
      const url = new URL(request.url)
      if (url.pathname === '/healthz') return Response.json({ ok: true, online: world.online.size, ai: aiAvailable() }, { headers: { 'Cache-Control': 'no-store' } })
      if (url.pathname === '/api/leaderboard') return Response.json({ rows: world.leaderboard(), news: world.news.slice(-20) }, { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
      // A local load test may start the measurements over between its phases.
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(srv.requestIP(request)?.address ?? '')
      // A local load test may collect garbage first, to read what is really kept.
      if (url.pathname === '/api/stats' && url.searchParams.has('gc') && local) Bun.gc(true)
      if (url.pathname === '/api/stats' && url.searchParams.has('reset') && local) {
        resetPerf()
        world.net.tickMs.length = 0
        world.net.peersMs.length = 0
      }
      if (url.pathname === '/api/stats') return Response.json({ ai: aiStats(), players: world.players.size, companies: world.companies.size, online: world.online.size, perf: perf(world.net, lastPerf), hooks: hookStats(25) }, { headers: { 'Cache-Control': 'no-store' } })
      // A company's website (the money game builds it): plain HTML, every word escaped, no scripts.
      const site = /^\/site\/([\w-]{1,80})$/.exec(url.pathname)
      if (site) {
        const html = sitePage(world, site[1]!)
        if (!html) return new Response('Not found', { status: 404, headers })
        return new Response(html, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" } })
      }
      if (url.pathname === '/ws') {
        // The rightmost X-Forwarded-For entry is the one Render's proxy wrote; the rest is the client's say-so.
        const peer = srv.requestIP(request)?.address ?? 'unknown'
        const ip = clientIp(request.headers.get('x-forwarded-for'), peer)
        if (world.sessions.size >= MAX_SOCKETS || (perIp.get(ip) ?? 0) >= SOCKETS_PER_IP) return new Response('Busy', { status: 503, headers })
        if (srv.upgrade(request, { data: { ip, peer } })) return undefined
        return new Response('Expected a WebSocket', { status: 400, headers })
      }
      return page(request)
    },
    websocket: {
      maxPayloadLength: 16 * 1024,
      idleTimeout: 120,
      // A page this far behind gets its sends dropped (counted in /api/stats) instead of buffering forever.
      backpressureLimit: 1024 * 1024,
      closeOnBackpressureLimit: false,
      open(ws) {
        perIp.set(ws.data.ip, (perIp.get(ws.data.ip) ?? 0) + 1)
        sessions.set(ws, world.open(ws))
      },
      message(ws, raw) {
        const s = sessions.get(ws)
        if (s) void world.message(s, raw)
      },
      close(ws) {
        const n = (perIp.get(ws.data.ip) ?? 1) - 1
        if (n <= 0) perIp.delete(ws.data.ip)
        else perIp.set(ws.data.ip, n)
        const s = sessions.get(ws)
        if (s) world.close(s)
      },
    },
  })

  const timers = [
    setInterval(() => world.tick(), 1000),
    setInterval(() => world.peers(), Math.round(1000 / PEER_HZ)),
    // Saves go out in small slices every second, off the tick, so a big save never stalls a batch.
    setInterval(() => {
      world.flush(SAVE_SLICE_MS)
      timed('fta.save', () => ftaStore(world).flush(SAVE_SLICE_MS))
    }, 1000),
    setInterval(() => timed('time', () => world.broadcast({ t: 'time', now: Date.now(), online: world.online.size })), 15_000),
  ]
  // Everything is written before the sockets close: where everyone stands, then FTA's rows.
  const stop = () => {
    for (const t of timers) clearInterval(t)
    world.shutdown()
    ftaStore(world).flush()
    store.checkpoint()
    server.stop(true)
  }
  return { server, world, stop }
}

if (import.meta.main) {
  const port = Number(process.env.PORT) || 3000
  const { stop } = startServer(port)
  console.log(`Founder Mode on port ${port} (model: ${aiAvailable() ? 'connected' : 'none, rule-based characters'})`)
  // A deploy sends SIGTERM: save everyone synchronously, once, then exit.
  let stopping = false
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.on(sig, () => {
      if (stopping) return
      stopping = true
      try {
        stop()
        console.log(`[world] ${sig}: saved, exiting`)
      } catch (e) {
        console.error(`[world] ${sig}: save failed`, e)
      }
      process.exit(0)
    })
}
