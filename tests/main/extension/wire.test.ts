import { browserName, wire } from '../../../src/extension/wire'
import { HOST_NAME } from '../../../src/shared/capture'

const SELF = 'ghojaedineiebemlgnahefejjongcfkc'
const NOW = Date.parse('2026-12-23T10:00:00.000Z')
const NOT_FOUND = 'Specified native messaging host not found.'
const RUNNING = { type: 'app', running: true }
const AWAY = { type: 'app', running: false }
const RULES = { capture: true, blockedTypes: [], minBytes: null, offSites: [] }
const STATE = { type: 'state', protocol: 1, ...RULES }
/** An app that can be asked about a tab's video says so. */
const VIDEO_STATE = { ...STATE, video: true }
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
  /** Which frame of the tab it is; 0 is the page itself. */
  frameId?: number
}

/** The extension's own popup. */
const POPUP: Sender = { id: SELF, url: `chrome-extension://${SELF}/popup.html` }
/** The extension's script inside a web page. */
const PAGE: Sender = { id: SELF, tab: {}, url: 'https://page.test/dl' }

const WATCH = 'https://www.video.test/watch?v=1'
/** A tab with a video in it, as the browser describes it. */
const VIDEO_TAB = { id: 5, url: WATCH, title: 'My clip' }
/** The extension's script in that tab's page. */
const PLAYER: Sender = { id: SELF, tab: VIDEO_TAB, frameId: 0, url: WATCH }
/** The popup, opened as a page in a tab of its own. */
const POPUP_TAB: Sender = { ...POPUP, tab: { id: 9, url: POPUP.url, title: 'Popup' }, frameId: 0 }
/** The browser starts to get the list of a stream for that tab. */
const STREAM = {
  tabId: 5,
  frameId: 0,
  initiator: 'https://www.video.test',
  url: 'https://cdn.test/master.m3u8',
  type: 'xmlhttprequest',
  statusCode: 200,
  responseHeaders: [{ name: 'Content-Type', value: 'application/x-mpegurl' }]
}
const STREAM_NOTE = {
  kind: 'stream',
  url: 'https://cdn.test/master.m3u8',
  mime: 'application/x-mpegurl',
  totalBytes: null,
  frameId: 0,
  initiator: 'https://www.video.test',
  after: 0
}
const OUT_OF_DATE = {
  ok: false,
  message: 'That list is out of date. Press the button again.'
}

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

type TabEvent =
  | 'onResponseStarted'
  | 'onCommitted'
  | 'onHistoryStateUpdated'
  | 'onReferenceFragmentUpdated'
  | 'onRemoved'
  | 'onReplaced'

