import { defineStore } from 'pinia'
import { promotionSavings } from './format.js'

export async function api(path, method = 'GET', data) {
  let response
  try {
    response = await fetch('/api' + path, {
      method,
      ...(data === undefined
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    })
  } catch {
    throw new Error(
      'No se pudo conectar con el servidor local. Revisa que Gelato POS esté en ejecución.',
    )
  }
  if (response.status === 204) return null
  const result = await response.json().catch(() => null)
  if (!response.ok || (result === null && path !== '/turno')) {
    if (result?.code === 'SESSION_REQUIRED') {
      const store = usePos()
      if (store.user) {
        store.resetCart()
        store.user = null
        store.turn = null
        store.notify('Tu sesión terminó. Ingresa de nuevo.', 'error')
      }
    }
    const error = new Error(result?.error || 'El servidor local no respondió correctamente.')
    error.status = response.status
    throw error
  }
  return result
}

export const usePos = defineStore('pos', {
  state: () => ({
    user: null,
    turn: null,
    config: {
      nombre_negocio: 'Gelato POS',
      eslogan: 'Punto de venta',
      nit: '',
      telefono: '',
      direccion: '',
      mensaje_recibo: '¡Gracias por endulzar tu día!',
      logo_base64: null,
    },
    products: [],
    flavors: [],
    promotions: [],
    cart: [],
    manualDiscount: 0,
    discountPin: '',
    saleKey: null,
    notice: null,
    noticeId: 0,
  }),
  getters: {
    subtotal: (state) => state.cart.reduce((sum, line) => sum + line.price * line.qty, 0),
    promoDiscount: (state) => {
      const subtotal = state.cart.reduce((sum, line) => sum + line.price * line.qty, 0)
      const savings = promotionSavings(state.cart).reduce((sum, value) => sum + value, 0)
      return Math.min(savings, Math.max(0, subtotal - 1))
    },
    maxDiscount() {
      return Math.max(0, this.subtotal - this.promoDiscount - 1)
    },
    discount(state) {
      return Math.min(Math.max(0, state.manualDiscount), this.maxDiscount)
    },
    total() {
      return this.subtotal - this.promoDiscount - this.discount
    },
    itemCount: (state) => state.cart.reduce((sum, line) => sum + line.qty, 0),
    admin: (state) => state.user?.rol === 'ADMIN',
  },
  actions: {
    async refreshConfig() {
      this.config = { ...this.config, ...(await api('/configuracion')) }
    },
    async refreshCatalog() {
      const [{ productos, sabores }, promociones] = await Promise.all([
        api('/catalogo'),
        api('/promociones?vigentes=1'),
      ])
      this.products = productos
      this.flavors = sabores
      this.promotions = promociones
      for (const line of this.cart) {
        const promotion = promociones.find((item) => item.producto_id === line.id) ?? null
        line.promotion = promotion
        line.base = this.products.find((item) => item.id === line.id)?.precio_venta ?? line.base
      }
    },
    async refreshTurn() {
      this.turn = await api('/turno')
    },
    add(product, flavors = [], toppings = []) {
      const key = JSON.stringify([
        product.id,
        flavors.map((item) => item.id),
        toppings.map((item) => item.id).sort((a, b) => a - b),
      ])
      const existing = this.cart.find((item) => item.key === key)
      if (existing) return this.changeQuantity(existing, 1)
      if (this.cart.length >= 100) throw new Error('El ticket admite hasta 100 líneas.')
      this.cart.push({
        key,
        id: product.id,
        name: product.nombre,
        image: product.imagen_icono,
        qty: 1,
        flavors,
        toppings,
        base: product.precio_venta,
        promotion: this.promotions.find((item) => item.producto_id === product.id) ?? null,
        price: product.precio_venta + toppings.reduce((sum, item) => sum + item.precio_venta, 0),
      })
      this.saleKey = null
    },
    changeQuantity(line, delta) {
      if (line.qty + delta > 99) throw new Error('La cantidad máxima por línea es 99.')
      if (line.qty + delta < 1) this.cart = this.cart.filter((item) => item.key !== line.key)
      else line.qty += delta
      this.saleKey = null
    },
    resetCart() {
      this.cart = []
      this.manualDiscount = 0
      this.discountPin = ''
      this.saleKey = null
    },
    applyDiscount(amount, pin = '') {
      this.manualDiscount = Math.max(0, Math.round(Number(amount) || 0))
      this.discountPin = pin
      this.saleKey = null
    },
    async charge(payments, received) {
      this.saleKey ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (value) =>
        value.toString(16).padStart(2, '0'),
      ).join('')
      const receipt = await api('/ventas', 'POST', {
        solicitud_id: this.saleKey,
        items: this.cart.map((line) => ({
          producto_id: line.id,
          cantidad: line.qty,
          sabores: line.flavors.map((item) => item.id),
          toppings: line.toppings.map((item) => item.id),
        })),
        pagos: payments,
        efectivo_recibido: received,
        ...(this.discount > 0
          ? {
              descuento: this.discount,
              ...(this.admin ? {} : { pin_admin: this.discountPin }),
            }
          : {}),
      })
      this.resetCart()
      await Promise.allSettled([this.refreshCatalog(), this.refreshTurn()])
      return receipt
    },
    notify(message, type = 'success') {
      clearTimeout(this.noticeId)
      this.notice = { message, type }
      this.noticeId = setTimeout(() => {
        this.notice = null
      }, 4200)
    },
  },
})
