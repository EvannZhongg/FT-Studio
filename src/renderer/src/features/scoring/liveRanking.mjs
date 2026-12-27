import { scaleScoreRows } from '../../../../shared/report-scores.mts'

export const MAX_RANKING_SIZE = 20

export function rankingSize(input) {
  const size = Math.trunc(Number(input))
  return Number.isFinite(size) && input !== '' ? Math.min(MAX_RANKING_SIZE, Math.max(1, size)) : 10
}

export function rankContestants(snapshot, liveReferees) {
  const { rows, refCount, contestantName, scaleRatio, penaltyEnabled } = snapshot
  const referees = Array.from({ length: refCount }, (_, i) => ({
    index: i + 1,
    mode: liveReferees[i + 1]?.mode
  }))
  const liveScores = referees.map(({ index }) => liveReferees[index] ?? null)
  const updated = rows.map((row) =>
    row.player === contestantName ? { player: contestantName, scores: liveScores } : row
  )
  return scaleScoreRows(updated, { refCount, referees }, scaleRatio, penaltyEnabled).map(
    ({ player, finalScore }, index) => ({
      player,
      score: finalScore,
      rank: index + 1,
      current: player === contestantName
    })
  )
}

export function visibleRanking(ranking, size) {
  const limit = rankingSize(size)
  const current = ranking.find((row) => row.current)
  if (!current || current.rank <= limit) return ranking.slice(0, limit)
  return [...ranking.slice(0, limit - 1), current]
}

export function ordinal(rank) {
  const teen = rank % 100 >= 11 && rank % 100 <= 13
  const suffix = teen ? 'th' : ['th', 'st', 'nd', 'rd'][rank % 10] || 'th'
  return String(rank) + suffix
}
