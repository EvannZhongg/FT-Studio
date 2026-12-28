import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { LocalDatabase } from '../src/main/persistence/local-database.mts'
import { createLiveRanking } from '../src/renderer/src/features/scoring/liveRanking.mjs'
import { MatchSessionService } from '../src/main/match/match-session.mts'
import {
  canPlay,
  getRunContext,
  needsReentry,
  nextContestant,
  nextGroupOptions
} from '../src/renderer/src/features/competitions/progress.mjs'
import { createFreeModeStageInput } from '../src/renderer/src/features/competitions/stageDrafts.mjs'
import {
  createBindingHistory,
  createRefereeBindings,
  resolveGroupBindings
} from '../src/renderer/src/features/competitions/refereeInheritance.mjs'

const roots = []

test('manual selection can revisit finished attempts without adding them to the queue', () => {
  assert.equal(canPlay(undefined), false)
  const players = ['active', 'completed', 'skipped', 'invalidated', 'pending'].map((status) => ({
    name: status,
    status
  }))
  assert.deepEqual(players.map(canPlay), [true, true, true, false, true])
  assert.deepEqual(players.map(needsReentry), [true, true, false, false, false])
  assert.equal(nextContestant(players, 'active').name, 'pending')
  assert.equal(nextContestant(players.slice(0, 4), 'active'), undefined)
})

test('group advance offers unfinished groups in the current stage and attempt', () => {
  const attempts = [
    {
      stageId: 'final',
      groupName: '2A',
      attemptNumber: 1,
      contestants: [{ name: 'A', status: 'pending' }]
    },
    {
      stageId: 'final',
      groupName: '3A',
      attemptNumber: 1,
      contestants: [{ name: 'B', status: 'active' }]
    },
    {
      stageId: 'final',
      groupName: '4A',
      attemptNumber: 1,
      contestants: [{ name: 'C', status: 'completed' }]
    },
    {
      stageId: 'final',
      groupName: '5A',
      attemptNumber: 1,
      contestants: [
        { name: 'D', status: 'skipped' },
        { name: 'E', status: 'pending' }
      ]
    },
    {
      stageId: 'final',
      groupName: '1A',
      attemptNumber: 1,
      contestants: [{ name: 'F', status: 'pending' }]
    },
    {
      stageId: 'final',
      groupName: '4A',
      attemptNumber: 2,
      contestants: [{ name: 'C', status: 'pending' }]
    },
    {
      stageId: 'prelim',
      groupName: '4A',
      attemptNumber: 1,
      contestants: [{ name: 'G', status: 'pending' }]
    }
  ]
  assert.deepEqual(nextGroupOptions({ attempts }, 'final', '3A', 1), [
    { groupName: '5A', contestantName: 'E' },
    { groupName: '1A', contestantName: 'F' },
    { groupName: '2A', contestantName: 'A' }
  ])
  assert.deepEqual(nextGroupOptions({ attempts }, 'final', '4A', 2), [])
})

const group = {
  name: 'Final',
  refCount: 1,
  players: ['Alice', 'Bob'],
  referees: [
    {
      index: 1,
      name: 'Judge A',
      mode: 'SINGLE',
      primaryDeviceId: 'device-primary',
      secondaryDeviceId: ''
    }
  ]
}

test('setup and group advance inherit counters while respecting names and explicit clears', () => {
  const defaults = group.referees
  const cleared = createRefereeBindings(1, [])
  const local = { ...group, referees: [{ ...cleared[0], name: 'Local judge' }] }
  const inherited = resolveGroupBindings(local, defaults)
  assert.deepEqual(inherited, [{ ...defaults[0], name: 'Local judge' }])
  assert.deepEqual(
    resolveGroupBindings({ ...local, refereeBindingsCleared: true }, defaults),
    local.referees
  )
  assert.deepEqual(
    resolveGroupBindings(group, defaults, { devicesEdited: true, referees: cleared }),
    cleared
  )
  const draft = { devicesEdited: false, referees: [{ ...cleared[0], name: 'Renamed' }] }
  assert.deepEqual(resolveGroupBindings(group, [], draft), [{ ...defaults[0], name: 'Renamed' }])
  const free = createFreeModeStageInput(1, { referees: createRefereeBindings(2, defaults) })
  assert.deepEqual(free.groups[0].referees, defaults)
})

