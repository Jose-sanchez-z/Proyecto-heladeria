<script setup>
import { ref } from 'vue'
import { api, usePos } from '../store.js'
import { cop, dateTime } from '../format.js'
import Modal from './Modal.vue'
import Receipt from './Receipt.vue'
defineProps({ rows: Array })
const emit = defineEmits(['changed'])
const store = usePos()
const selected = ref(null)
const receipt = ref(null)
const pin = ref('')
const reason = ref('')
const error = ref('')
const busy = ref(false)
async function view(id) {
  try {
    receipt.value = await api('/ventas/' + id)
  } catch (e) {
    store.notify(e.message, 'error')
  }
}
function start(row) {
  selected.value = row
  reason.value = ''
  pin.value = ''
  error.value = ''
}
async function cancel() {
  if (busy.value) return
  busy.value = true
  try {
    await api('/ventas/' + selected.value.id + '/anulacion', 'POST', {
      pin: pin.value,
      motivo: reason.value,
    })
    selected.value = null
    store.notify('Venta anulada e inventario reintegrado.')
    emit('changed')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
    pin.value = ''
  }
}
</script>
<template>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Venta</th>
          <th>Fecha</th>
          <th>Empleado</th>
          <th>Total</th>
          <th>Estado</th>
          <th>Acciones</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td>#{{ row.id }}</td>
          <td>{{ dateTime(row.fecha_hora) }}</td>
          <td>{{ row.empleado }}</td>
          <td>{{ cop(row.total) }}</td>
          <td>
            <span class="pill" :class="{ muted: row.estado === 'ANULADA' }">{{
              row.estado === 'ANULADA' ? 'Anulada' : 'Completada'
            }}</span>
          </td>
          <td>
            <div class="inline">
              <button class="text-btn" @click="view(row.id)">Recibo</button
              ><button
                v-if="row.estado === 'COMPLETADA'"
                class="text-btn danger-text"
                @click="start(row)"
              >
                Anular
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="!rows.length" class="empty">Aún no hay ventas en este historial.</p>
  </div>
  <Receipt v-if="receipt" :sale="receipt" @close="receipt = null" />
  <Modal
    v-if="selected"
    :title="'Anular venta #' + selected.id"
    description="Se reintegrarán los insumos y se descontará la venta del reporte."
    :busy="busy"
    @close="selected = null"
  >
    <form @submit.prevent="cancel">
      <label
        >Motivo de anulación<textarea v-model.trim="reason" required maxlength="300"></textarea>
      </label>
      <label
        >PIN de administración<input
          v-model="pin"
          type="password"
          inputmode="numeric"
          pattern="[0-9]{4}"
          maxlength="4"
          required
          autocomplete="off"
      /></label>
      <p v-if="error" class="form-error">{{ error }}</p>
      <button class="btn danger full" :disabled="busy">Confirmar anulación</button>
    </form>
  </Modal>
</template>
