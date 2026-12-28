<template>
  <div class="setup-wizard">
    <input
      type="file"
      ref="fileInput"
      style="display: none"
      accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
      @change="handleFileImport"
    />

    <p v-if="setupNotice" class="setup-notice" role="status">{{ setupNotice }}</p>

    <p v-if="currentStep === 0" role="status">{{ $t('competition_loading') }}</p>
    <div v-else class="steps-header">
      <div :class="['step', { active: currentStep >= 1 }]">{{ $t('wiz_step_proj') }}</div>
      <template v-if="form.mode === 'TOURNAMENT'">
        <div class="divider"></div>
        <div :class="['step', { active: currentStep >= 2 }]">
          {{ $t('wiz_step_stage') }}
        </div>
      </template>
      <div class="divider"></div>
      <div :class="['step', { active: currentStep === 3 }]">
        {{ (form.mode === 'FREE' ? '2. ' : '3. ') + $t('wiz_step_dev') }}
      </div>
    </div>

    <div v-if="currentStep === 1" class="step-content">
      <h2>{{ $t('wiz_s1_title') }}</h2>
      <div class="form-group">
        <label>{{ $t('wiz_proj_name') }}</label>
        <input v-model="form.projectName" type="text" :placeholder="$t('wiz_ph_proj_name')" />
      </div>

      <div class="form-group">
        <label>{{ $t('wiz_mode') }}</label>
        <div class="radio-group">
          <label :class="{ checked: form.mode === 'FREE' }">
            <input type="radio" v-model="form.mode" value="FREE" :disabled="isResuming && !canEditStageStructure" /> {{ $t('wiz_mode_free') }}
          </label>
          <label :class="{ checked: form.mode === 'TOURNAMENT' }">
            <input type="radio" v-model="form.mode" value="TOURNAMENT" :disabled="isResuming && !canEditStageStructure" /> {{ $t('wiz_mode_tourn') }}
          </label>
        </div>
      </div>

      <div v-if="form.mode === 'FREE'" class="form-group">
        <label>{{ $t('wiz_ref_count') }}</label>
        <input
          v-model.number="form.refCount"
          type="number"
          min="1"
          max="32"
          :disabled="isResuming && !canEditStageStructure"
        />
      </div>

      <p v-if="setupError" class="setup-error" role="alert">{{ setupError }}</p>
      <div class="actions">
        <button class="btn-secondary" @click="$emit('cancel')">{{ $t('btn_cancel') }}</button>
        <button class="btn-primary" @click="handleStep1Next">{{ $t('btn_next') }}</button>
      </div>
    </div>

    <div v-if="currentStep === 2 && form.mode === 'TOURNAMENT'" class="step-content stage-manager">
      <div class="section-heading">
        <h2>{{ $t('wiz_s2_title') }}</h2>
        <button
          v-if="currentEditStage?.status === 'active'"
          class="btn-complete-stage"
          type="button"
          :disabled="stageHasUnfinished || saveBlocked"
          :title="stageHasUnfinished ? $t('msg_stage_complete_fail') : undefined"
          @click="showStageCompletion = true"
        >
          <Check :size="15" /> {{ $t('btn_complete_stage') }}
        </button>
      </div>

      <div class="manager-layout">
        <aside class="stage-sidebar">
          <div class="list-header">{{ $t('wiz_stage_list_title') }}</div>
          <div class="entity-list">
            <button v-for="stage in stageDrafts" :key="stage.id" type="button" class="stage-item" :class="{ active: currentEditStage?.id === stage.id }" @click="selectStageForEditing(stage)">
              <span>{{ stage.name }}</span>
              <small>{{ $t(`stage_status_${stage.status}`) }}</small>
            </button>
          </div>
          <div class="stage-list-actions">
            <button type="button" :title="$t('btn_add_stage')" :disabled="!canEditStageStructure" @click="addNewStage"><Plus :size="16" /></button>
            <button type="button" :title="$t('btn_move_stage_up')" :disabled="!canEditStageStructure || currentStageIndex <= 0" @click="moveCurrentStage(-1)"><ChevronUp :size="16" /></button>
            <button type="button" :title="$t('btn_move_stage_down')" :disabled="!canEditStageStructure || currentStageIndex < 0 || currentStageIndex >= stageDrafts.length - 1" @click="moveCurrentStage(1)"><ChevronDown :size="16" /></button>
            <button type="button" class="danger-icon" :title="$t('btn_del_stage')" :disabled="!canEditStageStructure || stageDrafts.length <= 1 || currentEditStage?.status !== 'draft'" @click="deleteCurrentStage"><Trash2 :size="16" /></button>
          </div>
        </aside>

        <aside v-if="currentEditStage" class="group-sidebar">
          <div class="list-header">{{ $t('wiz_list_title') }}</div>
          <div class="entity-list">
            <button v-for="group in currentEditStage.groups" :key="group.name" type="button" class="group-item" :class="{ active: currentEditGroup === group }" @click="currentEditGroup = group">
              {{ group.name }}
            </button>
          </div>
          <button class="btn-add-group" type="button" :disabled="!canEditCurrentStage" @click="addNewGroup"><Plus :size="15" /> {{ $t('btn_add_group') }}</button>
        </aside>

        <div v-if="currentEditStage && currentEditGroup" class="main-edit">
          <div class="stage-fields">
            <div class="form-group">
              <label>{{ $t('wiz_lbl_stage_name') }}</label>
              <input v-model="currentEditStage.name" type="text" :disabled="!canEditCurrentStage" />
            </div>
            <div class="form-group attempts-field">
              <label>{{ $t('wiz_lbl_attempts') }}</label>
              <input v-model.number="currentEditStage.attempts" type="number" min="1" max="20" :disabled="!canEditCurrentStage" />
            </div>
          </div>
          <div class="edit-header">
            <span class="edit-title">{{ $t('wiz_config_title') }}</span>
            <button v-if="currentEditStage.groups.length > 1" class="btn-delete-group" type="button" :disabled="!canEditCurrentStage" @click="deleteCurrentGroup"><Trash2 :size="16" /> {{ $t('btn_del_group') }}</button>
          </div>
          <div class="form-group">
            <label for="group-name">{{ $t('wiz_lbl_grp_name') }}</label>
            <input
              id="group-name"
              v-model="currentEditGroup.name"
              type="text"
              :disabled="!canEditCurrentStage"
            />
          </div>
          <GroupSettingsEditor
            :group="currentEditGroup"
            :count-locked="lockedCounts.has(currentEditGroup.name)"
            :disabled="settingsLocked"
            :completed="currentEditStage.status === 'completed'"
            @input="(field, value) => (currentEditGroup[field] = value)"
            @edit="updateGroupSetting"
            @restore="restoreSetting"
          />
          <button
            v-if="!canEditStageStructure && hasGroupChanges"
            class="btn-secondary save-group-settings"
            type="button"
            :disabled="saveBlocked"
            @click="saveGroupSettingsFromEditor"
          >
            {{ $t('wiz_save_group_settings') }}
          </button>
          <div class="form-group">
            <div class="label-row">
              <label>{{ $t('wiz_lbl_player') }}</label>
              <button class="btn-import-mini" type="button" :disabled="!canEditCurrentStage" @click="triggerFileImport" :title="$t('title_import_csv')"><Upload :size="14" /> {{ $t('btn_import_list') }}</button>
            </div>
            <textarea v-model="currentEditGroup.rawPlayers" rows="6" :disabled="!canEditCurrentStage" :placeholder="$t('wiz_ph_player')"></textarea>
          </div>
        </div>
      </div>
      <p v-if="invalidSetting" class="setup-error" role="alert">
        {{
          $t(
            invalidSetting.field === 'refCount' ? 'wiz_count_invalid' : 'wiz_ratio_invalid',
            invalidSetting
          )
        }}
      </p>
      <p v-else-if="setupError" class="setup-error" role="alert">{{ setupError }}</p>
      <p v-else-if="currentEditStage && !canOpenSelectedGroup" class="setup-notice" role="status">
        {{
          $t(
            currentEditStage.status === 'completed'
              ? 'wiz_run_stage_completed'
              : 'wiz_run_stage_conflict'
          )
        }}
      </p>
      <div class="actions">
        <button class="btn-secondary" @click="goToStep(1)">{{ $t('btn_back') }}</button>
        <button
          class="btn-primary"
          :disabled="saveBlocked || !canOpenSelectedGroup"
          @click="handleStep2Next"
        >
          {{
            isSavingStages
              ? $t('status_saving')
              : $t(
                  canEditStageStructure || hasGroupChanges
                    ? 'btn_save_next'
                    : 'btn_next'
                )
          }}
        </button>
      </div>
    </div>

    <div v-if="currentStep === 3" class="step-content">
      <div class="scan-bar">
        <h2>{{ $t('wiz_step_prefix') }} {{ form.mode === 'FREE' ? 2 : 3 }}: {{ $t('wiz_s3_title') }}</h2>
        <div
          v-if="form.mode === 'TOURNAMENT' || selectedContestants.length"
          class="run-context-selectors"
        >
          <template v-if="form.mode === 'TOURNAMENT'">
            <label>
              <span>{{ $t('wiz_target_stage') }}</span>
              <select v-model="selectedStageIdToRun" @change="handleRunStageChange">
                <option v-for="stage in runnableStages" :key="stage.id" :value="stage.id">
                  {{ stage.name }}
                </option>
              </select>
            </label>
            <label>
              <span>{{ $t('wiz_target_group') }}</span>
              <select v-model="selectedGroupNameToRun" @change="refreshRunSelection">
                <option
                  v-for="group in selectedStageToRun?.groups || []"
                  :key="group.name"
                  :value="group.name"
                >
                  {{ group.name }} ({{ group.refCount }} {{ $t('wiz_suffix_refs') }})
                </option>
              </select>
            </label>
            <label>
              <span>{{ $t('wiz_target_attempt') }}</span>
              <select v-model.number="selectedAttemptToRun" @change="selectDefaultContestant()">
                <option v-for="attempt in attemptOptions" :key="attempt" :value="attempt">
                  {{ $t('attempt_label', { number: attempt }) }}
                </option>
              </select>
            </label>
          </template>
          <label>
            <span>{{ $t('match_start_contestant') }}</span>
            <select v-model="selectedContestantNameToRun">
              <option v-if="form.mode === 'FREE'" value="">{{ $t('match_add_contestant') }}</option>
              <option v-else disabled value="">{{ $t('match_select_contestant') }}</option>
              <option
                v-for="player in selectedContestants"
                :key="player.name"
                :value="player.name"
                :disabled="!canPlay(player)"
              >
                {{ player.name }} · {{ $t(`match_attempt_${player.status}`) }}
              </option>
            </select>
          </label>
        </div>
        <div class="scan-controls">
          <span v-if="isScanning" class="status scanning">{{ $t('status_scanning') }}</span>
          <span v-else class="status">{{ $t('status_found', { count: scannedDevices.length }) }}</span>

          <button
            v-if="workerRetryAvailable"
            class="btn-worker-retry"
            type="button"
            :disabled="isScanning || isRetryingWorker"
            @click="retryPlatformWorker"
          >
            <RotateCcw :size="15" :class="{ spinning: isRetryingWorker }" />
            <span>{{ $t(isRetryingWorker ? 'status_retrying_worker' : 'btn_retry_worker') }}</span>
          </button>

          <button class="btn-alias" @click="openAliasModal" :disabled="isScanning || isRetryingWorker" :title="$t('title_device_remarks')">
            <Tag :size="16" />
          </button>

          <button class="btn-scan" @click="startScan(true)" :disabled="isScanning || isRetryingWorker">{{ $t('btn_scan') }}</button>
        </div>
      </div>

      <div class="device-list-container">
        <div v-for="(bind, index) in bindings" :key="index" class="ref-card">
          <div class="card-header">
            <span>{{ $t('lbl_referee') }} {{ bind.index }}</span>
            <input
              v-model="bind.name"
              class="ref-name-input"
              :placeholder="$t('ph_judge_name')"
              @change="rememberGroupBindings()"
            />
          </div>
          <div class="card-body">
            <div class="row">
              <label>{{ $t('lbl_mode') }}</label>
              <select v-model="bind.mode" @change="onModeChange(bind)">
                <option value="SINGLE">{{ $t('opt_single') }}</option>
                <option value="DUAL">{{ $t('opt_dual') }}</option>
              </select>
            </div>
            <div class="row">
              <label>{{ $t('lbl_pri') }}</label>
              <select v-model="bind.primaryDeviceId" @change="rememberGroupBindings(true)">
                <option value="">{{ $t('opt_select_default') }}</option>
                <option v-for="d in getAvailableDevices(index, 'pri')" :key="d.address" :value="d.address">
                  {{ getDeviceDisplayName(d) }}
                </option>
              </select>
            </div>
            <div class="row" v-if="bind.mode === 'DUAL'">
              <label>{{ $t('lbl_sec') }}</label>
              <select v-model="bind.secondaryDeviceId" @change="rememberGroupBindings(true)">
                <option value="">{{ $t('opt_select_default') }}</option>
                <option v-for="d in getAvailableDevices(index, 'sec')" :key="d.address" :value="d.address">
                  {{ getDeviceDisplayName(d) }}
                </option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <p v-if="setupError" class="setup-error" role="alert">{{ setupError }}</p>
      <p
        v-else-if="form.mode === 'TOURNAMENT' && !selectedContestants.some(isUnfinished)"
        class="setup-notice"
        role="status"
      >
        {{
          $t(selectedContestants.some(canPlay) ? 'match_reentry_available' : 'match_group_finished')
        }}
      </p>
      <div class="actions">
        <button class="btn-secondary" @click="goToStep(form.mode === 'FREE' ? 1 : 2)">{{ $t('btn_back') }}</button>
        <button class="btn-success" :disabled="!canStartMatch" @click="finishSetup">
          {{ $t(needsReentry(selectedRunContestant) ? 'match_reentry_title' : 'btn_start') }}
        </button>
      </div>
    </div>

    <AttemptReentryDialog ref="reentryDialog" />
    <AppDialog
      :open="showStageCompletion"
      :title="$t('btn_complete_stage')"
      :message="stageCompletionMessage"
      :confirm-text="$t('btn_complete_stage')"
      :cancel-text="$t('btn_cancel')"
      :busy="isCompletingStage"
      @confirm="completeCurrentStage"
      @cancel="showStageCompletion = false"
    />

    <DialogShell
      :open="isConnecting"
      :aria-label="$t('dialog_conn_title')"
      width="350px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      :close-on-escape="false"
    >
      <div class="connect-dialog">
        <h3>{{ $t('dialog_conn_title') }}</h3>
        <div class="status-list">
          <div v-for="b in bindings" :key="b.index" class="status-row">
            <span>{{ b.name }}</span>
            <div class="tags">
              <span class="tag" :class="getRefStatus(b.index, 'pri')">{{ $t('lbl_pri') }}</span>
              <span v-if="b.mode === 'DUAL'" class="tag" :class="getRefStatus(b.index, 'sec')">{{ $t('lbl_sec') }}</span>
            </div>
          </div>
        </div>
        <div class="dialog-actions">
          <p v-if="setupError" class="warn" role="alert">{{ setupError }}</p>
          <p v-else-if="showForceEntry" class="warn">{{ $t('msg_timeout') }}</p>
          <p v-else>{{ $t('status_waiting') }}...</p>
          <button class="btn-secondary" :disabled="connectionBusy" @click="cancelConnect">
            {{ $t('btn_cancel') }}
          </button>
          <button
            v-if="showForceEntry"
            class="btn-primary"
            :disabled="connectionBusy"
            @click="retryFailedConnections"
          >
            {{
              $t(isRetryingConnections ? 'status_retrying_worker' : 'match_retry_failed_devices')
            }}
          </button>
          <button
            v-if="showForceEntry"
            class="btn-secondary"
            :disabled="connectionBusy"
            @click="enterScoring"
          >
            {{ $t(setupError ? 'btn_retry_match_enter' : 'btn_force') }}
          </button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showImportModal"
      :aria-label="$t('dialog_import_title')"
      width="500px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="showImportModal = false"
    >
      <div class="import-dialog">
        <h3>{{ $t('dialog_import_title') }}</h3>
        <p class="sub-text">{{ $t('dialog_import_subtitle') }}</p>

        <div class="column-list">
          <div
            v-for="(col, idx) in importCandidates"
            :key="idx"
            class="column-item"
            :class="{ active: selectedColumnIdx === idx }"
            @click="selectedColumnIdx = idx"
          >
            <div class="col-header">{{ $t('lbl_column') }} {{ idx + 1 }}</div>
            <div class="col-preview">{{ col.preview }}</div>
            <div class="col-count">({{ col.data.length }} {{ $t('lbl_rows') }})</div>
          </div>
        </div>

        <div class="dialog-actions">
          <button class="btn-secondary" @click="showImportModal = false">{{ $t('btn_cancel') }}</button>
          <button class="btn-primary" @click="confirmImport">{{ $t('btn_confirm_import') }}</button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showAliasModal"
      :aria-label="$t('title_device_remarks')"
      width="550px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="showAliasModal = false"
    >
      <div class="import-dialog alias-dialog">
        <h3>{{ $t('title_device_remarks') }}</h3>
        <p class="sub-text">{{ $t('msg_device_remarks') }}</p>

        <div class="column-list custom-scroll">
          <div v-if="scannedDevices.length === 0" class="no-data">
            {{ $t('msg_no_devices') }}
          </div>
          <div v-else v-for="dev in scannedDevices" :key="dev.address" class="alias-item">
            <div class="dev-info">
              <div class="dev-name">{{ dev.name }}</div>
              <div class="dev-addr">{{ dev.address }}</div>
            </div>
            <input
              type="text"
              class="alias-input"
              v-model="tempRemarks[dev.address]"
              :placeholder="$t('ph_add_remark')"
            />
          </div>
        </div>

        <div class="dialog-actions">
          <button class="btn-secondary" @click="showAliasModal = false">{{ $t('btn_cancel') }}</button>
          <button class="btn-primary" @click="saveAliases">{{ $t('btn_save') }}</button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showRenameModal"
      :aria-label="$t('title_device_rename_confirm')"
      width="620px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      :close-on-escape="!isApplyingRename"
      @close="dismissRenameModal"
    >
      <div class="import-dialog alias-dialog rename-dialog">
        <h3>{{ $t('title_device_rename_confirm') }}</h3>
        <p class="sub-text">{{ $t('msg_device_rename_confirm') }}</p>

        <div class="column-list custom-scroll">
          <div v-for="item in renameCandidates" :key="item.address" class="rename-item">
            <label class="rename-check">
              <input
                type="checkbox"
                :checked="!!selectedRenameDevices[item.address]"
                :disabled="isApplyingRename"
                @change="selectedRenameDevices[item.address] = $event.target.checked"
              />
              <span class="checkbox-mark"></span>
            </label>
            <div class="dev-info">
              <div class="dev-name">{{ item.currentName }}</div>
              <div class="dev-addr">{{ item.address }}</div>
            </div>
            <div class="rename-target">
              <div class="target-label">{{ $t('lbl_rename_to') }}</div>
              <div class="target-name">{{ item.targetName }}</div>
            </div>
          </div>
        </div>

        <div class="dialog-actions">
          <button class="btn-secondary" @click="dismissRenameModal" :disabled="isApplyingRename">{{ $t('btn_skip') }}</button>
          <button
            class="btn-primary"
            @click="confirmPermanentRename"
            :disabled="isApplyingRename || selectedRenameCount === 0"
          >
            {{ isApplyingRename ? $t('status_scanning') : $t('btn_apply_rename') }}
          </button>
        </div>
      </div>
    </DialogShell>

  </div>
