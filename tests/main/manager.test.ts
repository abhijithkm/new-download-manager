import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createDownloadManager,
  type CapturedDownload,
  type DownloadManager,
  type ManagerDeps,
  type NewTorrent,
  type TorrentLayout,
  type TorrentRow
} from '../../src/main/downloads/manager'
import { JobRefused } from '../../src/main/engine/engine'
import type { ProbeResult, probeUrl } from '../../src/main/net/probe'
import { defaultSettings } from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import type { SiteCookie } from '../../src/shared/capture'
import type { AddResult, DownloadRow, NewDownload } from '../../src/shared/types'
import { createFakeEngine, type FakeEngine } from '../helpers/fake-engine'
import { sample } from '../helpers/sample'

const base = 'C:\\dl-base'
const REFUSAL = 'Enter a web address that starts with http, https or ftp, or a magnet link'
const FILE_KEPT = 'Could not delete the old file. Close it and try again.'
const FILES_KEPT = 'Could not delete the old files. Close them and try again.'

type ProbeMock = ReturnType<typeof vi.fn<typeof probeUrl>>
type MarkFromInternet = NonNullable<ManagerDeps['files']['markFromInternet']>
type FilesMock = {
  exists: (p: string) => boolean
  remove: ReturnType<typeof vi.fn<(p: string) => Promise<void>>>
  mkdir: ReturnType<typeof vi.fn<(p: string) => Promise<void>>>
  markFromInternet: ReturnType<typeof vi.fn<MarkFromInternet>>
  prune?: ReturnType<typeof vi.fn<(folder: string) => Promise<void>>>
}

interface Rig {
  m: DownloadManager
  engine: FakeEngine
  store: Store
  files: FilesMock
  probe: ProbeMock
  onDisk: Set<string>
  /** How long each wait between two tries to reach a server was to take. None really waits. */
  waits: number[]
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

/** What Node says of a file that another program has open. */
function inUse(): Error {
  const code = 'EBUSY'
  return Object.assign(new Error(`${code}: resource busy or locked, unlink 'x'`), { code })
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
  const engines = (over.engines as FakeEngine[] | undefined) ?? [createFakeEngine()]
  const engine = engines[0]
  const probe =
    (over.probe as ProbeMock | undefined) ?? vi.fn<typeof probeUrl>(async (url) => okProbe(url))
  const onDisk = new Set<string>()
  const files: FilesMock = (over.files as FilesMock | undefined) ?? {
    exists: (p) => onDisk.has(p),
    remove: vi.fn(async () => {}),
    mkdir: vi.fn(async () => {}),
    markFromInternet: vi.fn<MarkFromInternet>(async () => {})
  }
  const waits: number[] = []
  const m = createDownloadManager({
    store,
    engines,
    probe,
    files,
    now: over.now ?? (() => new Date('2026-12-22T10:00:00.000Z')),
    scheduleOpen: over.scheduleOpen,
    secrets: over.secrets,
    offerFor: over.offerFor,
    torrents: over.torrents,
    wait:
      over.wait ??
      (async (ms) => {
        waits.push(ms)
      })
  })
  await m.start()
  return { m, engine, store, files, probe, onDisk, waits }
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

  it('files one in the folder chosen for it, and the next one by its type again', async () => {
    await m.addUrl('https://h/movie.mp4', { folder: 'D:\\Tonight' })
    await m.addUrl('https://h/movie.mp4', { folder: 'D:\\Tonight' })
    await m.addUrl('https://h/movie.mp4')
    expect(m.list()).toMatchObject([
      { category: 'video', folder: 'D:\\Tonight', fileName: 'movie.mp4' },
      { category: 'video', folder: 'D:\\Tonight', fileName: 'movie (1).mp4' },
      { category: 'video', folder: `${base}\\Video`, fileName: 'movie.mp4' }
    ])
    expect(engine.started[0].folder).toBe('D:\\Tonight')
    expect(files.mkdir).toHaveBeenCalledWith('D:\\Tonight')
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

  it('knows no source page for a download added by hand', async () => {
    await m.addUrl('https://h/a.zip')
    expect(m.list()[0].sourcePage).toBeNull()
    expect(engine.started[0].headers).toEqual({})
  })
})

describe('handed over by the browser', () => {
  const D: CapturedDownload = {
    url: 'https://cdn.test/files/a.zip',
    sourcePage: 'https://page.test/dl',
    cookie: 'sid=1',
    userAgent: 'UA/1',
    expect: { totalBytes: 1000, mime: 'application/zip', fileName: 'a.zip' }
  }
  const TOLD = { totalBytes: 1000, mime: 'application/zip', fileName: 'a.zip' }
  const secrets: NonNullable<ManagerDeps['secrets']> = {
    seal: (plain) => 'sealed:' + plain.length,
    open: (sealed) => (sealed === 'sealed:5' ? 'sid=1' : null)
  }
  /** What the file's site is sent. Of a page on another site only the site, as a browser does. */
  const SENT = { Referer: 'https://page.test/', 'User-Agent': 'UA/1', Cookie: 'sid=1' }
  const NO_COOKIE = { Referer: 'https://page.test/', 'User-Agent': 'UA/1' }
  const DIFFERENT = 'Server answered with a different file'
  const UNUSABLE = 'The browser sent an address this app cannot use'

  let rig: Rig

  beforeEach(async () => {
    rig = await setup({ secrets })
  })

  /** A rig whose server gives this as its first answer. */
  function answering(over: Partial<Extract<ProbeResult, { ok: true }>>): Promise<Rig> {
    return setup({ secrets, probe: vi.fn<typeof probeUrl>(async (url) => okProbe(url, over)) })
  }

  it('asks the server as the browser did, and does not wait long for the answer', async () => {
    await rig.m.addCaptured(D)
    expect(rig.probe).toHaveBeenCalledTimes(1)
    expect(rig.probe).toHaveBeenCalledWith('https://cdn.test/files/a.zip', SENT, 6000)
  })

  it('adds a row that knows its page, and starts it with the cookie', async () => {
    const result = await rig.m.addCaptured(D)
    const row = rig.m.list()[0]
    expect(result).toEqual({ ok: true, id: row.id })
    expect(row).toMatchObject({
      url: 'https://cdn.test/files/a.zip',
      sourcePage: 'https://page.test/dl',
      fileName: 'a.zip',
      folder: `${base}\\Archives`,
      totalBytes: 1000,
      resumable: true,
      validator: '"v1"',
      status: 'running',
      later: false
    })
    expect(rig.engine.started[0]).toMatchObject({ url: 'https://cdn.test/files/a.zip' })
    expect(rig.engine.started[0].headers).toEqual(SENT)
  })

  it('stores the cookie sealed', async () => {
    await rig.m.addCaptured(D)
    expect(rig.store.listDownloads()[0].headers).toEqual({ ...SENT, Cookie: 'sealed:5' })
  })

  it('stores the cookie as it is when it has nothing to seal it with', async () => {
    await m.addCaptured(D)
    expect(store.listDownloads()[0].headers).toEqual(SENT)
    expect(engine.started[0].headers).toEqual(SENT)
  })

  it('takes the address the server answered from', async () => {
    const r = await answering({ finalUrl: 'https://cdn.test/real/a.zip' })
    await r.m.addCaptured(D)
    expect(r.m.list()[0].url).toBe('https://cdn.test/real/a.zip')
    expect(r.engine.started[0]).toMatchObject({ url: 'https://cdn.test/real/a.zip' })
    expect(r.engine.started[0].headers).toEqual(SENT)
  })

  it('keeps the cookie away from a file that turns out to be on another site', async () => {
    const r = await answering({ finalUrl: 'https://other.test/a.zip' })
    await r.m.addCaptured(D)
    expect(r.store.listDownloads()[0]).toMatchObject({ url: 'https://other.test/a.zip' })
    expect(r.store.listDownloads()[0].headers).toEqual(NO_COOKIE)
    expect(r.engine.started[0].headers).toEqual(NO_COOKIE)
  })

  it.each<[string, Partial<CapturedDownload>, Record<string, string>]>([
    ['no cookie', { cookie: '' }, NO_COOKIE],
    ['no page', { sourcePage: null }, { 'User-Agent': 'UA/1', Cookie: 'sid=1' }],
    ['no browser name', { userAgent: '' }, { Referer: 'https://page.test/', Cookie: 'sid=1' }]
  ])('sends %s when it was given none', async (_name, over, headers) => {
    await rig.m.addCaptured({ ...D, ...over })
    expect(rig.probe).toHaveBeenCalledWith(D.url, headers, 6000)
    expect(rig.engine.started[0].headers).toEqual(headers)
  })

  it('keeps its page without a name and password', async () => {
    await rig.m.addCaptured({ ...D, sourcePage: 'https://me:secret@page.test/dl' })
    expect(rig.m.list()[0].sourcePage).toBe('https://page.test/dl')
    expect(rig.store.listDownloads()[0].sourcePage).toBe('https://page.test/dl')
  })

  it('keeps no page that is not a web address', async () => {
    await rig.m.addCaptured({ ...D, sourcePage: 'javascript:alert(1)' })
    expect(rig.m.list()[0].sourcePage).toBeNull()
    expect(rig.engine.started[0].headers).toEqual({ 'User-Agent': 'UA/1', Cookie: 'sid=1' })
  })

  describe('the page it names to the server', () => {
    it.each<[string, string, string, string | undefined]>([
      [
        'is the whole address inside one site, without the part after #',
        'https://cdn.test/list?x=1#top',
        'https://cdn.test/files/a.zip',
        'https://cdn.test/list?x=1'
      ],
      [
        'never holds a name and password',
        'https://me:secret@cdn.test/list',
        'https://cdn.test/files/a.zip',
        'https://cdn.test/list'
      ],
      [
        'is only the site for a file on another site',
        'https://page.test/private?token=5',
        'https://cdn.test/files/a.zip',
        'https://page.test/'
      ],
      [
        'is only the site from plain http to https',
        'http://page.test/dl',
        'https://cdn.test/files/a.zip',
        'http://page.test/'
      ],
      [
        'is left out from https to plain http',
        'https://page.test/dl',
        'http://cdn.test/files/a.zip',
        undefined
      ]
    ])('%s', async (_name, sourcePage, url, referer) => {
      await rig.m.addCaptured({ ...D, sourcePage, url })
      expect(rig.probe.mock.calls[0][1].Referer).toBe(referer)
      expect(rig.engine.started[0].headers.Referer).toBe(referer)
    })

    describe('when something else than the page asked for the file', () => {
      const CLIP: CapturedDownload = {
        url: 'https://cdn.test/v/clip.mp4',
        sourcePage: 'https://blog.test/post',
        cookie: '',
        userAgent: 'UA 1'
      }

      it.each<[string, string | null | undefined, string | undefined]>([
        ['is that one', 'https://embed.test/p/1', 'https://embed.test/'],
        ['is whole when that one is on the site of the file', CLIP.url + '?p', CLIP.url + '?p'],
        ['is the page when none is told', undefined, 'https://blog.test/'],
        ['is the page when it is not known', null, 'https://blog.test/'],
        ['is left out when that one is no web address', 'about:blank', undefined]
      ])('%s', async (_name, referrer, referer) => {
        await rig.m.addCaptured({ ...CLIP, referrer })
        expect(rig.probe.mock.calls[0][1].Referer).toBe(referer)
        expect(rig.engine.started[0].headers.Referer).toBe(referer)
        expect(rig.m.list()[0].sourcePage).toBe('https://blog.test/post')
      })
    })

    it('is worked out again for the address the file is really at', async () => {
      const r = await answering({ finalUrl: 'https://other.test/a.zip' })
      await r.m.addCaptured({ ...D, sourcePage: 'https://cdn.test/list' })
      expect(r.probe.mock.calls[0][1].Referer).toBe('https://cdn.test/list')
      expect(r.engine.started[0].headers.Referer).toBe('https://cdn.test/')
      expect(r.m.list()[0].sourcePage).toBe('https://cdn.test/list')
    })
  })

  it('leaves out a stored cookie that cannot be opened', async () => {
    await rig.m.addCaptured({ ...D, cookie: 'sid=12' })
    expect(rig.store.listDownloads()[0].headers.Cookie).toBe('sealed:6')
    expect(rig.engine.started[0].headers).toEqual(NO_COOKIE)
  })

  it('opens the cookie again for the request made before a partial file is continued', async () => {
    await rig.m.addCaptured(D)
    const row = rig.m.list()[0]
    rig.engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 400,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
    await rig.m.pause([row.id])
    await rig.m.resume([row.id])
    expect(rig.probe).toHaveBeenCalledTimes(2)
    expect(rig.probe).toHaveBeenLastCalledWith(row.url, SENT)
  })

  it('still has the cookie for the engine after the app has been closed and opened', async () => {
    await rig.m.addCaptured({ ...D, later: true })
    const again = await setup({ store: rig.store, secrets })
    await again.m.resume([again.m.list()[0].id])
    expect(again.engine.started[0].headers).toEqual(SENT)
  })

  it('reports why the server refused, and adds no row', async () => {
    const r = await setup({
      secrets,
      probe: vi.fn<typeof probeUrl>(async () => ({ ok: false, reason: 'Server answered 403' }))
    })
    expect(await r.m.addCaptured(D)).toEqual({ ok: false, message: 'Server answered 403' })
    expect(r.m.list()).toHaveLength(0)
  })

  it.each([
    'ftp://cdn.test/a.zip',
    'file:///C:/a.zip',
    'javascript:alert(1)',
    'not an address',
    ''
  ])('refuses the address %j without asking any server', async (url) => {
    expect(await rig.m.addCaptured({ ...D, url })).toEqual({ ok: false, message: UNUSABLE })
    expect(rig.probe).not.toHaveBeenCalled()
    expect(rig.m.list()).toHaveLength(0)
  })

  describe('is the file the browser was told about', () => {
    it('or is refused: another size', async () => {
      const r = await answering({ totalBytes: 2000 })
      expect(await r.m.addCaptured(D)).toEqual({ ok: false, message: DIFFERENT })
      expect(r.m.list()).toHaveLength(0)
      expect(r.store.listDownloads()).toHaveLength(0)
      expect(r.engine.started).toHaveLength(0)
    })

    it.each(['text/html', 'text/plain', 'application/json', 'application/xml'])(
      'or is refused: an answer of type %s in place of a zip file',
      async (mimeType) => {
        const r = await answering({ mimeType })
        expect(await r.m.addCaptured(D)).toEqual({ ok: false, message: DIFFERENT })
        expect(r.m.list()).toHaveLength(0)
      }
    )

    it('or is refused: a page in place of a file when neither side knows a size', async () => {
      const r = await answering({ mimeType: 'text/html', totalBytes: null })
      const told = { ...TOLD, totalBytes: null }
      expect(await r.m.addCaptured({ ...D, expect: told })).toEqual({
        ok: false,
        message: DIFFERENT
      })
    })

    it('or is refused: a page when the browser knew no type', async () => {
      const r = await answering({ mimeType: 'text/html' })
      const told = { ...TOLD, mime: null }
      expect(await r.m.addCaptured({ ...D, expect: told })).toEqual({
        ok: false,
        message: DIFFERENT
      })
    })

    it.each(['text/plain', 'Text/Plain; charset=utf-8'])(
      'a text file that the browser saw as %s is taken',
      async (mime) => {
        const r = await answering({ mimeType: 'text/plain' })
        const told = { totalBytes: 1000, mime, fileName: 'a.txt' }
        expect(await r.m.addCaptured({ ...D, expect: told })).toMatchObject({ ok: true })
      }
    )

    it('a file of another type that is not text is taken', async () => {
      const r = await answering({ mimeType: 'application/octet-stream' })
      expect(await r.m.addCaptured(D)).toMatchObject({ ok: true })
    })

    it('any size is taken when the browser knew none', async () => {
      const r = await answering({ totalBytes: 2000 })
      const told = { ...TOLD, totalBytes: null }
      expect(await r.m.addCaptured({ ...D, expect: told })).toMatchObject({ ok: true })
      expect(r.m.list()[0].totalBytes).toBe(2000)
    })

    it('a file whose size the server does not say is taken', async () => {
      const r = await answering({ totalBytes: null })
      expect(await r.m.addCaptured(D)).toMatchObject({ ok: true })
      expect(r.m.list()[0].totalBytes).toBeNull()
    })

    it('whatever the server answers is taken when the browser told nothing', async () => {
      const r = await answering({ totalBytes: 2000, mimeType: 'text/html' })
      expect(await r.m.addCaptured({ ...D, expect: undefined })).toMatchObject({ ok: true })
    })
  })

  describe('its name', () => {
    it('comes from the browser when the server gives one without an ending', async () => {
      const r = await answering({ fileName: 'get' })
      await r.m.addCaptured({ ...D, expect: { ...TOLD, fileName: 'get.zip' } })
      expect(r.m.list()[0]).toMatchObject({ fileName: 'get.zip', folder: `${base}\\Archives` })
    })

    it("stays the server's when that has an ending", async () => {
      const r = await answering({ fileName: 'real.zip' })
      await r.m.addCaptured({ ...D, expect: { ...TOLD, fileName: 'other.rar' } })
      expect(r.m.list()[0].fileName).toBe('real.zip')
    })

    it("stays the server's when the browser has no ending for it either", async () => {
      const r = await answering({ fileName: 'get' })
      await r.m.addCaptured({ ...D, expect: { ...TOLD, fileName: 'file' } })
      expect(r.m.list()[0].fileName).toBe('get')
    })

    it('never leaves its folder, whatever the browser calls it', async () => {
      const r = await answering({ fileName: 'get' })
      await r.m.addCaptured({ ...D, expect: { ...TOLD, fileName: '..\\..\\evil.exe' } })
      expect(r.m.list()[0]).toMatchObject({ fileName: 'evil.exe', folder: `${base}\\Programs` })
      expect(r.engine.started[0]).toMatchObject({
        fileName: 'evil.exe',
        folder: `${base}\\Programs`
      })
    })

    it('gets a number when the name is taken', async () => {
      await rig.m.addCaptured(D)
      await rig.m.addCaptured(D)
      expect(rig.m.list().map((r) => r.fileName)).toEqual(['a.zip', 'a (1).zip'])
    })
  })

  it('waits for the schedule when it is marked for later', async () => {
    expect(await rig.m.addCaptured({ ...D, later: true })).toMatchObject({ ok: true })
    expect(rig.m.list()).toMatchObject([
      { later: true, status: 'paused', sourcePage: 'https://page.test/dl' }
    ])
    expect(rig.engine.started).toHaveLength(0)
  })

  it('still asks the server and joins the queue when enough downloads run already', async () => {
    rig.store.setSetting('maxSimultaneous', 1)
    await rig.m.addUrl('https://h/first.zip')
    expect(await rig.m.addCaptured(D)).toMatchObject({ ok: true })
    expect(rig.probe).toHaveBeenCalledWith(D.url, SENT, 6000)
    expect(rig.m.list().map((r) => r.status)).toEqual(['running', 'queued'])
    expect(rig.engine.started).toHaveLength(1)
  })

  /** What the engine says about a job once a second. */
  function progress(r: Rig, doneBytes: number, totalBytes: number | null, jobId = 'job-1'): void {
    r.engine.emit({ type: 'progress', jobId, doneBytes, totalBytes, speedBps: 1, connections: 1 })
  }

  /** The server answered, but not with the file. */
  function refuse(r: Rig, jobId = 'job-1'): void {
    r.engine.emit({
      type: 'failed',
      jobId,
      reason: 'Server gave an unexpected answer',
      refused: true
    })
  }

  it('forgets the cookie once the file is there', async () => {
    await rig.m.addCaptured(D)
    rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    expect(rig.m.list()[0]).toMatchObject({ status: 'done', headers: NO_COOKIE })
    expect(rig.store.listDownloads()[0].headers).toEqual(NO_COOKIE)
  })

  it('keeps the cookie while the download can still be tried again', async () => {
    await rig.m.addCaptured(D)
    rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
    expect(rig.store.listDownloads()[0].headers).toEqual({ ...SENT, Cookie: 'sealed:5' })
  })

  it('is a download from a browser, and keeps the type the server named first', async () => {
    const r = await answering({ mimeType: 'application/zip' })
    await r.m.addCaptured(D)
    expect(r.m.list()[0]).toMatchObject({ captured: true, mimeType: 'application/zip' })
    expect(r.store.listDownloads()[0]).toMatchObject({
      captured: true,
      mimeType: 'application/zip'
    })
  })

  it('is one also when the browser knew no page for it', async () => {
    await rig.m.addCaptured({ ...D, sourcePage: null })
    expect(rig.m.list()[0]).toMatchObject({ captured: true, sourcePage: null })
  })

  describe('when it cannot be started at once', () => {
    const NOT_READY = 'The device is not ready'

    it('is not taken, and leaves no row, when its folder cannot be made', async () => {
      rig.files.mkdir.mockRejectedValue(new Error(NOT_READY))
      expect(await rig.m.addCaptured(D)).toEqual({ ok: false, message: NOT_READY })
      expect(rig.m.list()).toHaveLength(0)
      expect(rig.store.listDownloads()).toHaveLength(0)
      expect(rig.files.remove).not.toHaveBeenCalled()
    })

    it('is not taken when the engine refuses to start it', async () => {
      vi.spyOn(rig.engine, 'start').mockRejectedValue(new Error('engine said no'))
      expect(await rig.m.addCaptured(D)).toEqual({ ok: false, message: 'engine said no' })
      expect(rig.m.list()).toHaveLength(0)
    })

    it('shows listeners a list without it in the end', async () => {
      const seen: number[] = []
      rig.m.onChanged((rows) => seen.push(rows.length))
      rig.files.mkdir.mockRejectedValue(new Error(NOT_READY))
      await rig.m.addCaptured(D)
      expect(seen.at(-1)).toBe(0)
    })

    it('lets the next download in the queue start', async () => {
      rig.store.setSetting('maxSimultaneous', 1)
      rig.files.mkdir.mockRejectedValueOnce(new Error(NOT_READY))
      await rig.m.addCaptured(D)
      await rig.m.addUrl('https://h/next.zip')
      expect(rig.m.list()).toMatchObject([{ fileName: 'next.zip', status: 'running' }])
    })

    it('is taken when it is marked for later, for nothing is started yet', async () => {
      rig.files.mkdir.mockRejectedValue(new Error(NOT_READY))
      expect(await rig.m.addCaptured({ ...D, later: true })).toMatchObject({ ok: true })
      expect(rig.m.list()).toMatchObject([{ status: 'paused' }])
    })
  })

  describe('before it starts again', () => {
    const LINK_EXPIRED = 'Link expired'
    const UNREACHABLE: ProbeResult = { ok: false, reason: 'Could not reach server' }

    /** Marked for later: it waits with nothing on disk. From here on every request counts. */
    async function waiting(r: Rig, over: Partial<CapturedDownload> = {}): Promise<DownloadRow> {
      await r.m.addCaptured({ ...D, later: true, ...over })
      r.probe.mockClear()
      return r.m.list()[0]
    }

    it('asks the server again, with the cookie, though it has nothing on disk yet', async () => {
      const row = await waiting(rig)
      await rig.m.resume([row.id])
      expect(rig.probe.mock.calls).toEqual([[row.url, SENT]])
      expect(rig.m.list()[0]).toMatchObject({ status: 'running' })
      expect(rig.engine.started).toHaveLength(1)
    })

    it('asks again when it had to wait its turn in the queue', async () => {
      rig.store.setSetting('maxSimultaneous', 1)
      await rig.m.addUrl('https://h/first.zip')
      await rig.m.addCaptured(D)
      rig.probe.mockClear()
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.probe.mock.calls).toEqual([[D.url, SENT]])
      expect(rig.engine.started.map((s) => s.fileName)).toEqual(['first.zip', 'a.zip'])
    })

    it('asks again after the app has been closed and opened', async () => {
      await rig.m.addCaptured(D)
      const again = await setup({ store: rig.store, secrets })
      expect(again.probe.mock.calls).toEqual([[D.url, SENT]])
      expect(again.engine.started).toHaveLength(1)
    })

    it('stops with "Link expired" when its address leads to another site now, and the engine never gets the cookie', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValue(okProbe('https://login.test/sso'))
      await rig.m.resume([row.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: LINK_EXPIRED })
      expect(rig.engine.started).toHaveLength(0)
    })

    it('stops with "Link expired" when its address passes through another site and comes back: the engine would hand the cookie over on the way', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValue({ ...okProbe(row.url), viaOtherSite: true })
      await rig.m.resume([row.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: LINK_EXPIRED })
      expect(rig.engine.started).toHaveLength(0)
    })

    it('follows its address to another site when it carries no cookie', async () => {
      const row = await waiting(rig, { cookie: '' })
      rig.probe.mockResolvedValue(okProbe('https://mirror.test/files/a.zip'))
      await rig.m.resume([row.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'running' })
      expect(rig.engine.started[0]).toMatchObject({ url: row.url })
    })

    it('follows its address through another site and back when it carries no cookie', async () => {
      const row = await waiting(rig, { cookie: '' })
      rig.probe.mockResolvedValue({ ...okProbe(row.url), viaOtherSite: true })
      await rig.m.resume([row.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'running' })
      expect(rig.engine.started).toHaveLength(1)
    })

    it('stops with "Link expired" when the server keeps the file back', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValue({ ok: false, reason: 'Server answered 403', refused: true })
      await rig.m.resume([row.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: LINK_EXPIRED })
      expect(rig.engine.started).toHaveLength(0)
      expect(rig.waits).toEqual([])
    })

    it('tries again when the server cannot be reached, and starts once it answers', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValueOnce(UNREACHABLE).mockResolvedValueOnce(UNREACHABLE)
      await rig.m.resume([row.id])
      expect(rig.probe).toHaveBeenCalledTimes(3)
      expect(rig.waits).toEqual([5000, 5000])
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', error: null })
      expect(rig.engine.started).toHaveLength(1)
    })

