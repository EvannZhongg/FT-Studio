import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { strFromU8, unzipSync } from 'fflate'
import { CompetitionService } from '../src/main/application/competitions/competition-service.mts'
import {
  buildLogCsv,
  buildSrt,
  ExportService
} from '../src/main/application/exports/export-service.mts'
import { LocalDatabase } from '../src/main/persistence/local-database.mts'
import { normalizeMediaUrl } from '../src/shared/media/normalize-media-url.mts'
import { scaledReportRows } from '../src/shared/report-scores.mts'

const roots = []

function createFixture() {
  const root = path.join(tmpdir(), `ft-engine-export-${randomUUID()}`)
  roots.push(root)
  const database = new LocalDatabase(path.join(root, 'ft-engine.db'), path.join(root, 'backups'))
  database.open()
  const competitions = new CompetitionService({
    create: (input) => database.createCompetition(input),
    update: (sourceKey, input) => database.updateCompetition(sourceKey, input),
    get: (sourceKey) => database.getCompetitionConfig(sourceKey),
    list: () => database.listCompetitionProjects(),
    delete: (sourceKey) => database.deleteCompetition(sourceKey)
  })
  const competition = competitions.create('Export Event', 'TOURNAMENT')
  competitions.update(competition.id, {
    name: 'Export Event',
    mode: 'TOURNAMENT',
    groups: [
      {
        name: 'Final',
        refCount: 2,
        players: ['Alice, Jr', 'Bob'],
        referees: [
          {
            index: 1,
            name: 'Judge One',
            mode: 'SINGLE',
            primaryDeviceId: 'device-1',
            secondaryDeviceId: ''
          },
          {
            index: 2,
            name: 'Judge Two',
            mode: 'DUAL',
            primaryDeviceId: 'device-2a',
            secondaryDeviceId: 'device-2b'
          }
        ]
      },
      {
        name: 'Qualifier',
        refCount: 1,
        players: ['Casey'],
        referees: [
          {
            index: 1,
            name: 'Judge Q',
            mode: 'SINGLE',
            primaryDeviceId: 'device-q',
            secondaryDeviceId: ''
          }
        ]
      }
    ]
  })
  const written = []
  const exports = new ExportService(
    {
      getSnapshot: (sourceKey, stageId) =>
        database.getCompetitionExportSnapshot(sourceKey, stageId),
      getReport: (sourceKey, stageId) => database.getReport(sourceKey, stageId)
    },
    {
      write: async (outputPath, data) => {
        written.push({ outputPath, data })
      }
    }
  )
  return { database, competition, exports, written }
}

function appendEvent(database, sourceKey, values) {
  const systemTime = values.systemTime
  const stageId = values.stageId || database.listStages(sourceKey)[0].id
  const currentBinding = database.getMediaBinding(
    sourceKey,
    stageId,
    values.groupName,
    values.contestantName
  )
  const aligned = values.mediaSyncStatus === 'aligned'
  database.activateMatchSession({
    sourceKey, stageId, groupName: values.groupName, contestantName: values.contestantName,
    attemptNumber: values.attemptNumber ?? 1
  }, systemTime)
  const result = database.appendMatchScoreEvent({
    sourceKey,
    stageId,
    groupName: values.groupName,
    contestantName: values.contestantName,
    attemptNumber: values.attemptNumber ?? 1,
    refereeIndex: values.refereeIndex,
    event: {
      eventId: values.eventId,
      connectionId: `connection-${values.eventId}`,
      deviceId: `device-${values.refereeIndex}`,
      role: 'primary',
      eventType: 1,
      deviceTimestampMs: values.deviceTimestampMs,
      receivedAt: systemTime,
      systemTime,
      totalPlus: values.totalPlus,
      totalMinus: values.totalMinus,
      currentTotal: values.currentTotal,
      majorPenalty: values.majorPenalty,
      mediaBindingVersionId: values.mediaBindingVersionId ?? currentBinding?.version_id ?? null,
      mediaProvider: values.mediaProvider ?? currentBinding?.provider ?? '',
      mediaId: values.mediaId ?? currentBinding?.media_id ?? '',
      mediaSegment: values.mediaSegment ?? currentBinding?.segment ?? '',
      mediaTimeMs: values.mediaTimeMs ?? (aligned ? values.deviceTimestampMs : null),
      mediaSyncStatus: values.mediaSyncStatus ?? 'not_ready'
    }
  })
  assert.deepEqual(result, { status: 'inserted' })
}