/** One part of the browser's storage. */
function storageArea(kept: Map<string, unknown>): object {
  return {
    get: async (key: string) => (kept.has(key) ? { [key]: kept.get(key) } : {}),
    set: async (items: object) => {
      for (const [key, value] of Object.entries(items)) kept.set(key, value)
    },
    remove: async (key: string) => void kept.delete(key)
  }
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
  cookies: { name: string; value: string; path: string; [more: string]: unknown }[]
  cookiesAskedFor: string[]
  cancelled: number[]
  erased: unknown[]
  /** What the storage holds: gone with the browser, and kept. */
  session: Map<string, unknown>
  local: Map<string, unknown>
  /** What tabs.get finds, by the tab's number. */
  tabs: Record<number, object>
  /** What the listener for responses was registered with. */
  watching: unknown[][]
  /** How many listeners each event of a tab has. */
  listeners(): Record<TabEvent, number>
  /** An event of a tab. */
  fire(event: TabEvent, ...args: unknown[]): void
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
  const onTab: Record<TabEvent, ((...args: unknown[]) => void)[]> = {
    onResponseStarted: [],
    onCommitted: [],
    onHistoryStateUpdated: [],
    onReferenceFragmentUpdated: [],
    onRemoved: [],
    onReplaced: []
  }
  const tabEvent = (name: TabEvent): object => ({
    addListener: (cb: (...args: unknown[]) => void) => void onTab[name].push(cb)
  })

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
    session: new Map(),
    local: new Map(),
    tabs: { 5: VIDEO_TAB },
    watching: [],
    listeners: () =>
      Object.fromEntries(
        Object.entries(onTab).map(([name, listeners]) => [name, listeners.length])
      ) as Record<TabEvent, number>,
    fire: (event, ...args) => onTab[event].forEach((cb) => cb(...args)),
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
    },
    tabs: {
      async get(id: number) {
        if (!b.tabs[id]) throw new Error(`No tab with id: ${id}.`)
        return b.tabs[id]
      },
      onRemoved: tabEvent('onRemoved'),
      onReplaced: tabEvent('onReplaced')
    },
    webNavigation: {
      onCommitted: tabEvent('onCommitted'),
      onHistoryStateUpdated: tabEvent('onHistoryStateUpdated'),
      onReferenceFragmentUpdated: tabEvent('onReferenceFragmentUpdated')
    },
    webRequest: {
      onResponseStarted: {
        addListener(cb: (...args: unknown[]) => void, ...rest: unknown[]) {
          onTab.onResponseStarted.push(cb)
          b.watching.push(rest)
        }
      }
    },
    storage: { session: storageArea(b.session), local: storageArea(b.local) }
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
function connected(state: object = STATE): Browser {
  const b = start()
  b.startup()
  b.port().say(RUNNING)
  b.port().say(state)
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
  for (let i = 0; i < 40; i++) await Promise.resolve()
}

/** Sends a message and gives back everything it is answered with. */
async function answers(b: Browser, message: unknown, sender: Sender): Promise<unknown[]> {
  const respond = vi.fn()
  const later = b.message(message, sender, respond)
  await flush()
  // Only an answer that was announced reaches whoever asked.
  if (respond.mock.calls.length > 0) expect(later).toBe(true)
  return respond.mock.calls.map((call) => call[0])
}

/** The newest question about a tab's video that went out. */
function videoAsk(b: Browser): Record<string, unknown> & { askId: number } {
  const asks = b.port().posted.filter((m) => (m as { type: string }).type === 'video')
  if (asks.length === 0) throw new Error('no question went out')
  return asks.at(-1) as Record<string, unknown> & { askId: number }
}

