<template>
  <div class="score-board">
    <div class="header">
      <div class="header-section left">
        <button class="btn-tool btn-stop" :disabled="interactionBusy" @click="showExitDialog = true">
          <ArrowLeft :size="18" />
          <span>{{ $t('sb_btn_stop') }}</span>
        </button>
      </div>

      <div class="header-section center">
        <div class="match-context-label">
          <div class="stage-attempt-label">
            <Layers3 :size="14" />
            <span>{{ competitionStore.activeStage?.name }}</span>
            <span class="context-separator">/</span>
            <span>{{ $t('attempt_label', { number: competitionStore.activeAttemptNumber }) }}</span>
          </div>
          <div class="group-label">{{ store.currentContext.groupName || $t('wiz_mode_free') }}</div>
        </div>

        <div class="player-navigator">
          <button class="nav-arrow" :title="$t('match_previous_contestant')" :disabled="interactionBusy || !previousPlayer" @click="requestContestantSwitch(previousPlayer.name, 'pause')">
            ◀
          </button>
          <div class="select-wrapper">
            <select
              class="player-select"
              :value="store.currentContext.contestantName"
              :disabled="interactionBusy || !progressReady"
              @change="onSelectPlayer"
            >
              <option
                v-for="p in currentGroupPlayers"
                :key="p.name"
                :value="p.name"
                :disabled="!canPlay(p)"
              >
                {{ p.name }} · {{ $t(`match_attempt_${p.status}`) }}
              </option>
            </select>
          </div>
          <button class="nav-arrow" :title="$t('match_following_contestant')" :disabled="interactionBusy || !followingPlayer" @click="requestContestantSwitch(followingPlayer.name, 'pause')">
            ▶
          </button>
        </div>
      </div>

      <div class="header-section right">
        <button
          class="btn-tool btn-auto"
          :class="{ active: isAutoNext }"
          @click="isAutoNext = !isAutoNext"
          :title="$t('chk_auto_next')"
        >
          <Zap :size="16" :class="{ 'icon-active': isAutoNext }" />
          <span>{{ $t('sb_lbl_auto') }}</span>
          <div class="status-dot"></div>
        </button>

        <div class="divider-vertical"></div>

        <button class="btn-tool btn-overlay" @click="openPresentationSelector()">
          <PictureInPicture2 :size="16" />
          <span>{{ $t('sb_btn_overlay') }}</span>
        </button>

        <button class="btn-tool btn-next" :disabled="interactionBusy || !progressReady" @click="handleNextClick">
          <span class="btn-text">
            {{ isLastUnfinished ? $t('match_finish_group') : $t('match_complete_next') }}
          </span>
          <kbd class="shortcut-tag" v-if="settingsStore.appSettings.reset_shortcut && isAutoNext">
            {{ settingsStore.appSettings.reset_shortcut }}
          </kbd>
        </button>

        <button v-if="isTournament" class="btn-tool" :disabled="interactionBusy || !canSkip" @click="showSkipDialog = true">
          {{ $t('match_skip_attempt') }}
        </button>

        <button
          class="btn-tool btn-zero"
          :disabled="interactionBusy"
          @click="handleResetOnly('button')"
          :title="$t('sb_btn_zero')"
        >
          <RotateCcw :size="16" />
          <kbd
            class="shortcut-tag"
            v-if="settingsStore.appSettings.reset_shortcut && !isAutoNext"
          >
            {{ settingsStore.appSettings.reset_shortcut }}
          </kbd>
        </button>
      </div>
    </div>

    <div class="match-health-bar" role="status" aria-live="polite">
      <span class="health-item" :class="store.matchStatus.persistence">
        <Database :size="14" />
        {{ $t(`match_persistence_${store.matchStatus.persistence}`) }}
      </span>
      <span class="health-item" :class="store.matchStatus.worker">
        <Cpu :size="14" />
        {{ $t(`match_worker_${store.matchStatus.worker}`) }}
      </span>
      <button
        v-if="store.matchStatus.worker === 'error'"
        class="health-retry"
        type="button"
        :disabled="interactionBusy"
        :title="$t(isRetryingWorker ? 'status_retrying_worker' : 'match_retry_failed_devices')"
        :aria-label="$t(isRetryingWorker ? 'status_retrying_worker' : 'match_retry_failed_devices')"
        @click="retryPlatformWorker"
      >
        <RotateCcw :size="14" :class="{ spinning: isRetryingWorker }" />
      </button>
      <span class="health-item" :class="store.matchStatus.media">
        <Video :size="14" />
        {{ $t(`match_media_${store.matchStatus.media}`) }}
      </span>
      <button v-if="!progressReady && !interactionBusy" class="btn-tool" @click="refreshProgress">{{ $t('match_retry_progress') }}</button>
      <code v-if="contextSwitchError || exitError || store.matchStatus.errorCode" class="health-error">
        {{ exitError || contextSwitchError || store.matchStatus.errorCode }}
      </code>
    </div>

    <div v-if="showVideoWorkspace" class="video-workspace">
      <div class="video-workspace-toolbar">
        <button
          class="workspace-icon-button"
          :title="$t('media_exit_player')"
          @click="showVideoWorkspace = false"
        >
          <ArrowLeft :size="17" />
        </button>
        <div class="workspace-title">
          <Video :size="18" />
          <span>{{ $t('media_video_scoring') }}</span>
        </div>
        <ScoreDisplayModeSwitch v-model="videoDisplayMode" />
        <button
          class="workspace-icon-button"
          :title="$t('media_change_video')"
          @click="openPresentationSelector('video')"
        >
          <Link2 :size="17" />
        </button>
      </div>
      <div class="video-score-layout">
        <section class="workspace-player">
          <MediaPlayer
            :binding="playerBinding"
            :playback-session-id="store.activePlayback?.playback_session_id || ''"
            :progress-mode="store.activePlayback?.progress_mode || 'reset'"
            :continuity-position-ms="store.activePlayback?.continuity_position_ms ?? null"
            :empty-text="$t('media_empty')"
            :open-text="$t('media_open_browser')"
            @snapshot="handlePlaybackSnapshot"
            @error="store.reportMediaPlayerError"
          />
          <button
            v-if="!currentBinding"
            class="bind-video-command"
            @click="openPresentationSelector('video')"
          >
            <Link2 :size="16" />
            {{ $t('media_bind_video') }}
          </button>
        </section>
        <ScoreOverlayPanel
          :referees="store.referees"
          :show-penalty="store.showLivePenalty"
          :contestant="store.currentContext.contestantName"
          :display-mode="videoDisplayMode"
          :show-header="false"
          draggable
          position-key="video-score-overlay-position"
        />
      </div>
    </div>

    <div v-else class="panels-container">
      <div v-for="(referee, refKey) in store.referees" :key="refKey" class="score-card">
        <div class="card-top">
          <div class="ref-name">{{ referee.name }}</div>
          <div class="status-indicators">
            <div class="status-dot" :class="referee.status?.pri || 'disconnected'"></div>
            <div
              v-if="referee.status?.sec !== 'n/a'"
              class="status-dot"
              :class="referee.status?.sec || 'disconnected'"
            ></div>
          </div>
        </div>
        <div class="score-main">{{ referee.total }}</div>

        <div class="score-detail">
          <span class="plus">+{{ referee.plus }}</span> /
          <span class="minus">-{{ referee.minus }}</span>

          <template v-if="store.showLivePenalty && referee.mode === 'DUAL' && referee.penalty > 0">
            / <span class="penalty-text">-{{ referee.penalty }}</span>
          </template>
        </div>
      </div>
    </div>

    <DialogShell
      :open="showWindowSelector"
      :aria-label="$t('media_choose_presentation')"
      width="520px"
      padding="0"
      variant="workbench"
      allow-overflow
      :close-on-backdrop="false"
      @close="showWindowSelector = false"
    >
      <div class="modal-content presentation-dialog">
        <h3>{{ $t('media_choose_presentation') }}</h3>
        <div class="presentation-modes">
          <button
            :class="{ active: presentationMode === 'window' }"
            @click="selectPresentationMode('window')"
          >
            <Monitor :size="18" />
            <span>{{ $t('media_window_overlay') }}</span>
          </button>
          <button
            :class="{ active: presentationMode === 'video' }"
            @click="selectPresentationMode('video')"
          >
            <Video :size="18" />
            <span>{{ $t('media_video_scoring') }}</span>
          </button>
        </div>

        <div v-if="presentationMode === 'window'" class="window-picker">
          <button
            class="win-select"
            type="button"
            :aria-expanded="windowPickerOpen"
            aria-haspopup="listbox"
            @click="windowPickerOpen = !windowPickerOpen"
            @keydown.esc.stop="windowPickerOpen = false"
          >
            <span :class="{ placeholder: !selectedTargetWindow }">{{
              selectedTargetWindowLabel
            }}</span>
            <ChevronDown :size="16" aria-hidden="true" />
          </button>
          <div
            v-if="windowPickerOpen"
            class="window-option-list"
            role="listbox"
            :aria-label="$t('sb_opt_sel_app')"
          >
            <button
              v-for="option in windowOptions"
              :key="option.value"
              type="button"
              role="option"
              :aria-selected="selectedTargetWindow === option.value"
              :class="{ selected: selectedTargetWindow === option.value }"
              :title="option.label"
              @click="selectTargetWindow(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>

        <div v-else class="video-binding-form">
          <label>{{ store.currentContext.contestantName }}</label>
          <input
            v-model="videoUrl"
            type="url"
            :placeholder="$t('media_url_placeholder')"
            :disabled="!store.currentContext.contestantName"
            @keyup.enter="confirmPresentation"
          />
          <span v-if="mediaSaved" class="media-saved">{{ $t('media_saved') }}</span>
          <span v-if="mediaError" class="media-error">{{ mediaError }}</span>
        </div>

        <div class="modal-actions">
          <button class="btn-cancel" @click="showWindowSelector = false">
            {{ $t('btn_cancel') }}
          </button>
          <button
            class="btn-confirm"
            :disabled="savingMedia || !canConfirmPresentation"
            @click="confirmPresentation"
          >
            {{
              presentationMode === 'video' ? $t('media_enter_player') : $t('sb_btn_start_overlay')
            }}
          </button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showMediaSwitchDialog"
      :aria-label="$t('media_switch_title', { contestant: switchTarget })"
      width="520px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="cancelContestantSwitch"
    >
      <div class="modal-content media-switch-dialog">
        <h3>{{ $t('media_switch_title', { contestant: switchTarget }) }}</h3>
        <p v-if="targetBinding" class="target-binding-summary">
          {{ targetBinding.provider === 'bilibili' ? 'Bilibili' : 'YouTube' }} ·
          {{ targetBinding.media_id }}
          <span v-if="targetBinding.segment">· {{ targetBinding.segment.toUpperCase() }}</span>
        </p>
        <p v-else class="target-binding-summary">
          {{ $t('media_target_unbound', { contestant: switchTarget }) }}
        </p>

        <fieldset v-if="targetBinding" class="media-choice-group">
          <legend>{{ $t('media_link_choice') }}</legend>
          <label>
            <input v-model="targetBindingChoice" type="radio" value="existing" />
            {{ $t('media_use_existing') }}
          </label>
          <label>
            <input v-model="targetBindingChoice" type="radio" value="update" />
            {{ $t('media_update_link') }}
          </label>
        </fieldset>

        <div
          v-if="!targetBinding || targetBindingChoice === 'update'"
          class="video-binding-form switch-binding-form"
        >
          <label for="target-media-url">{{ $t('media_url_label') }}</label>
          <input
            id="target-media-url"
            v-model="targetVideoUrl"
            type="url"
            :placeholder="$t('media_url_placeholder')"
            :disabled="savingMedia"
            @blur="parseTargetDraft"
          />
          <span v-if="targetParseError" class="media-error">{{ targetParseError }}</span>
        </div>

        <fieldset class="media-choice-group progress-choice-group">
          <legend>{{ $t('media_progress_choice') }}</legend>
          <label :class="{ disabled: !canContinueTarget }">
            <input
              v-model="targetProgressMode"
              type="radio"
              value="continue"
              :disabled="!canContinueTarget"
            />
            {{ $t('media_continue_progress') }}
          </label>
          <small v-if="!canContinueTarget">{{ $t('media_continue_unavailable') }}</small>
          <label>
            <input v-model="targetProgressMode" type="radio" value="reset" />
            {{ $t('media_reset_progress') }}
          </label>
        </fieldset>

        <div class="modal-actions">
          <button class="btn-cancel" :disabled="savingMedia" @click="cancelContestantSwitch">
            {{ $t('btn_cancel') }}
          </button>
          <button
            v-if="!targetBinding"
            class="btn-cancel"
            :disabled="savingMedia"
            @click="confirmTargetWithoutMedia"
          >
            {{ $t('media_continue_without_video') }}
          </button>
          <button
            class="btn-confirm"
            :disabled="!canConfirmTargetMedia || savingMedia"
            @click="confirmTargetMedia"
          >
            {{ $t('media_confirm_and_enter') }}
          </button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showDraftLeaveDialog"
      :aria-label="$t('media_unsaved_title')"
      width="420px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="cancelDraftLeave"
    >
      <div class="modal-content">
        <h3>{{ $t('media_unsaved_title') }}</h3>
        <p>{{ $t('media_unsaved_message') }}</p>
        <div class="modal-actions vertical-actions">
          <button
            class="btn-confirm large"
            :disabled="savingMedia"
            @click="saveDraftAndContinueSwitch"
          >
            {{ $t('media_save_current_link') }}
          </button>
          <button
            class="btn-invalidate large"
            :disabled="savingMedia"
            @click="discardDraftAndContinueSwitch"
          >
            {{ $t('media_discard_changes') }}
          </button>
          <button class="btn-cancel large" :disabled="savingMedia" @click="cancelDraftLeave">
            {{ $t('btn_cancel') }}
          </button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showResetDialog"
      :aria-label="$t('sb_title_confirm_next')"
      width="380px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="cancelPendingSwitch"
    >
      <div class="modal-content">
        <h3>{{ $t('sb_title_confirm_next') }}</h3>
        <p>{{ $t('sb_msg_confirm_next') }}</p>
        <label class="dont-ask-label"
          ><input type="checkbox" v-model="dontAskAgainTemp" /> {{ $t('sb_lbl_dont_ask') }}</label
        >
        <div class="modal-actions">
          <button class="btn-cancel" @click="cancelPendingSwitch">{{ $t('btn_cancel') }}</button>
          <button class="btn-confirm" @click="confirmSmartNext">{{ $t('sb_btn_confirm') }}</button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showExitDialog"
      :aria-label="$t('sb_title_end_match')"
      width="380px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="showExitDialog = false"
    >
      <div class="modal-content">
        <h3>{{ $t('sb_title_end_match') }}</h3>
        <p>{{ $t('sb_msg_end_match') }}</p>
        <div class="modal-actions vertical-actions">
          <button class="btn-confirm large" @click="finishAttempt('pause')">
            {{ $t('match_pause_exit') }}
          </button>
          <button class="btn-cancel large" @click="finishAttempt('complete')">
            {{ $t('match_complete_exit') }}
          </button>
          <button class="btn-invalidate large" @click="openInvalidateDialog">
            <Ban :size="16" /> {{ $t('sb_btn_invalidate') }}
          </button>
          <button class="btn-cancel large" @click="showExitDialog = false">
            {{ $t('btn_cancel') }}
          </button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showInvalidateDialog"
      :aria-label="$t('sb_title_invalidate')"
      width="380px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="showInvalidateDialog = false"
    >
      <div class="modal-content">
        <h3>{{ $t('sb_title_invalidate') }}</h3>
        <p>{{ $t('sb_msg_invalidate') }}</p>
        <div class="invalidate-context">
          <strong>{{ store.currentContext.contestantName }}</strong>
          <span
            >{{ competitionStore.activeStage?.name }} /
            {{ $t('attempt_label', { number: competitionStore.activeAttemptNumber }) }}</span
          >
          <span>{{ store.currentContext.groupName }}</span>
        </div>
        <div class="modal-actions">
          <button class="btn-cancel" @click="showInvalidateDialog = false">
            {{ $t('btn_cancel') }}
          </button>
          <button class="btn-confirm warning" @click="finishAttempt('invalidate')">
            {{ $t('sb_btn_confirm_invalidate') }}
          </button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showZeroDialog"
      :aria-label="$t('sb_btn_zero')"
      width="380px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      @close="showZeroDialog = false"
    >
      <div class="modal-content">
        <h3>{{ $t('sb_btn_zero') }}</h3>
        <p>{{ $t('sb_msg_reset_zero') }}</p>
        <label class="dont-ask-label">
          <input type="checkbox" v-model="dontAskZeroTemp" />
          {{ $t('sb_lbl_dont_ask') }}
        </label>
        <div class="modal-actions">
          <button class="btn-cancel" @click="showZeroDialog = false">{{ $t('btn_cancel') }}</button>
          <button class="btn-confirm warning" @click="confirmZeroReset">
            {{ $t('sb_btn_confirm') }}
          </button>
        </div>
      </div>
    </DialogShell>

    <DialogShell
      :open="showAllDoneDialog"
      :aria-label="$t('match_finish_group')"
      width="380px"
      padding="0"
      variant="workbench"
      :close-on-backdrop="false"
      :close-on-escape="!isContextChanging"
      @close="showAllDoneDialog = false"
    >
      <div class="modal-content">
        <h3>{{ $t('match_finish_group') }}</h3>
        <p>{{ $t('match_finish_group_message', { name: store.currentContext.contestantName }) }}</p>
        <label v-if="nextGroups.length" class="next-group-field">
          <span>{{ $t('match_next_group') }}</span>
          <select
            v-model="selectedNextGroupName"
            :disabled="interactionBusy"
            @change="groupAdvanceError = ''"
          >
            <option v-for="group in nextGroups" :key="group.groupName" :value="group.groupName">
              {{ group.groupName }} · {{ group.contestantName }}
            </option>
          </select>
        </label>
        <p v-if="groupAdvanceError" role="alert">{{ groupAdvanceError }}</p>
        <div class="modal-actions vertical-actions">
          <button
            v-if="nextGroups.length"
            class="btn-confirm large"
            :disabled="interactionBusy || !selectedNextGroup"
            @click="advanceGroup"
          >
            {{ $t('match_advance_group') }}
          </button>
          <button
            class="btn-cancel large"
            :disabled="interactionBusy"
            @click="finishAttempt('complete', true)"
          >
            {{ $t('match_finish_group_exit') }}
          </button>
          <button
            class="btn-cancel large"
            :disabled="interactionBusy"
            @click="showAllDoneDialog = false"
          >
            {{ $t('btn_cancel') }}
          </button>
        </div>
      </div>
    </DialogShell>
    <DialogShell :open="showSkipDialog" :aria-label="$t('match_skip_attempt')" width="380px" padding="0" variant="workbench" @close="showSkipDialog = false">
      <div class="modal-content">
        <h3>{{ $t('match_skip_attempt') }}</h3>
        <p>{{ $t('match_skip_message', { name: store.currentContext.contestantName }) }}</p>
        <div class="modal-actions">
          <button class="btn-cancel" @click="showSkipDialog = false">{{ $t('btn_cancel') }}</button>
          <button class="btn-confirm" :disabled="!canSkip" @click="skipAttempt">{{ $t('match_skip_attempt') }}</button>
        </div>
      </div>
    </DialogShell>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted, computed, watch } from 'vue' // 引入 watch
