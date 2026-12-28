import assert from 'node:assert/strict'
import test from 'node:test'

import { MatchSessionService } from '../src/main/match/match-session.mts'
import { mediaKey } from '../src/shared/media/media-contract.mts'
import { normalizeMediaUrl } from '../src/shared/media/normalize-media-url.mts'

function defaultWorkerResult(method, params) {
  if (method === 'device.connectMany') {
    return {
      connections: params.connections.map((value) => ({ ...value, status: 'connected' }))
    }
  }
  return { connections: [] }
}

function createFixture() {
  const workerCalls = []
  const updates = []
  const statuses = []
  const contexts = []
  const events = []
  const errors = []
  const diagnostics = []
  const mediaBindings = []
  const bindings = new Map()
  const progress = []
  let monotonicMs = 1000
  let workerImplementation = async (method, params) => defaultWorkerResult(method, params)
  let persistenceImplementation = (input) => {
    events.push(input)
    return { status: 'inserted' }
  }
  let contextImplementation = () => true
  let transitionImplementation = (current, next, disposition, occurredAt) =>
    progress.push({ type: 'transition', current, next, disposition, occurredAt })
  const service = new MatchSessionService({
    requestWorker: async (method, params = {}) => {
      workerCalls.push({ method, params })
      return workerImplementation(method, params)
    },
    persistEvent: (input) => persistenceImplementation(input),
    saveBindings: (context, referees) => progress.push({ type: 'bindings', context, referees }),
    activateContext: (context, occurredAt) => {
      progress.push({ type: 'activate', context, occurredAt })
      return []
    },
    transitionContext: (current, next, disposition, occurredAt) => {
      transitionImplementation(current, next, disposition, occurredAt)
      return []
    },
    finishContext: (context, type, occurredAt) => progress.push({ type, context, occurredAt }),
    validateContext: (...args) => contextImplementation(...args),
    replaceMediaBinding: (...args) => {
      mediaBindings.push(args)
      const [sourceKey, , groupName, contestantName, parsed] = args
      const key = `${groupName}:${contestantName}`
      const current = bindings.get(key)
      if (
        current &&
        current.provider === parsed.provider &&
        current.media_id === parsed.media_id &&
        current.segment === parsed.segment &&
        current.canonical_url === parsed.canonical_url
      ) {
        return current
      }
      const revision = (current?.revision || 0) + 1
      const binding = {
        id: `${sourceKey}-${groupName}-${contestantName}`,
        contestant_id: `${groupName}-${contestantName}`,
        version_id: `${groupName}-${contestantName}-v${revision}`,
        revision,
        provider: parsed.provider,
        media_id: parsed.media_id,
        segment: parsed.segment,
        canonical_url: parsed.canonical_url,
        updated_at: '2026-07-18T12:00:00.000Z'
      }
      bindings.set(key, binding)
      return binding
    },
    getMediaBinding: (_sourceKey, _stageId, groupName, contestantName) =>
      bindings.get(`${groupName}:${contestantName}`) || null,
    removeMediaBinding: (_sourceKey, _stageId, groupName, contestantName) =>
      bindings.delete(`${groupName}:${contestantName}`),
    emitRefereeUpdate: (update) => updates.push(update),
    emitContextUpdate: (context) => contexts.push(context),
    emitStatusUpdate: (status) => statuses.push(status),
    onError: (code, error) => errors.push({ code, error }),
    logDiagnostic: (level, event, details) => diagnostics.push({ level, event, details }),
    now: () => new Date('2026-07-18T12:00:00.000Z'),
    monotonicNow: () => monotonicMs
  })
  return {
    service,
    workerCalls,
    updates,
    statuses,
    contexts,
    events,
    errors,
    diagnostics,
    mediaBindings,
    progress,
    advance: (milliseconds) => {
      monotonicMs += milliseconds
    },
    setWorkerImplementation: (implementation) => {
      workerImplementation = implementation
    },
    setPersistenceImplementation: (implementation) => {
      persistenceImplementation = implementation
    },
    setContextImplementation: (implementation) => {
      contextImplementation = implementation
    },
    setTransitionImplementation: (implementation) => {
      transitionImplementation = implementation
    }
  }
}

const startInput = {
  sourceKey: '20260718_120000_Demo',
  stageId: 'stage-main',
  groupName: 'Final',
  contestantName: 'Alice',
  attemptNumber: 1,
  referees: [
    {
      index: 1,
      name: 'Judge A',
      mode: 'DUAL',
      primaryDeviceId: 'device-primary',
      secondaryDeviceId: 'device-secondary'
    }
  ]
}

function counterEvent(overrides = {}) {
  const { payload = {}, ...message } = overrides
  return {
    event: 'device.counter',
    eventId: 'event-primary',
    payload: {
      connectionId: 'match-ref-1-primary',
      totalPlus: 5,
      totalMinus: 2,
      eventType: 1,
      deviceTimestampMs: 100,
      ...payload
    },
    ...message
  }
}

