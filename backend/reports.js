import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  check,
  choice,
  expenseCategories,
  expenseCategoryNames,
  integer,
  isoDate,
  localDay,
  methods,
  money,
  now,
  operatingPaymentMethods,
  rounded,
  routeId,
  string,
  wasteCauseNames,
} from './validation.js'

const isoToLocalDay = (iso) => new Date(Date.parse(iso) - 5 * 3600000).toISOString().slice(0, 10)
const dayRange = (range) => [isoToLocalDay(range[0]), isoToLocalDay(range[1])]

function dateBoundary(value, end = false) {
  isoDate(value, 'Fecha')
  const day = new Date(value + 'T05:00:00Z')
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

const formatCop = (value) =>
  (value < 0 ? '−$ ' : '$ ') + Math.round(Math.abs(value ?? 0)).toLocaleString('es-CO')

export function analyzeBehavior(db, from, to, employeeId = 0) {
  const emp = employeeId ? Number(employeeId) : 0
  const users = db
    .prepare('SELECT id,nombre,rol,activo FROM usuarios WHERE (?=0 AND activo=1) OR id=? ORDER BY id')
    .all(emp, emp)

  const salesByUser = new Map(
    db
      .prepare(
        `SELECT usuario_id,
          COUNT(*) AS total_ventas,
          SUM(CASE WHEN estado='COMPLETADA' THEN 1 ELSE 0 END) AS completadas,
          COALESCE(SUM(CASE WHEN estado='COMPLETADA' THEN total ELSE 0 END),0) AS monto_vendido,
          SUM(CASE WHEN estado='ANULADA' THEN 1 ELSE 0 END) AS anuladas,
          COALESCE(SUM(CASE WHEN estado='ANULADA' THEN total ELSE 0 END),0) AS monto_anulado,
          SUM(CASE WHEN estado='COMPLETADA' AND descuento>0 THEN 1 ELSE 0 END) AS descuentos_cant,
          COALESCE(SUM(CASE WHEN estado='COMPLETADA' AND descuento>0 THEN descuento ELSE 0 END),0) AS descuentos_monto
        FROM ventas
        WHERE fecha_hora>=? AND fecha_hora<? AND usuario_id=COALESCE(NULLIF(?,0),usuario_id)
        GROUP BY usuario_id`,
      )
      .all(from, to, emp)
      .map((row) => [row.usuario_id, row]),
  )

  const cashByUser = new Map(
    db
      .prepare(
        `SELECT usuario_id,
          COUNT(*) AS cerrados,
          SUM(CASE WHEN diferencia!=0 THEN 1 ELSE 0 END) AS con_diferencia,
          SUM(CASE WHEN diferencia<0 THEN 1 ELSE 0 END) AS con_faltante,
          COALESCE(MIN(CASE WHEN diferencia<0 THEN diferencia ELSE NULL END),0) AS peor_faltante,
          COALESCE(SUM(CASE WHEN diferencia<0 THEN -diferencia ELSE 0 END),0) AS faltante_acumulado,
          COALESCE(SUM(diferencia),0) AS diferencia_acumulada
        FROM turnos_caja
        WHERE estado='CERRADO' AND fecha_cierre>=? AND fecha_cierre<?
          AND usuario_id=COALESCE(NULLIF(?,0),usuario_id)
        GROUP BY usuario_id`,
      )
      .all(from, to, emp)
      .map((row) => [row.usuario_id, row]),
  )

  const wasteByUser = new Map(
    db
      .prepare(
        `SELECT usuario_id,
          COUNT(*) AS eventos,
          COALESCE(SUM(costo_total),0) AS costo
        FROM movimientos_inventario
        WHERE tipo='MERMA_DERRETIDO' AND fecha_hora>=? AND fecha_hora<?
          AND usuario_id=COALESCE(NULLIF(?,0),usuario_id)
        GROUP BY usuario_id`,
      )
      .all(from, to, emp)
      .map((row) => [row.usuario_id, row]),
  )

  const alertas_comportamiento = []
  const resumen_empleados = users.map((user) => {
    const s = salesByUser.get(user.id)
    const c = cashByUser.get(user.id)
    const w = wasteByUser.get(user.id)

    const ventasTotales = s?.total_ventas ?? 0
    const ventasCompletadas = s?.completadas ?? 0
    const montoVendido = rounded(s?.monto_vendido ?? 0)
    const anulacionesCantidad = s?.anuladas ?? 0
    const anulacionesMonto = rounded(s?.monto_anulado ?? 0)
    const tasaAnulacionPct =
      ventasTotales > 0 ? Math.round((anulacionesCantidad / ventasTotales) * 1000) / 10 : 0
    const descuentosCantidad = s?.descuentos_cant ?? 0
    const descuentosMonto = rounded(s?.descuentos_monto ?? 0)

    const turnosCerrados = c?.cerrados ?? 0
    const cierresConDiferencia = c?.con_diferencia ?? 0
    const cierresConFaltante = c?.con_faltante ?? 0
    const peorFaltante = rounded(c?.peor_faltante ?? 0)
    const faltanteAcumulado = rounded(c?.faltante_acumulado ?? 0)
    const diferenciaAcumulada = rounded(c?.diferencia_acumulada ?? 0)

    const mermasCantidad = w?.eventos ?? 0
    const mermasCosto = rounded(w?.costo ?? 0)

    const userAlerts = []
    if (cierresConFaltante >= 2) {
      const severidad = faltanteAcumulado > 10000 || cierresConFaltante >= 3 ? 'ALTA' : 'MEDIA'
      userAlerts.push({
        usuario_id: user.id,
        empleado: user.nombre,
        tipo: 'FALTANTES_CAJA',
        severidad,
        titulo: 'Faltantes repetidos en caja',
        detalle: `${user.nombre} registra ${cierresConFaltante} cierres con faltante acumulado de ${formatCop(-faltanteAcumulado)} (peor cierre: ${formatCop(peorFaltante)}).`,
        valor_impacto: faltanteAcumulado,
      })
    }
    if (anulacionesCantidad >= 3 || (tasaAnulacionPct >= 10 && anulacionesCantidad >= 2)) {
      const severidad = anulacionesCantidad >= 5 || tasaAnulacionPct >= 20 ? 'ALTA' : 'MEDIA'
      userAlerts.push({
        usuario_id: user.id,
        empleado: user.nombre,
        tipo: 'ANULACIONES_RECURRENTES',
        severidad,
        titulo: 'Anulaciones recurrentes',
        detalle: `${user.nombre} registra ${anulacionesCantidad} ventas anuladas (${tasaAnulacionPct}% de sus ventas) por ${formatCop(anulacionesMonto)}.`,
        valor_impacto: anulacionesMonto,
      })
    }
    if (descuentosCantidad >= 4) {
      userAlerts.push({
        usuario_id: user.id,
        empleado: user.nombre,
        tipo: 'DESCUENTOS_FRECUENTES',
        severidad: 'MEDIA',
        titulo: 'Descuentos frecuentes',
        detalle: `${user.nombre} aplicó descuentos en ${descuentosCantidad} ventas por ${formatCop(descuentosMonto)}.`,
        valor_impacto: descuentosMonto,
      })
    }

    alertas_comportamiento.push(...userAlerts)
    const hasHigh = userAlerts.some((a) => a.severidad === 'ALTA')
    const estado = hasHigh ? 'Alerta' : userAlerts.length > 0 ? 'Observación' : 'Normal'

    return {
      usuario_id: user.id,
      nombre: user.nombre,
      rol: user.rol,
      ventas_totales: ventasTotales,
      ventas_completadas: ventasCompletadas,
      monto_vendido: montoVendido,
      anulaciones_cantidad: anulacionesCantidad,
      anulaciones_monto: anulacionesMonto,
      tasa_anulacion_pct: tasaAnulacionPct,
      descuentos_cantidad: descuentosCantidad,
      descuentos_monto: descuentosMonto,
      turnos_cerrados: turnosCerrados,
      cierres_con_diferencia: cierresConDiferencia,
      cierres_con_faltante: cierresConFaltante,
      peor_faltante: peorFaltante,
      diferencia_acumulada: diferenciaAcumulada,
      mermas_cantidad: mermasCantidad,
      mermas_costo: mermasCosto,
      alertas_count: userAlerts.length,
      estado,
    }
  })

  alertas_comportamiento.sort((a, b) => {
    if (a.severidad !== b.severidad) return a.severidad === 'ALTA' ? -1 : 1
    return b.valor_impacto - a.valor_impacto
  })

  return { alertas_comportamiento, resumen_empleados }
}

export function registerReports(api, db, requireAdmin) {
  const doc = 'v.fecha_hora>=? AND v.fecha_hora<? AND v.usuario_id=COALESCE(NULLIF(?,0),v.usuario_id)'
  const selected = db.prepare(`SELECT v.id,v.fecha_hora,v.total,v.estado,v.costo_insumos,
    u.nombre AS empleado FROM ventas v JOIN usuarios u ON u.id=v.usuario_id WHERE ${doc} ORDER BY v.id DESC`)
  const paid = db.prepare(`SELECT p.metodo,SUM(p.monto) AS monto FROM venta_pagos p
    JOIN ventas v ON v.id=p.venta_id WHERE ${doc} AND v.estado='COMPLETADA' GROUP BY p.metodo`)
  const orderAbonosSum = db.prepare(
    `SELECT COALESCE(SUM(v.monto),0) AS total,
       COALESCE(SUM(v.monto * p.costo_estimado / p.total_pedido),0) AS costo,
       COALESCE(SUM(CASE WHEN p.resolucion_cancelacion='RETENIDO' THEN v.monto ELSE 0 END),0) AS retenido,
       COALESCE(SUM(CASE WHEN v.tipo_pago='DEVOLUCION_CANCELACION' THEN -v.monto ELSE 0 END),0) AS devuelto
     FROM pedido_abonos v JOIN pedidos_encargos p ON p.id=v.pedido_id WHERE ${doc}`,
  )
  const orderAbonosByMethod = db.prepare(
    `SELECT v.metodo_pago AS metodo,SUM(v.monto) AS monto FROM pedido_abonos v WHERE ${doc} GROUP BY v.metodo_pago`,
  )
  const items =
    db.prepare(`SELECT d.venta_id,d.producto_id,d.nombre_producto,d.cantidad,d.subtotal,
    d.detalle_personalizacion,v.total AS venta_total,v.costo_insumos AS venta_costo
    FROM venta_detalles d
    JOIN ventas v ON v.id=d.venta_id WHERE ${doc} AND v.estado='COMPLETADA' ORDER BY v.id DESC`)
  const hourly = db.prepare(`SELECT CAST(strftime('%H',v.fecha_hora,'-5 hours') AS INTEGER) AS hora,
    COUNT(*) AS cantidad,SUM(v.total) AS total FROM ventas v
    WHERE ${doc} AND v.estado='COMPLETADA' GROUP BY hora ORDER BY hora`)
  const supplyCosts = db.prepare('SELECT id,costo_unitario FROM insumos')
  const recipeRows = db.prepare(
    'SELECT insumo_id,cantidad_descuento FROM producto_recetas WHERE producto_id=?',
  )
  const costs =
    db.prepare(`SELECT COALESCE(SUM(CASE WHEN v.tipo='GASTO' THEN v.monto ELSE 0 END),0) AS gastos
    FROM movimientos_caja v WHERE ${doc}`)
  const cashExpensesByCat = db.prepare(`SELECT v.categoria,COALESCE(SUM(v.monto),0) AS total
    FROM movimientos_caja v WHERE ${doc} AND v.tipo='GASTO' GROUP BY v.categoria`)
  const opExpensesSum = db.prepare(
    "SELECT COALESCE(SUM(monto),0) AS total FROM gastos_operativos WHERE estado='ACTIVO' AND fecha_gasto>=? AND fecha_gasto<?",
  )
  const opExpensesByCat = db.prepare(
    "SELECT categoria,COALESCE(SUM(monto),0) AS total FROM gastos_operativos WHERE estado='ACTIVO' AND fecha_gasto>=? AND fecha_gasto<? GROUP BY categoria",
  )
  const opExpensesList = db.prepare(`SELECT g.*,u.nombre AS usuario FROM gastos_operativos g
    JOIN usuarios u ON u.id=g.usuario_id WHERE g.fecha_gasto>=? AND g.fecha_gasto<?
    ORDER BY g.fecha_gasto DESC,g.id DESC`)
  const insertOpExpense = db.prepare(`INSERT INTO gastos_operativos
    (usuario_id,categoria,concepto,monto,metodo_pago,fecha_gasto,fecha_registro) VALUES (?,?,?,?,?,?,?)`)
  const getOpExpense = db.prepare(`SELECT g.*,u.nombre AS usuario FROM gastos_operativos g
    JOIN usuarios u ON u.id=g.usuario_id WHERE g.id=?`)
  const voidOpExpense = db.prepare(`UPDATE gastos_operativos SET estado='ANULADO',
    motivo_anulacion=?,anulado_por_id=?,fecha_anulacion=? WHERE id=? AND estado='ACTIVO'`)
  const wasteRows = db.prepare(`SELECT v.id,v.insumo_id,i.nombre AS insumo,i.unidad_medida,
    v.cantidad,v.motivo,v.fecha_hora,COALESCE(v.causa_merma,'DERRETIDO') AS causa_merma,
    v.costo_total,u.nombre AS empleado
    FROM movimientos_inventario v
    JOIN insumos i ON i.id=v.insumo_id
    JOIN usuarios u ON u.id=v.usuario_id
    WHERE ${doc} AND v.tipo='MERMA_DERRETIDO'
    ORDER BY v.id DESC`)
  const cashOnHand = db.prepare(`SELECT COALESCE(SUM(total_efectivo_esperado),0) AS efectivo
    FROM turnos_caja WHERE estado='ABIERTO' AND usuario_id=COALESCE(NULLIF(?,0),usuario_id)`)

  function hourLabel(hour) {
    if (hour === 0) return '12:00 a. m.'
    if (hour < 12) return `${hour}:00 a. m.`
    if (hour === 12) return '12:00 p. m.'
    return `${hour - 12}:00 p. m.`
  }

  function incomeStatement(range) {
    const history = selected.all(...range)
    const completed = history.filter((row) => row.estado === 'COMPLETADA')
    const ventasProductos = completed.reduce((sum, row) => sum + row.total, 0)
    // El ajuste negativo revierte el ingreso y su costo proporcional en la fecha de devolución.
    const abonos = orderAbonosSum.get(...range)
    const ventas = rounded(ventasProductos + abonos.total)
    const cogs = rounded(completed.reduce((sum, row) => sum + row.costo_insumos, abonos.costo))
    const waste = buildWasteReport(range)
    const utilidadBruta = rounded(ventas - cogs)
    const { gastos: gastosCaja } = costs.get(...range)
    const { total: gastosOperativos } = opExpensesSum.get(...dayRange(range))
    const totalGastos = rounded(gastosCaja + gastosOperativos)
    return {
      history,
      ventas,
      abonos_pedidos: rounded(abonos.total),
      anticipos_retenidos: abonos.retenido,
      devoluciones_pedidos: abonos.devuelto,
      costo_insumos: cogs,
      reporte_mermas: waste,
      costo_mermas: waste.total_costo,
      utilidad_bruta: utilidadBruta,
      gastos_caja: rounded(gastosCaja),
      gastos_operativos: rounded(gastosOperativos),
      gastos: totalGastos,
      ganancia_neta: rounded(utilidadBruta - totalGastos - waste.total_costo),
    }
  }

  function expensesByCategory(range) {
    const totals = new Map()
    for (const row of cashExpensesByCat.all(...range))
      totals.set(row.categoria, (totals.get(row.categoria) ?? 0) + row.total)
    for (const row of opExpensesByCat.all(...dayRange(range)))
      totals.set(row.categoria, (totals.get(row.categoria) ?? 0) + row.total)
    return [...totals.entries()]
      .filter(([, total]) => total > 0)
      .map(([categoria, total]) => ({
        categoria,
        nombre: expenseCategoryNames[categoria] ?? categoria,
        total: rounded(total),
      }))
      .sort((a, b) => b.total - a.total)
  }

  function buildWasteReport(range) {
    const rows = wasteRows.all(...range)
    const byCause = new Map()
    const bySupply = new Map()
    let totalCost = 0
    for (const row of rows) {
      totalCost += row.costo_total
      const cause = byCause.get(row.causa_merma) ?? {
        causa: row.causa_merma,
        nombre: wasteCauseNames[row.causa_merma] ?? row.causa_merma,
        cantidad_eventos: 0,
        costo_total: 0,
      }
      cause.cantidad_eventos += 1
      cause.costo_total = rounded(cause.costo_total + row.costo_total)
      byCause.set(row.causa_merma, cause)

      const qty = Math.abs(row.cantidad)
      const supply = bySupply.get(row.insumo_id) ?? {
        insumo_id: row.insumo_id,
        nombre: row.insumo,
        unidad_medida: row.unidad_medida,
        cantidad_perdida: 0,
        costo_total: 0,
      }
      supply.cantidad_perdida = rounded(supply.cantidad_perdida + qty)
      supply.costo_total = rounded(supply.costo_total + row.costo_total)
      bySupply.set(row.insumo_id, supply)
    }
    return {
      total_costo: rounded(totalCost),
      total_eventos: rows.length,
      por_causa: [...byCause.values()].sort(
        (a, b) => b.costo_total - a.costo_total || b.cantidad_eventos - a.cantidad_eventos,
      ),
      top_insumos: [...bySupply.values()]
        .sort((a, b) => b.costo_total - a.costo_total || b.cantidad_perdida - a.cantidad_perdida)
        .slice(0, 5),
      detalle: rows.slice(0, 30).map((row) => ({
        id: row.id,
        fecha_hora: row.fecha_hora,
        insumo_id: row.insumo_id,
        insumo: row.insumo,
        unidad_medida: row.unidad_medida,
        causa: row.causa_merma,
        causa_nombre: wasteCauseNames[row.causa_merma] ?? row.causa_merma,
        cantidad: rounded(Math.abs(row.cantidad)),
        costo_total: rounded(row.costo_total),
        motivo: row.motivo,
        empleado: row.empleado,
      })),
    }
  }

  function percentage(current, previous) {
    if (previous === 0) return null
    return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10
  }

  function hourlySales(range) {
    const rows = hourly.all(...range)
    const byHour = new Map(rows.map((row) => [Number(row.hora), row]))
    const active = [...byHour.keys()]
    const start = active.length ? Math.min(8, ...active) : 8
    const end = active.length ? Math.max(21, ...active) : 21
    const result = []
    for (let hour = start; hour <= end; hour++) {
      const row = byHour.get(hour)
      result.push({
        hora: hour,
        etiqueta: hourLabel(hour),
        cantidad: row?.cantidad ?? 0,
        total: row?.total ?? 0,
      })
    }
    return result
  }

  function buildProfitability(rows) {
    const costsById = new Map(supplyCosts.all().map((row) => [row.id, row.costo_unitario]))
    const recipeCost = new Map()
    const productCost = (id) => {
      if (!recipeCost.has(id)) {
        recipeCost.set(
          id,
          recipeRows
            .all(id)
            .reduce(
              (sum, row) => sum + (costsById.get(row.insumo_id) ?? 0) * row.cantidad_descuento,
              0,
            ),
        )
      }
      return recipeCost.get(id)
    }
    const bySale = new Map()
    for (const row of rows) {
      if (!bySale.has(row.venta_id))
        bySale.set(row.venta_id, {
          total: row.venta_total,
          costo: row.venta_costo,
          subtotal: 0,
          lines: [],
        })
      const sale = bySale.get(row.venta_id)
      sale.subtotal += row.subtotal
      sale.lines.push(row)
    }
    const products = new Map()
    for (const sale of bySale.values()) {
      const weights = sale.lines.map((row) => {
        const custom = JSON.parse(row.detalle_personalizacion)
        let unitCost = productCost(row.producto_id)
        for (const flavor of custom.sabores ?? []) unitCost += costsById.get(flavor.id) ?? 0
        for (const topping of custom.toppings ?? []) unitCost += productCost(topping.id)
        return unitCost * row.cantidad
      })
      const weightTotal = weights.reduce((sum, value) => sum + value, 0)
      sale.lines.forEach((row, index) => {
        const revenueShare = sale.subtotal > 0 ? row.subtotal / sale.subtotal : 0
        const costShare = weightTotal > 0 ? weights[index] / weightTotal : revenueShare
        const entry = products.get(row.producto_id) ?? {
          producto_id: row.producto_id,
          nombre: row.nombre_producto,
          unidades_vendidas: 0,
          ingresos: 0,
          costo_insumos: 0,
        }
        entry.unidades_vendidas += row.cantidad
        entry.ingresos += sale.total * revenueShare
        entry.costo_insumos += sale.costo * costShare
        products.set(row.producto_id, entry)
      })
    }
    return [...products.values()]
      .map((row) => {
        const ingresos = Math.round(row.ingresos)
        const costo = Math.round(row.costo_insumos)
        const ganancia = ingresos - costo
        return {
          producto_id: row.producto_id,
          nombre: row.nombre,
          unidades_vendidas: row.unidades_vendidas,
          ingresos,
          costo_insumos: costo,
          ganancia,
          margen_pct: ingresos > 0 ? Math.round((ganancia / ingresos) * 1000) / 10 : 0,
        }
      })
      .sort((a, b) => b.ganancia - a.ganancia)
  }

  api.get('/reportes', requireAdmin, (req, res) => {
    const range = filters(req.query)
    const statement = incomeStatement(range)
    const { efectivo } = cashOnHand.get(range[2])
    const payments = Object.fromEntries(methods.map((method) => [method, 0]))
    for (const row of paid.all(...range)) payments[row.metodo] += row.monto
    for (const row of orderAbonosByMethod.all(...range)) payments[row.metodo] += row.monto
    const duration = Date.parse(range[1]) - Date.parse(range[0])
    const previous = incomeStatement([
      new Date(Date.parse(range[0]) - duration).toISOString(),
      new Date(Date.parse(range[0])).toISOString(),
      range[2],
    ])

    const itemRows = [...items.iterate(...range)]
    const products = new Map()
    const flavors = new Map()
    const accumulate = (map, id, nombre, amount) => {
      const row = map.get(id) || { nombre, cantidad: 0 }
      row.cantidad += amount
      map.set(id, row)
    }
    for (const row of itemRows) {
      accumulate(products, row.producto_id, row.nombre_producto, row.cantidad)
      const custom = JSON.parse(row.detalle_personalizacion)
      for (const flavor of custom.sabores ?? [])
        accumulate(flavors, flavor.id, flavor.nombre, row.cantidad)
      for (const topping of custom.toppings ?? [])
        accumulate(products, topping.id, topping.nombre, row.cantidad)
    }
    const top = (map) => [...map.values()].sort((a, b) => b.cantidad - a.cantidad).slice(0, 5)
    const behavior = analyzeBehavior(db, range[0], range[1], range[2])
    res.json({
      resumen: {
        ventas: statement.ventas,
        abonos_pedidos: statement.abonos_pedidos,
        anticipos_retenidos: statement.anticipos_retenidos,
        devoluciones_pedidos: statement.devoluciones_pedidos,
        costo_mermas: statement.costo_mermas,
        efectivo,
        digital: statement.ventas - payments.EFECTIVO,
        costo_insumos: statement.costo_insumos,
        utilidad_bruta: statement.utilidad_bruta,
        gastos_caja: statement.gastos_caja,
        gastos_operativos: statement.gastos_operativos,
        gastos: statement.gastos,
        ganancia_neta: statement.ganancia_neta,
        comparacion: {
          ventas_anterior: previous.ventas,
          gastos_anterior: previous.gastos,
          ganancia_neta_anterior: previous.ganancia_neta,
          ventas_pct: percentage(statement.ventas, previous.ventas),
          gastos_pct: percentage(statement.gastos, previous.gastos),
          ganancia_pct: percentage(statement.ganancia_neta, previous.ganancia_neta),
        },
      },
      gastos_por_categoria: expensesByCategory(range),
      reporte_mermas: statement.reporte_mermas,
      ...behavior,
      pagos: payments,
      productos: top(products),
      sabores: top(flavors),
      ventas_por_hora: hourlySales(range),
      rentabilidad_productos: buildProfitability(itemRows),
      ventas: statement.history,
    })
  })

  api.get('/auditoria-empleados', requireAdmin, (req, res) => {
    const range = filters(req.query)
    res.json(analyzeBehavior(db, range[0], range[1], range[2]))
  })

  api.get('/gastos-operativos', requireAdmin, (req, res) => {
    const range = filters(req.query)
    res.json(opExpensesList.all(...dayRange(range)))
  })

  api.post('/gastos-operativos', requireAdmin, (req, res) => {
    const categoria = choice(req.body.categoria, expenseCategories, 'Categoría')
    const concepto = string(req.body.concepto, 'Concepto')
    const monto = money(req.body.monto, 'Monto', 1)
    const metodoPago =
      req.body.metodo_pago === undefined
        ? 'TRANSFERENCIA'
        : choice(req.body.metodo_pago, operatingPaymentMethods, 'Método de pago')
    const fechaGasto = isoDate(req.body.fecha_gasto, 'Fecha del gasto')
    const { lastInsertRowid } = insertOpExpense.run(
      req.user.id,
      categoria,
      concepto,
      monto,
      metodoPago,
      fechaGasto,
      now(),
    )
    res.status(201).json(getOpExpense.get(lastInsertRowid))
  })

  api.delete('/gastos-operativos/:id', requireAdmin, (req, res) => {
    const id = routeId(req)
    const reason = string(req.body?.motivo, 'Motivo', 300)
    check(reason.length >= 4, 'El motivo debe tener al menos 4 caracteres.')
    check(getOpExpense.get(id), 'Gasto operativo no encontrado.', 404)
    const result = voidOpExpense.run(reason, req.user.id, now(), id)
    check(result.changes, 'El gasto ya está anulado.', 409)
    res.json({ ok: true, id })
  })

  api.get('/reportes/csv', requireAdmin, (req, res) => {
    const range = filters(req.query)
    const statement = incomeStatement(range)
    const paymentMap = new Map()
    for (const row of paid.all(...range))
      paymentMap.set(row.metodo, (paymentMap.get(row.metodo) ?? 0) + row.monto)
    for (const row of orderAbonosByMethod.all(...range))
      paymentMap.set(row.metodo, (paymentMap.get(row.metodo) ?? 0) + row.monto)
    const totals = [...paymentMap.entries()].map(([metodo, monto]) => ({ metodo, monto }))
    const categories = expensesByCategory(range)
    const waste = statement.reporte_mermas
    const profitability = buildProfitability(items.all(...range))
    const table = [
      ['Venta', 'Fecha (Colombia)', 'Empleado', 'Estado', 'Total COP', 'Costo insumos COP'],
      ...statement.history.map((row) => [
        row.id,
        new Date(row.fecha_hora).toLocaleString('sv-SE', { timeZone: 'America/Bogota' }),
        row.empleado,
        row.estado,
        row.total,
        row.costo_insumos,
      ]),
      [],
      ['Estado de resultados', 'Monto COP'],
      ['Ventas completadas', statement.ventas],
      ['Anticipos retenidos incluidos en ventas', statement.anticipos_retenidos],
      ['Devoluciones de pedidos descontadas de ventas', statement.devoluciones_pedidos],
      ...totals.map((row) => [row.metodo, row.monto]),
      ['Costo de insumos vendidos', statement.costo_insumos],
      ['Utilidad bruta', statement.utilidad_bruta],
      ['Gastos de caja', statement.gastos_caja],
      ['Gastos operativos', statement.gastos_operativos],
      ['Total gastos', statement.gastos],
      ['− Costo de mermas (derretido/vencido)', statement.costo_mermas],
      ['= Ganancia neta real', statement.ganancia_neta],
      [],
      ['Gastos por categoría'],
      ['Categoría', 'Monto COP'],
      ...categories.map((row) => [row.nombre, row.total]),
      [],
      ['Control de mermas', 'Eventos', 'Costo perdido COP'],
      ['Total mermas', waste.total_eventos, waste.total_costo],
      ...waste.por_causa.map((row) => [row.nombre, row.cantidad_eventos, row.costo_total]),
      [],
      ['Rentabilidad por producto'],
      [
        'Producto',
        'Vendidos',
        'Ingresos COP',
        'Costo insumos COP',
        'Ganancia neta COP',
        'Margen %',
      ],
      ...profitability.map((row) => [
        row.nombre,
        row.unidades_vendidas,
        row.ingresos,
        row.costo_insumos,
        row.ganancia,
        row.margen_pct,
      ]),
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