function seedScores(fixture) {
  const stageId = fixture.database.listStages(fixture.competition.id)[0].id
  const video = normalizeMediaUrl('https://youtu.be/dQw4w9WgXcQ')
  for (const [groupName, contestantName] of [
    ['Final', 'Alice, Jr'],
    ['Final', 'Bob'],
    ['Qualifier', 'Casey']
  ]) {
    fixture.database.replaceMediaBinding(
      fixture.competition.id,
      stageId,
      groupName,
      contestantName,
      video
    )
  }
  const base = {
    sourceKey: fixture.competition.id,
    groupName: 'Final',
    contestantName: 'Alice, Jr',
    refereeIndex: 1,
    refereeName: 'Judge One',
    refereeMode: 'SINGLE',
    majorPenalty: 0,
    mediaSyncStatus: 'aligned'
  }
  appendEvent(fixture.database, fixture.competition.id, {
    ...base,
    eventId: 'alice-ref1-1',
    systemTime: '2026-07-18T10:00:00.000Z',
    deviceTimestampMs: 0,
    totalPlus: 1,
    totalMinus: 0,
    currentTotal: 1
  })
  appendEvent(fixture.database, fixture.competition.id, {
    ...base,
    eventId: 'alice-ref1-2',
    systemTime: '2026-07-18T10:00:00.200Z',
    deviceTimestampMs: 200,
    totalPlus: 2,
    totalMinus: 0,
    currentTotal: 2
  })
  appendEvent(fixture.database, fixture.competition.id, {
    ...base,
    eventId: 'alice-ref1-3',
    systemTime: '2026-07-18T10:00:01.400Z',
    deviceTimestampMs: 1400,
    totalPlus: 10,
    totalMinus: 0,
    currentTotal: 10
  })
  appendEvent(fixture.database, fixture.competition.id, {
    ...base,
    refereeIndex: 2,
    refereeName: 'Judge Two',
    refereeMode: 'DUAL',
    eventId: 'alice-ref2-1',
    systemTime: '2026-07-18T10:00:02.000Z',
    deviceTimestampMs: 2000,
    totalPlus: 10,
    totalMinus: 2,
    currentTotal: 8,
    majorPenalty: 2
  })
  appendEvent(fixture.database, fixture.competition.id, {
    ...base,
    contestantName: 'Bob',
    eventId: 'bob-ref1-1',
    systemTime: '2026-07-18T10:01:00.000Z',
    deviceTimestampMs: 3000,
    totalPlus: 5,
    totalMinus: 0,
    currentTotal: 5
  })
  appendEvent(fixture.database, fixture.competition.id, {
    ...base,
    contestantName: 'Bob',
    refereeIndex: 2,
    refereeName: 'Judge Two',
    refereeMode: 'DUAL',
    eventId: 'bob-ref2-1',
    systemTime: '2026-07-18T10:01:01.000Z',
    deviceTimestampMs: 4000,
    totalPlus: 5,
    totalMinus: 1,
    currentTotal: 4,
    majorPenalty: 1
  })
  appendEvent(fixture.database, fixture.competition.id, {
    ...base,
    groupName: 'Qualifier',
    contestantName: 'Casey',
    refereeName: 'Judge Q',
    eventId: 'casey-ref1-1',
    systemTime: '2026-07-18T10:02:00.000Z',
    deviceTimestampMs: 5000,
    totalPlus: 3,
    totalMinus: 0,
    currentTotal: 3
  })
}

test.afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test('builds scoped CSV and SRT files from one SQLite competition snapshot', () => {
  const fixture = createFixture()
  try {
    seedScores(fixture)
    const artifact = fixture.exports.buildDetails({
      scope: {
        sourceKey: fixture.competition.id,
        groupNames: ['Final'],
        contestantNames: ['Alice, Jr'],
        refereeIndexes: [1]
      },
      includeCsv: true,
      includeSrt: true,
      srtMode: 'REALTIME'
    })
    assert.equal(artifact.fileName, 'Details_Final.zip')
    const files = unzipSync(artifact.data)
    assert.deepEqual(Object.keys(files).sort(), [
      'Final/Alice, Jr/Ref1_Log.csv',
      'Final/Alice, Jr/Ref1_REALTIME.srt'
    ])
    const csv = strFromU8(files['Final/Alice, Jr/Ref1_Log.csv'])
    assert.match(csv, /Timestamp,Plus,Minus,Total,MajorPenalty,media_binding_version_id/)
    assert.match(csv, /0\.200,2,0,2,0/)
    const srt = strFromU8(files['Final/Alice, Jr/Ref1_REALTIME.srt'])
    assert.match(srt, /00:00:00,000 --> 00:00:01,200/)
    assert.match(srt, /\+2/)
  } finally {
    fixture.database.close()
  }
})

