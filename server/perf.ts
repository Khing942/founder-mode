// Where the server's time goes: every tick hook, save and broadcast runs inside `timed(name)`, and
// /api/stats lists the slowest by p99. Cheap enough to leave on (two performance.now() calls and a
// ring push per section).

const RING = 600
const rings = new Map<string, number[]>()

export function record(name: string, ms: number): void {
  let r = rings.get(name)
  if (!r) rings.set(name, (r = []))
  r.push(ms)
  if (r.length > RING) r.shift()
}

/** Runs `fn` and records how long it took under `name`. */
export function timed<T>(name: string, fn: () => T): T {
  const t = performance.now()
  try {
    return fn()
  } finally {
    record(name, performance.now() - t)
  }
}

/** Starts the measurements over (the load test's phases). */
export function resetPerf(): void {
  rings.clear()
}

const q = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]! : 0)
const r2 = (n: number) => Math.round(n * 100) / 100

export interface HookStat {
  name: string
  p50: number
  p99: number
  max: number
  /** Milliseconds spent in the last RING runs. */
  total: number
  runs: number
}

/** The slowest sections by p99, then total. */
export function hookStats(top = 20): HookStat[] {
  const out: HookStat[] = []
  for (const [name, r] of rings) {
    const s = [...r].sort((a, b) => a - b)
    out.push({ name, p50: r2(q(s, 0.5)), p99: r2(q(s, 0.99)), max: r2(s[s.length - 1] ?? 0), total: r2(r.reduce((a, b) => a + b, 0)), runs: r.length })
  }
  return out.sort((a, b) => b.p99 - a.p99 || b.total - a.total).slice(0, top)
}
