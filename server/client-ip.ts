// Who a connection is, for per-IP limits. Behind Render's proxy every request carries an
// X-Forwarded-For list: the client may write anything into it, and the proxy appends the address
// it actually saw, so only the rightmost entry is trustworthy (one proxy hop). Without the header
// (running locally) it's the socket's own peer.

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'])

export function clientIp(forwarded: string | null | undefined, peer: string | undefined): string {
  const last = forwarded?.split(',').map((x) => x.trim()).filter(Boolean).at(-1)
  return last || peer || 'unknown'
}

/** This machine: the socket's peer is loopback and nothing upstream says otherwise (dev-only actions). */
export const isLocal = (ip: string, peer: string) => LOOPBACK.has(ip) && LOOPBACK.has(peer)
