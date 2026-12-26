// Load test: starts the world server in its own process on a throwaway database, connects N
// simulated players that walk around San Francisco, chat now and then and take cheap actions,
// and reports the server's tick and peer-pass times, CPU, memory, bytes per client and dropped
// or slow sends (from /api/stats), plus what the bots saw (peer batch intervals, bytes received)
// and the slowest tick hooks; then the same idle, with everyone gone but their companies kept.
//   bun scripts/loadtest.ts [players=150] [seconds=40] [noidle] [--seed N] [--restart]
// --seed N first fills the save with N offline founders and companies that have weeks of history,
// logs, contacts and FTA rows, like a world that has been live for a while.
// --restart then stops the server, starts it again on the same save (a deploy), reconnects the
// players and reports the hooks from the first tick on, catch-up included.
// The server runs without model keys (rule-based characters), so a run costs nothing.

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TILE = 32

async function run() {
  const players = process.argv[2] !== undefined && isFinite(Number(process.argv[2])) ? Number(process.argv[2]) : 150
  const seconds = Number(process.argv[3]) || 40
  const port = 5400 + Math.floor(Math.random() * 400)
  const dir = mkdtempSync(join(tmpdir(), 'fta-load-'))
  const env = { ...process.env }
  for (const k of ['LUMINAL_API_KEY', 'FREEBUFF_API_KEY', 'DEEPSEEK_API_KEY']) delete env[k]
  const seedAt = process.argv.indexOf('--seed')
  const seed = seedAt > 0 ? Number(process.argv[seedAt + 1]) || 0 : 0
  let server = Bun.spawn(['bun', import.meta.path, '--serve', String(port), dir, String(seed)], { cwd: join(import.meta.dir, '..'), env, stdout: 'pipe', stderr: 'inherit' })
  try {
    await waitFor(`http://127.0.0.1:${port}/healthz`, 60_000)
    console.log(`server up on ${port}; connecting ${players} players for ${seconds}s`)
    const bots = await connectAll(port, players)
    const warm = 5_000
    await Bun.sleep(warm)
    for (const b of bots) b.reset()
    await stats(port, true) // starts the measurements and the server's CPU window
    const samples: Perf[] = []
    const end = Date.now() + seconds * 1000
    let hooks: Hook[] = []
    while (Date.now() < end) {
      await Bun.sleep(5_000)
      const st = await stats(port)
      samples.push(st.perf)
      hooks = st.hooks
    }
    const last = samples[samples.length - 1]!
    const intervals = bots.flatMap((b) => b.intervals)
    const received = bots.reduce((a, b) => a + b.bytes, 0)
    const out = {
      players,
      connected: bots.filter((b) => b.open).length,
      seconds,
      tickP50ms: last.tickP50,
      tickP99ms: last.tickP99,
      peerPassP50ms: last.peersP50,
      peerPassP99ms: last.peersP99,
      cpuPct: Math.round((samples.reduce((a, s) => a + s.cpuPct, 0) / samples.length) * 10) / 10,
      rssMB: Math.max(...samples.map((s) => s.rssMB)),
      heapMB: Math.max(...samples.map((s) => s.heapMB)),
      serverBytesPerSecPerClient: Math.round(samples.reduce((a, s) => a + s.bytesPerSec, 0) / samples.length / players),
      botBytesPerSecPerClient: Math.round(received / seconds / players),
      peerBatchIntervalP50ms: pct(intervals, 0.5),
      peerBatchIntervalP99ms: pct(intervals, 0.99),
      peersInViewAvg: Math.round((bots.reduce((a, b) => a + b.peers.size, 0) / bots.length) * 10) / 10,
      droppedSends: last.dropped,
      slowSkips: last.slow,
      actsOk: bots.reduce((a, b) => a + b.actsOk, 0),
      actsFailed: bots.reduce((a, b) => a + b.actsFailed, 0),
    }
    console.log(JSON.stringify(out, null, 2))
    console.log('slowest hooks under load (ms):')
    for (const h of hooks.slice(0, 16)) console.log(`  ${h.name.padEnd(18)} p50 ${h.p50}  p99 ${h.p99}  max ${h.max}  runs ${h.runs}`)
    for (const b of bots) b.close()
    // Idle: everyone left, their characters and companies stay in the world.
    if (players && process.argv[4] !== 'noidle') {
      await Bun.sleep(5_000)
      await stats(port, true)
      await Bun.sleep(45_000)
      const idle = await stats(port, false, true)
      console.log(JSON.stringify({ idle: { players: idle.players, companies: idle.companies, tickP50ms: idle.perf.tickP50, tickP99ms: idle.perf.tickP99, cpuPct: idle.perf.cpuPct, rssMB: idle.perf.rssMB, heapMB: idle.perf.heapMB } }))
      console.log('slowest hooks idle (ms):')
      for (const h of idle.hooks.slice(0, 10)) console.log(`  ${h.name.padEnd(18)} p50 ${h.p50}  p99 ${h.p99}  max ${h.max}  runs ${h.runs}`)
    }
    if (process.argv.includes('--restart')) {
      // A deploy: stop (SIGTERM flushes the save), start again on the same save, players come back.
      server.kill('SIGTERM')
      await server.exited
      server = Bun.spawn(['bun', import.meta.path, '--serve', String(port), dir, '0'], { cwd: join(import.meta.dir, '..'), env, stdout: 'pipe', stderr: 'inherit' })
      await waitFor(`http://127.0.0.1:${port}/healthz`, 60_000)
      const again = await connectAll(port, players)
      await Bun.sleep(60_000)
      const after = await stats(port)
      console.log(JSON.stringify({ restart: { players: after.players, companies: after.companies, tickP50ms: after.perf.tickP50, tickP99ms: after.perf.tickP99, rssMB: after.perf.rssMB } }))
      console.log('slowest hooks since the restart, catch-up included (ms):')
      for (const h of after.hooks.slice(0, 14)) console.log(`  ${h.name.padEnd(18)} p50 ${h.p50}  p99 ${h.p99}  max ${h.max}  runs ${h.runs}`)
      for (const b of again) b.close()
    }
  } finally {
    server.kill()
    await server.exited
    rmSync(dir, { recursive: true, force: true })
  }
}

