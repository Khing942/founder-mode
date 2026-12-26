// The place card: where you are, one line on how things stand, and a few big rows of things to
// do here. It opens when you walk in somewhere that matters (unless you turned that off, here or in
// Settings); F or Space (with nothing in front of you) opens it again.
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { AppId } from '../../worlds/sf/art/logos'
import { getUi, introOn, lockedIn, setUi, touchCopy, useUi } from '../store'
import { furnPic } from './Furnish'
import { game } from './GameView'
import { icon, type IconId } from './icons'
import { type Card, cardFor, nearestWith, placeKey, placeMapHere } from './places'
import { GOAL_ICON, iconThumb, Thumb, type ThumbSpec, thumbs } from './thumbs'

/** Each row's picture: the app it opens, or what it does. */
const ROW_ICON: Record<string, AppId | IconId> = {
  build: 'claude',
  launch: 'producthunt',
  post: 'x',
  hire: 'linkedin',
  standup: 'slack',
  expand: 'zillow',
  yc: 'yc',
  apply: 'yc',
  debt: 'mercury',
  bills: 'mercury',
  oscar: 'oscar',
  car: 'tesla',
  insure: 'lemonade',
  fence: 'hack',
  court: 'court',
  runclub: 'strava',
  food: 'doordash',
  decorate: 'amazon',
  work: 'laptop',
  nap: 'clock',
  eat: 'food',
  coffee: 'drink',
  groceries: 'food',
  snacks: 'food',
  round: 'drink',
  pass: 'card',
  loan: 'cash',
  venture: 'cash',
  ipo: 'trophy',
  workout: 'energy',
  plan: 'chart',
  pitchnight: 'star',
  floor: 'star',
}

function rowThumb(r: Card['rows'][number]): ThumbSpec | null {
  if (r.id === 'decorate') return furnPic('couch')
  if (r.who) {
    const a = nearestWith(r.who)
    if (a) return thumbs.face(a.look, a.id)
  }
  return iconThumb(ROW_ICON[r.id] ?? (r.id.startsWith('ch:') ? GOAL_ICON[r.goals?.[0] ?? ''] : undefined) ?? (r.time ? 'laptop' : 'star'))
}

const AUTO_KEY = 'fta.placeAuto'
const autoSubs = new Set<() => void>()

/** Whether the card opens by itself when you walk in (on unless turned off; saved in this browser). */
export function placeAutoOn(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setPlaceAuto(on: boolean): void {
  try {
    if (on) localStorage.removeItem(AUTO_KEY)
    else localStorage.setItem(AUTO_KEY, 'off')
  } catch {
    /* storage blocked */
  }
  for (const f of autoSubs) f()
}

export function usePlaceAuto(): boolean {
  return useSyncExternalStore(
    (cb) => {
      autoSubs.add(cb)
      return () => autoSubs.delete(cb)
    },
    placeAutoOn,
  )
}

export function PlaceCard({ map }: { map: string }) {
  // Re-read the card whenever the state its rows depend on changes.
  useUi((s) => s.me)
  useUi((s) => s.company)
  useUi((s) => s.hud)
  useUi((s) => s.fta)
  useUi((s) => s.depth)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const auto = usePlaceAuto()
  const card = cardFor(map)
  if (!card) return null
  const close = () => setUi({ panel: null })
  const main = card.rows.filter((r) => !r.more || r.hot)
  const extra = card.rows.filter((r) => r.more && !r.hot)
  const run = async (r: Card['rows'][number]) => {
    if (r.locked || busy) return
    setBusy(r.id)
    try {
      await r.run(card.ctx)
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="modal-wrap place-wrap" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="box place-card">
        <div className="place-head">
          {card.ctx.building && <Thumb spec={thumbs.building(card.ctx.building)} w={84} h={72} className="place-pic" />}
          <div className="col tight grow">
            <h2>
              {card.title}
              {card.area && <span className="muted"> · {card.area}</span>}
            </h2>
            <span className="place-status">{card.status}</span>
          </div>
          <button className="x" onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <div className="place-rows">
          {[...main, ...(more ? extra : [])].map((r) => (
            <button key={r.id} className={`place-row${r.hot ? ' hot' : ''}${r.locked ? ' locked' : ''}`} disabled={!!r.locked || (!!busy && busy !== r.id)} onClick={() => void run(r)}>
              <Thumb spec={rowThumb(r)} w={44} h={44} className="row-pic" />
              <span className="pr-main">
                <b>{r.title}</b>
                <span>{busy === r.id ? 'On it…' : r.sub}</span>
              </span>
              {r.hot && <span className="pchip obj">Objective</span>}
              {!r.hot && r.challenge && (
                <span className="pchip ch" title={r.challenge}>
                  Challenge
                </span>
              )}
              {r.locked && (
                <span className="pchip lock">
                  <img className="pix" src={icon('lock', 2)} alt="" />
                  {r.locked}
                </span>
              )}
              {r.time && !r.locked && (
                <span className="pchip time">
                  <img className="pix" src={icon('clock', 2)} alt="" />
                  {r.time}
                </span>
              )}
            </button>
          ))}
          {extra.length > 0 && (
            <button className="place-row more" onClick={() => setMore(!more)}>
              <span className="pr-main">
                <b>{more ? 'Less' : 'More'}</b>
                <span>{more ? 'Just the essentials' : `${extra.length} more ${extra.length === 1 ? 'thing' : 'things'} to do here`}</span>
              </span>
            </button>
          )}
        </div>
        <label className="place-auto" title="Turn it back on in Settings, or here">
          <input type="checkbox" checked={!auto} onChange={(e) => setPlaceAuto(!e.target.checked)} />
          {touchCopy('Don’t show automatically · F opens it')}
        </label>
      </div>
    </div>
  )
}

/** Opens the card when you walk into a place that has one (once per visit). */
export function usePlaceWatch(): void {
  useEffect(() => {
    let last = ''
    let pending = false
    const t = setInterval(() => {
      const g = game
      if (!g?.map) return
      const here = placeMapHere() ?? g.map.id // lm: outdoors, the park or plaza you're in
      const key = placeKey(here)
      if (key !== last) {
        last = key
        // Parks and plazas open their card only when you're on foot.
        pending = placeAutoOn() && !!cardFor(here) && (!here.startsWith('p:') || !getUi().ride)
        // The card belongs to where you were: it goes when you leave.
        const open = getUi().panel
        if (open?.kind === 'place' && placeKey(open.map) !== key) setUi({ panel: null })
      }
      if (!pending) return
      const s = getUi()
      // A moment or the tutorial passes; wait for it. Anything you opened yourself wins.
      if (introOn(s) || s.tutorial !== null || s.moments.some((m) => m.kind !== 'reward') || s.fade) return
      pending = false
      if (lockedIn(s) || s.dialog || s.phone || s.panel) return
      setUi({ panel: { kind: 'place', map: here } })
    }, 300)
    return () => clearInterval(t)
  }, [])
}

/** Opens the card for where you are, if there is one. True if it opened. */
export function openPlaceCard(): boolean {
  const map = placeMapHere()
  if (!map || !cardFor(map)) return false
  setUi({ panel: { kind: 'place', map } })
  return true
}