    it('gives up after five tries, says why, and the engine is not started', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValue(UNREACHABLE)
      await rig.m.resume([row.id])
      expect(rig.probe).toHaveBeenCalledTimes(5)
      expect(rig.waits).toEqual([5000, 5000, 5000, 5000])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: 'Could not reach server' })
      expect(rig.engine.started).toHaveLength(0)
    })

    it('tries again when the server is in trouble itself', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValueOnce({ ok: false, reason: 'Server answered 503' })
      await rig.m.resume([row.id])
      expect(rig.probe).toHaveBeenCalledTimes(2)
      expect(rig.m.list()[0]).toMatchObject({ status: 'running' })
    })

    it('stops trying when it is paused while it waits for the server', async () => {
      let goOn: () => void = () => {}
      const r = await setup({
        secrets,
        wait: () =>
          new Promise<void>((resolve) => {
            goOn = resolve
          })
      })
      const row = await waiting(r)
      r.probe.mockResolvedValue(UNREACHABLE)
      const resumed = r.m.resume([row.id])
      await settle()
      const paused = r.m.pause([row.id])
      goOn()
      await Promise.all([resumed, paused])
      expect(r.probe).toHaveBeenCalledTimes(1)
      expect(r.m.list()[0]).toMatchObject({ status: 'paused', error: null })
      expect(r.engine.started).toHaveLength(0)
    })

    it('stops with "Link expired" when a page comes in place of a file whose size nobody knows', async () => {
      const r = await answering({ totalBytes: null, validator: null, mimeType: 'application/zip' })
      const row = await waiting(r, { expect: { ...TOLD, totalBytes: null } })
      r.probe.mockResolvedValue(
        okProbe(row.url, { totalBytes: null, validator: null, mimeType: 'text/html' })
      )
      await r.m.resume([row.id])
      expect(r.m.list()[0]).toMatchObject({ status: 'failed', error: LINK_EXPIRED })
      expect(r.engine.started).toHaveLength(0)
    })

    it('takes text for a file that was text from the start', async () => {
      const r = await answering({ totalBytes: null, mimeType: 'text/csv' })
      const row = await waiting(r, {
        expect: { totalBytes: null, mime: 'text/csv', fileName: 'a.csv' }
      })
      await r.m.resume([row.id])
      expect(r.m.list()[0]).toMatchObject({ status: 'running', mimeType: 'text/csv' })
    })

    it('stops with "Link expired" when the file has another size now, though nothing of it is on disk', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValue(okProbe(row.url, { totalBytes: 5000 }))
      await rig.m.resume([row.id])
      expect(rig.m.list()[0]).toMatchObject({
        status: 'failed',
        error: LINK_EXPIRED,
        totalBytes: 1000
      })
      expect(rig.engine.started).toHaveLength(0)
    })

    it('starts a file the server has changed while nothing of it is on disk, and goes by the new validator', async () => {
      const row = await waiting(rig)
      rig.probe.mockResolvedValue(okProbe(row.url, { validator: '"v2"' }))
      await rig.m.resume([row.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', validator: '"v2"' })
      expect(rig.store.listDownloads()[0].validator).toBe('"v2"')
    })

    it('leaves a download added by hand as it was: with nothing on disk its server is not asked again', async () => {
      await rig.m.addUrl('https://h/a.zip', { later: true })
      rig.probe.mockClear()
      await rig.m.resume([rig.m.list()[0].id])
      expect(rig.probe).not.toHaveBeenCalled()
      expect(rig.engine.started).toHaveLength(1)
    })
  })

  describe('the mark of a file from the internet', () => {
    it('is put on the finished file, with where it came from', async () => {
      await rig.m.addCaptured(D)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      // It waits its turn among the row's file work.
      await settle()
      expect(rig.files.markFromInternet.mock.calls).toEqual([
        [`${base}\\Archives\\a.zip`, { url: D.url, page: 'https://page.test/dl' }]
      ])
    })

    it('names no page when the browser knew none', async () => {
      await rig.m.addCaptured({ ...D, sourcePage: null })
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.files.markFromInternet).toHaveBeenCalledWith(`${base}\\Archives\\a.zip`, {
        url: D.url,
        page: null
      })
    })

    it('is not put on a file that turned out to be another', async () => {
      await rig.m.addCaptured(D)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x', doneBytes: 300 })
      await settle()
      expect(rig.files.markFromInternet).not.toHaveBeenCalled()
    })

    it('is not put on a download added by hand', async () => {
      await rig.m.addUrl('https://h/a.zip')
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.files.markFromInternet).not.toHaveBeenCalled()
    })

    it('is written before the file can be deleted with its row', async () => {
      const order: string[] = []
      // Writing the mark takes a moment, as work on a disk does.
      rig.files.markFromInternet.mockImplementation(async () => {
        await settle()
        order.push('mark')
      })
      rig.files.remove.mockImplementation(async () => void order.push('remove'))
      rig.engine.discard = async () => void order.push('discard')
      await rig.m.addCaptured(D)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await rig.m.remove([rig.m.list()[0].id], true)
      expect(order).toEqual(['mark', 'remove', 'discard'])
    })

    it('does not keep the download from finishing when it cannot be written', async () => {
      rig.files.markFromInternet.mockRejectedValue(new Error('This drive has no such stream'))
      await rig.m.addCaptured(D)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.m.list()[0]).toMatchObject({ status: 'done' })
    })
  })

  describe('when its link has expired', () => {
    const EXPIRED = 'Link expired'

    it('says so when the server refuses the file', async () => {
      await rig.m.addCaptured(D)
      refuse(rig)
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: EXPIRED })
      expect(rig.store.listDownloads()[0]).toMatchObject({ status: 'failed', error: EXPIRED })
    })

    it('says so also when the browser knew no page for it', async () => {
      await rig.m.addCaptured({ ...D, sourcePage: null })
      refuse(rig)
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: EXPIRED, sourcePage: null })
    })

    it("keeps the engine's reason for a failure that is not a refusal", async () => {
      await rig.m.addCaptured(D)
      rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: 'Network problem' })
    })

    it("keeps the engine's reason for a download added by hand", async () => {
      await rig.m.addUrl('https://h/a.zip')
      refuse(rig)
      expect(rig.m.list()[0]).toMatchObject({
        status: 'failed',
        error: 'Server gave an unexpected answer'
      })
    })

    describe('and the server has another file at a new start', () => {
      const OTHER = { totalBytes: 5000, validator: null }

      /** 400 of 1000 bytes on disk and paused. From now on the server answers with another file. */
      async function pausedAt400(r: Rig, add: () => Promise<unknown>): Promise<DownloadRow> {
        await add()
        const row = r.m.list()[0]
        progress(r, 400, 1000)
        await r.m.pause([row.id])
        r.probe.mockResolvedValue(okProbe(row.url, OTHER))
        return row
      }

      it('fails with "Link expired" and keeps what it has', async () => {
        const row = await pausedAt400(rig, () => rig.m.addCaptured(D))
        await rig.m.resume([row.id])
        expect(rig.m.list()[0]).toMatchObject({
          status: 'failed',
          error: EXPIRED,
          doneBytes: 400,
          totalBytes: 1000,
          validator: '"v1"',
          engineJobId: null
        })
        expect(rig.files.remove).not.toHaveBeenCalled()
        expect(rig.engine.started).toHaveLength(1)
        expect(rig.engine.calls).not.toContain('resume:job-1')
      })

      it('keeps what it has also when the browser knew no page for it', async () => {
        // A link in a mail, or a page that asks for its address not to be passed on.
        const row = await pausedAt400(rig, () => rig.m.addCaptured({ ...D, sourcePage: null }))
        await rig.m.resume([row.id])
        expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: EXPIRED, doneBytes: 400 })
        expect(rig.files.remove).not.toHaveBeenCalled()
        expect(rig.engine.started).toHaveLength(1)
      })

      it('lets go of the engine job it had paused', async () => {
        const row = await pausedAt400(rig, () => rig.m.addCaptured(D))
        await rig.m.resume([row.id])
        expect(rig.engine.has('job-1')).toBe(false)
      })

      it('lets the next download in the queue start', async () => {
        rig.store.setSetting('maxSimultaneous', 1)
        const row = await pausedAt400(rig, () => rig.m.addCaptured(D))
        // The first request of the new start is held until another download waits behind it.
        let answer: (result: ProbeResult) => void = () => {}
        rig.probe.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              answer = resolve
            })
        )
        rig.probe.mockImplementationOnce(async (url) => okProbe(url))
        const resumed = rig.m.resume([row.id])
        await settle()
        await rig.m.addUrl('https://h/next.zip')
        expect(rig.m.list().map((r) => r.status)).toEqual(['running', 'queued'])
        answer(okProbe(row.url, OTHER))
        await resumed
        await settle()
        expect(rig.m.list().map((r) => r.status)).toEqual(['failed', 'running'])
        expect(rig.engine.started.map((s) => s.fileName)).toEqual(['a.zip', 'next.zip'])
      })

      it('starts a download added by hand over from zero, as it always did', async () => {
        const row = await pausedAt400(rig, () => rig.m.addUrl('https://h/a.zip'))
        await rig.m.resume([row.id])
        const full = `${row.folder}\\a.zip`
        expect(rig.files.remove).toHaveBeenCalledWith(full)
        expect(rig.engine.calls).toContain('discard:' + full)
        expect(rig.engine.started).toHaveLength(2)
        expect(rig.m.list()[0]).toMatchObject({
          status: 'running',
          doneBytes: 0,
          totalBytes: 5000,
          note: 'File changed on server, restarted from zero'
        })
      })
    })

    describe('and the engine gets another file while it runs', () => {
      it('stops, removes what that job wrote and says "Link expired"', async () => {
        await rig.m.addCaptured(D)
        const full = `${base}\\Archives\\a.zip`
        progress(rig, 300, 5000)
        await settle()
        expect(rig.engine.calls).toContain('cancel:job-1')
        expect(rig.files.remove).toHaveBeenCalledWith(full)
        expect(rig.engine.calls).toContain('discard:' + full)
        expect(rig.m.list()[0]).toMatchObject({
          status: 'failed',
          error: EXPIRED,
          totalBytes: 1000,
          doneBytes: 0,
          engineJobId: null,
          speedBps: 0
        })
        expect(rig.store.listDownloads()[0]).toMatchObject({ status: 'failed', totalBytes: 1000 })
      })

      it('stops also when the browser knew no page for it', async () => {
        await rig.m.addCaptured({ ...D, sourcePage: null })
        progress(rig, 300, 5000)
        await settle()
        expect(rig.engine.calls).toContain('cancel:job-1')
        expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: EXPIRED, doneBytes: 0 })
      })

      it('takes nothing more from that job', async () => {
        await rig.m.addCaptured(D)
        progress(rig, 300, 5000)
        progress(rig, 5000, 5000)
        rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x', doneBytes: 5000 })
        await settle()
        expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: EXPIRED, doneBytes: 0 })
      })

      it('lets the next download in the queue start', async () => {
        rig.store.setSetting('maxSimultaneous', 1)
        await rig.m.addCaptured(D)
        await rig.m.addUrl('https://h/next.zip')
        progress(rig, 300, 5000)
        await settle()
        expect(rig.m.list().map((r) => r.status)).toEqual(['failed', 'running'])
      })

      it('keeps a partial file that was there before that job', async () => {
        const r = await answering({ validator: null })
        await r.m.addCaptured(D)
        progress(r, 400, 1000)
        await r.m.pause([r.m.list()[0].id])
        // The app is closed and opened: a new engine job carries on with the file.
        const again = await setup({ store: r.store, secrets })
        await again.m.resume([again.m.list()[0].id])
        expect(again.engine.started[0]).toMatchObject({ continuePartial: true })
        progress(again, 450, 5000)
        await settle()
        expect(again.engine.calls).toContain('cancel:job-1')
        expect(again.files.remove).not.toHaveBeenCalled()
        expect(again.m.list()[0]).toMatchObject({
          status: 'failed',
          error: EXPIRED,
          doneBytes: 400,
          totalBytes: 1000
        })
      })

      it('takes the new size over for a download added by hand, as it always did', async () => {
        await rig.m.addUrl('https://h/a.zip')
        progress(rig, 300, 5000)
        expect(rig.m.list()[0]).toMatchObject({
          status: 'running',
          totalBytes: 5000,
          doneBytes: 300
        })
        expect(rig.engine.calls).not.toContain('cancel:job-1')
      })
    })

    describe('and the engine finishes with a file of another size', () => {
      it('removes the file and says "Link expired"', async () => {
        await rig.m.addCaptured(D)
        const full = `${base}\\Archives\\a.zip`
        // Done within a second: the engine never saw a size, only how much arrived.
        progress(rig, 300, null)
        rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: full, doneBytes: 300 })
        await settle()
        expect(rig.files.remove).toHaveBeenCalledWith(full)
        expect(rig.m.list()[0]).toMatchObject({
          status: 'failed',
          error: EXPIRED,
          totalBytes: 1000,
          doneBytes: 0,
          finishedAt: null
        })
      })

      it('takes a file of its own size', async () => {
        await rig.m.addCaptured(D)
        rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x', doneBytes: 1000 })
        expect(rig.m.list()[0]).toMatchObject({ status: 'done', doneBytes: 1000 })
        expect(rig.files.remove).not.toHaveBeenCalled()
      })

      it('takes the file when the engine does not say how big it is', async () => {
        await rig.m.addCaptured(D)
        rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
        expect(rig.m.list()[0]).toMatchObject({ status: 'done', doneBytes: 1000 })
      })

      it('takes a file of any size when no size was ever known', async () => {
        const r = await answering({ totalBytes: null })
        await r.m.addCaptured({ ...D, expect: { ...TOLD, totalBytes: null } })
        progress(r, 777, null)
        r.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x', doneBytes: 777 })
        expect(r.m.list()[0]).toMatchObject({ status: 'done', totalBytes: null, doneBytes: 777 })
      })

      it('takes a file of any size for a download added by hand', async () => {
        await rig.m.addUrl('https://h/a.zip')
        rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x', doneBytes: 300 })
        expect(rig.m.list()[0]).toMatchObject({ status: 'done' })
        expect(rig.files.remove).not.toHaveBeenCalled()
      })
    })

    describe('and the browser hands the same file over again from the same page', () => {
      const AGAIN: CapturedDownload = {
        ...D,
        url: 'https://cdn.test/files/a.zip?token=2',
        cookie: 'sid=22'
      }
      /** Seals so that it can be opened again, to see which cookie a request is sent. */
      const kept: NonNullable<ManagerDeps['secrets']> = {
        seal: (plain) => `sealed<${plain}>`,
        open: (sealed) => /^sealed<(.*)>$/.exec(sealed)?.[1] ?? null
      }

      /** A row that shows "Link expired" with 400 of 1000 bytes on disk. */
      async function expired(r: Rig, first: CapturedDownload = D): Promise<DownloadRow> {
        await r.m.addCaptured(first)
        progress(r, 400, 1000)
        refuse(r)
        const row = r.m.list()[0]
        expect(row).toMatchObject({ status: 'failed', error: EXPIRED, doneBytes: 400 })
        return row
      }

      it('carries on with the row it has, at the new address', async () => {
        const row = await expired(rig)
        expect(await rig.m.addCaptured(AGAIN)).toEqual({ ok: true, id: row.id, continued: true })
        expect(rig.m.list()).toHaveLength(1)
        expect(rig.m.list()[0]).toMatchObject({
          id: row.id,
          url: AGAIN.url,
          fileName: 'a.zip',
          status: 'running',
          error: null,
          later: false,
          doneBytes: 400
        })
        expect(rig.store.listDownloads()[0]).toMatchObject({ url: AGAIN.url, error: null })
        expect(rig.store.listDownloads()[0].headers).toEqual({ ...NO_COOKIE, Cookie: 'sealed:6' })
        expect(rig.files.remove).not.toHaveBeenCalled()
        expect(rig.engine.started).toHaveLength(2)
        expect(rig.engine.started[1]).toMatchObject({
          url: AGAIN.url,
          fileName: 'a.zip',
          continuePartial: true
        })
      })

      it('sends the new cookie from then on, not the old one', async () => {
        const r = await setup({ secrets: kept })
        await expired(r)
        await r.m.addCaptured(AGAIN)
        const withNewCookie = { ...NO_COOKIE, Cookie: 'sid=22' }
        expect(r.store.listDownloads()[0].headers).toEqual({
          ...NO_COOKIE,
          Cookie: 'sealed<sid=22>'
        })
        // Asked once, to take the download. That answer is the file the row waited for, so
        // the start that follows at once asks nothing more.
        expect(r.probe.mock.calls.slice(1)).toEqual([[AGAIN.url, withNewCookie, 6000]])
        expect(r.engine.started[1].headers).toEqual(withNewCookie)
      })

      it('is not taken when the row cannot be started; the row stays, with the reason', async () => {
        const row = await expired(rig)
        rig.files.mkdir.mockRejectedValue(new Error('The device is not ready'))
        expect(await rig.m.addCaptured(AGAIN)).toEqual({
          ok: false,
          message: 'The device is not ready'
        })
        expect(rig.m.list()).toMatchObject([
          {
            id: row.id,
            url: AGAIN.url,
            status: 'failed',
            error: 'The device is not ready',
            doneBytes: 400
          }
        ])
      })

      it('carries on with a row whose name was given a number', async () => {
        rig.onDisk.add(`${base}\\Archives\\a.zip`)
        const row = await expired(rig)
        expect(row.fileName).toBe('a (1).zip')
        expect(await rig.m.addCaptured(AGAIN)).toMatchObject({ id: row.id, continued: true })
        expect(rig.m.list()).toMatchObject([{ fileName: 'a (1).zip', status: 'running' }])
        expect(rig.engine.started[1]).toMatchObject({ fileName: 'a (1).zip' })
      })

      it('starts from zero when the new address cannot carry on with a file', async () => {
        const row = await expired(rig)
        rig.probe.mockResolvedValue(okProbe(AGAIN.url, { resumable: false }))
        expect(await rig.m.addCaptured(AGAIN)).toMatchObject({ id: row.id, continued: true })
        expect(rig.m.list()).toMatchObject([
          {
            id: row.id,
            status: 'running',
            doneBytes: 0,
            resumable: false,
            note: 'Resume not available for this server'
          }
        ])
        expect(rig.engine.started[1]).toMatchObject({ url: AGAIN.url, continuePartial: false })
      })

      it('takes the "Download later" mark off', async () => {
        const r = await setup({ secrets, scheduleOpen: () => true })
        const row = await expired(r, { ...D, later: true })
        expect(row.later).toBe(true)
        await r.m.addCaptured(AGAIN)
        expect(r.m.list()).toMatchObject([{ id: row.id, status: 'running', later: false }])
      })

      it('waits for the schedule when the new one is marked for later', async () => {
        const row = await expired(rig)
        expect(await rig.m.addCaptured({ ...AGAIN, later: true })).toEqual({
          ok: true,
          id: row.id,
          continued: true
        })
        expect(rig.m.list()).toMatchObject([
          { id: row.id, status: 'paused', later: true, error: null }
        ])
        expect(rig.engine.started).toHaveLength(1)
      })

      it.each<[string, Partial<Extract<ProbeResult, { ok: true }>>, Partial<CapturedDownload>]>([
        ['is another size', { totalBytes: 2000 }, { expect: { ...TOLD, totalBytes: 2000 } }],
        ['has another validator', { validator: '"v2"' }, {}],
        ['has no validator', { validator: null }, {}],
        ['has another name', { fileName: 'b.zip' }, { expect: { ...TOLD, fileName: 'b.zip' } }],
        ['comes from another page', {}, { sourcePage: 'https://page.test/other' }],
        ['comes from no page', {}, { sourcePage: null }]
      ])('adds a second row when the new one %s', async (_name, answer, over) => {
        const row = await expired(rig)
        rig.probe.mockResolvedValue(okProbe(AGAIN.url, answer))
        const result = await rig.m.addCaptured({ ...AGAIN, ...over })
        expect(result).toMatchObject({ ok: true })
        expect(result).not.toHaveProperty('continued')
        expect(rig.m.list()).toHaveLength(2)
        expect(rig.m.list()[0]).toMatchObject({ id: row.id, status: 'failed', error: EXPIRED })
      })

      it.each<[string, Partial<Extract<ProbeResult, { ok: true }>>]>([
        ['validator', { validator: null }],
        ['size', { totalBytes: null }]
      ])('adds a second row when neither has a %s', async (_name, answer) => {
        const r = await answering(answer)
        const told = { ...TOLD, totalBytes: null }
        await r.m.addCaptured({ ...D, expect: told })
        refuse(r)
        expect(r.m.list()[0]).toMatchObject({ status: 'failed', error: EXPIRED })
        expect(await r.m.addCaptured({ ...AGAIN, expect: told })).not.toHaveProperty('continued')
        expect(r.m.list()).toHaveLength(2)
      })

      it('adds a second row when the first failed for another reason', async () => {
        await rig.m.addCaptured(D)
        rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
        expect(await rig.m.addCaptured(AGAIN)).not.toHaveProperty('continued')
        expect(rig.m.list()).toHaveLength(2)
      })

      it('adds a second row when the first is being removed', async () => {
        const row = await expired(rig)
        const removed = rig.m.remove([row.id], false)
        expect(await rig.m.addCaptured(AGAIN)).not.toHaveProperty('continued')
        await removed
        expect(rig.m.list()).toMatchObject([{ url: AGAIN.url }])
      })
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
    const rig = await setup({ engines: [dying] })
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
    const rig = await setup({ engines: [refusing] })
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
    expect(engine.calls).toContain('discard:' + full)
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
    expect(engine.calls).toContain('discard:' + `${row.folder}\\a.zip`)
    expect(m.list()[0]).toMatchObject({ doneBytes: 0, status: 'running' })
    expect(engine.started).toHaveLength(2)
  })

  it('says in plain words that a restart could not delete the old file', async () => {
    await m.addUrl('https://h/a.zip')
    files.remove.mockRejectedValueOnce(inUse())
    await m.restart([m.list()[0].id])
    expect(m.list()[0]).toMatchObject({ status: 'failed', error: FILE_KEPT })
    expect(engine.started).toHaveLength(1)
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
    expect(engine.calls).toContain('discard:' + `${b.folder}\\b.zip`)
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
      engines: [late],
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
    expect(engine.calls).toEqual([
      'start:job-1',
      'pause:job-1',
      'cancel:job-1',
      `discard:${row.folder}\\a.zip`,
      'start:job-2'
    ])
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

describe('one engine per kind', () => {
  const VIDEO: Partial<NewDownload> = {
    url: 'https://h/watch?v=1',
    engine: 'ytdlp',
    videoFormat: '137+140',
    fileName: 'v.mp4',
    category: 'video'
  }
  const videoFile = 'C:\\dl\\v.mp4'
  let file: FakeEngine
  let video: FakeEngine

  beforeEach(() => {
    file = createFakeEngine()
    video = createFakeEngine('ytdlp')
  })

  /** A manager made after these rows were put into its store. */
  async function withRows(
    records: NewDownload[],
    engines: FakeEngine[] = [file, video]
  ): Promise<Rig> {
    const first = await setup()
    for (const record of records) first.store.insertDownload(record)
    return setup({ store: first.store, engines })
  }

  function progressOf(e: FakeEngine, doneBytes: number): void {
    e.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes,
      totalBytes: 1000,
      speedBps: 1,
      connections: 1
    })
  }

  it('starts a video row on the video engine, and a plain row on the file engine', async () => {
    const rig = await withRows([sample(VIDEO)])
    expect(video.started).toEqual([
      {
        url: 'https://h/watch?v=1',
        folder: 'C:\\dl',
        fileName: 'v.mp4',
        connections: 8,
        headers: {},
        continuePartial: false,
        videoFormat: '137+140'
      }
    ])
    expect(file.started).toEqual([])
    expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-1' })
    await rig.m.addUrl('https://h/a.zip')
    expect(file.started).toHaveLength(1)
    expect(file.started[0].videoFormat).toBeNull()
    expect(video.started).toHaveLength(1)
  })

  it('passes over a row whose engine is not ready, and starts the rows behind it', async () => {
    video.emit({ type: 'status', status: 'restarting' })
    const rig = await withRows([sample(VIDEO), sample()])
    expect(rig.m.list().map((r) => r.status)).toEqual(['queued', 'running'])
    expect(video.started).toEqual([])
    expect(file.started.map((s) => s.fileName)).toEqual(['a.zip'])
    video.emit({ type: 'status', status: 'ready' })
    await settle()
    expect(rig.m.list().map((r) => r.status)).toEqual(['running', 'running'])
    expect(video.started.map((s) => s.fileName)).toEqual(['v.mp4'])
  })

  it('an engine that goes down sends back only its own rows', async () => {
    const rig = await withRows([sample(VIDEO), sample()])
    file.emit({ type: 'status', status: 'down' })
    expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-1' })
    expect(rig.m.list()[1]).toMatchObject({ status: 'queued', engineJobId: null })
  })

  it('an engine that restarted leaves the jobs of the other engine alone', async () => {
    const rig = await withRows([sample(VIDEO), sample()])
    file.emit({ type: 'restarted' })
    await settle()
    expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-1' })
    expect(video.calls).toEqual(['start:job-1'])
  })

  it('an event reaches only the rows of the engine it came from', async () => {
    const rig = await withRows([sample(VIDEO), sample()])
    expect(rig.m.list().map((r) => r.engineJobId)).toEqual(['job-1', 'job-1'])
    progressOf(video, 500)
    expect(rig.m.list().map((r) => r.doneBytes)).toEqual([500, 0])
    file.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    expect(rig.m.list().map((r) => r.status)).toEqual(['running', 'done'])
  })

  it('takes the size of the finished file when the engine names it', async () => {
    const rig = await withRows([sample(VIDEO), sample()])
    video.emit({ type: 'done', jobId: 'job-1', filePath: videoFile, totalBytes: 4321 })
    file.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
    expect(rig.m.list()[0]).toMatchObject({ status: 'done', totalBytes: 4321, doneBytes: 4321 })
    expect(rig.m.list()[1]).toMatchObject({ status: 'done', totalBytes: 1000, doneBytes: 1000 })
    expect(rig.store.getDownload(rig.m.list()[0].id)).toMatchObject({
      totalBytes: 4321,
      doneBytes: 4321
    })
  })

  it('removing a video row with its files asks the video engine to discard what it kept', async () => {
    const rig = await withRows([sample(VIDEO), sample()])
    await rig.m.remove([rig.m.list()[0].id], true)
    expect(video.calls).toContain(`discard:${videoFile}`)
    expect(rig.files.remove).not.toHaveBeenCalled()
    expect(file.calls.filter((c) => c.startsWith('discard:'))).toEqual([])
  })

  describe('the file under the name of a row', () => {
    /** A manager with this one row, and a file on the disk under the row's name. */
    async function withFile(record: NewDownload): Promise<Rig & { id: number; full: string }> {
      const rig = await withRows([record])
      const full = `${record.folder}\\${record.fileName}`
      rig.onDisk.add(full)
      rig.files.remove.mockImplementation(async (p) => void rig.onDisk.delete(p))
      return { ...rig, id: rig.m.list()[0].id, full }
    }

    /** The video engine's job-1 ends, and its file stands under its name. */
    function finishVideo(rig: Rig): void {
      rig.onDisk.add(videoFile)
      video.emit({ type: 'done', jobId: 'job-1', filePath: videoFile, totalBytes: 1000 })
    }

    it.each(['failed', 'paused'] as const)(
      'stays when a %s video is removed with its files',
      async (status) => {
        const rig = await withFile(sample({ ...VIDEO, status, doneBytes: 400 }))
        await rig.m.remove([rig.id], true)
        expect(rig.onDisk.has(videoFile)).toBe(true)
        expect(video.calls).toEqual([`discard:${videoFile}`])
        expect(rig.m.list()).toEqual([])
      }
    )

    it.each(['failed', 'paused'] as const)(
      'stays when a %s video is restarted, and the video takes another name',
      async (status) => {
        const rig = await withFile(sample({ ...VIDEO, status, doneBytes: 400 }))
        await rig.m.restart([rig.id])
        expect(rig.onDisk.has(videoFile)).toBe(true)
        expect(video.calls).toEqual([`discard:${videoFile}`, 'start:job-1'])
        expect(video.started[0]).toMatchObject({ fileName: 'v (1).mp4', continuePartial: false })
      }
    )

    it.each([
      ['a finished video', sample({ ...VIDEO, status: 'done', doneBytes: 1000 })],
      ['a failed file download', sample({ status: 'failed', doneBytes: 400 })],
      ['a paused file download', sample({ status: 'paused', doneBytes: 400 })]
    ])('goes with %s, removed or restarted', async (_, record) => {
      const removed = await withFile(record)
      await removed.m.remove([removed.id], true)
      expect(removed.onDisk.has(removed.full)).toBe(false)

      const restarted = await withFile(record)
      await restarted.m.restart([restarted.id])
      expect(restarted.onDisk.has(restarted.full)).toBe(false)
      expect(restarted.m.list()[0]).toMatchObject({ status: 'running', fileName: record.fileName })
    })

    it('goes with a finished video that is restarted and removed at once', async () => {
      const rig = await withFile(sample({ ...VIDEO, status: 'done', doneBytes: 1000 }))
      const restarting = rig.m.restart([rig.id])
      await rig.m.remove([rig.id], true)
      await restarting
      expect(rig.onDisk.has(videoFile)).toBe(false)
    })

    it('goes with a finished video at the next restart when it could not be deleted', async () => {
      const rig = await withFile(sample({ ...VIDEO, status: 'done', doneBytes: 1000 }))
      rig.files.remove.mockRejectedValueOnce(inUse())
      await rig.m.restart([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: FILE_KEPT })
      await rig.m.restart([rig.id])
      expect(rig.onDisk.has(videoFile)).toBe(false)
    })

    it('goes with a video that finishes while its restart waits its turn', async () => {
      const rig = await withRows([sample(VIDEO)])
      rig.files.remove.mockImplementation(async (p) => void rig.onDisk.delete(p))
      const restarting = rig.m.restart([rig.m.list()[0].id])
      finishVideo(rig)
      await restarting
      expect(rig.onDisk.has(videoFile)).toBe(false)
      expect(video.started[1]).toMatchObject({ fileName: 'v.mp4', continuePartial: false })
    })

    it('goes with a video that finishes while its removal waits its turn', async () => {
      const rig = await withRows([sample(VIDEO)])
      rig.files.remove.mockImplementation(async (p) => void rig.onDisk.delete(p))
      const removing = rig.m.remove([rig.m.list()[0].id], true)
      finishVideo(rig)
      await removing
      expect(rig.onDisk.has(videoFile)).toBe(false)
    })
  })

  it('removing an unfinished row without its files still discards what its engine kept', async () => {
    const rig = await withRows([sample(VIDEO)])
    await rig.m.remove([rig.m.list()[0].id], false)
    expect(video.calls).toEqual(['start:job-1', 'cancel:job-1', `discard:${videoFile}`])
    expect(rig.files.remove).not.toHaveBeenCalled()
  })

  it('restarting a video row discards what its engine kept, then starts from zero', async () => {
    const rig = await withRows([sample(VIDEO)])
    await rig.m.restart([rig.m.list()[0].id])
    expect(video.calls).toEqual([
      'start:job-1',
      'cancel:job-1',
      `discard:${videoFile}`,
      'start:job-2'
    ])
    expect(video.started[1]).toMatchObject({ fileName: 'v.mp4', continuePartial: false })
  })

  it('carries on where its engine has leftovers, though nothing was counted', async () => {
    video.leftovers.add(videoFile)
    await withRows([sample({ ...VIDEO, doneBytes: 0 })])
    expect(video.started[0]).toMatchObject({ fileName: 'v.mp4', continuePartial: true })
  })

  it('counts a name as taken while an engine has leftovers under it', async () => {
    engine.leftovers.add(`${base}\\Archives\\a.zip`)
    await m.addUrl('https://h/a.zip')
    expect(m.list()[0].fileName).toBe('a (1).zip')
    expect(engine.started[0].fileName).toBe('a (1).zip')
  })

  it('a row whose engine is not there waits in the queue, and can be removed', async () => {
    const rig = await withRows([sample(VIDEO), sample()], [file])
    expect(rig.m.list().map((r) => r.status)).toEqual(['queued', 'running'])
    await rig.m.remove([rig.m.list()[0].id], false)
    expect(rig.m.list().map((r) => r.fileName)).toEqual(['a.zip'])
    expect(rig.store.listDownloads()).toHaveLength(1)
  })
})

