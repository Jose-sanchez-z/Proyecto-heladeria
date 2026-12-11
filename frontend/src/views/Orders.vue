<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { CakeSlice, Check, Copy, Plus, Wallet, XCircle } from 'lucide-vue-next'
import Modal from '../components/Modal.vue'
import { api, usePos } from '../store.js'
import { cop, dateOnly, dateTime, payments } from '../format.js'

const emit = defineEmits(['orders-changed'])
const store = usePos()
const todayLocal = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10)

const orders = ref([])
const entregasHoy = ref(0)
const activeCount = ref(0)
const saldoTotalPendiente = ref(0)
const filter = ref('ACTIVOS')
const busy = ref(false)
const modal = ref('')
const error = ref('')
const selectedOrder = ref(null)

const newForm = ref({
  cliente_nombre: '',
  cliente_telefono: '',
  descripcion_pedido: '',
  fecha_entrega: todayLocal(),
  hora_entrega: '15:00',
  total_pedido: '',
  costo_estimado: 0,
  anticipo: 0,
  metodo_pago: 'EFECTIVO',
  notas: '',
})

const payForm = ref({
  monto: '',
  metodo_pago: 'EFECTIVO',
  marcar_entregado: true,
})

const cancelPin = ref('')
const refundMethod = ref('')
const resolution = ref('')
const deliveryCost = ref(0)
const deliver = computed(
  () => payForm.value.marcar_entregado && payForm.value.monto === selectedOrder.value?.saldo_pendiente,
)

const stateLabels = {
  PENDIENTE: 'Pendiente',
  LISTO: 'Listo',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
}

const filterOptions = [
  ['ACTIVOS', 'Activos'],
  ['PENDIENTE', 'Pendientes'],
  ['LISTO', 'Listos'],
  ['ENTREGADO', 'Entregados'],
  ['CANCELADO', 'Cancelados'],
]

const newPending = computed(() =>
  Math.max(0, (Number(newForm.value.total_pedido) || 0) - (Number(newForm.value.anticipo) || 0)),
)

async function load() {
  try {
    const data = await api('/pedidos?estado=' + filter.value)
    orders.value = data.pedidos
    entregasHoy.value = data.entregas_hoy
    saldoTotalPendiente.value = data.saldo_total_pendiente ?? 0
    if (filter.value === 'ACTIVOS') activeCount.value = data.pedidos.length
  } catch (e) {
    store.notify(e.message, 'error')
  }
}

function urgency(order) {
  if (!['PENDIENTE', 'LISTO'].includes(order.estado)) return null
  const today = todayLocal()
  if (order.fecha_entrega < today) return { key: 'atrasado', label: 'Atrasado' }
  if (order.fecha_entrega === today) return { key: 'hoy', label: 'Entrega hoy' }
  return { key: 'proximo', label: 'Próximos días' }
}

function progressPct(order) {
  if (!order.total_pedido) return 0
  return Math.min(100, Math.round((order.total_abonado / order.total_pedido) * 100))
}

function openNewModal() {
  error.value = ''
  newForm.value = {
    cliente_nombre: '',
    cliente_telefono: '',
    descripcion_pedido: '',
    fecha_entrega: todayLocal(),
    hora_entrega: '15:00',
    total_pedido: '',
    costo_estimado: 0,
    anticipo: 0,
    metodo_pago: 'EFECTIVO',
    notas: '',
  }
  modal.value = 'nuevo'
}

function openPayModal(order) {
  selectedOrder.value = order
  error.value = ''
  payForm.value = {
    monto: order.saldo_pendiente,
    metodo_pago: 'EFECTIVO',
    marcar_entregado: true,
  }
  deliveryCost.value = order.costo_estimado
  modal.value = 'abonar'
}

function openCancelModal(order) {
  selectedOrder.value = order
  error.value = ''
  cancelPin.value = ''
  resolution.value = ''
  refundMethod.value = order.metodo_devolucion_sugerido ?? ''
  modal.value = 'cancelar'
}

