import type { CompetitionGroupConfig, CompetitionRefereeConfig } from './contracts/competition.mts'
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
function standardPenalty(penalties: number[]): number {
  const counts = new Map<number, number>()
  let bestCount = 0
  let result = 0
  for (const penalty of penalties) {
    const count = (counts.get(penalty) ?? 0) + 1
    counts.set(penalty, count)
    if (count > bestCount || (count === bestCount && penalty > result)) {
      bestCount = count
      result = penalty
    }
  }
  return result
}

export function scaledReportRows(
  group: CompetitionGroupConfig,
  scores: ReportResult['scores'],
  scaleRatio: number,
  includePenalty: boolean
) {
  return scaleScoreRows(scoreRows(group, scores), group, scaleRatio, includePenalty)
}

export function scaleScoreRows(
  rows: ScoreRow[],
  group: {
    refCount: number
    referees: Array<Pick<CompetitionRefereeConfig, 'index' | 'mode'>>
  },
  scaleRatio: number,
  includePenalty: boolean
) {
  const maxima = Array<number>(group.refCount).fill(0)
  for (const row of rows) {
    row.scores.forEach((score, index) => {
      maxima[index] = Math.max(maxima[index], score?.total ?? 0)
    })
  }
  const dual = group.referees.filter(({ mode }) => mode === 'DUAL')
  return rows
    .map(({ player, scores }) => {
      const scaledScores = scores.map((score, index) =>
        maxima[index] > 0 ? ((score?.total ?? 0) / maxima[index]) * scaleRatio : 0
      )
      const penalty = includePenalty
        ? standardPenalty(dual.map(({ index }) => scores[index - 1]?.penalty ?? 0))
        : 0
      const average = scaledScores.reduce((sum, score) => sum + score, 0) / group.refCount
      return { player, scaledScores, penalty, finalScore: average - penalty }
    })
    .sort((a, b) => b.finalScore - a.finalScore)
}
