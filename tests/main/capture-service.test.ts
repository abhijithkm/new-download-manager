import type { Peer } from '../../src/main/capture/messages'
import { createCapture, type Capture, type CaptureDeps } from '../../src/main/capture/service'
import type {
  AddResult,
  CapturedDownload,
  CapturedResult,
  NewVideo
} from '../../src/main/downloads/manager'
import { defaultSettings } from '../../src/main/settings/settings'
import type { TorrentLook, TorrentService } from '../../src/main/torrent/service'
import type { TabAsk, TabOffer } from '../../src/main/video/tab'
import type { AppMessage } from '../../src/shared/capture'
import type { OutsideTorrent, Settings } from '../../src/shared/types'

type FakePeer = Peer & { sent: AppMessage[] }

function peer(id: number): FakePeer {
  const sent: AppMessage[] = []
  return { id, browser: 'edge', sent, send: (message) => void sent.push(message) }
}

const OFFER = {
  type: 'offer',
  offerId: 3,
  url: 'https://page.test/get?id=5',
  finalUrl: 'https://cdn.test/files/a.zip',
  fileName: 'a.zip',
  mime: 'application/zip',
  totalBytes: 5000,
  referrer: 'https://page.test/dl',
  cookie: 'sid=1',
  userAgent: 'UA/1'
}

const LATER = {
  type: 'later',
  url: 'https://cdn.test/files/a.zip',
  referrer: 'https://page.test/dl',
  cookie: 'sid=1',
  userAgent: 'UA/1'
}

const ADDED: CapturedResult = { ok: true, id: 7 }
const NOT_ADDED: CapturedResult = { ok: false, message: 'Server answered 403' }
const UNUSABLE = 'The browser sent something this app cannot use'

const LOGIN = {
  domain: 'video.test',
  hostOnly: false,
  path: '/',
  secure: true,
  httpOnly: true,
  expires: 1798761600,
  name: 'sid',
  value: 'login-secret'
}

/** A browser asks about a tab's video. */
const VIDEO = {
  type: 'video',
  askId: 7,
  tab: 'https://www.video.test/watch?v=1',
  title: 'My clip',
  pages: ['https://embed.test/p/9', 'https://www.video.test/watch?v=1'],
  media: [
    {
      kind: 'stream',
      url: 'https://cdn.test/hls/master.m3u8',
      mime: 'application/x-mpegurl',
      totalBytes: null,
      from: 'https://www.video.test/watch?v=1'
    },
    {
      kind: 'file',
      url: 'https://cdn.test/v/clip.mp4',
      mime: 'video/mp4',
      totalBytes: 5242880,
      from: null
    }
  ],
  here: 1,
  player: 'one',
  userAgent: 'UA 1',
  login: [{ ...LOGIN, domain: '.Video.Test' }]
}

const FILE: Omit<CapturedDownload, 'cookie'> = {
  url: 'https://cdn.test/v/clip.mp4',
  sourcePage: 'https://www.video.test/watch?v=1',
  referrer: null,
  userAgent: 'UA 1',
  expect: { totalBytes: 5242880, mime: 'video/mp4', fileName: 'My clip.mp4' }
}

/** A video in one quality, as the look at the tab made it. */
function quality(height: number, title: string): NewVideo {
  return {
    url: 'https://embed.test/p/9',
    title,
    format: `${height}+audio`,
    totalBytes: null,
    sourcePage: 'https://www.video.test/watch?v=1',
    cookies: [LOGIN]
  }
}

/** What a tab offers: its player's file, then two qualities. */
function listOf(title = 'The clip'): Extract<TabOffer, { ok: true }> {
  return {
    ok: true,
    title,
    rows: [
      { line: "This player's file · MP4 · 5.0 MB", media: 1 },
      { line: '1080p · MP4', media: null },
      { line: '720p · MP4', media: null }
    ],
    preferred: 1,
    picks: [
      { kind: 'file', file: FILE },
      { kind: 'video', video: quality(1080, title) },
      { kind: 'video', video: quality(720, title) }
    ]
  }
}

/** Calls of one of the app's functions that wait until the test answers them. */
interface Calls<Given, Answer> {
  /** What it was called with, in order. */
  given: Given[]
  call(given: Given): Promise<Answer>
  /** The nth call (from 0) ends this way. */
  end(answer: Answer | Error, n?: number): Promise<void>
}

interface Rig {
  capture: Capture
  /** The settings the app has now. Change them through change(). */
  settings: Settings
  /** What was asked of the rest of the app, in order: 'stopCountdown', 'addCaptured', 'drop 7', … */
  log: string[]
  /** What addCaptured was called with, in order. */
  asked: CapturedDownload[]
  /** Every patch handed to updateSettings. */
  updates: Partial<Settings>[]
  peers: FakePeer[]
  engineUp: boolean
  /** The looks at a tab for its video. */
  finds: Calls<TabAsk, TabOffer>
  /** The videos handed to the list of downloads. */
  videos: Calls<NewVideo, AddResult>
  /** The looks at what may be a torrent file. */
  looks: Calls<Parameters<TorrentService['fromBrowser']>[0], TorrentLook | null>
  /** The torrents the window was handed. */
  shown: OutsideTorrent[]
  /** The app's first request for the nth captured download (from 0) ends this way. */
  answer(result: CapturedResult | Error, n?: number): Promise<void>
  /** The settings change, as if through the Settings screen. */
  change(patch: Partial<Settings>): void
}