import { useCompetitionStore } from '../stores/competitionStore'
import { useDeviceStore } from '../stores/deviceStore'
import { useMatchStore } from '../stores/matchStore'
import { useSettingsStore } from '../stores/settingsStore'
import { useI18n } from 'vue-i18n'
import {
  ArrowLeft,
  Ban,
  ChevronDown,
  Cpu,
  Database,
  Layers3,
  Link2,
  Monitor,
  PictureInPicture2,
  RotateCcw,
  Video,
  Zap
} from 'lucide-vue-next'
import {
  canContinueMediaPosition,
  createSwitchOperationGate,
  resolveTargetMediaInput
} from '../features/scoring/mediaSwitch.mjs'
import {
  canPlay,
  findGroupAttempt,
  nextContestant,
  nextFreeContestantName,
  nextGroupOptions
} from '../features/competitions/progress.mjs'
import { resolveGroupBindings } from '../features/competitions/refereeInheritance.mjs'
import MediaPlayer from './MediaPlayer.vue'
import ScoreOverlayPanel from './ScoreOverlayPanel.vue'
import ScoreDisplayModeSwitch from './ScoreDisplayModeSwitch.vue'
import DialogShell from './DialogShell.vue'

const props = defineProps({ exiting: Boolean, exitError: String })
const emit = defineEmits(['finish'])
const store = useMatchStore()
const competitionStore = useCompetitionStore()
const deviceStore = useDeviceStore()
const settingsStore = useSettingsStore()
const { t } = useI18n()

