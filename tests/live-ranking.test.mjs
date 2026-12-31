import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, nextTick, reactive } from 'vue'
import { scaledReportRows } from '../src/shared/report-scores.mts'
import {
  ordinal,
  createLiveRanking,
  rankingSize,
  rankingLayout
} from '../src/renderer/src/features/scoring/liveRanking.mjs'
import { useLiveRanking } from '../src/renderer/src/features/scoring/useLiveRanking.mjs'

const rankContestants = (snapshot, live) => createLiveRanking(snapshot)(live)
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
  const update = createLiveRanking(initial)
  const result = () => update(live).map(({ player, score }) => [player, score])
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
    { scaleRatio: 80, includePenalty: true }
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
  const update = createLiveRanking(snapshot)
  const scores = (first, second) =>
    update({ 1: score(first), 2: score(second) }).map(({ player, score }) => [player, score])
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
  const update = createLiveRanking(snapshot)
  for (const [total, expected] of [
    [0, 12],
    [15, 11],
    [25, 10],
    [35, 9],
    [150, 1],
    [0, 12]
  ]) {
    const ranked = update({ 1: score(total) })
    const { rows: shown, detached } = rankingLayout(ranked, 10)
    assert.equal(detached, expected >= 10)
    assert.equal(shown.length, 10)
    assert.deepEqual(
      shown.filter((row) => row.current).map((row) => row.rank),
      [expected]
    )
    assert.equal(shown.at(-1).rank, Math.max(expected, 10))
    assert.equal(rankingLayout(ranked, 1).rows[0].rank, expected)
    assert.equal(rankingLayout(ranked, 20).rows.length, 12)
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
  const { ranking, error, movement } = scope.run(() =>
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
  t.mock.timers.tick(174)
  assert.equal(ranking.value[1].score, 20)
  t.mock.timers.tick(1)
  assert.equal(movement.value, 1)
  assert.deepEqual(
    ranking.value.map((row) => row.score),
    [80, 40]
  )
  assert.equal(pending.length, 2)
  const previous = ranking.value
  store.referees[1] = score(20, 5)
  store.referees[2] = { ...score(40), status: 'connecting' }
  await nextTick()
  t.mock.timers.tick(1600)
  assert.equal(ranking.value, previous)
  assert.equal(movement.value, 0)
  store.referees[1] = score(0)
  store.referees[2] = score(10)
  await nextTick()
  t.mock.timers.tick(250)
  assert.equal(movement.value, -1)
  store.referees[1] = score(30)
  await nextTick()
  store.referees = {}
  await nextTick()
  assert.equal(ranking.value[1].score, 0)
  assert.equal(movement.value, 0)
  store.referees[1] = score(15)
  await nextTick()
  store.currentContext = { groupName: 'Next', contestantName: 'B' }
  t.mock.timers.tick(500)
  assert.deepEqual(ranking.value, [])
  scope.stop()
  pending[2]({ ...initial, groupName: 'Next' })
  await nextTick()
  assert.deepEqual(ranking.value, [])
})

test('incremental updates match a full report even across changing maxima, ties and deductions', () => {
  for (const penaltyEnabled of [true, false]) {
    const referees = [1, 2, 3, 4].map((index) => ({ index, mode: index === 2 ? 'SINGLE' : 'DUAL' }))
    const players = Array.from({ length: 57 }, (_, i) => 'Player ' + i)
    const current = players[18]
    const rows = players.map((player, i) => ({
      player,
      scores: referees.map(({ index }) =>
        i % 13 === 0 ? null : score(((i * index) % 32) - 4, (i + index) % 4)
      )
    }))
    const group = {
      name: 'Final',
      referees,
      refCount: 4,
      scaleRatio: 63.5,
      penaltyEnabled,
      players
    }
    const update = createLiveRanking({ ...group, rows, contestantName: current })
    const scores = Object.fromEntries(
      rows.map(({ player, scores }) => [
        player,
        Object.fromEntries(scores.map((s, i) => [i + 1, s]))
      ])
    )
    for (let i = 0; i < 200; i++) {
      const live = Object.fromEntries(
        referees.map(({ index, mode }) => [
          index,
          { mode, total: i % 19 ? ((i * (index + 2)) % 41) - 6 : 0, penalty: i % (index + 1) }
        ])
      )
      scores[current] = live
      const options = { scaleRatio: group.scaleRatio, includePenalty: penaltyEnabled }
      const full = scaledReportRows(group, { Final: scores }, options)
      const expected = full
        .map(({ player, finalScore }, j) => ({
          player,
          rank: j + 1,
          score: finalScore,
          current: player === current
        }))
        .filter((row) => row.rank <= 19 || row.current)
      if (expected.length === 19) {
        expected.push({
          player: full[19].player,
          rank: 20,
          score: full[19].finalScore,
          current: false
        })
      }
      assert.deepEqual(update(live), expected)
    }
  }
})

