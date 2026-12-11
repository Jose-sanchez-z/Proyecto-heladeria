import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createApp } from '../backend/app.js'
import { defaultFolder } from '../backend/backup.js'
import { openDatabase } from '../backend/database/init.js'

const adminPin = '6482'
const changePinPath = '/auth/cambiar-pin-inicial'

async function setup(t, { factory = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'gelato-prueba-'))
  // Aislar también la carpeta predeterminada de Documentos en cada prueba.
  const homeKey = process.platform === 'win32' ? 'USERPROFILE' : 'HOME'
  const oldHome = process.env[homeKey]
  process.env[homeKey] = dir
  t.after(() => {
    if (oldHome === undefined) delete process.env[homeKey]
    else process.env[homeKey] = oldHome
  })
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
  if (!factory) {
    await admin('/sesion', 'POST', { usuario_id: 1, pin: '1234' })
    await admin(changePinPath, 'POST', { nuevo_pin: adminPin })
    await cashier('/sesion', 'POST', { usuario_id: 2, pin: '1111' })
    await cashier(changePinPath, 'POST', { nuevo_pin: '3748' })
  }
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
    pin: adminPin,
    motivo: 'Producto equivocado',
  })
  await cashier('/ventas/' + sale.id + '/anulacion', 'POST', { pin: adminPin, motivo: 'Reintento' }, 409)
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
  await admin('/ventas/' + sale.id + '/anulacion', 'POST', { pin: adminPin, motivo: 'Devolución' })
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
    { ...manual, solicitud_id: 'pin-bueno', descuento: 1000, pin_admin: adminPin },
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
      pin_admin: adminPin,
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
    legacy.exec('ALTER TABLE usuarios DROP COLUMN debe_cambiar_pin')
    legacy.exec('ALTER TABLE movimientos_inventario DROP COLUMN faltante_en_lotes')
    legacy.exec('DROP TABLE movimiento_lotes')
    legacy.exec('DROP TABLE insumo_lotes')
    legacy.exec('DROP TABLE configuracion')
    legacy.exec('DROP TABLE promociones')
    legacy.exec('DROP TABLE gastos_operativos')
    legacy.exec('DROP TABLE pedido_abonos')
    legacy.exec('DROP TABLE pedidos_encargos')
    legacy.exec('ALTER TABLE movimientos_caja DROP COLUMN categoria')
    legacy.exec('ALTER TABLE insumos DROP COLUMN fecha_vencimiento')
    legacy.exec('ALTER TABLE movimientos_inventario DROP COLUMN causa_merma')
    legacy.exec('ALTER TABLE movimientos_inventario DROP COLUMN costo_total')
    legacy.prepare('UPDATE insumos SET stock_actual=? WHERE id=?').run(77, 1)
    legacy
      .prepare("INSERT INTO usuarios (nombre,rol,activo,pin_hash) VALUES ('Prueba','CAJERO',1,'x')")
      .run()
    legacy.pragma('user_version = 1')
    legacy.close()

    const migrated = openDatabase(filename)
    try {
      assert.equal(migrated.pragma('user_version', { simple: true }), 11)
      assert.deepEqual(
        migrated.prepare('SELECT cantidad_inicial,cantidad_disponible FROM insumo_lotes WHERE insumo_id=1').all(),
        [{ cantidad_inicial: 77, cantidad_disponible: 77 }],
      )
      assert.ok(
        migrated
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pedidos_encargos'")
          .get(),
      )
      assert.ok(
        migrated
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pedido_abonos'")
          .get(),
      )
      assert.ok(
        migrated
          .prepare("SELECT name FROM pragma_table_info('movimientos_caja')")
          .all()
          .some((column) => column.name === 'categoria'),
      )
      assert.ok(
        migrated
          .prepare("SELECT name FROM pragma_table_info('insumos')")
          .all()
          .some((column) => column.name === 'fecha_vencimiento'),
      )
      assert.ok(
        migrated
          .prepare("SELECT name FROM pragma_table_info('movimientos_inventario')")
          .all()
          .some((column) => column.name === 'causa_merma'),
      )
      assert.ok(
        migrated
          .prepare("SELECT name FROM pragma_table_info('movimientos_inventario')")
          .all()
          .some((column) => column.name === 'costo_total'),
      )
      assert.ok(
        migrated
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='gastos_operativos'")
          .get(),
      )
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
      assert.equal(row.ruta_respaldo, '')
      assert.equal(row.respaldo_auto_cierre, 1)
      assert.equal(row.ultimo_respaldo_fecha, null)
      assert.equal(row.ultimo_respaldo_estado, null)
    } finally {
      migrated.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Respaldo automático al cerrar, rotación máxima y ruta inválida', async (t) => {
  const { admin, cashier, db, dir } = await setup(t)
  const folder = join(dir, 'respaldos')
  await mkdir(folder, { recursive: true })
  for (let day = 1; day <= 31; day++)
    await writeFile(
      join(folder, `heladeria-2020-01-${String(day).padStart(2, '0')}-0000.db`),
      'antiguo',
    )
  const config = await admin('/configuracion')
  const saved = await admin('/configuracion', 'PUT', {
    ...config,
    ruta_respaldo: folder,
    respaldo_auto_cierre: 1,
  })
  assert.equal(saved.ruta_respaldo, folder)
  assert.equal(saved.respaldo_auto_cierre, 1)

  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const close = await cashier('/turno/cierre', 'POST', { efectivo_real_contado: 0 })
  assert.equal(close.estado, 'CERRADO')
  assert.equal(close.respaldo.ok, true)
  assert.ok(close.respaldo.ruta.startsWith(folder))

  const files = (await readdir(folder))
    .filter((name) => /^heladeria-.*\.db$/.test(name))
    .sort()
  assert.equal(files.length, 30)
  assert.ok(!files.includes('heladeria-2020-01-01-0000.db'))
  assert.ok(files.some((name) => close.respaldo.ruta.endsWith(name)))
  const copy = new Database(close.respaldo.ruta, { readonly: true })
  assert.equal(copy.pragma('integrity_check', { simple: true }), 'ok')
  assert.equal(copy.prepare('SELECT count(*) AS n FROM turnos_caja').get().n, 1)
  copy.close()

  const stored = db
    .prepare(
      'SELECT ultimo_respaldo_estado AS estado, ultimo_respaldo_fecha AS fecha FROM configuracion WHERE id=1',
    )
    .get()
  assert.equal(stored.estado, 'OK')
  assert.ok(stored.fecha)

  const blocker = join(dir, 'archivo')
  await writeFile(blocker, 'no es una carpeta')
  await admin('/configuracion', 'PUT', {
    ...config,
    ruta_respaldo: join(blocker, 'respaldos'),
    respaldo_auto_cierre: 1,
  })
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const failed = await cashier('/turno/cierre', 'POST', { efectivo_real_contado: 0 })
  assert.equal(failed.estado, 'CERRADO')
  assert.equal(failed.respaldo.ok, false)
  assert.ok(failed.respaldo.error)
  assert.equal(await cashier('/turno'), null)
  assert.notEqual(
    db.prepare('SELECT ultimo_respaldo_estado AS estado FROM configuracion WHERE id=1').get()
      .estado,
    'OK',
  )
})