</template>

<script setup>
import { ref, reactive, onMounted, computed } from 'vue'
import { useCompetitionStore } from '../stores/competitionStore'
import { useDeviceStore } from '../stores/deviceStore'
import { useMatchStore } from '../stores/matchStore'
import { useSettingsStore } from '../stores/settingsStore'
import { Check, ChevronDown, ChevronUp, Plus, RotateCcw, Tag, Trash2, Upload } from 'lucide-vue-next'
import { read, utils } from 'xlsx'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave } from 'vue-router'
import GroupSettingsEditor from '../features/competitions/GroupSettingsEditor.vue'
import {
  editGroupSetting,
  groupSettingsChanged,
  invalidGroupSetting,
  lockedRefereeGroups,
  restoreGroupSetting
} from '../features/competitions/groupInheritance.mjs'
import {
  availableDevices,
  getDeviceDisplayName,
  includeBoundDevices
} from '../features/competitions/deviceOptions.mjs'
import { createBindingHistory } from '../features/competitions/refereeInheritance.mjs'
import {
  canPlay,
  findGroupAttempt,
  getRunContext,
  isUnfinished,
  needsReentry,
  nextFreeContestantName
} from '../features/competitions/progress.mjs'
import {
  clampAttempt,
  createFreeModeStageInput,
  createGroupDraft,
  toStageDraft,
  toStageInput
} from '../features/competitions/stageDrafts.mjs'
import DialogShell from './DialogShell.vue'
import AppDialog from './AppDialog.vue'
import AttemptReentryDialog from './AttemptReentryDialog.vue'

