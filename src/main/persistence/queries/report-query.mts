import type { CompetitionConfig } from '../../../shared/contracts/competition.mts'
import type { CompetitionRepository } from '../repositories/competition-repository.mts'
import type { SqliteConnection } from '../sqlite/connection.mts'
import { filterResultRoster } from '../sqlite/stage-graph.mts'

export interface CompetitionReport {
  status: 'ok'
  config: CompetitionConfig
  scores: Record<
    string,
    Record<string, Record<number, { total: number; plus: number; minus: number; penalty: number }>>
  >
}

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

  get(sourceKey: string, stageId?: string): CompetitionReport | null {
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
    const scores: CompetitionReport['scores'] = {}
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
