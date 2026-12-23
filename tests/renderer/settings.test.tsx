import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { defaultSettings } from '../../src/main/settings/settings'
import { SettingsScreen } from '../../src/renderer/src/components/SettingsScreen'
import type { Settings, UpdateStatus } from '../../src/shared/types'

const SAVED = defaultSettings('C:\\Users\\me\\Downloads')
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
  }
  /** Shows the screen again with other saved settings, as after a save. */
  saved(settings: Partial<Settings>): void
}

function show(
  over: { settings?: Partial<Settings>; update?: Partial<UpdateStatus>; active?: number } = {}
): Shown {
  const onChange = vi.fn(async () => {})
  const onBack = vi.fn()
  const api = {
    pickFolder: vi.fn(async () => 'D:\\Films'),
    checkForUpdates: vi.fn(async () => {}),
    downloadUpdate: vi.fn(async () => {}),
    installUpdate: vi.fn(async () => {})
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
    saved: (settings) => view.rerender(element({ ...SAVED, ...over.settings, ...settings }))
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
      'File types',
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

describe('file types', () => {
  it('sends the endings typed as "PDF, zip" as a tidy list', async () => {
    const { onChange } = show()
    await user.type(screen.getByLabelText('Blocked file types'), 'PDF, zip')
    await user.tab()
    expect(onChange).toHaveBeenCalledWith({ blockedTypes: ['pdf', 'zip'] })
  })

  it('shows the saved list and says what uses it', () => {
    show({ settings: { blockedTypes: ['pdf', 'exe'] } })
    expect(screen.getByLabelText('Blocked file types')).toHaveValue('pdf, exe')
    expect(screen.getByLabelText('Blocked file types')).toHaveAccessibleDescription(
      /browser capture/i
    )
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
