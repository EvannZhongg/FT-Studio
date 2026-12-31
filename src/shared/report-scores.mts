import type { CompetitionGroupConfig } from './contracts/competition.mts'
import type { ReportScoringOptions } from './contracts/export.mts'
import type { ReportResult, ScoreRow } from './ipc-contract'

function scoreRows(group: CompetitionGroupConfig, scores: ReportResult['scores']) {
  const groupScores = scores[group.name]
  return group.players.map((player) => {
    const values = Array.from(
      { length: group.refCount },
      (_, index) => groupScores?.[player]?.[index + 1] ?? null
    )
    return { player, scores: values }
  })
}

export function rawReportRows(group: CompetitionGroupConfig, scores: ReportResult['scores']) {
  return scoreRows(group, scores).map(({ player, scores }) => {
    const average = scores.reduce((sum, score) => sum + (score?.total ?? 0), 0) / group.refCount
    return { player, scores, average }
  })
}

// A missing dual referee score counts as zero. Ties use the larger penalty.
export function standardPenalty(scores: ScoreRow['scores'], dual: number[]): number {
  if (!dual.length) return 0
  const counts = new Map<number, number>()
  let bestCount = 0
  let result = 0
  for (const index of dual) {
    const penalty = scores[index]?.penalty ?? 0
    const count = (counts.get(penalty) ?? 0) + 1
    counts.set(penalty, count)
    if (count > bestCount || (count === bestCount && penalty > result)) {
      bestCount = count
      result = penalty
    }
  }
  return result
}

export function scaleJudgeScore(total: number, maximum: number, ratio: number): number {
  return maximum > 0 ? (total / maximum) * ratio : 0
}

export function finalScaledScore(scaledScores: number[], penalty: number): number {
  return scaledScores.reduce((sum, score) => sum + score, 0) / scaledScores.length - penalty
}

// Give each judge equal weight, regardless of how many clicks they recorded.
function completionScore(
  scores: Array<{ plus: number; minus: number } | null>,
  ratio: number
): number {
  let rateSum = 0
  let count = 0
  for (const score of scores) {
    if (!score) continue
    const clicks = score.plus + score.minus
    if (clicks === 0) continue
    rateSum += score.plus / clicks
    count++
  }
  return count ? (rateSum / count) * ratio : 0
}

export function scaledReportRows(
  group: CompetitionGroupConfig,
  scores: ReportResult['scores'],
  { scaleRatio, includePenalty, completionRatio }: ReportScoringOptions
) {
  const rows = scoreRows(group, scores)
  const maxima = Array<number>(group.refCount).fill(0)
  for (const row of rows) {
    row.scores.forEach((score, index) => {
      maxima[index] = Math.max(maxima[index], score?.total ?? 0)
    })
  }
  const dual = includePenalty
    ? group.referees.filter(({ mode }) => mode === 'DUAL').map(({ index }) => index - 1)
    : []
  return rows
    .map(({ player, scores }) => {
      const scaledScores = scores.map((score, index) =>
        scaleJudgeScore(score?.total ?? 0, maxima[index], scaleRatio)
      )
      const penalty = standardPenalty(scores, dual)
      const completion =
        completionRatio === undefined ? 0 : completionScore(scores, completionRatio)
      const finalScore = finalScaledScore(scaledScores, penalty) + completion
      return { player, scaledScores, completion, penalty, finalScore }
    })
    .sort((a, b) => b.finalScore - a.finalScore)
}