describe('a page address that offers a video', () => {
  const OFFER = {
    id: 3,
    title: 'A video',
    choices: [{ format: '18', label: '360p', height: 360, totalBytes: 5000, approximate: true }],
    preferred: 0
  }

  it('returns the answer of the hook as it is, and makes no row', async () => {
    const answer: AddResult = { ok: false, message: 'Choose a quality', video: OFFER }
    const offerFor = vi.fn(async () => answer)
    const rig = await setup({
      offerFor,
      probe: vi.fn<typeof probeUrl>(async (url) => okProbe(url, { mimeType: 'text/html' }))
    })
    expect(await rig.m.addUrl('https://video.test/watch?v=abc')).toEqual(answer)
    expect(offerFor).toHaveBeenCalledWith(
      'https://video.test/watch?v=abc',
      expect.objectContaining({ ok: true, mimeType: 'text/html' })
    )
    expect(rig.m.list()).toHaveLength(0)
    expect(rig.engine.started).toHaveLength(0)
  })

  it('hands the hook a first answer that failed too', async () => {
    const offerFor = vi.fn(async () => null)
    const rig = await setup({
      offerFor,
      probe: vi.fn<typeof probeUrl>(async () => ({
        ok: false,
        reason: 'Server answered 403',
        refused: true
      }))
    })
    expect(await rig.m.addUrl('https://h/x')).toEqual({ ok: false, message: 'Server answered 403' })
    expect(offerFor).toHaveBeenCalledWith('https://h/x', {
      ok: false,
      reason: 'Server answered 403',
      refused: true
    })
  })

  it('adds a plain download when the hook answers null', async () => {
    const rig = await setup({ offerFor: async () => null })
    expect((await rig.m.addUrl('https://h/a.zip')).ok).toBe(true)
    expect(rig.m.list()[0].fileName).toBe('a.zip')
  })

  it('adds a plain download when the hook throws', async () => {
    const rig = await setup({
      offerFor: async () => {
        throw new Error('boom')
      }
    })
    expect((await rig.m.addUrl('https://h/a.zip')).ok).toBe(true)
    expect(rig.m.list()[0].fileName).toBe('a.zip')
  })

  it('does not ask the hook about an ftp address', async () => {
    const offerFor = vi.fn(async () => null)
    const rig = await setup({ offerFor })
    await rig.m.addUrl('ftp://h/pub/a.zip')
    expect(offerFor).not.toHaveBeenCalled()
  })
})

