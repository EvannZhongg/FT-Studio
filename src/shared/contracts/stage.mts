import type { CompetitionGroupConfig, CompetitionRefereeConfig } from './competition.mts'
import type { GroupSettings } from '../group-settings.mts'

export type CompetitionStatus = 'draft' | 'active' | 'completed' | 'archived'
export type StageStatus = 'draft' | 'active' | 'completed'

export type AttemptStatus = 'pending' | 'active' | 'completed' | 'skipped' | 'invalidated'
export type AttemptReentry = 'resume' | 'restart'
export type AttemptExit = 'pause' | 'complete' | 'skip' | 'invalidate'

export interface AttemptContext {
  stageId: string
  groupName: string
  contestantName: string
  attemptNumber: number
}

export interface ContestantAttempt {
  name: string
  status: AttemptStatus
  hasScore: boolean
}

export interface GroupAttempt {
  stageId: string
  groupName: string
  attemptNumber: number
  contestants: ContestantAttempt[]
}

export interface CompetitionProgress {
  lastContext: AttemptContext | null
  attempts: GroupAttempt[]
  refereeDefaults?: CompetitionRefereeConfig[]
}

export interface CompetitionStageConfig {
  groupDefaults: GroupSettings
  id: string
  competitionId: string
  name: string
  position: number
  status: StageStatus
  attempts: number
  groups: CompetitionGroupConfig[]
}

export interface StageConfigInput {
  groupDefaults?: GroupSettings
  name: string
  attempts: number
  groups: CompetitionGroupConfig[]
}