const { t } = useI18n()
const emit = defineEmits(['cancel', 'finished'])
const store = useCompetitionStore()
const deviceStore = useDeviceStore()
const matchStore = useMatchStore()
const settingsStore = useSettingsStore()
const currentStep = ref(store.projectConfig.createdAt ? 0 : 1)
const isScanning = ref(false)
const isRetryingWorker = ref(false)
const workerRetryAvailable = ref(false)
const scannedDevices = ref([])
const form = reactive({ projectName: 'New Match', mode: 'FREE', refCount: 1 })
const stageDrafts = ref([])
const currentEditStage = ref(null)
const currentEditGroup = ref(null)
const selectedStageIdToRun = ref('')
const selectedGroupNameToRun = ref('')
const selectedAttemptToRun = ref(1)
const selectedContestantNameToRun = ref('')
const reentryDialog = ref(null)
const bindings = ref([])
const bindingHistory = createBindingHistory()
const isConnecting = ref(false)
const isPreparing = ref(false)
const isEntering = ref(false)
const isRetryingConnections = ref(false)
const isCancelling = ref(false)
const connectionBusy = computed(
  () => isEntering.value || isCancelling.value || isRetryingConnections.value
)
let connectionCancelled = false
const showForceEntry = ref(false)
const isSavingStages = ref(false)
const isCompletingStage = ref(false)
const showStageCompletion = ref(false)
const setupError = ref('')
const setupNotice = ref('')
const isResuming = computed(() => !!store.projectConfig.createdAt)
const currentStageIndex = computed(() => stageDrafts.value.findIndex(stage => stage.id === currentEditStage.value?.id))
const canEditStageStructure = computed(() => stageDrafts.value.length > 0 && stageDrafts.value.every(stage => stage.status === 'draft'))
const canEditCurrentStage = computed(() => canEditStageStructure.value && currentEditStage.value?.status === 'draft')
const activeStage = computed(() => stageDrafts.value.find(stage => stage.status === 'active'))
const runnableStages = computed(() => activeStage.value ? [activeStage.value] : stageDrafts.value.filter(stage => stage.status === 'draft'))
const canOpenSelectedGroup = computed(
  () =>
    Boolean(currentEditGroup.value) &&
    runnableStages.value.some(({ id }) => id === currentEditStage.value?.id)
)
const currentStageAttempts = computed(() => matchStore.competitionProgress.attempts.filter(({ stageId }) => stageId === currentEditStage.value?.id))
const lockedCounts = computed(() => lockedRefereeGroups(currentStageAttempts.value))
const stageBusy = computed(() => isSavingStages.value || isCompletingStage.value)
const settingsLocked = computed(
  () => currentEditStage.value?.status === 'completed' || stageBusy.value
)
const updateGroupSetting = (field, value, sync) => {
  editGroupSetting(currentEditStage.value, currentEditGroup.value, field, value, {
    sync,
    lockedCounts: lockedCounts.value
  })
}
const restoreSetting = (field) => {
  restoreGroupSetting(currentEditStage.value, currentEditGroup.value, field, lockedCounts.value)
}
const invalidSetting = computed(() => invalidGroupSetting(stageDrafts.value))
const saveBlocked = computed(() => stageBusy.value || Boolean(invalidSetting.value))
const changedStages = computed(() =>
  stageDrafts.value.filter((stage) =>
    groupSettingsChanged(
      stage,
      store.stages.find(({ id }) => id === stage.id)
    )
  )
)
const hasGroupChanges = computed(() => changedStages.value.length > 0)
const stageHasUnfinished = computed(() => !currentStageAttempts.value.length ||
  currentStageAttempts.value.some(({ contestants }) => contestants.some(isUnfinished)))
