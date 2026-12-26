// Place mode: arranging your own home or office. Pick a piece (from the inventory or the Furnish
// shops), see it as a ghost on the floor under the pointer (green fits, red doesn't), click to put
// it down, R to turn it, and with nothing in hand click a piece to pick it back up. Esc or Done ends.
import { pixToCanvas } from '../engine/art/canvas'
import { Pix } from '../engine/art/pix'
import { Cell, type ObjectKind, type Placed, TILE } from '../engine/types'
import { FURNITURE_PREFIX, isFurniture } from '../worlds/sf/items'
import { objectDrawable, type UnitState } from '../worlds/sf/maps'
import { objectKind } from '../worlds/sf/objects'
import type { Game } from './game'
import { net } from './net'
import { type Decor, getUi, setUi, toast } from './store'

let hover: { x: number; y: number } | null = null
const ghosts = new Map<string, CanvasImageSource>()

/** Your unit, if you're standing in one you rent (or your company does). */
export function myUnit(g: Game): UnitState | null {
  const st = g.map ? g.units.get(g.map.id) : undefined
  const me = g.player
  if (!st?.tenant || !me) return null
  return st.tenant.id === me.id || (!!st.tenant.companyId && st.tenant.companyId === me.companyId) ? st : null
}

/** Starts place mode with a piece in hand (or none, to pick things up). False if you're not home. */
export function startDecor(g: Game | null | undefined, item: string | null = null, loot?: string): boolean {
  if (!g || !myUnit(g)) {
    toast('Place furniture inside your own home or office.', 'info')
    return false
  }
  setUi({ decor: { item, variant: 0, loot }, panel: null, phone: null })
  return true
}

export const endDecor = () => setUi({ decor: null })

export function rotateDecor(): void {
  const d = getUi().decor
  const k = d?.item ? objectKind(d.item.slice(FURNITURE_PREFIX.length)) : undefined
  if (!d || !k) return
  setUi({ decor: { ...d, variant: (d.variant + 1) % Math.max(1, k.variants ?? 1) } })
}

export function decorMove(mx: number, my: number): void {
  hover = { x: Math.floor(mx / TILE), y: Math.floor(my / TILE) }
}

const kindOf = (d: Decor | null) => (d?.item && isFurniture(d.item) ? objectKind(d.item.slice(FURNITURE_PREFIX.length)) : undefined)
const isWall = (k: ObjectKind) => !!k.tags?.includes('wall')

/** Where the piece in hand would go, and whether it fits. */
function spot(g: Game, k: ObjectKind): { x: number; y: number; ok: boolean } | null {
  if (!hover) return null
  const m = g.map
  const [fw, fh] = k.foot
  const x = hover.x - Math.floor((fw - 1) / 2)
  if (isWall(k)) return { x, y: 1, ok: x >= 1 && x + fw <= m.w - 1 }
  const y = hover.y - (fh - 1)
  let ok = true
  for (let yy = y; yy < y + fh && ok; yy++)
    for (let xx = x; xx < x + fw; xx++) {
      if (xx < 1 || yy < 2 || xx >= m.w - 1 || yy >= m.h - 1 || m.cells[yy * m.w + xx] !== Cell.Open) {
        ok = false
        break
      }
    }
  return { x, y, ok }
}

/** The piece of yours under the pointer, by its index in the unit's furniture. */
function pieceAt(st: UnitState): number {
  if (!hover) return -1
  for (let i = st.furniture.length - 1; i >= 0; i--) {
    const f = st.furniture[i]!
    const k = objectKind(f.kind)
    if (!k) continue
    if (isWall(k) ? hover.y <= 1 && hover.x >= f.x && hover.x < f.x + k.foot[0] : hover.x >= f.x && hover.x < f.x + k.foot[0] && hover.y >= f.y && hover.y < f.y + k.foot[1]) return i
  }
  return -1
}

let busy = false