test('device history separates per-group edits, names and explicit clears across stages', () => {
  const history = createBindingHistory()
  const empty = { ...group, referees: [] }
  const initial = history.resolve('one', empty, group.referees, [])
  initial[0].name = 'Local judge'
  history.remember('one', empty.name, initial)
  assert.equal(history.hasDeviceEdits('one', empty.name), false)
  const other = history.resolve('two', empty, group.referees, [])
  assert.equal(other[0].name, 'Judge A')
  other[0].primaryDeviceId = 'other-counter'
  history.remember('two', empty.name, other, true)
  const local = history.resolve('one', empty, group.referees, [])
  assert.equal(local[0].primaryDeviceId, 'other-counter')
  assert.equal(local[0].name, 'Local judge')
  local[0].primaryDeviceId = ''
  history.remember('one', empty.name, local, true)
  assert.equal(history.hasDeviceEdits('one', empty.name), true)
  assert.equal(history.resolve('one', empty, group.referees, [])[0].primaryDeviceId, '')
  assert.equal(
    history.resolve('two', empty, group.referees, [])[0].primaryDeviceId,
    'other-counter'
  )
  assert.equal(group.referees[0].primaryDeviceId, 'device-primary')
})

function createFixture() {
  const root = path.join(tmpdir(), `ft-engine-progress-${randomUUID()}`)
  roots.push(root)
  const database = new LocalDatabase(path.join(root, 'ft-engine.db'), path.join(root, 'backups'))
  database.open()
  const competition = database.createCompetition({ name: 'Progress Event', mode: 'FREE' })
  database.updateCompetition(competition.id, {
    name: 'Progress Event',
    mode: 'FREE',
    groups: [group]
  })
  const stageId = database.listStages(competition.id)[0].id
  const context = (contestantName) => ({
    sourceKey: competition.id,
    stageId,
    groupName: 'Final',
    contestantName,
    attemptNumber: 1
  })
  return { database, competition, stageId, context }
}

function all(database, sql, ...params) {
  const connection = new DatabaseSync(database.databasePath)
  try {
    return connection
      .prepare(sql)
      .all(...params)
      .map((row) => ({ ...row }))
  } finally {
    connection.close()
  }
}

function run(database, sql, ...params) {
  const connection = new DatabaseSync(database.databasePath)
  try {
    return connection.prepare(sql).run(...params)
  } finally {
    connection.close()
  }
}

test.afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function createScoringSession(database, updates, at) {
  return new MatchSessionService({
    requestWorker: async (method, params = {}) => ({
      connectionId: params.connectionId,
      connections:
        method === 'device.connectMany'
          ? params.connections.map((connection) => ({ ...connection, status: 'connected' }))
          : []
    }),
    persistEvent: (event) => database.appendMatchScoreEvent(event),
    saveBindings: (...args) => database.saveLiveBindings(...args),
    activateContext: (...args) => database.activateMatchSession(...args),
    finishContext: (...args) => database.finishMatchSession(...args),
    transitionContext: (...args) => database.transitionMatchSession(...args),
    resetScores: (...args) => database.resetMatchScores(...args),
    emitRefereeUpdate: (update) => updates.push(update),
    now: () => new Date(at)
  })
}

