import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerIpc } from '../../src/main/ipc'
import { registerLinkIpc } from '../../src/main/ipc-link'
import { registerVideoIpc } from '../../src/main/ipc-video'
import { registerSettingsIpc } from '../../src/main/ipc-settings'
import { applySettings } from '../../src/main/settings/apply'
import {
  createSettings,
  defaultSettings,
  type SettingsService
} from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import type { Updater } from '../../src/main/updates/updater'
import { CHANNELS } from '../../src/shared/api'
import type { Settings, Theme, TorrentLinkStatus, UpdateStatus } from '../../src/shared/types'
import { createFakeEngine, type FakeEngine } from '../helpers/fake-engine'

type Handler = (event: unknown, ...args: unknown[]) => unknown

const READY: UpdateStatus = {
  state: 'ready',
  currentVersion: '0.2.0',
  newVersion: '0.3.0',
  percent: null,
  message: null,
  checkedAt: null
}

function fakeUpdater(): Updater & { tell(status: UpdateStatus): void } {
  let listener: ((status: UpdateStatus) => void) | null = null
  return {
    status: vi.fn(() => READY),
    setAutomatic: vi.fn(),
    check: vi.fn(async () => {}),
    download: vi.fn(async () => {}),
    install: vi.fn(),
    onStatus: vi.fn((cb) => {
      listener = cb
      return () => void (listener = null)
    }),
    stop: vi.fn(),
    tell: (status) => listener?.(status)
  }
}

