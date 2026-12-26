// A building's door: pick the lobby, a business, a floor, or a home or office (taken ones show
// who's there) and go straight there, and below that what else you can do at this door (knock,
// pick the lock, go round the back...; rows from interact.ts doorActions, with lock and noise
// chips). Indoors, one Exit button always puts you back on the street.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { isOpen, worldTime } from '../../shared/clock'
import type { Building } from '../../worlds/sf/city'
import { buildingById } from '../../worlds/sf/regions'
import { net } from '../net'
import type { EntryOption } from '../../worlds/sf/maps'
import { icon, type IconId } from './icons'
import type { DoorRow } from './play/state'
import { iconThumb, Thumb, thumbs } from './thumbs'

interface Picker {
  title: string
  subtitle?: string
  options: EntryOption[]
  /** play: knocking and the ways in, under the places inside. */
  rows?: DoorRow[]
  /** The building's picture, for a door with no places listed. */
  building?: Building
  go(to: string): void
  close(): void
}

interface EntryState {
  picker: Picker | null
  /** Indoors: what the Exit button does, and where it goes. */
  exit: { label: string; run: () => void } | null
}

let state: EntryState = { picker: null, exit: null }
const listeners = new Set<() => void>()
const emit = () => {
  for (const l of listeners) l()
}

/** The picker and the Exit button, driven by the game. */
export const entryUi = {
  get: () => state,
  open(p: Picker): void {
    state = { ...state, picker: p }
    emit()
  },
  close(): void {
    if (!state.picker) return
    state = { ...state, picker: null }
    emit()
  },
  setExit(exit: EntryState['exit']): void {
    if (state.exit?.label === exit?.label && !!state.exit === !!exit) {
      state = { ...state, exit }
      return
    }
    state = { ...state, exit }
    emit()
  },
  subscribe(l: () => void): () => void {
    listeners.add(l)
    return () => listeners.delete(l)
  },
}

const hourLabel = (h: number) => {
  const hh = ((Math.floor(h) % 24) + 24) % 24
  return hh === 0 ? 'midnight' : hh === 12 ? 'noon' : `${hh % 12} ${hh < 12 ? 'am' : 'pm'}`
}

/** "Closed · opens 11 am" for a business that's shut right now, else null. */
function closedNow(o: EntryOption): string | null {
  if (!o.to.startsWith('b:')) return null
  const b = buildingById(o.to.split(':')[1]!)
  if (!b?.hours || isOpen(b.hours, worldTime(net.now()).hour)) return null
  return `Closed · opens ${hourLabel(b.hours[0])}`
}

const KIND: Record<EntryOption['kind'], string> = { lobby: 'Lobby', business: 'Business', home: 'Home', office: 'Office', room: 'Room', floor: 'Floor' }
const ROW_ICON: Record<string, IconId> = { enter: 'key', knock: 'team', pick: 'key', jimmy: 'bolt', window: 'watch', smash: 'alert', leave: 'leave' }

/** A door's other rows: knock first; the ways in behind "Break in" when there are places to pick. */
function DoorRows({ rows, folded }: { rows: DoorRow[]; folded: boolean }) {
  const [open, setOpen] = useState(!folded)
  const main = rows.filter((r) => r.id === 'knock' || r.id === 'enter' || !folded)
  const ways = folded ? rows.filter((r) => !main.includes(r)) : []
  // 1-9 picks a row (the hotbar is asleep while this is open).
  useEffect(() => {
    const shown = [...main, ...(open ? ways : [])]
    const h = (e: KeyboardEvent) => {
      const n = /^Digit([1-9])$/.exec(e.code)
      const r = n ? shown[Number(n[1]) - 1] : undefined
      if (r && !r.locked) r.run()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })
  return (
    <div className="place-rows door-rows">
      {[...main, ...(open ? ways : [])].map((r, i) => (
        <button key={r.id} className={`place-row${r.locked ? ' locked' : ''}`} disabled={!!r.locked} onClick={() => r.run()}>
          <Thumb spec={iconThumb(ROW_ICON[r.id] ?? 'star')} w={44} h={44} className="row-pic" />
          <span className="pr-main">
            <b>
              <kbd>{i + 1}</kbd> {r.title}
            </b>
            <span>{r.sub}</span>
          </span>
          {r.locked ? (
            <span className="pchip lock">
              <img className="pix" src={icon('lock', 2)} alt="" />
              {r.locked}
            </span>
          ) : r.chip ? (
            <span className={`pchip ${/loud/.test(r.chip) ? 'loud' : 'time'}`}>
              <img className="pix" src={icon(/loud/.test(r.chip) ? 'alert' : 'clock', 2)} alt="" />
              {r.chip}
            </span>
          ) : null}
        </button>
      ))}
      {ways.length > 0 && (
        <button className="place-row more" onClick={() => setOpen(!open)}>
          <span className="pr-main">
            <b>{open ? 'Less' : 'Break in'}</b>
            <span>{open ? 'Just the way in' : 'Pick the lock, the back door, a window'}</span>
          </span>
        </button>
      )}
    </div>
  )
}

export function EntryPicker() {
  const s = useSyncExternalStore(entryUi.subscribe, entryUi.get)
  return (
    <>
      {s.exit && !s.picker && (
        <button className="btn exit-street" onClick={() => s.exit!.run()}>
          ‹ {s.exit.label}
        </button>
      )}
      {s.picker && (
        <div className="modal-wrap" onPointerDown={(e) => e.target === e.currentTarget && s.picker!.close()}>
          <div className="box modal wide entry" onKeyDown={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="col tight grow">
                <h2>{s.picker.title}</h2>
                {s.picker.subtitle && <span className="muted">{s.picker.subtitle}</span>}
              </div>
              <button className="x" onClick={() => s.picker!.close()} aria-label="Close">
                ×
              </button>
            </div>
            {!s.picker.options.length && s.picker.building && <Thumb spec={thumbs.building(s.picker.building)} w={168} h={96} className="door-pic" />}
            {s.picker.options.length > 0 && (
            <div className="entry-grid scroll">
              {s.picker.options.map((o) => {
                const closed = closedNow(o)
                const blocked = (o.taken && o.kind !== 'office' && !o.mine) || !!closed
                return (
                  <button key={o.to} className={`entry-opt${o.mine ? ' mine' : ''}${blocked ? ' taken' : ''}`} disabled={blocked} onClick={() => s.picker!.go(o.to)}>
                    <Thumb spec={thumbs.interior(o.to)} w={168} h={96}>
                      <span className={`thumb-tag ${o.mine ? 'gold' : o.taken || closed ? 'red' : o.kind === 'home' || o.kind === 'office' || o.kind === 'room' ? 'green' : ''}`}>{o.mine ? 'Yours' : closed ? 'Closed' : o.taken ? 'Taken' : o.kind === 'home' || o.kind === 'office' || o.kind === 'room' ? 'Free' : KIND[o.kind]}</span>
                    </Thumb>
                    <b>{o.label}</b>
                    <span className={closed ? 'bad' : 'muted'}>{closed ?? o.detail}</span>
                  </button>
                )
              })}
            </div>
            )}
            {s.picker.rows && s.picker.rows.length > 0 && <DoorRows key={s.picker.title} rows={s.picker.rows} folded={s.picker.options.length > 0} />}
          </div>
        </div>
      )}
    </>
  )
}
