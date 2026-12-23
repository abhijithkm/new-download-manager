import { cookieHeader, createCaptureFlow, type CaptureFlow } from '../../../src/extension/capture'
import type { DownloadLike, LinkStatus } from '../../../src/extension/decide'
import type { CaptureRules, ExtensionMessage } from '../../../src/shared/capture'

const NOW = Date.parse('2026-12-23T10:00:00.000Z')
const RULES: CaptureRules = { capture: true, blockedTypes: [], minBytes: null, offSites: [] }

function item(over: Partial<DownloadLike> = {}): DownloadLike {
  return {
    id: 7,
    url: 'https://page.test/get',
    finalUrl: 'https://cdn.test/a.zip',
    filename: 'a.zip',
    mime: 'application/zip',
    totalBytes: 5000000,
    referrer: 'https://page.test/dl',
    state: 'in_progress',
    danger: 'safe',
    incognito: false,
    startTime: new Date(NOW - 1000).toISOString(),
    ...over
  }
}

interface Rig {
  flow: CaptureFlow
  status: LinkStatus
  rules: CaptureRules | null
  /** What went to the app. */
  sent: ExtensionMessage[]
  /** What was asked of the browser, in order: 'cookie <address>', 'cancel 7', 'erase 7'. */
  log: string[]
  now: number
  /** What the next calls answer. */
  cookie: () => Promise<string>
  cancel: () => Promise<void>
  erase: () => Promise<void>
}

function rig(): Rig {
  const r: Rig = {
    flow: undefined as unknown as CaptureFlow,
    status: 'connected',
    rules: RULES,
    sent: [],
    log: [],
    now: NOW,
    cookie: async () => 'sid=1',
    cancel: async () => {},
    erase: async () => {}
  }
  r.flow = createCaptureFlow({
    link: {
      status: () => r.status,
      rules: () => r.rules,
      send: (message) => {
        if (r.status !== 'connected') return false
        r.sent.push(message)
        return true
      }
    },
    cookieFor: (address) => {
      r.log.push(`cookie ${address}`)
      return r.cookie()
    },
    cancel: (id) => {
      r.log.push(`cancel ${id}`)
      return r.cancel()
    },
    erase: (id) => {
      r.log.push(`erase ${id}`)
      return r.erase()
    },
    userAgent: 'UA/1',
    now: () => r.now,
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
  })
  return r
}

