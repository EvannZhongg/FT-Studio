import {
  applyDeviceCounterEvent,
  calculateScore,
  createRefereeScoringState,
  resetRefereeScoringState,
  ScoringDomainError,
  type CounterTotals,
  type DeviceCounterEvent,
  type RefereeMode,
  type RefereeScore,
  type RefereeScoringState
} from '../domain/scoring.mts'
import type {
  MatchScoreEventWrite,
  MatchScoreEventWriteResult
} from '../persistence/local-database.mts'
import { counterIdentity, counterTransport } from '../../shared/counter-identity.mts'
import type { AttemptExit, AttemptReentry } from '../../shared/contracts/stage.mts'
import type { CompetitionRefereeConfig } from '../../shared/contracts/competition.mts'
import type {
  DeviceReconnectInput,
  LiveDeviceBindings,
  MatchAdvanceGroupInput,
  MatchRefereeBinding,
  MatchResetTrigger,
  MatchStartInput
} from '../../shared/ipc-contract'
import type {
  ContextTransitionInput,
  ContextTransitionResult,
  MediaBinding,
  ParsedMediaUrl
} from '../../shared/media/media-contract.mts'
import {
  MatchDeviceSession,
  type MatchDeviceConnection,
  type MatchDeviceConnectionRequest
} from './match-device-session.mts'
import { MatchMediaSession } from './media-session.mts'
import { MatchSessionError } from './match-session-error.mts'
import {
  MatchSessionNotifier,
  type MatchRefereeUpdate,
  type MatchSessionState,
  type MatchStatusUpdate
} from './match-session-notifier.mts'

export { MatchSessionError } from './match-session-error.mts'
export type {
  MatchRefereeUpdate,
  MatchSessionState,
  MatchStatusUpdate
} from './match-session-notifier.mts'

interface RefereeRuntime {
  index: number
  name: string
  mode: RefereeMode
  scoring: RefereeScoringState
  baseline: RefereeScore
  status: { pri: string; sec: string }
}

interface CounterReading {
  totals: CounterTotals
  deviceTimestampMs?: number
  continuity: 'tracking' | 'interrupted' | 'needs-baseline'
}

const ZERO_COUNTERS: Readonly<CounterTotals> = { totalPlus: 0, totalMinus: 0 }
type ResetReason = 'enter_match' | 'switch_contestant' | 'advance_group' | 'manual_reset'
type RetryReason = 'manual_retry' | 'worker_restart'

type SavedScore = RefereeScore & { index: number; savedAt: string }

interface MatchSessionDependencies {
  requestWorker: (
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number
  ) => Promise<unknown>
  persistEvent: (input: MatchScoreEventWrite) => MatchScoreEventWriteResult
  saveBindings?: (context: MatchPersistenceContext, referees: CompetitionRefereeConfig[]) => void
  activateContext?: (
    context: MatchPersistenceContext,
    occurredAt: string,
    referees: CompetitionRefereeConfig[],
    saveDeviceBindings: boolean,
    reentry?: AttemptReentry
  ) => SavedScore[]
  transitionContext?: (
    current: MatchPersistenceContext,
    next: MatchPersistenceContext,
    disposition: Exclude<AttemptExit, 'invalidate'>,
    occurredAt: string,
    nextReferees?: CompetitionRefereeConfig[],
    reentry?: AttemptReentry
  ) => SavedScore[]
  finishContext?: (
    context: MatchPersistenceContext,
    disposition: AttemptExit,
    occurredAt: string
  ) => void
  resetScores?: (context: MatchPersistenceContext, occurredAt: string) => SavedScore[]
  validateContext?: (
    sourceKey: string,
    stageId: string,
    groupName: string,
    contestantName: string,
    attemptNumber: number,
    refereeIndexes: number[]
  ) => boolean
  emitRefereeUpdate: (update: MatchRefereeUpdate) => void
  emitContextUpdate?: (context: { groupName: string; contestantName: string }) => void
  emitStatusUpdate?: (status: MatchStatusUpdate) => void
  replaceMediaBinding?: (
    sourceKey: string,
    stageId: string,
    groupName: string,
    contestantName: string,
    binding: ParsedMediaUrl
  ) => MediaBinding | null
  getMediaBinding?: (
    sourceKey: string,
    stageId: string,
    groupName: string,
    contestantName: string
  ) => MediaBinding | null
  removeMediaBinding?: (
    sourceKey: string,
    stageId: string,
    groupName: string,
    contestantName: string
  ) => boolean
  onError?: (code: string, error?: unknown) => void
  logDiagnostic?: (
    level: 'info' | 'warn' | 'error',
    event: string,
    details: Record<string, unknown>
  ) => void
  now?: () => Date
  monotonicNow?: () => number
}

interface MatchPersistenceContext {
  sourceKey: string
  stageId: string
  groupName: string
  contestantName: string
  attemptNumber: number
}

export class MatchSessionService {
  private readonly dependencies: MatchSessionDependencies
  private readonly deviceSession: MatchDeviceSession
  private readonly mediaSession: MatchMediaSession
  private readonly notifier: MatchSessionNotifier
  private readonly referees = new Map<number, RefereeRuntime>()
  private state: MatchSessionState = 'idle'
  private persistence: MatchStatusUpdate['persistence'] = 'idle'
  private worker: MatchStatusUpdate['worker'] = 'idle'
  private media: MatchStatusUpdate['media'] = 'not_ready'
  private errorCode: string | null = null
  private lastSavedAt: string | null = null
  private sourceKey = ''
  private stageId = ''
  private groupName = ''
  private contestantName = ''
  private attemptNumber = 1
  private operationVersion = 0
  private resetSequence = 0
  private controlOperationPending = false
  private preparedMatch: MatchStartInput | null = null
  private startOperationPending = false
  private readonly deviceStatusRevision = new Map<string, number>()
  private readonly counterReadings = new Map<string, CounterReading>()
  private bindingsRevision = 0
  private deviceOperationPending = false

  constructor(dependencies: MatchSessionDependencies) {
    this.dependencies = dependencies
    this.deviceSession = new MatchDeviceSession({ requestWorker: dependencies.requestWorker })
    this.mediaSession = new MatchMediaSession({
      replaceMediaBinding: dependencies.replaceMediaBinding,
      getMediaBinding: dependencies.getMediaBinding,
      removeMediaBinding: dependencies.removeMediaBinding,
      monotonicNow: dependencies.monotonicNow
    })
    this.notifier = new MatchSessionNotifier({
      emitRefereeUpdate: dependencies.emitRefereeUpdate,
      emitContextUpdate: dependencies.emitContextUpdate,
      emitStatusUpdate: dependencies.emitStatusUpdate,
      onError: dependencies.onError
    })
  }

