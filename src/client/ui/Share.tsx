// A small Share button: opens the phone's share sheet when there is one, otherwise copies the
// game's link. Also holds the clipboard helper the tip/pack dialog uses.
import { useState } from 'react'
import { toast } from '../store'

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    /* clipboard blocked: use the old way */
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  ta.remove()
  return ok
}

export function ShareButton({ className = 'btn ghost small', label = 'Share' }: { className?: string; label?: string }) {
  const [busy, setBusy] = useState(false)
  const share = async () => {
    const url = `${location.origin}${location.pathname}`
    const local = ['localhost', '127.0.0.1', '::1'].includes(location.hostname)
    const data = { title: 'Founder Mode', text: 'Founder Mode: build a startup in a living pixel-art Dallas.', url }
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share(data)
        return
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return
      }
    }
    const ok = await copyText(url)
    toast(ok ? (local ? 'Local link copied. Host the game first to share it with others.' : 'Link copied. Share it anywhere.') : 'Copy the link from the address bar.', ok ? 'good' : 'info')
  }
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={() => {
        setBusy(true)
        void share().finally(() => setBusy(false))
      }}
    >
      {label}
    </button>
  )
}
