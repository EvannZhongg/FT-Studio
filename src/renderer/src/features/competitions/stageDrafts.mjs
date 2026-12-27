import {
  DEFAULT_GROUP_SETTINGS,
  customSettings,
  normalizeGroupSettings
} from '../../../../shared/group-settings.mts'

export function createGroupDraft(
  index = 0,
  mode = 'TOURNAMENT',
  defaults = DEFAULT_GROUP_SETTINGS
) {
  return {
    name: mode === 'FREE' && index === 0 ? 'Free Mode' : `Group ${index + 1}`,
    ...defaults,
    refCount: mode === 'FREE' ? 1 : defaults.refCount,
    rawPlayers: 'Player 1',
    players: ['Player 1'],
    referees: []
  }
}

function refereesWithinCount(referees, count) {
  return referees.filter(({ index }) => index <= count).map((referee) => ({ ...referee }))
}

export function createFreeModeStageInput(refCount = 1, existing = {}) {
  const count = Math.min(32, Math.max(1, Number(refCount) || 1))
  const players =
    Array.isArray(existing.players) && existing.players.length > 0
      ? existing.players.slice(0, 1)
      : ['Player 1']
  const referees = Array.isArray(existing.referees)
    ? refereesWithinCount(existing.referees, count)
    : []
  return {
    name: 'Main',
    attempts: 1,
    groups: [
      {
        name: 'Free Mode',
        ...DEFAULT_GROUP_SETTINGS,
        refCount: count,
        ...(existing.refereeBindingsCleared ? { refereeBindingsCleared: true } : {}),
        players,
        referees
      }
    ]
  }
}

export function toStageDraft(stage, mode = 'TOURNAMENT') {
  const groupDefaults = { ...DEFAULT_GROUP_SETTINGS, ...stage.groupDefaults }
  const groups = (stage.groups || []).map((group) => ({
    ...groupDefaults,
    ...group,
    ...customSettings(group.customSettings),
    referees: (group.referees || []).map((referee) => ({ ...referee })),
    players: [...(group.players || [])],
    rawPlayers: (group.players || []).join('\n')
  }))
  return {
    ...stage,
    groupDefaults,
    attempts: Number(stage.attempts) || 1,
    groups: groups.length > 0 ? groups : [createGroupDraft(0, mode, groupDefaults)]
  }
}

export function toStageInput(stage) {
  return {
    name: String(stage.name || '').trim(),
    attempts: Number(stage.attempts),
    groupDefaults: { ...stage.groupDefaults },
    groups: stage.groups.map((group) => ({
      name: String(group.name || '').trim(),
      ...normalizeGroupSettings(group),
      ...customSettings(group.customSettings),
      ...(group.refereeBindingsCleared ? { refereeBindingsCleared: true } : {}),
      players: String(group.rawPlayers || '')
        .split('\n')
        .map((player) => player.trim())
        .filter(Boolean),
      referees: refereesWithinCount(group.referees || [], Number(group.refCount))
    }))
  }
}

export function clampAttempt(attemptNumber, attempts) {
  const maximum = Math.max(1, Number(attempts) || 1)
  return Math.min(maximum, Math.max(1, Number(attemptNumber) || 1))
}