  getLiveContext() {
    return this.state === 'active' ? this.currentContext() : null
  }

  getLiveSnapshot() {
    const context = this.getLiveContext()
    if (!context) return null
    return {
      context,
      referees: Array.from(this.referees.values(), (runtime) => this.refereeUpdate(runtime))
    }
  }

  getStatus(): MatchStatusUpdate {
    return {
      state: this.state,
      persistence: this.persistence,
      worker: this.worker,
      media: this.media,
      errorCode: this.errorCode,
      lastSavedAt: this.lastSavedAt
    }
  }

  async start(
    input: MatchStartInput
  ): Promise<{ connections: unknown[]; status: MatchStatusUpdate }> {
    const normalized = validateStartInput(input)
    if (
      this.startOperationPending ||
      this.state === 'starting' ||
      this.state === 'active' ||
      this.state === 'stopping'
    ) {
      throw new MatchSessionError('MATCH_STATE_CONFLICT', `Cannot start while ${this.state}`)
    }
    if (
      this.dependencies.validateContext &&
      !this.dependencies.validateContext(
        normalized.sourceKey,
        normalized.stageId,
        normalized.groupName,
        normalized.contestantName,
        normalized.attemptNumber,
        []
      )
    ) {
      throw new MatchSessionError('MATCH_CONTEXT_INVALID', 'Match context is not configured')
    }

    const operationVersion = ++this.operationVersion
    this.startOperationPending = true
    this.state = 'starting'
    this.persistence = 'idle'
    this.worker = 'reconnecting'
    this.media = 'not_ready'
    this.mediaSession.reset()
    this.errorCode = null
    this.lastSavedAt = null
    this.preparedMatch = null
    this.publishStatus()

    try {
      await this.deviceSession.disconnectBeforeStart()
      this.assertCurrentOperation(operationVersion)
      this.configure(normalized)

      const requests = this.deviceSession.configure(normalized.referees)
      this.log('match.connecting', {
        connections: requests.map(({ connectionId, deviceId }) => ({
          connectionId,
          transport: counterTransport(deviceId)
        }))
      })
      const result = requests.length ? await this.connectConfigured(requests) : { connections: [] }
      this.assertCurrentOperation(operationVersion)
      this.preparedMatch = normalized
      this.updateWorkerStatusFromConnections()
      return { ...result, status: this.getStatus() }
    } catch (error) {
      if (operationVersion !== this.operationVersion) {
        await this.deviceSession.disconnectAfterCancelledStart()
        throw new MatchSessionError('MATCH_START_CANCELLED', 'Match start was cancelled')
      }
      this.state = 'failed'
      this.worker = 'error'
      this.errorCode = stableErrorCode(error, 'MATCH_START_FAILED')
      this.log('match.start_failed', { code: this.errorCode }, 'error')
      this.publishStatus()
      await this.deviceSession.disconnectAfterCancelledStart()
      throw error
    } finally {
      this.startOperationPending = false
    }
  }

  async enter(): Promise<MatchStatusUpdate> {
    if (this.state !== 'starting' || !this.preparedMatch) {
      throw new MatchSessionError('MATCH_STATE_CONFLICT', 'Device preparation is incomplete')
    }
    this.assertControlAvailable()
    const operationVersion = this.operationVersion
    const saveDeviceBindings = this.preparedMatch.saveDeviceBindings !== false
    const referees = this.preparedMatch.referees.map(toRefereeConfig)
    this.controlOperationPending = true
    try {
      const context = this.currentContext()
      await this.resetDeviceCounters('enter_match')
      this.assertCurrentOperation(operationVersion)
      const scores =
        this.dependencies.activateContext?.(
          context,
          this.now().toISOString(),
          referees,
          saveDeviceBindings,
          this.preparedMatch.reentry
        ) ?? []
      this.preparedMatch = null
      this.state = 'active'
      this.restoreContext(scores)
      this.log('match.entered', { restoredReferees: scores.length })
      this.publishStatus()
      return this.getStatus()
    } finally {
      this.controlOperationPending = false
    }
  }

  canRetryDevices(): boolean {
    return this.state === 'active' || (this.state === 'starting' && this.preparedMatch !== null)
  }

  beginStopping(): boolean {
    if (this.state === 'idle' || this.state === 'completed') return false
    if (this.state === 'stopping') return true
    this.operationVersion += 1
    this.state = 'stopping'
    this.publishStatus()
    return true
  }

  completeStop(ok: boolean): void {
    if (this.state !== 'stopping') return
    this.deviceSession.clear()
    this.deviceStatusRevision.clear()
    this.counterReadings.clear()
    this.deviceOperationPending = false
    this.referees.clear()
    this.mediaSession.reset()
    this.controlOperationPending = false
    this.preparedMatch = null
    this.worker = 'idle'
    this.media = 'not_ready'
    if (ok) {
      this.state = 'completed'
      this.persistence = 'idle'
      this.errorCode = null
    } else {
      this.state = 'failed'
      this.errorCode = 'MATCH_STOP_FAILED'
    }
    this.log('match.stopped', { ok }, ok ? 'info' : 'warn')
    this.publishStatus()
  }

  markWorkerUnavailable(): void {
    if (this.state !== 'starting' && this.state !== 'active') return
    this.worker = 'error'
    this.errorCode = 'MATCH_WORKER_UNAVAILABLE'
    this.deviceSession.invalidateStagedConnections()
    this.log('worker.unavailable', {}, 'warn')
    for (const { connectionId } of this.deviceSession.connectionRequests()) {
      this.recordDeviceStatus(connectionId, 'error', 'worker_unavailable')
    }
    this.publishStatus()
  }

  getDeviceBindings(): LiveDeviceBindings {
    this.requireActive()
    return {
      revision: this.bindingsRevision,
      referees: Array.from(this.referees.values(), ({ index, mode, name }) => ({
        index,
        mode,
        name,
        primaryDeviceId: this.deviceSession.deviceId(index, 'primary'),
        secondaryDeviceId: this.deviceSession.deviceId(index, 'secondary')
      }))
    }
  }

