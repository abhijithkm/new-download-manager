import type { IpcMain } from 'electron'
import { CHANNELS } from '../shared/api'
import type { SettingsService } from './settings/settings'
import type { Notices } from './shell/notices'
import type { TorrentLinks } from './torrent/links'
import type { Updater } from './updates/updater'

export interface SettingsIpcDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  settings: SettingsService
  updater: Updater
  shutdown: { cancel(): void }
  torrentLinks: Pick<TorrentLinks, 'status'>
  notices: Pick<Notices, 'test'>
  /** Opens the notification settings of Windows. Rejects when Windows does not open them. */
  openNotificationSettings(): Promise<void>
  /** Lets the owner pick a folder. null when they close the dialog. */
  pickFolder(): Promise<string | null>
  /** Sends a message to the window, if there is one. */
  send(channel: string, payload: unknown): void
}

/**
 * The window's channels for Settings, app updates and the shut-down
 * countdown, for who opens magnet links and torrent files, and for notifications. A settings
 * patch is checked by the settings service before anything is saved; the
 * other requests take nothing from the window.
 */
export function registerSettingsIpc(deps: SettingsIpcDeps): void {
  const { ipcMain, settings, updater, shutdown, torrentLinks, notices, send } = deps

  function handle(channel: string, answer: (...args: unknown[]) => unknown): void {
    ipcMain.handle(channel, async (_event, ...args: unknown[]) => answer(...args))
  }

  handle(CHANNELS.getSettings, () => settings.get())
  handle(CHANNELS.updateSettings, (patch) => settings.update(patch))
  handle(CHANNELS.pickFolder, () => deps.pickFolder())
  handle(CHANNELS.updateStatus, () => updater.status())
  handle(CHANNELS.checkForUpdates, () => updater.check())
  handle(CHANNELS.downloadUpdate, () => updater.download())
  handle(CHANNELS.installUpdate, () => updater.install())
  handle(CHANNELS.cancelShutdown, () => shutdown.cancel())
  handle(CHANNELS.torrentLinks, () => torrentLinks.status())
  handle(CHANNELS.testNotification, () => notices.test())
  handle(CHANNELS.notificationSettings, async () => {
    try {
      await deps.openNotificationSettings()
    } catch {
      throw new Error('Windows did not open its notification settings')
    }
  })

  settings.onChange((now) => send(CHANNELS.settingsChanged, now))
  updater.onStatus((status) => send(CHANNELS.updateChanged, status))
}
