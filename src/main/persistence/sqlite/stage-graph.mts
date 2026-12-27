import type { DatabaseSync } from 'node:sqlite'
import { customSettings, normalizeGroupSettings } from '../../../shared/group-settings.mts'
import type {
  CompetitionGroupConfig,
  CompetitionRefereeConfig
} from '../../../shared/contracts/competition.mts'
import { stableDatabaseId } from './ids.mts'

export function readStageGroups(database: DatabaseSync, stageId: string): CompetitionGroupConfig[] {
  const groupRows = database
    .prepare(
      `
      SELECT g.id, g.name, g.referee_count, cleared.group_id IS NOT NULL AS bindings_cleared,
        g.scale_ratio, g.penalty_enabled, g.custom_fields
      FROM competition_groups g
      LEFT JOIN group_referee_bindings_cleared cleared ON cleared.group_id = g.id
      WHERE g.stage_id = ? ORDER BY g.position
    `
    )
    .all(stageId) as Array<{
    id: string
    name: string
    referee_count: number
    scale_ratio: number
    penalty_enabled: number
    custom_fields: string
    bindings_cleared: number
  }>
  return groupRows.map((group) => {
    const players = database
      .prepare('SELECT name FROM contestants WHERE group_id = ? ORDER BY position')
      .all(group.id) as Array<{ name: string }>
    const referees = database
      .prepare(
        `
        SELECT r.referee_index, r.name, r.mode,
          MAX(CASE WHEN db.role = 'primary' THEN db.device_id ELSE '' END) AS primary_device_id,
          MAX(CASE WHEN db.role = 'secondary' THEN db.device_id ELSE '' END) AS secondary_device_id
        FROM referees r
        LEFT JOIN device_bindings db ON db.referee_id = r.id
        WHERE r.group_id = ? AND r.referee_index <= ?
        GROUP BY r.id
        ORDER BY r.referee_index
      `
      )
      .all(group.id, group.referee_count) as Array<Record<string, string | number>>
    return {
      name: group.name,
      refCount: Number(group.referee_count),
      scaleRatio: group.scale_ratio,
      penaltyEnabled: Boolean(group.penalty_enabled),
      ...customSettings(JSON.parse(group.custom_fields)),
      players: players.map((player) => player.name),
      ...(group.bindings_cleared ? { refereeBindingsCleared: true as const } : {}),
      referees: referees.map((referee) => ({
        index: Number(referee.referee_index),
        name: String(referee.name),
        mode: referee.mode === 'DUAL' ? ('DUAL' as const) : ('SINGLE' as const),
        primaryDeviceId: String(referee.primary_device_id || ''),
        secondaryDeviceId: String(referee.secondary_device_id || '')
      }))
    }
  })
}

export function filterResultRoster(
  database: DatabaseSync,
  stageId: string,
  groups: CompetitionGroupConfig[]
): CompetitionGroupConfig[] {
  const excluded = new Map<string, Set<string>>()
  const rows = database
    .prepare(
      `
    SELECT g.name AS group_name, p.name AS contestant_name
    FROM competition_groups g JOIN contestants p ON p.group_id = g.id
    WHERE g.stage_id = ? AND NOT EXISTS (
      SELECT 1 FROM match_sessions m WHERE m.contestant_id = p.id
        AND m.status NOT IN ('skipped', 'invalidated')
    )
  `
    )
    .all(stageId) as Array<{ group_name: string; contestant_name: string }>
  for (const { group_name, contestant_name } of rows) {
    const names = excluded.get(group_name) || new Set<string>()
    names.add(contestant_name)
    excluded.set(group_name, names)
  }
  return groups.map((group) => ({
    ...group,
    players: group.players.filter((name) => !excluded.get(group.name)?.has(name))
  }))
}

export function groupSettingValues(group: CompetitionGroupConfig) {
  const { refCount, scaleRatio, penaltyEnabled } = normalizeGroupSettings(group)
  return [refCount, scaleRatio, Number(penaltyEnabled), JSON.stringify(group.customSettings ?? [])]
}