  private assertBindingsCurrent(revision: number): void {
    this.requireActive()
    this.assertControlAvailable()
    if (revision !== this.bindingsRevision)
      throw new MatchSessionError('MATCH_BINDINGS_STALE', 'MATCH_BINDINGS_STALE')
  }

  async updateDeviceBindings(input: LiveDeviceBindings): Promise<LiveDeviceBindings> {
    this.assertBindingsCurrent(input?.revision)
    const context = this.currentContext()
    const { referees } = validateStartInput({ ...context, referees: input.referees })
    if (
      referees.length !== this.referees.size ||
      referees.some((binding, i) => {
        const runtime = this.referees.get(binding.index)
        return (
          !runtime ||
          runtime.name !== binding.name ||
          runtime.mode !== binding.mode ||
          input.referees[i].primaryDeviceId === undefined ||
          input.referees[i].secondaryDeviceId === undefined ||
          (binding.mode === 'SINGLE' && input.referees[i].secondaryDeviceId)
        )
      })
    )
      throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Cannot change the referee layout')
    if (referees.every((binding) => this.deviceSession.matchesBinding(binding)))
      return this.getDeviceBindings()

    const version = this.operationVersion
    this.deviceOperationPending = true
    try {
      await this.deviceSession.replaceBindings(
        referees,
        (next) => {
          this.assertCurrentOperation(version)
          this.commitLiveBindings(referees, next)
        },
        (id, error) =>
          this.log(
            'device.disconnect_failed',
            {
              connectionId: id,
              code: stableErrorCode(error, 'MATCH_DEVICE_DISCONNECT_FAILED')
            },
            'warn'
          )
      )
      this.assertCurrentOperation(version)
      for (const runtime of this.referees.values()) this.emitReferee(runtime)
      this.updateWorkerStatusFromConnections()
      this.log('device.bindings_changed', { connections: this.deviceSession.connectionRequests() })
      return this.getDeviceBindings()
    } finally {
      if (version === this.operationVersion) this.deviceOperationPending = false
    }
  }

  private commitLiveBindings(
    referees: MatchRefereeBinding[],
    next: ReadonlyMap<string, MatchDeviceConnection>
  ): void {
    if (!this.dependencies.saveBindings)
      throw new MatchSessionError('MATCH_BINDINGS_SAVE_FAILED', 'MATCH_BINDINGS_SAVE_FAILED')
    const statuses = new Map<string, string>()
    for (const [id, target] of next) {
      const previous = this.deviceSession.connectionFor(id)
      const status = this.deviceStatus(id) ?? 'connected'
      if (
        previous &&
        (previous.refereeIndex !== target.refereeIndex || previous.role !== target.role) &&
        status !== 'connected'
      ) {
        throw new MatchSessionError(
          'MATCH_DEVICE_CONNECTION_FAILED',
          'MATCH_DEVICE_CONNECTION_FAILED'
        )
      }
      statuses.set(id, status)
    }
    try {
      this.dependencies.saveBindings(this.currentContext(), referees.map(toRefereeConfig))
    } catch (error) {
      this.log(
        'device.bindings_save_failed',
        { code: stableErrorCode(error, 'MATCH_BINDINGS_SAVE_FAILED') },
        'error'
      )
      throw new MatchSessionError('MATCH_BINDINGS_SAVE_FAILED', 'MATCH_BINDINGS_SAVE_FAILED')
    }
    const retiredReadings = new Map<string, CounterReading>()
    // Close the old slot's contribution at the instant of handoff. Keep physical
    // readings for counters moving between slots, so only subsequent deltas count.
    for (const { connectionId: id } of this.deviceSession.connectionRequests()) {
      const old = this.deviceSession.connectionFor(id)!
      const target = next.get(id)
      if (old.refereeIndex !== target?.refereeIndex || old.role !== target?.role)
        this.rebaseCounter(id, false)
      if (!target) {
        const reading = this.counterReadings.get(id)
        if (reading) retiredReadings.set(counterIdentity(old.deviceId), reading)
        this.counterReadings.delete(id)
        this.deviceStatusRevision.delete(id)
      }
    }
    for (const runtime of this.referees.values()) runtime.status = { pri: 'n/a', sec: 'n/a' }
    for (const [id, target] of next) {
      // Changing transport on one physical counter must not replay its totals.
      const reading = retiredReadings.get(counterIdentity(target.deviceId))
      if (reading) this.counterReadings.set(id, reading)
      const runtime = this.referees.get(target.refereeIndex)!
      runtime.status[target.role === 'primary' ? 'pri' : 'sec'] = statuses.get(id)!
    }
    this.bindingsRevision++
  }

  async reconnectDevice(input: DeviceReconnectInput): Promise<void> {
    this.assertBindingsCurrent(input?.revision)
    const request = this.deviceSession
      .connectionRequests()
      .find(({ deviceId }) => deviceId === input.deviceId)
    if (!request) throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Unknown device')
    await this.reconnectWorker('manual_retry', request.connectionId)
    if (this.deviceStatus(request.connectionId) !== 'connected')
      throw new MatchSessionError(
        'MATCH_DEVICE_CONNECTION_FAILED',
        'MATCH_DEVICE_CONNECTION_FAILED'
      )
  }

  async reconnectWorker(
    reason: RetryReason = 'manual_retry',
    forceId?: string
  ): Promise<{ connections: unknown[] }> {
    if (!this.canRetryDevices()) return { connections: [] }
    this.assertControlAvailable()
    const operationVersion = this.operationVersion
    const requests = this.deviceSession.connectionRequests().filter(({ connectionId }) => {
      if (forceId) return connectionId === forceId
      const status = this.deviceStatus(connectionId)
      return status === 'error' || status === 'disconnected'
    })
    if (!requests.length) return { connections: [] }
    this.log('device.retry_started', {
      reason,
      connections: requests.map(({ connectionId }) => connectionId)
    })
    this.deviceOperationPending = true
    for (const { connectionId } of requests) {
      this.recordDeviceStatus(connectionId, 'connecting', reason)
    }
    this.updateWorkerStatusFromConnections()

    try {
      if (forceId) {
        await this.deviceSession.disconnect(forceId)
        this.assertCurrentOperation(operationVersion)
        this.recordDeviceStatus(forceId, 'connecting', reason)
      }
      const result = await this.connectConfigured(requests, true)
      this.log('device.retry_finished', {
        reason,
        connections: requests.map(({ connectionId }) => ({
          connectionId,
          status: this.deviceStatus(connectionId)
        }))
      })
      return result
    } catch (error) {
      if (operationVersion === this.operationVersion && this.canRetryDevices()) {
        for (const { connectionId } of requests) {
          if (this.deviceStatus(connectionId) === 'connecting')
            this.recordDeviceStatus(connectionId, 'error', reason)
        }
        this.log(
          'device.retry_failed',
          { reason, code: stableErrorCode(error, 'MATCH_WORKER_RECONNECT_FAILED') },
          'warn'
        )
        this.reportError('MATCH_WORKER_RECONNECT_FAILED', error)
      }
      throw error
    } finally {
      if (operationVersion === this.operationVersion) {
        this.deviceOperationPending = false
        this.updateWorkerStatusFromConnections()
      }
    }
  }

