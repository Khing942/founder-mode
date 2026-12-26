// The anonymous player ID: made on the first visit, kept in a first-party cookie, and mirrored
// in localStorage so the same browser still finds its characters if cookies are blocked or
// cleared. It is not an account: no email, password or personal detail is collected.

const COOKIE = 'fm_anon_id'
const LOCAL = 'fm.anon.id'
const OLD_KEY = 'pixelworld.key'
const YEAR = 60 * 60 * 24 * 365

let cached: string | null = null

function readCookie(name: string): string {
  try {
    const prefix = `${name}=`
    for (const part of document.cookie.split(';')) {
      const s = part.trim()
      if (s.startsWith(prefix)) return decodeURIComponent(s.slice(prefix.length))
    }
  } catch {
    /* cookies blocked */
  }
  return ''
}

function writeCookie(value: string): void {
  try {
    const secure = location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${COOKIE}=${encodeURIComponent(value)}; Max-Age=${YEAR}; Path=/; SameSite=Lax${secure}`
  } catch {
    /* cookies blocked: localStorage or this visit still works */
  }
}

function readLocal(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function writeLocal(value: string): void {
  try {
    localStorage.setItem(LOCAL, value)
  } catch {
    /* storage blocked: this visit keeps the ID in memory */
  }
}

function freshId(): string {
  const bytes = new Uint8Array(16)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return `fm_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

const valid = (v: string) => /^[A-Za-z0-9_-]{16,80}$/.test(v)

/** This browser's anonymous player ID. Creates and stores one on the first visit. */
export function anonymousId(): string {
  if (cached) return cached
  let id = readCookie(COOKIE)
  if (!valid(id)) id = readLocal(LOCAL)
  // Keep characters made before this cookie existed under the same anonymous ID.
  if (!valid(id)) {
    const old = readLocal(OLD_KEY)
    if (valid(old)) id = old
  }
  if (!valid(id)) id = freshId()
  cached = id
  writeCookie(id)
  writeLocal(id)
  return id
}

/** First-party cookie name, for the save panel's explanation. */
export const ANON_COOKIE = COOKIE
