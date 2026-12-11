import { check } from './validation.js'
import { createAutomaticBackup } from './backup.js'

const LOGO_PREFIX = /^data:image\/(png|jpeg|webp);base64,/
const LOGO_MAX = 280000

function text(value, label, max) {
  check(typeof value === 'string', `${label} no es válido.`)
  const clean = value.trim()
  check(clean.length <= max, `${label} debe tener hasta ${max} caracteres.`)
  return clean
}

function logo(value) {
  if (value === null || value === undefined || value === '') return null
  check(
    typeof value === 'string' && value.length <= LOGO_MAX,
    `El logo debe tener hasta ${LOGO_MAX} caracteres.`,
  )
  check(LOGO_PREFIX.test(value), 'El logo debe ser una imagen PNG, JPEG o WebP.')
  return value
}

function flag(value, label) {
  check([true, false, 0, 1].includes(value), `${label} no es válido.`)
  return Number(value)
}

export function registerSettings(api, db) {
  const current = db.prepare('SELECT * FROM configuracion WHERE id = 1')

  api.get('/configuracion', (req, res) => res.json(current.get()))

  return {
    protect(requireAdmin) {
      const update = db.transaction((data) => {
        const previous = current.get()
        const nombre = text(data.nombre_negocio ?? previous.nombre_negocio, 'Nombre del negocio', 80)
        check(nombre.length > 0, 'El nombre del negocio es obligatorio.')
        const values = [
          nombre,
          text(data.eslogan ?? previous.eslogan ?? '', 'Eslogan', 80),
          text(data.nit ?? previous.nit ?? '', 'NIT', 40),
          text(data.telefono ?? previous.telefono ?? '', 'Teléfono', 40),
          text(data.direccion ?? previous.direccion ?? '', 'Dirección', 120),
          text(data.mensaje_recibo ?? previous.mensaje_recibo ?? '', 'Mensaje del recibo', 160),
          data.logo_base64 === undefined ? previous.logo_base64 : logo(data.logo_base64),
          text(data.ruta_respaldo ?? previous.ruta_respaldo ?? '', 'Ruta de respaldo', 500),
          data.respaldo_auto_cierre === undefined
            ? previous.respaldo_auto_cierre
            : flag(data.respaldo_auto_cierre, 'Respaldo automático'),
        ]
        db.prepare(
          `UPDATE configuracion SET nombre_negocio=?,eslogan=?,nit=?,telefono=?,direccion=?,
          mensaje_recibo=?,logo_base64=?,ruta_respaldo=?,respaldo_auto_cierre=? WHERE id=1`,
        ).run(...values)
        return current.get()
      })
      api.put('/configuracion', requireAdmin, (req, res) => res.json(update.immediate(req.body)))
      api.post('/configuracion/respaldo-ahora', requireAdmin, async (req, res) =>
        res.json(await createAutomaticBackup(db)),
      )
    },
  }
}