/** Lets what follows an answer run. Timers may be fake, so nothing here waits on one. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function calls<Given, Answer>(onCall: () => void): Calls<Given, Answer> {
  const given: Given[] = []
  const pending: { resolve(answer: Answer): void; reject(e: Error): void }[] = []
  return {
    given,
    call(one) {
      onCall()
      given.push(one)
      return new Promise((resolve, reject) => pending.push({ resolve, reject }))
    },
    async end(answer, n = 0) {
      if (answer instanceof Error) pending[n].reject(answer)
      else pending[n].resolve(answer)
      await flush()
    }
  }
}

function rig(over: Partial<Settings> = {}, deps: Partial<CaptureDeps> = {}): Rig {
  const log: string[] = []
  const asked: CapturedDownload[] = []
  const updates: Partial<Settings>[] = []
  const pending: { resolve(r: CapturedResult): void; reject(e: Error): void }[] = []
  const listeners = new Set<(now: Settings, changed: (keyof Settings)[]) => void>()
  const finds = calls<TabAsk, TabOffer>(() => void log.push('find'))
  const videos = calls<NewVideo, AddResult>(() => void log.push('addVideo'))
  const looks: Rig['looks'] = calls(() => void log.push('fromBrowser'))
  const shown: OutsideTorrent[] = []
  const r: Rig = {
    capture: undefined as unknown as Capture,
    settings: { ...defaultSettings('C:\\dl-base'), ...over },
    log,
    asked,
    updates,
    peers: [],
    engineUp: true,
    finds,
    videos,
    looks,
    shown,
    async answer(result, n = 0) {
      if (result instanceof Error) pending[n].reject(result)
      else pending[n].resolve(result)
      await flush()
    },
    change(patch) {
      r.settings = { ...r.settings, ...patch }
      for (const cb of listeners) cb(r.settings, Object.keys(patch) as (keyof Settings)[])
    }
  }
  r.capture = createCapture({
    settings: () => r.settings,
    updateSettings: (patch) => void updates.push(patch),
    onSettingsChange: (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    peers: () => r.peers,
    addCaptured: (d) => {
      log.push('addCaptured')
      asked.push(d)
      return new Promise((resolve, reject) => pending.push({ resolve, reject }))
    },
    drop: async (id) => void log.push(`drop ${id}`),
    engineUp: () => r.engineUp,
    stopCountdown: () => void log.push('stopCountdown'),
    announce: (id, fallbackName, title) =>
      void log.push(`announce ${id} ${fallbackName}: ${title}`),
    refused: (message) => void log.push(`refused ${message}`),
    video: { find: finds.call, addVideo: videos.call },
    torrent: {
      fromBrowser: looks.call,
      show: (what) => {
        log.push('show')
        shown.push(what)
      }
    },
    ...deps
  })
  return r
}

afterEach(() => {
  vi.useRealTimers()
})

describe('hello', () => {
  it('is answered with the protocol number and the rules of the settings', () => {
    const r = rig({
      blockedTypes: ['pdf'],
      captureMinSizeOn: true,
      captureMinSizeKb: 100,
      captureOffSites: ['x.test']
    })
    const p = peer(1)
    r.capture.message(p, { type: 'hello', protocol: 1, browser: 'edge' })
    expect(p.sent).toEqual([
      {
        type: 'state',
        protocol: 1,
        video: true,
        capture: true,
        blockedTypes: ['pdf'],
        minBytes: 102400,
        offSites: ['x.test']
      }
    ])
    expect(r.log).toEqual([])
  })

  it('says so when this app has no video work', () => {
    const r = rig({}, { video: undefined })
    const p = peer(1)
    r.capture.message(p, { type: 'hello', protocol: 1, browser: 'edge' })
    expect(p.sent).toMatchObject([{ type: 'state', video: false }])
  })
})

describe('an offer', () => {
  it('is asked of the server as the browser saw it, after a shut-down countdown is stopped', () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
    expect(r.asked).toEqual([
      {
        url: 'https://cdn.test/files/a.zip',
        sourcePage: 'https://page.test/dl',
        cookie: 'sid=1',
        userAgent: 'UA/1',
        expect: { totalBytes: 5000, mime: 'application/zip', fileName: 'a.zip' }
      }
    ])
    // Nothing is said before the server has answered: the browser still holds its copy.
    expect(p.sent).toEqual([])
  })

  it('is accepted once the download is in the list, and the window is told', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    expect(p.sent).toEqual([{ type: 'accepted', offerId: 3 }])
    expect(r.log).toEqual(['stopCountdown', 'addCaptured', 'announce 7 a.zip: Download started'])
  })

  it.each<[string, Partial<Settings>]>([
    ['its ending is blocked', { blockedTypes: ['zip'] }],
    ['capture is off', { captureOn: false }],
    ['the site it comes from is switched off', { captureOffSites: ['page.test'] }],
    ['it is smaller than the smallest size', { captureMinSizeOn: true, captureMinSizeKb: 10 }]
  ])("is declined by the app's own settings when %s", (_name, settings) => {
    const r = rig(settings)
    const p = peer(1)
    r.capture.message(p, OFFER)
    expect(p.sent).toEqual([{ type: 'declined', offerId: 3 }])
    expect(r.log).toEqual(['stopCountdown'])
  })

  it('is declined while the download engine is down', () => {
    const r = rig()
    r.engineUp = false
    const p = peer(1)
    r.capture.message(p, OFFER)
    expect(p.sent).toEqual([{ type: 'declined', offerId: 3 }])
    expect(r.log).toEqual(['stopCountdown'])
  })

  it('is declined when the server does not give the file, and nothing is shown', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(NOT_ADDED)
    expect(p.sent).toEqual([{ type: 'declined', offerId: 3 }])
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
  })

  it('is declined when adding fails altogether', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(new Error('the store is closed'))
    expect(p.sent).toEqual([{ type: 'declined', offerId: 3 }])
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
  })

  it('is declined at once when it is not well formed but its id can be read', () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, { ...OFFER, offerId: 4, cookie: 'sid=1\r\nX-Evil: 1' })
    expect(p.sent).toEqual([{ type: 'declined', offerId: 4 }])
    expect(r.log).toEqual([])
  })

  it('is answered once when it is sent twice while the server is asked', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    r.capture.message(p, OFFER)
    expect(r.asked).toHaveLength(1)
    await r.answer(ADDED)
    expect(p.sent).toEqual([{ type: 'accepted', offerId: 3 }])
  })

  it('from two browsers under the same id is answered each on its own', async () => {
    const r = rig()
    const a = peer(1)
    const b = peer(2)
    r.capture.message(a, { ...OFFER, offerId: 1 })
    r.capture.message(b, { ...OFFER, offerId: 1, finalUrl: 'https://cdn.test/files/b.zip' })
    await r.answer({ ok: true, id: 8 }, 1)
    expect(a.sent).toEqual([])
    expect(b.sent).toEqual([{ type: 'accepted', offerId: 1 }])
    await r.answer(NOT_ADDED, 0)
    expect(a.sent).toEqual([{ type: 'declined', offerId: 1 }])
    expect(b.sent).toEqual([{ type: 'accepted', offerId: 1 }])
    // What one browser takes back is not the other's.
    r.capture.message(a, { type: 'withdraw', offerId: 1 })
    expect(r.log).not.toContain('drop 8')
    r.capture.message(b, { type: 'withdraw', offerId: 1 })
    await flush()
    expect(r.log).toContain('drop 8')
  })
})

/** A torrent file a browser is about to save. */
const TORRENT_OFFER = {
  ...OFFER,
  finalUrl: 'https://cdn.test/files/x.torrent',
  fileName: 'x.torrent',
  mime: 'application/octet-stream'
}

