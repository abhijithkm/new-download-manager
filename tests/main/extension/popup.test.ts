// @vitest-environment jsdom
import { readFileSync } from 'fs'
import { resolve } from 'path'

/** How long the popup waits before it asks again after the capture switch. */
const ASK_AGAIN_MS = 300
const OUT_OF_DATE = 'That list is out of date. Press the button again.'
const NO_LOGIN = 'This site cannot be used with a login.'
const LIST = { ok: true, askId: 41, title: 'A film', lines: ['1080p', '720p'], preferred: 0 }
const STARTED = { ok: true, message: 'Download started' }
/** The version the popup was built with. The build puts it in; here it has a value of its own. */
const BUILT = '7.1.0'

type Message = Record<string, unknown>

interface Waiting {
  message: Message
  answer(value: unknown): void
}

interface Browser {
  sent: Message[]
  waiting: Waiting[]
  tab: { id: number; url: string }
  logins: Set<string>
  holdLogin: boolean
  /** The version of the extension the browser has loaded. */
  version: string
  reloads: number
  answer(value: unknown, at?: number): Promise<void>
  move(to: string, tell?: boolean): Promise<void>
  of(type: string): Message[]
  chrome: object
}

/** A stand-in for the browser and the worker behind it. */
function browser(url: string): Browser {
  const sent: Message[] = []
  /** Video messages that are not answered yet, and login messages while they are held back. */
  const waiting: Waiting[] = []
  /** The lists a row was added from: the app takes such a list out. */
  const gone = new Set<unknown>()
  const updated: ((tabId: number, change: { url?: string }) => void)[] = []
  const stub = {
    sent,
    waiting,
    tab: { id: 7, url },
    logins: new Set<string>(),
    holdLogin: false,
    version: BUILT,
    reloads: 0,
    /** Answers the oldest waiting message. */
    async answer(value: unknown, at = 0): Promise<void> {
      const [one] = waiting.splice(at, 1)
      if (one.message.type === 'video-pick' && (value as { ok?: boolean } | undefined)?.ok) {
        gone.add(one.message.askId)
      }
      one.answer(value)
      await settle()
    },
    /** The tab goes to another page. tell: whether the browser says so. */
    async move(to: string, tell = false): Promise<void> {
      stub.tab = { id: 7, url: to }
      if (tell) updated.forEach((listener) => listener(7, { url: to }))
      await settle()
    },
    of: (type: string): Message[] => sent.filter((message) => message.type === type),
    chrome: {
      tabs: {
        query: async (): Promise<unknown[]> => [stub.tab],
        onUpdated: {
          addListener: (listener: (tabId: number, change: { url?: string }) => void): void => {
            updated.push(listener)
          }
        }
      },
      runtime: {
        getManifest: () => ({ version: stub.version }),
        reload: () => {
          stub.reloads += 1
        },
        sendMessage(message: Message): Promise<unknown> {
          sent.push(message)
          if (message.type === 'status') {
            const rules = { capture: true, offSites: [] }
            return Promise.resolve({ status: 'connected', rules, video: true })
          }
          if (message.type === 'site') return Promise.resolve(undefined)
          if (message.type === 'login' && !stub.holdLogin) {
            const host = message.host as string
            if (message.on === true) stub.logins.add(host)
            if (message.on === false) stub.logins.delete(host)
            return Promise.resolve({ on: stub.logins.has(host) })
          }
          if (message.type === 'video-pick' && gone.has(message.askId)) {
            return Promise.resolve({ ok: false, message: OUT_OF_DATE })
          }
          return new Promise((answer) => waiting.push({ message, answer }))
        }
      }
    }
  }
  return stub
}