test('connects bindings and publishes explicit session state', async () => {
  const fixture = createFixture()
  fixture.setWorkerImplementation((method, params) => {
    const result = defaultWorkerResult(method, params)
    for (const payload of result.connections) {
      fixture.service.handleWorkerEvent({ event: 'device.status', payload })
    }
    return result
  })
  const result = await fixture.service.start(startInput)
  assert.equal(result.status.state, 'starting')
  assert.deepEqual(fixture.progress, [])
  const active = await fixture.service.enter()

  assert.deepEqual(
    fixture.workerCalls.map((value) => value.method),
    ['device.disconnectAll', 'device.connectMany', 'device.resetAll']
  )
  assert.equal(fixture.workerCalls[1].params.connections.length, 2)
  assert.equal(active.state, 'active')
  assert.equal(result.status.worker, 'ready')
  assert.equal(
    fixture.statuses.filter(({ state, worker }) => state === 'starting' && worker === 'ready')
      .length,
    1
  )
  assert.equal(fixture.statuses[0].state, 'starting')
  assert.equal(fixture.statuses.at(-1).state, 'active')
  assert.deepEqual(fixture.progress[0], {
    type: 'activate',
    context: {
      sourceKey: startInput.sourceKey,
      stageId: startInput.stageId,
      groupName: 'Final',
      contestantName: 'Alice',
      attemptNumber: 1
    },
    occurredAt: '2026-07-18T12:00:00.000Z'
  })
})

test('rejects unconfigured contexts before controlling devices', async () => {
  const fixture = createFixture()
  fixture.setContextImplementation(() => false)
  await assert.rejects(fixture.service.start(startInput), { code: 'MATCH_CONTEXT_INVALID' })
  assert.deepEqual(fixture.workerCalls, [])

  fixture.setContextImplementation(() => true)
  await fixture.service.start(startInput)
  await fixture.service.enter()
  fixture.setContextImplementation(() => false)
  await assert.rejects(
    fixture.service.transitionContext({
      group_name: 'Final',
      contestant_name: 'Bob',
      binding_version_id: null,
      progress_mode: 'reset',
      disposition: 'complete',
      expected_media_key: null
    }),
    {
      code: 'MATCH_CONTEXT_INVALID'
    }
  )
  assert.equal(
    fixture.workerCalls.filter((call) => call.method === 'device.resetAll').length,
    1
  )
})

test('persists an event before publishing its score', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()

  fixture.service.handleWorkerEvent(counterEvent())
  fixture.service.handleWorkerEvent(
    counterEvent({
      eventId: 'event-secondary',
      payload: {
        connectionId: 'match-ref-1-secondary',
        totalPlus: 3,
        totalMinus: 4,
        eventType: -1,
        deviceTimestampMs: 110
      }
    })
  )

  assert.deepEqual(fixture.updates.at(-1).score, {
    total: 2,
    plus: 5,
    minus: 3,
    penalty: 6
  })
  assert.deepEqual(fixture.events.at(-1), {
    sourceKey: startInput.sourceKey,
    stageId: startInput.stageId,
    groupName: 'Final',
    contestantName: 'Alice',
    attemptNumber: 1,
    refereeIndex: 1,
    event: {
      eventId: 'event-secondary',
      connectionId: 'match-ref-1-secondary',
      deviceId: 'device-secondary',
      role: 'secondary',
      eventType: -1,
      deviceTimestampMs: 110,
      receivedAt: '2026-07-18T12:00:00.000Z',
      systemTime: '2026-07-18T12:00:00.000Z',
      totalPlus: 5,
      totalMinus: 3,
      currentTotal: 2,
      majorPenalty: 6,
      mediaBindingVersionId: null,
      mediaProvider: '',
      mediaId: '',
      mediaSegment: '',
      mediaTimeMs: null,
      mediaSyncStatus: 'not_ready'
    }
  })
  assert.equal(fixture.statuses.at(-1).persistence, 'saved')
})

test('does not publish an unpersisted score and contains invalid worker payloads', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const updateCount = fixture.updates.length
  fixture.setPersistenceImplementation(() => {
    throw new Error('disk full')
  })

  assert.doesNotThrow(() => fixture.service.handleWorkerEvent(counterEvent()))
  assert.equal(fixture.updates.length, updateCount)
  assert.equal(fixture.service.getStatus().persistence, 'error')
  assert.equal(fixture.service.getStatus().errorCode, 'MATCH_EVENT_PERSIST_FAILED')

  assert.doesNotThrow(() =>
    fixture.service.handleWorkerEvent(
      counterEvent({
        eventId: 'invalid-event',
        payload: { totalPlus: -1 }
      })
    )
  )
  assert.equal(fixture.service.getStatus().errorCode, 'INVALID_DEVICE_EVENT')
  assert.doesNotThrow(() => fixture.service.handleWorkerEvent({ event: 'device.counter' }))
  assert.equal(fixture.service.getStatus().errorCode, 'MATCH_EVENT_INVALID')
  assert.deepEqual(
    fixture.errors.map((value) => value.code),
    ['MATCH_EVENT_PERSIST_FAILED', 'INVALID_DEVICE_EVENT', 'MATCH_EVENT_INVALID']
  )
})

