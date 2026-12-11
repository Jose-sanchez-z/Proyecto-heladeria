import {
  check,
  choice,
  integer,
  list,
  methods,
  money,
  now,
  optional,
  rounded,
  routeId,
  string,
} from './validation.js'
import { promotionSavings } from './promotions.js'

export function registerSales(api, db, inventory, cash, auth, promotions) {
  const { supplyById, productById, getRecipes, moveStock } = inventory
  const saleById = db.prepare(
    `SELECT v.*,u.nombre AS empleado FROM ventas v JOIN usuarios u ON u.id=v.usuario_id WHERE v.id=?`,
  )
  const details = db.prepare('SELECT * FROM venta_detalles WHERE venta_id=? ORDER BY id')
  const payments = db.prepare(
    'SELECT metodo,monto,referencia FROM venta_pagos WHERE venta_id=? ORDER BY id',
  )
  const consumption = db.prepare(
    "SELECT id,insumo_id,cantidad FROM movimientos_inventario WHERE venta_id=? AND tipo='VENTA'",
  )
  const lotWarnings = db.prepare(`SELECT insumo_id,faltante_en_lotes FROM movimientos_inventario
    WHERE venta_id=? AND tipo='VENTA' AND faltante_en_lotes IS NOT NULL`)
  const detail = ({ detalle_personalizacion, ...row }) => ({
    ...row,
    personalizacion: JSON.parse(detalle_personalizacion),
  })

  function receipt(id, role) {
    const sale = saleById.get(id)
    const { costo_insumos, solicitud_id, ...publicSale } = sale
    const warnings = lotWarnings.all(id)
    if (warnings.length) {
      publicSale.desajuste_lotes = true
      publicSale.faltante_en_lotes = rounded(warnings.reduce((sum, w) => sum + w.faltante_en_lotes, 0))
      publicSale.advertencias_lotes = warnings
    }
    return {
      ...publicSale,
      ...(role === 'ADMIN' ? { costo_insumos } : {}),
      items: details.all(id).map(detail),
      pagos: payments.all(id),
    }
  }

  const sell = db.transaction((user, data) => {
    const key = string(data.solicitud_id, 'Identificador de cobro', 100)
    const previous = db
      .prepare('SELECT id FROM ventas WHERE usuario_id=? AND solicitud_id=?')
      .get(user.id, key)
    if (previous) return receipt(previous.id, user.rol)
    const turn = cash.openTurn(user.id)
    const used = new Map()
    const add = (id, amount) => used.set(id, rounded((used.get(id) ?? 0) + amount))
    const addRecipe = (id, qty) => {
      for (const item of getRecipes.all(id)) add(item.insumo_id, item.cantidad_descuento * qty)
    }

    const lines = list(data.items, 'Productos del ticket', 1, 100).map((line) => {
      check(line && typeof line === 'object', 'Producto no válido.')
      const id = integer(line.producto_id, 'Producto')
      const product = productById.get(id)
      check(product?.activo, 'Producto inactivo o inexistente.', 409)
      const qty = integer(line.cantidad, 'Cantidad', 1, 99)
      const flavors = list(
        line.sabores ?? [],
        'Sabores',
        product.requiere_sabores,
        product.requiere_sabores,
      ).map((value) => {
        const flavor = supplyById.get(integer(value, 'Sabor'))
        check(flavor?.tipo === 'SABOR_HELADO', 'Sabor no válido.')
        add(flavor.id, qty)
        return { id: flavor.id, nombre: flavor.nombre }
      })
      const extraIds = list(line.toppings ?? [], 'Adiciones', 0, product.permite_toppings ? 30 : 0)
      check(new Set(extraIds).size === extraIds.length, 'Elige cada adición una sola vez.')
      const extras = extraIds.map((value) => {
        const topping = productById.get(integer(value, 'Adición'))
        check(topping?.activo && topping.categoria === 'ADICIONES', 'Adición no disponible.', 409)
        addRecipe(topping.id, qty)
        return { id: topping.id, nombre: topping.nombre, precio: topping.precio_venta }
      })
      addRecipe(id, qty)
      const price = product.precio_venta + extras.reduce((sum, item) => sum + item.precio, 0)
      return {
        product,
        qty,
        price,
        base: product.precio_venta,
        promotion: promotions.current(product.id),
        subtotal: price * qty,
        flavors,
        extras,
      }
    })
    const savings = promotionSavings(
      lines.map((line) => ({
        id: line.product.id,
        promotion: line.promotion,
        base: line.base,
        qty: line.qty,
      })),
    )
    lines.forEach((line, index) => {
      line.saving = savings[index]
    })
    let cost = 0
    for (const [id, amount] of used) {
      const supply = supplyById.get(id)
      check(
        supply.activo && supply.stock_actual >= amount,
        `Stock insuficiente para ${supply.nombre}.`,
        409,
      )
      cost += supply.costo_unitario * amount
    }

    const subtotal = lines.reduce((sum, line) => sum + line.subtotal, 0)
    const promotionDiscount = Math.min(
      lines.reduce((sum, line) => sum + line.saving, 0),
      Math.max(0, subtotal - 1),
    )
    const manualDiscount = integer(
      data.descuento ?? 0,
      'Descuento',
      0,
      Math.max(0, subtotal - 1 - promotionDiscount),
    )
    if (manualDiscount > 0 && user.rol !== 'ADMIN') auth.adminPin(data.pin_admin)
    const discount = promotionDiscount + manualDiscount
    const total = subtotal - discount
    const rows = list(data.pagos, 'Pagos', 1, 4).map((payment) => {
      check(payment && typeof payment === 'object', 'Pago no válido.')
      return {
        method: choice(payment.metodo, methods, 'Método de pago'),
        amount: money(payment.monto, 'Monto del pago', 1),
        reference: optional(payment.referencia, 'Referencia', 100),
      }
    })
    check(
      new Set(rows.map((row) => row.method)).size === rows.length,
      'Usa cada método de pago una sola vez.',
    )
    check(
      rows.reduce((sum, row) => sum + row.amount, 0) === total,
      'Los pagos no suman el total actual.',
    )
    const cashPaid = rows.find((row) => row.method === 'EFECTIVO')?.amount ?? 0
    const received = cashPaid
      ? money(data.efectivo_recibido ?? cashPaid, 'Efectivo recibido', cashPaid)
      : 0

    const { lastInsertRowid: id } = db
      .prepare(
        `INSERT INTO ventas
      (turno_id,usuario_id,fecha_hora,subtotal,descuento,total,estado,costo_insumos,solicitud_id,efectivo_recibido)
      VALUES (?,?,?,?,?,?,'COMPLETADA',?,?,?)`,
      )
      .run(turn.id, user.id, now(), subtotal, discount, total, rounded(cost), key, received)
    const insertLine = db.prepare(`INSERT INTO venta_detalles
      (venta_id,producto_id,nombre_producto,cantidad,precio_unitario,subtotal,detalle_personalizacion)
      VALUES (?,?,?,?,?,?,?)`)
    for (const line of lines)
      insertLine.run(
        id,
        line.product.id,
        line.product.nombre,
        line.qty,
        line.price,
        line.subtotal,
        JSON.stringify({
          sabores: line.flavors,
          toppings: line.extras,
          promocion: line.promotion
            ? {
                id: line.promotion.id,
                nombre: line.promotion.nombre,
                tipo: line.promotion.tipo,
                valor: line.promotion.valor,
              }
            : null,
          descuento_promocion: line.saving,
        }),
      )
    const insertPayment = db.prepare(
      'INSERT INTO venta_pagos (venta_id,metodo,monto,referencia) VALUES (?,?,?,?)',
    )
    for (const row of rows) insertPayment.run(id, row.method, row.amount, row.reference)
    for (const [supplyId, amount] of used)
      moveStock({
        id: supplyId,
        user: user.id,
        sale: id,
        type: 'VENTA',
        amount: -amount,
        reason: `Venta #${id}`,
      })
    cash.refreshTurn(turn.id)
    return receipt(id, user.rol)
  })
  api.post('/descuentos/validar', (req, res) => {
    auth.adminPin(req.body.pin_admin)
    res.json({ valido: true })
  })
  api.post('/ventas', (req, res) => res.status(201).json(sell.immediate(req.user, req.body)))
  api.get('/ventas/propias', (req, res) => {
    const rows = db
      .prepare(`SELECT id FROM ventas WHERE usuario_id=? ORDER BY id DESC LIMIT 50`)
      .all(req.user.id)
    res.json(rows.map((row) => receipt(row.id, req.user.rol)))
  })
  api.get('/ventas/:id', (req, res) => {
    const sale = saleById.get(routeId(req))
    check(
      sale && (sale.usuario_id === req.user.id || req.user.rol === 'ADMIN'),
      'Venta no encontrada.',
      404,
    )
    res.json(receipt(sale.id, req.user.rol))
  })

  const cancel = db.transaction((id, userId, authorizer, reason) => {
    const sale = saleById.get(id)
    check(sale?.estado === 'COMPLETADA', 'La venta ya fue anulada o no existe.', 409)
    db.prepare(
      `UPDATE ventas SET estado='ANULADA',motivo_anulacion=?,anulada_por=?,fecha_anulacion=? WHERE id=?`,
    ).run(reason, authorizer.id, now(), id)
    for (const row of consumption.all(id))
      moveStock({
        id: row.insumo_id,
        user: userId,
        sale: id,
        type: 'AJUSTE_MANUAL',
        amount: -row.cantidad,
        reversalOf: row.id,
        reason: `Anulación de venta #${id}: ${reason}`,
      })
    cash.refreshTurn(sale.turno_id)
  })
  api.post('/ventas/:id/anulacion', (req, res) => {
    const id = routeId(req)
    const sale = saleById.get(id)
    check(
      sale && (sale.usuario_id === req.user.id || req.user.rol === 'ADMIN'),
      'Venta no encontrada.',
      404,
    )
    const reason = string(req.body.motivo, 'Motivo', 300)
    const admin = auth.adminPin(req.body.pin)
    cancel.immediate(id, req.user.id, admin, reason)
    res.json(receipt(id, req.user.rol))
  })
  return { receipt, detail }
}
