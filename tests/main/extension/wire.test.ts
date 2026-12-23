import { browserName, wire } from '../../../src/extension/wire'
import { HOST_NAME } from '../../../src/shared/capture'

const SELF = 'ghojaedineiebemlgnahefejjongcfkc'
const NOW = Date.parse('2026-12-23T10:00:00.000Z')
const NOT_FOUND = 'Specified native messaging host not found.'
const RUNNING = { type: 'app', running: true }
const AWAY = { type: 'app', running: false }
const RULES = { capture: true, blockedTypes: [], minBytes: null, offSites: [] }
const STATE = { type: 'state', protocol: 1, ...RULES }
const HELLO = { type: 'hello', protocol: 1, browser: 'edge' }
const MENU = { id: 'later', title: 'Download later', contexts: ['link'], enabled: false }
const LINK = {
  menuItemId: 'later',
  linkUrl: 'https://cdn.test/b.zip',
  pageUrl: 'https://page.test/dl'
}

type Suggest = (suggestion?: unknown) => void
type Respond = (response?: unknown) => void

interface Sender {
  id?: string
  /** The address of the page that sent the message. */
  url?: string
  /** Set when that page is in a tab: a web page with the extension's script in it, or the popup opened as a page. */
  tab?: object
}

/** The extension's own popup. */
const POPUP: Sender = { id: SELF, url: `chrome-extension://${SELF}/popup.html` }
/** The extension's script inside a web page. */
const PAGE: Sender = { id: SELF, tab: {}, url: 'https://page.test/dl' }

interface FakePort {
  posted: unknown[]
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: { addListener(cb: (message: unknown) => void): void }
  onDisconnect: { addListener(cb: () => void): void }
  /** The relay or the app says something. */
  say(message: unknown): void
  /** The port goes, with this as the browser's last error. */
  drop(error?: string): void
}

/** A hand-made browser: it records what the extension asks of it, and fires its events. */
interface Browser {
  api: typeof chrome
  ports: FakePort[]
  /** The newest port. */
  port(): FakePort
  /** The native messaging hosts that were asked for. */
  hosts: string[]
  created: unknown[]
  updated: unknown[]
  /** Set: the menu calls fail with this. */
  menuError: string | undefined
  /** Errors of the browser nobody read. The browser reports those. */
  unchecked: string[]
  cookies: { name: string; value: string; path: string }[]
  cookiesAskedFor: string[]
  cancelled: number[]
  erased: unknown[]
  startup(): void
  installed(): void
  download(item: unknown, suggest: Suggest): unknown
  click(info: unknown): void
  message(message: unknown, sender: Sender, respond?: Respond): unknown
}

function fakeBrowser(): Browser {
  let lastError: { message?: string } | undefined
  let errorRead = false
  const on = {
    startup: [] as (() => void)[],
    installed: [] as (() => void)[],
    download: [] as ((item: unknown, suggest: Suggest) => unknown)[],
    click: [] as ((info: unknown) => void)[],
    message: [] as ((message: unknown, sender: Sender, respond: Respond) => unknown)[]
  }

  function fakePort(): FakePort {
    const heard: ((message: unknown) => void)[] = []
    const gone: (() => void)[] = []
    const port: FakePort = {
      posted: [],
      postMessage: (message) => void port.posted.push(message),
      disconnect: () => undefined,
      onMessage: { addListener: (cb) => void heard.push(cb) },
      onDisconnect: { addListener: (cb) => void gone.push(cb) },
      say(message) {
        for (const cb of heard) cb(message)
      },
      drop(error) {
        lastError = error === undefined ? undefined : { message: error }
        for (const cb of gone) cb()
        lastError = undefined
      }
    }
    return port
  }

  /** Ends a menu call the way the browser does: its error can be read while the callback runs. */
  function menuDone(call: string, callback?: () => void): void {
    if (b.menuError === undefined) return callback?.()
    lastError = { message: b.menuError }
    errorRead = false
    callback?.()
    if (!errorRead) b.unchecked.push(call)
    lastError = undefined
  }

  const b: Browser = {
    api: undefined as unknown as typeof chrome,
    ports: [],
    port: () => b.ports[b.ports.length - 1],
    hosts: [],
    created: [],
    updated: [],
    menuError: undefined,
    unchecked: [],
    cookies: [{ name: 'sid', value: '1', path: '/' }],
    cookiesAskedFor: [],
    cancelled: [],
    erased: [],
    startup: () => on.startup.forEach((cb) => cb()),
    installed: () => on.installed.forEach((cb) => cb()),
    download: (item, suggest) => on.download.map((cb) => cb(item, suggest))[0],
    click: (info) => on.click.forEach((cb) => cb(info)),
    message: (message, sender, respond = () => undefined) =>
      on.message.map((cb) => cb(message, sender, respond))[0]
  }

  b.api = {
    runtime: {
      id: SELF,
      get lastError() {
        errorRead = true
        return lastError
      },
      connectNative(host: string) {
        b.hosts.push(host)
        const port = fakePort()
        b.ports.push(port)
        return port
      },
      onStartup: { addListener: (cb: () => void) => void on.startup.push(cb) },
      onInstalled: { addListener: (cb: () => void) => void on.installed.push(cb) },
      onMessage: {
        addListener: (cb: (typeof on.message)[number]) => void on.message.push(cb)
      }
    },
    downloads: {
      async cancel(id: number) {
        b.cancelled.push(id)
      },
      async erase(query: unknown) {
        b.erased.push(query)
        return []
      },
      onDeterminingFilename: {
        addListener: (cb: (typeof on.download)[number]) => void on.download.push(cb)
      }
    },
    cookies: {
      async getAll(details: { url: string }) {
        b.cookiesAskedFor.push(details.url)
        return b.cookies
      }
    },
    contextMenus: {
      create(properties: unknown, callback?: () => void) {
        b.created.push(properties)
        menuDone('create', callback)
      },
      update(id: string, properties: unknown, callback?: () => void) {
        b.updated.push([id, properties])
        menuDone('update', callback)
      },
      onClicked: { addListener: (cb: (info: unknown) => void) => void on.click.push(cb) }
    }
  } as unknown as typeof chrome
  return b
}