test('supports whole-competition and referee scopes from SQLite', () => {
  const fixture = createFixture()
  try {
    seedScores(fixture)
    const artifact = fixture.exports.buildDetails({
      scope: {
        sourceKey: fixture.competition.id,
        refereeIndexes: [1]
      },
      includeCsv: true,
      includeSrt: false,
      srtMode: 'TOTAL'
    })
    const names = Object.keys(unzipSync(artifact.data)).sort()
    assert.deepEqual(names, [
      'Final/Alice, Jr/Ref1_Log.csv',
      'Final/Bob/Ref1_Log.csv',
      'Qualifier/Casey/Ref1_Log.csv'
    ])
  } finally {
    fixture.database.close()
  }
})

test('keeps SRT files separate when one referee has multiple binding versions', () => {
  const event = (version, mediaId, time, total) => ({
    eventId: `${version}-${time}`,
    systemTime: `2026-07-18T10:00:${String(time / 1000).padStart(2, '0')}.000Z`,
    totalPlus: total,
    totalMinus: 0,
    currentTotal: total,
    majorPenalty: 0,
    mediaBindingVersionId: version,
    mediaProvider: 'youtube',
    mediaId,
    mediaSegment: '',
    mediaTimeMs: time,
    mediaSyncStatus: 'aligned'
  })
  const service = new ExportService(
    {
      getSnapshot: () => ({
        sourceKey: 'shared',
        competitionName: 'Shared',
        groups: [
          {
            name: 'Final',
            refCount: 1,
            contestants: [
              {
                name: 'Alice',
                referees: [
                  {
                    index: 1,
                    name: 'Judge A',
                    mode: 'SINGLE',
                    events: [
                      event('version-a', 'dQw4w9WgXcQ', 1000, 1),
                      event('version-b', 'aqz-KE-bpKQ', 2000, 2)
                    ]
                  }
                ]
              }
            ]
          }
        ]
      })
    },
    { write: async () => {} }
  )
  const artifact = service.buildDetails({
    scope: { sourceKey: 'shared' },
    includeCsv: false,
    includeSrt: true,
    srtMode: 'TOTAL'
  })
  assert.deepEqual(Object.keys(unzipSync(artifact.data)).sort(), [
    'Final/Alice/Ref1_TOTAL_version-a.srt',
    'Final/Alice/Ref1_TOTAL_version-b.srt'
  ])
})

test('generates raw and scaled report CSV with escaping and dual-referee penalties', () => {
  const fixture = createFixture()
  try {
    seedScores(fixture)
    const raw = strFromU8(
      fixture.exports.buildReport({
        sourceKey: fixture.competition.id,
        groupName: 'Final',
        view: 'RAW',
        scaleRatio: 60,
        includePenalty: true
      }).data
    )
    assert.match(raw, /"Alice, Jr",10 \(\+10\/-0\/-0\),8 \(\+10\/-2\/-2\),9\.00/)

    const scaled = strFromU8(
      fixture.exports.buildReport({
        sourceKey: fixture.competition.id,
        groupName: 'Final',
        view: 'SCALED',
        scaleRatio: 60,
        includePenalty: true
      }).data
    )
    assert.match(scaled, /1,"Alice, Jr",60\.00,60\.00,2,58\.00/)
    assert.match(scaled, /2,Bob,30\.00,30\.00,1,29\.00/)
  } finally {
    fixture.database.close()
  }
})

test('completion averages judge rates before weighting and changes the ranking', () => {
  const group = {
    name: 'Final',
    players: ['Mixed', 'Clean', 'Example', 'Empty', 'Miss'],
    refCount: 4,
    referees: []
  }
  const score = (plus, minus) => ({ plus, minus, total: plus - minus, penalty: 0 })
  const scores = {
    Final: {
      Mixed: { 1: score(80, 20), 2: score(1, 1), 3: score(0, 0) },
      Clean: { 1: score(59, 0) },
      Example: { 1: score(80, 20) },
      Empty: { 1: score(0, 0) },
      Miss: { 1: score(0, 2), 2: score(1, 0) }
    }
  }
  const options = { scaleRatio: 70, includePenalty: false }
  const plain = scaledReportRows(group, scores, options)
  assert.equal(plain[0].player, 'Mixed')
  assert.equal(plain[0].finalScore, 17.5)
  const ranked = scaledReportRows(group, scores, { ...options, completionRatio: 10 })
  const byName = Object.fromEntries(ranked.map((row) => [row.player, row]))
  assert.equal(ranked[0].player, 'Clean')
  assert.equal(byName.Example.completion, 8)
  assert.equal(byName.Mixed.completion, 6.5)
  assert.equal(byName.Mixed.finalScore, 24)
  assert.equal(byName.Clean.completion, 10)
  assert.equal(byName.Empty.completion, 0)
  assert.equal(byName.Miss.completion, 5)
})

