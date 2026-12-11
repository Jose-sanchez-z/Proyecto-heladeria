<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { X } from 'lucide-vue-next'

const props = defineProps({ title: String, description: String, wide: Boolean, busy: Boolean })
const emit = defineEmits(['close'])
const panel = ref(null)
const titleId = useId()
const previous = document.activeElement
const previousOverflow = document.body.style.overflow

function keydown(event) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    if (!props.busy) emit('close')
  }
  if (event.key !== 'Tab') return
  const nodes = [
    ...panel.value.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]',
    ),
  ].filter((node) => node.getClientRects().length)
  const first = nodes[0]
  const last = nodes.at(-1)
  if (!first) return event.preventDefault()
  if (
    !panel.value.contains(document.activeElement) ||
    (event.shiftKey && document.activeElement === first) ||
    (!event.shiftKey && document.activeElement === last)
  ) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  }
}

onMounted(() => {
  document.body.style.overflow = 'hidden'
  panel.value.focus()
  document.addEventListener('keydown', keydown)
})
onBeforeUnmount(() => {
  document.body.style.overflow = previousOverflow
  document.removeEventListener('keydown', keydown)
  if (previous instanceof HTMLElement) previous.focus()
})
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @mousedown.self="!busy && $emit('close')">
      <section
        ref="panel"
        class="modal"
        :class="{ 'modal-wide': wide }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
      >
        <div class="modal-head">
          <div>
            <h2 :id="titleId">{{ title }}</h2>
            <p v-if="description">{{ description }}</p>
          </div>
          <button
            type="button"
            class="icon-button"
            aria-label="Cerrar"
            :disabled="busy"
            @click="$emit('close')"
          >
            <X :size="22" />
          </button>
        </div>
        <slot />
      </section>
    </div>
  </Teleport>
</template>
