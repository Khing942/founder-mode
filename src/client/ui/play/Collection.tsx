// The finds collection in the inventory: every hidden find in the city, the ones you've found with
// their story and what they gave you, the rest as a hint of where to look (the neighbourhood and
// whether it's a thing, a secret spot or a view).
import { useMemo } from 'react'
import { FINDS, type FindDef, findSpot } from '../../../shared/play'
import { buildCity, findPlace } from '../../../worlds/sf/city'
import { usePlay } from './state'

const KIND: Record<FindDef['kind'], string> = { item: 'A thing to pick up', spot: 'A secret spot', view: 'A view' }

/** Where to look for a find: its neighbourhood. */
function areaOf(f: FindDef): string {
  const city = buildCity()
  if (f.q && f.inside) return findPlace(city, f.q)[0]?.district ?? 'Somewhere'
  const s = findSpot(f)
  return (s && city.districtAt(s.x, s.y)?.name) || 'Somewhere'
}

function reward(f: FindDef): string {
  const parts: string[] = []
  if (f.cash) parts.push(`+$${f.cash}`)
  for (const [k, v] of Object.entries(f.xp ?? {})) parts.push(`+${v} ${k}`)
  if (f.food) parts.push('a food boost')
  else if (f.energy) parts.push('a coffee boost')
  return parts.join(' · ')
}

export function FindsCollection() {
  const found = usePlay((s) => s.view?.found ?? [])
  const areas = useMemo(() => new Map(FINDS.map((f) => [f.id, areaOf(f)])), [])
  const have = new Set(found)
  // Found first (newest last as you found them), then the rest by neighbourhood.
  const list = [...FINDS.filter((f) => have.has(f.id)).sort((a, b) => found.indexOf(a.id) - found.indexOf(b.id)), ...FINDS.filter((f) => !have.has(f.id)).sort((a, b) => areas.get(a.id)!.localeCompare(areas.get(b.id)!))]
  return (
    <div className="finds">
      <div className="finds-head">
        <b>
          Discovered {found.length}/{FINDS.length}
        </b>
        <span className="muted small">Hidden around the city. Look for a sparkle.</span>
      </div>
      <div className="finds-list scroll">
        {list.map((f) =>
          have.has(f.id) ? (
            <div key={f.id} className="find got">
              <b>{f.name}</b>
              <span>{f.line}</span>
              <span className="muted small">
                {areas.get(f.id)} · {reward(f)}
              </span>
            </div>
          ) : (
            <div key={f.id} className="find">
              <b>???</b>
              <span className="muted small">
                {KIND[f.kind]} in {areas.get(f.id)}
              </span>
            </div>
          ),
        )}
      </div>
    </div>
  )
}
