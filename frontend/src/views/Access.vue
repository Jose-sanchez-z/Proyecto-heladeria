<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  Delete as Backspace,
  CircleCheck,
  IceCreamCone,
  LockKeyhole,
  ShieldCheck,
  UserRound,
  Wallet,
  MapPin,
  CalendarDays,
} from 'lucide-vue-next'
import Brand from '../components/Brand.vue'
import { api, usePos } from '../store.js'

const emit = defineEmits(['ready'])
const store = usePos()
const profiles = ref([])
const selected = ref(null)
const digits = ref('')
const newPin = ref('')
const repeatPin = ref('')
const pinDialog = ref(null)
watch(() => store.user?.requiere_cambio_pin, (required) => {
  if (required) pinDialog.value.showModal()
  else pinDialog.value.close()
}, { flush: 'post' })
const base = ref('')
const error = ref('')
const busy = ref(false)
const loading = ref(true)
const stage = computed(() => (store.user ? 'turno' : selected.value ? 'pin' : 'perfil'))

async function loadProfiles() {
  loading.value = true
  error.value = ''
  try {
    profiles.value = await api('/perfiles')
  } catch (err) {
    error.value = err.message
  } finally {
    loading.value = false
  }
}

async function submitPin() {
  if (busy.value || digits.value.length !== 4 || !selected.value) return
  busy.value = true
  error.value = ''
  try {
    const user = await api('/sesion', 'POST', { usuario_id: selected.value.id, pin: digits.value })
    digits.value = ''
    if (!user.requiere_cambio_pin) await store.refreshTurn()
    store.user = user
    if (!user.requiere_cambio_pin && store.turn) emit('ready')
  } catch (err) {
    error.value = err.message
    digits.value = ''
  } finally {
    busy.value = false
  }
}

async function changePin() {
  if (busy.value) return
  if (newPin.value !== repeatPin.value) {
    error.value = 'Los PIN no coinciden.'
    return
  }
  busy.value = true
  error.value = ''
  try {
    store.user = await api('/auth/cambiar-pin-inicial', 'POST', { nuevo_pin: newPin.value })
    await store.refreshTurn()
    if (store.turn) emit('ready')
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
    newPin.value = repeatPin.value = ''
  }
}

function addDigit(n) {
  if (busy.value || digits.value.length === 4) return
  error.value = ''
  digits.value += n
  if (digits.value.length === 4) submitPin()
}

function goBack() {
  error.value = ''
  selected.value = null
  digits.value = ''
}

async function logout() {
  error.value = ''
  try {
    await api('/sesion', 'DELETE')
    store.user = null
    newPin.value = repeatPin.value = ''
    goBack()
    await loadProfiles()
  } catch (err) {
    error.value = err.message
  }
}

