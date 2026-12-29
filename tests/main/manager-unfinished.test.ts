import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import {
  createDownloadManager,
  type DownloadManager,
  type ManagerDeps
} from '../../src/main/downloads/manager'
import type { ProbeResult, probeUrl } from '../../src/main/net/probe'
import { defaultSettings } from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import type { DownloadRow } from '../../src/shared/types'
import { createFakeEngine, type FakeEngine } from '../helpers/fake-engine'
import { sample } from '../helpers/sample'

const base = 'C:\\dl-base'
const ROOT = `${base}\\Unfinished`
/** The folder of one download: the unfinished folder, its number and a tag. */
const OWN_FOLDER = /^C:\\dl-base\\Unfinished\\\d+-[0-9a-f]{8}$/

interface Rig {
  m: DownloadManager
  engine: FakeEngine
  store: Store
  /** Every file there is, by its path, with its size. */
  disk: Map<string, number>
  files: Files
  /** Where unfinished downloads are written. null: switched off. */
  root: { value: string | null }
  /** What the server answers when it is asked. */
  answer: { current: (url: string) => ProbeResult }
  /** What the next move does: waits for the promise, fails with the error. */
  move: { hold: Promise<void> | null; failWith: Error | null }
  row(): DownloadRow
}

const dirs: string[] = []
const stores: Store[] = []

function okProbe(url: string): ProbeResult {
  return {
    ok: true,
    finalUrl: url,
    fileName: decodeURIComponent(new URL(url).pathname.split('/').pop() ?? ''),
    totalBytes: 1000,
    resumable: true,
    mimeType: null,
    validator: '"v1"'
  }
}

function errno(code: string): Error {
  return Object.assign(new Error(`${code}: whatever Windows said`), { code })
}

/** What the manager is given to work on files, with each call that matters kept. */
interface Files {
  exists(p: string): boolean
  remove: ReturnType<typeof vi.fn<(p: string) => Promise<void>>>
  mkdir: ReturnType<typeof vi.fn<(p: string) => Promise<void>>>
  markFromInternet: ReturnType<typeof vi.fn<() => Promise<void>>>
  size(p: string): number | null
  move: ReturnType<typeof vi.fn<(from: string, to: string) => Promise<void>>>
  removeFolder: ReturnType<typeof vi.fn<(p: string) => Promise<void>>>
}

function makeFiles(disk: Map<string, number>, move: Rig['move']): Files {
  return {
    exists: (p: string) => disk.has(p),
    remove: vi.fn(async (p: string) => void disk.delete(p)),
    mkdir: vi.fn<(p: string) => Promise<void>>(async () => {}),
    markFromInternet: vi.fn(async () => {}),
    size: (p: string): number | null => disk.get(p) ?? null,
    move: vi.fn(async (from: string, to: string) => {
      if (move.hold) await move.hold
      if (move.failWith) throw move.failWith
      if (disk.has(to)) throw errno('EEXIST')
      const size = disk.get(from)
      if (size === undefined) throw errno('ENOENT')
      disk.delete(from)
      disk.set(to, size)
    }),
    removeFolder: vi.fn(async (p: string) => {
      for (const key of [...disk.keys()]) if (key.startsWith(p + '\\')) disk.delete(key)
    })
  }
}

async function setup(
  over: {
    store?: Store
    disk?: Map<string, number>
    engines?: FakeEngine[]
    withoutMove?: boolean
    root?: string | null
    probe?: (url: string) => ProbeResult
  } = {}
): Promise<Rig> {
  let store = over.store
  if (!store) {
    const dir = mkdtempSync(path.join(tmpdir(), 'dm-unfinished-'))
    dirs.push(dir)
    store = openStore(path.join(dir, 'downloads.db'), defaultSettings(base))
    stores.push(store)
  }
  const engines = over.engines ?? [createFakeEngine()]
  const disk = over.disk ?? new Map<string, number>()
  const move: Rig['move'] = { hold: null, failWith: null }
  const files = makeFiles(disk, move)
  const root = { value: over.root === undefined ? ROOT : over.root }
  const answer = { current: over.probe ?? okProbe }
  const deps: ManagerDeps = {
    store,
    engines,
    probe: vi.fn<typeof probeUrl>(async (url) => answer.current(url)),
    files: over.withoutMove
      ? { exists: files.exists, remove: files.remove, mkdir: files.mkdir }
      : files,
    unfinishedFolder: () => root.value,
    now: () => new Date('2026-12-22T10:00:00.000Z'),
    wait: async () => {}
  }
  const m = createDownloadManager(deps)
  await m.start()
  return { m, engine: engines[0], store, disk, files, root, answer, move, row: () => m.list()[0] }
}

