<script setup>
import { computed, ref, watch } from 'vue'
import Modal from './Modal.vue'
import { cop, payments } from '../format.js'
import { usePos } from '../store.js'
const emit = defineEmits(['close', 'paid'])
const store = usePos()
const mode = ref('EFECTIVO')
const amounts = ref({})
const received = ref(store.total)
const busy = ref(false)
const error = ref('')
const due = computed(() =>
  mode.value === 'MIXTO'
    ? Number(amounts.value.EFECTIVO || 0)
    : mode.value === 'EFECTIVO'
      ? store.total
      : 0,
)
const rows = computed(() =>
  mode.value === 'MIXTO'
    ? Object.entries(amounts.value)
        .filter(([, n]) => Number(n) > 0)
        .map(([metodo, n]) => ({ metodo, monto: Number(n) }))
    : [{ metodo: mode.value, monto: store.total }],
)
const remaining = computed(() => store.total - rows.value.reduce((sum, r) => sum + r.monto, 0))
const valid = computed(
  () =>
    !remaining.value &&
    (!due.value || received.value >= due.value) &&
    (mode.value !== 'MIXTO' || rows.value.length >= 2),
)
watch(due, (value) => {
  received.value = value
})
async function pay() {
  if (!valid.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    emit('paid', await store.charge(rows.value, Number(received.value)))
  } catch (e) {
    error.value = e.message
    await store.refreshCatalog().catch(() => {})
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <Modal title="Cobrar ticket" :busy="busy" @close="$emit('close')">
    <form @submit.prevent="pay">
      <fieldset :disabled="busy">
        <div class="amount-banner">
          <small>Total a cobrar</small><strong>{{ cop(store.total) }}</strong>
        </div>
        <div v-if="store.promoDiscount || store.discount" class="pair">
          <span>Descuentos aplicados</span>
          <b>{{ cop(-(store.promoDiscount + store.discount)) }}</b>
        </div>
        <label>Método de pago</label>
        <div class="chips">
          <button
            v-for="(name, id) in { ...payments, MIXTO: 'Pago mixto' }"
            :key="id"
            type="button"
            :class="{ selected: mode === id }"
            @click="mode = id"
          >
            {{ name }}
          </button>
        </div>
        <div v-if="mode === 'MIXTO'" class="form-grid">
          <label v-for="(name, id) in payments" :key="id"
            >{{ name
            }}<input
              v-model.number="amounts[id]"
              type="number"
              inputmode="numeric"
              min="0"
              step="1"
              placeholder="$ 0"
          /></label>
          <p class="span-all">
            Pendiente de distribuir <b>{{ cop(remaining) }}</b>
          </p>
        </div>
        <template v-if="due > 0">
          <label
            >Efectivo recibido<input
              v-model.number="received"
              type="number"
              inputmode="numeric"
              :min="due"
              step="1"
              required
          /></label>
          <div class="chips compact">
            <button type="button" @click="received = due">Monto exacto</button>
            <button
              v-for="n in [2000, 5000, 10000, 20000, 50000]"
              :key="n"
              type="button"
              @click="received = n"
            >
              {{ cop(n) }}
            </button>
          </div>
          <div class="pair change">
            <span>Cambio</span><b>{{ cop(Math.max(0, received - due)) }}</b>
          </div>
        </template>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <button class="btn primary full" :disabled="!valid || busy">
          {{ busy ? 'Registrando…' : 'Confirmar pago' }}
        </button>
      </fieldset>
    </form>
  </Modal>
</template>
