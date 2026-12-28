import { defineStore } from 'pinia'
import { mediaKey } from '../../../shared/media/media-contract.mts'
import { useCompetitionStore } from './competitionStore'
import { livePenaltyEnabled } from '../features/scoring/scoreDisplay.mjs'

let finalizeMatchPromise = null
let removeMatchRefereeListener = () => {}
let removeMatchContextListener = () => {}
let removeMatchStatusListener = () => {}
let matchListenersConnected = false

const initialMatchStatus = () => ({
  state: 'idle',
  persistence: 'idle',
  worker: 'idle',
  media: 'not_ready',
  errorCode: null,
  lastSavedAt: null
})

export const useMatchStore = defineStore('match', {
  state: () => ({
    referees: {},
    matchActive: false,
    matchStatus: initialMatchStatus(),
    currentContext: { groupName: '', contestantName: '' },
    activePlayback: null,
    competitionProgress: { lastContext: null, attempts: [] }
  }),

  getters: {
    showLivePenalty(state) {
      return livePenaltyEnabled(useCompetitionStore().activeGroups, state.currentContext.groupName)
    }
  },

  actions: {
    clearLocalState({ keepProgress = false } = {}) {
      this.referees = {}
      this.currentContext = { groupName: '', contestantName: '' }
      this.activePlayback = null
      if (!keepProgress) this.competitionProgress = { lastContext: null, attempts: [] }
    },

    updateScore(payload) {
      const { index, name, mode, score, status } = payload
      const previous = this.referees[index] || { name: `Referee ${index}` }
      this.referees[index] = {
        ...previous,
        name: name || previous.name,
        mode: mode || previous.mode,
        total: score.total,
        plus: score.plus,
        minus: score.minus,
        penalty: score.penalty || 0,
        status
      }
    },

    async transitionMatchContext(
      groupName,
      contestantName,
      binding,
      progressMode,
      disposition,
      reentry
    ) {
      if (!window.ftEngine?.match) throw new Error('LOCAL_MATCH_UNAVAILABLE')
      const result = await window.ftEngine.match.transitionContext({
        group_name: groupName,
        contestant_name: contestantName,
        binding_version_id: binding?.version_id || null,
        progress_mode: progressMode,
        reentry,
        disposition,
        expected_media_key: binding ? mediaKey(binding) : null
      })
      this.currentContext = { groupName: result.group_name, contestantName: result.contestant_name }
      this.activePlayback =
        result.binding && result.playback_session_id
          ? {
              playback_session_id: result.playback_session_id,
              binding_version_id: result.binding.version_id,
              binding: result.binding,
              progress_mode: result.progress_mode,
              continuity_position_ms: result.continuity_position_ms
            }
          : null
      return result
    },

    async startMatch(config) {
      if (finalizeMatchPromise) await finalizeMatchPromise
      const competitionStore = useCompetitionStore()
      const groupName = config.groupName
      const contestantName = config.contestantName
      try {
        this.referees = {}
        config.referees.forEach((referee) => {
          this.referees[referee.index] = {
            name: referee.name || `Referee ${referee.index}`,
            mode: referee.mode,
            total: 0,
            plus: 0,
            minus: 0,
            penalty: 0,
            status: {
              pri: 'connecting',
              sec: referee.mode === 'DUAL' ? 'connecting' : 'n/a'
            }
          }
        })
        if (!window.ftEngine?.match) throw new Error('LOCAL_MATCH_UNAVAILABLE')
        const result = await window.ftEngine.match.start({
          sourceKey: competitionStore.projectConfig.id,
          stageId: competitionStore.activeStageId,
          groupName,
          contestantName,
          attemptNumber: competitionStore.activeAttemptNumber,
          ...(config.reentry !== undefined ? { reentry: config.reentry } : {}),
          ...(typeof config.saveDeviceBindings === 'boolean'
            ? { saveDeviceBindings: config.saveDeviceBindings }
            : {}),
          referees: config.referees.map((referee) => ({
            index: referee.index,
            name: referee.name || `Referee ${referee.index}`,
            mode: referee.mode,
            primaryDeviceId: referee.primaryDeviceId || null,
            secondaryDeviceId: referee.mode === 'DUAL' ? referee.secondaryDeviceId || null : null
          }))
        })
        this.currentContext = { groupName, contestantName }
        this.matchStatus = result.status
        this.matchActive = result.status.state === 'active'
      } catch (error) {
        console.error('Setup failed:', error)
        if (this.matchStatus.state !== 'active')
          await this.stopMatch('pause', { keepProgress: true })
        throw error
      }
    },

    async getDeviceBindings() {
      return window.ftEngine.match.getDeviceBindings()
    },

    async reconnectDevice(revision, deviceId) {
      await window.ftEngine.match.reconnectDevice({ revision, deviceId })
    },

    async updateDeviceBindings(revision, bindings) {
      const group = useCompetitionStore().activeGroups.find(
        ({ name }) => name === this.currentContext.groupName
      )
      const saved = await window.ftEngine.match.updateDeviceBindings({
        revision,
        referees: bindings.map((binding) => ({ ...binding }))
      })
      const referees = saved.referees.map((referee) => ({
        ...referee,
        primaryDeviceId: referee.primaryDeviceId || '',
        secondaryDeviceId: referee.secondaryDeviceId || ''
      }))
      const assigned = referees.some((r) => r.primaryDeviceId || r.secondaryDeviceId)
      if (group) {
        group.referees = referees
        group.refereeBindingsCleared = !assigned
      }
      if (assigned) this.competitionProgress.refereeDefaults = referees
      return saved
    },

    async advanceGroup(input) {
      this.currentContext = await window.ftEngine.match.advanceGroup(input)
      this.activePlayback = null
    },

    async enterMatch() {
      this.matchStatus = await window.ftEngine.match.enter()
      this.matchActive = this.matchStatus.state === 'active'
    },

    async resetAll(trigger) {
      if (!window.ftEngine?.match) throw new Error('LOCAL_MATCH_UNAVAILABLE')
      await window.ftEngine.match.reset(trigger)
    },

    async stopMatch(action, options) {
      if (finalizeMatchPromise) return finalizeMatchPromise
      const pending = (async () => {
        let completed = false
        try {
          const result = window.ftEngine?.match
            ? await window.ftEngine.match.stop(action)
            : { ok: true, worker: { status: 'skipped' }, sessionFinalized: true }
          completed = result.sessionFinalized !== false
          if (!result.ok) console.warn('Some device owners did not stop cleanly', result)
          return result
        } catch (error) {
          console.error(`Could not ${action} match:`, error)
          return {
            ok: false,
            worker: { status: 'error', error: 'MATCH_STOP_FAILED' },
            error: String(error?.message || error),
            sessionFinalized: false
          }
        } finally {
          if (completed) {
            this.matchActive = false
            if (!window.ftEngine?.match) this.matchStatus = initialMatchStatus()
            this.clearLocalState(options)
          }
        }
      })().finally(() => {
        if (finalizeMatchPromise === pending) finalizeMatchPromise = null
      })
      finalizeMatchPromise = pending
      return pending
    },

    async connectMatchEvents() {
      if (matchListenersConnected || !window.ftEngine?.match) return
      removeMatchRefereeListener = window.ftEngine.match.onRefereeUpdated((update) => {
        this.updateScore(update)
      })
      removeMatchContextListener = window.ftEngine.match.onContextUpdated((context) => {
        this.currentContext = context
      })
      removeMatchStatusListener = window.ftEngine.match.onStatusUpdated((status) => {
        this.matchStatus = status
        this.matchActive = status.state === 'starting' || status.state === 'active'
      })
      matchListenersConnected = true
      this.matchStatus = await window.ftEngine.match.getStatus()
      this.matchActive = ['starting', 'active'].includes(this.matchStatus.state)
    },

    disconnectMatchEvents() {
      removeMatchRefereeListener()
      removeMatchContextListener()
      removeMatchStatusListener()
      removeMatchRefereeListener = () => {}
      removeMatchContextListener = () => {}
      removeMatchStatusListener = () => {}
      matchListenersConnected = false
    },

    async parseMediaUrl(url) {
      if (!window.ftEngine?.media) throw new Error('LOCAL_MEDIA_UNAVAILABLE')
      return window.ftEngine.media.parseUrl(url)
    },

    async getMediaBinding(groupName, contestantName) {
      if (!window.ftEngine?.media) throw new Error('LOCAL_MEDIA_UNAVAILABLE')
      return window.ftEngine.media.getBinding(groupName, contestantName)
    },

    async saveMediaBinding(groupName, contestantName, url) {
      if (!window.ftEngine?.media) throw new Error('LOCAL_MEDIA_UNAVAILABLE')
      const binding = await window.ftEngine.media.replaceBinding(groupName, contestantName, url)
      const competitionStore = useCompetitionStore()
      if (!competitionStore.projectConfig.media) competitionStore.projectConfig.media = {}
      if (!competitionStore.projectConfig.media[groupName]) {
        competitionStore.projectConfig.media[groupName] = {}
      }
      competitionStore.projectConfig.media[groupName][contestantName] = binding
      return binding
    },

    async removeMediaBinding(groupName, contestantName) {
      if (!window.ftEngine?.media) throw new Error('LOCAL_MEDIA_UNAVAILABLE')
      await window.ftEngine.media.removeBinding(groupName, contestantName)
      const competitionStore = useCompetitionStore()
      delete competitionStore.projectConfig.media?.[groupName]?.[contestantName]
      if (
        this.currentContext.groupName === groupName &&
        this.currentContext.contestantName === contestantName
      ) {
        this.activePlayback = null
      }
    },

    async beginMediaPlayback(binding) {
      if (!window.ftEngine?.match) throw new Error('LOCAL_MATCH_UNAVAILABLE')
      const playback = await window.ftEngine.match.beginPlayback(binding.version_id)
      this.activePlayback = {
        ...playback,
        progress_mode: 'reset',
        continuity_position_ms: null
      }
      return this.activePlayback
    },

    async syncMediaPlayback(playback) {
      try {
        if (!window.ftEngine?.match) throw new Error('LOCAL_MATCH_UNAVAILABLE')
        return await window.ftEngine.match.syncPlayback(playback)
      } catch (error) {
        console.debug('Playback sync failed', error)
        return null
      }
    },

    async reportMediaPlayerError(error) {
      const playback = this.activePlayback
      if (!playback || !window.ftEngine?.match) return null
      try {
        return await window.ftEngine.match.reportMediaError({
          playback_session_id: playback.playback_session_id,
          binding_version_id: playback.binding_version_id,
          code: String(error?.code || 'MEDIA_PLAYER_UNAVAILABLE')
        })
      } catch (reportError) {
        console.debug('Playback error report was rejected', reportError)
        return null
      }
    },

    async fetchProgress() {
      const competition = useCompetitionStore()
      const sourceKey = competition.projectConfig.id
      if (!window.ftEngine?.match || !sourceKey) throw new Error('LOCAL_MATCH_UNAVAILABLE')
      const progress = await window.ftEngine.match.getProgress(sourceKey)
      if (competition.projectConfig.id === sourceKey) this.competitionProgress = progress
      return progress
    }
  }
})
