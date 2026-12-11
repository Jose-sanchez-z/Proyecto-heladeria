import {
  boolean,
  categories,
  check,
  choice,
  decimal,
  images,
  integer,
  list,
  localDay,
  money,
  now,
  optionalIsoDate,
  rounded,
  routeId,
  string,
  wasteCauses,
} from './validation.js'

const supplyTypes = ['PRODUCTO_CERRADO', 'MATERIA_PRIMA', 'SABOR_HELADO']
const units = ['UNIDAD', 'BOLAS', 'GRAMOS', 'PORCION']
const publicSupply = 'id,nombre,tipo,unidad_medida,stock_actual,stock_minimo,color_hex,activo'
const FORECAST_DAYS = 14

function forecastLevel(stock, minimum, days) {
  if (stock <= 0) return 'AGOTADO'
  if (stock <= minimum || (days !== null && days <= 2)) return 'CRITICO'
  if (days !== null && days <= 5) return 'PREVENTIVO'
  return 'OPTIMO'
}

export function enrichWithForecast(db, insumos) {
  if (!insumos.length) return []
  const sales = db
    .prepare(
      `SELECT insumo_id,SUM(cantidad) AS total,MIN(fecha_hora) AS primera
      FROM movimientos_inventario
      WHERE tipo='VENTA' AND fecha_hora >= datetime('now','-14 days')
      GROUP BY insumo_id`,
    )
    .all()
  const daily = new Map(
    sales.map((row) => {
      const first = Date.parse(row.primera)
      const elapsed = Number.isFinite(first)
        ? Math.max(0, Date.now() - first) / 86400000
        : 0
      const activeDays = Math.min(FORECAST_DAYS, Math.max(1, Math.ceil(elapsed)))
      return [row.insumo_id, Math.round((Math.abs(row.total) / activeDays) * 10) / 10]
    }),
  )
  const todayMs = Date.parse(localDay() + 'T00:00:00Z')
  return insumos.map((supply) => {
    const consumo = daily.get(supply.id) ?? 0
    const stock = Number(supply.stock_actual)
    const minimum = Number(supply.stock_minimo)
    const days = stock <= 0 ? 0 : consumo > 0 ? Math.floor(stock / consumo) : null
    let diasParaVencer = null
    let estadoVencimiento = null
    if (supply.fecha_vencimiento) {
      const expMs = Date.parse(supply.fecha_vencimiento + 'T00:00:00Z')
      if (Number.isFinite(expMs)) {
        diasParaVencer = Math.round((expMs - todayMs) / 86400000)
        estadoVencimiento =
          diasParaVencer < 0
            ? 'VENCIDO'
            : diasParaVencer <= 7
              ? 'PROXIMO_A_VENCER'
              : 'VIGENTE'
      }
    }
    return {
      ...supply,
      consumo_diario: consumo,
      dias_restantes: days,
      nivel_alerta: forecastLevel(stock, minimum, days),
      dias_para_vencer: diasParaVencer,
      estado_vencimiento: estadoVencimiento,
    }
  })
}

