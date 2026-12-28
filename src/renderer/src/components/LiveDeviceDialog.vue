<template>
  <DialogShell
    :open="open"
    :aria-label="$t('wiz_s3_title')"
    variant="workbench"
    width="760px"
    padding="0"
    initial-focus=".close-devices"
    :close-on-backdrop="!busy && !changed"
    :close-on-escape="!busy"
    @close="close"
  >
    <section class="devices">
      <header>
        <h2><Cable :size="20" /> {{ $t('wiz_s3_title') }}</h2>
        <span class="context"
          >{{ match.currentContext.groupName }} · {{ match.currentContext.contestantName }}</span
        >
        <button
          class="close-devices"
          type="button"
          :aria-label="$t('home_btn_close')"
          :disabled="busy"
          @click="close"
        >
          <X :size="18" />
        </button>
      </header>
      <div class="toolbar">
        <button type="button" class="button-secondary" :disabled="busy || scanning" @click="scan">
          <RefreshCw :size="14" /> {{ $t(scanning ? 'status_scanning' : 'btn_scan') }}
        </button>
        <button
          v-if="match.matchStatus.worker === 'error' || scanError"
          type="button"
          class="button-secondary"
          :disabled="busy || scanning"
          @click="retry()"
        >
          {{ $t('match_retry_failed_devices') }}
        </button>
        <span v-if="!scanning && !scanError">{{
          $t('status_found', { count: scanned.length })
        }}</span>
      </div>
      <p v-if="error || scanError" role="alert">{{ error || scanError }}</p>
      <p v-else-if="notice" role="status">{{ notice }}</p>
      <div class="judges">
        <div v-for="(judge, index) in draft" :key="judge.index" class="judge">
          <div class="identity">
            <strong>{{ judge.name }}</strong>
            <small
              >{{ $t('lbl_referee') }} {{ judge.index }} ·
              {{ $t(judge.mode === 'DUAL' ? 'opt_dual' : 'opt_single') }}</small
            >
          </div>
          <div class="slots">
            <div
              v-for="slot in slots.slice(0, judge.mode === 'DUAL' ? 2 : 1)"
              :key="slot.key"
              class="slot"
            >
              <label :for="`counter-${judge.index}-${slot.key}`">{{ $t(slot.label) }}</label>
              <select
                :id="`counter-${judge.index}-${slot.key}`"
                v-model="judge[slot.field]"
                :aria-label="`${judge.name} ${$t(slot.label)}`"
                :disabled="busy"
                @change="clearMessages"
              >
                <option :value="null">{{ $t('live_device_unbound') }}</option>
                <option
                  v-for="device in availableDevices(options, draft, index, slot.key)"
                  :key="device.address"
                  :value="device.address"
                >
                  {{ getDeviceDisplayName(device) }}
                </option>
              </select>
              <span v-if="judge[slot.field] !== original[index][slot.field]" class="pending">{{
                $t('live_device_pending')
              }}</span>
              <template v-else-if="judge[slot.field]">
                <span :class="status(judge, slot)">{{ $t('status_' + status(judge, slot)) }}</span>
                <button
                  type="button"
                  class="reconnect"
                  :disabled="busy || scanning || status(judge, slot) === 'connecting'"
                  :aria-label="`${$t('live_device_reconnect')} · ${judge.name} · ${$t(slot.label)}`"
                  @click="retry(judge[slot.field])"
                >
                  {{ $t('live_device_reconnect') }}
                </button>
              </template>
            </div>
          </div>
        </div>
      </div>
      <footer>
        <span>{{ $t('live_device_hint') }}</span>
        <button type="button" class="button-secondary" :disabled="busy" @click="close">
          {{ $t(changed ? 'btn_cancel' : 'home_btn_close') }}
        </button>
        <button
          type="button"
          class="button-primary"
          :disabled="busy || scanning || !changed"
          @click="apply"
        >
          {{ $t(saving ? 'status_connecting' : 'live_device_apply') }}
        </button>
      </footer>
    </section>
  </DialogShell>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Cable, RefreshCw, X } from 'lucide-vue-next'
import DialogShell from './DialogShell.vue'
import { useMatchStore } from '../stores/matchStore'
import { useDeviceStore } from '../stores/deviceStore'
import { useSettingsStore } from '../stores/settingsStore'
import {
  availableDevices,
  getDeviceDisplayName,
  includeBoundDevices
} from '../features/competitions/deviceOptions.mjs'

const props = defineProps({ open: Boolean })
const emit = defineEmits(['close'])
const { t } = useI18n()
const match = useMatchStore()
const devices = useDeviceStore()
const settings = useSettingsStore()
const slots = [
  { field: 'primaryDeviceId', label: 'lbl_pri', key: 'pri' },
  { field: 'secondaryDeviceId', label: 'lbl_sec', key: 'sec' }
]
const revision = ref(0)
const original = ref([])
const draft = ref([])
const scanned = ref([])
const scanning = ref(false)
const retrying = ref(false)
const saving = ref(false)
const error = ref('')
const scanError = ref('')
const notice = ref('')
let generation = 0
const busy = computed(() => saving.value || retrying.value)
const changed = computed(() =>
  draft.value.some((item, i) => slots.some(({ field }) => item[field] !== original.value[i][field]))
)
const options = computed(() =>
  includeBoundDevices(
    scanned.value,
    [...original.value, ...draft.value],
    settings.appSettings.device_remarks
  )
)

