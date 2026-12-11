import { createHash, randomBytes } from 'node:crypto'
import { hashPin, verifyPin } from './database/init.js'
import { boolean, check, choice, integer, pin, routeId, string } from './validation.js'

const SESSION_MS = 12 * 60 * 60 * 1000
const cookie = 'gelato_session'
const factoryPin = (value) => value === '1234' || value === '0000'
const digest = (token) => createHash('sha256').update(token).digest('hex')

export function registerAuth(api, db) {
  const attempts = new Map()
  const profile = db.prepare('SELECT id,nombre,rol,activo FROM usuarios WHERE id=?')
  const profiles = db.prepare('SELECT id,nombre,rol,activo FROM usuarios ORDER BY id')
  const credentials = db.prepare('SELECT * FROM usuarios WHERE id=? AND activo=1')
  const admins = db.prepare("SELECT * FROM usuarios WHERE rol='ADMIN' AND activo=1 ORDER BY id")
  const findSession =
    db.prepare(`SELECT u.id,u.nombre,u.rol,u.debe_cambiar_pin FROM sesiones s JOIN usuarios u ON u.id=s.usuario_id
    WHERE s.token_hash=? AND s.vence>? AND u.activo=1`)
  const clearSession = db.prepare('DELETE FROM sesiones WHERE token_hash=?')
  const cookieSettings = { httpOnly: true, sameSite: 'strict', path: '/api' }

  function authorizePin(key, value, users) {
    pin(value)
    const current = Date.now()
    const attempt = attempts.get(key)
    check(
      !attempt || attempt.until <= current || attempt.count < 5,
      'Demasiados intentos. Intenta de nuevo en un minuto.',
      429,
    )
    const authorized = users.find((user) => verifyPin(value, user.pin_hash))
    if (!authorized) {
      attempts.set(key, {
        count: attempt && attempt.until > current ? attempt.count + 1 : 1,
        until: current + 60_000,
      })
      check(false, 'PIN incorrecto.', 401)
    }
    attempts.delete(key)
    return authorized
  }

  function adminPin(value) {
    return authorizePin('anulacion', value, admins.all().filter((user) => !user.debe_cambiar_pin))
  }

  function token(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)gelato_session=([a-f0-9]{64})(?:;|$)/)?.[1]
  }

  api.get('/perfiles', (req, res) => res.json(profiles.all().filter((user) => user.activo)))
  api.post(['/sesion', '/auth/login'], (req, res) => {
    const options = { ...cookieSettings, secure: req.secure }
    const id = integer(req.body.usuario_id, 'Usuario')
    const user = credentials.get(id)
    check(user, 'Usuario inactivo o inexistente.', 401)
    authorizePin(`login:${id}`, req.body.pin, [user])
    const raw = randomBytes(32).toString('hex')
    db.transaction(() => {
      db.prepare('DELETE FROM sesiones WHERE vence<=?').run(Date.now())
      const previous = token(req)
      if (previous) clearSession.run(digest(previous))
      db.prepare('INSERT INTO sesiones VALUES (?,?,?)').run(digest(raw), id, Date.now() + SESSION_MS)
    })()
    res.cookie(cookie, raw, { ...options, maxAge: SESSION_MS }).json({
      ...profile.get(id),
      requiere_cambio_pin: Boolean(user.debe_cambiar_pin),
    })
  })

  api.use((req, res, next) => {
    const raw = token(req)
    req.user = raw && findSession.get(digest(raw), Date.now())
    if (!req.user)
      return res.status(401).json({ code: 'SESSION_REQUIRED', error: 'Inicia sesión para continuar.' })
    req.authorizeAdminPin = adminPin
    next()
  })
  api.get(['/sesion', '/auth/me'], (req, res) => {
    const { debe_cambiar_pin, ...user } = req.user
    res.json({ ...user, requiere_cambio_pin: Boolean(debe_cambiar_pin) })
  })
  api.delete('/sesion', (req, res) => {
    clearSession.run(digest(token(req)))
    res
      .clearCookie(cookie, { ...cookieSettings, secure: req.secure })
      .status(204)
      .end()
  })

  const changeInitialPin = db.transaction((id, value, session) => {
    const user = credentials.get(id)
    check(user?.debe_cambiar_pin, 'El cambio de PIN inicial ya no está pendiente.', 409)
    check(!factoryPin(value) && !verifyPin(value, user.pin_hash),
      'Elige un PIN personal diferente al actual, a 1234 y a 0000.')
    db.prepare('UPDATE usuarios SET pin_hash=?,debe_cambiar_pin=0 WHERE id=?').run(hashPin(value), id)
    db.prepare('DELETE FROM sesiones WHERE usuario_id=? AND token_hash<>?').run(id, session)
  })
  api.post('/auth/cambiar-pin-inicial', (req, res) => {
    const value = req.body?.nuevo_pin
    check(typeof value === 'string' && /^\d{4}$/.test(value), 'El PIN debe tener cuatro dígitos.')
    changeInitialPin.immediate(req.user.id, value, digest(token(req)))
    res.json({ ...profile.get(req.user.id), requiere_cambio_pin: false })
  })

  api.use((req, res, next) => {
    if (req.user.debe_cambiar_pin)
      return res.status(403).json({
        requiere_cambio_pin: true,
        error: 'Por seguridad, cambia tu PIN de fábrica antes de continuar.',
      })
    next()
  })

  const requireAdmin = (req, res, next) => {
    check(req.user.rol === 'ADMIN', 'Necesitas permisos de administración.', 403)
    next()
  }

  api.get('/usuarios', requireAdmin, (req, res) => res.json(profiles.all()))
  const saveUser = db.transaction((id, data) => {
    const name = string(data.nombre, 'Nombre', 70)
    const role = choice(data.rol, ['ADMIN', 'CAJERO'], 'Rol')
    const active = boolean(data.activo, 'Estado')
    const existing = id && credentials.get(id)
    if (id) check(profile.get(id), 'Usuario no encontrado.', 404)
    if (existing?.rol === 'ADMIN' && (!active || role !== 'ADMIN')) {
      check(admins.all().length > 1, 'Debe quedar al menos una administradora activa.')
    }
    if (!active || (existing && existing.rol !== role)) {
      check(
        !db.prepare("SELECT id FROM turnos_caja WHERE usuario_id=? AND estado='ABIERTO'").get(id),
        'Cierra el turno del usuario antes de cambiar su acceso.',
        409,
      )
    }
    if (data.pin || !id) pin(data.pin)
    const hash = data.pin ? hashPin(data.pin) : null
    if (!id) {
      id = db
        .prepare('INSERT INTO usuarios (nombre,rol,activo,pin_hash) VALUES (?,?,?,?)')
        .run(name, role, active, hash).lastInsertRowid
    } else {
      db.prepare(
        'UPDATE usuarios SET nombre=?,rol=?,activo=?,pin_hash=COALESCE(?,pin_hash) WHERE id=?',
      ).run(name, role, active, hash, id)
      if (hash || !active || existing?.rol !== role)
        db.prepare('DELETE FROM sesiones WHERE usuario_id=?').run(id)
    }
    if (hash)
      db.prepare('UPDATE usuarios SET debe_cambiar_pin=? WHERE id=?').run(Number(factoryPin(data.pin)), id)
    return profile.get(id)
  })
  api.post('/usuarios', requireAdmin, (req, res) =>
    res.status(201).json(saveUser.immediate(null, req.body)),
  )
  api.put('/usuarios/:id', requireAdmin, (req, res) =>
    res.json(saveUser.immediate(routeId(req), req.body)),
  )

  return { requireAdmin, adminPin }
}
