import { createLink, type Link, type PortLike } from '../../../src/extension/link'
import type { AppMessage } from '../../../src/shared/capture'

const NOT_FOUND = 'Specified native messaging host not found.'
const FORBIDDEN = 'Access to the specified native messaging host is forbidden.'
const EXITED = 'Native host has exited.'
const RUNNING = { type: 'app', running: true }
const AWAY = { type: 'app', running: false }
const RULES = { capture: true, blockedTypes: ['pdf'], minBytes: 1024, offSites: ['x.test'] }
const STATE = { type: 'state', protocol: 1, ...RULES }
const HELLO = { type: 'hello', protocol: 1, browser: 'edge' }

interface FakePort extends PortLike {
  posted: unknown[]
  /** The relay or the app says something. */
  say(message: unknown): void
  /** The port goes, with this as the browser's last error. */
  drop(error?: string): void
  /** postMessage fails from now on, as on a port the browser has closed. */
  broken: boolean
}

interface Rig {
  link: Link
  ports: FakePort[]
  /** The newest port. */
  port(): FakePort
  toApp: AppMessage[]
  changes: number
  /** Set: called at every change, while it is told. */
  onChange?: () => void
  /** Set: connect() fails. */
  refuse: boolean
}

function rig(): Rig {
  let lastError: string | undefined
  const r: Rig = {
    link: undefined as unknown as Link,
    ports: [],
    port: () => r.ports[r.ports.length - 1],
    toApp: [],
    changes: 0,
    refuse: false
  }
  function fakePort(): FakePort {
    const heard: ((message: unknown) => void)[] = []
    const gone: (() => void)[] = []
    const port: FakePort = {
      posted: [],
      broken: false,
      postMessage(message) {
        if (port.broken) throw new Error('Attempting to use a disconnected port object')
        port.posted.push(message)
      },
      disconnect() {
        // The link never closes a port itself.
      },
      onMessage: { addListener: (cb) => void heard.push(cb) },
      onDisconnect: { addListener: (cb) => void gone.push(cb) },
      say(message) {
        for (const cb of heard) cb(message)
      },
      drop(error) {
        // The browser's last error can be read only while the listeners run.
        lastError = error
        for (const cb of gone) cb()
        lastError = undefined
      }
    }
    return port
  }
  r.link = createLink({
    connect: () => {
      if (r.refuse) throw new Error('connectNative failed')
      const port = fakePort()
      r.ports.push(port)
      return port
    },
    lastError: () => lastError,
    browser: 'edge',
    onApp: (message) => void r.toApp.push(message),
    onChange: () => {
      r.changes++
      r.onChange?.()
    },
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
  })
  return r
}

/** A link whose app has said its rules. */
function connected(): Rig {
  const r = rig()
  r.link.ensure()
  r.port().say(RUNNING)
  r.port().say(STATE)
  return r
}