function status(judge, slot) {
  const value = match.referees[judge.index]?.status?.[slot.key]
  return value === 'connected' || value === 'connecting' ? value : 'error'
}

function clearMessages() {
  error.value = ''
  notice.value = ''
}

function setBindings(snapshot) {
  revision.value = snapshot.revision
  original.value = snapshot.referees
  draft.value = snapshot.referees.map((item) => ({ ...item }))
}

function close() {
  if (!busy.value) emit('close')
}

watch(
  () => props.open,
  async (open) => {
    const id = ++generation
    if (!open) return
    clearMessages()
    scanError.value = ''
    scanning.value = false
    scanned.value = []
    setBindings({ revision: 0, referees: [] })
    try {
      const snapshot = await match.getDeviceBindings()
      if (id !== generation) return
      setBindings(snapshot)
      await scan()
    } catch {
      if (id === generation) error.value = t('live_device_load_failed')
    }
  }
)

async function scan() {
  if (scanning.value || busy.value) return
  const id = generation
  scanning.value = true
  scanError.value = ''
  try {
    const results = await devices.scanDevices(true)
    if (id === generation) scanned.value = results
  } catch {
    if (id === generation) scanError.value = t('msg_scan_failed')
  } finally {
    if (id === generation) scanning.value = false
  }
}

async function retry(deviceId) {
  if (busy.value || scanning.value) return
  clearMessages()
  retrying.value = true
  try {
    if (deviceId) await match.reconnectDevice(revision.value, deviceId)
    else await devices.retryPlatformWorker()
    if (deviceId || match.matchStatus.worker === 'ready') notice.value = t('status_connected')
    else error.value = t('msg_timeout')
  } catch {
    error.value = t('live_device_retry_failed')
  } finally {
    retrying.value = false
  }
  if (scanError.value) await scan()
}

async function apply() {
  if (busy.value || scanning.value || !changed.value) return
  clearMessages()
  saving.value = true
  try {
    setBindings(await match.updateDeviceBindings(revision.value, draft.value))
    notice.value = t('live_device_applied')
  } catch (cause) {
    const message = String(cause?.message)
    if (message.includes('MATCH_BINDINGS_STALE')) error.value = t('live_device_load_failed')
    else if (message.includes('MATCH_BINDINGS_SAVE_FAILED'))
      error.value = t('live_device_save_failed')
    else error.value = t('live_device_apply_failed')
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.devices {
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 52px);
  font-size: 0.84rem;
}
header,
h2,
.toolbar,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
}
header {
  padding: 18px 20px 12px;
}
h2 {
  font-size: 1.05rem;
  margin: 0;
  flex: none;
}
.context {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.context,
small,
.toolbar,
footer span,
.slot label {
  color: var(--workbench-text-secondary);
  font-size: 0.78rem;
}
.close-devices,
.reconnect {
  margin-left: auto;
  cursor: pointer;
  padding: 5px;
  border: 0;
  border-radius: 4px;
  color: var(--workbench-text);
  background: transparent;
}
.close-devices:hover,
.reconnect:hover {
  background: var(--workbench-surface-hover);
}
.toolbar {
  padding: 0 20px 14px;
  flex-wrap: wrap;
}
.toolbar span {
  margin-left: auto;
}
.judges {
  overflow-y: auto;
  min-height: 0;
  background: var(--workbench-surface);
  border-block: 1px solid var(--workbench-border);
}
.judge {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(110px, 1fr) minmax(0, 3.4fr);
  padding: 14px 20px;
  gap: 14px;
}
.judge + .judge {
  border-top: 1px solid var(--workbench-border-subtle);
}
.identity,
.slots {
  display: grid;
  gap: 6px;
  overflow-wrap: anywhere;
  min-width: 0;
}
.slot {
  display: grid;
  align-items: center;
  grid-template-columns: 5.5em minmax(0, 1fr) 6.5em 5.5em;
  gap: 8px;
  font-size: 0.76rem;
}
select {
  min-width: 0;
  height: 35px;
  padding: 0 6px;
  font-size: 0.82rem;
  background: var(--workbench-input);
  color: var(--workbench-text);
  border: 1px solid var(--workbench-border);
  border-radius: 5px;
}
.reconnect {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.pending {
  grid-column: 3 / -1;
}
.pending,
.connecting {
  color: var(--workbench-warning);
}
.connected,
[role='status'] {
  color: var(--workbench-success);
}
.error,
[role='alert'] {
  color: var(--workbench-danger);
}
p {
  margin: 0;
  padding: 0 20px 12px;
}
footer {
  padding: 16px 20px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
footer span {
  flex: 1 1 240px;
  margin-right: auto;
  line-height: 1.55;
}
button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
@media (max-width: 680px) {
  .judge {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .identity {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
  }
  .slot {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }
  .slot select {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .pending {
    grid-column: 2 / -1;
  }
}
</style>