/** Starts one download and puts a whole file where its engine would have written it. */
async function loaded(rig: Rig, size = 1000): Promise<{ id: number; work: string; place: string }> {
  await rig.m.addUrl('https://h/a.zip')
  const row = rig.row()
  const work = row.workFolder!
  rig.disk.set(path.join(work, row.fileName), size)
  return { id: row.id, work, place: path.join(row.folder, row.fileName) }
}

/** The engine says the download is whole, with the count it wrote when it names one. */
const finish = (rig: Rig, doneBytes?: number): void =>
  rig.engine.emit({
    type: 'done',
    jobId: 'job-1',
    filePath: 'x',
    ...(doneBytes !== undefined && { doneBytes })
  })

afterEach(() => {
  for (const s of stores.splice(0)) s.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('where a download is written', () => {
  it('is a folder of its own in the unfinished folder', async () => {
    const rig = await setup()
    await rig.m.addUrl('https://h/a.zip')
    const row = rig.row()
    expect(row.workFolder).toMatch(OWN_FOLDER)
    expect(rig.files.mkdir).toHaveBeenCalledWith(row.workFolder)
    expect(rig.engine.started[0]).toMatchObject({ folder: row.workFolder, fileName: 'a.zip' })
    // Where the file will be is another folder: its place, by its type.
    expect(row.folder).not.toBe(row.workFolder)
    expect(rig.store.getDownload(row.id)!.workFolder).toBe(row.workFolder)
  })

  it('is the place of the file when the owner switched the unfinished folder off', async () => {
    const rig = await setup({ root: null })
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.row().workFolder).toBeNull()
    expect(rig.engine.started[0].folder).toBe(rig.row().folder)
    finish(rig)
    expect(rig.row().status).toBe('done')
    expect(rig.files.move).not.toHaveBeenCalled()
  })

  it('is the place of the file when no means to move it were given', async () => {
    const rig = await setup({ withoutMove: true })
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.row().workFolder).toBeNull()
    expect(rig.engine.started[0].folder).toBe(rig.row().folder)
  })

  it('is the place of the file when its folder cannot be made, and the download goes on', async () => {
    const rig = await setup()
    rig.files.mkdir.mockRejectedValueOnce(errno('EACCES'))
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.row()).toMatchObject({ workFolder: null, status: 'running', error: null })
    expect(rig.engine.started[0].folder).toBe(rig.row().folder)
  })

  it('follows a folder the owner changed, for a download that starts after the change', async () => {
    const rig = await setup()
    await rig.m.addUrl('https://h/a.zip')
    const first = rig.row().workFolder
    rig.root.value = 'D:\\Fast'
    await rig.m.addUrl('https://h/b.zip')
    expect(first).toMatch(OWN_FOLDER)
    expect(rig.m.list()[1].workFolder).toMatch(/^D:\\Fast\\\d+-[0-9a-f]{8}$/)
    expect(rig.m.list()[0].workFolder).toBe(first)
  })

  it('is never a folder that a file engine has not been asked for: a video stays as it was', async () => {
    const file = createFakeEngine()
    const video = createFakeEngine('ytdlp')
    const rig = await setup({ engines: [file, video] })
    await rig.m.addVideo({
      url: 'https://video.test/watch?v=abc',
      title: 'A film',
      format: '299+140',
      totalBytes: 61000
    })
    expect(rig.row().workFolder).toBeNull()
    expect(video.started[0].folder).toBe(rig.row().folder)
    expect(file.started).toHaveLength(0)
  })
})

