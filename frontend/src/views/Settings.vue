<script setup>
import { ref } from 'vue'
import { ImagePlus, Save, Trash2, Upload } from 'lucide-vue-next'
import { api, usePos } from '../store.js'

const store = usePos()
const form = ref({ ...store.config })
const error = ref('')
const busy = ref(false)
const uploading = ref(false)

function resizeImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'))
    reader.onload = () => {
      const image = new Image()
      image.onerror = () => reject(new Error('El archivo no es una imagen válida.'))
      image.onload = () => {
        const scale = Math.min(1, 200 / Math.max(image.width, image.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.width * scale))
        canvas.height = Math.max(1, Math.round(image.height * scale))
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/png'))
      }
      image.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

async function selectLogo(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    error.value = 'Selecciona una imagen PNG, JPEG o WebP.'
    return
  }
  if (file.size > 10 * 1024 * 1024) {
    error.value = 'La imagen debe pesar menos de 10 MB.'
    return
  }
  error.value = ''
  uploading.value = true
  try {
    form.value.logo_base64 = await resizeImage(file)
  } catch (err) {
    error.value = err.message
  } finally {
    uploading.value = false
  }
}

async function save() {
  if (busy.value || uploading.value) return
  busy.value = true
  error.value = ''
  try {
    const clean = (value) => (value ?? '').trim()
    const data = {
      nombre_negocio: clean(form.value.nombre_negocio),
      eslogan: clean(form.value.eslogan),
      nit: clean(form.value.nit),
      telefono: clean(form.value.telefono),
      direccion: clean(form.value.direccion),
      mensaje_recibo: clean(form.value.mensaje_recibo),
      logo_base64: form.value.logo_base64 || null,
    }
    store.config = { ...store.config, ...(await api('/configuracion', 'PUT', data)) }
    form.value = { ...store.config }
    store.notify('Configuración guardada.')
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="page">
    <div class="page-head">
      <div>
        <h1>Configuración</h1>
        <p>Personaliza los datos del negocio que aparecen en la app y en los recibos.</p>
      </div>
    </div>
    <form class="settings-grid" @submit.prevent="save">
      <section class="panel">
        <h2>Datos del negocio</h2>
        <div class="form-grid">
          <label class="span-all"
            >Nombre del negocio
            <input
              v-model="form.nombre_negocio"
              required
              maxlength="80"
              autocomplete="organization"
          /></label>
          <label class="span-all"
            >Eslogan<input v-model="form.eslogan" maxlength="80" autocomplete="off"
          /></label>
          <label>NIT<input v-model="form.nit" maxlength="40" autocomplete="off" /></label>
          <label
            >Teléfono<input
              v-model="form.telefono"
              maxlength="40"
              inputmode="tel"
              autocomplete="tel"
          /></label>
          <label class="span-all"
            >Dirección<input v-model="form.direccion" maxlength="120" autocomplete="street-address"
          /></label>
          <label class="span-all"
            >Mensaje del recibo<textarea
              v-model="form.mensaje_recibo"
              maxlength="160"
              rows="2"
            ></textarea>
          </label>
        </div>
      </section>
      <section class="panel">
        <h2>Logotipo</h2>
        <div class="logo-row">
          <span class="logo-preview">
            <img v-if="form.logo_base64" :src="form.logo_base64" alt="Vista previa del logo" />
            <ImagePlus v-else :size="28" />
          </span>
          <div class="logo-actions">
            <label class="btn secondary small logo-picker">
              <Upload :size="15" /> Subir logo
              <input type="file" accept="image/png,image/jpeg,image/webp" @change="selectLogo" />
            </label>
            <button
              v-if="form.logo_base64"
              type="button"
              class="btn secondary small"
              @click="form.logo_base64 = null"
            >
              <Trash2 :size="15" /> Quitar
            </button>
            <small>PNG, JPEG o WebP. La imagen se ajusta a 200 × 200 px.</small>
          </div>
        </div>
        <p class="logo-note">Se muestra en la barra lateral y en la pantalla de acceso.</p>
      </section>
      <p v-if="error" class="form-error">{{ error }}</p>
      <div class="settings-actions">
        <button class="btn primary" :disabled="busy || uploading">
          <Save :size="17" /> {{ busy ? 'Guardando…' : 'Guardar cambios' }}
        </button>
      </div>
    </form>
  </main>
</template>

<style scoped>
.settings-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
}
.settings-grid > .form-error,
.settings-actions {
  grid-column: 1 / -1;
}
.settings-grid > .form-error {
  margin: 0;
}
.settings-actions {
  display: flex;
  justify-content: flex-end;
}
.logo-row {
  display: flex;
  align-items: center;
  gap: 16px;
}
.logo-preview {
  display: grid;
  place-items: center;
  width: 96px;
  height: 96px;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px dashed #ded7df;
  border-radius: 16px;
  background: #faf7f9;
  color: #b9aab4;
}
.logo-preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #fff;
}
.logo-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.logo-actions small {
  flex-basis: 100%;
}
.logo-picker {
  margin: 0;
  cursor: pointer;
}
.logo-picker input {
  position: absolute;
  width: 1px;
  height: 1px;
  min-height: 0;
  padding: 0;
  border: 0;
  opacity: 0;
}
.logo-note {
  margin-top: 18px;
  font-size: 13px;
  color: var(--muted);
}
@media (max-width: 900px) {
  .settings-grid {
    grid-template-columns: 1fr;
  }
}
</style>
