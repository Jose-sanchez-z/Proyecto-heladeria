import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { check, choice, integer, methods, rounded } from './validation.js'

const localDay = (offset = 0) =>
  new Date(Date.now() + (offset * 24 - 5) * 3600000).toISOString().slice(0, 10)

function dateBoundary(value, end = false) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), 'Usa una fecha válida.')
  const day = new Date(value + 'T05:00:00Z')
  check(Number.isFinite(+day) && day.toISOString().slice(0, 10) === value, 'Usa una fecha válida.')
  return new Date(+day + (end ? 86400000 : 0)).toISOString()
}

function filters(query) {
  const period = choice(query.periodo ?? 'dia', ['dia', 'semana', 'mes'], 'Período')
  const today = localDay()
  const dayOfWeek = new Date(today + 'T00:00Z').getUTCDay()
  const anchor = { dia: today, semana: localDay(-((dayOfWeek + 6) % 7)), mes: today.slice(0, 7) + '-01' }
  const from = dateBoundary(query.desde || anchor[period])
  const to = dateBoundary(query.hasta || today, true)
  check(from < to, 'La fecha inicial debe ser anterior o igual a la final.')
  return [from, to, query.empleado ? integer(Number(query.empleado), 'Empleado') : 0]
}

function csv(value) {
  const original = String(value ?? '')
  const safe = typeof value === 'string' && /^\s*[=+\-@\t\r]/.test(original) ? "'" + original : original
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function registerReports(api, db, requireAdmin) {
  const doc = 'v.fecha_hora>=? AND v.fecha_hora<? AND v.usuario_id=COALESCE(NULLIF(?,0),v.usuario_id)'
  const selected = db.prepare(`SELECT v.id,v.fecha_hora,v.total,v.estado,v.costo_insumos,
    u.nombre AS empleado FROM ventas v JOIN usuarios u ON u.id=v.usuario_id WHERE ${doc} ORDER BY v.id DESC`)
  const paid = db.prepare(`SELECT p.metodo,SUM(p.monto) AS monto FROM venta_pagos p
    JOIN ventas v ON v.id=p.venta_id WHERE ${doc} AND v.estado='COMPLETADA' GROUP BY p.metodo`)
  const items =
    db.prepare(`SELECT d.producto_id,d.nombre_producto,d.cantidad,d.detalle_personalizacion FROM venta_detalles d
    JOIN ventas v ON v.id=d.venta_id WHERE ${doc} AND v.estado='COMPLETADA' ORDER BY v.id DESC`)
  const costs =
    db.prepare(`SELECT COALESCE(SUM(CASE WHEN v.tipo='GASTO' THEN v.monto ELSE 0 END),0) AS gastos
    FROM movimientos_caja v WHERE ${doc}`)
  const cashOnHand = db.prepare(`SELECT COALESCE(SUM(total_efectivo_esperado),0) AS efectivo
    FROM turnos_caja WHERE estado='ABIERTO' AND usuario_id=COALESCE(NULLIF(?,0),usuario_id)`)

  api.get('/reportes', requireAdmin, (req, res) => {
    const range = filters(req.query)
    const history = selected.all(...range)
    const completed = history.filter((row) => row.estado === 'COMPLETADA')
    const total = completed.reduce((sum, row) => sum + row.total, 0)
    const cogs = completed.reduce((sum, row) => sum + row.costo_insumos, 0)
    const { gastos } = costs.get(...range)
    const { efectivo } = cashOnHand.get(range[2])
    const payments = Object.fromEntries(methods.map((method) => [method, 0]))
    for (const row of paid.all(...range)) payments[row.metodo] = row.monto

    const products = new Map()
    const flavors = new Map()
    const accumulate = (map, id, nombre, amount) => {
      const row = map.get(id) || { nombre, cantidad: 0 }
      row.cantidad += amount
      map.set(id, row)
    }
    for (const row of items.iterate(...range)) {
      accumulate(products, row.producto_id, row.nombre_producto, row.cantidad)
      const custom = JSON.parse(row.detalle_personalizacion)
      for (const flavor of custom.sabores) accumulate(flavors, flavor.id, flavor.nombre, row.cantidad)
      for (const topping of custom.toppings)
        accumulate(products, topping.id, topping.nombre, row.cantidad)
    }
    const top = (map) => [...map.values()].sort((a, b) => b.cantidad - a.cantidad).slice(0, 5)
    res.json({
      resumen: {
        ventas: total,
        efectivo,
        digital: total - payments.EFECTIVO,
        gastos,
        costo_insumos: rounded(cogs),
        ganancia_neta: rounded(total - cogs - gastos),
      },
      pagos: payments,
      productos: top(products),
      sabores: top(flavors),
      ventas: history,
    })
  })

  api.get('/reportes/csv', requireAdmin, (req, res) => {
    const range = filters(req.query)
    const rows = selected.all(...range)
    const totals = paid.all(...range)
    const { gastos } = costs.get(...range)
    const completed = rows.filter((row) => row.estado === 'COMPLETADA')
    const sales = completed.reduce((sum, row) => sum + row.total, 0)
    const cogs = rounded(completed.reduce((sum, row) => sum + row.costo_insumos, 0))
    const table = [
      ['Venta', 'Fecha (Colombia)', 'Empleado', 'Estado', 'Total COP', 'Costo insumos COP'],
      ...rows.map((row) => [
        row.id,
        new Date(row.fecha_hora).toLocaleString('sv-SE', { timeZone: 'America/Bogota' }),
        row.empleado,
        row.estado,
        row.total,
        row.costo_insumos,
      ]),
      [],
      ['Resumen', 'Monto COP'],
      ['Ventas completadas', sales],
      ...totals.map((row) => [row.metodo, row.monto]),
      ['Costo de insumos vendidos', cogs],
      ['Gastos', gastos],
      ['Ganancia neta', rounded(sales - cogs - gastos)],
    ]
    res
      .attachment(`gelato-reporte-${localDay()}.csv`)
      .type('text/csv')
      .send('\uFEFF' + table.map((row) => row.map(csv).join(',')).join('\r\n'))
  })

  api.get('/respaldo', requireAdmin, async (req, res) => {
    const dir = await mkdtemp(join(tmpdir(), 'gelato-respaldo-'))
    const name = `heladeria-${localDay()}.db`
    const file = join(dir, name)
    try {
      await db.backup(file)
      await new Promise((resolve, reject) =>
        res.download(file, name, (error) => (error ? reject(error) : resolve())),
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
}
