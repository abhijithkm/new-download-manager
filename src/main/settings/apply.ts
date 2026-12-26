import type { Settings, Theme } from '../../shared/types'
import type { DownloadManager } from '../downloads/manager'
import type { Engine } from '../engine/engine'
import type { Updater } from '../updates/updater'
import type { SettingsService } from './settings'

export interface ApplyDeps {
  settings: SettingsService
  /** Every engine. Each gets the whole limit. */
  engines: Pick<Engine, 'setSpeedLimit'>[]
  manager: Pick<DownloadManager, 'settingsChanged'>
  scheduler: { check(): void }
  updater: Pick<Updater, 'setAutomatic'>
  setStartWithWindows(on: boolean): void
  /** Whether Windows may open magnet links and torrent files with the app. */
  setTorrentLinks(on: boolean): void
  /** The colours of the window. */
  setTheme(theme: Theme): void
}

type Key = keyof Settings

const SPEED: Key[] = ['speedLimitOn', 'speedLimitKbps']
const SCHEDULE: Key[] = ['scheduleOn', 'scheduleDays', 'scheduleStart', 'scheduleStop']

/**
 * Puts the saved settings to work: once now, and again for whatever changes.
 * Settings that are read at the moment they are needed (folders, connections,
 * what the window does) need nothing here. Returns a function that stops it.
 */
export function applySettings(deps: ApplyDeps): () => void {
  const { settings, engines, manager, scheduler, updater } = deps

  function speedLimit(now: Settings): void {
    const limit = now.speedLimitOn ? now.speedLimitKbps * 1024 : null
    // An engine that is down takes the limit when it starts again.
    for (const engine of engines) void engine.setSpeedLimit(limit).catch(() => {})
  }

  const start = settings.get()
  deps.setTheme(start.theme)
  speedLimit(start)
  updater.setAutomatic(start.autoUpdate)
  deps.setStartWithWindows(start.startWithWindows)
  deps.setTorrentLinks(start.openTorrentLinks)
  scheduler.check()

  return settings.onChange((now, changed) => {
    const any = (keys: Key[]): boolean => keys.some((key) => changed.includes(key))
    if (any(['theme'])) deps.setTheme(now.theme)
    if (any(SPEED)) speedLimit(now)
    if (any(['maxSimultaneous'])) manager.settingsChanged()
    if (any(SCHEDULE)) scheduler.check()
    if (any(['autoUpdate'])) updater.setAutomatic(now.autoUpdate)
    if (any(['startWithWindows'])) deps.setStartWithWindows(now.startWithWindows)
    if (any(['openTorrentLinks'])) deps.setTorrentLinks(now.openTorrentLinks)
  })
}