test('Pronóstico de consumo y alertas de stock por sabor e insumo', async (t) => {
  const { admin, cashier } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  for (let index = 0; index < 10; index++)
    await cashier(
      '/ventas',
      'POST',
      {
        solicitud_id: 'pronostico-' + index,
        items: [{ producto_id: 1, cantidad: 1, sabores: [14] }],
        pagos: [{ metodo: 'EFECTIVO', monto: 5500 }],
      },
      201,
    )

  const inventory = await admin('/inventario')
  const flavor = inventory.insumos.find((item) => item.id === 14)
  assert.equal(flavor.stock_actual, 28)
  assert.equal(flavor.consumo_diario, 10)
  assert.equal(flavor.dias_restantes, 2)
  assert.equal(flavor.nivel_alerta, 'CRITICO')

  const idle = inventory.insumos.find((item) => item.id === 5)
  assert.equal(idle.consumo_diario, 0)
  assert.equal(idle.dias_restantes, null)
  assert.equal(idle.nivel_alerta, 'OPTIMO')

  const catalog = await cashier('/catalogo')
  const soldFlavor = catalog.sabores.find((item) => item.id === 14)
  assert.equal(soldFlavor.consumo_diario, 10)
  assert.equal(soldFlavor.dias_restantes, 2)
  assert.equal(soldFlavor.nivel_alerta, 'CRITICO')
  assert.equal(catalog.sabores.find((item) => item.id === 19).dias_restantes, null)
})

test('Comparación de períodos, ventas por hora y rentabilidad por producto', async (t) => {
  const { admin, cashier, db } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10)
  const current = await cashier(
    '/ventas',
    'POST',
    {
      solicitud_id: 'reporte-actual',
      items: [{ producto_id: 1, cantidad: 2, sabores: [14] }],
      pagos: [{ metodo: 'EFECTIVO', monto: 11000 }],
    },
    201,
  )
  const previous = await cashier(
    '/ventas',
    'POST',
    {
      solicitud_id: 'reporte-anterior',
      items: [{ producto_id: 1, cantidad: 1, sabores: [14] }],
      pagos: [{ metodo: 'EFECTIVO', monto: 5500 }],
    },
    201,
  )
  const previousStamp = new Date(Date.parse(today + 'T05:00:00Z') - 12 * 3600000).toISOString()
  db.prepare('UPDATE ventas SET fecha_hora=? WHERE id=?').run(previousStamp, previous.id)

  const report = await admin('/reportes')
  const { comparacion } = report.resumen
  assert.equal(report.resumen.ventas, 11000)
  assert.equal(report.resumen.ganancia_neta, 11000 - 2 * (390 + 40 + 1240))
  assert.equal(comparacion.ventas_anterior, 5500)
  assert.equal(comparacion.ventas_pct, 100)
  assert.equal(comparacion.gastos_anterior, 0)
  assert.equal(comparacion.gastos_pct, null)
  assert.equal(comparacion.ganancia_neta_anterior, 5500 - (390 + 40 + 1240))
  assert.equal(comparacion.ganancia_pct, 100)

  const stamp = db.prepare('SELECT fecha_hora FROM ventas WHERE id=?').get(current.id).fecha_hora
  const colombianHour = new Date(Date.parse(stamp) - 5 * 3600000).getUTCHours()
  const hourRow = report.ventas_por_hora.find((row) => row.hora === colombianHour)
  assert.equal(hourRow.cantidad, 1)
  assert.equal(hourRow.total, 11000)
  assert.match(hourRow.etiqueta, /^(\d{1,2}:\d{2} [ap]\. m\.)$/)

  const [profit] = report.rentabilidad_productos
  assert.equal(profit.producto_id, 1)
  assert.equal(profit.nombre, 'Cono sencillo')
  assert.equal(profit.unidades_vendidas, 2)
  assert.equal(profit.ingresos, 11000)
  assert.equal(profit.costo_insumos, 2 * (390 + 40 + 1240))
  assert.equal(profit.ganancia, 11000 - 2 * (390 + 40 + 1240))
  assert.equal(profit.margen_pct, 69.6)

  const csv = await admin('/reportes/csv')
  assert.match(String(csv), /Rentabilidad por producto/)
})

test('Categorías de gastos, gastos operativos y estado de resultados real', async (t) => {
  const { admin, cashier } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 50000 }, 201)
  await cashier('/ventas', 'POST', mixedSale(), 201)

  await cashier(
    '/turno/movimientos',
    'POST',
    { tipo: 'GASTO', categoria: 'INVALIDA', concepto: 'Prueba', monto: 500 },
    400,
  )
  await cashier(
    '/turno/movimientos',
    'POST',
    { tipo: 'GASTO', categoria: 'MANTENIMIENTO', concepto: 'Empaque congelador', monto: 2000 },
    201,
  )
  const turnWithExpenses = await cashier(
    '/turno/movimientos',
    'POST',
    { tipo: 'GASTO', concepto: 'Compra de hielo', monto: 500 },
    201,
  )
  assert.equal(turnWithExpenses.total_efectivo_esperado, 51500)
  assert.equal(turnWithExpenses.movimientos[0].categoria, 'INSUMOS_MENORES')
  assert.equal(turnWithExpenses.movimientos[1].categoria, 'MANTENIMIENTO')

  const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10)
  await cashier('/gastos-operativos', 'GET', undefined, 403)
  await cashier(
    '/gastos-operativos',
    'POST',
    { categoria: 'ARRIENDO', concepto: 'Arriendo', monto: 1000, fecha_gasto: today },
    403,
  )

  await admin(
    '/gastos-operativos',
    'POST',
    {
      categoria: 'ARRIENDO',
      concepto: 'Arriendo mensual',
      monto: 15000,
      metodo_pago: 'TRANSFERENCIA',
      fecha_gasto: '2026-02-30',
    },
    400,
  )

  const rent = await admin(
    '/gastos-operativos',
    'POST',
    {
      categoria: 'ARRIENDO',
      concepto: 'Arriendo mensual',
      monto: 15000,
      metodo_pago: 'TRANSFERENCIA',
      fecha_gasto: today,
    },
    201,
  )
  assert.equal(rent.categoria, 'ARRIENDO')

  await admin(
    '/gastos-operativos',
    'POST',
    {
      categoria: 'NOMINA',
      concepto: 'Pago turno auxiliar',
      monto: 8000,
      metodo_pago: 'NEQUI',
      fecha_gasto: today,
    },
    201,
  )
  const mistake = await admin(
    '/gastos-operativos',
    'POST',
    {
      categoria: 'OTROS',
      concepto: 'Error de digitación',
      monto: 99999,
      metodo_pago: 'EFECTIVO_PROPIO',
      fecha_gasto: today,
    },
    201,
  )
  assert.equal((await admin('/gastos-operativos')).length, 3)
  const route = '/gastos-operativos/' + mistake.id
  await admin(route, 'DELETE', undefined, 400)
  await admin(route, 'DELETE', { motivo: '  abc  ' }, 400)
  await admin(route, 'DELETE', { motivo: 'Registro duplicado' })
  await admin(route, 'DELETE', { motivo: 'Otro motivo' }, 409)
  const expenses = await admin('/gastos-operativos')
  assert.equal(expenses.length, 3)
  const voided = expenses.find((item) => item.id === mistake.id)
  assert.equal(voided.estado, 'ANULADO')
  assert.equal(voided.motivo_anulacion, 'Registro duplicado')
  assert.equal(voided.anulado_por_id, 1)
  assert.ok(Date.parse(voided.fecha_anulacion))
  await cashier('/gastos-operativos/' + rent.id, 'DELETE', undefined, 403)

  const turnAfterOperating = await cashier('/turno')
  assert.equal(turnAfterOperating.total_efectivo_esperado, 51500)

  const report = await admin('/reportes')
  const expectedCogs = 390 + 40 + 280 + 950 + 1100
  const expectedGross = 10000 - expectedCogs
  assert.equal(report.resumen.ventas, 10000)
  assert.equal(report.resumen.costo_insumos, expectedCogs)
  assert.equal(report.resumen.utilidad_bruta, expectedGross)
  assert.equal(report.resumen.gastos_caja, 2500)
  assert.equal(report.resumen.gastos_operativos, 23000)
  assert.equal(report.resumen.gastos, 25500)
  assert.equal(report.resumen.ganancia_neta, expectedGross - 25500)

  assert.deepEqual(report.gastos_por_categoria, [
    { categoria: 'ARRIENDO', nombre: 'Arriendo', total: 15000 },
    { categoria: 'NOMINA', nombre: 'Nómina y pagos a empleados', total: 8000 },
    { categoria: 'MANTENIMIENTO', nombre: 'Mantenimiento y equipos', total: 2000 },
    { categoria: 'INSUMOS_MENORES', nombre: 'Insumos menores / Hielo / Aseo', total: 500 },
  ])

  const csv = String(await admin('/reportes/csv'))
  assert.match(csv, /Estado de resultados/)
  assert.match(csv, /Utilidad bruta/)
  assert.match(csv, /Gastos de caja/)
  assert.ok(csv.includes('"Gastos operativos","23000"'))
  assert.doesNotMatch(csv, /99999/)
  assert.match(csv, /Gastos por categoría/)
  assert.match(csv, /Nómina y pagos a empleados/)
})

