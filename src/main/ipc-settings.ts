import type { IpcMain } from 'electron'
import { CHANNELS } from '../shared/api'
import type { SettingsService } from './settings/settings'
import type { Updater } from './updates/updater'

export interface SettingsIpcDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  settings: SettingsService
  updater: Updater
  shutdown: { cancel(): void }
  /** Lets the owner pick a folder. null when they close the dialog. */
  pickFolder(): Promise<string | null>
  /** Sends a message to the window, if there is one. */
  send(channel: string, payload: unknown): void
}

/**
 * The window's channels for Settings, app updates and the shut-down
 * countdown. A settings patch is checked by the settings service before
 * anything is saved; the other requests take nothing from the window.
 */
export function registerSettingsIpc(deps: SettingsIpcDeps): void {
  const { ipcMain, settings, updater, shutdown, send } = deps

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

  settings.onChange((now) => send(CHANNELS.settingsChanged, now))
  updater.onStatus((status) => send(CHANNELS.updateChanged, status))
}