test('two dual judges retain ordinary deductions while disabled major penalties never affect ranks', async () => {
  const { database, context, stageId } = createFixture()
  const updates = []
  const session = createScoringSession(database, updates, '2026-07-19T03:00:00.000Z')
  const referees = [1, 2].map((index) => ({
    index,
    name: 'Judge ' + index,
    mode: 'DUAL',
    primaryDeviceId: 'primary-' + index,
    secondaryDeviceId: 'secondary-' + index
  }))
  const count = (judge, role, totalPlus, totalMinus) =>
    session.handleWorkerEvent({
      event: 'device.counter',
      eventId: randomUUID(),
      payload: {
        connectionId: 'match-ref-' + judge + '-' + role,
        eventType: 1,
        totalPlus,
        totalMinus,
        deviceTimestampMs: 100
      }
    })
  const scores = (update) => {
    const live = Object.fromEntries(
      updates.map(({ index, mode, score }) => [index, { mode, ...score }])
    )
    return update(live).map(({ player, score }) => [player, score])
  }
  try {
    database.updateStage(stageId, {
      name: 'Main',
      attempts: 1,
      groups: [{ ...group, refCount: 2, referees, scaleRatio: 60, penaltyEnabled: false }]
    })
    await session.start({ ...context('Alice'), referees })
    await session.enter()
    const first = createLiveRanking(database.getLiveRanking(context('Alice')))
    count(1, 'primary', 12, 1)
    count(2, 'primary', 24, 2)
    count(1, 'secondary', 2, 3)
    count(2, 'secondary', 4, 4)
    assert.deepEqual(scores(first), [['Alice', 60]])
    await session.transitionContext({
      group_name: group.name,
      contestant_name: 'Bob',
      binding_version_id: null,
      progress_mode: 'reset',
      disposition: 'complete',
      expected_media_key: null
    })
    const snapshot = database.getLiveRanking(context('Bob'))
    const second = createLiveRanking(snapshot)
    assert.deepEqual(snapshot.rows[0].scores, [
      { total: 10, penalty: 4 },
      { total: 20, penalty: 6 }
    ])
    assert.deepEqual(scores(second), [
      ['Alice', 60],
      ['Bob', 0]
    ])
    count(1, 'primary', 22, 0)
    count(1, 'secondary', 2, 0)
    count(2, 'primary', 18, 0)
    count(2, 'secondary', 3, 0)
    assert.deepEqual(scores(second), [
      ['Bob', 52.5],
      ['Alice', 45]
    ])
    count(2, 'primary', 18, 8)
    count(2, 'secondary', 3, 6)
    assert.equal(updates.at(-1).score.penalty, 14)
    assert.deepEqual(scores(second), [
      ['Bob', 52.5],
      ['Alice', 45]
    ])
    count(2, 'primary', 28, 8)
    assert.deepEqual(scores(second), [
      ['Bob', 60],
      ['Alice', 39]
    ])
    count(2, 'secondary', 23, 6)
    assert.deepEqual(scores(second), [
      ['Alice', 45],
      ['Bob', 37.5]
    ])
  } finally {
    database.close()
  }
})

test('live ranking reads only started attempts, including zeroes, in first entry order', () => {
  const { database, context, stageId } = createFixture()
  const at = '2026-07-19T00:00:00.000Z'
  try {
    database.updateStage(stageId, {
      name: 'Main',
      attempts: 2,
      groups: [
        {
          ...group,
          players: ['Alice', 'Bob', 'Skip', 'Invalid', 'Later'],
          scaleRatio: 75,
          penaltyEnabled: false
        },
        { ...group, name: 'Other' }
      ]
    })
    const a = context('Alice')
    const b = context('Bob')
    const skip = context('Skip')
    const invalid = context('Invalid')
    database.activateMatchSession(skip, at)
    database.transitionMatchSession(skip, invalid, 'skip', at)
    database.finishMatchSession(invalid, 'invalidate', at)
    database.activateMatchSession(b, at)
    assert.deepEqual(database.getLiveRanking(b).rows, [{ player: 'Bob', scores: [null] }])
    for (const total of [25, 10]) {
      database.appendMatchScoreEvent({
        ...b,
        refereeIndex: 1,
        event: {
          eventId: randomUUID(),
          connectionId: 'judge',
          deviceId: 'counter',
          role: 'primary',
          eventType: 1,
          deviceTimestampMs: 1,
          receivedAt: at,
          systemTime: at,
          totalPlus: 25,
          totalMinus: 25 - total,
          currentTotal: total,
          majorPenalty: 0
        }
      })
    }
    database.transitionMatchSession(b, a, 'complete', at)
    database.close()
    database.open()
    assert.deepEqual(database.getLiveRanking(a), {
      groupName: 'Final',
      contestantName: 'Alice',
      scaleRatio: 75,
      penaltyEnabled: false,
      refCount: 1,
      rows: [
        { player: 'Bob', scores: [{ total: 10, penalty: 0 }] },
        { player: 'Alice', scores: [null] }
      ]
    })
    for (const next of [
      { ...a, attemptNumber: 2 },
      { ...a, groupName: 'Other' }
    ]) {
      database.activateMatchSession(next, at)
      assert.deepEqual(database.getLiveRanking(next).rows, [{ player: 'Alice', scores: [null] }])
    }
  } finally {
    database.close()
  }
})

