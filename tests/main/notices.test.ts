import {
  createNotices,
  outsideKind,
  type Note,
  type NoticeSettings,
  type Notices
} from '../../src/main/shell/notices'
import type { DownloadRow, DownloadStatus, UpdateStatus } from '../../src/shared/types'
import { row as plainRow } from '../helpers/row'

const ALL_ON: NoticeSettings = {
  notifyOn: true,
  notifyDone: true,
  notifyFailed: true,
  notifyStarted: true,
  notifyRefused: true,
  notifyUpdate: true,
  notifySound: true,
  autoUpdate: true
}

function row(id: number, status: DownloadStatus, patch: Partial<DownloadRow> = {}): DownloadRow {
  return plainRow({ id, fileName: `file-${id}.zip`, totalBytes: null, status, ...patch })
}

function ready(version: string): UpdateStatus {
  return {
    state: 'ready',
    currentVersion: '0.1.0',
    newVersion: version,
    percent: null,
    message: null,
    checkedAt: null
  }
}

interface Setup {
  settings: NoticeSettings
  shown: Note[]
  state: { inFront: boolean }
  showWindow: ReturnType<typeof vi.fn>
  showFile: ReturnType<typeof vi.fn>
  notices: Notices
  /** Lets the time of every timer that waits go by, the first one first. */
  wait(): void
  /** Lets the time of the timer that waits this long go by. */
  fire(ms: number): void
  /** The waits that are set, in milliseconds. */
  waiting(): number[]
  /** How many waits were ever set. */
  armed(): number
}

/** The notices with everything around them made by hand: time stands still until it is moved. */
function setup(overrides: Partial<NoticeSettings> = {}): Setup {
  const settings: NoticeSettings = { ...ALL_ON, ...overrides }
  const shown: Note[] = []
  const timers: { ms: number; run: () => void; cancelled: boolean }[] = []
  let made = 0
  const state = { inFront: false }
  const showWindow = vi.fn()
  const showFile = vi.fn()
  const notices = createNotices({
    settings: () => settings,
    show: (note) => shown.push(note),
    windowInFront: () => state.inFront,
    showWindow,
    showFile,
    after: (ms, run) => {
      made++
      const timer = { ms, run, cancelled: false }
      timers.push(timer)
      return () => void (timer.cancelled = true)
    }
  })
  return {
    settings,
    shown,
    state,
    showWindow,
    showFile,
    notices,
    wait: () => {
      for (const timer of timers.splice(0)) if (!timer.cancelled) timer.run()
    },
    fire: (ms) => {
      const timer = timers.find((other) => other.ms === ms && !other.cancelled)
      if (!timer) throw new Error(`no wait of ${ms} ms is set`)
      timer.run()
    },
    waiting: () => timers.filter((timer) => !timer.cancelled).map((timer) => timer.ms),
    armed: () => made
  }
}

describe('a download that finishes', () => {
  it('is told once, with its name and size, after a moment', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running', { totalBytes: 1_500_000_000 })])
    t.notices.rowsChanged([row(1, 'done', { totalBytes: 1_500_000_000 })])
    expect(t.shown).toEqual([])
    t.wait()
    expect(t.shown).toHaveLength(1)
    expect(t.shown[0]).toMatchObject({ title: 'Download finished', body: 'file-1.zip\n1.4 GB' })
  })

  it('names the file alone when its size is not known', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'done')])
    t.wait()
    expect(t.shown[0].body).toBe('file-1.zip')
  })

  it('shows its file in the folder on a click', () => {
    const t = setup()
    t.notices.rowsChanged([row(7, 'running')])
    t.notices.rowsChanged([row(7, 'done')])
    t.wait()
    t.shown[0].onClick()
    expect(t.showFile).toHaveBeenCalledWith(7)
    expect(t.showWindow).not.toHaveBeenCalled()
  })

  it('counts when it waited in the queue before it ended', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'queued')])
    t.notices.rowsChanged([row(1, 'done')])
    t.wait()
    expect(t.shown).toHaveLength(1)
  })

  it('is not told again while the list repeats it as done', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'done')])
    t.wait()
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    t.wait()
    expect(t.shown).toHaveLength(1)
  })

  it('is told again when it is downloaded again', () => {
    const t = setup()
    for (const status of ['running', 'done', 'queued', 'running', 'done'] as const) {
      t.notices.rowsChanged([row(1, status)])
      t.wait()
    }
    expect(t.shown).toHaveLength(2)
  })

  it('is not told when it was done before the list was first looked at', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'done'), row(2, 'failed')])
    t.wait()
    expect(t.shown).toEqual([])
  })

  it('is not told when the owner paused or removed it', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'paused')])
    t.wait()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'paused')])
    t.wait()
    expect(t.shown).toEqual([])
    expect(t.waiting()).toEqual([])
  })

  it('is told with the others that end in the same moment, in one notification', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running'), row(3, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running'), row(3, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'done'), row(3, 'running')])
    t.wait()
    expect(t.shown).toHaveLength(1)
    expect(t.shown[0]).toMatchObject({
      title: '2 downloads finished',
      body: 'file-1.zip and file-2.zip'
    })
    t.shown[0].onClick()
    expect(t.showWindow).toHaveBeenCalledTimes(1)
    expect(t.showFile).not.toHaveBeenCalled()
  })

  it('names two of many and counts the rest', () => {
    const t = setup()
    const running = [1, 2, 3, 4].map((id) => row(id, 'running'))
    t.notices.rowsChanged(running)
    t.notices.rowsChanged(running.map((r) => ({ ...r, status: 'done' as const })))
    t.wait()
    expect(t.shown[0]).toMatchObject({
      title: '4 downloads finished',
      body: 'file-1.zip, file-2.zip and 2 more'
    })
  })

  it('starts a new gathering after the last one was told', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    t.wait()
    t.notices.rowsChanged([row(1, 'done'), row(2, 'done')])
    t.wait()
    expect(t.shown.map((note) => note.title)).toEqual(['Download finished', 'Download finished'])
  })

  it('is not told while the window is in front, and is not kept for later', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    t.state.inFront = true
    t.wait()
    t.state.inFront = false
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    t.wait()
    expect(t.shown).toEqual([])
  })
})

