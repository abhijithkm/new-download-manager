import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { useState } from 'react'
import { unfinishedRoot } from '../../src/main/files/unfinished'
import { defaultSettings } from '../../src/main/settings/settings'
import { SettingsScreen } from '../../src/renderer/src/components/SettingsScreen'
import type { SectionId } from '../../src/renderer/src/lib/settingsWords'
import type {
  BrowserLinkStatus,
  Settings,
  TorrentLinkStatus,
  UpdateStatus,
  VideoEngineStatus
} from '../../src/shared/types'

const SAVED = defaultSettings('C:\\Users\\me\\Downloads')
const EXTENSION_FOLDER = 'C:\\Users\\me\\AppData\\Roaming\\otter-download-manager\\extension'
/** One browser in each of the three cases. */
const LINK: BrowserLinkStatus = {
  browsers: {
    chrome: { registered: true, connected: true },
    edge: { registered: true, connected: false },
    brave: { registered: false, connected: false }
  },
  extensionFolder: EXTENSION_FOLDER
}
const UPDATE: UpdateStatus = {
  state: 'idle',
  currentVersion: '0.2.0',
  newVersion: null,
  percent: null,
  message: null,
  checkedAt: null
}

interface Shown {
  onChange: ReturnType<typeof vi.fn>
  /** Told whether the question "Restart and update?" is open. */
  onQuestion: ReturnType<typeof vi.fn>
  api: {
    pickFolder: ReturnType<typeof vi.fn>
    checkForUpdates: ReturnType<typeof vi.fn>
    downloadUpdate: ReturnType<typeof vi.fn>
    installUpdate: ReturnType<typeof vi.fn>
    browserLinkStatus: ReturnType<typeof vi.fn>
    repairBrowserLink: ReturnType<typeof vi.fn>
    showExtensionFolder: ReturnType<typeof vi.fn>
    onBrowserLinkStatus: ReturnType<typeof vi.fn>
    /** What the screen calls to stop hearing about the link. */
    stopLinkStatus: ReturnType<typeof vi.fn>
    videoEngineStatus: ReturnType<typeof vi.fn>
    updateVideoEngine: ReturnType<typeof vi.fn>
    onVideoEngineStatus: ReturnType<typeof vi.fn>
    /** What the screen calls to stop hearing about the video engine. */
    stopVideoStatus: ReturnType<typeof vi.fn>
    torrentLinkStatus: ReturnType<typeof vi.fn>
    showTestNotification: ReturnType<typeof vi.fn>
    openNotificationSettings: ReturnType<typeof vi.fn>
  }
  /** Shows the screen again with other saved settings, as after a save. */
  saved(settings: Partial<Settings>): void
  /** The main process says where the browser link stands now. */
  pushLink(status: BrowserLinkStatus): void
  /** The main process says where the video engine stands now. */
  pushVideo(status: VideoEngineStatus): void
  /** The screen goes away. */
  close(): void
}

/** The section that is open when the screen is shown. */
let section: SectionId

/** For all tests of a group: the screen opens on this section. */
function opensOn(id: SectionId): void {
  beforeEach(() => {
    section = id
  })
}

/** Opens another section, by its entry in the list. */
async function open(name: string): Promise<void> {
  await user.click(entry(name))
}

/** The entry of a section in the list: its name, and how it is set. */
function entry(name: string): HTMLElement {
  const list = screen.getByRole('navigation', { name: 'Settings' })
  return within(list).getByRole('button', { name: new RegExp(`^${name}\\b`) })
}

function show(
  over: {
    settings?: Partial<Settings>
    update?: Partial<UpdateStatus>
    active?: number
    /** Where the browser link stands. Without it the answer never comes, and the screen stays as first drawn. */
    link?: BrowserLinkStatus
    /** Where the video engine stands. Without it the answer never comes. */
    video?: VideoEngineStatus | Promise<VideoEngineStatus>
    /** Who has magnet links and torrent files. Without it the answer never comes. */
    torrents?: TorrentLinkStatus | Promise<TorrentLinkStatus>
  } = {}
): Shown {
  const onChange = vi.fn(async () => {})
  const onQuestion = vi.fn()
  let linkChanged: ((status: BrowserLinkStatus) => void) | null = null
  const stopLinkStatus = vi.fn(() => {
    linkChanged = null
  })
  let videoChanged: ((status: VideoEngineStatus) => void) | null = null
  const stopVideoStatus = vi.fn(() => {
    videoChanged = null
  })
  const api = {
    pickFolder: vi.fn(async () => 'D:\\Films'),
    checkForUpdates: vi.fn(async () => {}),
    downloadUpdate: vi.fn(async () => {}),
    installUpdate: vi.fn(async () => {}),
    browserLinkStatus: vi.fn(() =>
      over.link ? Promise.resolve(over.link) : new Promise<BrowserLinkStatus>(() => {})
    ),
    repairBrowserLink: vi.fn(async () => over.link ?? LINK),
    showExtensionFolder: vi.fn(async () => {}),
    onBrowserLinkStatus: vi.fn((cb: (status: BrowserLinkStatus) => void) => {
      linkChanged = cb
      return stopLinkStatus
    }),
    stopLinkStatus,
    videoEngineStatus: vi.fn(() =>
      over.video ? Promise.resolve(over.video) : new Promise<VideoEngineStatus>(() => {})
    ),
    updateVideoEngine: vi.fn(async () => ({ updated: false, version: '2026.12.12' })),
    onVideoEngineStatus: vi.fn((cb: (status: VideoEngineStatus) => void) => {
      videoChanged = cb
      return stopVideoStatus
    }),
    stopVideoStatus,
    torrentLinkStatus: vi.fn(() =>
      over.torrents ? Promise.resolve(over.torrents) : new Promise<TorrentLinkStatus>(() => {})
    ),
    showTestNotification: vi.fn(async () => {}),
    openNotificationSettings: vi.fn(async () => {})
  }
  window.api = api as never
  const update = { ...UPDATE, ...over.update }
  function Host({ settings }: { settings: Settings }): React.JSX.Element {
    const [at, setAt] = useState(section)
    return (
      <SettingsScreen
        settings={settings}
        update={update}
        active={over.active ?? 0}
        section={at}
        onSection={setAt}
        onReopen={setAt}
        onChange={onChange}
        onQuestion={onQuestion}
      />
    )
  }
  const element = (settings: Settings): React.JSX.Element => <Host settings={settings} />
  const view = render(element({ ...SAVED, ...over.settings }))
  return {
    onChange,
    onQuestion,
    api,
    saved: (settings) => view.rerender(element({ ...SAVED, ...over.settings, ...settings })),
    pushLink: (status) => act(() => linkChanged?.(status)),
    pushVideo: (status) => act(() => videoChanged?.(status)),
    close: () => view.unmount()
  }
}

let user: UserEvent

beforeEach(() => {
  user = userEvent.setup()
  section = 'browser'
})