export function registerInventory(api, db, requireAdmin) {
  const supplyById = db.prepare('SELECT * FROM insumos WHERE id=?')
  const productById = db.prepare('SELECT * FROM productos WHERE id=?')
  const getRecipes = db.prepare(`SELECT r.insumo_id,r.cantidad_descuento,i.nombre,i.activo,i.stock_actual
    FROM producto_recetas r JOIN insumos i ON i.id=r.insumo_id WHERE r.producto_id=? ORDER BY r.id`)
  const inventoryChange = db.prepare(`INSERT INTO movimientos_inventario
    (insumo_id,usuario_id,venta_id,tipo,cantidad,motivo,fecha_hora,causa_merma,costo_total)
    VALUES (?,?,?,?,?,?,?,?,?)`)

  function moveStock({
    id,
    user,
    sale = null,
    type,
    amount,
    reason,
    cost,
    wasteCause = null,
    totalCost = 0,
    expiration,
  }) {
    const supply = supplyById.get(id)
    check(supply, 'Insumo no encontrado.', 404)
    const nextStock = rounded(supply.stock_actual + amount)
    check(nextStock >= 0, `Stock insuficiente para ${supply.nombre}.`, 409)
    if (expiration !== undefined) {
      db.prepare(
        'UPDATE insumos SET stock_actual=?,costo_unitario=COALESCE(?,costo_unitario),fecha_vencimiento=? WHERE id=?',
      ).run(nextStock, cost ?? null, expiration, id)
    } else {
      db.prepare(
        'UPDATE insumos SET stock_actual=?,costo_unitario=COALESCE(?,costo_unitario) WHERE id=?',
      ).run(nextStock, cost ?? null, id)
    }
    inventoryChange.run(id, user, sale, type, amount, reason, now(), wasteCause, totalCost)
  }

  function productList(includeInactive = false) {
    const flavors = db
      .prepare(`SELECT ${publicSupply} FROM insumos WHERE tipo='SABOR_HELADO' ORDER BY id`)
      .all()
    const products = db
      .prepare('SELECT * FROM productos WHERE activo=1 OR ? ORDER BY id')
      .all(Number(includeInactive))
    return products.map((product) => {
      const recipe = getRecipes.all(product.id)
      const baseAvailable = recipe.every(
        (item) => item.activo && item.stock_actual >= item.cantidad_descuento,
      )
      const scoops = flavors.reduce((sum, flavor) => {
        if (!flavor.activo) return sum
        const baseUsage = recipe.find((item) => item.insumo_id === flavor.id)?.cantidad_descuento ?? 0
        return sum + Math.max(0, Math.floor(rounded(flavor.stock_actual - baseUsage)))
      }, 0)
      return {
        ...product,
        disponible: Boolean(product.activo && baseAvailable && scoops >= product.requiere_sabores),
        receta: recipe,
      }
    })
  }

  api.get('/catalogo', (req, res) => {
    const sabores = enrichWithForecast(
      db,
      db
        .prepare(`SELECT ${publicSupply} FROM insumos WHERE tipo='SABOR_HELADO' ORDER BY id`)
        .all(),
    )
    res.json({ productos: productList(true), sabores })
  })
  api.patch('/sabores/:id', (req, res) => {
    const id = routeId(req)
    const active = boolean(req.body.activo, 'Estado')
    const result = db
      .prepare("UPDATE insumos SET activo=? WHERE id=? AND tipo='SABOR_HELADO'")
      .run(active, id)
    check(result.changes, 'Sabor no encontrado.', 404)
    res.json({ id, activo: active })
  })
  api.get('/inventario', requireAdmin, (req, res) =>
    res.json({
      insumos: enrichWithForecast(db, db.prepare('SELECT * FROM insumos ORDER BY id').all()),
      productos: productList(true),
    }),
  )

  const saveSupply = db.transaction((id, data) => {
    const name = string(data.nombre, 'Nombre', 90)
    const type = choice(data.tipo, supplyTypes, 'Tipo de insumo')
    const unit = choice(data.unidad_medida, units, 'Unidad de medida')
    const min = decimal(data.stock_minimo, 'Stock mínimo')
    const cost = decimal(data.costo_unitario, 'Costo por unidad')
    const active = boolean(data.activo, 'Estado')
    const expiration = optionalIsoDate(data.fecha_vencimiento, 'Fecha de vencimiento')
    const color = data.color_hex || '#F2DCA5'
    check(/^#[a-fA-F0-9]{6}$/.test(color), 'El color debe tener formato hexadecimal.')
    check(type !== 'SABOR_HELADO' || unit === 'BOLAS', 'El stock de sabores se registra en bolas.')
    if (!id) {
      id = db
        .prepare(
          `INSERT INTO insumos (nombre,tipo,unidad_medida,stock_minimo,costo_unitario,color_hex,activo,fecha_vencimiento)
        VALUES (?,?,?,?,?,?,?,?)`,
        )
        .run(name, type, unit, min, cost, color, active, expiration).lastInsertRowid
    } else {
      const previous = supplyById.get(id)
      check(previous, 'Insumo no encontrado.', 404)
      check(
        type === previous.tipo && unit === previous.unidad_medida,
        'El tipo y la unidad se fijan al crear el insumo para conservar su historial.',
      )
      db.prepare(
        `UPDATE insumos SET nombre=?,stock_minimo=?,costo_unitario=?,color_hex=?,activo=?,fecha_vencimiento=? WHERE id=?`,
      ).run(name, min, cost, color, active, expiration, id)
    }
    return supplyById.get(id)
  })

  api.post('/insumos', requireAdmin, (req, res) =>
    res.status(201).json(saveSupply.immediate(null, req.body)),
  )
  api.put('/insumos/:id', requireAdmin, (req, res) =>
    res.json(saveSupply.immediate(routeId(req), req.body)),
  )

  const adjust = db.transaction((id, user, data) => {
    const type = choice(
      data.tipo,
      ['COMPRA_PROVEEDOR', 'MERMA_DERRETIDO', 'AJUSTE_MANUAL'],
      'Tipo de movimiento',
    )
    const supply = supplyById.get(id)
    check(supply, 'Insumo no encontrado.', 404)
    let amount = decimal(data.cantidad, 'Cantidad', type === 'AJUSTE_MANUAL' ? -1000000000 : 0.001)
    if (data.cubetas === true) {
      check(
        type === 'COMPRA_PROVEEDOR' && supply.tipo === 'SABOR_HELADO',
        'Las cubetas se usan para surtir sabores.',
      )
      amount *= 45
    }
    if (type === 'MERMA_DERRETIDO') amount *= -1
    check(amount !== 0, 'La cantidad debe ser distinta de cero.')
    check(
      !['UNIDAD', 'BOLAS'].includes(supply.unidad_medida) || Number.isInteger(amount),
      'Ingresa unidades o bolas enteras.',
    )
    const cost =
      type === 'COMPRA_PROVEEDOR' && data.costo_unitario != null
        ? decimal(data.costo_unitario, 'Costo por unidad')
        : null
    const expiration =
      type === 'COMPRA_PROVEEDOR' && data.fecha_vencimiento !== undefined
        ? optionalIsoDate(data.fecha_vencimiento, 'Fecha de vencimiento')
        : undefined
    const wasteCause =
      type === 'MERMA_DERRETIDO'
        ? data.causa_merma === undefined || data.causa_merma === null || data.causa_merma === ''
          ? 'DERRETIDO'
          : choice(data.causa_merma, wasteCauses, 'Causa de merma')
        : null
    const totalCost =
      type === 'MERMA_DERRETIDO' ? rounded(Math.abs(amount) * supply.costo_unitario) : 0
    const reason = string(data.motivo, 'Motivo')
    moveStock({ id, user, type, amount, reason, cost, wasteCause, totalCost, expiration })
    return supplyById.get(id)
  })
  api.post('/insumos/:id/movimientos', requireAdmin, (req, res) =>
    res.json(adjust.immediate(routeId(req), req.user.id, req.body)),
  )

  const saveProduct = db.transaction((id, data) => {
    if (id) check(productById.get(id), 'Producto no encontrado.', 404)
    const name = string(data.nombre, 'Nombre', 90)
    const category = choice(data.categoria, categories, 'Categoría')
    const price = money(data.precio_venta, 'Precio de venta', 1)
    const scoops = integer(data.requiere_sabores, 'Número de bolas', 0, 12)
    const toppings = boolean(data.permite_toppings, 'Permitir adiciones')
    check(
      category !== 'ADICIONES' || (!scoops && !toppings),
      'Una adición debe ser un producto directo.',
    )
    const image = data.imagen_icono ? choice(data.imagen_icono, images, 'Imagen') : null
    const active = boolean(data.activo, 'Estado')
    const recipe = list(data.receta, 'Receta', scoops ? 0 : 1, 50).map((item) => {
      check(item && typeof item === 'object', 'Ingrediente no válido.')
      const supply = supplyById.get(integer(item.insumo_id, 'Insumo'))
      check(supply, 'Insumo no encontrado.')
      const qty = decimal(item.cantidad_descuento, 'Cantidad de receta', 0.001)
      check(
        !['UNIDAD', 'BOLAS'].includes(supply.unidad_medida) || Number.isInteger(qty),
        'La receta debe usar unidades o bolas enteras.',
      )
      return { id: supply.id, qty }
    })
    check(
      new Set(recipe.map((item) => item.id)).size === recipe.length,
      'Agrega cada insumo una sola vez.',
    )
    const fields = [
      name,
      category,
      price,
      scoops || toppings ? 'ARMADO' : 'DIRECTO',
      scoops,
      toppings,
      image,
      active,
    ]
    if (id) {
      db.prepare(
        `UPDATE productos SET nombre=?,categoria=?,precio_venta=?,tipo_venta=?,requiere_sabores=?,
        permite_toppings=?,imagen_icono=?,activo=? WHERE id=?`,
      ).run(...fields, id)
      db.prepare('DELETE FROM producto_recetas WHERE producto_id=?').run(id)
    } else {
      id = db
        .prepare(
          `INSERT INTO productos (nombre,categoria,precio_venta,tipo_venta,requiere_sabores,
        permite_toppings,imagen_icono,activo) VALUES (?,?,?,?,?,?,?,?)`,
        )
        .run(...fields).lastInsertRowid
    }
    const insert = db.prepare(
      'INSERT INTO producto_recetas (producto_id,insumo_id,cantidad_descuento) VALUES (?,?,?)',
    )
    for (const item of recipe) insert.run(id, item.id, item.qty)
    return productById.get(id)
  })

  api.post('/productos', requireAdmin, (req, res) =>
    res.status(201).json(saveProduct.immediate(null, req.body)),
  )
  api.put('/productos/:id', requireAdmin, (req, res) =>
    res.json(saveProduct.immediate(routeId(req), req.body)),
  )
  api.get('/kardex', requireAdmin, (req, res) => {
    const before = req.query.antes ? integer(Number(req.query.antes), 'Página') : 1000000000
    res.json(
      db
        .prepare(
          `SELECT m.*,i.nombre AS insumo,u.nombre AS usuario FROM movimientos_inventario m
      JOIN insumos i ON i.id=m.insumo_id JOIN usuarios u ON u.id=m.usuario_id
      WHERE m.id<? ORDER BY m.id DESC LIMIT 50`,
        )
        .all(before),
    )
  })
  return { moveStock, getRecipes, supplyById, productById }
}
