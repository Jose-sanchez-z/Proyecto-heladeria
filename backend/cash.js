import {
  check,
  choice,
  expenseCategories,
  methods,
  money,
  now,
  optional,
  string,
} from './validation.js'
import { createAutomaticBackup } from './backup.js'

export function registerCash(api, db) {
  const current = db.prepare("SELECT * FROM turnos_caja WHERE estado='ABIERTO' AND usuario_id=?")
  const getTurn = db.prepare('SELECT * FROM turnos_caja WHERE id=?')
  const payments = db.prepare(`SELECT p.metodo,SUM(p.monto) AS monto FROM venta_pagos p
    JOIN ventas v ON v.id=p.venta_id WHERE v.turno_id=? AND v.estado='COMPLETADA' GROUP BY p.metodo`)
  const orderPayments = db.prepare(`SELECT metodo_pago,SUM(monto) AS monto,
    SUM(CASE WHEN tipo_pago='DEVOLUCION_CANCELACION' THEN -monto ELSE 0 END) AS devoluciones
    FROM pedido_abonos WHERE turno_id=? GROUP BY metodo_pago`)
  const movements = db.prepare('SELECT * FROM movimientos_caja WHERE turno_id=? ORDER BY id DESC')

  function openTurn(user) {
    const turn = current.get(user)
    check(turn, 'Abre un turno de caja para continuar.', 409)
    return turn
  }

  function closeSummary(turn) {
    const totals = Object.fromEntries(methods.map((method) => [method, 0]))
    for (const payment of payments.all(turn.id)) totals[payment.metodo] = payment.monto
    let orderTotal = 0
    let orderCash = 0
    let refunds = 0
    for (const payment of orderPayments.all(turn.id)) {
      totals[payment.metodo_pago] += payment.monto
      orderTotal += payment.monto
      refunds += payment.devoluciones
      if (payment.metodo_pago === 'EFECTIVO') orderCash += payment.monto
    }
    const entries = movements.all(turn.id)
    const expenses = entries.reduce((sum, m) => sum + (m.tipo === 'GASTO' ? m.monto : 0), 0)
    const extra = entries.reduce((sum, m) => sum + (m.tipo === 'INGRESO_EXTRA' ? m.monto : 0), 0)
    return {
      ...turn,
      pagos: totals,
      abonos_pedidos: orderTotal,
      abonos_pedidos_efectivo: orderCash,
      devoluciones_pedidos: refunds,
      gastos: expenses,
      ingresos_extra: extra,
      movimientos: entries,
      total_efectivo_esperado: turn.base_inicial + totals.EFECTIVO + extra - expenses,
      total_nequi_esperado: totals.NEQUI,
      total_daviplata_esperado: totals.DAVIPLATA,
      total_transferencia_esperado: totals.TRANSFERENCIA,
    }
  }

  function refreshTurn(id) {
    const turn = getTurn.get(id)
    if (turn.estado === 'CERRADO') return turn
    const summary = closeSummary(turn)
    db.prepare(
      `UPDATE turnos_caja SET total_efectivo_esperado=?,total_nequi_esperado=?,
      total_daviplata_esperado=?,total_transferencia_esperado=? WHERE id=?`,
    ).run(
      summary.total_efectivo_esperado,
      summary.total_nequi_esperado,
      summary.total_daviplata_esperado,
      summary.total_transferencia_esperado,
      id,
    )
    return summary
  }

  api.get('/turno', (req, res) => {
    const turn = current.get(req.user.id)
    res.json(turn ? closeSummary(turn) : null)
  })
  api.get('/turnos', (req, res) => {
    res.json(
      db
        .prepare(
          `SELECT t.*,u.nombre AS usuario FROM turnos_caja t JOIN usuarios u ON u.id=t.usuario_id
      WHERE t.estado='CERRADO' AND (t.usuario_id=? OR ?) ORDER BY t.id DESC LIMIT 50`,
        )
        .all(req.user.id, Number(req.user.rol === 'ADMIN')),
    )
  })
  const open = db.transaction((user, amount) => {
    check(!current.get(user), 'Ya tienes un turno abierto.', 409)
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO turnos_caja
      (usuario_id,fecha_apertura,base_inicial,total_efectivo_esperado,estado) VALUES (?,?,?,?,'ABIERTO')`,
      )
      .run(user, now(), amount, amount)
    return closeSummary(getTurn.get(lastInsertRowid))
  })
  api.post('/turno', (req, res) =>
    res.status(201).json(open.immediate(req.user.id, money(req.body.base_inicial, 'Base inicial'))),
  )

  const movement = db.transaction((user, data) => {
    const turn = openTurn(user)
    const type = choice(data.tipo, ['GASTO', 'INGRESO_EXTRA'], 'Movimiento de caja')
    const category =
      data.categoria === undefined || data.categoria === null || data.categoria === ''
        ? 'INSUMOS_MENORES'
        : choice(data.categoria, expenseCategories, 'Categoría')
    const concept = string(data.concepto, 'Concepto')
    const amount = money(data.monto, 'Monto', 1)
    check(
      type !== 'GASTO' || amount <= closeSummary(turn).total_efectivo_esperado,
      'El gasto supera el efectivo esperado en caja.',
      409,
    )
    db.prepare(
      `INSERT INTO movimientos_caja (turno_id,usuario_id,tipo,categoria,concepto,monto,fecha_hora)
      VALUES (?,?,?,?,?,?,?)`,
    ).run(turn.id, user, type, category, concept, amount, now())
    return refreshTurn(turn.id)
  })
  api.post('/turno/movimientos', (req, res) =>
    res.status(201).json(movement.immediate(req.user.id, req.body)),
  )

  const close = db.transaction((user, data) => {
    const turn = openTurn(user)
    const summary = refreshTurn(turn.id)
    const counted = money(data.efectivo_real_contado, 'Efectivo contado')
    const note = optional(data.observaciones, 'Observaciones', 500)
    const difference = counted - summary.total_efectivo_esperado
    db.prepare(
      `UPDATE turnos_caja SET estado='CERRADO',fecha_cierre=?,efectivo_real_contado=?,
      diferencia=?,observaciones=? WHERE id=?`,
    ).run(now(), counted, difference, note, turn.id)
    return { ...summary, ...getTurn.get(turn.id) }
  })
  api.post('/turno/cierre', async (req, res) => {
    const closed = close.immediate(req.user.id, req.body)
    let respaldo = null
    try {
      const automatic = db
        .prepare('SELECT respaldo_auto_cierre FROM configuracion WHERE id=1')
        .get()
      if (automatic?.respaldo_auto_cierre === 1) respaldo = await createAutomaticBackup(db)
    } catch {
      respaldo = { ok: false, error: 'No se pudo guardar el respaldo automático.' }
    }
    res.json({ ...closed, respaldo })
  })
  return { openTurn, refreshTurn }
}
