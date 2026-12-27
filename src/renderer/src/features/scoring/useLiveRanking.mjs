import { shallowRef, watch } from 'vue'
import { createLiveRanking, DEFAULT_RANKING_INTERVAL } from './liveRanking.mjs'

export function useLiveRanking(store, getRanking, interval = () => DEFAULT_RANKING_INTERVAL) {
  const ranking = shallowRef([])
  const error = shallowRef(false)
  const movement = shallowRef(0)

  watch(
    () => (['active', 'stopping'].includes(store.matchStatus.state) ? store.currentContext : null),
    async (context, _, onCleanup) => {
      ranking.value = []
      movement.value = 0
      error.value = false
      if (!context?.contestantName) return

      let cancelled = false
      let timer
      let movementTimer
      const watchers = []
      onCleanup(() => {
        cancelled = true
        clearTimeout(timer)
        clearTimeout(movementTimer)
        for (const stop of watchers) stop()
      })

      try {
        const snapshot = await getRanking()
        if (cancelled) return
        if (
          snapshot?.contestantName !== context.contestantName ||
          snapshot.groupName !== context.groupName
        ) {
          error.value = true
          return
        }

        let update = createLiveRanking(snapshot)
        const refresh = (reset = false) => {
          clearTimeout(timer)
          timer = undefined
          if (reset) update = createLiveRanking(snapshot)
          const previous = ranking.value.find((row) => row.current)
          const next = update(store.referees)
          const current = next.find((row) => row.current)
          if (reset || (previous && previous.rank !== current.rank)) {
            clearTimeout(movementTimer)
            movement.value = reset ? 0 : previous.rank - current.rank
            if (movement.value)
              movementTimer = setTimeout(() => {
                movement.value = 0
              }, 1600)
          }
          ranking.value = next
        }
        refresh()

        // Ignore connection notifications and disabled penalties. Never postpone a
        // pending refresh on a burst; consume the newest totals from all judges together.
        const countedPenalty = (ref) =>
          snapshot.penaltyEnabled && ref?.mode === 'DUAL' ? (ref.penalty ?? 0) : 0
        const changed = (a, b) =>
          a?.total !== b?.total ||
          countedPenalty(a) !== countedPenalty(b) ||
          (snapshot.penaltyEnabled && a?.mode !== b?.mode)
        watchers.push(
          watch(
            () => ({ ...store.referees }),
            (now, before) => {
              if (!Object.keys({ ...before, ...now }).some((key) => changed(now[key], before[key])))
                return
              // A net zero after ordinary deductions is still a scored performance.
              if (
                Object.values(now).every(
                  (ref) => !ref.plus && !ref.minus && !ref.total && !countedPenalty(ref)
                )
              ) {
                refresh(true)
              } else {
                timer ??= setTimeout(refresh, interval())
              }
            }
          ),
          watch(interval, () => {
            if (timer !== undefined) refresh()
          }),
          watch(
            () => store.matchStatus.state,
            (state) => {
              if (state === 'stopping') refresh(true)
            }
          )
        )
      } catch (cause) {
        if (cancelled) return
        console.error('Could not load the live ranking', cause)
        error.value = true
      }
    },
    { immediate: true, flush: 'sync' }
  )
  return { ranking, error, movement }
}
