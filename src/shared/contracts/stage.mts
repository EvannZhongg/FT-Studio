import type { CompetitionGroupConfig, CompetitionRefereeConfig } from './competition.mts'

export type CompetitionStatus = 'draft' | 'active' | 'completed' | 'archived'
export type StageStatus = 'draft' | 'active' | 'completed'

export type AttemptStatus = 'pending' | 'active' | 'completed' | 'skipped' | 'invalidated'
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
  refereeDefaultsPinned?: true
}

export interface CompetitionStageConfig {
  id: string
  competitionId: string
  name: string
  position: number
  status: StageStatus
  attempts: number
  groups: CompetitionGroupConfig[]
}

export interface StageConfigInput {
  name: string
  attempts: number
  groups: CompetitionGroupConfig[]
}