describe('a whole file', () => {
  it('is put in its place, and the row is done only then', async () => {
    const rig = await setup()
    const { work, place } = await loaded(rig)
    const statuses: string[] = []
    rig.m.onChanged((rows) => statuses.push(...rows.map((r) => r.status)))
    let release!: () => void
    rig.move.hold = new Promise<void>((resolve) => (release = resolve))

    finish(rig)
    await vi.waitFor(() => expect(rig.files.move).toHaveBeenCalledTimes(1))
    expect(rig.files.move).toHaveBeenCalledWith(path.join(work, 'a.zip'), place)
    // The file is whole and is on its way: the row is at 100 % and says where it goes.
    expect(rig.row()).toMatchObject({
      status: 'running',
      doneBytes: 1000,
      note: `Moving to ${rig.row().folder}`
    })
    expect(statuses).not.toContain('done')

    release()
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(statuses).toContain('done')
    expect(rig.row()).toMatchObject({
      workFolder: null,
      note: null,
      error: null,
      engineJobId: null,
      finishedAt: '2026-12-22T10:00:00.000Z'
    })
    expect(rig.disk.has(place)).toBe(true)
    expect(rig.disk.has(path.join(work, 'a.zip'))).toBe(false)
    expect(rig.files.removeFolder).toHaveBeenCalledWith(work)
    expect(rig.store.getDownload(rig.row().id)).toMatchObject({ status: 'done', workFolder: null })
  })

  it('takes another name when its own is taken by the time it is whole', async () => {
    const rig = await setup()
    const { place } = await loaded(rig)
    // Another file turned up under its name while it loaded.
    rig.disk.set(place, 5)
    finish(rig)
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.row().fileName).toBe('a (1).zip')
    expect(rig.disk.get(place)).toBe(5)
    expect(rig.disk.has(path.join(rig.row().folder, 'a (1).zip'))).toBe(true)
  })

  it('stays in its folder when it cannot be moved, and the row fails with the reason', async () => {
    const rig = await setup()
    const { work } = await loaded(rig)
    rig.move.failWith = errno('ENOSPC')
    finish(rig)
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    expect(rig.row()).toMatchObject({
      error: `Could not move the file to ${rig.row().folder}: there is not enough space`,
      workFolder: work,
      note: null
    })
    expect(rig.disk.has(path.join(work, 'a.zip'))).toBe(true)
    expect(rig.files.removeFolder).not.toHaveBeenCalled()
  })

  it('is moved again by Retry, and downloaded no more', async () => {
    const rig = await setup()
    const { id, place } = await loaded(rig)
    rig.move.failWith = errno('EACCES')
    finish(rig)
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))

    rig.move.failWith = null
    await rig.m.retry([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.disk.has(place)).toBe(true)
    expect(rig.row()).toMatchObject({ error: null, workFolder: null })
  })

  it('cannot be paused while it is being moved', async () => {
    const rig = await setup()
    const { id } = await loaded(rig)
    let release!: () => void
    rig.move.hold = new Promise<void>((resolve) => (release = resolve))
    finish(rig)
    await vi.waitFor(() => expect(rig.files.move).toHaveBeenCalled())
    // Pausing waits for the row's file work, so it is not awaited before the move is let go.
    const pausing = rig.m.pause([id])
    expect(rig.row().status).toBe('running')
    release()
    await pausing
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
  })

  it('is moved by the setting it began with, not by the one there is now', async () => {
    const rig = await setup()
    const { place } = await loaded(rig)
    rig.root.value = null
    finish(rig)
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.disk.has(place)).toBe(true)
    // A download that starts after the change is written at its place.
    await rig.m.addUrl('https://h/b.zip')
    expect(rig.m.list()[1].workFolder).toBeNull()
  })

  it('that was whole before the program was closed is moved at the next start, with no job', async () => {
    const first = await setup()
    const work = `${ROOT}\\7-0a1b2c3d`
    first.store.insertDownload(
      sample({
        status: 'running',
        engineJobId: 'old-1',
        workFolder: work,
        doneBytes: 1000,
        totalBytes: 1000,
        folder: `${base}\\Archives`
      })
    )
    first.disk.set(`${work}\\a.zip`, 1000)
    const again = await setup({ store: first.store, disk: first.disk })
    await vi.waitFor(() => expect(again.row().status).toBe('done'))
    expect(again.engine.started).toHaveLength(0)
    expect(again.disk.has(`${base}\\Archives\\a.zip`)).toBe(true)
    expect(again.disk.has(`${work}\\a.zip`)).toBe(false)
  })
})

