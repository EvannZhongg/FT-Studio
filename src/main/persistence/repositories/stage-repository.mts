import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  DEFAULT_GROUP_SETTINGS,
  normalizeGroupSettings,
  sameGroupSettings
} from '../../../shared/group-settings.mts'
import type {
  CompetitionStageConfig,
  CompetitionStatus,
  StageConfigInput,
  StageStatus
} from '../../../shared/contracts/stage.mts'
import type { SqliteConnection } from '../sqlite/connection.mts'
import { stableDatabaseId } from '../sqlite/ids.mts'
import { groupSettingValues, readStageGroups, replaceStageGraph } from '../sqlite/stage-graph.mts'

interface StageRow {
  id: string
  competition_id: string
  competition_status: CompetitionStatus
  name: string
  position: number
  status: StageStatus
  attempts: number
  group_defaults: string
}

export class StageRepository {
  private readonly connection: SqliteConnection

  constructor(connection: SqliteConnection) {
    this.connection = connection
  }

  list(competitionId: string): CompetitionStageConfig[] {
    const database = this.connection.requireDatabase()
    this.requireCompetitionStatus(database, competitionId)
    return this.stageRows(database, competitionId).map((row) => this.toConfig(database, row))
  }

  create(competitionId: string, input: StageConfigInput): CompetitionStageConfig {
    const database = this.connection.requireDatabase()
    this.assertCompetitionDraft(database, competitionId)
    this.assertUniqueName(database, competitionId, input.name)
    const row = database
      .prepare(
        'SELECT COALESCE(MAX(position), -1) + 1 AS position FROM stages WHERE competition_id = ?'
      )
      .get(competitionId) as { position: number }
    const stageId = randomUUID()
    database.exec('BEGIN IMMEDIATE')
    try {
      database
        .prepare(
          `
          INSERT INTO stages (id, competition_id, name, position, status, attempts, group_defaults)
          VALUES (?, ?, ?, ?, 'draft', ?, ?)
        `
        )
        .run(
          stageId,
          competitionId,
          input.name,
          Number(row.position),
          input.attempts,
          JSON.stringify(input.groupDefaults ?? DEFAULT_GROUP_SETTINGS)
        )
      replaceStageGraph(database, competitionId, stageId, input.attempts, input.groups)
      this.touchCompetition(database, competitionId)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return this.requireConfig(stageId)
  }

  update(stageId: string, input: StageConfigInput): CompetitionStageConfig {
    const database = this.connection.requireDatabase()
    database.exec('BEGIN IMMEDIATE')
    try {
      const stage = this.requireStage(database, stageId)
      if (stage.competition_status === 'draft' && stage.status === 'draft') {
        if (this.countEvents(database, stageId) > 0) throw new Error('STAGE_STRUCTURE_LOCKED')
        this.assertUniqueName(database, stage.competition_id, input.name, stageId)
        replaceStageGraph(database, stage.competition_id, stageId, input.attempts, input.groups)
      } else {
        this.updateGroupSettings(database, stage, input)
      }
      database
        .prepare('UPDATE stages SET name = ?, attempts = ?, group_defaults = ? WHERE id = ?')
        .run(
          input.name,
          input.attempts,
          input.groupDefaults ? JSON.stringify(input.groupDefaults) : stage.group_defaults,
          stageId
        )
      this.touchCompetition(database, stage.competition_id)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return this.requireConfig(stageId)
  }

  private updateGroupSettings(
    database: DatabaseSync,
    stage: StageRow,
    input: StageConfigInput
  ): void {
    const storedGroups = readStageGroups(database, stage.id)
    if (
      stage.competition_status !== 'active' ||
      stage.status === 'completed' ||
      stage.name !== input.name ||
      stage.attempts !== input.attempts ||
      storedGroups.length !== input.groups.length
    )
      throw new Error('STAGE_STRUCTURE_LOCKED')

    for (const [index, group] of input.groups.entries()) {
      const stored = storedGroups[index]
      const expectedReferees = stored.referees.filter(({ index }) => index <= group.refCount)
      if (
        group.name !== stored.name ||
        group.refereeBindingsCleared !== stored.refereeBindingsCleared ||
        JSON.stringify(group.players) !== JSON.stringify(stored.players) ||
        JSON.stringify(group.referees) !== JSON.stringify(expectedReferees)
      )
        throw new Error('STAGE_STRUCTURE_LOCKED')
      if (sameGroupSettings(group, stored)) continue

      const result = database
        .prepare(
          `
        UPDATE competition_groups AS g
        SET referee_count = ?, scale_ratio = ?, penalty_enabled = ?, custom_fields = ?
        WHERE g.stage_id = ? AND g.name = ? AND (g.referee_count = ? OR NOT EXISTS (
          SELECT 1 FROM contestants p JOIN match_sessions m ON m.contestant_id = p.id
          WHERE p.group_id = g.id AND (m.status IN ('active', 'completed') OR EXISTS (
            SELECT 1 FROM score_events e WHERE e.match_session_id = m.id
          ))
        ))
      `
        )
        .run(...groupSettingValues(group), stage.id, group.name, group.refCount)
      if (Number(result.changes) !== 1) throw new Error('STAGE_GROUP_REFEREE_COUNT_LOCKED')
    }
  }

  reorder(competitionId: string, stageIds: string[]): CompetitionStageConfig[] {
    const database = this.connection.requireDatabase()
    this.assertCompetitionDraft(database, competitionId)
    const storedIds = this.stageRows(database, competitionId).map((stage) => stage.id)
    if (
      storedIds.length !== stageIds.length ||
      storedIds.some((stageId) => !stageIds.includes(stageId))
    ) {
      throw new Error('STAGE_ORDER_INVALID')
    }

    database.exec('BEGIN IMMEDIATE')
    try {
      database
        .prepare('UPDATE stages SET position = position + 1000 WHERE competition_id = ?')
        .run(competitionId)
      stageIds.forEach((stageId, position) => {
        database.prepare('UPDATE stages SET position = ? WHERE id = ?').run(position, stageId)
      })
      this.touchCompetition(database, competitionId)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return this.list(competitionId)
  }

  delete(stageId: string): boolean {
    const database = this.connection.requireDatabase()
    const stage = this.requireStage(database, stageId)
    if (stage.competition_status !== 'draft' || stage.status !== 'draft') {
      throw new Error('STAGE_STRUCTURE_LOCKED')
    }
    if (this.stageRows(database, stage.competition_id).length <= 1) {
      throw new Error('STAGE_LAST_REQUIRED')
    }
    if (this.countEvents(database, stageId) > 0) throw new Error('STAGE_STRUCTURE_LOCKED')

    database.exec('BEGIN IMMEDIATE')
    try {
      const result = database.prepare('DELETE FROM stages WHERE id = ?').run(stageId)
      this.compactPositions(database, stage.competition_id)
      this.touchCompetition(database, stage.competition_id)
      database.exec('COMMIT')
      return Number(result.changes) === 1
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  activate(stageId: string): CompetitionStageConfig {
    const database = this.connection.requireDatabase()
    const stage = this.requireStage(database, stageId)
    if (stage.status === 'active') return this.toConfig(database, stage)
    if (stage.status !== 'draft' || ['completed', 'archived'].includes(stage.competition_status)) {
      throw new Error('STAGE_STATE_CONFLICT')
    }
    const groupCount = database
      .prepare('SELECT COUNT(*) AS count FROM competition_groups WHERE stage_id = ?')
      .get(stageId) as { count: number }
    if (Number(groupCount.count) < 1) throw new Error('STAGE_EMPTY')
    const active = database
      .prepare("SELECT id FROM stages WHERE competition_id = ? AND status = 'active' AND id <> ?")
      .get(stage.competition_id, stageId)
    if (active) throw new Error('STAGE_ACTIVE_CONFLICT')

    database.exec('BEGIN IMMEDIATE')
    try {
      database.prepare("UPDATE stages SET status = 'active' WHERE id = ?").run(stageId)
      database
        .prepare("UPDATE competitions SET status = 'active', updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), stage.competition_id)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return this.requireConfig(stageId)
  }

  complete(stageId: string): CompetitionStageConfig {
    const database = this.connection.requireDatabase()
    const stage = this.requireStage(database, stageId)
    if (stage.status === 'completed') return this.toConfig(database, stage)
    if (stage.status !== 'active') throw new Error('STAGE_STATE_CONFLICT')
    const incomplete = database
      .prepare(
        `
        SELECT ms.id
        FROM match_sessions ms
        JOIN contestants p ON p.id = ms.contestant_id
        JOIN competition_groups g ON g.id = p.group_id
        WHERE g.stage_id = ? AND ms.status IN ('pending', 'active')
        LIMIT 1
      `
      )
      .get(stageId)
    if (incomplete) throw new Error('STAGE_SESSIONS_INCOMPLETE')

    database.exec('BEGIN IMMEDIATE')
    try {
      database.prepare("UPDATE stages SET status = 'completed' WHERE id = ?").run(stageId)
      const remaining = database
        .prepare("SELECT id FROM stages WHERE competition_id = ? AND status <> 'completed' LIMIT 1")
        .get(stage.competition_id)
      database
        .prepare('UPDATE competitions SET status = ?, updated_at = ? WHERE id = ?')
        .run(remaining ? 'active' : 'completed', new Date().toISOString(), stage.competition_id)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return this.requireConfig(stageId)
  }

  appendFreeContestant(
    stageId: string,
    groupName: string,
    contestantName: string
  ): CompetitionStageConfig {
    const database = this.connection.requireDatabase()
    const stage = this.requireStage(database, stageId)
    if (stage.status === 'completed' || stage.competition_status === 'completed' || stage.competition_status === 'archived') {
      throw new Error('STAGE_STATE_CONFLICT')
    }
    const competition = database
      .prepare('SELECT mode FROM competitions WHERE id = ?')
      .get(stage.competition_id) as { mode: string } | undefined
    if (competition?.mode !== 'FREE') throw new Error('FREE_CONTESTANT_APPEND_FORBIDDEN')

    const group = database
      .prepare('SELECT id FROM competition_groups WHERE stage_id = ? AND name = ? LIMIT 1')
      .get(stageId, groupName) as { id: string } | undefined
    if (!group) throw new Error('MATCH_CONTEXT_INVALID')
    const existing = database
      .prepare('SELECT id FROM contestants WHERE group_id = ? AND name = ? LIMIT 1')
      .get(group.id, contestantName)
    if (existing) return this.requireConfig(stageId)

    const positionRow = database
      .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS position FROM contestants WHERE group_id = ?')
      .get(group.id) as { position: number }
    const position = Number(positionRow.position)
    if (position >= 2000) throw new Error('COMPETITION_CONFIG_INVALID')
    const contestantId = stableDatabaseId(
      stage.competition_id,
      stageId,
      group.id,
      'contestant',
      String(position),
      contestantName
    )

    database.exec('BEGIN IMMEDIATE')
    try {
      database
        .prepare(
          `INSERT INTO contestants (id, group_id, name, position, status)
           VALUES (?, ?, ?, ?, 'pending')`
        )
        .run(contestantId, group.id, contestantName, position)
      for (let attempt = 1; attempt <= stage.attempts; attempt += 1) {
        database
          .prepare(
            `INSERT INTO match_sessions (id, contestant_id, attempt_number, status, rule_version)
             VALUES (?, ?, ?, 'pending', 'route-b-v1')`
          )
          .run(
            stableDatabaseId(stage.competition_id, stageId, contestantId, 'session', String(attempt)),
            contestantId,
            attempt
          )
      }
      this.touchCompetition(database, stage.competition_id)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return this.requireConfig(stageId)
  }

  private requireConfig(stageId: string): CompetitionStageConfig {
    const database = this.connection.requireDatabase()
    return this.toConfig(database, this.requireStage(database, stageId))
  }

  private toConfig(database: DatabaseSync, row: StageRow): CompetitionStageConfig {
    return {
      id: row.id,
      competitionId: row.competition_id,
      name: row.name,
      position: Number(row.position),
      status: row.status,
      attempts: Number(row.attempts),
      groupDefaults: normalizeGroupSettings(JSON.parse(row.group_defaults)),
      groups: readStageGroups(database, row.id)
    }
  }

  private stageRows(database: DatabaseSync, competitionId: string): StageRow[] {
    return database
      .prepare(
        `
        SELECT s.*, c.status AS competition_status
        FROM stages s
        JOIN competitions c ON c.id = s.competition_id
        WHERE s.competition_id = ?
        ORDER BY s.position
      `
      )
      .all(competitionId) as unknown as StageRow[]
  }

  private requireStage(database: DatabaseSync, stageId: string): StageRow {
    const row = database
      .prepare(
        `
        SELECT s.*, c.status AS competition_status
        FROM stages s JOIN competitions c ON c.id = s.competition_id
        WHERE s.id = ?
      `
      )
      .get(stageId) as unknown as StageRow | undefined
    if (!row) throw new Error('STAGE_NOT_FOUND')
    return row
  }

  private requireCompetitionStatus(
    database: DatabaseSync,
    competitionId: string
  ): CompetitionStatus {
    const row = database
      .prepare('SELECT status FROM competitions WHERE id = ?')
      .get(competitionId) as { status: CompetitionStatus } | undefined
    if (!row) throw new Error('COMPETITION_NOT_FOUND')
    return row.status
  }

  private assertCompetitionDraft(database: DatabaseSync, competitionId: string): void {
    if (this.requireCompetitionStatus(database, competitionId) !== 'draft') {
      throw new Error('STAGE_STRUCTURE_LOCKED')
    }
  }

  private assertUniqueName(
    database: DatabaseSync,
    competitionId: string,
    name: string,
    excludedStageId = ''
  ): void {
    const row = database
      .prepare('SELECT id FROM stages WHERE competition_id = ? AND name = ? AND id <> ?')
      .get(competitionId, name, excludedStageId)
    if (row) throw new Error('STAGE_NAME_DUPLICATE')
  }

  private countEvents(database: DatabaseSync, stageId: string): number {
    const row = database
      .prepare(
        `
        SELECT COUNT(*) AS count
        FROM score_events e
        JOIN match_sessions ms ON ms.id = e.match_session_id
        JOIN contestants p ON p.id = ms.contestant_id
        JOIN competition_groups g ON g.id = p.group_id
        WHERE g.stage_id = ?
      `
      )
      .get(stageId) as { count: number }
    return Number(row.count)
  }

  private compactPositions(database: DatabaseSync, competitionId: string): void {
    const ids = this.stageRows(database, competitionId).map((stage) => stage.id)
    database
      .prepare('UPDATE stages SET position = position + 1000 WHERE competition_id = ?')
      .run(competitionId)
    ids.forEach((id, position) => {
      database.prepare('UPDATE stages SET position = ? WHERE id = ?').run(position, id)
    })
  }

  private touchCompetition(database: DatabaseSync, competitionId: string): void {
    database
      .prepare('UPDATE competitions SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), competitionId)
  }
}
