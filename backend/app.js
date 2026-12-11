import express from 'express'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { registerAuth } from './auth.js'
import { registerSettings } from './settings.js'
import { registerPromotions } from './promotions.js'
import { registerInventory } from './inventory.js'
import { registerCash } from './cash.js'
import { registerSales } from './sales.js'
import { registerOrders } from './orders.js'
import { registerReports } from './reports.js'
import { check } from './validation.js'

export function createApp(db) {
  const app = express()
  const api = express.Router()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
    })
    next()
  })
  api.use(express.json({ limit: '512kb' }))
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      check(
        req.is('application/json') && req.body && !Array.isArray(req.body),
        'Envía un objeto JSON válido.',
      )
    }
    next()
  })
  api.get('/salud', (req, res) => {
    db.prepare('SELECT 1').get()
    res.json({ estado: 'listo' })
  })
  const settings = registerSettings(api, db)
  const auth = registerAuth(api, db)
  settings.protect(auth.requireAdmin)
  const inventory = registerInventory(api, db, auth.requireAdmin)
  const promotions = registerPromotions(api, db, auth.requireAdmin)
  const cash = registerCash(api, db)
  registerSales(api, db, inventory, cash, auth, promotions)
  registerOrders(api, db, cash)
  registerReports(api, db, auth.requireAdmin)
  api.use((req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }))
  app.use('/api', api)
  const frontend = fileURLToPath(new URL('../frontend/dist/', import.meta.url))
  if (existsSync(frontend)) {
    app.use(express.static(frontend))
    app.get('/{*path}', (req, res) => res.sendFile(resolve(frontend, 'index.html')))
  }
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    const status = error.code === 'SQLITE_BUSY' ? 503 : error.status || 500
    if (status >= 500 && status !== 503) console.error(error)
    const message =
      status === 503
        ? 'La base de datos está ocupada. Intenta de nuevo.'
        : status === 500
          ? 'Ocurrió un error inesperado.'
          : error.message
    res.status(status).json({ error: message })
  })
  return app
}