// 状态定义
const isAutoNext = ref(true)
const showResetDialog = ref(false)
const showZeroDialog = ref(false)
let zeroResetTrigger = 'button'
const showAllDoneDialog = ref(false)
const selectedNextGroupName = ref('')
const groupAdvanceError = ref('')
const showSkipDialog = ref(false)
const showExitDialog = ref(false)
const showInvalidateDialog = ref(false)
const dontAskAgainTemp = ref(false)
const dontAskZeroTemp = ref(false)
const showWindowSelector = ref(false)
const windowList = ref([])
const selectedTargetWindow = ref('')
const windowPickerOpen = ref(false)
const presentationMode = ref('window')
const showVideoWorkspace = ref(false)
const videoDisplayMode = ref('COMBINED')
const videoUrl = ref('')
const savingMedia = ref(false)
const mediaError = ref('')
const mediaSaved = ref(false)
const isContextChanging = ref(false)
const progressReady = ref(false)
const appendingPlayer = ref(false)
const resettingScore = ref(false)
const interactionBusy = computed(
  () =>
    props.exiting ||
    isContextChanging.value ||
    appendingPlayer.value ||
    resettingScore.value ||
    isRetryingWorker.value
)
const isRetryingWorker = ref(false)
const contextSwitchError = ref('')
const showMediaSwitchDialog = ref(false)
const showDraftLeaveDialog = ref(false)
const switchTarget = ref('')
const pendingDraftTarget = ref(null)
const switchDisposition = ref('pause')
const pendingSwitch = ref(null)
const targetBinding = ref(null)
const targetBindingChoice = ref('existing')
const targetVideoUrl = ref('')
const targetParsedMedia = ref(null)
const targetParseError = ref('')
const targetProgressMode = ref('reset')
const switchPhase = ref('idle')
const switchOperationGate = createSwitchOperationGate()
let activeSwitchToken = null

