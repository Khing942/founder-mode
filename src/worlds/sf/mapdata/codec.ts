// The compact text encoding of the map data: unsigned varints in a URL-safe base-64 alphabet,
// five bits per character with the sixth bit marking "more follows"; signed numbers zig-zagged.
// Point lists are deltas from the previous point in the stream.

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const DEC = new Int8Array(128).fill(-1)
for (let i = 0; i < ALPHA.length; i++) DEC[ALPHA.charCodeAt(i)] = i

export class Writer {
  private out: string[] = []
  private x = 0
  private y = 0
  uint(v: number): this {
    if (v < 0 || !Number.isInteger(v)) throw new Error(`bad uint ${v}`)
    do {
      const chunk = v % 32
      v = Math.floor(v / 32)
      this.out.push(ALPHA[v > 0 ? chunk | 32 : chunk]!)
    } while (v > 0)
    return this
  }
  int(v: number): this {
    return this.uint(v >= 0 ? v * 2 : -v * 2 - 1)
  }
  /** A point list: its length, then each point as a delta from the stream's last point. */
  points(pts: readonly (readonly [number, number])[]): this {
    this.uint(pts.length)
    for (const [x, y] of pts) {
      this.int(x - this.x).int(y - this.y)
      this.x = x
      this.y = y
    }
    return this
  }
  point(x: number, y: number): this {
    return this.points([[x, y]])
  }
  toString(): string {
    return this.out.join('')
  }
}

export class Reader {
  private i = 0
  private x = 0
  private y = 0
  constructor(private readonly s: string) {}
  get done(): boolean {
    return this.i >= this.s.length
  }
  uint(): number {
    let v = 0
    let mul = 1
    for (;;) {
      const c = DEC[this.s.charCodeAt(this.i++)]!
      v += (c & 31) * mul
      if (!(c & 32)) return v
      mul *= 32
    }
  }
  int(): number {
    const z = this.uint()
    return z % 2 ? -(z + 1) / 2 : z / 2
  }
  /** A point list as flat [x0, y0, x1, y1, ...] in stored units. */
  points(): number[] {
    const n = this.uint()
    const out = new Array<number>(n * 2)
    for (let k = 0; k < n; k++) {
      this.x += this.int()
      this.y += this.int()
      out[k * 2] = this.x
      out[k * 2 + 1] = this.y
    }
    return out
  }
  point(): [number, number] {
    const p = this.points()
    return [p[0]!, p[1]!]
  }
  /** A point list read into `out` from `at` (flat x, y in stored units); returns how many points. */
  pointsInto(out: { [i: number]: number; length: number }, at: number): number {
    const n = this.uint()
    for (let k = 0; k < n; k++) {
      this.x += this.int()
      this.y += this.int()
      out[at + k * 2] = this.x
      out[at + k * 2 + 1] = this.y
    }
    return n
  }
}
