// What the money game's upgrades do to the player in the city (running shoes, a trainer): set by the
// panel from the server's numbers (ui/Tycoon.tsx), read by the game loop. Kept apart so game.ts needn't
// import the panel.
let speed = 1

/** Walking and sprinting multiplier from gear. */
export const perkSpeed = (): number => speed
export function setPerkSpeed(v: number): void {
  speed = Math.max(1, Math.min(1.5, v))
}
