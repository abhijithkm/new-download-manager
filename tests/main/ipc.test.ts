import type { Mock } from 'vitest'
import type { DownloadManager } from '../../src/main/downloads/manager'
import { registerIpc, type IpcDeps } from '../../src/main/ipc'
import type { TorrentService } from '../../src/main/torrent/service'
import { createWaitingTorrents, type WaitingTorrents } from '../../src/main/torrent/waiting'
import type { VideoService } from '../../src/main/video/service'
import { CHANNELS } from '../../src/shared/api'
import type { DownloadRow, TorrentOffer } from '../../src/shared/types'
import { createFakeEngine, type FakeEngine } from '../helpers/fake-engine'
import { row } from '../helpers/row'

type Handler = (event: unknown, ...args: unknown[]) => unknown

type FakeManager = { [K in keyof DownloadManager]: Mock<DownloadManager[K]> } & {
  emitChanged(rows: DownloadRow[]): void
}

function fakeManager(): FakeManager {
  let listener: ((rows: DownloadRow[]) => void) | null = null
  return {
    start: vi.fn<DownloadManager['start']>(async () => {}),
    list: vi.fn<DownloadManager['list']>(() => []),
    addUrl: vi.fn<DownloadManager['addUrl']>(async () => ({ ok: true, id: 1 })),
    addVideo: vi.fn<DownloadManager['addVideo']>(async () => ({ ok: true, id: 1 })),
    addTorrent: vi.fn<DownloadManager['addTorrent']>(async () => ({ ok: true, id: 1 })),
    addCaptured: vi.fn<DownloadManager['addCaptured']>(async () => ({ ok: true, id: 1 })),
    pause: vi.fn<DownloadManager['pause']>(async () => {}),
    resume: vi.fn<DownloadManager['resume']>(async () => {}),
    setLater: vi.fn<DownloadManager['setLater']>(async () => {}),
    startLater: vi.fn<DownloadManager['startLater']>(async () => {}),
    pauseLater: vi.fn<DownloadManager['pauseLater']>(async () => {}),
    settingsChanged: vi.fn<DownloadManager['settingsChanged']>(() => {}),
    retry: vi.fn<DownloadManager['retry']>(async () => {}),
    restart: vi.fn<DownloadManager['restart']>(async () => {}),
    remove: vi.fn<DownloadManager['remove']>(async () => {}),
    clearFinished: vi.fn<DownloadManager['clearFinished']>(() => 0),
    onChanged: vi.fn<DownloadManager['onChanged']>((cb) => {
      listener = cb
      return () => {
        listener = null
      }
    }),
    emitChanged(rows: DownloadRow[]): void {
      listener?.(rows)
    }
  }
}

/** 40 hex characters, as a torrent's hash. */
const H = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a'

const OFFER: TorrentOffer = {
  id: 4,
  name: 'Harbour',
  files: [
    { n: 1, path: 'readme.txt', bytes: 1000 },
    { n: 2, path: 'film.mkv', bytes: 900000 },
    { n: 4, path: 'sub/x.srt', bytes: 5000 }
  ]
}

/** What the service makes of files 1 and 4 of it. */
const CHOSEN = { hash: H, name: 'Harbour', single: false, select: '1,4', bytes: 6000 }

let handlers: Map<string, Handler>
let manager: FakeManager
let engine: FakeEngine
let shell: {
  openPath: ReturnType<typeof vi.fn<(path: string) => Promise<string>>>
  showItemInFolder: ReturnType<typeof vi.fn<(path: string) => void>>
  openExternal: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
}
let video: { resolve: Mock<VideoService['resolve']> }
let torrents: { [K in keyof IpcDeps['torrents']]: Mock<TorrentService[K]> }
let pickTorrent: Mock<IpcDeps['pickTorrent']>
let outside: WaitingTorrents
let details: Mock<IpcDeps['details']>
let folderInfo: Mock<IpcDeps['folderInfo']>
let kindOf: Mock<IpcDeps['kindOf']>
let send: ReturnType<typeof vi.fn<(channel: string, payload: unknown) => void>>