let dir: string
let store: Store
let settings: SettingsService

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dm-ipc-settings-'))
  store = openStore(join(dir, 'downloads.db'), defaultSettings('C:\\dl'))
  settings = createSettings(store)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('settings and update channels', () => {
  let handlers: Map<string, Handler>
  let updater: ReturnType<typeof fakeUpdater>
  let shutdown: { cancel: ReturnType<typeof vi.fn> }
  const LINKS: TorrentLinkStatus = { magnet: 'this app', file: 'another program' }
  const torrentLinks = { status: vi.fn(async () => LINKS) }
  let notices: { test: ReturnType<typeof vi.fn> }
  let openNotificationSettings: ReturnType<typeof vi.fn>
  let pickFolder: ReturnType<typeof vi.fn>
  let send: ReturnType<typeof vi.fn>
  const ipcMain = {
    handle: (channel: string, handler: Handler): void => {
      if (handlers.has(channel)) throw new Error(`${channel} registered twice`)
      handlers.set(channel, handler)
    }
  }

  /** Calls a handler the way Electron does: a throw and a rejection look the same to the caller. */
  function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    const handler = handlers.get(channel)
    if (!handler) return Promise.reject(new Error(`No handler for ${channel}`))
    return Promise.resolve().then(() => handler({}, ...args))
  }

  beforeEach(() => {
    handlers = new Map()
    updater = fakeUpdater()
    shutdown = { cancel: vi.fn() }
    pickFolder = vi.fn(async () => 'D:\\Films')
    send = vi.fn()
    notices = { test: vi.fn() }
    openNotificationSettings = vi.fn(async () => {})
    registerSettingsIpc({
      ipcMain,
      settings,
      updater,
      shutdown,
      torrentLinks,
      notices,
      openNotificationSettings,
      pickFolder,
      send
    })
  })

  it('shows the test notification, and takes nothing from the window for it', async () => {
    await invoke(CHANNELS.testNotification, { title: 'anything' })
    expect(notices.test).toHaveBeenCalledTimes(1)
    expect(notices.test).toHaveBeenCalledWith()
  })

  it('opens the notification settings of Windows, always the same page', async () => {
    await invoke(CHANNELS.notificationSettings, 'https://evil.example')
    expect(openNotificationSettings).toHaveBeenCalledTimes(1)
    expect(openNotificationSettings).toHaveBeenCalledWith()
  })

  it('says in plain words when Windows does not open them', async () => {
    openNotificationSettings.mockRejectedValue(new Error('No application is associated'))
    await expect(invoke(CHANNELS.notificationSettings)).rejects.toThrow(
      'Windows did not open its notification settings'
    )
  })

  it('saves a notification switch from the window and tells the window', async () => {
    await invoke(CHANNELS.updateSettings, { notifySound: false })
    expect(settings.get().notifySound).toBe(false)
    expect(send).toHaveBeenCalledWith(
      CHANNELS.settingsChanged,
      expect.objectContaining({ notifySound: false })
    )
  })

  it('says who has magnet links and torrent files', async () => {
    expect(await invoke(CHANNELS.torrentLinks)).toEqual(LINKS)
  })

  it('together with the download and browser link channels, answers every request channel exactly once', () => {
    const engine = createFakeEngine()
    const manager = { list: () => [], onChanged: () => () => {} }
    registerIpc({
      ipcMain,
      manager: manager as never,
      engine,
      shell: { openPath: async () => '', showItemInFolder: () => {}, openExternal: async () => {} },
      video: { resolve: () => ({ ok: false, message: 'none' }) },
      torrents: {
        fromMagnet: async () => ({ ok: false, message: 'none' }),
        resolve: () => ({ ok: false, message: 'none' }),
        stopLooking: () => {}
      },
      pickTorrent: async () => null,
      outside: { first: () => null, shown: () => {} },
      send
    })
    registerLinkIpc({
      ipcMain,
      link: { peers: () => [], onChange: () => () => {} },
      registration: {
        registered: async () => ({ chrome: false, edge: false, brave: false }),
        repair: async () => {}
      },
      extensionFolder: 'C:\\dm\\extension',
      showFolder: () => {},
      send
    })
    registerVideoIpc({
      ipcMain,
      tool: {
        started: async () => {},
        status: () => ({ state: 'ready', version: null, checkedAt: null }),
        update: async () => ({ updated: false, version: '2026.12.12' }),
        onStatus: () => () => {}
      },
      send
    })
    const {
      changed,
      engineChanged,
      settingsChanged,
      updateChanged,
      shutdownCountdown,
      linkChanged,
      videoChanged,
      outsideArrived,
      ...requests
    } = CHANNELS
    expect([...handlers.keys()].sort()).toEqual(Object.values(requests).sort())
    for (const push of [
      changed,
      engineChanged,
      settingsChanged,
      updateChanged,
      shutdownCountdown,
      linkChanged,
      videoChanged,
      outsideArrived
    ]) {
      expect(handlers.has(push)).toBe(false)
    }
  })

  it('gives the settings and saves a change', async () => {
    expect(await invoke(CHANNELS.getSettings)).toMatchObject({ maxSimultaneous: 3 })
    const after = (await invoke(CHANNELS.updateSettings, { maxSimultaneous: 5 })) as Settings
    expect(after.maxSimultaneous).toBe(5)
    expect(settings.get().maxSimultaneous).toBe(5)
  })

  it.each<[unknown, string]>([
    [{ maxSimultaneous: 99 }, 'Downloads at the same time must be a whole number from 1 to 10'],
    [{ nonsense: 1 }, 'Unknown setting: nonsense'],
    ['x', 'Invalid settings'],
    [undefined, 'Invalid settings']
  ])('refuses %j with the reason, and saves nothing', async (patch, reason) => {
    const before = settings.get()
    await expect(invoke(CHANNELS.updateSettings, patch)).rejects.toThrow(reason)
    expect(settings.get()).toEqual(before)
  })

  it('tells the window after a change, with all the settings', async () => {
    await invoke(CHANNELS.updateSettings, { speedLimitOn: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      CHANNELS.settingsChanged,
      expect.objectContaining({ speedLimitOn: true, maxSimultaneous: 3 })
    )
  })

  it('does not tell the window when nothing changed', async () => {
    await invoke(CHANNELS.updateSettings, { maxSimultaneous: 3 })
    expect(send).not.toHaveBeenCalled()
  })

  it('asks for a folder', async () => {
    expect(await invoke(CHANNELS.pickFolder)).toBe('D:\\Films')
    pickFolder.mockResolvedValue(null)
    expect(await invoke(CHANNELS.pickFolder)).toBeNull()
  })

  it('routes the update channels to the updater', async () => {
    expect(await invoke(CHANNELS.updateStatus)).toEqual(READY)
    await invoke(CHANNELS.checkForUpdates)
    expect(updater.check).toHaveBeenCalledTimes(1)
    await invoke(CHANNELS.downloadUpdate)
    expect(updater.download).toHaveBeenCalledTimes(1)
    await invoke(CHANNELS.installUpdate)
    expect(updater.install).toHaveBeenCalledTimes(1)
  })

  it('passes nothing from the window on to the updater', async () => {
    await invoke(CHANNELS.checkForUpdates, 'https://evil.example/feed')
    await invoke(CHANNELS.installUpdate, { force: true })
    expect(updater.check).toHaveBeenCalledWith()
    expect(updater.install).toHaveBeenCalledWith()
  })

  it('sends each new update status to the window', () => {
    updater.tell({ ...READY, state: 'downloading', percent: 40 })
    expect(send).toHaveBeenCalledWith(
      CHANNELS.updateChanged,
      expect.objectContaining({ state: 'downloading', percent: 40 })
    )
  })

  it('cancels the shut-down countdown', async () => {
    await invoke(CHANNELS.cancelShutdown)
    expect(shutdown.cancel).toHaveBeenCalledTimes(1)
  })
})

