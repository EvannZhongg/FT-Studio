import { contextBridge, ipcRenderer } from 'electron'
import type { FtOverlayApi, Unsubscribe } from '../shared/ipc-contract'

// Keep this sandboxed entry self-contained. A shared Rollup chunk would require local file access.
type IpcChannels = typeof import('../shared/ipc-contract').IPC_CHANNELS

const IPC_CHANNELS = {
  match: {
    refereeUpdated: 'match:referee-updated',
    contextUpdated: 'match:context-updated',
    statusUpdated: 'match:status-updated'
  },
  overlay: {
    close: 'overlay:close',
    ready: 'overlay:ready',
    setClickThrough: 'overlay:set-click-through',
    scoreAction: 'overlay:score-action',
    getRanking: 'overlay:get-ranking',
    initialData: 'overlay:initial-data'
  }
} as const satisfies {
  match: Pick<IpcChannels['match'], 'refereeUpdated' | 'contextUpdated' | 'statusUpdated'>
  overlay: Omit<IpcChannels['overlay'], 'open'>
}

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const ftOverlay = {
  getRanking: () => ipcRenderer.invoke(IPC_CHANNELS.overlay.getRanking),
  ready: () => ipcRenderer.send(IPC_CHANNELS.overlay.ready),
  close: () => ipcRenderer.send(IPC_CHANNELS.overlay.close),
  scoreAction: (action) => ipcRenderer.send(IPC_CHANNELS.overlay.scoreAction, action),
  setClickThrough: (enabled) =>
    ipcRenderer.send(IPC_CHANNELS.overlay.setClickThrough, Boolean(enabled)),
  onInitialData: (callback) => subscribe(IPC_CHANNELS.overlay.initialData, callback),
  onRefereeUpdated: (callback) => subscribe(IPC_CHANNELS.match.refereeUpdated, callback),
  onContextUpdated: (callback) => subscribe(IPC_CHANNELS.match.contextUpdated, callback),
  onStatusUpdated: (callback) => subscribe(IPC_CHANNELS.match.statusUpdated, callback)
} satisfies FtOverlayApi

contextBridge.exposeInMainWorld('ftOverlay', ftOverlay)