const retryPlatformWorker = async () => {
  if (isRetryingWorker.value) return
  isRetryingWorker.value = true
  try {
    await deviceStore.retryPlatformWorker()
  } catch (error) {
    console.error('Platform Worker retry failed:', error)
  } finally {
    isRetryingWorker.value = false
  }
}

const currentBinding = computed(() => {
  const group = store.currentContext.groupName
  const contestant = store.currentContext.contestantName
  return competitionStore.projectConfig.media?.[group]?.[contestant] || null
})
const playerBinding = computed(() => store.activePlayback?.binding || null)
const targetMediaInput = computed(() =>
  resolveTargetMediaInput(
    targetBindingChoice.value,
    targetBinding.value,
    targetParsedMedia.value,
    targetVideoUrl.value,
    store.activePlayback?.binding || null
  )
)
const canContinueTarget = computed(() => {
  const active = store.activePlayback?.binding
  const target = targetMediaInput.value.binding
  return canContinueMediaPosition(active, target, store.matchStatus.media)
})
const canConfirmTargetMedia = computed(() =>
  targetBindingChoice.value === 'existing'
    ? Boolean(targetBinding.value)
    : Boolean(targetMediaInput.value.url)
)
const windowOptions = computed(() => [
  { value: 'FULL_SCREEN', label: t('sb_opt_full_screen') },
  ...windowList.value.map((item) => ({ value: item.windowId, label: item.title }))
])
const selectedTargetWindowLabel = computed(
  () =>
    windowOptions.value.find((option) => option.value === selectedTargetWindow.value)?.label ||
    t('sb_opt_sel_app')
)
const canConfirmPresentation = computed(() =>
  presentationMode.value === 'video' ? Boolean(videoUrl.value) : Boolean(selectedTargetWindow.value)
)

watch(
  () => [
    store.currentContext.groupName,
    store.currentContext.contestantName,
    currentBinding.value?.version_id
  ],
  () => {
    videoUrl.value = currentBinding.value?.canonical_url || ''
    mediaError.value = ''
    mediaSaved.value = false
  },
  { immediate: true }
)
watch(showWindowSelector, (open) => {
  if (!open) windowPickerOpen.value = false
})
watch([targetBindingChoice, targetVideoUrl], () => {
  targetParsedMedia.value = targetBindingChoice.value === 'existing' ? targetBinding.value : null
  targetParseError.value = ''
  if (!canContinueTarget.value) targetProgressMode.value = 'reset'
  if (showMediaSwitchDialog.value) {
    switchPhase.value =
      targetBindingChoice.value === 'update' ? 'editing_target_binding' : 'choosing_progress'
  }
})

const handlePlaybackSnapshot = async (snapshot) => {
  const status = await store.syncMediaPlayback(snapshot)
  if (
    status === 'aligned' &&
    snapshot.playback_session_id === store.activePlayback?.playback_session_id
  ) {
    switchPhase.value = 'ready'
  }
}

const saveVideoBinding = async () => {
  if (!store.currentContext.contestantName || !videoUrl.value) return false
  savingMedia.value = true
  mediaError.value = ''
  mediaSaved.value = false
  try {
    const binding = await store.saveMediaBinding(
      store.currentContext.groupName,
      store.currentContext.contestantName,
      videoUrl.value
    )
    videoUrl.value = binding.canonical_url
    mediaSaved.value = true
    return binding
  } catch (error) {
    console.debug('Media binding failed', error)
    mediaError.value = t('media_invalid')
    return false
  } finally {
    savingMedia.value = false
  }
}

const isTournament = computed(() => competitionStore.projectConfig.mode === 'TOURNAMENT')
const currentGroupPlayers = computed(() => progressReady.value ? findGroupAttempt(
  store.competitionProgress, competitionStore.activeStageId, store.currentContext.groupName,
  competitionStore.activeAttemptNumber)?.contestants || [] : [])
const currentIdx = computed(() => currentGroupPlayers.value.findIndex(({ name }) => name === store.currentContext.contestantName))
const previousPlayer = computed(() => currentGroupPlayers.value.slice(0, Math.max(0, currentIdx.value)).reverse().find(canPlay))
const followingPlayer = computed(() => currentGroupPlayers.value.slice(currentIdx.value + 1).find(canPlay))
const nextPlayer = computed(() => nextContestant(currentGroupPlayers.value, store.currentContext.contestantName))
const isLastUnfinished = computed(() => progressReady.value && isTournament.value && !nextPlayer.value)
const nextGroups = computed(() =>
  isLastUnfinished.value
    ? nextGroupOptions(
        store.competitionProgress,
        competitionStore.activeStageId,
        store.currentContext.groupName,
        competitionStore.activeAttemptNumber
      )
    : []
)
const selectedNextGroup = computed(() =>
  nextGroups.value.find((group) => group.groupName === selectedNextGroupName.value)
)
const canSkip = computed(() => progressReady.value && currentIdx.value >= 0 &&
  !currentGroupPlayers.value[currentIdx.value].hasScore && !store.matchStatus.lastSavedAt)
let removeShortcutListener = () => {}
let removeOverlayActionListener = () => {}
let unmounted = false

const refreshProgress = async () => {
  try {
    await store.fetchProgress()
    progressReady.value = true
    contextSwitchError.value = ''
  } catch (error) {
    console.error('Read match progress failed:', error)
    progressReady.value = false
    contextSwitchError.value = t('match_progress_error')
  }
}

// 执行快捷键动作
const runScoringAction = (action, trigger) => {
  if (interactionBusy.value || showExitDialog.value || showSkipDialog.value ||
    showAllDoneDialog.value || showZeroDialog.value || showInvalidateDialog.value || showDraftLeaveDialog.value) return
  if (action === 'next') {
    handleNextClick()
  } else {
    handleResetOnly(trigger)
  }
}