/** Whether this has resolved by now. */
async function done(promise: Promise<void>): Promise<boolean> {
  let resolved = false
  void promise.then(() => {
    resolved = true
  })
  for (let i = 0; i < 5; i++) await Promise.resolve()
  return resolved
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('opening the port', () => {
  it('opens one port, however often it is asked', () => {
    const r = rig()
    expect(r.ports).toHaveLength(0)
    r.link.ensure()
    r.link.ensure()
    expect(r.ports).toHaveLength(1)
    expect(r.link.status()).toBe('app-not-running')
    expect(r.link.rules()).toBeNull()
  })

  it('says hello once the relay says the app runs', () => {
    const r = rig()
    r.link.ensure()
    expect(r.port().posted).toEqual([])
    r.port().say(RUNNING)
    expect(r.port().posted).toEqual([HELLO])
    // Not connected yet: the app has not said its rules.
    expect(r.link.status()).toBe('app-not-running')
  })

  it('is connected once the app has said its rules', () => {
    const r = connected()
    expect(r.link.status()).toBe('connected')
    expect(r.link.rules()).toEqual(RULES)
    expect(r.changes).toBeGreaterThanOrEqual(1)
  })

  it('takes new rules while it is connected, and says so', () => {
    const r = connected()
    const before = r.changes
    r.port().say({ ...STATE, blockedTypes: [], offSites: [] })
    expect(r.link.rules()).toEqual({ ...RULES, blockedTypes: [], offSites: [] })
    expect(r.link.status()).toBe('connected')
    expect(r.changes).toBe(before + 1)
  })

  it('is not connected to an app that speaks another protocol', () => {
    const r = rig()
    r.link.ensure()
    r.port().say(RUNNING)
    r.port().say({ ...STATE, protocol: 2 })
    expect(r.link.status()).toBe('app-not-running')
    expect(r.link.rules()).toBeNull()
  })

  it.each<[string, Record<string, unknown>]>([
    ['no switch', { capture: undefined }],
    ['file types that are no list', { blockedTypes: 'pdf' }],
    ['a file type that is no text', { blockedTypes: [5] }],
    ['a smallest size that is text', { minBytes: '1024' }],
    ['sites that are no list', { offSites: null }]
  ])('is not connected by rules with %s', (_name, over) => {
    const r = rig()
    r.link.ensure()
    r.port().say(RUNNING)
    r.port().say({ ...STATE, ...over })
    expect(r.link.status()).toBe('app-not-running')
    expect(r.link.rules()).toBeNull()
  })

  it('is not running any more when the relay says the app went away', () => {
    const r = connected()
    const before = r.changes
    r.port().say(AWAY)
    expect(r.link.status()).toBe('app-not-running')
    expect(r.link.rules()).toBeNull()
    expect(r.changes).toBe(before + 1)
  })

  it('says hello again when the app comes back', () => {
    const r = connected()
    r.port().say(AWAY)
    r.port().say(RUNNING)
    expect(r.port().posted).toEqual([HELLO, HELLO])
    r.port().say(STATE)
    expect(r.link.status()).toBe('connected')
    expect(r.ports).toHaveLength(1)
  })
})

describe('video()', () => {
  it('is true once the app has said it has video', () => {
    const r = rig()
    expect(r.link.video()).toBe(false)
    r.link.ensure()
    r.port().say(RUNNING)
    expect(r.link.video()).toBe(false)
    r.port().say({ ...STATE, video: true })
    expect(r.link.video()).toBe(true)
  })

  it.each<[string, Record<string, unknown>]>([
    ['says it has none', { ...STATE, video: false }],
    ['says so in words', { ...STATE, video: 'yes' }],
    ['is older and says nothing about it', STATE],
    ['speaks another protocol', { ...STATE, protocol: 2, video: true }]
  ])('is false when the app %s', (_name, state) => {
    const r = rig()
    r.link.ensure()
    r.port().say(RUNNING)
    r.port().say(state)
    expect(r.link.video()).toBe(false)
  })

  it('is what the last rules said, also when those say it is gone', () => {
    const r = connected()
    r.port().say({ ...STATE, video: true })
    r.port().say(STATE)
    expect(r.link.video()).toBe(false)
  })

  it('is false again once the relay says the app went away, until the app says it anew', () => {
    const r = connected()
    r.port().say({ ...STATE, video: true })
    r.port().say(AWAY)
    expect(r.link.video()).toBe(false)
    r.port().say(RUNNING)
    expect(r.link.video()).toBe(false)
    r.port().say(STATE)
    expect(r.link.video()).toBe(false)
  })

  it('is false once the port has gone', () => {
    const r = connected()
    r.port().say({ ...STATE, video: true })
    r.port().drop(EXITED)
    expect(r.link.video()).toBe(false)
  })

  it('is already the new one when the change is told', () => {
    const r = connected()
    const seen: boolean[] = []
    r.onChange = () => seen.push(r.link.video())
    r.port().say({ ...STATE, video: true })
    r.port().say(AWAY)
    expect(seen).toEqual([true, false])
  })
})

describe('a port that goes', () => {
  it.each([NOT_FOUND, FORBIDDEN])(
    'is "not linked" after "%s", and is not tried again by itself',
    (error) => {
      const r = rig()
      r.link.ensure()
      r.port().drop(error)
      expect(r.link.status()).toBe('not-linked')
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(600000)
      expect(r.ports).toHaveLength(1)
      // Repaired in the app meanwhile: the next download finds the link.
      r.link.ensure()
      expect(r.ports).toHaveLength(2)
    }
  )

  it('is tried again after 5 seconds, then after ever longer waits up to a minute', () => {
    const r = rig()
    r.link.ensure()
    r.port().drop(EXITED)
    expect(r.link.status()).toBe('app-not-running')
    vi.advanceTimersByTime(4999)
    expect(r.ports).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(r.ports).toHaveLength(2)
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      r.port().drop(EXITED)
      const before = r.ports.length
      let waited = 0
      while (r.ports.length === before && waited < 120000) {
        vi.advanceTimersByTime(1000)
        waited += 1000
      }
      waits.push(waited)
    }
    expect(waits).toEqual([10000, 20000, 40000, 60000, 60000, 60000])
  })

  it('is tried after 5 seconds again once the relay has spoken', () => {
    const r = rig()
    r.link.ensure()
    for (let i = 0; i < 4; i++) {
      r.port().drop(EXITED)
      vi.advanceTimersByTime(60000)
    }
    expect(r.ports).toHaveLength(5)
    r.port().say(AWAY)
    r.port().drop(EXITED)
    vi.advanceTimersByTime(4999)
    expect(r.ports).toHaveLength(5)
    vi.advanceTimersByTime(1)
    expect(r.ports).toHaveLength(6)
  })

  it('is tried again when the browser names no error at all', () => {
    const r = rig()
    r.link.ensure()
    r.port().drop(undefined)
    expect(r.link.status()).toBe('app-not-running')
    vi.advanceTimersByTime(5000)
    expect(r.ports).toHaveLength(2)
  })

  it('forgets the rules and says so', () => {
    const r = connected()
    const before = r.changes
    r.port().drop(EXITED)
    expect(r.link.status()).toBe('app-not-running')
    expect(r.link.rules()).toBeNull()
    expect(r.changes).toBe(before + 1)
  })

  it('is opened at once when a download asks, and the wait opens no second one', () => {
    const r = rig()
    r.link.ensure()
    r.port().drop(EXITED)
    r.link.ensure()
    expect(r.ports).toHaveLength(2)
    vi.advanceTimersByTime(60000)
    expect(r.ports).toHaveLength(2)
  })

  it('is not heard any more', () => {
    const r = rig()
    r.link.ensure()
    const old = r.port()
    old.drop(EXITED)
    vi.advanceTimersByTime(5000)
    expect(r.ports).toHaveLength(2)
    old.say(RUNNING)
    old.say(STATE)
    expect(r.link.status()).toBe('app-not-running')
    expect(r.port().posted).toEqual([])
  })

  it('that cannot even be opened is tried again later', () => {
    const r = rig()
    r.refuse = true
    expect(() => r.link.ensure()).not.toThrow()
    expect(r.link.status()).toBe('app-not-running')
    r.refuse = false
    vi.advanceTimersByTime(5000)
    expect(r.ports).toHaveLength(1)
  })
})

