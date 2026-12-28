import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { useDetails } from '../../src/renderer/src/lib/useDetails'
import type { DownloadDetails, DownloadRow } from '../../src/shared/types'
import { row } from '../helpers/row'
import { renderApp, type FakeApi, type Rendered } from './render-app'

const MB = 1048576
const LINK = 'magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a'

const FILM = row({
  id: 1,
  fileName: 'Harbour',
  folder: 'D:\\Downloads\\Torrents',
  url: LINK,
  category: 'torrents',
  torrentHash: 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a',
  status: 'running',
  engineJobId: 'x',
  totalBytes: 100 * MB,
  doneBytes: 40 * MB,
  speedBps: 2 * MB,
  connections: 3,
  addedAt: new Date(2026, 11, 28, 4, 9).toISOString()
})
const DISK = row({
  id: 2,
  fileName: 'disk.iso',
  folder: 'D:\\Downloads\\Programs',
  url: 'https://me:secret@files.example/disk.iso',
  category: 'programs',
  status: 'running',
  engineJobId: 'y',
  totalBytes: 100 * MB,
  doneBytes: 40 * MB,
  connections: 5
})
const CLIP = row({ id: 3, fileName: 'clip.mp4', engine: 'ytdlp', category: 'video' })

function details(over: Partial<DownloadDetails> = {}): DownloadDetails {
  const nothing = { pieces: null, sent: null, files: null, peers: null, servers: null }
  return { checking: false, ...nothing, ...over }
}

const FILM_DETAILS = details({
  pieces: { have: 2, total: 5, bytes: 20 * MB, map: [100, 0, 100, 40, 0] },
  sent: { bytes: 7 * MB, bps: 2048 },
  files: [
    { path: 'film.mkv', bytes: 90 * MB, doneBytes: 30 * MB },
    { path: 'sub/en.srt', bytes: 2048, doneBytes: 2048 },
    { path: 'sub/empty.txt', bytes: 0, doneBytes: 0 }
  ],
  peers: [
    { address: '192.0.2.1', program: 'qBittorrent 5.1.1', has: 100, downBps: 3 * MB, upBps: 0 },
    { address: '192.0.2.1', program: null, has: 41, downBps: 0, upBps: 4096 },
    { address: '192.0.2.3', program: 'aria2 1.37.0', has: 100, downBps: 0, upBps: 0 }
  ]
})
const DISK_DETAILS = details({
  pieces: { have: 40, total: 100, bytes: MB, map: Array(100).fill(0) },
  servers: [{ host: 'files.example', connections: 5, speedBps: 2 * MB }]
})

let user: UserEvent

beforeEach(() => {
  user = userEvent.setup()
})

/** The window with these rows, where the main process tells this about each. */
function open(
  rows: DownloadRow[],
  told: Record<number, DownloadDetails | null> = { 1: FILM_DETAILS, 2: DISK_DETAILS }
): Rendered {
  const app = renderApp(rows)
  app.api.downloadDetails.mockImplementation(async (id) => told[id] ?? null)
  return app
}

/** Opens a row's menu and clicks Details. */
async function askFor(fileName: string): Promise<void> {
  const option = await screen.findByRole('option', { name: new RegExp(fileName) })
  const line = option.closest('li') as HTMLElement
  await user.click(within(line).getByRole('button', { name: 'More' }))
  await user.click(screen.getByRole('menuitem', { name: 'Details' }))
}

function panel(name: string | RegExp = /^Details/): HTMLElement {
  return screen.getByRole('region', { name })
}

