import { BrowserWindow, Notification } from 'electron'

export interface TurnNotification {
  title?: string
  body?: string
}

export function notifyTurn(payload: TurnNotification): boolean {
  if (!Notification.isSupported()) return false
  const focused = BrowserWindow.getFocusedWindow()
  if (focused?.isFocused()) return false
  const title = typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim().slice(0, 80) : 'PXGG Agent'
  const body = typeof payload?.body === 'string' && payload.body.trim() ? payload.body.trim().slice(0, 240) : 'O turno terminou.'
  try {
    new Notification({ title, body, silent: false }).show()
    return true
  } catch (error) {
    console.warn('[notify] falha ao mostrar notificação', String(error).slice(0, 200))
    return false
  }
}

export function setTaskbarProgress(value: unknown): void {
  const progress = typeof value === 'number' && Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : -1
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.setProgressBar(progress)
  }
}