/** Calls a handler the way Electron does: a throw and a rejection look the same to the caller. */
function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = handlers.get(channel)
  if (!handler) return Promise.reject(new Error(`No handler for ${channel}`))
  return Promise.resolve().then(() => handler({}, ...args))
}

beforeEach(() => {
  handlers = new Map()
  manager = fakeManager()
  engine = createFakeEngine()
  shell = {
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
    openExternal: vi.fn(async () => {})
  }
  send = vi.fn()
  video = { resolve: vi.fn<VideoService['resolve']>() }
  torrents = {
    fromMagnet: vi.fn<TorrentService['fromMagnet']>(async () => ({ ok: true, offer: OFFER })),
    resolve: vi.fn<TorrentService['resolve']>(() => ({ ok: true, torrent: CHOSEN })),
    stopLooking: vi.fn<TorrentService['stopLooking']>()
  }
  pickTorrent = vi.fn<IpcDeps['pickTorrent']>(async () => null)
  details = vi.fn<IpcDeps['details']>(async () => null)
  folderInfo = vi.fn<IpcDeps['folderInfo']>(async (folder) => ({
    folder: folder ?? 'C:\\dl\\Video',
    freeBytes: 5000,
    problem: null
  }))
  kindOf = vi.fn<IpcDeps['kindOf']>(async () => 'file')
  outside = createWaitingTorrents({ now: () => new Date(), gone: () => {} })
  registerIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) },
    manager,
    engine,
    shell,
    video,
    torrents,
    pickTorrent,
    outside,
    details,
    folderInfo,
    kindOf,
    send
  })
})

it('registers a handler for every download and engine request channel and no others', () => {
  const { changed, engineChanged } = CHANNELS
  const requests = Object.values(CHANNELS).filter(
    (channel) =>
      (channel.startsWith('downloads:') || channel.startsWith('engine:')) &&
      channel !== changed &&
      channel !== engineChanged
  )
  expect(requests).toContain(CHANNELS.setLater)
  expect([...handlers.keys()].sort()).toEqual(requests.sort())
})

it('routes each channel to the manager', async () => {
  manager.addUrl.mockResolvedValue({ ok: true, id: 1 })
  await invoke(CHANNELS.pause, [1, 2])
  expect(manager.pause).toHaveBeenCalledWith([1, 2])
  await invoke(CHANNELS.remove, [3], true)
  expect(manager.remove).toHaveBeenCalledWith([3], true)
  expect(await invoke(CHANNELS.add, 'https://h/a')).toEqual({ ok: true, id: 1 })
})

it('adds a download for later only when the window says so', async () => {
  await invoke(CHANNELS.add, 'https://h/a')
  expect(manager.addUrl).toHaveBeenLastCalledWith('https://h/a', { later: false })
  await invoke(CHANNELS.add, 'https://h/b', true)
  expect(manager.addUrl).toHaveBeenLastCalledWith('https://h/b', { later: true })
  await invoke(CHANNELS.add, 'https://h/c', false)
  expect(manager.addUrl).toHaveBeenLastCalledWith('https://h/c', { later: false })
})

describe('the details of a download', () => {
  it('are asked for by its id', async () => {
    const nothing = { pieces: null, sent: null, files: null, peers: null, servers: null }
    const answer = { checking: false, ...nothing }
    details.mockResolvedValue(answer)
    expect(await invoke(CHANNELS.details, 7)).toEqual(answer)
    expect(details).toHaveBeenCalledWith(7)
  })

  it.each([undefined, '7', 1.5, null, [7]])('are not asked for by %j', async (id) => {
    await expect(invoke(CHANNELS.details, id)).rejects.toThrow('Invalid request')
    expect(details).not.toHaveBeenCalled()
  })
})

