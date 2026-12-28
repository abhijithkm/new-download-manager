import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import type { AddResult, FolderInfo, Settings, TorrentOffer } from '../../src/shared/types'
import { renderApp, type FakeApi } from './render-app'

const GB = 1024 ** 3
const LINK = 'magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a'
const TORRENTS = 'C:\\Users\\me\\Downloads\\Torrents'
const FREE = 'For this download only. 45.2 GB free on this drive.'
const NO_DRIVE = 'This drive cannot be reached'

const HARBOUR: TorrentOffer = {
  id: 4,
  name: 'Harbour',
  files: [
    { n: 1, path: 'Films/one.mkv', bytes: 30 * GB },
    { n: 2, path: 'Films/two.mkv', bytes: 20 * GB },
    { n: 4, path: 'Films/Extra/cut.mkv', bytes: GB },
    { n: 5, path: 'readme.txt', bytes: 1000 }
  ]
}
const CLIP: AddResult = {
  ok: false,
  message: '',
  video: {
    id: 7,
    title: 'My clip',
    choices: [
      { format: '22', label: '720p', height: 720, totalBytes: 60 * GB, approximate: true },
      { format: '18', label: '360p', height: 360, totalBytes: 5242880, approximate: false }
    ],
    preferred: 1
  }
}

let user: UserEvent

beforeEach(() => {
  user = userEvent.setup()
})

const address = (): HTMLElement =>
  screen.getByRole('textbox', { name: 'Web address or magnet link' })
const saveTo = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Save to' })
const find = (): HTMLElement => screen.getByRole('searchbox', { name: 'Find a file' })
const box = (name: string): HTMLInputElement => screen.getByRole('checkbox', { name })
const press = (name: string): Promise<void> => user.click(screen.getByRole('button', { name }))

/** Opens the dialog on its first step. */
async function open(settings: Partial<Settings> = {}): Promise<FakeApi> {
  const { api } = renderApp([], { settings })
  await user.click(await screen.findByRole('button', { name: 'Add URL' }))
  return api
}

/** Opens the dialog on the files of a torrent. */
async function openFiles(offer: TorrentOffer = HARBOUR): Promise<FakeApi> {
  const api = await open()
  api.addUrl.mockResolvedValue({ ok: false, message: '', torrent: offer })
  await user.type(address(), LINK)
  await press('Add')
  await screen.findByText(offer.name)
  await waitFor(() => expect(saveTo()).toHaveValue(TORRENTS))
  return api
}

/** Lets this folder have a problem, and every other one none. */
function refuse(api: FakeApi, bad: string, problem = NO_DRIVE): void {
  api.folderInfo.mockImplementation(async (folder): Promise<FolderInfo> => {
    const isBad = (folder ?? TORRENTS) === bad
    return {
      folder: folder ?? TORRENTS,
      freeBytes: isBad ? null : 5 * GB,
      problem: isBad ? problem : null
    }
  })
}