describe('adding a chosen video', () => {
  const CHOSEN = {
    url: 'https://video.test/watch?v=abc',
    title: 'AC/DC: Live',
    format: '299+140',
    totalBytes: 61000
  }
  let file: FakeEngine
  let video: FakeEngine
  let rig: Rig

  beforeEach(async () => {
    file = createFakeEngine()
    video = createFakeEngine('ytdlp')
    rig = await setup({ engines: [file, video] })
  })

  it('files a row for the video engine and starts it there', async () => {
    const added = await rig.m.addVideo(CHOSEN)
    expect(added.ok).toBe(true)
    expect(rig.m.list()[0]).toMatchObject({
      url: CHOSEN.url,
      engine: 'ytdlp',
      videoFormat: '299+140',
      fileName: 'AC-DC Live.mp4',
      category: 'video',
      folder: `${base}\\Video`,
      totalBytes: 61000,
      mimeType: 'video/mp4',
      resumable: null,
      validator: null,
      captured: false,
      headers: {},
      sourcePage: null,
      later: false,
      status: 'running'
    })
    expect(video.started).toMatchObject([
      { url: CHOSEN.url, fileName: 'AC-DC Live.mp4', videoFormat: '299+140', headers: {} }
    ])
    expect(file.started).toEqual([])
    expect(rig.probe).not.toHaveBeenCalled()
  })

  it('gives the same video a second time a numbered name', async () => {
    await rig.m.addVideo(CHOSEN)
    await rig.m.addVideo(CHOSEN)
    expect(rig.m.list().map((r) => r.fileName)).toEqual(['AC-DC Live.mp4', 'AC-DC Live (1).mp4'])
  })

  it('files one in the folder chosen for it', async () => {
    const rig = await setup()
    await rig.m.addVideo({ ...CHOSEN, folder: 'D:\\Tonight' })
    expect(rig.m.list()[0]).toMatchObject({ category: 'video', folder: 'D:\\Tonight' })
  })

  it('waits when it is added for later and the schedule is closed', async () => {
    await rig.m.addVideo({ ...CHOSEN, later: true })
    expect(rig.m.list()).toMatchObject([{ later: true, status: 'paused' }])
    expect(video.started).toHaveLength(0)
  })

  it('keeps a size that is not known', async () => {
    await rig.m.addVideo({ ...CHOSEN, totalBytes: null })
    expect(rig.m.list()[0].totalBytes).toBeNull()
  })

  describe('from a browser', () => {
    const SID: SiteCookie = {
      domain: 'site.test',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      expires: 1798761600,
      name: 'sid',
      value: 'a=b'
    }
    const HEADERS = { Referer: 'https://site.test/', 'User-Agent': 'UA 1' }
    const FROM_BROWSER = {
      ...CHOSEN,
      sourcePage: 'https://user:pw@site.test/watch',
      headers: { ...HEADERS, Cookie: 'x=1', 'X-Other': '1' },
      cookies: [SID]
    }

    /** Ends the video engine's job as a finished download. */
    function finish(jobId: string): void {
      video.emit({ type: 'done', jobId, filePath: 'x', totalBytes: 61000 })
    }

    it('files the row with its page and two of the headers, and starts it with the login', async () => {
      expect(await rig.m.addVideo(FROM_BROWSER)).toMatchObject({ ok: true })
      const row = rig.m.list()[0]
      expect(row).toMatchObject({ sourcePage: 'https://site.test/watch', captured: false })
      expect(row.headers).toEqual(HEADERS)
      expect(rig.store.listDownloads()[0].headers).toEqual(HEADERS)
      expect(video.started).toHaveLength(1)
      expect(video.started[0].headers).toEqual(HEADERS)
      expect(video.started[0].cookies).toEqual([SID])
    })

    it.each([
      ['a page that is not a web address', { sourcePage: 'javascript:alert(1)' }],
      ['no page', { sourcePage: null }]
    ])('keeps no page for %s', async (_, over) => {
      await rig.m.addVideo({ ...FROM_BROWSER, ...over })
      expect(rig.m.list()[0].sourcePage).toBeNull()
    })

    it('never gives the login to the store or to a listener', async () => {
      const seen: unknown[] = []
      const inserted = vi.spyOn(rig.store, 'insertDownload')
      const updated = vi.spyOn(rig.store, 'updateDownload')
      rig.m.onChanged((rows) => seen.push(rows))
      await rig.m.addVideo(FROM_BROWSER)
      const { id } = rig.m.list()[0]
      await rig.m.pause([id])
      video.emit({ type: 'restarted' })
      await rig.m.resume([id])
      video.emit({ type: 'failed', jobId: 'job-2', reason: 'Video not found' })
      await rig.m.retry([id])
      finish('job-3')
      seen.push(rig.m.list(), rig.store.listDownloads(), inserted.mock.calls, updated.mock.calls)
      expect(video.started.map((s) => s.cookies)).toEqual([[SID], [SID], [SID]])
      expect(inserted).toHaveBeenCalledTimes(1)
      expect(updated).toHaveBeenCalled()
      expect(JSON.stringify(seen)).not.toMatch(/a=b|"sid"|cookies/)
    })

    it('starts the row with the login again when the engine has forgotten its jobs', async () => {
      await rig.m.addVideo(FROM_BROWSER)
      video.emit({ type: 'restarted' })
      // The fake has forgotten job-1, as an engine that came back has.
      await settle()
      expect(video.started).toHaveLength(2)
      expect(video.started[1].cookies).toEqual([SID])
    })

    it('has no login for the row after the app was closed and opened', async () => {
      await rig.m.addVideo(FROM_BROWSER)
      const again = createFakeEngine('ytdlp')
      await setup({ store: rig.store, engines: [createFakeEngine(), again] })
      expect(again.started).toHaveLength(1)
      expect(again.started[0].headers).toEqual(HEADERS)
      expect(again.started[0]).not.toHaveProperty('cookies')
    })

    it('gives no other row the login', async () => {
      await rig.m.addVideo(FROM_BROWSER)
      await rig.m.addVideo({ ...CHOSEN, cookies: [] })
      expect(video.started[1]).not.toHaveProperty('cookies')
      expect(video.started[1].headers).toEqual({})
      expect(rig.m.list()[1]).toMatchObject({ sourcePage: null, headers: {}, captured: false })
    })

    it('forgets the login when the row is done', async () => {
      await rig.m.addVideo(FROM_BROWSER)
      finish('job-1')
      await rig.m.restart([rig.m.list()[0].id])
      expect(video.started).toHaveLength(2)
      expect(video.started[1]).not.toHaveProperty('cookies')
    })

    it('forgets the login the moment the row is removed', async () => {
      let release: () => void = () => {}
      rig.files.mkdir.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      const added = rig.m.addVideo(FROM_BROWSER)
      await settle()
      const removed = rig.m.remove([rig.m.list()[0].id], false)
      release()
      await Promise.all([added, removed])
      // The start that was under way when the row went had nothing of it any more.
      expect(video.calls.slice(0, 2)).toEqual(['start:job-1', 'cancel:job-1'])
      expect(video.started[0]).not.toHaveProperty('cookies')
    })
  })

  it.each([
    ['an ftp address', { url: 'ftp://h/v' }],
    ['an address that is not one', { url: 'watch it' }],
    ['no format', { format: '' }]
  ])('refuses %s and makes no row', async (_name, over) => {
    expect(await rig.m.addVideo({ ...CHOSEN, ...over })).toMatchObject({ ok: false })
    expect(rig.m.list()).toHaveLength(0)
    expect(video.started).toHaveLength(0)
  })
})