describe('how long it waits for the others', () => {
  it('waits two seconds for the next one, and ten seconds at the most from the first', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    expect(t.waiting().sort((a, b) => a - b)).toEqual([2000, 10000])
  })

  it('starts the two seconds again at every ending, and keeps the ten', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running'), row(3, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running'), row(3, 'running')])
    const first = t.armed()
    t.notices.rowsChanged([row(1, 'done'), row(2, 'done'), row(3, 'running')])
    expect(t.armed()).toBe(first + 1)
    expect(t.waiting().sort((a, b) => a - b)).toEqual([2000, 10000])
    // Not told yet: the next one may come. Told once, with both, when the quiet is over.
    expect(t.shown).toEqual([])
    t.fire(2000)
    expect(t.shown.map((note) => note.title)).toEqual(['2 downloads finished'])
    expect(t.waiting()).toEqual([])
  })

  it('does not start the wait again for a list that only repeats what was seen', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    const before = t.armed()
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'running')])
    expect(t.armed()).toBe(before)
  })

  it('tells a queue that never stops ending after ten seconds, whatever comes after', () => {
    const t = setup()
    const list = (done: number): DownloadRow[] =>
      [1, 2, 3, 4].map((id) => row(id, id <= done ? 'done' : 'running'))
    t.notices.rowsChanged(list(0))
    t.notices.rowsChanged(list(1))
    t.notices.rowsChanged(list(2))
    t.notices.rowsChanged(list(3))
    expect(t.shown).toEqual([])
    t.fire(10000)
    expect(t.shown).toHaveLength(1)
    expect(t.shown[0].title).toBe('3 downloads finished')
    expect(t.waiting()).toEqual([])
    // What ends after that starts a gathering of its own.
    t.notices.rowsChanged(list(4))
    t.wait()
    expect(t.shown.map((note) => note.title)).toEqual(['3 downloads finished', 'Download finished'])
  })
})

describe('a download that fails', () => {
  it('is told with its name and the reason, and a click opens the window', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'failed', { error: 'The server no longer has this file' })])
    t.wait()
    expect(t.shown[0]).toMatchObject({
      title: 'Download failed',
      body: 'file-1.zip\nThe server no longer has this file'
    })
    t.shown[0].onClick()
    expect(t.showWindow).toHaveBeenCalledTimes(1)
  })

  it('is told with its name alone when no reason is known', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'failed')])
    t.wait()
    expect(t.shown[0].body).toBe('file-1.zip')
  })

  it('is told in one notification with the others that failed with it', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'failed'), row(2, 'failed')])
    t.wait()
    expect(t.shown).toHaveLength(1)
    expect(t.shown[0]).toMatchObject({ title: '2 downloads failed' })
  })

  it('is told after the downloads that finished in the same moment', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'failed'), row(2, 'done')])
    t.wait()
    expect(t.shown.map((note) => note.title)).toEqual(['Download finished', 'Download failed'])
  })

  it('is not told while the window is in front', () => {
    const t = setup()
    t.state.inFront = true
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'failed')])
    t.wait()
    expect(t.shown).toEqual([])
  })
})

describe('the switches', () => {
  const ends = (t: Setup): void => {
    t.notices.rowsChanged([row(1, 'running'), row(2, 'running')])
    t.notices.rowsChanged([row(1, 'done'), row(2, 'failed')])
    t.wait()
  }

  it('tell nothing at all with the main switch off', () => {
    const t = setup({ notifyOn: false })
    ends(t)
    t.notices.updateChanged(ready('0.2.0'))
    t.notices.say('started', 'Download started', 'a.zip')
    t.notices.say('refused', 'Download not added', 'Not a link')
    expect(t.shown).toEqual([])
  })

  it('leave out what finished with its own switch off, and keep what failed', () => {
    const t = setup({ notifyDone: false })
    ends(t)
    expect(t.shown.map((note) => note.title)).toEqual(['Download failed'])
  })

  it('leave out what failed with its own switch off, and keep what finished', () => {
    const t = setup({ notifyFailed: false })
    ends(t)
    expect(t.shown.map((note) => note.title)).toEqual(['Download finished'])
  })

  it('are read when the notification is due, not when the download ended', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'done')])
    t.settings.notifyDone = false
    t.wait()
    expect(t.shown).toEqual([])
  })

  it('make the notification silent, or let Windows play its sound', () => {
    const loud = setup()
    ends(loud)
    expect(loud.shown.map((note) => note.silent)).toEqual([false, false])
    const quiet = setup({ notifySound: false })
    ends(quiet)
    quiet.notices.say('refused', 'Download not added', 'Not a link')
    quiet.notices.updateChanged(ready('0.2.0'))
    expect(quiet.shown.map((note) => note.silent)).toEqual([true, true, true, true])
  })
})