const selectedStageToRun = computed(() =>
  store.stages.find((stage) => stage.id === selectedStageIdToRun.value)
)
const selectedGroupToRun = computed(() => selectedStageToRun.value?.groups.find(group => group.name === selectedGroupNameToRun.value))
const attemptOptions = computed(() => Array.from({ length: selectedStageToRun.value?.attempts || 1 }, (_, index) => index + 1))
const selectedContestants = computed(() => findGroupAttempt(matchStore.competitionProgress, selectedStageIdToRun.value,
  selectedGroupNameToRun.value, selectedAttemptToRun.value)?.contestants || [])
const selectedRunContestant = computed(() => selectedContestants.value.find(({ name }) => name === selectedContestantNameToRun.value))
const canStartMatch = computed(() => {
  if (!selectedGroupToRun.value || isConnecting.value || isPreparing.value || isCancelling.value)
    return false
  if (!selectedContestantNameToRun.value) return form.mode === 'FREE'
  return canPlay(selectedRunContestant.value)
})

const goToStep = (step) => {
  setupError.value = ''
  setupNotice.value = ''
  if (currentStep.value === 3 && step === 2) {
    const draft = stageDrafts.value.find((stage) => stage.id === selectedStageIdToRun.value)
    selectStageForEditing(draft, selectedGroupNameToRun.value)
  }
  currentStep.value = step
}

// --- 导入功能相关状态 ---
const fileInput = ref(null)
const showImportModal = ref(false)
const importCandidates = ref([])
const selectedColumnIdx = ref(0)

// --- 【新增】设备备注相关状态 ---
const showAliasModal = ref(false)
const tempRemarks = reactive({}) // 暂存编辑中的备注 { "MAC": "Remark" }
const showRenameModal = ref(false)
const renameCandidates = ref([])
const selectedRenameDevices = reactive({})
const isApplyingRename = ref(false)
const selectedRenameCount = computed(() => renameCandidates.value.filter(item => selectedRenameDevices[item.address]).length)

onMounted(async () => {
  if (isResuming.value) {
    form.projectName = store.projectConfig.name
    form.mode = store.projectConfig.mode
    try {
      await loadStageDrafts()
      if (form.mode === 'FREE') form.refCount = stageDrafts.value[0]?.groups?.[0]?.refCount || 1
      const progress = await matchStore.fetchProgress()
      currentStep.value = 1
      if (progress.lastContext) {
        const context = getRunContext(progress, stageDrafts.value)
        if (context || form.mode === 'FREE') await openRunSetup(context, progress)
        else {
          selectStageForEditing(activeStage.value || stageDrafts.value[0])
          currentStep.value = 2
        }
      }
    } catch (error) {
      console.error('Load competition progress failed:', error)
      currentStep.value = 1
      setupError.value = t('match_progress_error')
    }
  }
  // 确保配置已加载，以便读取 device_remarks
  await settingsStore.fetchSettings()
})

onBeforeRouteLeave(async () => {
  if (isEntering.value || isRetryingConnections.value) return false
  if (isConnecting.value) return cancelConnect()
  return !isCancelling.value
})

const loadStageDrafts = async (preferredStageId = '', preferredGroupName) => {
  const stages = await store.fetchStages()
  stageDrafts.value = stages.map(stage => toStageDraft(stage, form.mode))
  const selected = stageDrafts.value.find(stage => stage.id === preferredStageId) || stageDrafts.value[0] || null
  selectStageForEditing(selected, preferredGroupName)
}

const selectStageForEditing = (stage, groupName) => {
  currentEditStage.value = stage || null
  currentEditGroup.value =
    stage?.groups.find(({ name }) => name === groupName) ?? stage?.groups[0] ?? null
}

// --- 导入功能逻辑 ---
const triggerFileImport = () => { fileInput.value.click() }
const handleFileImport = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
        const data = await file.arrayBuffer(); const workbook = read(data); const firstSheetName = workbook.SheetNames[0]; const worksheet = workbook.Sheets[firstSheetName];
        const jsonData = utils.sheet_to_json(worksheet, { header: 1 });
        if (!jsonData || jsonData.length === 0) { setupError.value = t('msg_file_empty'); return; }
        let maxCols = 0; jsonData.forEach(row => { if (row.length > maxCols) maxCols = row.length });
        const candidates = [];
        for (let c = 0; c < maxCols; c++) {
            const colData = [];
            for (let r = 0; r < jsonData.length; r++) { const cell = jsonData[r][c]; if (cell !== undefined && cell !== null && String(cell).trim() !== '') { colData.push(String(cell).trim()); } }
            if (colData.length > 0) {
                const preview = colData.slice(0, 3).join(', ') + (colData.length > 3 ? '...' : '');
                candidates.push({ index: c, header: `列 ${c + 1}`, preview: preview, data: colData });
            }
        }
        if (candidates.length === 0) { setupError.value = t('msg_no_valid_data'); return; }
        importCandidates.value = candidates; selectedColumnIdx.value = 0; showImportModal.value = true;
    } catch (err) { console.error(err); setupError.value = t('msg_read_fail'); } finally { e.target.value = ''; }
}
const confirmImport = () => {
  if (!currentEditGroup.value) return
  const selectedCandidate = importCandidates.value[selectedColumnIdx.value]
  if (selectedCandidate) {
    const newPlayers = selectedCandidate.data.join('\n')
    if (currentEditGroup.value.rawPlayers && currentEditGroup.value.rawPlayers.trim()) {
      currentEditGroup.value.rawPlayers += '\n' + newPlayers
    } else {
      currentEditGroup.value.rawPlayers = newPlayers
    }
  }
  showImportModal.value = false
}