describe('torrents', () => {
  const H = 'd25e996ea688498df5ab6958152c1deeb0fc824c'
  const OTHER = '0123456789abcdef0123456789abcdef01234567'
  const folder = `${base}\\Torrents`
  const place = `${folder}\\Harbour`
  const LINK = `magnet:?xt=urn:btih:${H}&dn=Harbour`
  const FROM = { url: LINK, page: null }
  const REFUSED = 'This torrent cannot be downloaded'
  const LISTED = 'This torrent is already in the list'
  const RUNS_ALREADY = 'This torrent is already downloading'
  const GONE = "This torrent's file is missing. Add the torrent again, then retry this download."
  const HARBOUR: NewTorrent = {
    hash: H,
    name: 'Harbour',
    single: false,
    select: '2-3',
    bytes: 905000
  }
  const FILM: NewTorrent = { hash: OTHER, name: 'film.mkv', single: true, select: '1', bytes: 700 }
  /** The four files of the torrent. The second and the third are the chosen ones. */
  const ALL = ['read me.txt', 'Part 1\\e01.mkv', 'Part 1\\e02.mkv', 'Extras\\cover.jpg'].map(
    (file) => `${place}\\${file}`
  )
  const CHOSEN = [ALL[1], ALL[2]]
  const LEFT_OUT = [ALL[0], ALL[3]]

  type Layout = NonNullable<ManagerDeps['torrents']>['layout']
  type TorrentRig = Rig & {
    layout: ReturnType<typeof vi.fn<Layout>>
    /** What the engine and the files were asked, in one order: 'start:job-1', 'mark:<path>'. */
    log: string[]
  }

  /** Where the files of a row's torrent go. The film is the torrent of one file. */
  function layoutFor(row: TorrentRow): TorrentLayout {
    const root = `${row.folder}\\${row.fileName}`
    const single = row.torrentHash === OTHER
    const all = single ? [root] : ALL.map((file) => root + file.slice(place.length))
    return {
      job: {
        file: `C:\\kept\\${row.torrentHash}.torrent`,
        hash: row.torrentHash,
        single,
        select: row.torrentFiles,
        places: all,
        bytes: single ? 700 : 905000
      },
      all,
      chosen: single ? all : [all[1], all[2]]
    }
  }

  async function torrentRig(
    over: Partial<ManagerDeps> = {},
    onDisk: Set<string> = new Set()
  ): Promise<TorrentRig> {
    const engine = (over.engines?.[0] as FakeEngine | undefined) ?? createFakeEngine()
    const log = engine.calls
    const files: FilesMock = {
      exists: (p) => onDisk.has(p),
      remove: vi.fn(async (p: string) => {
        log.push(`remove:${p}`)
        onDisk.delete(p)
      }),
      mkdir: vi.fn(async () => {}),
      markFromInternet: vi.fn<MarkFromInternet>(async (p) => void log.push(`mark:${p}`)),
      prune: vi.fn(async (p: string) => void log.push(`prune:${p}`))
    }
    const layout = vi.fn<Layout>(async (row) => layoutFor(row))
    const rig = await setup({ files, torrents: { layout }, ...over, engines: [engine] })
    return { ...rig, onDisk, layout, log }
  }

  /** The torrent as a row that was in the store before the manager was made. It has had a job. */
  function stored(over: Partial<NewDownload> = {}): NewDownload {
    return sample({
      url: LINK,
      fileName: 'Harbour',
      folder,
      category: 'torrents',
      totalBytes: 905000,
      resumable: true,
      torrentHash: H,
      torrentFiles: '2-3',
      torrentStarted: true,
      ...over
    })
  }

  async function rigWith(record: NewDownload, onDisk?: Set<string>): Promise<TorrentRig> {
    const first = await setup()
    first.store.insertDownload(record)
    return torrentRig({ store: first.store }, onDisk)
  }

  /** A rig with the torrent added, running as job-1. */
  async function running(over: Partial<ManagerDeps> = {}): Promise<TorrentRig & { id: number }> {
    const rig = await torrentRig(over)
    await rig.m.addTorrent(HARBOUR)
    return { ...rig, id: rig.m.list()[0].id }
  }

  /** A rig with one plain download that runs as job-1, and the torrent waiting behind it. */
  async function waiting(d = HARBOUR): Promise<TorrentRig & { id: number }> {
    const rig = await torrentRig()
    rig.store.setSetting('maxSimultaneous', 1)
    await rig.m.addUrl('https://h/a.zip')
    await rig.m.addTorrent(d)
    expect(rig.m.list().map((r) => r.status)).toEqual(['running', 'queued'])
    return { ...rig, id: rig.m.list()[1].id }
  }

  function progress(rig: Rig, jobId: string, doneBytes: number): void {
    rig.engine.emit({
      type: 'progress',
      jobId,
      doneBytes,
      totalBytes: 905000,
      speedBps: 1,
      connections: 1
    })
  }

  /** The engine of the rig ends by itself and comes back. In the time between, this happens. */
  async function crash(rig: Rig, between: () => Promise<void> = async () => {}): Promise<void> {
    rig.engine.crash()
    await settle()
    await between()
    rig.engine.comeBack()
    await settle()
  }

  async function finishJob(rig: Rig, jobId: string): Promise<void> {
    rig.engine.emit({ type: 'done', jobId, filePath: place, doneBytes: 905000, totalBytes: 905000 })
    await settle()
  }

  function marked(rig: Rig): string[] {
    return rig.files.markFromInternet.mock.calls.map(([file]) => file)
  }

  const each = (what: string, places: string[]): string[] => places.map((p) => `${what}:${p}`)

  describe('adding one', () => {
    it('adds a torrent as one row in Torrents', async () => {
      const rig = await torrentRig()
      const added = await rig.m.addTorrent(HARBOUR)
      const row = rig.m.list()[0]
      expect(added).toEqual({ ok: true, id: row.id })
      expect(rig.m.list()).toHaveLength(1)
      expect(row).toMatchObject({
        category: 'torrents',
        folder,
        fileName: 'Harbour',
        url: LINK,
        totalBytes: 905000,
        engine: 'aria2',
        torrentHash: H,
        torrentFiles: '2-3',
        resumable: true,
        captured: false,
        validator: null,
        headers: {},
        sourcePage: null,
        mimeType: null,
        videoFormat: null,
        note: null,
        status: 'running'
      })
      const asked = { torrentHash: H, torrentFiles: '2-3', folder, fileName: 'Harbour' }
      expect(rig.layout).toHaveBeenCalledWith(asked)
      expect(rig.engine.started).toHaveLength(1)
      expect(rig.engine.started[0]).toMatchObject({ continuePartial: false, fileName: 'Harbour' })
      expect(rig.engine.started[0].torrent).toEqual(layoutFor(asked).job)
      expect(rig.files.mkdir).toHaveBeenCalledWith(folder)
      expect(rig.probe).not.toHaveBeenCalled()
    })

    it('files it in the folder the Torrents category has in Settings', async () => {
      const rig = await torrentRig()
      const folders = rig.store.getSetting('categoryFolders')
      rig.store.setSetting('categoryFolders', { ...folders, torrents: 'D:\\Shared' })
      await rig.m.addTorrent(FILM)
      expect(rig.m.list()[0]).toMatchObject({ category: 'torrents', folder: 'D:\\Shared' })
    })

    it('files it in the folder chosen for it', async () => {
      const rig = await torrentRig({}, new Set(['D:\\Tonight\\Harbour']))
      await rig.m.addTorrent({ ...HARBOUR, folder: 'D:\\Tonight' })
      const own = { folder: 'D:\\Tonight', fileName: 'Harbour (1)' }
      expect(rig.m.list()[0]).toMatchObject({ category: 'torrents', ...own })
      expect(rig.layout).toHaveBeenLastCalledWith(expect.objectContaining(own))
      expect(rig.files.mkdir).toHaveBeenCalledWith('D:\\Tonight')
    })

    it('lets one for later wait for the schedule', async () => {
      const rig = await torrentRig()
      expect(await rig.m.addTorrent({ ...HARBOUR, later: true })).toMatchObject({ ok: true })
      expect(rig.m.list()).toMatchObject([{ later: true, status: 'paused' }])
      expect(rig.engine.started).toEqual([])

      const open = await torrentRig({ scheduleOpen: () => true })
      await open.m.addTorrent({ ...HARBOUR, later: true })
      expect(open.m.list()).toMatchObject([{ later: true, status: 'running' }])
    })

    it('adds none where torrents have no layout to ask for', async () => {
      const rig = await setup()
      expect(await rig.m.addTorrent(HARBOUR)).toEqual({ ok: false, message: REFUSED })
      expect(rig.m.list()).toEqual([])
    })

    it('numbers a taken folder at its end, and a taken file before its ending', async () => {
      const rig = await torrentRig(
        {},
        new Set([`${folder}\\Ubuntu 24.04`, `${folder}\\film.mkv`, `${folder}\\film (1).mkv`])
      )
      await rig.m.addTorrent({ ...HARBOUR, name: 'Ubuntu 24.04' })
      expect(rig.m.list()[0].fileName).toBe('Ubuntu 24.04 (1)')
      expect(rig.m.list()[0].url).toBe(`magnet:?xt=urn:btih:${H}&dn=Ubuntu%2024.04`)
      expect(rig.layout.mock.calls.every(([row]) => row.fileName === 'Ubuntu 24.04 (1)')).toBe(true)
      await rig.m.addTorrent(FILM)
      expect(rig.m.list()[1].fileName).toBe('film (2).mkv')
      expect(rig.layout.mock.lastCall?.[0].fileName).toBe('film (2).mkv')
    })

    it('goes on numbering while the numbered folders are taken too', async () => {
      const rig = await torrentRig({}, new Set([place, `${place} (1)`]))
      await rig.m.addTorrent(HARBOUR)
      expect(rig.m.list()[0].fileName).toBe('Harbour (2)')
    })

    it.each(['running', 'paused', 'failed'] as const)(
      'refuses a torrent that is in the list and not done: %s',
      async (status) => {
        const rig = await running()
        if (status === 'paused') await rig.m.pause([rig.id])
        if (status === 'failed') rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'no' })
        await settle()
        expect(rig.m.list()[0].status).toBe(status)
        expect(await rig.m.addTorrent(HARBOUR)).toEqual({ ok: false, message: LISTED })
        expect(rig.m.list()).toHaveLength(1)
      }
    )

    it('adds a torrent that is done a second time, under another name', async () => {
      const rig = await running()
      await finishJob(rig, 'job-1')
      expect(await rig.m.addTorrent(HARBOUR)).toMatchObject({ ok: true })
      expect(rig.m.list().map((r) => r.fileName)).toEqual(['Harbour', 'Harbour (1)'])
      // Restarted, the first is a torrent in the list that is not done.
      await rig.m.remove([rig.m.list()[1].id], false)
      await rig.m.restart([rig.id])
      expect(await rig.m.addTorrent(HARBOUR)).toEqual({ ok: false, message: LISTED })
    })

    it('makes one row of a torrent that is added twice at the same moment', async () => {
      const rig = await torrentRig()
      const answers = await Promise.all([rig.m.addTorrent(HARBOUR), rig.m.addTorrent(HARBOUR)])
      expect(answers.map((a) => a.ok).sort()).toEqual([false, true])
      expect(rig.m.list()).toHaveLength(1)
    })

    it('gives two torrents of one name two names when they are added at the same moment', async () => {
      const rig = await torrentRig()
      const twin = { ...HARBOUR, hash: H.replace('d', 'e') }
      await Promise.all([rig.m.addTorrent(HARBOUR), rig.m.addTorrent(twin)])
      expect(rig.m.list().map((r) => r.fileName)).toEqual(['Harbour', 'Harbour (1)'])
      expect(rig.engine.started.map((s) => s.torrent?.places[0])).toEqual([
        `${place}\\read me.txt`,
        `${place} (1)\\read me.txt`
      ])
    })

    it('adds a torrent again while its row is on its way out', async () => {
      const rig = await running()
      const removing = rig.m.remove([rig.id], false)
      expect(await rig.m.addTorrent(HARBOUR)).toMatchObject({ ok: true })
      await removing
      expect(rig.m.list()).toHaveLength(1)
    })

    it('refuses what the layout refuses', async () => {
      const rig = await torrentRig()
      const message = 'The path of the folder is too long for this torrent'
      rig.layout.mockRejectedValue(new Error(message))
      expect(await rig.m.addTorrent(HARBOUR)).toEqual({ ok: false, message })
      expect(rig.m.list()).toEqual([])
      expect(rig.store.listDownloads()).toEqual([])
    })
  })

  describe('starting one', () => {
    it("fails in plain words when the torrent's file is gone", async () => {
      const rig = await waiting()
      rig.layout.mockRejectedValue(new Error(GONE))
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.m.list()[1]).toMatchObject({ status: 'failed', error: GONE, engineJobId: null })
      expect(rig.engine.started).toHaveLength(1)
    })

    it('fails so also when the engine goes away at that moment', async () => {
      const rig = await waiting()
      rig.layout.mockImplementation(async () => {
        rig.engine.emit({ type: 'status', status: 'restarting' })
        throw new Error(GONE)
      })
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.m.list()[1]).toMatchObject({ status: 'failed', error: GONE })
    })

    it.each(['restarting', 'down'] as const)(
      'does not start a refused torrent again by itself while the engine is %s',
      async (status) => {
        const engine = createFakeEngine()
        engine.start = async () => {
          engine.emit({ type: 'status', status })
          throw new JobRefused(REFUSED)
        }
        const rig = await torrentRig({ engines: [engine] })
        await rig.m.addTorrent(HARBOUR)
        expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: REFUSED })
        engine.start = createFakeEngine().start
        engine.emit({ type: 'status', status: 'ready' })
        await settle()
        expect(rig.m.list()[0].status).toBe('failed')
      }
    )

    it('waits for the engine when that went away, and not the torrent', async () => {
      const engine = createFakeEngine()
      engine.start = async () => {
        engine.emit({ type: 'status', status: 'restarting' })
        throw new Error('Download engine is not running')
      }
      const rig = await torrentRig({ engines: [engine] })
      await rig.m.addTorrent(HARBOUR)
      expect(rig.m.list()[0]).toMatchObject({ status: 'queued', error: null })
    })

    it('lets a torrent paused while its files were looked up wait', async () => {
      const rig = await waiting()
      let answer = (): void => {}
      rig.layout.mockImplementationOnce(
        (row) => new Promise((resolve) => (answer = () => resolve(layoutFor(row))))
      )
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      const pausing = rig.m.pause([rig.id])
      answer()
      await pausing
      expect(rig.m.list()[1].status).toBe('paused')
      expect(rig.engine.started).toHaveLength(1)
    })

    it.each<[string, Partial<NewDownload>, (rig: Set<string>, engine: FakeEngine) => void]>([
      ['is on the disk', {}, (onDisk) => void onDisk.add(place)],
      ['the engine kept', {}, (_, engine) => void engine.leftovers.add(place)],
      ['was counted', { doneBytes: 400 }, () => {}]
    ])('carries on with what %s at its place', async (_name, over, put) => {
      const first = await setup()
      first.store.insertDownload(stored({ doneBytes: 0, ...over }))
      const engine = createFakeEngine()
      const onDisk = new Set<string>()
      put(onDisk, engine)
      const rig = await torrentRig({ store: first.store, engines: [engine] }, onDisk)
      expect(engine.started).toHaveLength(1)
      expect(engine.started[0]).toMatchObject({ continuePartial: true, fileName: 'Harbour' })
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', fileName: 'Harbour' })
    })

    it('starts a stored torrent from zero when nothing of it is there', async () => {
      const rig = await rigWith(stored())
      expect(rig.engine.started[0]).toMatchObject({ continuePartial: false, fileName: 'Harbour' })
    })

    it('takes a free name when something came to its place before its first start', async () => {
      const rig = await waiting()
      rig.onDisk.add(place)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.m.list()[1]).toMatchObject({ status: 'running', fileName: 'Harbour (1)' })
      expect(rig.store.listDownloads()[1].fileName).toBe('Harbour (1)')
      expect(rig.layout.mock.lastCall?.[0].fileName).toBe('Harbour (1)')
      expect(rig.engine.started[1]).toMatchObject({
        fileName: 'Harbour (1)',
        continuePartial: false
      })
      expect(rig.engine.started[1].torrent?.places[0]).toBe(`${place} (1)\\read me.txt`)

      // It has had a job: what is at its place is its own from now on.
      rig.onDisk.add(`${place} (1)`)
      rig.engine.emit({ type: 'failed', jobId: 'job-2', reason: 'Network problem' })
      await rig.m.retry([rig.id])
      expect(rig.engine.started[2]).toMatchObject({
        fileName: 'Harbour (1)',
        continuePartial: true
      })
    })

    it('numbers one file before its ending when something came to its place', async () => {
      const rig = await waiting(FILM)
      rig.onDisk.add(`${folder}\\film.mkv`)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.engine.started[1]).toMatchObject({
        fileName: 'film (1).mkv',
        continuePartial: false
      })
    })

    it('leaves what an engine keeps under its name before its first start alone', async () => {
      const rig = await waiting()
      rig.engine.leftovers.add(place)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.engine.started[1]).toMatchObject({
        fileName: 'Harbour (1)',
        continuePartial: false
      })
    })

    it('still takes a free name when it was never started before the app was closed', async () => {
      const record = stored({ torrentStarted: false, later: true, status: 'paused' })
      const rig = await rigWith(record, new Set([place]))
      await rig.m.resume([rig.m.list()[0].id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', fileName: 'Harbour (1)' })
      expect(rig.engine.started[0]).toMatchObject({
        fileName: 'Harbour (1)',
        continuePartial: false
      })
      expect(rig.engine.started[0].torrent?.places[0]).toBe(`${place} (1)\\read me.txt`)
    })

    it('numbers one file before its ending also after the app was closed', async () => {
      const record = stored({ torrentStarted: false, torrentHash: OTHER, fileName: 'film.mkv' })
      const rig = await rigWith(record, new Set([`${folder}\\film.mkv`]))
      expect(rig.engine.started[0]).toMatchObject({
        fileName: 'film (1).mkv',
        continuePartial: false
      })
    })

    it('is kept as started before the engine hears of it', async () => {
      const rig = await waiting()
      expect(rig.store.getDownload(rig.id)?.torrentStarted).toBe(false)
      const { start } = rig.engine
      const seen: unknown[] = []
      rig.engine.start = (spec) => {
        seen.push(rig.store.getDownload(rig.id)?.torrentStarted)
        return start(spec)
      }
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(seen).toEqual([true])
      expect(rig.m.list().map((r) => r.torrentStarted)).toEqual([false, true])
    })

    it('is not kept as started when it is paused before the engine hears of it', async () => {
      const rig = await waiting()
      rig.layout.mockImplementationOnce(async (row) => {
        void rig.m.pause([rig.id])
        return layoutFor(row)
      })
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.m.list()[1]).toMatchObject({ status: 'paused', torrentStarted: false })
    })

    it.each<[string, Error]>([
      ['refused', new JobRefused(REFUSED)],
      ['cut off', new Error('Download engine is not running')]
    ])('still takes a free name after a first start that was %s', async (_name, error) => {
      const rig = await waiting()
      const { start } = rig.engine
      rig.engine.start = async () => {
        throw error
      }
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.m.list()[1]).toMatchObject({ status: 'failed', fileName: 'Harbour' })
      expect(rig.store.getDownload(rig.id)?.torrentStarted).toBe(false)
      rig.engine.start = start
      rig.onDisk.add(place)
      await rig.m.retry([rig.id])
      expect(rig.engine.started[1]).toMatchObject({
        fileName: 'Harbour (1)',
        continuePartial: false
      })
    })

    it.each<[string, (rig: TorrentRig) => void]>([
      ['files', (rig) => void rig.onDisk.add(place)],
      ['a control file', (rig) => void rig.engine.leftovers.add(place)]
    ])('owns %s that a first start left although it was refused', async (_name, write) => {
      const rig = await torrentRig()
      const { start } = rig.engine
      rig.engine.start = async () => {
        write(rig)
        throw new JobRefused(REFUSED)
      }
      await rig.m.addTorrent(HARBOUR)
      const { id } = rig.m.list()[0]
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', torrentStarted: true })
      expect(marked(rig)).toEqual(ALL)
      rig.engine.start = start
      await rig.m.retry([id])
      expect(rig.engine.started).toHaveLength(1)
      expect(rig.engine.started[0]).toMatchObject({ fileName: 'Harbour', continuePartial: true })
      rig.log.length = 0
      await rig.m.remove([id], true)
      expect(rig.log.filter((c) => c.startsWith('remove:'))).toEqual(each('remove', ALL))
    })

    it('stays started when a later start is refused, though nothing is on the disk', async () => {
      const rig = await running()
      rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
      rig.engine.start = async () => {
        throw new JobRefused(REFUSED)
      }
      await rig.m.retry([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', torrentStarted: true })
    })

    it('starts a row with a hash and no chosen files as a torrent, never as its link', async () => {
      const rig = await rigWith(stored({ torrentFiles: null }))
      expect(rig.layout.mock.lastCall?.[0]).toEqual({
        torrentHash: H,
        torrentFiles: '',
        folder,
        fileName: 'Harbour'
      })
      expect(rig.engine.started).toHaveLength(1)
      expect(rig.engine.started[0].torrent).toMatchObject({ hash: H, select: '' })

      const first = await setup()
      first.store.insertDownload(stored({ torrentFiles: null }))
      const layout = vi.fn<Layout>().mockRejectedValue(new Error(REFUSED))
      const refused = await torrentRig({ store: first.store, torrents: { layout } })
      expect(refused.engine.started).toEqual([])
      expect(refused.m.list()[0]).toMatchObject({ status: 'failed', error: REFUSED })
    })

    // By the hash the engine knows what in the torrent's folder is this torrent's.
    it('names its hash to the engine, and a plain download names none', async () => {
      const rig = await running()
      await rig.m.addUrl('https://h/a.zip')
      const asked = vi.spyOn(rig.engine, 'hasLeftovers')
      const discarded = vi.spyOn(rig.engine, 'discard')
      await rig.m.restart(rig.m.list().map((row) => row.id))
      for (const { mock } of [asked, discarded]) {
        // The two rows start again side by side, in no fixed order.
        const named = new Set(mock.calls.map(([file]) => `${file.fileName}: ${file.torrentHash}`))
        expect([...named].sort()).toEqual([`Harbour: ${H}`, 'a.zip: null'])
      }
    })

    it('asks for the layout when it starts a job, not when it resumes one', async () => {
      const rig = await running()
      await rig.m.pause([rig.id])
      rig.layout.mockClear()
      await rig.m.resume([rig.id])
      expect(rig.engine.calls).toContain('resume:job-1')
      expect(rig.layout).not.toHaveBeenCalled()
      await crash(rig)
      expect(rig.engine.started).toHaveLength(2)
      expect(rig.layout).toHaveBeenCalledTimes(1)
    })
  })

  describe('an engine that ends', () => {
    it('carries on after the engine came back', async () => {
      const rig = await running()
      progress(rig, 'job-1', 300000)
      await crash(rig)
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-2' })
      expect(rig.engine.started[1]).toMatchObject({ continuePartial: true, fileName: 'Harbour' })
    })

    it.each<[string, number[]]>([
      ['no byte between', []],
      ['bytes that stay below those of the first time', [0, 100000, 399999, 400000]]
    ])('gives up a torrent that ends aria2 again and again: %s', async (_name, between) => {
      const rig = await running()
      progress(rig, 'job-1', 400000)
      await crash(rig)
      expect(rig.m.list()[0].status).toBe('running')
      for (const doneBytes of between) progress(rig, 'job-2', doneBytes)
      await crash(rig)
      expect(rig.m.list()[0]).toMatchObject({
        status: 'failed',
        error: REFUSED,
        engineJobId: null,
        speedBps: 0
      })
      expect(rig.engine.started).toHaveLength(2)
      await crash(rig)
      expect(rig.engine.started).toHaveLength(2)
    })

    it('lets the next download start in the place of the one it gave up', async () => {
      const rig = await running()
      rig.store.setSetting('maxSimultaneous', 1)
      await rig.m.addUrl('https://h/a.zip')
      await crash(rig)
      await crash(rig)
      expect(rig.m.list().map((r) => r.status)).toEqual(['failed', 'running'])
    })

    it('counts anew once a torrent has come past the bytes of the first time', async () => {
      const rig = await running()
      progress(rig, 'job-1', 400000)
      await crash(rig)
      progress(rig, 'job-2', 100000)
      progress(rig, 'job-2', 400001)
      await crash(rig)
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-3' })
      await crash(rig)
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: REFUSED })
    })

    it.each<[string, (rig: TorrentRig, id: number) => Promise<void>]>([
      ['a Retry', async (rig, id) => rig.m.retry([id])],
      ['a restart', async (rig, id) => rig.m.restart([id])],
      ['the mark for a schedule that is open', async (rig, id) => rig.m.setLater([id], true)]
    ])('starts it again after %s, and counts anew', async (_name, start) => {
      const rig = await running({ scheduleOpen: () => true })
      await crash(rig)
      await crash(rig)
      expect(rig.m.list()[0].status).toBe('failed')
      await start(rig, rig.id)
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', error: null })
      expect(rig.engine.started).toHaveLength(3)
      await crash(rig)
      expect(rig.m.list()[0].status).toBe('running')
      await crash(rig)
      expect(rig.m.list()[0].status).toBe('failed')
    })

    it('counts anew after a resume by hand', async () => {
      const rig = await running()
      await crash(rig)
      await rig.m.pause([rig.id])
      await rig.m.resume([rig.id])
      await crash(rig)
      expect(rig.m.list()[0].status).toBe('running')
    })

    it('counts anew after a pause and a resume while the engine comes back', async () => {
      const rig = await running()
      await crash(rig, async () => {
        await rig.m.pause([rig.id])
        await rig.m.resume([rig.id])
      })
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-2' })
      await crash(rig)
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-3' })
      await crash(rig)
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: REFUSED })
    })

    it('never gives up a torrent that is paused, nor a plain download', async () => {
      const rig = await running()
      await rig.m.addUrl('https://h/a.zip')
      await rig.m.pause([rig.id])
      await crash(rig)
      await crash(rig)
      await crash(rig)
      expect(rig.m.list().map((r) => r.status)).toEqual(['paused', 'running'])
    })
  })

  describe('clicks that come faster than the work behind them', () => {
    type Click = 'pause' | 'resume' | 'retry' | 'restart'

    /** What the list says of its rows and is not so in the engine. */
    function untrue(rig: Rig): string[] {
      const rows = rig.m.list()
      const bad: string[] = []
      for (const row of rows) {
        const job = row.engineJobId === null ? undefined : rig.engine.jobs.get(row.engineJobId)
        if ((row.status === 'running') !== (job === 'runs')) {
          bad.push(`${row.fileName} is ${row.status}, and its job ${job ?? 'is not there'}`)
        }
      }
      for (const [id, state] of rig.engine.jobs) {
        const owned = rows.some((row) => row.engineJobId === id)
        if (state === 'runs' && !owned) bad.push(`${id} runs for no row`)
      }
      const taken = rows.filter((row) => row.status === 'running').length
      const room = taken < rig.store.getSetting('maxSimultaneous')
      if (room && rows.some((row) => row.status === 'queued')) bad.push('a row waits for nothing')
      return bad
    }

    /** Until the work that nobody waits for is through as well. */
    async function quiet(): Promise<void> {
      for (let i = 0; i < 60; i++) await settle()
    }

    const orders: Click[][] = [
      ['pause', 'resume', 'pause', 'resume'],
      ['pause', 'resume', 'restart'],
      ['restart', 'restart'],
      ['restart', 'pause', 'resume']
    ]
    const cases = (['torrent', 'plain'] as const).flatMap((kind) =>
      orders.flatMap((order) =>
        ([0, 2] as const).map((turns) => ({ kind, order, turns, name: order.join(', ') }))
      )
    )

    it.each(cases)('$name, $turns turns apart: a $kind row runs in the end', async (c) => {
      const rig = await torrentRig()
      const { pause } = rig.engine
      rig.engine.pause = async (jobId) => {
        for (let i = 0; i < 5; i++) await settle()
        await pause(jobId)
      }
      rig.files.markFromInternet.mockImplementation(settle)
      await (c.kind === 'torrent' ? rig.m.addTorrent(HARBOUR) : rig.m.addUrl('https://h/a.zip'))
      const { id } = rig.m.list()[0]
      const clicks: Promise<void>[] = []
      for (const click of c.order) {
        clicks.push(rig.m[click]([id]))
        for (let i = 0; i < c.turns; i++) await settle()
      }
      await Promise.all(clicks)
      await quiet()
      expect(rig.m.list()[0].status).toBe('running')
      expect(untrue(rig)).toEqual([])
    })

    /** Numbers from 0 to 1 that are the same for the same seed. */
    function randomFrom(seed: number): () => number {
      let last = seed * 7919
      return () => {
        last = (last * 48271) % 2147483647
        return last / 2147483647
      }
    }

    /** Forty clicks and events in an order the seed gives. What is untrue whenever all is quiet. */
    async function randomOrder(seed: number): Promise<string[]> {
      const random = randomFrom(seed)
      const pick = <T>(from: T[]): T => from[Math.floor(random() * from.length)]
      const lag = async (): Promise<void> => {
        for (let i = Math.floor(random() * 3); i > 0; i--) await settle()
      }
      const rig = await torrentRig()
      const { m, engine } = rig
      rig.store.setSetting('maxSimultaneous', 2)

      // An engine that takes its time, and that a crash cuts off in the middle of a call.
      const { start, pause, resume, cancel } = engine
      let crashes = 0
      const orGone = async (gone: Error): Promise<void> => {
        const before = crashes
        await lag()
        if (before !== crashes || engine.status() !== 'ready') throw gone
      }
      const away = new Error('Download engine is not running')
      engine.start = async (spec) => {
        await orGone(spec.torrent ? new JobRefused(REFUSED) : away)
        return start(spec)
      }
      engine.pause = async (jobId) => {
        await orGone(away)
        await pause(jobId)
      }
      engine.resume = async (jobId) => {
        await orGone(away)
        await resume(jobId)
      }
      engine.cancel = async (jobId) => {
        await cancel(jobId)
        await lag()
      }
      // Each mark takes a turn at least, so that progress comes while a torrent gets its marks.
      rig.files.markFromInternet.mockImplementation(async () => {
        await settle()
        await lag()
      })
      rig.files.remove.mockImplementation(lag)

      const runningJobs = (): string[] =>
        [...engine.jobs].filter(([, state]) => state === 'runs').map(([jobId]) => jobId)

      /**
       * Nobody clicks any more, and the downloads go on. Whether the marks come to an end: each
       * round of them asks for the layout, and one that is cut off makes way for another.
       */
      const marksEnd = async (): Promise<boolean> => {
        let turnsWithout = 0
        for (let turn = 0; turn < 150; turn++) {
          const asked = rig.layout.mock.calls.length
          for (const jobId of runningJobs()) progress(rig, jobId, Math.floor(random() * 700))
          await settle()
          turnsWithout = rig.layout.mock.calls.length === asked ? turnsWithout + 1 : 0
          if (turnsWithout === 15) return true
        }
        return false
      }

      const calls: Promise<unknown>[] = []
      const click = (): void => {
        const row = pick(m.list())
        if (!row) return
        const what = pick<Click>(['pause', 'pause', 'resume', 'resume', 'retry', 'restart'])
        const refused = (err: Error): void => {
          // Another row downloads the same torrent.
          if (what !== 'restart' || err.message !== RUNS_ALREADY) throw err
        }
        calls.push(m[what]([row.id]).catch(refused))
        // A double click on the button that pauses and resumes.
        if (what === 'pause' && random() < 0.4) calls.push(m.resume([row.id]))
      }
      const add = (): void => {
        const torrent = pick([HARBOUR, FILM, null])
        calls.push(torrent ? m.addTorrent(torrent) : m.addUrl('https://h/a.zip'))
      }
      add()
      for (let step = 1; step <= 40; step++) {
        const what = random()
        const job = pick(runningJobs())
        if (what < 0.12) add()
        else if (what < 0.6) click()
        else if (what < 0.68) {
          const row = pick(m.list())
          if (row) calls.push(m.remove([row.id], random() < 0.5))
        } else if (what < 0.76) {
          crashes++
          engine.crash()
          await lag()
          if (random() < 0.5) click()
          if (random() < 0.5) click()
          engine.comeBack()
        } else if (job && what < 0.9) progress(rig, job, Math.floor(random() * 700))
        else if (job && what < 0.95) engine.emit({ type: 'failed', jobId: job, reason: 'no' })
        else if (job) engine.emit({ type: 'done', jobId: job, filePath: 'x' })
        await lag()
        if (step % 8 !== 0) continue
        const bad = (await marksEnd()) ? [] : ['marks are begun again and again']
        await Promise.all(calls.splice(0))
        await quiet()
        bad.push(...untrue(rig))
        if (bad.length > 0) return bad.map((what) => `order ${seed}, step ${step}: ${what}`)
      }
      return []
    }

    it('leave a list that is true, in whatever order they and the events come', async () => {
      const bad: string[] = []
      for (let seed = 1; seed <= 40; seed++) bad.push(...(await randomOrder(seed)))
      expect(bad).toEqual([])
    }, 30000)
  })

  it("shows a torrent's progress and peers", async () => {
    const rig = await running()
    rig.engine.emit({
      type: 'progress',
      jobId: 'job-1',
      doneBytes: 300000,
      totalBytes: 905000,
      speedBps: 5000,
      connections: 14
    })
    expect(rig.m.list()[0]).toMatchObject({
      doneBytes: 300000,
      totalBytes: 905000,
      speedBps: 5000,
      connections: 14
    })
  })

  describe('marks what is on disk while it runs and whenever it stops', () => {
    const everyPlace = ALL.map((file) => [file, FROM])

    it('at the first progress of every job, and at no other', async () => {
      const rig = await running()
      expect(marked(rig)).toEqual([])
      progress(rig, 'job-1', 1000)
      await settle()
      expect(rig.files.markFromInternet.mock.calls).toEqual(everyPlace)
      progress(rig, 'job-1', 2000)
      await settle()
      expect(marked(rig)).toHaveLength(4)
      await crash(rig)
      rig.files.markFromInternet.mockClear()
      progress(rig, 'job-2', 1000)
      await settle()
      expect(rig.files.markFromInternet.mock.calls).toEqual(everyPlace)
    })

    it.each<[string, (rig: TorrentRig, id: number) => Promise<void> | void]>([
      ['it is paused', async (rig, id) => rig.m.pause([id])],
      ['it fails', (rig) => rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'no' })],
      ['it is removed without its files', async (rig, id) => rig.m.remove([id], false)]
    ])('when %s', async (_name, stop) => {
      const rig = await running()
      await stop(rig, rig.id)
      await settle()
      expect(rig.files.markFromInternet.mock.calls).toEqual(everyPlace)
      expect(rig.files.remove).not.toHaveBeenCalled()
    })

    it('when it is given up', async () => {
      const rig = await running()
      await crash(rig)
      expect(marked(rig)).toEqual([])
      await crash(rig)
      expect(rig.m.list()[0].status).toBe('failed')
      expect(marked(rig)).toEqual(ALL)
    })

    it('when it is paused while it waits in the queue', async () => {
      const rig = await rigWith(stored({ status: 'queued' }))
      rig.engine.emit({ type: 'status', status: 'down' })
      await settle()
      rig.files.markFromInternet.mockClear()
      expect(rig.m.list()[0].status).toBe('queued')
      await rig.m.pause([rig.m.list()[0].id])
      expect(marked(rig)).toEqual(ALL)
    })

    it.each(['paused', 'failed'] as const)('when the app starts and it is %s', async (status) => {
      const rig = await rigWith(stored({ status }))
      expect(rig.files.markFromInternet.mock.calls).toEqual(everyPlace)
    })

    it('when the app starts and its schedule has closed since', async () => {
      const rig = await rigWith(stored({ status: 'running', later: true }))
      expect(rig.m.list()[0].status).toBe('paused')
      expect(marked(rig)).toEqual(ALL)
    })

    it.each(['running', 'queued'] as const)(
      'with its first progress when it was %s as the app started',
      async (status) => {
        const rig = await rigWith(stored({ status }))
        expect(rig.m.list()[0].status).toBe('running')
        expect(marked(rig)).toEqual([])
        progress(rig, 'job-1', 1000)
        await settle()
        expect(marked(rig)).toEqual(ALL)
      }
    )

    it('not when the app starts and it waits its turn', async () => {
      const first = await setup()
      first.store.setSetting('maxSimultaneous', 1)
      first.store.insertDownload(sample({ fileName: 'a.zip', folder, status: 'queued' }))
      first.store.insertDownload(stored({ status: 'queued', queuePosition: 2 }))
      const rig = await torrentRig({ store: first.store })
      expect(rig.m.list().map((r) => r.status)).toEqual(['running', 'queued'])
      expect(marked(rig)).toEqual([])
    })

    it('not when the app starts and it is done', async () => {
      const rig = await rigWith(stored({ status: 'done' }))
      expect(rig.layout).not.toHaveBeenCalled()
      expect(marked(rig)).toEqual([])
    })

    it('the chosen files only once it is done, after the others were removed', async () => {
      const rig = await running()
      await finishJob(rig, 'job-1')
      expect(rig.m.list()[0]).toMatchObject({ status: 'done', doneBytes: 905000 })
      expect(rig.files.markFromInternet.mock.calls).toEqual(CHOSEN.map((file) => [file, FROM]))
      expect(rig.log).toEqual([
        'start:job-1',
        ...each('remove', LEFT_OUT),
        ...each('mark', CHOSEN),
        `prune:${place}`
      ])
      rig.log.length = 0
      await rig.m.remove([rig.id], false)
      expect(rig.log).toEqual(each('mark', CHOSEN))
    })

    describe('in a torrent of 5000 files', () => {
      const many = Array.from({ length: 5000 }, (_, i) => `${place}\\${i}.txt`)

      const chosen = many.slice(0, 10)
      const firstTwo = each('mark', many.slice(0, 2))

      /** The torrent runs. What was asked for its start is not in the log any more. */
      async function runningMany(): Promise<TorrentRig & { id: number }> {
        const rig = await running()
        rig.layout.mockImplementation(async (row) => {
          const { job } = layoutFor(row)
          return { job: { ...job, places: many }, all: many, chosen }
        })
        rig.log.length = 0
        return rig
      }

      /** This happens once, while the second file from now on is marked. */
      function onSecondMark(rig: TorrentRig, act: () => void): void {
        let count = 0
        rig.files.markFromInternet.mockImplementation(async (file) => {
          rig.log.push(`mark:${file}`)
          if (++count === 2) act()
        })
      }

      /** The torrent runs, and this happens while the second of its files is marked. */
      async function atSecondMark(act: (rig: TorrentRig, id: number) => void): Promise<TorrentRig> {
        const rig = await runningMany()
        onSecondMark(rig, () => act(rig, rig.id))
        progress(rig, 'job-1', 1000)
        await settle()
        return rig
      }

      it('a pause does not wait behind them', async () => {
        const rig = await atSecondMark((r, id) => void r.m.pause([id]))
        expect(rig.log.slice(0, 3)).toEqual([...firstTwo, 'pause:job-1'])
        expect(rig.log.slice(3)).toEqual(each('mark', many))
      })

      it('nor does a restart', async () => {
        const rig = await atSecondMark((r, id) => void r.m.restart([id]))
        expect(rig.log.slice(0, 3)).toEqual([...firstTwo, 'cancel:job-1'])
        expect(rig.log.slice(3, 5004)).toEqual([`discard:${place}`, ...each('remove', many)])
      })

      it('nor a removal', async () => {
        const rig = await atSecondMark((r, id) => void r.m.remove([id], true))
        expect(rig.log.slice(0, 4)).toEqual([...firstTwo, 'cancel:job-1', `discard:${place}`])
      })

      it('nor the end of the download', async () => {
        const rig = await atSecondMark((r) => {
          r.engine.emit({ type: 'done', jobId: 'job-1', filePath: place })
        })
        expect(rig.log.slice(2, 4)).toEqual(each('remove', many.slice(10, 12)))
      })

      it('nor a resume behind those of a pause, and every file has its mark afterwards', async () => {
        const rig = await runningMany()
        progress(rig, 'job-1', 1000)
        await settle()
        rig.log.length = 0
        const resumed: Promise<void>[] = []
        onSecondMark(rig, () => resumed.push(rig.m.resume([rig.id])))
        await rig.m.pause([rig.id])
        await Promise.all(resumed)
        expect(rig.log).toEqual(['pause:job-1', ...firstTwo, 'resume:job-1'])

        // The rest is made good with the next progress, once.
        progress(rig, 'job-1', 2000)
        await settle()
        expect(rig.log.slice(4)).toEqual(each('mark', many))
        progress(rig, 'job-1', 3000)
        await settle()
        expect(rig.log).toHaveLength(4 + 5000)
      })

      it('while more progress comes, which neither stops them nor brings them again', async () => {
        const rig = await atSecondMark((r) => progress(r, 'job-1', 2000))
        progress(rig, 'job-1', 3000)
        await settle()
        expect(rig.log).toEqual(each('mark', many))
      })

      it('and come to an end when progress falls between a double click and its pause', async () => {
        const rig = await runningMany()
        const { pause } = rig.engine
        // The engine takes a moment to pause, and its job runs on until then.
        rig.engine.pause = async (jobId) => {
          await settle()
          await pause(jobId)
        }
        let count = 0
        rig.files.markFromInternet.mockImplementation(async (file) => {
          rig.log.push(`mark:${file}`)
          // Twenty more while the marks are put on. Without a limit a fault would never end.
          if (++count % 200 === 0 && count <= 4000) progress(rig, 'job-1', 1000 + count)
        })
        rig.layout.mockClear()
        const clicks = [rig.m.pause([rig.id]), rig.m.resume([rig.id])]
        progress(rig, 'job-1', 1000)
        await Promise.all(clicks)
        await settle()
        expect(count).toBe(5000)
        expect(rig.log).toEqual(['pause:job-1', 'resume:job-1', ...each('mark', many)])
        // Once for the marks of the pause, which gave way to the resume, and once for these.
        expect(rig.layout).toHaveBeenCalledTimes(2)
        progress(rig, 'job-1', 9000)
        await settle()
        expect(count).toBe(5000)
      })

      it('nor a resume that comes at once with the pause', async () => {
        const rig = await runningMany()
        progress(rig, 'job-1', 1000)
        await settle()
        rig.log.length = 0
        await Promise.all([rig.m.pause([rig.id]), rig.m.resume([rig.id])])
        expect(rig.log).toEqual(['pause:job-1', 'resume:job-1'])
        progress(rig, 'job-1', 2000)
        await settle()
        expect(rig.log.slice(2)).toEqual(each('mark', many))
      })

      it('and the next stop makes good what was cut short, when it comes first', async () => {
        const rig = await runningMany()
        progress(rig, 'job-1', 1000)
        await settle()
        await Promise.all([rig.m.pause([rig.id]), rig.m.resume([rig.id])])
        rig.log.length = 0
        await rig.m.pause([rig.id])
        expect(rig.log).toEqual(['pause:job-1', ...each('mark', many)])
        await rig.m.resume([rig.id])
        progress(rig, 'job-1', 2000)
        await settle()
        expect(rig.log).toHaveLength(1 + 5000 + 1)
      })

      it('and what was cut short is not owed any more once the layout cannot be had', async () => {
        const rig = await runningMany()
        progress(rig, 'job-1', 1000)
        await settle()
        await Promise.all([rig.m.pause([rig.id]), rig.m.resume([rig.id])])
        rig.layout.mockRejectedValue(new Error(GONE))
        await rig.m.pause([rig.id])
        await rig.m.resume([rig.id])
        rig.layout.mockClear()
        progress(rig, 'job-1', 2000)
        await settle()
        expect(rig.layout).not.toHaveBeenCalled()
      })

      it('and are put on once after a restart, whatever the end of the download left', async () => {
        const rig = await atSecondMark((r) => {
          r.engine.emit({ type: 'done', jobId: 'job-1', filePath: place })
        })
        await rig.m.restart([rig.id])
        let count = 0
        rig.files.markFromInternet.mockImplementation(async () => {
          if (++count % 200 === 0 && count <= 4000) progress(rig, 'job-2', 1000 + count)
        })
        progress(rig, 'job-2', 1000)
        await settle()
        expect(count).toBe(5000)
      })

      it('nor a Retry behind those of a failure', async () => {
        const rig = await runningMany()
        const retried: Promise<void>[] = []
        onSecondMark(rig, () => retried.push(rig.m.retry([rig.id])))
        rig.engine.emit({ type: 'failed', jobId: 'job-1', reason: 'Network problem' })
        await settle()
        await Promise.all(retried)
        expect(rig.log).toEqual([...firstTwo, 'start:job-2'])
        progress(rig, 'job-2', 2000)
        await settle()
        expect(rig.log.slice(3)).toEqual(each('mark', many))
      })

      it('nor a removal without files behind those of the end, which it makes good', async () => {
        const rig = await runningMany()
        const removed: Promise<void>[] = []
        onSecondMark(rig, () => removed.push(rig.m.remove([rig.id], false)))
        await finishJob(rig, 'job-1')
        await Promise.all(removed)
        expect(rig.m.list()).toEqual([])
        expect(rig.log.filter((c) => c.startsWith('mark:'))).toEqual([
          ...firstTwo,
          ...each('mark', chosen)
        ])
        expect(rig.files.prune).toHaveBeenCalledWith(place)
      })
    })

    it('goes on with the other files when one cannot be marked', async () => {
      const rig = await running()
      rig.files.markFromInternet.mockRejectedValueOnce(new Error('EACCES'))
      await rig.m.pause([rig.id])
      expect(marked(rig)).toEqual(ALL)
      expect(rig.m.list()[0]).toMatchObject({ status: 'paused', error: null })
    })

    it('not at all when the layout cannot be had, and nobody is told', async () => {
      const rig = await running()
      rig.layout.mockRejectedValue(new Error(GONE))
      progress(rig, 'job-1', 1000)
      await rig.m.pause([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'paused', error: null })
      expect(rig.engine.calls).toEqual(['start:job-1', 'pause:job-1'])
      await rig.m.remove([rig.id], false)
      expect(rig.m.list()).toEqual([])
      expect(marked(rig)).toEqual([])
    })

    it('not before its first start: it has written nothing yet', async () => {
      const rig = await waiting()
      rig.layout.mockClear()
      await rig.m.pause([rig.id])
      await rig.m.remove([rig.id], false)
      expect(rig.layout).not.toHaveBeenCalled()
      expect(marked(rig)).toEqual([])
      expect(rig.log).toEqual(['start:job-1'])
    })
  })

  describe('when it is done', () => {
    it('clears the empty folders when it is done', async () => {
      const rig = await running()
      await finishJob(rig, 'job-1')
      expect(rig.files.prune).toHaveBeenCalledTimes(1)
      expect(rig.files.prune).toHaveBeenCalledWith(place)
      expect(rig.log.at(-1)).toBe(`prune:${place}`)
    })

    it('prunes nothing for a torrent of one file', async () => {
      const rig = await torrentRig()
      await rig.m.addTorrent(FILM)
      await finishJob(rig, 'job-1')
      expect(rig.log).toEqual(['start:job-1', `mark:${folder}\\film.mkv`])
    })

    it('marks its files also when a file left out cannot be removed', async () => {
      const rig = await running()
      rig.files.remove.mockRejectedValueOnce(new Error('EBUSY'))
      await finishJob(rig, 'job-1')
      expect(rig.m.list()[0]).toMatchObject({ status: 'done', error: null })
      expect(marked(rig)).toEqual(CHOSEN)
      expect(rig.files.prune).toHaveBeenCalledWith(place)
    })

    it('marks its files also when it is cleared from the list at once', async () => {
      const rig = await running()
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: place })
      expect(rig.m.clearFinished()).toBe(1)
      await settle()
      expect(marked(rig)).toEqual(CHOSEN)
    })

    it('leaves the files of a new job alone when it ended while a restart waited', async () => {
      const rig = await running()
      const restarting = rig.m.restart([rig.id])
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: place })
      await restarting
      await settle()
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', engineJobId: 'job-2' })
      expect(rig.log.at(-1)).toBe('start:job-2')
    })
  })

  describe('deleting and restarting', () => {
    // Were the app to end in the middle, a control file left there would count deleted files as there.
    it('deletes the control files, then what the torrent wrote, then the empty folders', async () => {
      const rig = await running()
      await rig.m.remove([rig.id], true)
      expect(rig.log).toEqual([
        'start:job-1',
        'cancel:job-1',
        `discard:${place}`,
        ...each('remove', ALL),
        `prune:${place}`
      ])
      expect(rig.m.list()).toEqual([])
      expect(rig.store.listDownloads()).toEqual([])

      const done = await running()
      await finishJob(done, 'job-1')
      done.log.length = 0
      await done.m.remove([done.id], true)
      expect(done.log).toEqual([`discard:${place}`, ...each('remove', CHOSEN), `prune:${place}`])
    })

    it('deletes no file when the control files cannot be deleted', async () => {
      const rig = await running()
      rig.engine.discard = async () => {
        throw inUse()
      }
      await rig.m.restart([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: FILES_KEPT })
      await expect(rig.m.remove([rig.id], true)).rejects.toThrow('Could not delete Harbour')
      expect(rig.files.remove).not.toHaveBeenCalled()
    })

    it('deletes the chosen files of a torrent that ends while its removal waits', async () => {
      const rig = await running()
      const removing = rig.m.remove([rig.id], true)
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: place })
      await removing
      expect(rig.log.filter((c) => c.startsWith('remove:'))).toEqual(each('remove', CHOSEN))
    })

    it('deletes one file, and prunes nothing, for a torrent of one file', async () => {
      const rig = await torrentRig()
      await rig.m.addTorrent(FILM)
      await rig.m.remove([rig.m.list()[0].id], true)
      const file = `${folder}\\film.mkv`
      expect(rig.log).toEqual(['start:job-1', 'cancel:job-1', `discard:${file}`, `remove:${file}`])
    })

    it('deletes the other files when one cannot be deleted, and says so', async () => {
      const rig = await running()
      rig.files.remove.mockRejectedValueOnce(new Error('EBUSY'))
      await expect(rig.m.remove([rig.id], true)).rejects.toThrow('Could not delete Harbour')
      expect(rig.files.remove.mock.calls.map(([file]) => file)).toEqual(ALL)
      expect(rig.log.at(-1)).toBe(`prune:${place}`)
      expect(rig.m.list()).toEqual([])
    })

    it('deletes nothing when the layout cannot be had, and the row goes all the same', async () => {
      const rig = await running()
      rig.layout.mockRejectedValue(new Error(GONE))
      await expect(rig.m.remove([rig.id], true)).rejects.toThrow('Could not delete Harbour')
      expect(rig.log).toEqual(['start:job-1', 'cancel:job-1'])
      expect(rig.m.list()).toEqual([])
      expect(rig.store.listDownloads()).toEqual([])
    })

    it('deletes nothing for a torrent that was never started, and that is no failure', async () => {
      const rig = await waiting()
      rig.onDisk.add(place)
      rig.layout.mockRejectedValue(new Error(GONE))
      await rig.m.remove([rig.id], true)
      expect(rig.log).toEqual(['start:job-1'])
      expect(rig.m.list()).toHaveLength(1)
    })

    it('neither deletes nor marks what stands at the place of a torrent never started', async () => {
      const record = stored({ torrentStarted: false, later: true, status: 'paused' })
      for (const withFiles of [true, false]) {
        const rig = await rigWith(record, new Set([place]))
        await rig.m.remove([rig.m.list()[0].id], withFiles)
        expect(rig.log).toEqual([])
        expect(rig.layout).not.toHaveBeenCalled()
        expect(rig.m.list()).toEqual([])
      }
      const rig = await rigWith(record, new Set([place]))
      await rig.m.restart([rig.m.list()[0].id])
      expect(rig.log).toEqual(['start:job-1'])
      expect(rig.engine.started[0].fileName).toBe('Harbour (1)')
    })

    it('deletes nothing when a torrent that was never started is restarted', async () => {
      const rig = await waiting()
      rig.onDisk.add(place)
      await rig.m.restart([rig.id])
      expect(rig.log).toEqual(['start:job-1'])
      expect(rig.m.list()[1]).toMatchObject({ status: 'queued', error: null })
      rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
      await settle()
      expect(rig.engine.started[1]).toMatchObject({
        fileName: 'Harbour (1)',
        continuePartial: false
      })
    })

    it.each(['running', 'done'] as const)(
      'restart clears every place first, for a row that is %s',
      async (status) => {
        const rig = await running()
        progress(rig, 'job-1', 300000)
        await settle()
        if (status === 'done') await finishJob(rig, 'job-1')
        rig.log.length = 0
        await rig.m.restart([rig.id])
        expect(rig.log).toEqual([
          ...(status === 'done' ? [] : ['cancel:job-1']),
          `discard:${place}`,
          ...each('remove', ALL),
          `prune:${place}`,
          'start:job-2'
        ])
        expect(rig.engine.started[1]).toMatchObject({ fileName: 'Harbour', continuePartial: false })
        expect(rig.m.list()[0]).toMatchObject({ status: 'running', doneBytes: 0 })
      }
    )

    it('removes the chosen files only when a restart of a done torrent still waits', async () => {
      const rig = await running()
      await finishJob(rig, 'job-1')
      rig.log.length = 0
      const restarting = rig.m.restart([rig.id])
      await rig.m.remove([rig.id], true)
      await restarting
      expect(rig.log.filter((c) => c.startsWith('remove:'))).toEqual(each('remove', CHOSEN))
      expect(rig.m.list()).toEqual([])
    })

    it('fails a restart that cannot delete a file, and marks what is left', async () => {
      const rig = await running()
      rig.files.remove.mockRejectedValueOnce(inUse())
      await rig.m.restart([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: FILES_KEPT })
      expect(rig.engine.started).toHaveLength(1)
      expect(marked(rig)).toEqual(ALL)
    })

    it('says why the layout cannot be had when a restart needs it', async () => {
      const rig = await running()
      rig.layout.mockRejectedValue(new Error(GONE))
      await rig.m.restart([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: GONE })
      expect(rig.files.remove).not.toHaveBeenCalled()
    })

    describe('restarted while the queue is full', () => {
      /** The torrent was restarted, and waits behind a plain download that runs as job-1. */
      async function restarted(inFolder: string[]): Promise<TorrentRig> {
        const first = await setup()
        first.store.setSetting('maxSimultaneous', 1)
        first.store.insertDownload(sample({ fileName: 'a.zip', folder, status: 'queued' }))
        first.store.insertDownload(stored({ status: 'paused', queuePosition: 2, doneBytes: 1000 }))
        const onDisk = new Set([place, ...inFolder])
        const rig = await torrentRig({ store: first.store }, onDisk)
        // As Windows does it: a folder with something in it stays.
        rig.files.prune?.mockImplementation(async (p) => {
          if (![...onDisk].some((file) => file.startsWith(`${p}\\`))) onDisk.delete(p)
        })
        await rig.m.restart([rig.m.list()[1].id])
        expect(rig.m.list()[1]).toMatchObject({ status: 'queued', doneBytes: 0 })
        return rig
      }

      async function letItStart(rig: TorrentRig): Promise<void> {
        rig.log.length = 0
        rig.engine.emit({ type: 'done', jobId: 'job-1', filePath: 'x' })
        await settle()
        expect(rig.engine.started).toHaveLength(2)
      }

      it('leaves alone what comes to its emptied place', async () => {
        const rig = await restarted(ALL)
        expect(rig.m.list()[1].torrentStarted).toBe(false)
        rig.onDisk.add(place)
        await letItStart(rig)
        expect(rig.engine.started[1]).toMatchObject({
          fileName: 'Harbour (1)',
          continuePartial: false
        })
        expect(rig.m.list()[1].torrentStarted).toBe(true)
      })

      it('keeps its place when a file of the owner has kept the folder there', async () => {
        const rig = await restarted([...ALL, `${place}\\notes.txt`])
        expect(rig.m.list()[1].torrentStarted).toBe(true)
        await letItStart(rig)
        expect(rig.engine.started[1].fileName).toBe('Harbour')
      })
    })

    describe('while another row downloads the same torrent', () => {
      /** The torrent is done, and has been added once more: that row runs as job-2. */
      async function twice(): Promise<TorrentRig & { id: number }> {
        const rig = await running()
        await finishJob(rig, 'job-1')
        await rig.m.addTorrent(HARBOUR)
        expect(rig.m.list().map((row) => row.status)).toEqual(['done', 'running'])
        rig.log.length = 0
        return rig
      }

      it.each(['running', 'paused'])('refuses a restart, the other being %s', async (status) => {
        const rig = await twice()
        if (status === 'paused') await rig.m.pause([rig.m.list()[1].id])
        rig.log.length = 0
        const before = rig.m.list()[0]
        await expect(rig.m.restart([rig.id])).rejects.toThrow(RUNS_ALREADY)
        expect(rig.log).toEqual([])
        expect(rig.m.list()[0]).toEqual(before)
      })

      it('restarts it once the other is done, and then not the other', async () => {
        const rig = await twice()
        await finishJob(rig, 'job-2')
        const [one, other] = rig.m.list().map((row) => row.id)
        await expect(rig.m.restart([one, other])).rejects.toThrow(RUNS_ALREADY)
        expect(rig.m.list().map((row) => row.status)).toEqual(['running', 'done'])
        expect(rig.engine.started).toHaveLength(3)
      })

      it('restarts the row that downloads it', async () => {
        const rig = await twice()
        await rig.m.restart([rig.m.list()[1].id])
        expect(rig.m.list().map((row) => row.status)).toEqual(['done', 'running'])
        expect(rig.engine.started).toHaveLength(3)
      })
    })

    it('counts every file of a done torrent as its own again once a new job runs', async () => {
      const rig = await running()
      await finishJob(rig, 'job-1')
      rig.files.remove.mockRejectedValueOnce(inUse())
      await rig.m.restart([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'failed', error: FILES_KEPT })
      await rig.m.retry([rig.id])
      expect(rig.engine.started).toHaveLength(2)
      rig.log.length = 0
      await rig.m.remove([rig.id], true)
      expect(rig.log.filter((c) => c.startsWith('remove:'))).toEqual(each('remove', ALL))
    })

    it('does not fail for a folder that cannot be cleared', async () => {
      const rig = await running()
      rig.files.prune?.mockRejectedValue(new Error('EBUSY'))
      await rig.m.restart([rig.id])
      expect(rig.m.list()[0]).toMatchObject({ status: 'running', error: null })
      await rig.m.remove([rig.id], true)
      expect(rig.m.list()).toEqual([])
    })
  })
})
