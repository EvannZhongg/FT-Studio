import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  AttemptContext,
  AttemptExit,
  AttemptReentry,
  AttemptStatus,
  CompetitionProgress,
  GroupAttempt
} from '../../../shared/contracts/stage.mts'
import type { RefereeScore } from '../../domain/scoring.mts'
import type { CompetitionRefereeConfig } from '../../../shared/contracts/competition.mts'
import type { SqliteConnection } from '../sqlite/connection.mts'
import { MatchRepository } from './match-repository.mts'
import { saveGroupReferees } from '../sqlite/stage-graph.mts'

export interface MatchProgressContext extends AttemptContext {
  sourceKey: string
}

interface SessionRow {
  competition_id: string
  competition_status: string
  stage_id: string
  stage_status: string
  contestant_id: string
  match_session_id: string
  match_status: AttemptStatus
}

export class MatchProgressRepository {
  private readonly connection: SqliteConnection

  constructor(connection: SqliteConnection) {
    this.connection = connection
  }

  private transaction<T>(run: (database: DatabaseSync) => T): T {
    const database = this.connection.requireDatabase()
    database.exec('BEGIN IMMEDIATE')
    try {
      const result = run(database)
      database.exec('COMMIT')
      return result
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  private requireActiveSession(database: DatabaseSync, context: MatchProgressContext): SessionRow {
    const session = this.requireSession(database, context)
    if (
      session.match_status !== 'active' ||
      session.stage_status !== 'active' ||
      session.competition_status !== 'active'
    )
      throw new Error('MATCH_STATE_CONFLICT')
    return session
  }

  resetScores(context: MatchProgressContext, occurredAt: string) {
    return this.transaction((database) => {
      const { match_session_id } = this.requireActiveSession(database, context)
      MatchRepository.appendResetEvents(database, match_session_id, occurredAt)
      return this.sessionScores(database, match_session_id)
    })
  }

  activate(
    context: MatchProgressContext,
    occurredAt: string,
    referees?: CompetitionRefereeConfig[],
    saveDeviceBindings = true,
    reentry?: AttemptReentry
  ) {
    return this.transaction((database) => {
      const session = this.requireSession(database, context)
      this.activateSession(database, session, occurredAt, 'start', reentry)
      if (referees) this.writeBindings(database, context, referees, saveDeviceBindings)
      return this.sessionScores(database, session.match_session_id)
    })
  }

  saveLiveBindings(context: MatchProgressContext, referees: CompetitionRefereeConfig[]): void {
    return this.transaction((database) => {
      this.requireActiveSession(database, context)
      this.writeBindings(database, context, referees, true)
    })
  }

  private writeBindings(
    database: DatabaseSync,
    context: MatchProgressContext,
    referees: CompetitionRefereeConfig[],
    saveDeviceBindings: boolean
  ): void {
    saveGroupReferees(
      database,
      context.sourceKey,
      context.stageId,
      context.groupName,
      referees,
      saveDeviceBindings
    )
    if (
      referees.some(
        ({ primaryDeviceId, secondaryDeviceId }) => primaryDeviceId || secondaryDeviceId
      )
    ) {
      database
        .prepare(
          `
        INSERT INTO competition_referee_defaults (competition_id, referees_json) VALUES (?, ?)
        ON CONFLICT(competition_id) DO UPDATE SET referees_json = excluded.referees_json
      `
        )
        .run(context.sourceKey, JSON.stringify(referees))
    }
  }

  transition(
    current: MatchProgressContext,
    next: MatchProgressContext,
    disposition: Exclude<AttemptExit, 'invalidate'>,
    occurredAt: string,
    nextReferees?: CompetitionRefereeConfig[],
    reentry?: AttemptReentry
  ) {
    return this.transaction((database) => {
      const currentSession = this.requireSession(database, current)
      const nextSession = this.requireSession(database, next)
      if (
        currentSession.competition_id !== nextSession.competition_id ||
        currentSession.stage_id !== nextSession.stage_id ||
        current.attemptNumber !== next.attemptNumber ||
        currentSession.match_session_id === nextSession.match_session_id
      ) {
        throw new Error('MATCH_CONTEXT_TRANSITION_INVALID')
      }
      if (current.groupName !== next.groupName) {
        if (
          !nextReferees ||
          disposition !== 'complete' ||
          !['pending', 'active'].includes(nextSession.match_status)
        ) {
          throw new Error('MATCH_CONTEXT_TRANSITION_INVALID')
        }
        const unfinished = database
          .prepare(
            `
          SELECT 1 FROM match_sessions m
          JOIN contestants p ON p.id = m.contestant_id
          JOIN competition_groups g ON g.id = p.group_id
          WHERE g.stage_id = ? AND g.name = ? AND m.attempt_number = ?
            AND m.id <> ? AND m.status IN ('pending','active') LIMIT 1
        `
          )
          .get(
            current.stageId,
            current.groupName,
            current.attemptNumber,
            currentSession.match_session_id
          )
        if (unfinished) throw new Error('MATCH_GROUP_INCOMPLETE')
        saveGroupReferees(
          database,
          next.sourceKey,
          next.stageId,
          next.groupName,
          nextReferees,
          false
        )
      }
      this.finishSession(database, currentSession, disposition, occurredAt)
      this.activateSession(database, nextSession, occurredAt, 'context_switch', reentry)
      return this.sessionScores(database, nextSession.match_session_id)
    })
  }

  finish(context: MatchProgressContext, disposition: AttemptExit, occurredAt: string): void {
    return this.transaction((database) => {
      this.finishSession(database, this.requireSession(database, context), disposition, occurredAt)
    })
  }

  getProgress(sourceKey: string): CompetitionProgress {
    const database = this.connection.requireDatabase()
    const rows = database
      .prepare(
        `
      SELECT s.id AS stageId, g.name AS groupName, m.attempt_number AS attemptNumber,
        p.name, m.status, m.id = c.resume_session_id AS isLast,
        EXISTS (SELECT 1 FROM score_events e WHERE e.match_session_id = m.id) AS hasScore
      FROM competitions c
      JOIN stages s ON s.competition_id = c.id
      JOIN competition_groups g ON g.stage_id = s.id
      JOIN contestants p ON p.group_id = g.id
      JOIN match_sessions m ON m.contestant_id = p.id
      WHERE c.id = ?
      ORDER BY s.position, m.attempt_number, g.position, p.position
    `
      )
      .all(sourceKey) as unknown as Array<
      Omit<AttemptContext, 'contestantName'> & {
        name: string
        status: AttemptStatus
        isLast: number
        hasScore: number
      }
    >
    const attempts: GroupAttempt[] = []
    let lastContext: AttemptContext | null = null
    for (const { stageId, groupName, attemptNumber, name, status, isLast, hasScore } of rows) {
      let group = attempts.at(-1)
      if (
        group?.stageId !== stageId ||
        group.groupName !== groupName ||
        group.attemptNumber !== attemptNumber
      ) {
        group = { stageId, groupName, attemptNumber, contestants: [] }
        attempts.push(group)
      }
      group.contestants.push({ name, status, hasScore: Boolean(hasScore) })
      if (isLast) lastContext = { stageId, groupName, attemptNumber, contestantName: name }
    }
    const defaults = database
      .prepare('SELECT referees_json FROM competition_referee_defaults WHERE competition_id = ?')
      .get(sourceKey) as { referees_json: string } | undefined
    return {
      lastContext,
      attempts,
      ...(defaults
        ? { refereeDefaults: JSON.parse(defaults.referees_json) as CompetitionRefereeConfig[] }
        : {})
    }
  }

  readScores(
    context: MatchProgressContext
  ): Array<RefereeScore & { index: number; savedAt: string }> {
    const database = this.connection.requireDatabase()
    const session = this.requireSession(database, context)
    return this.sessionScores(database, session.match_session_id)
  }

  private sessionScores(database: DatabaseSync, matchSessionId: string) {
    return database
      .prepare(
        `
      SELECT r.referee_index AS "index", e.total_plus AS plus, e.total_minus AS minus,
        e.current_total AS total, e.major_penalty AS penalty, e.system_time AS savedAt
      FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY referee_id ORDER BY rowid DESC) AS latest
        FROM score_events WHERE match_session_id = ?) e
      JOIN referees r ON r.id = e.referee_id
      WHERE e.latest = 1
    `
      )
      .all(matchSessionId) as unknown as Array<RefereeScore & { index: number; savedAt: string }>
  }

  private activateSession(
    database: DatabaseSync,
    session: SessionRow,
    occurredAt: string,
    reason: string,
    reentry?: AttemptReentry
  ): void {
    const allowed =
      reentry === undefined
        ? ['pending', 'active', 'skipped'].includes(session.match_status)
        : (reentry === 'resume' || reentry === 'restart') &&
          ['active', 'completed'].includes(session.match_status)
    if (
      !allowed ||
      ['completed', 'archived'].includes(session.competition_status) ||
      session.stage_status === 'completed'
    ) {
      throw new Error('MATCH_STATE_CONFLICT')
    }
    const competingStage = database
      .prepare(
        "SELECT id FROM stages WHERE competition_id = ? AND status = 'active' AND id <> ? LIMIT 1"
      )
      .get(session.competition_id, session.stage_id)
    if (competingStage) throw new Error('MATCH_STAGE_CONFLICT')

    database
      .prepare("UPDATE stages SET status = 'active' WHERE id = ? AND status = 'draft'")
      .run(session.stage_id)
    database
      .prepare(
        "UPDATE competitions SET status = 'active', updated_at = ?, resume_session_id = ? WHERE id = ?"
      )
      .run(occurredAt, session.match_session_id, session.competition_id)
    if (reentry === 'restart') {
      MatchRepository.appendResetEvents(database, session.match_session_id, occurredAt)
    }
    if (session.match_status === 'active' && !reentry) return
    database
      .prepare(
        `
        UPDATE match_sessions
        SET status = 'active', started_at = COALESCE(started_at, ?), completed_at = NULL
        WHERE id = ?
      `
      )
      .run(occurredAt, session.match_session_id)
    database
      .prepare("UPDATE contestants SET status = 'active' WHERE id = ?")
      .run(session.contestant_id)
    this.recordTransition(
      database,
      session.match_session_id,
      session.match_status,
      'active',
      reentry ?? reason,
      occurredAt
    )
  }

  private finishSession(
    database: DatabaseSync,
    session: SessionRow,
    disposition: AttemptExit,
    occurredAt: string
  ): void {
    if (session.match_status !== 'active') throw new Error('MATCH_STATE_CONFLICT')
    if (disposition === 'pause') return
    if (
      disposition === 'skip' &&
      database
        .prepare('SELECT 1 FROM score_events WHERE match_session_id = ? LIMIT 1')
        .get(session.match_session_id)
    )
      throw new Error('MATCH_SKIP_HAS_SCORE')
    const status = { complete: 'completed', skip: 'skipped', invalidate: 'invalidated' }[
      disposition
    ]
    database
      .prepare(
        `
      UPDATE match_sessions SET status = ?, completed_at = ?, invalidated_at = ? WHERE id = ?
    `
      )
      .run(
        status,
        disposition !== 'invalidate' ? occurredAt : null,
        disposition === 'invalidate' ? occurredAt : null,
        session.match_session_id
      )
    this.recordTransition(
      database,
      session.match_session_id,
      session.match_status,
      status,
      disposition,
      occurredAt
    )
    this.updateContestantStatus(database, session.contestant_id)
  }

  private updateContestantStatus(database: DatabaseSync, contestantId: string): void {
    database
      .prepare(
        `
      UPDATE contestants SET status = (
        SELECT status FROM match_sessions WHERE contestant_id = contestants.id
        ORDER BY CASE status WHEN 'active' THEN 1 WHEN 'pending' THEN 2
          WHEN 'completed' THEN 3 WHEN 'skipped' THEN 4 ELSE 5 END LIMIT 1
      ) WHERE id = ?
    `
      )
      .run(contestantId)
  }

  private requireSession(database: DatabaseSync, context: MatchProgressContext): SessionRow {
    validateContext(context)
    const row = database
      .prepare(
        `
        SELECT c.id AS competition_id, c.status AS competition_status,
          s.id AS stage_id, s.status AS stage_status, p.id AS contestant_id,
          ms.id AS match_session_id, ms.status AS match_status
        FROM competitions c
        JOIN stages s ON s.competition_id = c.id
        JOIN competition_groups g ON g.stage_id = s.id
        JOIN contestants p ON p.group_id = g.id
        JOIN match_sessions ms ON ms.contestant_id = p.id AND ms.attempt_number = ?
        WHERE c.id = ? AND s.id = ? AND g.name = ? AND p.name = ?
        LIMIT 1
      `
      )
      .get(
        context.attemptNumber,
        context.sourceKey,
        context.stageId,
        context.groupName,
        context.contestantName
      ) as unknown as SessionRow | undefined
    if (!row) throw new Error('MATCH_CONTEXT_INVALID')
    return row
  }

  private recordTransition(
    database: DatabaseSync,
    matchSessionId: string,
    fromStatus: string,
    toStatus: string,
    reason: string,
    occurredAt: string
  ): void {
    database
      .prepare(
        `
        INSERT INTO match_session_transitions (
          id, match_session_id, from_status, to_status, reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `
      )
      .run(randomUUID(), matchSessionId, fromStatus, toStatus, reason, occurredAt)
  }
}

function validateContext(context: MatchProgressContext): void {
  if (
    !context ||
    typeof context.sourceKey !== 'string' ||
    !context.sourceKey ||
    typeof context.stageId !== 'string' ||
    !context.stageId ||
    typeof context.groupName !== 'string' ||
    !context.groupName ||
    typeof context.contestantName !== 'string' ||
    !context.contestantName ||
    !Number.isSafeInteger(context.attemptNumber) ||
    context.attemptNumber < 1 ||
    context.attemptNumber > 20
  ) {
    throw new Error('MATCH_CONTEXT_INVALID')
  }
}