const executeShortcutAction = () =>
  runScoringAction(isAutoNext.value ? 'next' : 'reset', 'shortcut')

// 封装注册逻辑
const registerShortcut = async (shortcut) => {
  if (window.ftEngine?.shortcuts && shortcut) {
    console.log('[ScoreBoard] Registering shortcut:', shortcut)
    const result = await window.ftEngine.shortcuts.register(shortcut)
    if (!result?.ok) console.warn('[ScoreBoard] Shortcut unavailable:', result?.error)
  }
}

onMounted(async () => {
  await settingsStore.fetchSettings()

  await refreshProgress()
  if (unmounted) return

  // 1. 初始注册
  const initialShortcut = settingsStore.appSettings.reset_shortcut || 'Ctrl+G'
  await registerShortcut(initialShortcut)
  if (unmounted) return

  // 监听触发
  if (window.ftEngine?.shortcuts) {
    removeShortcutListener = window.ftEngine.shortcuts.onTriggered(executeShortcutAction)
  }
  if (window.ftEngine?.overlay)
    removeOverlayActionListener = window.ftEngine.overlay.onScoreAction((action) =>
      runScoringAction(action, 'overlay')
    )

  window.addEventListener('keydown', handleGlobalKeydown)
})

// 【新增】监听设置变化，实时更新快捷键
watch(
  () => settingsStore.appSettings.reset_shortcut,
  (newVal, oldVal) => {
    if (newVal && newVal !== oldVal) {
      void registerShortcut(newVal)
    }
  }
)

onUnmounted(() => {
  unmounted = true
  switchOperationGate.cancel()
  window.removeEventListener('keydown', handleGlobalKeydown)
  removeOverlayActionListener()

  if (window.ftEngine) {
    // 2. 退出时注销
    window.ftEngine.shortcuts.unregister()
    removeShortcutListener()
    window.ftEngine.overlay.close()
  }
})

const handleNextClick = async () => {
  if (interactionBusy.value || !progressReady.value) return
  if (nextPlayer.value) {
    await requestContestantSwitch(nextPlayer.value.name, 'complete')
    return
  }
  if (isTournament.value) {
    selectedNextGroupName.value = nextGroups.value[0]?.groupName ?? ''
    groupAdvanceError.value = ''
    showAllDoneDialog.value = true
    return
  }
  const groupName = store.currentContext.groupName
  const name = nextFreeContestantName(currentGroupPlayers.value.map((player) => player.name))
  appendingPlayer.value = true
  try {
    await competitionStore.appendFreeContestant(groupName, name)
    await refreshProgress()
  } catch (error) {
    console.error('Add free scoring contestant failed:', error)
    contextSwitchError.value = t('match_progress_error')
    return
  } finally {
    appendingPlayer.value = false
  }
  if (progressReady.value) await requestContestantSwitch(name, 'complete')
}

const confirmSmartNext = async () => {
  if (dontAskAgainTemp.value) settingsStore.updateSetting('suppress_reset_confirm', true)
  showResetDialog.value = false
  await commitPendingSwitch()
}

const cancelPendingSwitch = () => {
  showResetDialog.value = false
  pendingSwitch.value = null
  switchOperationGate.cancel()
  activeSwitchToken = null
  switchPhase.value = 'idle'
  isContextChanging.value = false
}

const finishAttempt = (action, continueSetup = false) => {
  if (interactionBusy.value) return
  showAllDoneDialog.value = false
  showExitDialog.value = false
  showInvalidateDialog.value = false
  emit('finish', action, continueSetup)
}

const advanceGroup = async () => {
  const target = selectedNextGroup.value
  if (!target || interactionBusy.value) return
  const group = competitionStore.activeGroups.find(({ name }) => name === target.groupName)
  if (!group) return
  const referees = resolveGroupBindings(group, store.competitionProgress.refereeDefaults)
  isContextChanging.value = true
  groupAdvanceError.value = ''
  try {
    await store.advanceGroup({ ...target, referees })
    showVideoWorkspace.value = false
    showAllDoneDialog.value = false
    await refreshProgress()
  } catch (error) {
    const incompatible = String(error?.message).includes('MATCH_NEXT_GROUP_DEVICE_LAYOUT')
    groupAdvanceError.value = t(
      incompatible ? 'match_group_devices_differ' : 'match_group_advance_failed'
    )
    console.error('Group advance failed:', error)
  } finally {
    isContextChanging.value = false
  }
}

const openInvalidateDialog = () => {
  showExitDialog.value = false
  showInvalidateDialog.value = true
}

const skipAttempt = async () => {
  showSkipDialog.value = false
  if (!canSkip.value || interactionBusy.value) return
  if (nextPlayer.value) await requestContestantSwitch(nextPlayer.value.name, 'skip')
  else finishAttempt('skip', true)
}

const hasUnsavedVideoDraft = () =>
  showWindowSelector.value &&
  presentationMode.value === 'video' &&
  videoUrl.value.trim() !== (currentBinding.value?.canonical_url || '')

const requestContestantSwitch = async (name, disposition) => {
  const target = currentGroupPlayers.value.find((player) => player.name === name)
  if (interactionBusy.value || !target || !canPlay(target) || name === store.currentContext.contestantName) return false
  if (hasUnsavedVideoDraft()) {
    switchPhase.value = 'checking_current_draft'
    pendingDraftTarget.value = { name, disposition }
    showDraftLeaveDialog.value = true
    return false
  }
  const token = switchOperationGate.begin()
  if (token === null) return false
  activeSwitchToken = token
  isContextChanging.value = true
  try {
    const binding = await store.getMediaBinding(store.currentContext.groupName, name)
    if (!switchOperationGate.isCurrent(token)) return false
    if (!showVideoWorkspace.value) {
      pendingSwitch.value = { target: name, binding, progressMode: 'reset', disposition }
      await openCompletionForPendingSwitch()
      return true
    }
    switchPhase.value = 'choosing_target_binding'
    switchTarget.value = name
    switchDisposition.value = disposition
    targetBinding.value = binding
    targetBindingChoice.value = binding ? 'existing' : 'update'
    targetVideoUrl.value = binding?.canonical_url || ''
    targetParsedMedia.value = binding
    targetParseError.value = ''
    targetProgressMode.value = 'reset'
    showMediaSwitchDialog.value = true
    switchPhase.value = 'choosing_progress'
    return true
  } catch (error) {
    contextSwitchError.value =
      error && typeof error === 'object' && typeof error.code === 'string'
        ? error.code
        : 'MATCH_CONTEXT_INVALID'
    console.error('Switch match context failed:', error)
    isContextChanging.value = false
    switchOperationGate.finish(token)
    activeSwitchToken = null
    switchPhase.value = 'idle'
    return false
  }
}

const cancelContestantSwitch = () => {
  showMediaSwitchDialog.value = false
  pendingSwitch.value = null
  switchOperationGate.cancel()
  activeSwitchToken = null
  switchPhase.value = 'idle'
  isContextChanging.value = false
}

const parseTargetDraft = async () => {
  if (!targetVideoUrl.value.trim()) {
    targetParsedMedia.value = null
    targetParseError.value = ''
    return false
  }
  try {
    targetParsedMedia.value = await store.parseMediaUrl(targetVideoUrl.value)
    targetParseError.value = ''
    switchPhase.value = 'choosing_progress'
    return true
  } catch {
    targetParsedMedia.value = null
    targetParseError.value = t('media_invalid')
    return false
  }
}

