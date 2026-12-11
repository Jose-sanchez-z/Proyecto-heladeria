<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { DatabaseBackup, Download } from 'lucide-vue-next'
import { api, usePos } from '../store.js'
import { cop, payments } from '../format.js'
import ReportChart from '../components/ReportChart.vue'
import SalesTable from '../components/SalesTable.vue'
const store = usePos()
const period = ref('dia'),
  from = ref(''),
  to = ref(''),
  employee = ref(''),
  users = ref([]),
  report = ref(null),
  error = ref('')
const query = computed(() =>
  new URLSearchParams({
    periodo: period.value,
    desde: from.value,
    hasta: to.value,
    empleado: employee.value,
  }).toString(),
)
let request = 0
async function load() {
  const id = ++request
  try {
    const result = await api('/reportes?' + query.value)
    if (id === request) {
      report.value = result
      error.value = ''
    }
  } catch (e) {
    if (id === request) {
      error.value = e.message
      report.value = null
    }
  }
}
function setPeriod(id) {
  period.value = id
  from.value = ''
  to.value = ''
}
const barRows = (rows) => rows.map((row) => ({ name: row.nombre, value: row.cantidad }))
onMounted(async () => {
  try {
    users.value = await api('/usuarios')
  } catch (e) {
    store.notify(e.message, 'error')
  }
})
watch(query, load, { immediate: true })
</script>
<template>
  <main class="page">
    <div class="page-head">
      <div>
        <h1>Reportes</h1>
        <p>Ventas, medios de pago y rentabilidad de la heladería.</p>
      </div>
      <div class="actions">
        <a class="btn secondary" href="/api/respaldo" download
          ><DatabaseBackup :size="17" /> Respaldo BD</a
        >
        <a class="btn primary" :href="'/api/reportes/csv?' + query" download
          ><Download :size="17" /> Exportar CSV</a
        >
      </div>
    </div>
    <div class="filters panel">
      <div class="chips">
        <button
          v-for="[id, name] in [
            ['dia', 'Día'],
            ['semana', 'Semana'],
            ['mes', 'Mes'],
          ]"
          :key="id"
          :class="{ selected: period === id && !from && !to }"
          @click="setPeriod(id)"
        >
          {{ name }}
        </button>
      </div>
      <label>Desde<input v-model="from" type="date" /></label
      ><label>Hasta<input v-model="to" type="date" /></label
      ><label
        >Empleado<select v-model="employee">
          <option value="">Todos</option>
          <option v-for="u in users" :key="u.id" :value="u.id">{{ u.nombre }}</option>
        </select></label
      >
    </div>
    <p v-if="error" class="form-error">{{ error }}</p>
    <template v-if="report"
      ><div class="kpi-grid">
        <div
          v-for="[id, name] in [
            ['ventas', 'Ventas totales'],
            ['efectivo', 'Efectivo en cajas abiertas'],
            ['digital', 'Total digital'],
            ['gastos', 'Gastos'],
            ['ganancia_neta', 'Ganancia neta'],
          ]"
          :key="id"
          class="panel kpi"
        >
          <small>{{ name }}</small
          ><strong>{{ cop(report.resumen[id]) }}</strong>
        </div>
      </div>
      <div class="charts">
        <ReportChart
          title="Ventas por método de pago"
          donut
          :rows="Object.entries(report.pagos).map(([key, value]) => ({ name: payments[key], value }))"
        />
        <ReportChart title="Top 5 productos" :rows="barRows(report.productos)" /><ReportChart
          title="Top 5 sabores"
          :rows="barRows(report.sabores)"
        />
      </div>
      <section class="panel">
        <h2>Historial de ventas</h2>
        <SalesTable :rows="report.ventas" @changed="load" />
      </section>
    </template>
  </main>
</template>
