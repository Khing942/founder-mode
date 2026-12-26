// Development: the game server on 5282 (reloads on change) and Vite on 5281 (which forwards
// /ws and /api to it). Open http://localhost:5281.
const server = Bun.spawn(['bun', '--watch', 'server/main.ts'], { env: { ...process.env, PORT: '5282' }, stdout: 'inherit', stderr: 'inherit' })
const vite = Bun.spawn(['bunx', 'vite', '--host', '127.0.0.1'], { stdout: 'inherit', stderr: 'inherit' })
const shutdown = () => {
  server.kill()
  vite.kill()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
await Promise.race([server.exited, vite.exited])
shutdown()
export {}