describe('the folder of one download', () => {
  const FOUND = { url: 'https://h/v', title: 'My clip', format: '18', totalBytes: 5 }
  const ADDS: [what: string, channel: string, args: unknown[]][] = [
    ['an address', CHANNELS.add, ['https://h/a', false]],
    ['a video', CHANNELS.addVideo, [7, '18', false]],
    ['a torrent', CHANNELS.addTorrent, [4, [1, 4], false]]
  ]

  beforeEach(() => video.resolve.mockReturnValue({ ok: true, video: FOUND }))

  it('is told with its free space, also for the folder of a type', async () => {
    expect(await invoke(CHANNELS.folderInfo, 'D:\\Films', 'video')).toEqual({
      folder: 'D:\\Films',
      freeBytes: 5000,
      problem: null
    })
    expect(await invoke(CHANNELS.folderInfo, null, 'video')).toMatchObject({
      folder: 'C:\\dl\\Video'
    })
  })

  it.each([
    [7, 'video'],
    [undefined, 'video'],
    ['x'.repeat(8193), 'video'],
    [null, 'films'],
    [null, 'toString'],
    [null, undefined]
  ])('is not looked at for %j and %j', async (folder, category) => {
    await expect(invoke(CHANNELS.folderInfo, folder, category)).rejects.toThrow('Invalid request')
    expect(folderInfo).not.toHaveBeenCalled()
  })

  it.each(ADDS)('goes with %s as the full path it stands for', async (_what, channel, args) => {
    folderInfo.mockResolvedValue({ folder: 'D:\\Films', freeBytes: 1, problem: null })
    expect(await invoke(channel, ...args, 'd:/Films/')).toMatchObject({ ok: true })
    const [add] = [manager.addUrl, manager.addVideo, manager.addTorrent].filter(
      (one) => one.mock.calls.length > 0
    )
    expect(add.mock.lastCall?.at(-1)).toMatchObject({ later: false, folder: 'D:\\Films' })
  })

  it.each(ADDS)('stops %s when nothing can be saved there', async (_what, channel, args) => {
    const problem = 'This drive cannot be reached'
    folderInfo.mockResolvedValue({ folder: 'Q:\\', freeBytes: null, problem })
    expect(await invoke(channel, ...args, 'Q:\\')).toEqual({ ok: false, message: problem })
    for (const add of [manager.addUrl, manager.addVideo, manager.addTorrent]) {
      expect(add).not.toHaveBeenCalled()
    }
  })

  it.each(ADDS)('is not taken for %s when it is no text', async (_what, channel, args) => {
    await expect(invoke(channel, ...args, 7)).rejects.toThrow('Invalid request')
  })
})

describe('adding a video', () => {
  const found = {
    url: 'https://h/watch?v=1',
    title: 'My clip',
    format: '18',
    totalBytes: 5242880
  }

  it('adds what the offer gave for the chosen quality, with the "later" flag', async () => {
    video.resolve.mockReturnValue({ ok: true, video: found })
    manager.addVideo.mockResolvedValue({ ok: true, id: 9 })
    expect(await invoke(CHANNELS.addVideo, 7, '18', true)).toEqual({ ok: true, id: 9 })
    expect(video.resolve).toHaveBeenCalledWith(7, '18')
    expect(manager.addVideo).toHaveBeenCalledWith({ ...found, later: true })
  })

  it('does not put it off when the window says nothing', async () => {
    video.resolve.mockReturnValue({ ok: true, video: found })
    await invoke(CHANNELS.addVideo, 7, '18')
    expect(manager.addVideo).toHaveBeenCalledWith({ ...found, later: false })
  })

  it('answers a refusal of the offer as it is, and adds nothing', async () => {
    video.resolve.mockReturnValue({ ok: false, message: 'That list is out of date.' })
    expect(await invoke(CHANNELS.addVideo, 7, '18', false)).toEqual({
      ok: false,
      message: 'That list is out of date.'
    })
    expect(manager.addVideo).not.toHaveBeenCalled()
  })

  it.each([
    ['an id that is text', ['7', '18']],
    ['an empty format', [7, '']],
    ['a format that is not text', [7, 5]],
    ['a format of 301 characters', [7, 'x'.repeat(301)]],
    ['a "later" that is not a flag', [7, '18', 'yes']]
  ])('refuses %s', async (_name, args) => {
    await expect(invoke(CHANNELS.addVideo, ...args)).rejects.toThrow('Invalid request')
    expect(video.resolve).not.toHaveBeenCalled()
    expect(manager.addVideo).not.toHaveBeenCalled()
  })
})