test('deduplicates device events and resets all active connections', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const event = counterEvent({
    eventId: 'duplicate-event',
    payload: { totalPlus: 1, totalMinus: 0 }
  })
  fixture.service.handleWorkerEvent(event)
  fixture.service.handleWorkerEvent(event)
  assert.equal(fixture.events.length, 1)

  await fixture.service.reset('shortcut')
  assert.equal(fixture.workerCalls.at(-1).method, 'device.resetAll')
  assert.deepEqual(fixture.updates.at(-1).score, { total: 0, plus: 0, minus: 0, penalty: 0 })
  const resetRequests = fixture.diagnostics.filter(
    ({ event }) => event === 'counter.reset_requested'
  )
  assert.deepEqual(
    resetRequests.map(({ details }) => details.reason),
    ['enter_match', 'manual_reset']
  )
  assert.equal(resetRequests[1].details.trigger, 'shortcut')
  assert.equal(resetRequests[1].details.contestantName, 'Alice')
  const resetResults = fixture.diagnostics.filter(({ event }) => event === 'counter.reset_finished')
  assert.equal(resetResults[1].details.resetId, resetRequests[1].details.resetId)
  assert.equal(resetResults[1].details.ok, true)
})

test('a partial hardware reset preserves the score until both counters can reset', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const primary = 'match-ref-1-primary'
  const secondary = 'match-ref-1-secondary'
  const send = (connectionId, totalPlus) =>
    fixture.service.handleWorkerEvent(
      counterEvent({
        eventId: `${connectionId}-${totalPlus}`,
        payload: { connectionId, totalPlus, totalMinus: 0 }
      })
    )
  send(primary, 8)
  send(secondary, 3)
  fixture.setWorkerImplementation(async () => ({
    connections: [
      { connectionId: primary, status: 'ok' },
      { connectionId: secondary, status: 'error', error: 'BLE_UNAVAILABLE' }
    ]
  }))
  await assert.rejects(fixture.service.reset('button'), { code: 'MATCH_DEVICE_RESET_FAILED' })
  assert.equal(fixture.updates.at(-1).score.total, 5)
  send(primary, 1)
  assert.equal(fixture.events.at(-1).event.currentTotal, 6)
  fixture.setWorkerImplementation(defaultWorkerResult)
  await fixture.service.reconnectWorker()
  send(secondary, 4)
  send(secondary, 5)
  assert.equal(fixture.events.at(-1).event.currentTotal, 5)
  await fixture.service.reset('button')
  assert.equal(fixture.updates.at(-1).score.total, 0)
})

test('does not attribute reset traffic to a contestant while switching context', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  let releaseReset
  const resetPending = new Promise((resolve) => {
    releaseReset = resolve
  })
  fixture.setWorkerImplementation(async (method, params) => {
    if (method === 'device.resetAll') {
      await resetPending
      return { connections: [] }
    }
    return defaultWorkerResult(method, params)
  })

  const transition = (contestantName) =>
    fixture.service.transitionContext({
      group_name: 'Final',
      contestant_name: contestantName,
      binding_version_id: null,
      progress_mode: 'reset',
      disposition: 'complete',
      expected_media_key: null
    })
  const switching = transition('Bob')
  await assert.rejects(transition('Charlie'), { code: 'MATCH_OPERATION_IN_PROGRESS' })
  fixture.service.handleWorkerEvent(counterEvent({ eventId: 'alice-final-event' }))
  assert.equal(fixture.events.length, 0)

  releaseReset()
  await switching
  assert.equal(fixture.progress.at(-1).type, 'transition')
  assert.equal(fixture.progress.at(-1).current.contestantName, 'Alice')
  assert.equal(fixture.progress.at(-1).next.contestantName, 'Bob')
  assert.deepEqual(fixture.contexts.at(-1), { groupName: 'Final', contestantName: 'Bob' })
  assert.deepEqual(fixture.updates.at(-1).score, { total: 0, plus: 0, minus: 0, penalty: 0 })
})