/** A click on the world in place mode: put the piece down, or pick one up. True if it was ours. */
export function decorClick(g: Game, mx: number, my: number): boolean {
  const d = getUi().decor
  if (!d) return false
  const st = myUnit(g)
  if (!st) {
    endDecor()
    return false
  }
  decorMove(mx, my)
  if (busy) return true
  const k = kindOf(d)
  busy = true
  const done = () => (busy = false)
  if (k) {
    const at = spot(g, k)
    if (!at?.ok) {
      done()
      toast('It doesn’t fit there.', 'info')
      return true
    }
    const req = d.loot ? net.act('loot_place', { id: d.loot, unit: st.id, x: at.x, y: at.y }) : net.act('place', { item: d.item, unit: st.id, x: at.x, y: at.y, variant: d.variant })
    void req.then((r) => {
      done()
      if (!r.ok) return toast(r.msg ?? 'Couldn’t place it.', 'bad')
      // More of the same in your inventory: keep it in hand; otherwise the next piece you have.
      const items = getUi().me?.items ?? []
      const more = !d.loot && items.some((i) => i.id === d.item && i.qty > 0)
      const next = more ? d.item : (items.find((i) => isFurniture(i.id) && i.qty > 0)?.id ?? null)
      setUi({ decor: { item: next, variant: next === d.item ? d.variant : 0 } })
    })
    return true
  }
  const i = pieceAt(st)
  if (i < 0) {
    done()
    return true
  }
  const f = st.furniture[i]!
  void net.act('pickup', { unit: st.id, index: i }).then((r) => {
    done()
    if (!r.ok) return toast(r.msg ?? 'Couldn’t pick it up.', 'bad')
    setUi({ decor: { item: `${FURNITURE_PREFIX}${f.kind}`, variant: f.variant ?? 0 } })
  })
  return true
}

function ghost(k: ObjectKind, variant: number): CanvasImageSource {
  const key = `${k.id}|${variant}`
  let c = ghosts.get(key)
  if (!c) {
    const p = new Pix(k.size[0], k.size[1])
    k.paint(p, 0, variant)
    c = pixToCanvas(p) as CanvasImageSource
    ghosts.set(key, c)
  }
  return c
}

/** The ghost under the pointer, or the piece you'd pick up, outlined. */
export function drawDecor(g: Game, ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, z: number): void {
  const d = getUi().decor
  if (!d) return
  const st = myUnit(g)
  if (!st) return endDecor()
  const box = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(2, z * 2)
    ctx.setLineDash([6 * z, 4 * z])
    ctx.strokeRect(sx(x * TILE), sy(y * TILE), w * TILE * z, h * TILE * z)
    ctx.setLineDash([])
  }
  const k = kindOf(d)
  ctx.save()
  if (k) {
    const at = spot(g, k)
    if (at) {
      const o: Placed = { kind: k.id, x: at.x, y: at.y, variant: d.variant, data: isWall(k) ? { wall: true } : undefined }
      const dr = objectDrawable(o, k)
      ctx.globalAlpha = 0.62
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(ghost(k, d.variant), sx(dr.x), sy(dr.y), dr.w * z, dr.h * z)
      ctx.globalAlpha = 1
      ctx.fillStyle = at.ok ? 'rgba(95, 210, 138, 0.22)' : 'rgba(255, 90, 90, 0.25)'
      const h = isWall(k) ? 2 : k.foot[1]
      const y = isWall(k) ? 0 : at.y
      ctx.fillRect(sx(at.x * TILE), sy(y * TILE), k.foot[0] * TILE * z, h * TILE * z)
      box(at.x, y, k.foot[0], h, at.ok ? '#5fd6a4' : '#ff5a5a')
    }
  } else {
    const i = pieceAt(st)
    const f = i >= 0 ? st.furniture[i] : undefined
    const fk = f ? objectKind(f.kind) : undefined
    if (f && fk) box(f.x, isWall(fk) ? 0 : f.y, fk.foot[0], isWall(fk) ? 2 : fk.foot[1], '#ff9a4d')
  }
  ctx.restore()
}