test('Control de fechas de vencimiento y reporte detallado de mermas', async (t) => {
  const { admin } = await setup(t)
  const localOffsetDay = (offset) =>
    new Date(Date.now() + (offset * 24 - 5) * 3600000).toISOString().slice(0, 10)

  const expiredSupply = await admin(
    '/insumos',
    'POST',
    {
      nombre: 'Crema chantilly',
      tipo: 'MATERIA_PRIMA',
      unidad_medida: 'GRAMOS',
      stock_minimo: 100,
      costo_unitario: 25,
      fecha_vencimiento: localOffsetDay(-2),
      activo: true,
    },
    201,
  )
  assert.equal(expiredSupply.fecha_vencimiento, localOffsetDay(-2))

  const soonSupply = await admin(
    '/insumos',
    'POST',
    {
      nombre: 'Salsa de fresa',
      tipo: 'MATERIA_PRIMA',
      unidad_medida: 'GRAMOS',
      stock_minimo: 50,
      costo_unitario: 40,
      fecha_vencimiento: localOffsetDay(5),
      activo: true,
    },
    201,
  )

  await admin(
    '/insumos',
    'POST',
    {
      nombre: 'Fecha mala',
      tipo: 'MATERIA_PRIMA',
      unidad_medida: 'UNIDAD',
      stock_minimo: 1,
      costo_unitario: 100,
      fecha_vencimiento: '2026-02-30',
      activo: true,
    },
    400,
  )

  let inventory = await admin('/inventario')
  const expiredRow = inventory.insumos.find((item) => item.id === expiredSupply.id)
  const soonRow = inventory.insumos.find((item) => item.id === soonSupply.id)
  assert.equal(expiredRow.dias_para_vencer, -2)
  assert.equal(expiredRow.estado_vencimiento, 'VENCIDO')
  assert.equal(soonRow.dias_para_vencer, 5)
  assert.equal(soonRow.estado_vencimiento, 'PROXIMO_A_VENCER')

  await admin('/insumos/' + soonSupply.id + '/movimientos', 'POST', {
    tipo: 'COMPRA_PROVEEDOR',
    cantidad: 200,
    costo_unitario: 40,
    fecha_vencimiento: localOffsetDay(15),
    motivo: 'Nuevo lote',
  })
  inventory = await admin('/inventario')
  const renewed = inventory.insumos.find((item) => item.id === soonSupply.id)
  assert.equal(renewed.dias_para_vencer, 15)
  assert.equal(renewed.estado_vencimiento, 'VIGENTE')

  await admin('/insumos/' + expiredSupply.id + '/movimientos', 'POST', {
    tipo: 'COMPRA_PROVEEDOR',
    cantidad: 100,
    motivo: 'Saldo inicial',
  })
  await admin('/insumos/11/movimientos', 'POST', {
    tipo: 'MERMA_DERRETIDO',
    cantidad: 3,
    causa_merma: 'DERRETIDO',
    motivo: 'Falla eléctrica',
  })
  await admin('/insumos/' + expiredSupply.id + '/movimientos', 'POST', {
    tipo: 'MERMA_DERRETIDO',
    cantidad: 40,
    causa_merma: 'VENCIDO',
    motivo: 'Lote vencido',
  })
  await admin(
    '/insumos/11/movimientos',
    'POST',
    { tipo: 'MERMA_DERRETIDO', cantidad: 1, causa_merma: 'CAUSA_INVALIDA', motivo: 'Prueba' },
    400,
  )

  const flavorCost = inventory.insumos.find((item) => item.id === 11).costo_unitario
  const meltedCost = 3 * flavorCost
  const expiredCost = 40 * 25
  const report = await admin('/reportes')
  assert.equal(report.reporte_mermas.total_eventos, 2)
  assert.equal(report.reporte_mermas.total_costo, meltedCost + expiredCost)
  assert.equal(report.resumen.costo_mermas, meltedCost + expiredCost)
  assert.equal(report.resumen.utilidad_bruta, 0)
  assert.equal(report.resumen.ganancia_neta, -(meltedCost + expiredCost))
  assert.deepEqual(
    report.reporte_mermas.por_causa.map((row) => ({
      causa: row.causa,
      cantidad_eventos: row.cantidad_eventos,
      costo_total: row.costo_total,
    })),
    [
      { causa: 'DERRETIDO', cantidad_eventos: 1, costo_total: meltedCost },
      { causa: 'VENCIDO', cantidad_eventos: 1, costo_total: expiredCost },
    ],
  )
  assert.equal(report.reporte_mermas.top_insumos[0].insumo_id, 11)
  assert.equal(report.reporte_mermas.top_insumos[0].costo_total, meltedCost)
  assert.equal(report.reporte_mermas.detalle.length, 2)
  assert.equal(report.reporte_mermas.detalle[0].causa, 'VENCIDO')
  assert.equal(report.reporte_mermas.detalle[0].costo_total, expiredCost)

  const filteredByCashier = await admin('/reportes?empleado=2')
  assert.equal(filteredByCashier.reporte_mermas.total_eventos, 0)
  assert.equal(filteredByCashier.reporte_mermas.total_costo, 0)
  assert.equal(filteredByCashier.resumen.costo_mermas, 0)
  assert.equal(filteredByCashier.resumen.ganancia_neta, 0)

  const csv = String(await admin('/reportes/csv'))
  assert.match(csv, /Control de mermas/)
  assert.ok(csv.includes(`"− Costo de mermas (derretido/vencido)","${meltedCost + expiredCost}"`))
  assert.ok(csv.includes(`= Ganancia neta real","-${meltedCost + expiredCost}"`))
  assert.match(csv, /Helado derretido/)
  assert.match(csv, /Producto vencido/)
})

