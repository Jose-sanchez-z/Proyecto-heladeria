export function seed(db, hashPin) {
  const users = db.prepare('INSERT INTO usuarios (nombre,rol,pin_hash) VALUES (?,?,?)')
  for (const [name, role, pin] of [
    ['Dueña', 'ADMIN', '1234'],
    ['Empleado 1', 'CAJERO', '1111'],
    ['Empleado 2', 'CAJERO', '2222'],
  ])
    users.run(name, role, hashPin(pin))

  const supply = db.prepare(`INSERT INTO insumos
    (nombre,tipo,unidad_medida,stock_actual,stock_minimo,costo_unitario,color_hex) VALUES (?,?,?,?,?,?,?)`)
  for (const args of [
    ['Cono de galleta', 'MATERIA_PRIMA', 'UNIDAD', 120, 20, 390, null],
    ['Servilleta', 'MATERIA_PRIMA', 'UNIDAD', 200, 30, 40, null],
    ['Copa y cuchara', 'MATERIA_PRIMA', 'UNIDAD', 75, 12, 550, null],
    ['Paleta de chocolate', 'PRODUCTO_CERRADO', 'UNIDAD', 28, 6, 2100, null],
    ['Vaso para malteada', 'MATERIA_PRIMA', 'UNIDAD', 48, 10, 480, null],
    ['Leche entera', 'MATERIA_PRIMA', 'PORCION', 32, 8, 1050, null],
    ['Paleta de maracuyá', 'PRODUCTO_CERRADO', 'UNIDAD', 24, 6, 1650, null],
    ['Limonada de hierbabuena', 'PRODUCTO_CERRADO', 'UNIDAD', 21, 5, 2250, null],
    ['Chispas de colores', 'MATERIA_PRIMA', 'PORCION', 35, 8, 280, null],
    ['Trozos de brownie', 'MATERIA_PRIMA', 'PORCION', 25, 6, 560, null],
  ])
    supply.run(...args)
  for (const [name, stock, cost, color] of [
    ['Vainilla', 90, 950, '#F2DCA5'],
    ['Fresa', 72, 1100, '#F0A4BC'],
    ['Chocolate', 64, 1200, '#AD785C'],
    ['Ron con pasas', 38, 1240, '#D8B99F'],
    ['Arequipe', 54, 1160, '#D8945D'],
    ['Maracuyá', 41, 1080, '#F5CB64'],
    ['Chicle', 45, 980, '#9FD8EF'],
    ['Brownie', 35, 1320, '#A68572'],
    ['Pistacho', 42, 1530, '#B6C99C'],
  ])
    supply.run(name, 'SABOR_HELADO', 'BOLAS', stock, 8, cost, color)

  const product = db.prepare(`INSERT INTO productos
    (nombre,categoria,precio_venta,tipo_venta,requiere_sabores,permite_toppings,imagen_icono) VALUES (?,?,?,?,?,?,?)`)
  const recipe = db.prepare(
    'INSERT INTO producto_recetas (producto_id,insumo_id,cantidad_descuento) VALUES (?,?,?)',
  )
  for (const [name, category, price, scoops, image, items] of [
    [
      'Cono sencillo',
      'CONOS',
      5500,
      1,
      'cono-sencillo',
      [
        [1, 1],
        [2, 1],
      ],
    ],
    [
      'Cono doble',
      'CONOS',
      8500,
      2,
      'cono-doble',
      [
        [1, 1],
        [2, 1],
      ],
    ],
    [
      'Copa de helado',
      'COPAS',
      10500,
      2,
      'copa-helado',
      [
        [3, 1],
        [2, 1],
      ],
    ],
    [
      'Paleta de chocolate',
      'PALETAS',
      6500,
      0,
      'paleta-chocolate',
      [
        [4, 1],
        [2, 1],
      ],
    ],
    [
      'Malteada de helado',
      'MALTEADAS',
      13500,
      2,
      'malteada',
      [
        [5, 1],
        [6, 1],
        [2, 1],
      ],
    ],
    [
      'Paleta de maracuyá',
      'PALETAS',
      6000,
      0,
      'paleta-maracuya',
      [
        [7, 1],
        [2, 1],
      ],
    ],
    ['Limonada de hierbabuena', 'BEBIDAS', 7500, 0, 'limonada', [[8, 1]]],
    ['Chispas de colores', 'ADICIONES', 1500, 0, 'chispas', [[9, 1]]],
    [
      'Copa triple',
      'COPAS',
      14500,
      3,
      'copa-triple',
      [
        [3, 1],
        [2, 1],
      ],
    ],
    ['Trozos de brownie', 'ADICIONES', 2500, 0, null, [[10, 1]]],
  ]) {
    const { lastInsertRowid } = product.run(
      name,
      category,
      price,
      scoops ? 'ARMADO' : 'DIRECTO',
      scoops,
      Boolean(scoops) ? 1 : 0,
      image,
    )
    for (const [supplyId, quantity] of items) recipe.run(lastInsertRowid, supplyId, quantity)
  }
  db.prepare(
    `INSERT INTO movimientos_inventario (insumo_id,usuario_id,tipo,cantidad,motivo,fecha_hora)
    SELECT id,1,'AJUSTE_MANUAL',stock_actual,'Inventario inicial',? FROM insumos`,
  ).run(new Date().toISOString())
}
