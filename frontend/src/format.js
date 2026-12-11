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
export const categories = [
  ['TODOS', 'Todos'],
  ['CONOS', 'Conos'],
  ['COPAS', 'Copas'],
  ['PALETAS', 'Paletas'],
  ['MALTEADAS', 'Malteadas'],
  ['BEBIDAS', 'Bebidas'],
  ['ADICIONES', 'Adiciones'],
]
export const payments = {
  EFECTIVO: 'Efectivo',
  NEQUI: 'Nequi',
  DAVIPLATA: 'Daviplata',
  TRANSFERENCIA: 'Transferencia',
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
