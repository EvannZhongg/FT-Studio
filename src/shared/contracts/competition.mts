export type CompetitionMode = 'FREE' | 'TOURNAMENT'
export type CompetitionRefereeMode = 'SINGLE' | 'DUAL'
import type { MediaBinding } from '../media/media-contract.mts'
import type { GroupSettingsState } from '../group-settings.mts'

export interface CompetitionRefereeConfig {
  index: number
  name: string
  mode: CompetitionRefereeMode
  primaryDeviceId: string
  secondaryDeviceId: string
}

export interface CompetitionGroupConfig extends GroupSettingsState {
  name: string
  players: string[]
  referees: CompetitionRefereeConfig[]
  refereeBindingsCleared?: true
}

export interface CompetitionConfig {
  id: string
  name: string
  mode: CompetitionMode
  createdAt: string
  groups: CompetitionGroupConfig[]
  media: Record<string, Record<string, MediaBinding>>
}

export type CompetitionListItem = CompetitionConfig