test('restores the active playback session when a context transition fails', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const binding = fixture.service.replaceMediaBinding(
    'Final',
    'Alice',
    normalizeMediaUrl('https://youtu.be/dQw4w9WgXcQ')
  )
  const playback = fixture.service.beginPlayback(binding.version_id)
  const snapshot = {
    playback_session_id: playback.playback_session_id,
    binding_version_id: binding.version_id,
    provider: binding.provider,
    media_id: binding.media_id,
    segment: binding.segment,
    position_ms: 4500,
    duration_ms: 10000,
    state: 'paused',
    playback_rate: 1
  }
  fixture.service.updatePlayback({ ...snapshot, sequence: 1 })
  fixture.setTransitionImplementation(() => {
    throw new Error('MATCH_STATE_CONFLICT')
  })

  await assert.rejects(
    fixture.service.transitionContext({
      group_name: 'Final',
      contestant_name: 'Bob',
      binding_version_id: null,
      progress_mode: 'reset',
      disposition: 'complete',
      expected_media_key: null
    }),
    /MATCH_STATE_CONFLICT/
  )

  assert.deepEqual(fixture.contexts, [{ groupName: 'Final', contestantName: 'Alice' }])
  assert.equal(fixture.service.getStatus().media, 'aligned')
  assert.equal(fixture.service.updatePlayback({ ...snapshot, sequence: 2 }), 'aligned')
  fixture.service.handleWorkerEvent(counterEvent({ eventId: 'after-failed-transition' }))
  assert.equal(fixture.events.at(-1).contestantName, 'Alice')
  assert.equal(fixture.events.at(-1).event.mediaBindingVersionId, binding.version_id)
})

test('completes only an active persisted context', async () => {
  const fixture = createFixture()
  assert.throws(() => fixture.service.finishCurrent('complete'), { code: 'MATCH_STATE_CONFLICT' })
  await fixture.service.start(startInput)
  await fixture.service.enter()
  fixture.service.finishCurrent('complete')
  assert.equal(fixture.progress.at(-1).type, 'complete')
  assert.equal(fixture.progress.at(-1).context.contestantName, 'Alice')
})

test('invalidates only an active persisted context', async () => {
  const fixture = createFixture()
  assert.throws(() => fixture.service.finishCurrent('invalidate'), { code: 'MATCH_STATE_CONFLICT' })
  await fixture.service.start(startInput)
  await fixture.service.enter()
  fixture.service.finishCurrent('invalidate')
  assert.equal(fixture.progress.at(-1).type, 'invalidate')
  assert.equal(fixture.progress.at(-1).context.contestantName, 'Alice')
})

test('rejects concurrent starts and cancels a start when stopping wins', async () => {
  const fixture = createFixture()
  let releaseConnect
  const connectPending = new Promise((resolve) => {
    releaseConnect = resolve
  })
  fixture.setWorkerImplementation(async (method, params) => {
    if (method === 'device.connectMany') {
      await connectPending
    }
    return defaultWorkerResult(method, params)
  })

  const starting = fixture.service.start(startInput)
  await new Promise((resolve) => setImmediate(resolve))
  await assert.rejects(fixture.service.start(startInput), { code: 'MATCH_STATE_CONFLICT' })
  assert.equal(fixture.service.beginStopping(), true)
  fixture.service.completeStop(true)
  releaseConnect()
  await assert.rejects(starting, { code: 'MATCH_START_CANCELLED' })
  assert.equal(fixture.service.getStatus().state, 'completed')
})

test('publishes worker reconnect failures without losing the active session', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  fixture.service.markWorkerUnavailable()
  fixture.setWorkerImplementation(async (method, params) => {
    if (method === 'device.connectMany') throw new Error('worker unavailable')
    return defaultWorkerResult(method, params)
  })

  await assert.rejects(fixture.service.reconnectWorker(), /worker unavailable/)
  assert.equal(fixture.service.getStatus().state, 'active')
  assert.equal(fixture.service.getStatus().worker, 'error')
  assert.equal(fixture.service.getStatus().errorCode, 'MATCH_WORKER_RECONNECT_FAILED')
})