describe('adding a torrent', () => {
  it('a magnet link is looked for, and its files are the answer', async () => {
    const link = `MAGNET:?xt=urn:btih:${H}`
    expect(await invoke(CHANNELS.add, `  ${link} `)).toEqual({
      ok: false,
      message: '',
      torrent: OFFER
    })
    expect(torrents.fromMagnet).toHaveBeenCalledTimes(1)
    expect(torrents.fromMagnet).toHaveBeenCalledWith(link)
    expect(manager.addUrl).not.toHaveBeenCalled()
  })

  it('says why a magnet link cannot be used', async () => {
    torrents.fromMagnet.mockResolvedValue({ ok: false, message: 'This magnet link cannot be used' })
    expect(await invoke(CHANNELS.add, 'magnet:?dn=x')).toEqual({
      ok: false,
      message: 'This magnet link cannot be used'
    })
    expect(torrents.fromMagnet).toHaveBeenCalledWith('magnet:?dn=x')
    expect(manager.addUrl).not.toHaveBeenCalled()
  })

  /** A magnet link that is this long. */
  function magnetOf(length: number): string {
    return `magnet:?xt=urn:btih:${H}&dn=`.padEnd(length, 'x')
  }

  it.each([
    ['', magnetOf(8193)],
    [' with spaces around it', `  ${magnetOf(8193)} `]
  ])('says of a magnet link that is too long%s that it cannot be used', async (_name, text) => {
    expect(await invoke(CHANNELS.add, text)).toEqual({
      ok: false,
      message: 'This magnet link cannot be used'
    })
    expect(torrents.fromMagnet).not.toHaveBeenCalled()
    expect(manager.addUrl).not.toHaveBeenCalled()
  })

  it('takes a magnet link of 8192 characters, the spaces around it not counted', async () => {
    await invoke(CHANNELS.add, `  ${magnetOf(8192)} `)
    expect(torrents.fromMagnet).toHaveBeenCalledWith(magnetOf(8192))
  })

  it('checks the "later" flag beside a magnet link too', async () => {
    await expect(invoke(CHANNELS.add, `magnet:?xt=urn:btih:${H}`, 'yes')).rejects.toThrow(
      'Invalid request'
    )
    expect(torrents.fromMagnet).not.toHaveBeenCalled()
  })

  it.each([' https://h/a.zip ', 'https://h/magnet:?xt=1', 'magnet'])(
    'gives %j to the manager as it is: it is no magnet link',
    async (text) => {
      await invoke(CHANNELS.add, text)
      expect(manager.addUrl).toHaveBeenCalledWith(text, { later: false })
      expect(torrents.fromMagnet).not.toHaveBeenCalled()
    }
  )

  it('adds the chosen files', async () => {
    manager.addTorrent.mockResolvedValue({ ok: true, id: 9 })
    expect(await invoke(CHANNELS.addTorrent, 4, [1, 4], true)).toEqual({ ok: true, id: 9 })
    expect(torrents.resolve).toHaveBeenCalledWith(4, [1, 4])
    expect(manager.addTorrent).toHaveBeenCalledWith({ ...CHOSEN, later: true })
    await invoke(CHANNELS.addTorrent, 4, [1, 4])
    expect(manager.addTorrent).toHaveBeenLastCalledWith({ ...CHOSEN, later: false })
  })

  it('answers a refusal of the offer as it is, and adds nothing', async () => {
    const message = 'That list is out of date. Add the torrent again.'
    torrents.resolve.mockReturnValue({ ok: false, message })
    expect(await invoke(CHANNELS.addTorrent, 4, [1], false)).toEqual({ ok: false, message })
    expect(manager.addTorrent).not.toHaveBeenCalled()
  })

  it('takes a choice of 5000 files', async () => {
    const all = Array.from({ length: 5000 }, (_, i) => i + 1)
    await invoke(CHANNELS.addTorrent, 4, all)
    expect(torrents.resolve).toHaveBeenCalledWith(4, all)
  })

  it.each<[string, unknown[]]>([
    ['files that are no list', [4, '1']],
    ['a file number of 0', [4, [0]]],
    ['a file number that is not whole', [4, [1.5]]],
    ['a file number over 5000', [4, [5001]]],
    ['a file number that is text', [4, ['1']]],
    ['a file named twice', [4, [1, 1]]],
    ['a list of 5001', [4, Array.from({ length: 5001 }, (_, i) => i + 1)]],
    ['an id that is text', ['4', [1]]],
    ['a "later" that is not a flag', [4, [1], 'yes']]
  ])('refuses what the window should never send: %s', async (_name, args) => {
    await expect(invoke(CHANNELS.addTorrent, ...args)).rejects.toThrow('Invalid request')
    expect(torrents.resolve).not.toHaveBeenCalled()
    expect(manager.addTorrent).not.toHaveBeenCalled()
  })

  it('answers with the files of the torrent file that was picked', async () => {
    pickTorrent.mockResolvedValue({ ok: true, offer: OFFER })
    expect(await invoke(CHANNELS.pickTorrent)).toEqual({ ok: false, message: '', torrent: OFFER })
    pickTorrent.mockResolvedValue({ ok: false, message: 'This is not a torrent file' })
    expect(await invoke(CHANNELS.pickTorrent)).toEqual({
      ok: false,
      message: 'This is not a torrent file'
    })
    pickTorrent.mockResolvedValue(null)
    expect(await invoke(CHANNELS.pickTorrent)).toBeNull()
  })

  it('stops looking when the window says so', async () => {
    await invoke(CHANNELS.stopTorrentLook)
    expect(torrents.stopLooking).toHaveBeenCalledTimes(1)
  })

  it('keeps a torrent from outside until the window has shown it', async () => {
    expect(await invoke(CHANNELS.outsideTorrent)).toBeNull()
    outside.add({ offer: OFFER })
    outside.add({ magnet: `magnet:?xt=urn:btih:${H}` })
    expect(await invoke(CHANNELS.outsideTorrent)).toEqual({ offer: OFFER })
    expect(await invoke(CHANNELS.outsideTorrent)).toEqual({ offer: OFFER })
    await invoke(CHANNELS.outsideTorrentShown)
    expect(await invoke(CHANNELS.outsideTorrent)).toEqual({ magnet: `magnet:?xt=urn:btih:${H}` })
  })
})

