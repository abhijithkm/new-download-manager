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
  const deps: ManagerDeps = {
    store,
    engines,
    probe: vi.fn<typeof probeUrl>(async (url) => okProbe(url)),
    files: over.withoutMove
      ? { exists: files.exists, remove: files.remove, mkdir: files.mkdir }
      : files,
    unfinishedFolder: () => root.value,
    now: () => new Date('2026-12-22T10:00:00.000Z'),
    wait: async () => {}
  }
  const m = createDownloadManager(deps)
  await m.start()
  return { m, engine: engines[0], store, disk, files, root, move, row: () => m.list()[0] }
}

/** Starts one download and puts a whole file where its engine would have written it. */
async function loaded(rig: Rig, size = 1000): Promise<{ id: number; work: string; place: string }> {
  await rig.m.addUrl('https://h/a.zip')
  const row = rig.row()
  const work = row.workFolder!
  rig.disk.set(path.join(work, row.fileName), size)
  return { id: row.id, work, place: path.join(row.folder, row.fileName) }
}

const finish = (rig: Rig): void => rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })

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

  it('is no whole file when the engine still keeps its notes beside it, whatever its size', async () => {
    // A file engine can make a file as big as the download at the start.
    const first = await setup()
    const id = paused(first, { doneBytes: 1000 })
    first.disk.set(`${work}\\a.zip`, 1000)
    first.engine.leftovers.add(`${work}\\a.zip`)
    // The engine that kept the notes is the one that is asked for them again.
    const rig = await setup({ store: first.store, disk: first.disk, engines: [first.engine] })
    await rig.m.resume([id])
    expect(rig.engine.started).toHaveLength(1)
    expect(rig.engine.started[0]).toMatchObject({ folder: work, continuePartial: true })
    expect(rig.files.move).not.toHaveBeenCalled()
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