const TORRENT = { id: 2, name: 'Harbour', files: [{ n: 1, path: 'readme.txt', bytes: 1000 }] }

describe('an offer that looks like a torrent', () => {
  it('opens a torrent file a browser offers, and lets the browser drop its copy', async () => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    r.capture.message(p, TORRENT_OFFER)
    // The cookie is the one for finalUrl. Where the download started can be another site.
    expect(r.looks.given).toEqual([
      {
        url: 'https://cdn.test/files/x.torrent',
        referrer: 'https://page.test/dl',
        cookie: 'sid=1',
        userAgent: 'UA/1'
      }
    ])
    expect(p.sent).toEqual([])
    await r.looks.end({ ok: true, offer: TORRENT })
    expect(p.sent).toEqual([{ type: 'accepted', offerId: 3 }])
    expect(r.shown).toEqual([{ offer: TORRENT }])
    // There is no row, so there is nothing to take back either.
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await flush()
    expect(r.log).toEqual(['stopCountdown', 'fromBrowser', 'show'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each<[string, TorrentLook | null | Error]>([
    ['is none', null],
    ['cannot be used', { ok: false, message: 'This torrent file is damaged' }],
    ['cannot be looked at', new Error('no')]
  ])('takes what is no torrent as a plain download: it %s', async (_name, look) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, TORRENT_OFFER)
    await r.looks.end(look)
    expect(p.sent).toEqual([])
    expect(r.asked).toEqual([
      {
        url: 'https://cdn.test/files/x.torrent',
        sourcePage: 'https://page.test/dl',
        cookie: 'sid=1',
        userAgent: 'UA/1',
        expect: { totalBytes: 5000, mime: 'application/octet-stream', fileName: 'x.torrent' }
      }
    ])
    await r.answer(ADDED)
    expect(p.sent).toEqual([{ type: 'accepted', offerId: 3 }])
    expect(r.log).toEqual([
      'stopCountdown',
      'fromBrowser',
      'addCaptured',
      'announce 7 x.torrent: Download started'
    ])
    // Its row can be taken back like any other.
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await flush()
    expect(r.log.at(-1)).toBe('drop 7')
  })

  it.each([
    ['its name in capitals', { fileName: 'X.TORRENT' }],
    ['its type alone', { fileName: 'get.php', mime: 'application/x-bittorrent' }],
    ['a size that is not known', { totalBytes: null }],
    ['16 MiB', { totalBytes: 16777216 }]
  ])('is known by its name or its type, up to 16 MiB: %s', (_name, over) => {
    const r = rig()
    r.capture.message(peer(1), { ...TORRENT_OFFER, ...over })
    expect(r.log).toEqual(['stopCountdown', 'fromBrowser'])
  })

  it.each([
    ['film.mkv', { fileName: 'film.mkv' }],
    ['x.torrent.exe', { fileName: 'x.torrent.exe' }],
    ['x.torrent of 17 MiB', { totalBytes: 17 * 1024 * 1024 }],
    ['one byte too many', { totalBytes: 16777217 }]
  ])('asks only about what looks like a torrent, not about %s', (_name, over) => {
    const r = rig()
    r.capture.message(peer(1), { ...TORRENT_OFFER, ...over })
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
  })

  it('is a plain download for an app without torrents', () => {
    const r = rig({}, { torrent: undefined })
    r.capture.message(peer(1), TORRENT_OFFER)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
  })

  const FOUND: TorrentLook = { ok: true, offer: TORRENT }
  it.each<[string, TorrentLook | null, (r: Rig, p: Peer) => void]>([
    ['a torrent', FOUND, (r, p) => r.capture.message(p, { type: 'withdraw', offerId: 3 })],
    ['no torrent', null, (r, p) => r.capture.message(p, { type: 'withdraw', offerId: 3 })],
    ['a torrent, the browser gone', FOUND, (r, p) => r.capture.gone(p)],
    ['no torrent, the browser gone', null, (r, p) => r.capture.gone(p)],
    ['a torrent, the app closing', FOUND, (r) => r.capture.stop()],
    ['no torrent, the app closing', null, (r) => r.capture.stop()]
  ])('shows nothing for an offer that was withdrawn meanwhile: %s', async (_name, look, end) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, TORRENT_OFFER)
    end(r, p)
    await r.looks.end(look)
    expect(r.log).toEqual(['stopCountdown', 'fromBrowser'])
    expect(p.sent).toEqual([])
  })

  it('that is withdrawn after the look, while the server is asked, is taken out again', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, TORRENT_OFFER)
    await r.looks.end(null)
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await r.answer(ADDED)
    expect(r.log).toEqual(['stopCountdown', 'fromBrowser', 'addCaptured', 'drop 7'])
    expect(p.sent).toEqual([])
  })

  it('is looked at and answered once when it is sent twice', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, TORRENT_OFFER)
    r.capture.message(p, TORRENT_OFFER)
    expect(r.looks.given).toHaveLength(1)
    await r.looks.end(FOUND)
    expect(p.sent).toEqual([{ type: 'accepted', offerId: 3 }])
    expect(r.shown).toHaveLength(1)
  })

  it('can be offered again once it was answered', async () => {
    const r = rig()
    const p = peer(1)
    for (const n of [0, 1]) {
      r.capture.message(p, TORRENT_OFFER)
      await r.looks.end(FOUND, n)
    }
    expect(p.sent).toHaveLength(2)
    expect(r.shown).toHaveLength(2)
  })

  it('leaves a torrent the rules keep with the browser', () => {
    const r = rig({ blockedTypes: ['torrent'] })
    const p = peer(1)
    r.capture.message(p, TORRENT_OFFER)
    expect(p.sent).toEqual([{ type: 'declined', offerId: 3 }])
    expect(r.log).toEqual(['stopCountdown'])
  })
})