// --- Step 1 & 2 Logic ---
const handleStep1Next = async () => {
  setupError.value = ''
  try {
    if (form.mode === 'FREE') {
      await setupFreeMode()
      return
    }
    if (!isResuming.value) await store.createProject(form.projectName, form.mode)
    if (stageDrafts.value.length === 0) await loadStageDrafts()
    currentStep.value = 2
  } catch (error) {
    console.error('Step 1 Error:', error)
    setupError.value = t('msg_create_fail')
  }
}

const setupFreeMode = async () => {
  const wasResuming = isResuming.value
  if (!wasResuming) await store.createProject(form.projectName, 'FREE')
  if (stageDrafts.value.length === 0) await loadStageDrafts()
  const stage = stageDrafts.value[0]
  if (!stage) throw new Error('FREE_MODE_STAGE_UNAVAILABLE')
  const currentGroup = stage.groups?.[0] || {}
  const stageInput = createFreeModeStageInput(form.refCount, currentGroup)
  if (!wasResuming || canEditStageStructure.value) {
    await store.updateStage(stage.id, stageInput)
    await store.updateProjectDetails(form.projectName, 'FREE', stageInput.groups)
  }
  await loadStageDrafts(stage.id)
  await openRunSetup()
}

const addNewStage = async () => {
  if (!canEditStageStructure.value) return
  setupError.value = ''
  try {
    const names = new Set(stageDrafts.value.map(stage => stage.name))
    let number = stageDrafts.value.length + 1
    while (names.has(`Stage ${number}`)) number += 1
    const created = await store.createStage({ name: `Stage ${number}`, attempts: 1, groups: [] })
    const draft = toStageDraft(created, form.mode)
    stageDrafts.value.push(draft)
    selectStageForEditing(draft)
  } catch (error) {
    console.error('Create Stage failed:', error)
    setupError.value = t('msg_stage_save_fail')
  }
}

const deleteCurrentStage = async () => {
  if (!currentEditStage.value || stageDrafts.value.length <= 1 || !canEditStageStructure.value) return
  setupError.value = ''
  try {
    const deletedId = currentEditStage.value.id
    await store.deleteStage(deletedId)
    stageDrafts.value = stageDrafts.value.filter(stage => stage.id !== deletedId)
    selectStageForEditing(stageDrafts.value[0] || null)
  } catch (error) {
    console.error('Delete Stage failed:', error)
    setupError.value = t('msg_stage_delete_fail')
  }
}

const moveCurrentStage = (delta) => {
  if (!canEditStageStructure.value) return
  const from = currentStageIndex.value
  const to = from + delta
  if (from < 0 || to < 0 || to >= stageDrafts.value.length) return
  const next = [...stageDrafts.value]
  const [stage] = next.splice(from, 1)
  next.splice(to, 0, stage)
  stageDrafts.value = next
}

const addNewGroup = () => {
  if (!currentEditStage.value || !canEditCurrentStage.value) return
  const { groups, groupDefaults } = currentEditStage.value
  const group = createGroupDraft(groups.length, form.mode, groupDefaults)
  groups.push(group)
  currentEditGroup.value = group
}

const deleteCurrentGroup = () => {
  if (!currentEditStage.value || !currentEditGroup.value || !canEditCurrentStage.value) return
  const groups = currentEditStage.value.groups
  const index = groups.indexOf(currentEditGroup.value)
  if (index >= 0 && groups.length > 1) {
    groups.splice(index, 1)
    currentEditGroup.value = groups[0]
  }
}

const saveStageDrafts = async () => {
  const inputs = new Map(stageDrafts.value.map(stage => [stage.id, toStageInput(stage)]))
  const storedFirstStageId = store.stages[0]?.id
  for (const [id, input] of inputs) await store.updateStage(id, input)
  await store.updateProjectDetails(form.projectName, form.mode, inputs.get(storedFirstStageId)?.groups)
  await store.reorderStages([...inputs.keys()])
}

const saveGroupSettings = async () => {
  for (const stage of changedStages.value) {
    const updated = await store.updateStage(stage.id, toStageInput(stage))
    updated.groups.forEach((group, index) => Object.assign(stage.groups[index], group))
  }
}

const saveGroupSettingsFromEditor = async () => {
  if (saveBlocked.value) return
  setupError.value = ''
  isSavingStages.value = true
  try {
    await saveGroupSettings()
  } catch (error) {
    console.error('Save group settings failed:', error)
    setupError.value = t('wiz_group_settings_save_failed')
  } finally {
    isSavingStages.value = false
  }
}

const handleStep2Next = async () => {
  if (saveBlocked.value || !canOpenSelectedGroup.value) return
  const stageId = currentEditStage.value.id
  const groupName = canEditStageStructure.value
    ? currentEditGroup.value.name.trim()
    : currentEditGroup.value.name
  const sameRunGroup =
    selectedStageIdToRun.value === stageId && selectedGroupNameToRun.value === groupName
  const context = { stageId, groupName }
  if (sameRunGroup) {
    context.attemptNumber = selectedAttemptToRun.value
    context.contestantName = selectedContestantNameToRun.value
  }
  setupError.value = ''
  isSavingStages.value = true
  try {
    if (canEditStageStructure.value) {
      await saveStageDrafts()
      await loadStageDrafts(stageId, groupName)
    } else {
      await saveGroupSettings()
    }
    await openRunSetup(context)
  } catch (error) {
    console.error('Save Stage configuration failed:', error)
    setupError.value = t(
      canEditStageStructure.value ? 'msg_stage_save_fail' : 'wiz_group_settings_save_failed'
    )
  } finally {
    isSavingStages.value = false
  }
}

const stageCompletionMessage = computed(() => {
  const hasSkipped = currentStageAttempts.value.some(({ contestants }) =>
    contestants.some(({ status }) => status === 'skipped')
  )
  return hasSkipped
    ? t('match_confirm_stage_completion')
    : t('match_confirm_stage_lock', { name: currentEditStage.value?.name })
})

const completeCurrentStage = async () => {
  if (!currentEditStage.value || stageHasUnfinished.value || saveBlocked.value) return
  isCompletingStage.value = true
  setupError.value = ''
  try {
    const stageId = currentEditStage.value.id
    await saveGroupSettings()
    await store.completeStage(stageId)
    showStageCompletion.value = false
    await loadStageDrafts(stageId)
    await matchStore.fetchProgress()
  } catch (error) {
    console.error('Complete Stage failed:', error)
    setupError.value = t('msg_stage_complete_fail')
    showStageCompletion.value = false
  } finally {
    isCompletingStage.value = false
  }
}

// --- Step 3 Logic ---
const openRunSetup = async (context, previousProgress) => {
  const progress = previousProgress || await matchStore.fetchProgress()
  const suggested = getRunContext(progress, stageDrafts.value)
  const target = context || suggested
  const stage = runnableStages.value.find(({ id }) => id === target?.stageId) || runnableStages.value[0]
  if (!stage) return
  const group = stage.groups.find(({ name }) => name === target?.groupName) || stage.groups[0]
  if (context && (stage.id !== context.stageId || group?.name !== context.groupName)) {
    throw new Error('MATCH_RUN_GROUP_UNAVAILABLE')
  }
  const preferred =
    stage.id === suggested?.stageId && group?.name === suggested?.groupName ? suggested : null
  selectedStageIdToRun.value = stage.id
  selectedGroupNameToRun.value = group?.name ?? ''
  selectedAttemptToRun.value = clampAttempt(
    target?.attemptNumber ?? preferred?.attemptNumber,
    stage.attempts
  )
  refreshBindingSlots()
  selectDefaultContestant(target?.contestantName ?? preferred?.contestantName)
  currentStep.value = 3
  if (scannedDevices.value.length === 0) void startScan(false)
}

const handleRunStageChange = () => {
  const stage = selectedStageToRun.value
  selectedGroupNameToRun.value = stage?.groups?.[0]?.name || ''
  selectedAttemptToRun.value = clampAttempt(selectedAttemptToRun.value, stage?.attempts)
  refreshRunSelection()
}