describe('Save to, for an address', () => {
  it('is empty, and then nothing is said of a folder', async () => {
    const api = await open()
    expect(saveTo()).toHaveValue('')
    expect(saveTo()).toHaveAttribute('placeholder', 'The folder for its type')
    await user.type(address(), 'https://h/a.zip')
    await press('Add')
    expect(api.addUrl).toHaveBeenCalledWith('https://h/a.zip', false, undefined)
    expect(api.folderInfo).not.toHaveBeenCalled()
  })

  it('takes a typed folder for this download, and says what is free there', async () => {
    const api = await open()
    await user.type(address(), 'https://h/a.zip')
    await user.type(saveTo(), ' D:\\Tonight ')
    expect(await screen.findByText(FREE)).toBeVisible()
    expect(saveTo()).toHaveAccessibleDescription(FREE)
    // Asked once for the whole word, not at every key.
    expect(api.folderInfo.mock.calls.length).toBeLessThan(5)
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(api.addUrl).toHaveBeenCalledWith('https://h/a.zip', false, 'D:\\Tonight')
    )
    expect(api.updateSettings).not.toHaveBeenCalled()
  })

  it('takes a picked one, and leaves it when none is picked', async () => {
    const api = await open()
    api.pickFolder.mockResolvedValueOnce('E:\\Picked').mockResolvedValueOnce(null)
    await press('Browse')
    expect(saveTo()).toHaveValue('E:\\Picked')
    expect(screen.getByRole('button', { name: 'Browse' })).toHaveFocus()
    await press('Browse')
    expect(saveTo()).toHaveValue('E:\\Picked')
  })

  it('goes on to the files of a magnet link', async () => {
    const api = await open()
    api.addUrl.mockResolvedValue({ ok: false, message: '', torrent: HARBOUR })
    await user.type(address(), LINK)
    await user.type(saveTo(), 'D:\\Tonight')
    await press('Add')
    await screen.findByText('Harbour')
    expect(saveTo()).toHaveValue('D:\\Tonight')
    await press('Download')
    await waitFor(() =>
      expect(api.addTorrent).toHaveBeenCalledWith(4, [1, 2, 4, 5], false, 'D:\\Tonight')
    )
  })

  it('does not scold while the folder is being typed, only once the field is left', async () => {
    const api = await open()
    refuse(api, 'Q', 'Enter a full folder path')
    await user.type(saveTo(), 'Q')
    await waitFor(() => expect(api.folderInfo).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByText('Enter a full folder path')).toBeNull()
    await user.tab()
    expect(await screen.findByText('Enter a full folder path')).toBeVisible()
    expect(saveTo()).toBeInvalid()
  })

  it('adds nothing where nothing can be saved, and puts the keyboard on the field', async () => {
    const api = await open()
    refuse(api, 'Q:\\')
    await user.type(address(), 'https://h/a.zip')
    await user.type(saveTo(), 'Q:\\')
    await press('Add')
    expect(await screen.findByRole('alert')).toHaveTextContent(NO_DRIVE)
    expect(saveTo()).toHaveFocus()
    expect(saveTo()).toBeInvalid()
    expect(address()).toBeValid()
    expect(api.addUrl).not.toHaveBeenCalled()
    // Another folder, and it goes on.
    await user.clear(saveTo())
    await user.type(saveTo(), 'D:\\')
    expect(screen.queryByRole('alert')).toBeNull()
    await press('Add')
    await waitFor(() => expect(api.addUrl).toHaveBeenCalledWith('https://h/a.zip', false, 'D:\\'))
  })
})

describe('Save to, for a video', () => {
  async function openClip(settings: Partial<Settings> = {}): Promise<FakeApi> {
    const api = await open(settings)
    api.addUrl.mockResolvedValue(CLIP)
    await user.type(address(), 'https://h/clip')
    await press('Add')
    await screen.findByText('My clip')
    return api
  }

  it('names the folder for videos, and sends none while that stands', async () => {
    const api = await openClip()
    await waitFor(() => expect(saveTo()).toHaveValue('C:\\Users\\me\\Downloads\\Video'))
    expect(api.folderInfo).toHaveBeenCalledWith(null, 'video')
    expect(screen.getByText(FREE)).toBeVisible()
    await press('Download')
    await waitFor(() => expect(api.addVideo).toHaveBeenCalledWith(7, '18', false, undefined))
  })

  it('names the folder that mp4 files go to, where Settings say another', async () => {
    const api = await openClip({
      categoryRules: {
        video: ['mkv'],
        music: ['mp4'],
        documents: [],
        programs: [],
        archives: [],
        torrents: []
      }
    })
    expect(api.folderInfo).toHaveBeenCalledWith(null, 'music')
  })

  it('warns when the chosen quality does not fit, and stops nobody', async () => {
    const api = await openClip()
    await screen.findByText(FREE)
    await user.click(screen.getByRole('radio', { name: /720p/ }))
    expect(
      screen.getByText('This needs 60.0 GB, and only 45.2 GB is free on this drive.')
    ).toBeVisible()
    await press('Download')
    await waitFor(() => expect(api.addVideo).toHaveBeenCalled())
  })
})