  async transitionContext(input: ContextTransitionInput): Promise<ContextTransitionResult> {
    const { group_name: groupName, contestant_name: contestantName } = input
    validateContext(groupName, contestantName)
    validateReentry(input.reentry)
    if (
      (input.progress_mode !== 'continue' && input.progress_mode !== 'reset') ||
      !['pause', 'complete', 'skip'].includes(input.disposition) ||
      (input.binding_version_id !== null && !boundedString(input.binding_version_id, 256)) ||
      (input.expected_media_key !== null && !boundedString(input.expected_media_key, 1024))
    ) {
      throw new MatchSessionError('MATCH_CONTEXT_INVALID', 'Media transition input is invalid')
    }
    this.requireActive()
    if (groupName !== this.groupName || contestantName === this.contestantName) {
      throw new MatchSessionError(
        'MATCH_CONTEXT_INVALID',
        'Select another contestant in the current group'
      )
    }
    if (
      this.dependencies.validateContext &&
      !this.dependencies.validateContext(
        this.sourceKey,
        this.stageId,
        groupName,
        contestantName,
        this.attemptNumber,
        [...this.referees.keys()]
      )
    ) {
      throw new MatchSessionError('MATCH_CONTEXT_INVALID', 'Match context is not configured')
    }
    this.assertControlAvailable()

    const operationVersion = this.operationVersion
    this.controlOperationPending = true
    let targetMedia: ReturnType<MatchMediaSession['prepareTransition']> | null = null
    let contextTransitioned = false
    try {
      const current = this.currentContext()
      const next = { ...current, groupName, contestantName }
      targetMedia = this.mediaSession.prepareTransition(
        current,
        next,
        input.binding_version_id,
        input.progress_mode,
        input.expected_media_key
      )
      this.media = 'not_ready'
      this.publishStatus()
      await this.resetDeviceCounters('switch_contestant', { target: next })
      this.assertCurrentOperation(operationVersion)
      this.rebaseReferees()
      const scores =
        this.dependencies.transitionContext?.(
          current,
          next,
          input.disposition,
          this.now().toISOString(),
          undefined,
          input.reentry
        ) ?? []
      contextTransitioned = true
      this.groupName = groupName
      this.contestantName = contestantName
      this.restoreContext(scores)
      const playback = targetMedia.binding
        ? this.mediaSession.beginPlayback(next, targetMedia.binding.version_id)
        : null
      this.media = this.mediaSession.capture(next).status
      this.mediaSession.commitTransition()
      this.log('match.context_changed', {
        reason: 'switch_contestant',
        previous: current,
        disposition: input.disposition
      })
      this.publishStatus()
      return {
        group_name: groupName,
        contestant_name: contestantName,
        binding: targetMedia.binding,
        playback_session_id: playback?.playback_session_id ?? null,
        progress_mode: input.progress_mode,
        continuity_position_ms: targetMedia.continuityPositionMs
      }
    } catch (error) {
      if (!contextTransitioned && targetMedia) {
        this.mediaSession.rollbackTransition()
        this.media = this.mediaSession.capture(this.currentContext()).status
        this.publishStatus()
      }
      throw error
    } finally {
      this.controlOperationPending = false
    }
  }

  async advanceGroup(
    input: MatchAdvanceGroupInput
  ): Promise<{ groupName: string; contestantName: string }> {
    this.requireActive()
    this.assertControlAvailable()
    const current = this.currentContext()
    const { groupName, contestantName, referees } = validateStartInput({
      ...current,
      groupName: input?.groupName,
      contestantName: input?.contestantName,
      referees: input?.referees,
      reentry: input?.reentry
    })
    if (groupName === current.groupName) {
      throw new MatchSessionError('MATCH_CONTEXT_INVALID', 'Select another group')
    }
    const sameDevices =
      referees.length === this.referees.size &&
      referees.every(
        (referee) =>
          this.referees.get(referee.index)?.mode === referee.mode &&
          this.deviceSession.matchesBinding(referee)
      )
    if (!sameDevices) {
      throw new MatchSessionError(
        'MATCH_NEXT_GROUP_DEVICE_LAYOUT',
        'MATCH_NEXT_GROUP_DEVICE_LAYOUT: Next group requires different device bindings'
      )
    }

    const next = { ...current, groupName, contestantName }
    const operationVersion = this.operationVersion
    this.controlOperationPending = true
    try {
      await this.resetDeviceCounters('advance_group', { target: next })
      this.assertCurrentOperation(operationVersion)
      this.rebaseReferees()
      const scores =
        this.dependencies.transitionContext?.(
          current,
          next,
          'complete',
          this.now().toISOString(),
          referees.map(toRefereeConfig),
          input.reentry
        ) ?? []
      this.groupName = groupName
      this.contestantName = contestantName
      for (const referee of referees) this.referees.get(referee.index)!.name = referee.name
      this.mediaSession.reset()
      this.media = 'not_ready'
      this.restoreContext(scores)
      this.log('match.context_changed', {
        reason: 'advance_group',
        previous: current,
        disposition: 'complete'
      })
      this.publishStatus()
      return { groupName, contestantName }
    } finally {
      this.controlOperationPending = false
    }
  }

  async reset(trigger?: MatchResetTrigger): Promise<unknown> {
    this.requireActive()
    this.assertControlAvailable()
    const operationVersion = this.operationVersion
    this.controlOperationPending = true
    try {
      const result = await this.resetDeviceCounters('manual_reset', { trigger })
      this.assertCurrentOperation(operationVersion)
      this.rebaseReferees()
      const scores = this.dependencies.resetScores?.(
        this.currentContext(),
        this.now().toISOString()
      )
      this.restoreScores(scores ?? [])
      this.log('match.scores_reset', { trigger })
      this.publishStatus()
      return result
    } finally {
      this.controlOperationPending = false
    }
  }