interface Perf {
  tickP50: number
  tickP99: number
  peersP50: number
  peersP99: number
  cpuPct: number
  rssMB: number
  heapMB: number
  bytesPerSec: number
  dropped: number
  slow: number
}

interface Hook {
  name: string
  p50: number
  p99: number
  max: number
  runs: number
}

async function stats(port: number, reset = false, gc = false): Promise<{ perf: Perf; hooks: Hook[]; players: number; companies: number }> {
  const q = [reset ? 'reset=1' : '', gc ? 'gc=1' : ''].filter(Boolean).join('&')
  return (await (await fetch(`http://127.0.0.1:${port}/api/stats${q ? `?${q}` : ''}`)).json()) as { perf: Perf; hooks: Hook[]; players: number; companies: number }
}

async function waitFor(url: string, ms: number) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await fetch(url).then((r) => r.ok, () => false)) return
    await Bun.sleep(250)
  }
  throw new Error('server did not start')
}

const pct = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]!)
}

/** A simulated player: half crowd downtown, half spread over the city. */
class Bot {
  ws: WebSocket
  open = false
  bytes = 0
  intervals: number[] = []
  peers = new Set<string>()
  actsOk = 0
  actsFailed = 0
  private lastPv = 0
  private x: number
  private y: number
  /** The area the bot walks in, px: [x0, y0, x1, y1]. */
  private box: [number, number, number, number]
  private dx = 0
  private dy = 0
  private next = 1
  private timers: ReturnType<typeof setInterval>[] = []