describe('a withdraw', () => {
  it('while the server is asked: the download goes again as soon as it is there, and nothing is said', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
    await r.answer(ADDED)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured', 'drop 7'])
    expect(p.sent).toEqual([])
  })

  it('while the server is asked, and the server then refuses: nothing is said', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await r.answer(NOT_ADDED)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
    expect(p.sent).toEqual([])
  })

  it('59 seconds after "accepted": the download goes again', async () => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    await vi.advanceTimersByTimeAsync(59000)
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await flush()
    expect(r.log).toContain('drop 7')
  })

  it('61 seconds after "accepted": the download stays', async () => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    await vi.advanceTimersByTimeAsync(61000)
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await flush()
    expect(r.log).not.toContain('drop 7')
  })

  it('twice: the download is taken out once', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await flush()
    expect(r.log.filter((entry) => entry === 'drop 7')).toHaveLength(1)
  })

  it('for an offer nobody made: nothing happens', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, { type: 'withdraw', offerId: 9 })
    await flush()
    expect(r.log).toEqual([])
    expect(p.sent).toEqual([])
  })

  it.each([
    ['after "accepted"', false],
    ['while the server is asked', true]
  ])('%s never takes out a row that was in the list before the offer', async (_name, early) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    if (early) r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await r.answer({ ok: true, id: 7, continued: true })
    if (!early) r.capture.message(p, { type: 'withdraw', offerId: 3 })
    await flush()
    expect(r.log.filter((entry) => entry.startsWith('drop'))).toEqual([])
    expect(p.sent).toEqual(early ? [] : [{ type: 'accepted', offerId: 3 }])
  })
})

describe('a browser that goes away', () => {
  it('while the server is asked: the download goes again as soon as it is there', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    r.capture.gone(p)
    await r.answer(ADDED)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured', 'drop 7'])
    expect(p.sent).toEqual([])
  })

  it('after "accepted": the download stays, the browser may have let go of its copy', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    r.capture.gone(p)
    await flush()
    expect(r.log).not.toContain('drop 7')
  })

  it("leaves another browser's offer alone", async () => {
    const r = rig()
    const a = peer(1)
    const b = peer(2)
    r.capture.message(a, OFFER)
    r.capture.message(b, OFFER)
    r.capture.gone(a)
    await r.answer({ ok: true, id: 8 }, 1)
    expect(b.sent).toEqual([{ type: 'accepted', offerId: 3 }])
    expect(r.log).not.toContain('drop 8')
  })
})

describe('"Download later"', () => {
  it('is added with its mark, after a shut-down countdown is stopped', () => {
    const r = rig()
    r.capture.message(peer(1), LATER)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
    expect(r.asked).toEqual([
      {
        url: 'https://cdn.test/files/a.zip',
        sourcePage: 'https://page.test/dl',
        cookie: 'sid=1',
        userAgent: 'UA/1',
        later: true
      }
    ])
  })

  it('says "Saved for later" once the download is in the list', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, LATER)
    await r.answer(ADDED)
    expect(r.log).toContain('announce 7 https://cdn.test/files/a.zip: Saved for later')
    expect(p.sent).toEqual([])
  })

  it('says why when the download is not added', async () => {
    const r = rig()
    r.capture.message(peer(1), LATER)
    await r.answer(NOT_ADDED)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured', 'refused Server answered 403'])
  })

  it('names the address when adding fails altogether', async () => {
    const r = rig()
    r.capture.message(peer(1), LATER)
    await r.answer(new Error('the store is closed'))
    expect(r.log).toEqual(['stopCountdown', 'addCaptured', 'refused https://cdn.test/files/a.zip'])
  })

  it.each([
    [
      'a magnet link',
      { url: `magnet:?xt=urn:btih:${'a'.repeat(40)}` },
      'Click the magnet link itself, or paste it into Add URL, to choose its files'
    ],
    [
      'a magnet link in capitals',
      { url: `MAGNET:?xt=urn:btih:${'a'.repeat(40)}` },
      'Click the magnet link itself, or paste it into Add URL, to choose its files'
    ],
    ['another address', { url: 'mailto:me@page.test' }, UNUSABLE],
    ['no address', { url: undefined }, UNUSABLE],
    ['a cookie with a line break', { cookie: 'a\nb' }, UNUSABLE]
  ])('says why when the app cannot take it: %s', async (_name, over, reason) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, { ...LATER, ...over })
    await flush()
    expect(r.log).toEqual([`refused ${reason}`])
    expect(p.sent).toEqual([])
  })

  it('is taken whatever the capture rules say: it was asked for by hand', () => {
    const r = rig({ captureOn: false, blockedTypes: ['zip'], captureOffSites: ['page.test'] })
    r.engineUp = false
    r.capture.message(peer(1), LATER)
    expect(r.asked).toHaveLength(1)
  })
})