const openCompletionForPendingSwitch = async () => {
  if (pendingSwitch.value?.disposition !== 'complete' || settingsStore.appSettings.suppress_reset_confirm) {
    await commitPendingSwitch()
  } else {
    switchPhase.value = 'confirming_completion'
    dontAskAgainTemp.value = false
    showResetDialog.value = true
  }
}

const confirmTargetWithoutMedia = async () => {
  showMediaSwitchDialog.value = false
  pendingSwitch.value = { target: switchTarget.value, binding: null, progressMode: 'reset', disposition: switchDisposition.value }
  await openCompletionForPendingSwitch()
}

const confirmTargetMedia = async () => {
  if (savingMedia.value) return
  savingMedia.value = true
  try {
    let binding = targetBinding.value
    if (targetBindingChoice.value === 'update' || !binding) {
      const enteredUrl = targetVideoUrl.value.trim()
      if (enteredUrl && !(await parseTargetDraft())) return
      const mediaUrl = enteredUrl || targetMediaInput.value.url
      if (!mediaUrl) return
      try {
        binding = await store.saveMediaBinding(
          store.currentContext.groupName,
          switchTarget.value,
          mediaUrl
        )
      } catch {
        targetParseError.value = t('media_invalid')
        return
      }
    }
    if (targetProgressMode.value === 'continue' && !canContinueTarget.value) {
      targetProgressMode.value = 'reset'
      return
    }
    showMediaSwitchDialog.value = false
    pendingSwitch.value = {
      target: switchTarget.value,
      binding,
      progressMode: targetProgressMode.value,
      disposition: switchDisposition.value
    }
    switchPhase.value = 'choosing_progress'
    await openCompletionForPendingSwitch()
  } finally {
    savingMedia.value = false
  }
}

const commitPendingSwitch = async () => {
  const pending = pendingSwitch.value
  if (!pending) {
    switchOperationGate.cancel()
    activeSwitchToken = null
    switchPhase.value = 'idle'
    isContextChanging.value = false
    return false
  }
  try {
    switchPhase.value = 'switching_context'
    await store.transitionMatchContext(
      store.currentContext.groupName,
      pending.target,
      pending.binding,
      pending.progressMode,
      pending.disposition
    )
    await refreshProgress()
    pendingSwitch.value = null
    switchOperationGate.finish(activeSwitchToken)
    activeSwitchToken = null
    switchPhase.value =
      store.activePlayback?.binding?.provider === 'youtube' ? 'loading_player' : 'ready'
    isContextChanging.value = false
    return true
  } catch (error) {
    contextSwitchError.value =
      String(error?.message).includes('MATCH_SKIP_HAS_SCORE') ? t('match_skip_has_score') :
      error && typeof error === 'object' && typeof error.code === 'string'
        ? error.code
        : 'MATCH_CONTEXT_INVALID'
    console.error('Switch match context failed:', error)
    pendingSwitch.value = null
    switchOperationGate.finish(activeSwitchToken)
    activeSwitchToken = null
    switchPhase.value = 'idle'
    isContextChanging.value = false
    return false
  }
}

const cancelDraftLeave = () => {
  showDraftLeaveDialog.value = false
  pendingDraftTarget.value = null
  switchPhase.value = 'idle'
}

const discardDraftAndContinueSwitch = async () => {
  const target = pendingDraftTarget.value
  showDraftLeaveDialog.value = false
  showWindowSelector.value = false
  pendingDraftTarget.value = null
  if (target) await requestContestantSwitch(target.name, target.disposition)
}

const saveDraftAndContinueSwitch = async () => {
  if (!(await saveVideoBinding())) return
  const target = pendingDraftTarget.value
  showDraftLeaveDialog.value = false
  showWindowSelector.value = false
  pendingDraftTarget.value = null
  if (target) await requestContestantSwitch(target.name, target.disposition)
}

const handleResetOnly = (trigger) => {
  if (interactionBusy.value) return
  zeroResetTrigger = trigger
  if (settingsStore.appSettings.suppress_zero_confirm) {
    confirmZeroReset()
  } else {
    dontAskZeroTemp.value = false
    showZeroDialog.value = true
  }
}

const confirmZeroReset = async () => {
  if (dontAskZeroTemp.value) {
    settingsStore.updateSetting('suppress_zero_confirm', true)
  }
  showZeroDialog.value = false
  resettingScore.value = true
  try {
    await store.resetAll(zeroResetTrigger)
    await refreshProgress()
  } catch (error) {
    console.error('Reset score failed:', error)
    contextSwitchError.value = t('match_reset_failed')
  } finally {
    resettingScore.value = false
  }
}

const onSelectPlayer = async (event) => {
  const select = event.currentTarget
  const target = select.value
  select.value = store.currentContext.contestantName
  await requestContestantSwitch(target, 'pause')
}

const handleGlobalKeydown = (e) => {
  const shortcut = settingsStore.appSettings.reset_shortcut || 'Ctrl+G'
  const parts = shortcut.toUpperCase().split('+')
  const needCtrl = parts.includes('CTRL')
  const needShift = parts.includes('SHIFT')
  const needAlt = parts.includes('ALT')
  const keyPart = parts.find((p) => !['CTRL', 'SHIFT', 'ALT'].includes(p))
  if (!keyPart) return
  const keyPressed = e.key.toUpperCase()
  if (
    e.ctrlKey === needCtrl &&
    e.shiftKey === needShift &&
    e.altKey === needAlt &&
    keyPressed === keyPart
  ) {
    e.preventDefault()
    if (!e.repeat) executeShortcutAction()
  }
}

const selectPresentationMode = async (mode) => {
  presentationMode.value = mode
  windowPickerOpen.value = false
  mediaError.value = ''
  if (mode === 'window' && windowList.value.length === 0) {
    windowList.value = await deviceStore.fetchWindows()
  }
}
const selectTargetWindow = (value) => {
  selectedTargetWindow.value = value
  windowPickerOpen.value = false
}

const openPresentationSelector = async (mode = null) => {
  const targetMode = mode || (showVideoWorkspace.value ? 'video' : presentationMode.value)
  await selectPresentationMode(targetMode)
  videoUrl.value = currentBinding.value?.canonical_url || ''
  mediaSaved.value = false
  showWindowSelector.value = true
}

const confirmPresentation = async () => {
  if (presentationMode.value === 'video') {
    const saved = await saveVideoBinding()
    if (!saved) return
    try {
      await store.beginMediaPlayback(saved)
    } catch (error) {
      mediaError.value = t('media_invalid')
      console.error('Begin media playback failed:', error)
      return
    }
    showWindowSelector.value = false
    showVideoWorkspace.value = true
    return
  }
  await confirmOverlay()
}

