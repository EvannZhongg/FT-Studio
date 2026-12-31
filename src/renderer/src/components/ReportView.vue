<template>
  <div class="report-view">
    <div class="sidebar">
      <label v-if="stages.length > 1" class="stage-picker">
        <span>{{ $t('wiz_stage_list_title') }}</span>
        <select v-model="selectedStageId">
          <option v-for="stage in stages" :key="stage.id" :value="stage.id">
            {{ stage.name }}
          </option>
        </select>
      </label>
      <div class="sidebar-header">{{ $t('rpt_lbl_groups') }}</div>
      <div class="group-list">
        <div
          v-for="group in groups"
          :key="group.name"
          class="group-item"
          :class="{ active: currentGroupName === group.name }"
          @click="currentGroupName = group.name"
        >
          {{ group.name }}
        </div>
      </div>
      <button class="btn-back" @click="$emit('back')">{{ $t('rpt_btn_back') }}</button>
    </div>

    <div class="main-content" v-if="currentGroup">
      <div class="top-bar">
        <div class="bar-left">
          <button v-if="viewMode === 'SCALED'" class="btn-advanced" @click="openAdvancedModal">
            ⚙️ {{ $t('rpt_btn_adv') || 'Advanced' }}
          </button>
          <span v-if="viewMode === 'SCALED' && settingsStore.loaded" class="ratio-label">
            {{ $t('rpt_lbl_ratio') }} {{ scaleRatio }}%
          </span>
        </div>

        <div class="bar-right">
          <button class="btn-export-details" :disabled="!hasGroupScores" @click="openExportModal">
            {{ $t('rpt_btn_details') }}
          </button>

          <button
            class="btn-export-csv"
            :disabled="!hasGroupScores || missingSettings"
            :title="$t('rpt_btn_csv')"
            @click="exportCSV"
          >
            {{ $t('rpt_btn_csv') }}
          </button>

          <div class="view-switcher">
            <button :class="{ active: viewMode === 'SCALED' }" @click="viewMode = 'SCALED'">{{ $t('rpt_view_scaled') }}</button>
            <button :class="{ active: viewMode === 'RAW' }" @click="viewMode = 'RAW'">{{ $t('rpt_view_raw') }}</button>
          </div>
        </div>
      </div>

      <p v-if="exportError" class="report-error" role="status">{{ exportError }}</p>

      <p v-if="!hasGroupScores" class="report-status" role="status">{{ $t('rpt_no_scores') }}</p>
      <p v-else-if="missingSettings" class="report-error" role="alert">
        {{ $t('rpt_settings_unavailable') }}
      </p>
      <div v-else-if="viewMode === 'SCALED'" class="table-container">
        <table class="striped-table">
          <thead>
            <tr>
              <th width="60">{{ $t('rpt_col_rank') }}</th>
              <th>{{ $t('rpt_col_contestant') }}</th>
              <th v-for="i in currentGroup.refCount" :key="i">
                {{ getRefName(i) }}
              </th>
              <th v-if="scoring.completionRatio !== undefined">
                {{ $t('rpt_completion') }} ({{ scoring.completionRatio }}%)
              </th>
              <th v-if="scoring.includePenalty" class="th-penalty">
                 {{ $t('lbl_penalty') || 'Penalty' }}
              </th>
              <th>{{ $t('rpt_col_final') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, idx) in sortedScaledRows" :key="row.player">
              <td>{{ idx + 1 }}</td>
              <td class="fixed-col">{{ row.player }}</td>
              <td v-for="(score, index) in row.scaledScores" :key="index">
                {{ score.toFixed(2) }}
              </td>
              <td v-if="scoring.completionRatio !== undefined">{{ row.completion.toFixed(2) }}</td>
              <td v-if="scoring.includePenalty" class="penalty-col">
                <span v-if="row.penalty > 0">-{{ row.penalty }}</span>
                 <span v-else class="dim">-</span>
              </td>
              <td class="highlight">{{ row.finalScore.toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-else class="table-container">
        <table class="striped-table">
          <thead>
            <tr>
              <th>{{ $t('rpt_col_contestant') }}</th>
              <th v-for="i in currentGroup.refCount" :key="i">
                 {{ getRefName(i) }}
              </th>
              <th>{{ $t('rpt_col_avg') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rawRows" :key="row.player">
              <td class="fixed-col">{{ row.player }}</td>
              <td v-for="(score, index) in row.scores" :key="index">
                <div class="score-cell">
                  <div class="main-score">{{ score?.total ?? '-' }}</div>
                  <div class="sub-score">
                    <span class="plus">+{{ score?.plus ?? '-' }}</span> /
                    <span class="minus">{{ score?.minus ?? '-' }}</span>
                    <span v-if="score?.penalty > 0" class="raw-penalty-tag">
                      (-{{ score.penalty }})
                    </span>
                  </div>
                </div>
              </td>
              <td class="highlight">{{ row.average.toFixed(2) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <div v-else class="main-content">
      <p class="report-status" role="status">{{ $t(reportStatus) }}</p>
    </div>

    <DialogShell
      :open="showExportModal"
      :aria-label="$t('rpt_title_export')"
      width="550px"
      padding="0"
      variant="workbench"
      @close="showExportModal = false"
    >
         <div class="modal-content export-modal">
            <h3>{{ $t('rpt_title_export') }}</h3>
             <div class="modal-body-layout">
                <div class="section-players">
                   <div class="section-header">
                      <span>{{ $t('rpt_lbl_sel_players') }} ({{ selectedPlayers.length }})</span>
                      <label class="select-all-label">
                      <input type="checkbox" :checked="isAllSelected" @change="toggleSelectAll"> {{ $t('rpt_lbl_all') }}
                      </label>
                   </div>
                   <div class="player-scroll-list">
                      <label v-for="p in currentGroup?.players" :key="p" class="player-item-row">
                      <input type="checkbox" v-model="selectedPlayers" :value="p">
                      <span class="p-name">{{ p }}</span>
                      </label>
                   </div>
                </div>
                <div class="section-options">
                   <h4>{{ $t('rpt_lbl_fmt') }}</h4>
                   <div class="options-grid">
                      <label class="opt-row">
                      <input type="checkbox" v-model="exportOpts.txt">
                      <span>{{ $t('rpt_opt_txt') }}</span>
                      </label>
                      <label class="opt-row">
                      <input type="checkbox" v-model="exportOpts.srt">
                      <span>{{ $t('rpt_opt_srt') }}</span>
                      </label>
                      <div class="sub-opts" v-if="exportOpts.srt">
                         <label>{{ $t('rpt_lbl_srt_mode') }}</label>
                         <select v-model="exportOpts.srt_mode">
                            <option value="TOTAL">{{ $t('rpt_srt_total') }}</option>
                            <option value="SPLIT">{{ $t('rpt_srt_split') }}</option>
                            <option value="REALTIME">{{ $t('rpt_srt_burst') }}</option>
                         </select>
                      </div>
                   </div>
                </div>
             </div>
             <div class="modal-actions">
                <button class="btn-cancel" @click="showExportModal = false">{{ $t('btn_cancel') }}</button>
                <button
                  class="btn-confirm"
                  @click="confirmBatchExport"
                  :disabled="selectedPlayers.length === 0 || (!exportOpts.txt && !exportOpts.srt)"
                >
                {{ $t('rpt_btn_dl_zip') }}
                </button>
             </div>
         </div>
    </DialogShell>

    <DialogShell
      :open="!!draft"
      :aria-label="$t('rpt_title_adv')"
      width="400px"
      padding="0"
      variant="workbench"
      initial-focus="#report-ratio"
      @close="closeAdvancedModal"
    >
      <form
        v-if="draft"
        class="modal-content advanced-modal"
        :inert="saving"
        @submit.prevent="saveAdvancedSettings"
      >
        <h3>{{ $t('rpt_title_adv') }}</h3>
        <div class="adv-row">
          <label for="report-ratio">{{ $t('rpt_lbl_ratio') }} (%)</label>
          <input
            id="report-ratio"
            v-model.number="draft.scaleRatio"
            type="number"
            min="1"
            max="100"
            step="any"
            required
          />
          <small v-if="!isScaleRatio(draft.scaleRatio)" role="alert">
            {{ $t('rpt_ratio_invalid') }}
          </small>
        </div>

        <div class="adv-row toggle-row">
          <label>
            <input v-model="draft.enableCompletion" type="checkbox" />
            {{ $t('rpt_enable_completion') }}
          </label>
          <template v-if="draft.enableCompletion">
            <label for="completion-ratio">{{ $t('rpt_completion_ratio') }} (%)</label>
            <input
              id="completion-ratio"
              v-model.number="draft.completionRatio"
              type="number"
              min="1"
              max="100"
              step="any"
              aria-describedby="completion-hint"
              required
            />
            <small v-if="!isScaleRatio(draft.completionRatio)" role="alert">
              {{ $t('rpt_ratio_invalid') }}
            </small>
            <small id="completion-hint">{{ $t('rpt_completion_hint') }}</small>
          </template>
        </div>

        <div class="adv-row toggle-row">
          <label class="penalty-toggle">
            <input v-model="draft.includePenalty" type="checkbox" />
            <span class="penalty-label" @mouseenter="showPenaltyHint = true" @mouseleave="showPenaltyHint = false">
              {{ $t('rpt_lbl_show_penalty') }}
              <button
                type="button"
                class="info-btn"
                :aria-label="$t('rpt_hint_penalty')"
                @click.stop="togglePenaltyHint"
              >
                <Info :size="12" />
              </button>
              <div v-if="showPenaltyHint" class="info-pop">
                {{ $t('rpt_hint_penalty') }}
              </div>
            </span>
          </label>
        </div>

        <small v-if="saveFailed" role="alert">{{ $t('settings_error') }}</small>
        <div class="modal-actions">
          <button type="button" class="btn-cancel" :disabled="saving" @click="closeAdvancedModal">
            {{ $t('btn_cancel') }}
          </button>
          <button type="submit" class="btn-confirm" :disabled="saving || !validDraft">
            {{ $t('btn_confirm') }}
          </button>
        </div>
      </form>
    </DialogShell>

  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { useReplayStore } from '../stores/replayStore'
import { useSettingsStore } from '../stores/settingsStore'
import { useI18n } from 'vue-i18n'
import { Info } from 'lucide-vue-next'
import { DEFAULT_GROUP_SETTINGS, isScaleRatio } from '../../../shared/group-settings.mts'
import { rawReportRows, scaledReportRows } from '../../../shared/report-scores.mts'
import DialogShell from './DialogShell.vue'

const props = defineProps({ projectDir: { type: String, required: true } })
defineEmits(['back'])
const replayStore = useReplayStore()
const settingsStore = useSettingsStore()
const { t } = useI18n()

const stages = ref([])
const selectedStageId = ref('')
const reportStatus = ref('competition_loading')
const groups = ref([])
const currentGroupName = ref('')
const currentGroup = computed(() =>
  groups.value.find(({ name }) => name === currentGroupName.value)
)
const scoresData = ref({})
const hasGroupScores = computed(() =>
  Boolean(Object.keys(scoresData.value[currentGroupName.value] ?? {}).length)
)
const viewMode = ref('SCALED')
const missingSettings = computed(() => viewMode.value === 'SCALED' && !settingsStore.loaded)
// 高级设置状态
const scaleRatio = ref(DEFAULT_GROUP_SETTINGS.scaleRatio)
const preference = (key, fallback) =>
  settingsStore.getProjectPreference(props.projectDir, key, fallback)
const completionRatio = computed(() => {
  const ratio = preference('completion_ratio')
  return isScaleRatio(ratio) ? ratio : 10
})
const scoring = computed(() => ({
  scaleRatio: scaleRatio.value,
  includePenalty: preference('show_penalty', true),
  completionRatio: preference('enable_completion', false) ? completionRatio.value : undefined
}))
const draft = ref(null)
const validDraft = computed(
  () =>
    draft.value &&
    isScaleRatio(draft.value.scaleRatio) &&
    (!draft.value.enableCompletion || isScaleRatio(draft.value.completionRatio))
)
const saving = ref(false)
const saveFailed = ref(false)
const showPenaltyHint = ref(false)
watch(currentGroup, (group) => {
  scaleRatio.value = group?.scaleRatio ?? DEFAULT_GROUP_SETTINGS.scaleRatio
  draft.value = null
})

// 导出相关状态
const selectedPlayers = ref([])
const showExportModal = ref(false)
const exportOpts = ref({
  txt: true,
  srt: true,
  srt_mode: 'REALTIME'
})
const exportError = ref('')

watch(
  () => props.projectDir,
  async (competitionId, _, onCleanup) => {
    let cancelled = false
    onCleanup(() => {
      cancelled = true
    })
    stages.value = []
    selectedStageId.value = ''
    currentGroupName.value = ''
    reportStatus.value = 'competition_loading'
    const availableStages = await replayStore.fetchReportStages(competitionId)
    if (cancelled) return
    stages.value = availableStages ?? []
    selectedStageId.value = stages.value[0]?.id ?? ''
    if (!selectedStageId.value)
      reportStatus.value = availableStages ? 'rpt_no_scores' : 'rpt_load_failed'
  },
  { immediate: true }
)

watch(selectedStageId, async (stageId, _, onCleanup) => {
  let cancelled = false
  onCleanup(() => {
    cancelled = true
  })
  groups.value = []
  scoresData.value = {}
  showExportModal.value = false
  exportError.value = ''
  if (!stageId) return

  reportStatus.value = 'competition_loading'
  const data = await replayStore.fetchReportData(props.projectDir, stageId)
  if (cancelled) return
  reportStatus.value = data ? 'rpt_no_scores' : 'rpt_load_failed'
  if (!data) return
  groups.value = data.config.groups
  scoresData.value = data.scores
  if (!currentGroup.value) currentGroupName.value = groups.value[0]?.name ?? ''
})

const openAdvancedModal = async () => {
  if (!settingsStore.loaded) {
    const group = currentGroup.value
    await settingsStore.fetchSettings()
    if (!settingsStore.loaded || currentGroup.value !== group || viewMode.value !== 'SCALED') return
  }
  saveFailed.value = false
  draft.value = {
    scaleRatio: scaleRatio.value,
    includePenalty: scoring.value.includePenalty,
    enableCompletion: scoring.value.completionRatio !== undefined,
    completionRatio: completionRatio.value
  }
}

const togglePenaltyHint = () => {
  showPenaltyHint.value = !showPenaltyHint.value
}

const closeAdvancedModal = () => {
  if (saving.value) return
  draft.value = null
  showPenaltyHint.value = false
}

const saveAdvancedSettings = async () => {
  if (saving.value || !validDraft.value) return
  const settings = draft.value
  saving.value = true
  const saved = await settingsStore.updateProjectPreferences(props.projectDir, {
    show_penalty: settings.includePenalty,
    enable_completion: settings.enableCompletion,
    completion_ratio: isScaleRatio(settings.completionRatio)
      ? settings.completionRatio
      : completionRatio.value
  })
  saving.value = false
  if (settings !== draft.value) return
  saveFailed.value = !saved
  if (saved) {
    scaleRatio.value = settings.scaleRatio
    closeAdvancedModal()
  }
}

// --- 获取裁判名称 ---
const getRefName = (index) => {
  if (currentGroup.value && Array.isArray(currentGroup.value.referees)) {
    const refConfig = currentGroup.value.referees.find(r => r.index === index)
    if (refConfig && refConfig.name) {
      return refConfig.name
    }
  }
  return `${t('rpt_col_ref')} ${index}`
}

const rawRows = computed(() =>
  currentGroup.value ? rawReportRows(currentGroup.value, scoresData.value) : []
)
const sortedScaledRows = computed(() =>
  currentGroup.value
    ? scaledReportRows(currentGroup.value, scoresData.value, scoring.value)
    : []
)

// --- 导出逻辑 (Modal) ---
const openExportModal = () => {
  if (currentGroup.value) {
    selectedPlayers.value = [...currentGroup.value.players]
  }
  showExportModal.value = true
}

const isAllSelected = computed(() => {
  if (!currentGroup.value) return false
  return selectedPlayers.value.length === currentGroup.value.players.length && currentGroup.value.players.length > 0
})

const toggleSelectAll = (e) => {
  if (e.target.checked) {
    selectedPlayers.value = [...currentGroup.value.players]
  } else {
    selectedPlayers.value = []
  }
}

const confirmBatchExport = async () => {
  const group = currentGroup.value
  if (!group || selectedPlayers.value.length === 0) return
  exportError.value = ''

  const result = await replayStore.exportScoreDetails(
    props.projectDir,
    selectedStageId.value,
    group.name,
    selectedPlayers.value,
    exportOpts.value
  )
  if (currentGroup.value !== group) return

  if (result.status === 'saved') {
    showExportModal.value = false
  } else if (result.status === 'error') {
    showExportModal.value = false
    exportError.value = t('rpt_msg_fail')
  }
}

// --- CSV 导出逻辑 ---
const exportCSV = async () => {
  const group = currentGroup.value
  if (!group) return
  exportError.value = ''
  const result = await replayStore.exportReport(
    props.projectDir,
    selectedStageId.value,
    group.name,
    { view: viewMode.value, ...scoring.value }
  )
  if (currentGroup.value === group && result.status === 'error')
    exportError.value = t('rpt_msg_fail')
}
</script>

<style scoped lang="scss">
.report-view { display: flex; height: 100%; color: var(--workbench-text); background: var(--workbench-bg); }
.report-error { margin: 10px 20px 0; padding: 9px 11px; border-left: 3px solid var(--workbench-danger); background: var(--workbench-danger-soft); color: var(--workbench-danger); font-size: 0.82rem; }
.report-status {
  color: var(--workbench-text-secondary);
}

.stage-picker {
  display: grid;
  gap: 6px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--workbench-border-subtle);
  font-size: 0.875rem;

  select {
    width: 100%;
    padding: 8px;
    border: 1px solid var(--workbench-border);
    border-radius: 4px;
    background: var(--workbench-surface-raised);
    color: var(--workbench-text);
    font: inherit;
  }
}

.sidebar {
  width: 250px;
  background: var(--workbench-surface);
  border-right: 1px solid var(--workbench-border-subtle);
  display: flex;
  flex-direction: column;

  .sidebar-header {
    padding: 20px;
    font-weight: bold;
    font-size: 1.2rem;
    border-bottom: 1px solid var(--workbench-border-subtle);
  }

  .group-list {
    flex: 1;
    overflow-y: auto;
  }

  .group-item {
    padding: 15px 20px;
    cursor: pointer;
    border-bottom: 1px solid var(--workbench-border-subtle);

    &:hover { background: var(--workbench-surface-hover); }
    &.active { background: var(--workbench-accent); color: white; }
  }

  .btn-back {
    margin: 20px;
    padding: 10px;
    background: var(--workbench-surface-raised);
    border: none;
    color: var(--workbench-text-secondary);
    cursor: pointer;
    border-radius: 4px;
    &:hover { background: var(--workbench-surface-hover); }
  }
}

.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 20px;
  overflow: hidden;
}

/* 顶部工具栏样式优化 */
.top-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
  background: var(--workbench-surface);
  padding: 12px 20px;
  border-radius: 6px;
  border: 1px solid var(--workbench-border-subtle);
  flex-shrink: 0;
  min-height: 50px;

  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .bar-left {
    display: flex;
    align-items: center;
    gap: 12px;
    .ratio-label {
      color: var(--workbench-text-secondary);
      white-space: nowrap;
    }

    .btn-advanced {
      background: var(--workbench-surface-raised);
      color: var(--workbench-text);
      border: 1px solid var(--workbench-border);
      padding: 6px 12px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 0.9rem;
      transition: all 0.2s;
      &:hover { background: var(--workbench-surface-hover); border-color: var(--workbench-accent); }
    }
  }

  .bar-right {
    display: flex;
    align-items: center;
    gap: 20px;

    button.btn-export-details {
      background: var(--workbench-warning);
      color: white;
      border: none;
      padding: 8px 16px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 0.9rem;
      &:hover { filter: brightness(1.1); }
    }

    button.btn-export-csv {
      background: var(--workbench-success);
      color: white;
      border: none;
      padding: 8px 16px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 0.9rem;
      &:hover { filter: brightness(1.1); }
    }

    .view-switcher {
      display: flex;
      background: var(--workbench-surface-raised);
      border-radius: 4px;
      padding: 3px;

      button {
        background: transparent;
        border: none;
        color: var(--workbench-muted-strong);
        padding: 6px 18px;
        cursor: pointer;
        border-radius: 4px;
        font-weight: bold;

        &.active {
          background: var(--workbench-accent);
          color: white;
        }
      }
    }
  }
}

.table-container { flex: 1; overflow: auto; background: var(--workbench-surface); border-radius: 8px; padding: 10px; box-shadow: inset 0 0 20px color-mix(in srgb, var(--workbench-bg) 55%, transparent); }
table { width: 100%; border-collapse: separate; border-spacing: 0; min-width: 600px; }
th, td { text-align: center; padding: 12px 10px; border-bottom: 1px solid var(--workbench-border-subtle); }
th { background: var(--workbench-surface-raised); position: sticky; top: 0; z-index: 10; color: var(--workbench-text); }
.th-penalty { color: var(--workbench-danger); background: var(--workbench-danger-soft); border-bottom-color: var(--workbench-danger); }
.striped-table tbody tr:nth-child(odd) { background-color: color-mix(in srgb, var(--workbench-accent) 8%, transparent); &:hover { background-color: color-mix(in srgb, var(--workbench-accent) 15%, transparent); } }
.striped-table tbody tr:nth-child(even) { background-color: color-mix(in srgb, var(--workbench-danger) 7%, transparent); &:hover { background-color: color-mix(in srgb, var(--workbench-danger) 13%, transparent); } }
.fixed-col { text-align: left; font-weight: bold; color: var(--workbench-text-secondary); border-right: 1px solid var(--workbench-border-subtle); background: inherit; }
.highlight { color: var(--workbench-success); font-weight: bold; font-size: 1.1rem; }
.penalty-col { font-weight: bold; color: var(--workbench-danger); background: color-mix(in srgb, var(--workbench-danger) 5%, transparent); }
.raw-penalty-tag { color: var(--workbench-danger); font-weight: bold; margin-left: 5px; font-size: 0.8rem; }
.dim { color: var(--workbench-muted); }
.score-cell { display: flex; flex-direction: column; align-items: center; .main-score { font-size: 1.1rem; font-weight: bold; color: var(--workbench-text); } .sub-score { font-size: 0.8rem; color: var(--workbench-muted-strong); margin-top: 2px; } .plus { color: var(--workbench-muted-strong); } .minus { color: var(--workbench-danger); } }

.modal-content { background: var(--workbench-surface-raised); padding: 25px; border-radius: 8px; color: var(--workbench-text); display: flex; flex-direction: column; box-shadow: 0 5px 20px color-mix(in srgb, var(--workbench-bg) 75%, transparent); }

/* 高级设置模态框样式 */
.advanced-modal {
  width: 100%;
  small {
    color: var(--workbench-text-secondary);
    line-height: 1.5;
  }
  small[role='alert'] {
    color: var(--workbench-danger);
  }
  h3 { margin-top: 0; border-bottom: 1px solid var(--workbench-border-subtle); padding-bottom: 10px; margin-bottom: 20px; }
  .adv-row {
    margin-bottom: 15px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    label { font-size: 0.95rem; color: var(--workbench-text-secondary); }
    input[type=number] {
      background: var(--workbench-input); border: 1px solid var(--workbench-border); color: var(--workbench-text); padding: 8px; border-radius: 4px; width: 100%;
    }
    &.toggle-row {
      label:not([for]) {
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
        color: var(--workbench-text);
        font-weight: bold;
      }
      input[type=checkbox] { width: 18px; height: 18px; }
    }
  }
  .penalty-label { position: relative; display: inline-flex; align-items: center; gap: 4px; }
  .info-btn { background: transparent; border: 1px solid var(--workbench-border); color: var(--workbench-muted-strong); width: 18px; height: 18px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; padding: 0; cursor: pointer; }
  .info-btn:hover { color: var(--workbench-text); border-color: var(--workbench-accent); }
  .info-pop { position: absolute; top: 22px; left: 0; background: var(--workbench-input); border: 1px solid var(--workbench-border); color: var(--workbench-text-secondary); padding: 6px 8px; border-radius: 4px; font-size: 12px; line-height: 1.4; width: 260px; z-index: 10; box-shadow: 0 4px 12px color-mix(in srgb, var(--workbench-bg) 60%, transparent); white-space: pre-wrap; }
}

/* 导出模态框原有样式 */
.export-modal {
  width: 550px;
  h3 { margin-top: 0; border-bottom: 1px solid var(--workbench-border-subtle); padding-bottom: 10px; }
  .modal-body-layout { display: flex; gap: 20px; height: 300px; }
  .section-players { flex: 1; display: flex; flex-direction: column; border-right: 1px solid var(--workbench-border-subtle); padding-right: 15px; .section-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; font-size: 0.9rem; color: var(--workbench-muted-strong); } .select-all-label { display: flex; align-items: center; gap: 5px; cursor: pointer; color: var(--workbench-accent); font-weight: bold; } .player-scroll-list { flex: 1; overflow-y: auto; background: var(--workbench-input); border: 1px solid var(--workbench-border); border-radius: 4px; padding: 5px; .player-item-row { display: flex; align-items: center; padding: 5px 8px; cursor: pointer; &:hover { background: var(--workbench-surface-hover); } } .p-name { margin-left: 8px; font-size: 0.9rem; } } }
  .section-options { width: 200px; padding-left: 5px; h4 { margin: 0 0 15px 0; color: var(--workbench-text-secondary); font-size: 0.95rem; } .options-grid { display: flex; flex-direction: column; gap: 15px; } .opt-row { display: flex; align-items: center; gap: 10px; cursor: pointer; input { width: 18px; height: 18px; } } .sub-opts { margin-left: 28px; display: flex; flex-direction: column; gap: 5px; select { background: var(--workbench-surface-raised); color: var(--workbench-text); padding: 6px; border: 1px solid var(--workbench-border); border-radius: 4px; width: 100%; } } }
}

.modal-actions { margin-top: 20px; border-top: 1px solid var(--workbench-border-subtle); padding-top: 15px; display: flex; justify-content: flex-end; gap: 10px; }
.btn-confirm { background: var(--workbench-accent); color: white; padding: 8px 20px; border: none; border-radius: 4px; cursor: pointer; &:disabled { background: var(--workbench-muted); cursor: not-allowed; } }
.btn-cancel { background: var(--workbench-surface-raised); color: var(--workbench-text); padding: 8px 20px; border: none; border-radius: 4px; cursor: pointer; }
</style>
