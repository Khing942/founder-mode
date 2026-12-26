// The UI's keys: 1-9 open hotbar apps, E (or I) the inventory, F uses what's in front of you, Esc
// closes the top layer. E is caught before the game's own input sees it.
import { useEffect } from 'react'
import { getUi, introOn, setHotbar, setUi, uiBusy } from '../store'
import { closeTop, openApp } from './act'
import { game } from './GameView'
import { entryUi } from './EntryPicker'
import { invHover } from './Hotbar'
import { openPlaceCard } from './PlaceCard'
import { playBusy } from './play/state'

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

/** F, or the touch action button: use what's in front of you, else open this place's card. */
export function pressAction(): void {
  if (uiBusy() || entryUi.get().picker) return
  const prompt = getUi().prompt
  if (prompt && /^Enter\b/.test(prompt) && game?.enterDoor()) return
  if (!prompt && openPlaceCard()) return
  game?.interact()
}

export function useGameKeys(): void {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const s = getUi()
      if (s.screen !== 'game' || !s.me || e.metaKey || e.ctrlKey || e.altKey) return
      if (playBusy()) return // play: a minigame or the focus group has the keys (Esc included)
      if (e.key === 'Escape') {
        if ((e.target as HTMLElement | null)?.dataset?.chat) return
        if (closeTop()) e.preventDefault()
        return
      }
      if (typing(e.target) || introOn(s) || entryUi.get().picker) return
      if (e.code === 'KeyE' || e.code === 'KeyI') {
        e.stopImmediatePropagation()
        if (s.dialog || s.neg) return
        // E at a building door enters it; otherwise E opens the phone.
        if (!s.phone && !s.panel && game?.enterDoor()) return
        setUi({ phone: s.phone === 'home' ? null : 'home', panel: null })
        return
      }
      const digit = /^Digit([1-9])$/.exec(e.code)
      if (digit) {
        const slot = Number(digit[1]) - 1
        if (s.phone === 'home' && invHover.app) return setHotbar(slot, invHover.app)
        if (s.dialog || s.panel || s.neg) return
        const id = s.hotbar[slot]!
        if (s.phone === id) setUi({ phone: null })
        else openApp(id)
        return
      }
      if ((e.code === 'KeyF' || e.code === 'Space') && !uiBusy() && !s.prompt && openPlaceCard()) {
        // Nothing in front of you: F shows what you can do in this place.
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      if (e.code === 'KeyF' && !uiBusy()) {
        // drive: the F that opens a conversation must not type an "f" into it.
        e.preventDefault()
        game?.interact()
      }
    }
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [])
}
