import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createDownloadManager,
  type DownloadManager,
  type ManagerDeps
} from '../../src/main/downloads/manager'
import { controlFileFor } from '../../src/main/engine/engine'
import type { ProbeResult, probeUrl } from '../../src/main/net/probe'
import { defaultSettings } from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import { createFakeEngine, type FakeEngine } from '../helpers/fake-engine'
import { sample } from '../helpers/sample'

const base = 'C:\\dl-base'
const REFUSAL = 'Enter a web address that starts with http, https or ftp'

type ProbeMock = ReturnType<typeof vi.fn<typeof probeUrl>>
type FilesMock = {
  exists: (p: string) => boolean
  remove: ReturnType<typeof vi.fn<(p: string) => Promise<void>>>
  mkdir: ReturnType<typeof vi.fn<(p: string) => Promise<void>>>
}

interface Rig {
  m: DownloadManager
  engine: FakeEngine
  store: Store
  files: FilesMock
  probe: ProbeMock
  onDisk: Set<string>
}

const dirs: string[] = []
const stores: Store[] = []

function okProbe(url: string, over: Partial<Extract<ProbeResult, { ok: true }>> = {}): ProbeResult {
  return {
    ok: true,
    finalUrl: url,
    fileName: decodeURIComponent(new URL(url).pathname.split('/').pop() ?? ''),
    totalBytes: 1000,
    resumable: true,
    mimeType: null,
    validator: '"v1"',
    ...over
  }
}

