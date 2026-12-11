<script setup>
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import Chart from 'chart.js/auto'
import { cop } from '../format.js'
const props = defineProps({ rows: Array, donut: Boolean, title: String })
const canvas = ref(null)
let graph
function draw() {
  graph?.destroy()
  graph = null
  if (!canvas.value || !props.rows.some((row) => row.value)) return
  graph = new Chart(canvas.value, {
    type: props.donut ? 'doughnut' : 'bar',
    data: {
      labels: props.rows.map((row) => row.name),
      datasets: [
        {
          data: props.rows.map((row) => row.value),
          backgroundColor: ['#db5794', '#72c7ad', '#efba63', '#aa9fd6', '#dc978e'],
          borderWidth: 0,
          borderRadius: props.donut ? 0 : 5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      indexAxis: props.donut ? 'x' : 'y',
      plugins: {
        legend: { display: props.donut, position: 'bottom' },
        tooltip: { callbacks: { label: (ctx) => (props.donut ? cop(ctx.raw) : ctx.raw + ' unidades') } },
      },
      ...(props.donut
        ? { cutout: '68%' }
        : {
            scales: {
              x: { beginAtZero: true, ticks: { precision: 0 } },
              y: { grid: { display: false } },
            },
          }),
    },
  })
}
onMounted(draw)
watch(() => props.rows, draw, { deep: true, flush: 'post' })
onBeforeUnmount(() => graph?.destroy())
</script>
<template>
  <section class="panel chart-card">
    <h2>{{ title }}</h2>
    <div v-if="rows.some((r) => r.value)" class="chart">
      <canvas
        ref="canvas"
        role="img"
        :aria-label="rows.map((r) => r.name + ' ' + r.value).join(', ')"
      ></canvas>
    </div>
    <p v-else class="empty">Sin ventas en este período.</p>
  </section>
</template>
