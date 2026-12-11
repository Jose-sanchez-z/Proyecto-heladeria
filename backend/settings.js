import { copyFileSync, lstatSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { openDatabase } from './database/init.js'
import { check } from './validation.js'
import { createAutomaticBackup, defaultFolder } from './backup.js'

const BACKUP_NAME = /^[^/\\:\0]+\.db$/i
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

function listBackups(db, folder) {
  const active = db.memory ? null : statSync(db.name)
  let entries
  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    check(false, 'No se puede leer la carpeta de respaldos.', 400)
  }
  const files = []
  for (const entry of entries) {
    const archivo = entry.name
    if (!entry.isFile() || !BACKUP_NAME.test(archivo)) continue
    const info = lstatSync(join(folder, archivo), { throwIfNoEntry: false })
    if (!info?.isFile() || (active && active.dev === info.dev && active.ino === info.ino)) continue
    files.push({ archivo, fecha: info.mtime.toISOString(), bytes: info.size })
  }
  return files.sort((a, b) => b.fecha.localeCompare(a.fecha))
}

function validateBackup(db, filename) {
  const copy = new Database(filename, { fileMustExist: true, readonly: true })
  try {
    copy.pragma('trusted_schema = OFF')
    const version = copy.pragma('user_version', { simple: true })
    const current = db.pragma('user_version', { simple: true })
    const invalid = copy.prepare(`SELECT 1 FROM sqlite_schema
      WHERE type IN ('view','trigger') OR sql LIKE 'CREATE VIRTUAL TABLE%'`).get()
    if (invalid || version < 1 || version > current ||
        copy.pragma('integrity_check', { simple: true }) !== 'ok') return false
    if (version === current) return true
  } finally {
    copy.close()
  }
  // Solo se migra la copia temporal. El archivo elegido queda intacto.
  openDatabase(filename).close()
  return true
}

function preventiveBackup(db, folder) {
  const snapshot = db.serialize()
  let time = Date.now()
  for (;;) {
    const stamp = new Date(time).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
    const name = 'pre-restore-' + stamp + '.db'
    try {
      writeFileSync(join(folder, name), snapshot, { flag: 'wx', mode: 0o600, flush: true })
      return name
    } catch (error) {
      check(error.code === 'EEXIST', 'No se pudo guardar la copia preventiva. Revisa el espacio y los permisos de la carpeta.', 409)
      time += 1000
    }
  }
}

function restoreTables(db, invalid) {
  const names = (schema) => db.prepare(`SELECT name FROM ${schema}.sqlite_master
    WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).pluck().all()
  const expected = names('main')
  check(JSON.stringify(expected) === JSON.stringify(names('copia')), invalid)
  const columns = db.prepare('SELECT name FROM pragma_table_info(?,?) ORDER BY cid').pluck()
  const parents = db.prepare(`SELECT "table" FROM pragma_foreign_key_list(?,'main')`).pluck()
  const ordered = new Set()
  const visiting = new Set()
  function visit(table) {
    if (ordered.has(table)) return
    check(expected.includes(table) && !visiting.has(table), invalid)
    check(JSON.stringify(columns.all(table, 'main')) === JSON.stringify(columns.all(table, 'copia')), invalid)
    visiting.add(table)
    for (const parent of parents.all(table)) {
      if (parent !== table) visit(parent)
    }
    visiting.delete(table)
    ordered.add(table)
  }
  // Insertar primero las tablas referenciadas y borrar en orden inverso.
  for (const table of expected) visit(table)
  return [...ordered].map((table) => table.replaceAll('"', '""'))
}

function restoreBackup(db, folder, archivo) {
  // Solo se admiten nombres exactos del listado local, sin rutas ni enlaces.
  check(typeof archivo === 'string' && BACKUP_NAME.test(archivo), 'Nombre de respaldo inválido.')
  check(listBackups(db, folder).some((file) => file.archivo === archivo), 'Respaldo no encontrado.', 404)
  const dir = mkdtempSync(join(tmpdir(), 'gelato-restaurar-'))
  const stage = join(dir, 'copia.db')
  try {
    copyFileSync(join(folder, archivo), stage)
    const invalid = 'La copia está dañada o es incompatible con Gelato POS.'
    let valid
    try {
      valid = validateBackup(db, stage)
    } catch {
      valid = false
    }
    check(valid, invalid)
    db.prepare('ATTACH DATABASE ? AS copia').run(stage)
    try {
      // El esquema y la conexión en uso se conservan. Nunca se sustituye un archivo WAL abierto.
      const tables = restoreTables(db, invalid)
      check(db.prepare('SELECT 1 FROM copia.configuracion WHERE id=1').get(), invalid)
      check(db.prepare("SELECT 1 FROM copia.usuarios WHERE activo=1 AND rol='ADMIN'").get(), invalid)
      check(!db.pragma('copia.foreign_key_check').length, invalid)
      const mismatch = db.prepare(`SELECT 1 FROM copia.insumos i
        LEFT JOIN copia.insumo_lotes l ON l.insumo_id=i.id GROUP BY i.id
        HAVING ROUND(COALESCE(SUM(l.cantidad_disponible),0)-i.stock_actual,3)<>0 LIMIT 1`).get()
      check(!mismatch, 'El stock del respaldo no coincide con sus lotes.')
      return db.transaction(() => {
        const savedPath = db.prepare('SELECT ruta_respaldo FROM configuracion WHERE id=1').pluck().get()
        const preventive = preventiveBackup(db, folder)
        for (const table of tables.toReversed()) db.exec(`DELETE FROM main."${table}"`)
        for (const table of tables) {
          if (table !== 'sesiones') db.exec(`INSERT INTO main."${table}" SELECT * FROM copia."${table}"`)
        }
        db.prepare('UPDATE configuracion SET ruta_respaldo=? WHERE id=1').run(savedPath)
        check(!db.pragma('main.foreign_key_check').length, invalid)
        return preventive
      }).immediate()
    } finally {
      db.exec('DETACH DATABASE copia')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function registerSettings(api, db) {
  const current = db.prepare('SELECT * FROM configuracion WHERE id = 1')

  api.get('/configuracion', (req, res) => res.json(current.get()))

  return {
    protect(requireAdmin) {
      const backupFolder = () => current.get().ruta_respaldo?.trim() || defaultFolder()
      api.get('/respaldos', requireAdmin, (req, res) => {
        const folder = backupFolder()
        res.json({
          ruta_respaldos: folder,
          es_ruta_externa_o_nube: /drive|dropbox|icloud/i.test(folder) || /^[a-bd-z]:[\\/]/i.test(folder),
          respaldos: listBackups(db, folder),
        })
      })
      api.post('/respaldos/restaurar', requireAdmin, (req, res) => {
        check(req.body?.pin_admin, 'Ingresa el PIN de administración.', 401)
        req.authorizeAdminPin(req.body.pin_admin)
        const preventive = restoreBackup(db, backupFolder(), req.body?.archivo)
        res.json({ ok: true, respaldo_preventivo: preventive })
      })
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
