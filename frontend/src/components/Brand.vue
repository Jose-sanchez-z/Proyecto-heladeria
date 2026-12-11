<script setup>
import { IceCreamCone } from 'lucide-vue-next'
import { usePos } from '../store.js'
const store = usePos()
</script>

<template>
  <div class="brand">
    <span class="brand-mark">
      <img v-if="store.config.logo_base64" :src="store.config.logo_base64" alt="" />
      <IceCreamCone v-else :size="24" :stroke-width="2.2" />
    </span>
    <span class="brand-name">{{ store.config.nombre_negocio }}</span>
  </div>
</template>

<style scoped>
.brand {
  min-width: 0;
}
.brand > span.brand-name {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: clamp(18px, 1.8vw, 29px);
  letter-spacing: -0.045em;
}
.brand-mark img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #fff;
  border-radius: inherit;
}
</style>
