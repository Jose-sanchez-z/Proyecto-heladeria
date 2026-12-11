<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { CircleCheck, ClipboardList, Printer } from 'lucide-vue-next'
import Modal from './Modal.vue'
import { cop, dateTime, payments } from '../format.js'
import { usePos } from '../store.js'
const store = usePos()
const props = defineProps({ sale: Object })
defineEmits(['close'])
const width = ref('80')
const mode = ref('recibo')
let restore = null
const change = computed(
  () =>
    props.sale.efectivo_recibido - (props.sale.pagos.find((p) => p.metodo === 'EFECTIVO')?.monto || 0),
)
const commandTime = computed(() =>
  props.sale.fecha_hora
    ? new Intl.DateTimeFormat('es-CO', {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'America/Bogota',
      }).format(new Date(props.sale.fecha_hora))
    : '—',
)
function printReceipt() {
  window.print()
}
async function printCommand() {
  mode.value = 'comanda'
  await nextTick()
  restore = () => {
    mode.value = 'recibo'
    window.removeEventListener('afterprint', restore)
    restore = null
  }
  window.addEventListener('afterprint', restore)
  window.print()
}
onBeforeUnmount(() => {
  if (restore) window.removeEventListener('afterprint', restore)
})
</script>
<template>
  <Modal
    :title="
      mode === 'comanda'
        ? 'Comanda de barra'
        : sale.estado === 'ANULADA'
          ? 'Venta anulada'
          : 'Recibo de venta'
    "
    @close="$emit('close')"
  >
    <div v-if="mode === 'comanda'" class="receipt comanda" :style="{ '--paper': width + 'mm' }">
      <h3>{{ store.config.nombre_negocio }}</h3>
      <p class="comanda-title">COMANDA DE BARRA</p>
      <div class="comanda-sale">
        <strong>#{{ sale.id }}</strong><b>Hora {{ commandTime }}</b>
      </div>
      <p>Atendió {{ sale.empleado }}</p>
      <hr />
      <div v-for="item in sale.items" :key="item.id" class="comanda-item">
        <div class="comanda-line">
          <b>{{ item.cantidad }} ×</b><strong>{{ item.nombre_producto }}</strong>
        </div>
        <p v-if="item.personalizacion.sabores.length">
          <b>Sabores:</b>
          {{ item.personalizacion.sabores.map((flavor) => flavor.nombre).join(', ') }}
        </p>
        <p v-if="item.personalizacion.toppings.length">
          <b>Adiciones:</b>
          {{ item.personalizacion.toppings.map((topping) => topping.nombre).join(', ') }}
        </p>
      </div>
    </div>
    <div v-else class="receipt" :style="{ '--paper': width + 'mm' }">
      <CircleCheck class="receipt-check" :size="32" />
      <h3>{{ store.config.nombre_negocio }}</h3>
      <p v-if="store.config.eslogan">{{ store.config.eslogan }}</p>
      <p v-if="store.config.nit">NIT {{ store.config.nit }}</p>
      <p v-if="store.config.direccion">{{ store.config.direccion }}</p>
      <p v-if="store.config.telefono">Tel. {{ store.config.telefono }}</p>
      <hr />
      <p>Venta #{{ sale.id }} · {{ sale.estado }}</p>
      <p>{{ dateTime(sale.fecha_hora) }}</p>
      <p>Atendió {{ sale.empleado }}</p>
      <hr />
      <div v-for="item in sale.items" :key="item.id" class="receipt-item">
        <div class="pair">
          <b>{{ item.cantidad }} × {{ item.nombre_producto }}</b
          ><span>{{ cop(item.subtotal) }}</span>
        </div>
        <small>{{
          [...item.personalizacion.sabores, ...item.personalizacion.toppings]
            .map((i) => i.nombre)
            .join(', ')
        }}</small>
      </div>
      <hr />
      <div v-if="sale.descuento" class="pair"><span>Descuento</span>{{ cop(sale.descuento) }}</div>
      <div class="pair total">
        <strong>Total</strong><strong>{{ cop(sale.total) }}</strong>
      </div>
      <div v-for="p in sale.pagos" :key="p.metodo" class="pair">
        <span>{{ payments[p.metodo] }}</span
        ><span>{{ cop(p.monto) }}</span>
      </div>
      <div v-if="sale.efectivo_recibido" class="pair">
        <span>Recibido</span><span>{{ cop(sale.efectivo_recibido) }}</span>
      </div>
      <div v-if="sale.efectivo_recibido" class="pair">
        <span>Cambio</span><b>{{ cop(change) }}</b>
      </div>
      <p v-if="sale.motivo_anulacion">Motivo de anulación: {{ sale.motivo_anulacion }}</p>
      <p v-if="store.config.mensaje_recibo" class="receipt-message">
        {{ store.config.mensaje_recibo }}
      </p>
    </div>
    <div class="actions">
      <select v-model="width" aria-label="Ancho de tirilla">
        <option value="80">80 mm</option>
        <option value="58">58 mm</option>
      </select>
      <button class="btn secondary" @click="printReceipt"><Printer :size="17" /> Imprimir</button>
      <button class="btn secondary" @click="printCommand">
        <ClipboardList :size="17" /> Comanda barra
      </button>
      <button class="btn primary" @click="$emit('close')">Listo</button>
    </div>
  </Modal>
</template>

<style scoped>
.receipt-message {
  margin-top: 12px;
  font-weight: 650;
}
</style>