it('sets and takes off the "Download later" mark', async () => {
  await invoke(CHANNELS.setLater, [1, 2], true)
  expect(manager.setLater).toHaveBeenLastCalledWith([1, 2], true)
  await invoke(CHANNELS.setLater, [3], false)
  expect(manager.setLater).toHaveBeenLastCalledWith([3], false)
})

it('routes the remaining channels', async () => {
  manager.list.mockReturnValue([row({ id: 5 })])
  manager.clearFinished.mockReturnValue(2)
  expect(await invoke(CHANNELS.list)).toEqual([expect.objectContaining({ id: 5 })])
  await invoke(CHANNELS.resume, [1])
  expect(manager.resume).toHaveBeenCalledWith([1])
  await invoke(CHANNELS.retry, [2])
  expect(manager.retry).toHaveBeenCalledWith([2])
  await invoke(CHANNELS.restart, [3])
  expect(manager.restart).toHaveBeenCalledWith([3])
  expect(await invoke(CHANNELS.clearFinished)).toBe(2)
  expect(await invoke(CHANNELS.engineStatus)).toBe('ready')
})

it.each([
  [CHANNELS.add, [42]],
  [CHANNELS.add, ['x'.repeat(9000)]],
  [CHANNELS.add, []],
  [CHANNELS.add, ['https://h/a', 'yes']],
  [CHANNELS.add, ['https://h/a', 1]],
  [CHANNELS.add, ['https://h/a', null]],
  [CHANNELS.setLater, [[1]]],
  [CHANNELS.setLater, [[1], 'later']],
  [CHANNELS.setLater, ['1', true]],
  [CHANNELS.setLater, [[1.5], true]],
  [CHANNELS.pause, ['1']],
  [CHANNELS.pause, [[1.5]]],
  [CHANNELS.pause, [[1, '2']]],
  [CHANNELS.pause, [[Number.NaN]]],
  [CHANNELS.resume, [new Array(10001).fill(1)]],
  [CHANNELS.retry, [null]],
  [CHANNELS.restart, [{ length: 1, 0: 1 }]],
  [CHANNELS.remove, [[1], 'yes']],
  [CHANNELS.remove, [[1]]],
  [CHANNELS.openFile, ['1']],
  [CHANNELS.openFile, [1.5]],
  [CHANNELS.showInFolder, [[1]]],
  [CHANNELS.openSourcePage, ['1']],
  [CHANNELS.openSourcePage, [null]]
])('rejects bad input on %s', async (ch, args) => {
  manager.list.mockReturnValue([row({ id: 1, sourcePage: 'https://page.test/' })])
  await expect(invoke(ch, ...args)).rejects.toThrow('Invalid request')
  expect(manager.addUrl).not.toHaveBeenCalled()
  expect(manager.pause).not.toHaveBeenCalled()
  expect(manager.remove).not.toHaveBeenCalled()
  expect(manager.setLater).not.toHaveBeenCalled()
  expect(shell.openPath).not.toHaveBeenCalled()
  expect(shell.openExternal).not.toHaveBeenCalled()
})

