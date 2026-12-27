import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, nextTick, reactive } from 'vue'
import { scaledReportRows } from '../src/shared/report-scores.mts'
import {
  ordinal,
  rankContestants,
  rankingSize,
  visibleRanking
} from '../src/renderer/src/features/scoring/liveRanking.mjs'
import { useLiveRanking } from '../src/renderer/src/features/scoring/useLiveRanking.mjs'

const score = (total, penalty = 0) => ({ total, penalty, mode: 'DUAL' })
const initial = {
  groupName: 'Final',
  contestantName: 'B',
  refCount: 2,
  scaleRatio: 80,
  penaltyEnabled: false,
  rows: [
    { player: 'A', scores: [score(10, 1), score(20, 2)] },
    { player: 'B', scores: [null, null] }
  ]
}

test('averages all judges, updates prior scores when maxima change and follows report penalties', () => {
  const first = { ...initial, contestantName: 'A', rows: initial.rows.slice(0, 1) }
  assert.deepEqual(rankContestants(first, {}), [{ player: 'A', rank: 1, score: 0, current: true }])
  assert.equal(rankContestants(first, { 1: score(3) })[0].score, 40)
  const live = { 1: score(0), 2: score(0) }
  const result = () => rankContestants(initial, live).map(({ player, score }) => [player, score])
  assert.deepEqual(result(), [
    ['A', 80],
    ['B', 0]
  ])
  live[1] = score(20, 2)
  live[2] = score(10, 3)
  assert.deepEqual(result(), [
    ['A', 60],
    ['B', 60]
  ])
  live[2] = score(40, 3)
  assert.deepEqual(result(), [
    ['B', 80],
    ['A', 40]
  ])

  const group = {
    ...initial,
    name: 'Final',
    players: ['A', 'B'],
    referees: [1, 2].map((index) => ({ index, mode: 'DUAL' }))
  }
  const report = scaledReportRows(
    group,
    { Final: { A: { 1: score(10, 1), 2: score(20, 2) }, B: live } },
    80,
    true
  )
  assert.deepEqual(
    rankContestants({ ...initial, penaltyEnabled: true }, live).map((row) => row.score),
    report.map((row) => row.finalScore)
  )
  assert.deepEqual(
    report.map((row) => row.finalScore),
    [77, 38]
  )
  live[1] = score(-5)
  live[2] = score(0)
  assert.deepEqual(result(), [
    ['A', 80],
    ['B', -20]
  ])
  assert.deepEqual(
    rankContestants(initial, {}).map((row) => row.score),
    [80, 0]
  )
})

test('the leader reaches the ratio only when leading every judge before penalties', () => {
  const snapshot = { ...initial, scaleRatio: 60 }
  const scores = (first, second) =>
    rankContestants(snapshot, { 1: score(first), 2: score(second) }).map(({ player, score }) => [
      player,
      score
    ])
  assert.deepEqual(scores(0, 0), [
    ['A', 60],
    ['B', 0]
  ])
  assert.deepEqual(scores(20, 15), [
    ['B', 52.5],
    ['A', 45]
  ])
  assert.deepEqual(scores(20, 25), [
    ['B', 60],
    ['A', 39]
  ])
  assert.deepEqual(scores(20, 15), [
    ['B', 52.5],
    ['A', 45]
  ])
})

test('reserves the final slot outside the leaders and restores a continuous top ten on entry', () => {
  const snapshot = {
    ...initial,
    refCount: 1,
    contestantName: 'P12',
    rows: Array.from({ length: 12 }, (_, i) => ({
      player: 'P' + (i + 1),
      scores: [score(110 - 10 * i)]
    }))
  }
  for (const [total, expected] of [
    [0, 12],
    [15, 11],
    [25, 10],
    [35, 9],
    [150, 1],
    [0, 12]
  ]) {
    const ranked = rankContestants(snapshot, { 1: score(total) })
    const shown = visibleRanking(ranked, 10)
    assert.equal(shown.length, 10)
    assert.deepEqual(
      shown.filter((row) => row.current).map((row) => row.rank),
      [expected]
    )
    assert.equal(shown.at(-1).rank, Math.max(expected, 10))
    assert.equal(visibleRanking(ranked, 1)[0].rank, expected)
    assert.equal(visibleRanking(ranked, 20).length, 12)
  }
  assert.deepEqual([0, 1, 2.9, 100, '', 'bad'].map(rankingSize), [1, 1, 2, 20, 10, 10])
  assert.deepEqual([1, 2, 3, 11, 12, 13, 21, 112].map(ordinal), [
    '1st',
    '2nd',
    '3rd',
    '11th',
    '12th',
    '13th',
    '21st',
    '112th'
  ])
})

test('coalesces bursts and rejects delayed reads and pending ticks across contestants', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = reactive({
    matchStatus: { state: 'active' },
    currentContext: { groupName: 'Final', contestantName: 'A' },
    referees: {}
  })
  const pending = []
  const scope = effectScope()
  const { ranking, error } = scope.run(() =>
    useLiveRanking(store, () => new Promise((resolve) => pending.push(resolve)))
  )
  store.currentContext = { groupName: 'Final', contestantName: 'B' }
  store.referees[1] = score(5)
  pending[1](initial)
  await nextTick()
  assert.equal(ranking.value[1].score, 20)
  pending[0]({ ...initial, contestantName: 'A' })
  await nextTick()
  assert.equal(error.value, false)
  assert.equal(ranking.value[1].current, true)
  store.referees[1] = score(11)
  await nextTick()
  t.mock.timers.tick(75)
  store.referees[2] = score(40)
  store.referees[1] = score(20)
  store.matchStatus = { state: 'active', persistence: 'saved' }
  await nextTick()
  assert.equal(ranking.value[1].score, 20)
  t.mock.timers.tick(25)
  assert.deepEqual(
    ranking.value.map((row) => row.score),
    [80, 40]
  )
  assert.equal(pending.length, 2)
  store.referees = {}
  await nextTick()
  store.currentContext = { groupName: 'Next', contestantName: 'B' }
  t.mock.timers.tick(100)
  assert.deepEqual(ranking.value, [])
  scope.stop()
  pending[2]({ ...initial, groupName: 'Next' })
  await nextTick()
  assert.deepEqual(ranking.value, [])
})
