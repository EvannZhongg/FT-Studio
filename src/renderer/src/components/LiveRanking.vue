<template>
  <section class="ranking" :aria-label="$t('ov_ranking')" :style="motionStyle">
    <header>
      <span class="group" :title="store.currentContext.groupName">
        {{ store.currentContext.groupName }}
      </span>
      <span>{{ $t('rpt_view_scaled') }}</span>
    </header>
    <p v-if="error">{{ $t('ov_ranking_error') }}</p>
    <p v-else-if="!layout.rows.length">{{ $t('ov_waiting') }}</p>
    <TransitionGroup v-else tag="div" name="rank" class="standings">
      <div
        v-for="row in layout.rows"
        :key="row.player"
        class="position"
        :class="{ current: row.current, detached: row.current && layout.detached }"
        :aria-current="row.current"
      >
        <div class="entry">
          <span class="rank">{{ ordinal(row.rank) }}</span>
          <div class="identity">
            <span class="player" :title="row.player">{{ row.player }}</span>
            <span v-if="row.current && movement" class="movement" :class="{ down: movement < 0 }">
              {{ movement > 0 ? '↑' : '↓' }}{{ Math.abs(movement) }}
            </span>
          </div>
          <strong>{{ row.score.toFixed(2) }}</strong>
        </div>
      </div>
    </TransitionGroup>
  </section>
</template>

<script setup>
import { computed } from 'vue'
import { useMatchStore } from '../stores/matchStore'
import { ordinal, rankingLayout } from '../features/scoring/liveRanking.mjs'
import { useLiveRanking } from '../features/scoring/useLiveRanking.mjs'

const props = defineProps({
  size: { type: Number, required: true },
  interval: { type: Number, required: true }
})
const store = useMatchStore()
const { ranking, error, movement } = useLiveRanking(
  store,
  () => window.ftOverlay.getRanking(),
  () => props.interval
)
const layout = computed(() => rankingLayout(ranking.value, props.size))
const motionStyle = computed(() => ({
  '--move-duration': Math.min(200, props.interval * 0.8) + 'ms'
}))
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
.standings {
  position: relative;
}
.position {
  position: relative;
}
.entry {
  position: relative;
  grid-template-columns: 2.9em minmax(0, 1fr) auto;
  height: var(--row-height);
  font-size: min(16px, calc(var(--row-height) * 0.65));
}
.identity {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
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
  z-index: 1;
  background: #125881;
  font-weight: 700;
}
.current .rank {
  color: white;
}
.current .entry::before {
  position: absolute;
  left: 5px;
  content: '';
  border-block: 4px solid transparent;
  border-left: 6px solid #a0e2ff;
}
.detached:not(:first-child) {
  margin-top: 8px;
  box-shadow: inset 0 1px #65bde9;
}
.movement {
  color: #96ffd8;
  font-size: 0.87em;
  white-space: nowrap;
}
.movement.down {
  color: #ffd0b0;
}
@media (prefers-reduced-motion: no-preference) {
  .rank-move {
    transition: transform var(--move-duration) cubic-bezier(0.2, 0.7, 0.3, 1);
  }
  .rank-enter-active {
    transition: opacity var(--move-duration) ease-out;
  }
  .rank-enter-from {
    opacity: 0;
  }
}
p {
  padding: 8px 12px;
  margin: 0;
}
</style>
