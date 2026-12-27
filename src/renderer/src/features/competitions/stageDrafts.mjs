export function createGroupDraft(index = 0, mode = 'TOURNAMENT') {
  return {
    name: mode === 'FREE' && index === 0 ? 'Free Mode' : `Group ${index + 1}`,
    refCount: mode === 'FREE' ? 1 : 3,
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
        refCount: count,
        ...(existing.refereeBindingsCleared ? { refereeBindingsCleared: true } : {}),
        players,
        referees
      }
    ]
  }
}

export function createRefereeBindings(refCount, referees) {
  const byIndex = new Map(referees.map((referee) => [referee.index, referee]))
  return Array.from({ length: refCount }, (_, position) => {
    const index = position + 1
    return {
      index,
      name: `Referee ${index}`,
      mode: 'SINGLE',
      primaryDeviceId: '',
      secondaryDeviceId: '',
      ...byIndex.get(index)
    }
  })
}

export const hasDeviceBinding = ({ primaryDeviceId, secondaryDeviceId }) =>
  Boolean(primaryDeviceId || secondaryDeviceId)

export function resolveGroupBindings(group, defaults = [], draft) {
  const local = draft?.devicesEdited ? draft.referees : group.referees
  const useLocal =
    draft?.devicesEdited || group.refereeBindingsCleared || local.some(hasDeviceBinding)
  const bindings = createRefereeBindings(group.refCount, useLocal ? local : defaults)
  const names = draft?.referees ?? group.referees
  if (!useLocal || names !== local) {
    const savedNames = new Map(names.map(({ index, name }) => [index, name]))
    for (const binding of bindings) binding.name = savedNames.get(binding.index) ?? binding.name
  }
  return bindings
}

export function toStageDraft(stage, mode = 'TOURNAMENT') {
  const groups = (stage.groups || []).map((group) => ({
    ...group,
    referees: (group.referees || []).map((referee) => ({ ...referee })),
    players: [...(group.players || [])],
    rawPlayers: (group.players || []).join('\n')
  }))
  return {
    ...stage,
    attempts: Number(stage.attempts) || 1,
    groups: groups.length > 0 ? groups : [createGroupDraft(0, mode)]
  }
}

export function toStageInput(stage) {
  return {
    name: String(stage.name || '').trim(),
    attempts: Number(stage.attempts),
    groups: stage.groups.map((group) => ({
      name: String(group.name || '').trim(),
      refCount: Number(group.refCount),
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