describe("the popup's switch for a site", () => {
  it('off: the site joins the list', () => {
    const r = rig({ captureOffSites: ['a.test'] })
    r.capture.message(peer(1), { type: 'site', host: 'Example.com', capture: false })
    expect(r.updates).toEqual([{ captureOffSites: ['a.test', 'example.com'] }])
  })

  it('on: the site leaves the list', () => {
    const r = rig({ captureOffSites: ['a.test', 'example.com'] })
    r.capture.message(peer(1), { type: 'site', host: 'example.com', capture: true })
    expect(r.updates).toEqual([{ captureOffSites: ['a.test'] }])
  })

  it('off for a site that is listed already: nothing is saved', () => {
    const r = rig({ captureOffSites: ['example.com'] })
    r.capture.message(peer(1), { type: 'site', host: 'example.com', capture: false })
    expect(r.updates).toEqual([])
  })

  it('on for a site that is not listed: nothing is saved', () => {
    const r = rig({ captureOffSites: ['a.test'] })
    r.capture.message(peer(1), { type: 'site', host: 'example.com', capture: true })
    expect(r.updates).toEqual([])
  })

  it('a list that is full stays as it is', () => {
    const r = rig()
    const capture = createCapture({
      settings: () => r.settings,
      updateSettings: () => {
        throw new Error('Too many sites (200 at most)')
      },
      onSettingsChange: () => () => {},
      peers: () => [],
      addCaptured: async () => NOT_ADDED,
      drop: async () => {},
      engineUp: () => true,
      stopCountdown: () => {},
      announce: () => {},
      refused: () => {}
    })
    expect(() =>
      capture.message(peer(1), { type: 'site', host: 'example.com', capture: false })
    ).not.toThrow()
  })
})

/** What the browser hears about a list. */
function offered(list: Extract<TabOffer, { ok: true }>, askId = 7): AppMessage {
  const { title, rows, preferred } = list
  return { type: 'videoOffer', askId, title, rows, preferred }
}

function noVideo(message: string, askId = 7): AppMessage {
  return { type: 'videoNone', askId, message, protected: false }
}

function pick(choice: number, askId = 7, cookie = ''): Record<string, unknown> {
  return { type: 'videoPick', askId, choice, cookie }
}

const STARTED: AppMessage = {
  type: 'videoAdded',
  askId: 7,
  ok: true,
  message: 'Download started'
}

/** A pick that was not added, and why. */
function notAdded(message: string, askId = 7): AppMessage {
  return { type: 'videoAdded', askId, ok: false, message }
}

const OUT_OF_DATE = 'That list is out of date. Press the button again.'
const MINUTE = 60000

/** The browser asks and gets this list. What it heard until then is forgotten. */
async function show(r: Rig, p: FakePeer, askId = 7, list = listOf()): Promise<void> {
  r.capture.message(p, { ...VIDEO, askId })
  await r.finds.end(list, r.finds.given.length - 1)
  expect(p.sent.at(-1)).toEqual(offered(list, askId))
  p.sent.length = 0
  r.log.length = 0
}

describe("a question about a tab's video", () => {
  it('is looked into with what the browser said, its login among it', () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    const { tab, title, pages, media } = VIDEO
    expect(r.finds.given).toEqual([
      { tab, title, pages, media, here: 1, player: 'one', userAgent: 'UA 1', cookies: [LOGIN] }
    ])
    // Only a look: a shut-down countdown goes on, and nothing is said before there is an answer.
    expect(r.log).toEqual(['find'])
    expect(p.sent).toEqual([])
  })

  it('goes without cookies when the login switch is off', () => {
    const r = rig()
    r.capture.message(peer(1), { ...VIDEO, login: null })
    expect(r.finds.given).toMatchObject([{ cookies: [] }])
  })

  it('is answered with the list, and with nothing of what its rows stand for', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    await r.finds.end(listOf())
    expect(p.sent).toEqual([
      {
        type: 'videoOffer',
        askId: 7,
        title: 'The clip',
        rows: [
          { line: "This player's file · MP4 · 5.0 MB", media: 1 },
          { line: '1080p · MP4', media: null },
          { line: '720p · MP4', media: null }
        ],
        preferred: 1
      }
    ])
    expect(r.log).toEqual(['find'])
  })

  it.each([
    ["Protected video, can't download", true],
    ['This video needs a login', false]
  ])('is answered with why there is no list: %s', async (message, isProtected) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    await r.finds.end({ ok: false, message, protected: isProtected })
    expect(p.sent).toEqual([{ type: 'videoNone', askId: 7, message, protected: isProtected }])
    // There is nothing to pick from.
    r.capture.message(p, pick(0))
    expect(p.sent.at(-1)).toEqual(notAdded(OUT_OF_DATE))
  })

  it('finds no video when the look at the tab fails', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    await r.finds.end(new Error('C:\\Users\\me\\cookies'))
    expect(p.sent).toEqual([noVideo('No video found on this page')])
  })

  it('finds no video when the look at the tab cannot even begin', async () => {
    const find = (): Promise<TabOffer> => {
      throw new Error('no')
    }
    const r = rig({}, { video: { find, addVideo: async () => ADDED } })
    const p = peer(1)
    r.capture.message(p, VIDEO)
    await flush()
    expect(p.sent).toEqual([noVideo('No video found on this page')])
  })

  it('is told that the engine is missing when this app has no video work', () => {
    const r = rig({}, { video: undefined })
    const p = peer(1)
    r.capture.message(p, VIDEO)
    expect(p.sent).toEqual([noVideo('Video engine could not start')])
    r.capture.message(p, pick(0))
    expect(p.sent.at(-1)).toEqual(notAdded(OUT_OF_DATE))
  })

  it('holds nothing else up while the tab is looked at', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    r.capture.message(p, { ...VIDEO, askId: 8 })
    r.capture.message(p, { type: 'hello', protocol: 1, browser: 'edge' })
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    await r.finds.end(listOf('Second'), 1)
    expect(p.sent).toEqual([
      expect.objectContaining({ type: 'state' }),
      { type: 'accepted', offerId: 3 },
      offered(listOf('Second'), 8)
    ])
    await r.finds.end(listOf('First'), 0)
    expect(p.sent.at(-1)).toEqual(offered(listOf('First'), 7))
    // Each number has its own list.
    r.capture.message(p, pick(1, 8))
    r.capture.message(p, pick(1, 7))
    expect(r.videos.given.map((video) => video.title)).toEqual(['Second', 'First'])
  })

  it.each([
    ['the first look ends first', [0, 1]],
    ['the second look ends first', [1, 0]]
  ])('asked twice under one number gets the newer list for both: %s', async (_name, order) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    r.capture.message(p, { ...VIDEO, title: 'Another page' })
    const lists = [listOf('Old'), listOf('New')]
    for (const n of order) await r.finds.end(lists[n], n)
    // An old list that is still shown would name other videos than the one that is remembered.
    expect(p.sent).toEqual([offered(listOf('New')), offered(listOf('New'))])
    r.capture.message(p, pick(1))
    expect(r.videos.given).toEqual([quality(1080, 'New')])
  })

  it('takes the place of the list that was given under its number, from the moment it is asked', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p, 7, listOf('Old'))
    r.capture.message(p, VIDEO)
    r.capture.message(p, pick(1))
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE)])
    await r.finds.end(listOf('New'), 1)
    r.capture.message(p, pick(1))
    expect(r.videos.given).toEqual([quality(1080, 'New')])
  })

  it('brings no old list back when there is no new one', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, VIDEO)
    await r.finds.end({ ok: false, message: 'No video found on this page', protected: false }, 1)
    r.capture.message(p, pick(1))
    expect(p.sent).toEqual([noVideo('No video found on this page'), notAdded(OUT_OF_DATE)])
    expect(r.videos.given).toEqual([])
  })

  it.each<[string, TabOffer | Error]>([
    ['a list', listOf()],
    ['none', { ok: false, message: 'No video found on this page', protected: false }],
    ['a failure', new Error('no')]
  ])('is answered to nobody when its browser went away: %s', async (_name, result) => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    r.capture.gone(p)
    await r.finds.end(result)
    expect(p.sent).toEqual([])
    // Nothing of it is kept either.
    expect(vi.getTimerCount()).toBe(0)
    r.capture.message(p, pick(0))
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE)])
  })

  it('is answered to the browser that asked, and to no other', async () => {
    const r = rig()
    const a = peer(1)
    const b = peer(2)
    r.capture.message(a, VIDEO)
    r.capture.message(b, VIDEO)
    r.capture.gone(a)
    await r.finds.end(listOf('For a'), 0)
    expect(b.sent).toEqual([])
    await r.finds.end(listOf('For b'), 1)
    expect(a.sent).toEqual([])
    expect(b.sent).toEqual([offered(listOf('For b'))])
  })
})