test('retries only failed devices and continues counting without sending a reset', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const send = (id, role, totalPlus) =>
    fixture.service.handleWorkerEvent(
      counterEvent({
        eventId: id,
        payload: { connectionId: `match-ref-1-${role}`, totalPlus, totalMinus: 0 }
      })
    )
  const secondaryStatus = (status) =>
    fixture.service.handleWorkerEvent({
      event: 'device.status',
      payload: { connectionId: 'match-ref-1-secondary', status }
    })
  send('primary-before-retry', 'primary', 5)
  send('secondary-before-retry', 'secondary', 3)
  secondaryStatus('disconnected')
  assert.equal(fixture.service.getStatus().worker, 'error')

  let completeConnection
  const pendingConnection = new Promise((resolve) => {
    completeConnection = resolve
  })
  fixture.setWorkerImplementation(async (method, params) => {
    if (method === 'device.connectMany') await pendingConnection
    return defaultWorkerResult(method, params)
  })
  const callsBefore = fixture.workerCalls.length
  const retry = fixture.service.reconnectWorker()
  send('primary-during-retry', 'primary', 7)
  assert.equal(fixture.events.at(-1).event.currentTotal, 4)
  completeConnection()
  await retry
  assert.deepEqual(fixture.workerCalls.slice(callsBefore), [
    {
      method: 'device.connectMany',
      params: {
        retry: true,
        connections: [{ connectionId: 'match-ref-1-secondary', deviceId: 'device-secondary' }]
      }
    }
  ])
  assert.deepEqual(fixture.updates.at(-1).status, { pri: 'connected', sec: 'connected' })
  assert.equal(fixture.service.getStatus().worker, 'ready')
  send('secondary-after-retry', 'secondary', 5)
  assert.equal(fixture.events.at(-1).event.currentTotal, 2)
  assert.equal(
    fixture.diagnostics.filter(({ event }) => event === 'counter.reset_requested').length,
    1
  )
  assert.equal(
    fixture.diagnostics.find(({ event }) => event === 'device.retry_started').details.reason,
    'manual_retry'
  )
  assert.equal(fixture.diagnostics.at(-1).event, 'counter.resumed')
})

test('automatic reconnection keeps saved scores and handles a counter that restarted offline', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const callsBefore = fixture.workerCalls.length
  const connectionId = 'match-ref-1-primary'
  const reportStatus = (status) =>
    fixture.service.handleWorkerEvent({
      event: 'device.status',
      payload: { connectionId, status }
    })
  const send = (eventId, totalPlus, totalMinus, eventType = 1) =>
    fixture.service.handleWorkerEvent(
      counterEvent({
        eventId,
        payload: { connectionId, totalPlus, totalMinus, eventType }
      })
    )
  send('before-interruption', 5, 1)
  reportStatus('disconnected')
  send('while-disconnected', 6, 1)
  assert.equal(fixture.events.length, 1)
  reportStatus('connected')
  send('resumed-count', 7, 2)
  assert.equal(fixture.events.at(-1).event.totalPlus, 7)
  assert.equal(fixture.events.at(-1).event.majorPenalty, 2)

  reportStatus('error')
  reportStatus('connected')
  send('device-zero-after-reconnect', 0, 0, 0)
  const observedZero = fixture.diagnostics.at(-1)
  assert.equal(observedZero.event, 'counter.zero_observed')
  assert.equal(observedZero.details.previousScore, 7)
  assert.equal(observedZero.details.score, 7)
  send('counter-restarted', 1, 0)
  send('counting-after-restart', 2, 1)
  assert.equal(fixture.events.at(-1).event.totalPlus, 9)
  assert.equal(fixture.events.at(-1).event.majorPenalty, 3)
  assert.deepEqual(fixture.workerCalls.slice(callsBefore), [])
})

test('a device that missed the contestant change uses its first packet as a baseline without resetting', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const connectionId = 'match-ref-1-secondary'
  const reportStatus = (status) =>
    fixture.service.handleWorkerEvent({
      event: 'device.status',
      payload: { connectionId, status }
    })
  const send = (eventId, totalPlus) =>
    fixture.service.handleWorkerEvent(
      counterEvent({
        eventId,
        payload: { connectionId, totalPlus, totalMinus: 0 }
      })
    )
  send('alice-subtraction-clicks', 6)
  reportStatus('disconnected')
  await fixture.service.transitionContext({
    group_name: 'Final',
    contestant_name: 'Bob',
    binding_version_id: null,
    progress_mode: 'reset',
    disposition: 'complete',
    expected_media_key: null
  })
  const callsBefore = fixture.workerCalls.length
  reportStatus('connected')
  send('first-packet-with-old-counts', 8)
  assert.equal(fixture.events.length, 1)
  send('bob-subtraction-click', 9)
  assert.equal(fixture.events.at(-1).contestantName, 'Bob')
  assert.equal(fixture.events.at(-1).event.totalMinus, 1)
  assert.deepEqual(fixture.workerCalls.slice(callsBefore), [])
})

test('advances across groups without reconnecting the existing devices', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const callsBefore = fixture.workerCalls.length
  const target = { groupName: 'Second', contestantName: 'Bob', referees: startInput.referees }
  await assert.rejects(
    fixture.service.advanceGroup({
      ...target,
      referees: [{ ...startInput.referees[0], primaryDeviceId: 'another-device' }]
    }),
    { code: 'MATCH_NEXT_GROUP_DEVICE_LAYOUT', message: /MATCH_NEXT_GROUP_DEVICE_LAYOUT/ }
  )
  assert.deepEqual(await fixture.service.advanceGroup(target), {
    groupName: 'Second',
    contestantName: 'Bob'
  })
  assert.deepEqual(
    fixture.workerCalls.slice(callsBefore).map(({ method }) => method),
    ['device.resetAll']
  )
  assert.equal(fixture.progress.at(-1).disposition, 'complete')
  assert.equal(fixture.progress.at(-1).next.groupName, 'Second')
  fixture.service.handleWorkerEvent(counterEvent({ eventId: 'new-group-event' }))
  assert.equal(fixture.events.at(-1).groupName, 'Second')
  assert.equal(fixture.events.at(-1).contestantName, 'Bob')
  assert.deepEqual(fixture.updates.at(-1).status, { pri: 'connected', sec: 'connected' })
})