describe('the list of sections', () => {
  const NAMES = [
    'Browser',
    'Video',
    'Torrents',
    'Schedule',
    'Speed',
    'Folders',
    'Shut down',
    'Notifications',
    'App'
  ]

  it('has them in the order of a download, with how each is set', async () => {
    show({
      link: LINK,
      torrents: { magnet: 'this app', file: 'this app' },
      settings: { speedLimitOn: true }
    })
    await waitFor(() => expect(entry('Browser')).toHaveTextContent('Chrome connected'))
    const list = screen.getByRole('navigation', { name: 'Settings' })
    const words = [
      'Chrome connected',
      'Up to 1080p',
      'Opens magnet links',
      'Off',
      '3 at once, limit 1 MB/s',
      'C:\\Users\\me\\Downloads',
      'PC stays on',
      'On',
      'System theme, version 0.2.0'
    ]
    expect(within(list).getAllByRole('button')).toHaveLength(NAMES.length)
    within(list)
      .getAllByRole('button')
      .forEach((button, i) => expect(button).toHaveAccessibleName(`${NAMES[i]} ${words[i]}`))
  })

  it('says which step of a download each one is about', () => {
    show()
    const list = screen.getByRole('navigation', { name: 'Settings' })
    const steps = within(list)
      .getAllByRole('group')
      .map((step) => [step, within(step).getAllByRole('button').length] as const)
    expect(steps.map(([, sections]) => sections)).toEqual([3, 1, 1, 1, 1])
    expect(screen.getByRole('group', { name: 'Catch' })).toBe(steps[0][0])
    expect(screen.getByRole('group', { name: 'Finish' })).toBe(steps[4][0])
  })

  // The line through the steps ends at the second to last child of the list: the last step.
  it('keeps Notifications and App together at the end, apart from the steps', () => {
    show()
    const list = screen.getByRole('navigation', { name: 'Settings' })
    const apart = list.querySelectorAll('.step.apart')
    expect(apart).toHaveLength(1)
    expect([...apart[0].children]).toEqual([entry('Notifications'), entry('App')])
    expect(list.lastElementChild).toBe(apart[0])
    expect(list.children[list.children.length - 2]).toBe(
      screen.getByRole('group', { name: 'Finish' })
    )
  })

  it('leaves the words out until they are known', () => {
    show()
    expect(entry('Browser')).toHaveAccessibleName('Browser')
    expect(entry('Torrents')).toHaveAccessibleName('Torrents')
  })

  it('follows what is saved, and what the main process says', async () => {
    const { saved, pushLink } = show({ link: LINK })
    saved({ maxSimultaneous: 5, scheduleOn: true, shutdownWhenDone: true })
    expect(entry('Speed')).toHaveTextContent('5 at once, no limit')
    expect(entry('Schedule')).toHaveTextContent('Every day, 01:00 to 07:00')
    expect(entry('Shut down')).toHaveTextContent('When downloads are done')
    pushLink({
      ...LINK,
      browsers: { ...LINK.browsers, edge: { registered: true, connected: true } }
    })
    expect(entry('Browser')).toHaveTextContent('Chrome and Edge connected')
  })

  it('says how many kinds of notification are on, and that all are off when the switch is', () => {
    const { saved } = show()
    expect(entry('Notifications')).toHaveAccessibleName('Notifications On')
    saved({ notifyDone: false, notifyUpdate: false })
    expect(entry('Notifications')).toHaveAccessibleName('Notifications 3 of 5 kinds on')
    saved({ notifyDone: false, notifyUpdate: false, notifyOn: false })
    expect(entry('Notifications')).toHaveAccessibleName('Notifications Off')
  })

  it.each(NAMES)('opens %s, and that one alone', async (name) => {
    section = name === 'Browser' ? 'app' : 'browser'
    show()
    await open(name)
    const heading = screen.getByRole('heading', { level: 2 })
    expect(heading).toHaveTextContent(new RegExp(`^${name}$`))
    expect(screen.getAllByRole('region')).toEqual([screen.getByRole('region', { name })])
    const list = screen.getByRole('navigation', { name: 'Settings' })
    expect(
      within(list)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-current') === 'true')
    ).toEqual([entry(name)])
  })
})

describe('the screen', () => {
  it('shows what is saved', () => {
    show({ settings: { speedLimitOn: true } })
    expect(screen.getByLabelText('System')).toBeChecked()
    expect(screen.getByLabelText('Connections per download')).toHaveValue(8)
    expect(screen.getByLabelText('Downloads at the same time')).toHaveValue(3)
    expect(screen.getByLabelText('Download folder')).toHaveValue('C:\\Users\\me\\Downloads')
    expect(screen.getByLabelText('When a download starts')).toHaveValue('tray')
    expect(screen.getByLabelText('Limit download speed')).toBeChecked()
    expect(screen.getByLabelText('Speed limit (KB/s)')).toHaveValue(1024)
    expect(screen.getByLabelText('Start time')).toHaveValue('01:00')
    expect(screen.getByLabelText('Stop time')).toHaveValue('07:00')
    expect(screen.getByLabelText('Update automatically')).toBeChecked()
  })

  it('opens a section again when a value typed there is refused after it was left', async () => {
    section = 'speed'
    const { onChange } = show()
    let refuse: (reason: Error) => void = () => {}
    onChange.mockReturnValue(new Promise((_resolve, reject) => (refuse = reject)))
    const field = screen.getByLabelText('Downloads at the same time')
    await user.clear(field)
    await user.type(field, '99')
    await open('Folders')
    expect(field).not.toBeVisible()
    const reason = 'Downloads at the same time must be a whole number from 1 to 10'
    await act(async () => refuse(new Error(reason)))
    expect(field).toBeVisible()
    expect(field).toHaveValue(3)
    expect(screen.getByRole('alert')).toHaveTextContent(reason)
  })

  it('keeps a reason that is not read yet while another section is open', async () => {
    section = 'speed'
    const { onChange } = show()
    onChange.mockRejectedValue(new Error('Not like that'))
    await user.click(screen.getByLabelText('Limit download speed'))
    await screen.findByRole('alert')
    await open('Video')
    expect(screen.queryByRole('alert')).toBeNull()
    await open('Speed')
    expect(screen.getByRole('alert')).toHaveTextContent('Not like that')
  })
})

