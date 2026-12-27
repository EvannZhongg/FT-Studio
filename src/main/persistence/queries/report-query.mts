import type { MatchProgressContext } from '../repositories/match-progress-repository.mts'
import type { LiveRanking, ReportResult } from '../../../shared/ipc-contract'
import type { CompetitionRepository } from '../repositories/competition-repository.mts'
import type { SqliteConnection } from '../sqlite/connection.mts'
import { filterResultRoster } from '../sqlite/stage-graph.mts'

export type { ReportResult as CompetitionReport }

export class ReportQuery {
  private readonly connection: SqliteConnection
  private readonly competitions: Pick<CompetitionRepository, 'getStageConfig'>

  constructor(
    connection: SqliteConnection,
    competitions: Pick<CompetitionRepository, 'getStageConfig'>
  ) {
    this.connection = connection
    this.competitions = competitions
  }

  liveRanking(context: MatchProgressContext): LiveRanking | null {
    const database = this.connection.requireDatabase()
    const { sourceKey, stageId, groupName, attemptNumber, contestantName } = context
    const group = database
      .prepare(
        `SELECT g.id, g.referee_count AS refCount, g.scale_ratio AS scaleRatio,
          g.penalty_enabled AS penaltyEnabled
         FROM competition_groups g JOIN stages s ON s.id = g.stage_id
         WHERE s.competition_id = ? AND s.id = ? AND g.name = ?`
      )
      .get(sourceKey, stageId, groupName) as
      | { id: string; refCount: number; scaleRatio: number; penaltyEnabled: number }
      | undefined
    if (!group) return null

    // Keep zero-score starts. Only fetch the last committed value for each judge,
    // never the full event stream. The renderer supplies the active player's live scores.
    const values = database
      .prepare(
        `SELECT p.name, r.referee_index AS idx, e.current_total AS total, e.major_penalty AS penalty
         FROM contestants p
         JOIN match_sessions m ON m.contestant_id = p.id
         JOIN referees r ON r.group_id = p.group_id AND r.referee_index <= ?
         LEFT JOIN score_events e ON e.rowid = (
           SELECT rowid FROM score_events
           WHERE match_session_id = m.id AND referee_id = r.id ORDER BY rowid DESC LIMIT 1
         )
         WHERE p.group_id = ? AND m.attempt_number = ? AND m.status IN ('active', 'completed')
         ORDER BY m.started_at, (SELECT MIN(t.rowid) FROM match_session_transitions t
           WHERE t.match_session_id = m.id), p.position, r.referee_index`
      )
      .all(group.refCount, group.id, attemptNumber) as Array<{
      name: string
      idx: number
      total: number | null
      penalty: number | null
    }>
    const rows: LiveRanking['rows'] = []
    for (const { name, idx, total, penalty } of values) {
      let row = rows.at(-1)
      if (row?.player !== name) {
        row = { player: name, scores: Array(group.refCount).fill(null) }
        rows.push(row)
      }
      if (total !== null) row.scores[idx - 1] = { total, penalty: penalty ?? 0 }
    }
    if (!rows.some((row) => row.player === contestantName)) return null
    return {
      groupName,
      contestantName,
      refCount: group.refCount,
      scaleRatio: group.scaleRatio,
      penaltyEnabled: Boolean(group.penaltyEnabled),
      rows
    }
  }

  get(sourceKey: string, stageId?: string): ReportResult | null {
    const database = this.connection.requireDatabase()
    const stage = this.competitions.getStageConfig(sourceKey, stageId)
    if (!stage) return null
    const { config } = stage
    const rows = database.prepare(
        `
      SELECT * FROM (
        SELECT g.name AS group_name, p.name AS contestant_name,
          r.referee_index, e.current_total, e.total_plus, e.total_minus,
          e.major_penalty,
          ROW_NUMBER() OVER (
            PARTITION BY p.id, r.id
            ORDER BY e.rowid DESC
          ) AS row_position
        FROM competition_groups g
        JOIN contestants p ON p.group_id = g.id
        JOIN match_sessions ms ON ms.contestant_id = p.id
        JOIN score_events e ON e.match_session_id = ms.id
        JOIN referees r ON r.id = e.referee_id
        WHERE g.stage_id = ? AND ms.status NOT IN ('invalidated', 'skipped')
      ) WHERE row_position = 1
    `
      )
      .all(stage.stageId) as Array<Record<string, string | number>>
    const scores: ReportResult['scores'] = {}
    for (const row of rows) {
      const groupName = String(row.group_name)
      const contestantName = String(row.contestant_name)
      scores[groupName] ??= {}
      scores[groupName][contestantName] ??= {}
      scores[groupName][contestantName][Number(row.referee_index)] = {
        total: Number(row.current_total),
        plus: Number(row.total_plus),
        minus: Number(row.total_minus),
        penalty: Number(row.major_penalty)
      }
    }
    const groups = filterResultRoster(database, stage.stageId, config.groups)
    return { status: 'ok', config: { ...config, groups }, scores }
  }
}
