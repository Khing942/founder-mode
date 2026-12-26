import { introFromToast } from './ui/intros'
import '@fontsource/pixelify-sans/400.css'
import '@fontsource/pixelify-sans/600.css'
import '@fontsource/pixelify-sans/700.css'
import './ui/style.css'
import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { DepthView } from '../shared/depth'
import { net } from './net'
import { currentSave, noteGameChange, saveReady, startAutoSave } from './save'
import { announce, applyFta, getUi, introOn, lastChar, type Negotiation, pushMoment, rememberChar, setUi, toast, upsertNeg } from './store'
import { App } from './ui/App'
import { celebrateGoal, effectFromPush } from './ui/Effects'
import { normNeg } from './ui/apps/negotiate'
import { setTycoon } from './ui/Tycoon'
import type { TycoonView } from '../shared/tycoon'

net.onStatus = (connected) => setUi({ connected })
net.on((m) => {
  switch (m.t) {
    case 'hello': {
      // A reload or first visit automatically resumes this browser's founder (or restores the local
      // backup if the server has never seen them). An explicit "Switch character" stays on the title.
      const before = getUi().screen
      if (before === 'game') {
        setUi({ chars: m.chars, ai: m.ai, online: m.online })
        break
      }
      if (before === 'title') {
        setUi({ chars: m.chars, ai: m.ai, online: m.online })
        break
      }
      void (async () => {
        await saveReady()
        const saved = currentSave()
        const again = lastChar()
        const savedId = saved?.player.id && m.chars.some((c) => c.id === saved!.player.id) ? saved!.player.id : null
        const known = savedId ?? (again && m.chars.some((c) => c.id === again) ? again : null)
        setUi({ chars: m.chars, ai: m.ai, online: m.online, error: null })
        if (known) {
          setUi({ screen: 'loading' })
          net.send({ t: 'select', id: known })
          return
        }
        if (saved) {
          // The server has no copy (new browser cache, wiped database): put the browser save back.
          setUi({ screen: 'loading' })
          net.send({ t: 'save_restore', save: saved })
          return
        }
        setUi({ screen: 'title' })
      })()
      break
    }
    case 'joined':
      rememberChar(m.me.id)
      setUi({ me: m.me, company: m.company, hud: m.hud, board: m.board, news: m.news, chatter: m.chatter ?? [], screen: 'game', error: null, moments: [] })
      // What changed while they were away (a rebuilt block, a lost lease): a card that waits to be read.
      if (m.notice) pushMoment({ kind: 'reward', title: 'While you were away', lines: [m.notice] })
      noteGameChange(true)
      break
    case 'me':
      setUi({ me: m.me, hud: m.hud })
      noteGameChange(false)
      break
    case 'co':
      setUi({ company: m.company })
      noteGameChange(false)
      break
    case 'board':
      setUi({ board: m.rows })
      break
    case 'news':
      setUi((s) => ({ news: [...s.news.slice(-40), m.item] }))
      if (m.item.kind === 'ipo' || m.item.kind === 'raise') toast(m.item.text, 'info')
      break
    case 'chatter':
      setUi({ chatter: m.lines })
      break
    case 'chat':
      setUi((s) => ({ chat: [...s.chat.slice(-60), { from: m.from, name: m.name, ch: m.ch, text: m.text, at: m.at }] }))
      break
    case 'toast':
      toast(m.text, m.kind)
      introFromToast(m.text)
      break
    case 'time':
      setUi({ online: m.online })
      break
    case 'err':
      setUi((s) => ({ error: m.msg, screen: s.screen === 'loading' ? 'title' : s.screen }))
      toast(m.msg, 'bad')
      break
    case 'skip':
      pushMoment({ kind: 'skip', activity: m.activity, hours: m.hours, lines: m.lines })
      break
    case 'reward':
      noteGameChange(true)
      // On the plane the flight shows its own results.
      if (!introOn(getUi())) {
        // Goals done together get a card each ("Done: Find a place to live"), so none is skipped silently.
        if (m.title === 'Goal done') {
          for (const line of m.lines) {
            const at = line.indexOf(': ')
            const name = at > 0 ? line.slice(0, at) : line
            if (announce(name)) pushMoment({ kind: 'reward', title: `Done: ${name}`, lines: at > 0 ? [line.slice(at + 2)] : [] })
          }
        } else pushMoment({ kind: 'reward', title: m.title, lines: m.lines })
        celebrateGoal(m.title)
      }
      break
    case 'ext': {
      if (m.ns === 'tycoon') {
        setTycoon(m.data as TycoonView | null)
        break
      }
      if (m.ns === 'depth') {
        setUi({ depth: (m.data as DepthView | null) ?? null })
        break
      }
      // The negotiation module writes first sometimes: a landlord undercutting a rival, a deadline.
      const d = m.data as { k?: string; thread?: Negotiation } | null
      if (m.ns === 'neg' && d?.k === 'thread' && d.thread) {
        const neg = normNeg(d.thread)!
        upsertNeg(neg, true)
        const last = neg.thread?.at(-1)
        if (getUi().neg !== neg.id && last && last.who !== 'you') toast(`${neg.with?.name ?? 'Someone'}: ${last.text}`, 'info')
      }
      break
    }
    case 'fta': {
      // The negotiation module's pushes carry `type: 'neg'` and the whole thread.
      const neg = m.m as unknown as Negotiation & { type?: string }
      if (neg.type === 'neg') {
        upsertNeg(neg, true)
        const last = neg.thread?.at(-1)
        if (getUi().neg !== neg.id && last && last.who !== 'you') toast(`${neg.with?.name ?? 'Someone'}: ${last.text}`, 'info')
      } else if (m.m.k === 'money' || m.m.k === 'cheer') {
        if (!introOn(getUi())) effectFromPush(m.m)
      } else {
        applyFta(m.m)
        if (m.m.k === 'state') noteGameChange(true)
      }
      break
    }
  }
})
/** Anything that throws while drawing the page: one line and a way back, never a blank screen. */
class Crashed extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) {
    return { err }
  }
  componentDidCatch(err: Error) {
    console.error('[fta] the page broke:', err)
  }
  render() {
    if (!this.state.err) return this.props.children
    return (
      <div className="crashed">
        <div className="box">
          <h2>Something broke</h2>
          <p className="muted">Your character and company are saved.</p>
          <button className="btn big" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    )
  }
}

startAutoSave()
net.connect()
createRoot(document.getElementById('app')!).render(
  <Crashed>
    <App />
  </Crashed>,
)