const confirmOverlay = async () => {
  if (!selectedTargetWindow.value) return
  let targetBounds = null
  if (selectedTargetWindow.value !== 'FULL_SCREEN') {
    const res = await deviceStore.getWindowBounds(selectedTargetWindow.value)
    if (res.found) targetBounds = res.bounds
  }
  showWindowSelector.value = false
  if (window.ftEngine?.overlay) {
    const initialState = {
      referees: JSON.parse(JSON.stringify(store.referees)),
      context: JSON.parse(JSON.stringify(store.currentContext)),
      projectConfig: JSON.parse(JSON.stringify(competitionStore.projectConfig)),
      stages: JSON.parse(JSON.stringify(competitionStore.stages)),
      activeStageId: competitionStore.activeStageId,
      activeAttemptNumber: competitionStore.activeAttemptNumber
    }
    window.ftEngine.overlay.open({ bounds: targetBounds, initialState: initialState })
  }
}
</script>

<style scoped lang="scss">
/* 保持原有样式不变 */
.score-board {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--workbench-bg);
  color: var(--workbench-text);
  container-type: inline-size;
}
.header {
  min-height: 72px;
  background: var(--workbench-bg);
  border-bottom: 1px solid var(--workbench-border-subtle);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  padding: 10px 20px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
  flex-shrink: 0;
  gap: 10px 18px;
}
.header-section {
  display: flex;
  align-items: center;
  height: 100%;
}
.header-section.center {
  justify-content: flex-start;
  gap: 15px;
  min-width: 0;
}
.header-section.right {
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 12px;
}
.match-context-label {
  flex: 0 1 auto;
  min-width: 90px;
  max-width: 220px;
  padding-right: 15px;
  border-right: 1px solid var(--workbench-border);
  overflow: hidden;
}
.stage-attempt-label {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--workbench-muted-strong);
  font-size: 0.72rem;
  white-space: nowrap;
  overflow: hidden;
  span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  span:last-child,
  .context-separator {
    flex: 0 0 auto;
    color: var(--workbench-muted);
  }
}
.group-label {
  margin-top: 3px;
  color: var(--workbench-muted-strong);
  font-size: 0.84rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.match-health-bar {
  min-height: 32px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 0 20px;
  border-bottom: 1px solid var(--workbench-border-subtle);
  background: var(--workbench-surface);
  color: var(--workbench-muted-strong);
  font-size: 0.75rem;
  overflow-x: auto;
}
.health-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  color: #9ea3aa;
}
.health-item.saved,
.health-item.ready,
.health-item.aligned {
  color: #6fc596;
}
.health-item.saving,
.health-item.reconnecting,
.health-item.stale,
.health-item.context_mismatch,
.health-item.unsupported,
.health-item.not_ready {
  color: #d8b667;
}
.health-item.error {
  color: #ef8888;
}
.health-retry {
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #784949;
  border-radius: 4px;
  background: #342527;
  color: #ef9a9a;
  cursor: pointer;
}
.health-retry:hover:not(:disabled) {
  border-color: #b25d5d;
  background: #472c2f;
  color: white;
}
.health-retry:disabled {
  opacity: 0.6;
  cursor: wait;
}
.health-retry .spinning {
  animation: worker-spin 0.8s linear infinite;
}
.health-error {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #ef8888;
  font-size: 0.7rem;
}
.btn-tool {
  height: 36px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--workbench-surface-raised);
  color: var(--workbench-text);
  font-size: 0.9rem;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  transition: all 0.2s ease;
  &:hover {
    background: var(--workbench-surface-hover);
    border-color: var(--workbench-border);
  }
  &:active {
    transform: translateY(1px);
  }
}
.btn-tool:disabled,
.nav-arrow:disabled,
.player-select:disabled {
  opacity: 0.5;
  cursor: wait;
}
.btn-stop {
  background: transparent;
  border-color: var(--workbench-border);
  color: var(--workbench-text);
}
.player-navigator {
  display: flex;
  flex: 0 1 auto;
  min-width: 0;
  align-items: center;
  background: var(--workbench-input);
  border-radius: 6px;
  border: 1px solid var(--workbench-border-subtle);
  padding: 3px;
  height: 38px;
}
.nav-arrow {
  background: transparent;
  border: none;
  color: var(--workbench-muted-strong);
  flex: 0 0 30px;
  height: 100%;
  cursor: pointer;
  border-radius: 4px;
  &:hover {
    background: var(--workbench-surface-hover);
    color: var(--workbench-text);
  }
}
.select-wrapper {
  position: relative;
  min-width: 0;
  margin: 0 5px;
}
.player-select {
  background: transparent;
  color: var(--workbench-text);
  border: none;
  font-size: 1.1rem;
  font-weight: bold;
  text-align: center;
  outline: none;
  appearance: none;
  cursor: pointer;
  width: 100%;
  min-width: 0;
  text-overflow: ellipsis;
  padding: 0 10px;
  option {
    background: var(--workbench-surface-raised);
    color: var(--workbench-text);
  }
}