test('keeps a recovered device green when the retry returns an older failure', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const connectionId = 'match-ref-1-secondary'
  const emitStatus = (status) =>
    fixture.service.handleWorkerEvent({
      event: 'device.status',
      payload: { connectionId, deviceId: 'device-secondary', status }
    })
  emitStatus('disconnected')
  fixture.setWorkerImplementation(async (method) => {
    if (method !== 'device.connectMany') return { connectionId }
    emitStatus('connected')
    return { connections: [{ connectionId, status: 'error' }] }
  })
  await fixture.service.reconnectWorker()
  assert.equal(fixture.service.getStatus().worker, 'ready')
  assert.equal(fixture.updates.at(-1).status.sec, 'connected')
})

test('live replacement preserves both counters, counts during setup and retires the old route', async () => {
  const fixture = createFixture()
  const { service, workerCalls, events } = fixture
  await service.start(startInput)
  await service.enter()
  const send = (connectionId, totalPlus, totalMinus, eventId) =>
    service.handleWorkerEvent(
      counterEvent({ eventId, payload: { connectionId, totalPlus, totalMinus } })
    )
  const primary = 'match-ref-1-primary'
  const secondary = 'match-ref-1-secondary'
  send(primary, 10, 1, 'a')
  send(secondary, 3, 1, 'b')
  const input = service.getDeviceBindings()
  input.referees[0].primaryDeviceId = 'replacement'
  const gate = Promise.withResolvers()
  workerCalls.length = 0
  fixture.setWorkerImplementation(async (method, params) => {
    if (method === 'device.connectMany') {
      await gate.promise
      return defaultWorkerResult(method, params)
    }
    return params
  })
  const applying = service.updateDeviceBindings(input)
  const next = workerCalls[0].params.connections[0].connectionId
  assert.notEqual(next, primary)
  assert.equal(workerCalls[0].params.connections.length, 1)
  await assert.rejects(service.reset(), { code: 'MATCH_OPERATION_IN_PROGRESS' })
  await assert.rejects(service.updateDeviceBindings(input), { code: 'MATCH_OPERATION_IN_PROGRESS' })
  send(secondary, 4, 1, 'c')
  send(primary, 12, 1, 'd')
  send(next, 80, 8, 'staged')
  gate.resolve()
  const saved = await applying
  assert.deepEqual(
    workerCalls.map(({ method }) => method),
    ['device.connectMany', 'device.reset', 'device.disconnect']
  )
  assert.equal(workerCalls[1].params.connectionId, next)
  assert.equal(workerCalls[2].params.connectionId, primary)
  assert.equal(saved.referees[0].primaryDeviceId, 'replacement')
  assert.equal(service.getLiveContext().contestantName, 'Alice')
  assert.deepEqual(service.getLiveSnapshot().referees[0].score, {
    plus: 12,
    minus: 4,
    total: 8,
    penalty: 2
  })
  send(primary, 16, 4, 'late')
  service.handleWorkerEvent(
    counterEvent({
      eventId: 'reset-echo',
      payload: { connectionId: next, eventType: 0, totalPlus: 0, totalMinus: 0 }
    })
  )
  assert.equal(events.length, 4)
  send(next, 2, 1, 'new')
  send(secondary, 6, 1, 'continued')
  assert.equal(events[4].event.deviceId, 'replacement')
  assert.deepEqual(service.getLiveSnapshot().referees[0].score, {
    plus: 14,
    minus: 6,
    total: 8,
    penalty: 3
  })
  await assert.rejects(service.updateDeviceBindings(input), { code: 'MATCH_BINDINGS_STALE' })
  assert.equal(fixture.progress.filter((p) => p.type === 'bindings').length, 1)
})

