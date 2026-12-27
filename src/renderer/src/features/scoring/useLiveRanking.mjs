import { shallowRef, watch } from 'vue'
import { rankContestants } from './liveRanking.mjs'

export function useLiveRanking(store, getRanking) {
  const ranking = shallowRef([])
  const error = shallowRef(false)

  watch(
    () => (store.matchStatus.state === 'active' ? store.currentContext : null),
    async (context, _, onCleanup) => {
      ranking.value = []
      error.value = false
      if (!context?.contestantName) return

      let cancelled = false
      let timer
      let unsubscribe
      onCleanup(() => {
        cancelled = true
        clearTimeout(timer)
        unsubscribe?.()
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

        // Each notification replaces a whole referee total. Read the latest totals
        // together, including updates received while the snapshot was in flight.
        const refresh = () => {
          timer = undefined
          ranking.value = rankContestants(snapshot, store.referees)
        }
        refresh()
        unsubscribe = watch(
          () => ({ ...store.referees }),
          () => {
            timer ??= setTimeout(refresh, 100)
          }
        )
      } catch (cause) {
        if (cancelled) return
        console.error('Could not load the live ranking', cause)
        error.value = true
      }
    },
    { immediate: true, flush: 'sync' }
  )
  return { ranking, error }
}
