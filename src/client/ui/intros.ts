// Each system says what it is once, the first time it matters, in one line: rivals at their first
// move against you, TechCrunch at your first story, the heist board after your first break-in,
// events when one is on nearby, finds at the first. Remembered in this browser.
import { pushMoment } from '../store'

const INTROS = {
  rivals: { title: 'Rivals', line: 'Other startups racing you: they poach, cut prices and sue. Answer in Slack, Gmail and Court.' },
  techcrunch: { title: 'TechCrunch', line: 'The city’s tech news. A story brings leads; read it in the TechCrunch app.' },
  heists: { title: 'The heist board', line: 'You’re in. Bigger jobs at real tech HQs are on the Hacker app’s board.' },
  events: { title: 'Events', line: 'Meetups and demo days near you: walk in to meet people. The Calendar lists them.' },
  finds: { title: 'Hidden finds', line: 'There are more around the city. Look for a sparkle.' },
} as const
export type IntroId = keyof typeof INTROS

const KEY = 'fta.intro.'
const shown = new Set<string>()

/** Whether a system has introduced itself in this browser. */
export function introduced(id: IntroId): boolean {
  if (shown.has(id)) return true
  try {
    return localStorage.getItem(KEY + id) === '1'
  } catch {
    return false
  }
}

/** Introduces a system once: a short card, then never again. */
export function introduce(id: IntroId): void {
  if (introduced(id)) return
  shown.add(id)
  try {
    localStorage.setItem(KEY + id, '1')
  } catch {
    /* storage blocked: once a session then */
  }
  pushMoment({ kind: 'reward', title: `New: ${INTROS[id].title}`, lines: [INTROS[id].line], intro: true })
}

/** A server toast that is a system's first appearance. */
export function introFromToast(text: string): void {
  if (/is trying to poach|cut prices to steal|is suing you|left for |proposes (a )?(partnership|merger|deal)/i.test(text)) introduce('rivals')
  else if (/^TechCrunch wrote about/i.test(text)) introduce('techcrunch')
}
