import { StrictMode } from 'react'
import { act, render } from '@testing-library/react'
import type { Mock } from 'vitest'
import App from '../../src/renderer/src/App'
import type { Api } from '../../src/shared/api'
import {
  CATEGORY_LABELS,
  type DownloadRow,
  type EngineStatus,
  type OutsideTorrent,
  type Settings,
  type UpdateStatus,
  type VideoEngineStatus
} from '../../src/shared/types'
import { defaultSettings } from '../../src/main/settings/settings'

/** The window's way to the main process, answered by the test. */
export type FakeApi = { [K in keyof Api]: Mock<Api[K]> }

const SAVED = defaultSettings('C:\\Users\\me\\Downloads')
const UPDATE: UpdateStatus = {
  state: 'idle',
  currentVersion: '0.2.0',
  newVersion: null,
  percent: null,
  message: null,
  checkedAt: null
}

export interface Rendered {
  api: FakeApi
  /** What the main process sends when the list or the engine changes. */
  pushRows(next: DownloadRow[]): void
  pushStatus(next: EngineStatus): void
  pushSettings(next: Partial<Settings>): void
  pushUpdate(next: Partial<UpdateStatus>): void
  pushCountdown(secondsLeft: number | null): void
  pushVideo(next: VideoEngineStatus): void
  /** A torrent arrives from outside the window. */
  pushOutside(next: OutsideTorrent): Promise<void>
}

