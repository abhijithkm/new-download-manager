import type { Peer } from '../../src/main/capture/messages'
import { createCapture, type Capture } from '../../src/main/capture/service'
import type { CapturedDownload, CapturedResult } from '../../src/main/downloads/manager'
import { defaultSettings } from '../../src/main/settings/settings'
import type { AppMessage } from '../../src/shared/capture'
import type { Settings } from '../../src/shared/types'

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
  /** The app's first request for the nth captured download (from 0) ends this way. */
  answer(result: CapturedResult | Error, n?: number): Promise<void>
  /** The settings change, as if through the Settings screen. */
  change(patch: Partial<Settings>): void
}

/** Lets what follows an answer run. Timers may be fake, so nothing here waits on one. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function rig(over: Partial<Settings> = {}): Rig {
  const log: string[] = []
  const asked: CapturedDownload[] = []
  const updates: Partial<Settings>[] = []
  const pending: { resolve(r: CapturedResult): void; reject(e: Error): void }[] = []
  const listeners = new Set<(now: Settings, changed: (keyof Settings)[]) => void>()
  const r: Rig = {
    capture: undefined as unknown as Capture,
    settings: { ...defaultSettings('C:\\dl-base'), ...over },
    log,
    asked,
    updates,
    peers: [],
    engineUp: true,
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
    refused: (message) => void log.push(`refused ${message}`)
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
        video: false,
        capture: true,
        blockedTypes: ['pdf'],
        minBytes: 102400,
        offSites: ['x.test']
      }
    ])
    expect(r.log).toEqual([])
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
    expect(a.sent[0]).toMatchObject({ type: 'state', protocol: 1, video: false })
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
        video: false,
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
    ['a "Download later" with a line break in its cookie', { ...LATER, cookie: 'a\nb' }],
    ['an offer whose id cannot be read', { ...OFFER, offerId: 'x' }],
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
})