test('Alertas de comportamiento y auditoría por empleado', async (t) => {
  const { admin, cashier } = await setup(t)
  await cashier('/auditoria-empleados', 'GET', undefined, 403)

  await cashier('/turno', 'POST', { base_inicial: 20000 }, 201)
  for (let i = 0; i < 3; i++) {
    const voided = await cashier(
      '/ventas',
      'POST',
      {
        solicitud_id: 'anulada-' + i,
        items: [{ producto_id: 1, cantidad: 1, sabores: [14] }],
        pagos: [{ metodo: 'EFECTIVO', monto: 5500 }],
      },
      201,
    )
    await cashier('/ventas/' + voided.id + '/anulacion', 'POST', {
      pin: adminPin,
      motivo: 'Error de digitación',
    })
  }
  for (let i = 0; i < 4; i++) {
    await cashier(
      '/ventas',
      'POST',
      {
        solicitud_id: 'descuento-' + i,
        items: [{ producto_id: 1, cantidad: 1, sabores: [14] }],
        descuento: 500,
        pin_admin: adminPin,
        pagos: [{ metodo: 'EFECTIVO', monto: 5000 }],
      },
      201,
    )
  }
  const close1 = await cashier('/turno/cierre', 'POST', { efectivo_real_contado: 34000 })
  assert.equal(close1.diferencia, -6000)

  await cashier('/turno', 'POST', { base_inicial: 10000 }, 201)
  const close2 = await cashier('/turno/cierre', 'POST', { efectivo_real_contado: 4500 })
  assert.equal(close2.diferencia, -5500)

  const report = await admin('/reportes')
  const cashAlert = report.alertas_comportamiento.find(
    (a) => a.usuario_id === 2 && a.tipo === 'FALTANTES_CAJA',
  )
  const voidAlert = report.alertas_comportamiento.find(
    (a) => a.usuario_id === 2 && a.tipo === 'ANULACIONES_RECURRENTES',
  )
  const discountAlert = report.alertas_comportamiento.find(
    (a) => a.usuario_id === 2 && a.tipo === 'DESCUENTOS_FRECUENTES',
  )
  assert.equal(cashAlert.severidad, 'ALTA')
  assert.equal(cashAlert.valor_impacto, 11500)
  assert.equal(voidAlert.severidad, 'ALTA')
  assert.equal(voidAlert.valor_impacto, 16500)
  assert.equal(discountAlert.severidad, 'MEDIA')
  assert.equal(discountAlert.valor_impacto, 2000)

  const cashierAudit = report.resumen_empleados.find((row) => row.usuario_id === 2)
  assert.equal(cashierAudit.ventas_completadas, 4)
  assert.equal(cashierAudit.anulaciones_cantidad, 3)
  assert.equal(cashierAudit.anulaciones_monto, 16500)
  assert.equal(cashierAudit.descuentos_cantidad, 4)
  assert.equal(cashierAudit.descuentos_monto, 2000)
  assert.equal(cashierAudit.cierres_con_diferencia, 2)
  assert.equal(cashierAudit.cierres_con_faltante, 2)
  assert.equal(cashierAudit.peor_faltante, -6000)
  assert.equal(cashierAudit.diferencia_acumulada, -11500)
  assert.equal(cashierAudit.alertas_count, 3)
  assert.equal(cashierAudit.estado, 'Alerta')

  const adminAudit = report.resumen_empleados.find((row) => row.usuario_id === 1)
  assert.equal(adminAudit.estado, 'Normal')
  assert.equal(adminAudit.alertas_count, 0)

  const standalone = await admin('/auditoria-empleados?empleado=2')
  assert.equal(standalone.resumen_empleados.length, 1)
  assert.equal(standalone.alertas_comportamiento.length, 3)
})

test('Pedidos y encargos con anticipo en un turno y cobro de saldo en otro', async (t) => {
  const { admin, cashier } = await setup(t)
  const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10)
  const orderPayload = {
    cliente_nombre: 'Sofía Martínez',
    cliente_telefono: '3001112233',
    descripcion_pedido: 'Torta helada 20 porciones fresa y chocolate',
    fecha_entrega: today,
    hora_entrega: '16:00',
    total_pedido: 60000,
    anticipo: 20000,
    metodo_pago: 'EFECTIVO',
  }

  await cashier('/pedidos', 'POST', orderPayload, 409)
  const turn1 = await cashier('/turno', 'POST', { base_inicial: 30000 }, 201)
  const order = await cashier('/pedidos', 'POST', orderPayload, 201)
  assert.equal(order.turno_creacion_id, turn1.id)
  assert.equal(order.total_abonado, 20000)
  assert.equal(order.saldo_pendiente, 40000)
  assert.equal(order.estado, 'PENDIENTE')
  assert.equal(order.abonos.length, 1)
  assert.equal(order.abonos[0].tipo_pago, 'ANTICIPO')
  assert.equal(order.abonos[0].turno_id, turn1.id)

  const turn1AfterAdvance = await cashier('/turno')
  assert.equal(turn1AfterAdvance.abonos_pedidos, 20000)
  assert.equal(turn1AfterAdvance.abonos_pedidos_efectivo, 20000)
  assert.equal(turn1AfterAdvance.total_efectivo_esperado, 50000)

  const ready = await cashier('/pedidos/' + order.id + '/estado', 'PATCH', { estado: 'LISTO' })
  assert.equal(ready.estado, 'LISTO')

  let activeList = await cashier('/pedidos?estado=ACTIVOS')
  assert.equal(activeList.entregas_hoy, 1)
  assert.equal(activeList.saldo_total_pendiente, 40000)

  const closed1 = await cashier('/turno/cierre', 'POST', { efectivo_real_contado: 50000 })
  assert.equal(closed1.diferencia, 0)

  const turn2 = await cashier('/turno', 'POST', { base_inicial: 10000 }, 201)
  assert.equal(turn2.abonos_pedidos, 0)
  assert.equal(turn2.total_efectivo_esperado, 10000)

  const delivered = await cashier('/pedidos/' + order.id + '/abonar', 'POST', {
    monto: 40000,
    metodo_pago: 'NEQUI',
    marcar_entregado: true,
  })
  assert.equal(delivered.total_abonado, 60000)
  assert.equal(delivered.saldo_pendiente, 0)
  assert.equal(delivered.estado, 'ENTREGADO')
  assert.equal(delivered.abonos.length, 2)
  assert.equal(delivered.abonos[1].tipo_pago, 'SALDO_ENTREGA')
  assert.equal(delivered.abonos[1].turno_id, turn2.id)
  assert.equal(delivered.abonos[1].metodo_pago, 'NEQUI')

  const turn2AfterDelivery = await cashier('/turno')
  assert.equal(turn2AfterDelivery.abonos_pedidos, 40000)
  assert.equal(turn2AfterDelivery.total_nequi_esperado, 40000)
  assert.equal(turn2AfterDelivery.total_efectivo_esperado, 10000)

  activeList = await cashier('/pedidos?estado=ACTIVOS')
  assert.equal(activeList.entregas_hoy, 0)
  assert.equal(activeList.saldo_total_pendiente, 0)

  const report = await admin('/reportes')
  assert.equal(report.resumen.ventas, 60000)
  assert.equal(report.resumen.abonos_pedidos, 60000)
  assert.equal(report.pagos.EFECTIVO, 20000)
  assert.equal(report.pagos.NEQUI, 40000)

  const otherOrder = await cashier(
    '/pedidos',
    'POST',
    { ...orderPayload, cliente_nombre: 'Carlos Ruiz', anticipo: 10000 },
    201,
  )
  await cashier('/pedidos/' + otherOrder.id + '/estado', 'PATCH', { estado: 'CANCELADO' }, 400)
  await cashier(
    '/pedidos/' + otherOrder.id + '/estado',
    'PATCH',
    { estado: 'CANCELADO', pin_admin: '0000', resolucion_cancelacion: 'RETENIDO' },
    401,
  )
  const cancelled = await cashier('/pedidos/' + otherOrder.id + '/estado', 'PATCH', {
    estado: 'CANCELADO',
    pin_admin: adminPin,
    resolucion_cancelacion: 'RETENIDO',
  })
  assert.equal(cancelled.estado, 'CANCELADO')
})