const selectDefaultContestant = (preferred) => {
  selectedContestantNameToRun.value = selectedContestants.value.find((player) => player.name === preferred && canPlay(player))?.name
    || selectedContestants.value.find((player) => player.status === 'active')?.name
    || selectedContestants.value.find(isUnfinished)?.name || ''
}

const refreshRunSelection = () => {
  refreshBindingSlots()
  selectDefaultContestant()
}

const refreshBindingSlots = () => {
  const group = selectedGroupToRun.value
  if (!group) return
  bindings.value = bindingHistory.resolve(
    selectedStageIdToRun.value,
    group,
    matchStore.competitionProgress.refereeDefaults,
    stageDrafts.value
  )
}

const rememberGroupBindings = (devicesEdited = false) => {
  bindingHistory.remember(
    selectedStageIdToRun.value,
    selectedGroupNameToRun.value,
    bindings.value,
    devicesEdited
  )
}

const startScan = async (isRefresh = true) => {
  if (isScanning.value) return false
  isScanning.value = true
  setupError.value = ''
  try {
    const allDevices = await deviceStore.scanDevices(isRefresh)
    scannedDevices.value = allDevices
    workerRetryAvailable.value = false
    return true
  } catch (e) {
    console.error("Scan error", e)
    const code = e && typeof e === 'object' && typeof e.code === 'string' ? e.code : 'DEVICE_SCAN_FAILED'
    workerRetryAvailable.value = code.startsWith('WORKER_')
    if (code === 'BLE_POWERED_OFF' || code === 'BLE_ADAPTER_MISSING') {
      setupError.value = t('msg_bt_off')
    } else if (workerRetryAvailable.value) {
      setupError.value = t('msg_worker_unavailable')
    } else {
      setupError.value = t('msg_scan_failed')
    }
    return false
  }
  finally { isScanning.value = false }
}

const retryPlatformWorker = async () => {
  if (isRetryingWorker.value) return
  isRetryingWorker.value = true
  setupError.value = ''
  try {
    await deviceStore.retryPlatformWorker()
    workerRetryAvailable.value = false
    await startScan(true)
  } catch (error) {
    console.error('Platform Worker retry failed:', error)
    workerRetryAvailable.value = true
    setupError.value = t('msg_worker_retry_failed')
  } finally {
    isRetryingWorker.value = false
  }
}

const deviceOptions = computed(() =>
  includeBoundDevices(
    scannedDevices.value,
    bindings.value,
    settingsStore.appSettings.device_remarks
  )
)
const getAvailableDevices = (index, type) =>
  availableDevices(deviceOptions.value, bindings.value, index, type)

// 【新增】打开备注管理弹窗
const openAliasModal = () => {
  scannedDevices.value.forEach(d => {
    tempRemarks[d.address] = d.remark || settingsStore.appSettings.device_remarks?.[d.address] || ''
  })
  showAliasModal.value = true
}

const openRenameModal = (candidates) => {
  renameCandidates.value = candidates
  Object.keys(selectedRenameDevices).forEach(key => delete selectedRenameDevices[key])
  candidates.forEach(item => {
    selectedRenameDevices[item.address] = true
  })
  showRenameModal.value = true
}

const resetRenameModal = () => {
  showRenameModal.value = false
  renameCandidates.value = []
  Object.keys(selectedRenameDevices).forEach(key => delete selectedRenameDevices[key])
}

const dismissRenameModal = () => {
  if (isApplyingRename.value) return
  resetRenameModal()
}

// 【新增】保存备注
const saveAliases = async () => {
  const changedRenameCandidates = scannedDevices.value
    .map(dev => {
      const nextRemark = (tempRemarks[dev.address] || '').trim()
      const prevRemark = (settingsStore.appSettings.device_remarks?.[dev.address] || '').trim()
      if (!nextRemark || nextRemark === prevRemark) return null
      return {
        address: dev.address,
        currentName: dev.name,
        targetName: nextRemark
      }
    })
    .filter(Boolean)

  for (const dev of scannedDevices.value) {
    const val = (tempRemarks[dev.address] || '').trim()
    await settingsStore.saveDeviceRemark(dev.address, val)

    // 手动更新当前扫描列表中的显示
    dev.remark = val
  }
  showAliasModal.value = false

  if (changedRenameCandidates.length > 0) {
    openRenameModal(changedRenameCandidates)
  }
}

const confirmPermanentRename = async () => {
  const targets = renameCandidates.value.filter(item => selectedRenameDevices[item.address])
  if (targets.length === 0) {
    dismissRenameModal()
    return
  }

  isApplyingRename.value = true
  try {
    const results = await deviceStore.renameDevices(targets.map(item => ({
      address: item.address,
      name: item.targetName
    })))
    const failed = results.filter(item => item.status !== 'ok')

    resetRenameModal()
    try {
      await startScan(true)
    } catch (scanError) {
      console.error("Scan refresh after rename failed", scanError)
    }

    if (failed.length === 0) {
      setupNotice.value = t('msg_device_rename_success', { count: results.length })
    } else {
      setupNotice.value = t('msg_device_rename_partial', {
        success: results.length - failed.length,
        failed: failed.length
      })
    }
  } catch (e) {
    console.error("Permanent rename failed", e)
    resetRenameModal()
    setupError.value = t('msg_device_rename_fail')
  } finally {
    isApplyingRename.value = false
  }
}

const onModeChange = (binding) => {
  if (binding.mode === 'SINGLE') binding.secondaryDeviceId = ''
  rememberGroupBindings(true)
}
const finishSetup = async () => {
  if (!canStartMatch.value) return
  const targetStageId = selectedStageToRun.value.id
  const groupName = selectedGroupToRun.value.name
  const player = selectedRunContestant.value
  const attemptNumber = selectedAttemptToRun.value
  const reentry = await reentryDialog.value.choose(player, groupName, attemptNumber)
  if (reentry === null || !canStartMatch.value || player !== selectedRunContestant.value) return
  const referees = bindings.value.map((binding) => ({ ...binding }))
  const saveDeviceBindings = bindingHistory.hasDeviceEdits(targetStageId, groupName)
  setupError.value = ''
  connectionCancelled = false
  isPreparing.value = true
  isConnecting.value = true
  showForceEntry.value = false
  try {
    store.selectStage(targetStageId, attemptNumber)
    let contestantName = selectedContestantNameToRun.value
    if (!contestantName && form.mode === 'FREE') {
      contestantName = nextFreeContestantName(selectedGroupToRun.value.players)
      await store.appendFreeContestant(groupName, contestantName)
      await matchStore.fetchProgress()
      selectDefaultContestant(contestantName)
    }
    if (connectionCancelled) return
    await matchStore.startMatch({
      groupName,
      contestantName,
      referees,
      saveDeviceBindings,
      reentry
    })
    if (connectionCancelled) return
    if (checkAllConnected()) await enterScoring()
    else showForceEntry.value = true
  } catch (error) {
    if (!connectionCancelled) {
      isConnecting.value = false
      console.error('Start match failed:', error)
      setupError.value = t('msg_match_start_fail')
    }
  } finally {
    isPreparing.value = false
  }
}

const getRefStatus = (index, role) => { const r = matchStore.referees[index]; if (!r || !r.status) return 'waiting'; return r.status[role] }
const checkAllConnected = () => { for (const b of bindings.value) { const status = matchStore.referees[b.index]?.status; if (!status) return false; if (b.primaryDeviceId && status.pri !== 'connected') return false; if (b.mode === 'DUAL' && b.secondaryDeviceId && status.sec !== 'connected') return false } return true }
const retryFailedConnections = async () => {
  if (connectionBusy.value) return
  isRetryingConnections.value = true
  setupError.value = ''
  try {
    await deviceStore.retryPlatformWorker()
  } catch (error) {
    console.error('Device retry failed:', error)
    setupError.value = t('msg_worker_retry_failed')
    return
  } finally {
    isRetryingConnections.value = false
  }
  if (checkAllConnected()) await enterScoring()
}

