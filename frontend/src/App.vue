<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import {
  BarChart3,
  CakeSlice,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  IceCreamCone,
  LogOut,
  Menu,
  Package,
  Settings as SettingsIcon,
  Users,
  Wallet,
  X,
} from 'lucide-vue-next'
import Brand from './components/Brand.vue'
import Access from './views/Access.vue'
import Pos from './views/Pos.vue'
import Inventory from './views/Inventory.vue'
import Cash from './views/Cash.vue'
import Orders from './views/Orders.vue'
import Reports from './views/Reports.vue'
import Employees from './views/Employees.vue'
import SettingsView from './views/Settings.vue'
import { api, usePos } from './store.js'

const store = usePos()
const page = ref('pos')
const starting = ref(true)
const drawer = ref(false)
const alertCount = ref(0)
const ordersTodayCount = ref(0)
const links = [
  { id: 'pos', name: 'Punto de venta', icon: IceCreamCone, component: Pos },
  { id: 'cash', name: 'Caja y turnos', icon: Wallet, component: Cash },
  { id: 'orders', name: 'Pedidos / Encargos', icon: CakeSlice, component: Orders },
  { id: 'inventory', name: 'Inventario', icon: Package, component: Inventory, admin: true },
  { id: 'reports', name: 'Reportes', icon: BarChart3, component: Reports, admin: true },
  { id: 'employees', name: 'Empleados', icon: Users, component: Employees, admin: true },
  { id: 'settings', name: 'Configuración', icon: SettingsIcon, component: SettingsView, admin: true },
]
const currentPage = computed(() => links.find((link) => link.id === page.value) ?? links[0])
const visibleLinks = computed(() => links.filter((link) => !link.admin || store.admin))
const operationLinks = computed(
  () => visibleLinks.value.filter((link) => !['employees', 'settings'].includes(link.id)),
)
const adminLinks = computed(() =>
  visibleLinks.value.filter((link) => ['employees', 'settings'].includes(link.id)),
)
const initials = computed(() =>
  store.user?.nombre
    .split(' ')
    .map((word) => word[0])
    .slice(0, 2)
    .join('')
    .toUpperCase(),
)

function navigate(id) {
  page.value = id
  drawer.value = false
}

async function loadAlerts() {
  if (!store.admin) {
    alertCount.value = 0
    return
  }
  try {
    const { insumos } = await api('/inventario')
    alertCount.value = insumos.filter((item) =>
      ['AGOTADO', 'CRITICO'].includes(item.nivel_alerta),
    ).length
  } catch {
    alertCount.value = 0
  }
}

async function loadOrdersCount() {
  if (!store.user || !store.turn) {
    ordersTodayCount.value = 0
    return
  }
  try {
    const { entregas_hoy } = await api('/pedidos?estado=ACTIVOS')
    ordersTodayCount.value = entregas_hoy ?? 0
  } catch {
    ordersTodayCount.value = 0
  }
}

watch(
  () => store.admin && !store.user?.requiere_cambio_pin,
  (admin) => {
    if (admin) loadAlerts()
    else alertCount.value = 0
  },
)
watch(
  () => store.turn?.id,
  () => {
    loadOrdersCount()
  },
)
watch(page, () => {
  if (store.admin) loadAlerts()
  loadOrdersCount()
})

async function logout() {
  try {
    await api('/sesion', 'DELETE')
    store.resetCart()
    store.turn = null
    store.user = null
    navigate('pos')
  } catch (err) {
    if (err.status === 401) {
      store.resetCart()
      store.turn = null
      store.user = null
      navigate('pos')
    } else store.notify(err.message, 'error')
  }
}

onMounted(async () => {
  try {
    await store.refreshConfig()
  } catch (err) {
    store.notify(err.message, 'error')
  }
  try {
    const user = await api('/sesion')
    if (!user.requiere_cambio_pin) await store.refreshTurn()
    store.user = user
  } catch (err) {
    if (err.status !== 401) store.notify(err.message, 'error')
  } finally {
    starting.value = false
  }
})
</script>

