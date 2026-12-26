// The set pieces on the phone. Calendar's "Next up": the chain's next scene, partner meetings,
// Demo Day, the road show and an acquisition offer, each with where it is and a button to go or
// start; booking partner meetings. Slack's team page: the office tier and the next one, desks,
// everyone by role with their morale, and the offsite and launch party.
import { useEffect } from 'react'
import { worldTime } from '../../../shared/clock'
import type { SceneCard } from '../../../shared/depth'
import { CULTURE, NEXT_TIER, OFFICE_TIERS } from '../../../worlds/sf/chains'
import { buildingById } from '../../../worlds/sf/regions'
import { money } from '../../game'
import { useUi } from '../../store'
import { nearestBy, openApp, untilLabel, useAct, waymo } from '../act'
import { game } from '../GameView'
import { openScene, refreshDepth } from '../Scene'
import { placeMatches } from '../../../worlds/sf/archetypes'
import { Bar, Empty } from './kit'
import { Face } from './social'

/** Where a scene happens, as a building (the nearest of its kind for a group). */
function sceneBuilding(sc: SceneCard) {
  if (!sc.place) return undefined
  const b = sc.place.building ? buildingById(sc.place.building) : undefined
  if (b) return b
  const group = sc.place.group
  return group ? nearestBy(`scene|${group}`, (x) => placeMatches(group, x.kind)) : undefined
}

/** Is the player in the building (and on the floor) the scene names? Anywhere, for one done from your phone. */
export function standingAt(sc: SceneCard): boolean {
  const map = game?.map?.id ?? ''
  const b = sceneBuilding(sc)
  if (!sc.place) return true
  if (!b || !map.startsWith(`b:${b.id}:`)) return false
  return sc.place.floor === undefined || Number(map.split(':')[2] ?? 0) === sc.place.floor
}

export function NextUp() {
  const depth = useUi((s) => s.depth)
  const co = useUi((s) => s.company)
  const [busy, run] = useAct()
  useEffect(() => {
    if (co) void refreshDepth()
  }, [co?.id])
  if (!co || !depth) return null
  const now = Date.now()
  const booked = depth.meetings.some((m) => !m.done && now < m.until)
  return (
    <div className="col">
      <h3>Next up</h3>
      <span className="muted small">
        {depth.chain.name}: {Math.min(depth.chain.step, depth.chain.total)} of {depth.chain.total} done · office: {depth.tierName}
      </span>
      {depth.cards.map((sc) => {
        const b = sceneBuilding(sc)
        const here = standingAt(sc)
        return (
          <div key={`${sc.id}|${sc.meeting ?? ''}`} className={`item cal${depth.next?.id === sc.id && depth.next.meeting === sc.meeting ? ' hot' : ''}`}>
            <span className="when">{sc.opensAt ? untilLabel(sc.opensAt) : 'Now'}</span>
            <div className="name">
              <b>{sc.title}</b>
              <span className="muted">
                {sc.label} · {sc.place ? (b?.name ?? sc.place.label) : `from your phone (${sc.via ?? 'here'})`}
              </span>
            </div>
            {!sc.opensAt && here && (
              <button className="btn small" onClick={() => void openScene(sc.id, sc.meeting)}>
                Start
              </button>
            )}
            {!here && b?.door && (
              <button className="btn small ghost" onClick={() => void waymo({ to: 'building', id: b.id, label: b.name })}>
                Go
              </button>
            )}
          </div>
        )
      })}
      {!depth.cards.length && <span className="muted small">{co.product.version < 1 ? 'Ship v1 and land a customer: then the city starts calling.' : co.customers + co.paying < 1 ? 'Land your first customer: then the city starts calling.' : 'Nothing booked. Book partner meetings below.'}</span>}
      {!booked && co.product.version >= 1 && (
        <button className="btn small" disabled={busy} onClick={() => void run('book_partners').then(() => refreshDepth())}>
          Book partner meetings (three VC offices)
        </button>
      )}
      {depth.acquirer && !depth.acquirer.closed && (
        <span className="small">
          {depth.acquirer.name} offers {money(depth.acquirer.offer)} for {co.name}. Accept it in Gmail, or negotiate in the American Airlines Center suite.
        </span>
      )}
    </div>
  )
}

const ROLE_NAMES: Record<string, string> = { engineer: 'Engineering', designer: 'Design', product: 'Product', sales: 'Sales', marketing: 'Growth', ops: 'Operations' }

export function TeamPage() {
  const co = useUi((s) => s.company)
  const depth = useUi((s) => s.depth)
  useEffect(() => {
    if (co) void refreshDepth()
  }, [co?.id, co?.office, co?.employees.length])
  if (!co) return <Empty>No company yet.</Empty>
  const team = co.founders.length + co.employees.length
  const tier = depth?.tier ?? 0
  const roles = new Map<string, typeof co.employees>()
  for (const e of co.employees) roles.set(e.role, [...(roles.get(e.role) ?? []), e])
  const day = worldTime(Date.now()).day
  return (
    <div className="col team-page">
      <div className="team-hero">
        <b>
          {OFFICE_TIERS[tier]} <span className="muted small">· office {tier} of {OFFICE_TIERS.length - 1}</span>
        </b>
        <span>
          {team} {team === 1 ? 'person' : 'people'} · {co.seats} desk{co.seats === 1 ? '' : 's'}{team > co.seats && co.office ? ` · ${team - co.seats} without a desk` : ''} · morale {Math.round(co.morale)}
        </span>
        {NEXT_TIER[tier] && (
          <span className="small">
            Next: {OFFICE_TIERS[tier + 1]}. {NEXT_TIER[tier]}.{' '}
            <button className="btn small ghost" onClick={() => openApp('zillow')}>
              Zillow
            </button>
          </span>
        )}
      </div>
      <h3>Founders</h3>
      {co.founderNames.map((n) => (
        <div key={n} className="item">
          <div className="name">
            <b>{n}</b>
            <span className="muted">Founder</span>
          </div>
        </div>
      ))}
      {[...roles].map(([role, list]) => (
        <div key={role} className="col tight">
          <h3>{ROLE_NAMES[role] ?? role}</h3>
          {list.map((e) => (
            <div key={e.key} className="item">
              <Face look={e.look} id={e.key} size={32} />
              <div className="name grow">
                <b>{e.name}</b>
                <span className="muted">
                  {e.title} · {money(e.salary)}/yr
                </span>
              </div>
              <span className="col tight" style={{ width: 90 }}>
                <span className="muted small">morale {Math.round(e.morale)}</span>
                <Bar v={e.morale} tone={e.morale < 40 ? 'bad' : undefined} />
              </span>
            </div>
          ))}
        </div>
      ))}
      {!co.employees.length && <Empty>Nobody yet: hire on LinkedIn, or ask anyone “want a job?”.</Empty>}
      <h3>Culture</h3>
      {(['offsite', 'party'] as const).map((kind) => {
        const def = CULTURE[kind]
        const info = depth?.culture[kind]
        const b = def.place.building ? buildingById(def.place.building) : undefined
        return (
          <div key={kind} className="item">
            <div className="name grow">
              <b>{def.title}</b>
              <span className="muted">
                {info ? money(info.cost) : ''} · morale +{def.morale}
                {def.hype ? `, hype +${def.hype}` : ''} · {info && info.readyDay > day ? `again in ${info.readyDay - day}d` : 'ready'}
              </span>
            </div>
            {b?.door && (
              <button className="btn small ghost" onClick={() => void waymo({ to: 'building', id: b.id, label: b.name })}>
                Go
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}
