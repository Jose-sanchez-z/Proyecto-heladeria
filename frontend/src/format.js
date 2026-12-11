const number = new Intl.NumberFormat('es-CO', { useGrouping: 'always', maximumFractionDigits: 3 })
export const quantity = (n) => number.format(n)
export const cop = (n) => (n < 0 ? '−$ ' + number.format(-n) : '$ ' + number.format(n ?? 0))
export const dateTime = (n) =>
  n
    ? new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'America/Bogota',
      }).format(new Date(n))
    : '—'
export const dateOnly = (n) =>
  n
    ? new Intl.DateTimeFormat('es-CO', {
        dateStyle: 'medium',
        timeZone: 'America/Bogota',
      }).format(new Date(n + 'T12:00:00Z'))
    : '—'
export function promotionSaving(promotion, base, quantity) {
  if (!promotion || quantity <= 0) return 0
  let saving = 0
  if (promotion.tipo === 'DOS_POR_UNO') saving = Math.floor(quantity / 2) * base
  else if (promotion.tipo === 'PORCENTAJE')
    saving = Math.round(base * (promotion.valor / 100)) * quantity
  else if (promotion.tipo === 'PRECIO_FIJO' && promotion.valor < base)
    saving = (base - promotion.valor) * quantity
  return Math.max(0, Math.min(Math.round(saving), base * quantity))
}
export function promotionSavings(items) {
  const groups = new Map()
  const savings = items.map(() => 0)
  items.forEach((item, index) => {
    if (!item.promotion) return
    const group = groups.get(item.id) ?? {
      indexes: [],
      promotion: item.promotion,
      base: item.base,
    }
    group.indexes.push(index)
    groups.set(item.id, group)
  })
  for (const group of groups.values()) {
    let previous = 0
    let quantity = 0
    for (const index of group.indexes) {
      quantity += items[index].qty
      const current = promotionSaving(group.promotion, group.base, quantity)
      savings[index] = current - previous
      previous = current
    }
  }
  return savings
}
export const promotionTypes = {
  PORCENTAJE: 'Porcentaje',
  PRECIO_FIJO: 'Precio fijo',
  DOS_POR_UNO: 'Dos por uno',
}
export const weekdays = [
  [1, 'Lunes'],
  [2, 'Martes'],
  [3, 'Miércoles'],
  [4, 'Jueves'],
  [5, 'Viernes'],
  [6, 'Sábado'],
  [0, 'Domingo'],
]
export const categories = [
  ['TODOS', 'Todos'],
  ['CONOS', 'Conos'],
  ['COPAS', 'Copas'],
  ['PALETAS', 'Paletas'],
  ['MALTEADAS', 'Malteadas'],
  ['BEBIDAS', 'Bebidas'],
  ['ADICIONES', 'Adiciones'],
  ['COMBOS', 'Combos'],
]
export const payments = {
  EFECTIVO: 'Efectivo',
  NEQUI: 'Nequi',
  DAVIPLATA: 'Daviplata',
  TRANSFERENCIA: 'Transferencia',
}
export const expenseCategories = {
  ARRIENDO: 'Arriendo',
  SERVICIOS: 'Servicios públicos (Luz/Agua/Internet)',
  NOMINA: 'Nómina y pagos a empleados',
  INSUMOS_MENORES: 'Insumos menores / Hielo / Aseo',
  MANTENIMIENTO: 'Mantenimiento y equipos',
  MARKETING: 'Publicidad y empaques',
  OTROS: 'Otros gastos',
}
export const operatingPaymentMethods = {
  TRANSFERENCIA: 'Transferencia',
  NEQUI: 'Nequi',
  DAVIPLATA: 'Daviplata',
  TARJETA: 'Tarjeta',
  EFECTIVO_PROPIO: 'Efectivo propio',
}
export const units = { UNIDAD: 'unidades', BOLAS: 'bolas', GRAMOS: 'gramos', PORCION: 'porciones' }
export const supplyTypes = {
  MATERIA_PRIMA: 'Materia prima',
  SABOR_HELADO: 'Sabor de helado',
  PRODUCTO_CERRADO: 'Producto cerrado',
}
export const movementNames = {
  COMPRA_PROVEEDOR: 'Surtido',
  VENTA: 'Venta',
  MERMA_DERRETIDO: 'Merma',
  AJUSTE_MANUAL: 'Ajuste',
  GASTO: 'Gasto',
  INGRESO_EXTRA: 'Ingreso extra',
}
export const wasteCauses = {
  DERRETIDO: 'Helado derretido',
  VENCIDO: 'Producto vencido',
  ROTO_ACCIDENTE: 'Cono/envase roto',
  CORTESIA: 'Cortesía/degustación',
  OTRO: 'Otro',
}
export const pictures = [
  ['cono-sencillo', 'Cono sencillo'],
  ['cono-doble', 'Cono doble'],
  ['copa-helado', 'Copa de helado'],
  ['paleta-chocolate', 'Paleta de chocolate'],
  ['malteada', 'Malteada'],
  ['paleta-maracuya', 'Paleta de maracuyá'],
  ['limonada', 'Limonada'],
  ['chispas', 'Chispas'],
  ['copa-triple', 'Copa triple'],
]
export function searchKey(value) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}