test('completion only adds a column to scaled CSV and validates its weight', () => {
  const fixture = createFixture()
  try {
    seedScores(fixture)
    const request = {
      sourceKey: fixture.competition.id,
      groupName: 'Final',
      view: 'SCALED',
      scaleRatio: 70,
      includePenalty: true
    }
    const csv = (options) => strFromU8(fixture.exports.buildReport({ ...request, ...options }).data)
    assert.doesNotMatch(csv({}), /Completion/)
    const weighted = csv({ completionRatio: 12.5 })
    assert.match(weighted, /Completion,Major Penalty,Final Score/)
    assert.match(weighted, /1,"Alice, Jr",70\.00,70\.00,11\.46,2,79\.46/)
    assert.equal(csv({ view: 'RAW', completionRatio: 10 }), csv({ view: 'RAW' }))
    for (const completionRatio of [0, -1, 101, NaN, Infinity, '10', null]) {
      assert.throws(() => csv({ completionRatio }), /EXPORT_REQUEST_INVALID/)
    }
  } finally {
    fixture.database.close()
  }
})

test('scaled reports break penalty ties upward and count missing dual scores as zero', () => {
  const group = {
    name: 'Final',
    players: ['Alice', 'Bob'],
    refCount: 3,
    referees: [1, 2, 3].map((index) => ({ index, mode: 'DUAL' }))
  }
  const scores = {
    Final: {
      Alice: { 1: { total: 10, penalty: 4 }, 2: { total: 20, penalty: 2 } },
      Bob: { 1: { total: 10, penalty: 3 } }
    }
  }
  const options = { scaleRatio: 82.5, includePenalty: true }
  const [alice, bob] = scaledReportRows(group, scores, options)
  assert.equal(alice.finalScore, 51)
  assert.equal(bob.finalScore, 27.5)
  const [unpenalized] = scaledReportRows(group, scores, { ...options, includePenalty: false })
  assert.equal(unpenalized.finalScore, 55)
})

test('both CSV views use the latest saved score when two events have the same timestamp', () => {
  const { database, competition, exports } = createFixture()
  try {
    const request = {
      sourceKey: competition.id,
      groupName: 'Final',
      scaleRatio: 82.5,
      includePenalty: true
    }
    for (const [eventId, total, penalty] of [
      ['z-first', 8, 1],
      ['a-last', 12, 3]
    ]) {
      appendEvent(database, competition.id, {
        groupName: request.groupName,
        contestantName: 'Bob',
        refereeIndex: 2,
        eventId,
        systemTime: '2026-12-27T10:00:00.000Z',
        deviceTimestampMs: 100,
        totalPlus: total,
        totalMinus: 0,
        currentTotal: total,
        majorPenalty: penalty
      })
    }
    assert.equal(database.getReport(competition.id).scores.Final.Bob[2].total, 12)
    const csv = (view) => strFromU8(exports.buildReport({ ...request, view }).data)
    assert.match(csv('RAW'), /Bob,-,12 \(\+12\/-0\/-3\),6\.00/)
    assert.match(csv('SCALED'), /1,Bob,0\.00,82\.50,3,38\.25/)
  } finally {
    database.close()
  }
})