const cancelConnect = async () => {
  if (connectionBusy.value) return false
  connectionCancelled = true
  isCancelling.value = true
  const result = await matchStore.stopMatch('pause', { keepProgress: true })
  isCancelling.value = false
  if (result.sessionFinalized === false) {
    connectionCancelled = false
    setupError.value = t('match_exit_failed')
    return false
  }
  isConnecting.value = false
  return true
}

const enterScoring = async () => {
  if (connectionCancelled || connectionBusy.value) return
  isEntering.value = true
  setupError.value = ''
  try {
    await matchStore.enterMatch()
  } catch (error) {
    console.error('Enter scoring failed:', error)
    setupError.value = t('msg_match_start_fail')
    showForceEntry.value = true
    return
  } finally {
    isEntering.value = false
  }
  isConnecting.value = false
  emit('finished')
}
</script>

<style scoped lang="scss">
/* 基本样式 */
.setup-wizard { height: 100%; box-sizing: border-box; padding: 30px; color: var(--workbench-text); background: var(--workbench-bg); max-width: 1120px; margin: 0 auto; overflow-y: auto; }
.steps-header { display: flex; align-items: center; margin-bottom: 30px; .step { font-size: 1.1rem; color: var(--workbench-muted); font-weight: bold; &.active { color: var(--workbench-accent); } } .divider { flex: 1; height: 1px; background: var(--workbench-border-subtle); margin: 0 15px; } }
.step-content { animation: fadeIn 0.3s; h2 { margin-bottom: 20px; color: var(--workbench-text); } }
.form-group { min-width: 0; margin-bottom: 20px; label { display: block; margin-bottom: 8px; color: var(--workbench-text-secondary); } input, textarea, select { width: 100%; box-sizing: border-box; padding: 10px; background: var(--workbench-surface); border: 1px solid var(--workbench-border); color: var(--workbench-text); border-radius: 4px; outline: none; &:focus { border-color: var(--workbench-accent); } &:disabled { color: var(--workbench-muted); background: var(--workbench-input); } } textarea { resize: vertical; min-height: 100px; } .hint { color: var(--workbench-muted); font-size: 0.8rem; margin-top: 4px; display: block; } }
.radio-group { display: flex; gap: 20px; label { cursor: pointer; padding: 10px 20px; background: var(--workbench-surface); border: 1px solid var(--workbench-border); border-radius: 4px; transition: all 0.2s; &.checked { background: var(--workbench-accent); border-color: var(--workbench-accent); } input { display: none; } } }
.section-heading { min-height: 42px; display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; h2 { margin-top: 0; } }
.btn-complete-stage { min-height: 34px; display: inline-flex; align-items: center; gap: 6px; padding: 0 12px; border: 1px solid var(--workbench-success); border-radius: 4px; background: var(--workbench-success-soft); color: var(--workbench-success); cursor: pointer; }
.btn-complete-stage:disabled { opacity: 0.5; cursor: not-allowed; }
.stage-manager .manager-layout {
  height: clamp(430px, 58vh, 560px);
  display: grid;
  grid-template-columns: 190px 170px minmax(330px, 1fr);
  gap: 12px;
}
.stage-sidebar, .group-sidebar { min-width: 0; border: 1px solid var(--workbench-border); background: var(--workbench-surface); display: flex; flex-direction: column; }
.list-header { padding: 10px; background: var(--workbench-surface-raised); color: var(--workbench-text-secondary); font-size: 0.82rem; font-weight: bold; text-align: center; }
.entity-list { min-height: 0; flex: 1; overflow-y: auto; }
.stage-item, .group-item { width: 100%; min-height: 42px; box-sizing: border-box; padding: 8px 10px; border: 0; border-bottom: 1px solid var(--workbench-border-subtle); background: transparent; color: var(--workbench-text-secondary); text-align: left; cursor: pointer; overflow: hidden; }
.stage-item { display: flex; flex-direction: column; justify-content: center; gap: 2px; span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } small { color: var(--workbench-muted); font-size: 0.7rem; } }
.stage-item:hover, .group-item:hover { background: var(--workbench-surface-hover); }
.stage-item.active, .group-item.active { background: var(--workbench-accent-soft); color: var(--workbench-text); small { color: var(--workbench-accent); } }
.stage-list-actions { display: grid; grid-template-columns: repeat(4, 1fr); border-top: 1px solid var(--workbench-border-subtle); button { height: 38px; display: flex; align-items: center; justify-content: center; border: 0; border-right: 1px solid var(--workbench-border-subtle); background: var(--workbench-surface-raised); color: var(--workbench-text-secondary); cursor: pointer; &:last-child { border-right: 0; } &:hover:not(:disabled) { background: var(--workbench-surface-hover); color: var(--workbench-text); } &:disabled { opacity: 0.35; cursor: default; } &.danger-icon { color: var(--workbench-danger); } } }
.btn-add-group { min-height: 38px; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px; border: 0; border-top: 1px solid var(--workbench-border-subtle); background: var(--workbench-success-soft); color: var(--workbench-success); cursor: pointer; font-weight: bold; &:hover:not(:disabled) { background: var(--workbench-accent-soft); } &:disabled { opacity: 0.45; cursor: default; } }
.main-edit { min-width: 0; box-sizing: border-box; background: var(--workbench-surface); padding: 18px; border: 1px solid var(--workbench-border-subtle); display: flex; flex-direction: column; overflow-y: auto; overflow-x: hidden; }
.stage-fields { display: grid; grid-template-columns: minmax(0, 1fr) 110px; gap: 12px; }
.attempts-field input { text-align: center; }
.main-edit {
  .form-group,
  .edit-header {
    margin-bottom: 12px;
  }
  .save-group-settings {
    align-self: flex-start;
    margin-bottom: 12px;
    padding: 6px 12px;
    background: var(--workbench-surface-raised);
    color: var(--workbench-text);
    border: 1px solid var(--workbench-border);
    border-radius: 4px;
    cursor: pointer;
    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
  }
}
.edit-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; padding-bottom: 10px; border-bottom: 1px solid var(--workbench-border-subtle); }
.label-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; label { margin-bottom: 0; } }
.btn-import-mini { background: var(--workbench-surface); border: 1px solid var(--workbench-accent); color: var(--workbench-accent); padding: 3px 8px; border-radius: 4px; font-size: 0.8rem; cursor: pointer; display: flex; align-items: center; gap: 4px; transition: all 0.2s; &:hover:not(:disabled) { background: var(--workbench-accent); color: white; } &:disabled { opacity: 0.45; cursor: default; } }
.setup-error { margin: 14px 0 0; padding: 9px 11px; border-left: 3px solid var(--workbench-danger); background: var(--workbench-danger-soft); color: var(--workbench-danger); font-size: 0.86rem; }
.setup-notice { margin: 0 0 14px; padding: 9px 11px; border-left: 3px solid var(--workbench-success); background: var(--workbench-success-soft); color: var(--workbench-success); font-size: 0.82rem; }
.scan-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: end; gap: 14px 20px; margin-bottom: 20px; h2 { width: 100%; margin: 0; } }
.run-context-selectors { min-width: min(100%, 520px); flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; label { min-width: 0; display: flex; flex-direction: column; gap: 5px; color: var(--workbench-muted-strong); font-size: 0.78rem; } select { width: 100%; min-width: 0; box-sizing: border-box; height: 34px; padding: 0 8px; } }
.scan-controls { display: flex; align-items: center; gap: 10px; .status { margin-right: 10px; color: var(--workbench-muted-strong); font-size: 0.9rem; &.scanning { color: var(--workbench-warning); animation: blink 1s infinite; } } }
.btn-scan, .btn-worker-retry { min-height: 34px; box-sizing: border-box; padding: 0 12px; border: 1px solid transparent; border-radius: 4px; color: white; cursor: pointer; font-weight: bold; }
.btn-scan { background: var(--workbench-warning); color: var(--workbench-bg); &:hover:not(:disabled) { filter: brightness(1.1); } }
.btn-worker-retry { min-width: 132px; display: inline-flex; align-items: center; justify-content: center; gap: 7px; background: var(--workbench-danger-soft); border-color: var(--workbench-danger); &:hover:not(:disabled) { background: var(--workbench-danger); color: var(--workbench-bg); } .spinning { animation: worker-spin 0.8s linear infinite; } }
.btn-scan:disabled, .btn-worker-retry:disabled { opacity: 0.5; cursor: wait; }
.device-list-container { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 15px; margin-bottom: 20px; max-height: 400px; overflow-y: auto; }
.ref-card { background: var(--workbench-surface); border: 1px solid var(--workbench-border-subtle); border-radius: 6px; .card-header { background: var(--workbench-surface-raised); padding: 8px 12px; font-weight: bold; display: flex; justify-content: space-between; align-items: center; .ref-name-input { background: var(--workbench-input); border: 1px solid var(--workbench-border); color: var(--workbench-text); padding: 4px 8px; border-radius: 4px; margin-left: 8px; width: 140px; font-size: 0.9rem; &:focus { border-color: var(--workbench-accent); outline: none; } } } .card-body { padding: 10px; } .row { margin-bottom: 8px; display: flex; align-items: center; justify-content: space-between; label { width: 70px; font-size: 0.85rem; color: var(--workbench-muted-strong); margin: 0; } select { width: 180px; padding: 4px; font-size: 0.9rem; } } }
.actions { display: flex; justify-content: flex-end; gap: 15px; margin-top: 20px; padding-top: 15px; border-top: 1px solid var(--workbench-border-subtle); button { padding: 8px 20px; border-radius: 4px; border: none; cursor: pointer; font-weight: bold; &.btn-primary { background: var(--workbench-accent); color: white; &:hover { filter: brightness(1.12); } } &.btn-secondary { background: var(--workbench-surface-raised); color: var(--workbench-text); &:hover { background: var(--workbench-surface-hover); } } &.btn-success { background: var(--workbench-success); color: var(--workbench-bg); &:hover { filter: brightness(1.1); } } &.btn-scan { background: var(--workbench-warning); color: var(--workbench-bg); &:hover { filter: brightness(1.1); } } &:disabled { opacity: 0.5; cursor: not-allowed; } } }
.connect-dialog { background: var(--workbench-surface); padding: 20px; width: 350px; border-radius: 8px; text-align: center; }
.status-row { display: flex; justify-content: space-between; margin-bottom: 8px; border-bottom: 1px solid var(--workbench-border-subtle); padding-bottom: 4px; .tag { font-size: 0.8rem; padding: 2px 6px; border-radius: 3px; margin-left: 5px; &.connected { background: var(--workbench-success); color: var(--workbench-bg); } &.connecting { background: var(--workbench-warning); color: var(--workbench-bg); } &.error { background: var(--workbench-danger); color: var(--workbench-bg); } &.waiting { background: var(--workbench-muted); color: var(--workbench-bg); } } }
.dialog-actions { margin-top: 15px; button { margin: 0 5px; } }
.import-dialog { background: var(--workbench-surface); padding: 20px; width: 500px; border-radius: 8px; display: flex; flex-direction: column; max-height: 80vh; h3 { margin-top: 0; margin-bottom: 10px; color: var(--workbench-text); } .sub-text { color: var(--workbench-muted-strong); font-size: 0.9rem; margin-bottom: 15px; } .column-list { flex: 1; overflow-y: auto; border: 1px solid var(--workbench-border); border-radius: 4px; margin-bottom: 20px; } .column-item { display: flex; align-items: center; padding: 10px; border-bottom: 1px solid var(--workbench-border-subtle); cursor: pointer; transition: background 0.2s; &:last-child { border-bottom: none; } &:hover { background: var(--workbench-surface-hover); } &.active { background: var(--workbench-accent-soft); border-left: 3px solid var(--workbench-accent); } .col-header { width: 80px; font-weight: bold; color: var(--workbench-text-secondary); } .col-preview { flex: 1; color: var(--workbench-muted-strong); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin: 0 10px; } .col-count { font-size: 0.8rem; color: var(--workbench-muted); } } }

