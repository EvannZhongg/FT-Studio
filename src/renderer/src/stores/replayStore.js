import { defineStore } from 'pinia'

export const useReplayStore = defineStore('replay', {
  actions: {
    async fetchReportStages(competitionId) {
      try {
        return await window.ftEngine.stages.list(competitionId)
      } catch (error) {
        console.error('Fetch report stages failed', error)
        return null
      }
    },

    async fetchReportData(competitionId, stageId) {
      try {
        if (!window.ftEngine?.reports) throw new Error('LOCAL_REPORTS_UNAVAILABLE')
        return await window.ftEngine.reports.get(competitionId, stageId)
      } catch (error) {
        console.error('Fetch report failed', error)
        return null
      }
    },

    async fetchReplayData(competitionId, groupName, contestantName) {
      try {
        if (!window.ftEngine?.replay) throw new Error('LOCAL_REPLAY_UNAVAILABLE')
        return await window.ftEngine.replay.get(competitionId, groupName, contestantName)
      } catch (error) {
        console.error('Fetch replay failed', error)
        return null
      }
    },

    async exportScoreDetails(sourceKey, stageId, groupName, players, options) {
      try {
        if (!window.ftEngine?.exports) throw new Error('LOCAL_EXPORTS_UNAVAILABLE')
        return await window.ftEngine.exports.saveDetails({
          scope: {
            sourceKey,
            stageId,
            groupNames: [groupName],
            contestantNames: players
          },
          includeCsv: Boolean(options.txt),
          includeSrt: Boolean(options.srt),
          srtMode: options.srt_mode
        })
      } catch (error) {
        console.error('Export failed', error)
        return { status: 'error', error: 'EXPORT_WRITE_FAILED' }
      }
    },

    async exportReport(sourceKey, stageId, groupName, options) {
      try {
        if (!window.ftEngine?.exports) throw new Error('LOCAL_EXPORTS_UNAVAILABLE')
        return await window.ftEngine.exports.saveReport({
          sourceKey,
          stageId,
          groupName,
          view: options.view,
          scaleRatio: options.scaleRatio,
          completionRatio: options.completionRatio,
          includePenalty: options.includePenalty
        })
      } catch (error) {
        console.error('Report export failed', error)
        return { status: 'error', error: 'EXPORT_WRITE_FAILED' }
      }
    }
  }
})