@container (max-width: 1120px) {
  .header {
    grid-template-columns: auto minmax(0, 1fr);
  }
  .header-section.right {
    grid-column: 1 / -1;
    justify-content: flex-start;
  }
}
.btn-auto {
  background: #252526;
  border: 1px solid #444;
  position: relative;
  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    margin-left: 4px;
    background: #444;
    transition: all 0.3s ease;
  }
  &.active {
    background: rgba(46, 204, 113, 0.15);
    border-color: #2ecc71;
    color: #2ecc71;
    .status-dot {
      background: #2ecc71;
      box-shadow: 0 0 6px rgba(46, 204, 113, 0.8);
    }
  }
}
.divider-vertical {
  width: 1px;
  height: 24px;
  background: #333;
  margin: 0 4px;
}
.btn-overlay {
  background: var(--workbench-accent);
  color: white;
  &:hover {
    filter: brightness(1.12);
  }
}
.btn-next {
  background: #27ae60;
  color: white;
  min-width: 130px;
  justify-content: center;
  position: relative;
  &:hover {
    background: #2ecc71;
  }
}
.btn-zero {
  background: rgba(192, 57, 43, 0.2);
  color: #e74c3c;
  border: 1px solid rgba(192, 57, 43, 0.4);
  padding: 0 10px;
  min-width: 50px;
  justify-content: center;
  position: relative;
  &:hover {
    background: #c0392b;
    color: white;
  }
}
.shortcut-tag {
  font-size: 0.65rem;
  color: inherit;
  border: 1px solid currentColor;
  padding: 1px 4px;
  border-radius: 3px;
  white-space: nowrap;
}
.panels-container {
  flex: 1;
  min-width: 0;
  padding: 20px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  grid-auto-rows: max-content;
  gap: 15px;
  align-content: start;
  overflow-y: auto;
}
.video-workspace {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
  box-sizing: border-box;
  overflow: hidden;
}
.video-workspace-toolbar {
  position: absolute;
  top: 14px;
  left: 16px;
  right: 16px;
  z-index: 20;
  min-height: 36px;
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto 34px;
  align-items: center;
  gap: 10px;
  pointer-events: none;
}
.video-workspace-toolbar > * {
  pointer-events: auto;
}
.workspace-title {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: rgba(255, 255, 255, 0.56);
  font-size: 0.9rem;
  font-weight: 650;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.7);
}
.workspace-icon-button {
  width: 34px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: rgba(255, 255, 255, 0.56);
  cursor: pointer;
  transition:
    color 0.16s ease,
    background-color 0.16s ease;
}
.workspace-icon-button:hover,
.workspace-icon-button:focus-visible {
  outline: none;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
.video-score-layout {
  position: relative;
  flex: 1;
  min-height: 0;
  display: block;
}
.workspace-player {
  width: 100%;
  height: 100%;
  min-width: 0;
}
.video-score-layout > .score-overlay-panel {
  z-index: 10;
}
.video-score-layout > .score-overlay-panel :deep(.overlay-score-card) {
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.32);
}
.bind-video-command {
  position: absolute;
  left: 50%;
  bottom: 22px;
  transform: translateX(-50%);
  width: min(320px, calc(100% - 40px));
  min-height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid var(--workbench-accent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--workbench-accent-soft) 92%, transparent);
  color: var(--workbench-text);
  cursor: pointer;
}
.score-card {
  background: #ecf0f1;
  border-radius: 8px;
  padding: 15px;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.2);
  color: #2c3e50;
  .card-top {
    width: 100%;
    display: flex;
    justify-content: space-between;
    margin-bottom: 5px;
    font-size: 0.9rem;
    font-weight: bold;
  }
  .status-indicators {
    display: flex;
    gap: 4px;
  }
  .status-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #bdc3c7;
    &.connected {
      background: #2ecc71;
    }
    &.connecting {
      background: #e0ad42;
    }
    &.error {
      background: var(--workbench-danger);
    }
  }
  .score-main {
    font-size: 4rem;
    font-weight: 800;
    line-height: 1;
    margin: 10px 0;
  }
  .score-detail {
    font-size: 1rem;
    color: #666;
    background: #ddd;
    padding: 2px 10px;
    border-radius: 10px;
  }
}
.modal-content {
  background: var(--workbench-surface-raised);
  padding: 25px;
  border-radius: 8px;
  width: 100%;
  max-width: 380px;
  min-width: 0;
  box-sizing: border-box;
  text-align: center;
  color: var(--workbench-text);
  h3 {
    margin-top: 0;
  }
}
.presentation-dialog {
  max-width: 520px;
}
.presentation-modes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 16px;
}
.presentation-modes button {
  min-height: 68px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid #484b51;
  border-radius: 6px;
  background: #222326;
  color: #b9bdc4;
  cursor: pointer;
}
.presentation-modes button.active {
  border-color: var(--workbench-accent);
  background: var(--workbench-accent-soft);
  color: var(--workbench-text);
}
.video-binding-form {
  position: relative;
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px 10px;
  text-align: left;
}
.video-binding-form label {
  grid-column: 1 / -1;
  color: #aeb2b9;
  font-size: 0.78rem;
}
.video-binding-form input {
  grid-column: 1 / -1;
  width: 100%;
  height: 38px;
  box-sizing: border-box;
  border: 1px solid #4b4e54;
  border-radius: 5px;
  background: #151618;
  color: #eee;
  padding: 0 10px;
  outline: none;
}
.video-binding-form input:focus {
  border-color: #4da3dc;
}
.media-saved {
  color: #45c486;
  font-size: 0.75rem;
}
.media-error {
  grid-column: 1 / -1;
  color: #ff8b8b;
  font-size: 0.76rem;
}
.media-switch-dialog {
  max-width: 520px;
  text-align: left;
}
.media-switch-dialog h3 {
  text-align: center;
}
.target-binding-summary {
  margin: 8px 0 18px;
  color: #b8bdc5;
  text-align: center;
}
.media-choice-group {
  display: grid;
  gap: 9px;
  margin: 14px 0;
  padding: 12px;
  border: 1px solid #42454b;
  border-radius: 5px;
}
.media-choice-group legend {
  padding: 0 5px;
  color: #8f969f;
  font-size: 0.76rem;
}
.media-choice-group label {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #e3e5e8;
  cursor: pointer;
}
.media-choice-group label.disabled {
  color: #777;
  cursor: not-allowed;
}
.media-choice-group small {
  color: #d8b667;
  font-size: 0.72rem;
}
.switch-binding-form {
  margin-top: 14px;
}
.modal-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 20px;
}
@keyframes worker-spin {
  to {
    transform: rotate(360deg);
  }
}
.vertical-actions {
  flex-direction: column;
}
.next-group-field {
  display: grid;
  gap: 6px;
  text-align: left;
  color: var(--workbench-text-secondary);
  font-size: 0.85rem;
}
.next-group-field select {
  width: 100%;
  min-height: 38px;
  padding: 0 10px;
  border: 1px solid var(--workbench-border);
  border-radius: 5px;
  background: var(--workbench-surface);
  color: var(--workbench-text);
  font: inherit;
}
.next-group-field select:focus-visible {
  outline: 2px solid var(--workbench-accent);
  outline-offset: 2px;
}
.btn-confirm {
  background: #3498db;
  color: white;
  padding: 8px 20px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
}
.btn-confirm:disabled {
  opacity: 0.45;
  cursor: default;
}
.btn-confirm.warning {
  background: #c0392b;
  &:hover {
    background: #e74c3c;
  }
}
.btn-invalidate {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  box-sizing: border-box;
  border: 1px solid #8e4141;
  border-radius: 4px;
  background: transparent;
  color: #ef9b9b;
  cursor: pointer;
}
.btn-invalidate:hover {
  background: #4a2424;
  color: white;
}
.invalidate-context {
  margin: 16px 0;
  padding: 12px;
  border: 1px solid #464646;
  background: #222;
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  strong {
    color: white;
  }
  span {
    color: #aaa;
    font-size: 0.82rem;
  }
}
.btn-cancel {
  background: #555;
  color: white;
  padding: 8px 20px;
  border: none;
  border-radius: 4px;
  cursor: pointer;
}
.large {
  width: 100%;
  margin-bottom: 10px;
  padding: 12px;
  font-size: 1rem;
}
.window-picker {
  position: relative;
  width: 100%;
  min-width: 0;
  margin: 15px 0;
  text-align: left;
}
.win-select {
  width: 100%;
  min-width: 0;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 10px;
  border: 1px solid #444;
  border-radius: 4px;
  background: #111;
  color: white;
  cursor: pointer;
}
.win-select span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.win-select span.placeholder,
.win-select svg {
  color: #8d929b;
}
.win-select svg {
  flex: 0 0 auto;
}
.window-option-list {
  position: absolute;
  z-index: 4;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  width: 100%;
  max-width: 100%;
  max-height: min(320px, calc(100vh - 300px));
  min-height: 38px;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid #444;
  border-radius: 4px;
  background: #17181a;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.48);
}
.window-option-list button {
  width: 100%;
  min-width: 0;
  height: 34px;
  display: block;
  overflow: hidden;
  padding: 0 8px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #d8dade;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.window-option-list button:hover,
.window-option-list button:focus-visible,
.window-option-list button.selected {
  outline: none;
  background: var(--workbench-accent-soft);
  color: #fff;
}
.dont-ask-label {
  display: block;
  margin-top: 15px;
  color: #aaa;
  cursor: pointer;
  input {
    margin-right: 5px;
  }
}

/* 【修改】重点扣分样式 - 使用与 .btn-zero 相似的醒目红色 */
.penalty-text {
  color: #c0392b;
  font-weight: 800;
}

@media (max-width: 780px) {
  .video-workspace-toolbar {
    left: 10px;
    right: 10px;
  }
  .workspace-title span {
    display: none;
  }
}
</style>