test('unchanged maxima skip historical counts; a changed maximum scales only its column', () => {
  const reads = [0, 0]
  const counts = [10, 20].map((total, index) => ({
    get total() {
      reads[index]++
      return total
    },
    penalty: 0
  }))
  const update = createLiveRanking({
    ...initial,
    rows: [{ player: 'A', scores: counts }, initial.rows[1]]
  })
  update({})
  reads.fill(0)
  update({ 1: score(2), 2: score(9) })
  assert.deepEqual(reads, [0, 0])
  update({ 1: score(11), 2: score(9) })
  assert.deepEqual(reads, [1, 0])
  update({ 1: score(5), 2: score(9) })
  assert.deepEqual(reads, [2, 0])
  const tied = rankingLayout(update({ 1: score(10), 2: score(20) }), 2)
  assert.equal(tied.detached, true)
  assert.equal(tied.rows[0].score, tied.rows[1].score)
  assert.equal(tied.rows[1].current, true)
})

test('reset clears movement even at net zero and reuses the historical maxima', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let reads = 0
  const historical = {
    get total() {
      reads++
      return 10
    }
  }
  const snapshot = {
    ...initial,
    rows: [{ player: 'A', scores: [historical, score(20)] }, initial.rows[1]]
  }
  const store = reactive({
    matchStatus: { state: 'active' },
    currentContext: { groupName: 'Final', contestantName: 'B' },
    referees: { 1: score(20), 2: score(30) }
  })
  const scope = effectScope()
  const { movement, ranking } = scope.run(() => useLiveRanking(store, async () => snapshot))
  try {
    await nextTick()
    assert.equal(ranking.value[0].player, 'B')
    store.referees[1] = { ...score(0), plus: 5, minus: 5 }
    store.referees[2] = score(0)
    await nextTick()
    t.mock.timers.tick(250)
    assert.equal(movement.value, -1)
    reads = 0
    store.referees[1] = { ...score(0), plus: 0, minus: 0 }
    await nextTick()
    assert.equal(movement.value, 0)
    assert.equal(reads, 0)
  } finally {
    scope.stop()
  }
})

test('changing refresh rate flushes queued totals and stopping shows the last committed score', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = reactive({
    matchStatus: { state: 'active' },
    currentContext: { groupName: 'Final', contestantName: 'B' },
    referees: { 1: score(0), 2: score(0) },
    interval: 500
  })
  const scope = effectScope()
  const { ranking } = scope.run(() =>
    useLiveRanking(
      store,
      async () => initial,
      () => store.interval
    )
  )
  await nextTick()
  store.referees[1] = score(5)
  await nextTick()
  t.mock.timers.tick(400)
  assert.equal(ranking.value[1].score, 0)
  store.interval = 100
  await nextTick()
  assert.equal(ranking.value[1].score, 20)
  store.referees[1] = score(7)
  await nextTick()
  t.mock.timers.tick(100)
  assert.equal(ranking.value[1].score, 28)
  store.referees[2] = score(10)
  await nextTick()
  store.matchStatus.state = 'stopping'
  await nextTick()
  assert.equal(ranking.value[1].score, 48)
  scope.stop()
})
