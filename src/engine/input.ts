// Keyboard, mouse and touch, read as a direction and a few buttons. Typing in a text field
// never moves the player.

export interface InputState {
  dx: number
  dy: number
  run: boolean
  /** How far the walk stick is pushed (0..1). 1 for keys. */
  amount?: number
}

export class Input {
  private keys = new Set<string>()
  private pressed = new Set<string>()
  /** A virtual joystick on touch screens, -1..1. */
  stick = { x: 0, y: 0 }
  /** The touch Run button: on until it's tapped again. */
  sprint = false
  /** Keys a touch button is holding down (Break in holds G, Brake holds Space). */
  touchHeld = new Set<string>()
  /** The last click on the canvas in canvas pixels, consumed by the game. */
  click: { x: number; y: number } | null = null
  enabled = true

  constructor(target: Window = window) {
    target.addEventListener('keydown', (e) => {
      if (isTyping(e)) return
      if (!this.keys.has(e.code)) this.pressed.add(e.code)
      this.keys.add(e.code)
      // F and Enter use things (and may open a text box): they must not also type into it.
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'KeyF', 'Enter'].includes(e.code)) e.preventDefault()
    })
    target.addEventListener('keyup', (e) => this.keys.delete(e.code))
    target.addEventListener('blur', () => this.keys.clear())
  }

  state(): InputState {
    if (!this.enabled) return { dx: 0, dy: 0, run: false }
    let dx = 0
    let dy = 0
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dx -= 1
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dx += 1
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dy -= 1
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dy += 1
    let amount = 1
    const stickLen = Math.hypot(this.stick.x, this.stick.y)
    if (Math.abs(this.stick.x) > 0.16 || Math.abs(this.stick.y) > 0.16) {
      dx = this.stick.x
      dy = this.stick.y
      amount = Math.min(1, stickLen)
    }
    return { dx, dy, run: this.sprint || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || stickLen > 0.9, amount }
  }

  /** Whether a key is held down right now. */
  held(...codes: string[]): boolean {
    if (!this.enabled) return false
    for (const c of codes) if (this.keys.has(c) || this.touchHeld.has(c)) return true
    return false
  }

  /** True once per key press. */
  took(...codes: string[]): boolean {
    if (!this.enabled) return false
    for (const c of codes)
      if (this.pressed.has(c)) {
        this.pressed.delete(c)
        return true
      }
    return false
  }

  /** Forget presses that happened while a menu was open. */
  flush(): void {
    this.pressed.clear()
    this.click = null
  }

  press(code: string): void {
    this.pressed.add(code)
  }
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
}