/** A browser whose worker has just started. */
function start(): Browser {
  const b = fakeBrowser()
  wire(b.api, 'edge', 'UA/1')
  return b
}

/** A browser whose link to the app stands. */
function connected(): Browser {
  const b = start()
  b.startup()
  b.port().say(RUNNING)
  b.port().say(STATE)
  return b
}

function item(over: Record<string, unknown> = {}): Record<string, unknown> {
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

/** Lets what waits on an answer of the browser run. Timers are fake, so nothing here waits on one. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/** The id of the offer that went out on the newest port. */
function offerId(b: Browser): number {
  const offer = b.port().posted.find((m) => (m as { type: string }).type === 'offer')
  if (!offer) throw new Error('no offer went out')
  return (offer as { offerId: number }).offerId
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('browserName', () => {
  it.each<[string, { brand: string }[] | undefined, string]>([
    ['Brave', [{ brand: 'Chromium' }, { brand: 'Brave' }], 'brave'],
    ['Edge', [{ brand: 'Chromium' }, { brand: 'Microsoft Edge' }], 'edge'],
    ['Chrome', [{ brand: 'Chromium' }, { brand: 'Google Chrome' }], 'chrome'],
    ['another Chromium browser', [{ brand: 'Chromium' }, { brand: 'Not A;Brand' }], 'other'],
    ['a browser that names nothing', [], 'other'],
    ['a browser that cannot be asked', undefined, 'other']
  ])('knows %s', (_name, brands, want) => {
    expect(browserName(brands)).toBe(want)
  })
})

describe('the link', () => {
  it('is not opened before the browser has something to do', () => {
    expect(start().hosts).toEqual([])
  })

  it("is opened to the app's native messaging host when the browser starts", () => {
    const b = start()
    b.startup()
    expect(b.hosts).toEqual([HOST_NAME])
  })

  it('is opened when the extension is installed or loaded again', () => {
    const b = start()
    b.installed()
    expect(b.hosts).toEqual([HOST_NAME])
  })

  it('tells the app which browser this is', () => {
    const b = start()
    b.startup()
    b.port().say(RUNNING)
    expect(b.port().posted).toEqual([HELLO])
  })
})

describe('a download', () => {
  it('is held until it is known that there is no link, then named by the browser', async () => {
    const b = start()
    const suggest = vi.fn()
    expect(b.download(item(), suggest)).toBe(true)
    expect(b.hosts).toEqual([HOST_NAME])
    expect(suggest).not.toHaveBeenCalled()
    b.port().drop(NOT_FOUND)
    await flush()
    // Once, and with no name of the extension's own.
    expect(suggest.mock.calls).toEqual([[]])
  })

  it('waits 1.5 seconds at most for a link that says nothing', async () => {
    const b = start()
    const suggest = vi.fn()
    b.download(item(), suggest)
    await vi.advanceTimersByTimeAsync(1499)
    expect(suggest).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(suggest.mock.calls).toEqual([[]])
  })

  it('is offered to the app with the cookies of its address', async () => {
    const b = connected()
    b.cookies = [
      { name: 'a', value: '1', path: '/' },
      { name: 'b', value: '2', path: '/files' }
    ]
    const suggest = vi.fn()
    expect(b.download(item(), suggest)).toBe(true)
    await flush()
    expect(b.cookiesAskedFor).toEqual(['https://cdn.test/a.zip'])
    expect(b.port().posted[1]).toMatchObject({
      type: 'offer',
      url: 'https://page.test/get',
      finalUrl: 'https://cdn.test/a.zip',
      fileName: 'a.zip',
      cookie: 'b=2; a=1',
      userAgent: 'UA/1'
    })
    expect(suggest).not.toHaveBeenCalled()
  })

  it('goes to the app once the app accepts it: cancelled, off the list, never named', async () => {
    const b = connected()
    const suggest = vi.fn()
    b.download(item(), suggest)
    await flush()
    b.port().say({ type: 'accepted', offerId: offerId(b) })
    await flush()
    expect(b.cancelled).toEqual([7])
    expect(b.erased).toEqual([{ id: 7 }])
    await vi.advanceTimersByTimeAsync(60000)
    expect(suggest).not.toHaveBeenCalled()
  })

  it('stays with the browser when the app declines it', async () => {
    const b = connected()
    const suggest = vi.fn()
    b.download(item(), suggest)
    await flush()
    b.port().say({ type: 'declined', offerId: offerId(b) })
    await flush()
    expect(suggest.mock.calls).toEqual([[]])
    expect(b.cancelled).toEqual([])
  })

  it('stays with the browser when the app goes away while it waits', async () => {
    const b = connected()
    const suggest = vi.fn()
    b.download(item(), suggest)
    await flush()
    b.port().say(AWAY)
    expect(suggest.mock.calls).toEqual([[]])
  })

  it('stays with the browser after a click with Alt held', async () => {
    const b = connected()
    b.message({ type: 'alt-click' }, PAGE)
    const suggest = vi.fn()
    b.download(item(), suggest)
    await flush()
    expect(suggest.mock.calls).toEqual([[]])
    expect(b.port().posted).toEqual([HELLO])
  })

  it('stays with the browser when the extension cannot make sense of it', async () => {
    const b = connected()
    const suggest = vi.fn()
    b.download(item({ filename: undefined }), suggest)
    await flush()
    expect(suggest.mock.calls).toEqual([[]])
  })
})

describe('the "Download later" entry', () => {
  it('is made when the extension is installed, and cannot be used yet', () => {
    const b = start()
    b.installed()
    expect(b.created).toEqual([MENU])
  })

  it('can be used while the link is connected, and no longer when the app goes away', () => {
    const b = start()
    b.installed()
    b.port().say(RUNNING)
    expect(b.updated.at(-1)).toEqual(['later', { enabled: false }])
    b.port().say(STATE)
    expect(b.updated.at(-1)).toEqual(['later', { enabled: true }])
    b.port().say(AWAY)
    expect(b.updated.at(-1)).toEqual(['later', { enabled: false }])
  })

  it('is set to "cannot be used" when the worker starts', () => {
    // A browser that was closed while the link stood has kept the entry as it was then.
    expect(start().updated).toEqual([['later', { enabled: false }]])
  })

  it('is no error where it exists already, or does not exist yet', () => {
    const b = fakeBrowser()
    b.menuError = 'Cannot create item with duplicate id later'
    wire(b.api, 'edge', 'UA/1')
    b.installed()
    b.port().say(RUNNING)
    b.port().say(STATE)
    expect(b.updated.length).toBeGreaterThan(1)
    expect(b.unchecked).toEqual([])
  })

  it('sends the link to the app, with the page it is on and the cookies of its address', async () => {
    const b = connected()
    b.click(LINK)
    await flush()
    expect(b.cookiesAskedFor).toEqual(['https://cdn.test/b.zip'])
    expect(b.port().posted[1]).toEqual({
      type: 'later',
      url: 'https://cdn.test/b.zip',
      referrer: 'https://page.test/dl',
      cookie: 'sid=1',
      userAgent: 'UA/1'
    })
  })

  it('sends no page when the browser names none', async () => {
    const b = connected()
    b.click({ menuItemId: 'later', linkUrl: 'https://cdn.test/b.zip' })
    await flush()
    expect(b.port().posted[1]).toMatchObject({ type: 'later', referrer: null })
  })

  it.each<[string, unknown]>([
    ['on another entry', { ...LINK, menuItemId: 'something else' }],
    ['on something that is no link', { menuItemId: 'later', pageUrl: 'https://page.test/dl' }]
  ])('sends nothing for a click %s', async (_name, info) => {
    const b = connected()
    b.click(info)
    await flush()
    expect(b.port().posted).toEqual([HELLO])
  })

  it('waits for the link when the click is what woke the worker up', async () => {
    const b = start()
    b.click(LINK)
    expect(b.hosts).toEqual([HOST_NAME])
    b.port().say(RUNNING)
    b.port().say(STATE)
    await flush()
    expect(b.port().posted[1]).toMatchObject({ type: 'later', url: 'https://cdn.test/b.zip' })
  })
})

describe("a message from the extension's own popup", () => {
  it('asking for the status is answered once it is known where the link stands', async () => {
    const b = start()
    const respond = vi.fn()
    // true: the answer comes later.
    expect(b.message({ type: 'status' }, POPUP, respond)).toBe(true)
    expect(b.hosts).toEqual([HOST_NAME])
    expect(respond).not.toHaveBeenCalled()
    b.port().drop(NOT_FOUND)
    await flush()
    expect(respond.mock.calls).toEqual([[{ status: 'not-linked', rules: null }]])
  })

  it('asking for the status of a connected link is answered with the rules of the app', async () => {
    const b = connected()
    const respond = vi.fn()
    b.message({ type: 'status' }, POPUP, respond)
    await flush()
    expect(respond.mock.calls).toEqual([[{ status: 'connected', rules: RULES }]])
  })

  it('asking for the status is answered as well when the popup is open in a tab', async () => {
    const b = connected()
    const respond = vi.fn()
    expect(b.message({ type: 'status' }, { ...POPUP, tab: {} }, respond)).toBe(true)
    await flush()
    expect(respond.mock.calls).toEqual([[{ status: 'connected', rules: RULES }]])
  })

  it('switching capture for a site goes on to the app', () => {
    const b = connected()
    b.message({ type: 'site', host: 'page.test', capture: false }, POPUP)
    expect(b.port().posted[1]).toEqual({ type: 'site', host: 'page.test', capture: false })
  })

  it.each<[string, unknown]>([
    ['a site that is no text', { type: 'site', host: 5, capture: false }],
    ['a switch that is neither on nor off', { type: 'site', host: 'page.test', capture: 'no' }],
    ['a type nobody knows', { type: 'something new' }],
    ['a text', 'status'],
    ['nothing', null]
  ])('takes no notice of %s', async (_name, message) => {
    const b = connected()
    const respond = vi.fn()
    expect(b.message(message, POPUP, respond)).not.toBe(true)
    await flush()
    expect(respond).not.toHaveBeenCalled()
    expect(b.port().posted).toEqual([HELLO])
  })
})

describe('a message from anybody else', () => {
  it.each<[string, Sender]>([
    [
      'another extension',
      { id: 'somebodyelse', url: 'chrome-extension://somebodyelse/popup.html' }
    ],
    ['nobody that can be named', {}],
    ['somebody who does not say from where', { id: SELF }],
    ['a script inside a web page', PAGE],
    [
      'a web page whose address only holds that of the popup',
      { id: SELF, tab: {}, url: `https://page.test/chrome-extension://${SELF}/popup.html` }
    ]
  ])('asking for the status as %s gets no answer', async (_name, sender) => {
    const b = start()
    const respond = vi.fn()
    expect(b.message({ type: 'status' }, sender, respond)).not.toBe(true)
    await vi.advanceTimersByTimeAsync(5000)
    expect(respond).not.toHaveBeenCalled()
    expect(b.hosts).toEqual([])
  })

  it.each<[string, Sender]>([
    [
      'another extension',
      { id: 'somebodyelse', url: 'chrome-extension://somebodyelse/popup.html' }
    ],
    ['a script inside a web page', PAGE]
  ])('switching capture for a site as %s reaches nobody', (_name, sender) => {
    const b = connected()
    b.message({ type: 'site', host: 'page.test', capture: false }, sender)
    expect(b.port().posted).toEqual([HELLO])
  })

  it('a click with Alt held that another extension tells of changes nothing', async () => {
    const b = connected()
    b.message({ type: 'alt-click' }, { id: 'somebodyelse' })
    const suggest = vi.fn()
    b.download(item(), suggest)
    await flush()
    expect(suggest).not.toHaveBeenCalled()
    expect(b.port().posted[1]).toMatchObject({ type: 'offer' })
  })
})