test('inherits the latest devices without saving group bindings until they are explicitly edited', () => {
  const { database, competition, stageId, context } = createFixture()
  const at = '2026-07-19T00:00:00.000Z'
  const second = { ...context('Alice'), groupName: 'Second' }
  const third = { ...context('Alice'), groupName: 'Third' }
  try {
    database.updateStage(stageId, {
      name: 'Main',
      attempts: 1,
      groups: [
        group,
        { ...group, name: 'Second', referees: [] },
        { ...group, name: 'Third', referees: [] }
      ]
    })
    run(database, 'DROP TABLE competition_referee_defaults')
    run(database, 'DROP TABLE group_referee_bindings_cleared')
    database.close()
    database.open()

    database.activateMatchSession(second, at, group.referees, false)
    database.finishMatchSession(second, 'pause', at)
    let groups = database.listStages(competition.id)[0].groups
    assert.deepEqual(groups[0].referees, group.referees)
    assert.equal(groups[1].referees[0].primaryDeviceId, '')
    assert.equal(groups[1].refereeBindingsCleared, undefined)
    assert.deepEqual(
      database.getCompetitionProgress(competition.id).refereeDefaults,
      group.referees
    )

    const edited = [{ ...group.referees[0], primaryDeviceId: 'other-device' }]
    database.activateMatchSession(second, at, edited, true)
    database.finishMatchSession(second, 'pause', at)
    database.close()
    database.open()
    const defaults = database.getCompetitionProgress(competition.id).refereeDefaults
    assert.deepEqual(defaults, edited)
    database.activateMatchSession(third, at, createRefereeBindings(1, defaults), false)
    database.finishMatchSession(third, 'pause', at)

    const cleared = createRefereeBindings(1, [])
    database.activateMatchSession(second, at, cleared, true)
    groups = database.listStages(competition.id)[0].groups
    assert.deepEqual(groups[0].referees, group.referees)
    assert.deepEqual(groups[1].referees, cleared)
    assert.equal(groups[1].refereeBindingsCleared, true)
    assert.equal(groups[2].referees[0].primaryDeviceId, '')
    assert.deepEqual(database.getCompetitionProgress(competition.id).refereeDefaults, edited)

    database.finishMatchSession(second, 'pause', at)
    database.activateMatchSession(context('Bob'), at, group.referees, false)
    assert.deepEqual(
      database.getCompetitionProgress(competition.id).refereeDefaults,
      group.referees
    )
    assert.equal(database.listStages(competition.id)[0].groups[1].refereeBindingsCleared, true)
  } finally {
    database.close()
  }
})

test('activates, switches and completes sessions with an immutable audit trail', () => {
  const { database, competition, stageId, context } = createFixture()
  try {
    database.activateMatchSession(context('Alice'), '2026-07-19T01:00:00.000Z')
    database.transitionMatchSession(context('Alice'), context('Bob'), 'complete', '2026-07-19T01:05:00.000Z')
    database.finishMatchSession(context('Bob'), 'complete', '2026-07-19T01:10:00.000Z')

    const progress = database.getCompetitionProgress(competition.id)
    assert.deepEqual(progress.lastContext, { stageId, groupName: 'Final', contestantName: 'Bob', attemptNumber: 1 })
    assert.deepEqual(progress.attempts[0].contestants.map(({ status }) => status), ['completed', 'completed'])
    assert.equal(progress.attempts.length, 1)

    assert.deepEqual(
      all(
        database,
        `SELECT p.name, ms.status FROM match_sessions ms
         JOIN contestants p ON p.id = ms.contestant_id ORDER BY p.position`
      ),
      [
        { name: 'Alice', status: 'completed' },
        { name: 'Bob', status: 'completed' }
      ]
    )
    assert.deepEqual(
      all(
        database,
        'SELECT from_status, to_status, reason FROM match_session_transitions ORDER BY created_at, rowid'
      ),
      [
        { from_status: 'pending', to_status: 'active', reason: 'start' },
        { from_status: 'active', to_status: 'completed', reason: 'complete' },
        { from_status: 'pending', to_status: 'active', reason: 'context_switch' },
        { from_status: 'active', to_status: 'completed', reason: 'complete' }
      ]
    )

    const stage = database.listStages(competition.id)[0]
    assert.equal(database.completeStage(stage.id).status, 'completed')
  } finally {
    database.close()
  }
})

