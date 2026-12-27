<template>
  <section class="group-settings" :aria-label="$t('wiz_group_settings')">
    <label v-if="!completed" class="sync-check">
      <input v-model="sync" type="checkbox" :disabled="disabled" />
      {{ $t('wiz_sync_settings') }}
    </label>
    <div v-for="field in fields" :key="field.key" class="setting-row">
      <label :for="field.id">{{ $t(field.label) }}</label>
      <input
        v-if="field.key === 'penaltyEnabled'"
        :id="field.id"
        class="penalty-toggle"
        type="checkbox"
        :checked="group[field.key]"
        :disabled="disabled"
        @change="$emit('edit', field.key, $event.target.checked, sync)"
      />
      <input
        v-else
        :id="field.id"
        type="number"
        :value="group[field.key]"
        min="1"
        :max="field.max"
        :step="field.step"
        required
        :disabled="disabled || locked(field.key)"
        @input="$emit('input', field.key, $event.target.valueAsNumber)"
        @change="$emit('edit', field.key, $event.target.valueAsNumber, sync)"
      />
      <span v-if="locked(field.key)" class="state" :title="$t('wiz_ref_count_locked')">
        {{ $t('wiz_setting_locked') }}
      </span>
      <button
        v-else-if="isCustom(group, field.key) && !completed"
        type="button"
        class="restore"
        :disabled="disabled"
        :aria-label="$t('wiz_restore_field', { field: $t(field.label) })"
        @click="$emit('restore', field.key)"
      >
        <RotateCcw :size="13" /> {{ $t('wiz_restore_setting') }}
      </button>
      <span v-else-if="!completed" class="state">{{ $t('wiz_inherited') }}</span>
    </div>
    <small v-if="countLocked && !completed">{{ $t('wiz_ref_count_locked') }}</small>
  </section>
</template>

<script setup>
import { ref } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import { isCustom } from './groupInheritance.mjs'

const props = defineProps({
  group: { type: Object, required: true },
  countLocked: Boolean,
  disabled: Boolean,
  completed: Boolean
})
defineEmits(['input', 'edit', 'restore'])
const sync = ref(true)
const locked = (field) => field === 'refCount' && props.countLocked
const fields = [
  { key: 'refCount', id: 'group-referee-count', label: 'wiz_lbl_grp_ref', max: 32, step: 1 },
  { key: 'scaleRatio', id: 'group-ratio', label: 'wiz_scale_ratio', max: 100, step: 'any' },
  { key: 'penaltyEnabled', id: 'group-penalty', label: 'wiz_live_penalty' }
]
</script>

<style scoped>
.group-settings {
  display: grid;
  gap: 8px;
  margin-bottom: 16px;
  color: var(--workbench-text-secondary);
}
.sync-check,
.restore {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.sync-check {
  font-size: 0.83rem;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--workbench-border-subtle);
}
.setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 82px 112px;
  align-items: center;
  gap: 10px;
  min-height: 30px;
}
input[type='number'] {
  box-sizing: border-box;
  width: 100%;
  padding: 6px 8px;
  background: var(--workbench-surface);
  border: 1px solid var(--workbench-border);
  border-radius: 4px;
  color: var(--workbench-text);
  font-variant-numeric: tabular-nums;
}
input:invalid {
  border-color: var(--workbench-danger);
}
input[type='checkbox'] {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--workbench-accent);
}
.penalty-toggle {
  justify-self: center;
}
.restore,
.state,
small {
  font-size: 0.8rem;
  color: var(--workbench-muted-strong);
}
.restore,
.state {
  justify-self: end;
}
.restore {
  background: transparent;
  border: 0;
  color: var(--workbench-accent);
  padding: 4px 0;
}
.restore:hover {
  text-decoration: underline;
}
input:disabled,
.restore:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