describe('send', () => {
  it('answers false and posts nothing while the link is not connected', () => {
    const r = rig()
    expect(r.link.send({ type: 'withdraw', offerId: 1 })).toBe(false)
    r.link.ensure()
    expect(r.link.send({ type: 'withdraw', offerId: 1 })).toBe(false)
    r.port().say(RUNNING)
    expect(r.link.send({ type: 'withdraw', offerId: 1 })).toBe(false)
    expect(r.port().posted).toEqual([HELLO])
    r.port().say(STATE)
    r.port().say(AWAY)
    expect(r.link.send({ type: 'withdraw', offerId: 1 })).toBe(false)
    expect(r.port().posted).toEqual([HELLO])
  })

  it('posts on the port and answers true while it is connected', () => {
    const r = connected()
    expect(r.link.send({ type: 'withdraw', offerId: 4 })).toBe(true)
    expect(r.port().posted).toEqual([HELLO, { type: 'withdraw', offerId: 4 }])
  })

  it('answers false when the port fails at it', () => {
    const r = connected()
    r.port().broken = true
    expect(r.link.send({ type: 'withdraw', offerId: 4 })).toBe(false)
  })
})

describe('ready', () => {
  it('waits for the rules of the app, also after the relay has said it runs', async () => {
    const r = rig()
    r.link.ensure()
    const ready = r.link.ready(1500)
    expect(await done(ready)).toBe(false)
    r.port().say(RUNNING)
    expect(await done(ready)).toBe(false)
    r.port().say(STATE)
    expect(await done(ready)).toBe(true)
    // Nothing is left waiting for the time to run out.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is over when the relay says the app is not running', async () => {
    const r = rig()
    r.link.ensure()
    const ready = r.link.ready(1500)
    r.port().say(AWAY)
    expect(await done(ready)).toBe(true)
  })

  it('is over when the port goes with "not found"', async () => {
    const r = rig()
    r.link.ensure()
    const ready = r.link.ready(1500)
    r.port().drop(NOT_FOUND)
    expect(await done(ready)).toBe(true)
  })

  it('is over after the time given when the port stays silent', async () => {
    const r = rig()
    r.link.ensure()
    const ready = r.link.ready(1500)
    vi.advanceTimersByTime(1499)
    expect(await done(ready)).toBe(false)
    vi.advanceTimersByTime(1)
    expect(await done(ready)).toBe(true)
  })

  it('is over at once when asked again after that', async () => {
    const r = connected()
    expect(await done(r.link.ready(1500))).toBe(true)
    r.port().say(AWAY)
    expect(await done(r.link.ready(1500))).toBe(true)
    r.port().drop(EXITED)
    expect(await done(r.link.ready(1500))).toBe(true)
  })

  it('is over at once when nobody has opened a port', async () => {
    const r = rig()
    expect(await done(r.link.ready(1500))).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is over at once when the port could not be opened', async () => {
    const r = rig()
    r.refuse = true
    r.link.ensure()
    expect(await done(r.link.ready(1500))).toBe(true)
  })

  it('waits again when a new port has not spoken yet', async () => {
    const r = connected()
    r.port().drop(EXITED)
    r.link.ensure()
    const ready = r.link.ready(1500)
    expect(await done(ready)).toBe(false)
    r.port().say(RUNNING)
    r.port().say(STATE)
    expect(await done(ready)).toBe(true)
  })

  it('waits again when the app comes back and has not said its rules yet', async () => {
    const r = connected()
    r.port().say(AWAY)
    r.port().say(RUNNING)
    const ready = r.link.ready(1500)
    expect(await done(ready)).toBe(false)
    r.port().say(STATE)
    expect(await done(ready)).toBe(true)
  })

  it('lets everybody go who waits', async () => {
    const r = rig()
    r.link.ensure()
    const first = r.link.ready(1500)
    const second = r.link.ready(1500)
    r.port().say(AWAY)
    expect(await done(first)).toBe(true)
    expect(await done(second)).toBe(true)
  })
})

