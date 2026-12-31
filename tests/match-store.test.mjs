import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'
import {
  availableDevices,
  includeBoundDevices
} from '../src/renderer/src/features/competitions/deviceOptions.mjs'

test('device choices retain unadvertised counters and exclude occupied transports', () => {
  const bindings = [
    { mode: 'DUAL', primaryDeviceId: 'AA:BB:CC:DD:EE:FF', secondaryDeviceId: 'secondary' },
    { mode: 'SINGLE', primaryDeviceId: null, secondaryDeviceId: null }
  ]
  const scan = [{ address: 'usb:AABBCCDDEEFF' }, { address: 'spare' }]
  const choices = includeBoundDevices(scan, bindings, { secondary: 'Judge B' })
  assert.equal(choices.at(-1).remark, 'Judge B')
  const ids = (index, type) =>
    availableDevices(choices, bindings, index, type).map((d) => d.address)
  assert.deepEqual(ids(0, 'pri'), ['usb:AABBCCDDEEFF', 'spare', 'AA:BB:CC:DD:EE:FF'])
  assert.deepEqual(ids(1, 'pri'), ['spare'])
  assert.deepEqual(ids(0, 'sec'), ['spare', 'secondary'])
})

function createStoreServer() {
  return createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false }
  })
}

test('report preferences preserve other projects and change only after a successful save', async (t) => {
  const vite = await createStoreServer()
  try {
    const { useSettingsStore } = await vite.ssrLoadModule(
      '/src/renderer/src/stores/settingsStore.js'
    )
    setActivePinia(createPinia())
    const store = useSettingsStore()
    const other = { show_penalty: false }
    const changes = { enable_completion: true, completion_ratio: 12.5 }
    const writes = []
    t.mock.method(console, 'error', () => {})
    const settings = {
      get: async () => {
        throw new Error('SETTINGS_READ_FAILED')
      },
      set: async (key, value) => {
        writes.push(structuredClone(value))
        return { [key]: value }
      }
    }
    globalThis.window = { ftEngine: { settings } }

    await store.fetchSettings()
    assert.equal(await store.updateProjectPreferences('A', changes), false)
    assert.equal(writes.length, 0)
    settings.get = async () => ({ project_preferences: { A: { show_penalty: true }, B: other } })
    await store.fetchSettings()
    assert.equal(await store.updateProjectPreferences('A', changes), true)
    assert.deepEqual(writes, [{ A: { show_penalty: true, ...changes }, B: other }])

    let visibleDuringSave
    settings.set = async () => {
      visibleDuringSave = store.getProjectPreference('A', 'enable_completion')
      throw new Error('SETTINGS_WRITE_FAILED')
    }
    assert.equal(await store.updateProjectPreferences('A', { enable_completion: false }), false)
    assert.equal(visibleDuringSave, true)
    assert.equal(store.getProjectPreference('A', 'enable_completion'), true)
  } finally {
    delete globalThis.window
    await vite.close()
  }
})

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

    const attempts = [
      { groupName: 'Free Mode', contestants: [{ name: 'Player 1', status: 'completed' }] }
    ]
    store.competitionProgress = { attempts, lastContext: null }
    window.ftEngine.match.stop = async () => ({ ok: true, sessionFinalized: true })
    await store.stopMatch('pause', { keepProgress: true })
    assert.deepEqual(store.competitionProgress.attempts, attempts)
    await store.startMatch({ ...startInput, reentry: 'resume' })
    assert.equal(startInput.reentry, 'resume')

    let transition
    window.ftEngine.match.transitionContext = async (input) => {
      transition = input
      return input
    }
    await store.transitionMatchContext('Free Mode', 'Player 2', null, 'reset', 'pause', 'restart')
    assert.equal(transition.reentry, 'restart')
    assert.equal(transition.disposition, 'pause')
    await store.stopMatch('pause')
    assert.deepEqual(store.competitionProgress.attempts, [])
  } finally {
    delete globalThis.window
    await vite.close()
  }
})