  finishCurrent(disposition: AttemptExit): void {
    this.assertControlAvailable()
    if (this.state === 'active') {
      this.dependencies.finishContext?.(
        this.currentContext(),
        disposition,
        this.now().toISOString()
      )
      this.log('match.exited', { disposition })
    } else if (disposition !== 'pause') {
      throw new MatchSessionError('MATCH_STATE_CONFLICT', 'There is no active attempt')
    }
    this.beginStopping()
  }

  beginPlayback(bindingVersionId: string): ReturnType<MatchMediaSession['beginPlayback']> {
    this.requireActive()
    if (!boundedString(bindingVersionId, 256)) {
      throw new MatchSessionError('MEDIA_BINDING_VERSION_CONFLICT', 'Binding version is invalid')
    }
    const playback = this.mediaSession.beginPlayback(this.currentContext(), bindingVersionId)
    this.media = this.mediaSession.capture(this.currentContext()).status
    this.publishStatus()
    return playback
  }

  updatePlayback(value: Record<string, unknown>): MatchStatusUpdate['media'] {
    this.requireActive()
    this.media = this.mediaSession.updatePlayback(value, this.currentContext())
    this.publishStatus()
    return this.media
  }

  reportMediaError(value: Record<string, unknown>): MatchStatusUpdate['media'] {
    this.requireActive()
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new MatchSessionError('MEDIA_PLAYBACK_INVALID', 'Playback error is invalid')
    }
    this.media = this.mediaSession.reportPlaybackError(value, this.currentContext())
    this.publishStatus()
    return this.media
  }

  getMediaBinding(groupName: string, contestantName: string): MediaBinding | null {
    this.requireActive()
    return this.mediaSession.getBinding(this.currentContext(), groupName, contestantName)
  }

  replaceMediaBinding(
    groupName: string,
    contestantName: string,
    parsed: ParsedMediaUrl
  ): MediaBinding {
    this.requireActive()
    return this.mediaSession.replaceBinding(
      this.currentContext(),
      groupName,
      contestantName,
      parsed
    )
  }

  removeMediaBinding(groupName: string, contestantName: string): void {
    this.requireActive()
    this.mediaSession.removeBinding(this.currentContext(), groupName, contestantName)
    if (groupName === this.groupName && contestantName === this.contestantName) {
      this.media = 'not_ready'
      this.publishStatus()
    }
  }

  handleWorkerEvent(message: unknown): void {
    if (this.state !== 'starting' && this.state !== 'active') return
    try {
      this.handleWorkerEventUnsafe(message)
    } catch (error) {
      this.reportError(stableErrorCode(error, 'MATCH_EVENT_INVALID'), error)
    }
  }

  private handleWorkerEventUnsafe(message: unknown): void {
    if (!isRecord(message)) return
    if (message.event !== 'device.status' && message.event !== 'device.counter') return
    if (!isRecord(message.payload)) {
      throw new MatchSessionError('MATCH_EVENT_INVALID', 'Worker event payload is invalid')
    }
    const payload = message.payload
    const connectionId = stringValue(payload.connectionId)
    if (message.event === 'device.status') {
      this.deviceSession.observeStagedStatus(connectionId, stringValue(payload.status))
    }
    const connection = this.deviceSession.connectionFor(connectionId)
    if (
      !connection ||
      (typeof payload.deviceId === 'string' && payload.deviceId !== connection.deviceId)
    )
      return
    const runtime = this.referees.get(connection.refereeIndex)
    if (!runtime) return

    if (message.event === 'device.status') {
      const status = stringValue(payload.status)
      if (!status || status.length > 64) {
        throw new MatchSessionError('MATCH_EVENT_INVALID', 'Device status is invalid')
      }
      this.recordDeviceStatus(
        connectionId,
        status,
        'worker_notification',
        diagnosticCode(payload.error)
      )
      this.updateWorkerStatusFromConnections()
      return
    }
    const eventType = integerValue(payload.eventType)
    const totals = {
      totalPlus: integerValue(payload.totalPlus),
      totalMinus: integerValue(payload.totalMinus)
    }
    const deviceTimestampMs = integerValue(payload.deviceTimestampMs)
    const zeroReported = eventType === 0 && totals.totalPlus === 0 && totals.totalMinus === 0
    if (
      this.state !== 'active' ||
      this.controlOperationPending ||
      this.deviceStatus(connectionId) !== 'connected'
    ) {
      if (zeroReported)
        this.log('counter.zero_observed', {
          connectionId,
          deviceTimestampMs,
          handling: 'ignored',
          controlOperation: this.controlOperationPending
        })
      return
    }
    if (typeof message.eventId !== 'string') {
      throw new MatchSessionError('MATCH_EVENT_INVALID', 'Counter event id is invalid')
    }
    if (!(totals.totalPlus >= 0 && totals.totalMinus >= 0 && deviceTimestampMs >= 0)) {
      throw new ScoringDomainError('Counter totals are invalid')
    }
    const reading = this.counterReadings.get(connectionId)
    // Firmware uptime wraps at 32 bits. A reconnect can start a new clock.
    if (
      reading?.continuity === 'tracking' &&
      reading.deviceTimestampMs !== undefined &&
      (deviceTimestampMs - reading.deviceTimestampMs) >>> 0 > 0x7fffffff
    )
      return
    const current = runtime.scoring[connection.role]
    const previous = reading?.totals ?? ZERO_COUNTERS
    // A reset echo advances the device clock without scoring a blank attempt.
    if (zeroReported && !previous.totalPlus && !previous.totalMinus) {
      this.counterReadings.set(connectionId, { totals, deviceTimestampMs, continuity: 'tracking' })
      return
    }
    const restarted =
      totals.totalPlus < previous.totalPlus || totals.totalMinus < previous.totalMinus
    const previousTotals = restarted ? ZERO_COUNTERS : previous
    // A counter that restarted while offline begins a new hardware count within the same score.
    const accumulated = restarted && reading?.continuity !== 'interrupted' ? ZERO_COUNTERS : current
    const needsBaseline = reading?.continuity === 'needs-baseline'
    const counted = needsBaseline
      ? current
      : {
          totalPlus: accumulated.totalPlus + (totals.totalPlus - previousTotals.totalPlus),
          totalMinus: accumulated.totalMinus + (totals.totalMinus - previousTotals.totalMinus)
        }
    const event: DeviceCounterEvent = {
      eventId: message.eventId,
      role: connection.role,
      eventType,
      ...counted,
      deviceTimestampMs
    }
    const next = applyDeviceCounterEvent(runtime.scoring, event)
    if (next === runtime.scoring) return
    const previousScore = zeroReported ? this.effectiveScore(runtime).total : undefined
    if (needsBaseline) {
      // The counter missed the contestant change or explicit reset. Exclude its previous totals.
      runtime.scoring = next
    } else if (!this.persistCounterEvent(runtime, next, connectionId, connection, event)) {
      return
    }
    this.counterReadings.set(connectionId, { totals, deviceTimestampMs, continuity: 'tracking' })
    if (needsBaseline || reading?.continuity === 'interrupted') {
      this.log('counter.resumed', {
        connectionId,
        deviceTimestampMs,
        totals,
        handling: needsBaseline
          ? 'baseline_only'
          : restarted
            ? 'restart_preserved_score'
            : 'continued'
      })
    }
    if (zeroReported)
      this.log('counter.zero_observed', {
        connectionId,
        deviceTimestampMs,
        handling: needsBaseline ? 'baseline_only' : 'accepted',
        previousScore,
        score: this.effectiveScore(runtime).total
      })
  }

  private persistCounterEvent(
    runtime: RefereeRuntime,
    next: RefereeScoringState,
    connectionId: string,
    connection: MatchDeviceConnection,
    event: DeviceCounterEvent
  ): boolean {
    const timestamp = this.now().toISOString()
    const score = this.effectiveScore(runtime, next)
    const context = this.currentContext()
    const media = this.mediaSession.capture(context)
    this.persistence = 'saving'
    this.media = media.status
    this.errorCode = null
    this.publishStatus()

    let result: MatchScoreEventWriteResult
    try {
      result = this.dependencies.persistEvent({
        ...context,
        refereeIndex: runtime.index,
        event: {
          eventId: event.eventId,
          connectionId,
          deviceId: connection.deviceId,
          role: connection.role,
          eventType: event.eventType,
          deviceTimestampMs: event.deviceTimestampMs,
          receivedAt: timestamp,
          systemTime: timestamp,
          totalPlus: score.plus,
          totalMinus: score.minus,
          currentTotal: score.total,
          majorPenalty: score.penalty,
          mediaBindingVersionId: media.bindingVersionId,
          mediaProvider: media.provider,
          mediaId: media.mediaId,
          mediaSegment: media.segment,
          mediaTimeMs: media.mediaTimeMs,
          mediaSyncStatus: media.status
        }
      })
    } catch (error) {
      this.persistence = 'error'
      this.reportError('MATCH_EVENT_PERSIST_FAILED', error)
      return false
    }

    if (result.status === 'context_missing') {
      this.persistence = 'error'
      this.reportError('MATCH_EVENT_CONTEXT_NOT_FOUND')
      return false
    }

    this.persistence = 'saved'
    if (result.status === 'inserted') {
      runtime.scoring = next
      this.lastSavedAt = timestamp
      this.emitReferee(runtime)
    }
    this.publishStatus()
    return result.status === 'inserted'
  }

  private configure(input: MatchStartInput): void {
    this.referees.clear()
    this.deviceStatusRevision.clear()
    this.counterReadings.clear()
    this.sourceKey = input.sourceKey
    this.stageId = input.stageId
    this.groupName = input.groupName
    this.contestantName = input.contestantName
    this.attemptNumber = input.attemptNumber
    for (const binding of input.referees) {
      const runtime: RefereeRuntime = {
        index: binding.index,
        name: binding.name,
        mode: binding.mode,
        scoring: createRefereeScoringState(binding.mode),
        baseline: { total: 0, plus: 0, minus: 0, penalty: 0 },
        status: {
          pri: binding.primaryDeviceId ? 'connecting' : 'n/a',
          sec: binding.mode === 'DUAL' && binding.secondaryDeviceId ? 'connecting' : 'n/a'
        }
      }
      this.referees.set(binding.index, runtime)
      this.emitReferee(runtime)
    }
  }

  private restoreContext(scores: SavedScore[]): void {
    this.bindingsRevision++
    // Invalidate the previous leaderboard before any new contestant totals are sent.
    this.notifier.context({ groupName: this.groupName, contestantName: this.contestantName })
    this.restoreScores(scores)
  }

  private restoreScores(scores: SavedScore[]): void {
    const byReferee = new Map(scores.map((score) => [score.index, score]))
    this.lastSavedAt = scores.reduce<string | null>(
      (latest, score) => (!latest || score.savedAt > latest ? score.savedAt : latest),
      null
    )
    this.persistence = scores.length ? 'saved' : 'idle'
    for (const runtime of this.referees.values()) {
      runtime.baseline = byReferee.get(runtime.index) ?? { total: 0, plus: 0, minus: 0, penalty: 0 }
      runtime.scoring = resetRefereeScoringState(runtime.scoring)
      this.emitReferee(runtime)
    }
  }

  private rebaseReferees(): void {
    for (const runtime of this.referees.values()) {
      runtime.baseline = this.effectiveScore(runtime)
      runtime.scoring = resetRefereeScoringState(runtime.scoring)
    }
  }

  private effectiveScore(runtime: RefereeRuntime, scoring = runtime.scoring): RefereeScore {
    return {
      total: runtime.baseline.total + scoring.score.total,
      plus: runtime.baseline.plus + scoring.score.plus,
      minus: runtime.baseline.minus + scoring.score.minus,
      penalty: runtime.baseline.penalty + scoring.score.penalty
    }
  }

  private assertControlAvailable(): void {
    if (this.controlOperationPending || this.deviceOperationPending) {
      throw new MatchSessionError('MATCH_OPERATION_IN_PROGRESS', 'A match control is in progress')
    }
  }

  private async resetDeviceCounters(
    reason: ResetReason,
    details: { target?: MatchPersistenceContext; trigger?: MatchResetTrigger } = {}
  ): Promise<unknown> {
    const requests = this.deviceSession.connectionRequests()
    if (!requests.length) return null
    const resetId = ++this.resetSequence
    const operationVersion = this.operationVersion
    const connectedAtReset = new Map(
      requests
        .filter(({ connectionId }) => this.deviceStatus(connectionId) === 'connected')
        .map(({ connectionId }) => [connectionId, this.deviceStatusRevision.get(connectionId)])
    )
    this.log('counter.reset_requested', {
      resetId,
      reason,
      ...details,
      connections: requests.map(({ connectionId }) => connectionId)
    })
    let result: unknown
    try {
      result = await this.deviceSession.resetAll()
    } catch (error) {
      this.log(
        'counter.reset_failed',
        {
          resetId,
          reason,
          code: stableErrorCode(error, 'MATCH_DEVICE_RESET_FAILED')
        },
        'error'
      )
      this.assertCurrentOperation(operationVersion)
      this.worker = 'error'
      for (const { connectionId } of requests) {
        this.counterReadings.set(connectionId, {
          totals: ZERO_COUNTERS,
          continuity: 'needs-baseline'
        })
        if (this.deviceStatus(connectionId) === 'connected')
          this.recordDeviceStatus(connectionId, 'error', 'reset_failed')
      }
      this.reportError('MATCH_DEVICE_RESET_FAILED', error)
      throw error
    }
    this.assertCurrentOperation(operationVersion)
    const failures = new Set<string>()
    const deviceResults: Array<{ connectionId: string; status: 'ok' | 'error'; code?: string }> = []
    if (isRecord(result) && Array.isArray(result.connections)) {
      for (const value of result.connections) {
        if (!isRecord(value) || (value.status !== 'ok' && value.status !== 'error')) continue
        const connectionId = stringValue(value.connectionId)
        if (!this.deviceSession.connectionFor(connectionId)) continue
        deviceResults.push({
          connectionId,
          status: value.status,
          code: diagnosticCode(value.error)
        })
        if (value.status === 'error' && this.deviceStatus(connectionId) === 'connected')
          failures.add(connectionId)
      }
    }
    const baselineOnReturn: string[] = []
    for (const { connectionId } of requests) {
      if (failures.has(connectionId)) this.recordDeviceStatus(connectionId, 'error', 'reset_failed')
      const resetOnSameConnection =
        this.deviceStatus(connectionId) === 'connected' &&
        connectedAtReset.has(connectionId) &&
        connectedAtReset.get(connectionId) === this.deviceStatusRevision.get(connectionId)
      if (resetOnSameConnection) {
        // A reset clears counts, not firmware uptime. Keep the cutoff for delayed packets.
        const reading = this.counterReadings.get(connectionId)
        if (reading?.continuity === 'tracking') reading.totals = ZERO_COUNTERS
        else this.counterReadings.delete(connectionId)
        if (failures.size) this.rebaseCounter(connectionId)
      } else {
        this.counterReadings.set(connectionId, {
          totals: ZERO_COUNTERS,
          continuity: 'needs-baseline'
        })
        baselineOnReturn.push(connectionId)
      }
    }
    this.log(
      'counter.reset_finished',
      {
        resetId,
        reason,
        ok: failures.size === 0,
        deviceResults,
        baselineOnReturn
      },
      failures.size || baselineOnReturn.length ? 'warn' : 'info'
    )
    if (failures.size) {
      const error = new MatchSessionError(
        'MATCH_DEVICE_RESET_FAILED',
        'A connected counter could not reset'
      )
      this.updateWorkerStatusFromConnections()
      this.reportError(error.code, error)
      throw error
    }
    if (this.errorCode === 'MATCH_DEVICE_RESET_FAILED') this.errorCode = null
    return result
  }

  private currentContext(): MatchPersistenceContext {
    return {
      sourceKey: this.sourceKey,
      stageId: this.stageId,
      groupName: this.groupName,
      contestantName: this.contestantName,
      attemptNumber: this.attemptNumber
    }
  }

  private async connectConfigured(
    requests: MatchDeviceConnectionRequest[],
    retry = false
  ): Promise<{ connections: unknown[] }> {
    const operationVersion = this.operationVersion
    const revisions = new Map(
      requests.map(({ connectionId }) => [
        connectionId,
        this.deviceStatusRevision.get(connectionId)
      ])
    )
    const result = await this.deviceSession.connectConfigured(requests, retry)
    this.assertCurrentOperation(operationVersion)
    for (const value of result.connections) {
      if (!isRecord(value)) continue
      const connectionId = stringValue(value.connectionId)
      if (!revisions.has(connectionId)) continue
      const status = this.deviceStatus(connectionId)
      const freshStatus =
        revisions.get(connectionId) !== this.deviceStatusRevision.get(connectionId)
      if (!freshStatus || status === 'connecting') {
        this.recordDeviceStatus(
          connectionId,
          value.status === 'connected' ? 'connected' : 'error',
          'connect_result',
          diagnosticCode(value.error)
        )
      }
    }
    return result
  }

  private updateWorkerStatusFromConnections(): void {
    const previousWorker = this.worker
    const previousError = this.errorCode
    const statuses = this.deviceSession
      .connectionRequests()
      .map(({ connectionId }) => this.deviceStatus(connectionId))
    const hasError = statuses.some((status) => status === 'error' || status === 'disconnected')
    this.worker = hasError ? 'error' : statuses.includes('connecting') ? 'reconnecting' : 'ready'
    const connectionErrors = [
      'MATCH_DEVICE_CONNECTION_FAILED',
      'MATCH_WORKER_UNAVAILABLE',
      'MATCH_WORKER_RECONNECT_FAILED',
      'MATCH_DEVICE_RESET_FAILED'
    ]
    if (hasError && !this.errorCode) this.errorCode = 'MATCH_DEVICE_CONNECTION_FAILED'
    if (this.worker === 'ready' && this.errorCode && connectionErrors.includes(this.errorCode))
      this.errorCode = null
    if (previousWorker !== this.worker || previousError !== this.errorCode) this.publishStatus()
  }

  private deviceStatus(connectionId: string): string | undefined {
    const device = this.deviceSession.connectionFor(connectionId)
    if (!device) return undefined
    return this.referees.get(device.refereeIndex)?.status[device.role === 'primary' ? 'pri' : 'sec']
  }

  private recordDeviceStatus(
    connectionId: string,
    status: string,
    origin: string,
    code?: string
  ): void {
    const connection = this.deviceSession.connectionFor(connectionId)
    if (!connection) return
    const runtime = this.referees.get(connection.refereeIndex)
    if (!runtime) return
    this.deviceStatusRevision.set(
      connectionId,
      (this.deviceStatusRevision.get(connectionId) ?? 0) + 1
    )
    const reading = this.counterReadings.get(connectionId)
    if (status !== 'connected' && reading?.continuity === 'tracking') {
      reading.continuity = 'interrupted'
    }
    const role = connection.role === 'primary' ? 'pri' : 'sec'
    const previousStatus = runtime.status[role]
    runtime.status[role] = status
    if (status !== previousStatus)
      this.log(
        'device.status_changed',
        {
          connectionId,
          previousStatus,
          status,
          origin,
          code
        },
        status === 'error' || status === 'disconnected' ? 'warn' : 'info'
      )
    this.emitReferee(runtime)
  }

  private rebaseCounter(connectionId: string, publish = true): void {
    const device = this.deviceSession.connectionFor(connectionId)
    const runtime = device && this.referees.get(device.refereeIndex)
    if (!device || !runtime) return
    const score = this.effectiveScore(runtime)
    const scoring = { ...runtime.scoring, [device.role]: { totalPlus: 0, totalMinus: 0 } }
    scoring.score = calculateScore(scoring.mode, scoring.primary, scoring.secondary)
    runtime.baseline = {
      total: score.total - scoring.score.total,
      plus: score.plus - scoring.score.plus,
      minus: score.minus - scoring.score.minus,
      penalty: score.penalty - scoring.score.penalty
    }
    runtime.scoring = scoring
    if (publish) this.emitReferee(runtime)
  }

  private emitReferee(runtime: RefereeRuntime): void {
    this.notifier.referee(this.refereeUpdate(runtime))
  }

  private refereeUpdate(runtime: RefereeRuntime): MatchRefereeUpdate {
    return {
      index: runtime.index,
      name: runtime.name,
      mode: runtime.mode,
      score: this.effectiveScore(runtime),
      status: { ...runtime.status }
    }
  }

  private publishStatus(): void {
    this.notifier.status(this.getStatus())
  }

  private reportError(code: string, error?: unknown): void {
    this.errorCode = code
    this.log('match.error', { code }, 'error')
    this.notifier.error(code, error)
    this.publishStatus()
  }

  private log(
    event: string,
    details: Record<string, unknown> = {},
    level: 'info' | 'warn' | 'error' = 'info'
  ): void {
    this.dependencies.logDiagnostic?.(level, event, {
      ...this.currentContext(),
      state: this.state,
      ...details
    })
  }

  private requireActive(): void {
    if (this.state !== 'active') {
      throw new MatchSessionError('MATCH_NOT_ACTIVE', 'Match is not active')
    }
  }

  private assertCurrentOperation(operationVersion: number): void {
    if (operationVersion !== this.operationVersion) {
      throw new MatchSessionError('MATCH_OPERATION_CANCELLED', 'Match operation was cancelled')
    }
  }

  private now(): Date {
    return (this.dependencies.now ?? (() => new Date()))()
  }
}