describe('applySettings', () => {
  let engine: FakeEngine
  let manager: { settingsChanged: ReturnType<typeof vi.fn> }
  let scheduler: { check: ReturnType<typeof vi.fn> }
  let updater: { setAutomatic: ReturnType<typeof vi.fn> }
  let setStartWithWindows: ReturnType<typeof vi.fn>
  let setTorrentLinks: ReturnType<typeof vi.fn>
  let setTheme: ReturnType<typeof vi.fn>

  function apply(engines: FakeEngine[] = [createFakeEngine()]): () => void {
    engine = engines[0]
    manager = { settingsChanged: vi.fn() }
    scheduler = { check: vi.fn() }
    updater = { setAutomatic: vi.fn() }
    setStartWithWindows = vi.fn()
    setTorrentLinks = vi.fn()
    setTheme = vi.fn()
    return applySettings({
      settings,
      engines,
      manager,
      scheduler,
      updater,
      setStartWithWindows,
      setTorrentLinks,
      setTheme
    })
  }

  function forget(): void {
    engine.calls.length = 0
    for (const mock of [
      manager.settingsChanged,
      scheduler.check,
      updater.setAutomatic,
      setStartWithWindows,
      setTorrentLinks,
      setTheme
    ]) {
      mock.mockClear()
    }
  }

  it('at the start: no limit when the limit is off, and the other settings as saved', () => {
    apply()
    expect(engine.calls).toEqual(['limit:off'])
    expect(updater.setAutomatic).toHaveBeenCalledWith(true)
    expect(setStartWithWindows).toHaveBeenCalledWith(false)
    expect(scheduler.check).toHaveBeenCalledTimes(1)
  })

  it('at the start: 512 KB/s is 524288 bytes a second', () => {
    settings.update({ speedLimitOn: true, speedLimitKbps: 512 })
    apply()
    expect(engine.calls).toEqual([`limit:${512 * 1024}`])
  })

  it('a new limit is applied when it changes, and lifted when switched off', () => {
    settings.update({ speedLimitOn: true, speedLimitKbps: 512 })
    apply()
    settings.update({ speedLimitKbps: 2048 })
    settings.update({ speedLimitOn: false })
    expect(engine.calls).toEqual([`limit:${512 * 1024}`, `limit:${2048 * 1024}`, 'limit:off'])
  })

  it('gives the limit to every engine, and lifts it from every engine', () => {
    const file = createFakeEngine()
    const video = createFakeEngine('ytdlp')
    settings.update({ speedLimitOn: true, speedLimitKbps: 64 })
    apply([file, video])
    settings.update({ speedLimitOn: false })
    for (const e of [file, video]) expect(e.calls).toEqual(['limit:65536', 'limit:off'])
  })

  it('a limit that is changed while off stays off', () => {
    apply()
    forget()
    settings.update({ speedLimitKbps: 300 })
    expect(engine.calls).toEqual(['limit:off'])
  })

  it('"downloads at the same time" lets waiting downloads start', () => {
    apply()
    forget()
    settings.update({ maxSimultaneous: 5 })
    expect(manager.settingsChanged).toHaveBeenCalledTimes(1)
    expect(engine.calls).toEqual([])
    expect(scheduler.check).not.toHaveBeenCalled()
  })

  it.each<Partial<Settings>>([
    { scheduleOn: true },
    { scheduleDays: [1, 2] },
    { scheduleStart: '02:00' },
    { scheduleStop: '08:00' }
  ])('a schedule change %j makes the scheduler look again', (patch) => {
    apply()
    forget()
    settings.update(patch)
    expect(scheduler.check).toHaveBeenCalledTimes(1)
    expect(manager.settingsChanged).not.toHaveBeenCalled()
  })

  it('"update automatically" reaches the updater', () => {
    apply()
    forget()
    settings.update({ autoUpdate: false })
    expect(updater.setAutomatic).toHaveBeenCalledWith(false)
  })

  it('"start with Windows" reaches the login item', () => {
    apply()
    forget()
    settings.update({ startWithWindows: true })
    expect(setStartWithWindows).toHaveBeenCalledWith(true)
  })

  it.each([true, false])('magnet links and torrent files, saved as %s: once at the start', (on) => {
    settings.update({ openTorrentLinks: on })
    apply()
    expect(setTorrentLinks.mock.calls).toEqual([[on]])
  })

  it('and again whenever that switch changes', () => {
    apply()
    forget()
    settings.update({ openTorrentLinks: false })
    settings.update({ openTorrentLinks: true })
    expect(setTorrentLinks.mock.calls).toEqual([[false], [true]])
    expect(setStartWithWindows).not.toHaveBeenCalled()
  })

  it.each<Theme>(['system', 'light', 'dark'])(
    'the theme, saved as %s: once at the start',
    (theme) => {
      settings.update({ theme })
      apply()
      expect(setTheme.mock.calls).toEqual([[theme]])
    }
  )

  it('and again whenever the theme changes', () => {
    apply()
    forget()
    settings.update({ theme: 'dark' })
    settings.update({ theme: 'dark' })
    settings.update({ theme: 'system' })
    expect(setTheme.mock.calls).toEqual([['dark'], ['system']])
    expect(setTorrentLinks).not.toHaveBeenCalled()
  })

  it.each<Partial<Settings>>([
    { connectionsPerDownload: 4 },
    { baseFolder: 'D:\\dl' },
    { whenDownloadStarts: 'show' },
    { shutdownWhenDone: true },
    { blockedTypes: ['pdf'] },
    { categoryFolders: { video: 'D:\\Films' } as Settings['categoryFolders'] },
    // Read by the manager as each download starts: nothing is applied when they change.
    { unfinishedOn: false },
    { unfinishedFolder: 'D:\\Fast' }
  ])('a change of %j applies nothing', (patch) => {
    apply()
    forget()
    settings.update(patch)
    expect(engine.calls).toEqual([])
    expect(manager.settingsChanged).not.toHaveBeenCalled()
    expect(scheduler.check).not.toHaveBeenCalled()
    expect(updater.setAutomatic).not.toHaveBeenCalled()
    expect(setStartWithWindows).not.toHaveBeenCalled()
    expect(setTorrentLinks).not.toHaveBeenCalled()
    expect(setTheme).not.toHaveBeenCalled()
  })

  it('stops applying after the returned function is called', () => {
    const stop = apply()
    forget()
    stop()
    settings.update({
      speedLimitOn: true,
      maxSimultaneous: 5,
      autoUpdate: false,
      theme: 'dark'
    })
    expect(setTheme).not.toHaveBeenCalled()
    expect(engine.calls).toEqual([])
    expect(manager.settingsChanged).not.toHaveBeenCalled()
    expect(updater.setAutomatic).not.toHaveBeenCalled()
  })

  it('a limit the engine refuses does not break saving the setting', async () => {
    apply()
    engine.setSpeedLimit = vi.fn(async () => {
      throw new Error('engine is not running')
    })
    expect(() => settings.update({ speedLimitOn: true })).not.toThrow()
    await Promise.resolve()
    expect(settings.get().speedLimitOn).toBe(true)
  })
})
