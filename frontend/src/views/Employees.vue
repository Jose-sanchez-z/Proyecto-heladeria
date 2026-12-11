<script setup>
import { onMounted, ref } from 'vue'
import { Plus, Pencil } from 'lucide-vue-next'
import { api, usePos } from '../store.js'
import Modal from '../components/Modal.vue'
const store = usePos()
const users = ref([])
const form = ref(null)
const error = ref('')
const busy = ref(false)
async function load() {
  try {
    users.value = await api('/usuarios')
  } catch (e) {
    store.notify(e.message, 'error')
  }
}
function edit(user) {
  form.value = {
    id: user?.id,
    nombre: user?.nombre || '',
    rol: user?.rol || 'CAJERO',
    activo: user ? Boolean(user.activo) : true,
    pin: '',
  }
  error.value = ''
}
async function save() {
  if (busy.value) return
  busy.value = true
  try {
    const u = form.value
    await api('/usuarios' + (u.id ? '/' + u.id : ''), u.id ? 'PUT' : 'POST', u)
    form.value = null
    store.notify('Perfil guardado.')
    if (u.id === store.user.id) {
      if (u.pin || !u.activo || store.user.rol !== u.rol) {
        store.resetCart()
        store.turn = null
        store.user = null
        return
      }
      store.user.nombre = u.nombre
    }
    await load()
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = false
  }
}
onMounted(load)
</script>
<template>
  <main class="page">
    <div class="page-head">
      <div>
        <h1>Empleados</h1>
        <p>Gestiona los perfiles, permisos y PIN de acceso.</p>
      </div>
      <button class="btn primary" @click="edit(null)"><Plus :size="18" /> Nuevo perfil</button>
    </div>
    <section class="panel">
      <h2>Perfiles de acceso</h2>
      <div v-for="u in users" :key="u.id" class="pair list-item">
        <div class="inline">
          <span class="avatar">{{ u.nombre[0] }}</span>
          <div>
            <b>{{ u.nombre }}</b
            ><small
              >{{ u.rol === 'ADMIN' ? 'Administración' : 'Caja y ventas' }} ·
              {{ u.activo ? 'Activo' : 'Inactivo' }}</small
            >
          </div>
        </div>
        <button class="btn secondary small" @click="edit(u)"><Pencil :size="15" /> Editar</button>
      </div>
    </section>
    <Modal
      v-if="form"
      :title="form.id ? 'Editar perfil' : 'Nuevo perfil'"
      :busy="busy"
      @close="form = null"
      ><form @submit.prevent="save">
        <label>Nombre<input v-model.trim="form.nombre" required maxlength="70" /></label
        ><label
          >Rol<select v-model="form.rol">
            <option value="CAJERO">Caja y ventas</option>
            <option value="ADMIN">Administración</option>
          </select></label
        >
        <label
          >{{ form.id ? 'Nuevo PIN (opcional)' : 'PIN de acceso'
          }}<input
            v-model="form.pin"
            type="password"
            inputmode="numeric"
            pattern="[0-9]{4}"
            maxlength="4"
            :required="!form.id"
            autocomplete="new-password"
        /></label>
        <label class="check-row"><input v-model="form.activo" type="checkbox" />Perfil activo</label>
        <p v-if="error" class="form-error">{{ error }}</p>
        <button class="btn primary full" :disabled="busy">Guardar perfil</button>
      </form></Modal
    >
  </main>
</template>