describe('a whole file that waits in its folder for its move', () => {
  const CAPTURED = {
    url: 'https://cdn.test/files/a.zip',
    sourcePage: 'https://page.test/dl',
    cookie: '',
    userAgent: 'UA/1'
  }

  /** Makes the move fail once and waits for the row to say so. */
  async function failedMove(rig: Rig, size?: number): Promise<void> {
    rig.move.failWith = errno('EACCES')
    finish(rig, size)
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    rig.move.failWith = null
  }

  it('is moved by Retry though the server cannot carry on with a file', async () => {
    const rig = await setup({ probe: (url) => ({ ...okProbe(url), resumable: false }) })
    const { id, place } = await loaded(rig)
    await failedMove(rig)
    await rig.m.retry([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    // The file is the download: it is neither taken away nor loaded again.
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.disk.has(place)).toBe(true)
  })

  it('of a download from a browser is moved by Retry though its link has expired by now', async () => {
    const rig = await setup()
    await rig.m.addCaptured(CAPTURED)
    const id = rig.row().id
    const place = path.join(rig.row().folder, 'a.zip')
    rig.disk.set(path.join(rig.row().workFolder!, 'a.zip'), 1000)
    await failedMove(rig)
    // The server gives the file no longer.
    rig.answer.current = () => ({ ok: false, reason: 'Gone', refused: true })
    await rig.m.retry([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.disk.has(place)).toBe(true)
    expect(rig.engine.started).toHaveLength(1)
  })

  describe('of a size that the server did not tell', () => {
    const unknown = (url: string): ProbeResult => ({ ...okProbe(url), totalBytes: null })

    it('is moved by Retry: the size the engine wrote is the size of the file', async () => {
      const rig = await setup({ probe: unknown })
      const { id, place } = await loaded(rig, 777)
      await failedMove(rig, 777)
      expect(rig.row()).toMatchObject({ doneBytes: 777, totalBytes: 777 })
      await rig.m.retry([id])
      await vi.waitFor(() => expect(rig.row().status).toBe('done'))
      expect(rig.disk.get(place)).toBe(777)
      expect(rig.engine.started).toHaveLength(1)
    })

    it('is put in its place by Remove that keeps the files, not deleted', async () => {
      const rig = await setup({ probe: unknown })
      const { id, place } = await loaded(rig, 777)
      await failedMove(rig, 777)
      await rig.m.remove([id], false)
      expect(rig.disk.get(place)).toBe(777)
      expect(rig.m.list()).toHaveLength(0)
    })
  })

  it('has the size the engine wrote, when the server told another', async () => {
    const rig = await setup()
    const { id, place } = await loaded(rig, 700)
    await failedMove(rig, 700)
    expect(rig.row()).toMatchObject({ doneBytes: 700, totalBytes: 700 })
    await rig.m.retry([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.disk.get(place)).toBe(700)
  })

  it('stays in the list when Remove that keeps the files cannot put it in its place', async () => {
    const rig = await setup()
    const { id, work } = await loaded(rig)
    await failedMove(rig)
    rig.move.failWith = errno('ENOSPC')
    await expect(rig.m.remove([id], false)).rejects.toThrow(
      /Could not move a.zip to the download folder/
    )
    // Not a word is lost: the row says why, and the file is where it was.
    expect(rig.m.list()).toHaveLength(1)
    expect(rig.row()).toMatchObject({
      status: 'failed',
      error: `Could not move the file to ${rig.row().folder}: there is not enough space`,
      workFolder: work
    })
    expect(rig.disk.has(path.join(work, 'a.zip'))).toBe(true)
    expect(rig.files.removeFolder).not.toHaveBeenCalled()
    // And the owner can go on: it can be moved by Retry.
    rig.move.failWith = null
    await rig.m.retry([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
  })
})

describe('a file that is not known to be whole', () => {
  const work = `${ROOT}\\7-0a1b2c3d`

  it('is not taken for whole when it is as long as the download but its count is short, nor carried on', async () => {
    // A file engine writes pieces where they belong: the file can be long and still have holes,
    // and without its notes the engine takes the length of a file for what is there.
    const first = await setup()
    const id = first.store.insertDownload(
      sample({
        status: 'paused',
        workFolder: work,
        doneBytes: 600,
        totalBytes: 1000,
        folder: `${base}\\Archives`
      })
    ).id
    first.disk.set(`${work}\\a.zip`, 1000)
    const rig = await setup({ store: first.store, disk: first.disk })
    await rig.m.resume([id])
    expect(rig.files.move).not.toHaveBeenCalled()
    // It is loaded again, in a folder of its own, and what stood in the old one is gone.
    expect(rig.files.removeFolder).toHaveBeenCalledWith(work)
    expect(rig.disk.has(`${work}\\a.zip`)).toBe(false)
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.engine.started[0]).toMatchObject({ continuePartial: false, fileName: 'a.zip' })
    expect(rig.engine.started[0].folder).toMatch(OWN_FOLDER)
    expect(rig.engine.started[0].folder).not.toBe(work)
  })

  it('is carried on from the notes of the engine, when the count is short', async () => {
    const first = await setup()
    const id = first.store.insertDownload(
      sample({
        status: 'paused',
        workFolder: work,
        doneBytes: 600,
        totalBytes: 1000,
        folder: `${base}\\Archives`
      })
    ).id
    first.disk.set(`${work}\\a.zip`, 1000)
    first.engine.leftovers.add(`${work}\\a.zip`)
    const rig = await setup({ store: first.store, disk: first.disk, engines: [first.engine] })
    await rig.m.resume([id])
    expect(rig.files.move).not.toHaveBeenCalled()
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.engine.started[0]).toMatchObject({ folder: work, continuePartial: true })
  })

  it('begins again when a file stands in its folder that nothing says anything of', async () => {
    // The program was cut off before the first count was kept, and the engine kept no notes.
    const first = await setup()
    first.store.insertDownload(
      sample({
        status: 'running',
        engineJobId: 'old-1',
        workFolder: work,
        doneBytes: 0,
        totalBytes: 1000,
        folder: `${base}\\Archives`
      })
    )
    first.disk.set(`${work}\\a.zip`, 300)
    const rig = await setup({ store: first.store, disk: first.disk })
    await vi.waitFor(() => expect(rig.engine.started).toHaveLength(1))
    expect(rig.engine.started[0]).toMatchObject({
      folder: work,
      fileName: 'a.zip',
      continuePartial: false
    })
    // The engine refuses to write over a file, so it is gone before the job is asked for.
    expect(rig.files.remove).toHaveBeenCalledWith(`${work}\\a.zip`)
    expect(rig.row().status).toBe('running')
  })
})

describe('the name a file takes at its place', () => {
  it('is not one that another download is about to take', async () => {
    const rig = await setup()
    const { place } = await loaded(rig)
    rig.disk.set(place, 5)
    let release!: () => void
    rig.move.hold = new Promise<void>((resolve) => (release = resolve))
    finish(rig)
    await vi.waitFor(() => expect(rig.files.move).toHaveBeenCalledTimes(1))
    expect(rig.files.move.mock.calls[0][1]).toBe(path.join(rig.row().folder, 'a (1).zip'))
    // A download that is added now does not get the name that the file is on its way to.
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.m.list()[1].fileName).toBe('a (2).zip')
    release()
    await vi.waitFor(() => expect(rig.m.list()[0].status).toBe('done'))
    expect(rig.m.list()[0].fileName).toBe('a (1).zip')
  })

  it('is another one when a file turns up under it while the file is moved', async () => {
    const rig = await setup()
    const { place } = await loaded(rig)
    rig.files.move.mockImplementationOnce(async () => {
      rig.disk.set(place, 5)
      throw errno('EEXIST')
    })
    finish(rig)
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.row().fileName).toBe('a (1).zip')
    expect(rig.disk.get(place)).toBe(5)
    expect(rig.disk.has(path.join(rig.row().folder, 'a (1).zip'))).toBe(true)
  })
})

describe('the row of a file that has been moved', () => {
  it('is done as soon as the file is in its place, not when its folder is gone', async () => {
    const rig = await setup()
    const { work } = await loaded(rig)
    let release!: () => void
    rig.files.removeFolder.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve))
    )
    finish(rig)
    // A program that is closed now has the file in its place, and the list says so.
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.store.getDownload(rig.row().id)).toMatchObject({ status: 'done', workFolder: null })
    expect(rig.files.removeFolder).toHaveBeenCalledWith(work)
    release()
  })
})