  constructor(port: number, readonly i: number, ready: () => void) {
    const crowd = i % 2 === 0
    this.box = crowd ? [900 * TILE, 600 * TILE, 1020 * TILE, 720 * TILE] : [200 * TILE, 200 * TILE, 1600 * TILE, 1600 * TILE]
    this.x = this.box[0] + Math.random() * (this.box[2] - this.box[0])
    this.y = this.box[1] + Math.random() * (this.box[3] - this.box[1])
    // Each bot looks like its own visitor (the server caps sockets per address).
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'x-forwarded-for': `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}` } } as unknown as string[])
    this.ws.onopen = () => {
      this.open = true
      this.send({ t: 'hello', key: `loadtest-bot-key-${i}-${Math.random().toString(36).slice(2)}` })
    }
    this.ws.onclose = () => (this.open = false)
    this.ws.onmessage = (e) => {
      const raw = String(e.data)
      this.bytes += raw.length
      const m = JSON.parse(raw) as { t: string; ok?: boolean; reset?: boolean; up?: [string][]; gone?: string[] }
      if (m.t === 'res') m.ok ? this.actsOk++ : this.actsFailed++
      else if (m.t === 'hello') this.send({ t: 'create', name: `Bot${i}${Math.random().toString(36).slice(2, 6)}`, look: {} })
      else if (m.t === 'joined') {
        // The company is the wallet: found one, then land.
        this.act('company_create', { name: `Botco ${i} ${Math.random().toString(36).slice(2, 6)}`, oneLiner: 'Load testing the city', idea: 'Software that measures how many founders a city server can hold at once.' })
        this.act('land', {})
        this.start()
        ready()
      } else if (m.t === 'pv') {
        const now = performance.now()
        if (this.lastPv) this.intervals.push(now - this.lastPv)
        this.lastPv = now
        if (m.reset) this.peers.clear()
        for (const u of m.up ?? []) this.peers.add(u[0])
        for (const g of m.gone ?? []) this.peers.delete(g)
      }
    }
  }

  private send(m: unknown) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m))
  }

  private act(a: string, p: Record<string, unknown>) {
    this.send({ t: 'act', id: this.next++, a, p })
  }

  private start() {
    // Walk at 7 tiles a second, turning now and then, sending 10 positions a second.
    this.timers.push(
      setInterval(() => {
        if (Math.random() < 0.05 || (!this.dx && !this.dy)) {
          const a = Math.random() * Math.PI * 2
          const moving = Math.random() < 0.8
          this.dx = moving ? Math.cos(a) * 7 * TILE * 0.1 : 0
          this.dy = moving ? Math.sin(a) * 7 * TILE * 0.1 : 0
        }
        // Bounce off the edges of its area.
        if (this.x + this.dx < this.box[0] || this.x + this.dx > this.box[2]) this.dx = -this.dx
        if (this.y + this.dy < this.box[1] || this.y + this.dy > this.box[3]) this.dy = -this.dy
        this.x += this.dx
        this.y += this.dy
        this.send({ t: 'pos', map: 'sf', x: this.x, y: this.y, dir: Math.abs(this.dx) > Math.abs(this.dy) ? (this.dx > 0 ? 2 : 1) : this.dy > 0 ? 0 : 3, pose: 'walk', ride: null, moving: !!(this.dx || this.dy) })
      }, 100),
    )
    this.timers.push(
      setInterval(() => {
        if (Math.random() < 0.3) this.send({ t: 'chat', ch: 'local', text: ['anyone hiring?', 'this fog though', 'just raised a pre-seed', 'Waymo or Lime?', 'demo day tomorrow'][Math.floor(Math.random() * 5)] })
        const r = Math.random()
        if (r < 0.3) this.act('challenges', {})
        else if (r < 0.45) this.act('homes', {})
        else if (r < 0.6) this.act('skip', { activity: 'wait', hours: 1 })
        else if (r < 0.7) this.act('hurt', { severity: 0.1, cause: 'fall' })
        else if (r < 0.85) this.act('li_search', [{}, { q: 'seed investor in fintech' }, { role: 'engineer' }, { q: 'senior', open: true }, { q: 'ML engineer Mission' }][Math.floor(Math.random() * 5)]!)
      }, 5_000 + Math.random() * 5_000),
    )
  }

  reset() {
    this.bytes = 0
    this.intervals = []
  }

  close() {
    for (const t of this.timers) clearInterval(t)
    this.ws.close()
  }
}

