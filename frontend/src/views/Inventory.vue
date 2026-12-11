<script setup>
import { computed, onMounted, ref } from 'vue'
import { ArrowDownToLine, ClipboardList, Pencil, Plus, Search } from 'lucide-vue-next'
import Modal from '../components/Modal.vue'
import { api, usePos } from '../store.js'
import {
  categories,
  cop,
  dateTime,
  movementNames,
  pictures,
  quantity,
  searchKey,
  supplyTypes,
  units,
} from '../format.js'
const store = usePos()
const supplies = ref([]),
  products = ref([]),
  history = ref([])
const hasMore = ref(false),
  busy = ref(false),
  error = ref(''),
  modal = ref(''),
  form = ref({})
const tab = ref('stock'),
  query = ref(''),
  target = ref(null)
const listed = computed(() =>
  (tab.value === 'stock' ? supplies.value : products.value).filter((i) =>
    searchKey(i.nombre).includes(searchKey(query.value)),
  ),
)
async function loadHistory(more = false) {
  const cursor = more ? history.value.at(-1)?.id : null
  const rows = await api('/kardex' + (cursor ? '?antes=' + cursor : ''))
  history.value = more ? [...history.value, ...rows] : rows
  hasMore.value = rows.length === 50
}
async function load() {
  try {
    const [data] = await Promise.all([api('/inventario'), loadHistory()])
    supplies.value = data.insumos
    products.value = data.productos
  } catch (e) {
    store.notify(e.message, 'error')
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
      ? { ...item, activo: !!item.activo }
      : {
          nombre: '',
          tipo: 'MATERIA_PRIMA',
          unidad_medida: 'UNIDAD',
          stock_minimo: 0,
          costo_unitario: 0,
          color_hex: '#ecc2d0',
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
  } else {
    form.value = {
      tipo: kind === 'surtido' ? 'COMPRA_PROVEEDOR' : 'MERMA_DERRETIDO',
      cantidad: '',
      costo_unitario: item.costo_unitario,
      cubetas: false,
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
    if (modal.value === 'insumo' || modal.value === 'producto') {
      await api(
        '/' + (modal.value === 'insumo' ? 'insumos' : 'productos') + (id ? '/' + id : ''),
        id ? 'PUT' : 'POST',
        data,
      )
    } else await api('/insumos/' + id + '/movimientos', 'POST', data)
    modal.value = ''
    store.notify('Cambios guardados.')
    await load()
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
const titles = { stock: 'Insumos y sabores', recetas: 'Productos y recetas', kardex: 'Historial Kardex' }
const editorTitle = computed(() => {
  if (modal.value === 'surtido') return 'Registrar surtido'
  if (modal.value === 'merma') return 'Reportar merma'
  return (target.value ? 'Editar ' : 'Crear ') + (modal.value === 'producto' ? 'producto' : 'insumo')
})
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
        @click="edit(tab === 'stock' ? 'insumo' : 'producto', null)"
      >
        <Plus :size="18" /> {{ tab === 'stock' ? 'Nuevo insumo' : 'Nuevo producto' }}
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
        <div v-if="tab !== 'kardex'" class="search-box table-search">
          <Search :size="17" /><input
            v-model="query"
            aria-label="Buscar en inventario"
            type="search"
            placeholder="Buscar por nombre…"
          />
        </div>
      </div>
      <div class="table-wrap">
        <table v-if="tab === 'stock'">
          <thead>
            <tr>
              <th>Insumo</th>
              <th>Existencias</th>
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
              <td>{{ movementNames[m.tipo] }}</td>
              <td>{{ m.cantidad > 0 ? '+' : '' }}{{ quantity(m.cantidad) }}</td>
              <td>{{ m.motivo }}</td>
              <td>{{ m.usuario }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="tab !== 'kardex' && !listed.length" class="empty">No hay resultados.</p>
      <button v-if="tab === 'kardex' && hasMore" class="btn secondary" :disabled="busy" @click="more">
        <ArrowDownToLine :size="17" /> Cargar anteriores
      </button>
    </section>
    <Modal
      v-if="modal"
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
          Guardar {{ modal === 'merma' ? 'merma' : modal === 'surtido' ? 'surtido' : 'cambios' }}
        </button>
      </form>
    </Modal>
  </main>
</template>