describe('what the app says', () => {
  it('hands the answers to offers on', () => {
    const r = connected()
    r.port().say({ type: 'accepted', offerId: 3 })
    r.port().say({ type: 'declined', offerId: 4 })
    expect(r.toApp).toEqual([
      { type: 'accepted', offerId: 3 },
      { type: 'declined', offerId: 4 }
    ])
  })

  it("hands on what it says about a tab's video", () => {
    const r = connected()
    const offer = {
      type: 'videoOffer',
      askId: 7,
      title: 'My clip',
      rows: [
        { line: "This player's file · MP4 · 5 MB", media: 1 },
        { line: '1080p · MP4 · 58 MB', media: null }
      ],
      preferred: 0
    }
    const none = {
      type: 'videoNone',
      askId: 8,
      message: 'No video found on this page',
      protected: false
    }
    const added = { type: 'videoAdded', askId: 7, ok: true, message: '' }
    for (const message of [offer, none, added]) r.port().say(message)
    expect(r.toApp).toEqual([offer, none, added])
  })

  it('hands on nothing the app was not asked for', () => {
    const r = connected()
    const offer = { type: 'videoOffer', askId: 7, title: '', rows: [], preferred: 0 }
    r.port().say({ ...offer, extra: 1, rows: [{ line: 'x', media: null, extra: 1 }] })
    expect(r.toApp).toEqual([{ ...offer, rows: [{ line: 'x', media: null }] }])
  })

  it.each<[string, Record<string, unknown>]>([
    ['whose rows are no list', { rows: 'x' }],
    ['with a row that is nothing', { rows: [null] }],
    ['with a row without a line', { rows: [{ media: null }] }],
    ['with a row that names its place in words', { rows: [{ line: 'x', media: '1' }] }],
    ['with a row that does not say what it is', { rows: [{ line: 'x' }] }],
    ['without an ask id', { askId: undefined }],
    ['without a title', { title: undefined }],
    ['without a first choice', { preferred: undefined }]
  ])('takes no notice of a list %s', (_name, over) => {
    const r = connected()
    const offer = { type: 'videoOffer', askId: 7, title: 'x', rows: [], preferred: 0 }
    expect(() => r.port().say({ ...offer, ...over })).not.toThrow()
    expect(r.toApp).toEqual([])
    expect(r.link.status()).toBe('connected')
  })

  it.each<[string, unknown]>([
    ['a "no video" without a message', { type: 'videoNone', askId: 7, protected: false }],
    ['a "no video" without an ask id', { type: 'videoNone', message: 'x', protected: false }],
    [
      'a "no video" that is 1 protected',
      { type: 'videoNone', askId: 7, message: '', protected: 1 }
    ],
    ['an "added" that is 1 ok', { type: 'videoAdded', askId: 7, ok: 1, message: '' }],
    ['an "added" without a message', { type: 'videoAdded', askId: 7, ok: true }],
    ['an "added" whose ask id is text', { type: 'videoAdded', askId: '7', ok: true, message: '' }]
  ])('takes no notice of %s', (_name, message) => {
    const r = connected()
    expect(() => r.port().say(message)).not.toThrow()
    expect(r.toApp).toEqual([])
  })

  it('keeps the rules and the notices of the relay to itself', () => {
    const r = connected()
    r.port().say(STATE)
    r.port().say(RUNNING)
    expect(r.toApp).toEqual([])
  })

  it.each<[string, unknown]>([
    ['a type it does not know', { type: 'something new', offerId: 1 }],
    ['an answer without an offer id', { type: 'accepted' }],
    ['an answer whose offer id is text', { type: 'declined', offerId: '3' }],
    ['a list', [{ type: 'accepted', offerId: 3 }]],
    ['nothing', null],
    ['a text', 'accepted'],
    ['a number', 5]
  ])('takes no notice of %s', (_name, message) => {
    const r = connected()
    expect(() => r.port().say(message)).not.toThrow()
    expect(r.toApp).toEqual([])
    expect(r.link.status()).toBe('connected')
  })
})