/** Lets work started by an engine event (which nobody awaits) run to its end. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

async function setup(over: Partial<ManagerDeps> = {}): Promise<Rig> {
  let store = over.store
  if (!store) {
    const dir = mkdtempSync(join(tmpdir(), 'dm-manager-'))
    dirs.push(dir)
    store = openStore(join(dir, 'downloads.db'), defaultSettings(base))
    stores.push(store)
  }
  const engine = (over.engine as FakeEngine | undefined) ?? createFakeEngine()
  const probe =
    (over.probe as ProbeMock | undefined) ?? vi.fn<typeof probeUrl>(async (url) => okProbe(url))
  const onDisk = new Set<string>()
  const files: FilesMock = (over.files as FilesMock | undefined) ?? {
    exists: (p) => onDisk.has(p),
    remove: vi.fn(async () => {}),
    mkdir: vi.fn(async () => {})
  }
  const m = createDownloadManager({
    store,
    engine,
    probe,
    files,
    now: over.now ?? (() => new Date('2026-12-22T10:00:00.000Z')),
    scheduleOpen: over.scheduleOpen
  })
  await m.start()
  return { m, engine, store, files, probe, onDisk }
}

let m: DownloadManager
let engine: FakeEngine
let store: Store
let files: FilesMock
let probe: ProbeMock
let onDisk: Set<string>

beforeEach(async () => {
  ;({ m, engine, store, files, probe, onDisk } = await setup())
})

afterEach(() => {
  vi.useRealTimers()
  for (const s of stores.splice(0)) s.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('adding', () => {
  // Review Focus 4
  it.each([
    '',
    '   ',
    'hello world',
    'javascript:alert(1)',
    'file:///C:/x.txt',
    'magnet:?xt=urn:btih:abc'
  ])('refuses %j and creates no row', async (text) => {
    expect(await m.addUrl(text)).toEqual({ ok: false, message: REFUSAL })
    expect(m.list()).toHaveLength(0)
    expect(probe).not.toHaveBeenCalled()
  })

  it('adds a row in the right folder and starts it', async () => {
    expect((await m.addUrl('https://h/movie.mp4')).ok).toBe(true)
    expect(m.list()[0]).toMatchObject({
      fileName: 'movie.mp4',
      category: 'video',
      status: 'running',
      folder: `${base}\\Video`,
      totalBytes: 1000,
      addedAt: '2026-12-22T10:00:00.000Z'
    })
    expect(engine.started[0]).toMatchObject({
      url: 'https://h/movie.mp4',
      folder: `${base}\\Video`,
      fileName: 'movie.mp4',
      connections: 8
    })
    expect(files.mkdir).toHaveBeenCalledWith(`${base}\\Video`)
  })

  it('accepts an address with spaces around it', async () => {
    expect((await m.addUrl('  https://h/a.zip \n')).ok).toBe(true)
    expect(m.list()[0].url).toBe('https://h/a.zip')
  })

  // Review Focus 3
  it('gives the second copy of the same address a numbered name', async () => {
    await m.addUrl('https://h/a.zip')
    await m.addUrl('https://h/a.zip')
    expect(m.list().map((r) => r.fileName)).toEqual(['a.zip', 'a (1).zip'])
    expect(engine.started.map((s) => s.fileName)).toEqual(['a.zip', 'a (1).zip'])
  })

  it('numbers the name when the file is already on disk', async () => {
    onDisk.add(`${base}\\Archives\\a.zip`)
    await m.addUrl('https://h/a.zip')
    expect(m.list()[0].fileName).toBe('a (1).zip')
  })

  it('reports the probe reason and creates no row', async () => {
    const rig = await setup({
      probe: vi.fn<typeof probeUrl>(async () => ({ ok: false, reason: 'Server answered 404' }))
    })
    expect(await rig.m.addUrl('https://h/x')).toEqual({ ok: false, message: 'Server answered 404' })
    expect(rig.m.list()).toHaveLength(0)
  })

  it('notes when the server cannot resume', async () => {
    const rig = await setup({
      probe: vi.fn<typeof probeUrl>(async (url) =>
        okProbe(url, { resumable: false, validator: null })
      )
    })
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.m.list()[0].note).toBe('Resume not available for this server')
  })

  it('adds an ftp address without a first request', async () => {
    expect((await m.addUrl('ftp://h/pub/my%20song.mp3')).ok).toBe(true)
    expect(probe).not.toHaveBeenCalled()
    expect(m.list()[0]).toMatchObject({
      fileName: 'my song.mp3',
      category: 'music',
      totalBytes: null,
      resumable: null,
      status: 'running'
    })
  })
})

describe('settings', () => {
  it('files a download by the endings and folders set in Settings', async () => {
    const rules = store.getSetting('categoryRules')
    store.setSetting('categoryRules', {
      ...rules,
      video: rules.video.filter((e) => e !== 'mp4'),
      music: [...rules.music, 'mp4']
    })
    store.setSetting('categoryFolders', {
      ...store.getSetting('categoryFolders'),
      music: 'D:\\Tunes'
    })
    await m.addUrl('https://h/a.mp4')
    await m.addUrl('https://h/b.zip')
    expect(m.list()).toMatchObject([
      { fileName: 'a.mp4', category: 'music', folder: 'D:\\Tunes' },
      { fileName: 'b.zip', category: 'archives', folder: `${base}\\Archives` }
    ])
  })
})

describe('settings that change while it runs', () => {
  it('lets a waiting download start when more may run at the same time', async () => {
    store.setSetting('maxSimultaneous', 1)
    await m.addUrl('https://h/a.zip')
    await m.addUrl('https://h/b.zip')
    expect(m.list().map((r) => r.status)).toEqual(['running', 'queued'])
    store.setSetting('maxSimultaneous', 2)
    m.settingsChanged()
    await settle()
    expect(m.list().map((r) => r.status)).toEqual(['running', 'running'])
    expect(engine.started).toHaveLength(2)
  })

  it('uses the number of connections set at the moment a download starts', async () => {
    store.setSetting('connectionsPerDownload', 2)
    await m.addUrl('https://h/a.zip')
    expect(engine.started[0].connections).toBe(2)
  })
})

describe('download later', () => {
  it('a download added for later waits, and the engine is not asked to start it', async () => {
    expect(await m.addUrl('https://h/a.zip', { later: true })).toMatchObject({ ok: true })
    expect(m.list()).toMatchObject([{ later: true, status: 'paused' }])
    expect(store.listDownloads()).toMatchObject([{ later: true, status: 'paused' }])
    expect(engine.started).toHaveLength(0)
  })

  it('starts at once when the schedule window is open', async () => {
    const rig = await setup({ scheduleOpen: () => true })
    await rig.m.addUrl('https://h/a.zip', { later: true })
    expect(rig.m.list()).toMatchObject([{ later: true, status: 'running' }])
    expect(rig.engine.started).toHaveLength(1)
  })

  it('Retry starts a failed "later" download by hand, so the mark comes off', async () => {
    const rig = await setup({ scheduleOpen: () => true })
    await rig.m.addUrl('https://h/a.zip', { later: true })
    rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
    expect(rig.m.list()).toMatchObject([{ later: true, status: 'failed' }])

    await rig.m.retry([rig.m.list()[0].id])
    expect(rig.m.list()).toMatchObject([{ later: false, status: 'running' }])
    // Started by hand, so the schedule's stop time leaves it running.
    await rig.m.pauseLater()
    expect(rig.m.list()).toMatchObject([{ status: 'running' }])
  })

  it('marking a running download pauses it while the window is closed', async () => {
    await m.addUrl('https://h/a.zip')
    await m.setLater([m.list()[0].id], true)
    expect(m.list()).toMatchObject([{ later: true, status: 'paused' }])
    expect(engine.calls).toContain('pause:job-1')
  })

  it('marking a running download leaves it running while the window is open', async () => {
    const rig = await setup({ scheduleOpen: () => true })
    await rig.m.addUrl('https://h/a.zip')
    await rig.m.setLater([rig.m.list()[0].id], true)
    expect(rig.m.list()).toMatchObject([{ later: true, status: 'running' }])
    expect(rig.engine.calls).not.toContain('pause:job-1')
  })

  it('marking a queued download takes it out of the queue', async () => {
    store.setSetting('maxSimultaneous', 1)
    await m.addUrl('https://h/a.zip')
    await m.addUrl('https://h/b.zip')
    await m.setLater([m.list()[1].id], true)
    expect(m.list().map((r) => [r.later, r.status])).toEqual([
      [false, 'running'],
      [true, 'paused']
    ])
  })

  it('marking a failed download makes it wait for the schedule, without its error', async () => {
    await m.addUrl('https://h/a.zip')
    engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Server error' })
    await m.setLater([m.list()[0].id], true)
    expect(m.list()).toMatchObject([{ later: true, status: 'paused', error: null }])
  })

  it('marking a paused or failed download starts it when the window is open', async () => {
    const rig = await setup({ scheduleOpen: () => true })
    await rig.m.addUrl('https://h/a.zip')
    await rig.m.addUrl('https://h/b.zip')
    const [a, b] = rig.m.list()
    await rig.m.pause([a.id])
    rig.engine.emit({ type: 'failed', jobId: 'job-2', reason: 'Server error' })
    await rig.m.setLater([a.id, b.id], true)
    expect(rig.m.list()).toMatchObject([
      { later: true, status: 'running' },
      { later: true, status: 'running', error: null }
    ])
  })

  it('a finished download ignores the mark', async () => {
    await m.addUrl('https://h/a.zip')
    engine.emit({ type: 'done', jobId: 'job-1', filePath: `${base}\\Archives\\a.zip` })
    await m.setLater([m.list()[0].id], true)
    expect(m.list()).toMatchObject([{ later: false, status: 'done' }])
  })

  it('taking the mark off leaves the download as it is', async () => {
    await m.addUrl('https://h/a.zip', { later: true })
    await m.setLater([m.list()[0].id], false)
    expect(m.list()).toMatchObject([{ later: false, status: 'paused' }])
    expect(store.listDownloads()).toMatchObject([{ later: false }])
  })

  it('resume by hand starts a waiting download now and takes the mark off', async () => {
    await m.addUrl('https://h/a.zip', { later: true })
    await m.resume([m.list()[0].id])
    expect(m.list()).toMatchObject([{ later: false, status: 'running' }])
  })

  it('the start time starts waiting downloads that carry the mark, and keeps the mark', async () => {
    await m.addUrl('https://h/a.zip', { later: true })
    await m.addUrl('https://h/b.zip')
    await m.pause([m.list()[1].id])
    await m.startLater()
    expect(m.list().map((r) => [r.later, r.status])).toEqual([
      [true, 'running'],
      [false, 'paused']
    ])
  })

  it('the stop time pauses marked downloads that run or wait in the queue, and no others', async () => {
    const rig = await setup({ scheduleOpen: () => true })
    rig.store.setSetting('maxSimultaneous', 2)
    await rig.m.addUrl('https://h/a.zip', { later: true })
    await rig.m.addUrl('https://h/b.zip')
    await rig.m.addUrl('https://h/c.zip', { later: true })
    expect(rig.m.list().map((r) => r.status)).toEqual(['running', 'running', 'queued'])
    await rig.m.pauseLater()
    expect(rig.m.list().map((r) => [r.later, r.status])).toEqual([
      [true, 'paused'],
      [false, 'running'],
      [true, 'paused']
    ])
    expect(rig.engine.calls.filter((c) => c.startsWith('pause:'))).toEqual(['pause:job-1'])
  })

  it('a marked download that ran when the app closed waits again if the window has closed since', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dm-manager-'))
    dirs.push(dir)
    const kept = openStore(join(dir, 'downloads.db'), defaultSettings(base))
    stores.push(kept)
    kept.insertDownload(sample({ fileName: 'a.zip', later: true, status: 'running' }))
    kept.insertDownload(sample({ fileName: 'b.zip', later: true, status: 'queued' }))
    kept.insertDownload(sample({ fileName: 'c.zip', status: 'running' }))
    const rig = await setup({ store: kept })
    expect(rig.m.list().map((r) => r.status)).toEqual(['paused', 'paused', 'running'])
    expect(rig.engine.started.map((s) => s.fileName)).toEqual(['c.zip'])
  })

  it('a marked download that ran when the app closed carries on if the window is still open', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dm-manager-'))
    dirs.push(dir)
    const kept = openStore(join(dir, 'downloads.db'), defaultSettings(base))
    stores.push(kept)
    kept.insertDownload(sample({ fileName: 'a.zip', later: true, status: 'running' }))
    const rig = await setup({ store: kept, scheduleOpen: () => true })
    expect(rig.m.list()).toMatchObject([{ later: true, status: 'running' }])
  })
})

describe('queue', () => {
  it('runs three at a time and starts the next when one finishes', async () => {
    for (const n of [1, 2, 3, 4, 5]) await m.addUrl(`https://h/${n}.zip`)
    expect(m.list().map((r) => r.status)).toEqual([
      'running',
      'running',
      'running',
      'queued',
      'queued'
    ])
    engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    expect(m.list().map((r) => r.status)).toEqual([
      'done',
      'running',
      'running',
      'running',
      'queued'
    ])
  })

  it('pause frees a slot, and resume waits for one', async () => {
    for (const n of [1, 2, 3, 4]) await m.addUrl(`https://h/${n}.zip`)
    const first = m.list()[0].id
    await m.pause([first])
    expect(engine.calls).toContain('pause:job-1')
    expect(m.list().map((r) => r.status)).toEqual(['paused', 'running', 'running', 'running'])
    await m.resume([first])
    expect(m.list()[0].status).toBe('queued')
    engine.emit({ type: 'done', jobId: 'job-2', filePath: 'x' })
    expect(m.list()[0].status).toBe('running')
    await settle()
    expect(engine.calls).toContain('resume:job-1')
  })

  it('pausing a queued row keeps it out of the queue', async () => {
    for (const n of [1, 2, 3, 4]) await m.addUrl(`https://h/${n}.zip`)
    const last = m.list()[3].id
    await m.pause([last])
    engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    await settle()
    expect(m.list().map((r) => r.status)).toEqual(['done', 'running', 'running', 'paused'])
    expect(engine.started).toHaveLength(3)
  })

  it('starts nothing while the engine is down', async () => {
    engine.emit({ type: 'status', status: 'down' })
    await m.addUrl('https://h/a.zip')
    expect(m.list()[0].status).toBe('queued')
    expect(engine.started).toHaveLength(0)
  })

  it('starts waiting rows when the engine becomes ready', async () => {
    engine.emit({ type: 'status', status: 'down' })
    await m.addUrl('https://h/a.zip')
    engine.emit({ type: 'status', status: 'ready' })
    await settle()
    expect(m.list()[0].status).toBe('running')
    expect(engine.started).toHaveLength(1)
  })

  it('requeues running rows when the engine restarts', async () => {
    await m.addUrl('https://h/a.zip')
    engine.emit({ type: 'restarted' })
    expect(m.list()[0].status).toBe('running')
    await settle()
    expect(engine.started).toHaveLength(2)
    expect(m.list()[0].engineJobId).toBe('job-2')
  })

  it('puts a row back in the queue when the engine dies before it could start', async () => {
    const dying = createFakeEngine()
    dying.start = async () => {
      dying.emit({ type: 'status', status: 'restarting' })
      throw new Error('Download engine is not running')
    }
    const rig = await setup({ engine: dying })
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.m.list()[0]).toMatchObject({ status: 'queued', error: null })
  })
})

describe('progress and results', () => {
  it('records progress, then the size and finish time when done', async () => {
    await m.addUrl('https://h/a.zip')
    engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 400,
      totalBytes: 1000,
      speedBps: 50,
      connections: 4
    })
    expect(m.list()[0]).toMatchObject({ doneBytes: 400, speedBps: 50, connections: 4 })
    engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    expect(m.list()[0]).toMatchObject({
      status: 'done',
      doneBytes: 1000,
      speedBps: 0,
      connections: 0,
      finishedAt: '2026-12-22T10:00:00.000Z',
      engineJobId: null
    })
    expect(store.getDownload(m.list()[0].id)).toMatchObject({ status: 'done', doneBytes: 1000 })
  })

  // Review Focus 2
  it('keeps the bytes received as the size of a file that never announced one', async () => {
    const rig = await setup({
      probe: vi.fn<typeof probeUrl>(async (url) =>
        okProbe(url, { totalBytes: null, resumable: false, validator: null })
      )
    })
    await rig.m.addUrl('https://h/stream')
    rig.engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 777,
      totalBytes: null,
      speedBps: 0,
      connections: 0
    })
    rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    expect(rig.m.list()[0]).toMatchObject({ status: 'done', totalBytes: null, doneBytes: 777 })
  })

  it('marks a failed row with the reason, and retry runs it again', async () => {
    await m.addUrl('https://h/a.zip')
    engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
    expect(m.list()[0]).toMatchObject({ status: 'failed', error: 'Network problem' })
    await m.retry([m.list()[0].id])
    expect(m.list()[0]).toMatchObject({ status: 'running', error: null })
    expect(engine.started).toHaveLength(2)
  })

  it('marks a row failed when the engine refuses to start it', async () => {
    const refusing = createFakeEngine()
    refusing.start = async () => {
      throw new Error('No space left')
    }
    const rig = await setup({ engine: refusing })
    await rig.m.addUrl('https://h/a.zip')
    expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: 'No space left' })
  })

  it('saves progress to the store at most every 5 seconds per row', async () => {
    let clock = Date.parse('2026-12-22T10:00:00.000Z')
    const rig = await setup({ now: () => new Date(clock) })
    await rig.m.addUrl('https://h/a.zip')
    const id = rig.m.list()[0].id
    const progress = (doneBytes: number): void =>
      rig.engine.emit({
        type: 'progress',
        jobId: 'job-1',
        doneBytes,
        totalBytes: 1000,
        speedBps: 1,
        connections: 1
      })
    progress(100)
    expect(rig.store.getDownload(id)!.doneBytes).toBe(100)
    clock += 2000
    progress(200)
    expect(rig.store.getDownload(id)!.doneBytes).toBe(100)
    clock += 4000
    progress(300)
    expect(rig.store.getDownload(id)!.doneBytes).toBe(300)
  })
})

describe('resume, restart and relaunch', () => {
  it('restarts from zero when the file changed on the server', async () => {
    await m.addUrl('https://h/a.zip')
    const row = m.list()[0]
    engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 400,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
    await m.pause([row.id])
    probe.mockResolvedValue(okProbe(row.url, { validator: '"v2"' }))
    await m.resume([row.id])
    const full = `${row.folder}\\a.zip`
    expect(engine.calls).toContain('cancel:job-1')
    expect(engine.started).toHaveLength(2)
    expect(files.remove).toHaveBeenCalledWith(full)
    expect(files.remove).toHaveBeenCalledWith(controlFileFor(full))
    expect(m.list()[0]).toMatchObject({
      doneBytes: 0,
      status: 'running',
      validator: '"v2"',
      note: 'File changed on server, restarted from zero'
    })
  })

  it('continues where it was when the file has not changed', async () => {
    await m.addUrl('https://h/a.zip')
    const row = m.list()[0]
    engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 400,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
    await m.pause([row.id])
    await m.resume([row.id])
    expect(engine.calls).toContain('resume:job-1')
    expect(engine.started).toHaveLength(1)
    expect(files.remove).not.toHaveBeenCalled()
    expect(m.list()[0]).toMatchObject({ doneBytes: 400, status: 'running', note: null })
  })

  it('after a relaunch, running rows queue up and start again', async () => {
    const first = await setup()
    first.store.insertDownload(sample({ status: 'running', engineJobId: 'old-1' }))
    first.store.insertDownload(sample({ status: 'paused', engineJobId: 'old-2' }))
    first.store.insertDownload(sample({ status: 'done' }))
    const again = await setup({ store: first.store })
    expect(again.m.list().map((r) => r.status)).toEqual(['running', 'paused', 'done'])
    expect(again.m.list().map((r) => r.engineJobId)).toEqual(['job-1', null, null])
    expect(again.engine.started).toHaveLength(1)
  })

  it('restart deletes the partial file and begins from zero', async () => {
    await m.addUrl('https://h/a.zip')
    const row = m.list()[0]
    engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 400,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
    await m.restart([row.id])
    expect(engine.calls).toContain('cancel:job-1')
    expect(files.remove).toHaveBeenCalledWith(`${row.folder}\\a.zip`)
    expect(files.remove).toHaveBeenCalledWith(controlFileFor(`${row.folder}\\a.zip`))
    expect(m.list()[0]).toMatchObject({ doneBytes: 0, status: 'running' })
    expect(engine.started).toHaveLength(2)
  })
})

describe('removing', () => {
  it('remove deletes files only when asked', async () => {
    await m.addUrl('https://h/a.zip')
    await m.addUrl('https://h/b.zip')
    const [a, b] = m.list()
    await m.remove([a.id], false)
    expect(files.remove).not.toHaveBeenCalled()
    expect(engine.calls).toContain('cancel:job-1')
    await m.remove([b.id], true)
    expect(files.remove).toHaveBeenCalledWith(`${b.folder}\\b.zip`)
    expect(files.remove).toHaveBeenCalledWith(controlFileFor(`${b.folder}\\b.zip`))
    expect(m.list()).toHaveLength(0)
    expect(store.listDownloads()).toHaveLength(0)
  })

  it('removing a running row lets the next one start', async () => {
    for (const n of [1, 2, 3, 4]) await m.addUrl(`https://h/${n}.zip`)
    await m.remove([m.list()[0].id], false)
    await settle()
    expect(m.list().map((r) => r.status)).toEqual(['running', 'running', 'running'])
    expect(engine.started).toHaveLength(4)
  })

  it('clearFinished removes done rows and no files', async () => {
    await m.addUrl('https://h/a.zip')
    await m.addUrl('https://h/b.zip')
    engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    expect(m.clearFinished()).toBe(1)
    expect(m.list().map((r) => r.fileName)).toEqual(['b.zip'])
    expect(files.remove).not.toHaveBeenCalled()
  })
})

describe('telling listeners', () => {
  it('tells listeners at once on a status change', async () => {
    await m.addUrl('https://h/a.zip')
    const seen = vi.fn()
    m.onChanged(seen)
    await m.pause([m.list()[0].id])
    expect(seen).toHaveBeenCalledTimes(1)
    expect(seen.mock.calls[0][0][0].status).toBe('paused')
  })

  it('tells listeners about progress at most every 500 ms', async () => {
    await m.addUrl('https://h/a.zip')
    vi.useFakeTimers()
    const seen = vi.fn()
    m.onChanged(seen)
    for (const doneBytes of [100, 200, 300]) {
      engine.emit({
        type: 'progress',
        jobId: 'job-1',
        doneBytes,
        totalBytes: 1000,
        speedBps: 1,
        connections: 1
      })
    }
    expect(seen).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(seen.mock.calls[0][0][0].doneBytes).toBe(300)
  })

  it('stops telling a listener that has unsubscribed', async () => {
    const seen = vi.fn()
    const off = m.onChanged(seen)
    off()
    await m.addUrl('https://h/a.zip')
    expect(seen).not.toHaveBeenCalled()
  })
})

describe('found in review', () => {
  function progress(jobId: string, doneBytes: number): void {
    engine.emit({
      type: 'progress',
      jobId,
      doneBytes,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
  }

  it('starts each waiting row once when the engine is ready before start() runs', async () => {
    const first = await setup()
    for (const n of [1, 2, 3, 4, 5]) {
      first.store.insertDownload(sample({ fileName: `${n}.zip`, url: `https://h/${n}.zip` }))
    }
    // As in the app: the manager is created, the engine reports ready, then start() runs.
    const late = createFakeEngine()
    late.emit({ type: 'status', status: 'down' })
    const again = createDownloadManager({
      store: first.store,
      engine: late,
      probe: first.probe,
      files: first.files,
      now: () => new Date('2026-12-22T10:00:00.000Z')
    })
    late.emit({ type: 'status', status: 'ready' })
    await again.start()
    await settle()
    expect(late.calls).toEqual(['start:job-1', 'start:job-2', 'start:job-3'])
    expect(again.list().map((r) => r.status)).toEqual([
      'running',
      'running',
      'running',
      'queued',
      'queued'
    ])
  })

  it("does not give a finished row's name to a new download", async () => {
    probe.mockImplementation(async (url) => okProbe(url, { fileName: 'download.pdf' }))
    await m.addUrl('https://one.example/get?id=1')
    engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    // The finished file was moved away by hand: nothing is on disk under that name now.
    await m.addUrl('https://two.example/get?id=2')
    expect(m.list().map((r) => r.fileName)).toEqual(['download.pdf', 'download (1).pdf'])
  })

  it('starts again from zero after a pause when the server cannot resume', async () => {
    probe.mockImplementation(async (url) => okProbe(url, { resumable: false, validator: null }))
    await m.addUrl('https://h/a.zip')
    const row = m.list()[0]
    progress('job-1', 400)
    await m.pause([row.id])
    await m.resume([row.id])
    expect(engine.calls).toEqual(['start:job-1', 'pause:job-1', 'cancel:job-1', 'start:job-2'])
    expect(files.remove).toHaveBeenCalledWith(`${row.folder}\\a.zip`)
    expect(m.list()[0]).toMatchObject({
      status: 'running',
      doneBytes: 0,
      note: 'Resume not available for this server'
    })
  })

  it('retry starts from zero when the server cannot resume', async () => {
    probe.mockImplementation(async (url) => okProbe(url, { resumable: false, validator: null }))
    await m.addUrl('https://h/a.zip')
    const row = m.list()[0]
    progress('job-1', 400)
    engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
    await m.retry([row.id])
    expect(files.remove).toHaveBeenCalledWith(`${row.folder}\\a.zip`)
    expect(m.list()[0]).toMatchObject({ status: 'running', doneBytes: 0 })
    expect(engine.started[1]).toMatchObject({ fileName: 'a.zip', continuePartial: false })
  })

  it('asks the engine to continue only a partial file of its own', async () => {
    const first = await setup()
    first.store.insertDownload(sample({ status: 'running', doneBytes: 400 }))
    first.store.insertDownload(sample({ fileName: 'b.zip', url: 'https://h/b.zip' }))
    const again = await setup({ store: first.store })
    expect(again.engine.started.map((s) => s.continuePartial)).toEqual([true, false])
  })

  it('takes a new name when another file appeared under its name while it waited', async () => {
    for (const name of ['a', 'b', 'c', 'd']) await m.addUrl(`https://h/${name}.zip`)
    const waiting = m.list()[3]
    expect(waiting.status).toBe('queued')
    // Something else saved a file under the waiting row's name.
    onDisk.add(`${waiting.folder}\\d.zip`)
    engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    await settle()
    expect(engine.started[3]).toMatchObject({ fileName: 'd (1).zip', continuePartial: false })
    expect(m.list()[3]).toMatchObject({ fileName: 'd (1).zip', status: 'running' })
    expect(files.remove).not.toHaveBeenCalled()
  })

  it('starts again when the download finishes while a restart waits its turn', async () => {
    await m.addUrl('https://h/a.zip')
    const row = m.list()[0]
    let release = (): void => {}
    // The engine takes a moment to pause.
    engine.pause = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
    void m.pause([row.id])
    await Promise.resolve()
    const restarting = m.restart([row.id])
    // The last bytes land before the pause takes hold.
    engine.emit({ type: 'done', jobId: 'job-1', filePath: `${row.folder}\\a.zip` })
    release()
    await restarting
    await settle()
    expect(m.list()[0]).toMatchObject({ status: 'running', doneBytes: 0, finishedAt: null })
    expect(engine.started).toHaveLength(2)
    expect(engine.calls.filter((c) => c.startsWith('resume:'))).toEqual([])
  })
})
