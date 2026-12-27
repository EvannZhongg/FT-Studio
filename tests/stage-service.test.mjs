import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { StageService } from '../src/main/application/competitions/stage-service.mts'
import { LocalDatabase } from '../src/main/persistence/local-database.mts'
import {
  createGroupDraft,
  toStageDraft,
  toStageInput
} from '../src/renderer/src/features/competitions/stageDrafts.mjs'

import {
  editGroupSetting,
  groupSettingsChanged,
  invalidGroupSetting,
  lockedRefereeGroups,
  restoreGroupSetting
} from '../src/renderer/src/features/competitions/groupInheritance.mjs'

const roots = []

const group = {
  name: 'Open',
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

function createFixture(mode = 'TOURNAMENT') {
  const root = path.join(tmpdir(), `ft-engine-stage-${randomUUID()}`)
  roots.push(root)
  const database = new LocalDatabase(path.join(root, 'ft-engine.db'), path.join(root, 'backups'))
  database.open()
  const competition = database.createCompetition({ name: 'Stage Event', mode })
  const stages = new StageService({
    list: (competitionId) => database.listStages(competitionId),
    create: (competitionId, input) => database.createStage(competitionId, input),
    update: (stageId, input) => database.updateStage(stageId, input),
    reorder: (competitionId, stageIds) => database.reorderStages(competitionId, stageIds),
    delete: (stageId) => database.deleteStage(stageId),
    activate: (stageId) => database.activateStage(stageId),
    complete: (stageId) => database.completeStage(stageId),
    appendFreeContestant: (stageId, groupName, contestantName) =>
      database.appendFreeContestant(stageId, groupName, contestantName)
  })
  return { database, competition, stages }
}

function queryDatabase(database, sql, ...params) {
  const connection = new DatabaseSync(database.databasePath)
  try {
    return connection.prepare(sql).get(...params)
  } finally {
    connection.close()
  }
}

function executeDatabase(database, sql, ...params) {
  const connection = new DatabaseSync(database.databasePath)
  try {
    connection.prepare(sql).run(...params)
  } finally {
    connection.close()
  }
}

test.afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test('an empty stage placeholder is not a pending settings update during an active competition', () => {
  const { database, competition, stages } = createFixture()
  try {
    const main = stages.list(competition.id)[0]
    stages.update(main.id, { name: 'Main', attempts: 1, groups: [group] })
    stages.create(competition.id, { name: 'Future', attempts: 1, groups: [] })
    stages.activate(main.id)
    const stored = stages.list(competition.id)
    const drafts = stored.map((stage) => toStageDraft(stage))
    editGroupSetting(drafts[0], drafts[0].groups[0], 'scaleRatio', 75)
    const changed = drafts.filter((draft, index) => groupSettingsChanged(draft, stored[index]))
    assert.deepEqual(
      changed.map(({ id }) => id),
      [main.id]
    )
    for (const stage of changed) stages.update(stage.id, toStageInput(stage))
    assert.equal(stages.list(competition.id)[0].groups[0].scaleRatio, 75)
  } finally {
    database.close()
  }
})

test('inherits each scoring setting independently within a stage and persists custom choices', () => {
  const { database, competition, stages } = createFixture()
  try {
    const draft = toStageDraft(stages.list(competition.id)[0])
    const [a] = draft.groups
    assert.equal(a.scaleRatio, 60)
    assert.equal(a.penaltyEnabled, true)
    const b = createGroupDraft(1)
    draft.groups.push(b)
    editGroupSetting(draft, b, 'scaleRatio', 75)
    editGroupSetting(draft, a, 'penaltyEnabled', false)
    draft.groups.push(createGroupDraft(2, 'TOURNAMENT', draft.groupDefaults))
    const settings = (stage) => stage.groups.map((g) => [g.scaleRatio, g.penaltyEnabled])
    assert.deepEqual(settings(draft), [
      [75, false],
      [75, false],
      [75, false]
    ])
    editGroupSetting(draft, a, 'scaleRatio', 40, { sync: false })
    stages.update(draft.id, toStageInput(draft))
    database.close()
    database.open()
    const saved = stages.list(competition.id)[0]
    const reopened = toStageDraft(saved)
    assert.equal(groupSettingsChanged(reopened, saved), false)
    assert.deepEqual(settings(reopened), [
      [40, false],
      [75, false],
      [75, false]
    ])
    editGroupSetting(reopened, reopened.groups[1], 'penaltyEnabled', true)
    editGroupSetting(reopened, reopened.groups[1], 'scaleRatio', 82.5)
    assert.equal(groupSettingsChanged(reopened, saved), true)
    assert.deepEqual(settings(reopened), [
      [40, false],
      [82.5, true],
      [82.5, true]
    ])
    const other = stages.create(competition.id, { name: 'Next', attempts: 1, groups: [group] })
    assert.deepEqual(settings(other), [[60, true]])
    for (const patch of [
      { scaleRatio: 0 },
      { scaleRatio: 101 },
      { scaleRatio: '80' },
      { scaleRatio: NaN },
      { penaltyEnabled: 0 },
      { penaltyEnabled: null }
    ]) {
      assert.throws(
        () => stages.update(other.id, { ...other, groups: [{ ...group, ...patch }] }),
        /STAGE_CONFIG_INVALID/
      )
    }
  } finally {
    database.close()
  }
})

test('stage defaults survive when every group is customized and a field can rejoin later', () => {
  const { database, competition, stages } = createFixture()
  try {
    const draft = toStageDraft(stages.list(competition.id)[0])
    const a = draft.groups[0]
    const b = createGroupDraft(1)
    draft.groups.push(b)
    editGroupSetting(draft, a, 'refCount', 5)
    editGroupSetting(draft, a, 'scaleRatio', 80)
    editGroupSetting(draft, a, 'penaltyEnabled', false)
    assert.equal(b.refCount, 5)
    editGroupSetting(draft, b, 'refCount', 2, { sync: false })
    editGroupSetting(draft, b, 'scaleRatio', 40, { sync: false })
    editGroupSetting(draft, b, 'penaltyEnabled', true, { sync: false })
    editGroupSetting(draft, a, 'refCount', 6)
    stages.update(draft.id, toStageInput(draft))
    database.close()
    database.open()
    const saved = stages.list(competition.id)[0]
    const reopened = toStageDraft(saved)
    assert.deepEqual(reopened.groupDefaults, { refCount: 6, scaleRatio: 80, penaltyEnabled: false })
    const [first, second] = reopened.groups
    const next = createGroupDraft(2, 'TOURNAMENT', reopened.groupDefaults)
    assert.equal(next.refCount, 6)
    assert.equal(next.scaleRatio, 80)
    assert.equal(next.penaltyEnabled, false)
    assert.equal(second.refCount, 2)
    restoreGroupSetting(reopened, second, 'refCount')
    assert.equal(second.refCount, 6)
    assert.equal(second.scaleRatio, 40)
    assert.equal(second.penaltyEnabled, true)
    editGroupSetting(reopened, first, 'refCount', 7)
    editGroupSetting(reopened, first, 'scaleRatio', 75)
    assert.equal(second.refCount, 7)
    assert.equal(second.scaleRatio, 40)
    const updated = stages.update(draft.id, toStageInput(reopened))
    assert.deepEqual(updated.groups[1].customSettings, ['scaleRatio', 'penaltyEnabled'])
    assert.equal(updated.groupDefaults.refCount, 7)
    assert.deepEqual(saved.groups[1].customSettings, ['refCount', 'scaleRatio', 'penaltyEnabled'])
    assert.throws(
      () =>
        stages.update(draft.id, {
          ...updated,
          groupDefaults: { ...updated.groupDefaults, refCount: 33 }
        }),
      /STAGE_CONFIG_INVALID/
    )
    assert.throws(
      () =>
        stages.update(draft.id, {
          ...updated,
          groups: [{ ...updated.groups[0], customSettings: ['players'] }]
        }),
      /STAGE_CONFIG_INVALID/
    )
  } finally {
    database.close()
  }
})

test('referee count sync respects active, scored and completed groups without blocking other fields', () => {
  const draft = toStageDraft({
    name: 'Main',
    status: 'active',
    groups: Array.from({ length: 5 }, (_, i) => createGroupDraft(i))
  })
  const lockedCounts = lockedRefereeGroups([
    { groupName: 'Group 1', contestants: [{ status: 'active' }] },
    { groupName: 'Group 2', contestants: [{ status: 'completed' }] },
    { groupName: 'Group 3', contestants: [{ status: 'pending', hasScore: true }] },
    { groupName: 'Group 4', contestants: [{ status: 'pending' }] }
  ])
  const source = draft.groups[3]
  editGroupSetting(draft, source, 'refCount', 5, { lockedCounts })
  editGroupSetting(draft, draft.groups[0], 'refCount', 6, { lockedCounts })
  editGroupSetting(draft, source, 'refCount', 2.5, { lockedCounts })
  assert.deepEqual(
    draft.groups.map((g) => g.refCount),
    [3, 3, 3, 5, 5]
  )
  editGroupSetting(draft, source, 'penaltyEnabled', false, { lockedCounts })
  assert.equal(
    draft.groups.every((g) => !g.penaltyEnabled),
    true
  )
  source.refCount = 0
  assert.deepEqual(invalidGroupSetting([draft]), {
    stage: 'Main',
    group: 'Group 4',
    field: 'refCount'
  })
  restoreGroupSetting(draft, source, 'refCount', lockedCounts)
  assert.equal(invalidGroupSetting([draft]), null)
  assert.equal(source.refCount, 5)
})

test('live penalty visibility and report ratio never change stored dual-device scores', () => {
  const { database, competition, stages } = createFixture()
  try {
    const stageId = stages.list(competition.id)[0].id
    const dual = {
      ...group,
      referees: [{ ...group.referees[0], mode: 'DUAL', secondaryDeviceId: 'device-secondary' }],
      scaleRatio: 80,
      penaltyEnabled: false
    }
    const input = { name: 'Main', attempts: 1, groups: [dual] }
    stages.update(stageId, input)
    const context = {
      sourceKey: competition.id,
      stageId,
      groupName: 'Open',
      contestantName: 'Alice',
      attemptNumber: 1
    }
    const now = '2026-12-27T10:00:00.000Z'
    database.activateMatchSession(context, now)
    database.appendMatchScoreEvent({
      ...context,
      refereeIndex: 1,
      event: {
        eventId: 'hidden-penalty',
        connectionId: 'judge-1-primary',
        deviceId: 'device-primary',
        role: 'primary',
        eventType: 1,
        deviceTimestampMs: 100,
        receivedAt: now,
        systemTime: now,
        totalPlus: 15,
        totalMinus: 3,
        currentTotal: 12,
        majorPenalty: 5
      }
    })
    const report = database.getReport(competition.id, stageId)
    assert.equal(report.config.groups[0].scaleRatio, 80)
    assert.equal(report.config.groups[0].penaltyEnabled, false)
    assert.deepEqual(report.scores.Open.Alice[1], { total: 12, plus: 15, minus: 3, penalty: 5 })
    const before = database.getCompetitionProgress(competition.id)
    stages.update(stageId, {
      ...input,
      groups: [{ ...dual, scaleRatio: 50, penaltyEnabled: true }]
    })
    const updated = database.getReport(competition.id, stageId)
    assert.equal(updated.config.groups[0].scaleRatio, 50)
    assert.equal(updated.config.groups[0].penaltyEnabled, true)
    assert.deepEqual(updated.scores, report.scores)
    assert.deepEqual(database.getCompetitionProgress(competition.id), before)
    assert.equal(database.getReplay(competition.id, 'Open', 'Alice').events[0].major_penalty, 5)
  } finally {
    database.close()
  }
})

test('configures multiple stages, attempts and stable ordering', () => {
  const { database, competition, stages } = createFixture()
  try {
    const main = stages.list(competition.id)[0]
    const qualifier = stages.update(main.id, { name: 'Qualifier', attempts: 2, groups: [group] })
    const final = stages.create(competition.id, {
      name: 'Final',
      attempts: 3,
      groups: [{ ...group, players: ['Alice'] }]
    })

    assert.equal(qualifier.groups[0].players.length, 2)
    assert.equal(
      queryDatabase(
        database,
        `SELECT COUNT(*) AS count FROM match_sessions ms
         JOIN contestants p ON p.id = ms.contestant_id
         JOIN competition_groups g ON g.id = p.group_id WHERE g.stage_id = ?`,
        qualifier.id
      ).count,
      4
    )
    assert.equal(
      queryDatabase(
        database,
        `SELECT COUNT(*) AS count FROM match_sessions ms
         JOIN contestants p ON p.id = ms.contestant_id
         JOIN competition_groups g ON g.id = p.group_id WHERE g.stage_id = ?`,
        final.id
      ).count,
      3
    )

    const reordered = stages.reorder(competition.id, [final.id, qualifier.id])
    assert.deepEqual(
      reordered.map((stage) => [stage.name, stage.position]),
      [
        ['Final', 0],
        ['Qualifier', 1]
      ]
    )
    assert.throws(() => stages.reorder(competition.id, [final.id]), /STAGE_ORDER_INVALID/)
    assert.throws(
      () => stages.create(competition.id, { name: 'Final', attempts: 1, groups: [] }),
      /STAGE_NAME_DUPLICATE/
    )

    database.activateMatchSession(
      {
        sourceKey: competition.id,
        stageId: final.id,
        groupName: 'Open',
        contestantName: 'Alice',
        attemptNumber: 3
      },
      '2026-07-19T00:00:00.000Z'
    )

    assert.deepEqual(
      database.appendMatchScoreEvent({
        sourceKey: competition.id,
        stageId: final.id,
        groupName: 'Open',
        contestantName: 'Alice',
        attemptNumber: 3,
        refereeIndex: 1,
        event: {
          eventId: 'final-attempt-3',
          connectionId: 'judge-1-primary',
          deviceId: 'device-primary',
          role: 'primary',
          eventType: 1,
          deviceTimestampMs: 100,
          receivedAt: '2026-07-19T00:00:00.000Z',
          systemTime: '2026-07-19T00:00:00.000Z',
          totalPlus: 1,
          totalMinus: 0,
          currentTotal: 1,
          majorPenalty: 0
        }
      }),
      { status: 'inserted' }
    )
    const storedContext = queryDatabase(
      database,
      `SELECT ms.attempt_number, g.stage_id FROM score_events e
       JOIN match_sessions ms ON ms.id = e.match_session_id
       JOIN contestants p ON p.id = ms.contestant_id
       JOIN competition_groups g ON g.id = p.group_id WHERE e.event_id = ?`,
      'final-attempt-3'
    )
    assert.equal(storedContext.attempt_number, 3)
    assert.equal(storedContext.stage_id, final.id)
    assert.equal(stages.list(competition.id)[0].status, 'active')
    assert.equal(
      queryDatabase(
        database,
        "SELECT COUNT(*) AS count FROM match_session_transitions WHERE reason = 'start'"
      ).count,
      1
    )
  } finally {
    database.close()
  }
})

test('changes the referee count of an unplayed group during an active stage', () => {
  const { database, competition, stages } = createFixture()
  try {
    const stageId = stages.list(competition.id)[0].id
    const target = {
      ...group,
      name: 'Next',
      refCount: 2,
      players: ['Casey'],
      referees: [
        group.referees[0],
        {
          ...group.referees[0],
          index: 2,
          name: 'Judge B',
          primaryDeviceId: 'device-second'
        }
      ]
    }
    const input = { name: 'Main', attempts: 1, groups: [group, target] }
    stages.update(stageId, input)
    database.activateMatchSession(
      {
        sourceKey: competition.id,
        stageId,
        groupName: 'Open',
        contestantName: 'Alice',
        attemptNumber: 1
      },
      '2026-12-27T10:00:00.000Z'
    )
    const progressBefore = database.getCompetitionProgress(competition.id)
    const reduced = stages.update(stageId, {
      ...input,
      groups: [group, { ...target, refCount: 1, referees: target.referees.slice(0, 1) }]
    })
    assert.deepEqual(
      reduced.groups.map(({ refCount, referees }) => [refCount, referees.length]),
      [
        [1, 1],
        [1, 1]
      ]
    )

    const increased = stages.update(stageId, {
      ...input,
      groups: [group, { ...reduced.groups[1], refCount: 3 }]
    })
    assert.deepEqual(
      increased.groups.map(({ refCount }) => refCount),
      [1, 3]
    )
    assert.deepEqual(increased.groups[1].referees, target.referees)
    assert.deepEqual(database.getCompetitionProgress(competition.id), progressBefore)

    assert.throws(
      () =>
        stages.update(stageId, {
          ...input,
          groups: [{ ...group, refCount: 2 }, increased.groups[1]]
        }),
      /STAGE_GROUP_REFEREE_COUNT_LOCKED/
    )
    assert.throws(
      () =>
        stages.update(stageId, {
          ...input,
          groups: [group, { ...increased.groups[1], players: ['Someone else'] }]
        }),
      /STAGE_STRUCTURE_LOCKED/
    )
  } finally {
    database.close()
  }
})

test('enforces stage and competition lifecycle transitions', () => {
  const { database, competition, stages } = createFixture()
  try {
    const main = stages.list(competition.id)[0]
    stages.update(main.id, { name: 'Main', attempts: 1, groups: [group] })
    const active = stages.activate(main.id)
    assert.equal(active.status, 'active')
    assert.equal(
      queryDatabase(database, 'SELECT status FROM competitions WHERE id = ?', competition.id)
        .status,
      'active'
    )
    assert.throws(
      () => stages.update(main.id, { name: 'Changed', attempts: 1, groups: [group] }),
      /STAGE_STRUCTURE_LOCKED/
    )
    assert.throws(() => stages.complete(main.id), /STAGE_SESSIONS_INCOMPLETE/)

    executeDatabase(
      database,
      "UPDATE match_sessions SET status = 'completed', completed_at = ?",
      '2026-07-19T00:00:00.000Z'
    )
    assert.equal(stages.complete(main.id).status, 'completed')
    assert.equal(
      queryDatabase(database, 'SELECT status FROM competitions WHERE id = ?', competition.id)
        .status,
      'completed'
    )
  } finally {
    database.close()
  }
})

test('appends persisted contestants to an active Free Mode stage', () => {
  const { database, competition, stages } = createFixture('FREE')
  try {
    const main = stages.list(competition.id)[0]
    const freeGroup = { ...group, name: 'Free Mode', players: ['Player 1'] }
    stages.update(main.id, { name: 'Main', attempts: 2, groups: [freeGroup] })
    stages.activate(main.id)

    const updated = stages.appendFreeContestant(main.id, 'Free Mode', 'Player 2')
    assert.deepEqual(updated.groups[0].players, ['Player 1', 'Player 2'])
    assert.equal(
      database.hasMatchContext(competition.id, main.id, 'Free Mode', 'Player 2', 1, [1]),
      true
    )
    assert.equal(
      database.hasMatchContext(competition.id, main.id, 'Free Mode', 'Player 2', 2, [1]),
      true
    )
    assert.deepEqual(
      stages.appendFreeContestant(main.id, 'Free Mode', 'Player 2').groups[0].players,
      ['Player 1', 'Player 2']
    )
  } finally {
    database.close()
  }
})

test('rejects dynamic contestant appends outside Free Mode', () => {
  const { database, competition, stages } = createFixture()
  try {
    const main = stages.list(competition.id)[0]
    stages.update(main.id, { name: 'Main', attempts: 1, groups: [group] })
    assert.throws(
      () => stages.appendFreeContestant(main.id, 'Open', 'Charlie'),
      /FREE_CONTESTANT_APPEND_FORBIDDEN/
    )
  } finally {
    database.close()
  }
})

test('rejects empty activation, invalid attempts and removal of the last stage', () => {
  const { database, competition, stages } = createFixture()
  try {
    const main = stages.list(competition.id)[0]
    assert.throws(() => stages.activate(main.id), /STAGE_EMPTY/)
    assert.throws(
      () => stages.update(main.id, { name: 'Main', attempts: 0, groups: [] }),
      /STAGE_CONFIG_INVALID/
    )
    assert.throws(() => stages.delete(main.id), /STAGE_LAST_REQUIRED/)

    const spare = stages.create(competition.id, { name: 'Spare', attempts: 1, groups: [] })
    assert.equal(stages.delete(spare.id), true)
    assert.deepEqual(
      stages.list(competition.id).map((stage) => stage.id),
      [main.id]
    )
  } finally {
    database.close()
  }
})