async function submitNew() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const payload = {
      ...newForm.value,
      total_pedido: Number(newForm.value.total_pedido),
      anticipo: Number(newForm.value.anticipo) || 0,
    }
    await api('/pedidos', 'POST', payload)
    await store.refreshTurn()
    modal.value = ''
    store.notify('Encargo registrado correctamente.')
    await load()
    emit('orders-changed')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function submitPay() {
  if (busy.value || !selectedOrder.value) return
  busy.value = true
  error.value = ''
  try {
    const payload = {
      monto: Number(payForm.value.monto) || 0,
      metodo_pago: payForm.value.metodo_pago,
      marcar_entregado: deliver.value,
      ...(deliver.value && deliveryCost.value !== selectedOrder.value.costo_estimado
        ? { costo_estimado: deliveryCost.value }
        : {}),
    }
    await api(`/pedidos/${selectedOrder.value.id}/abonar`, 'POST', payload)
    await store.refreshTurn()
    modal.value = ''
    store.notify(
      payload.marcar_entregado ? 'Saldo cobrado y pedido entregado.' : 'Abono registrado.',
    )
    await load()
    emit('orders-changed')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}

async function markReady(order) {
  if (busy.value) return
  busy.value = true
  try {
    await api(`/pedidos/${order.id}/estado`, 'PATCH', { estado: 'LISTO' })
    store.notify('Pedido marcado como listo.')
    await load()
    emit('orders-changed')
  } catch (e) {
    store.notify(e.message, 'error')
  } finally {
    busy.value = false
  }
}

function closeCancelModal() {
  cancelPin.value = ''
  resolution.value = ''
  modal.value = ''
}

async function submitCancel() {
  if (busy.value || !selectedOrder.value) return
  busy.value = true
  error.value = ''
  try {
    await api(`/pedidos/${selectedOrder.value.id}/estado`, 'PATCH', {
      estado: 'CANCELADO',
      ...(selectedOrder.value.total_abonado > 0
        ? {
            pin_admin: cancelPin.value,
            resolucion_cancelacion: resolution.value,
            metodo_devolucion: resolution.value === 'DEVUELTO' ? refundMethod.value : undefined,
            total_abonado: selectedOrder.value.total_abonado,
          }
        : {}),
    })
    modal.value = ''
    store.notify('Pedido cancelado.')
    await load()
    emit('orders-changed')
    await store.refreshTurn().catch((e) => store.notify(e.message, 'error'))
  } catch (e) {
    error.value = e.message
    if (e.status === 409) await load()
  } finally {
    cancelPin.value = ''
    busy.value = false
  }
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback clásico para portapapeles restringido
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

async function copyWhatsApp(order) {
  const lines = [
    `¡Hola ${order.cliente_nombre}! Te confirmamos tu pedido en ${store.config.nombre_negocio}:`,
    `• Pedido: ${order.descripcion_pedido}`,
    `• Entrega: ${dateOnly(order.fecha_entrega)} a las ${order.hora_entrega}`,
    `• Valor total: ${cop(order.total_pedido)}`,
    `• Abonado: ${cop(order.total_abonado)}`,
    order.saldo_pendiente > 0
      ? `• Saldo pendiente al entregar: ${cop(order.saldo_pendiente)}`
      : '• Estado de pago: Pagado al 100%',
  ]
  if (await copyText(lines.join('\n')))
    store.notify('Mensaje de WhatsApp copiado.')
  else store.notify('No se pudo copiar el mensaje.', 'error')
}

watch(filter, load)
onMounted(load)
</script>

<template>
  <main class="page">
    <div class="page-head">
      <div>
        <h1>Pedidos y encargos</h1>
        <p>Tortas heladas, eventos y reservas con control de anticipos y saldos por turno.</p>
      </div>
      <button class="btn primary" type="button" @click="openNewModal">
        <Plus :size="18" /> Nuevo encargo
      </button>
    </div>

    <div class="kpi-grid orders-kpi-grid">
      <div class="panel kpi">
        <small>Entregas para hoy</small>
        <strong>{{ entregasHoy }}</strong>
      </div>
      <div class="panel kpi">
        <small>Pedidos pendientes</small>
        <strong>{{ activeCount }}</strong>
      </div>
      <div class="panel kpi">
        <small>Saldo total por cobrar</small>
        <strong>{{ cop(saldoTotalPendiente) }}</strong>
      </div>
    </div>

    <div class="chips">
      <button
        v-for="[id, label] in filterOptions"
        :key="id"
        :class="{ selected: filter === id }"
        @click="filter = id"
      >
        {{ label }}
      </button>
    </div>

    <div v-if="orders.length" class="orders-grid">
      <article
        v-for="order in orders"
        :key="order.id"
        class="panel order-card"
        :class="urgency(order) ? 'urgency-' + urgency(order).key : 'state-' + order.estado"
      >
        <div class="order-head">
          <div>
            <div class="inline">
              <h3>#{{ order.id }} · {{ order.cliente_nombre }}</h3>
              <span
                v-if="urgency(order)"
                class="order-badge"
                :class="'urgency-' + urgency(order).key"
              >
                {{ urgency(order).label }}
              </span>
              <span class="order-badge state-tag">{{ stateLabels[order.estado] }}</span>
            </div>
            <small>
              Entrega: {{ dateOnly(order.fecha_entrega) }} · {{ order.hora_entrega }}
              <template v-if="order.cliente_telefono"> · Tel: {{ order.cliente_telefono }}</template>
            </small>
          </div>
          <div class="order-total">
            <small>Total</small>
            <b>{{ cop(order.total_pedido) }}</b>
          </div>
        </div>

        <p class="order-desc">{{ order.descripcion_pedido }}</p>
        <small v-if="order.notas" class="order-notes">Notas: {{ order.notas }}</small>

        <p v-if="order.resolucion_cancelacion">
          {{ order.resolucion_cancelacion === 'DEVUELTO' ? 'Devuelto al cliente' : 'Anticipo retenido' }}
          · {{ cop(order.total_abonado) }} · Turno #{{ order.turno_cancelacion_id }}
        </p>
        <div v-else-if="order.estado !== 'CANCELADO'" class="order-progress-wrap">
          <div class="order-progress-bar">
            <i :style="{ width: progressPct(order) + '%' }"></i>
          </div>
          <small>
            Abonado: <b>{{ cop(order.total_abonado) }}</b> / Total:
            <b>{{ cop(order.total_pedido) }}</b> · Resta:
            <b>{{ cop(order.saldo_pendiente) }}</b>
          </small>
        </div>

        <div v-if="order.abonos?.length" class="order-abonos">
          <small v-for="ab in order.abonos" :key="ab.id">
            {{ dateTime(ab.fecha_hora) }} · {{ payments[ab.metodo_pago] }} ·
            {{ cop(ab.monto) }} (Turno #{{ ab.turno_id }})
          </small>
        </div>

        <div class="order-actions">
          <button
            v-if="order.estado === 'PENDIENTE'"
            class="btn secondary small"
            type="button"
            :disabled="busy"
            @click="markReady(order)"
          >
            <Check :size="15" /> Marcar listo
          </button>
          <button
            v-if="['PENDIENTE', 'LISTO'].includes(order.estado)"
            class="btn primary small"
            type="button"
            :disabled="busy"
            @click="openPayModal(order)"
          >
            <Wallet :size="15" />
            {{ order.saldo_pendiente > 0 ? 'Cobrar saldo y entregar' : 'Entregar pedido' }}
          </button>
          <button
            v-if="order.estado !== 'CANCELADO'"
            class="btn secondary small"
            type="button"
            @click="copyWhatsApp(order)"
          >
            <Copy :size="15" /> WhatsApp
          </button>
          <button
            v-if="['PENDIENTE', 'LISTO'].includes(order.estado)"
            class="btn secondary small"
            type="button"
            :disabled="busy"
            @click="openCancelModal(order)"
          >
            <XCircle :size="15" /> Cancelar
          </button>
        </div>
      </article>
    </div>
    <section v-else class="panel">
      <p class="empty">No hay pedidos en esta categoría.</p>
    </section>

    <Modal
      v-if="modal === 'nuevo'"
      title="Nuevo encargo"
      description="Si recibes anticipo ahora, ingresará automáticamente al turno de caja abierto."
      :busy="busy"
      @close="modal = ''"
    >
      <form @submit.prevent="submitNew">
        <div class="form-grid">
          <label
            >Nombre del cliente<input
              v-model.trim="newForm.cliente_nombre"
              maxlength="120"
              required
              placeholder="Ej. María Gómez"
          /></label>
          <label
            >WhatsApp / Teléfono<input
              v-model.trim="newForm.cliente_telefono"
              maxlength="30"
              placeholder="Ej. 3001234567"
          /></label>
          <label class="span-all"
            >Descripción del pedido<textarea
              v-model.trim="newForm.descripcion_pedido"
              maxlength="400"
              required
              placeholder="Ej. Torta helada 20 porciones, fresa y chocolate, mensaje Feliz Cumpleaños"
            ></textarea>
          </label>
          <label
            >Fecha de entrega<input v-model="newForm.fecha_entrega" type="date" required
          /></label>
          <label
            >Hora de entrega<input v-model="newForm.hora_entrega" type="time" required
          /></label>
          <label
            >Valor total (COP)<input
              v-model.number="newForm.total_pedido"
              type="number"
              min="1"
              step="1"
              required
          /></label>
          <label
            >Anticipo recibido (COP)<input
              v-model.number="newForm.anticipo"
              type="number"
              min="0"
              :max="newForm.total_pedido || undefined"
              step="1"
          /></label>
          <label class="span-all">
            Costo estimado de insumos (COP, opcional)
            <input
              v-model.number="newForm.costo_estimado"
              type="number"
              min="0"
              step="1"
              :max="newForm.total_pedido || undefined"
            />
          </label>
          <label v-if="Number(newForm.anticipo) > 0" class="span-all"
            >Método de pago del anticipo<select v-model="newForm.metodo_pago">
              <option v-for="(label, key) in payments" :key="key" :value="key">
                {{ label }}
              </option>
            </select></label
          >
          <div class="amount-banner span-all">
            <small>Saldo pendiente al entregar</small>
            <strong>{{ cop(newPending) }}</strong>
          </div>
          <label class="span-all"
            >Notas adicionales<input
              v-model.trim="newForm.notas"
              maxlength="300"
              placeholder="Opcional: decoración, vela, dedicatoria"
          /></label>
        </div>
        <p v-if="error" class="form-error">{{ error }}</p>
        <button class="btn primary full" :disabled="busy">
          <CakeSlice :size="17" /> Registrar encargo
        </button>
      </form>
    </Modal>

    <Modal
      v-if="modal === 'abonar' && selectedOrder"
      :title="
        selectedOrder.saldo_pendiente > 0
          ? 'Cobrar saldo / Abonar'
          : 'Confirmar entrega de pedido'
      "
      :description="`${selectedOrder.cliente_nombre} · ${selectedOrder.descripcion_pedido}`"
      :busy="busy"
      @close="modal = ''"
    >
      <form @submit.prevent="submitPay">
        <div class="amount-banner">
          <small>Saldo pendiente</small>
          <strong>{{ cop(selectedOrder.saldo_pendiente) }}</strong>
        </div>
        <template v-if="selectedOrder.saldo_pendiente > 0">
          <label
            >Monto a cobrar (COP)<input
              v-model.number="payForm.monto"
              type="number"
              min="1"
              :max="selectedOrder.saldo_pendiente"
              step="1"
              required
          /></label>
          <label
            >Método de pago<select v-model="payForm.metodo_pago">
              <option v-for="(label, key) in payments" :key="key" :value="key">
                {{ label }}
              </option>
            </select></label
          >
          <label class="check-row"
            ><input
              :checked="deliver"
              @change="payForm.marcar_entregado = $event.target.checked"
              type="checkbox"
              :disabled="Number(payForm.monto) < selectedOrder.saldo_pendiente"
            />Marcar como entregado al cobrar</label
          >
        </template>
        <label v-if="deliver">
          Costo estimado de insumos (COP, opcional)
          <input
            v-model.number="deliveryCost"
            type="number"
            min="0"
            step="1"
            :max="selectedOrder.total_pedido"
          />
        </label>
        <p v-if="error" class="form-error">{{ error }}</p>
        <button class="btn primary full" :disabled="busy">
          {{ deliver ? 'Confirmar cobro y entrega' : 'Registrar abono' }}
        </button>
      </form>
    </Modal>

    <Modal
      v-if="modal === 'cancelar' && selectedOrder"
      title="Cancelar pedido"
      :description="`#${selectedOrder.id} · ${selectedOrder.cliente_nombre}`"
      :busy="busy"
      @close="closeCancelModal"
    >
      <form @submit.prevent="submitCancel">
        <p>
          ¿Confirmas cancelar este encargo?
          <template v-if="selectedOrder.total_abonado > 0">
            Tiene abonos registrados por <b>{{ cop(selectedOrder.total_abonado) }}</b
            >.
          </template>
        </p>
        <fieldset v-if="selectedOrder.total_abonado > 0" class="cancel-options" :disabled="busy">
          <legend>Destino del anticipo</legend>
          <label class="check-row">
            <input v-model="resolution" type="radio" name="resolucion" value="DEVUELTO" required />
            <span>
              Devolver anticipo al cliente ({{ cop(selectedOrder.total_abonado) }})
              <small class="block">Se descuenta del medio elegido en el turno actual.</small>
            </span>
          </label>
          <label v-if="resolution === 'DEVUELTO'">
            Medio de devolución
            <select v-model="refundMethod" required>
              <option v-for="(label, key) in payments" :key="key" :value="key">{{ label }}</option>
            </select>
            <small v-if="refundMethod !== 'EFECTIVO'">El efectivo del cajón se mantiene.</small>
          </label>
          <label class="check-row">
            <input v-model="resolution" type="radio" name="resolucion" value="RETENIDO" required />
            <span>
              Retener anticipo por cancelación ({{ cop(selectedOrder.total_abonado) }})
              <small class="block">El dinero se conserva como penalidad por cancelación.</small>
            </span>
          </label>
        </fieldset>
        <label v-if="selectedOrder.total_abonado > 0"
          >PIN de administración<input
            v-model="cancelPin"
            type="password"
            inputmode="numeric"
            pattern="[0-9]{4}"
            maxlength="4"
            required
            autocomplete="off"
        /></label>
        <p v-if="error" class="form-error">{{ error }}</p>
        <button
          class="btn danger full"
          :disabled="busy || (selectedOrder.total_abonado > 0 && !resolution)"
        >
          Confirmar cancelación
        </button>
      </form>
    </Modal>
  </main>
</template>

<style scoped>
.cancel-options input[type='radio'] {
  flex: 0 0 18px;
  width: 18px;
  min-height: 18px;
  height: 18px;
  margin: 0;
  padding: 0;
  accent-color: var(--primary);
}
</style>