describe('fields that are typed in', () => {
  opensOn('speed')

  it('saves when the field is left', async () => {
    const { onChange } = show()
    const field = screen.getByLabelText('Downloads at the same time')
    await user.clear(field)
    await user.type(field, '5')
    expect(onChange).not.toHaveBeenCalled()
    await user.tab()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ maxSimultaneous: 5 })
  })

  it('saves on Enter, once', async () => {
    const { onChange } = show()
    const field = screen.getByLabelText('Connections per download')
    await user.clear(field)
    await user.type(field, '4{Enter}')
    await user.tab()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ connectionsPerDownload: 4 })
  })

  it('saves nothing when the field is left as it was', async () => {
    const { onChange } = show()
    await user.click(screen.getByLabelText('Downloads at the same time'))
    await user.tab()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows the reason next to a refused value and puts the saved value back', async () => {
    const { onChange } = show()
    onChange.mockRejectedValue(
      new Error('Downloads at the same time must be a whole number from 1 to 10')
    )
    const field = screen.getByLabelText('Downloads at the same time')
    await user.clear(field)
    await user.type(field, '99')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Downloads at the same time must be a whole number from 1 to 10'
    )
    expect(field).toHaveValue(3)
    expect(field).toHaveAccessibleDescription(/must be a whole number from 1 to 10/)
  })

  it('clears the reason once a value is accepted', async () => {
    const { onChange } = show()
    onChange.mockRejectedValueOnce(new Error('Not like that'))
    const field = screen.getByLabelText('Downloads at the same time')
    await user.clear(field)
    await user.type(field, '99')
    await user.tab()
    await screen.findByRole('alert')
    await user.clear(field)
    await user.type(field, '4')
    await user.tab()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    {
      name: 'Downloads at the same time',
      setting: 'maxSimultaneous',
      most: 10,
      hint: 'From 1 to 10. The others wait in the queue.'
    },
    {
      name: 'Connections per download',
      setting: 'connectionsPerDownload',
      most: 16,
      hint: 'From 1 to 16. Used by downloads that start after the change.'
    }
  ])('$name goes from 1 to $most, by its buttons too', async ({ name, setting, most, hint }) => {
    const { onChange, saved } = show({ settings: { [setting]: most - 1 } })
    const what = name.charAt(0).toLowerCase() + name.slice(1)
    const field = screen.getByLabelText(name)
    expect(field).toHaveAttribute('min', '1')
    expect(field).toHaveAttribute('max', String(most))
    expect(field).toHaveAccessibleDescription(hint)
    await user.click(screen.getByRole('button', { name: `More ${what}` }))
    expect(onChange).toHaveBeenLastCalledWith({ [setting]: most })
    saved({ [setting]: 2 })
    await user.click(screen.getByRole('button', { name: `Fewer ${what}` }))
    expect(onChange).toHaveBeenLastCalledWith({ [setting]: 1 })
  })

  it('marks a short field whose value was refused', async () => {
    const { onChange } = show({ settings: { speedLimitOn: true } })
    onChange.mockRejectedValue(new Error('Not like that'))
    const field = screen.getByLabelText('Speed limit (KB/s)')
    expect(field).toBeValid()
    await user.clear(field)
    await user.tab()
    await screen.findByRole('alert')
    expect(field).toBeInvalid()
    expect(field).toHaveAccessibleDescription(/Not like that$/)
  })

  it('leaves an empty number to be refused, rather than guessing one', async () => {
    const { onChange } = show({ settings: { speedLimitOn: true } })
    await user.clear(screen.getByLabelText('Speed limit (KB/s)'))
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ speedLimitKbps: Number.NaN })
  })

  it('shows a value that was saved elsewhere', () => {
    const { saved } = show()
    saved({ maxSimultaneous: 7 })
    expect(screen.getByLabelText('Downloads at the same time')).toHaveValue(7)
  })

  it('saves the speed limit in KB/s', async () => {
    const { onChange } = show({ settings: { speedLimitOn: true } })
    const field = screen.getByLabelText('Speed limit (KB/s)')
    await user.clear(field)
    await user.type(field, '512')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ speedLimitKbps: 512 })
  })

  it('has the usual limits one click away, and shows which of them is set', async () => {
    const { onChange } = show({ settings: { speedLimitOn: true } })
    expect(screen.getByRole('button', { name: '1 MB/s' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '512 KB/s' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    await user.click(screen.getByRole('button', { name: '5 MB/s' }))
    expect(onChange.mock.calls).toEqual([[{ speedLimitKbps: 5120 }]])
  })

  it('asks for the limit only while there is one', () => {
    const { saved } = show()
    expect(screen.queryByLabelText('Speed limit (KB/s)')).toBeNull()
    expect(screen.queryByRole('button', { name: '1 MB/s' })).toBeNull()
    saved({ speedLimitOn: true })
    expect(screen.getByLabelText('Speed limit (KB/s)')).toBeVisible()
  })

  it('tells how the speed limit counts files and videos', () => {
    show({ settings: { speedLimitOn: true } })
    expect(screen.getByLabelText('Speed limit (KB/s)')).toHaveAccessibleDescription(
      'For all file downloads together; each video gets the whole limit. 1024 KB/s is 1 MB/s.'
    )
  })
})

describe('the drawing of the downloads', () => {
  opensOn('speed')
  const bars = (): number[] =>
    [...document.querySelectorAll('.lane:not(.waits)')].map(
      (lane) => lane.querySelectorAll('.piece').length
    )

  const words = (): string | null | undefined =>
    document.querySelector('.picture-words')?.textContent

  it('has a bar for each download at the same time, in as many pieces as connections', () => {
    const { saved } = show()
    expect(bars()).toEqual([8, 8, 8])
    expect(document.querySelectorAll('.lane.waits')).toHaveLength(1)
    expect(words()).toBe('3 downloads at once, 8 connections each. The next one waits.')
    saved({ maxSimultaneous: 1, connectionsPerDownload: 1, speedLimitOn: true })
    expect(bars()).toEqual([1])
    expect(words()).toBe(
      '1 download at once, 1 connection each. The next one waits. Together they get 1 MB/s at most.'
    )
    saved({ maxSimultaneous: 10, connectionsPerDownload: 16 })
    expect(bars()).toEqual(Array(10).fill(16))
  })
})

describe('the schedule', () => {
  opensOn('schedule')
  /** The hours drawn for each day, from Monday, as percent of the day. */
  const drawn = (): string[][] =>
    [...document.querySelectorAll('.hours')].map((day) =>
      [...day.querySelectorAll<HTMLElement>('.stretch')].map(
        ({ style }) => `${style.left} to ${100 - parseFloat(style.right)}%`
      )
    )

  it('saves the schedule times', () => {
    const { onChange } = show()
    const start = screen.getByLabelText('Start time')
    fireEvent.change(start, { target: { value: '02:30' } })
    fireEvent.blur(start)
    expect(onChange).toHaveBeenCalledWith({ scheduleStart: '02:30' })
    const stop = screen.getByLabelText('Stop time')
    fireEvent.change(stop, { target: { value: '06:15' } })
    fireEvent.blur(stop)
    expect(onChange).toHaveBeenCalledWith({ scheduleStop: '06:15' })
  })

  it('draws the hours of each day, and those past midnight on the next', () => {
    show({
      settings: {
        scheduleOn: true,
        scheduleDays: [1, 6],
        scheduleStart: '18:00',
        scheduleStop: '06:00'
      }
    })
    expect(drawn()).toEqual([
      ['75% to 100%'],
      ['0% to 25%'],
      [],
      [],
      [],
      ['75% to 100%'],
      ['0% to 25%']
    ])
    expect(screen.getByLabelText('Stop time')).toHaveAccessibleDescription(
      'Earlier than the start time, so the schedule runs past midnight into the next day.'
    )
  })

  it('does not speak of the next day when it stops at midnight', () => {
    show({ settings: { scheduleDays: [1], scheduleStart: '18:00', scheduleStop: '00:00' } })
    expect(drawn()).toEqual([['75% to 100%'], [], [], [], [], [], []])
    expect(screen.getByLabelText('Stop time')).not.toHaveAccessibleDescription()
  })

  it('draws its hours paler while it is switched off', () => {
    const { saved } = show({ settings: { scheduleOn: false } })
    const week = document.querySelector('.week')
    expect(week).toHaveClass('off')
    saved({ scheduleOn: true })
    expect(week).not.toHaveClass('off')
  })

  it('can be set while it is switched off', async () => {
    const { onChange } = show({ settings: { scheduleOn: false } })
    expect(screen.getByLabelText('Start time')).toBeEnabled()
    await user.click(screen.getByLabelText('Monday'))
    expect(onChange).toHaveBeenCalledWith({ scheduleDays: [0, 2, 3, 4, 5, 6] })
  })

  it('counts two days that are clicked before the first one is saved', async () => {
    const { onChange } = show()
    onChange.mockReturnValue(new Promise(() => {}))
    await user.click(screen.getByLabelText('Saturday'))
    await user.click(screen.getByLabelText('Sunday'))
    expect(onChange.mock.calls).toEqual([
      [{ scheduleDays: [0, 1, 2, 3, 4, 5] }],
      [{ scheduleDays: [1, 2, 3, 4, 5] }]
    ])
  })
})

describe('the theme', () => {
  opensOn('app')
  const theme = (): HTMLElement => screen.getByRole('radiogroup', { name: 'Theme' })
  const chosen = (): string[] =>
    within(theme())
      .getAllByRole('radio', { checked: true })
      .map((radio) => (radio as HTMLInputElement).value)

  it('offers the three', () => {
    show()
    expect(
      within(theme())
        .getAllByRole('radio')
        .map((radio) => radio.closest('label')?.textContent)
    ).toEqual(['System', 'Light', 'Dark'])
    expect(theme()).toHaveAccessibleDescription('System follows Windows.')
  })

  it.each<[string, Partial<Settings>, Partial<Settings>]>([
    ['System', { theme: 'dark' }, { theme: 'system' }],
    ['Light', { theme: 'system' }, { theme: 'light' }],
    ['Dark', { theme: 'system' }, { theme: 'dark' }]
  ])('%s is saved at once', async (label, settings, patch) => {
    const { onChange } = show({ settings })
    await user.click(screen.getByRole('radio', { name: label }))
    expect(onChange.mock.calls).toEqual([[patch]])
  })

  it('shows what is saved until the change is', async () => {
    const { onChange, saved } = show({ settings: { theme: 'light' } })
    onChange.mockReturnValue(new Promise(() => {}))
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(chosen()).toEqual(['light'])
    saved({ theme: 'dark' })
    expect(chosen()).toEqual(['dark'])
  })

  it('shows the reason under it when it is refused, and stays as saved', async () => {
    const { onChange } = show()
    onChange.mockRejectedValueOnce(new Error('Choose system, light or dark'))
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose system, light or dark')
    expect(chosen()).toEqual(['system'])
    expect(theme()).toHaveAccessibleDescription(
      'System follows Windows. Choose system, light or dark'
    )
    await user.click(screen.getByRole('radio', { name: 'Light' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('choices that save at once', () => {
  it('saves what the window does when a download starts', async () => {
    section = 'app'
    const { onChange } = show()
    const select = screen.getByLabelText('When a download starts')
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Show window', 'Minimized', 'Minimize to system tray'])
    await user.selectOptions(select, 'Show window')
    expect(onChange).toHaveBeenCalledWith({ whenDownloadStarts: 'show' })
  })

  it('says in the App section where the notifications of a start are switched off', () => {
    section = 'app'
    show()
    expect(screen.getByLabelText('When a download starts')).toHaveAccessibleDescription(
      'For downloads that start from outside this window. In the two quiet modes a Windows notification says that the download started. Switch these notifications off in Notifications.'
    )
  })

  it.each<[string, SectionId, Partial<Settings>]>([
    ['Limit download speed', 'speed', { speedLimitOn: true }],
    ['Use the schedule', 'schedule', { scheduleOn: true }],
    ['Shut down Windows when downloads are done', 'shutdown', { shutdownWhenDone: true }],
    ['Start with Windows', 'app', { startWithWindows: true }],
    ['Update automatically', 'app', { autoUpdate: false }]
  ])('"%s", in the section %s, saves %j', async (label, where, patch) => {
    section = where
    const { onChange } = show()
    await user.click(screen.getByRole('switch', { name: label }))
    expect(onChange).toHaveBeenCalledWith(patch)
  })

  it('shows the reason when a switch is refused, and it stays as saved', async () => {
    section = 'schedule'
    const { onChange } = show({ settings: { scheduleDays: [] } })
    onChange.mockRejectedValue(new Error('Pick at least one day for the schedule'))
    const box = screen.getByLabelText('Use the schedule')
    await user.click(box)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Pick at least one day for the schedule'
    )
    expect(box).not.toBeChecked()
  })

  it('lists the days from Monday and sends the new list when one is ticked', async () => {
    section = 'schedule'
    const { onChange } = show({ settings: { scheduleDays: [1, 2] } })
    const days = screen.getByRole('group', { name: 'Days' })
    expect(
      within(days)
        .getAllByRole('checkbox')
        .map((box) => box.getAttribute('aria-label'))
    ).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
    expect(within(days).getByLabelText('Monday')).toBeChecked()
    expect(within(days).getByLabelText('Friday')).not.toBeChecked()
    await user.click(within(days).getByLabelText('Friday'))
    expect(onChange).toHaveBeenCalledWith({ scheduleDays: [1, 2, 5] })
  })

  it('sends the list without a day that is unticked', async () => {
    section = 'schedule'
    const { onChange } = show()
    await user.click(screen.getByLabelText('Sunday'))
    expect(onChange).toHaveBeenCalledWith({ scheduleDays: [1, 2, 3, 4, 5, 6] })
  })
})

describe('folders', () => {
  opensOn('folders')

  it('Browse puts the picked folder in', async () => {
    const { onChange, api } = show()
    await user.click(screen.getByRole('button', { name: 'Browse for Download folder' }))
    expect(api.pickFolder).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ baseFolder: 'D:\\Films' })
  })

  it('Browse changes nothing when the dialog is closed', async () => {
    const { onChange, api } = show()
    api.pickFolder.mockResolvedValue(null)
    await user.click(screen.getByRole('button', { name: 'Browse for Download folder' }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('no longer says why Browse failed once a folder is typed', async () => {
    const { api } = show()
    api.pickFolder.mockRejectedValue(new Error('Could not open the folder window'))
    await user.click(screen.getByRole('button', { name: 'Browse for Download folder' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open the folder window')
    const field = screen.getByLabelText('Download folder')
    await user.type(field, 's')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field).toBeValid()
  })

  it('a typed folder is saved as typed, for the main process to check', async () => {
    const { onChange } = show()
    const field = screen.getByLabelText('Download folder')
    await user.clear(field)
    await user.type(field, 'D:\\dl')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ baseFolder: 'D:\\dl' })
  })

  it('gives each kind of file its endings and its folder', async () => {
    const { onChange, api } = show()
    expect(screen.getByLabelText('Video file endings')).toHaveValue(
      SAVED.categoryRules.video.join(', ')
    )
    // "Other" is whatever matches no list, so it has a folder and no endings.
    expect(screen.queryByLabelText('Other file endings')).toBeNull()
    expect(screen.getByLabelText('Other folder')).toBeVisible()
    // An empty folder means the usual place, which the field shows.
    const folder = screen.getByLabelText('Video folder')
    expect(folder).toHaveValue('')
    expect(folder).toHaveAttribute('placeholder', 'C:\\Users\\me\\Downloads\\Video')

    await user.click(screen.getByRole('button', { name: 'Browse for Video folder' }))
    expect(api.pickFolder).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({
      categoryFolders: { ...SAVED.categoryFolders, video: 'D:\\Films' }
    })
  })

  it('sends the other kinds along when one list of endings changes', async () => {
    const { onChange } = show()
    const field = screen.getByLabelText('Video file endings')
    await user.clear(field)
    await user.type(field, 'mp4, .WEBM')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({
      categoryRules: { ...SAVED.categoryRules, video: ['mp4', 'webm'] }
    })
  })

  describe('unfinished downloads', () => {
    const SWITCH = 'Keep unfinished downloads in their own folder'
    const SWITCH_HINT =
      'A download is written in a folder of its own and moves to its place when it is whole. ' +
      'Torrents seed from their own files and videos have a hidden folder of their own, so ' +
      'neither is moved.'
    const FOLDER_HINT =
      'On the same drive as the download folder a move is at once. On another drive the file is ' +
      'copied first. A download that has begun carries on where it began.'

    const box = (): HTMLElement => screen.getByRole('switch', { name: SWITCH })
    const field = (): HTMLElement => screen.getByLabelText('Unfinished folder')
    const browse = (): HTMLElement =>
      screen.getByRole('button', { name: 'Browse for Unfinished folder' })

    it('has a switch that is on as saved, with its hint', () => {
      show()
      expect(box()).toBeChecked()
      expect(box()).toBeEnabled()
      expect(box()).toHaveAccessibleDescription(SWITCH_HINT)
    })

    it('saves the switch off at once, and the same switch saves it back', async () => {
      const { onChange, saved } = show()
      await user.click(box())
      saved({ unfinishedOn: false })
      expect(box()).not.toBeChecked()
      await user.click(box())
      expect(onChange.mock.calls).toEqual([[{ unfinishedOn: false }], [{ unfinishedOn: true }]])
    })

    it('shows the reason when the switch is refused, and it stays as saved', async () => {
      const { onChange } = show()
      onChange.mockRejectedValue(new Error('Could not save the setting'))
      await user.click(box())
      expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the setting')
      expect(box()).toBeChecked()
    })

    it('has a folder field that is empty, and shows the usual folder in it', () => {
      show()
      expect(field()).toHaveValue('')
      expect(field()).toBeEnabled()
      expect(field()).toHaveAttribute('placeholder', 'C:\\Users\\me\\Downloads\\Unfinished')
      expect(field()).toHaveAccessibleDescription(FOLDER_HINT)
    })

    it('shows as usual the folder that the engine uses when none is named', () => {
      show({ settings: { baseFolder: 'D:\\Stuff\\' } })
      const usual = unfinishedRoot({ ...SAVED, baseFolder: 'D:\\Stuff\\' })
      expect(usual).toBe('D:\\Stuff\\Unfinished')
      expect(field()).toHaveAttribute('placeholder', usual)
    })

    it('shows a named folder as the value', () => {
      show({ settings: { unfinishedFolder: 'E:\\Temp' } })
      expect(field()).toHaveValue('E:\\Temp')
    })

    it('saves a typed folder as typed, for the main process to check', async () => {
      const { onChange } = show()
      await user.type(field(), 'E:\\Temp')
      await user.tab()
      expect(onChange).toHaveBeenCalledWith({ unfinishedFolder: 'E:\\Temp' })
    })

    it('saves an empty field as the usual folder again', async () => {
      const { onChange } = show({ settings: { unfinishedFolder: 'E:\\Temp' } })
      await user.clear(field())
      await user.tab()
      expect(onChange).toHaveBeenCalledWith({ unfinishedFolder: '' })
    })

    it('Browse puts the picked folder in', async () => {
      const { onChange, api } = show()
      await user.click(browse())
      expect(api.pickFolder).toHaveBeenCalledTimes(1)
      expect(onChange).toHaveBeenCalledWith({ unfinishedFolder: 'D:\\Films' })
    })

    it('Browse changes nothing when the dialog is closed', async () => {
      const { onChange, api } = show()
      api.pickFolder.mockResolvedValue(null)
      await user.click(browse())
      expect(onChange).not.toHaveBeenCalled()
    })

    it('shows the reason when a typed folder is refused', async () => {
      const { onChange } = show()
      onChange.mockRejectedValue(new Error('Enter a full folder path, for example C:\\Downloads'))
      await user.type(field(), 'Temp')
      await user.tab()
      expect(await screen.findByRole('alert')).toHaveTextContent('Enter a full folder path')
      expect(field()).toBeInvalid()
    })

    describe('with the switch off', () => {
      const OFF = { unfinishedOn: false, unfinishedFolder: 'E:\\Temp' }

      it('locks the folder and its Browse button, and keeps the folder that was named', () => {
        show({ settings: OFF })
        expect(box()).toBeEnabled()
        expect(box()).not.toBeChecked()
        expect(field()).toBeDisabled()
        expect(field()).toHaveValue('E:\\Temp')
        expect(browse()).toBeDisabled()
        // One fieldset holds the folder, and it is the one that is disabled.
        const group = field().closest('fieldset')
        expect(group).toBeDisabled()
        expect(group).toContainElement(browse())
        expect(group).not.toContainElement(box())
      })

      it('sends nothing when the Browse button is pressed', async () => {
        const { onChange, api } = show({ settings: OFF })
        await user.click(browse())
        expect(api.pickFolder).not.toHaveBeenCalled()
        expect(onChange).not.toHaveBeenCalled()
      })

      it('still switches on, and then the folder is there again as it was', async () => {
        const { onChange, saved } = show({ settings: OFF })
        await user.click(box())
        expect(onChange.mock.calls).toEqual([[{ unfinishedOn: true }]])
        saved({ unfinishedOn: true })
        expect(field()).toBeEnabled()
        expect(field()).toHaveValue('E:\\Temp')
        expect(browse()).toBeEnabled()
      })

      it('keeps the usual folder in view while the field is empty', () => {
        show({ settings: { unfinishedOn: false } })
        expect(field()).toBeDisabled()
        expect(field()).toHaveAttribute('placeholder', 'C:\\Users\\me\\Downloads\\Unfinished')
      })
    })
  })
})

describe('capture', () => {
  it('has its four controls, showing what is saved and what each is for', () => {
    show({
      settings: {
        blockedTypes: ['pdf', 'exe'],
        captureMinSizeOn: true,
        captureMinSizeKb: 300,
        captureOffSites: ['a.test']
      }
    })
    const capture = screen.getByLabelText('Capture downloads from the browser')
    expect(capture).toBeChecked()
    expect(capture).toHaveAccessibleDescription(
      'When this is off, the browser downloads everything itself.'
    )
    const crosses = screen.getAllByRole('button', { name: /^Remove / })
    expect(crosses.map((cross) => cross.closest('li')?.textContent)).toEqual([
      'pdf',
      'exe',
      'a.test'
    ])
    const blocked = screen.getByLabelText('Blocked file types')
    expect(blocked).toHaveAttribute('placeholder', 'pdf, txt')
    expect(blocked).toHaveAccessibleDescription(
      'File endings separated by commas, for example pdf, txt. The browser keeps these files.'
    )
    expect(screen.getByLabelText('Leave small files to the browser')).toBeChecked()
    expect(screen.getByLabelText('Smaller than (KB)')).toHaveValue(300)
    const sites = screen.getByLabelText('Sites where capture is off')
    expect(sites).toHaveAttribute('placeholder', 'example.com')
    expect(sites).toHaveAccessibleDescription(
      "Site names separated by commas. The extension's button in the browser adds the site you are on."
    )
  })

  it('no longer says that the list of file types has no effect', () => {
    show()
    expect(screen.queryByText(/so the list has no effect yet/)).toBeNull()
  })

  it('switches capture off at once', async () => {
    const { onChange } = show()
    await user.click(screen.getByLabelText('Capture downloads from the browser'))
    expect(onChange).toHaveBeenCalledWith({ captureOn: false })
  })

  it('sends the endings typed as "PDF, zip" as a tidy list', async () => {
    const { onChange } = show()
    await user.type(screen.getByLabelText('Blocked file types'), 'PDF, zip')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ blockedTypes: ['pdf', 'zip'] })
  })

  it('switches "Leave small files to the browser" on at once', async () => {
    const { onChange } = show()
    await user.click(screen.getByLabelText('Leave small files to the browser'))
    expect(onChange).toHaveBeenCalledWith({ captureMinSizeOn: true })
  })

  it('asks for the size only while small files stay in the browser', () => {
    const { saved } = show()
    expect(screen.queryByLabelText('Smaller than (KB)')).toBeNull()
    saved({ captureMinSizeOn: true })
    expect(screen.getByLabelText('Smaller than (KB)')).toHaveAccessibleDescription(
      '1024 KB is 1 MB. A file whose size the browser does not know is captured.'
    )
  })

  it('saves the smallest size in KB', async () => {
    const { onChange } = show({ settings: { captureMinSizeOn: true } })
    const field = screen.getByLabelText('Smaller than (KB)')
    await user.clear(field)
    await user.type(field, '500')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ captureMinSizeKb: 500 })
  })

  it('saves the sites as a list', async () => {
    const { onChange } = show()
    await user.type(
      screen.getByLabelText('Sites where capture is off'),
      'example.com, docs.example.com'
    )
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ captureOffSites: ['example.com', 'docs.example.com'] })
  })

  it('takes sites with spaces or semicolons between them, each once', async () => {
    const { onChange } = show()
    await user.type(screen.getByLabelText('Sites where capture is off'), ' a.test  b.test;a.test, ')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ captureOffSites: ['a.test', 'b.test'] })
  })

  it('empties the list of sites when the last one is taken away', async () => {
    const { onChange } = show({ settings: { captureOffSites: ['a.test'] } })
    await user.click(screen.getByRole('button', { name: 'Remove a.test' }))
    expect(onChange).toHaveBeenCalledWith({ captureOffSites: [] })
  })

  it('shows why a site was refused next to its field, and leaves the saved list as it is', async () => {
    const { onChange } = show({ settings: { captureOffSites: ['a.test'] } })
    onChange.mockRejectedValue(
      new Error('Site names look like example.com, without http:// or a path')
    )
    const field = screen.getByLabelText('Sites where capture is off')
    await user.type(field, 'b.test/files')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Site names look like example.com, without http:// or a path'
    )
    expect(field).toHaveValue('b.test/files')
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(1)
    expect(field).toHaveAccessibleDescription(/Site names look like example\.com/)
  })
})