test('reassigns connected devices using only future deltas and reconnects one without resetting', async () => {
  const { service, workerCalls, events } = createFixture()
  await service.start(startInput)
  await service.enter()
  const send = (id, totalPlus) =>
    service.handleWorkerEvent(
      counterEvent({
        eventId: 'sample-' + id,
        payload: { totalPlus, totalMinus: 0 }
      })
    )
  send(1, 7)
  workerCalls.length = 0
  const input = service.getDeviceBindings()
  const judge = input.referees[0]
  judge.secondaryDeviceId = judge.primaryDeviceId
  await assert.rejects(service.updateDeviceBindings(input), { code: 'MATCH_CONFIG_INVALID' })
  judge.primaryDeviceId = 'device-secondary'
  const { revision } = await service.updateDeviceBindings(input)
  assert.deepEqual(workerCalls, [])
  send(2, 9)
  assert.equal(events.at(-1).event.role, 'secondary')
  assert.equal(events.at(-1).event.currentTotal, 5)
  await service.reconnectDevice({ revision, deviceId: 'device-primary' })
  assert.deepEqual(
    workerCalls.map(({ method }) => method),
    ['device.disconnect', 'device.connectMany']
  )
  assert.equal(workerCalls[1].params.connections.length, 1)
  send(3, 10)
  assert.equal(events.at(-1).event.currentTotal, 4)
  const clear = service.getDeviceBindings()
  clear.referees[0].secondaryDeviceId = null
  await service.updateDeviceBindings(clear)
  assert.equal(service.getLiveSnapshot().referees[0].status.sec, 'n/a')
  send(4, 11)
  assert.equal(service.getLiveSnapshot().referees[0].score.total, 4)
})

test('prevents double assignment across BLE and USB and transfers the physical reading', async () => {
  const { service, workerCalls, events } = createFixture()
  const primaryDeviceId = 'AA:BB:CC:DD:EE:FF'
  const usb = 'usb:AABBCCDDEEFF'
  await service.start({ ...startInput, referees: [{ ...startInput.referees[0], primaryDeviceId }] })
  await service.enter()
  service.handleWorkerEvent(counterEvent())
  workerCalls.length = 0
  const duplicate = service.getDeviceBindings()
  duplicate.referees[0].secondaryDeviceId = usb
  await assert.rejects(service.updateDeviceBindings(duplicate), { code: 'MATCH_CONFIG_INVALID' })
  const input = service.getDeviceBindings()
  input.referees[0].primaryDeviceId = usb
  await service.updateDeviceBindings(input)
  assert.deepEqual(
    workerCalls.map(({ method }) => method),
    ['device.connectMany', 'device.disconnect']
  )
  const { connectionId } = workerCalls[0].params.connections[0]
  service.handleWorkerEvent(
    counterEvent({ eventId: 'over-usb', payload: { connectionId, totalPlus: 6 } })
  )
  assert.equal(events.at(-1).event.currentTotal, 6)
  assert.equal(events.at(-1).event.majorPenalty, 2)
})

test('delayed counts and reset echoes do not score a new contestant', async () => {
  const { service, events } = createFixture()
  await service.start(startInput)
  await service.enter()
  service.handleWorkerEvent(counterEvent())
  await service.transitionContext({
    group_name: 'Final',
    contestant_name: 'Bob',
    binding_version_id: null,
    progress_mode: 'reset',
    disposition: 'complete',
    expected_media_key: null
  })
  const send = (deviceTimestampMs, totalPlus, eventType) =>
    service.handleWorkerEvent(
      counterEvent({
        eventId: 'after-switch-' + deviceTimestampMs,
        payload: { deviceTimestampMs, totalPlus, totalMinus: 0, eventType }
      })
    )
  send(90, 3, 1)
  send(110, 0, 0)
  send(105, 6, 1)
  assert.equal(events.length, 1)
  assert.equal(service.getStatus().lastSavedAt, null)
  send(120, 1, 1)
  assert.equal(events.at(-1).contestantName, 'Bob')
  assert.equal(events.at(-1).event.currentTotal, 1)
})

test('the counter clock can wrap around or restart after a disconnection', async () => {
  const { service, events } = createFixture()
  await service.start(startInput)
  await service.enter()
  const send = (deviceTimestampMs, totalPlus) =>
    service.handleWorkerEvent(
      counterEvent({
        eventId: 'clock-' + deviceTimestampMs,
        payload: { deviceTimestampMs, totalPlus, totalMinus: 0 }
      })
    )
  send(0xfffffff0, 3)
  send(40, 4)
  send(0xfffffff8, 3)
  for (const status of ['disconnected', 'connected']) {
    service.handleWorkerEvent({
      event: 'device.status',
      payload: { connectionId: 'match-ref-1-primary', status }
    })
  }
  send(10, 1)
  assert.deepEqual(
    events.map(({ event }) => event.currentTotal),
    [3, 4, 5]
  )
})