export function replaceStageGraph(
  database: DatabaseSync,
  competitionId: string,
  stageId: string,
  attempts: number,
  groups: CompetitionGroupConfig[]
): void {
  database.prepare('DELETE FROM competition_groups WHERE stage_id = ?').run(stageId)
  groups.forEach((group, groupPosition) => {
    const groupId = stableDatabaseId(
      competitionId,
      stageId,
      'group',
      String(groupPosition),
      group.name
    )
    database
      .prepare(
        `
        INSERT INTO competition_groups
          (id, stage_id, name, position, referee_count, scale_ratio, penalty_enabled, custom_fields)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(groupId, stageId, group.name, groupPosition, ...groupSettingValues(group))
    group.players.forEach((playerName, playerPosition) => {
      const contestantId = stableDatabaseId(
        competitionId,
        stageId,
        groupId,
        'contestant',
        String(playerPosition),
        playerName
      )
      database
        .prepare(
          `
          INSERT INTO contestants (id, group_id, name, position, status)
          VALUES (?, ?, ?, ?, 'pending')
        `
        )
        .run(contestantId, groupId, playerName, playerPosition)
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        database
          .prepare(
            `
            INSERT INTO match_sessions (id, contestant_id, attempt_number, status, rule_version)
            VALUES (?, ?, ?, 'pending', 'route-b-v1')
          `
          )
          .run(
            stableDatabaseId(competitionId, stageId, contestantId, 'session', String(attempt)),
            contestantId,
            attempt
          )
      }
    })
    group.referees.forEach((referee) => {
      const refereeId = stableDatabaseId(
        competitionId,
        stageId,
        groupId,
        'referee',
        String(referee.index)
      )
      database
        .prepare(
          `
          INSERT INTO referees (id, group_id, referee_index, name, mode)
          VALUES (?, ?, ?, ?, ?)
        `
        )
        .run(refereeId, groupId, referee.index, referee.name, referee.mode)
      writeDeviceBindings(database, competitionId, stageId, refereeId, referee)
    })
    if (group.refereeBindingsCleared) {
      database
        .prepare('INSERT INTO group_referee_bindings_cleared (group_id) VALUES (?)')
        .run(groupId)
    }
  })
}

export function updateStageBindings(
  database: DatabaseSync,
  competitionId: string,
  stageId: string,
  groups: CompetitionGroupConfig[]
): void {
  for (const group of groups) {
    const row = database
      .prepare('SELECT id FROM competition_groups WHERE stage_id = ? AND name = ? LIMIT 1')
      .get(stageId, group.name) as { id: string } | undefined
    if (!row) throw new Error('COMPETITION_STRUCTURE_LOCKED')
    for (const referee of group.referees) {
      const stored = database
        .prepare('SELECT id FROM referees WHERE group_id = ? AND referee_index = ?')
        .get(row.id, referee.index) as { id: string } | undefined
      if (!stored) throw new Error('COMPETITION_STRUCTURE_LOCKED')
      database.prepare('DELETE FROM device_bindings WHERE referee_id = ?').run(stored.id)
      writeDeviceBindings(database, competitionId, stageId, stored.id, referee)
    }
  }
}

function writeDeviceBindings(
  database: DatabaseSync,
  competitionId: string,
  stageId: string,
  refereeId: string,
  referee: CompetitionRefereeConfig
): void {
  for (const [role, deviceId] of [
    ['primary', referee.primaryDeviceId],
    ['secondary', referee.mode === 'DUAL' ? referee.secondaryDeviceId : '']
  ] as const) {
    if (!deviceId) continue
    const transport = deviceId.startsWith('usb:') || deviceId.startsWith('usbport:') ? 'USB' : 'BLE'
    database
      .prepare(
        `
        INSERT INTO device_bindings (id, referee_id, role, device_id, transport)
        VALUES (?, ?, ?, ?, ?)
      `
      )
      .run(
        stableDatabaseId(competitionId, stageId, refereeId, 'device', role),
        refereeId,
        role,
        deviceId,
        transport
      )
  }
}

export function saveGroupReferees(
  database: DatabaseSync,
  competitionId: string,
  stageId: string,
  groupName: string,
  referees: CompetitionRefereeConfig[],
  saveDeviceBindings: boolean
): void {
  const group = database
    .prepare('SELECT id, referee_count FROM competition_groups WHERE stage_id = ? AND name = ?')
    .get(stageId, groupName) as { id: string; referee_count: number } | undefined
  if (
    !group ||
    referees.length !== group.referee_count ||
    referees.some(({ index }) => index > group.referee_count)
  ) {
    throw new Error('MATCH_REFEREE_CONFIGURATION_INVALID')
  }
  for (const referee of referees) {
    const id = stableDatabaseId(competitionId, stageId, group.id, 'referee', String(referee.index))
    database
      .prepare(
        `
      INSERT INTO referees (id, group_id, referee_index, name, mode) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(group_id, referee_index) DO UPDATE SET name = excluded.name, mode = excluded.mode
    `
      )
      .run(id, group.id, referee.index, referee.name, referee.mode)
    if (saveDeviceBindings) {
      database.prepare('DELETE FROM device_bindings WHERE referee_id = ?').run(id)
      writeDeviceBindings(database, competitionId, stageId, id, referee)
    }
  }
  if (saveDeviceBindings) {
    database.prepare('DELETE FROM group_referee_bindings_cleared WHERE group_id = ?').run(group.id)
    if (
      !referees.some(
        ({ primaryDeviceId, secondaryDeviceId }) => primaryDeviceId || secondaryDeviceId
      )
    ) {
      database
        .prepare('INSERT INTO group_referee_bindings_cleared (group_id) VALUES (?)')
        .run(group.id)
    }
  }
}