test('reads and exports only the selected stage when group and player names repeat', () => {
  const { database, competition, exports } = createFixture()
  try {
    const sourceKey = competition.id
    const otherCompetition = database.createCompetition({ name: 'Other event', mode: 'TOURNAMENT' })
    const foreignStage = database.listStages(otherCompetition.id)[0]
    const groupName = 'Final'
    const contestantName = 'Alice, Jr'
    const { id: stageId } = database.createStage(sourceKey, {
      name: 'Second stage',
      attempts: 1,
      groups: [
        {
          name: groupName,
          refCount: 1,
          players: [contestantName],
          referees: [
            {
              index: 1,
              name: 'Final Judge',
              mode: 'SINGLE',
              primaryDeviceId: 'device-1',
              secondaryDeviceId: ''
            }
          ]
        }
      ]
    })
    assert.deepEqual(database.getReport(sourceKey, stageId).scores, {})
    appendEvent(database, sourceKey, {
      stageId,
      groupName,
      contestantName,
      refereeIndex: 1,
      eventId: 'second-stage-score',
      systemTime: '2026-12-27T10:00:00.000Z',
      deviceTimestampMs: 100,
      totalPlus: 27,
      totalMinus: 0,
      currentTotal: 27,
      majorPenalty: 0
    })

    const report = database.getReport(sourceKey, stageId)
    assert.deepEqual(
      report.config.groups.map(({ name }) => name),
      [groupName]
    )
    assert.equal(report.config.groups[0].referees[0].name, 'Final Judge')
    assert.equal(report.scores[groupName][contestantName][1].total, 27)
    assert.deepEqual(database.getReport(sourceKey).scores, {})
    assert.equal(database.getReport(sourceKey, foreignStage.id), null)
    assert.equal(database.getCompetitionExportSnapshot(sourceKey, foreignStage.id), null)

    const csv = exports.buildReport({
      sourceKey,
      stageId,
      groupName,
      view: 'RAW',
      scaleRatio: 60,
      includePenalty: true
    })
    assert.match(strFromU8(csv.data), /Final Judge/)
    assert.match(strFromU8(csv.data), /"Alice, Jr",27/)
    assert.doesNotMatch(strFromU8(csv.data), /Bob/)

    const detailRequest = {
      scope: { sourceKey, stageId, groupNames: [groupName], contestantNames: [contestantName] },
      includeCsv: true,
      includeSrt: true,
      srtMode: 'TOTAL'
    }
    const details = exports.buildDetails(detailRequest)
    assert.throws(
      () => exports.buildDetails({ ...detailRequest, includeCsv: false }),
      /EXPORT_NO_DATA/
    )
    const logs = Object.values(unzipSync(details.data))
    assert.equal(logs.length, 1)
    assert.match(strFromU8(logs[0]), /0\.000,27,0,27,0/)
  } finally {
    database.close()
  }
})

test('keeps SRT timing on aligned media timestamps and rejects empty detail scopes', () => {
  const events = [
    {
      eventId: 'one',
      systemTime: '2026-07-18T10:00:00.000Z',
      totalPlus: 1,
      totalMinus: 0,
      currentTotal: 1,
      majorPenalty: 0,
      mediaBindingVersionId: 'version-1',
      mediaProvider: 'youtube',
      mediaId: 'dQw4w9WgXcQ',
      mediaSegment: '',
      mediaTimeMs: 1000,
      mediaSyncStatus: 'aligned'
    },
    {
      eventId: 'two',
      systemTime: '2026-07-18T10:00:00.250Z',
      totalPlus: 2,
      totalMinus: 0,
      currentTotal: 2,
      majorPenalty: 0,
      mediaBindingVersionId: 'version-1',
      mediaProvider: 'youtube',
      mediaId: 'dQw4w9WgXcQ',
      mediaSegment: '',
      mediaTimeMs: 1250,
      mediaSyncStatus: 'aligned'
    }
  ]
  assert.match(buildSrt(events, 'TOTAL'), /00:00:01,000 --> 00:00:01,250/)
  assert.match(buildLogCsv(events), /0\.250,2,0,2,0/)

  const fixture = createFixture()
  try {
    const emptyReport = strFromU8(
      fixture.exports.buildReport({
        sourceKey: fixture.competition.id,
        groupName: 'Final',
        view: 'RAW',
        scaleRatio: 60,
        includePenalty: true
      }).data
    )
    assert.match(emptyReport, /Bob,-,-,0\.00/)
    assert.throws(
      () =>
        fixture.exports.buildDetails({
          scope: {
            sourceKey: fixture.competition.id,
            groupNames: ['Final'],
            contestantNames: ['Bob']
          },
          includeCsv: true,
          includeSrt: false,
          srtMode: 'TOTAL'
        }),
      /EXPORT_NO_DATA/
    )
  } finally {
    fixture.database.close()
  }
})

test('maps permission, disk and generic file failures to stable export errors', async () => {
  const artifact = { fileName: 'scores.csv', mimeType: 'text/csv', data: new Uint8Array([1]) }
  for (const [fileCode, exportCode] of [
    ['EACCES', 'EXPORT_PERMISSION_DENIED'],
    ['ENOSPC', 'EXPORT_DISK_FULL'],
    ['EIO', 'EXPORT_WRITE_FAILED']
  ]) {
    const service = new ExportService(
      { getSnapshot: () => null },
      {
        write: async () => {
          throw Object.assign(new Error(fileCode), { code: fileCode })
        }
      }
    )
    await assert.rejects(service.writeArtifact(artifact, 'C:\\exports\\scores.csv'), {
      message: exportCode
    })
  }
})
