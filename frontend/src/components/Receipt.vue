<script setup>
import { computed, ref } from 'vue'
import { Printer, CircleCheck } from 'lucide-vue-next'
import Modal from './Modal.vue'
import { cop, dateTime, payments } from '../format.js'
const props = defineProps({ sale: Object })
defineEmits(['close'])
const width = ref('80')
const change = computed(
  () =>
    props.sale.efectivo_recibido - (props.sale.pagos.find((p) => p.metodo === 'EFECTIVO')?.monto || 0),
)
function printReceipt() {
  window.print()
}
</script>
<template>
  <Modal
    :title="sale.estado === 'ANULADA' ? 'Venta anulada' : 'Recibo de venta'"
    @close="$emit('close')"
  >
    <div class="receipt" :style="{ '--paper': width + 'mm' }">
      <CircleCheck class="receipt-check" :size="32" />
      <h3>Gelato POS</h3>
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
    </div>
    <div class="actions">
      <select v-model="width" aria-label="Ancho de tirilla">
        <option value="80">80 mm</option>
        <option value="58">58 mm</option>
      </select>
      <button class="btn secondary" @click="printReceipt"><Printer :size="17" /> Imprimir</button>
      <button class="btn primary" @click="$emit('close')">Listo</button>
    </div>
  </Modal>
</template>
