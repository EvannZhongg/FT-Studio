<template>
  <ScoreBoard
    v-if="matchStore.matchActive || exiting"
    :exiting="exiting"
    :exit-error="exitError"
    @finish="finalize"
  />
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import ScoreBoard from '../../components/ScoreBoard.vue'
import { useCompetitionStore } from '../../stores/competitionStore'
import { useMatchStore } from '../../stores/matchStore'

const matchStore = useMatchStore()
const competitionStore = useCompetitionStore()
const router = useRouter()
const { t } = useI18n()
const exiting = ref(false)
const exitError = ref('')

const exitScoring = async (action) => {
  if (exiting.value) return false
  exiting.value = true
  exitError.value = ''
  try {
    const result = await matchStore.stopMatch(action)
    if (result.sessionFinalized !== false) return true
    exitError.value = t(
      result.error?.includes('MATCH_SKIP_HAS_SCORE') ? 'match_skip_has_score' : 'match_exit_failed'
    )
    return false
  } finally {
    exiting.value = false
  }
}

const finalize = async (action, continueSetup) => {
  if (await exitScoring(action)) {
    await router.push(
      continueSetup
        ? { name: 'competition-setup', query: { competition: competitionStore.projectConfig.id } }
        : '/dashboard'
    )
  }
}

onBeforeRouteLeave(() => !exiting.value && (!matchStore.matchActive || exitScoring('pause')))
onMounted(() => {
  if (!matchStore.matchActive) void router.replace('/dashboard')
})
</script>
