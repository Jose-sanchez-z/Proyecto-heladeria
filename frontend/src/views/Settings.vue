<script setup>
import { computed, onMounted, ref } from 'vue'
import {
  DatabaseBackup,
  FolderOpen,
  ImagePlus,
  RefreshCw,
  Save,
  Trash2,
  Upload,
} from 'lucide-vue-next'
import Modal from '../components/Modal.vue'
import { api, usePos } from '../store.js'
import { dateTime } from '../format.js'

const store = usePos()
const defaults = (config) => ({
  ...config,
  ruta_respaldo: config.ruta_respaldo ?? '',
  respaldo_auto_cierre: config.respaldo_auto_cierre ?? 1,
})
const form = ref(defaults(store.config))
const error = ref('')
const busy = ref(false)
const uploading = ref(false)
const picking = ref(false)
const testing = ref(false)
const backupMessage = ref('')
const backups = ref(null)
const backupError = ref('')
const restoring = ref('')
const selectedBackup = ref(null)
const adminPin = ref('')
const restoreError = ref('')
const unsavedFolder = computed(() =>
  form.value.ruta_respaldo.trim() !== (store.config.ruta_respaldo || ''),
)

async function loadBackups() {
  backupError.value = ''
  try {
    backups.value = await api('/respaldos')
  } catch (err) {
    backups.value = null
    backupError.value = err.message
  }
}
onMounted(loadBackups)

function selectBackup(file) {
  if (restoring.value || testing.value || busy.value || unsavedFolder.value) return
  if (!window.confirm(`¿Restaurar ${file.archivo} del ${dateTime(file.fecha)}? Se reemplazarán los datos actuales.`)) return
  adminPin.value = ''
  restoreError.value = ''
  selectedBackup.value = file
}

async function restore() {
  const file = selectedBackup.value
  if (!file || restoring.value || unsavedFolder.value) return
  restoring.value = file.archivo
  backupError.value = ''
  try {
    const result = await api('/respaldos/restaurar', 'POST', {
      archivo: file.archivo,
      pin_admin: adminPin.value,
    })
    window.alert('Restauración completa. Copia preventiva guardada en la misma carpeta como ' +
      result.respaldo_preventivo + '. Vuelve a iniciar sesión.')
    window.location.reload()
  } catch (err) {
    restoreError.value = err.message
    restoring.value = ''
  } finally {
    adminPin.value = ''
  }
}

const lastBackupDate = computed(() =>
  form.value.ultimo_respaldo_fecha ? dateTime(form.value.ultimo_respaldo_fecha) : 'Sin registrar',
)
const backupStatus = computed(() => {
  const state = form.value.ultimo_respaldo_estado
  if (!state) return 'Todavía no se ha creado ningún respaldo.'
  return state === 'OK'
    ? 'El último respaldo se guardó correctamente.'
    : 'Último error: ' + state
})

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

function payload() {
  const clean = (value) => (value ?? '').trim()
  return {
    nombre_negocio: clean(form.value.nombre_negocio),
    eslogan: clean(form.value.eslogan),
    nit: clean(form.value.nit),
    telefono: clean(form.value.telefono),
    direccion: clean(form.value.direccion),
    mensaje_recibo: clean(form.value.mensaje_recibo),
    logo_base64: form.value.logo_base64 || null,
    ruta_respaldo: clean(form.value.ruta_respaldo),
    respaldo_auto_cierre: form.value.respaldo_auto_cierre ? 1 : 0,
  }
}

