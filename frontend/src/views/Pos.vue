<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ChevronDown,
  IceCreamBowl,
  IceCreamCone,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Wallet,
} from 'lucide-vue-next'
import Modal from '../components/Modal.vue'
import Receipt from '../components/Receipt.vue'
import Checkout from '../components/Checkout.vue'
import { api, usePos } from '../store.js'
import { categories, cop, searchKey } from '../format.js'
const store = usePos()
const query = ref('')
const category = ref('TODOS')
const modal = ref('')
const product = ref(null)
const flavors = ref([])
const extras = ref([])
const receipt = ref(null)
const error = ref('')
const loading = ref(true)
const updating = ref(false)
const products = computed(() =>
  store.products.filter(
    (p) =>
      (category.value === 'TODOS' || p.categoria === category.value) &&
      searchKey(p.nombre).includes(searchKey(query.value)),
  ),
)
const toppings = computed(() =>
  store.products.filter((p) => p.categoria === 'ADICIONES' && p.disponible),
)
const price = computed(
  () =>
    (product.value?.precio_venta || 0) + extras.value.reduce((sum, item) => sum + item.precio_venta, 0),
)
async function load() {
  loading.value = true
  try {
    await store.refreshCatalog()
    error.value = ''
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}
function select(p) {
  if (p.requiere_sabores || p.permite_toppings) {
    product.value = p
    flavors.value = []
    extras.value = []
    modal.value = 'armar'
  } else add(p)
}
function add(p, selected = [], extra = []) {
  try {
    store.add(p, selected.slice(), extra.slice())
    modal.value = ''
  } catch (e) {
    store.notify(e.message, 'error')
  }
}
function change(line, n) {
  try {
    store.changeQuantity(line, n)
  } catch (e) {
    store.notify(e.message, 'error')
  }
}
function charge() {
  if (store.itemCount && !modal.value) modal.value = 'pagar'
}
function shortcut(e) {
  if (e.key === 'F2') {
    e.preventDefault()
    charge()
  }
}
function paid(sale) {
  receipt.value = sale
  modal.value = 'recibo'
}
async function toggle(f) {
  if (updating.value) return
  updating.value = true
  try {
    await api('/sabores/' + f.id, 'PATCH', { activo: !f.activo })
    await store.refreshCatalog()
  } catch (e) {
    store.notify(e.message, 'error')
  } finally {
    updating.value = false
  }
}
onMounted(() => {
  load()
  window.addEventListener('keydown', shortcut)
})
onBeforeUnmount(() => window.removeEventListener('keydown', shortcut))
</script>
<template>
  <main class="pos-layout">
    <section class="catalog">
      <div class="catalog-banner">
        <div>
          <h1>Punto de venta</h1>
          <p>Elige los productos para armar tu ticket.</p>
        </div>
      </div>
      <div class="section-heading">
        <h2>Catálogo</h2>
        <button class="btn secondary small" @click="modal = 'sabores'">
          <IceCreamBowl :size="17" /> Sabores <ChevronDown :size="15" />
        </button>
      </div>
      <div class="search-box">
        <Search :size="18" /><input
          v-model="query"
          aria-label="Buscar producto"
          placeholder="Buscar producto…"
          type="search"
        />
      </div>
      <div class="chips category-chips">
        <button
          v-for="[id, name] in categories"
          :key="id"
          :class="{ selected: category === id }"
          @click="category = id"
        >
          {{ name }}
        </button>
      </div>
      <div v-if="error" class="form-error">{{ error }} <button @click="load">Reintentar</button></div>
      <p v-else-if="loading" class="empty">Cargando catálogo…</p>
      <div v-else-if="products.length" class="product-grid">
        <button
          v-for="p in products"
          :key="p.id"
          class="product"
          :disabled="!p.disponible"
          @click="select(p)"
        >
          <div class="product-photo">
            <img
              v-if="p.imagen_icono"
              :src="'/images/' + p.imagen_icono + '.webp'"
              alt=""
            /><IceCreamBowl v-else :size="40" />
            <span class="product-status" :class="{ soldout: !p.disponible }"
              ><i></i>{{ p.disponible ? 'Disponible' : 'Agotado' }}</span
            >
          </div>
          <div class="product-info">
            <h3>{{ p.nombre }}</h3>
            <div class="pair">
              <b>{{ cop(p.precio_venta) }}</b
              ><span class="product-add"><Plus :size="15" /></span>
            </div>
          </div>
        </button>
      </div>
      <p v-else class="empty">No se encontraron productos.</p>
    </section>
    <aside class="ticket">
      <div class="ticket-head">
        <ShoppingBag :size="22" />
        <h2>Ticket actual</h2>
        <span class="count">{{ store.itemCount }}</span>
      </div>
      <div v-if="!store.cart.length" class="ticket-empty">
        <span><ShoppingBag :size="34" :stroke-width="1.5" /></span>
        <h3>Tu ticket está vacío</h3>
        <p>Selecciona un producto del catálogo para comenzar.</p>
      </div>
      <div v-else class="ticket-lines">
        <div v-for="line in store.cart" :key="line.key" class="ticket-line">
          <div class="pair">
            <b>{{ line.name }}</b
            ><strong>{{ cop(line.price * line.qty) }}</strong>
          </div>
          <small>{{ [...line.flavors, ...line.toppings].map((i) => i.nombre).join(' · ') }}</small>
          <div class="pair">
            <div class="stepper">
              <button aria-label="Reducir cantidad" @click="change(line, -1)">
                <Minus :size="14" /></button
              ><span>{{ line.qty }}</span
              ><button aria-label="Aumentar cantidad" @click="change(line, 1)">
                <Plus :size="14" />
              </button>
            </div>
            <button class="icon-button" aria-label="Eliminar producto" @click="change(line, -line.qty)">
              <Trash2 :size="15" />
            </button>
          </div>
        </div>
      </div>
      <div class="ticket-totals">
        <div class="pair">
          <span>Subtotal</span><span>{{ cop(store.total) }}</span>
        </div>
        <div class="pair total">
          <strong>Total</strong><strong>{{ cop(store.total) }}</strong>
        </div>
        <button class="btn primary full" :disabled="!store.itemCount" @click="charge">
          <Wallet :size="19" /> Cobrar {{ cop(store.total) }} <kbd>F2</kbd>
        </button>
      </div>
    </aside>
    <Modal
      v-if="modal === 'sabores'"
      title="Disponibilidad de sabores"
      description="Activa o pausa un sabor en el catálogo."
      @close="modal = ''"
    >
      <div class="list">
        <div v-for="f in store.flavors" :key="f.id" class="pair list-item">
          <span class="inline"
            ><i class="swatch" :style="{ background: f.color_hex }"></i><b>{{ f.nombre }}</b>
            <small>{{ f.stock_actual }} bolas</small></span
          >
          <button
            class="switch"
            :class="{ on: f.activo }"
            role="switch"
            :aria-checked="!!f.activo"
            :aria-label="f.nombre"
            :disabled="updating"
            @click="toggle(f)"
          >
            <span></span>
          </button>
        </div>
      </div>
    </Modal>
    <Modal v-if="modal === 'armar'" :title="product.nombre" @close="modal = ''">
      <template v-if="product.requiere_sabores">
        <div class="pair">
          <h3>
            Elige {{ product.requiere_sabores }} {{ product.requiere_sabores === 1 ? 'bola' : 'bolas' }}
          </h3>
          <span>{{ flavors.length }} / {{ product.requiere_sabores }}</span>
        </div>
        <div class="flavor-grid">
          <button
            v-for="f in store.flavors.filter((item) => item.activo && item.stock_actual > 0)"
            :key="f.id"
            :disabled="
              flavors.length >= product.requiere_sabores ||
              flavors.filter((i) => i.id === f.id).length >= f.stock_actual
            "
            @click="flavors.push(f)"
          >
            <i class="swatch" :style="{ background: f.color_hex }"></i><b>{{ f.nombre }}</b
            ><small>{{ f.stock_actual }} bolas</small>
          </button>
        </div>
        <div class="chips">
          <button
            v-for="(f, i) in flavors"
            :key="i"
            class="selected"
            :aria-label="'Quitar ' + f.nombre"
            @click="flavors.splice(i, 1)"
          >
            {{ f.nombre }} ×
          </button>
        </div>
      </template>
      <template v-if="product.permite_toppings"
        ><h3>Adiciones opcionales</h3>
        <label v-for="t in toppings" :key="t.id" class="check-row"
          ><input v-model="extras" type="checkbox" :value="t" />{{ t.nombre }}
          <small>+ {{ cop(t.precio_venta) }}</small></label
        ></template
      >
      <button
        class="btn primary full"
        :disabled="flavors.length !== product.requiere_sabores"
        @click="add(product, flavors, extras)"
      >
        Agregar al ticket · {{ cop(price) }}
      </button>
    </Modal>
    <Checkout v-if="modal === 'pagar'" @close="modal = ''" @paid="paid" />
    <Receipt v-if="modal === 'recibo'" :sale="receipt" @close="modal = ''" />
  </main>
</template>
