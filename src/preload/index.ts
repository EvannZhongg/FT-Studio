import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type FtEngineApi, type Unsubscribe } from '../shared/ipc-contract'

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const ftEngine = {
  app: {
    deleteLocalData: () => ipcRenderer.invoke(IPC_CHANNELS.app.deleteLocalData),
    restartForUpdate: () => ipcRenderer.send(IPC_CHANNELS.app.restartForUpdate),
    onUpdateAvailable: (callback) => subscribe(IPC_CHANNELS.app.updateAvailable, callback),
    onUpdateDownloaded: (callback) => subscribe(IPC_CHANNELS.app.updateDownloaded, callback)
  },
  window: {
    minimize: () => ipcRenderer.send(IPC_CHANNELS.window.minimize),
    toggleMaximize: () => ipcRenderer.send(IPC_CHANNELS.window.toggleMaximize),
    close: () => ipcRenderer.send(IPC_CHANNELS.window.close),
    setContentProtection: (enabled) =>
      ipcRenderer.send(IPC_CHANNELS.window.setContentProtection, Boolean(enabled))
  },
  shortcuts: {
    register: (shortcut) => ipcRenderer.invoke(IPC_CHANNELS.shortcuts.register, shortcut),
    unregister: () => ipcRenderer.send(IPC_CHANNELS.shortcuts.unregister),
    onTriggered: (callback) => subscribe(IPC_CHANNELS.shortcuts.triggered, callback)
  },
  platform: {
    listWindows: () => ipcRenderer.invoke(IPC_CHANNELS.platform.listWindows),
    getWindowBounds: (windowId) =>
      ipcRenderer.invoke(IPC_CHANNELS.platform.getWindowBounds, windowId),
    retryWorker: () => ipcRenderer.invoke(IPC_CHANNELS.platform.retryWorker)
  },
  devices: {
    scan: (options) => ipcRenderer.invoke(IPC_CHANNELS.devices.scan, options),
    rename: (requests) => ipcRenderer.invoke(IPC_CHANNELS.devices.rename, requests)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.settings.get),
    set: (key, value) => ipcRenderer.invoke(IPC_CHANNELS.settings.set, key, value)
  },
  match: {
    enter: () => ipcRenderer.invoke(IPC_CHANNELS.match.enter),
    start: (input) => ipcRenderer.invoke(IPC_CHANNELS.match.start, input),
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.match.getStatus),
    getDeviceBindings: () => ipcRenderer.invoke(IPC_CHANNELS.match.getDeviceBindings),
    updateDeviceBindings: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.match.updateDeviceBindings, input),
    reconnectDevice: (input) => ipcRenderer.invoke(IPC_CHANNELS.match.reconnectDevice, input),
    transitionContext: (input) => ipcRenderer.invoke(IPC_CHANNELS.match.transitionContext, input),
    advanceGroup: (input) => ipcRenderer.invoke(IPC_CHANNELS.match.advanceGroup, input),
    beginPlayback: (bindingVersionId) =>
      ipcRenderer.invoke(IPC_CHANNELS.match.beginPlayback, bindingVersionId),
    syncPlayback: (playback) => ipcRenderer.invoke(IPC_CHANNELS.match.syncPlayback, playback),
    reportMediaError: (input) => ipcRenderer.invoke(IPC_CHANNELS.match.mediaError, input),
    getProgress: (sourceKey) => ipcRenderer.invoke(IPC_CHANNELS.match.getProgress, sourceKey),
    reset: (trigger) => ipcRenderer.invoke(IPC_CHANNELS.match.reset, trigger),
    stop: (action) => ipcRenderer.invoke(IPC_CHANNELS.match.stop, action),
    onRefereeUpdated: (callback) => subscribe(IPC_CHANNELS.match.refereeUpdated, callback),
    onContextUpdated: (callback) => subscribe(IPC_CHANNELS.match.contextUpdated, callback),
    onStatusUpdated: (callback) => subscribe(IPC_CHANNELS.match.statusUpdated, callback)
  },
  media: {
    parseUrl: (url) => ipcRenderer.invoke(IPC_CHANNELS.media.parseUrl, url),
    getBinding: (groupName, contestantName) =>
      ipcRenderer.invoke(IPC_CHANNELS.media.getBinding, groupName, contestantName),
    replaceBinding: (groupName, contestantName, url) =>
      ipcRenderer.invoke(IPC_CHANNELS.media.replaceBinding, groupName, contestantName, url),
    removeBinding: (groupName, contestantName) =>
      ipcRenderer.invoke(IPC_CHANNELS.media.removeBinding, groupName, contestantName)
  },
  replay: {
    get: (sourceKey, groupName, contestantName) =>
      ipcRenderer.invoke(IPC_CHANNELS.replay.get, sourceKey, groupName, contestantName)
  },
  reports: {
    get: (sourceKey, stageId) => ipcRenderer.invoke(IPC_CHANNELS.reports.get, sourceKey, stageId)
  },
  projects: {
    create: (name, mode) => ipcRenderer.invoke(IPC_CHANNELS.projects.create, name, mode),
    update: (sourceKey, input) =>
      ipcRenderer.invoke(IPC_CHANNELS.projects.update, sourceKey, input),
    get: (sourceKey) => ipcRenderer.invoke(IPC_CHANNELS.projects.get, sourceKey),
    list: () => ipcRenderer.invoke(IPC_CHANNELS.projects.list),
    delete: (sourceKey) => ipcRenderer.invoke(IPC_CHANNELS.projects.delete, sourceKey)
  },
  stages: {
    list: (competitionId) => ipcRenderer.invoke(IPC_CHANNELS.stages.list, competitionId),
    create: (competitionId, input) =>
      ipcRenderer.invoke(IPC_CHANNELS.stages.create, competitionId, input),
    update: (stageId, input) => ipcRenderer.invoke(IPC_CHANNELS.stages.update, stageId, input),
    reorder: (competitionId, stageIds) =>
      ipcRenderer.invoke(IPC_CHANNELS.stages.reorder, competitionId, stageIds),
    delete: (stageId) => ipcRenderer.invoke(IPC_CHANNELS.stages.delete, stageId),
    activate: (stageId) => ipcRenderer.invoke(IPC_CHANNELS.stages.activate, stageId),
    complete: (stageId) => ipcRenderer.invoke(IPC_CHANNELS.stages.complete, stageId),
    appendFreeContestant: (stageId, groupName, contestantName) =>
      ipcRenderer.invoke(
        IPC_CHANNELS.stages.appendFreeContestant,
        stageId,
        groupName,
        contestantName
      )
  },
  exports: {
    saveDetails: (request) => ipcRenderer.invoke(IPC_CHANNELS.exports.saveDetails, request),
    saveReport: (request) => ipcRenderer.invoke(IPC_CHANNELS.exports.saveReport, request)
  },
  overlay: {
    open: (options) => ipcRenderer.send(IPC_CHANNELS.overlay.open, options),
    close: () => ipcRenderer.send(IPC_CHANNELS.overlay.close),
    onScoreAction: (callback) => subscribe(IPC_CHANNELS.overlay.scoreAction, callback)
  }
} satisfies FtEngineApi

contextBridge.exposeInMainWorld('ftEngine', ftEngine)
