import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { defaultSettings } from '../../src/main/settings/settings'
import { SettingsScreen } from '../../src/renderer/src/components/SettingsScreen'
import type { BrowserLinkStatus, Settings, UpdateStatus } from '../../src/shared/types'

const SAVED = defaultSettings('C:\\Users\\me\\Downloads')
const EXTENSION_FOLDER = 'C:\\Users\\me\\AppData\\Roaming\\download-manager\\extension'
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
  onBack: ReturnType<typeof vi.fn>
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
  }
  /** Shows the screen again with other saved settings, as after a save. */
  saved(settings: Partial<Settings>): void
  /** The main process says where the browser link stands now. */
  pushLink(status: BrowserLinkStatus): void
  /** The screen goes away. */
  close(): void
}

function show(
  over: {
    settings?: Partial<Settings>
    update?: Partial<UpdateStatus>
    active?: number
    /** Where the browser link stands. Without it the answer never comes, and the screen stays as first drawn. */
    link?: BrowserLinkStatus
  } = {}
): Shown {
  const onChange = vi.fn(async () => {})
  const onBack = vi.fn()
  let linkChanged: ((status: BrowserLinkStatus) => void) | null = null
  const stopLinkStatus = vi.fn(() => {
    linkChanged = null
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
    stopLinkStatus
  }
  window.api = api as never
  const update = { ...UPDATE, ...over.update }
  const element = (settings: Settings): React.JSX.Element => (
    <SettingsScreen
      settings={settings}
      update={update}
      active={over.active ?? 0}
      onChange={onChange}
      onBack={onBack}
    />
  )
  const view = render(element({ ...SAVED, ...over.settings }))
  return {
    onChange,
    onBack,
    api,
    saved: (settings) => view.rerender(element({ ...SAVED, ...over.settings, ...settings })),
    pushLink: (status) => act(() => linkChanged?.(status)),
    close: () => view.unmount()
  }
}

let user: UserEvent

beforeEach(() => {
  user = userEvent.setup()
})

describe('the screen', () => {
  it('has a group for each part that exists', () => {
    show()
    expect(screen.getByRole('heading', { level: 2, name: 'Settings' })).toBeVisible()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Downloads',
      'Speed limit',
      'Schedule',
      'Capture',
      'Browser link',
      'Folders by type',
      'Updates'
    ])
  })

  it('shows what is saved', () => {
    show()
    expect(screen.getByLabelText('Connections per download')).toHaveValue(8)
    expect(screen.getByLabelText('Downloads at the same time')).toHaveValue(3)
    expect(screen.getByLabelText('Download folder')).toHaveValue('C:\\Users\\me\\Downloads')
    expect(screen.getByLabelText('When a download starts')).toHaveValue('tray')
    expect(screen.getByLabelText('Limit download speed')).not.toBeChecked()
    expect(screen.getByLabelText('Speed limit (KB/s)')).toHaveValue(1024)
    expect(screen.getByLabelText('Start time')).toHaveValue('01:00')
    expect(screen.getByLabelText('Stop time')).toHaveValue('07:00')
    expect(screen.getByLabelText('Update automatically')).toBeChecked()
  })

  it('goes back to the downloads', async () => {
    const { onBack } = show()
    await user.click(screen.getByRole('button', { name: 'Back to downloads' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe('fields that are typed in', () => {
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

  it('leaves an empty number to be refused, rather than guessing one', async () => {
    const { onChange } = show()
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
    const { onChange } = show()
    const field = screen.getByLabelText('Speed limit (KB/s)')
    await user.clear(field)
    await user.type(field, '512')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ speedLimitKbps: 512 })
  })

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
})

describe('choices that save at once', () => {
  it('saves what the window does when a download starts', async () => {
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

  it.each<[string, Partial<Settings>]>([
    ['Limit download speed', { speedLimitOn: true }],
    ['Use the schedule', { scheduleOn: true }],
    ['Shut down Windows when downloads are done', { shutdownWhenDone: true }],
    ['Start with Windows', { startWithWindows: true }],
    ['Update automatically', { autoUpdate: false }]
  ])('"%s" saves %j', async (label, patch) => {
    const { onChange } = show()
    await user.click(screen.getByLabelText(label))
    expect(onChange).toHaveBeenCalledWith(patch)
  })

  it('shows the reason when a tick is refused, and the box stays as saved', async () => {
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
    const { onChange } = show()
    await user.click(screen.getByLabelText('Sunday'))
    expect(onChange).toHaveBeenCalledWith({ scheduleDays: [1, 2, 3, 4, 5, 6] })
  })
})

describe('folders', () => {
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
})

describe('capture', () => {
  it('has its four controls, showing what is saved and what each is for', () => {
    show({
      settings: { blockedTypes: ['pdf', 'exe'], captureMinSizeKb: 300, captureOffSites: ['a.test'] }
    })
    const capture = screen.getByLabelText('Capture downloads from the browser')
    expect(capture).toBeChecked()
    expect(capture).toHaveAccessibleDescription(
      'When this is off, the browser downloads everything itself.'
    )
    const blocked = screen.getByLabelText('Blocked file types')
    expect(blocked).toHaveValue('pdf, exe')
    expect(blocked).toHaveAccessibleDescription(
      'File endings separated by commas, for example pdf, txt. The browser keeps these files.'
    )
    expect(screen.getByLabelText('Leave small files to the browser')).not.toBeChecked()
    expect(screen.getByLabelText('Smaller than (KB)')).toHaveValue(300)
    const sites = screen.getByLabelText('Sites where capture is off')
    expect(sites).toHaveValue('a.test')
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

  it('saves the smallest size in KB', async () => {
    const { onChange } = show()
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

  it('empties the list of sites when the field is emptied', async () => {
    const { onChange } = show({ settings: { captureOffSites: ['a.test'] } })
    await user.clear(screen.getByLabelText('Sites where capture is off'))
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ captureOffSites: [] })
  })

  it('shows why a site was refused next to its field, and puts the saved list back', async () => {
    const { onChange } = show({ settings: { captureOffSites: ['a.test'] } })
    onChange.mockRejectedValue(
      new Error('Site names look like example.com, without http:// or a path')
    )
    const field = screen.getByLabelText('Sites where capture is off')
    await user.type(field, ', b.test/files')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Site names look like example.com, without http:// or a path'
    )
    expect(field).toHaveValue('a.test')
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

describe('updates', () => {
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
  })
})
