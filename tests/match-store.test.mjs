import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

function createStoreServer() {
  return createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  })
}

test('automatically retries an empty initial device scan', async () => {
  const vite = await createStoreServer()
  try {
    const { useDeviceStore } = await vite.ssrLoadModule('/src/renderer/src/stores/deviceStore.js')
    setActivePinia(createPinia())
    const requests = []
    globalThis.window = {
      ftEngine: {
        devices: {
          scan: async (options) => {
            requests.push(options)
            if (requests.length === 1) return { devices: [], errors: [] }
            return {
              devices: [
                {
                  name: 'Counter-4116',
                  address: 'ble-device-1',
                  deviceId: 'ble-device-1',
                  transport: 'BLE'
                }
              ],
              errors: []
            }
          }
        }
      }
    }

    const store = useDeviceStore()
    const devices = await store.scanDevices(false)

    assert.equal(devices[0].name, 'Counter-4116')
    assert.deepEqual(
      requests.map((request) => request.flush),
      [false, true]
    )
    assert.equal(store.scanStatus, 'ready')
    assert.equal(store.errorCode, null)
  } finally {
    delete globalThis.window
    await vite.close()
  }
})

test('uses the current stage and group for live visibility without filtering score updates', async () => {
  const vite = await createStoreServer()
  try {
    const { useCompetitionStore } = await vite.ssrLoadModule(
      '/src/renderer/src/stores/competitionStore.js'
    )
    const { useMatchStore } = await vite.ssrLoadModule('/src/renderer/src/stores/matchStore.js')
    setActivePinia(createPinia())
    const competition = useCompetitionStore()
    const match = useMatchStore()
    competition.stages = [
      {
        id: 'first',
        groups: [
          { name: 'A', penaltyEnabled: false },
          { name: 'B', penaltyEnabled: true }
        ]
      },
      { id: 'second', groups: [{ name: 'A', penaltyEnabled: true }] }
    ]
    competition.activeStageId = 'first'
    match.currentContext.groupName = 'A'
    match.updateScore({
      index: 1,
      mode: 'DUAL',
      score: { plus: 15, minus: 3, total: 12, penalty: 5 }
    })
    assert.equal(match.showLivePenalty, false)
    assert.equal(match.referees[1].penalty, 5)
    assert.equal(match.referees[1].total, 12)
    match.currentContext.groupName = 'B'
    assert.equal(match.showLivePenalty, true)
    match.currentContext.groupName = 'A'
    competition.activeStageId = 'second'
    assert.equal(match.showLivePenalty, true)
  } finally {
    await vite.close()
  }
})

test('starts a match with the context selected on the device binding page', async () => {
  const vite = await createStoreServer()
  try {
    const { useCompetitionStore } = await vite.ssrLoadModule(
      '/src/renderer/src/stores/competitionStore.js'
    )
    const { useMatchStore } = await vite.ssrLoadModule('/src/renderer/src/stores/matchStore.js')
    setActivePinia(createPinia())
    const competitionStore = useCompetitionStore()
    competitionStore.projectConfig = {
      id: 'competition-1',
      name: 'Test',
      mode: 'FREE',
      groups: []
    }
    competitionStore.activeStageId = 'stage-1'
    competitionStore.activeAttemptNumber = 1

    let startInput = null
    globalThis.window = {
      ftEngine: {
        match: {
          start: async (input) => {
            startInput = input
            return {
              status: {
                state: 'active',
                persistence: 'idle',
                worker: 'ready',
                media: 'not_ready',
                errorCode: null,
                lastSavedAt: null
              }
            }
          }
        }
      }
    }

    const store = useMatchStore()
    await store.startMatch({
      groupName: 'Free Mode',
      contestantName: 'Player 1',
      referees: [
        {
          index: 1,
          name: 'Referee 1',
          mode: 'SINGLE',
          primaryDeviceId: 'ble-device-1',
          secondaryDeviceId: ''
        }
      ]
    })

    assert.deepEqual(startInput, {
      sourceKey: 'competition-1',
      stageId: 'stage-1',
      groupName: 'Free Mode',
      contestantName: 'Player 1',
      attemptNumber: 1,
      referees: [
        {
          index: 1,
          name: 'Referee 1',
          mode: 'SINGLE',
          primaryDeviceId: 'ble-device-1',
          secondaryDeviceId: null
        }
      ]
    })
    assert.deepEqual(store.currentContext, {
      groupName: 'Free Mode',
      contestantName: 'Player 1'
    })
    assert.equal(store.matchActive, true)
  } finally {
    delete globalThis.window
    await vite.close()
  }
})