describe('Save to, for a torrent', () => {
  it('names the folder for torrents, and warns when what is ticked does not fit', async () => {
    const api = await openFiles()
    expect(
      screen.getByText('This needs 51.0 GB, and only 45.2 GB is free on this drive.')
    ).toBeVisible()
    await user.click(box('Films/two.mkv'))
    expect(screen.getByText(FREE)).toBeVisible()
    await press('Download')
    await waitFor(() => expect(api.addTorrent).toHaveBeenCalledWith(4, [1, 4, 5], false, undefined))
  })

  it('names the folder for torrents also after a folder was typed and taken away', async () => {
    const api = await open()
    await user.type(saveTo(), 'D:\\Tonight')
    await screen.findByText(FREE)
    await user.clear(saveTo())
    let answer: (info: FolderInfo) => void = () => {}
    api.folderInfo.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    api.addUrl.mockResolvedValue({ ok: false, message: '', torrent: HARBOUR })
    await user.type(address(), LINK)
    await press('Add')
    await screen.findByText('Harbour')
    // Nothing of the folder that was taken away, also not for a moment.
    expect(saveTo()).toHaveValue('')
    expect(screen.getByText('For this download only.')).toBeVisible()
    await waitFor(() => expect(api.folderInfo).toHaveBeenLastCalledWith(null, 'torrents'))
    await act(async () => answer({ folder: TORRENTS, freeBytes: GB, problem: null }))
    expect(saveTo()).toHaveValue(TORRENTS)
  })

  it('says it when the folder for torrents itself cannot be reached', async () => {
    const api = await open()
    refuse(api, TORRENTS)
    api.addUrl.mockResolvedValue({ ok: false, message: '', torrent: HARBOUR })
    await user.type(address(), LINK)
    await press('Add')
    expect(await screen.findByText(NO_DRIVE)).toBeVisible()
    await press('Download')
    await waitFor(() => expect(saveTo()).toHaveFocus())
    expect(api.addTorrent).not.toHaveBeenCalled()
  })

  it('goes by the folder for torrents again when the field is emptied', async () => {
    const api = await openFiles()
    await user.clear(saveTo())
    expect(saveTo()).toHaveValue('')
    await press('Download')
    await waitFor(() =>
      expect(api.addTorrent).toHaveBeenCalledWith(4, [1, 2, 4, 5], false, undefined)
    )
  })

  it('starts nothing on Enter in the field', async () => {
    const api = await openFiles()
    await user.type(saveTo(), '{Enter}')
    expect(api.addTorrent).not.toHaveBeenCalled()
  })

  it('goes on when nobody can say what is free', async () => {
    const api = await open()
    api.folderInfo.mockRejectedValue(new Error('no'))
    api.addUrl.mockResolvedValue({ ok: false, message: '', torrent: HARBOUR })
    await user.type(address(), LINK)
    await press('Add')
    await screen.findByText('Harbour')
    expect(screen.getByText('For this download only.')).toBeVisible()
    await press('Download')
    await waitFor(() => expect(api.addTorrent).toHaveBeenCalled())
  })
})