it('gives the window rows without their request headers, and with their source page', async () => {
  const captured = row({
    id: 5,
    sourcePage: 'https://page.test/dl',
    headers: { Referer: 'https://page.test/', 'User-Agent': 'UA/1', Cookie: 'sealed' }
  })
  manager.list.mockReturnValue([captured])
  expect(await invoke(CHANNELS.list)).toEqual([{ ...captured, headers: {} }])
  manager.emitChanged([captured])
  expect(send).toHaveBeenCalledWith(CHANNELS.changed, [{ ...captured, headers: {} }])
  // The row the manager holds keeps what it needs to ask the server again.
  expect(captured.headers).toHaveProperty('Cookie', 'sealed')
})

it('tells nobody which files were chosen', async () => {
  const hash = 'd25e996ea688498df5ab6958152c1deeb0fc824c'
  const torrent = row({ id: 6, category: 'torrents', torrentHash: hash, torrentFiles: '1-3,7' })
  manager.list.mockReturnValue([torrent])
  expect(await invoke(CHANNELS.list)).toEqual([{ ...torrent, torrentFiles: null }])
  manager.emitChanged([torrent])
  expect(send).toHaveBeenCalledWith(CHANNELS.changed, [{ ...torrent, torrentFiles: null }])
  // The row the manager holds keeps them: they say what a new start is to fetch.
  expect(torrent.torrentFiles).toBe('1-3,7')
})

describe('the page a download came from', () => {
  it('is opened in the browser', async () => {
    manager.list.mockReturnValue([row({ id: 2, sourcePage: 'https://page.test/dl?x=1' })])
    await invoke(CHANNELS.openSourcePage, 2)
    expect(shell.openExternal).toHaveBeenCalledTimes(1)
    expect(shell.openExternal).toHaveBeenCalledWith('https://page.test/dl?x=1')
  })

  it.each<[string, DownloadRow[], number]>([
    ['an unknown id', [row({ id: 2, sourcePage: 'https://page.test/' })], 9],
    ['a row without a page', [row({ id: 2 })], 2],
    ['a page that is a file on this computer', [row({ id: 2, sourcePage: 'file:///C:/x' })], 2],
    ['a page that is a script', [row({ id: 2, sourcePage: 'javascript:alert(1)' })], 2],
    ['a page that is not an address', [row({ id: 2, sourcePage: 'page' })], 2]
  ])('is not opened for %s', async (_name, rows, id) => {
    manager.list.mockReturnValue(rows)
    await invoke(CHANNELS.openSourcePage, id)
    expect(shell.openExternal).not.toHaveBeenCalled()
  })

  it('says so when it cannot be opened', async () => {
    manager.list.mockReturnValue([row({ id: 2, sourcePage: 'https://page.test/' })])
    shell.openExternal.mockRejectedValue(new Error('No application is associated'))
    await expect(invoke(CHANNELS.openSourcePage, 2)).rejects.toThrow('Could not open the page')
  })
})

