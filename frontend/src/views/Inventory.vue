<script setup>
import { computed, onMounted, ref } from 'vue'
import {
  ArrowDownToLine,
  CalendarClock,
  ClipboardList,
  Copy,
  Pencil,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  TriangleAlert,
} from 'lucide-vue-next'
import Modal from '../components/Modal.vue'
import { api, usePos } from '../store.js'
import {
  categories,
  cop,
  dateOnly,
  dateTime,
  movementNames,
  pictures,
  promotionTypes,
  quantity,
  searchKey,
  supplyTypes,
  units,
  wasteCauses,
  weekdays,
} from '../format.js'
const store = usePos()
const supplies = ref([]),
  products = ref([]),
  history = ref([]),
  promotions = ref([])
const hasMore = ref(false),
  busy = ref(false),
  error = ref(''),
  modal = ref(''),
  form = ref({})
const tab = ref('stock'),
  query = ref(''),
  onlyAlerts = ref(false),
  onlyExpiring = ref(false),
  target = ref(null)
const listed = computed(() => {
  const term = searchKey(query.value)
  if (tab.value === 'promociones')
    return promotions.value.filter((p) =>
      searchKey(p.nombre + ' ' + p.producto_nombre).includes(term),
    )
  let rows = (tab.value === 'stock' ? supplies.value : products.value).filter((i) =>
    searchKey(i.nombre).includes(term),
  )
  if (tab.value === 'stock') {
    if (onlyAlerts.value)
      rows = rows.filter((item) =>
        item.desajuste_lotes || ['AGOTADO', 'CRITICO', 'PREVENTIVO'].includes(item.nivel_alerta),
      )
    if (onlyExpiring.value)
      rows = rows.filter((item) =>
        ['VENCIDO', 'PROXIMO_A_VENCER'].includes(item.estado_vencimiento),
      )
  }
  return rows
})
const estimatedWasteCost = computed(() => {
  if (modal.value !== 'merma' || !target.value) return 0
  const qty = Number(form.value.cantidad)
  if (!Number.isFinite(qty) || qty <= 0) return 0
  return Math.round(qty * Number(target.value.costo_unitario) * 1000) / 1000
})
function coverageLabel(item) {
  if (item.stock_actual <= 0) return 'Agotado'
  if (item.dias_restantes === null) return 'Sin ventas aún'
  if (item.dias_restantes === 0) return 'Menos de 1 día'
  return `~${item.dias_restantes} ${item.dias_restantes === 1 ? 'día restante' : 'días restantes'}`
}
const shopping = computed(() =>
  supplies.value
    .filter((supply) => supply.activo && supply.stock_actual <= supply.stock_minimo)
    .map((supply) => {
      const suggested = Math.max(1, Math.ceil(supply.stock_minimo * 2 - supply.stock_actual))
      return {
        ...supply,
        suggested,
        crates: supply.tipo === 'SABOR_HELADO' ? Math.ceil(suggested / 45) : 0,
        cost: suggested * supply.costo_unitario,
      }
    }),
)
const shoppingTotal = computed(() =>
  shopping.value.reduce((sum, supply) => sum + supply.cost, 0),
)
function shoppingDate() {
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'long',
    timeZone: 'America/Bogota',
  }).format(new Date())
}
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // El portapapeles puede estar bloqueado; se intenta con el método clásico.
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let copied = false
  try {
    copied = document.execCommand?.('copy') ?? false
  } catch {
    copied = false
  }
  area.remove()
  return copied
}
async function copyShopping() {
  const lines = [
    'Lista de compras — ' + store.config.nombre_negocio,
    shoppingDate(),
    '',
    ...shopping.value.map((supply) => {
      const crates =
        supply.tipo === 'SABOR_HELADO'
          ? ` (${supply.crates} ${supply.crates === 1 ? 'cubeta' : 'cubetas'} de 45 bolas)`
          : ''
      return `• ${supply.nombre}: ${quantity(supply.suggested)} ${units[supply.unidad_medida]}${crates} — ${cop(supply.cost)}`
    }),
    '',
    'Total estimado: ' + cop(shoppingTotal.value),
  ]
  if (await copyText(lines.join('\n')))
    store.notify('Lista de compras copiada para WhatsApp.')
  else store.notify('No se pudo copiar la lista de compras.', 'error')
}
async function loadHistory(more = false) {
  const cursor = more ? history.value.at(-1)?.id : null
  const rows = await api('/kardex' + (cursor ? '?antes=' + cursor : ''))
  history.value = more ? [...history.value, ...rows] : rows
  hasMore.value = rows.length === 50
}
async function load() {
  try {
    const [data, promos] = await Promise.all([
      api('/inventario'),
      api('/promociones'),
      loadHistory(),
    ])
    supplies.value = data.insumos
    products.value = data.productos
    promotions.value = promos
  } catch (e) {
    store.notify(e.message, 'error')
  }
}
const mismatches = computed(() => supplies.value.filter((s) => s.desajuste_lotes))
async function reconcileLots() {
  if (busy.value) return
  busy.value = true
  try {
    const result = await api('/inventario/reconciliar-lotes', 'POST', {})
    await load()
    store.notify(`Insumos reconciliados: ${result.reconciliados}.`)
  } catch (e) {
    store.notify(e.message, 'error')
  } finally {
    busy.value = false
  }
}

