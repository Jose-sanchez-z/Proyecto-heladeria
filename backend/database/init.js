import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { seed } from './seed.js'

export function hashPin(pin) {
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + scryptSync(pin, salt, 32).toString('hex')
}

export function verifyPin(pin, hash) {
  const [salt, digest] = hash.split(':')
  if (!salt || !/^[0-9a-f]{64}$/i.test(digest ?? '')) return false
  return timingSafeEqual(Buffer.from(digest, 'hex'), scryptSync(pin, salt, 32))
}

const migrations = [
  `
  CREATE TABLE usuarios (
    id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, rol TEXT NOT NULL CHECK(rol IN ('ADMIN','CAJERO')),
    pin_hash TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0,1))
  );
  CREATE TABLE insumos (
    id INTEGER PRIMARY KEY, nombre TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK(tipo IN ('PRODUCTO_CERRADO','MATERIA_PRIMA','SABOR_HELADO')),
    unidad_medida TEXT NOT NULL CHECK(unidad_medida IN ('UNIDAD','BOLAS','GRAMOS','PORCION')),
    stock_actual REAL NOT NULL DEFAULT 0 CHECK(stock_actual >= 0),
    stock_minimo REAL NOT NULL CHECK(stock_minimo >= 0),
    costo_unitario REAL NOT NULL CHECK(costo_unitario >= 0), color_hex TEXT,
    activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0,1))
  );
  CREATE TABLE productos (
    id INTEGER PRIMARY KEY, nombre TEXT NOT NULL,
    categoria TEXT NOT NULL CHECK(categoria IN ('CONOS','COPAS','PALETAS','MALTEADAS','BEBIDAS','ADICIONES')),
    precio_venta REAL NOT NULL CHECK(precio_venta >= 0),
    tipo_venta TEXT NOT NULL CHECK(tipo_venta IN ('DIRECTO','ARMADO')),
    requiere_sabores INTEGER NOT NULL DEFAULT 0 CHECK(requiere_sabores BETWEEN 0 AND 12),
    permite_toppings INTEGER NOT NULL DEFAULT 0 CHECK(permite_toppings IN (0,1)),
    imagen_icono TEXT, activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0,1))
  );
  CREATE TABLE producto_recetas (
    id INTEGER PRIMARY KEY, producto_id INTEGER NOT NULL REFERENCES productos(id),
    insumo_id INTEGER NOT NULL REFERENCES insumos(id),
    cantidad_descuento REAL NOT NULL CHECK(cantidad_descuento > 0), UNIQUE(producto_id, insumo_id)
  );
  CREATE TABLE turnos_caja (
    id INTEGER PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    fecha_apertura TEXT NOT NULL, fecha_cierre TEXT, base_inicial REAL NOT NULL CHECK(base_inicial >= 0),
    total_efectivo_esperado REAL NOT NULL DEFAULT 0, total_nequi_esperado REAL NOT NULL DEFAULT 0,
    total_daviplata_esperado REAL NOT NULL DEFAULT 0, total_transferencia_esperado REAL NOT NULL DEFAULT 0,
    efectivo_real_contado REAL, diferencia REAL, estado TEXT NOT NULL CHECK(estado IN ('ABIERTO','CERRADO')),
    observaciones TEXT
  );
  CREATE UNIQUE INDEX turno_abierto_usuario ON turnos_caja(usuario_id) WHERE estado = 'ABIERTO';
  CREATE TABLE ventas (
    id INTEGER PRIMARY KEY, turno_id INTEGER NOT NULL REFERENCES turnos_caja(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id), fecha_hora TEXT NOT NULL,
    subtotal REAL NOT NULL, descuento REAL NOT NULL, total REAL NOT NULL,
    estado TEXT NOT NULL CHECK(estado IN ('COMPLETADA','ANULADA')), motivo_anulacion TEXT,
    costo_insumos REAL NOT NULL, solicitud_id TEXT NOT NULL, efectivo_recibido REAL NOT NULL,
    anulada_por INTEGER REFERENCES usuarios(id), fecha_anulacion TEXT,
    UNIQUE(usuario_id, solicitud_id)
  );
  CREATE INDEX ventas_fecha ON ventas(fecha_hora);
  CREATE INDEX ventas_turno ON ventas(turno_id);
  CREATE TABLE venta_detalles (
    id INTEGER PRIMARY KEY, venta_id INTEGER NOT NULL REFERENCES ventas(id),
    producto_id INTEGER NOT NULL REFERENCES productos(id), nombre_producto TEXT NOT NULL,
    cantidad INTEGER NOT NULL CHECK(cantidad > 0), precio_unitario REAL NOT NULL, subtotal REAL NOT NULL,
    detalle_personalizacion TEXT NOT NULL
  );
  CREATE INDEX detalles_venta ON venta_detalles(venta_id);
  CREATE TABLE venta_pagos (
    id INTEGER PRIMARY KEY, venta_id INTEGER NOT NULL REFERENCES ventas(id),
    metodo TEXT NOT NULL CHECK(metodo IN ('EFECTIVO','NEQUI','DAVIPLATA','TRANSFERENCIA')),
    monto REAL NOT NULL CHECK(monto > 0), referencia TEXT
  );
  CREATE INDEX pagos_venta ON venta_pagos(venta_id);
  CREATE TABLE movimientos_caja (
    id INTEGER PRIMARY KEY, turno_id INTEGER NOT NULL REFERENCES turnos_caja(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    tipo TEXT NOT NULL CHECK(tipo IN ('GASTO','INGRESO_EXTRA')),
    concepto TEXT NOT NULL, monto REAL NOT NULL CHECK(monto > 0), fecha_hora TEXT NOT NULL
  );
  CREATE INDEX movimientos_turno ON movimientos_caja(turno_id);
  CREATE TABLE movimientos_inventario (
    id INTEGER PRIMARY KEY, insumo_id INTEGER NOT NULL REFERENCES insumos(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id), venta_id INTEGER REFERENCES ventas(id),
    tipo TEXT NOT NULL CHECK(tipo IN ('COMPRA_PROVEEDOR','VENTA','MERMA_DERRETIDO','AJUSTE_MANUAL')),
    cantidad REAL NOT NULL CHECK(cantidad != 0), motivo TEXT NOT NULL, fecha_hora TEXT NOT NULL
  );
  CREATE INDEX inventario_venta ON movimientos_inventario(venta_id);
  CREATE TABLE sesiones (
    token_hash TEXT PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    vence INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE configuracion (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    nombre_negocio TEXT NOT NULL DEFAULT 'Gelato POS',
    eslogan TEXT DEFAULT 'Punto de venta',
    nit TEXT DEFAULT '',
    telefono TEXT DEFAULT '',
    direccion TEXT DEFAULT '',
    mensaje_recibo TEXT DEFAULT '¡Gracias por endulzar tu día!',
    logo_base64 TEXT DEFAULT NULL
  );
  INSERT INTO configuracion (id) VALUES (1);
  `,
  `
  CREATE TABLE productos_nuevo (
    id INTEGER PRIMARY KEY, nombre TEXT NOT NULL,
    categoria TEXT NOT NULL CHECK(categoria IN ('CONOS','COPAS','PALETAS','MALTEADAS','BEBIDAS','ADICIONES','COMBOS')),
    precio_venta REAL NOT NULL CHECK(precio_venta >= 0),
    tipo_venta TEXT NOT NULL CHECK(tipo_venta IN ('DIRECTO','ARMADO')),
    requiere_sabores INTEGER NOT NULL DEFAULT 0 CHECK(requiere_sabores BETWEEN 0 AND 12),
    permite_toppings INTEGER NOT NULL DEFAULT 0 CHECK(permite_toppings IN (0,1)),
    imagen_icono TEXT, activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0,1))
  );
  INSERT INTO productos_nuevo SELECT * FROM productos;
  DROP TABLE productos;
  ALTER TABLE productos_nuevo RENAME TO productos;
  CREATE TABLE promociones (
    id INTEGER PRIMARY KEY,
    nombre TEXT NOT NULL,
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    tipo TEXT NOT NULL CHECK(tipo IN ('PORCENTAJE','PRECIO_FIJO','DOS_POR_UNO')),
    valor REAL NOT NULL CHECK(valor >= 0),
    dias_semana TEXT NOT NULL DEFAULT 'TODOS',
    hora_inicio TEXT,
    hora_fin TEXT,
    activa INTEGER NOT NULL DEFAULT 1 CHECK(activa IN (0,1))
  );
  CREATE INDEX promociones_producto ON promociones(producto_id);
  `,
  `
  ALTER TABLE configuracion ADD COLUMN ruta_respaldo TEXT DEFAULT '';
  ALTER TABLE configuracion ADD COLUMN respaldo_auto_cierre INTEGER NOT NULL DEFAULT 1 CHECK(respaldo_auto_cierre IN (0, 1));
  ALTER TABLE configuracion ADD COLUMN ultimo_respaldo_fecha TEXT DEFAULT NULL;
  ALTER TABLE configuracion ADD COLUMN ultimo_respaldo_estado TEXT DEFAULT NULL;
  `,
  `
  ALTER TABLE movimientos_caja ADD COLUMN categoria TEXT NOT NULL DEFAULT 'INSUMOS_MENORES';
  CREATE TABLE gastos_operativos (
    id INTEGER PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    categoria TEXT NOT NULL CHECK(categoria IN ('ARRIENDO','SERVICIOS','NOMINA','INSUMOS_MENORES','MANTENIMIENTO','MARKETING','OTROS')),
    concepto TEXT NOT NULL,
    monto REAL NOT NULL CHECK(monto > 0),
    metodo_pago TEXT NOT NULL DEFAULT 'TRANSFERENCIA' CHECK(metodo_pago IN ('EFECTIVO_PROPIO','NEQUI','DAVIPLATA','TRANSFERENCIA','TARJETA')),
    fecha_gasto TEXT NOT NULL,
    fecha_registro TEXT NOT NULL
  );
  CREATE INDEX gastos_operativos_fecha ON gastos_operativos(fecha_gasto);
  `,
  `
  ALTER TABLE insumos ADD COLUMN fecha_vencimiento TEXT DEFAULT NULL;
  ALTER TABLE movimientos_inventario ADD COLUMN causa_merma TEXT DEFAULT NULL;
  ALTER TABLE movimientos_inventario ADD COLUMN costo_total REAL NOT NULL DEFAULT 0;
  `,
  `
  CREATE TABLE pedidos_encargos (
    id INTEGER PRIMARY KEY,
    turno_creacion_id INTEGER NOT NULL REFERENCES turnos_caja(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    cliente_nombre TEXT NOT NULL,
    cliente_telefono TEXT NOT NULL DEFAULT '',
    descripcion_pedido TEXT NOT NULL,
    fecha_entrega TEXT NOT NULL,
    hora_entrega TEXT NOT NULL DEFAULT '15:00',
    total_pedido REAL NOT NULL CHECK(total_pedido > 0),
    total_abonado REAL NOT NULL DEFAULT 0 CHECK(total_abonado >= 0),
    saldo_pendiente REAL NOT NULL CHECK(saldo_pendiente >= 0),
    estado TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK(estado IN ('PENDIENTE','LISTO','ENTREGADO','CANCELADO')),
    notas TEXT DEFAULT '',
    fecha_creacion TEXT NOT NULL,
    fecha_entrega_real TEXT DEFAULT NULL
  );
  CREATE INDEX pedidos_fecha ON pedidos_encargos(fecha_entrega);
  CREATE TABLE pedido_abonos (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos_encargos(id),
    turno_id INTEGER NOT NULL REFERENCES turnos_caja(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    monto REAL NOT NULL CHECK(monto > 0),
    metodo_pago TEXT NOT NULL CHECK(metodo_pago IN ('EFECTIVO','NEQUI','DAVIPLATA','TRANSFERENCIA')),
    tipo_pago TEXT NOT NULL CHECK(tipo_pago IN ('ANTICIPO','ABONO','SALDO_ENTREGA')),
    fecha_hora TEXT NOT NULL
  );
  CREATE INDEX abonos_pedido ON pedido_abonos(pedido_id);
  CREATE INDEX abonos_turno ON pedido_abonos(turno_id);
  `,
  `
  ALTER TABLE pedidos_encargos ADD COLUMN costo_estimado REAL NOT NULL DEFAULT 0 CHECK(costo_estimado >= 0);
  ALTER TABLE pedidos_encargos ADD COLUMN resolucion_cancelacion TEXT DEFAULT NULL
    CHECK(resolucion_cancelacion IN ('DEVUELTO','RETENIDO'));
  ALTER TABLE pedidos_encargos ADD COLUMN turno_cancelacion_id INTEGER DEFAULT NULL REFERENCES turnos_caja(id);

  -- SQLite exige reconstruir la tabla para permitir devoluciones en las restricciones de monto y tipo.
  CREATE TABLE pedido_abonos_nuevo (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos_encargos(id),
    turno_id INTEGER NOT NULL REFERENCES turnos_caja(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    monto REAL NOT NULL,
    metodo_pago TEXT NOT NULL CHECK(metodo_pago IN ('EFECTIVO','NEQUI','DAVIPLATA','TRANSFERENCIA')),
    tipo_pago TEXT NOT NULL,
    fecha_hora TEXT NOT NULL,
    CHECK (
      (tipo_pago IN ('ANTICIPO','ABONO','SALDO_ENTREGA') AND monto > 0)
      OR (tipo_pago='DEVOLUCION_CANCELACION' AND monto < 0 AND metodo_pago='EFECTIVO')
    )
  );
  INSERT INTO pedido_abonos_nuevo (id,pedido_id,turno_id,usuario_id,monto,metodo_pago,tipo_pago,fecha_hora)
    SELECT id,pedido_id,turno_id,usuario_id,monto,metodo_pago,tipo_pago,fecha_hora FROM pedido_abonos;
  DROP TABLE pedido_abonos;
  ALTER TABLE pedido_abonos_nuevo RENAME TO pedido_abonos;
  CREATE INDEX abonos_pedido ON pedido_abonos(pedido_id);
  CREATE INDEX abonos_turno ON pedido_abonos(turno_id);
  CREATE UNIQUE INDEX devolucion_por_pedido ON pedido_abonos(pedido_id)
    WHERE tipo_pago='DEVOLUCION_CANCELACION';
  `,
  null, // Índice 8 reservado. Esta rama pasa de la versión 8 a la 10.
  `
  CREATE TABLE insumo_lotes (
    id INTEGER PRIMARY KEY,
    insumo_id INTEGER NOT NULL REFERENCES insumos(id),
    cantidad_inicial REAL NOT NULL CHECK(cantidad_inicial > 0),
    cantidad_disponible REAL NOT NULL CHECK(cantidad_disponible >= 0),
    costo_unitario REAL NOT NULL CHECK(costo_unitario >= 0),
    fecha_vencimiento TEXT DEFAULT NULL,
    fecha_ingreso TEXT NOT NULL
  );
  CREATE INDEX lotes_activos ON insumo_lotes(insumo_id,fecha_vencimiento,id)
    WHERE cantidad_disponible > 0;
  INSERT INTO insumo_lotes
    (insumo_id,cantidad_inicial,cantidad_disponible,costo_unitario,fecha_vencimiento,fecha_ingreso)
    SELECT id,stock_actual,stock_actual,costo_unitario,fecha_vencimiento,strftime('%Y-%m-%dT%H:%M:%fZ','now')
    FROM insumos WHERE stock_actual > 0;

  CREATE TABLE movimiento_lotes (
    movimiento_id INTEGER NOT NULL REFERENCES movimientos_inventario(id),
    lote_id INTEGER NOT NULL REFERENCES insumo_lotes(id),
    cantidad REAL NOT NULL CHECK(cantidad > 0),
    PRIMARY KEY (movimiento_id,lote_id)
  );

  ALTER TABLE gastos_operativos ADD COLUMN estado TEXT NOT NULL DEFAULT 'ACTIVO'
    CHECK(estado IN ('ACTIVO','ANULADO'));
  ALTER TABLE gastos_operativos ADD COLUMN motivo_anulacion TEXT DEFAULT NULL;
  ALTER TABLE gastos_operativos ADD COLUMN anulado_por_id INTEGER DEFAULT NULL REFERENCES usuarios(id);
  ALTER TABLE gastos_operativos ADD COLUMN fecha_anulacion TEXT DEFAULT NULL;
  `,
  `
  ALTER TABLE usuarios ADD COLUMN debe_cambiar_pin INTEGER NOT NULL DEFAULT 0
    CHECK(debe_cambiar_pin IN (0,1));
  ALTER TABLE movimientos_inventario ADD COLUMN faltante_en_lotes REAL
    CHECK(faltante_en_lotes >= 0);

  CREATE TABLE pedido_abonos_nuevo (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL REFERENCES pedidos_encargos(id),
    turno_id INTEGER NOT NULL REFERENCES turnos_caja(id),
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    monto REAL NOT NULL,
    metodo_pago TEXT NOT NULL CHECK(metodo_pago IN ('EFECTIVO','NEQUI','DAVIPLATA','TRANSFERENCIA')),
    tipo_pago TEXT NOT NULL,
    fecha_hora TEXT NOT NULL,
    CHECK (
      (tipo_pago IN ('ANTICIPO','ABONO','SALDO_ENTREGA') AND monto > 0)
      OR (tipo_pago='DEVOLUCION_CANCELACION' AND monto < 0)
    )
  );
  INSERT INTO pedido_abonos_nuevo (id,pedido_id,turno_id,usuario_id,monto,metodo_pago,tipo_pago,fecha_hora)
    SELECT id,pedido_id,turno_id,usuario_id,monto,metodo_pago,tipo_pago,fecha_hora FROM pedido_abonos;
  DROP TABLE pedido_abonos;
  ALTER TABLE pedido_abonos_nuevo RENAME TO pedido_abonos;
  CREATE INDEX abonos_pedido ON pedido_abonos(pedido_id);
  CREATE INDEX abonos_turno ON pedido_abonos(turno_id);
  CREATE UNIQUE INDEX devolucion_por_pedido ON pedido_abonos(pedido_id)
    WHERE tipo_pago='DEVOLUCION_CANCELACION';
  `,
]