test('delayed packets cannot roll back the score after a transport change', async () => {
  const { service, workerCalls, events } = createFixture()
  const primaryDeviceId = 'AA:BB:CC:DD:EE:FF'
  await service.start({ ...startInput, referees: [{ ...startInput.referees[0], primaryDeviceId }] })
  await service.enter()
  service.handleWorkerEvent(counterEvent())
  const input = service.getDeviceBindings()
  input.referees[0].primaryDeviceId = 'usb:AABBCCDDEEFF'
  workerCalls.length = 0
  await service.updateDeviceBindings(input)
  const { connectionId } = workerCalls[0].params.connections[0]
  const send = (deviceTimestampMs, totalPlus, totalMinus, eventType = 1) =>
    service.handleWorkerEvent(
      counterEvent({
        eventId: 'usb-' + deviceTimestampMs,
        payload: { connectionId, deviceTimestampMs, totalPlus, totalMinus, eventType }
      })
    )
  send(90, 3, 1)
  send(85, 0, 0, 0)
  assert.equal(events.length, 1)
  assert.equal(service.getLiveSnapshot().referees[0].score.total, 5)
  send(110, 6, 2)
  assert.equal(events.at(-1).event.currentTotal, 6)
  assert.equal(events.at(-1).event.majorPenalty, 2)
})

test('failed live connection or initialization leaves original devices and scores in use', async () => {
  const fixture = createFixture()
  const { service, workerCalls } = fixture
  await service.start(startInput)
  await service.enter()
  service.handleWorkerEvent(counterEvent())
  const before = service.getLiveSnapshot()
  const original = service.getDeviceBindings()
  for (const failure of ['connect', 'reset', 'disconnect']) {
    const input = service.getDeviceBindings()
    input.referees[0].primaryDeviceId = 'replacement'
    fixture.setWorkerImplementation((method, params) => {
      if (method === 'device.connectMany') {
        if (failure === 'connect') return { connections: [] }
        return defaultWorkerResult(method, params)
      }
      if (method === 'device.reset') {
        if (failure === 'reset') throw new Error('reset failed')
        service.handleWorkerEvent({
          event: 'device.status',
          payload: { ...params, status: 'error' }
        })
      }
      return params
    })
    await assert.rejects(service.updateDeviceBindings(input))
    assert.equal(workerCalls.at(-1).method, 'device.disconnect')
    assert.notEqual(workerCalls.at(-1).params.connectionId, 'match-ref-1-primary')
    assert.deepEqual(service.getDeviceBindings(), original)
    assert.deepEqual(service.getLiveSnapshot(), before)
  }
})

test('rejects duplicate device bindings before connecting', async () => {
  const fixture = createFixture()
  await assert.rejects(
    fixture.service.start({
      ...startInput,
      referees: [
        startInput.referees[0],
        {
          index: 2,
          name: 'Judge B',
          mode: 'SINGLE',
          primaryDeviceId: 'device-primary',
          secondaryDeviceId: null
        }
      ]
    }),
    { code: 'MATCH_CONFIG_INVALID' }
  )
})

test('captures a fresh playback anchor and persists media bindings', async () => {
  const fixture = createFixture()
  await fixture.service.start(startInput)
  await fixture.service.enter()
  const parsed = normalizeMediaUrl('https://youtu.be/dQw4w9WgXcQ?si=demo')
  const binding = fixture.service.replaceMediaBinding('Final', 'Alice', parsed)
  assert.deepEqual(binding, {
    id: `${startInput.sourceKey}-Final-Alice`,
    contestant_id: 'Final-Alice',
    version_id: 'Final-Alice-v1',
    revision: 1,
    provider: 'youtube',
    media_id: 'dQw4w9WgXcQ',
    segment: '',
    canonical_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    updated_at: '2026-07-18T12:00:00.000Z'
  })
  assert.deepEqual(fixture.mediaBindings[0], [
    startInput.sourceKey,
    startInput.stageId,
    'Final',
    'Alice',
    parsed
  ])
  const playback = fixture.service.beginPlayback(binding.version_id)
  fixture.service.updatePlayback({
    playback_session_id: playback.playback_session_id,
    binding_version_id: binding.version_id,
    sequence: 1,
    provider: binding.provider,
    media_id: binding.media_id,
    segment: binding.segment,
    position_ms: 4500,
    duration_ms: 10000,
    state: 'playing',
    playback_rate: 1
  })
  fixture.advance(200)
  fixture.service.handleWorkerEvent(
    counterEvent({
      eventId: 'video-event',
      payload: {
        totalPlus: 1,
        totalMinus: 0,
        deviceTimestampMs: 120
      }
    })
  )

  assert.equal(fixture.mediaBindings.length, 1)
  assert.deepEqual(
    {
      provider: fixture.events[0].event.mediaProvider,
      mediaId: fixture.events[0].event.mediaId,
      bindingVersionId: fixture.events[0].event.mediaBindingVersionId,
      mediaTimeMs: fixture.events[0].event.mediaTimeMs,
      status: fixture.events[0].event.mediaSyncStatus
    },
    {
      provider: 'youtube',
      mediaId: 'dQw4w9WgXcQ',
      bindingVersionId: binding.version_id,
      mediaTimeMs: 4700,
      status: 'aligned'
    }
  )
  assert.equal(mediaKey(binding), 'youtube:dQw4w9WgXcQ:')
  assert.equal(fixture.service.getStatus().media, 'aligned')
})