describe('the files as folders', () => {
  /** What the list shows from top to bottom. */
  const shown = (): (string | null)[] =>
    [...screen.getByRole('group', { name: 'Files' }).querySelectorAll('.file-row')].map(
      (line) => line.textContent
    )
  const many: TorrentOffer = {
    id: 5,
    name: 'Many',
    files: Array.from({ length: 101 }, (_, n) => ({
      n: n + 1,
      path: n === 0 ? 'readme.txt' : `part ${n % 2}/${n}.bin`,
      bytes: 1024
    }))
  }

  it('stand open, each with its size', async () => {
    await openFiles()
    expect(shown()).toEqual([
      'Films51.0 GB',
      'one.mkv30.0 GB',
      'two.mkv20.0 GB',
      'Extra1.0 GB',
      'cut.mkv1.0 GB',
      'readme.txt1000 B'
    ])
    expect(screen.getByText('cut.mkv')).toHaveAttribute('title', 'Films/Extra/cut.mkv')
  })

  it('open and shut', async () => {
    await openFiles()
    const films = screen.getByRole('button', { name: 'Films' })
    expect(films).toHaveAttribute('aria-expanded', 'true')
    await user.click(films)
    expect(films).toHaveAttribute('aria-expanded', 'false')
    expect(shown()).toEqual(['Films51.0 GB', 'readme.txt1000 B'])
    films.focus()
    await user.keyboard('{Enter}')
    expect(shown()).toHaveLength(6)
  })

  it('tick all that is in them, and are mixed when some of it is', async () => {
    const api = await openFiles()
    await user.click(box('Films/Extra/cut.mkv'))
    expect(box('All in Films')).toBePartiallyChecked()
    expect(box('All in Films/Extra')).not.toBeChecked()
    expect(box('All in Films/Extra')).not.toBePartiallyChecked()
    await user.click(box('All in Films'))
    expect(box('All files')).toBeChecked()
    await user.click(box('All in Films'))
    expect(screen.getByText('1 of 4 files · 1000 B')).toBeVisible()
    expect(box('All files')).toBePartiallyChecked()
    await press('Download')
    await waitFor(() => expect(api.addTorrent).toHaveBeenCalledWith(4, [5], false, undefined))
  })

  it('are shut at first when there are more than 100 files', async () => {
    await openFiles(many)
    expect(shown()).toEqual(['readme.txt1 KB', 'part 150 KB', 'part 050 KB'])
    await user.click(screen.getByRole('button', { name: 'part 0' }))
    expect(shown()).toHaveLength(53)
  })
})

describe('Find a file', () => {
  const rows = (): string[] =>
    within(screen.getByRole('group', { name: 'Files' }))
      .queryAllByRole('checkbox')
      .map((one) => one.getAttribute('aria-label') ?? '')

  it('leaves the files whose path has the text, with their whole path', async () => {
    await openFiles()
    await user.type(find(), 'EXTRA')
    expect(rows()).toEqual(['Films/Extra/cut.mkv'])
    expect(screen.getByText('Films/Extra/cut.mkv')).toBeVisible()
    await user.clear(find())
    expect(rows()).toHaveLength(6)
  })

  it('has a box that ticks only what was found', async () => {
    const api = await openFiles()
    await user.type(find(), 'films/')
    await user.click(box('All 3 found'))
    expect(screen.getByText('1 of 4 files · 1000 B')).toBeVisible()
    await user.click(box('Films/two.mkv'))
    expect(box('All 3 found')).toBePartiallyChecked()
    await press('Download')
    await waitFor(() => expect(api.addTorrent).toHaveBeenCalledWith(4, [2, 5], false, undefined))
  })

  it('says so when nothing is found', async () => {
    await openFiles()
    await user.type(find(), 'nowhere')
    expect(screen.getByText('No file has this in its path.')).toBeVisible()
    expect(box('All 0 found')).not.toBeChecked()
    await user.click(box('All 0 found'))
    expect(screen.getByText('4 of 4 files · 51.0 GB')).toBeVisible()
  })

  it('starts nothing on Enter, and Escape empties it before it closes the dialog', async () => {
    const api = await openFiles()
    await user.type(find(), 'one{Enter}')
    expect(api.addTorrent).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(find()).toHaveValue('')
    expect(screen.getByRole('dialog')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('is empty again for the next torrent', async () => {
    const api = await openFiles()
    await user.type(find(), 'one')
    await press('Back')
    api.addUrl.mockResolvedValue({ ok: false, message: '', torrent: { ...HARBOUR, id: 9 } })
    await press('Add')
    await screen.findByText('Harbour')
    expect(find()).toHaveValue('')
    expect(rows()).toHaveLength(6)
  })
})