async function more() {
  busy.value = true
  try {
    await loadHistory(true)
  } catch (e) {
    store.notify(e.message, 'error')
  } finally {
    busy.value = false
  }
}
function choose(id) {
  tab.value = id
  query.value = ''
}
function edit(kind, item) {
  target.value = item
  modal.value = kind
  error.value = ''
  if (kind === 'insumo') {
    form.value = item
      ? { ...item, activo: !!item.activo, fecha_vencimiento: item.fecha_vencimiento || '' }
      : {
          nombre: '',
          tipo: 'MATERIA_PRIMA',
          unidad_medida: 'UNIDAD',
          stock_minimo: 0,
          costo_unitario: 0,
          color_hex: '#ecc2d0',
          fecha_vencimiento: '',
          activo: true,
        }
  } else if (kind === 'producto') {
    form.value = item
      ? {
          ...item,
          activo: !!item.activo,
          permite_toppings: !!item.permite_toppings,
          receta: item.receta.map((r) => ({ ...r })),
        }
      : {
          nombre: '',
          categoria: 'CONOS',
          precio_venta: '',
          requiere_sabores: 0,
          permite_toppings: false,
          imagen_icono: null,
          activo: true,
          receta: [],
        }
  } else if (kind === 'promocion') {
    const days = item?.dias_semana && item.dias_semana !== 'TODOS' ? JSON.parse(item.dias_semana) : []
    form.value = item
      ? {
          nombre: item.nombre,
          producto_id: item.producto_id,
          tipo: item.tipo,
          valor: item.valor,
          dias_todos: item.dias_semana === 'TODOS',
          dias: days,
          hora_inicio: item.hora_inicio || '',
          hora_fin: item.hora_fin || '',
          activa: !!item.activa,
        }
      : {
          nombre: '',
          producto_id: '',
          tipo: 'PORCENTAJE',
          valor: 10,
          dias_todos: true,
          dias: [],
          hora_inicio: '',
          hora_fin: '',
          activa: true,
        }
  } else {
    form.value = {
      tipo: kind === 'surtido' ? 'COMPRA_PROVEEDOR' : 'MERMA_DERRETIDO',
      cantidad: '',
      costo_unitario: item.costo_unitario,
      cubetas: false,
      fecha_vencimiento: '',
      causa_merma: 'DERRETIDO',
      motivo: '',
    }
  }
}
async function save() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const data = form.value
    const id = target.value?.id
    if (modal.value === 'promocion') {
      const { dias_todos, dias, ...rest } = data
      await api('/promociones' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', {
        ...rest,
        valor: Number(rest.valor) || 0,
        dias_semana: dias_todos ? 'TODOS' : dias,
        hora_inicio: rest.hora_inicio || null,
        hora_fin: rest.hora_fin || null,
      })
    } else if (modal.value === 'insumo') {
      await api('/insumos' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', {
        ...data,
        fecha_vencimiento: data.fecha_vencimiento || null,
      })
    } else if (modal.value === 'producto') {
      await api('/productos' + (id ? '/' + id : ''), id ? 'PUT' : 'POST', data)
    } else if (modal.value === 'surtido') {
      await api('/insumos/' + id + '/movimientos', 'POST', {
        ...data,
        fecha_vencimiento: data.fecha_vencimiento || null,
      })
    } else {
      await api('/insumos/' + id + '/movimientos', 'POST', {
        tipo: data.tipo,
        cantidad: data.cantidad,
        causa_merma: data.causa_merma,
        motivo: data.motivo,
      })
    }
    modal.value = ''
    store.notify('Cambios guardados.')
    await load()
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
const titles = {
  stock: 'Insumos y sabores',
  recetas: 'Productos y recetas',
  promociones: 'Promociones',
  kardex: 'Historial Kardex',
}
const editorTitle = computed(() => {
  if (modal.value === 'surtido') return 'Registrar surtido'
  if (modal.value === 'merma') return 'Reportar merma'
  if (modal.value === 'promocion')
    return target.value ? 'Editar promoción' : 'Nueva promoción'
  return (target.value ? 'Editar ' : 'Crear ') + (modal.value === 'producto' ? 'producto' : 'insumo')
})
function promotionPayload(p) {
  return {
    nombre: p.nombre,
    producto_id: p.producto_id,
    tipo: p.tipo,
    valor: p.valor,
    dias_semana: p.dias_semana,
    hora_inicio: p.hora_inicio || null,
    hora_fin: p.hora_fin || null,
    activa: !!p.activa,
  }
}
function promotionBenefit(p) {
  if (p.tipo === 'DOS_POR_UNO') return '2x1'
  if (p.tipo === 'PORCENTAJE') return '-' + p.valor + '%'
  return cop(p.valor)
}
function promotionSchedule(p) {
  const days =
    p.dias_semana === 'TODOS'
      ? 'Todos los días'
      : JSON.parse(p.dias_semana)
          .map((id) => weekdays.find(([day]) => day === id)?.[1])
          .filter(Boolean)
          .join(', ')
  if (!p.hora_inicio && !p.hora_fin) return days
  return days + ' · ' + (p.hora_inicio || '00:00') + '–' + (p.hora_fin || '24:00')
}
function toggleDay(id) {
  form.value.dias = form.value.dias.includes(id)
    ? form.value.dias.filter((day) => day !== id)
    : [...form.value.dias, id]
}
async function togglePromotion(p) {
  if (busy.value) return
  busy.value = true
  try {
    const saved = await api('/promociones/' + p.id, 'PUT', {
      ...promotionPayload(p),
      activa: !p.activa,
    })
    p.activa = saved.activa
  } catch (e) {
    store.notify(e.message, 'error')
  } finally {
    busy.value = false
  }
}
async function removePromotion(p) {
  if (busy.value || !confirm('¿Eliminar la promoción ' + p.nombre + '?')) return
  busy.value = true
  try {
    await api('/promociones/' + p.id, 'DELETE')
    store.notify('Promoción eliminada.')
    await load()
  } catch (e) {
    store.notify(e.message, 'error')
  } finally {
    busy.value = false
  }
}
onMounted(load)
</script>
<template>
  <main class="page">
    <div class="page-head">
      <div>
        <h1>Inventario</h1>
        <p>Controla existencias, recetas y movimientos de la heladería.</p>
      </div>
      <button
        v-if="tab !== 'kardex'"
        class="btn primary"
        @click="
          edit(
            tab === 'stock' ? 'insumo' : tab === 'recetas' ? 'producto' : 'promocion',
            null,
          )
        "
      >
        <Plus :size="18" />
        {{
          tab === 'stock' ? 'Nuevo insumo' : tab === 'recetas' ? 'Nuevo producto' : 'Nueva promoción'
        }}
      </button>
    </div>
    <div v-if="mismatches.length" class="stock-alert" role="alert">
      <TriangleAlert :size="18" />
      <div>
        <b>El stock registrado y los lotes no coinciden</b>
        <p>{{ mismatches.map((s) => s.nombre).join(', ') }}</p>
        <small>Se ajustarán los lotes al stock registrado sin cambiar las existencias.</small>
      </div>
      <button class="btn secondary small" :disabled="busy" @click="reconcileLots">
        Reconciliar lotes
      </button>
    </div>
    <div class="chips">
      <button
        v-for="(name, id) in titles"
        :key="id"
        :class="{ selected: tab === id }"
        @click="choose(id)"
      >
        {{ name }}
      </button>
    </div>
    <section class="panel">
      <div class="section-heading">
        <h2>{{ titles[tab] }}</h2>
        <div v-if="tab !== 'kardex'" class="inline inventory-tools">
          <button
            v-if="tab === 'stock'"
            class="btn secondary small"
            type="button"
            @click="modal = 'compras'"
          >
            <ShoppingCart :size="17" /> Lista de compras
          </button>
          <button
            v-if="tab === 'stock'"
            class="btn small"
            :class="onlyAlerts ? 'danger' : 'secondary'"
            type="button"
            :aria-pressed="onlyAlerts"
            @click="onlyAlerts = !onlyAlerts"
          >
            <TriangleAlert :size="16" /> Solo alertas
          </button>
          <button
            v-if="tab === 'stock'"
            class="btn small"
            :class="onlyExpiring ? 'warning' : 'secondary'"
            type="button"
            :aria-pressed="onlyExpiring"
            @click="onlyExpiring = !onlyExpiring"
          >
            <CalendarClock :size="16" /> Próximos a vencer
          </button>
          <div class="search-box table-search">
            <Search :size="17" /><input
              v-model="query"
              aria-label="Buscar en inventario"
              type="search"
              placeholder="Buscar por nombre…"
            />
          </div>
        </div>
      </div>
      <div class="table-wrap">
        <table v-if="tab === 'stock'">
          <thead>
            <tr>
              <th>Insumo</th>
              <th>Existencias</th>
              <th>Cobertura estimada</th>
              <th>Costo unitario</th>
              <th>Acciones</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in listed" :key="s.id">
              <td>
                <div class="inline">
                  <i
                    v-if="s.tipo === 'SABOR_HELADO'"
                    class="swatch"
                    :style="{ background: s.color_hex }"
                  ></i>
                  <div>
                    <b>{{ s.nombre }}</b
                    ><small>{{ supplyTypes[s.tipo] }}{{ s.activo ? '' : ' · Inactivo' }}</small>
                    <span v-if="s.estado_vencimiento === 'VENCIDO'" class="expiry-badge expired">
                      Vencido{{
                        s.dias_para_vencer === -1
                          ? ' (ayer)'
                          : ` (hace ${Math.abs(s.dias_para_vencer)} días)`
                      }}
                    </span>
                    <span
                      v-else-if="s.estado_vencimiento === 'PROXIMO_A_VENCER'"
                      class="expiry-badge soon"
                    >
                      {{
                        s.dias_para_vencer === 0
                          ? 'Vence hoy'
                          : `Vence en ${s.dias_para_vencer} ${s.dias_para_vencer === 1 ? 'día' : 'días'}`
                      }}
                    </span>
                  </div>
                </div>
              </td>
              <td>
                <b>{{ quantity(s.stock_actual) }} {{ units[s.unidad_medida] }}</b>
                <div
                  class="stock-bar"
                  :class="{ low: s.stock_actual <= s.stock_minimo, none: !s.stock_actual }"
                >
                  <i
                    :style="{
                      width:
                        Math.max(
                          4,
                          Math.min(100, (100 * s.stock_actual) / Math.max(1, s.stock_minimo * 3)),
                        ) + '%',
                    }"
                  ></i>
                </div>
                <small>Mín. {{ quantity(s.stock_minimo) }}</small>
                <small v-if="s.desajuste_lotes">
                  {{ s.diferencia_lotes > 0 ? 'Faltan' : 'Sobran' }}
                  {{ quantity(Math.abs(s.diferencia_lotes)) }} {{ units[s.unidad_medida] }} en lotes
                </small>
                <details v-if="s.lotes_activos.length">
                  <summary>Lotes activos ({{ s.lotes_activos.length }})</summary>
                  <small v-for="lot in s.lotes_activos" :key="lot.id">
                    #{{ lot.id }} · {{ quantity(lot.cantidad_disponible) }} {{ units[s.unidad_medida] }}
                    · {{ lot.fecha_vencimiento ? 'Vence el ' + dateOnly(lot.fecha_vencimiento) : 'Sin fecha' }}
                  </small>
                </details>
              </td>
              <td>
                <span class="forecast-badge" :class="'level-' + s.nivel_alerta">
                  {{ coverageLabel(s) }}
                </span>
                <small v-if="s.consumo_diario > 0">
                  Prom. {{ quantity(s.consumo_diario) }} {{ units[s.unidad_medida] }}/día con ventas
                </small>
                <small v-else>Sin ventas en 14 días</small>
              </td>
              <td>{{ cop(s.costo_unitario) }}</td>
              <td>
                <div class="inline">
                  <button class="text-btn" @click="edit('surtido', s)">Surtir</button
                  ><button class="text-btn" @click="edit('merma', s)">Merma</button
                  ><button
                    class="icon-button"
                    :aria-label="'Editar ' + s.nombre"
                    @click="edit('insumo', s)"
                  >
                    <Pencil :size="15" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else-if="tab === 'recetas'">
          <thead>
            <tr>
              <th>Producto</th>
              <th>Receta base</th>
              <th>Precio</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in listed" :key="p.id">
              <td>
                <b>{{ p.nombre }}</b
                ><small>{{ categories.find(([id]) => id === p.categoria)?.[1] }}</small>
              </td>
              <td>
                {{ p.receta.map((r) => r.cantidad_descuento + ' × ' + r.nombre).join(', ')
                }}<small v-if="p.requiere_sabores">{{ p.requiere_sabores }} bolas a elección</small>
              </td>
              <td>{{ cop(p.precio_venta) }}</td>
              <td>{{ p.activo ? 'Activo' : 'Inactivo' }}</td>
              <td><button class="text-btn" @click="edit('producto', p)">Editar</button></td>
            </tr>
          </tbody>
        </table>
        <table v-else-if="tab === 'promociones'">
          <thead>
            <tr>
              <th>Promoción</th>
              <th>Producto</th>
              <th>Beneficio</th>
              <th>Horario</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in listed" :key="p.id">
              <td>
                <b>{{ p.nombre }}</b
                ><small>{{ promotionTypes[p.tipo] }}</small>
              </td>
              <td>
                {{ p.producto_nombre }}<small>{{ cop(p.producto_precio) }}</small>
              </td>
              <td>{{ promotionBenefit(p) }}</td>
              <td>{{ promotionSchedule(p) }}</td>
              <td>{{ p.activa ? 'Activa' : 'Pausada' }}</td>
              <td>
                <div class="inline">
                  <button class="text-btn" @click="togglePromotion(p)">
                    {{ p.activa ? 'Pausar' : 'Activar' }}
                  </button>
                  <button
                    class="icon-button"
                    :aria-label="'Editar ' + p.nombre"
                    @click="edit('promocion', p)"
                  >
                    <Pencil :size="15" />
                  </button>
                  <button
                    class="icon-button"
                    :aria-label="'Eliminar ' + p.nombre"
                    @click="removePromotion(p)"
                  >
                    <Trash2 :size="15" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Insumo</th>
              <th>Movimiento</th>
              <th>Cantidad</th>
              <th>Motivo</th>
              <th>Usuario</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in history" :key="m.id">
              <td>{{ dateTime(m.fecha_hora) }}</td>
              <td>{{ m.insumo }}</td>
              <td>
                {{ movementNames[m.tipo] }}
                <small v-if="m.tipo === 'MERMA_DERRETIDO' && m.causa_merma">
                  {{ wasteCauses[m.causa_merma] ?? m.causa_merma }}
                </small>
              </td>
              <td>{{ m.cantidad > 0 ? '+' : '' }}{{ quantity(m.cantidad) }}</td>
              <td>
                {{ m.motivo }}
                <small v-if="m.tipo === 'MERMA_DERRETIDO' && m.costo_total > 0">
                  Pérdida: {{ cop(m.costo_total) }}
                </small>
              </td>
              <td>{{ m.usuario }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="tab !== 'kardex' && !listed.length" class="empty">
        {{
          tab === 'stock' && (onlyAlerts || onlyExpiring)
            ? onlyExpiring
              ? 'No hay insumos vencidos o próximos a vencer.'
              : 'No hay insumos en alerta. ¡Todo en orden!'
            : 'No hay resultados.'
        }}
      </p>
      <button v-if="tab === 'kardex' && hasMore" class="btn secondary" :disabled="busy" @click="more">
        <ArrowDownToLine :size="17" /> Cargar anteriores
      </button>
    </section>
    <Modal
      v-if="modal === 'compras'"
      title="Lista de compras"
      description="Insumos activos en o por debajo de su stock mínimo."
      wide
      @close="modal = ''"
    >
      <div v-if="shopping.length" class="shopping-list">
        <div v-for="s in shopping" :key="s.id" class="pair list-item">
          <div>
            <b>{{ s.nombre }}</b>
            <small>
              {{ supplyTypes[s.tipo] }} · {{ quantity(s.stock_actual) }} de mín.
              {{ quantity(s.stock_minimo) }} {{ units[s.unidad_medida] }}
            </small>
          </div>
          <div class="shopping-value">
            <b>{{ quantity(s.suggested) }} {{ units[s.unidad_medida] }}</b>
            <small v-if="s.tipo === 'SABOR_HELADO'">
              {{ s.crates }} {{ s.crates === 1 ? 'cubeta' : 'cubetas' }} de 45 bolas
            </small>
            <small>{{ cop(s.cost) }} estimados</small>
          </div>
        </div>
        <div class="shopping-total">
          <span>Total estimado del pedido</span>
          <b>{{ cop(shoppingTotal) }}</b>
        </div>
      </div>
      <p v-else class="empty">Todo el inventario está por encima del mínimo. ¡No hay nada que pedir!</p>
      <button
        class="btn primary full"
        type="button"
        :disabled="!shopping.length"
        @click="copyShopping"
      >
        <Copy :size="17" /> Copiar para WhatsApp
      </button>
    </Modal>
    <Modal
      v-if="modal && modal !== 'compras'"
      :title="editorTitle"
      :description="['merma', 'surtido'].includes(modal) ? target.nombre : ''"
      :busy="busy"
      @close="modal = ''"
    >
      <form @submit.prevent="save">
        <div class="form-grid">
          <template v-if="modal === 'insumo'"
            ><label class="span-all"
              >Nombre<input v-model.trim="form.nombre" maxlength="90" required
            /></label>
            <label
              >Tipo<select
                v-model="form.tipo"
                :disabled="!!target"
                @change="form.unidad_medida = form.tipo === 'SABOR_HELADO' ? 'BOLAS' : 'UNIDAD'"
              >
                <option v-for="(name, id) in supplyTypes" :key="id" :value="id">{{ name }}</option>
              </select></label
            >
            <label
              >Unidad<select
                v-model="form.unidad_medida"
                :disabled="!!target || form.tipo === 'SABOR_HELADO'"
              >
                <option v-for="(name, id) in units" :key="id" :value="id">{{ name }}</option>
              </select></label
            >
            <label
              >Stock mínimo<input
                v-model.number="form.stock_minimo"
                type="number"
                min="0"
                step="0.001"
                required /></label
            ><label
              >Costo unitario (COP)<input
                v-model.number="form.costo_unitario"
                type="number"
                min="0"
                step="0.001"
                required
            /></label>
            <label v-if="form.tipo === 'SABOR_HELADO'"
              >Color del sabor<input v-model="form.color_hex" type="color"
            /></label>
            <label v-if="!form.stock_actual"
              >Fecha de vencimiento (opcional)<input v-model="form.fecha_vencimiento" type="date"
            /></label>
            <label class="check-row"><input v-model="form.activo" type="checkbox" />Insumo activo</label>
          </template>
          <template v-else-if="modal === 'producto'">
            <label class="span-all"
              >Nombre del producto<input v-model.trim="form.nombre" maxlength="90" required
            /></label>
            <label
              >Categoría<select v-model="form.categoria">
                <option v-for="[id, name] in categories.slice(1)" :key="id" :value="id">
                  {{ name }}
                </option>
              </select></label
            >
            <label
              >Precio de venta (COP)<input
                v-model.number="form.precio_venta"
                type="number"
                min="1"
                step="1"
                required
            /></label>
            <label
              >Bolas a elegir<input
                v-model.number="form.requiere_sabores"
                type="number"
                min="0"
                max="12"
                required
            /></label>
            <label
              >Fotografía<select v-model="form.imagen_icono">
                <option :value="null">Ícono de helado</option>
                <option v-for="[id, name] in pictures" :key="id" :value="id">{{ name }}</option>
              </select></label
            >
            <label class="check-row"
              ><input v-model="form.permite_toppings" type="checkbox" />Permitir adiciones</label
            ><label class="check-row"
              ><input v-model="form.activo" type="checkbox" />Producto activo</label
            >
            <div class="span-all">
              <h3><ClipboardList :size="16" /> Receta base</h3>
              <div v-for="(r, i) in form.receta" :key="i" class="recipe-row">
                <select v-model.number="r.insumo_id" aria-label="Insumo de receta" required>
                  <option disabled value="">Seleccionar insumo</option>
                  <option v-for="s in supplies" :key="s.id" :value="s.id">
                    {{ s.nombre }} ({{ units[s.unidad_medida] }})
                  </option>
                </select>
                <input
                  v-model.number="r.cantidad_descuento"
                  aria-label="Cantidad por producto"
                  type="number"
                  min="0.001"
                  step="0.001"
                  required
                />
                <button
                  class="icon-button"
                  type="button"
                  aria-label="Quitar ingrediente"
                  @click="form.receta.splice(i, 1)"
                >
                  ×
                </button>
              </div>
              <button
                class="btn secondary small"
                type="button"
                @click="form.receta.push({ insumo_id: '', cantidad_descuento: 1 })"
              >
                <Plus :size="15" /> Agregar insumo
              </button>
            </div>
          </template>
          <template v-else-if="modal === 'promocion'">
            <label class="span-all"
              >Nombre de la promoción<input v-model.trim="form.nombre" maxlength="90" required
            /></label>
            <label
              >Producto<select v-model.number="form.producto_id" required>
                <option disabled value="">Seleccionar producto</option>
                <option v-for="p in products" :key="p.id" :value="p.id">{{ p.nombre }}</option>
              </select></label
            >
            <label
              >Tipo<select v-model="form.tipo">
                <option v-for="(name, id) in promotionTypes" :key="id" :value="id">
                  {{ name }}
                </option>
              </select></label
            >
            <label v-if="form.tipo !== 'DOS_POR_UNO'"
              >{{ form.tipo === 'PORCENTAJE' ? 'Porcentaje (%)' : 'Precio promocional (COP)' }}
              <input
                v-model.number="form.valor"
                type="number"
                min="1"
                :max="form.tipo === 'PORCENTAJE' ? 100 : undefined"
                step="1"
                required
            /></label>
            <label class="check-row span-all"
              ><input v-model="form.dias_todos" type="checkbox" />Todos los días</label
            >
            <div v-if="!form.dias_todos" class="span-all">
              <div class="chips compact">
                <button
                  v-for="[id, name] in weekdays"
                  :key="id"
                  type="button"
                  :class="{ selected: form.dias.includes(id) }"
                  @click="toggleDay(id)"
                >
                  {{ name }}
                </button>
              </div>
            </div>
            <label
              >Hora inicial<input v-model="form.hora_inicio" type="time" /></label
            ><label>Hora final<input v-model="form.hora_fin" type="time" /></label>
            <label class="check-row span-all"
              ><input v-model="form.activa" type="checkbox" />Promoción activa</label
            >
          </template>
          <template v-else>
            <label
              v-if="modal === 'surtido' && target.tipo === 'SABOR_HELADO'"
              class="check-row span-all"
              ><input v-model="form.cubetas" type="checkbox" />Ingresar cubetas de 45 bolas</label
            >
            <label
              >Cantidad ({{ form.cubetas ? 'cubetas' : units[target.unidad_medida] }})<input
                v-model.number="form.cantidad"
                type="number"
                :min="['UNIDAD', 'BOLAS'].includes(target.unidad_medida) ? 1 : 0.001"
                :step="['UNIDAD', 'BOLAS'].includes(target.unidad_medida) ? 1 : 0.001"
                required
            /></label>
            <label v-if="modal === 'surtido'"
              >Costo por {{ target.unidad_medida === 'BOLAS' ? 'bola' : 'unidad' }} (COP)<input
                v-model.number="form.costo_unitario"
                type="number"
                step="0.001"
                min="0"
                required
            /></label>
            <label v-if="modal === 'surtido'"
              >Fecha de vencimiento del lote (opcional)<input
                v-model="form.fecha_vencimiento"
                type="date"
            /></label>
            <small v-if="modal === 'surtido'" class="span-all">
              Cada surtido crea un nuevo lote. El costo unitario se calcula por promedio ponderado
              con las existencias actuales. Se consume primero el lote que vence antes.
            </small>
            <label v-if="modal === 'merma'" class="span-all"
              >Causa de la merma<select v-model="form.causa_merma">
                <option v-for="(label, key) in wasteCauses" :key="key" :value="key">
                  {{ label }}
                </option>
              </select></label
            >
            <div v-if="modal === 'merma'" class="waste-preview span-all">
              <small>Costo estimado de esta pérdida</small>
              <strong>{{ cop(estimatedWasteCost) }}</strong>
            </div>
            <label class="span-all"
              >Motivo<textarea
                v-model.trim="form.motivo"
                maxlength="160"
                required
                :placeholder="modal === 'surtido' ? 'Proveedor o factura' : 'Ej. Helado derretido'"
              ></textarea>
            </label>
          </template>
        </div>
        <p v-if="error" class="form-error">{{ error }}</p>
        <button class="btn primary full" :disabled="busy">
          Guardar
          {{
            modal === 'merma'
              ? 'merma'
              : modal === 'surtido'
                ? 'surtido'
                : modal === 'promocion'
                  ? 'promoción'
                  : 'cambios'
          }}
        </button>
      </form>
    </Modal>
  </main>
</template>
