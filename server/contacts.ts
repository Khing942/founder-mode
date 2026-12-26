// The phone's contacts: everyone a player has met in person (talks and knocks), been introduced to,
// messaged on LinkedIn or X, run with, haggled with (landlords, candidates, customers, investors)
// or hired, with where and when, a note, and Message / Meet. People met in the street are captured
// the moment they're added (while the server can still rebuild who they are), so they can be
// messaged and met later anywhere in the city, not only where you bumped into them.

import { TILE } from '../src/engine/types'
import { EPOCH, GAME_DAY_MS, worldTime } from '../src/shared/clock'
import { randomLook } from '../src/engine/art/people'
import type { Contact, LiCard, Meeting, PlaceRef } from '../src/shared/fta'
import type { Player } from '../src/shared/model'
import { generateNpc, INDUSTRIES, type NpcProfile } from '../src/worlds/sf/npcs'
import { liDistrict, personFromKey } from '../src/worlds/sf/people'
import { unitDirectory } from '../src/worlds/sf/units'
import { resolveNpc } from './actions'
import { clip } from './fta-ai'
import { buildingOfMap, doorOf, fail, hoursMs, ok, pf, push, type Result, savePf, store, str, whereIs } from './fta-core'
import { findPlace, placeForRole } from './fta-places'
import { threadsOf } from './negotiate'
import { meetingWith } from './social'
import { playerContacts } from './mp'
import type { Session, World } from './world'

const MAX = 150
const SOCIAL = /^(li|rc|mr|xn|ag|rv)\|/

interface Card {
  key: string
  name: string
  title: string
  how: Contact['how']
  where: string
  at: number
  profile: NpcProfile | null
}

interface Book {
  cards: Record<string, Card>
  notes: Record<string, string>
  /** How many of p.contacts and p.scouting were already read. */
  seen: string[]
}

const bookKey = (p: Player) => `book:${p.id}`

function bookOf(w: World, p: Player): Book {
  let b = store(w).get<Book>(bookKey(p))
  if (!b) store(w).put(bookKey(p), (b = { cards: {}, notes: {}, seen: [] }))
  return b
}

const howOf = (key: string): Contact['how'] => (key.startsWith('rc|') || key.startsWith('mr|') ? 'run' : key.startsWith('x|') ? 'intro' : 'met')

/** Someone who can't be rebuilt any more: their name and job, a face and a voice from their key. */
function standIn(key: string, name: string, title: string): NpcProfile {
  const role = /invest|partner|angel/i.test(title) ? 'investor' : /engineer|developer/i.test(title) ? 'engineer' : /founder/i.test(title) ? 'founder' : 'customer'
  return { ...generateNpc(key, { role }), name, title, greeting: `Hey, ${name.split(' ')[0]} here.` }
}

/** Adds a card if it's new; returns true when it did. */
function capture(b: Book, key: string, name: string, title: string, how: Contact['how'], where: string, at: number, profile: NpcProfile | null): boolean {
  if (b.cards[key]) return false
  const who = profile ?? standIn(key, name, title)
  b.cards[key] = { key, name: who.name, title: who.title, how, where, at, profile: who }
  return true
}

function trim(b: Book): void {
  const keys = Object.keys(b.cards)
  if (keys.length > MAX) for (const k of keys.sort((x, y) => b.cards[x]!.at - b.cards[y]!.at).slice(0, keys.length - MAX)) delete b.cards[k]
}

