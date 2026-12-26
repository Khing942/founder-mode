// Per-IP limits key on the address Render's proxy appended (the rightmost X-Forwarded-For entry),
// so a client writing its own entries at the front can't pass for someone else.
import { describe, expect, test } from 'bun:test'
import { clientIp, isLocal } from '../server/client-ip'
import { startServer } from '../server/main'

describe('the client address', () => {
  test('a spoofed leftmost entry doesn’t change it', () => {
    expect(clientIp('9.9.9.9', '10.0.0.5')).toBe('9.9.9.9')
    expect(clientIp('6.6.6.6, 9.9.9.9', '10.0.0.5')).toBe('9.9.9.9')
    expect(clientIp('127.0.0.1, 1.1.1.1, 9.9.9.9', '10.0.0.5')).toBe('9.9.9.9')
    expect(clientIp(null, '127.0.0.1')).toBe('127.0.0.1')
    expect(clientIp('', '::1')).toBe('::1')
    // Dev-only actions need this machine on both counts.
    expect(isLocal('127.0.0.1', '127.0.0.1')).toBe(true)
    expect(isLocal(clientIp('6.6.6.6, 127.0.0.1', '10.0.0.5'), '10.0.0.5')).toBe(false)
  })

  test('the per-IP socket limit holds however the front of the header is written', async () => {
    const port = 40_000 + Math.floor(Math.random() * 10_000)
    const { stop } = startServer(port, { dataDir: ':memory:' })
    const sockets: WebSocket[] = []
    const connect = (spoof: string) =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'X-Forwarded-For': `${spoof}, 9.9.9.9` } } as never)
        ws.onopen = () => {
          sockets.push(ws)
          resolve(true)
        }
        ws.onerror = () => resolve(false)
      })
    try {
      let opened = 0
      for (let i = 0; i < 14; i++) if (await connect(`10.1.2.${i}`)) opened++
      expect(opened).toBe(12)
    } finally {
      for (const ws of sockets) ws.close()
      stop()
    }
  })
})