it('opens a finished file and ignores unfinished rows', async () => {
  manager.list.mockReturnValue([
    row({ id: 1, status: 'running' }),
    row({ id: 2, status: 'done', folder: 'C:\\dl', fileName: 'a.zip' })
  ])
  await invoke(CHANNELS.openFile, 1)
  expect(shell.openPath).not.toHaveBeenCalled()
  await invoke(CHANNELS.openFile, 2)
  expect(shell.openPath).toHaveBeenCalledWith('C:\\dl\\a.zip')
})

it('says so when a finished file cannot be opened', async () => {
  manager.list.mockReturnValue([
    row({ id: 2, status: 'done', folder: 'C:\\dl', fileName: 'a.zip' })
  ])
  shell.openPath.mockResolvedValue('Failed to open path')
  await expect(invoke(CHANNELS.openFile, 2)).rejects.toThrow('Could not open the file')
})

it('shows a row in its folder and ignores an unknown id', async () => {
  manager.list.mockReturnValue([row({ id: 2, folder: 'C:\\dl', fileName: 'a.zip' })])
  await invoke(CHANNELS.showInFolder, 9)
  expect(shell.showItemInFolder).not.toHaveBeenCalled()
  await invoke(CHANNELS.showInFolder, 2)
  expect(shell.showItemInFolder).toHaveBeenCalledWith('C:\\dl\\a.zip')
  expect(shell.openPath).not.toHaveBeenCalled()
})

// Windows shows no file that is not there, and says nothing of it.
it('opens the folder of a row whose file is not there yet', async () => {
  manager.list.mockReturnValue([row({ id: 2, folder: 'C:\\dl', fileName: 'a.zip' })])
  kindOf.mockImplementation(async (path) => (path === 'C:\\dl' ? 'folder' : null))
  await invoke(CHANNELS.showInFolder, 2)
  expect(shell.showItemInFolder).not.toHaveBeenCalled()
  expect(shell.openPath).toHaveBeenCalledWith('C:\\dl')
})

it.each([null, 'file'] as const)(
  'says so when the folder of a row is not there: %s',
  async (kind) => {
    manager.list.mockReturnValue([row({ id: 2, folder: 'C:\\dl', fileName: 'a.zip' })])
    kindOf.mockImplementation(async (path) => (path === 'C:\\dl' ? kind : null))
    await expect(invoke(CHANNELS.showInFolder, 2)).rejects.toThrow('This folder is not there')
    expect(shell.openPath).not.toHaveBeenCalled()
  }
)

describe('a row whose file is still being written in a folder of the unfinished folder', () => {
  const WORK = 'C:\\dl\\Unfinished\\4-0a1b2c3d'
  const unfinished = (): ReturnType<typeof row> =>
    row({ id: 2, folder: 'C:\\dl\\Archives', fileName: 'a.zip', workFolder: WORK })

  it('shows the file where it is, and not at the place it will have', async () => {
    manager.list.mockReturnValue([unfinished()])
    await invoke(CHANNELS.showInFolder, 2)
    expect(shell.showItemInFolder).toHaveBeenCalledWith(`${WORK}\\a.zip`)
    expect(shell.openPath).not.toHaveBeenCalled()
  })

  it('opens its folder when the file is not there yet', async () => {
    manager.list.mockReturnValue([unfinished()])
    kindOf.mockImplementation(async (path) => (path === WORK ? 'folder' : null))
    await invoke(CHANNELS.showInFolder, 2)
    expect(shell.showItemInFolder).not.toHaveBeenCalled()
    expect(shell.openPath).toHaveBeenCalledWith(WORK)
  })
})

it('forwards manager changes and engine status to the window', () => {
  manager.emitChanged([row({ id: 1 })])
  expect(send).toHaveBeenCalledWith(CHANNELS.changed, [expect.objectContaining({ id: 1 })])
  engine.emit({ type: 'status', status: 'down' })
  expect(send).toHaveBeenCalledWith(CHANNELS.engineChanged, 'down')
})

it('forwards nothing for engine events that are not a status', () => {
  engine.emit({ type: 'restarted' })
  expect(send).not.toHaveBeenCalled()
})