test('commits the last contestant and first contestant of the next group together', () => {
  const { database, competition, stageId, context } = createFixture()
  const at = '2026-07-19T01:00:00.000Z'
  const next = { ...context('Alice'), groupName: 'Second' }
  try {
    database.updateStage(stageId, {
      name: 'Main',
      attempts: 1,
      groups: [group, { ...group, name: 'Second', referees: [] }]
    })
    database.activateMatchSession(context('Alice'), at)
    assert.throws(
      () => database.transitionMatchSession(context('Alice'), next, 'complete', at, group.referees),
      /MATCH_GROUP_INCOMPLETE/
    )
    assert.deepEqual(
      database
        .getCompetitionProgress(competition.id)
        .attempts.map(({ contestants }) => contestants.map(({ status }) => status)),
      [
        ['active', 'pending'],
        ['pending', 'pending']
      ]
    )
    database.transitionMatchSession(context('Alice'), context('Bob'), 'complete', at)
    database.transitionMatchSession(context('Bob'), next, 'complete', at, group.referees)
    const progress = database.getCompetitionProgress(competition.id)
    assert.equal(progress.lastContext.groupName, 'Second')
    assert.deepEqual(
      progress.attempts.map(({ contestants }) => contestants.map(({ status }) => status)),
      [
        ['completed', 'completed'],
        ['active', 'pending']
      ]
    )
    assert.equal(database.listStages(competition.id)[0].groups[1].referees[0].primaryDeviceId, '')
  } finally {
    database.close()
  }
})

test('rolls back current completion when the next session cannot activate', () => {
  const { database, context } = createFixture()
  try {
    database.activateMatchSession(context('Alice'), '2026-07-19T02:00:00.000Z')
    run(
      database,
      `UPDATE match_sessions SET status = 'invalidated'
       WHERE contestant_id = (SELECT id FROM contestants WHERE name = 'Bob')`
    )

    assert.throws(
      () =>
        database.transitionMatchSession(
          context('Alice'),
          context('Bob'),
          'complete',
          '2026-07-19T02:05:00.000Z'
        ),
      /MATCH_STATE_CONFLICT/
    )
    assert.deepEqual(
      all(
        database,
        `SELECT p.name, ms.status FROM match_sessions ms
         JOIN contestants p ON p.id = ms.contestant_id ORDER BY p.position`
      ),
      [
        { name: 'Alice', status: 'active' },
        { name: 'Bob', status: 'invalidated' }
      ]
    )
  } finally {
    database.close()
  }
})

test('resumes a skipped attempt explicitly and protects completed attempts', () => {
  const { database, context } = createFixture()
  try {
    database.activateMatchSession(context('Alice'), '2026-07-19T02:10:00.000Z')
    database.transitionMatchSession(context('Alice'), context('Bob'), 'skip', '2026-07-19T02:11:00.000Z')
    assert.equal(database.getCompetitionProgress(context('Alice').sourceKey).attempts[0].contestants[0].status, 'skipped')
    database.transitionMatchSession(context('Bob'), context('Alice'), 'complete', '2026-07-19T02:12:00.000Z')
    assert.throws(() => database.transitionMatchSession(context('Alice'), context('Bob'), 'pause', '2026-07-19T02:13:00.000Z'), /MATCH_STATE_CONFLICT/)

    assert.deepEqual(
      all(
        database,
        `SELECT p.name, ms.status, ms.completed_at FROM match_sessions ms
         JOIN contestants p ON p.id = ms.contestant_id ORDER BY p.position`
      ),
      [
        { name: 'Alice', status: 'active', completed_at: null },
        { name: 'Bob', status: 'completed', completed_at: '2026-07-19T02:12:00.000Z' }
      ]
    )
    assert.deepEqual(
      all(
        database,
        `SELECT from_status, to_status, reason FROM match_session_transitions
         WHERE match_session_id = (
           SELECT ms.id FROM match_sessions ms
           JOIN contestants p ON p.id = ms.contestant_id WHERE p.name = 'Alice'
         ) ORDER BY created_at, rowid`
      ),
      [
        { from_status: 'pending', to_status: 'active', reason: 'start' },
        { from_status: 'active', to_status: 'skipped', reason: 'skip' },
        { from_status: 'skipped', to_status: 'active', reason: 'context_switch' }
      ]
    )
  } finally {
    database.close()
  }
})

function countFor(session, totalPlus, totalMinus = 0, judge = 1) {
  session.handleWorkerEvent({
    event: 'device.counter',
    eventId: randomUUID(),
    payload: {
      connectionId: `match-ref-${judge}-primary`,
      eventType: 1,
      totalPlus,
      totalMinus,
      deviceTimestampMs: 100
    }
  })
}