describe('what happens outside the list', () => {
  it('tells a download that started, and a link that was refused, with their own switches', () => {
    const t = setup({ notifyStarted: false })
    t.notices.say('started', 'Download started', 'a.zip')
    t.notices.say('refused', 'Download not added', 'This is not a torrent file')
    expect(t.shown).toHaveLength(1)
    expect(t.shown[0]).toMatchObject({
      title: 'Download not added',
      body: 'This is not a torrent file'
    })
    const other = setup({ notifyRefused: false })
    other.notices.say('started', 'Download started', 'a.zip')
    other.notices.say('refused', 'Download not added', 'x')
    expect(other.shown.map((note) => note.title)).toEqual(['Download started'])
  })

  it('opens the window on a click', () => {
    const t = setup()
    t.notices.say('started', 'Download started', 'a.zip')
    t.shown[0].onClick()
    expect(t.showWindow).toHaveBeenCalledTimes(1)
  })

  it('takes the notification of outside.ts that names the refusal as refused, and any other as started', () => {
    expect(outsideKind('Download not added')).toBe('refused')
    expect(outsideKind('Download started')).toBe('started')
    // A link sent with "Download later" is told as a start too: it is a download from the browser.
    expect(outsideKind('Saved for later')).toBe('started')
  })
})

describe('a new version', () => {
  it('is told once as ready, and says that it installs on quit when updates are automatic', () => {
    const t = setup()
    t.notices.updateChanged(ready('0.2.0'))
    t.notices.updateChanged(ready('0.2.0'))
    expect(t.shown).toHaveLength(1)
    expect(t.shown[0]).toMatchObject({
      title: 'Version 0.2.0 is ready',
      body: 'It installs when you quit the app.'
    })
  })

  it('says where to restart when updates are not automatic', () => {
    const t = setup({ autoUpdate: false })
    t.notices.updateChanged(ready('0.2.0'))
    expect(t.shown[0].body).toBe('Open the app and click "Restart and update" in Settings.')
  })

  it('is told again for a newer version', () => {
    const t = setup()
    t.notices.updateChanged(ready('0.2.0'))
    t.notices.updateChanged(ready('0.3.0'))
    expect(t.shown.map((note) => note.title)).toEqual([
      'Version 0.2.0 is ready',
      'Version 0.3.0 is ready'
    ])
  })

  it('is not told in any other state', () => {
    const t = setup()
    for (const state of ['idle', 'checking', 'available', 'downloading', 'failed'] as const) {
      t.notices.updateChanged({ ...ready('0.2.0'), state })
    }
    expect(t.shown).toEqual([])
  })

  it('is not told with its switch off, and not later either when it is switched on', () => {
    const t = setup({ notifyUpdate: false })
    t.notices.updateChanged(ready('0.2.0'))
    t.settings.notifyUpdate = true
    t.notices.updateChanged(ready('0.2.0'))
    expect(t.shown).toEqual([])
  })

  it('opens the window on a click', () => {
    const t = setup()
    t.notices.updateChanged(ready('0.2.0'))
    t.shown[0].onClick()
    expect(t.showWindow).toHaveBeenCalledTimes(1)
  })
})

describe('the test', () => {
  it('shows a notification whatever the switches say', () => {
    const t = setup({
      notifyOn: false,
      notifyDone: false,
      notifyFailed: false,
      notifyStarted: false,
      notifyRefused: false,
      notifyUpdate: false
    })
    t.notices.test()
    expect(t.shown).toHaveLength(1)
    expect(t.shown[0]).toMatchObject({
      title: 'Test notification',
      body: 'If you can read this, notifications work.',
      silent: false
    })
  })

  it('plays no sound when the sound is off', () => {
    const t = setup({ notifySound: false })
    t.notices.test()
    expect(t.shown[0].silent).toBe(true)
  })
})

describe('stopping', () => {
  it('drops what waits to be told', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.rowsChanged([row(1, 'done')])
    t.notices.stop()
    t.wait()
    expect(t.shown).toEqual([])
    expect(t.waiting()).toEqual([])
  })

  it('tells nothing that ends after it, and sets no wait for it', () => {
    const t = setup()
    t.notices.rowsChanged([row(1, 'running')])
    t.notices.stop()
    t.notices.rowsChanged([row(1, 'done')])
    expect(t.waiting()).toEqual([])
    t.wait()
    expect(t.shown).toEqual([])
  })
})