describe('a download that never wrote anything', () => {
  it('leaves the file of the owner that stands under its name, when it is removed with its files', async () => {
    const first = await setup()
    const id = first.store.insertDownload(
      sample({ status: 'paused', workFolder: null, doneBytes: 0, folder: `${base}\\Archives` })
    ).id
    first.disk.set(`${base}\\Archives\\a.zip`, 5)
    const rig = await setup({ store: first.store, disk: first.disk })
    await rig.m.remove([id], true)
    expect(rig.m.list()).toHaveLength(0)
    expect(rig.disk.get(`${base}\\Archives\\a.zip`)).toBe(5)
  })

  it('but a download that is done takes its file with it', async () => {
    const first = await setup()
    const id = first.store.insertDownload(
      sample({ status: 'done', workFolder: null, doneBytes: 1000, folder: `${base}\\Archives` })
    ).id
    first.disk.set(`${base}\\Archives\\a.zip`, 1000)
    const rig = await setup({ store: first.store, disk: first.disk })
    await rig.m.remove([id], true)
    expect(rig.disk.has(`${base}\\Archives\\a.zip`)).toBe(false)
  })
})

describe('a part of a file', () => {
  const work = `${ROOT}\\7-0a1b2c3d`

  function paused(rig: Rig, over: Partial<Parameters<typeof sample>[0]> = {}): number {
    return rig.store.insertDownload(
      sample({
        status: 'paused',
        workFolder: work,
        doneBytes: 400,
        totalBytes: 1000,
        folder: `${base}\\Archives`,
        ...over
      })
    ).id
  }

  it('carries on where it began, also when the owner has switched the folder off since', async () => {
    const first = await setup({ root: null })
    const id = paused(first)
    first.disk.set(`${work}\\a.zip`, 400)
    first.engine.leftovers.add(`${work}\\a.zip`)
    const rig = await setup({
      store: first.store,
      disk: first.disk,
      engines: [first.engine],
      root: null
    })
    await rig.m.resume([id])
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.engine.started[0]).toMatchObject({
      folder: work,
      fileName: 'a.zip',
      continuePartial: true
    })
    expect(rig.row().workFolder).toBe(work)
  })

  it('is a whole file when its count and its size say so, whatever notes the engine keeps beside it', async () => {
    // The engine counts a piece only when it is written: a count as big as the download leaves
    // no hole. Notes that stay beside such a file are no reason to load it again.
    const first = await setup()
    const id = paused(first, { doneBytes: 1000 })
    first.disk.set(`${work}\\a.zip`, 1000)
    first.engine.leftovers.add(`${work}\\a.zip`)
    const rig = await setup({ store: first.store, disk: first.disk, engines: [first.engine] })
    await rig.m.resume([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.engine.started).toHaveLength(0)
    expect(rig.disk.has(`${base}\\Archives\\a.zip`)).toBe(true)
  })

  it('is no whole file when it is smaller than the download', async () => {
    const first = await setup()
    const id = paused(first)
    first.disk.set(`${work}\\a.zip`, 400)
    const rig = await setup({ store: first.store, disk: first.disk })
    await rig.m.resume([id])
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.files.move).not.toHaveBeenCalled()
  })

  it('is not forgotten when its folder cannot be reached, as a drive that is not there yet', async () => {
    const first = await setup()
    const id = paused(first)
    // Nothing is there to see: the drive of the unfinished folder has not come up yet.
    const rig = await setup({ store: first.store, disk: first.disk })
    rig.files.mkdir.mockRejectedValue(errno('ENOENT'))
    await rig.m.resume([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    expect(rig.files.removeFolder).not.toHaveBeenCalled()
    expect(rig.row()).toMatchObject({ workFolder: work, doneBytes: 400 })
    expect(rig.engine.started).toHaveLength(0)
  })

  it('is told to a user in words when its old folder cannot be removed for a new start', async () => {
    const first = await setup()
    const id = paused(first)
    first.disk.set(`${work}\\a.zip`, 1000)
    const rig = await setup({ store: first.store, disk: first.disk })
    rig.files.removeFolder.mockRejectedValue(errno('EBUSY'))
    await rig.m.resume([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    expect(rig.row().error).toBe('Could not delete the old file. Close it and try again.')
    expect(rig.row().workFolder).toBe(work)
    expect(rig.engine.started).toHaveLength(0)
  })

  it('begins in a folder of its own again after a restart from zero, and the old folder goes', async () => {
    const rig = await setup()
    await rig.m.addUrl('https://h/a.zip')
    const old = rig.row().workFolder!
    rig.disk.set(`${old}\\a.zip`, 400)
    rig.engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 400,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
    await rig.m.restart([rig.row().id])
    await vi.waitFor(() => expect(rig.engine.started).toHaveLength(2))
    expect(rig.files.removeFolder).toHaveBeenCalledWith(old)
    expect(rig.disk.has(`${old}\\a.zip`)).toBe(false)
    expect(rig.row().workFolder).toMatch(OWN_FOLDER)
    expect(rig.row().workFolder).not.toBe(old)
    expect(rig.engine.started[1].folder).toBe(rig.row().workFolder)
  })
})

describe('removing a download that is written in its own folder', () => {
  it('with its files takes the folder and all that is in it', async () => {
    const rig = await setup()
    const { id, work } = await loaded(rig, 400)
    rig.disk.set(`${work}\\a.zip.aria2`, 90)
    await rig.m.remove([id], true)
    expect(rig.files.removeFolder).toHaveBeenCalledWith(work)
    expect(rig.disk.size).toBe(0)
    expect(rig.m.list()).toHaveLength(0)
  })

  it('and keeping its files still takes a part of a file, which is of no use alone', async () => {
    const rig = await setup()
    const { id, work } = await loaded(rig, 400)
    await rig.m.remove([id], false)
    expect(rig.files.removeFolder).toHaveBeenCalledWith(work)
    expect(rig.disk.size).toBe(0)
    expect(rig.m.list()).toHaveLength(0)
  })

  it('and keeping its files puts a whole file in its place, where the owner will look', async () => {
    const rig = await setup()
    const { id, place } = await loaded(rig)
    rig.move.failWith = errno('EBUSY')
    finish(rig)
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    rig.move.failWith = null
    await rig.m.remove([id], false)
    expect(rig.disk.has(place)).toBe(true)
    expect(rig.m.list()).toHaveLength(0)
  })
})

describe('a download from a browser', () => {
  const CAPTURED = {
    url: 'https://cdn.test/files/a.zip',
    sourcePage: 'https://page.test/dl',
    cookie: '',
    userAgent: 'UA/1'
  }

  it('is marked as one from the internet at its place, once it is there', async () => {
    const rig = await setup()
    await rig.m.addCaptured(CAPTURED)
    const row = rig.row()
    expect(row.workFolder).toMatch(OWN_FOLDER)
    rig.disk.set(path.join(row.workFolder!, 'a.zip'), 1000)
    finish(rig)
    await vi.waitFor(() => expect(rig.files.markFromInternet).toHaveBeenCalled())
    expect(rig.row().status).toBe('done')
    expect(rig.files.markFromInternet).toHaveBeenCalledWith(path.join(row.folder, 'a.zip'), {
      url: CAPTURED.url,
      page: CAPTURED.sourcePage
    })
  })

  it('that turns out to be another file leaves nothing in the unfinished folder', async () => {
    const rig = await setup()
    await rig.m.addCaptured(CAPTURED)
    const work = rig.row().workFolder!
    rig.disk.set(path.join(work, 'a.zip'), 300)
    // The address leads to a file of another size now: the link has expired.
    rig.engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 300,
      totalBytes: 300,
      speedBps: 1,
      connections: 1
    })
    await vi.waitFor(() => expect(rig.files.removeFolder).toHaveBeenCalledWith(work))
    expect(rig.row()).toMatchObject({ status: 'failed', error: 'Link expired' })
    await vi.waitFor(() => expect(rig.row().workFolder).toBeNull())
    expect(rig.disk.size).toBe(0)
  })
})

describe('a folder that was made for a download', () => {
  it('is kept when nothing was written yet, though the owner changed the folder since', async () => {
    const first = await setup()
    const work = `${ROOT}\\9-0a1b2c3d`
    const id = first.store.insertDownload(
      sample({ status: 'paused', workFolder: work, doneBytes: 0, folder: `${base}\\Archives` })
    ).id
    const rig = await setup({ store: first.store, disk: first.disk, root: 'D:\\Fast' })
    await rig.m.resume([id])
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.engine.started[0]).toMatchObject({ folder: work, continuePartial: false })
    expect(rig.row().workFolder).toBe(work)
  })
})