function toRefereeConfig(binding: MatchRefereeBinding): CompetitionRefereeConfig {
  return {
    index: binding.index,
    name: binding.name,
    mode: binding.mode,
    primaryDeviceId: binding.primaryDeviceId ?? '',
    secondaryDeviceId: binding.secondaryDeviceId ?? ''
  }
}

function validateReentry(value: unknown): void {
  if (value !== undefined && value !== 'resume' && value !== 'restart') {
    throw new MatchSessionError('MATCH_CONTEXT_INVALID', 'Invalid scoring reentry choice')
  }
}

function validateStartInput(input: MatchStartInput): MatchStartInput {
  if (!input || typeof input !== 'object') {
    throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Match config is required')
  }
  for (const value of [input.sourceKey, input.stageId, input.groupName, input.contestantName]) {
    if (typeof value !== 'string' || !value || value.length > 256) {
      throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Match context is invalid')
    }
  }
  validateReentry(input.reentry)
  if (!Array.isArray(input.referees) || input.referees.length > 32) {
    throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Referees must be a bounded list')
  }
  if (input.saveDeviceBindings !== undefined && typeof input.saveDeviceBindings !== 'boolean') {
    throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Device binding preference is invalid')
  }
  if (
    !Number.isSafeInteger(input.attemptNumber) ||
    input.attemptNumber < 1 ||
    input.attemptNumber > 20
  ) {
    throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Attempt number is invalid')
  }
  const indexes = new Set<number>()
  const deviceIds = new Set<string>()
  const referees = input.referees.map((value) => {
    if (
      !value ||
      !Number.isSafeInteger(value.index) ||
      value.index < 1 ||
      value.index > 1000 ||
      typeof value.name !== 'string' ||
      value.name.length > 128 ||
      (value.mode !== 'SINGLE' && value.mode !== 'DUAL')
    ) {
      throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Referee config is invalid')
    }
    if (indexes.has(value.index)) {
      throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Referee indexes must be unique')
    }
    indexes.add(value.index)
    const primaryDeviceId = optionalId(value.primaryDeviceId)
    const secondaryDeviceId = value.mode === 'DUAL' ? optionalId(value.secondaryDeviceId) : null
    for (const deviceId of [primaryDeviceId, secondaryDeviceId]) {
      if (!deviceId) continue
      const identity = counterIdentity(deviceId)
      if (deviceIds.has(identity)) {
        throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Device bindings must be unique')
      }
      deviceIds.add(identity)
    }
    return {
      ...value,
      name: value.name || `Referee ${value.index}`,
      primaryDeviceId,
      secondaryDeviceId
    }
  })
  return { ...input, referees }
}

function validateContext(groupName: string, contestantName: string): void {
  if (typeof groupName !== 'string' || !groupName || groupName.length > 256) {
    throw new MatchSessionError('MATCH_CONTEXT_INVALID', 'groupName is required')
  }
  if (typeof contestantName !== 'string' || !contestantName || contestantName.length > 256) {
    throw new MatchSessionError('MATCH_CONTEXT_INVALID', 'contestantName is required')
  }
}

function optionalId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || value.length > 128) {
    throw new MatchSessionError('MATCH_CONFIG_INVALID', 'Device id is invalid')
  }
  return value
}

function stableErrorCode(error: unknown, fallback: string): string {
  return isRecord(error) && typeof error.code === 'string' && error.code ? error.code : fallback
}

function diagnosticCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value) ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function integerValue(value: unknown): number {
  return Number.isSafeInteger(value) ? Number(value) : Number.NaN
}

function boundedString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}