function switchTo(contestant_name, reentry, disposition = 'pause') {
  return {
    contestant_name,
    group_name: group.name,
    reentry,
    disposition,
    binding_version_id: null,
    progress_mode: 'reset',
    expected_media_key: null
  }
}

test('live device changes commit group and defaults together without touching scores or progress', async () => {
  const { database, context, competition } = createFixture()
  const alice = context('Alice')
  const session = createScoringSession(database, [], '2026-07-19T04:00:00.000Z')
  const stored = () => database.listStages(competition.id)[0].groups[0].referees[0].primaryDeviceId
  try {
    await session.start({ ...alice, referees: group.referees })
    await session.enter()
    countFor(session, 12, 2)
    const before = database.getCompetitionProgress(competition.id)
    const input = session.getDeviceBindings()
    input.referees[0].primaryDeviceId = 'usb:replacement'
    run(
      database,
      `CREATE TRIGGER fail_binding BEFORE UPDATE ON competition_referee_defaults
      BEGIN SELECT RAISE(ABORT, 'failed to save'); END`
    )
    await assert.rejects(session.updateDeviceBindings(input), {
      code: 'MATCH_BINDINGS_SAVE_FAILED'
    })
    assert.equal(stored(), 'device-primary')
    assert.equal(session.getDeviceBindings().referees[0].primaryDeviceId, 'device-primary')
    assert.deepEqual(database.getCompetitionProgress(competition.id), before)
    countFor(session, 13, 2)
    run(database, 'DROP TRIGGER fail_binding')
    await session.updateDeviceBindings(input)
    database.close()
    database.open()
    assert.equal(stored(), 'usb:replacement')
    const after = database.getCompetitionProgress(competition.id)
    assert.equal(after.refereeDefaults[0].primaryDeviceId, 'usb:replacement')
    assert.deepEqual(after.attempts, before.attempts)
    assert.deepEqual(after.lastContext, before.lastContext)
    assert.equal(database.readMatchScores(alice)[0].total, 11)
    assert.equal(database.getReplay(competition.id, 'Final', 'Alice').events.length, 2)
    assert.equal(all(database, 'SELECT * FROM match_session_transitions').length, 1)
  } finally {
    database.close()
  }
})

test('manual reset rolls back all judges on failure and returns the committed scores on retry', async () => {
  const { database, stageId, context } = createFixture()
  const session = createScoringSession(database, [], '2026-07-19T04:00:00.000Z')
  const alice = context('Alice')
  const referees = [1, 2].map((index) => ({
    ...group.referees[0],
    index,
    primaryDeviceId: 'device-' + index
  }))
  const totals = () =>
    database
      .readMatchScores(alice)
      .map((s) => s.total)
      .sort()
  try {
    database.updateStage(stageId, {
      name: 'Main',
      attempts: 1,
      groups: [{ ...group, refCount: 2, referees }]
    })
    await session.start({ ...alice, referees })
    await session.enter()
    countFor(session, 7)
    countFor(session, 5, 0, 2)
    run(
      database,
      `CREATE TRIGGER reject_second_reset BEFORE INSERT ON score_events
       WHEN NEW.device_id = 'manual-reset' AND EXISTS (
         SELECT 1 FROM score_events WHERE device_id = 'manual-reset'
       ) BEGIN SELECT RAISE(ABORT, 'reset blocked'); END`
    )
    await assert.rejects(session.reset(), /reset blocked/)
    assert.deepEqual(totals(), [5, 7])
    assert.deepEqual(
      session.getLiveSnapshot().referees.map((r) => r.score.total),
      [7, 5]
    )
    run(database, 'DROP TRIGGER reject_second_reset')
    await session.reset()
    assert.deepEqual(totals(), [0, 0])
    assert.deepEqual(
      session.getLiveSnapshot().referees.map((r) => r.score.total),
      [0, 0]
    )
    assert.equal(database.getReplay(alice.sourceKey, 'Final', 'Alice').events.length, 4)
  } finally {
    database.close()
  }
})

