// Follows the game everywhere (title and city) and changes the background music and city sounds
// with the place the player is in. Mounted once in App.
import { useEffect } from 'react'
import { ambientProfileFor, setAmbientProfile, startAmbient, stopAmbient } from '../ambient'
import { game } from './GameView'

export function AmbientPlayer() {
  useEffect(() => {
    startAmbient()
    let last = ''
    const update = () => {
      const g = game
      const p = ambientProfileFor(g?.map ?? null, g?.me?.x ?? 0, g?.me?.y ?? 0)
      if (p.id !== last) {
        last = p.id
        setAmbientProfile(p)
      }
    }
    update()
    const t = setInterval(update, 500)
    return () => {
      clearInterval(t)
      stopAmbient()
    }
  }, [])
  return null
}
