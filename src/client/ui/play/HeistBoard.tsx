// The Hacker app's heists: the real tech HQs and VC offices nearest you with today's prize, and,
// once you're on a job, the badge-cloning puzzle for its reader.
import { useEffect, useState } from 'react'
import type { Heist, HeistPrize } from '../../../shared/play'
import { money } from '../../game'
import { net } from '../../net'
import { toast } from '../../store'
import { HackPuzzle } from './HackPuzzles'
import { usePlay } from './state'

interface Target {
  id: string
  name: string
  kind: string
  district: string
  prize: HeistPrize
  tiles: number
}

export function HeistBoard() {
  const heist = usePlay((s) => s.view?.heist ?? null)
  // The board opens after your first break-in (lock practice says you've done one), or with a job on.
  const brokeIn = usePlay((s) => (s.view?.lockXp ?? 0) > 0 || (s.view?.lockLevel ?? 1) > 1)
  const [targets, setTargets] = useState<Target[] | null>(null)
  const [done, setDone] = useState(false)
  const open = !!heist || brokeIn
  useEffect(() => {
    void net.act('heists').then((r) => {
      if (!r.ok) return
      const d = r.data as { targets: Target[]; heist: Heist | null; done: boolean }
      setTargets(d.targets)
      setDone(d.done)
    })
  }, [heist?.building])
  const start = async (id: string) => {
    const r = await net.act('heist_start', { building: id })
    if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  }
  const clone = async (score: number) => {
    const r = await net.act('heist_badge', { method: 'hack', puzzle: score })
    if (r.msg) toast(r.msg, r.ok ? 'good' : 'bad')
  }
  if (!open) return null
  if (heist)
    return (
      <div className="heist-board">
        <b>The {heist.name} job</b>
        <span className="muted small">{heist.prize.name}</span>
        {heist.step === 'badge' ? (
          <>
            <span className="small">Clone a badge: replay the reader’s frame.</span>
            <HackPuzzle kind="badge" security={5} onDone={(s) => void clone(s)} />
          </>
        ) : (
          <span className="small">{heist.step === 'case' ? 'Case it from across the street first.' : heist.step === 'in' ? 'Badge ready. Swipe in at the reader after 5pm.' : heist.step === 'grab' ? 'Inside: grab the prize at the back.' : 'Get out to the street.'}</span>
        )}
      </div>
    )
  return (
    <div className="heist-board">
      <b>Heists</b>
      <span className="muted small">{done ? 'You pulled one today. Lie low until tomorrow.' : 'After hours, a real HQ or VC office: case it, badge in, grab the prize, get out.'}</span>
      {targets?.map((t) => (
        <div key={t.id} className="item">
          <div className="name">
            <b>{t.name}</b>
            <span className="muted">
              {t.district} · {Math.round((t.tiles * 8) / 100) / 10} km · {t.prize.name}
            </span>
          </div>
          <span className="price">{money(t.prize.value)}</span>
          <button className="btn small" disabled={done} onClick={() => void start(t.id)}>
            Plan it
          </button>
        </div>
      ))}
    </div>
  )
}
