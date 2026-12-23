import { HOST_NAME, type BrowserName } from '../shared/capture'
import { cookieHeader, createCaptureFlow, type CaptureFlow } from './capture'
import { createLink } from './link'

/** How long a download, a click or the popup waits to learn whether the app is there. */
const READY_MS = 1500
const MENU_ID = 'later'

/** Which browser this is, from the brands it names. Brave and Edge name Chromium as well. */
export function browserName(brands: { brand: string }[] | undefined): BrowserName {
  const names = (brands ?? []).map((entry) => entry.brand)
  if (names.includes('Brave')) return 'brave'
  if (names.includes('Microsoft Edge')) return 'edge'
  if (names.includes('Google Chrome')) return 'chrome'
  return 'other'
}

/**
 * Connects the browser's events to the link and to the capture flow. The worker calls
 * it once, before anything else, so that every listener is registered the moment the
 * worker starts: the browser wakes a worker for an event only if it listened for it
 * the last time it started.
 */
export function wire(api: typeof chrome, browser: BrowserName, userAgent: string): void {
  /** Reads the browser's last error. An error nobody read is reported by the browser. */
  const ignoreError = (): void => void api.runtime.lastError
  /** Where the extension's own pages are, such as the popup. */
  const ownPages = `chrome-extension://${api.runtime.id}/`

  const link = createLink({
    connect: () => api.runtime.connectNative(HOST_NAME),
    lastError: () => api.runtime.lastError?.message,
    browser,
    onApp: (message) => flow.app(message),
    onChange: () => {
      flow.linkChanged()
      showMenu()
    },
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
  })

  const flow: CaptureFlow = createCaptureFlow({
    link,
    cookieFor: async (address) => cookieHeader(await api.cookies.getAll({ url: address })),
    cancel: (id) => api.downloads.cancel(id),
    erase: async (id) => {
      await api.downloads.erase({ id })
    },
    userAgent,
    now: () => Date.now(),
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>)
  })

  /** "Download later" can be chosen only while the app is there to take it. */
  function showMenu(): void {
    // Fails while the entry does not exist yet, before the extension is installed: no matter.
    api.contextMenus.update(MENU_ID, { enabled: link.status() === 'connected' }, ignoreError)
  }

  api.downloads.onDeterminingFilename.addListener((item, suggest) => {
    let named = false
    /** The browser keeps the download, under the name it would have given it anyway. */
    const keep = (): void => {
      if (named) return
      named = true
      suggest()
    }
    link.ensure()
    link
      .ready(READY_MS)
      .then(() => flow.download(item, keep))
      // Whatever goes wrong here, the browser must not be left waiting for a name.
      .catch(keep)
    // true: the name comes later.
    return true
  })

  api.runtime.onStartup.addListener(() => link.ensure())

  api.runtime.onInstalled.addListener(() => {
    // Fails when the entry is there already, as after an update of the browser: no matter.
    api.contextMenus.create(
      { id: MENU_ID, title: 'Download later', contexts: ['link'], enabled: false },
      () => {
        ignoreError()
        showMenu()
      }
    )
    link.ensure()
  })

  api.contextMenus.onClicked.addListener((info) => {
    const { linkUrl } = info
    if (info.menuItemId !== MENU_ID || !linkUrl) return
    // The click can be what woke the worker up: the link is asked first.
    link.ensure()
    void link.ready(READY_MS).then(() => flow.later({ url: linkUrl, page: info.pageUrl ?? null }))
  })

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== api.runtime.id) return false
    if (typeof message !== 'object' || message === null) return false
    const m = message as Record<string, unknown>
    if (m.type === 'alt-click') {
      flow.altClick()
      return false
    }
    // The rest is for the extension's own pages. Its script inside a web page is not one of
    // them: a page that got hold of that script must not read or change the app's rules.
    if (!sender.url?.startsWith(ownPages)) return false
    if (m.type === 'status') {
      link.ensure()
      void link
        .ready(READY_MS)
        .then(() => sendResponse({ status: link.status(), rules: link.rules() }))
      // true: the answer comes later.
      return true
    }
    if (m.type === 'site' && typeof m.host === 'string' && typeof m.capture === 'boolean') {
      link.send({ type: 'site', host: m.host, capture: m.capture })
    }
    return false
  })

  // A browser that was closed while the link stood has kept the entry as it was then.
  showMenu()
}