async function save() {
  if (busy.value || uploading.value) return
  busy.value = true
  error.value = ''
  try {
    store.config = { ...store.config, ...(await api('/configuracion', 'PUT', payload())) }
    form.value = defaults(store.config)
    await loadBackups()
    store.notify('Configuración guardada.')
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

async function selectFolder() {
  const picker = window.gelato?.selectBackupFolder
  if (!picker) {
    backupMessage.value =
      'Escribe o pega la ruta de una carpeta local, una USB o una carpeta de Google Drive / OneDrive.'
    return
  }
  picking.value = true
  backupMessage.value = ''
  try {
    const folder = await picker()
    if (folder) {
      form.value.ruta_respaldo = folder
      backupMessage.value = 'Carpeta seleccionada. Guarda los cambios para aplicarla.'
    }
  } catch {
    backupMessage.value = 'No se pudo abrir el selector de carpetas.'
  } finally {
    picking.value = false
  }
}

async function testBackup() {
  if (busy.value || testing.value || uploading.value) return
  testing.value = true
  error.value = ''
  backupMessage.value = ''
  try {
    store.config = { ...store.config, ...(await api('/configuracion', 'PUT', payload())) }
    form.value = defaults(store.config)
    const result = await api('/configuracion/respaldo-ahora', 'POST', {})
    store.config = { ...store.config, ...(await api('/configuracion')) }
    form.value = defaults(store.config)
    await loadBackups()
    if (result.ok) {
      backupMessage.value = 'Respaldo guardado en ' + result.ruta
      store.notify('Copia de respaldo creada correctamente.')
    } else {
      backupMessage.value = 'No se pudo crear el respaldo: ' + result.error
      store.notify('No se pudo crear el respaldo.', 'error')
    }
  } catch (err) {
    error.value = err.message
  } finally {
    testing.value = false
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
      <section class="panel span-all">
        <h2><DatabaseBackup :size="19" /> Respaldo automático</h2>
        <div class="backup-row">
          <div>
            <b>Respaldar al cerrar cada turno</b>
            <small>Copia consistente de la base de datos al finalizar la caja.</small>
          </div>
          <button
            type="button"
            class="switch"
            :class="{ on: !!form.respaldo_auto_cierre }"
            role="switch"
            :aria-checked="!!form.respaldo_auto_cierre"
            aria-label="Respaldo automático al cerrar turno"
            @click="form.respaldo_auto_cierre = form.respaldo_auto_cierre ? 0 : 1"
          >
            <span></span>
          </button>
        </div>
        <label class="backup-path">
          Carpeta de respaldos
          <span class="backup-input">
            <input
              v-model="form.ruta_respaldo"
              maxlength="500"
              autocomplete="off"
              :placeholder="backups?.ruta_respaldos || 'Carpeta predeterminada'"
            />
            <button
              type="button"
              class="btn secondary small"
              :disabled="picking"
              @click="selectFolder"
            >
              <FolderOpen :size="15" /> {{ picking ? 'Abriendo…' : 'Elegir carpeta...' }}
            </button>
          </span>
          <small>
            Puedes usar una carpeta local, una memoria USB o una carpeta sincronizada con Google
            Drive / OneDrive. Deja el campo vacío para usar Documentos/Respaldos_GelatoPOS.
          </small>
        </label>
        <div class="backup-status">
          <div>
            <small>Último respaldo: {{ lastBackupDate }}</small>
            <small>{{ backupStatus }}</small>
          </div>
          <button
            type="button"
            class="btn secondary small"
            :disabled="testing || busy || !!restoring"
            @click="testBackup"
          >
            <RefreshCw :size="15" /> {{ testing ? 'Comprobando…' : 'Probar respaldo ahora' }}
          </button>
        </div>
        <p v-if="backupMessage" class="backup-message">{{ backupMessage }}</p>
        <p v-if="backupError" class="form-error" role="alert">{{ backupError }}</p>
        <template v-if="backups">
          <aside v-if="!backups.es_ruta_externa_o_nube" class="backup-warning">
            <b>Protege tus datos ante robo o daño del computador.</b>
            Guarda los respaldos en una carpeta sincronizada con Google Drive o OneDrive,
            o en una memoria USB.
          </aside>
          <h3>Copias disponibles</h3>
          <small class="saved-folder">{{ backups.ruta_respaldos }}</small>
          <p v-if="unsavedFolder">Guarda la nueva carpeta antes de restaurar una copia.</p>
          <p v-else-if="!backups.respaldos.length">Todavía no hay copias en esta carpeta.</p>
          <ul v-else class="backup-list">
            <li v-for="file in backups.respaldos" :key="file.archivo">
              <div>
                <b>{{ file.archivo }}</b>
                <small>{{ dateTime(file.fecha) }} · {{ Math.ceil(file.bytes / 1024) }} KB</small>
              </div>
              <button
                class="btn secondary small"
                type="button"
                :disabled="busy || testing || !!restoring || uploading"
                :aria-label="'Restaurar ' + file.archivo"
                @click="selectBackup(file)"
              >
                {{ restoring === file.archivo ? 'Restaurando…' : 'Restaurar' }}
              </button>
            </li>
          </ul>
        </template>
      </section>
      <p v-if="error" class="form-error">{{ error }}</p>
      <div class="settings-actions">
        <button class="btn primary" :disabled="busy || uploading || testing || !!restoring">
          <Save :size="17" /> {{ busy ? 'Guardando…' : 'Guardar cambios' }}
        </button>
      </div>
    </form>
    <Modal
      v-if="selectedBackup"
      title="Confirmar restauración"
      :description="selectedBackup.archivo"
      :busy="!!restoring"
      @close="selectedBackup = null; adminPin = ''"
    >
      <form @submit.prevent="restore">
        <p>Se guardará una copia preventiva y se cerrarán todas las sesiones.</p>
        <label>PIN de administración
          <input v-model="adminPin" required type="password" inputmode="numeric"
            pattern="[0-9]{4}" maxlength="4" autocomplete="off" />
        </label>
        <p v-if="restoreError" class="form-error" role="alert">{{ restoreError }}</p>
        <button class="btn danger full" :disabled="!!restoring || adminPin.length !== 4">
          {{ restoring ? 'Restaurando…' : 'Confirmar restauración' }}
        </button>
      </form>
    </Modal>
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
.backup-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.backup-row small {
  display: block;
  margin-top: 3px;
}
.backup-row .switch {
  flex-shrink: 0;
}
.backup-path {
  display: grid;
  gap: 7px;
  margin-top: 18px;
  font-size: 14px;
}
.backup-input {
  display: flex;
  align-items: center;
  gap: 8px;
}
.backup-input input {
  flex: 1;
  min-width: 0;
}
.backup-input .btn {
  flex-shrink: 0;
  margin: 0;
}
.backup-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-top: 1px solid var(--line);
  margin-top: 16px;
  padding-top: 14px;
}
.backup-status small {
  display: block;
}
.backup-status .btn {
  flex-shrink: 0;
  margin: 0;
}
.backup-message {
  margin-top: 12px;
  border-radius: 9px;
  background: #f1f8f3;
  color: #1b6b4d;
  padding: 9px 12px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.backup-warning {
  margin-top: 16px;
  padding: 12px;
  border-radius: 10px;
  background: #fff5d9;
  color: #70460e;
}
.backup-warning b, .backup-list small {
  display: block;
}
h3 {
  margin: 20px 0 4px;
}
.saved-folder, .backup-list b {
  overflow-wrap: anywhere;
}
.backup-list {
  padding: 0;
  max-height: 340px;
  overflow: auto;
}
.backup-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid var(--line);
}
@media (max-width: 900px) {
  .settings-grid {
    grid-template-columns: 1fr;
  }
  .backup-status {
    align-items: flex-start;
    flex-direction: column;
  }
  .backup-input {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
