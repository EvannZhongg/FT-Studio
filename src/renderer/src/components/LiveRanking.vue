<template>
  <section class="ranking" :aria-label="$t('ov_ranking')">
    <header>
      <span class="group" :title="store.currentContext.groupName">
        {{ store.currentContext.groupName }}
      </span>
      <span>{{ $t('rpt_view_scaled') }}</span>
    </header>
    <p v-if="error">{{ $t('ov_ranking_error') }}</p>
    <p v-else-if="!visible.length">{{ $t('ov_waiting') }}</p>
    <template v-for="(row, i) in visible" :key="row.player">
      <div v-if="i && row.rank > visible[i - 1].rank + 1" class="gap" aria-hidden="true">•••</div>
      <div class="entry" :class="{ current: row.current }" :aria-current="row.current">
        <span class="rank">{{ ordinal(row.rank) }}</span>
        <span class="player" :title="row.player">{{ row.player }}</span>
        <strong>{{ row.score.toFixed(2) }}</strong>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed } from 'vue'
import { useMatchStore } from '../stores/matchStore'
import { ordinal, visibleRanking } from '../features/scoring/liveRanking.mjs'
import { useLiveRanking } from '../features/scoring/useLiveRanking.mjs'

const props = defineProps({ size: { type: Number, required: true } })
const store = useMatchStore()
const { ranking, error } = useLiveRanking(store, () => window.ftOverlay.getRanking())
const visible = computed(() => visibleRanking(ranking.value, props.size))
</script>

<style scoped>
.ranking {
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 3px #0009;
}
header,
.entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
}
header {
  height: 34px;
  color: #bdcbd6;
  border-bottom: 1px solid #ffffff30;
  font-size: 13px;
}
.group,
.player {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.group {
  color: white;
  font-weight: 600;
}
.entry {
  position: relative;
  grid-template-columns: 2.9em minmax(0, 1fr) auto;
  height: var(--row-height);
  font-size: min(16px, calc(var(--row-height) * 0.68));
}
.entry strong {
  font-weight: 650;
  text-align: right;
}
.rank {
  color: #bdcbd6;
  font-size: 0.88em;
  text-align: right;
}
.current {
  background: #125881;
  font-weight: 700;
}
.current .rank {
  color: white;
}
.current::before {
  position: absolute;
  left: 5px;
  content: '';
  border-block: 4px solid transparent;
  border-left: 6px solid #a0e2ff;
}
.gap {
  height: 14px;
  line-height: 14px;
  text-align: center;
  color: #bdcbd6;
  font-size: 10px;
  letter-spacing: 3px;
}
p {
  padding: 8px 12px;
  margin: 0;
}
</style>