const encargo = {
  cliente_nombre: 'Andrea',
  descripcion_pedido: 'Torta de helado',
  fecha_entrega: '2030-05-10',
  total_pedido: 60000,
  anticipo: 20000,
  metodo_pago: 'EFECTIVO',
}
const devolucion = {
  estado: 'CANCELADO',
  pin_admin: adminPin,
  resolucion_cancelacion: 'DEVUELTO',
}

test('Las cancelaciones de pedidos y las anulaciones de ventas comparten el bloqueo de PIN', async (t) => {
  const { cashier, admin } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 30000 }, 201)
  await admin('/turno', 'POST', { base_inicial: 0 }, 201)
  const sale = await cashier('/ventas', 'POST', mixedSale(), 201)
  const order = await cashier('/pedidos', 'POST', encargo, 201)
  const path = '/pedidos/' + order.id + '/estado'
  for (let attempt = 0; attempt < 5; attempt++) {
    await cashier(path, 'PATCH', { ...devolucion, pin_admin: '0000' }, 401)
  }
  await cashier(path, 'PATCH', devolucion, 429)
  await admin(path, 'PATCH', devolucion, 429)
  await cashier('/ventas/' + sale.id + '/anulacion', 'POST', { pin: adminPin, motivo: 'Error' }, 429)
  assert.equal((await cashier('/pedidos')).pedidos[0].estado, 'PENDIENTE')
  assert.equal((await cashier('/turno')).total_efectivo_esperado, 54000)
})

test('El costo del encargo se prorratea por abono y se puede completar al entregar', async (t) => {
  const { cashier, admin, db } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  for (const costo_estimado of [-1, 60001]) {
    await cashier('/pedidos', 'POST', { ...encargo, costo_estimado }, 400)
  }
  const order = await cashier('/pedidos', 'POST', { ...encargo, costo_estimado: 24000 }, 201)
  const first = await admin('/reportes')
  assert.equal(first.resumen.ventas, 20000)
  assert.equal(first.resumen.costo_insumos, 8000)
  assert.equal(first.resumen.utilidad_bruta, 12000)
  assert.equal(first.resumen.ganancia_neta, 12000)

  const pay = '/pedidos/' + order.id + '/abonar'
  const delivery = { monto: 40000, metodo_pago: 'NEQUI', marcar_entregado: true }
  await cashier(pay, 'POST', { ...delivery, costo_estimado: 60001 }, 400)
  db.prepare('UPDATE pedido_abonos SET fecha_hora=? WHERE pedido_id=?')
    .run('2024-01-01T12:00:00Z', order.id)
  await cashier(pay, 'POST', delivery)
  const second = await admin('/reportes')
  assert.equal(second.resumen.ventas, 40000)
  assert.equal(second.resumen.costo_insumos, 16000)
  assert.equal(second.resumen.ganancia_neta, 24000)
  const full = await admin('/reportes?desde=2024-01-01')
  assert.equal(full.resumen.costo_insumos, 24000)
  const paid = await cashier('/pedidos', 'POST', { ...encargo, anticipo: 60000 }, 201)
  assert.equal(paid.costo_estimado, 0)
  await cashier('/pedidos/' + paid.id + '/abonar', 'POST', {
    marcar_entregado: true,
    costo_estimado: 18000,
  })
  assert.equal((await admin('/reportes')).resumen.costo_insumos, 34000)
})

test('La devolución de $20.000 descuenta el turno actual una sola vez y respeta el cierre previo', async (t) => {
  const { cashier, admin } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const order = await cashier('/pedidos', 'POST', { ...encargo, costo_estimado: 21000 }, 201)
  const path = '/pedidos/' + order.id + '/estado'
  await cashier('/turno/cierre', 'POST', { efectivo_real_contado: 20000 })
  await cashier(path, 'PATCH', devolucion, 409)
  const turn = await admin('/turno', 'POST', { base_inicial: 30000 }, 201)
  await admin(path, 'PATCH', { ...devolucion, pin_admin: '' }, 400)
  await admin(path, 'PATCH', { estado: 'CANCELADO', pin_admin: adminPin }, 400)
  await admin(path, 'PATCH', { ...devolucion, resolucion_cancelacion: 'OTRA' }, 400)
  await admin(path, 'PATCH', { ...devolucion, total_abonado: 10000 }, 409)
  assert.equal((await admin('/turno')).total_efectivo_esperado, 30000)
  const cancelled = await admin(path, 'PATCH', devolucion)
  assert.equal(cancelled.resolucion_cancelacion, 'DEVUELTO')
  assert.equal(cancelled.turno_cancelacion_id, turn.id)
  assert.equal(cancelled.saldo_pendiente, 0)
  assert.equal(cancelled.abonos.length, 2)
  assert.equal(cancelled.abonos[1].tipo_pago, 'DEVOLUCION_CANCELACION')
  assert.equal(cancelled.abonos[1].monto, -20000)
  assert.equal(cancelled.abonos[1].turno_id, turn.id)
  await admin(path, 'PATCH', devolucion, 409)
  assert.equal((await cashier('/turnos'))[0].total_efectivo_esperado, 20000)
  const current = await admin('/turno')
  assert.equal(current.devoluciones_pedidos, 20000)
  assert.equal(current.total_efectivo_esperado, 10000)
  const report = await admin('/reportes')
  assert.equal(report.resumen.efectivo, 10000)
  assert.equal(report.resumen.ventas, 0)
  assert.equal(report.resumen.costo_insumos, 0)
  assert.equal(report.resumen.ganancia_neta, 0)
  assert.equal(report.pagos.EFECTIVO, 0)
  assert.equal((await admin('/reportes?empleado=1')).resumen.ventas, -20000)
  const closed = await admin('/turno/cierre', 'POST', { efectivo_real_contado: 10000 })
  assert.equal(closed.diferencia, 0)
  assert.equal(closed.devoluciones_pedidos, 20000)
})

test('Retener $20.000 conserva el ingreso sin generar un egreso ni duplicar el cobro', async (t) => {
  const { cashier, admin } = await setup(t)
  const turn = await cashier('/turno', 'POST', { base_inicial: 30000 }, 201)
  const order = await cashier('/pedidos', 'POST', encargo, 201)
  const result = await cashier('/pedidos/' + order.id + '/estado', 'PATCH', {
    ...devolucion,
    resolucion_cancelacion: 'RETENIDO',
  })
  assert.equal(result.resolucion_cancelacion, 'RETENIDO')
  assert.equal(result.turno_cancelacion_id, turn.id)
  assert.equal(result.abonos.length, 1)
  const current = await cashier('/turno')
  assert.equal(current.total_efectivo_esperado, 50000)
  assert.equal(current.devoluciones_pedidos, 0)
  const report = await admin('/reportes')
  assert.equal(report.resumen.ventas, 20000)
  assert.equal(report.resumen.anticipos_retenidos, 20000)
  assert.equal(report.pagos.EFECTIVO, 20000)
  assert.equal(report.resumen.ganancia_neta, 20000)
})

