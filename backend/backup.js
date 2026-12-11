import { mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

const DEFAULT_FOLDER = 'Respaldos_GelatoPOS'
const MAX_BACKUPS = 30
const BACKUP_PATTERN = /^heladeria-.*\.db$/i

function bogotaStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const value = (type) => parts.find((part) => part.type === type)?.value
  return `${value('year')}-${value('month')}-${value('day')}-${value('hour')}${value('minute')}`
}

function isTemporary(filename) {
  const folder = dirname(resolve(filename)).toLowerCase()
  const temp = resolve(tmpdir()).toLowerCase()
  return folder === temp || folder.startsWith(temp + sep)
}

function defaultFolder(db) {
  if (db.name === ':memory:') return join(tmpdir(), DEFAULT_FOLDER)
  if (db.name && isTemporary(db.name)) return dirname(resolve(db.name))
  return join(homedir(), 'Documents', DEFAULT_FOLDER)
}

function saveStatus(db, state, touchDate = true) {
  try {
    if (touchDate) {
      db.prepare(
        'UPDATE configuracion SET ultimo_respaldo_fecha=?, ultimo_respaldo_estado=? WHERE id=1',
      ).run(new Date().toISOString(), state)
    } else {
      db.prepare('UPDATE configuracion SET ultimo_respaldo_estado=? WHERE id=1').run(state)
    }
  } catch {
    // El estado es informativo: nunca debe impedir el respaldo ni el cierre de caja.
  }
}

function rotate(folder) {
  let files
  try {
    files = readdirSync(folder).filter((name) => BACKUP_PATTERN.test(name)).sort()
  } catch {
    return
  }
  for (const name of files.slice(0, Math.max(0, files.length - MAX_BACKUPS))) {
    try {
      unlinkSync(join(folder, name))
    } catch {
      // Un archivo bloqueado no invalida el respaldo recién creado.
    }
  }
}

function describe(error) {
  const message = String(error?.message || 'No se pudo guardar el respaldo.')
  return message.replace(/\s+/g, ' ').trim().slice(0, 200)
}

export async function createAutomaticBackup(db) {
  let file
  try {
    const config = db
      .prepare('SELECT ruta_respaldo, respaldo_auto_cierre FROM configuracion WHERE id = 1')
      .get()
    const folder = (config?.ruta_respaldo || '').trim() || defaultFolder(db)
    file = join(folder, `heladeria-${bogotaStamp()}.db`)
    mkdirSync(folder, { recursive: true })
    await db.backup(file)
    rotate(folder)
    saveStatus(db, 'OK')
    return { ok: true, ruta: file }
  } catch (error) {
    const message = describe(error)
    saveStatus(db, message, false)
    return { ok: false, ruta: file, error: message }
  }
}
