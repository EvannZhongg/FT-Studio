import { ipcMain } from 'electron'
import type { MatchSessionService } from '../match/match-session.mts'
import type { LocalDatabase } from '../persistence/local-database.mts'
import { IPC_CHANNELS } from '../../shared/ipc-contract.ts'
import type { DesktopWindowManager } from '../app/windows.mts'

export function registerOverlayIpc(
  windows: DesktopWindowManager,
  session: Pick<MatchSessionService, 'getStatus' | 'getLiveSnapshot' | 'getLiveContext'>,
  database: () => Pick<LocalDatabase, 'getLiveRanking'>
): void {
  ipcMain.on(IPC_CHANNELS.overlay.ready, (event) => {
    if (
      windows.rejectUnexpectedSender(event, windows.getOverlayWindow(), IPC_CHANNELS.overlay.ready)
    ) {
      return
    }
    windows.handleOverlayReady(event, session.getStatus(), session.getLiveSnapshot())
  })

  ipcMain.handle(IPC_CHANNELS.overlay.getRanking, (event) => {
    if (!windows.isSender(event, windows.getOverlayWindow())) throw new Error('IPC_UNAUTHORIZED')
    const context = session.getLiveContext()
    return context ? database().getLiveRanking(context) : null
  })

  ipcMain.on(IPC_CHANNELS.overlay.open, (event, value) => {
    if (windows.rejectUnexpectedSender(event, windows.getMainWindow(), IPC_CHANNELS.overlay.open)) {
      return
    }
    windows.openOverlay(value)
  })

  ipcMain.on(IPC_CHANNELS.overlay.close, (event) => {
    if (
      !windows.isSender(event, windows.getMainWindow()) &&
      !windows.isSender(event, windows.getOverlayWindow())
    ) {
      console.warn('[Electron] Blocked unauthorized IPC: overlay:close')
      return
    }
    windows.closeOverlay()
  })

  ipcMain.on(IPC_CHANNELS.overlay.setClickThrough, (event, ignore) => {
    if (
      windows.rejectUnexpectedSender(
        event,
        windows.getOverlayWindow(),
        IPC_CHANNELS.overlay.setClickThrough
      )
    ) {
      return
    }
    windows.setOverlayClickThrough(event, ignore)
  })

  ipcMain.on(IPC_CHANNELS.overlay.scoreAction, (event, action) => {
    if (
      windows.rejectUnexpectedSender(
        event,
        windows.getOverlayWindow(),
        IPC_CHANNELS.overlay.scoreAction
      )
    )
      return
    if (action !== 'next' && action !== 'reset') return
    windows.getMainWindow()?.focus()
    windows.sendToMain(IPC_CHANNELS.overlay.scoreAction, action)
  })
}