test('Una devolución en otra fecha revierte todos los abonos en efectivo y su costo proporcional', async (t) => {
  const { cashier, admin, db } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 50000 }, 201)
  const order = await cashier('/pedidos', 'POST', { ...encargo, costo_estimado: 30000 }, 201)
  await cashier('/pedidos/' + order.id + '/abonar', 'POST', { monto: 10000, metodo_pago: 'NEQUI' })
  db.prepare('UPDATE pedido_abonos SET fecha_hora=? WHERE pedido_id=?')
    .run('2024-03-02T12:00:00Z', order.id)
  await cashier('/pedidos/' + order.id + '/estado', 'PATCH', devolucion)
  const day = await admin('/reportes')
  assert.equal(day.resumen.ventas, -30000)
  assert.equal(day.resumen.costo_insumos, -15000)
  assert.equal(day.resumen.ganancia_neta, -15000)
  const full = await admin('/reportes?desde=2024-03-02')
  assert.equal(full.resumen.ventas, 0)
  assert.equal(full.resumen.costo_insumos, 0)
  assert.equal(full.pagos.NEQUI, 10000)
  assert.equal(full.pagos.EFECTIVO, -10000)
  assert.equal((await cashier('/turno')).total_efectivo_esperado, 40000)
})

test('El surtido pondera el costo y cada salida respeta el vencimiento de los lotes', async (t) => {
  const { admin, cashier, db } = await setup(t)
  const path = '/insumos/11/movimientos'
  const move = (tipo, cantidad, extra = {}) =>
    admin(path, 'POST', { tipo, cantidad, motivo: 'Prueba de lotes', ...extra })
  const lots = async () => {
    const { insumos } = await admin('/inventario')
    const supply = insumos.find((s) => s.id === 11)
    const { lotes_activos } = supply
    assert.equal(supply.stock_actual, lotes_activos.reduce((sum, l) => sum + l.cantidad_disponible, 0))
    assert.equal(supply.fecha_vencimiento, lotes_activos[0]?.fecha_vencimiento ?? null)
    return lotes_activos.map((l) => [l.fecha_vencimiento, l.cantidad_disponible])
  }
  await move('AJUSTE_MANUAL', -90)
  const later = '2032-07-15'
  const earlier = '2032-05-10'
  const first = await move('COMPRA_PROVEEDOR', 5, { costo_unitario: 1000, fecha_vencimiento: later })
  assert.equal(first.costo_unitario, 1000)
  const second = await move('COMPRA_PROVEEDOR', 2, { costo_unitario: 1600, fecha_vencimiento: earlier })
  assert.equal(second.costo_unitario, 1171.43)
  assert.equal(second.fecha_vencimiento, earlier)
  assert.deepEqual(
    db.prepare('SELECT costo_unitario FROM insumo_lotes WHERE insumo_id=11 AND cantidad_disponible>0 ORDER BY id').pluck().all(),
    [1000, 1600],
  )
  await move('AJUSTE_MANUAL', 2)
  await move('MERMA_DERRETIDO', 1)
  assert.deepEqual(await lots(), [[earlier, 1], [later, 5], [null, 2]])
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const order = mixedSale()
  order.items[0].sabores = [11, 11]
  const sale = await cashier('/ventas', 'POST', order, 201)
  assert.deepEqual(await lots(), [[later, 4], [null, 2]])
  await admin('/ventas/' + sale.id + '/anulacion', 'POST', { pin: adminPin, motivo: 'Corrección' })
  assert.deepEqual(await lots(), [[earlier, 1], [later, 5], [null, 2]])
  await move('AJUSTE_MANUAL', -6)
  assert.deepEqual(await lots(), [[null, 2]])
})

test('El pronóstico cuenta días con ventas de toda la tienda en horario colombiano', async (t) => {
  const { admin, cashier, db } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const sell = async (key, offset, hour, flavor) => {
    const day = new Date(Date.now() - (offset * 24 + 5) * 3600000).toISOString().slice(0, 10)
    const order = mixedSale()
    order.solicitud_id = key
    order.items[0].sabores = [flavor, flavor]
    const sale = await cashier('/ventas', 'POST', order, 201)
    db.prepare('UPDATE ventas SET fecha_hora=? WHERE id=?').run(day + 'T' + hour + ':00:00.000Z', sale.id)
    return sale.id
  }
  await sell('fuera-periodo', 14, '18', 11)
  await sell('primera-venta', 10, '23', 11)
  await sell('mismo-dia-local', 9, '04', 11)
  await sell('otro-sabor', 3, '15', 12)
  const cancelled = await sell('anulada', 1, '12', 11)
  await admin('/ventas/' + cancelled + '/anulacion', 'POST', { pin: adminPin, motivo: 'Error' })
  const { insumos } = await admin('/inventario')
  assert.equal(insumos.find((s) => s.id === 11).consumo_diario, 2)
  assert.equal(insumos.find((s) => s.id === 12).consumo_diario, 1)
})

test('Solo administración restaura copias válidas y puede recuperar el estado anterior', async (t) => {
  const { admin, cashier, db, dir } = await setup(t)
  const restore = '/respaldos/restaurar'
  await cashier('/respaldos', 'GET', undefined, 403)
  await cashier(restore, 'POST', { archivo: 'prueba.db' }, 403)
  const defaults = await admin('/respaldos')
  assert.deepEqual(defaults.respaldos, [])
  assert.equal(defaults.ruta_respaldos, defaultFolder())
  assert.equal(defaults.ruta_respaldos, join(dir, 'Documents', 'Respaldos_GelatoPOS'))
  for (const [ruta_respaldo, expected] of [
    ['C:\\Datos', false], ['E:\\Copias', true], [join(dir, 'OneDrive'), true], [dir, false],
  ]) {
    await admin('/configuracion', 'PUT', { ruta_respaldo })
    assert.equal((await admin('/respaldos')).es_ruta_externa_o_nube, expected)
  }
  const folder = join(dir, 'copias')
  await admin('/configuracion', 'PUT', { ruta_respaldo: folder, nombre_negocio: 'Original' })
  await cashier('/turno', 'POST', { base_inicial: 10000 }, 201)
  await cashier('/ventas', 'POST', mixedSale(), 201)
  const result = await admin('/configuracion/respaldo-ahora', 'POST', {})
  assert.equal(result.ok, true)
  const { respaldos, ruta_respaldos } = await admin('/respaldos')
  assert.equal(ruta_respaldos, folder)
  assert.equal(respaldos.length, 1)
  const { archivo } = respaldos[0]
  assert.equal(join(folder, archivo), result.ruta)
  await admin('/configuracion', 'PUT', { nombre_negocio: 'Actual' })
  await cashier('/ventas', 'POST', { ...mixedSale(), solicitud_id: 'otra-venta' }, 201)
  await admin(restore, 'POST', { archivo }, 401)
  await admin(restore, 'POST', { archivo, pin_admin: '7801' }, 401)
  await writeFile(join(folder, 'roto.db'), 'archivo corrupto')
  for (const name of ['../heladeria.db', '..\\heladeria.db', 'roto.db', 'nota.txt'])
    await admin(restore, 'POST', { archivo: name, pin_admin: adminPin }, 400)
  assert.equal((await admin('/configuracion')).nombre_negocio, 'Actual')
  const { respaldo_preventivo } = await admin(restore, 'POST', { archivo, pin_admin: adminPin })
  assert.match(respaldo_preventivo, /^pre-restore-\d{8}-\d{6}\.db$/)
  const previous = new Database(join(folder, respaldo_preventivo), { readonly: true })
  try {
    assert.equal(previous.pragma('integrity_check', { simple: true }), 'ok')
    assert.equal(previous.prepare('SELECT nombre_negocio FROM configuracion').pluck().get(), 'Actual')
    assert.equal(previous.prepare('SELECT count(*) FROM ventas').pluck().get(), 2)
  } finally {
    previous.close()
  }
  assert.equal(db.prepare('SELECT count(*) FROM sesiones').pluck().get(), 0)
  await admin('/inventario', 'GET', undefined, 401)
  await admin('/sesion', 'POST', { usuario_id: 1, pin: adminPin })
  assert.equal((await admin('/configuracion')).nombre_negocio, 'Original')
  assert.equal((await admin('/reportes')).resumen.ventas, 10000)
  await admin(restore, 'POST', { archivo: respaldo_preventivo, pin_admin: adminPin })
  assert.equal((await admin('/configuracion')).nombre_negocio, 'Actual')
  assert.equal(db.prepare('SELECT count(*) FROM ventas').pluck().get(), 2)
  assert.deepEqual(db.pragma('foreign_key_check'), [])
})

