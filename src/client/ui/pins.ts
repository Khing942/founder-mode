// Map pins drawn on a canvas (the minimap, Google Maps, over the city): a round head with a pixel
// glyph (a house for home, a briefcase for the office, a star for the objective, a dollar for the
// Dallas Farmers Market) on a point, and the same pin held at the edge with an arrow when its place is out of view.

import { MARKET } from '../../shared/market'

export type PinKind = 'home' | 'office' | 'goal' | 'market' | 'story' | 'side'

const INK = '#0b1a17'
export const PIN_COLOR: Record<PinKind, string> = { home: '#4fcf7f', office: '#6f9cff', goal: '#ff9a4d', market: '#5fd6a4', story: '#ffd166', side: '#ff8fb3' }

/** The market as a minimap pin's place. */
export const MARKET_PIN = { door: { x: Math.floor(MARKET.x), y: Math.floor(MARKET.y) }, map: MARKET.map }

/** 7 x 7 glyphs: '#' is drawn. */
const GLYPH: Record<PinKind, string[]> = {
  home: ['...#...', '..###..', '.#####.', '#######', '.##.##.', '.##.##.', '.#####.'],
  office: ['..###..', '..#.#..', '#######', '#######', '###.###', '#######', '#######'],
  goal: ['...#...', '...#...', '#######', '.#####.', '..###..', '.##.##.', '.#...#.'],
  market: ['...#...', '.#####.', '#..#...', '.#####.', '...#..#', '.#####.', '...#...'],
  story: ['...#...', '..#.#..', '..#.#..', '..#.#..', '...#...', '...#...', '...#...'],
  side: ['.#...#.', '#######', '#######', '.#####.', '..###..', '...#...', '.......'],
}

/** A pin whose point is at (x, y); `s` scales it (1 on the minimap). */
export function drawPin(ctx: CanvasRenderingContext2D, kind: PinKind, x: number, y: number, s = 1): void {
  const r = 7 * s
  const cy = y - r - 5 * s
  ctx.save()
  ctx.fillStyle = INK
  ctx.beginPath()
  ctx.moveTo(x, y + s)
  ctx.lineTo(x - r * 0.75, cy + r * 0.3)
  ctx.lineTo(x + r * 0.75, cy + r * 0.3)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x, cy, r + 1.5 * s, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = PIN_COLOR[kind]
  ctx.beginPath()
  ctx.moveTo(x, y - 1.5 * s)
  ctx.lineTo(x - r * 0.55, cy + r * 0.4)
  ctx.lineTo(x + r * 0.55, cy + r * 0.4)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.arc(x, cy, r, 0, Math.PI * 2)
  ctx.fill()
  // The glyph, in ink on the light pins and white on the dark ones.
  const px = Math.max(1, Math.round(1.4 * s))
  const g = GLYPH[kind]
  const gx = Math.round(x - (7 * px) / 2)
  const gy = Math.round(cy - (7 * px) / 2)
  ctx.fillStyle = kind === 'office' ? '#ffffff' : INK
  for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) if (g[j]![i] === '#') ctx.fillRect(gx + i * px, gy + j * px, px, px)
  ctx.restore()
}

/** A short label beside a pin, outlined so it reads on any map. */
export function pinLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, s = 1): void {
  ctx.save()
  ctx.font = `700 ${Math.round(9 * s)}px "Pixelify Sans", monospace`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 3 * s
  ctx.strokeStyle = INK
  ctx.strokeText(text, x, y)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(text, x, y)
  ctx.restore()
}

/**
 * A pin for a point in a w x h view: drawn where it is when inside, otherwise held at the edge with
 * an arrow pointing the way. Returns where the pin's point ended up and whether it's at the edge.
 */
export function drawPinInView(ctx: CanvasRenderingContext2D, kind: PinKind, x: number, y: number, w: number, h: number, s = 1, label?: string): { x: number; y: number; edge: boolean } {
  // Work with the pin's head (12 units above its point), which is what must stay in view.
  const head = 12 * s
  const m = 10 * s
  if (x >= m && x <= w - m && y - head >= m && y <= h - 2 * s) {
    drawPin(ctx, kind, x, y, s)
    if (label) pinLabel(ctx, label, x + 9 * s, y - head, s)
    return { x, y, edge: false }
  }
  // Held at the edge on the line from the centre towards the place, with room for the arrow.
  const e = 19 * s
  const cx = w / 2
  const cy = h / 2
  const dx = x - cx
  const dy = y - head - cy
  const k = Math.min((cx - e) / Math.abs(dx || 1e-6), (cy - e) / Math.abs(dy || 1e-6))
  const hx = cx + dx * k
  const hy = cy + dy * k
  const ang = Math.atan2(dy, dx)
  ctx.save()
  ctx.translate(hx + Math.cos(ang) * 11 * s, hy + Math.sin(ang) * 11 * s)
  ctx.rotate(ang)
  ctx.beginPath()
  ctx.moveTo(7 * s, 0)
  ctx.lineTo(-2 * s, -5 * s)
  ctx.lineTo(-2 * s, 5 * s)
  ctx.closePath()
  ctx.fillStyle = PIN_COLOR[kind]
  ctx.strokeStyle = INK
  ctx.lineWidth = 2 * s
  ctx.stroke()
  ctx.fill()
  ctx.restore()
  drawPin(ctx, kind, hx, hy + head, s)
  return { x: hx, y: hy + head, edge: true }
}
