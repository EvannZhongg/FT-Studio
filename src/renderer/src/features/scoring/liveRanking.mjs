import {
  finalScaledScore,
  scaleJudgeScore,
  standardPenalty
} from '../../../../shared/report-scores.mts'

export const MAX_RANKING_SIZE = 20
export const RANKING_INTERVALS = [100, 250, 500, 1000]
export const DEFAULT_RANKING_INTERVAL = 250

export function rankingSize(input) {
  const size = Math.trunc(Number(input))
  return Number.isFinite(size) && input !== '' ? Math.min(MAX_RANKING_SIZE, Math.max(1, size)) : 10
}

function compare(a, b) {
  return b.score - a.score || a.order - b.order
}

// Only the current contestant can change within a snapshot. The other contestants
// remain sorted until a judge's maximum changes, even if the leader loses points.
function insertionIndex(others, current) {
  let left = 0
  let right = others.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (compare(others[mid], current) < 0) left = mid + 1
    else right = mid
  }
  return left
}

export function createLiveRanking(snapshot) {
  const { rows, refCount, contestantName, scaleRatio, penaltyEnabled } = snapshot
  const fixedMax = Array(refCount).fill(0)
  const maxima = Array(refCount)
  const current = {
    player: contestantName,
    order: rows.findIndex((r) => r.player === contestantName)
  }
  const others = []
  rows.forEach(({ player, scores }, order) => {
    if (order === current.order) return
    scores.forEach((score, index) => {
      fixedMax[index] = Math.max(fixedMax[index], score?.total ?? 0)
    })
    others.push({ player, order, scores, scaled: Array(refCount), penalty: 0 })
  })

  let dual = []
  const penalty = (scores) =>
    dual.length ? standardPenalty(dual.map((index) => scores[index]?.penalty ?? 0)) : 0

  return function update(liveReferees) {
    const live = Array.from({ length: refCount }, (_, i) => liveReferees[i + 1])
    const modes = []
    const changed = []
    live.forEach((score, i) => {
      if (penaltyEnabled && score?.mode === 'DUAL') modes.push(i)
      const next = Math.max(fixedMax[i], score?.total ?? 0)
      if (maxima[i] !== next) changed.push(i)
      maxima[i] = next
    })
    const modesChanged = dual.length !== modes.length || modes.some((i, j) => i !== dual[j])
    dual = modes
    if (changed.length || modesChanged) {
      for (const row of others) {
        for (const i of changed) {
          row.scaled[i] = scaleJudgeScore(row.scores[i]?.total ?? 0, maxima[i], scaleRatio)
        }
        if (modesChanged) row.penalty = penalty(row.scores)
        // Sum in report order to avoid floating-point drift after repeated lead changes.
        row.score = finalScaledScore(row.scaled, row.penalty)
      }
      others.sort(compare)
    }

    const scaled = live.map((score, i) => scaleJudgeScore(score?.total ?? 0, maxima[i], scaleRatio))
    current.score = finalScaledScore(scaled, penalty(live))
    const index = insertionIndex(others, current)
    // Retain enough leaders for any display size without copying the full roster.
    const result = others.slice(0, MAX_RANKING_SIZE - 1)
    result.splice(Math.min(index, result.length), 0, current)
    return result.map((row, i) => ({
      player: row.player,
      score: row.score,
      rank: row === current ? index + 1 : i + 1,
      current: row === current
    }))
  }
}

export function rankingLayout(ranking, size) {
  const limit = rankingSize(size)
  const current = ranking.find((row) => row.current)
  const detached = Boolean(current && current.rank >= limit)
  const rows = detached ? [...ranking.slice(0, limit - 1), current] : ranking.slice(0, limit)
  return { rows, detached }
}

export function ordinal(rank) {
  const teen = rank % 100 >= 11 && rank % 100 <= 13
  const suffix = teen ? 'th' : ['th', 'st', 'nd', 'rd'][rank % 10] || 'th'
  return String(rank) + suffix
}