async function openTurn() {
  error.value = ''
  busy.value = true
  try {
    store.turn = await api('/turno', 'POST', { base_inicial: Number(base.value) })
    emit('ready')
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

function keypad(event) {
  if (stage.value !== 'pin') return
  if (/^\d$/.test(event.key)) addDigit(event.key)
  else if (event.key === 'Backspace' && !busy.value) digits.value = digits.value.slice(0, -1)
  else if (event.key === 'Escape' && !busy.value) goBack()
}

onMounted(() => {
  if (store.user?.requiere_cambio_pin) pinDialog.value.showModal()
  loadProfiles()
  window.addEventListener('keydown', keypad)
})
onBeforeUnmount(() => window.removeEventListener('keydown', keypad))
</script>

<template>
  <div class="access-page">
    <dialog ref="pinDialog" aria-labelledby="change-pin-title" @cancel.prevent>
      <h2 id="change-pin-title">Por seguridad, cambia tu PIN de fábrica antes de continuar</h2>
      <p>{{ store.user?.nombre }}, elige un PIN de cuatro dígitos distinto del actual, de 1234 y de 0000.</p>
      <form class="open-turn-form" @submit.prevent="changePin">
        <label>Nuevo PIN
          <input v-model="newPin" type="password" inputmode="numeric" autocomplete="new-password"
            pattern="[0-9]{4}" maxlength="4" required autofocus />
        </label>
        <label>Confirma el PIN
          <input v-model="repeatPin" type="password" inputmode="numeric" autocomplete="new-password"
            pattern="[0-9]{4}" maxlength="4" required />
        </label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <button class="btn primary full" :disabled="busy">Guardar PIN y continuar</button>
        <button class="btn secondary full" type="button" :disabled="busy" @click="logout">Cerrar sesión</button>
      </form>
    </dialog>
    <header class="access-header">
      <Brand />
      <div class="header-status"><span class="status-dot"></span>Sistema local</div>
    </header>
    <main class="access-shell">
      <section class="access-art">
        <div class="access-art-copy">
          <span class="art-label"><span class="art-rule"></span> GESTIÓN DE HELADERÍA</span>
          <h1>Punto de<br /><em>venta.</em></h1>
          <p>{{ store.config.eslogan || 'Ventas, inventario y caja por turnos.' }}</p>
        </div>
        <img
          class="art-photo"
          src="/images/gelato.webp"
          alt="Helado artesanal de fresa, pistacho y vainilla"
        />
        <div class="art-caption"><IceCreamCone :size="15" /> Fresa, pistacho y vainilla</div>
      </section>
      <section class="access-content">
        <div class="access-card">
          <div v-if="stage === 'perfil'">
            <div class="access-heading-icon"><UserRound :size="24" /></div>
            <h2>Selecciona tu perfil</h2>
            <p>Elige tu cuenta para ingresar con tu PIN.</p>
            <p v-if="loading" class="empty">Cargando perfiles…</p>
            <div v-else class="profile-list">
              <button
                v-for="(profile, index) in profiles"
                :key="profile.id"
                class="profile-button"
                @click="selected = profile"
              >
                <span class="profile-icon" :data-index="index % 3">
                  <component :is="profile.rol === 'ADMIN' ? ShieldCheck : UserRound" :size="23" />
                </span>
                <span class="profile-text"
                  ><strong>{{ profile.nombre }}</strong
                  ><small>{{
                    profile.rol === 'ADMIN' ? 'Administración' : 'Caja y ventas'
                  }}</small></span
                >
                <ArrowRight :size="19" />
              </button>
            </div>
            <button v-if="error" class="btn secondary" @click="loadProfiles">Volver a cargar</button>
          </div>
          <div v-else-if="stage === 'pin'">
            <button class="back-button" :disabled="busy" @click="goBack">
              <ArrowLeft :size="17" /> Cambiar de perfil
            </button>
            <div class="access-heading-icon"><LockKeyhole :size="24" /></div>
            <h2>{{ selected.nombre }}</h2>
            <p>Ingresa tu PIN de cuatro dígitos.</p>
            <div class="pin-dots" :aria-label="digits.length + ' dígitos ingresados'">
              <span v-for="index in 4" :key="index" :class="{ filled: index <= digits.length }"></span>
            </div>
            <div class="keypad">
              <button v-for="number in 9" :key="number" :disabled="busy" @click="addDigit(number)">
                {{ number }}
              </button>
              <button :disabled="busy" aria-label="Borrar PIN" @click="digits = ''">
                <Backspace :size="23" />
              </button>
              <button :disabled="busy" @click="addDigit(0)">0</button>
              <button :disabled="busy || digits.length !== 4" aria-label="Ingresar" @click="submitPin">
                <CircleCheck :size="23" />
              </button>
            </div>
            <p v-if="busy" class="access-status" role="status">Verificando PIN…</p>
          </div>
          <div v-else-if="!store.user.requiere_cambio_pin">
            <button class="back-button" :disabled="busy" @click="logout">
              <ArrowLeft :size="17" /> Cambiar de perfil
            </button>
            <div class="access-heading-icon"><Wallet :size="24" /></div>
            <h2>Abrir turno</h2>
            <p>Hola, {{ store.user.nombre }}. Ingresa el efectivo inicial de tu caja.</p>
            <form class="open-turn-form" @submit.prevent="openTurn">
              <label for="base-inicial">Base inicial en efectivo</label>
              <div class="money-input">
                <span>$</span
                ><input
                  id="base-inicial"
                  v-model="base"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  step="1"
                  required
                  placeholder="0"
                />
              </div>
              <button class="btn primary full" :disabled="busy">
                {{ busy ? 'Abriendo…' : 'Abrir turno' }} <ArrowRight :size="18" />
              </button>
            </form>
          </div>
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
          <div class="access-footer"><LockKeyhole :size="14" /> Acceso con PIN de 4 dígitos</div>
        </div>
      </section>
    </main>
    <footer class="access-bottom">
      <span><MapPin :size="14" /> {{ store.config.direccion || 'Colombia · COP' }}</span
      ><span
        ><CalendarDays :size="14" />{{
          new Intl.DateTimeFormat('es-CO', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: 'America/Bogota',
          }).format(new Date())
        }}</span
      >
    </footer>
  </div>
</template>

<style scoped>
dialog {
  margin: auto;
  border: 0;
  border-radius: 20px;
  padding: 24px;
  width: min(420px, 94vw);
  color: inherit;
}
dialog::backdrop {
  background: rgb(30 18 28 / 55%);
}
dialog h2 {
  font-size: 21px;
  margin-bottom: 10px;
}
dialog input {
  width: 100%;
}
</style>
