<script setup>
import { computed, onMounted, ref } from 'vue'
import { ArrowDownUp, LockKeyhole, Wallet } from 'lucide-vue-next'
import { api, usePos } from '../store.js'
import { cop, dateTime, movementNames, payments } from '../format.js'
import Modal from '../components/Modal.vue'
import SalesTable from '../components/SalesTable.vue'
const emit = defineEmits(['closed'])
const store = usePos()
const modal = ref('')
const tab = ref('movimientos')
const previous = ref([])
const sales = ref([])
const type = ref('GASTO')
const concept = ref('')
const amount = ref('')
const counted = ref('')
const note = ref('')
const differenceLabel = computed(() => {
  const difference = Number(counted.value) - store.turn.total_efectivo_esperado
  if (difference > 0) return 'Sobrante'
  if (difference < 0) return 'Faltante'
  return 'Caja cuadrada'
})
const busy = ref(false)
const error = ref('')
async function load() {
  try {
    const [turn, history, own] = await Promise.all([
      api('/turno'),
      api('/turnos'),
      api('/ventas/propias'),
    ])
    store.turn = turn
    previous.value = history
    sales.value = own
  } catch (e) {
    store.notify(e.message, 'error')
  }
}
function open(which) {
  modal.value = which
  error.value = ''
  amount.value = ''
  concept.value = ''
  counted.value = ''
  note.value = ''
}
async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    if (modal.value === 'cierre') {
      const result = await api('/turno/cierre', 'POST', {
        efectivo_real_contado: Number(counted.value),
        observaciones: note.value,
      })
      store.notify('Turno cerrado. Diferencia: ' + cop(result.diferencia))
      store.resetCart()
      store.turn = null
      emit('closed')
    } else {
      store.turn = await api('/turno/movimientos', 'POST', {
        tipo: type.value,
        concepto: concept.value,
        monto: Number(amount.value),
      })
      store.notify('Movimiento registrado.')
    }
    modal.value = ''
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
onMounted(load)
</script>
<template>
  <main v-if="store.turn" class="page">
    <div class="page-head">
      <div>
        <h1>Caja y turnos</h1>
        <p>
          Turno #{{ store.turn.id }} · {{ store.user.nombre }} ·
          {{ dateTime(store.turn.fecha_apertura) }}
        </p>
      </div>
      <div class="actions">
        <button class="btn secondary" @click="open('movimiento')">
          <ArrowDownUp :size="17" /> Registrar movimiento
        </button>
        <button class="btn primary" @click="open('cierre')">
          <LockKeyhole :size="17" /> Cerrar turno
        </button>
      </div>
    </div>
    <div class="summary-grid">
      <section class="panel">
        <h2><Wallet :size="19" /> Efectivo en caja</h2>
        <div class="pair"><span>Base inicial</span>{{ cop(store.turn.base_inicial) }}</div>
        <div class="pair"><span>Ventas en efectivo</span>+ {{ cop(store.turn.pagos.EFECTIVO) }}</div>
        <div class="pair"><span>Ingresos extra</span>+ {{ cop(store.turn.ingresos_extra) }}</div>
        <div class="pair"><span>Gastos</span>− {{ cop(store.turn.gastos) }}</div>
        <div class="pair total">
          <b>Efectivo esperado</b><b>{{ cop(store.turn.total_efectivo_esperado) }}</b>
        </div>
      </section>
      <section class="panel">
        <h2>Pagos digitales</h2>
        <div v-for="method in ['NEQUI', 'DAVIPLATA', 'TRANSFERENCIA']" :key="method" class="pair">
          <span>{{ payments[method] }}</span
          ><b>{{ cop(store.turn.pagos[method]) }}</b>
        </div>
      </section>
    </div>
    <div class="chips">
      <button
        v-for="[id, label] in [
          ['movimientos', 'Movimientos de caja'],
          ['ventas', 'Mis ventas'],
          ['cierres', 'Turnos cerrados'],
        ]"
        :key="id"
        :class="{ selected: tab === id }"
        @click="tab = id"
      >
        {{ label }}
      </button>
    </div>
    <section class="panel">
      <template v-if="tab === 'movimientos'"
        ><h2>Movimientos del turno</h2>
        <div v-for="m in store.turn.movimientos" :key="m.id" class="pair list-item">
          <div>
            <b>{{ m.concepto }}</b
            ><small>{{ movementNames[m.tipo] }} · {{ dateTime(m.fecha_hora) }}</small>
          </div>
          <b>{{ cop(m.monto) }}</b>
        </div>
        <p v-if="!store.turn.movimientos.length" class="empty">
          Aún no hay movimientos de caja.
        </p></template
      >
      <template v-if="tab === 'ventas'"
        ><h2>Mis ventas recientes</h2>
        <SalesTable :rows="sales" @changed="load"
      /></template>
      <template v-if="tab === 'cierres'"
        ><h2>Últimos cierres</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Turno</th>
                <th>Empleado</th>
                <th>Cierre</th>
                <th>Esperado</th>
                <th>Contado</th>
                <th>Diferencia</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="t in previous" :key="t.id">
                <td>#{{ t.id }}</td>
                <td>{{ t.usuario }}</td>
                <td>{{ dateTime(t.fecha_cierre) }}</td>
                <td>{{ cop(t.total_efectivo_esperado) }}</td>
                <td>{{ cop(t.efectivo_real_contado) }}</td>
                <td>{{ cop(t.diferencia) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!previous.length" class="empty">Sin turnos cerrados.</p></template
      >
    </section>
    <Modal
      v-if="modal"
      :title="modal === 'cierre' ? 'Cerrar turno' : 'Registrar movimiento'"
      :busy="busy"
      @close="modal = ''"
    >
      <form @submit.prevent="submit">
        <template v-if="modal === 'cierre'">
          <div class="amount-banner">
            <small>Efectivo esperado</small
            ><strong>{{ cop(store.turn.total_efectivo_esperado) }}</strong>
          </div>
          <label
            >Efectivo físico contado<input
              v-model.number="counted"
              type="number"
              min="0"
              step="1"
              required
          /></label>
          <div v-if="counted !== ''" class="pair change">
            <b>{{ differenceLabel }}</b
            >{{ cop(Math.abs(counted - store.turn.total_efectivo_esperado)) }}
          </div>
          <label>Observaciones<textarea v-model="note" maxlength="500"></textarea></label>
          <p v-if="store.itemCount" class="form-error">
            Al cerrar se descartará el ticket pendiente de {{ cop(store.total) }}.
          </p> </template
        ><template v-else
          ><label
            >Tipo<select v-model="type">
              <option value="GASTO">Gasto menor</option>
              <option value="INGRESO_EXTRA">Ingreso extra</option>
            </select></label
          >
          <label
            >Concepto<input
              v-model.trim="concept"
              required
              maxlength="160"
              placeholder="Ej. Compra de hielo" /></label
          ><label>Monto en COP<input v-model.number="amount" type="number" min="1" required /></label
        ></template>
        <p v-if="error" class="form-error">{{ error }}</p>
        <button class="btn primary full" :disabled="busy">
          {{ modal === 'cierre' ? 'Confirmar cierre' : 'Registrar movimiento' }}
        </button>
      </form>
    </Modal>
  </main>
</template>