/** Captures new people from the player's own lists (met, introduced) while they can still be rebuilt. */
export function syncContacts(w: World, p: Player, s: Session | undefined): void {
  const b = bookOf(w, p)
  const seen = new Set(b.seen)
  let changed = false
  const add = (key: string, name: string, title: string, where: string, at: number) => {
    if (seen.has(key)) return
    seen.add(key)
    changed = true
    let profile: NpcProfile | null = null
    try {
      profile = SOCIAL.test(key) ? personFromKey(key) : s ? resolveNpc(w, s, p, key) : null
    } catch {
      profile = null
    }
    capture(b, key, name, title, howOf(key), where, at, profile)
  }
  for (const c of p.contacts) add(c.key, c.name, c.role, c.where, Date.now())
  for (const sc of p.scouting) add(sc.key, sc.desc.split('|')[0] ?? 'Someone', sc.desc.split('|')[0] ?? '', 'an introduction', Date.now())
  if (!changed) return
  trim(b)
  b.seen = [...seen].slice(-400)
  store(w).put(bookKey(p), b)
}

/** The contact key for a negotiation's counterpart: the person, or a building's landlord. */
const negKey = (n: { kind: string; target: string }) => (n.kind === 'rent' || n.kind === 'office' ? `landlord|${unitDirectory().get(n.target)?.building ?? n.target}` : n.target)

/** Keeps everyone the player has dealt with: DMs, negotiations (landlords, candidates, customers, investors). */
function captureDeals(w: World, p: Player): void {
  const b = bookOf(w, p)
  let changed = false
  for (const m of pf(w, p).inbox) if (!m.key.startsWith('pl|')) changed = capture(b, m.key, m.name, personFromKey(m.key)?.title ?? '', m.channel === 'x' ? 'x' : 'linkedin', m.channel === 'x' ? 'X' : 'LinkedIn', m.at, personFromKey(m.key)) || changed
  for (const n of threadsOf(w, p)) {
    const key = negKey(n)
    const profile = personFromKey(key) ?? (key.startsWith('landlord|') ? generateNpc(key, { role: 'resident' }) : null)
    changed = capture(b, key, n.with.name, n.with.role, 'deal', n.label.split(' · ').slice(-1)[0] ?? n.label, n.at, profile ? { ...profile, name: n.with.name, title: n.with.role } : null) || changed
  }
  if (changed) {
    trim(b)
    store(w).put(bookKey(p), b)
  }
}

/** Who a contact is, for a DM or a meeting: the social people, or the one captured when you met. */
export function contactProfile(w: World, p: Player, key: string): NpcProfile | null {
  return personFromKey(key) ?? bookOf(w, p).cards[key]?.profile ?? null
}

/** Where an introduced person is waiting, on the outdoor map. */
function scoutPlace(p: Player, key: string): { place: PlaceRef; until: number } | null {
  const sc = p.scouting.find((x) => x.key === key)
  if (!sc) return null
  const b = buildingOfMap(sc.map)
  if (b) {
    const [x, y] = doorOf(b)
    return { place: { name: b.name, kind: b.kind, map: b.map, x, y, building: b.id }, until: sc.until }
  }
  return { place: { name: 'Here', kind: 'spot', map: sc.map, x: Math.floor(sc.x / TILE), y: Math.floor(sc.y / TILE) }, until: sc.until }
}

export function contactsOf(w: World, p: Player): Contact[] {
  captureDeals(w, p)
  const b = bookOf(w, p)
  const st = pf(w, p)
  const now = Date.now()
  const owner = w.owner(p)
  const out = new Map<string, Contact>()
  const live = new Map(threadsOf(w, p).filter((n) => n.status === 'open' || n.status === 'agreed').map((n) => [negKey(n), n]))
  for (const c of Object.values(b.cards)) {
    const sp = c.how === 'intro' ? scoutPlace(p, c.key) : null
    const meeting = st.meetings.find((m) => m.key === c.key && m.until > now)
    const memo = w.memory(owner, c.key)
    const n = live.get(c.key)
    out.set(c.key, {
      key: c.key,
      name: c.name,
      title: c.title,
      ...(c.profile ? { look: c.profile.look } : {}),
      how: c.how,
      where: c.where,
      at: c.at,
      note: b.notes[c.key] ?? memo?.notes[memo.notes.length - 1] ?? st.inbox.find((m) => m.key === c.key)?.last ?? '',
      ...(sp && sp.until >= worldTime(now).day ? { place: sp.place, until: EPOCH + (sp.until + 1) * GAME_DAY_MS } : {}),
      ...(meeting ? { meeting } : {}),
      ...(n ? { neg: { kind: n.kind, target: n.target } } : {}),
      canMeet: !!c.profile && !c.key.startsWith('landlord|'),
    })
  }
  // Other players you've messaged or dealt with.
  for (const pc of playerContacts(w, p)) out.set(pc.key, { ...pc, note: b.notes[pc.key] ?? pc.note })
  // The team: everyone on the payroll, reachable in Slack.
  const c = w.company(p)
  for (const e of c?.employees ?? [])
    out.set(e.key, { key: e.key, name: e.name, title: e.title, look: e.look, how: 'team', where: c!.name, at: EPOCH + e.hired * GAME_DAY_MS, note: b.notes[e.key] ?? '', canMeet: false, employee: true })
  return [...out.values()].sort((a, b2) => b2.at - a.at)
}

