<template>
  <DialogShell
    :open="Boolean(target)"
    :aria-label="$t('match_reentry_title')"
    variant="workbench"
    @close="finish(null)"
  >
    <div v-if="target" class="reentry">
      <h3>{{ $t('match_reentry_title') }}</h3>
      <p>
        <strong>{{ target.name }}</strong> · {{ target.groupName }} ·
        {{ $t('attempt_label', { number: target.attemptNumber }) }} ·
        {{ $t(`match_attempt_${target.status}`) }}
      </p>
      <button type="button" class="resume" @click="finish('resume')">
        <strong>{{ $t('dashboard_continue_scoring') }}</strong>
        <span>{{ $t('match_resume_hint') }}</span>
      </button>
      <button type="button" class="restart" @click="finish('restart')">
        <strong>{{ $t('match_restart_scoring') }}</strong>
        <span>{{ $t('match_restart_hint') }}</span>
      </button>
      <button type="button" class="cancel" @click="finish(null)">{{ $t('btn_cancel') }}</button>
    </div>
  </DialogShell>
</template>

<script setup>
import { onBeforeUnmount, ref } from 'vue'
import DialogShell from './DialogShell.vue'
import { needsReentry } from '../features/competitions/progress.mjs'

const target = ref(null)
let resolveChoice

// undefined means first entry, null means the operator cancelled.
function choose(player, groupName, attemptNumber) {
  if (target.value) return null
  if (!needsReentry(player)) return undefined
  target.value = { name: player.name, status: player.status, groupName, attemptNumber }
  return new Promise((resolve) => {
    resolveChoice = resolve
  })
}

function finish(choice) {
  target.value = null
  resolveChoice?.(choice)
  resolveChoice = undefined
}

onBeforeUnmount(() => finish(null))
defineExpose({ choose })
</script>

<style scoped>
.reentry {
  display: grid;
  gap: 10px;
  overflow-wrap: anywhere;
}
h3,
p {
  margin: 0;
}
p,
button span {
  color: var(--workbench-text-secondary);
  font-size: 0.85rem;
}
p {
  margin-bottom: 6px;
}
button {
  background: var(--workbench-surface);
  color: var(--workbench-text);
  border: 1px solid var(--workbench-border);
  border-radius: 6px;
  text-align: left;
  padding: 11px 14px;
  cursor: pointer;
}
button:hover {
  background: var(--workbench-surface-hover);
}
button span {
  display: block;
  margin-top: 3px;
}
.resume {
  border-color: var(--workbench-accent);
  background: var(--workbench-accent-soft);
}
.restart strong {
  color: var(--workbench-danger);
}
.cancel {
  justify-self: end;
  padding: 6px 16px;
}
</style>