test('setup reentry waits for enter and restores or restarts only the chosen attempt', async () => {
  const { database, stageId, context } = createFixture()
  const at = '2026-07-19T04:00:00.000Z'
  const session = createScoringSession(database, [], at)
  const alice = context('Alice')
  const other = { ...alice, attemptNumber: 2 }
  const referees = [1, 2].map((index) => ({
    ...group.referees[0],
    index,
    mode: 'DUAL',
    primaryDeviceId: 'pri-' + index,
    secondaryDeviceId: 'sec-' + index
  }))
  const enter = async (attempt, reentry) => {
    await session.start({ ...attempt, referees, reentry })
    await session.enter()
  }
  const stop = (action) => {
    session.finishCurrent(action)
    session.completeStop(true)
  }
  try {
    database.updateStage(stageId, {
      name: 'Main',
      attempts: 2,
      groups: [{ ...group, refCount: 2, referees }]
    })
    await enter(other)
    countFor(session, 15)
    stop('complete')
    await enter(alice)
    countFor(session, 7, 2)
    countFor(session, 8, 1, 2)
    stop('complete')
    database.close()
    database.open()

    await session.start({ ...alice, referees, reentry: 'restart' })
    stop('pause')
    assert.equal(database.readMatchScores(alice).length, 2)
    assert.throws(() => database.activateMatchSession(alice, at), /MATCH_STATE_CONFLICT/)
    await enter(alice, 'resume')
    assert.deepEqual(session.getLiveSnapshot().referees[0].score, {
      plus: 7,
      minus: 0,
      total: 7,
      penalty: 2
    })
    countFor(session, 3, 1)
    assert.equal(database.getReport(alice.sourceKey).scores.Final.Alice[1].total, 10)
    stop('pause')

    await enter(alice, 'restart')
    for (const { score } of session.getLiveSnapshot().referees) {
      assert.deepEqual(score, { total: 0, plus: 0, minus: 0, penalty: 0 })
    }
    assert.deepEqual(
      database.readMatchScores(alice).map((s) => s.total),
      [0, 0]
    )
    assert.equal(database.readMatchScores(other)[0].total, 15)
    countFor(session, 4)
    assert.equal(database.getReport(alice.sourceKey).scores.Final.Alice[1].total, 4)
    assert.deepEqual(
      all(
        database,
        "SELECT from_status, reason FROM match_session_transitions WHERE reason IN ('resume','restart') ORDER BY rowid"
      ),
      [
        { from_status: 'completed', reason: 'resume' },
        { from_status: 'active', reason: 'restart' }
      ]
    )
  } finally {
    database.close()
  }
})

test('live reentry keeps both contestants intact on failed restart and permits retry', async () => {
  const { database, context, stageId } = createFixture()
  const at = '2026-07-19T04:00:00.000Z'
  const session = createScoringSession(database, [], at)
  const alice = context('Alice')
  const bob = context('Bob')
  try {
    await session.start({ ...alice, referees: group.referees })
    await session.enter()
    countFor(session, 9, 2)
    await session.transitionContext(switchTo('Bob', undefined, 'complete'))
    countFor(session, 5)
    await assert.rejects(
      session.transitionContext(switchTo('Alice', 'reset')),
      /Invalid scoring reentry/
    )
    await session.transitionContext(switchTo('Alice', 'resume'))
    assert.equal(session.getLiveSnapshot().referees[0].score.total, 7)
    countFor(session, 1)
    await session.transitionContext(switchTo('Bob', 'resume', 'complete'))
    assert.equal(session.getLiveSnapshot().referees[0].score.total, 5)

    run(
      database,
      `CREATE TRIGGER reject_reset BEFORE INSERT ON score_events
      WHEN NEW.device_id = 'manual-reset' BEGIN SELECT RAISE(ABORT, 'reset failed'); END`
    )
    await assert.rejects(
      session.transitionContext(switchTo('Alice', 'restart', 'complete')),
      /reset failed/
    )
    assert.deepEqual(session.getLiveContext(), bob)
    assert.equal(database.readMatchScores(alice)[0].total, 8)
    const progress = database.getCompetitionProgress(alice.sourceKey)
    assert.equal(progress.lastContext.contestantName, 'Bob')
    assert.deepEqual(
      progress.attempts[0].contestants.map((p) => p.status),
      ['completed', 'active']
    )
    countFor(session, 2)
    assert.equal(database.readMatchScores(bob)[0].total, 7)
    run(database, 'DROP TRIGGER reject_reset')
    await session.transitionContext(switchTo('Alice', 'restart', 'complete'))
    assert.equal(session.getLiveSnapshot().referees[0].score.total, 0)
    assert.equal(database.getReplay(alice.sourceKey, 'Final', 'Alice').events.length, 3)
    assert.equal(database.getLiveRanking(alice).rows[0].scores[0].total, 0)
    assert.equal(database.readMatchScores(bob)[0].total, 7)
    assert.throws(() => database.completeStage(stageId), /STAGE_SESSIONS_INCOMPLETE/)
    session.finishCurrent('complete')
    database.completeStage(stageId)
    assert.throws(
      () => database.activateMatchSession(alice, at, group.referees, true, 'restart'),
      /MATCH_STATE_CONFLICT/
    )
  } finally {
    database.close()
  }
})

