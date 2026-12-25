import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { LocalDatabase } from '../src/main/persistence/local-database.mts'
import { MatchSessionService } from '../src/main/match/match-session.mts'
import { getRunContext } from '../src/renderer/src/features/competitions/progress.mjs'

const roots = []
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

test('invalidates a started session without mutating its score events', () => {
  const { database, context } = createFixture()
  try {
    database.activateMatchSession(context('Alice'), '2026-07-19T03:00:00.000Z')
    database.finishMatchSession(context('Alice'), 'invalidate', '2026-07-19T03:01:00.000Z')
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
  const createSession = () => new MatchSessionService({
    requestWorker: async (method, params = {}) => ({ connections: method === 'device.connectMany'
      ? params.connections.map((connection) => ({ ...connection, status: 'connected' })) : [] }),
    persistEvent: (event) => database.appendMatchScoreEvent(event),
    activateContext: (...args) => database.activateMatchSession(...args),
    finishContext: (...args) => database.finishMatchSession(...args),
    transitionContext: (...args) => database.transitionMatchSession(...args),
    readScores: (attempt) => database.readMatchScores(attempt),
    resetScores: (...args) => database.resetMatchScores(...args),
    emitRefereeUpdate: (update) => updates.push(update),
    now: () => new Date(at)
  })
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
    await resumed.reset()
    assert.equal(database.readMatchScores(context('Bob'))[0].total, 0)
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
