import { counterIdentity } from '../../../shared/counter-identity.mts'
import { customSettings, normalizeGroupSettings } from '../../../shared/group-settings.mts'
import type {
  CompetitionConfig,
  CompetitionGroupConfig,
  CompetitionListItem,
  CompetitionMode,
  CompetitionRefereeConfig
} from '../../../shared/contracts/competition.mts'

export interface CompetitionCreateInput {
  name: string
  mode: CompetitionMode
}

export interface CompetitionUpdateInput extends CompetitionCreateInput {
  groups: CompetitionGroupConfig[]
}

export interface CompetitionRepository {
  create(input: CompetitionCreateInput): CompetitionConfig
  update(sourceKey: string, input: CompetitionUpdateInput): CompetitionConfig
  get(sourceKey: string): CompetitionConfig | null
  list(): CompetitionListItem[]
  delete(sourceKey: string): boolean
}

export class CompetitionService {
  private readonly repository: CompetitionRepository

  constructor(repository: CompetitionRepository) {
    this.repository = repository
  }

  create(name: unknown, mode: unknown): CompetitionConfig {
    return this.repository.create(normalizeCreateInput(name, mode))
  }

  update(sourceKey: unknown, input: unknown): CompetitionConfig {
    const key = normalizeSourceKey(sourceKey)
    if (!isRecord(input)) throw new Error('COMPETITION_CONFIG_INVALID')
    return this.repository.update(key, normalizeUpdateInput(input.name, input.mode, input.groups))
  }

  get(sourceKey: unknown): CompetitionConfig | null {
    return this.repository.get(normalizeSourceKey(sourceKey))
  }

  list(): CompetitionListItem[] {
    return this.repository.list()
  }

  delete(sourceKey: unknown): boolean {
    return this.repository.delete(normalizeSourceKey(sourceKey))
  }
}

export function normalizeCreateInput(name: unknown, mode: unknown): CompetitionCreateInput {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 128 ||
    (mode !== 'FREE' && mode !== 'TOURNAMENT')
  ) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  return { name: name.trim(), mode }
}

export function normalizeUpdateInput(
  name: unknown,
  mode: unknown,
  groups: unknown
): CompetitionUpdateInput {
  const create = normalizeCreateInput(name, mode)
  const normalizedGroups = normalizeCompetitionGroups(groups)
  return { ...create, groups: normalizedGroups }
}

export function normalizeCompetitionGroups(
  groups: unknown,
  options: { allowEmpty?: boolean } = {}
): CompetitionGroupConfig[] {
  const minimum = options.allowEmpty === true ? 0 : 1
  if (!Array.isArray(groups) || groups.length < minimum || groups.length > 64) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  const names = new Set<string>()
  return groups.map((group) => {
    const normalized = normalizeGroup(group)
    if (names.has(normalized.name)) throw new Error('COMPETITION_CONFIG_INVALID')
    names.add(normalized.name)
    return normalized
  })
}

export function hasSameCompetitionStructure(
  current: CompetitionConfig,
  input: CompetitionUpdateInput
): boolean {
  return (
    JSON.stringify({
      name: current.name,
      mode: current.mode,
      groups: current.groups.map(structuralGroup)
    }) ===
    JSON.stringify({
      name: input.name,
      mode: input.mode,
      groups: input.groups.map(structuralGroup)
    })
  )
}

function normalizeGroup(value: unknown): CompetitionGroupConfig {
  if (!isRecord(value)) throw new Error('COMPETITION_CONFIG_INVALID')
  const name = normalizedText(value.name, 128)
  const settings = normalizeGroupSettings(value)
  if (
    !Array.isArray(value.players) ||
    value.players.length < 1 ||
    value.players.length > 2000 ||
    !Array.isArray(value.referees) ||
    value.referees.length > settings.refCount
  ) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  const playerNames = new Set<string>()
  const players = value.players.map((player) => {
    const normalized = normalizedText(player, 128)
    if (playerNames.has(normalized)) throw new Error('COMPETITION_CONFIG_INVALID')
    playerNames.add(normalized)
    return normalized
  })
  const refereeIndexes = new Set<number>()
  const deviceIds = new Set<string>()
  const referees = value.referees.map((referee) => {
    const normalized = normalizeReferee(referee, settings.refCount)
    if (refereeIndexes.has(normalized.index)) {
      throw new Error('COMPETITION_CONFIG_INVALID')
    }
    refereeIndexes.add(normalized.index)
    for (const deviceId of [normalized.primaryDeviceId, normalized.secondaryDeviceId]) {
      if (!deviceId) continue
      const identity = counterIdentity(deviceId)
      if (deviceIds.has(identity)) throw new Error('COMPETITION_CONFIG_INVALID')
      deviceIds.add(identity)
    }
    return normalized
  })
  return {
    name,
    ...settings,
    ...customSettings(value.customSettings),
    players,
    referees,
    ...(value.refereeBindingsCleared === true && deviceIds.size === 0
      ? { refereeBindingsCleared: true as const }
      : {})
  }
}

function normalizeReferee(value: unknown, refCount: number): CompetitionRefereeConfig {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.index) ||
    Number(value.index) < 1 ||
    Number(value.index) > refCount ||
    (value.mode !== 'SINGLE' && value.mode !== 'DUAL')
  ) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  const primaryDeviceId = optionalId(value.primaryDeviceId)
  const secondaryDeviceId = value.mode === 'DUAL' ? optionalId(value.secondaryDeviceId) : ''
  return {
    index: Number(value.index),
    name: normalizedText(value.name || `Referee ${value.index}`, 128),
    mode: value.mode,
    primaryDeviceId,
    secondaryDeviceId
  }
}

function structuralGroup(group: CompetitionGroupConfig): unknown {
  return {
    name: group.name,
    ...normalizeGroupSettings(group),
    ...customSettings(group.customSettings),
    players: group.players,
    referees: group.referees.map(({ index, name, mode }) => ({ index, name, mode }))
  }
}

function normalizeSourceKey(value: unknown): string {
  return normalizedText(value, 256)
}

function normalizedText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  return value.trim()
}

function optionalId(value: unknown): string {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string' || value.length > 128) {
    throw new Error('COMPETITION_CONFIG_INVALID')
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
