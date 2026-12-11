<script setup>
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import Chart from 'chart.js/auto'
import { cop } from '../format.js'
const props = defineProps({
  rows: Array,
  donut: Boolean,
  title: String,
  vertical: Boolean,
  currency: Boolean,
  emptyText: { type: String, default: 'Sin ventas en este período.' },
})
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
          backgroundColor: [
            '#db5794',
            '#72c7ad',
            '#efba63',
            '#aa9fd6',
            '#dc978e',
            '#5b8def',
            '#9ca3af',
          ],
          borderWidth: 0,
          borderRadius: props.donut ? 0 : 5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      indexAxis: props.donut || props.vertical ? 'x' : 'y',
      plugins: {
        legend: { display: props.donut, position: 'bottom' },
        tooltip: {
          callbacks: {
            label: (ctx) =>
              props.donut || props.currency ? cop(ctx.raw) : ctx.raw + ' unidades',
          },
        },
      },
      ...(props.donut
        ? { cutout: '68%' }
        : props.vertical
          ? {
              scales: {
                x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true } },
                y: {
                  beginAtZero: true,
                  ticks: { callback: (value) => cop(value) },
                },
              },
            }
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
    <p v-else class="empty">{{ emptyText }}</p>
  </section>
</template>
