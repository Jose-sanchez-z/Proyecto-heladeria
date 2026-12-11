import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createApp } from '../backend/app.js'
import { openDatabase } from '../backend/database/init.js'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'gelato-prueba-'))
  const filename = join(dir, 'heladeria.db')
  const db = openDatabase(filename)
  const server = createApp(db).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    db.close()
    await rm(dir, { recursive: true, force: true })
  })

  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  function client() {
    let cookie = ''
    return async (path, method = 'GET', body, expected = 200) => {
      const res = await fetch(base + path, {
        method,
        headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      const setCookie = res.headers.get('set-cookie')
      if (setCookie) cookie = setCookie.split(';')[0]
      const data = res.headers.get('Content-Type')?.includes('application/json')
        ? await res.json()
        : Buffer.from(await res.arrayBuffer())
      assert.equal(res.status, expected, JSON.stringify(data?.error || path))
      return data
    }
  }
  const admin = client()
  const cashier = client()
  await admin('/sesion', 'POST', { usuario_id: 1, pin: '1234' })
  await cashier('/sesion', 'POST', { usuario_id: 2, pin: '1111' })
  return { admin, cashier, dir, db, filename, client }
}

const mixedSale = () => ({
  solicitud_id: 'cobro-prueba',
  items: [{ producto_id: 2, cantidad: 1, sabores: [11, 12], toppings: [8] }],
  pagos: [
    { metodo: 'EFECTIVO', monto: 4000 },
    { metodo: 'NEQUI', monto: 6000 },
  ],
  efectivo_recibido: 5000,
})

test('Turno, pago mixto, costo histórico, anulación autorizada y cierre', async (t) => {
  const { admin, cashier, db } = await setup(t)
  await cashier('/ventas', 'POST', mixedSale(), 409)
  await cashier('/turno', 'POST', { base_inicial: 30000 }, 201)
  await cashier('/turno', 'POST', { base_inicial: 9999 }, 409)
  const sale = await cashier('/ventas', 'POST', mixedSale(), 201)
  assert.equal(sale.total, 10000)
  assert.equal(sale.efectivo_recibido, 5000)
  assert.equal(sale.costo_insumos, undefined)
  const duplicate = await cashier('/ventas', 'POST', mixedSale(), 201)
  assert.equal(duplicate.id, sale.id)
  let turn = await cashier('/turno')
  assert.equal(turn.total_efectivo_esperado, 34000)
  assert.equal(turn.total_nequi_esperado, 6000)
  const stock = (id) => db.prepare('SELECT stock_actual FROM insumos WHERE id=?').get(id).stock_actual
  assert.deepEqual([1, 2, 9, 11, 12].map(stock), [119, 199, 34, 89, 71])
  await cashier('/turno/movimientos', 'POST', { tipo: 'GASTO', monto: 500, concepto: 'Hielo' }, 201)
  await admin('/insumos/11/movimientos', 'POST', {
    tipo: 'COMPRA_PROVEEDOR',
    cantidad: 1,
    cubetas: true,
    costo_unitario: 1500,
    motivo: 'Cubeta nueva',
  })
  const report = await admin('/reportes')
  assert.equal(report.resumen.ganancia_neta, 10000 - 390 - 40 - 280 - 950 - 1100 - 500)
  assert.equal(report.sabores.length, 2)
  assert.equal(report.productos.length, 2)
  assert.equal(report.resumen.efectivo, 33500)
  await cashier('/ventas/' + sale.id + '/anulacion', 'POST', { pin: '0000', motivo: 'Error' }, 401)
  await cashier('/ventas/' + sale.id + '/anulacion', 'POST', {
    pin: '1234',
    motivo: 'Producto equivocado',
  })
  await cashier('/ventas/' + sale.id + '/anulacion', 'POST', { pin: '1234', motivo: 'Reintento' }, 409)
  assert.deepEqual([1, 2, 9, 11, 12].map(stock), [120, 200, 35, 135, 72])
  turn = await cashier('/turno')
  assert.equal(turn.total_efectivo_esperado, 29500)
  assert.equal(turn.total_nequi_esperado, 0)
  assert.equal((await admin('/reportes')).resumen.ventas, 0)
  const close = await cashier('/turno/cierre', 'POST', { efectivo_real_contado: 29400 })
  assert.equal(close.diferencia, -100)
  assert.equal(await cashier('/turno'), null)
  assert.equal((await cashier('/turnos'))[0].estado, 'CERRADO')
})

test('Permisos, surtido, merma, receta y reversión exacta después de editarla', async (t) => {
  const { admin, cashier, client, db } = await setup(t)
  for (const route of ['/inventario', '/reportes', '/usuarios', '/respaldo', '/kardex']) {
    await cashier(route, 'GET', undefined, 403)
  }
  await client()('/catalogo', 'GET', undefined, 401)
  const user = await admin(
    '/usuarios',
    'POST',
    { nombre: 'María', rol: 'CAJERO', activo: true, pin: '4321' },
    201,
  )
  const other = client()
  await other('/sesion', 'POST', { usuario_id: user.id, pin: '4321' })
  await other('/turno', 'POST', { base_inicial: 0 }, 201)
  assert.equal(await cashier('/turno'), null)
  const supply = await admin(
    '/insumos',
    'POST',
    {
      nombre: 'Galleta',
      tipo: 'PRODUCTO_CERRADO',
      unidad_medida: 'UNIDAD',
      stock_minimo: 1,
      costo_unitario: 400,
      activo: true,
    },
    201,
  )
  await admin('/insumos/' + supply.id + '/movimientos', 'POST', {
    tipo: 'COMPRA_PROVEEDOR',
    cantidad: 4,
    motivo: 'Factura 1',
    costo_unitario: 500,
  })
  await admin('/insumos/' + supply.id + '/movimientos', 'POST', {
    tipo: 'MERMA_DERRETIDO',
    cantidad: 1,
    motivo: 'Galleta rota',
  })
  const product = {
    nombre: 'Galleta individual',
    categoria: 'ADICIONES',
    precio_venta: 1500,
    requiere_sabores: 0,
    permite_toppings: false,
    activo: true,
    receta: [{ insumo_id: supply.id, cantidad_descuento: 1 }],
  }
  const p = await admin('/productos', 'POST', product, 201)
  const order = {
    solicitud_id: 'directa',
    items: [{ producto_id: p.id, cantidad: 2 }],
    pagos: [{ metodo: 'DAVIPLATA', monto: 3000 }],
  }
  const sale = await other('/ventas', 'POST', order, 201)
  await other('/ventas', 'POST', { ...order, solicitud_id: 'agotado' }, 409)
  assert.equal(db.prepare('SELECT count(*) AS n FROM ventas').get().n, 1)
  await cashier('/ventas/' + sale.id, 'GET', undefined, 404)
  await admin('/productos/' + p.id, 'PUT', {
    ...product,
    receta: [{ insumo_id: 1, cantidad_descuento: 1 }],
  })
  await admin('/ventas/' + sale.id + '/anulacion', 'POST', { pin: '1234', motivo: 'Devolución' })
  assert.equal(db.prepare('SELECT stock_actual FROM insumos WHERE id=?').get(supply.id).stock_actual, 3)
  await other('/sabores/11', 'PATCH', { activo: false })
  assert.equal((await other('/catalogo')).sabores.find((s) => s.id === 11).activo, 0)
})

test('Respaldo consistente durante WAL, CSV y semilla idempotente', async (t) => {
  const { admin, dir, filename, db } = await setup(t)
  await admin('/turno', 'POST', { base_inicial: 10000 }, 201)
  await admin('/ventas', 'POST', mixedSale(), 201)
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal')
  const csv = await admin('/reportes/csv')
  assert.match(csv.toString(), /Ganancia neta/)
  assert.match(csv.toString(), /COMPLETADA/)
  const backup = join(dir, 'respaldo.db')
  await writeFile(backup, await admin('/respaldo'))
  const copy = new Database(backup, { readonly: true })
  assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok')
  assert.equal(copy.prepare('SELECT total FROM ventas').get().total, 10000)
  copy.close()
  const reopened = openDatabase(filename)
  assert.equal(reopened.prepare('SELECT count(*) AS n FROM usuarios').get().n, 3)
  assert.equal(reopened.prepare('SELECT count(*) AS n FROM ventas').get().n, 1)
  reopened.close()
})

test('Configuración pública, protegida y con validación del logo', async (t) => {
  const { admin, cashier, client } = await setup(t)
  const anonymous = client()
  const initial = await anonymous('/configuracion')
  assert.equal(initial.id, 1)
  assert.equal(initial.nombre_negocio, 'Gelato POS')
  assert.equal(initial.eslogan, 'Punto de venta')
  assert.equal(initial.mensaje_recibo, '¡Gracias por endulzar tu día!')
  assert.equal(initial.logo_base64, null)

  const logo = 'data:image/png;base64,' + Buffer.from('logo de prueba').toString('base64')
  const data = {
    nombre_negocio: 'Heladería La Prueba',
    eslogan: 'Helado artesanal',
    nit: '900.123.456-7',
    telefono: '3001234567',
    direccion: 'Calle 1 # 2-3',
    mensaje_recibo: 'Vuelve pronto',
    logo_base64: logo,
  }
  await anonymous('/configuracion', 'PUT', data, 401)
  await cashier('/configuracion', 'PUT', data, 403)
  const saved = await admin('/configuracion', 'PUT', data)
  assert.equal(saved.nombre_negocio, data.nombre_negocio)
  assert.equal(saved.nit, data.nit)
  assert.equal(saved.logo_base64, logo)

  const publicRow = await anonymous('/configuracion')
  assert.equal(publicRow.direccion, data.direccion)
  assert.equal(publicRow.mensaje_recibo, data.mensaje_recibo)

  await admin('/configuracion', 'PUT', { ...data, nombre_negocio: 'x'.repeat(81) }, 400)
  await admin(
    '/configuracion',
    'PUT',
    { ...data, logo_base64: 'data:text/plain;base64,abc' },
    400,
  )
  const cleared = await admin('/configuracion', 'PUT', { ...data, logo_base64: null })
  assert.equal(cleared.logo_base64, null)
})

test('Combos, promociones automáticas y descuento manual autorizado', async (t) => {
  const { admin, cashier } = await setup(t)
  const combo = await admin(
    '/productos',
    'POST',
    {
      nombre: 'Combo pareja',
      categoria: 'COMBOS',
      precio_venta: 12000,
      requiere_sabores: 0,
      permite_toppings: false,
      activo: true,
      receta: [{ insumo_id: 1, cantidad_descuento: 2 }],
    },
    201,
  )
  assert.equal(combo.categoria, 'COMBOS')

  const promotion = {
    nombre: 'Dos por uno de prueba',
    producto_id: combo.id,
    tipo: 'DOS_POR_UNO',
    valor: 0,
    dias_semana: 'TODOS',
    hora_inicio: null,
    hora_fin: null,
    activa: true,
  }
  await cashier('/promociones', 'POST', promotion, 403)
  const bogo = await admin('/promociones', 'POST', promotion, 201)
  const bogotaDay = new Date(Date.now() - 5 * 3600000).getUTCDay()
  const otherDay = (bogotaDay + 1) % 7
  const scheduled = await admin(
    '/promociones',
    'POST',
    { ...promotion, nombre: 'Solo otro día', dias_semana: [otherDay] },
    201,
  )
  const current = await cashier('/promociones?vigentes=1')
  assert.ok(current.some((row) => row.id === bogo.id))
  assert.ok(!current.some((row) => row.id === scheduled.id))
  assert.equal((await admin('/promociones')).length, 2)

  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const twoForOne = await cashier(
    '/ventas',
    'POST',
    {
      solicitud_id: 'combo-2x1',
      items: [{ producto_id: combo.id, cantidad: 2 }],
      pagos: [{ metodo: 'EFECTIVO', monto: 12000 }],
    },
    201,
  )
  assert.equal(twoForOne.subtotal, 24000)
  assert.equal(twoForOne.descuento, 12000)
  assert.equal(twoForOne.total, 12000)
  assert.equal(twoForOne.items[0].personalizacion.promocion.tipo, 'DOS_POR_UNO')
  const split = await cashier(
    '/ventas',
    'POST',
    {
      solicitud_id: 'combo-lineas-separadas',
      items: [
        { producto_id: combo.id, cantidad: 1 },
        { producto_id: combo.id, cantidad: 1 },
      ],
      pagos: [{ metodo: 'EFECTIVO', monto: 12000 }],
    },
    201,
  )
  assert.equal(split.descuento, 12000)
  assert.equal(split.total, 12000)

  await admin('/promociones/' + bogo.id, 'PUT', {
    ...promotion,
    tipo: 'PORCENTAJE',
    valor: 15,
  })
  const percent = await cashier(
    '/ventas',
    'POST',
    {
      solicitud_id: 'combo-porcentaje',
      items: [{ producto_id: combo.id, cantidad: 1 }],
      pagos: [{ metodo: 'EFECTIVO', monto: 10200 }],
    },
    201,
  )
  assert.equal(percent.subtotal, 12000)
  assert.equal(percent.descuento, 1800)
  assert.equal(percent.total, 10200)

  await admin('/promociones/' + bogo.id, 'PUT', { ...promotion, activa: false })
  const manual = {
    items: [{ producto_id: combo.id, cantidad: 1 }],
    pagos: [{ metodo: 'EFECTIVO', monto: 11000 }],
  }
  await cashier('/ventas', 'POST', { ...manual, solicitud_id: 'sin-pin', descuento: 1000 }, 400)
  await cashier(
    '/ventas',
    'POST',
    { ...manual, solicitud_id: 'pin-malo', descuento: 1000, pin_admin: '0000' },
    401,
  )
  const discounted = await cashier(
    '/ventas',
    'POST',
    { ...manual, solicitud_id: 'pin-bueno', descuento: 1000, pin_admin: '1234' },
    201,
  )
  assert.equal(discounted.descuento, 1000)
  assert.equal(discounted.total, 11000)
  await cashier(
    '/ventas',
    'POST',
    {
      ...manual,
      solicitud_id: 'descuento-excesivo',
      descuento: 12000,
      pin_admin: '1234',
      pagos: [{ metodo: 'EFECTIVO', monto: 1 }],
    },
    400,
  )

  await admin('/turno', 'POST', { base_inicial: 0 }, 201)
  const adminSale = await admin(
    '/ventas',
    'POST',
    {
      solicitud_id: 'descuento-admin',
      items: [{ producto_id: combo.id, cantidad: 1 }],
      descuento: 500,
      pagos: [{ metodo: 'NEQUI', monto: 11500 }],
    },
    201,
  )
  assert.equal(adminSale.total, 11500)
})

test('La migración incremental conserva los datos existentes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'gelato-migracion-'))
  const filename = join(dir, 'heladeria.db')
  try {
    const legacy = openDatabase(filename)
    legacy.exec('DROP TABLE configuracion')
    legacy.exec('DROP TABLE promociones')
    legacy.prepare('UPDATE insumos SET stock_actual=? WHERE id=?').run(77, 1)
    legacy
      .prepare("INSERT INTO usuarios (nombre,rol,activo,pin_hash) VALUES ('Prueba','CAJERO',1,'x')")
      .run()
    legacy.pragma('user_version = 1')
    legacy.close()

    const migrated = openDatabase(filename)
    try {
      assert.equal(migrated.pragma('user_version', { simple: true }), 3)
      assert.equal(
        migrated.prepare('SELECT stock_actual FROM insumos WHERE id=?').get(1).stock_actual,
        77,
      )
      assert.equal(
        migrated.prepare("SELECT count(*) AS n FROM usuarios WHERE nombre='Prueba'").get().n,
        1,
      )
      assert.ok(migrated.prepare('SELECT count(*) AS n FROM producto_recetas').get().n > 0)
      assert.ok(
        migrated.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='productos'").get().sql.includes('COMBOS'),
      )
      const promotionColumns = migrated
        .prepare("SELECT name FROM pragma_table_info('promociones') ORDER BY cid")
        .all()
        .map((column) => column.name)
      assert.deepEqual(promotionColumns, [
        'id',
        'nombre',
        'producto_id',
        'tipo',
        'valor',
        'dias_semana',
        'hora_inicio',
        'hora_fin',
        'activa',
      ])
      assert.deepEqual(migrated.pragma('foreign_key_check'), [])
      const row = migrated.prepare('SELECT * FROM configuracion WHERE id=1').get()
      assert.equal(row.nombre_negocio, 'Gelato POS')
      assert.equal(row.eslogan, 'Punto de venta')
      assert.equal(row.nit, '')
      assert.equal(row.mensaje_recibo, '¡Gracias por endulzar tu día!')
      assert.equal(row.logo_base64, null)
    } finally {
      migrated.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
