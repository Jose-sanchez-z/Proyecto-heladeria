import {
  check,
  choice,
  isoDate,
  localDay,
  methods,
  money,
  now,
  optional,
  routeId,
  string,
  time24,
} from './validation.js'

const orderStates = ['PENDIENTE', 'LISTO', 'ENTREGADO', 'CANCELADO', 'ACTIVOS']

function estimatedCost(value, total) {
  const cost = value == null || value === '' ? 0 : money(value, 'Costo estimado', 0)
  check(cost <= total, 'El costo estimado no puede superar el total del pedido.')
  return cost
}

export function registerOrders(api, db, cash) {
  const getOrder = db.prepare(`SELECT p.*,u.nombre AS usuario FROM pedidos_encargos p
    JOIN usuarios u ON u.id=p.usuario_id WHERE p.id=?`)
  const listByState = db.prepare(`SELECT p.*,u.nombre AS usuario FROM pedidos_encargos p
    JOIN usuarios u ON u.id=p.usuario_id WHERE p.estado=?
    ORDER BY p.fecha_entrega ASC,p.hora_entrega ASC,p.id ASC`)
  const listActive = db.prepare(`SELECT p.*,u.nombre AS usuario FROM pedidos_encargos p
    JOIN usuarios u ON u.id=p.usuario_id WHERE p.estado IN ('PENDIENTE','LISTO')
    ORDER BY p.fecha_entrega ASC,p.hora_entrega ASC,p.id ASC`)
  const abonosByOrder = db.prepare(`SELECT a.*,u.nombre AS usuario FROM pedido_abonos a
    JOIN usuarios u ON u.id=a.usuario_id WHERE a.pedido_id=? ORDER BY a.id ASC`)
  const todayCount = db.prepare(`SELECT COUNT(*) AS n FROM pedidos_encargos
    WHERE estado IN ('PENDIENTE','LISTO') AND fecha_entrega=?`)
  const pendingBalanceSum = db.prepare(`SELECT COALESCE(SUM(saldo_pendiente),0) AS total
    FROM pedidos_encargos WHERE estado IN ('PENDIENTE','LISTO')`)
  const insertOrder = db.prepare(`INSERT INTO pedidos_encargos
    (turno_creacion_id,usuario_id,cliente_nombre,cliente_telefono,descripcion_pedido,
     fecha_entrega,hora_entrega,total_pedido,costo_estimado,total_abonado,saldo_pendiente,estado,notas,fecha_creacion)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'PENDIENTE',?,?)`)
  const insertAbono = db.prepare(`INSERT INTO pedido_abonos
    (pedido_id,turno_id,usuario_id,monto,metodo_pago,tipo_pago,fecha_hora) VALUES (?,?,?,?,?,?,?)`)
  const cancelOrder = db.prepare(`UPDATE pedidos_encargos SET estado='CANCELADO',
    resolucion_cancelacion=?,turno_cancelacion_id=?,saldo_pendiente=0 WHERE id=?`)

  function hydrate(row) {
    if (!row) return null
    const abonos = abonosByOrder.all(row.id)
    const totals = new Map()
    for (const { metodo_pago, monto } of abonos) {
      if (monto > 0) totals.set(metodo_pago, (totals.get(metodo_pago) ?? 0) + monto)
    }
    // En un empate se propone el primer medio utilizado por el cliente.
    const suggested = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    return { ...row, abonos, metodo_devolucion_sugerido: suggested }
  }

  api.get('/pedidos', (req, res) => {
    const state = req.query.estado
      ? choice(req.query.estado, orderStates, 'Estado del pedido')
      : 'ACTIVOS'
    const rows = state === 'ACTIVOS' ? listActive.all() : listByState.all(state)
    const { n: entregasHoy } = todayCount.get(localDay())
    const { total: saldoTotal } = pendingBalanceSum.get()
    res.json({
      pedidos: rows.map(hydrate),
      entregas_hoy: entregasHoy,
      saldo_total_pendiente: saldoTotal,
    })
  })

  const createOrder = db.transaction((userId, data) => {
    const turn = cash.openTurn(userId)
    const clientName = string(data.cliente_nombre, 'Nombre del cliente', 120)
    const clientPhone = optional(data.cliente_telefono, 'Teléfono', 30) ?? ''
    const description = string(data.descripcion_pedido, 'Descripción del pedido', 400)
    const deliveryDate = isoDate(data.fecha_entrega, 'Fecha de entrega')
    const deliveryTime = data.hora_entrega
      ? time24(data.hora_entrega, 'Hora de entrega')
      : '15:00'
    const total = money(data.total_pedido, 'Total del pedido', 1)
    const advance =
      data.anticipo === undefined || data.anticipo === null || data.anticipo === ''
        ? 0
        : money(data.anticipo, 'Anticipo', 0)
    check(advance <= total, 'El anticipo no puede superar el total del pedido.')
    const method = advance > 0 ? choice(data.metodo_pago, methods, 'Método de pago') : null
    const notes = optional(data.notas, 'Notas', 300) ?? ''
    const stamp = now()
    const { lastInsertRowid } = insertOrder.run(
      turn.id,
      userId,
      clientName,
      clientPhone,
      description,
      deliveryDate,
      deliveryTime,
      total,
      estimatedCost(data.costo_estimado, total),
      advance,
      total - advance,
      notes,
      stamp,
    )
    if (advance > 0) {
      insertAbono.run(lastInsertRowid, turn.id, userId, advance, method, 'ANTICIPO', stamp)
      cash.refreshTurn(turn.id)
    }
    return hydrate(getOrder.get(lastInsertRowid))
  })

  api.post('/pedidos', (req, res) =>
    res.status(201).json(createOrder.immediate(req.user.id, req.body)),
  )

  const payOrder = db.transaction((id, userId, data) => {
    const turn = cash.openTurn(userId)
    const order = getOrder.get(id)
    check(order, 'Pedido no encontrado.', 404)
    check(
      !['ENTREGADO', 'CANCELADO'].includes(order.estado),
      'El pedido ya fue entregado o cancelado.',
      409,
    )
    const deliver = Boolean(data.marcar_entregado)
    if (deliver && data.costo_estimado != null && data.costo_estimado !== '') {
      const cost = estimatedCost(data.costo_estimado, order.total_pedido)
      db.prepare('UPDATE pedidos_encargos SET costo_estimado=? WHERE id=?').run(cost, id)
    }
    const stamp = now()

    if (order.saldo_pendiente === 0) {
      check(deliver, 'Este pedido ya no tiene saldo pendiente.')
      db.prepare("UPDATE pedidos_encargos SET estado='ENTREGADO',fecha_entrega_real=? WHERE id=?").run(
        stamp,
        id,
      )
      return hydrate(getOrder.get(id))
    }

    const amount = money(data.monto, 'Monto', 1)
    check(amount <= order.saldo_pendiente, 'El monto supera el saldo pendiente del pedido.')
    const method = choice(data.metodo_pago, methods, 'Método de pago')
    const nextBalance = order.saldo_pendiente - amount
    check(
      !deliver || nextBalance === 0,
      'Para entregar el pedido debes cobrar el saldo pendiente completo.',
    )
    const paymentType = deliver || nextBalance === 0 ? 'SALDO_ENTREGA' : 'ABONO'

    insertAbono.run(id, turn.id, userId, amount, method, paymentType, stamp)
    db.prepare(
      `UPDATE pedidos_encargos SET total_abonado=?,saldo_pendiente=?,
       estado=CASE WHEN ? THEN 'ENTREGADO' ELSE estado END,
       fecha_entrega_real=CASE WHEN ? THEN ? ELSE fecha_entrega_real END
       WHERE id=?`,
    ).run(
      order.total_abonado + amount,
      nextBalance,
      Number(deliver && nextBalance === 0),
      Number(deliver && nextBalance === 0),
      stamp,
      id,
    )
    cash.refreshTurn(turn.id)
    return hydrate(getOrder.get(id))
  })

  api.post('/pedidos/:id/abonar', (req, res) =>
    res.json(payOrder.immediate(routeId(req), req.user.id, req.body)),
  )

  const changeState = db.transaction((id, user, data, authorizeAdminPin) => {
    const order = getOrder.get(id)
    check(order, 'Pedido no encontrado.', 404)
    check(
      !['ENTREGADO', 'CANCELADO'].includes(order.estado),
      'El pedido ya no se puede modificar.',
      409,
    )
    const state = choice(data.estado, ['LISTO', 'CANCELADO'], 'Estado del pedido')
    if (state === 'LISTO') {
      db.prepare("UPDATE pedidos_encargos SET estado='LISTO' WHERE id=?").run(id)
    } else if (order.total_abonado === 0) {
      cancelOrder.run(null, null, id)
    } else {
      const turn = cash.openTurn(user.id)
      check(data.pin_admin, 'Ingresa el PIN de administración para cancelar un pedido con abonos.')
      authorizeAdminPin(data.pin_admin)
      const resolution = choice(
        data.resolucion_cancelacion,
        ['DEVUELTO', 'RETENIDO'],
        'Destino del anticipo',
      )
      check(
        data.total_abonado === undefined || data.total_abonado === order.total_abonado,
        'El monto abonado cambió. Actualiza el pedido antes de cancelar.',
        409,
      )
      cancelOrder.run(resolution, turn.id, id)
      if (resolution === 'DEVUELTO') {
        const method = choice(
          data.metodo_devolucion ?? hydrate(order).metodo_devolucion_sugerido,
          methods,
          'Medio de devolución',
        )
        insertAbono.run(
          id,
          turn.id,
          user.id,
          -order.total_abonado,
          method,
          'DEVOLUCION_CANCELACION',
          now(),
        )
        cash.refreshTurn(turn.id)
      }
    }
    return hydrate(getOrder.get(id))
  })

  api.patch('/pedidos/:id/estado', (req, res) =>
    res.json(changeState.immediate(routeId(req), req.user, req.body, req.authorizeAdminPin)),
  )
}
