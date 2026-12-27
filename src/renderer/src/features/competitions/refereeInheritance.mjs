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

const hasDeviceBinding = ({ primaryDeviceId, secondaryDeviceId }) =>
  Boolean(primaryDeviceId || secondaryDeviceId)

const localBindings = (group, draft) => (draft?.devicesEdited ? draft.referees : group.referees)

export function resolveGroupBindings(group, defaults = [], draft) {
  const local = localBindings(group, draft)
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

// Device history follows the competition, while local edits belong to a stage and group.
export function createBindingHistory() {
  const drafts = new Map()
  let previous
  const key = (stageId, name) => JSON.stringify([stageId, name])

  return {
    resolve(stageId, group, defaults, stages) {
      const draft = drafts.get(key(stageId, group.name))
      const local = localBindings(group, draft)
      if (local.some(hasDeviceBinding)) previous = local
      const fallback =
        previous ??
        defaults ??
        stages
          .flatMap((stage) => stage.groups)
          .find((candidate) => candidate.referees.some(hasDeviceBinding))?.referees
      return resolveGroupBindings(group, fallback, draft)
    },

    remember(stageId, name, bindings, devicesEdited = false) {
      const id = key(stageId, name)
      const referees = bindings.map((binding) => ({ ...binding }))
      drafts.set(id, {
        referees,
        devicesEdited: devicesEdited || Boolean(drafts.get(id)?.devicesEdited)
      })
      if (devicesEdited && referees.some(hasDeviceBinding)) previous = referees
    },

    hasDeviceEdits(stageId, name) {
      return Boolean(drafts.get(key(stageId, name))?.devicesEdited)
    }
  }
}
