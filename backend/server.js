import { createApp } from './app.js'
import { openDatabase } from './database/init.js'

const db = openDatabase()
const port = Number(process.env.GELATO_PORT ?? 3001)
const host = process.env.GELATO_HOST ?? '127.0.0.1'
const server = createApp(db).listen(port, host, () =>
  console.log(`Gelato POS en http://${host}:${port}`),
)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => db.close()))
}