describe('browser link', () => {
  /** The lines of the three browsers, as they read. */
  function lines(): string[] {
    return within(screen.getByRole('list', { name: 'Browsers' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '')
  }

  it('says how the extension gets into a browser', () => {
    show()
    expect(
      screen.getByText(
        "The browser extension hands downloads to this app. Load it once in each browser: open the browser's Extensions page, switch on Developer mode, choose Load unpacked and pick the extension folder."
      )
    ).toBeVisible()
  })

  it('has a line for each browser, with the three words for the three cases', async () => {
    show({ link: LINK })
    await screen.findByRole('list', { name: 'Browsers' })
    expect(lines()).toEqual(['Chrome Connected', 'Edge Not connected', 'Brave Not linked'])
  })

  it('shows where the extension folder is', async () => {
    show({ link: LINK })
    expect(await screen.findByText(EXTENSION_FOLDER)).toBeVisible()
  })

  it('has no lines to show before it knows where the link stands', () => {
    show()
    expect(screen.queryByRole('list', { name: 'Browsers' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Repair browser link' })).toBeEnabled()
  })

  it('changes a line when the main process says the link has changed', async () => {
    const { pushLink } = show({ link: LINK })
    await screen.findByRole('list', { name: 'Browsers' })
    pushLink({
      ...LINK,
      browsers: { ...LINK.browsers, edge: { registered: true, connected: true } }
    })
    expect(lines()).toEqual(['Chrome Connected', 'Edge Connected', 'Brave Not linked'])
  })

  it('shows what the main process says also when it was never asked successfully', () => {
    const { pushLink } = show()
    pushLink(LINK)
    expect(lines()).toEqual(['Chrome Connected', 'Edge Not connected', 'Brave Not linked'])
  })

  it('repairs the link, shows where it stands now and says what to do next', async () => {
    const { api } = show({ link: LINK })
    await screen.findByRole('list', { name: 'Browsers' })
    api.repairBrowserLink.mockResolvedValue({
      ...LINK,
      browsers: { ...LINK.browsers, brave: { registered: true, connected: false } }
    })
    await user.click(screen.getByRole('button', { name: 'Repair browser link' }))
    expect(api.repairBrowserLink).toHaveBeenCalledTimes(1)
    expect(
      await screen.findByText(
        'Browser link repaired. Restart the browser if it still says Not connected.'
      )
    ).toBeVisible()
    expect(lines()).toEqual(['Chrome Connected', 'Edge Not connected', 'Brave Not connected'])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows in plain words why a repair failed, and where the link stands after it', async () => {
    const { api } = show({ link: LINK })
    await screen.findByRole('list', { name: 'Browsers' })
    // The way a refusal from the main process arrives in the window.
    api.repairBrowserLink.mockRejectedValue(
      new Error(
        "Error invoking remote method 'link:repair': Error: Could not write the browser link for Edge"
      )
    )
    api.browserLinkStatus.mockResolvedValue({
      ...LINK,
      browsers: { ...LINK.browsers, brave: { registered: true, connected: false } }
    })
    await user.click(screen.getByRole('button', { name: 'Repair browser link' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Could not write the browser link for Edge$/
    )
    expect(screen.queryByText(/Browser link repaired/)).toBeNull()
    await waitFor(() => expect(lines()[2]).toBe('Brave Not connected'))
  })

  it('takes the "repaired" line away when the next repair fails', async () => {
    const { api } = show({ link: LINK })
    await screen.findByRole('list', { name: 'Browsers' })
    await user.click(screen.getByRole('button', { name: 'Repair browser link' }))
    await screen.findByText(/Browser link repaired/)
    api.repairBrowserLink.mockRejectedValue(new Error('Could not write the browser link for Edge'))
    await user.click(screen.getByRole('button', { name: 'Repair browser link' }))
    await screen.findByRole('alert')
    expect(screen.queryByText(/Browser link repaired/)).toBeNull()
  })

  it('opens the extension folder', async () => {
    const { api } = show()
    await user.click(screen.getByRole('button', { name: 'Show extension folder' }))
    expect(api.showExtensionFolder).toHaveBeenCalledTimes(1)
  })

  it('says why the extension folder could not be opened', async () => {
    const { api } = show()
    api.showExtensionFolder.mockRejectedValue(new Error('The folder is not there yet'))
    await user.click(screen.getByRole('button', { name: 'Show extension folder' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The folder is not there yet')
  })

  it('has outlined buttons only: the one solid button of the screen is not here', () => {
    show()
    for (const name of ['Repair browser link', 'Show extension folder']) {
      expect(screen.getByRole('button', { name })).not.toHaveClass('strong')
    }
  })

  it('stops listening when the screen goes away', () => {
    const { api, close } = show()
    expect(api.onBrowserLinkStatus).toHaveBeenCalledTimes(1)
    expect(api.stopLinkStatus).not.toHaveBeenCalled()
    close()
    expect(api.stopLinkStatus).toHaveBeenCalledTimes(1)
  })
})

describe('video', () => {
  opensOn('video')
  const READY: VideoEngineStatus = {
    state: 'ready',
    version: '2026.12.12',
    checkedAt: '2026-12-20T12:00:00.000Z'
  }
  const group = (): HTMLElement => screen.getByRole('region', { name: 'Video' })
  const line = (): HTMLElement => within(group()).getByRole('status')
  const button = (): HTMLElement => screen.getByRole('button', { name: 'Update video engine' })

  it('offers the qualities, with the saved one chosen, and a hint', () => {
    show({ settings: { videoQuality: '1080p' } })
    const select = screen.getByLabelText('Preferred quality')
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Best available', '2160p (4K)', '1440p', '1080p', '720p', '480p', '360p'])
    expect(select).toHaveValue('1080p')
    expect(select).toHaveAccessibleDescription(
      'Chosen first when a video offers several qualities. If a video has no such quality, the next lower one is chosen.'
    )
  })

  it('saves the quality chosen', async () => {
    const { onChange } = show()
    await user.selectOptions(screen.getByLabelText('Preferred quality'), '720p')
    expect(onChange).toHaveBeenCalledWith({ videoQuality: '720p' })
  })

  it('shows the reason when a quality is refused', async () => {
    const { onChange } = show()
    onChange.mockRejectedValue(new Error('That quality is not one of the choices'))
    await user.selectOptions(screen.getByLabelText('Preferred quality'), '720p')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That quality is not one of the choices'
    )
    expect(screen.getByLabelText('Preferred quality')).toHaveAccessibleDescription(
      /That quality is not one of the choices/
    )
  })

  it('says the version and the day of the last check, in English', async () => {
    show({ video: READY })
    await waitFor(() =>
      expect(line()).toHaveTextContent(
        /^Video engine version 2026\.12\.12\. Last checked on 20 December 2026\.$/
      )
    )
    expect(button()).toBeEnabled()
  })

  it('says only the version when there is no time', async () => {
    show({ video: { ...READY, checkedAt: null } })
    await waitFor(() => expect(line()).toHaveTextContent(/^Video engine version 2026\.12\.12\.$/))
  })

  it('says that it is updating, and the button is off', async () => {
    show({ video: { ...READY, state: 'updating' } })
    await waitFor(() => expect(line()).toHaveTextContent('Updating the video engine…'))
    expect(button()).toBeDisabled()
  })

  it('says that the engine could not start, and the button is off', async () => {
    show({ video: { state: 'down', version: null, checkedAt: null } })
    await waitFor(() => expect(line()).toHaveTextContent(/^Video engine could not start\.$/))
    expect(button()).toBeDisabled()
  })

  it('has no line and the button is off until the first answer', () => {
    show()
    expect(within(group()).queryByRole('status')).toBeNull()
    expect(button()).toBeDisabled()
  })

  it('leaves the line empty and raises nothing when the status cannot be had', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    show({ video: Promise.reject(new Error('No handler registered')) })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    expect(within(group()).queryByRole('status')).toBeNull()
    expect(button()).toBeDisabled()
  })

  it('has an outlined button', () => {
    show()
    expect(button()).not.toHaveClass('strong')
  })

  it('says that the engine is up to date after a click that found nothing newer', async () => {
    const { api } = show({ video: READY })
    await waitFor(() => expect(button()).toBeEnabled())
    await user.click(button())
    expect(api.updateVideoEngine).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Video engine is up to date.')).toHaveAttribute('role', 'status')
  })

  it('says the new version after an update', async () => {
    const { api } = show({ video: READY })
    api.updateVideoEngine.mockResolvedValue({ updated: true, version: '2026.12.20' })
    await waitFor(() => expect(button()).toBeEnabled())
    await user.click(button())
    expect(await screen.findByText('Video engine updated to 2026.12.20.')).toHaveAttribute(
      'role',
      'status'
    )
  })

  it('shows the reason a click was refused, as it came, and no result line', async () => {
    const { api } = show({ video: READY })
    api.updateVideoEngine.mockRejectedValue(
      new Error(
        "Error invoking remote method 'video:update': Error: Pause the video downloads first"
      )
    )
    await waitFor(() => expect(button()).toBeEnabled())
    await user.click(button())
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Pause the video downloads first$/)
    expect(screen.queryByText(/Video engine is up to date/)).toBeNull()
  })

  it('takes the old result away when the next click is refused', async () => {
    const { api } = show({ video: READY })
    await waitFor(() => expect(button()).toBeEnabled())
    await user.click(button())
    await screen.findByText('Video engine is up to date.')
    api.updateVideoEngine.mockRejectedValue(new Error('Video engine could not start'))
    await user.click(button())
    await screen.findByRole('alert')
    expect(screen.queryByText('Video engine is up to date.')).toBeNull()
  })

  it('replaces the line with a status pushed while the screen is open', async () => {
    const { pushVideo } = show({ video: READY })
    await waitFor(() => expect(line()).toHaveTextContent('Video engine version 2026.12.12.'))
    pushVideo({ state: 'updating', version: '2026.12.12', checkedAt: null })
    expect(line()).toHaveTextContent('Updating the video engine…')
    pushVideo({ state: 'ready', version: '2026.12.20', checkedAt: '2026-12-21T09:00:00.000Z' })
    expect(line()).toHaveTextContent(
      'Video engine version 2026.12.20. Last checked on 21 December 2026.'
    )
  })

  it('does not let the first answer overwrite a status pushed before it', async () => {
    let answer: (status: VideoEngineStatus) => void = () => {}
    const { pushVideo } = show({
      video: new Promise<VideoEngineStatus>((resolve) => {
        answer = resolve
      })
    })
    pushVideo({ state: 'updating', version: '2026.12.12', checkedAt: null })
    answer(READY)
    await act(async () => {})
    expect(line()).toHaveTextContent('Updating the video engine…')
  })

  it('stops listening when the screen goes away', () => {
    const { api, close } = show()
    expect(api.onVideoEngineStatus).toHaveBeenCalledTimes(1)
    close()
    expect(api.stopVideoStatus).toHaveBeenCalledTimes(1)
  })
})

describe('torrents', () => {
  opensOn('torrents')
  const MAGNET_LINE = /Another program opens magnet links on this PC\./
  const FILE_LINE = /Another program opens \.torrent files on this PC\./
  const WINDOWS_LINE = /Windows decides which: Settings > Apps > Default apps\./
  const group = (): HTMLElement => screen.getByRole('region', { name: 'Torrents' })
  const box = (): HTMLElement =>
    screen.getByLabelText('Open magnet links and .torrent files with this app')

  it('has the switch, as it is saved, and says what a torrent does while it downloads', () => {
    const { saved } = show()
    expect(within(group()).getByRole('switch')).toBe(box())
    expect(box()).toBeChecked()
    expect(
      within(group()).getByText(
        'While a torrent downloads, parts of it are sent to others, and they can see your internet address. Sending stops when the download is done.'
      )
    ).toBeVisible()
    saved({ openTorrentLinks: false })
    expect(box()).not.toBeChecked()
  })

  it('says so when another program has the links', async () => {
    show({ torrents: { magnet: 'another program', file: 'this app' } })
    expect(await within(group()).findByText(MAGNET_LINE)).toBeVisible()
    expect(within(group()).getByText(WINDOWS_LINE)).toBeVisible()
    expect(screen.queryByText(FILE_LINE)).toBeNull()
    // Read out with the switch: it says why the switch alone does not do it.
    expect(box()).toHaveAccessibleDescription(
      'Another program opens magnet links on this PC. Windows decides which: Settings > Apps > Default apps.'
    )
  })

  it('says it for torrent files alone, and for each when another program has both', async () => {
    const { api } = show({ torrents: { magnet: 'nobody', file: 'another program' } })
    expect(await screen.findByText(FILE_LINE)).toBeVisible()
    expect(screen.queryByText(MAGNET_LINE)).toBeNull()
    api.torrentLinkStatus.mockResolvedValue({ magnet: 'another program', file: 'another program' })
    await user.click(box())
    expect(await screen.findByText(MAGNET_LINE)).toBeVisible()
    expect(screen.getByText(FILE_LINE)).toBeVisible()
    expect(screen.getAllByText(WINDOWS_LINE)).toHaveLength(2)
  })

  it.each<[string, TorrentLinkStatus | null]>([
    ['could not be found out', { magnet: 'unknown', file: 'unknown' }],
    ['is this app', { magnet: 'this app', file: 'this app' }],
    ['cannot be asked', null]
  ])('says nothing about it when who has the links %s', async (_name, found) => {
    const torrents = found ?? Promise.reject(new Error('No handler registered'))
    const { api } = show({ torrents })
    await act(async () => {})
    expect(api.torrentLinkStatus).toHaveBeenCalledTimes(1)
    for (const line of [MAGNET_LINE, FILE_LINE, WINDOWS_LINE]) {
      expect(screen.queryByText(line)).toBeNull()
    }
    expect(box()).not.toHaveAccessibleDescription()
  })

  // The app takes what nobody has. Where nobody has it all the same, that did not work.
  it.each<[string, TorrentLinkStatus]>([
    ['magnet links or .torrent files', { magnet: 'nobody', file: 'nobody' }],
    ['magnet links', { magnet: 'nobody', file: 'this app' }],
    ['.torrent files', { magnet: 'unknown', file: 'nobody' }]
  ])('says so when nobody opens %s although the switch is on', async (what, torrents) => {
    const { saved } = show({ torrents })
    const line = `No program opens ${what} on this PC. To try again, switch this off and on.`
    expect(await within(group()).findByText(line)).toBeVisible()
    expect(box()).toHaveAccessibleDescription(line)
    saved({ openTorrentLinks: false })
    expect(screen.queryByText(line)).toBeNull()
  })

  it('does not say so while the app is still taking them', async () => {
    const nobody: TorrentLinkStatus = { magnet: 'nobody', file: 'nobody' }
    const { api, saved } = show({ torrents: nobody, settings: { openTorrentLinks: false } })
    await act(async () => {})
    let answer: (status: TorrentLinkStatus) => void = () => {}
    api.torrentLinkStatus.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    await user.click(box())
    saved({ openTorrentLinks: true })
    expect(box()).toBeChecked()
    expect(box()).not.toHaveAccessibleDescription()
    await act(async () => answer(nobody))
    expect(screen.getByText(/^No program opens/)).toBeVisible()
  })

  it('saves the switch and asks again how it stands', async () => {
    const { api, onChange } = show({ torrents: { magnet: 'another program', file: 'this app' } })
    await screen.findByText(MAGNET_LINE)
    expect(api.torrentLinkStatus).toHaveBeenCalledTimes(1)
    let saved: () => void = () => {}
    onChange.mockReturnValue(new Promise<void>((resolve) => (saved = resolve)))
    api.torrentLinkStatus.mockResolvedValue({ magnet: 'this app', file: 'this app' })
    await user.click(box())
    expect(onChange).toHaveBeenCalledWith({ openTorrentLinks: false })
    // Not before it is saved: until then the registry is as it was.
    expect(api.torrentLinkStatus).toHaveBeenCalledTimes(1)
    await act(async () => saved())
    expect(api.torrentLinkStatus).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(screen.queryByText(MAGNET_LINE)).toBeNull())
  })

  it('shows the reason when the switch is refused, and does not ask again', async () => {
    const { api, onChange } = show()
    onChange.mockRejectedValue(new Error('Choose on or off'))
    await user.click(box())
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose on or off')
    expect(api.torrentLinkStatus).toHaveBeenCalledTimes(1)
  })
})

describe('updates', () => {
  opensOn('app')

  function line(): HTMLElement {
    return screen.getByRole('status')
  }

  it('says what is installed before any check', () => {
    show()
    expect(line()).toHaveTextContent('Version 0.2.0 is installed.')
    expect(line()).not.toHaveTextContent('No newer version found')
  })

  it('says when a check found nothing newer', () => {
    show({ update: { checkedAt: '2026-12-22T10:00:00.000Z' } })
    expect(line()).toHaveTextContent('Version 0.2.0 is installed. No newer version found.')
  })

  it('says that it is checking', () => {
    show({ update: { state: 'checking' } })
    expect(line()).toHaveTextContent('Checking for a newer version')
    expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled()
  })

  it('offers Download when a newer version is available', async () => {
    const { api } = show({ update: { state: 'available', newVersion: '0.3.0' } })
    expect(line()).toHaveTextContent('Version 0.3.0 is available')
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(api.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Restart and update' })).toBeNull()
  })

  it('shows the progress of a download', () => {
    show({ update: { state: 'downloading', newVersion: '0.3.0', percent: 41 } })
    expect(line()).toHaveTextContent('Downloading version 0.3.0: 41%')
    expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
  })

  it('offers Restart and update when a version is ready, and installs at once when nothing runs', async () => {
    const { api } = show({ update: { state: 'ready', newVersion: '0.3.0' } })
    expect(line()).toHaveTextContent('Version 0.3.0 is ready')
    await user.click(screen.getByRole('button', { name: 'Restart and update' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.installUpdate).toHaveBeenCalledTimes(1)
  })

  it('asks first when downloads are running, saying they pause and continue', async () => {
    const { api } = show({ update: { state: 'ready', newVersion: '0.3.0' }, active: 2 })
    await user.click(screen.getByRole('button', { name: 'Restart and update' }))
    const dialog = screen.getByRole('dialog', { name: 'Restart and update?' })
    expect(dialog).toHaveTextContent(
      '2 downloads are running. They pause now and continue after the restart.'
    )
    expect(api.installUpdate).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.installUpdate).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Restart and update' }))
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Restart and update' })
    )
    expect(api.installUpdate).toHaveBeenCalledTimes(1)
  })

  // A screen reader can still press the list behind the question.
  it('takes the question away when another section is opened, and says that it has gone', async () => {
    const { api, onQuestion } = show({
      update: { state: 'ready', newVersion: '0.3.0' },
      active: 2
    })
    await user.click(screen.getByRole('button', { name: 'Restart and update' }))
    expect(onQuestion.mock.calls).toEqual([[true]])
    await open('Speed')
    expect(onQuestion.mock.calls).toEqual([[true], [false]])
    await open('App')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.installUpdate).not.toHaveBeenCalled()
  })

  it('says "1 download is running" for one', async () => {
    show({ update: { state: 'ready', newVersion: '0.3.0' }, active: 1 })
    await user.click(screen.getByRole('button', { name: 'Restart and update' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('1 download is running. It pauses now')
  })

  it('shows why a check failed and lets it be tried again', async () => {
    const { api } = show({ update: { state: 'failed', message: 'No internet connection' } })
    expect(line()).toHaveTextContent('Version 0.2.0 is installed. No internet connection.')
    await user.click(screen.getByRole('button', { name: 'Check now' }))
    expect(api.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('says so when this copy cannot update, and offers no check', () => {
    show({ update: { state: 'off', message: 'Updates work in the installed app' } })
    expect(line()).toHaveTextContent('Updates work in the installed app')
    expect(screen.getByRole('button', { name: 'Check now' })).toBeDisabled()
    expect(screen.getByLabelText('Start with Windows')).toHaveAccessibleDescription(
      'Starts in the tray, without a window. Works in the installed app.'
    )
  })
})

describe('notifications', () => {
  opensOn('notifications')

  const WINDOW_IN_FRONT = "Not shown while the app's window is in front."
  /** Every switch of the section, in the order of the page: its name, its setting and its hint. */
  const SWITCHES: [label: string, key: keyof Settings, hint: string | null][] = [
    ['Show notifications', 'notifyOn', 'Off: the app never shows one.'],
    [
      'A download finishes',
      'notifyDone',
      `Click one to see its file in its folder. ${WINDOW_IN_FRONT}`
    ],
    ['A download fails', 'notifyFailed', `Says why. Click it to open the app. ${WINDOW_IN_FRONT}`],
    [
      'A download starts from the browser',
      'notifyStarted',
      'Only when "When a download starts" in App keeps the window in the background.'
    ],
    ['A link or torrent could not be added', 'notifyRefused', null],
    ['A new version is ready', 'notifyUpdate', null],
    ['Play a sound', 'notifySound', null]
  ]
  /** The switches that only count while the first one is on, with what they are set to. */
  const BELOW = SWITCHES.slice(1)
  const BUTTONS = ['Show a test', 'Windows settings']

  const page = (): HTMLElement => screen.getByRole('region', { name: 'Notifications' })

  it('opens from the list, and shows the switches in groups under their headings', async () => {
    section = 'app'
    show()
    await open('Notifications')
    expect(page()).toBeVisible()
    expect(
      screen.getAllByRole('heading').map((heading) => [heading.tagName, heading.textContent])
    ).toEqual([
      ['H2', 'Notifications'],
      ['H3', 'Tell me when'],
      ['H3', 'How']
    ])
  })

  it('has these switches and no other, all on as saved, each with its hint', () => {
    show()
    const boxes = within(page()).getAllByRole('switch')
    expect(boxes).toHaveLength(SWITCHES.length)
    SWITCHES.forEach(([label, , hint], i) => {
      expect(boxes[i]).toHaveAccessibleName(label)
      expect(boxes[i]).toBeChecked()
      expect(boxes[i]).toBeEnabled()
      if (hint) expect(boxes[i]).toHaveAccessibleDescription(hint)
      else expect(boxes[i]).not.toHaveAccessibleDescription()
    })
  })

  it('has its two buttons, named, outlined and enabled', () => {
    show()
    expect(
      within(page())
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(BUTTONS)
    for (const name of BUTTONS) {
      expect(screen.getByRole('button', { name })).toBeEnabled()
      expect(screen.getByRole('button', { name })).toHaveClass('button')
    }
    expect(screen.getByRole('group', { name: 'Not seeing any?' })).toHaveAccessibleDescription(
      'Windows can block them too.'
    )
  })

  it.each(SWITCHES)(
    '"%s" saves %s at once, and the same switch saves it back',
    async (label, key) => {
      const { onChange, saved } = show()
      await user.click(screen.getByRole('switch', { name: label }))
      saved({ [key]: false })
      expect(screen.getByRole('switch', { name: label })).not.toBeChecked()
      await user.click(screen.getByRole('switch', { name: label }))
      expect(onChange.mock.calls).toEqual([[{ [key]: false }], [{ [key]: true }]])
    }
  )

  it('shows the reason when a switch is refused, and it stays as saved', async () => {
    const { onChange } = show()
    onChange.mockRejectedValue(new Error('Could not save the setting'))
    const box = screen.getByRole('switch', { name: 'A download fails' })
    await user.click(box)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the setting')
    expect(box).toBeChecked()
  })

  describe('with the switch of the whole section off', () => {
    /** What each switch below was set to before: a mix, so that none of them is just the default. */
    const CHOSEN: Partial<Settings> = {
      notifyOn: false,
      notifyDone: false,
      notifyFailed: true,
      notifyStarted: false,
      notifyRefused: true,
      notifyUpdate: false,
      notifySound: false
    }

    it('locks and dims what is below it, and keeps what each switch was set to', () => {
      show({ settings: CHOSEN })
      const master = screen.getByRole('switch', { name: 'Show notifications' })
      expect(master).toBeEnabled()
      expect(master).not.toBeChecked()
      for (const [label, key] of BELOW) {
        const box = screen.getByRole('switch', { name: label })
        expect(box, label).toBeDisabled()
        if (CHOSEN[key]) expect(box, label).toBeChecked()
        else expect(box, label).not.toBeChecked()
      }
      for (const name of BUTTONS) expect(screen.getByRole('button', { name })).toBeDisabled()
      // One fieldset holds all of it, and it is the one that is disabled.
      const group = screen.getByRole('switch', { name: 'Play a sound' }).closest('fieldset')
      expect(group).toBeDisabled()
      expect(group).toContainElement(screen.getByRole('button', { name: 'Windows settings' }))
      expect(group).not.toContainElement(master)
    })

    it('sends nothing when a switch or a button below it is pressed', async () => {
      const { onChange, api } = show({ settings: CHOSEN })
      await user.click(screen.getByRole('switch', { name: 'A download finishes' }))
      await user.click(screen.getByRole('switch', { name: 'Play a sound' }))
      await user.click(screen.getByRole('button', { name: 'Show a test' }))
      await user.click(screen.getByRole('button', { name: 'Windows settings' }))
      expect(onChange).not.toHaveBeenCalled()
      expect(api.showTestNotification).not.toHaveBeenCalled()
      expect(api.openNotificationSettings).not.toHaveBeenCalled()
    })

    it('still switches on, and then everything below it is there again as it was', async () => {
      const { onChange, saved } = show({ settings: CHOSEN })
      await user.click(screen.getByRole('switch', { name: 'Show notifications' }))
      expect(onChange.mock.calls).toEqual([[{ notifyOn: true }]])
      saved({ notifyOn: true })
      for (const [label, key] of BELOW) {
        const box = screen.getByRole('switch', { name: label })
        expect(box, label).toBeEnabled()
        if (CHOSEN[key]) expect(box, label).toBeChecked()
        else expect(box, label).not.toBeChecked()
      }
      for (const name of BUTTONS) expect(screen.getByRole('button', { name })).toBeEnabled()
    })

    it('leaves the keyboard out of what is below it', async () => {
      show({ settings: CHOSEN })
      screen.getByRole('switch', { name: 'Show notifications' }).focus()
      await user.tab()
      expect(page()).not.toContainElement(document.activeElement as HTMLElement)
      await user.tab({ shift: true })
      await user.tab({ shift: true })
      expect(page()).not.toContainElement(document.activeElement as HTMLElement)
    })
  })

  it('is reached by the keyboard from the top down, each control by its name', async () => {
    show()
    screen.getByRole('switch', { name: 'Show notifications' }).focus()
    for (const [label] of [...BELOW, ...BUTTONS.map((name) => [name])]) {
      await user.tab()
      expect(document.activeElement).toHaveAccessibleName(label)
    }
  })

  describe('the test and the Windows settings', () => {
    it('shows a test notification, once, and opens nothing else', async () => {
      const { api } = show()
      await user.click(screen.getByRole('button', { name: 'Show a test' }))
      expect(api.showTestNotification).toHaveBeenCalledTimes(1)
      expect(api.openNotificationSettings).not.toHaveBeenCalled()
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('opens the notification settings of Windows, once, and shows nothing else', async () => {
      const { api } = show()
      await user.click(screen.getByRole('button', { name: 'Windows settings' }))
      expect(api.openNotificationSettings).toHaveBeenCalledTimes(1)
      expect(api.showTestNotification).not.toHaveBeenCalled()
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it.each<['showTestNotification' | 'openNotificationSettings', string]>([
      ['showTestNotification', 'Show a test'],
      ['openNotificationSettings', 'Windows settings']
    ])('%s: says why it failed, and a second press takes that away', async (method, name) => {
      const { api } = show()
      // The way a refusal from the main process arrives in the window.
      api[method].mockRejectedValueOnce(
        new Error(
          `Error invoking remote method 'notify:x': Error: Windows would not open the settings`
        )
      )
      await user.click(screen.getByRole('button', { name }))
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(/^Windows would not open the settings$/)
      expect(alert).toHaveClass('field-error')
      expect(screen.getByRole('group', { name: 'Not seeing any?' })).toHaveAccessibleDescription(
        'Windows can block them too. Windows would not open the settings'
      )
      // The second call does not answer: the reason is gone when the button is pressed.
      api[method].mockReturnValueOnce(new Promise(() => {}))
      await user.click(screen.getByRole('button', { name }))
      expect(api[method]).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('takes the reason away when the other button is pressed', async () => {
      const { api } = show()
      api.showTestNotification.mockRejectedValueOnce(new Error('Windows keeps them back'))
      await user.click(screen.getByRole('button', { name: 'Show a test' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Windows keeps them back')
      await user.click(screen.getByRole('button', { name: 'Windows settings' }))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(api.openNotificationSettings).toHaveBeenCalledTimes(1)
    })
  })
})
