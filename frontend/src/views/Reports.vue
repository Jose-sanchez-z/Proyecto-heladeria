<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  DatabaseBackup,
  Download,
  Plus,
  ShieldAlert,
  Ban,
  TriangleAlert,
} from 'lucide-vue-next'
import { api, usePos } from '../store.js'
import {
  cop,
  dateOnly,
  dateTime,
  expenseCategories,
  operatingPaymentMethods,
  payments,
  quantity,
  units,
} from '../format.js'
import Modal from '../components/Modal.vue'
import ReportChart from '../components/ReportChart.vue'
import SalesTable from '../components/SalesTable.vue'
const store = usePos()
const emit = defineEmits(['navigate'])
const todayLocal = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10)
const period = ref('dia'),
  from = ref(''),
  to = ref(''),
  employee = ref(''),
  users = ref([]),
  report = ref(null),
  operatingExpenses = ref([]),
  critical = ref([]),
  error = ref(''),
  showOperatingList = ref(false),
  showExpenseModal = ref(false),
  savingExpense = ref(false),
  expenseError = ref(''),
  expenseToVoid = ref(null),
  voidReason = ref(''),
  expenseForm = ref({
    fecha_gasto: todayLocal(),
    categoria: 'ARRIENDO',
    concepto: '',
    monto: '',
    metodo_pago: 'TRANSFERENCIA',
  })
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
    const [result, expenses] = await Promise.all([
      api('/reportes?' + query.value),
      api('/gastos-operativos?' + query.value),
    ])
    if (id === request) {
      report.value = result
      operatingExpenses.value = expenses
      error.value = ''
    }
  } catch (e) {
    if (id === request) {
      error.value = e.message
      report.value = null
      operatingExpenses.value = []
    }
  }
}
function openExpenseModal() {
  expenseError.value = ''
  expenseForm.value = {
    fecha_gasto: todayLocal(),
    categoria: 'ARRIENDO',
    concepto: '',
    monto: '',
    metodo_pago: 'TRANSFERENCIA',
  }
  showExpenseModal.value = true
}
async function submitExpense() {
  if (savingExpense.value) return
  savingExpense.value = true
  expenseError.value = ''
  try {
    await api('/gastos-operativos', 'POST', {
      ...expenseForm.value,
      monto: Number(expenseForm.value.monto),
    })
    showExpenseModal.value = false
    showOperatingList.value = true
    store.notify('Gasto operativo registrado.')
    await load()
  } catch (e) {
    expenseError.value = e.message
  } finally {
    savingExpense.value = false
  }
}
function openVoidModal(item) {
  voidReason.value = ''
  expenseError.value = ''
  expenseToVoid.value = item
}
async function voidExpense() {
  if (savingExpense.value || voidReason.value.length < 4) return
  savingExpense.value = true
  expenseError.value = ''
  try {
    await api('/gastos-operativos/' + expenseToVoid.value.id, 'DELETE', { motivo: voidReason.value })
    expenseToVoid.value = null
    store.notify('Gasto operativo anulado.')
    await load()
  } catch (e) {
    expenseError.value = e.message
  } finally {
    savingExpense.value = false
  }
}
const categoryRows = computed(() =>
  (report.value?.gastos_por_categoria ?? []).map((row) => ({
    name: row.nombre,
    value: row.total,
  })),
)
function auditStatusClass(estado) {
  if (estado === 'Alerta') return 'status-alerta'
  if (estado === 'Observación') return 'status-observacion'
  return 'status-normal'
}
function setPeriod(id) {
  period.value = id
  from.value = ''
  to.value = ''
}
const comparedKpis = { ventas: 'ventas_pct', gastos: 'gastos_pct', ganancia_neta: 'ganancia_pct' }
function trendFor(id) {
  const key = comparedKpis[id]
  return key ? (report.value?.resumen?.comparacion?.[key] ?? null) : undefined
}
function trendClass(value) {
  if (value === null || value === undefined || value === 0) return 'trend-neutral'
  return value > 0 ? 'trend-up' : 'trend-down'
}
function trendText(value) {
  if (value === null || value === undefined) return 'Sin datos previos'
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}% vs período anterior`
}
const hourRows = computed(() =>
  (report.value?.ventas_por_hora ?? []).map((row) => ({ name: row.etiqueta, value: row.total })),
)
function marginClass(value) {
  if (value >= 50) return 'margin-high'
  if (value >= 25) return 'margin-mid'
  return 'margin-low'
}
function coverageLabel(item) {
  if (item.stock_actual <= 0) return 'Agotado'
  if (item.dias_restantes === null) return 'Stock bajo'
  if (item.dias_restantes === 0) return 'Menos de 1 día'
  return `~${item.dias_restantes} ${item.dias_restantes === 1 ? 'día' : 'días'}`
}
async function loadCritical() {
  try {
    const { insumos } = await api('/inventario')
    critical.value = insumos
      .filter(
        (item) =>
          item.activo &&
          (item.nivel_alerta === 'AGOTADO' ||
            item.stock_actual <= item.stock_minimo ||
            (item.dias_restantes !== null && item.dias_restantes < 3)),
      )
      .sort((a, b) => (a.dias_restantes ?? 999) - (b.dias_restantes ?? 999))
  } catch {
    critical.value = []
  }
}
const barRows = (rows) => rows.map((row) => ({ name: row.nombre, value: row.cantidad }))
onMounted(async () => {
  loadCritical()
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
        <button class="btn secondary" type="button" @click="openExpenseModal">
          <Plus :size="17" /> Registrar gasto fijo
        </button>
        <a class="btn secondary" href="/api/respaldo" download
          ><DatabaseBackup :size="17" /> Respaldo BD</a
        >
        <a class="btn primary" :href="'/api/reportes/csv?' + query" download
          ><Download :size="17" /> Exportar CSV</a
        >
      </div>
    </div>
    <section v-if="critical.length" class="panel critical-panel">
      <div class="section-heading">
        <h2><TriangleAlert :size="19" /> Reposición urgente</h2>
        <button class="btn secondary small" type="button" @click="emit('navigate', 'inventory')">
          Ir a Inventario <ArrowRight :size="16" />
        </button>
      </div>
      <p>Sabores e insumos con menos de 3 días de inventario restante o por debajo del mínimo.</p>
      <div class="critical-list">
        <span
          v-for="item in critical"
          :key="item.id"
          class="forecast-badge"
          :class="'level-' + item.nivel_alerta"
        >
          {{ item.nombre }} · {{ coverageLabel(item) }}
        </span>
      </div>
    </section>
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
      ><section
        v-if="report.alertas_comportamiento?.length"
        class="panel behavior-alerts-panel"
      >
        <div class="section-heading">
          <div>
            <h2><ShieldAlert :size="19" /> Alertas de comportamiento detectadas</h2>
            <small>Patrones inusuales en anulaciones, descuentos o diferencias de caja.</small>
          </div>
          <small>{{ report.alertas_comportamiento.length }} alertas</small>
        </div>
        <div class="behavior-alert-list">
          <div
            v-for="(alert, index) in report.alertas_comportamiento"
            :key="`${alert.usuario_id}-${alert.tipo}-${index}`"
            class="behavior-alert-card"
            :class="'severity-' + alert.severidad"
          >
            <div>
              <div class="inline">
                <span
                  class="audit-badge"
                  :class="alert.severidad === 'ALTA' ? 'status-alerta' : 'status-observacion'"
                >
                  Severidad {{ alert.severidad }}
                </span>
                <b>{{ alert.empleado }} · {{ alert.titulo }}</b>
              </div>
              <small>{{ alert.detalle }}</small>
            </div>
            <button
              class="btn secondary small"
              type="button"
              @click="
                employee = Number(employee) === alert.usuario_id ? '' : alert.usuario_id
              "
            >
              {{
                Number(employee) === alert.usuario_id ? 'Ver todos' : 'Filtrar empleado'
              }}
            </button>
          </div>
        </div>
      </section>
      <div class="kpi-grid">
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
          <small
            v-if="comparedKpis[id]"
            class="kpi-trend"
            :class="trendClass(trendFor(id))"
          >
            {{ trendText(trendFor(id)) }}
          </small>
        </div>
      </div>
      <section class="panel income-statement">
        <div class="section-heading">
          <h2>Estado de Resultados</h2>
          <small>Ventas, insumos, gastos y mermas del período.</small>
        </div>
        <div class="statement-rows">
          <div class="pair">
            <span>Ventas totales</span>
            <b>{{ cop(report.resumen.ventas) }}</b>
          </div>
          <small v-if="report.resumen.anticipos_retenidos" class="pair">
            Anticipos retenidos incluidos en ventas
            <span>{{ cop(report.resumen.anticipos_retenidos) }}</span>
          </small>
          <small v-if="report.resumen.devoluciones_pedidos" class="pair">
            Devoluciones de pedidos descontadas de ventas
            <span>{{ cop(report.resumen.devoluciones_pedidos) }}</span>
          </small>
          <div class="pair">
            <span>− Costo de insumos</span>
            <span>{{ cop(-report.resumen.costo_insumos) }}</span>
          </div>
          <div class="pair statement-subtotal">
            <b>= Utilidad bruta</b>
            <b>{{ cop(report.resumen.utilidad_bruta) }}</b>
          </div>
          <div class="pair">
            <span>− Gastos de caja</span>
            <span>− {{ cop(report.resumen.gastos_caja) }}</span>
          </div>
          <div class="pair">
            <span>− Gastos operativos (Arriendo/Servicios/Nómina)</span>
            <span>− {{ cop(report.resumen.gastos_operativos) }}</span>
          </div>
          <div class="pair">
            <span>− Costo de mermas (derretido/vencido)</span>
            <span>− {{ cop(report.resumen.costo_mermas) }}</span>
          </div>
          <div class="pair total">
            <b>= Ganancia neta real</b>
            <b :class="report.resumen.ganancia_neta < 0 ? 'statement-negative' : 'statement-positive'">
              {{ cop(report.resumen.ganancia_neta) }}
            </b>
          </div>
        </div>
      </section>
      <ReportChart
        class="chart-wide"
        title="Ventas por hora del día"
        vertical
        currency
        :rows="hourRows"
      />
      <div class="charts">
        <ReportChart
          title="Ventas por método de pago"
          donut
          :rows="Object.entries(report.pagos).map(([key, value]) => ({ name: payments[key], value }))"
        />
        <ReportChart
          title="Gastos por categoría"
          donut
          empty-text="Sin gastos en este período."
          :rows="categoryRows"
        />
        <ReportChart title="Top 5 productos" :rows="barRows(report.productos)" /><ReportChart
          title="Top 5 sabores"
          :rows="barRows(report.sabores)"
        />
      </div>
      <section class="panel">
        <div class="section-heading">
          <div>
            <h2>Gastos operativos del período ({{ operatingExpenses.length }})</h2>
            <small>Total de gastos activos: {{ cop(report.resumen.gastos_operativos) }}</small>
          </div>
          <button
            class="btn secondary small"
            type="button"
            @click="showOperatingList = !showOperatingList"
          >
            <component :is="showOperatingList ? ChevronUp : ChevronDown" :size="16" />
            {{ showOperatingList ? 'Ocultar lista' : 'Ver gastos operativos' }}
          </button>
        </div>
        <div v-if="showOperatingList" class="operating-list">
          <div v-if="operatingExpenses.length" class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Categoría</th>
                  <th>Concepto</th>
                  <th>Método</th>
                  <th>Registrado por</th>
                  <th>Monto</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in operatingExpenses" :key="item.id">
                  <td>{{ dateOnly(item.fecha_gasto) }}</td>
                  <td>{{ expenseCategories[item.categoria] ?? item.categoria }}</td>
                  <td>
                    <b>{{ item.concepto }}</b>
                  </td>
                  <td>{{ operatingPaymentMethods[item.metodo_pago] ?? item.metodo_pago }}</td>
                  <td>{{ item.usuario }}</td>
                  <td>
                    <b>{{ cop(item.monto) }}</b>
                  </td>
                  <td class="row-actions">
                    <div v-if="item.estado === 'ANULADO'" class="voided-expense">
                      <strong>Anulado</strong>
                      <small>{{ item.motivo_anulacion }}</small>
                    </div>
                    <button v-else class="btn secondary small" type="button" @click="openVoidModal(item)">
                      <Ban :size="15" /> Anular
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="empty">No hay gastos operativos registrados en este período.</p>
        </div>
      </section>
      <section class="panel profitability-panel">
        <div class="section-heading">
          <h2>Rentabilidad por producto</h2>
          <small>Ingresos netos, costo real de insumos y margen.</small>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Producto</th>
                <th>Vendidos</th>
                <th>Ingresos</th>
                <th>Costo insumos</th>
                <th>Ganancia neta</th>
                <th>Margen %</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in report.rentabilidad_productos" :key="row.producto_id">
                <td>
                  <b>{{ row.nombre }}</b>
                </td>
                <td>{{ row.unidades_vendidas }}</td>
                <td>{{ cop(row.ingresos) }}</td>
                <td>{{ cop(row.costo_insumos) }}</td>
                <td>{{ cop(row.ganancia) }}</td>
                <td>
                  <span class="margin-badge" :class="marginClass(row.margen_pct)">
                    {{ row.margen_pct }}%
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!report.rentabilidad_productos.length" class="empty">
          Sin ventas en este período.
        </p>
      </section>
      <section class="panel">
        <div class="section-heading">
          <div>
            <h2>Control de mermas</h2>
            <small>Pérdidas registradas por derretido, vencimiento, rotura o cortesías.</small>
          </div>
          <small>{{ report.reporte_mermas?.total_eventos ?? 0 }} registros</small>
        </div>
        <div class="waste-summary">
          <div class="waste-kpi">
            <small>Costo total perdido en mermas</small>
            <strong>{{ cop(report.reporte_mermas?.total_costo ?? 0) }}</strong>
            <small>{{ report.reporte_mermas?.total_eventos ?? 0 }} eventos en el período</small>
          </div>
          <div class="waste-causes">
            <div
              v-for="cause in report.reporte_mermas?.por_causa ?? []"
              :key="cause.causa"
              class="waste-cause-card"
            >
              <small>{{ cause.nombre }}</small>
              <b>{{ cop(cause.costo_total) }}</b>
              <small
                >{{ cause.cantidad_eventos }}
                {{ cause.cantidad_eventos === 1 ? 'evento' : 'eventos' }}</small
              >
            </div>
            <p v-if="!report.reporte_mermas?.por_causa?.length" class="empty">
              Sin pérdidas por merma en este período.
            </p>
          </div>
        </div>
        <div v-if="report.reporte_mermas?.detalle?.length" class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Insumo</th>
                <th>Causa</th>
                <th>Cantidad</th>
                <th>Costo perdido</th>
                <th>Motivo</th>
                <th>Usuario</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in report.reporte_mermas.detalle" :key="item.id">
                <td>{{ dateTime(item.fecha_hora) }}</td>
                <td>
                  <b>{{ item.insumo }}</b>
                </td>
                <td>{{ item.causa_nombre }}</td>
                <td>{{ quantity(item.cantidad) }} {{ units[item.unidad_medida] }}</td>
                <td>
                  <b>{{ cop(item.costo_total) }}</b>
                </td>
                <td>{{ item.motivo }}</td>
                <td>{{ item.empleado }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section class="panel">
        <div class="section-heading">
          <div>
            <h2>Auditoría por empleado</h2>
            <small>Comparativo de ventas, anulaciones, descuentos y arqueos de caja.</small>
          </div>
        </div>
        <div v-if="report.resumen_empleados?.length" class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Empleado</th>
                <th>Ventas realizadas</th>
                <th>Anulaciones (cant. / monto)</th>
                <th>Descuentos aplicados</th>
                <th>Cierres con diferencia / Saldo acumulado</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="emp in report.resumen_empleados" :key="emp.usuario_id">
                <td>
                  <b>{{ emp.nombre }}</b>
                  <small>{{ emp.rol === 'ADMIN' ? 'Administración' : 'Caja y ventas' }}</small>
                </td>
                <td>
                  <b>{{ emp.ventas_completadas }}</b>
                  <small>{{ cop(emp.monto_vendido) }}</small>
                </td>
                <td>
                  <b>{{ emp.anulaciones_cantidad }}</b> ({{ emp.tasa_anulacion_pct }}%)
                  <small>{{ cop(emp.anulaciones_monto) }}</small>
                </td>
                <td>
                  <b>{{ emp.descuentos_cantidad }}</b>
                  <small>{{ cop(emp.descuentos_monto) }}</small>
                </td>
                <td>
                  <b>{{ emp.cierres_con_diferencia }}</b>
                  <span v-if="emp.cierres_con_faltante">
                    ({{ emp.cierres_con_faltante }} falt.)
                  </span>
                  <small>Saldo: {{ cop(emp.diferencia_acumulada) }}</small>
                </td>
                <td>
                  <span class="audit-badge" :class="auditStatusClass(emp.estado)">
                    {{ emp.estado }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="empty">Sin empleados para auditar en este período.</p>
      </section>
      <section class="panel">
        <h2>Historial de ventas</h2>
        <SalesTable :rows="report.ventas" @changed="load" />
      </section>
    </template>
    <Modal
      v-if="expenseToVoid"
      title="Anular gasto operativo"
      :description="expenseToVoid.concepto + ' · ' + cop(expenseToVoid.monto)"
      :busy="savingExpense"
      @close="expenseToVoid = null"
    >
      <form @submit.prevent="voidExpense">
        <label>Motivo de anulación (mínimo 4 caracteres)
          <textarea v-model.trim="voidReason" required minlength="4" maxlength="300" rows="3"></textarea>
        </label>
        <p>El registro quedará en el historial y se excluirá del total de gastos.</p>
        <p v-if="expenseError" class="form-error">{{ expenseError }}</p>
        <button class="btn primary" :disabled="savingExpense || voidReason.length < 4">
          Confirmar anulación
        </button>
      </form>
    </Modal>
    <Modal
      v-if="showExpenseModal"
      title="Registrar gasto fijo"
      description="Registra gastos pagados por administración sin afectar el efectivo del cajón."
      :busy="savingExpense"
      @close="showExpenseModal = false"
    >
      <form @submit.prevent="submitExpense">
        <label
          >Fecha del gasto<input v-model="expenseForm.fecha_gasto" type="date" required
        /></label>
        <label
          >Categoría<select v-model="expenseForm.categoria">
            <option v-for="(label, key) in expenseCategories" :key="key" :value="key">
              {{ label }}
            </option>
          </select></label
        >
        <label
          >Método de pago<select v-model="expenseForm.metodo_pago">
            <option v-for="(label, key) in operatingPaymentMethods" :key="key" :value="key">
              {{ label }}
            </option>
          </select></label
        >
        <label
          >Concepto<input
            v-model.trim="expenseForm.concepto"
            required
            maxlength="160"
            placeholder="Ej. Arriendo local o factura de energía"
        /></label>
        <label
          >Monto en COP<input
            v-model.number="expenseForm.monto"
            type="number"
            min="1"
            step="1"
            required
        /></label>
        <p v-if="expenseError" class="form-error">{{ expenseError }}</p>
        <button class="btn primary full" :disabled="savingExpense">Guardar gasto</button>
      </form>
    </Modal>
  </main>
</template>
<style scoped>
.voided-expense {
  max-width: 240px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.voided-expense strong {
  display: inline-block;
  padding: 3px 8px;
  border-radius: 12px;
  background: #fbe6e8;
  color: #982137;
}
.statement-rows {
  display: grid;
  gap: 0.45rem;
}
.statement-subtotal {
  padding-top: 0.45rem;
  border-top: 1px dashed rgba(0, 0, 0, 0.12);
}
.statement-positive {
  color: #166534;
}
.statement-negative {
  color: #b91c1c;
}
.operating-list {
  margin-top: 0.75rem;
}
.row-actions {
  text-align: right;
  white-space: nowrap;
}
</style>
