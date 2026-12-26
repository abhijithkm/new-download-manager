import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'vitest'
import { createDownloadManager, type DownloadManager } from '../../src/main/downloads/manager'
import { createAria2Engine } from '../../src/main/engine/aria2/engine'
import type { Engine } from '../../src/main/engine/engine'
import { markFromInternet } from '../../src/main/files/internet-mark'
import { prune } from '../../src/main/files/prune'
import { fetchSmall, probeUrl } from '../../src/main/net/probe'
import { defaultSettings } from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import { isThisPc } from '../../src/main/torrent/addresses'
import { createTorrentService } from '../../src/main/torrent/service'
import type { DownloadRow } from '../../src/shared/types'
import { startRangeServer } from '../helpers/range-server'
import type { MadeTorrent } from '../helpers/torrent'
import { ARIA2, filesIn, PATIENCE, startSeeder, startTracker, type Seeder } from './torrent-lab'

/** The files of every torrent here. The first and the last share a piece with a chosen one. */
const VIDEO = randomBytes(3000000)
const EXTRA = randomBytes(5000)
const FILES = [
  { parts: ['readme.txt'], data: randomBytes(1000) },
  { parts: ['video.mkv'], data: VIDEO },
  { parts: ['sub', 'extra.srt'], data: EXTRA },
  { parts: ['sample.mkv'], data: randomBytes(300000) }
]
/** What is chosen from each torrent, as the service shows it. */
const CHOSEN = ['video.mkv', 'sub/extra.srt']
const CHOSEN_BYTES = VIDEO.length + EXTRA.length

/**
 * Twelve seconds for a whole torrent: time to act, also on a busy computer. After a break aria2
 * sends what it had no time for at once, about three seconds of it.
 */
const SLOW = '250K'
/** The torrents, each for one row alone. */
const TORRENTS = [
  { name: 'Quick', files: FILES },
  { name: 'Again', files: FILES },
  { name: 'Paused', files: FILES, limit: SLOW },
  { name: 'Alone', files: FILES, limit: SLOW },
  { name: 'Harbour', files: FILES, limit: SLOW },
  { name: 'Kept', files: FILES, limit: SLOW }
]

/** The parts of the app that a torrent goes through, joined as the app joins them. */
interface App {
  manager: DownloadManager
  engine: Engine
  store: Store
  /** The bytes of every progress event, in order. */
  counted: number[]
  /** Has the service read the torrent, chooses two of its files and adds them. Its row's id. */
  add(name: string): Promise<number>
  row(id: number): DownloadRow
  /** The row, once this is so. */
  when(id: number, what: (row: DownloadRow) => boolean): Promise<DownloadRow>
  /** Ends it in the order the app does. */
  close(): Promise<void>
}

