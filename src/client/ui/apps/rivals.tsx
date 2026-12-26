// LinkedIn's Rivals tab: the AI startups in the city, each with its stage, what it did last and
// how it stands with you (suing you, poaching, undercutting, pitching, partners, same market).
// Tap one for the founder's profile (DM, pitch); Waymo to them when they're out.
import { useEffect, useState } from 'react'
import type { RivalView } from '../../../shared/fta'
import { archetypeOf } from '../../../worlds/sf/archetypes'
import { money } from '../../game'
import { net } from '../../net'
import { waymo } from '../act'
import { Empty } from './kit'
import { Face } from './social'

const STAGE: Record<string, string> = { building: 'Building', launched: 'Launched', scaling: 'Scaling', public: 'Public' }

export function LiRivals({ onOpen }: { onOpen: (key: string) => void }) {
  const [list, setList] = useState<RivalView[] | null>(null)
  useEffect(() => {
    const load = () => void net.act('rival_list', {}).then((r) => setList(r.ok ? (r.data as { rivals: RivalView[] }).rivals : []))
    load()
    // Their day moves on (a raise, a suit, a poach): refresh with the push (every game hour at most).
    return net.on((m) => {
      if (m.t === 'fta' && m.m.k === 'rivals') load()
    })
  }, [])
  if (!list) return <Empty>Loading…</Empty>
  if (!list.length) return <Empty>No rival startups yet.</Empty>
  const order = { bad: 0, good: 1, neutral: 2 }
  const sorted = list.slice().sort((a, b) => order[a.rel?.tone ?? 'neutral'] - order[b.rel?.tone ?? 'neutral'] || b.valuation - a.valuation)
  return (
    <div className="list">
      {sorted.map((r) => (
        <div key={r.key} className="item person">
          <Face look={r.look} id={r.key} />
          <div className="name grow" role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => onOpen(r.key)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.key)}>
            <b>
              {r.company} <span className="tag">{archetypeOf(r.archetype).name}</span> {r.player && <span className="tag gold">Player</span>}
            </b>
            <span className="muted">
              {r.founder} · {STAGE[r.stage] ?? r.stage} · {r.users.toLocaleString('en-US')} users · {money(r.mrr)} MRR · raised {money(r.raised)}
            </span>
            <span className="muted small">{r.last}</span>
            {r.rel && (
              <span className={`tag${r.rel.tone === 'bad' ? ' red' : r.rel.tone === 'good' ? ' green' : ''}`} style={{ alignSelf: 'flex-start' }}>
                {r.rel.text}
              </span>
            )}
          </div>
          {r.at && (
            <button className="btn small" title={`${r.founder} is at ${r.at.name}`} onClick={() => void waymo({ to: 'building', id: r.at!.building, label: r.at!.name })}>
              Waymo
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