/** Contacts as LinkedIn cards, so searching a name finds people you've met. */
export function knownCards(w: World, p: Player): LiCard[] {
  // Players have their own cards (mp.ts playerCards).
  return contactsOf(w, p).filter((c) => !c.key.startsWith('pl|')).map((c) => {
    const n = contactProfile(w, p, c.key)
    return { key: c.key, name: c.name, headline: c.title, employer: n?.employer ?? '', industry: n ? (INDUSTRIES[n.industry]?.label ?? n.industry) : '', hood: liDistrict(c.key)?.name ?? c.where, openToWork: !!n?.hire?.open, investor: !!n?.investor, look: c.look ?? n?.look ?? randomLook(c.key), connections: 0, ask: n?.hire ? n.hire.salary : null, known: true }
  })
}

export function noteContact(w: World, p: Player, key: string, raw: string): Result {
  const b = bookOf(w, p)
  if (!b.cards[key] && !pf(w, p).inbox.some((m) => m.key === key) && !w.company(p)?.employees.some((e) => e.key === key) && !playerContacts(w, p).some((c) => c.key === key)) return fail('Not in your contacts.')
  const note = clip(str(raw, 400), 200)
  if (note) b.notes[key] = note
  else delete b.notes[key]
  store(w).put(bookKey(p), b)
  return ok('Saved.')
}

/** Sets up a meeting with a contact: a cafe near you (an investor picks their office), in an hour or three. */
export function meetContact(w: World, p: Player, key: string): Result {
  const n = contactProfile(w, p, key)
  if (!n) return fail('Message them first.')
  const st = pf(w, p)
  const now = Date.now()
  const live = st.meetings.find((m) => m.key === key && m.until > now)
  if (live) return ok(`Already meeting ${n.name.split(' ')[0]} at ${live.place.name}, ${worldTime(live.at).label}.`, { meeting: live })
  const memo = w.memory(w.owner(p), key)
  if (memo && memo.trust < 25) return fail(`${n.name.split(' ')[0]} isn’t answering you right now.`)
  const at = whereIs(w, p)
  const place = (n.investor ? placeForRole('investor', [], at.x, at.y) : null) ?? findPlace('cafe', at.x, at.y)
  if (!place) return fail('Nowhere to meet nearby.')
  const start = now + hoursMs(1 + (key.length % 3))
  const meeting: Meeting = { key, name: n.name, title: n.title, place, at: start, until: start + hoursMs(4) }
  st.meetings = st.meetings.filter((m) => m.until > now && m.key !== key).concat(meeting).slice(-8)
  savePf(w, p)
  push(w, p, { k: 'meeting', meeting })
  return ok(`${n.name.split(' ')[0]} will meet you at ${place.name}, ${worldTime(start).label}.`, { meeting })
}

/** The person a key names while you have a meeting with them (so `talk` works at the meeting). */
export function meetingProfile(w: World, p: Player, key: string): NpcProfile | null {
  if (!meetingWith(w, p, key)) return null
  return contactProfile(w, p, key)
}