describe("the row chosen from a tab's list", () => {
  it('of a quality becomes a video download, after a shut-down countdown is stopped', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(2))
    expect(r.log).toEqual(['stopCountdown', 'addVideo'])
    expect(r.videos.given).toEqual([quality(720, 'The clip')])
    expect(p.sent).toEqual([])
    await r.videos.end({ ok: true, id: 12 })
    expect(r.log.slice(2)).toEqual(['announce 12 The clip: Download started'])
    expect(p.sent).toEqual([STARTED])
  })

  it("of a file becomes a captured download with the browser's cookies for it", async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(0, 7, 'sid=1'))
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
    expect(r.asked).toEqual([{ ...FILE, cookie: 'sid=1' }])
    await r.answer(ADDED)
    expect(r.log.slice(2)).toEqual(['announce 7 https://cdn.test/v/clip.mp4: Download started'])
    expect(p.sent).toEqual([STARTED])
  })

  it('that is refused is answered with the reason alone, and another row can be picked', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(0, 7, 'sid=1'))
    await r.answer({ ok: false, message: 'Server answered with a different file' })
    expect(p.sent).toEqual([notAdded('Server answered with a different file')])
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
    r.capture.message(p, pick(1))
    await r.videos.end({ ok: true, id: 12 })
    expect(p.sent.at(-1)).toEqual(STARTED)
  })

  it('is the last one of its list once it was added', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(1))
    await r.videos.end({ ok: true, id: 12 })
    r.capture.message(p, pick(1))
    r.capture.message(p, pick(2))
    await flush()
    expect(p.sent).toEqual([STARTED, notAdded(OUT_OF_DATE), notAdded(OUT_OF_DATE)])
    expect(r.videos.given).toHaveLength(1)
  })

  it.each<[string, AddResult | Error]>([
    ['was added', { ok: true, id: 12 }],
    ['could not be added', new Error('no')]
  ])('takes its list and the login in it along when it %s', async (_name, end) => {
    vi.useFakeTimers()
    const r = rig()
    await show(r, peer(1))
    r.capture.message(peer(1), pick(1))
    expect(vi.getTimerCount()).toBe(1)
    await r.videos.end(end)
    // Each list that is kept has a timer that ends it.
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['the same row', 1],
    ['another row', 0]
  ])('is added once when %s is picked while it is added', async (_name, second) => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(1))
    r.capture.message(p, pick(second))
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE)])
    expect(r.log).toEqual(['stopCountdown', 'addVideo'])
    await r.videos.end({ ok: true, id: 12 })
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE), STARTED])
    expect(r.log).toEqual(['stopCountdown', 'addVideo', 'announce 12 The clip: Download started'])
  })

  it.each([
    ['there is no such row', pick(9)],
    ['nobody asked under that number', pick(0, 8)]
  ])('is out of date when %s', async (_name, message) => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, message)
    await flush()
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE, message.askId as number)])
    expect(r.log).toEqual([])
    // The list itself still stands.
    r.capture.message(p, pick(0))
    expect(r.log).toEqual(['stopCountdown', 'addCaptured'])
  })

  it('is out of date when it is of the list of another browser', async () => {
    const r = rig()
    const a = peer(1)
    const b = peer(2)
    await show(r, a)
    r.capture.message(b, pick(0))
    await flush()
    expect(b.sent).toEqual([notAdded(OUT_OF_DATE)])
    expect(a.sent).toEqual([])
    expect(r.log).toEqual([])
  })

  it('is out of date 10 minutes after the list was given, and not before', async () => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    await show(r, p, 1)
    await show(r, p, 2)
    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1)
    r.capture.message(p, pick(1, 1))
    expect(r.videos.given).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    r.capture.message(p, pick(1, 2))
    await flush()
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE, 2)])
    expect(r.videos.given).toHaveLength(1)
  })

  it('gets the list no new 10 minutes when it is refused', async () => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    await show(r, p, 1)
    await show(r, p, 2)
    await vi.advanceTimersByTimeAsync(9 * MINUTE)
    r.capture.message(p, pick(1, 1))
    await r.videos.end({ ok: false, message: 'Choose a quality' }, 0)
    // The other one is still being added when its list's time is over.
    r.capture.message(p, pick(1, 2))
    await vi.advanceTimersByTimeAsync(MINUTE)
    await r.videos.end({ ok: false, message: 'Choose a quality' }, 1)
    p.sent.length = 0
    r.capture.message(p, pick(1, 1))
    r.capture.message(p, pick(1, 2))
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE, 1), notAdded(OUT_OF_DATE, 2)])
    expect(r.videos.given).toHaveLength(2)
  })

  it('is out of date when its browser was given 10 newer lists', async () => {
    const r = rig()
    const p = peer(1)
    const other = peer(2)
    await show(r, other, 1)
    for (let askId = 1; askId <= 11; askId++) await show(r, p, askId, listOf(`Clip ${askId}`))
    r.capture.message(p, pick(1, 1))
    await flush()
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE, 1)])
    r.capture.message(p, pick(1, 2))
    r.capture.message(p, pick(1, 11))
    // Another browser's lists are counted by themselves.
    r.capture.message(other, pick(1, 1))
    expect(r.videos.given.map((video) => video.title)).toEqual(['Clip 2', 'Clip 11', 'The clip'])
  })

  it.each([
    ['fails', async (): Promise<AddResult> => Promise.reject(new Error('the store is closed'))],
    [
      'cannot even begin',
      (): Promise<AddResult> => {
        throw new Error('the store is closed')
      }
    ]
  ])('is answered when adding it %s, and is not added a second time', async (_name, add) => {
    const addVideo = vi.fn(add)
    const finds = calls<TabAsk, TabOffer>(() => {})
    const r = { ...rig({}, { video: { find: finds.call, addVideo } }), finds }
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(1))
    await flush()
    expect(p.sent).toEqual([notAdded('Could not add the download')])
    // It may be in the list all the same.
    r.capture.message(p, pick(1))
    await flush()
    expect(p.sent.at(-1)).toEqual(notAdded(OUT_OF_DATE))
    expect(addVideo).toHaveBeenCalledTimes(1)
    expect(r.log).toEqual(['stopCountdown'])
  })

  it('is answered when the shut-down countdown cannot be stopped', async () => {
    const r = rig(
      {},
      {
        stopCountdown: () => {
          throw new Error('no')
        }
      }
    )
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(1))
    await flush()
    expect(p.sent).toEqual([notAdded('Could not add the download')])
  })

  it('counts as added when only the window cannot show it', async () => {
    const r = rig(
      {},
      {
        announce: () => {
          throw new Error('the window is gone')
        }
      }
    )
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(1))
    await r.videos.end({ ok: true, id: 12 })
    r.capture.message(p, pick(1))
    expect(p.sent).toEqual([STARTED, notAdded(OUT_OF_DATE)])
    expect(r.videos.given).toHaveLength(1)
  })

  it('does not bring its list back when the browser has asked again under that number', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p, 7, listOf('Old'))
    r.capture.message(p, pick(1))
    r.capture.message(p, VIDEO)
    await r.videos.end({ ok: false, message: 'Choose a quality' }, 0)
    r.capture.message(p, pick(2))
    expect(p.sent).toEqual([notAdded('Choose a quality'), notAdded(OUT_OF_DATE)])
    await r.finds.end(listOf('New'), 1)
    r.capture.message(p, pick(2))
    expect(r.videos.given.map((video) => video.title)).toEqual(['Old', 'New'])
  })

  it('leaves the newer list alone when it is added after that one was given', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p, 7, listOf('Old'))
    r.capture.message(p, pick(1))
    await show(r, p, 7, listOf('New'))
    await r.videos.end({ ok: true, id: 12 }, 0)
    expect(p.sent).toEqual([STARTED])
    r.capture.message(p, pick(2))
    expect(r.videos.given.map((video) => video.title)).toEqual(['Old', 'New'])
  })
})