test('Restaurar una copia de versión 8 migra sus saldos sin cambiar el archivo original', async (t) => {
  const { admin, db, dir } = await setup(t)
  const archivo = 'anterior.db'
  const filename = join(dir, archivo)
  const legacy = openDatabase(filename)
  try {
    legacy.exec(`
      ALTER TABLE usuarios DROP COLUMN debe_cambiar_pin;
      ALTER TABLE movimientos_inventario DROP COLUMN faltante_en_lotes;
      DROP TABLE movimiento_lotes;
      DROP TABLE insumo_lotes;
      ALTER TABLE gastos_operativos DROP COLUMN fecha_anulacion;
      ALTER TABLE gastos_operativos DROP COLUMN anulado_por_id;
      ALTER TABLE gastos_operativos DROP COLUMN motivo_anulacion;
      ALTER TABLE gastos_operativos DROP COLUMN estado;
      UPDATE insumos SET stock_actual=43,costo_unitario=1350,fecha_vencimiento='2031-05-07' WHERE id=11;
      INSERT INTO gastos_operativos (usuario_id,categoria,concepto,monto,fecha_gasto,fecha_registro)
        VALUES (1,'OTROS','Gasto anterior',17000,'2026-02-01','2026-02-01T12:00:00Z');
      PRAGMA user_version = 8;
    `)
  } finally {
    legacy.close()
  }
  await admin('/configuracion', 'PUT', { ruta_respaldo: dir })
  await admin('/respaldos/restaurar', 'POST', { archivo, pin_admin: adminPin })
  assert.deepEqual(
    db.prepare('SELECT cantidad_disponible,costo_unitario,fecha_vencimiento FROM insumo_lotes WHERE insumo_id=11').get(),
    { cantidad_disponible: 43, costo_unitario: 1350, fecha_vencimiento: '2031-05-07' },
  )
  assert.equal(db.prepare('SELECT estado FROM gastos_operativos').pluck().get(), 'ACTIVO')
  const source = new Database(filename, { readonly: true })
  try {
    assert.equal(source.pragma('user_version', { simple: true }), 8)
  } finally {
    source.close()
  }
})

test('El PIN de fábrica bloquea la operación y se reemplaza solo en la sesión actual', async (t) => {
  const { admin, cashier, client, db } = await setup(t, { factory: true })
  const login = { usuario_id: 1, pin: '1234' }
  const other = client()
  await other('/sesion', 'POST', login)
  const user = await admin('/auth/login', 'POST', login)
  assert.equal(user.requiere_cambio_pin, true)
  assert.equal((await admin('/auth/me')).requiere_cambio_pin, true)
  assert.equal((await admin('/sesion')).requiere_cambio_pin, true)
  await admin('/inventario', 'GET', undefined, 403)
  await admin('/turno', 'POST', { base_inicial: 500 }, 403)
  await admin('/ventas', 'POST', mixedSale(), 403)
  await admin('/respaldos', 'GET', undefined, 403)
  await client()(changePinPath, 'POST', { nuevo_pin: adminPin }, 401)
  for (const nuevo_pin of ['1234', '0000', '123', 'abcd', '12345', 9876])
    await admin(changePinPath, 'POST', { nuevo_pin }, 400)
  assert.equal((await admin('/auth/me')).requiere_cambio_pin, true)
  const changed = await admin(changePinPath, 'POST', { nuevo_pin: adminPin })
  assert.equal(changed.requiere_cambio_pin, false)
  assert.equal(db.prepare('SELECT debe_cambiar_pin FROM usuarios WHERE id=1').pluck().get(), 0)
  await other('/auth/me', 'GET', undefined, 401)
  await admin(changePinPath, 'POST', { nuevo_pin: '9876' }, 409)
  await admin('/turno', 'POST', { base_inicial: 500 }, 201)
  await other('/auth/login', 'POST', login, 401)
  const returning = await other('/sesion', 'POST', { usuario_id: 1, pin: adminPin })
  assert.equal(returning.requiere_cambio_pin, false)
  const worker = await cashier('/sesion', 'POST', { usuario_id: 2, pin: '1111' })
  assert.equal(worker.requiere_cambio_pin, true)
  await cashier(changePinPath, 'POST', { nuevo_pin: '1111' }, 400)
})

test('Las devoluciones digitales afectan solo al medio original o al elegido', async (t) => {
  const { admin, cashier } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 5000 }, 201)
  const order = await cashier('/pedidos', 'POST', { ...encargo, metodo_pago: 'NEQUI' }, 201)
  assert.equal(order.metodo_devolucion_sugerido, 'NEQUI')
  assert.equal((await cashier('/turno')).total_nequi_esperado, 20000)
  const path = '/pedidos/' + order.id + '/estado'
  await cashier(path, 'PATCH', { ...devolucion, metodo_devolucion: 'OTRO' }, 400)
  const result = await cashier(path, 'PATCH', devolucion)
  assert.equal(result.abonos.at(-1).metodo_pago, 'NEQUI')
  assert.equal(result.abonos.at(-1).monto, -20000)
  const current = await cashier('/turno')
  assert.equal(current.total_nequi_esperado, 0)
  assert.equal(current.total_efectivo_esperado, 5000)
  const report = await admin('/reportes')
  assert.equal(report.pagos.NEQUI, 0)
  assert.equal(report.resumen.ventas, 0)
  assert.equal(report.resumen.digital, 0)

  const mixed = await cashier('/pedidos', 'POST', { ...encargo, metodo_pago: 'DAVIPLATA' }, 201)
  const updated = await cashier('/pedidos/' + mixed.id + '/abonar', 'POST', {
    monto: 30000, metodo_pago: 'NEQUI',
  })
  assert.equal(updated.metodo_devolucion_sugerido, 'NEQUI')
  await admin('/turno', 'POST', { base_inicial: 10000 }, 201)
  await admin('/pedidos/' + mixed.id + '/estado', 'PATCH', {
    ...devolucion, metodo_devolucion: 'TRANSFERENCIA',
  })
  const turn = await admin('/turno')
  assert.equal(turn.total_efectivo_esperado, 10000)
  assert.equal(turn.total_transferencia_esperado, -50000)
  const net = await admin('/reportes')
  assert.equal(net.pagos.TRANSFERENCIA, -50000)
  assert.equal(net.pagos.DAVIPLATA, 20000)
  assert.equal(net.pagos.NEQUI, 30000)
  assert.equal(net.resumen.ventas, 0)
  assert.match(String(await admin('/reportes/csv')), /TRANSFERENCIA","-50000/)
})