/* 【新增】Alias 按钮与弹窗样式 */
.btn-alias {
  background: var(--workbench-surface);
  border: 1px solid var(--workbench-border);
  color: var(--workbench-text-secondary);
  padding: 8px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.2s;
  &:hover { background: var(--workbench-surface-hover); color: var(--workbench-text); }
  &:disabled { opacity: 0.5; cursor: not-allowed; }
}

.alias-dialog {
  width: 550px;
  .alias-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px;
    border-bottom: 1px solid var(--workbench-border-subtle);
    &:last-child { border-bottom: none; }

    .dev-info {
      flex: 1;
      .dev-name { font-weight: bold; color: var(--workbench-text); }
      .dev-addr { font-size: 0.8rem; color: var(--workbench-muted); }
    }

    .alias-input {
      width: 180px;
      padding: 6px;
      background: var(--workbench-input);
      border: 1px solid var(--workbench-border);
      color: var(--workbench-text);
      border-radius: 4px;
      margin-left: 10px;
      font-size: 0.9rem;
      &:focus { border-color: var(--workbench-accent); }
    }
  }
  .no-data {
    text-align: center;
    padding: 20px;
    color: var(--workbench-muted);
  }
}

.rename-dialog {
  width: 620px;

  .rename-item {
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr) 180px;
    gap: 12px;
    align-items: center;
    padding: 12px;
    border-bottom: 1px solid var(--workbench-border-subtle);

    &:last-child { border-bottom: none; }
  }

  .rename-check {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;

    input {
      position: absolute;
      opacity: 0;
      inset: 0;
      cursor: pointer;
    }

    .checkbox-mark {
      width: 18px;
      height: 18px;
      border-radius: 4px;
      border: 1px solid var(--workbench-border);
      background: var(--workbench-input);
      display: inline-block;
      position: relative;
    }

    input:checked + .checkbox-mark {
      background: var(--workbench-accent);
      border-color: var(--workbench-accent);
    }

    input:checked + .checkbox-mark::after {
      content: '';
      position: absolute;
      left: 5px;
      top: 1px;
      width: 5px;
      height: 10px;
      border: solid white;
      border-width: 0 2px 2px 0;
      transform: rotate(45deg);
    }
  }

  .rename-target {
    text-align: right;

    .target-label {
      font-size: 0.75rem;
      color: var(--workbench-muted);
      margin-bottom: 4px;
    }

    .target-name {
      color: var(--workbench-accent);
      font-weight: bold;
      word-break: break-word;
    }
  }
}

@keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
@keyframes blink { 50% { opacity: 0.5; } }
@keyframes worker-spin { to { transform: rotate(360deg); } }

@media (max-width: 900px) {
  .setup-wizard { padding: 22px; }
  .stage-manager .manager-layout { height: auto; min-height: 520px; grid-template-columns: 150px minmax(0, 1fr); }
  .main-edit { grid-column: 1 / -1; min-height: 330px; }
  .run-context-selectors { grid-template-columns: repeat(2, minmax(130px, 1fr)); }
  .scan-controls { width: 100%; flex-wrap: wrap; .status { flex: 1 0 100%; margin-right: 0; } }
}
</style>