describe('a browser that goes away with a list', () => {
  it('has no list any more, and another browser keeps its own', async () => {
    vi.useFakeTimers()
    const r = rig()
    const a = peer(1)
    const b = peer(2)
    await show(r, a)
    await show(r, b)
    r.capture.gone(a)
    expect(vi.getTimerCount()).toBe(1)
    r.capture.message(a, pick(1))
    expect(a.sent).toEqual([notAdded(OUT_OF_DATE)])
    r.capture.message(b, pick(1))
    expect(r.videos.given).toHaveLength(1)
  })

  it('while its row is added: the download stays and is shown, and nobody is told', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(1))
    r.capture.gone(p)
    await r.videos.end({ ok: true, id: 12 })
    // No browser holds a copy of it: this is the only one.
    expect(r.log).toEqual(['stopCountdown', 'addVideo', 'announce 12 The clip: Download started'])
    expect(p.sent).toEqual([])
  })

  it.each<[string, AddResult | Error]>([
    ['is refused', { ok: false, message: 'Choose a quality' }],
    ['fails', new Error('no')]
  ])('while its row is added, which then %s: its list does not come back', async (_name, end) => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(1))
    r.capture.gone(p)
    await r.videos.end(end)
    expect(p.sent).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    r.capture.message(p, pick(1))
    expect(p.sent).toEqual([notAdded(OUT_OF_DATE)])
    expect(r.videos.given).toHaveLength(1)
  })
})