<template>
  <div v-if="starting" class="app-loading">
    <Brand />
    <p>Iniciando {{ store.config.nombre_negocio }}…</p>
  </div>
  <Access v-else-if="!store.user || store.user.requiere_cambio_pin || !store.turn" @ready="navigate('pos')" />
  <div v-else class="app-shell">
    <div v-if="drawer" class="mobile-backdrop" @click="drawer = false"></div>
    <aside class="sidebar" :class="{ 'sidebar-open': drawer }">
      <Brand />
      <button class="icon-button drawer-close" aria-label="Cerrar menú" @click="drawer = false">
        <X :size="21" />
      </button>
      <nav aria-label="Navegación principal">
        <div class="nav-label">Operación</div>
        <button
          v-for="link in operationLinks"
          :key="link.id"
          class="nav-link"
          :class="{ 'nav-active': page === link.id }"
          :aria-current="page === link.id ? 'page' : undefined"
          @click="navigate(link.id)"
        >
          <component :is="link.icon" :size="19" />{{ link.name }}
          <span v-if="link.id === 'inventory' && alertCount" class="nav-badge">
            {{ alertCount }}
          </span>
          <span v-if="link.id === 'orders' && ordersTodayCount" class="nav-badge">
            {{ ordersTodayCount }}
          </span>
        </button>
        <template v-if="store.admin">
          <div class="nav-label nav-label-spaced">Administración</div>
          <button
            v-for="link in adminLinks"
            :key="link.id"
            class="nav-link"
            :class="{ 'nav-active': page === link.id }"
            :aria-current="page === link.id ? 'page' : undefined"
            @click="navigate(link.id)"
          >
            <component :is="link.icon" :size="19" />{{ link.name }}
          <span v-if="link.id === 'inventory' && alertCount" class="nav-badge">
            {{ alertCount }}
          </span>
          </button>
        </template>
      </nav>
      <div class="sidebar-bottom">
        <div class="cash-status">
          <span class="status-dot"></span>
          <div>
            <strong>Turno abierto</strong><small>Caja #{{ store.turn.id }}</small>
          </div>
        </div>
        <div class="sidebar-user">
          <span class="avatar">{{ initials }}</span>
          <div>
            <strong>{{ store.user.nombre }}</strong
            ><small>{{ store.admin ? 'Administración' : 'Caja y ventas' }}</small>
          </div>
          <button class="icon-button" title="Cerrar sesión" aria-label="Cerrar sesión" @click="logout">
            <LogOut :size="18" />
          </button>
        </div>
      </div>
    </aside>
    <div class="app-main">
      <header class="topbar">
        <button class="icon-button menu-button" aria-label="Abrir menú" @click="drawer = true">
          <Menu :size="23" />
        </button>
        <span class="topbar-title"><ClipboardList :size="17" />{{ currentPage.name }}</span>
        <div class="topbar-right">
          <span class="status-tag"><span class="status-dot"></span> Sistema local</span
          ><span class="avatar top-avatar">{{ initials }}</span>
        </div>
      </header>
      <component
        :is="currentPage.component"
        @closed="navigate('pos')"
        @navigate="navigate"
        @orders-changed="loadOrdersCount"
      />
    </div>
  </div>
  <Transition>
    <div
      v-if="store.notice"
      class="toast"
      :class="{ 'toast-error': store.notice.type === 'error' }"
      role="status"
    >
      <component :is="store.notice.type === 'error' ? CircleAlert : CheckCircle2" :size="20" />
      {{ store.notice.message }}
      <button class="icon-button" aria-label="Cerrar aviso" @click="store.notice = null">
        <X :size="17" />
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.sidebar :deep(.brand > span.brand-name) {
  font-size: 20px;
}
</style>
