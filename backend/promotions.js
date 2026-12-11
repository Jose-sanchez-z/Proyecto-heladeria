import { boolean, check, choice, decimal, integer, routeId, string } from './validation.js'

const types = ['PORCENTAJE', 'PRECIO_FIJO', 'DOS_POR_UNO']
const weekdays = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Bogota',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function bogotaClock(date = new Date()) {
  const parts = clock.formatToParts(date)
  const value = (type) => parts.find((part) => part.type === type)?.value
  return {
    day: weekdays[value('weekday')],
    minutes: Number(value('hour')) * 60 + Number(value('minute')),
  }
}

function time(value, label) {
  if (value === undefined || value === null || value === '') return null
  check(
    typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value),
    `${label} debe tener formato HH:MM.`,
  )
  return value
}

function days(value) {
  if (value === undefined || value === null || value === 'TODOS') return 'TODOS'
  let selected = value
  if (typeof value === 'string') {
    try {
      selected = JSON.parse(value)
    } catch {
      check(false, 'Los días de la semana no son válidos.')
    }
  }
  check(Array.isArray(selected) && selected.length > 0, 'Selecciona al menos un día.')
  const clean = [...new Set(selected.map((day) => Number(day)))]
  check(
    clean.every((day) => Number.isInteger(day) && day >= 0 && day <= 6),
    'Los días de la semana no son válidos.',
  )
  return JSON.stringify(clean.sort((a, b) => a - b))
}

export function isPromotionActive(promotion, date = new Date()) {
  if (!promotion?.activa) return false
  const { day, minutes } = bogotaClock(date)
  if (promotion.dias_semana !== 'TODOS') {
    let selected = []
    try {
      selected = JSON.parse(promotion.dias_semana)
    } catch {
      return false
    }
    if (!Array.isArray(selected) || !selected.includes(day)) return false
  }
  const start = promotion.hora_inicio
    ? Number(promotion.hora_inicio.slice(0, 2)) * 60 + Number(promotion.hora_inicio.slice(3))
    : 0
  const end = promotion.hora_fin
    ? Number(promotion.hora_fin.slice(0, 2)) * 60 + Number(promotion.hora_fin.slice(3))
    : 1440
  if (start === end) return true
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end
}

export function promotionSaving(promotion, base, quantity) {
  if (!promotion || quantity <= 0) return 0
  let saving = 0
  if (promotion.tipo === 'DOS_POR_UNO') saving = Math.floor(quantity / 2) * base
  else if (promotion.tipo === 'PORCENTAJE')
    saving = Math.round(base * (promotion.valor / 100)) * quantity
  else if (promotion.tipo === 'PRECIO_FIJO' && promotion.valor < base)
    saving = (base - promotion.valor) * quantity
  return Math.max(0, Math.min(Math.round(saving), base * quantity))
}

export function promotionSavings(items) {
  const groups = new Map()
  const savings = items.map(() => 0)
  items.forEach((item, index) => {
    if (!item.promotion) return
    const group = groups.get(item.id) ?? {
      indexes: [],
      promotion: item.promotion,
      base: item.base,
    }
    group.indexes.push(index)
    groups.set(item.id, group)
  })
  for (const group of groups.values()) {
    let previous = 0
    let quantity = 0
    for (const index of group.indexes) {
      quantity += items[index].qty
      const current = promotionSaving(group.promotion, group.base, quantity)
      savings[index] = current - previous
      previous = current
    }
  }
  return savings
}

export function registerPromotions(api, db, requireAdmin) {
  const byId = db.prepare('SELECT * FROM promociones WHERE id=?')
  const byProduct = db.prepare('SELECT * FROM promociones WHERE producto_id=? ORDER BY id')
  const productById = db.prepare('SELECT id FROM productos WHERE id=?')
  const list = db.prepare(`SELECT p.*,pr.nombre AS producto_nombre,pr.categoria AS producto_categoria,
    pr.precio_venta AS producto_precio,pr.activo AS producto_activo
    FROM promociones p JOIN productos pr ON pr.id=p.producto_id ORDER BY p.id`)

  api.get('/promociones', (req, res) => {
    const rows = list.all()
    res.json(req.query.vigentes === '1' ? rows.filter((row) => isPromotionActive(row)) : rows)
  })

  const save = db.transaction((id, data) => {
    if (id) check(byId.get(id), 'Promoción no encontrada.', 404)
    const name = string(data.nombre, 'Nombre', 90)
    const productId = integer(data.producto_id, 'Producto')
    check(productById.get(productId), 'Producto no encontrado.', 404)
    const type = choice(data.tipo, types, 'Tipo de promoción')
    let value = decimal(data.valor ?? 0, 'Valor')
    if (type === 'PORCENTAJE') {
      check(value > 0 && value <= 100, 'El porcentaje debe estar entre 1 y 100.')
    } else if (type === 'DOS_POR_UNO') value = 0
    const fields = [
      name,
      productId,
      type,
      value,
      days(data.dias_semana),
      time(data.hora_inicio, 'Hora inicial'),
      time(data.hora_fin, 'Hora final'),
      boolean(data.activa, 'Estado'),
    ]
    if (id) {
      db.prepare(
        `UPDATE promociones SET nombre=?,producto_id=?,tipo=?,valor=?,dias_semana=?,
        hora_inicio=?,hora_fin=?,activa=? WHERE id=?`,
      ).run(...fields, id)
    } else {
      id = db
        .prepare(
          `INSERT INTO promociones (nombre,producto_id,tipo,valor,dias_semana,
          hora_inicio,hora_fin,activa) VALUES (?,?,?,?,?,?,?,?)`,
        )
        .run(...fields).lastInsertRowid
    }
    return byId.get(id)
  })

  api.post('/promociones', requireAdmin, (req, res) =>
    res.status(201).json(save.immediate(null, req.body)),
  )
  api.put('/promociones/:id', requireAdmin, (req, res) =>
    res.json(save.immediate(routeId(req), req.body)),
  )
  api.delete('/promociones/:id', requireAdmin, (req, res) => {
    check(byId.get(routeId(req)), 'Promoción no encontrada.', 404)
    db.prepare('DELETE FROM promociones WHERE id=?').run(req.params.id)
    res.status(204).end()
  })

  return {
    current(productId, date = new Date()) {
      return byProduct.all(productId).find((row) => isPromotionActive(row, date)) ?? null
    },
    isPromotionActive,
  }
}