describe('the file of the owner at the place of a download', () => {
  const CAPTURED = {
    url: 'https://cdn.test/files/a.zip',
    sourcePage: 'https://page.test/dl',
    cookie: '',
    userAgent: 'UA/1'
  }

  it("is not taken for the download's own after a download from a browser turned out to be another file", async () => {
    const rig = await setup()
    await rig.m.addCaptured(CAPTURED)
    const work = rig.row().workFolder!
    rig.disk.set(path.join(work, 'a.zip'), 300)
    rig.engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 300,
      totalBytes: 300,
      speedBps: 1,
      connections: 1
    })
    await vi.waitFor(() => expect(rig.row().workFolder).toBeNull())
    // The owner saves a file under that name by hand. It was never written by the download.
    const place = path.join(rig.row().folder, 'a.zip')
    rig.disk.set(place, 5)
    await rig.m.remove([rig.row().id], true)
    expect(rig.m.list()).toHaveLength(0)
    expect(rig.disk.get(place)).toBe(5)
  })

  it("is not taken for the download's own after a job that failed before it wrote anything", async () => {
    const rig = await setup({ root: null })
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.row().workFolder).toBeNull()
    rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'HTTP 404' })
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    const place = path.join(rig.row().folder, 'a.zip')
    rig.disk.set(place, 5)
    await rig.m.remove([rig.row().id], true)
    expect(rig.disk.get(place)).toBe(5)
  })

  it("is still taken for the download's own when the job that failed had written a part", async () => {
    const rig = await setup({ root: null })
    await rig.m.addUrl('https://h/a.zip')
    const place = path.join(rig.row().folder, 'a.zip')
    rig.disk.set(place, 400)
    rig.engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 400,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
    rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Connection lost' })
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    await rig.m.remove([rig.row().id], true)
    expect(rig.disk.has(place)).toBe(false)
  })
})