/** Asks for the list of a tab's video, which the app gives. Returns the number of the ask. */
async function listed(b: Browser, message: unknown, sender: Sender): Promise<number> {
  const respond = vi.fn()
  b.message(message, sender, respond)
  await flush()
  const { askId } = videoAsk(b)
  const rows = [{ line: '1080p · MP4', media: null }]
  b.port().say({ type: 'videoOffer', askId, title: 'My clip', rows, preferred: 0 })
  await flush()
  expect(respond.mock.calls).toEqual([
    [{ ok: true, askId, title: 'My clip', lines: ['1080p · MP4'], preferred: 0 }]
  ])
  return askId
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
    expect(respond.mock.calls).toEqual([[{ status: 'not-linked', rules: null, video: false }]])
  })

  it('asking for the status of a connected link is answered with the rules of the app', async () => {
    const b = connected()
    const respond = vi.fn()
    b.message({ type: 'status' }, POPUP, respond)
    await flush()
    expect(respond.mock.calls).toEqual([[{ status: 'connected', rules: RULES, video: false }]])
  })

  it('asking for the status also hears whether the app has video', async () => {
    const b = connected(VIDEO_STATE)
    expect(await answers(b, { type: 'status' }, POPUP)).toEqual([
      { status: 'connected', rules: RULES, video: true }
    ])
  })

  it('asking for the status is answered as well when the popup is open in a tab', async () => {
    const b = connected()
    const respond = vi.fn()
    expect(b.message({ type: 'status' }, { ...POPUP, tab: {} }, respond)).toBe(true)
    await flush()
    expect(respond.mock.calls).toEqual([[{ status: 'connected', rules: RULES, video: false }]])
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

describe('what a tab is answered', () => {
  const LONG = `${WATCH}&x=${'x'.repeat(9000)}`

  /** The notes in the browser's session storage for tab 5. */
  function notes(b: Browser): unknown {
    return (b.session.get('tab:5') as { notes: unknown } | undefined)?.notes
  }

  it('is listened to from the moment the worker starts, and only for what can be media', () => {
    const b = start()
    expect(b.watching).toEqual([
      [
        {
          urls: ['http://*/*', 'https://*/*'],
          types: ['main_frame', 'sub_frame', 'object', 'xmlhttprequest', 'media', 'other']
        },
        ['responseHeaders']
      ]
    ])
    expect(b.listeners()).toEqual({
      onResponseStarted: 1,
      onCommitted: 1,
      onHistoryStateUpdated: 1,
      onReferenceFragmentUpdated: 1,
      onRemoved: 1,
      onReplaced: 1
    })
  })

  it('is noted in the session storage when it is media', async () => {
    const b = start()
    b.fire('onResponseStarted', STREAM)
    b.fire('onResponseStarted', { ...STREAM, tabId: -1 })
    b.fire('onResponseStarted', { ...STREAM, tabId: 6, responseHeaders: [], url: WATCH })
    await flush()
    expect(notes(b)).toEqual([STREAM_NOTE])
    expect([...b.session.keys()]).toEqual(['tab:5'])
    // Nothing of this needs the app.
    expect(b.hosts).toEqual([])
  })

  it.each<[string, TabEvent, unknown[], number]>([
    ['goes when a page is loaded', 'onCommitted', [{ tabId: 5, frameId: 0, url: WATCH }], 0],
    [
      'goes when the page has too long an address',
      'onCommitted',
      [{ tabId: 5, frameId: 0, url: LONG }],
      0
    ],
    [
      'stays when a frame is loaded',
      'onCommitted',
      [{ tabId: 5, frameId: 3, url: 'https://a.test/' }],
      1
    ],
    [
      'stays when another tab loads a page',
      'onCommitted',
      [{ tabId: 6, frameId: 0, url: WATCH }],
      1
    ],
    [
      'goes when a page moves on to another path',
      'onHistoryStateUpdated',
      [{ tabId: 5, frameId: 0, url: 'https://www.video.test/other' }],
      0
    ],
    [
      'stays when a frame moves on',
      'onHistoryStateUpdated',
      [{ tabId: 5, frameId: 3, url: 'https://www.video.test/other' }],
      1
    ],
    [
      'stays when only the part after the # changes',
      'onReferenceFragmentUpdated',
      [{ tabId: 5, frameId: 0, url: `${WATCH}#t=5` }],
      1
    ],
    [
      'stays when a frame changes the part after its #',
      'onReferenceFragmentUpdated',
      [{ tabId: 5, frameId: 3, url: 'https://a.test/#1' }],
      1
    ]
  ])('%s', async (_name, event, args, left) => {
    const b = start()
    b.fire('onCommitted', { tabId: 5, frameId: 0, url: WATCH })
    b.fire('onResponseStarted', STREAM)
    await flush()
    b.fire(event, ...args)
    await flush()
    expect(notes(b)).toHaveLength(left)
    expect(JSON.stringify([...b.session])).not.toContain('xxxxxxxxxx')
  })

  it('is forgotten when the tab is closed', async () => {
    const b = start()
    b.fire('onResponseStarted', STREAM)
    await flush()
    b.fire('onRemoved', 5, { windowId: 1, isWindowClosing: false })
    await flush()
    expect(b.session.size).toBe(0)
  })

  it('is forgotten when another tab takes the place of the tab', async () => {
    const b = start()
    b.fire('onResponseStarted', STREAM)
    b.fire('onResponseStarted', { ...STREAM, tabId: 8 })
    await flush()
    b.fire('onReplaced', 8, 5)
    await flush()
    expect([...b.session.keys()]).toEqual(['tab:8'])
  })

  it('is still known to a worker that was ended and started again', async () => {
    const b = connected(VIDEO_STATE)
    b.session.set('tab:5', {
      address: WATCH,
      changes: 0,
      notes: [STREAM_NOTE],
      players: {},
      protectedFrames: []
    })
    void answers(b, { type: 'video-ask', src: null }, PLAYER)
    await flush()
    expect(videoAsk(b).media).toMatchObject([{ url: STREAM.url, from: WATCH }])
  })
})

describe("a message about video from the extension's script in a page", () => {
  it('asking for the button is answered, once it is known whether the app is there', async () => {
    const b = start()
    const respond = vi.fn()
    expect(b.message({ type: 'video-here' }, PLAYER, respond)).toBe(true)
    await flush()
    expect(b.hosts).toEqual([HOST_NAME])
    expect(respond).not.toHaveBeenCalled()
    b.port().say(RUNNING)
    b.port().say(VIDEO_STATE)
    await flush()
    expect(respond.mock.calls).toEqual([[{ button: true }]])
    expect(b.session.get('tab:5')).toMatchObject({ players: { 0: WATCH } })
  })

  it('leaves nothing of its frame to the next page, also when the app is slow to show', async () => {
    const b = start()
    const embed = { ...PLAYER, frameId: 3, url: 'https://embed.test/p/9' }
    b.message({ type: 'video-here' }, embed)
    await flush()
    expect(b.session.get('tab:5')).toMatchObject({ players: { 3: 'https://embed.test/p/9' } })
    // The tab loads another page before it is known whether the app is there.
    const next = 'https://www.video.test/next'
    b.tabs[5] = { ...VIDEO_TAB, url: next }
    b.fire('onCommitted', { tabId: 5, frameId: 0, url: next })
    await flush()
    b.port().say(RUNNING)
    b.port().say(VIDEO_STATE)
    await flush()
    expect(b.session.get('tab:5')).toMatchObject({ address: next, players: {} })
    void answers(b, { type: 'video-find', tabId: 5 }, POPUP)
    await flush()
    expect(videoAsk(b).pages).toEqual([next])
  })

  it('asking for the button of an app without video hears no', async () => {
    expect(await answers(connected(), { type: 'video-here' }, PLAYER)).toEqual([{ button: false }])
  })

  it.each<[string, Sender]>([
    ['without a tab', { id: SELF, url: WATCH }],
    ['from a tab without a number', { ...PLAYER, tab: { url: WATCH } }],
    ['from no frame', { ...PLAYER, frameId: undefined }],
    ['from another extension', { ...PLAYER, id: 'somebodyelse' }],
    ["from the extension's own page", POPUP_TAB]
  ])('%s is not answered', async (_name, sender) => {
    const b = connected(VIDEO_STATE)
    for (const message of [
      { type: 'video-here' },
      { type: 'video-ask', src: null },
      { type: 'video-protected', on: true }
    ]) {
      expect(await answers(b, message, sender)).toEqual([])
    }
    expect(b.port().posted).toEqual([HELLO])
    expect(b.session.size).toBe(0)
  })

  it('that a player is protected is noted, and taken back', async () => {
    const b = connected(VIDEO_STATE)
    const frames = (): unknown =>
      (b.session.get('tab:5') as { protectedFrames: unknown }).protectedFrames
    expect(await answers(b, { type: 'video-protected', on: true }, PLAYER)).toEqual([])
    expect(frames()).toEqual([0])
    await answers(b, { type: 'video-protected', on: 'no' }, PLAYER)
    expect(frames()).toEqual([0])
    await answers(b, { type: 'video-protected', on: false }, PLAYER)
    expect(frames()).toEqual([])
  })

  it('asking for the list goes to the app with what the browser says about the tab', async () => {
    const b = connected(VIDEO_STATE)
    const respond = vi.fn()
    const message = {
      type: 'video-ask',
      src: 'https://cdn.test/own.mp4',
      tab: 'https://evil.test/',
      url: 'https://evil.test/',
      title: 'evil',
      pages: ['https://evil.test/'],
      frameId: 9
    }
    expect(b.message(message, PLAYER, respond)).toBe(true)
    await flush()
    const ask = videoAsk(b)
    expect(ask).toEqual({
      type: 'video',
      askId: ask.askId,
      tab: WATCH,
      title: 'My clip',
      pages: [WATCH],
      media: [
        {
          kind: 'file',
          url: 'https://cdn.test/own.mp4',
          mime: null,
          totalBytes: null,
          from: WATCH
        }
      ],
      here: 0,
      player: 'one',
      userAgent: 'UA/1',
      login: null
    })
    expect(b.cookiesAskedFor).toEqual([])
    expect(respond).not.toHaveBeenCalled()
    b.port().say({ type: 'videoNone', askId: ask.askId, message: 'no', protected: false })
    await flush()
    expect(respond.mock.calls).toEqual([
      [{ ok: false, message: 'no', protected: false, hint: null }]
    ])
  })

  it.each<[unknown, string]>([
    ['one', 'one'],
    ['several', 'several'],
    [undefined, 'one'],
    [null, 'one'],
    ['many', 'one'],
    [['several'], 'one']
  ])(
    'says of the player what the page says, else that it is the only one: %j',
    async (said, player) => {
      const b = connected(VIDEO_STATE)
      void answers(b, { type: 'video-ask', src: null, player: said }, PLAYER)
      await flush()
      expect(videoAsk(b)).toMatchObject({ player })
    }
  )

  it('from a frame names the frame first, and its own address only', async () => {
    const b = connected(VIDEO_STATE)
    const frame = { ...PLAYER, frameId: 3, url: 'https://embed.test/p/9' }
    void answers(b, { type: 'video-ask', src: null }, frame)
    await flush()
    expect(videoAsk(b)).toMatchObject({ tab: WATCH, pages: ['https://embed.test/p/9', WATCH] })
  })

  it.each<[string, unknown]>([
    ['a script', 'javascript:alert(1)'],
    ['a file of this PC', 'file:///C:/secret.mp4'],
    ['no address', 'http://'],
    ['a text too long', `https://cdn.test/${'secret'.repeat(1500)}`],
    ['one that only a browser makes short', `https://cdn.test/${'a/../'.repeat(2000)}secret.mp4`],
    ['a list', ['https://secret.test/']],
    ['nothing', undefined]
  ])('names no file when the player is said to play %s', async (_name, src) => {
    const b = connected(VIDEO_STATE)
    void answers(b, { type: 'video-ask', src }, PLAYER)
    await flush()
    expect(videoAsk(b)).toMatchObject({ here: null, media: [] })
    expect(JSON.stringify(videoAsk(b))).not.toMatch(/alert|secret/)
  })

  it('picking a row of its list is passed on, and answered with what the app says', async () => {
    const b = connected(VIDEO_STATE)
    const askId = await listed(b, { type: 'video-ask', src: null }, PLAYER)
    const respond = vi.fn()
    expect(b.message({ type: 'video-pick', askId, choice: 0 }, PLAYER, respond)).toBe(true)
    await flush()
    expect(b.port().posted.at(-1)).toEqual({ type: 'videoPick', askId, choice: 0, cookie: '' })
    b.port().say({ type: 'videoAdded', askId, ok: true, message: 'Download started' })
    await flush()
    expect(respond.mock.calls).toEqual([[{ ok: true, message: 'Download started' }]])
  })

  it("picking a row of another tab's list gets the words for an old list", async () => {
    const b = connected(VIDEO_STATE)
    const askId = await listed(b, { type: 'video-ask', src: null }, PLAYER)
    const pick = { type: 'video-pick', askId, choice: 0 }
    const other = { ...PLAYER, tab: { ...VIDEO_TAB, id: 6 } }
    expect(await answers(b, pick, other)).toEqual([OUT_OF_DATE])
    expect(await answers(b, pick, POPUP)).toEqual([OUT_OF_DATE])
    expect(b.port().posted.at(-1)).toMatchObject({ type: 'video' })
  })

  it('picking a row of a list from before the worker was started again gets the same words', async () => {
    const before = connected(VIDEO_STATE)
    const old = await listed(before, { type: 'video-ask', src: null }, PLAYER)
    await vi.advanceTimersByTimeAsync(1000)
    const b = connected(VIDEO_STATE)
    const now = await listed(b, { type: 'video-ask', src: null }, PLAYER)
    expect(now).not.toBe(old)
    const pick = { type: 'video-pick', askId: old, choice: 0 }
    expect(await answers(b, pick, PLAYER)).toEqual([OUT_OF_DATE])
  })

  it.each<[string, unknown]>([
    ['a pick that names no list', { type: 'video-pick', choice: 0 }],
    ['a pick whose row is no number', { type: 'video-pick', askId: NOW, choice: '0' }],
    ["the popup's question about a tab", { type: 'video-find', tabId: 5 }],
    ['switching the login on', { type: 'login', host: 'www.video.test', on: true }],
    ['asking whether the login is on', { type: 'login', host: 'www.video.test' }]
  ])('takes no notice of %s', async (_name, message) => {
    const b = connected(VIDEO_STATE)
    await listed(b, { type: 'video-ask', src: null }, PLAYER)
    const sent = b.port().posted.length
    expect(await answers(b, message, PLAYER)).toEqual([])
    expect(b.port().posted).toHaveLength(sent)
    expect(b.local.size).toBe(0)
  })

  it('is answered that the app is not running when it goes away meanwhile', async () => {
    const b = connected(VIDEO_STATE)
    const respond = vi.fn()
    b.message({ type: 'video-ask', src: null }, PLAYER, respond)
    await flush()
    b.port().say(AWAY)
    await flush()
    expect(respond.mock.calls).toEqual([
      [
        {
          ok: false,
          message: 'Otter Download Manager is not running',
          protected: false,
          hint: null
        }
      ]
    ])
  })

  it('leaves no error behind when its page has gone before the answer', async () => {
    // An error nobody caught would fail this test.
    const b = connected(VIDEO_STATE)
    const respond = vi.fn(() => {
      throw new Error('The message port closed before a response was received.')
    })
    b.message({ type: 'video-here' }, PLAYER, respond)
    b.message({ type: 'status' }, POPUP, respond)
    await flush()
    expect(respond).toHaveBeenCalledTimes(2)
  })
})

describe('the storage the list of logins is in', () => {
  /** Starts a worker in a browser with this for the storage's setAccessLevel. */
  function startWith(setAccessLevel: unknown): Browser {
    const b = fakeBrowser()
    Object.assign(b.api.storage.local, { setAccessLevel })
    wire(b.api, 'edge', 'UA/1')
    return b
  }

  it("is closed to the extension's script in web pages the moment the worker starts", () => {
    const setAccessLevel = vi.fn(async () => undefined)
    startWith(setAccessLevel)
    expect(setAccessLevel.mock.calls).toEqual([[{ accessLevel: 'TRUSTED_CONTEXTS' }]])
  })

  it.each<[string, (() => unknown) | undefined]>([
    ['cannot be asked for it', undefined],
    [
      'throws at it',
      () => {
        throw new Error('This storage has no access level.')
      }
    ],
    ['refuses it', () => Promise.reject(new Error('This storage has no access level.'))]
  ])('is no matter for the worker when the browser %s', async (_name, does) => {
    // An error nobody caught would fail this test. Counted by hand: vi.fn catches a rejection.
    let calls = 0
    const b = startWith(
      does &&
        (() => {
          calls++
          return does()
        })
    )
    await flush()
    expect(calls).toBe(does ? 1 : 0)
    expect(Object.values(b.listeners())).toEqual([1, 1, 1, 1, 1, 1])
    expect(await answers(b, { type: 'login', host: 'www.video.test', on: true }, POPUP)).toEqual([
      { on: true }
    ])
  })
})

describe("a message about video from the extension's own popup", () => {
  it.each<[string, Sender]>([
    ['the popup', POPUP],
    ['the popup open in a tab', POPUP_TAB]
  ])('asks about the tab the browser names, from %s', async (_name, sender) => {
    const b = connected(VIDEO_STATE)
    const askId = await listed(b, { type: 'video-find', tabId: 5 }, sender)
    expect(videoAsk(b)).toMatchObject({ tab: WATCH, title: 'My clip', pages: [WATCH], here: null })
    void answers(b, { type: 'video-pick', askId, choice: 0 }, sender)
    await flush()
    expect(b.port().posted.at(-1)).toEqual({ type: 'videoPick', askId, choice: 0, cookie: '' })
  })

  it.each<[string, number]>([
    ['has gone', 77],
    ['has an address the browser does not name', 6]
  ])('finds no video in a tab that %s', async (_name, tabId) => {
    const b = connected(VIDEO_STATE)
    b.tabs[6] = { id: 6 }
    expect(await answers(b, { type: 'video-find', tabId }, POPUP)).toEqual([
      { ok: false, message: 'No video found on this page', protected: false, hint: null }
    ])
    expect(b.port().posted).toEqual([HELLO])
  })

  it('switches the login of a site on and off, and says how it stands', async () => {
    const b = connected(VIDEO_STATE)
    b.local.set('loginSites', ['other.test'])
    const login = (host: string, on?: unknown): Promise<unknown[]> =>
      answers(b, { type: 'login', host, on }, POPUP)
    expect(await login('www.video.test')).toEqual([{ on: false }])
    expect(b.local.get('loginSites')).toEqual(['other.test'])
    expect(await login('WWW.video.test', true)).toEqual([{ on: true }])
    expect(await login('www.video.test', true)).toEqual([{ on: true }])
    expect(b.local.get('loginSites')).toEqual(['other.test', 'www.video.test'])
    expect(await login('www.video.test')).toEqual([{ on: true }])
    expect(await login('www.video.test', 'no')).toEqual([{ on: true }])
    expect(await login('www.video.test', false)).toEqual([{ on: false }])
    expect(await login('www.video.test', 'yes')).toEqual([{ on: false }])
    expect(b.local.get('loginSites')).toEqual(['other.test'])
  })

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['no list', 'www.video.test'],
    ['a list with other things in it', [5, null]]
  ])('takes a store that holds %s for an empty list', async (_name, kept) => {
    const b = connected(VIDEO_STATE)
    if (kept !== undefined) b.local.set('loginSites', kept)
    expect(await answers(b, { type: 'login', host: 'www.video.test' }, POPUP)).toEqual([
      { on: false }
    ])
  })

  it('changes nothing for a host that is no site name', async () => {
    const b = connected(VIDEO_STATE)
    expect(await answers(b, { type: 'login', host: 'a b', on: true }, POPUP)).toEqual([
      { on: false }
    ])
    expect(b.local.size).toBe(0)
  })

  it("sends a site's cookies with the next question once its login is on", async () => {
    const b = connected(VIDEO_STATE)
    b.cookies = [
      {
        domain: '.video.test',
        hostOnly: false,
        path: '/',
        secure: true,
        httpOnly: true,
        session: true,
        name: 'sid',
        value: '1'
      }
    ]
    await answers(b, { type: 'login', host: 'www.video.test', on: true }, POPUP)
    void answers(b, { type: 'video-find', tabId: 5 }, POPUP)
    await flush()
    expect(b.cookiesAskedFor).toEqual([WATCH])
    expect(videoAsk(b).login).toMatchObject([{ domain: 'video.test', name: 'sid', expires: null }])
  })

  it.each<[string, unknown]>([
    ['a tab that is no number', { type: 'video-find', tabId: '5' }],
    ['a host that is no text', { type: 'login', host: 5, on: true }]
  ])('takes no notice of %s', async (_name, message) => {
    const b = connected(VIDEO_STATE)
    expect(await answers(b, message, POPUP)).toEqual([])
    expect(b.port().posted).toEqual([HELLO])
    expect(b.local.size).toBe(0)
  })
})