describe.skipIf(!existsSync(ARIA2)).concurrent('a torrent in the list', () => {
  let tracker: Awaited<ReturnType<typeof startTracker>>
  let seeder: Seeder

  beforeAll(async () => {
    tracker = await startTracker()
    seeder = await startSeeder(tracker, TORRENTS)
  })

  afterAll(async () => {
    await seeder?.stop()
    await tracker?.stop()
  })

  /** A folder for all one app writes. It goes at the end, after everything that was opened. */
  function newRoot(onTestFinished: TestContext['onTestFinished']): string {
    const root = mkdtempSync(join(tmpdir(), 'dm-joined-'))
    onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))
    return root
  }

  function made(name: string): MadeTorrent {
    return seeder.torrents[TORRENTS.findIndex((torrent) => torrent.name === name)]
  }

  async function openApp(
    root: string,
    onTestFinished: TestContext['onTestFinished']
  ): Promise<App> {
    const store = openStore(join(root, 'downloads.db'), defaultSettings(join(root, 'downloads')))
    const folder = join(root, 'torrents')
    const engine = createAria2Engine(ARIA2, { torrents: { folder, onlyThisComputer: true } })
    const torrents = createTorrentService({
      folder,
      lookUp: (link) => engine.fetchTorrent(link),
      fetch: fetchSmall,
      keep: isThisPc,
      now: () => new Date()
    })
    const manager = createDownloadManager({
      store,
      engines: [engine],
      probe: probeUrl,
      files: {
        exists: existsSync,
        remove: (file) => rm(file, { force: true }),
        mkdir: async (dir) => void (await mkdir(dir, { recursive: true })),
        markFromInternet: (file, from) => markFromInternet(file, from),
        prune
      },
      torrents: { layout: (row) => torrents.layout(row) },
      now: () => new Date()
    })
    let isOpen = true
    async function close(): Promise<void> {
      if (!isOpen) return
      isOpen = false
      await engine.dispose()
      store.close()
    }
    onTestFinished(close)

    const counted: number[] = []
    engine.on((e) => {
      if (e.type === 'progress') counted.push(e.doneBytes)
    })
    await torrents.sweep(store.listDownloads().flatMap((row) => row.torrentHash ?? []))
    await engine.init()
    expect(engine.status()).toBe('ready')
    await manager.start()

    function row(id: number): DownloadRow {
      return manager.list().find((one) => one.id === id)!
    }
    return {
      manager,
      engine,
      store,
      counted,
      row,
      async add(name) {
        const file = join(root, `${name}.torrent`)
        await writeFile(file, made(name).bytes)
        const look = await torrents.fromFile(file)
        if (!look.ok) throw new Error(look.message)
        const chosen = look.offer.files.filter((one) => CHOSEN.includes(one.path))
        const choice = torrents.resolve(
          look.offer.id,
          chosen.map(({ n }) => n)
        )
        if (!choice.ok) throw new Error(choice.message)
        const added = await manager.addTorrent(choice.torrent)
        if (!added.ok) throw new Error(added.message)
        return added.id
      },
      when: (id, what) =>
        vi.waitFor(() => {
          const now = row(id)
          if (!what(now)) throw new Error(`the row is still ${JSON.stringify(now)}`)
          return now
        }, PATIENCE),
      close
    }
  }

  function folderOf(root: string, name: string): string {
    return join(root, 'downloads', 'Torrents', name)
  }

  /** Waits for the row's end, and looks whether exactly the chosen files stand there, and right. */
  async function expectDone(app: App, id: number, root: string, name: string): Promise<void> {
    await app.when(id, (row) => row.status === 'done')
    // A done row has nothing to pause. This waits for what its end has left to do.
    await app.manager.pause([id])
    expect(app.row(id)).toMatchObject({
      status: 'done',
      error: null,
      doneBytes: CHOSEN_BYTES,
      totalBytes: CHOSEN_BYTES
    })
    const folder = folderOf(root, name)
    expect(filesIn(folder)).toEqual(['sub\\extra.srt', 'video.mkv'])
    for (const [file, data] of [
      ['video.mkv', VIDEO],
      ['sub\\extra.srt', EXTRA]
    ] as const) {
      expect(readFileSync(join(folder, file)).equals(data)).toBe(true)
      // The first marks are put on while aria2 still writes there.
      expect(readFileSync(join(folder, `${file}:Zone.Identifier`), 'utf8')).toContain('ZoneId=3')
    }
  }

  it('brings exactly the files that were chosen', async ({ onTestFinished }) => {
    const root = newRoot(onTestFinished)
    const app = await openApp(root, onTestFinished)
    const id = await app.add('Quick')
    await expectDone(app, id, root, 'Quick')
    expect(filesIn(join(root, 'downloads'))).toHaveLength(2)
  })

  it('goes on after a pause, and after the app was closed', async ({ onTestFinished }) => {
    const root = newRoot(onTestFinished)
    const first = await openApp(root, onTestFinished)
    const id = await first.add('Paused')

    /** The first count after a resume is no less than the last. One that began anew would be. */
    async function expectToGoOn(app: App, last: number, from: number): Promise<void> {
      const next = await vi.waitFor(() => {
        const count = app.counted.slice(from).find((bytes) => bytes > 0)
        if (count === undefined) throw new Error('no byte is counted yet')
        return count
      }, PATIENCE)
      expect(next).toBeGreaterThanOrEqual(last)
    }

    await first.when(id, (row) => row.doneBytes > 600000)
    await first.manager.pause([id])
    const paused = first.row(id)
    expect(paused).toMatchObject({ status: 'paused', error: null })
    const seen = first.counted.length
    await first.manager.resume([id])
    await expectToGoOn(first, paused.doneBytes, seen)
    // More than the seeder sends at once: a start from zero cannot reach it with its first count.
    await first.when(id, (row) => row.doneBytes > 1300000)
    await first.manager.pause([id])
    const { doneBytes } = first.row(id)
    await first.close()

    const second = await openApp(root, onTestFinished)
    expect(second.row(id)).toMatchObject({ status: 'paused', doneBytes })
    await second.manager.resume([id])
    await expectToGoOn(second, doneBytes, 0)
    await expectDone(second, id, root, 'Paused')
  })

  it('takes its own files with it, and nothing else', async ({ onTestFinished }) => {
    const root = newRoot(onTestFinished)
    const body = randomBytes(900000)
    const server = await startRangeServer({ '/plain.zip': { body, throttleBps: 300000 } })
    onTestFinished(() => server.close())
    const app = await openApp(root, onTestFinished)
    const alone = await app.add('Alone')
    const harbour = await app.add('Harbour')
    const folder = folderOf(root, 'Harbour')
    await app.when(harbour, (row) => row.doneBytes > 300000)

    // The owner writes a file into the torrent's folder, and sends a download there.
    await writeFile(join(folder, 'notes.txt'), 'mine')
    const folders = app.store.getSetting('categoryFolders')
    app.store.setSetting('categoryFolders', { ...folders, archives: folder })
    const plain = await app.manager.addUrl(server.url('/plain.zip'))
    if (!plain.ok) throw new Error(plain.message)
    await app.when(plain.id, (row) => row.doneBytes > 0)
    await app.manager.pause([plain.id, harbour])
    const others = ['notes.txt', 'plain.zip', 'plain.zip.aria2']
    expect(filesIn(folder)).toEqual(expect.arrayContaining(['Harbour.aria2', ...others]))

    await app.manager.remove([harbour], true)
    expect(filesIn(folder)).toEqual(others)
    expect(existsSync(join(folder, 'sub'))).toBe(false)
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('mine')

    // This one still runs.
    expect((await app.when(alone, (row) => row.doneBytes > 0)).status).toBe('running')
    expect(existsSync(join(folderOf(root, 'Alone'), 'video.mkv'))).toBe(true)
    await app.manager.remove([alone], true)
    expect(existsSync(folderOf(root, 'Alone'))).toBe(false)

    // Its control file still serves the other download.
    await app.manager.resume([plain.id])
    await app.when(plain.id, (row) => row.status === 'done')
    expect(readFileSync(join(folder, 'plain.zip')).equals(body)).toBe(true)
    expect(filesIn(join(root, 'downloads'))).toEqual(
      ['notes.txt', 'plain.zip'].map((name) => join('Torrents', 'Harbour', name))
    )
  })

  it('leaves its files, and not its control file, when only its row goes', async ({
    onTestFinished
  }) => {
    const root = newRoot(onTestFinished)
    const app = await openApp(root, onTestFinished)
    const id = await app.add('Kept')
    const folder = folderOf(root, 'Kept')
    await app.when(id, (row) => row.doneBytes > 300000)
    await app.manager.pause([id])
    const before = filesIn(folder)
    expect(before).toEqual(expect.arrayContaining(['Kept.aria2', 'video.mkv']))
    const part = readFileSync(join(folder, 'video.mkv'))

    await app.manager.remove([id], false)
    expect(app.manager.list()).toEqual([])
    expect(filesIn(folder)).toEqual(before.filter((name) => name !== 'Kept.aria2'))
    expect(readFileSync(join(folder, 'video.mkv')).equals(part)).toBe(true)
  })

  it('is downloaded once more by a restart when it is done', async ({ onTestFinished }) => {
    const root = newRoot(onTestFinished)
    const app = await openApp(root, onTestFinished)
    let ends = 0
    app.engine.on((e) => void (e.type === 'done' && ends++))
    const id = await app.add('Again')
    await expectDone(app, id, root, 'Again')
    expect(ends).toBe(1)

    // Were this file still there afterwards, it would show.
    await writeFile(join(folderOf(root, 'Again'), 'video.mkv'), randomBytes(VIDEO.length))
    await app.manager.restart([id])
    await vi.waitFor(() => expect(ends).toBe(2), PATIENCE)
    await expectDone(app, id, root, 'Again')
  })
})