describe('a whole file whose notes could not be removed', () => {
  it('is moved by Retry though the engine still keeps notes of it, and the server cannot carry on', async () => {
    const rig = await setup({ probe: (url) => ({ ...okProbe(url), resumable: false }) })
    const { id, work, place } = await loaded(rig)
    // The engine finished, but a program holds its control file: it stays beside the file.
    rig.engine.leftovers.add(path.join(work, 'a.zip'))
    rig.move.failWith = errno('EACCES')
    finish(rig)
    await vi.waitFor(() => expect(rig.row().status).toBe('failed'))
    rig.move.failWith = null
    await rig.m.retry([id])
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.disk.has(place)).toBe(true)
    expect(rig.engine.started).toHaveLength(1)
  })

  it('is not lost when it is removed, keeping the files, while the engine says it is whole', async () => {
    const rig = await setup()
    const { id, place } = await loaded(rig)
    // The download ends while the row is on its way out: the engine's last word comes with the cancel.
    const cancel = rig.engine.cancel.bind(rig.engine)
    rig.engine.cancel = async (jobId: string) => {
      finish(rig, 1000)
      await cancel(jobId)
    }
    await rig.m.remove([id], false)
    expect(rig.m.list()).toHaveLength(0)
    expect(rig.disk.has(place)).toBe(true)
  })
})