test('Una venta tolera lotes incompletos y la reconciliación corrige faltantes y excedentes', async (t) => {
  const { admin, cashier, db } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  db.exec(`UPDATE insumo_lotes SET cantidad_disponible=1 WHERE insumo_id=11;
    INSERT INTO insumo_lotes (insumo_id,cantidad_inicial,cantidad_disponible,costo_unitario,fecha_ingreso)
      VALUES (12,3,3,1200,'2030-01-01')`)
  const order = mixedSale()
  order.items[0].sabores = [11, 11]
  const sale = await cashier('/ventas', 'POST', order, 201)
  assert.equal(sale.desajuste_lotes, true)
  assert.equal(sale.faltante_en_lotes, 1)
  const items = async () => (await admin('/inventario')).insumos
  const inventory = await items()
  const supply = inventory.find((row) => row.id === 11)
  assert.equal(supply.stock_actual, 88)
  assert.equal(supply.desajuste_lotes, true)
  assert.deepEqual(supply.lotes_activos, [])
  assert.equal(inventory.find((row) => row.id === 12).desajuste_lotes, true)
  const reconcile = '/inventario/reconciliar-lotes'
  await cashier(reconcile, 'POST', {}, 403)
  assert.equal((await admin(reconcile, 'POST', {})).reconciliados, 2)
  assert.equal((await admin(reconcile, 'POST', {})).reconciliados, 0)
  const fixed = await items()
  assert.equal(fixed.some((row) => row.desajuste_lotes), false)
  assert.equal(fixed.find((row) => row.id === 11).lotes_activos[0].fecha_vencimiento, null)
  assert.deepEqual(fixed.find((row) => row.id === 12).lotes_activos.map((l) => l.cantidad_disponible), [69, 3])
  const retry = await cashier('/ventas', 'POST', order, 201)
  assert.equal(retry.id, sale.id)
  assert.equal(retry.faltante_en_lotes, 1)
  await admin('/ventas/' + sale.id + '/anulacion', 'POST', { pin: adminPin, motivo: 'Error' })
  const restored = (await items()).find((row) => row.id === 11)
  assert.equal(restored.stock_actual, 90)
  assert.equal(restored.diferencia_lotes, 0)
  await admin('/insumos/11/movimientos', 'POST', {
    tipo: 'AJUSTE_MANUAL', cantidad: -90, motivo: 'Agotado',
  })
  await cashier('/ventas', 'POST', { ...order, solicitud_id: 'stock-agotado' }, 409)
})

test('La carpeta predeterminada permite guardar y restaurar todas las tablas, incluso nuevas', async (t) => {
  const { admin, cashier, db } = await setup(t)
  db.exec(`CREATE TABLE auditoria_extra (id INTEGER PRIMARY KEY, venta_id INTEGER REFERENCES ventas(id))`)
  await cashier('/turno', 'POST', { base_inicial: 1000 }, 201)
  const sale = await cashier('/ventas', 'POST', mixedSale(), 201)
  db.prepare('INSERT INTO auditoria_extra VALUES (1,?)').run(sale.id)
  const backup = await admin('/configuracion/respaldo-ahora', 'POST', {})
  const list = await admin('/respaldos')
  assert.equal(list.ruta_respaldos, defaultFolder())
  const archivo = list.respaldos[0].archivo
  assert.equal(backup.ruta, join(defaultFolder(), archivo))
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").pluck().all()
  const rows = (conn, name) => conn.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()
  const copy = new Database(backup.ruta, { readonly: true })
  const expected = new Map(tables.map((name) => [name, rows(copy, name)]))
  copy.close()
  db.exec('DELETE FROM auditoria_extra')
  await cashier('/ventas', 'POST', { ...mixedSale(), solicitud_id: 'otra' }, 201)
  const badPath = join(defaultFolder(), 'incompleta.db')
  await db.backup(badPath)
  const incomplete = new Database(badPath)
  incomplete.exec('DROP TABLE auditoria_extra')
  incomplete.close()
  const path = '/respaldos/restaurar'
  await admin(path, 'POST', { archivo: 'incompleta.db', pin_admin: adminPin }, 400)
  assert.equal(rows(db, 'ventas').length, 2)
  await admin(path, 'POST', { archivo, pin_admin: adminPin })
  for (const [name, saved] of expected)
    assert.deepEqual(rows(db, name), name === 'sesiones' ? [] : saved, name)
})

test('Restaurar comparte el bloqueo por intentos de PIN con las cancelaciones', async (t) => {
  const { admin, cashier } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const order = await cashier('/pedidos', 'POST', encargo, 201)
  await admin('/configuracion/respaldo-ahora', 'POST', {})
  const { archivo } = (await admin('/respaldos')).respaldos[0]
  for (let attempt = 0; attempt < 5; attempt++)
    await admin('/respaldos/restaurar', 'POST', { archivo, pin_admin: '0987' }, 401)
  await admin('/respaldos/restaurar', 'POST', { archivo, pin_admin: adminPin }, 429)
  await cashier('/pedidos/' + order.id + '/estado', 'PATCH', devolucion, 429)
})

test('Migrar desde la versión 10 conserva abonos y PIN personalizados y detecta los de fábrica', async (t) => {
  const { admin, cashier, db, dir } = await setup(t)
  await cashier('/turno', 'POST', { base_inicial: 0 }, 201)
  const order = await cashier('/pedidos', 'POST', encargo, 201)
  await cashier('/pedidos/' + order.id + '/estado', 'PATCH', devolucion)
  await admin('/usuarios', 'POST', { nombre: 'Temporal', rol: 'CAJERO', activo: true, pin: '0000' }, 201)
  const filename = join(dir, 'version10.db')
  await db.backup(filename)
  const old = new Database(filename)
  old.exec(`
    ALTER TABLE usuarios DROP COLUMN debe_cambiar_pin;
    ALTER TABLE movimientos_inventario DROP COLUMN faltante_en_lotes;
    PRAGMA user_version=10;
  `)
  old.close()
  const migrated = openDatabase(filename)
  try {
    const payments = 'SELECT * FROM pedido_abonos ORDER BY id'
    assert.deepEqual(migrated.prepare(payments).all(), db.prepare(payments).all())
    assert.deepEqual(migrated.prepare('SELECT debe_cambiar_pin FROM usuarios ORDER BY id').pluck().all(),
      [0, 0, 1, 1])
    assert.deepEqual(migrated.pragma('foreign_key_check'), [])
  } finally {
    migrated.close()
  }
})
