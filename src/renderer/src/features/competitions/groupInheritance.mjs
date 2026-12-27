import {
  GROUP_SETTING_KEYS,
  sameGroupSettings,
  settingValidators
} from '../../../../shared/group-settings.mts'

export function lockedRefereeGroups(attempts) {
  const locked = new Set()
  for (const { groupName, contestants } of attempts) {
    if (
      contestants.some(
        ({ status, hasScore }) => hasScore || status === 'active' || status === 'completed'
      )
    ) {
      locked.add(groupName)
    }
  }
  return locked
}

export function isCustom(group, field) {
  return group.customSettings?.includes(field) ?? false
}

export function editGroupSetting(stage, group, field, value, { sync = true, lockedCounts } = {}) {
  if (stage.status === 'completed' || !GROUP_SETTING_KEYS.includes(field)) return
  const locked = (candidate) => field === 'refCount' && lockedCounts?.has(candidate.name)
  if (locked(group) || !settingValidators[field](value)) return

  group[field] = value
  if (!isCustom(group, field)) group.customSettings = [...(group.customSettings ?? []), field]
  if (!sync) return

  stage.groupDefaults[field] = value
  for (const candidate of stage.groups) {
    if (!locked(candidate) && !isCustom(candidate, field)) candidate[field] = value
  }
}

export function restoreGroupSetting(stage, group, field, lockedCounts) {
  if (stage.status === 'completed' || !isCustom(group, field)) return
  if (field === 'refCount' && lockedCounts?.has(group.name)) return
  group[field] = stage.groupDefaults[field]
  group.customSettings = group.customSettings.filter((key) => key !== field)
  if (!group.customSettings.length) delete group.customSettings
}

export function invalidGroupSetting(stages) {
  for (const stage of stages) {
    for (const group of stage.groups) {
      const field = GROUP_SETTING_KEYS.find((key) => !settingValidators[key](group[key]))
      if (field) return { stage: stage.name, group: group.name, field }
    }
  }
  return null
}

export function groupSettingsChanged(stage, storedStage) {
  // New groups (including empty-stage placeholders) belong to the structure editor.
  if (
    !stage ||
    !storedStage ||
    stage.status === 'completed' ||
    stage.groups.length !== storedStage.groups.length
  )
    return false
  if (!sameGroupSettings(stage.groupDefaults, storedStage.groupDefaults)) return true
  return stage.groups.some((group, index) => !sameGroupSettings(group, storedStage.groups[index]))
}