/** Lets what waits on an answer of the browser run. Timers are fake, so nothing here waits on one. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

/** Offers a download and gives back the id of the offer that went out. */
async function offered(r: Rig, download: DownloadLike, keep: () => void): Promise<number> {
  const before = r.sent.length
  r.flow.download(download, keep)
  await flush()
  const offer = r.sent[before]
  if (offer?.type !== 'offer') throw new Error('no offer went out')
  return offer.offerId
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('cookieHeader', () => {
  it('lists the cookies of the longer paths first', () => {
    expect(
      cookieHeader([
        { name: 'a', value: '1', path: '/' },
        { name: 'b', value: '2', path: '/files' }
      ])
    ).toBe('b=2; a=1')
  })

  it('keeps the order of the browser among equal paths', () => {
    expect(
      cookieHeader([
        { name: 'a', value: '1', path: '/' },
        { name: 'c', value: '3', path: '/x' },
        { name: 'b', value: '2', path: '/' },
        { name: 'd', value: '4', path: '/y' }
      ])
    ).toBe('c=3; d=4; a=1; b=2')
  })

  it('writes a cookie without a name as its value alone', () => {
    expect(cookieHeader([{ name: '', value: 'token', path: '/' }])).toBe('token')
  })

  it('is empty for no cookies', () => {
    expect(cookieHeader([])).toBe('')
  })
})

describe('a download the browser keeps', () => {
  it('is handed back once, and nothing is asked or sent', async () => {
    const r = rig()
    const keep = vi.fn()
    r.flow.download(item({ incognito: true }), keep)
    await flush()
    expect(keep).toHaveBeenCalledTimes(1)
    expect(r.sent).toEqual([])
    expect(r.log).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is one that follows a click with Alt held inside 5 seconds', async () => {
    const r = rig()
    const keep = vi.fn()
    r.flow.altClick()
    r.now += 4999
    r.flow.download(item({ startTime: new Date(r.now).toISOString() }), keep)
    await flush()
    expect(keep).toHaveBeenCalledTimes(1)
    expect(r.sent).toEqual([])
  })

  it('is not one that follows such a click later than that', async () => {
    const r = rig()
    const keep = vi.fn()
    r.flow.altClick()
    r.now += 5001
    r.flow.download(item({ startTime: new Date(r.now).toISOString() }), keep)
    await flush()
    expect(keep).not.toHaveBeenCalled()
    expect(r.sent).toHaveLength(1)
  })
})

describe('a download offered to the app', () => {
  it('goes out with what the browser knows about it, and waits', async () => {
    const r = rig()
    const keep = vi.fn()
    r.flow.download(item(), keep)
    await flush()
    expect(r.log).toEqual(['cookie https://cdn.test/a.zip'])
    expect(r.sent).toEqual([
      {
        type: 'offer',
        offerId: expect.any(Number),
        url: 'https://page.test/get',
        finalUrl: 'https://cdn.test/a.zip',
        fileName: 'a.zip',
        mime: 'application/zip',
        totalBytes: 5000000,
        referrer: 'https://page.test/dl',
        cookie: 'sid=1',
        userAgent: 'UA/1'
      }
    ])
    expect(keep).not.toHaveBeenCalled()
  })

  it('says null for what the browser does not know', async () => {
    const r = rig()
    r.flow.download(
      item({ finalUrl: '', mime: '', totalBytes: -1, referrer: '', filename: 'sub\\b.bin' }),
      vi.fn()
    )
    await flush()
    expect(r.log).toEqual(['cookie https://page.test/get'])
    expect(r.sent[0]).toMatchObject({
      url: 'https://page.test/get',
      finalUrl: 'https://page.test/get',
      fileName: 'b.bin',
      mime: null,
      totalBytes: null,
      referrer: null
    })
  })

  it('goes out without a cookie when the browser cannot name one', async () => {
    const r = rig()
    r.cookie = () => Promise.reject(new Error('No host permissions for cookies at url'))
    const keep = vi.fn()
    r.flow.download(item(), keep)
    await flush()
    expect(r.sent[0]).toMatchObject({ type: 'offer', cookie: '' })
    expect(keep).not.toHaveBeenCalled()
  })

  it('is cancelled in the browser and taken off its list once the app accepts it', async () => {
    const r = rig()
    const keep = vi.fn()
    const offerId = await offered(r, item(), keep)
    r.flow.app({ type: 'accepted', offerId })
    await flush()
    expect(r.log).toEqual(['cookie https://cdn.test/a.zip', 'cancel 7', 'erase 7'])
    expect(keep).not.toHaveBeenCalled()
    expect(r.sent).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stays cancelled when it cannot be taken off the list', async () => {
    const r = rig()
    r.erase = () => Promise.reject(new Error('no such download'))
    const keep = vi.fn()
    const offerId = await offered(r, item(), keep)
    r.flow.app({ type: 'accepted', offerId })
    await flush()
    expect(keep).not.toHaveBeenCalled()
    expect(r.sent).toHaveLength(1)
  })

  it('is cancelled once, however often the app accepts it', async () => {
    const r = rig()
    const offerId = await offered(r, item(), vi.fn())
    r.flow.app({ type: 'accepted', offerId })
    r.flow.app({ type: 'accepted', offerId })
    await flush()
    expect(r.log.filter((entry) => entry === 'cancel 7')).toHaveLength(1)
  })

  it('stays with the browser when the app declines it', async () => {
    const r = rig()
    const keep = vi.fn()
    const offerId = await offered(r, item(), keep)
    r.flow.app({ type: 'declined', offerId })
    await flush()
    expect(keep).toHaveBeenCalledTimes(1)
    expect(r.log).toEqual(['cookie https://cdn.test/a.zip'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stays with the browser after 8 seconds without an answer, and the app is told', async () => {
    const r = rig()
    const keep = vi.fn()
    const offerId = await offered(r, item(), keep)
    await vi.advanceTimersByTimeAsync(7999)
    expect(keep).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(keep).toHaveBeenCalledTimes(1)
    expect(r.sent[1]).toEqual({ type: 'withdraw', offerId })
    // The answer and the give-up crossed: the browser has its copy, so nothing is cancelled.
    r.flow.app({ type: 'accepted', offerId })
    await flush()
    expect(r.log).toEqual(['cookie https://cdn.test/a.zip'])
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('stays with the browser when the link goes down while it waits', async () => {
    const r = rig()
    const keep = vi.fn()
    await offered(r, item(), keep)
    r.status = 'app-not-running'
    r.rules = null
    r.flow.linkChanged()
    expect(keep).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(8000)
    expect(keep).toHaveBeenCalledTimes(1)
    expect(r.sent).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('goes on waiting when the link only has new rules', async () => {
    const r = rig()
    const keep = vi.fn()
    const offerId = await offered(r, item(), keep)
    r.rules = { ...RULES, blockedTypes: ['zip'] }
    r.flow.linkChanged()
    expect(keep).not.toHaveBeenCalled()
    r.flow.app({ type: 'accepted', offerId })
    await flush()
    expect(r.log).toContain('cancel 7')
  })

  it('stays with the browser when the browser cannot cancel it, and the app is told', async () => {
    const r = rig()
    r.cancel = () => Promise.reject(new Error('Download must be in progress'))
    const keep = vi.fn()
    const offerId = await offered(r, item(), keep)
    r.flow.app({ type: 'accepted', offerId })
    await flush()
    expect(r.sent[1]).toEqual({ type: 'withdraw', offerId })
    expect(keep).toHaveBeenCalledTimes(1)
    expect(r.log).not.toContain('erase 7')
  })

  it('stays with the browser when the link went down before it could go out', async () => {
    const r = rig()
    let answer: (cookie: string) => void = () => {}
    r.cookie = () => new Promise((resolve) => (answer = resolve))
    const keep = vi.fn()
    r.flow.download(item(), keep)
    r.status = 'app-not-running'
    r.flow.linkChanged()
    expect(keep).toHaveBeenCalledTimes(1)
    answer('sid=1')
    await flush()
    expect(r.sent).toEqual([])
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('stays with the browser when the link cannot take it', async () => {
    const r = rig()
    let answer: (cookie: string) => void = () => {}
    r.cookie = () => new Promise((resolve) => (answer = resolve))
    const keep = vi.fn()
    r.flow.download(item(), keep)
    // The port went, and the notice of it has not come yet.
    r.status = 'app-not-running'
    answer('sid=1')
    await flush()
    expect(keep).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stays with the browser when even its cookies take longer than 8 seconds', async () => {
    const r = rig()
    let answer: (cookie: string) => void = () => {}
    r.cookie = () => new Promise((resolve) => (answer = resolve))
    const keep = vi.fn()
    r.flow.download(item(), keep)
    await vi.advanceTimersByTimeAsync(8000)
    expect(keep).toHaveBeenCalledTimes(1)
    answer('sid=1')
    await flush()
    // It never went out, so there is nothing to take back either.
    expect(r.sent).toEqual([])
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('next to another one has its own id and its own answer', async () => {
    const r = rig()
    const keepFirst = vi.fn()
    const keepSecond = vi.fn()
    const first = await offered(r, item({ id: 7 }), keepFirst)
    const second = await offered(r, item({ id: 8, finalUrl: 'https://cdn.test/b.zip' }), keepSecond)
    expect(first).not.toBe(second)
    r.flow.app({ type: 'declined', offerId: first })
    r.flow.app({ type: 'accepted', offerId: second })
    await flush()
    expect(keepFirst).toHaveBeenCalledTimes(1)
    expect(keepSecond).not.toHaveBeenCalled()
    expect(r.log.filter((entry) => entry.startsWith('cancel'))).toEqual(['cancel 8'])
  })
})

describe('what the app says besides', () => {
  it.each<[string, unknown]>([
    ['an answer to an offer nobody made', { type: 'accepted', offerId: 99 }],
    ['a refusal of an offer nobody made', { type: 'declined', offerId: 99 }],
    ['its rules', { type: 'state', protocol: 1, ...RULES }]
  ])('%s changes nothing', async (_name, message) => {
    const r = rig()
    const keep = vi.fn()
    await offered(r, item(), keep)
    r.flow.app(message as Parameters<CaptureFlow['app']>[0])
    await flush()
    expect(keep).not.toHaveBeenCalled()
    expect(r.log).toEqual(['cookie https://cdn.test/a.zip'])
  })
})

describe('"Download later"', () => {
  it('sends the link with its cookie and the page it is on', async () => {
    const r = rig()
    r.flow.later({ url: 'https://cdn.test/b.zip', page: 'https://page.test/dl' })
    await flush()
    expect(r.log).toEqual(['cookie https://cdn.test/b.zip'])
    expect(r.sent).toEqual([
      {
        type: 'later',
        url: 'https://cdn.test/b.zip',
        referrer: 'https://page.test/dl',
        cookie: 'sid=1',
        userAgent: 'UA/1'
      }
    ])
  })

  it('sends it without a page or a cookie when there is none', async () => {
    const r = rig()
    r.cookie = () => Promise.reject(new Error('no cookies'))
    r.flow.later({ url: 'https://cdn.test/b.zip', page: null })
    await flush()
    expect(r.sent[0]).toMatchObject({ type: 'later', referrer: null, cookie: '' })
  })

  it('sends nothing while the link is not connected', async () => {
    const r = rig()
    r.status = 'app-not-running'
    r.flow.later({ url: 'https://cdn.test/b.zip', page: null })
    await flush()
    expect(r.sent).toEqual([])
    expect(r.log).toEqual([])
  })
})