describe('a message about video that is not well formed', () => {
  it.each<[string, unknown, AppMessage]>([
    ['a question', { type: 'video', askId: 4, tab: 'ftp://x/' }, noVideo(UNUSABLE, 4)],
    ['a chosen row', { type: 'videoPick', askId: 4, choice: -1, cookie: '' }, notAdded(UNUSABLE, 4)]
  ])('is answered in kind when its number can be read: %s', async (_name, raw, answer) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, raw)
    await flush()
    expect(p.sent).toEqual([answer])
    expect(r.log).toEqual([])
  })

  it('leaves the list under its number as it is', async () => {
    const r = rig()
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, { type: 'videoPick', askId: 7, choice: -1, cookie: '' })
    r.capture.message(p, pick(1))
    expect(r.videos.given).toHaveLength(1)
  })
})

describe('the rules for captured downloads', () => {
  it.each<[string, Partial<Settings>]>([
    ['capture switched off', { captureOn: false }],
    ["the tab's site switched off", { captureOffSites: ['www.video.test', 'cdn.test'] }],
    ['the type blocked', { blockedTypes: ['mp4'] }],
    ['a smallest size', { captureMinSizeOn: true, captureMinSizeKb: 1000000 }]
  ])('do not stand in the way of a video: %s', async (_name, settings) => {
    const r = rig(settings)
    const p = peer(1)
    await show(r, p)
    r.capture.message(p, pick(0))
    await r.answer({ ok: false, message: 'Server answered 403' })
    r.capture.message(p, pick(1))
    await r.videos.end({ ok: true, id: 12 })
    expect(p.sent).toEqual([notAdded('Server answered 403'), STARTED])
  })
})

describe("a login that came with a question about a tab's video", () => {
  it('goes to the video engine alone', async () => {
    const written = vi.spyOn(console, 'log')
    const failed = vi.spyOn(console, 'error')
    const r = rig()
    const p = peer(1)
    r.capture.message(p, VIDEO)
    await r.finds.end(listOf())
    r.capture.message(p, pick(1))
    await r.videos.end({ ok: true, id: 12 })
    expect(r.finds.given[0].cookies).toEqual([LOGIN])
    expect(r.videos.given[0].cookies).toEqual([LOGIN])
    expect(JSON.stringify([p.sent, r.log, r.updates])).not.toContain('login-secret')
    expect(written).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })
})

describe('a change of the settings', () => {
  it.each<[keyof Settings, Partial<Settings>]>([
    ['captureOn', { captureOn: false }],
    ['blockedTypes', { blockedTypes: ['pdf'] }],
    ['captureMinSizeOn', { captureMinSizeOn: true }],
    ['captureMinSizeKb', { captureMinSizeKb: 5 }],
    ['captureOffSites', { captureOffSites: ['x.test'] }]
  ])('of %s tells every browser the new rules', (_key, patch) => {
    const r = rig()
    const a = peer(1)
    const b = peer(2)
    r.peers = [a, b]
    r.change(patch)
    expect(a.sent).toHaveLength(1)
    expect(a.sent[0]).toMatchObject({ type: 'state', protocol: 1, video: true })
    expect(b.sent).toEqual(a.sent)
  })

  it('carries the rules as they are now', () => {
    const r = rig()
    const p = peer(1)
    r.peers = [p]
    r.change({ blockedTypes: ['pdf'], captureOffSites: ['x.test'] })
    expect(p.sent).toEqual([
      {
        type: 'state',
        protocol: 1,
        video: true,
        capture: true,
        blockedTypes: ['pdf'],
        minBytes: null,
        offSites: ['x.test']
      }
    ])
  })

  it('that has nothing to do with capture tells nobody', () => {
    const r = rig()
    const p = peer(1)
    r.peers = [p]
    r.change({ baseFolder: 'D:\\other' })
    expect(p.sent).toEqual([])
  })

  it('tells nobody after stop()', () => {
    const r = rig()
    const p = peer(1)
    r.peers = [p]
    r.capture.stop()
    r.change({ captureOn: false })
    expect(p.sent).toEqual([])
  })
})

describe('what is not a message', () => {
  it.each([
    ['an unknown type', { type: 'shutdown' }],
    ['a withdraw without an id', { type: 'withdraw' }],
    ['a site with a bad name', { type: 'site', host: 'a b', capture: false }],
    ['an offer whose id cannot be read', { ...OFFER, offerId: 'x' }],
    ["a question about a tab's video without a number", { type: 'video' }],
    ['a chosen row whose number cannot be read', { type: 'videoPick', askId: 'x', choice: 0 }],
    ['a list', [OFFER]],
    ['nothing', null],
    ['a text', 'offer']
  ])('%s: nothing is done and nothing is said', async (_name, raw) => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, raw)
    await flush()
    expect(r.log).toEqual([])
    expect(r.updates).toEqual([])
    expect(p.sent).toEqual([])
  })
})

describe('a browser that cannot be told', () => {
  it('does not stop the download from being kept', async () => {
    const r = rig()
    const p: Peer = {
      id: 1,
      browser: 'edge',
      send: () => {
        throw new Error('the pipe is closed')
      }
    }
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    expect(r.log).toEqual(['stopCountdown', 'addCaptured', 'announce 7 a.zip: Download started'])
  })
})

describe('stop()', () => {
  it('takes out a download that arrives afterwards: nobody was told it was accepted', async () => {
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    r.capture.stop()
    await r.answer(ADDED)
    expect(p.sent).toEqual([])
    expect(r.log).toEqual(['stopCountdown', 'addCaptured', 'drop 7'])
  })

  it('forgets what could still be taken back', async () => {
    vi.useFakeTimers()
    const r = rig()
    const p = peer(1)
    r.capture.message(p, OFFER)
    await r.answer(ADDED)
    r.capture.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it("forgets every browser's lists, also those that are still to come", async () => {
    vi.useFakeTimers()
    const r = rig()
    const a = peer(1)
    const b = peer(2)
    await show(r, a)
    r.capture.message(a, { ...VIDEO, askId: 8 })
    await show(r, b)
    r.capture.message(b, pick(1))
    r.capture.stop()
    await r.finds.end(listOf(), 1)
    await r.videos.end({ ok: false, message: 'Choose a quality' })
    expect(a.sent).toEqual([])
    expect(b.sent).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})
