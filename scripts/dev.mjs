import { spawn } from 'node:child_process'
import { once } from 'node:events'
import electron from 'electron'
import { createServer } from 'vite'

const server = await createServer()
try {
  await server.listen()
  const url = server.resolvedUrls.local[0]
  if (!url) throw new Error('Vite did not provide a local development URL')
  server.printUrls()

  const app = spawn(electron, ['.'], {
    stdio: 'inherit',
    env: { ...process.env, COMPOSER_DEV_URL: url },
  })
  const stop = () => app.kill()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  const [code] = await once(app, 'exit')
  process.exitCode = code ?? 1
} finally {
  await server.close()
}
