export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function check(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message)
}

export function integer(value, label, min = 1, max = 1000000000) {
  check(
    Number.isInteger(value) && value >= min && value <= max,
    `${label} debe estar entre ${min} y ${max}.`,
  )
  return value
}

export function decimal(value, label, min = 0) {
  check(Number.isFinite(value) && value >= min && value <= 1000000000, `${label} no es válido.`)
  return rounded(value)
}

export function rounded(value) {
  return Math.round(value * 1000) / 1000
}

export function string(value, label, max = 160) {
  check(
    typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max,
    `${label} es obligatorio y debe tener hasta ${max} caracteres.`,
  )
  return value.trim()
}

export function optional(value, label, max) {
  return value === undefined || value === null || value === '' ? null : string(value, label, max)
}

export function choice(value, options, label) {
  check(options.includes(value), `${label} no es válido.`)
  return value
}

export function list(value, label, min, max) {
  check(Array.isArray(value) && value.length >= min && value.length <= max, `${label} no es válido.`)
  return value
}

export function boolean(value, label) {
  check(typeof value === 'boolean', `${label} no es válido.`)
  return Number(value)
}

export const methods = ['EFECTIVO', 'NEQUI', 'DAVIPLATA', 'TRANSFERENCIA']
export const categories = ['CONOS', 'COPAS', 'PALETAS', 'MALTEADAS', 'BEBIDAS', 'ADICIONES', 'COMBOS']
export const images = [
  'cono-sencillo',
  'cono-doble',
  'copa-helado',
  'paleta-chocolate',
  'malteada',
  'paleta-maracuya',
  'limonada',
  'chispas',
  'copa-triple',
]
export const now = () => new Date().toISOString()
export const money = (value, label, min = 0) => integer(value, label, min)
export const pin = (value) =>
  check(typeof value === 'string' && /^\d{4}$/.test(value), 'Ingresa un PIN de cuatro dígitos.')
export const routeId = (req) => integer(Number(req.params.id), 'Identificador')