describe('a move that is overtaken', () => {
  it('leaves the note of the row as it was when the move and the removal both fail', async () => {
    const rig = await setup()
    const { id } = await loaded(rig)
    let release!: () => void
    rig.move.hold = new Promise<void>((resolve) => (release = resolve))
    finish(rig)
    await vi.waitFor(() => expect(rig.files.move).toHaveBeenCalledTimes(1))
    expect(rig.row().note).toMatch(/^Moving to /)
    const removing = rig.m.remove([id], false)
    rig.move.failWith = errno('ENOSPC')
    release()
    await expect(removing).rejects.toThrow(/Could not move a.zip to the download folder/)
    // The row stays, and it does not claim to be moving.
    expect(rig.row().status).toBe('failed')
    expect(rig.row().note).toBeNull()
  })

  it('does not touch the new job of a download that was started again meanwhile', async () => {
    const rig = await setup()
    const { id } = await loaded(rig)
    const old = rig.row().workFolder!
    // The restart is asked for, and the old job ends before it is carried out.
    const restarting = rig.m.restart([id])
    finish(rig)
    await restarting
    await vi.waitFor(() => expect(rig.engine.started).toHaveLength(2))
    await vi.waitFor(() => expect(rig.row().status).toBe('running'))
    expect(rig.files.move).not.toHaveBeenCalled()
    expect(rig.row()).toMatchObject({ status: 'running', error: null })
    expect(rig.row().workFolder).not.toBe(old)
    expect(rig.row().note).toBeNull()
  })

  it('does not call a file that is in its place a failure when the list cannot be written, and writes it again', async () => {
    const rig = await setup()
    const { id, place } = await loaded(rig)
    const write = rig.store.updateDownload.bind(rig.store)
    let refused = 0
    rig.store.updateDownload = (rowId, patch) => {
      // The disk is full for the first write of the done row only.
      if (patch.status === 'done' && refused++ === 0) throw new Error('database or disk is full')
      return write(rowId, patch)
    }
    finish(rig)
    await vi.waitFor(() => expect(rig.files.move).toHaveBeenCalled())
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.disk.has(place)).toBe(true)
    expect(rig.row().error).toBeNull()
    // And the list that is kept says so too, or the next start loads the file again.
    await vi.waitFor(() =>
      expect(rig.store.getDownload(id)).toMatchObject({ status: 'done', workFolder: null })
    )
  })

  it('does not strand the row when the list cannot be written as the engine says it is whole', async () => {
    const rig = await setup()
    const { place } = await loaded(rig)
    const write = rig.store.updateDownload.bind(rig.store)
    let refused = 0
    rig.store.updateDownload = (rowId, patch) => {
      if ('totalBytes' in patch && patch.engineJobId === null && refused++ === 0) {
        throw new Error('database or disk is full')
      }
      return write(rowId, patch)
    }
    // The engine's own event must not carry the fault into the engine.
    expect(() => finish(rig)).not.toThrow()
    await vi.waitFor(() => expect(rig.row().status).toBe('done'))
    expect(rig.disk.has(place)).toBe(true)
  })
})

describe('the notes of the engine and the files that stay', () => {
  it('are asked for in the folder of the file, never at the place, when a download is started again', async () => {
    const rig = await setup()
    const { id, work, place } = await loaded(rig)
    rig.engine.leftovers.add(path.join(work, 'a.zip'))
    rig.engine.leftovers.add(place)
    await rig.m.restart([id])
    await vi.waitFor(() => expect(rig.engine.started).toHaveLength(2))
    expect(rig.engine.calls).toContain(`discard:${path.join(work, 'a.zip')}`)
    expect(rig.engine.calls).not.toContain(`discard:${place}`)
    // Notes that stand at the place are the owner's own.
    expect(rig.engine.leftovers.has(place)).toBe(true)
  })

  it('are asked for in the folder of the file, never at the place, when a download is removed', async () => {
    const rig = await setup()
    const { id, work, place } = await loaded(rig)
    rig.engine.leftovers.add(path.join(work, 'a.zip'))
    rig.engine.leftovers.add(place)
    await rig.m.remove([id], true)
    expect(rig.engine.calls).not.toContain(`discard:${place}`)
    expect(rig.engine.leftovers.has(place)).toBe(true)
  })

  it('leave a file that is as long as the download when the files are kept, whatever its count', async () => {
    // The job may have ended just as the row was removed, and its last count never came.
    const rig = await setup()
    const { id, place } = await loaded(rig, 1000)
    await rig.m.remove([id], false)
    expect(rig.disk.has(place)).toBe(true)
  })

  it('and a part that the engine still keeps notes of goes, though it is as long as the download', async () => {
    const rig = await setup()
    const { id, work, place } = await loaded(rig, 1000)
    rig.engine.leftovers.add(path.join(work, 'a.zip'))
    await rig.m.remove([id], false)
    expect(rig.disk.has(place)).toBe(false)
    expect(rig.files.move).not.toHaveBeenCalled()
  })
})