/** The facts of the overview as "name: what it says". */
function facts(): string[] {
  return within(panel())
    .getAllByRole('term')
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`)
}

/** The lines of the table on the open tab, without its head. */
function lines(): string[] {
  return within(panel())
    .getAllByRole('row')
    .slice(1)
    .map((line) => [...line.children].map((cell) => cell.textContent).join(' | '))
}

describe('opening and closing', () => {
  it('opens with Details in the menu of a row, for that row', async () => {
    const { api } = open([FILM, DISK])
    await askFor('disk.iso')
    expect(panel('Details of disk.iso')).toBeVisible()
    expect(screen.getByRole('option', { name: /disk\.iso/ })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await waitFor(() => expect(api.downloadDetails).toHaveBeenCalledWith(2))
  })

  it('asks for nothing before it is open', async () => {
    const { api } = open([FILM])
    await user.click(await screen.findByRole('option', { name: /Harbour/ }))
    expect(screen.queryByRole('region', { name: /^Details/ })).toBeNull()
    expect(api.downloadDetails).not.toHaveBeenCalled()
  })

  it('follows the row that is clicked, or reached with an arrow key', async () => {
    open([FILM, DISK])
    await askFor('Harbour')
    await user.click(screen.getByRole('option', { name: /disk\.iso/ }))
    expect(panel('Details of disk.iso')).toBeVisible()
    await user.keyboard('{ArrowUp}')
    expect(panel('Details of Harbour')).toBeVisible()
  })

  it('leaves the keyboard on the row', async () => {
    open([FILM, DISK])
    await askFor('Harbour')
    await user.click(screen.getByRole('option', { name: /disk\.iso/ }))
    expect(screen.getByRole('option', { name: /disk\.iso/ })).toHaveFocus()
  })

  it('closes with its cross, and gives the keyboard to the row', async () => {
    open([FILM])
    await askFor('Harbour')
    await user.click(screen.getByRole('button', { name: 'Close details' }))
    expect(screen.queryByRole('region', { name: /^Details/ })).toBeNull()
    expect(screen.getByRole('option', { name: /Harbour/ })).toHaveFocus()
  })

  it.each(['the list', 'the panel'])('closes on Escape in %s', async (where) => {
    open([FILM])
    await askFor('Harbour')
    act(() =>
      (where === 'the list'
        ? screen.getByRole('option', { name: /Harbour/ })
        : screen.getByRole('tab', { name: 'Overview' })
      ).focus()
    )
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: /^Details/ })).toBeNull()
  })

  it('stays open when Escape closes a row menu', async () => {
    open([FILM])
    await askFor('Harbour')
    await user.click(screen.getByRole('button', { name: 'More' }))
    await user.keyboard('{Escape}')
    expect(panel()).toBeVisible()
  })

  it('says what to do when the row is gone, or none is chosen', async () => {
    const { pushRows } = open([FILM, DISK])
    await askFor('Harbour')
    pushRows([DISK])
    expect(panel('Details')).toHaveTextContent('Choose a download to see its details')
    await user.click(screen.getByRole('option', { name: /disk\.iso/ }))
    expect(panel('Details of disk.iso')).toBeVisible()
    await user.click(screen.getByRole('button', { name: /^Video/ }))
    expect(panel('Details')).toHaveTextContent('Choose a download to see its details')
  })
})

describe('the overview', () => {
  it('says all there is about a torrent', async () => {
    vi.setSystemTime(new Date(2026, 11, 28, 12, 0))
    open([FILM])
    await askFor('Harbour')
    await waitFor(() =>
      expect(facts()).toEqual([
        'Downloaded: 40 MB of 100 MB',
        'Speed: 2.0 MB/s, 30 s left',
        'Sent: 7.0 MB, now 2 KB/s',
        'Peers: 3 connected, 2 have everything',
        'Added: Today, 04:09',
        'Saved in: Open folderDownloads\\Torrents',
        'Address: Copy magnet link'
      ])
    )
    vi.useRealTimers()
  })

  it('says all there is about a web download, and shows no login', async () => {
    open([DISK])
    await askFor('disk.iso')
    await waitFor(() => expect(facts()).toContain('Connections: 5 to files.example'))
    expect(panel()).toHaveTextContent('40 of 100 pieces, 1 MB each')
    expect(facts()).toContain('Address: Copy addressfiles.example')
    expect(panel()).not.toHaveTextContent('secret')
  })

  it('leaves out what a finished one no longer has', async () => {
    open([
      {
        ...DISK,
        status: 'done',
        doneBytes: 100 * MB,
        connections: 0,
        finishedAt: '2024-03-01T10:00'
      }
    ])
    await askFor('disk.iso')
    expect(facts().map((fact) => fact.split(':')[0])).toEqual([
      'Downloaded',
      'Finished',
      'Saved in',
      'Address'
    ])
    expect(facts()).toContain('Finished: 1 March 2024, 10:00')
    expect(facts()).toContain('Downloaded: 100 MB')
  })

  it('draws the pieces, each as full as it is', async () => {
    open([FILM])
    await askFor('Harbour')
    const map = await screen.findByRole('img', { name: '2 of 5 pieces' })
    expect([...map.children].map((square) => (square as HTMLElement).style.cssText)).toEqual([
      '--full: 100%;',
      '',
      '--full: 100%;',
      '--full: 40%;',
      ''
    ])
    expect(panel()).toHaveTextContent('2 of 5 pieces, 20 MB each')
  })

  it.each<[string, Partial<DownloadRow>, string | null]>([
    ['one that waits', { status: 'queued' }, 'The map of its pieces comes when it runs.'],
    ['one of unknown size', { totalBytes: null }, 'Its size is not known, so there is no map.'],
    ['a finished one', { status: 'done' }, null],
    ['a video', { engine: 'ytdlp', status: 'queued' }, null]
  ])('says why there is no map, for %s', async (_what, over, words) => {
    const { api } = open([{ ...DISK, ...over }], { 2: details() })
    await askFor('disk.iso')
    await waitFor(() => expect(api.downloadDetails).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByRole('img', { name: /pieces/ })).toBeNull()
    if (words === null) expect(panel()).not.toHaveTextContent(/map/)
    else expect(panel()).toHaveTextContent(words)
  })

  it('opens the folder', async () => {
    const { api } = open([FILM])
    await askFor('Harbour')
    await user.click(screen.getByRole('button', { name: 'Open folder' }))
    expect(api.showInFolder).toHaveBeenCalledWith(1)
  })

  it('copies the address and says so for a moment', async () => {
    open([FILM])
    await askFor('Harbour')
    await user.click(screen.getByRole('button', { name: 'Copy magnet link' }))
    expect(await navigator.clipboard.readText()).toBe(LINK)
    expect(screen.getByRole('button', { name: 'Copied' })).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy magnet link' })), {
      timeout: 3000
    })
  })

  it('says that it looks through what is there, and not that nothing is', async () => {
    const files = [{ path: 'film.mkv', bytes: 90 * MB, doneBytes: null }]
    open([FILM], { 1: details({ checking: true, files, peers: [] }) })
    await askFor('Harbour')
    const words = 'Checking what is there already. The map comes after that.'
    await waitFor(() => expect(panel()).toHaveTextContent(words))
    await user.click(screen.getByRole('tab', { name: /^Files/ }))
    expect(panel()).toHaveTextContent('Checking what is there already.')
    expect(panel()).not.toHaveTextContent('0%')
  })

  it('says so when it could not copy', async () => {
    open([FILM])
    await askFor('Harbour')
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'))
    await user.click(screen.getByRole('button', { name: 'Copy magnet link' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy the address')
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull()
  })
})

describe('the tabs', () => {
  const names = (): (string | null)[] => screen.getAllByRole('tab').map((tab) => tab.textContent)

  it('are those that have something to show', async () => {
    open([FILM, DISK, CLIP])
    await askFor('Harbour')
    await waitFor(() => expect(names()).toEqual(['Overview', 'Files 3', 'Peers 3']))
    await user.click(screen.getByRole('option', { name: /disk\.iso/ }))
    await waitFor(() => expect(names()).toEqual(['Overview', 'Connections 5']))
    await user.click(screen.getByRole('option', { name: /clip\.mp4/ }))
    expect(names()).toEqual(['Overview'])
  })

  it('leave out peers and connections once the download is done', async () => {
    const done = { status: 'done', finishedAt: '2026-12-28T10:00' } as const
    const { pushRows } = open([{ ...FILM, ...done }, DISK])
    await askFor('Harbour')
    expect(screen.queryByRole('tab', { name: /^Peers/ })).toBeNull()
    expect(screen.getByRole('tab', { name: /^Files/ })).toBeVisible()
    await user.click(screen.getByRole('option', { name: /disk\.iso/ }))
    await user.click(screen.getByRole('tab', { name: /^Connections/ }))
    pushRows([{ ...DISK, ...done }])
    expect(names()).toEqual(['Overview'])
    expect(facts()).toContain('Downloaded: 100 MB')
  })

  it('stay on the one that was chosen, where the next row has it', async () => {
    open([FILM, DISK, { ...FILM, id: 4, fileName: 'Pier' }], { 1: FILM_DETAILS, 2: DISK_DETAILS })
    await askFor('Harbour')
    await user.click(screen.getByRole('tab', { name: /^Peers/ }))
    await user.click(screen.getByRole('option', { name: /disk\.iso/ }))
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('option', { name: /Pier/ }))
    expect(screen.getByRole('tab', { name: /^Peers/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('are gone through with the arrow keys, and are one stop for Tab', async () => {
    open([FILM])
    await askFor('Harbour')
    const tab = (name: RegExp): HTMLElement => screen.getByRole('tab', { name })
    await user.click(tab(/^Overview/))
    await user.keyboard('{ArrowRight}')
    expect(tab(/^Files/)).toHaveFocus()
    expect(tab(/^Files/)).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{End}')
    expect(tab(/^Peers/)).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(tab(/^Overview/)).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(tab(/^Peers/)).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Close details' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('tabpanel', { name: /^Peers/ })).toHaveFocus()
  })
})

describe('Files, Peers and Connections', () => {
  async function openTab(rowName: string, tab: RegExp): Promise<void> {
    await askFor(rowName)
    await user.click(screen.getByRole('tab', { name: tab }))
  }

  it('list how much of each file is there', async () => {
    open([FILM])
    await openTab('Harbour', /^Files/)
    expect(lines()).toEqual([
      'film.mkv | 33% | 90 MB',
      'sub/en.srt | 100% | 2 KB',
      'sub/empty.txt | 100% | 0 B'
    ])
    expect(screen.getByText('sub/en.srt')).toHaveAttribute('title', 'sub/en.srt')
  })

  it('says 100% of no file that lacks a byte', async () => {
    const files = [{ path: 'a', bytes: 1000, doneBytes: 999 }]
    open([FILM], { 1: details({ files }) })
    await openTab('Harbour', /^Files/)
    expect(lines()).toEqual(['a | 99% | 1000 B'])
  })

  it('say when the numbers of the files come', async () => {
    const files = [{ path: 'a', bytes: 1000, doneBytes: null }]
    open([{ ...FILM, status: 'queued' }], { 1: details({ files }) })
    await openTab('Harbour', /^Files/)
    expect(lines()).toEqual(['a | – | 1000 B'])
    expect(panel()).toHaveTextContent('How much of each file is there shows when it runs.')
  })

  it('say when the torrent file is missing', async () => {
    open([FILM], { 1: details() })
    await openTab('Harbour', /^Files/)
    expect(await screen.findByText("This torrent's file is missing.")).toBeVisible()
  })

  it('list the peers, also two with one address', async () => {
    open([FILM])
    await openTab('Harbour', /^Peers/)
    expect(lines()).toEqual([
      '192.0.2.1 | qBittorrent 5.1.1 | 100% | 3.0 MB/s | –',
      '192.0.2.1 | – | 41% | – | 4 KB/s',
      '192.0.2.3 | aria2 1.37.0 | 100% | – | –'
    ])
  })

  it.each<[string, Partial<DownloadRow>, DownloadDetails, string]>([
    ['runs', {}, details({ peers: [] }), 'Looking for peers.'],
    ['does not run', { status: 'paused' }, details({ peers: [] }), 'Peers show while it runs.'],
    ['has no job', { status: 'paused' }, details(), 'Peers show while it runs.']
  ])('say why there are no peers when it %s', async (_when, over, told, words) => {
    open([{ ...FILM, ...over }], { 1: told })
    await openTab('Harbour', /^Peers/)
    expect(await screen.findByText(words)).toBeVisible()
  })

  it('list the servers', async () => {
    open([DISK])
    await openTab('disk.iso', /^Connections/)
    expect(lines()).toEqual(['files.example | 5 | 2.0 MB/s'])
  })

  it('say why there are no connections', async () => {
    open([{ ...DISK, status: 'paused' }], { 2: details({ servers: [] }) })
    await openTab('disk.iso', /^Connections/)
    expect(await screen.findByText('Connections show while it runs.')).toBeVisible()
  })
})

describe('asking', () => {
  type Row = Pick<DownloadRow, 'id' | 'status'> | null
  let api: Pick<FakeApi, 'downloadDetails'>

  beforeEach(() => {
    vi.useFakeTimers()
    api = { downloadDetails: vi.fn(async () => details()) }
    window.api = api as unknown as typeof window.api
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function use(first: Row): {
    result: { current: DownloadDetails | null | undefined }
    rerender(next: Row): void
    unmount(): void
  } {
    return renderHook(useDetails, { initialProps: first })
  }
  const pass = (ms: number): Promise<void> =>
    act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

  it('happens at once, and a second after each answer', async () => {
    const { result } = use({ id: 1, status: 'running' })
    expect(result.current).toBeUndefined()
    await pass(0)
    expect(result.current).toEqual(details())
    expect(api.downloadDetails).toHaveBeenCalledTimes(1)
    await pass(999)
    expect(api.downloadDetails).toHaveBeenCalledTimes(1)
    await pass(1)
    expect(api.downloadDetails).toHaveBeenCalledTimes(2)
  })

  it('waits for an answer that is slow', async () => {
    let answer: (told: DownloadDetails) => void = () => {}
    api.downloadDetails.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    use({ id: 1, status: 'running' })
    await pass(9000)
    expect(api.downloadDetails).toHaveBeenCalledTimes(1)
    answer(details())
    await pass(1000)
    expect(api.downloadDetails).toHaveBeenCalledTimes(2)
  })

  it('ends when nobody looks any more', async () => {
    const { rerender } = use({ id: 1, status: 'running' })
    await pass(0)
    rerender(null)
    await pass(9000)
    expect(api.downloadDetails).toHaveBeenCalledTimes(1)
  })

  it('asks once about a finished one, also when it finishes meanwhile', async () => {
    const { rerender } = use({ id: 1, status: 'running' })
    await pass(0)
    rerender({ id: 1, status: 'done' })
    await pass(9000)
    expect(api.downloadDetails).toHaveBeenCalledTimes(2)
  })

  it('does not ask while the window is not on screen', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    use({ id: 1, status: 'running' })
    await pass(5000)
    expect(api.downloadDetails).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    await pass(1000)
    expect(api.downloadDetails).toHaveBeenCalledTimes(1)
  })

  it('goes on after a request that failed, with what was last told', async () => {
    const { result } = use({ id: 1, status: 'running' })
    await pass(0)
    api.downloadDetails.mockRejectedValueOnce(new Error('no'))
    await pass(1000)
    expect(result.current).toEqual(details())
    await pass(1000)
    expect(api.downloadDetails).toHaveBeenCalledTimes(3)
  })

  it('shows no numbers of one row under another', async () => {
    let answer: (told: DownloadDetails) => void = () => {}
    api.downloadDetails.mockImplementation((id) =>
      id === 1 ? new Promise((resolve) => (answer = resolve)) : new Promise(() => {})
    )
    const { result, rerender } = use({ id: 1, status: 'running' })
    rerender({ id: 2, status: 'running' })
    answer(FILM_DETAILS)
    await pass(0)
    expect(result.current).toBeUndefined()
  })
})
