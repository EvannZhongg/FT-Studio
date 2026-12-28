export const isUnfinished = ({ status }) => status === 'pending' || status === 'active'

export const needsReentry = (player) =>
  player?.status === 'active' || player?.status === 'completed'

// Manual selection also permits corrections. Automatic advancement only uses isUnfinished.
export const canPlay = (player) =>
  needsReentry(player) || player?.status === 'pending' || player?.status === 'skipped'

export function findGroupAttempt(progress, stageId, groupName, attemptNumber) {
  return progress.attempts.find(
    (entry) =>
      entry.stageId === stageId &&
      entry.groupName === groupName &&
      entry.attemptNumber === attemptNumber
  )
}

function afterCurrent(items, index) {
  return [...items.slice(index + 1), ...items.slice(0, Math.max(0, index))]
}

export function nextContestant(contestants, name) {
  const index = contestants.findIndex((contestant) => contestant.name === name)
  return afterCurrent(contestants, index).find(isUnfinished)
}

export function nextGroupOptions(progress, stageId, groupName, attemptNumber) {
  const groups = progress.attempts.filter(
    (entry) => entry.stageId === stageId && entry.attemptNumber === attemptNumber
  )
  const index = groups.findIndex((entry) => entry.groupName === groupName)
  return afterCurrent(groups, index).flatMap((entry) => {
    const contestant = entry.contestants.find(isUnfinished)
    return contestant ? [{ groupName: entry.groupName, contestantName: contestant.name }] : []
  })
}

export function getRunContext(progress, stages) {
  const active = stages.find((stage) => stage.status === 'active')
  const stageIds = new Set(
    active
      ? [active.id]
      : stages.filter((stage) => stage.status === 'draft').map((stage) => stage.id)
  )
  const attempts = progress.attempts.filter((entry) => stageIds.has(entry.stageId))
  const last = progress.lastContext
  const lastAttempt =
    last && findGroupAttempt({ attempts }, last.stageId, last.groupName, last.attemptNumber)
  let target = lastAttempt?.contestants.find(
    (contestant) => contestant.name === last.contestantName && isUnfinished(contestant)
  )
  let entry = lastAttempt
  if (!target && lastAttempt) target = nextContestant(lastAttempt.contestants, last.contestantName)
  if (!target) {
    const index = attempts.indexOf(lastAttempt)
    const ordered = [...attempts.slice(index + 1), ...attempts.slice(0, index + 1)]
    entry = ordered.find((attempt) => attempt.contestants.some(isUnfinished))
    target = entry?.contestants.find(isUnfinished)
  }
  if (!target) return null
  return {
    stageId: entry.stageId,
    groupName: entry.groupName,
    attemptNumber: entry.attemptNumber,
    contestantName: target.name
  }
}

export function nextFreeContestantName(players) {
  const names = new Set(players)
  let number = players.length + 1
  while (names.has(`Player ${number}`)) number += 1
  return `Player ${number}`
}