async function connectAll(port: number, n: number): Promise<Bot[]> {
  const bots: Bot[] = []
  let ready = 0
  for (let i = 0; i < n; i++) {
    bots.push(new Bot(port, i, () => ready++))
    if (i % 25 === 24) await Bun.sleep(200)
  }
  const until = Date.now() + 60_000
  while (ready < n && Date.now() < until) await Bun.sleep(100)
  if (ready < n) console.warn(`only ${ready} of ${n} players joined`)
  return bots
}

// Last, so every helper above is initialised before it runs.
if (process.argv[2] === '--serve') {
  if (Number(process.argv[5])) await seedWorld(process.argv[4]!, Number(process.argv[5]))
  const { startServer } = await import('../server/main')
  startServer(Number(process.argv[3]), { dataDir: process.argv[4] })
  console.log('ready')
} else await run()

/** Fills a save with `n` offline founders and their companies, as if the world had run for weeks. */
async function seedWorld(dir: string, n: number): Promise<void> {
  const { Store } = await import('../server/db')
  const { World } = await import('../server/world')
  const { cf, pf, store } = await import('../server/fta-core')
  const { buildCity } = await import('../src/worlds/sf/city')
  const { newCompany, newPlayer } = await import('../src/worlds/sf/sim')
  const { fallbackThesis } = await import('../server/prompts')
  const { randomLook } = await import('../src/engine/art/people')
  buildCity()
  const w = new World(new Store(join(dir, 'world.db')))
  const day = 2900
  for (let i = 0; i < n; i++) {
    const p = newPlayer(`p_seed${i}`, `Seed${i}`, randomLook(`s${i}`), Date.now(), day)
    p.intro.phase = 'done'
    p.contacts = Array.from({ length: 150 }, (_, k) => ({ key: `npc|${i}|${k}`, name: `Person ${k}`, role: 'Engineer', where: 'a cafe', met: day - k }))
    const c = newCompany(`c_seed${i}`, p, `Seedco ${i}`, 'A company that has been around', 'Software for teams in San Francisco that need to move faster.', fallbackThesis('b2b saas for logistics teams'), day - 60)
    p.companyId = c.id
    c.history = Array.from({ length: 120 }, (_, d) => ({ day: day - 120 + d, cash: 50_000 + d * 100, mrr: d * 50, users: d * 10, burn: 8000, valuation: 2e6 + d * 1e4 }))
    c.log = Array.from({ length: 200 }, (_, k) => ({ day: day - k, text: `Something happened at Seedco ${i} on day ${k}: a customer, a hire, a bug, a launch.` }))
    c.product.version = 2
    c.product.launched = true
    c.users = 1200
    c.mrr = 6000
    c.employees = i % 3 ? [] : Array.from({ length: 6 }, (_, k) => ({ key: `e|${i}|${k}`, name: `Emp ${k}`, role: 'engineer', title: 'Engineer', look: randomLook(`e${i}${k}`), skills: { engineering: 60 }, salary: 150_000, equity: 0.5, morale: 70, performance: 1, hired: day - 30, contribution: { eng: 0, sales: 0, marketing: 0, other: 0 } }))
    w.players.set(p.id, p)
    w.accountOf.set(p.id, `acct${i}`)
    w.companies.set(c.id, c)
    w.savePlayer(p)
    w.saveCompany(c)
    cf(w, c)
    pf(w, p)
  }
  w.flush()
  store(w).flush()
  w.store.db.close()
}
