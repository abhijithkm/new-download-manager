import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import App from '../../src/renderer/src/App'
import type { Api } from '../../src/shared/api'
import type {
  AddResult,
  DownloadRow,
  EngineStatus,
  OutsideTorrent,
  Settings,
  UpdateStatus,
  VideoEngineStatus,
  VideoOffer
} from '../../src/shared/types'
import type { Mock } from 'vitest'
import { defaultSettings } from '../../src/main/settings/settings'
import { row } from '../helpers/row'

type FakeApi = { [K in keyof Api]: Mock<Api[K]> }

const SAVED = defaultSettings('C:\\Users\\me\\Downloads')
const UPDATE: UpdateStatus = {
  state: 'idle',
  currentVersion: '0.2.0',
  newVersion: null,
  percent: null,
  message: null,
  checkedAt: null
}

interface Rendered {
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

function renderApp(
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

let user: UserEvent

beforeEach(() => {
  user = userEvent.setup()
})

describe('what the window shows', () => {
  it('shows rows, summary tiles and category counts', async () => {
    renderApp([
      row({
        id: 1,
        fileName: 'movie.mp4',
        category: 'video',
        status: 'running',
        speedBps: 8808038
      }),
      row({ id: 2, fileName: 'a.zip', category: 'archives', status: 'queued' })
    ])
    expect(await screen.findByText('movie.mp4')).toBeVisible()
    expect(within(screen.getByTestId('tile-speed')).getByText('8.4 MB/s')).toBeVisible()
    expect(within(screen.getByTestId('tile-active')).getByText('1')).toBeVisible()
    expect(within(screen.getByRole('button', { name: /^Video/ })).getByText('1')).toBeVisible()
  })

  it('labels the summary tiles and counts queued and finished rows', async () => {
    renderApp([
      row({ id: 1, fileName: 'a.zip', status: 'queued' }),
      row({ id: 2, fileName: 'b.zip', status: 'done', finishedAt: new Date().toISOString() })
    ])
    await screen.findByText('a.zip')
    expect(within(screen.getByTestId('tile-speed')).getByText('Speed now')).toBeVisible()
    expect(within(screen.getByTestId('tile-active')).getByText('Active')).toBeVisible()
    expect(within(screen.getByTestId('tile-queued')).getByText('Queued')).toBeVisible()
    expect(within(screen.getByTestId('tile-queued')).getByText('1')).toBeVisible()
    expect(within(screen.getByTestId('tile-done')).getByText('Done today')).toBeVisible()
    expect(within(screen.getByTestId('tile-done')).getByText('1')).toBeVisible()
  })

  it('says how many downloads are active in the header, or Idle', async () => {
    const { pushRows } = renderApp([row({ id: 1, fileName: 'a.zip', status: 'running' })])
    expect(await screen.findByText('1 active')).toBeVisible()
    pushRows([row({ id: 1, fileName: 'a.zip', status: 'paused' })])
    expect(screen.getByText('Idle')).toBeVisible()
  })

  it('shows the percentage and a progress bar while running with a known size', async () => {
    renderApp([
      row({ id: 1, fileName: 'a.zip', status: 'running', totalBytes: 1000, doneBytes: 625 }),
      row({ id: 2, fileName: 'b.zip', status: 'paused', totalBytes: 1000, doneBytes: 250 }),
      row({ id: 3, fileName: 'c.zip', status: 'queued' }),
      row({ id: 4, fileName: 'd.zip', status: 'done' }),
      row({ id: 5, fileName: 'e.zip', status: 'failed', error: 'Network problem' })
    ])
    await screen.findByText('a.zip')
    expect(screen.getByText('62%')).toBeVisible()
    expect(screen.getByText('Paused')).toBeVisible()
    expect(screen.getByText('Done')).toBeVisible()
    expect(screen.getByText('Failed')).toBeVisible()
    expect(screen.getByText('Network problem')).toBeVisible()
    const bars = screen.getAllByRole('progressbar')
    expect(bars.map((bar) => bar.getAttribute('aria-valuenow'))).toEqual(['62', '25'])
  })

  // Review Focus 2
  it('shows no percentage or bar when the size is unknown', async () => {
    renderApp([row({ fileName: 's.bin', status: 'running', totalBytes: null, doneBytes: 5000 })])
    await screen.findByText('s.bin')
    expect(screen.getByText('Running')).toBeVisible()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it("shows a row's note as a second line", async () => {
    renderApp([
      row({ fileName: 'a.zip', status: 'running', note: 'Resume not available for this server' })
    ])
    expect(await screen.findByText('Resume not available for this server')).toBeVisible()
  })

  it('gives a long file name in full as its title', async () => {
    const name = 'a-very-long-file-name-'.repeat(8) + '.zip'
    renderApp([row({ fileName: name })])
    expect(await screen.findByText(name)).toHaveAttribute('title', name)
  })

  it('shows the facts line with size, speed, time left and connections', async () => {
    renderApp([
      row({
        fileName: 'talk.mp4',
        status: 'running',
        doneBytes: 780140544,
        totalBytes: 1288490189,
        speedBps: 8808038,
        connections: 8
      })
    ])
    expect(
      await screen.findByText('744 MB of 1.2 GB · 8.4 MB/s · 58 s left · 8 connections')
    ).toBeVisible()
  })

  it('shows the empty state', async () => {
    renderApp([])
    expect(await screen.findByText('No downloads yet')).toBeVisible()
    expect(screen.getByText('Add a web address to start one.')).toBeVisible()
  })

  // Review Focus 5
  it('shows a banner and stays usable when the engine is down', async () => {
    renderApp([], { engineStatus: 'down' })
    expect(await screen.findByText('Download engine could not start')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Add URL' })).toBeEnabled()
  })

  it('shows no banner while the engine is ready or restarting', async () => {
    const { pushStatus } = renderApp([])
    await screen.findByText('No downloads yet')
    expect(screen.queryByText('Download engine could not start')).toBeNull()
    pushStatus('restarting')
    expect(screen.queryByText('Download engine could not start')).toBeNull()
    pushStatus('down')
    expect(screen.getByText('Download engine could not start')).toBeVisible()
    pushStatus('ready')
    expect(screen.queryByText('Download engine could not start')).toBeNull()
  })

  describe('the video engine banner', () => {
    const words = 'Video engine could not start'
    const video = (state: VideoEngineStatus['state']): VideoEngineStatus => ({
      state,
      version: state === 'down' ? null : '2026.12.12',
      checkedAt: null
    })

    it('shows while the engine is down, and goes when it is ready', async () => {
      const { pushVideo } = renderApp([], { video: async () => video('down') })
      const banner = await screen.findByRole('alert')
      expect(banner).toBeVisible()
      expect(banner.textContent).toBe(words)
      expect(banner).toHaveClass('banner')
      pushVideo(video('ready'))
      expect(screen.queryByText(words)).toBeNull()
    })

    it('is not there while the engine is ready or updating, and shows when it goes down', async () => {
      const { pushVideo } = renderApp([], { video: async () => video('ready') })
      await screen.findByText('No downloads yet')
      expect(screen.queryByText(words)).toBeNull()
      pushVideo(video('updating'))
      expect(screen.queryByText(words)).toBeNull()
      pushVideo(video('down'))
      expect(screen.getByText(words)).toBeVisible()
    })

    it('is not there before the first answer, nor when the question fails', async () => {
      let refuse: (reason: Error) => void = () => {}
      const { api } = renderApp([], {
        video: () => new Promise((_, reject) => (refuse = reject))
      })
      await screen.findByText('No downloads yet')
      expect(api.videoEngineStatus).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole('alert')).toBeNull()
      await act(async () => refuse(new Error('boom')))
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('keeps a pushed status when the first answer comes after it', async () => {
      let answer: (status: VideoEngineStatus) => void = () => {}
      const { pushVideo } = renderApp([], {
        video: () => new Promise((resolve) => (answer = resolve))
      })
      await screen.findByText('No downloads yet')
      pushVideo(video('down'))
      await act(async () => answer(video('ready')))
      expect(screen.getByText(words)).toBeVisible()
    })

    it('shows beside the other banner when both engines are down', async () => {
      renderApp([], { engineStatus: 'down', video: async () => video('down') })
      expect(await screen.findByText(words)).toBeVisible()
      expect(screen.getByText('Download engine could not start')).toBeVisible()
      expect(screen.getAllByRole('alert')).toHaveLength(2)
    })
  })

  it('follows changes sent by the main process', async () => {
    const { pushRows } = renderApp([row({ id: 1, fileName: 'a.zip' })])
    await screen.findByText('a.zip')
    pushRows([row({ id: 1, fileName: 'a.zip' }), row({ id: 2, fileName: 'b.zip' })])
    expect(screen.getByText('b.zip')).toBeVisible()
    pushRows([])
    expect(screen.getByText('No downloads yet')).toBeVisible()
  })
})

describe('categories', () => {
  it('filters by category', async () => {
    renderApp([
      row({ id: 1, fileName: 'movie.mp4', category: 'video' }),
      row({ id: 2, fileName: 'a.zip', category: 'archives' })
    ])
    await user.click(await screen.findByRole('button', { name: /^Archives/ }))
    expect(screen.queryByText('movie.mp4')).toBeNull()
    expect(screen.getByText('a.zip')).toBeVisible()
  })

  it('starts on All, lists the seven entries and has no entry for other files', async () => {
    renderApp([row({ id: 1, fileName: 'thing.xyz', category: 'other' })])
    expect(await screen.findByText('thing.xyz')).toBeVisible()
    expect(screen.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true')
    for (const label of [
      'All',
      'Video',
      'Music',
      'Documents',
      'Programs',
      'Archives',
      'Torrents'
    ]) {
      expect(screen.getByRole('button', { name: new RegExp(`^${label}`) })).toBeVisible()
    }
    expect(screen.queryByRole('button', { name: /^Other/ })).toBeNull()
    expect(within(screen.getByRole('button', { name: /^Torrents/ })).getByText('0')).toBeVisible()
    expect(within(screen.getByRole('button', { name: /^All/ })).getByText('1')).toBeVisible()
  })

  it('says so when a category has nothing in it', async () => {
    renderApp([row({ id: 1, fileName: 'movie.mp4', category: 'video' })])
    await user.click(await screen.findByRole('button', { name: /^Music/ }))
    expect(screen.getByText('No downloads in Music')).toBeVisible()
    expect(screen.queryByText('No downloads yet')).toBeNull()
  })
})

describe('selecting and acting on rows', () => {
  it('disables row actions until a row is selected, then acts on the selection', async () => {
    const { api } = renderApp([row({ id: 7, fileName: 'a.zip', status: 'running' })])
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Resume' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
    await user.click(screen.getByText('a.zip'))
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenCalledWith([7])
  })

  it('extends the selection with Ctrl-click and Shift-click', async () => {
    const { api } = renderApp([
      row({ id: 1, fileName: 'a.zip', status: 'running' }),
      row({ id: 2, fileName: 'b.zip', status: 'running' }),
      row({ id: 3, fileName: 'c.zip', status: 'running' }),
      row({ id: 4, fileName: 'd.zip', status: 'running' })
    ])
    await user.click(await screen.findByText('a.zip'))
    await user.keyboard('{Control>}')
    await user.click(screen.getByText('c.zip'))
    await user.keyboard('{/Control}')
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([1, 3])

    await user.click(screen.getByText('b.zip'))
    await user.keyboard('{Shift>}')
    await user.click(screen.getByText('d.zip'))
    await user.keyboard('{/Shift}')
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([2, 3, 4])

    await user.keyboard('{Control>}')
    await user.click(screen.getByText('c.zip'))
    await user.keyboard('{/Control}')
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([2, 4])
  })

  it('marks the selected rows', async () => {
    renderApp([row({ id: 1, fileName: 'a.zip' }), row({ id: 2, fileName: 'b.zip' })])
    await user.click(await screen.findByText('b.zip'))
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.getAttribute('aria-selected'))).toEqual(['false', 'true'])
  })

  it('drops the selection when the category changes', async () => {
    renderApp([
      row({ id: 1, fileName: 'movie.mp4', category: 'video' }),
      row({ id: 2, fileName: 'a.zip', category: 'archives' })
    ])
    await user.click(await screen.findByText('movie.mp4'))
    expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: /^Archives/ }))
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('forgets a selected row that has gone', async () => {
    const { pushRows } = renderApp([
      row({ id: 1, fileName: 'a.zip' }),
      row({ id: 2, fileName: 'b.zip' })
    ])
    await user.click(await screen.findByText('a.zip'))
    pushRows([row({ id: 2, fileName: 'b.zip' })])
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('resumes paused rows and retries failed ones', async () => {
    const { api } = renderApp([
      row({ id: 1, fileName: 'a.zip', status: 'paused' }),
      row({ id: 2, fileName: 'b.zip', status: 'failed', error: 'Network problem' })
    ])
    await user.click(await screen.findByText('a.zip'))
    await user.keyboard('{Shift>}')
    await user.click(screen.getByText('b.zip'))
    await user.keyboard('{/Shift}')
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    expect(api.resume).toHaveBeenCalledWith([1])
    expect(api.retry).toHaveBeenCalledWith([2])
  })

  it('selects with the keyboard and opens the delete dialog on the Delete key', async () => {
    renderApp([row({ id: 1, fileName: 'a.zip' }), row({ id: 2, fileName: 'b.zip' })])
    await user.click(await screen.findByText('a.zip'))
    await user.keyboard('{ArrowDown}')
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual([
      'false',
      'true'
    ])
    await user.keyboard('{Delete}')
    expect(screen.getByText('Delete 1 download?')).toBeVisible()
  })

  it('clears finished rows', async () => {
    const { api } = renderApp([row({ status: 'done' })])
    await user.click(await screen.findByRole('button', { name: 'Clear finished' }))
    expect(api.clearFinished).toHaveBeenCalled()
  })

  it('disables Clear finished when no row is done', async () => {
    renderApp([row({ fileName: 'a.zip', status: 'running' })])
    await screen.findByText('a.zip')
    expect(screen.getByRole('button', { name: 'Clear finished' })).toBeDisabled()
  })

  it('opens a finished file on double-click', async () => {
    const { api } = renderApp([row({ id: 9, fileName: 'a.zip', status: 'done' })])
    await user.dblClick(await screen.findByText('a.zip'))
    expect(api.openFile).toHaveBeenCalledWith(9)
  })

  it('does not open an unfinished row on double-click', async () => {
    const { api } = renderApp([row({ id: 9, fileName: 'a.zip', status: 'running' })])
    await user.dblClick(await screen.findByText('a.zip'))
    expect(api.openFile).not.toHaveBeenCalled()
  })

  it('shows the reason when an action fails, and lets it be dismissed', async () => {
    const { api } = renderApp([row({ id: 9, fileName: 'a.zip', status: 'done' })])
    api.openFile.mockRejectedValue(
      new Error("Error invoking remote method 'downloads:openFile': Error: Could not open the file")
    )
    await user.dblClick(await screen.findByText('a.zip'))
    expect(await screen.findByText('Could not open the file')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Could not open the file')).toBeNull()
  })
})

describe('adding', () => {
  it('adds an address and closes the dialog', async () => {
    const { api } = renderApp([])
    api.addUrl.mockResolvedValue({ ok: true, id: 1 })
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://h/a.zip')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(api.addUrl).toHaveBeenCalledWith('https://h/a.zip', false)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('adds for later when "Download later" is ticked', async () => {
    const { api } = renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://h/a.zip')
    expect(screen.getByLabelText('Download later')).not.toBeChecked()
    await user.click(screen.getByLabelText('Download later'))
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(api.addUrl).toHaveBeenCalledWith('https://h/a.zip', true)
  })

  it('says under "Download later" when such a download starts', async () => {
    const { pushSettings } = renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    expect(screen.getByLabelText('Download later')).toHaveAccessibleDescription(
      'The schedule is off, so it waits until you resume it.'
    )
    // True whether the schedule's hours are running now or still to come.
    pushSettings({ scheduleOn: true, scheduleStart: '01:00', scheduleStop: '05:30' })
    expect(screen.getByLabelText('Download later')).toHaveAccessibleDescription(
      'It runs in the hours of the schedule, from 01:00 to 05:30.'
    )
  })

  it('keeps the dialog open and shows the reason when adding fails', async () => {
    const { api } = renderApp([])
    api.addUrl.mockResolvedValue({ ok: false, message: 'Server answered 404' })
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://h/x')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Server answered 404')).toBeVisible()
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('offers the address field with its hint, ready to type in', async () => {
    renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    const field = screen.getByRole('textbox')
    expect(field).toHaveAttribute('placeholder', 'https://example.com/file.zip')
    expect(field).toHaveFocus()
  })

  it('adds when Enter is pressed in the field', async () => {
    const { api } = renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://h/a.zip{Enter}')
    expect(api.addUrl).toHaveBeenCalledWith('https://h/a.zip', false)
  })

  it('closes on Cancel and on Escape without adding', async () => {
    const { api } = renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add URL' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.addUrl).not.toHaveBeenCalled()
  })

  it('stays open with a plain message when the request itself fails', async () => {
    const { api } = renderApp([])
    api.addUrl.mockRejectedValue(new Error('boom'))
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://h/a.zip')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('Could not add the download')).toBeVisible()
    expect(screen.getByRole('dialog')).toBeVisible()
  })
})

describe('choosing a video quality', () => {
  const offer: VideoOffer = {
    id: 7,
    title: 'My clip',
    choices: [
      {
        format: '299+140',
        label: '1080p60',
        height: 1080,
        totalBytes: 61000000,
        approximate: false
      },
      { format: '18', label: '360p', height: 360, totalBytes: 5242880, approximate: true }
    ],
    preferred: 0
  }

  /** Opens the dialog, types an address and asks; addUrl answers with the offer. */
  async function askForQualities(preferred = 0): Promise<FakeApi> {
    const { api } = renderApp([])
    api.addUrl.mockResolvedValue({
      ok: false,
      message: 'Choose a quality',
      video: { ...offer, preferred }
    })
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://v/watch?v=1')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await screen.findByRole('radiogroup', { name: 'Quality' })
    return api
  }

  it('shows the title and one radio for each quality, the preferred one chosen', async () => {
    await askForQualities()
    expect(screen.getByText('My clip')).toBeVisible()
    const radios = within(screen.getByRole('radiogroup', { name: 'Quality' })).getAllByRole('radio')
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual([
      '1080p60 · MP4 · 58 MB',
      '360p · MP4 · about 5.0 MB'
    ])
    expect(radios[0]).toBeChecked()
    expect(radios[0]).toHaveFocus()
    expect(radios[1]).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Download' })).toHaveClass('strong')
  })

  it('keeps Shift+Tab inside the dialog when the checked quality is not the first row', async () => {
    await askForQualities(1)
    expect(screen.getByRole('radio', { name: /360p/ })).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByRole('button', { name: 'Download' })).toHaveFocus()
  })

  it('takes Tab from Download to the checked quality, not to the first row', async () => {
    await askForQualities(1)
    screen.getByRole('button', { name: 'Download' }).focus()
    await user.tab()
    expect(screen.getByRole('radio', { name: /360p/ })).toHaveFocus()
  })

  it('adds the chosen quality and closes the dialog', async () => {
    const api = await askForQualities()
    await user.click(screen.getByRole('radio', { name: /360p/ }))
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(api.addVideo).toHaveBeenCalledWith(7, '18', false)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('passes "Download later" along', async () => {
    const api = await askForQualities()
    await user.click(screen.getByLabelText('Download later'))
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(api.addVideo).toHaveBeenCalledWith(7, '299+140', true)
  })

  it('goes back to the address, still in the field, without adding', async () => {
    const api = await askForQualities()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('textbox')).toHaveValue('https://v/watch?v=1')
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(api.addVideo).not.toHaveBeenCalled()
  })

  it('shows the reason and keeps the list when the main process refuses', async () => {
    const api = await askForQualities()
    api.addVideo.mockResolvedValue({
      ok: false,
      message: 'That list is out of date. Add the address again.'
    })
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That list is out of date. Add the address again.'
    )
    expect(screen.getByRole('radiogroup', { name: 'Quality' })).toBeVisible()
  })

  it('says so in plain words when the request itself fails', async () => {
    const api = await askForQualities()
    api.addVideo.mockRejectedValue(new Error('boom'))
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the download')
    expect(screen.getByRole('radiogroup', { name: 'Quality' })).toBeVisible()
  })

  it('says it is checking while the address is asked about', async () => {
    const { api } = renderApp([])
    let answer: (r: Awaited<ReturnType<Api['addUrl']>>) => void = () => {}
    api.addUrl.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://v/watch?v=1')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByRole('status')).toHaveTextContent('Checking the address…')
    answer({ ok: false, message: 'Choose a quality', video: offer })
    await screen.findByRole('radiogroup', { name: 'Quality' })
    expect(screen.queryByText('Checking the address…')).toBeNull()
  })

  it('still shows a plain refusal under the field', async () => {
    const { api } = renderApp([])
    api.addUrl.mockResolvedValue({ ok: false, message: 'No video found on this page' })
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://v/none')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('No video found on this page')).toBeVisible()
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.queryByText('Checking the address…')).toBeNull()
  })

  it('keeps Back and Download in reach while it adds, and a press on them does nothing', async () => {
    const api = await askForQualities()
    api.addVideo.mockReturnValue(new Promise(() => {}))
    const download = screen.getByRole('button', { name: 'Download' })
    const back = screen.getByRole('button', { name: 'Back' })
    await user.click(download)
    for (const button of [download, back]) {
      expect(button).not.toHaveAttribute('disabled')
      expect(button).toHaveAttribute('aria-disabled', 'true')
    }
    expect(download).toHaveFocus()
    await user.click(download)
    await user.click(back)
    expect(api.addVideo).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('radiogroup', { name: 'Quality' })).toBeVisible()
  })

  it('puts the keyboard on the chosen quality after a refused Download', async () => {
    const api = await askForQualities()
    api.addVideo.mockResolvedValue({ ok: false, message: 'Could not add the download' })
    await user.click(screen.getByRole('radio', { name: /360p/ }))
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the download')
    expect(screen.getByRole('radio', { name: /360p/ })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Download' })).toHaveAttribute(
      'aria-disabled',
      'false'
    )
  })
})

describe('the keyboard in a dialog', () => {
  /** Opens the Add dialog and clicks Add; the answer to the address is held back. */
  async function addAndWait(): Promise<{
    api: FakeApi
    answer(result: Awaited<ReturnType<Api['addUrl']>>): void
    pushCountdown: Rendered['pushCountdown']
  }> {
    const { api, pushCountdown } = renderApp([])
    let answer: (result: Awaited<ReturnType<Api['addUrl']>>) => void = () => {}
    api.addUrl.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    await user.type(screen.getByRole('textbox'), 'https://v/watch?v=1')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    return { api, answer: (result) => answer(result), pushCountdown }
  }

  /** Takes the keyboard away from the dialog, to the page itself. */
  function leaveDialog(): void {
    act(() => (document.activeElement as HTMLElement).blur())
    expect(document.body).toHaveFocus()
  }

  it('stays inside while the address is checked, and Escape closes', async () => {
    await addAndWait()
    const add = screen.getByRole('button', { name: 'Add' })
    // Chromium takes the keyboard away from a button that gets "disabled"; jsdom does not.
    expect(add).not.toHaveAttribute('disabled')
    expect(add).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('goes to the address field after a refused Add', async () => {
    const { answer } = await addAndWait()
    answer({ ok: false, message: 'No video found on this page' })
    expect(await screen.findByText('No video found on this page')).toBeVisible()
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  it('asks once when Add is pressed twice', async () => {
    const { api } = await addAndWait()
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(api.addUrl).toHaveBeenCalledTimes(1)
  })

  it('Escape closes the dialog when the keyboard is on the page', async () => {
    renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    leaveDialog()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Tab comes back to the first stop when the keyboard is on the page', async () => {
    renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    leaveDialog()
    await user.tab()
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  it('only the dialog opened last answers, one Escape for each', async () => {
    const { api, pushCountdown } = renderApp([])
    api.cancelShutdown.mockImplementation(async () => pushCountdown(null))
    await user.click(await screen.findByRole('button', { name: 'Add URL' }))
    pushCountdown(30)
    leaveDialog()
    await user.keyboard('{Escape}')
    expect(api.cancelShutdown).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog', { name: 'Add a download' })).toBeVisible()
    leaveDialog()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.cancelShutdown).toHaveBeenCalledTimes(1)
  })

  describe('when the answer comes under the shut-down countdown', () => {
    const refusal: AddResult = { ok: false, message: 'No video found on this page' }
    const qualities: AddResult = {
      ok: false,
      message: 'Choose a quality',
      video: {
        id: 7,
        title: 'My clip',
        choices: [
          { format: '22', label: '720p', height: 720, totalBytes: 9000000, approximate: false },
          { format: '18', label: '360p', height: 360, totalBytes: 5242880, approximate: false }
        ],
        preferred: 1
      }
    }
    const answers = [
      { what: 'a refusal', result: refusal, shows: refusal.message, stop: 'textbox', name: /./ },
      {
        what: 'a list of qualities',
        result: qualities,
        shows: 'My clip',
        stop: 'radio',
        name: /360p/
      }
    ]
    const keys = ['{Enter}', ' ', '{Escape}']

    it.each(answers.flatMap((answer) => keys.map((key) => ({ ...answer, key }))))(
      '$what leaves the keyboard on Cancel, and "$key" there keeps the PC on',
      async ({ result, shows, stop, name, key }) => {
        const { api, answer, pushCountdown } = await addAndWait()
        api.cancelShutdown.mockImplementation(async () => pushCountdown(null))
        pushCountdown(30)
        const countdown = screen.getByRole('dialog', { name: 'Downloads are done' })
        answer(result)
        await screen.findByText(shows)
        expect(within(countdown).getByRole('button', { name: 'Cancel' })).toHaveFocus()

        await user.keyboard(key)
        expect(api.cancelShutdown).toHaveBeenCalledTimes(1)
        expect(api.addUrl).toHaveBeenCalledTimes(1)
        expect(countdown).not.toBeInTheDocument()

        // The Add dialog is still open, and Tab reaches its first stop.
        expect(screen.getByRole('dialog', { name: 'Add a download' })).toBeVisible()
        await user.tab()
        expect(screen.getByRole(stop, { name })).toHaveFocus()
      }
    )

    it.each(answers)(
      '$what does not take the keyboard from the page either',
      async ({ result, shows }) => {
        const { api, answer, pushCountdown } = await addAndWait()
        pushCountdown(30)
        // A click on the countdown's words does this.
        leaveDialog()
        answer(result)
        await screen.findByText(shows)
        expect(document.body).toHaveFocus()
        await user.keyboard('{Escape}')
        expect(api.cancelShutdown).toHaveBeenCalledTimes(1)
      }
    )
  })
})

describe('deleting', () => {
  it('asks before deleting and passes the tick box', async () => {
    const { api } = renderApp([row({ id: 3, fileName: 'a.zip', status: 'done' })])
    await user.click(await screen.findByText('a.zip'))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete 1 download?')).toBeVisible()
    await user.click(screen.getByRole('checkbox', { name: 'Also delete the file from disk' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(api.remove).toHaveBeenCalledWith([3], true)
  })

  it('keeps the file unless the box is ticked, and counts the rows in the title', async () => {
    const { api } = renderApp([
      row({ id: 3, fileName: 'a.zip', status: 'done' }),
      row({ id: 4, fileName: 'b.zip', status: 'done' })
    ])
    await user.click(await screen.findByText('a.zip'))
    await user.keyboard('{Shift>}')
    await user.click(screen.getByText('b.zip'))
    await user.keyboard('{/Shift}')
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete 2 downloads?')).toBeVisible()
    expect(
      screen.getByRole('checkbox', { name: 'Also delete the file from disk' })
    ).not.toBeChecked()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(api.remove).toHaveBeenCalledWith([3, 4], false)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('deletes nothing on Cancel', async () => {
    const { api } = renderApp([row({ id: 3, fileName: 'a.zip', status: 'done' })])
    await user.click(await screen.findByText('a.zip'))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.remove).not.toHaveBeenCalled()
  })

  it('shows the reason when a file could not be deleted', async () => {
    const { api } = renderApp([row({ id: 3, fileName: 'a.zip', status: 'done' })])
    api.remove.mockRejectedValue(
      new Error("Error invoking remote method 'downloads:remove': Error: Could not delete a.zip")
    )
    await user.click(await screen.findByText('a.zip'))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Could not delete a.zip')).toBeVisible()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the row menu', () => {
  it('offers Retry on a failed row from its menu', async () => {
    const { api } = renderApp([
      row({ id: 4, fileName: 'a.zip', status: 'failed', error: 'Network problem' })
    ])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Retry' }))
    expect(api.retry).toHaveBeenCalledWith([4])
  })

  it('asks before restarting a finished download, and restarts it on Restart', async () => {
    const { api } = renderApp([row({ id: 4, fileName: 'a.zip', status: 'done', doneBytes: 1000 })])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Restart' }))
    const dialog = screen.getByRole('dialog', { name: 'Restart this download?' })
    expect(api.restart).not.toHaveBeenCalled()
    expect(dialog).toHaveTextContent('a.zip is deleted from disk and downloaded again from zero.')
    await user.click(within(dialog).getByRole('button', { name: 'Restart' }))
    expect(api.restart).toHaveBeenCalledWith([4])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks before restarting a download that has data, and leaves it on Cancel', async () => {
    const { api } = renderApp([row({ id: 4, fileName: 'a.zip', status: 'paused', doneBytes: 400 })])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Restart' }))
    const dialog = screen.getByRole('dialog', { name: 'Restart this download?' })
    expect(dialog).toHaveTextContent(
      'The part of a.zip downloaded so far is deleted and the download starts again from zero.'
    )
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(api.restart).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers Show in folder, Copy address and Restart, and Retry only on a failed row', async () => {
    const { api } = renderApp([
      row({ id: 4, fileName: 'a.zip', status: 'running', url: 'https://h/a.zip' })
    ])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Download later',
      'Show in folder',
      'Copy address',
      'Restart'
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Show in folder' }))
    expect(api.showInFolder).toHaveBeenCalledWith(4)
    expect(screen.queryByRole('menu')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Restart' }))
    expect(api.restart).toHaveBeenCalledWith([4])

    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Copy address' }))
    expect(await navigator.clipboard.readText()).toBe('https://h/a.zip')
  })

  it('offers "Open source page" for a download that a browser handed over', async () => {
    const { api } = renderApp([
      row({
        id: 4,
        fileName: 'a.zip',
        status: 'failed',
        error: 'Link expired',
        sourcePage: 'https://page.test/dl'
      })
    ])
    expect(await screen.findByText('Link expired')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'More' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Retry',
      'Download later',
      'Show in folder',
      'Open source page',
      'Copy address',
      'Restart'
    ])
    await user.click(screen.getByRole('menuitem', { name: 'Open source page' }))
    expect(api.openSourcePage).toHaveBeenCalledWith(4)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('has no "Open source page" for a download added by hand', async () => {
    renderApp([row({ id: 4, fileName: 'a.zip' })])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    expect(screen.getByRole('menu')).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Open source page' })).toBeNull()
  })

  it('says so when the source page cannot be opened', async () => {
    const { api } = renderApp([
      row({ id: 4, fileName: 'a.zip', sourcePage: 'https://page.test/dl' })
    ])
    api.openSourcePage.mockRejectedValue(new Error('Could not open the page'))
    await user.click(await screen.findByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Open source page' }))
    expect(await screen.findByText('Could not open the page')).toBeVisible()
  })

  it('opens on right-click and closes on Escape', async () => {
    renderApp([row({ id: 4, fileName: 'a.zip' })])
    fireEvent.contextMenu(await screen.findByText('a.zip'))
    expect(screen.getByRole('menu')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('download later', () => {
  const waiting = row({ id: 7, fileName: 'big.iso', status: 'paused', later: true, doneBytes: 0 })

  it('marks a waiting row "Later" and says it waits for the schedule', async () => {
    renderApp([waiting], { settings: { scheduleOn: true } })
    const item = (await screen.findByText('big.iso')).closest('li') as HTMLElement
    expect(within(item).getByText('Later')).toBeVisible()
    expect(within(item).queryByText('Paused')).toBeNull()
    expect(within(item).getByText(/waits for the schedule$/)).toBeVisible()
  })

  it('says it waits for a resume when the schedule is off', async () => {
    const { pushSettings } = renderApp([waiting])
    expect(await screen.findByText(/waits until you resume it$/)).toBeVisible()
    pushSettings({ scheduleOn: true })
    expect(screen.getByText(/waits for the schedule$/)).toBeVisible()
  })

  it('a paused row that is not marked stays "Paused"', async () => {
    renderApp([row({ id: 7, fileName: 'big.iso', status: 'paused' })])
    await screen.findByText('big.iso')
    expect(screen.getByText('Paused')).toBeVisible()
    expect(screen.queryByText('Later')).toBeNull()
  })

  it('offers "Download now" on a waiting row, which resumes it', async () => {
    const { api } = renderApp([waiting])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    expect(screen.queryByRole('menuitem', { name: 'Download later' })).toBeNull()
    await user.click(screen.getByRole('menuitem', { name: 'Download now' }))
    expect(api.resume).toHaveBeenCalledWith([7])
    expect(api.setLater).not.toHaveBeenCalled()
  })

  it('"Download now" on a marked row that already runs only takes the mark off', async () => {
    const { api } = renderApp([row({ id: 7, fileName: 'big.iso', status: 'running', later: true })])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    await user.click(screen.getByRole('menuitem', { name: 'Download now' }))
    expect(api.setLater).toHaveBeenCalledWith([7], false)
    expect(api.resume).not.toHaveBeenCalled()
  })

  it.each(['queued', 'running', 'paused', 'failed'] as const)(
    'offers "Download later" on a %s row that is not marked',
    async (status) => {
      const { api } = renderApp([row({ id: 7, fileName: 'big.iso', status })])
      await user.click(await screen.findByRole('button', { name: 'More' }))
      expect(screen.queryByRole('menuitem', { name: 'Download now' })).toBeNull()
      await user.click(screen.getByRole('menuitem', { name: 'Download later' }))
      expect(api.setLater).toHaveBeenCalledWith([7], true)
    }
  )

  it('offers neither on a finished row', async () => {
    renderApp([row({ id: 7, fileName: 'big.iso', status: 'done', doneBytes: 1000 })])
    await user.click(await screen.findByRole('button', { name: 'More' }))
    expect(screen.queryByRole('menuitem', { name: 'Download later' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Download now' })).toBeNull()
  })
})

describe('settings', () => {
  it('opens from the header and goes back to the downloads', async () => {
    renderApp([row({ id: 1, fileName: 'a.zip' })])
    await screen.findByText('a.zip')
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('heading', { level: 2, name: 'Settings' })).toBeVisible()
    // The list stays where it was, out of sight, so it is as it was on the way back.
    expect(screen.getByText('a.zip')).not.toBeVisible()
    expect(screen.queryByRole('listbox', { name: 'Downloads' })).toBeNull()
    expect(screen.queryByTestId('tile-speed')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Back to downloads' }))
    expect(screen.queryByRole('heading', { level: 2, name: 'Settings' })).toBeNull()
    expect(screen.getByText('a.zip')).toBeVisible()
  })

  it('saves a change through the main process and shows what was saved', async () => {
    const { api } = renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const field = screen.getByLabelText('Downloads at the same time')
    await user.clear(field)
    await user.type(field, '5')
    await user.tab()
    expect(api.updateSettings).toHaveBeenCalledWith({ maxSimultaneous: 5 })
    await waitFor(() => expect(field).toHaveValue(5))
  })

  it('shows the plain reason when the main process refuses a value', async () => {
    const { api } = renderApp([])
    api.updateSettings.mockRejectedValue(
      new Error(
        "Error invoking remote method 'settings:update': Error: Downloads at the same time must be a whole number from 1 to 10"
      )
    )
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const field = screen.getByLabelText('Downloads at the same time')
    await user.clear(field)
    await user.type(field, '99')
    await user.tab()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      /^Downloads at the same time must be a whole number from 1 to 10$/
    )
    expect(field).toHaveValue(3)
  })

  it('follows settings that change in the main process', async () => {
    const { pushSettings } = renderApp([])
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const box = screen.getByLabelText('Shut down Windows when downloads are done')
    pushSettings({ shutdownWhenDone: true })
    expect(box).toBeChecked()
    pushSettings({ shutdownWhenDone: false })
    expect(box).not.toBeChecked()
  })

  it('counts running downloads for "Restart and update"', async () => {
    const { api } = renderApp([row({ id: 1, fileName: 'a.zip', status: 'running' })], {
      update: { state: 'ready', newVersion: '0.3.0' }
    })
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('button', { name: 'Restart and update' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('1 download is running')
    expect(api.installUpdate).not.toHaveBeenCalled()
  })
})

describe('header tags', () => {
  function tags(): string[] {
    const list = screen.queryByRole('list', { name: 'Switched on' })
    return list
      ? within(list)
          .getAllByRole('listitem')
          .map((item) => item.textContent ?? '')
      : []
  }

  it('shows none when nothing is switched on', async () => {
    renderApp([])
    await screen.findByText('No downloads yet')
    expect(tags()).toEqual([])
  })

  it('shows "limit on" and "schedule on" only while they are on', async () => {
    const { pushSettings } = renderApp([], { settings: { speedLimitOn: true } })
    await waitFor(() => expect(tags()).toEqual(['limit on']))
    pushSettings({ scheduleOn: true })
    expect(tags()).toEqual(['limit on', 'schedule on'])
    pushSettings({ speedLimitOn: false })
    expect(tags()).toEqual(['schedule on'])
  })

  it('shows "update ready" once an update is downloaded', async () => {
    const { pushUpdate } = renderApp([])
    await screen.findByText('No downloads yet')
    pushUpdate({ state: 'downloading', newVersion: '0.3.0', percent: 10 })
    expect(tags()).toEqual([])
    pushUpdate({ state: 'ready', newVersion: '0.3.0' })
    expect(tags()).toEqual(['update ready'])
  })
})

describe('shut down when done', () => {
  it('shows the countdown and cancels it', async () => {
    const { api, pushCountdown } = renderApp([])
    await screen.findByText('No downloads yet')
    expect(screen.queryByRole('dialog')).toBeNull()

    pushCountdown(42)
    const dialog = screen.getByRole('dialog', { name: 'Downloads are done' })
    expect(dialog).toHaveTextContent('Windows shuts down in 42 seconds')
    pushCountdown(41)
    expect(dialog).toHaveTextContent('Windows shuts down in 41 seconds')
    pushCountdown(1)
    expect(dialog).toHaveTextContent('Windows shuts down in 1 second')
    expect(dialog).not.toHaveTextContent('1 seconds')

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(api.cancelShutdown).toHaveBeenCalledTimes(1)
  })

  it('goes away when the main process says the countdown is over', async () => {
    const { pushCountdown } = renderApp([])
    await screen.findByText('No downloads yet')
    pushCountdown(10)
    expect(screen.getByRole('dialog')).toBeVisible()
    pushCountdown(null)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Escape cancels the shut-down, never confirms it', async () => {
    const { api, pushCountdown } = renderApp([])
    await screen.findByText('No downloads yet')
    pushCountdown(30)
    await user.keyboard('{Escape}')
    expect(api.cancelShutdown).toHaveBeenCalledTimes(1)
  })
})
