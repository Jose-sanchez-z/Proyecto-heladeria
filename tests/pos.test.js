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