/** Draws the whole window over a main process that has these rows. */
export function renderApp(
  rows: DownloadRow[],
  over: {
    engineStatus?: EngineStatus
    settings?: Partial<Settings>
    update?: Partial<UpdateStatus>
    video?: Api['videoEngineStatus']
    /** The torrents from outside that wait when the window opens. */
    outside?: OutsideTorrent[]
    /** As main.tsx renders it: in development every effect then runs twice. */
    strict?: boolean
  } = {}
): Rendered {
  const outside = [...(over.outside ?? [])]
  const outsideListeners = new Set<() => void>()
  let rowsChanged: ((rows: DownloadRow[]) => void) | null = null
  let statusChanged: ((status: EngineStatus) => void) | null = null
  let settingsChanged: ((settings: Settings) => void) | null = null
  let updateChanged: ((status: UpdateStatus) => void) | null = null
  let countdownChanged: ((secondsLeft: number | null) => void) | null = null
  // The app and the Settings screen both listen.
  const videoListeners = new Set<(status: VideoEngineStatus) => void>()
  let saved: Settings = { ...SAVED, ...over.settings }
  const api = {
    listDownloads: vi.fn<Api['listDownloads']>(async () => rows),
    downloadDetails: vi.fn<Api['downloadDetails']>(async () => null),
    folderInfo: vi.fn<Api['folderInfo']>(async (folder, category) => ({
      folder: folder ?? `C:\\Users\\me\\Downloads\\${CATEGORY_LABELS[category]}`,
      freeBytes: 45.2 * 1024 ** 3,
      problem: null
    })),
    addUrl: vi.fn<Api['addUrl']>(async () => ({ ok: true, id: 1 })),
    addVideo: vi.fn<Api['addVideo']>(async () => ({ ok: true, id: 2 })),
    addTorrent: vi.fn<Api['addTorrent']>(async () => ({ ok: true, id: 3 })),
    pickTorrent: vi.fn<Api['pickTorrent']>(async () => null),
    stopTorrentLook: vi.fn<Api['stopTorrentLook']>(async () => {}),
    // As in the main process: the first one waits until the window says that it was shown.
    outsideTorrent: vi.fn<Api['outsideTorrent']>(async () => outside[0] ?? null),
    outsideTorrentShown: vi.fn<Api['outsideTorrentShown']>(async () => void outside.shift()),
    onOutsideTorrent: vi.fn<Api['onOutsideTorrent']>((cb) => {
      outsideListeners.add(cb)
      return () => outsideListeners.delete(cb)
    }),
    pause: vi.fn<Api['pause']>(async () => {}),
    resume: vi.fn<Api['resume']>(async () => {}),
    setLater: vi.fn<Api['setLater']>(async () => {}),
    getSettings: vi.fn<Api['getSettings']>(async () => saved),
    updateSettings: vi.fn<Api['updateSettings']>(async (patch) => {
      saved = { ...saved, ...patch }
      return saved
    }),
    pickFolder: vi.fn<Api['pickFolder']>(async () => null),
    updateStatus: vi.fn<Api['updateStatus']>(async () => ({ ...UPDATE, ...over.update })),
    checkForUpdates: vi.fn<Api['checkForUpdates']>(async () => {}),
    downloadUpdate: vi.fn<Api['downloadUpdate']>(async () => {}),
    installUpdate: vi.fn<Api['installUpdate']>(async () => {}),
    cancelShutdown: vi.fn<Api['cancelShutdown']>(async () => {}),
    showTestNotification: vi.fn<Api['showTestNotification']>(async () => {}),
    openNotificationSettings: vi.fn<Api['openNotificationSettings']>(async () => {}),
    // The answer never comes: the Browser link group stays as it is first drawn.
    browserLinkStatus: vi.fn<Api['browserLinkStatus']>(() => new Promise(() => {})),
    repairBrowserLink: vi.fn<Api['repairBrowserLink']>(() => new Promise(() => {})),
    showExtensionFolder: vi.fn<Api['showExtensionFolder']>(async () => {}),
    onBrowserLinkStatus: vi.fn<Api['onBrowserLinkStatus']>(() => () => {}),
    // Unless a test gives one, the answer never comes: the Video group stays as it is first drawn.
    videoEngineStatus: vi.fn<Api['videoEngineStatus']>(over.video ?? (() => new Promise(() => {}))),
    updateVideoEngine: vi.fn<Api['updateVideoEngine']>(() => new Promise(() => {})),
    onVideoEngineStatus: vi.fn<Api['onVideoEngineStatus']>((cb) => {
      videoListeners.add(cb)
      return () => videoListeners.delete(cb)
    }),
    // The answer never comes: the Torrents group stays as it is first drawn.
    torrentLinkStatus: vi.fn<Api['torrentLinkStatus']>(() => new Promise(() => {})),
    onSettingsChanged: vi.fn<Api['onSettingsChanged']>((cb) => {
      settingsChanged = cb
      return () => {
        settingsChanged = null
      }
    }),
    onUpdateStatus: vi.fn<Api['onUpdateStatus']>((cb) => {
      updateChanged = cb
      return () => {
        updateChanged = null
      }
    }),
    onShutdownCountdown: vi.fn<Api['onShutdownCountdown']>((cb) => {
      countdownChanged = cb
      return () => {
        countdownChanged = null
      }
    }),
    retry: vi.fn<Api['retry']>(async () => {}),
    restart: vi.fn<Api['restart']>(async () => {}),
    remove: vi.fn<Api['remove']>(async () => {}),
    clearFinished: vi.fn<Api['clearFinished']>(async () => 0),
    openFile: vi.fn<Api['openFile']>(async () => {}),
    showInFolder: vi.fn<Api['showInFolder']>(async () => {}),
    openSourcePage: vi.fn<Api['openSourcePage']>(async () => {}),
    engineStatus: vi.fn<Api['engineStatus']>(async () => over.engineStatus ?? 'ready'),
    onDownloadsChanged: vi.fn<Api['onDownloadsChanged']>((cb) => {
      rowsChanged = cb
      return () => {
        rowsChanged = null
      }
    }),
    onEngineStatus: vi.fn<Api['onEngineStatus']>((cb) => {
      statusChanged = cb
      return () => {
        statusChanged = null
      }
    })
  }
  window.api = api
  render(<App />, over.strict ? { wrapper: StrictMode } : {})
  return {
    api,
    pushRows: (next: DownloadRow[]) => act(() => rowsChanged?.(next)),
    pushStatus: (next: EngineStatus) => act(() => statusChanged?.(next)),
    pushSettings: (next) => {
      saved = { ...saved, ...next }
      act(() => settingsChanged?.(saved))
    },
    pushUpdate: (next) => act(() => updateChanged?.({ ...UPDATE, ...over.update, ...next })),
    pushCountdown: (secondsLeft) => act(() => countdownChanged?.(secondsLeft)),
    pushVideo: (next) => act(() => videoListeners.forEach((cb) => cb(next))),
    pushOutside: (next) =>
      act(async () => {
        outside.push(next)
        outsideListeners.forEach((cb) => cb())
      })
  }
}