test('invalidates a started session without mutating its score events', () => {
  const { database, context } = createFixture()
  try {
    database.activateMatchSession(context('Alice'), '2026-07-19T03:00:00.000Z')
    database.finishMatchSession(context('Alice'), 'invalidate', '2026-07-19T03:01:00.000Z')
    for (const reentry of ['resume', 'restart']) {
      assert.throws(
        () =>
          database.activateMatchSession(
            context('Alice'),
            '2026-07-19T03:02:00.000Z',
            group.referees,
            true,
            reentry
          ),
        /MATCH_STATE_CONFLICT/
      )
    }
    assert.deepEqual(
      all(
        database,
        `SELECT ms.status, t.from_status, t.to_status, t.reason
         FROM match_sessions ms
         JOIN contestants p ON p.id = ms.contestant_id
         JOIN match_session_transitions t ON t.match_session_id = ms.id
         WHERE p.name = 'Alice' ORDER BY t.created_at`
      ),
      [
        { status: 'invalidated', from_status: 'pending', to_status: 'active', reason: 'start' },
        {
          status: 'invalidated',
          from_status: 'active',
          to_status: 'invalidated',
          reason: 'invalidate'
        }
      ]
    )
  } finally {
    database.close()
  }
})

test('prepares without committing, resumes the saved contestant and accumulates scores after reopening SQLite', async () => {
  const { database, competition, stageId, context } = createFixture()
  const at = '2026-07-19T03:00:00.000Z'
  const updates = []
  const createSession = () => createScoringSession(database, updates, at)
  const sendCount = (session, eventId, totalPlus) => session.handleWorkerEvent({
    event: 'device.counter', eventId,
    payload: { connectionId: 'match-ref-1-primary', eventType: 1, totalPlus, totalMinus: 0, deviceTimestampMs: 100 }
  })
  const input = { ...context('Bob'), referees: group.referees }
  try {
    const cancelled = createSession()
    await cancelled.start(input)
    sendCount(cancelled, 'ignored-before-enter', 44)
    cancelled.finishCurrent('pause')
    cancelled.completeStop(true)
    assert.equal(database.getCompetitionProgress(competition.id).lastContext, null)
    assert.equal(database.listStages(competition.id)[0].status, 'draft')

    const first = createSession()
    await first.start(input)
    await first.enter()
    sendCount(first, 'before-pause', 4)
    assert.throws(() => first.finishCurrent('skip'), /MATCH_SKIP_HAS_SCORE/)
    first.finishCurrent('pause')
    first.completeStop(true)
    database.close()
    database.open()
    assert.deepEqual(getRunContext(database.getCompetitionProgress(competition.id), database.listStages(competition.id)),
      { stageId, groupName: 'Final', contestantName: 'Bob', attemptNumber: 1 })

    const resumed = createSession()
    await resumed.start(input)
    await resumed.enter()
    assert.equal(updates.at(-1).score.total, 4)
    sendCount(resumed, 'after-pause', 2)
    assert.equal(updates.at(-1).score.total, 6)
    const snapshot = resumed.getLiveSnapshot()
    assert.deepEqual(snapshot.context, context('Bob'))
    assert.equal(snapshot.referees[0].score.total, 6)
    await resumed.reset()
    assert.equal(database.readMatchScores(context('Bob'))[0].total, 0)
    assert.equal(resumed.getLiveSnapshot().referees[0].score.total, 0)
    assert.equal(database.getLiveRanking(context('Bob')).rows[0].scores[0].total, 0)
    assert.equal(updates.at(-1).score.total, 0)
    resumed.finishCurrent('invalidate')
    assert.equal(database.getReport(competition.id).scores.Final, undefined)
    assert.deepEqual(database.getReport(competition.id).config.groups[0].players, ['Alice'])
    assert.deepEqual(database.getCompetitionExportSnapshot(competition.id).groups[0].contestants.map(({ name }) => name), ['Alice'])
    assert.equal(database.getReplay(competition.id, 'Final', 'Bob').events.length, 3)
  } finally {
    database.close()
  }
})
