export const DEFAULT_GROUP_SETTINGS = {
  refCount: 3,
  scaleRatio: 60,
  penaltyEnabled: true
}

export type GroupSettings = typeof DEFAULT_GROUP_SETTINGS
export type GroupSettingKey = keyof GroupSettings
export interface GroupSettingsState extends GroupSettings {
  customSettings?: GroupSettingKey[]
}

export const GROUP_SETTING_KEYS = Object.keys(DEFAULT_GROUP_SETTINGS) as GroupSettingKey[]

export function isScaleRatio(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 100
}

export const settingValidators = {
  refCount: (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 32,
  scaleRatio: isScaleRatio,
  penaltyEnabled: (value: unknown): value is boolean => typeof value === 'boolean'
} satisfies Record<GroupSettingKey, (value: unknown) => boolean>

export function normalizeGroupSettings(value: unknown): GroupSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  const {
    refCount,
    scaleRatio = DEFAULT_GROUP_SETTINGS.scaleRatio,
    penaltyEnabled = DEFAULT_GROUP_SETTINGS.penaltyEnabled
  } = value as Record<string, unknown>
  if (
    !settingValidators.refCount(refCount) ||
    !settingValidators.scaleRatio(scaleRatio) ||
    !settingValidators.penaltyEnabled(penaltyEnabled)
  ) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  return { refCount, scaleRatio, penaltyEnabled }
}

export function customSettings(value: unknown): Pick<GroupSettingsState, 'customSettings'> {
  if (value === undefined) return {}
  if (
    !Array.isArray(value) ||
    value.length > GROUP_SETTING_KEYS.length ||
    value.some((field) => !GROUP_SETTING_KEYS.includes(field))
  ) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  return value.length ? { customSettings: GROUP_SETTING_KEYS.filter((k) => value.includes(k)) } : {}
}

export function sameGroupSettings(a: GroupSettingsState, b: GroupSettingsState): boolean {
  return GROUP_SETTING_KEYS.every(
    (key) =>
      a[key] === b[key] &&
      Boolean(a.customSettings?.includes(key)) === Boolean(b.customSettings?.includes(key))
  )
}