async function settle(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

const box = (): HTMLInputElement => el<HTMLInputElement>('login')
const rows = (): HTMLButtonElement[] => [...el('video-list').querySelectorAll('button')]
const isOff = (button: Element): boolean => button.getAttribute('aria-disabled') === 'true'
const line = (): string | null => el('video-line').textContent

async function click(element: HTMLElement): Promise<void> {
  element.click()
  await settle()
}

/** Loads the popup's page and script on a tab. */
async function open(stub: Browser): Promise<void> {
  const html = readFileSync(resolve('src/extension/popup.html'), 'utf8')
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML
  vi.stubGlobal('chrome', stub.chrome)
  vi.stubGlobal('__EXTENSION_VERSION__', BUILT)
  vi.resetModules()
  await import('../../../src/extension/popup')
  await settle()
}

async function openWithList(): Promise<Browser> {
  const stub = browser('https://a.test/film')
  await open(stub)
  await click(el('find'))
  await stub.answer(LIST)
  return stub
}

async function useSwitch(): Promise<void> {
  el<HTMLInputElement>('switch').click()
  await settle(ASK_AGAIN_MS)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('says nothing of a reload while the browser has the version the popup was built with', async () => {
  await open(browser('https://a.test/film'))
  expect(el('updated').hidden).toBe(true)
})

// Neither which one is newer counts, nor how the versions are written.
it.each(['7.0.9', '7.1', '8.0.0'])(
  'asks for a reload above everything else while the browser has version %s',
  async (version) => {
    const stub = browser('https://a.test/film')
    stub.version = version
    await open(stub)
    expect(el('updated').hidden).toBe(false)
    expect(document.body.firstElementChild).toBe(el('updated'))
    const [words, button] = el('updated').children
    expect(words.textContent).toBe('The extension was updated. Reload it to use the new version.')
    expect(button.textContent).toBe('Reload the extension')
    // The rest is as it always is.
    expect(el('status').textContent).toBe('Connected to Otter Download Manager')
    expect(el('site').hidden).toBe(false)
    expect(el('video').hidden).toBe(false)
    expect(stub.reloads).toBe(0)
    await click(button as HTMLButtonElement)
    expect(stub.reloads).toBe(1)
  }
)

it('asks nothing about video before the button is clicked', async () => {
  const stub = browser('https://a.test/film')
  await open(stub)
  await useSwitch()
  await stub.move('https://b.test/', true)
  await click(box())
  expect(stub.of('video-find')).toEqual([])
  expect(stub.of('video-pick')).toEqual([])
})

it('reads the login of the new site after a redraw', async () => {
  const stub = browser('https://a.test/film')
  stub.logins.add('a.test')
  await open(stub)
  expect(box().checked).toBe(true)
  await stub.move('https://b.test/')
  await useSwitch()
  expect(el('switch-label').textContent).toBe('Capture downloads from b.test')
  expect(box().checked).toBe(false)
})

it('draws itself again when the tab says its address changed', async () => {
  const stub = browser('https://a.test/film')
  stub.logins.add('b.test')
  await open(stub)
  await stub.move('https://b.test/', true)
  expect(el('switch-label').textContent).toBe('Capture downloads from b.test')
  expect(box().checked).toBe(true)
})

it('writes nothing when the tab is on another site than the one drawn', async () => {
  const stub = browser('https://a.test/film')
  stub.logins.add('b.test')
  await open(stub)
  await stub.move('https://b.test/')
  await click(box())
  expect(stub.of('login').filter((message) => message.on !== undefined)).toEqual([])
  expect(el('switch-label').textContent).toBe('Capture downloads from b.test')
  expect(box().checked).toBe(true)
})

it('looks for the video of the page that is there', async () => {
  const stub = browser('https://a.test/film')
  await open(stub)
  stub.logins.add('b.test')
  await stub.move('https://b.test/')
  await click(el('find'))
  expect(stub.of('video-find')).toHaveLength(1)
  expect(el('switch-label').textContent).toBe('Capture downloads from b.test')
  expect(box().checked).toBe(true)
})

it('drops the late login answer of a site the tab has left', async () => {
  const stub = browser('https://a.test/film')
  stub.holdLogin = true
  await open(stub)
  await stub.move('https://b.test/', true)
  await stub.answer({ on: false }, 1)
  await stub.answer({ on: true }, 0)
  expect(box().checked).toBe(false)
  expect(box().disabled).toBe(false)
})

it.each([undefined, {}, { on: 'yes' }, null])(
  'switches the box off while its state is not known, and reads it again: %j',
  async (answer) => {
    const stub = browser('https://a.test/film')
    stub.holdLogin = true
    await open(stub)
    expect(box().disabled).toBe(true)
    await stub.answer(answer)
    expect(box().disabled).toBe(true)
    expect(box().checked).toBe(false)
    stub.holdLogin = false
    stub.logins.add('a.test')
    await useSwitch()
    expect(box().disabled).toBe(false)
    expect(box().checked).toBe(true)
  }
)

it('puts the box back to what the worker last confirmed when a write gets no answer', async () => {
  const stub = browser('https://a.test/film')
  await open(stub)
  stub.holdLogin = true
  await click(box())
  await click(box())
  expect(box().checked).toBe(false)
  await stub.answer(undefined)
  await stub.answer(undefined)
  expect(box().checked).toBe(false)
})

it('keeps what the newest answer says when answers come out of order', async () => {
  const stub = browser('https://a.test/film')
  await open(stub)
  stub.holdLogin = true
  await click(box())
  await click(box())
  await stub.answer({ on: false }, 1)
  await stub.answer({ on: true }, 0)
  expect(box().checked).toBe(false)
  await click(box())
  await stub.answer(undefined)
  expect(box().checked).toBe(false)
})

it('says so when the site cannot be used with a login, until the box is used again', async () => {
  const stub = browser('https://www.youtube.com/watch')
  await open(stub)
  stub.holdLogin = true
  await click(box())
  await stub.answer({ on: false })
  expect(box().checked).toBe(false)
  expect(el('login-warning').textContent).toBe(NO_LOGIN)
  expect(el('login-warning').hidden).toBe(false)
  await useSwitch()
  expect(el('login-warning').textContent).toBe(NO_LOGIN)
  await click(box())
  expect(el('login-warning').textContent).toMatch(/^YouTube can flag/)
})

it('forgets that a site cannot be used with a login when the site changes', async () => {
  const stub = browser('https://a.test/film')
  await open(stub)
  stub.holdLogin = true
  await click(box())
  await stub.answer({ on: false })
  expect(el('login-warning').textContent).toBe(NO_LOGIN)
  stub.holdLogin = false
  await stub.move('https://b.test/', true)
  expect(el('login-warning').hidden).toBe(true)
})

it('has the title of an arriving list in the status area', async () => {
  await openWithList()
  expect(document.querySelector('[role="status"]')?.textContent).toContain('A film')
  await click(el('find'))
  expect(document.querySelector('[role="status"]')?.textContent).not.toContain('A film')
})

it('takes a double click on a row for one download', async () => {
  const stub = await openWithList()
  await click(rows()[1])
  await click(rows()[1])
  await stub.answer(STARTED)
  await click(rows()[1])
  await click(rows()[0])
  expect(stub.of('video-pick')).toHaveLength(1)
  expect(line()).toBe('Download started')
  expect(rows().every(isOff)).toBe(true)
})

it.each([{ ok: false, message: 'Could not add the download' }, undefined])(
  'lets the rows be used again after a failed pick: %j',
  async (answer) => {
    const stub = await openWithList()
    await click(rows()[0])
    await stub.answer(answer)
    expect(rows().some(isOff)).toBe(false)
  }
)

it('keeps room for the status line while a list is shown', async () => {
  const stub = await openWithList()
  expect(el('video').classList.contains('listed')).toBe(true)
  await click(el('find'))
  expect(el('video').classList.contains('listed')).toBe(false)
  await stub.answer({
    ok: false,
    message: 'No video found on this page',
    hint: null,
    protected: false
  })
  expect(el('video').classList.contains('listed')).toBe(false)
})

it('drops the answer to a pick of a list that was looked for again', async () => {
  const stub = await openWithList()
  await click(rows()[0])
  await click(el('find'))
  await stub.answer(STARTED)
  expect(line()).toBe('Looking for video…')
})