// Se ejecuta una vez al migrar, también después de sembrar una instalación nueva.
function markFactoryPins(db) {
  const mark = db.prepare('UPDATE usuarios SET debe_cambiar_pin=1 WHERE id=?')
  for (const user of db.prepare('SELECT id,pin_hash FROM usuarios').all()) {
    const defaults = ['1234', '0000']
    if (user.id === 2) defaults.unshift('1111')
    if (user.id === 3) defaults.unshift('2222')
    if (defaults.some((value) => verifyPin(value, user.pin_hash))) mark.run(user.id)
  }
  db.exec('DELETE FROM sesiones WHERE usuario_id IN (SELECT id FROM usuarios WHERE debe_cambiar_pin=1)')
}

export function openDatabase(filename = process.env.GELATO_DB || resolve('data/heladeria.db')) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true })
  const db = new Database(filename)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = OFF')
    db.transaction(() => {
      const version = db.pragma('user_version', { simple: true })
      if (version > migrations.length)
        throw new Error('La base de datos pertenece a una versión más reciente.')
      for (const [index, sql] of migrations.entries()) {
        if (index < version || sql === null) continue
        db.exec(sql)
        if (index === 0) seed(db, hashPin)
        if (index === 10) markFactoryPins(db)
        db.pragma(`user_version = ${index + 1}`)
      }
    }).immediate()
    db.pragma('foreign_keys = ON')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const db = openDatabase()
  console.log('Base de datos Gelato POS inicializada.')
  db.close()
}
