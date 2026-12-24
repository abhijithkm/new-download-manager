import { HOST_NAME, siteName, type BrowserName } from '../shared/capture'
import { cookieHeader, createCaptureFlow, type CaptureFlow } from './capture'
import { createLink } from './link'
import { MEDIA_REQUEST_TYPES } from './media'
import { createTabMedia } from './tab-media'
import { createVideoFlow, webAddress, type TabInfo, type VideoFlow } from './video'

type Fields = Record<string, unknown>

/** How long a download, a click, a player or the popup waits to learn whether the app is there. */
const READY_MS = 1500
const MENU_ID = 'later'
/** Where the local storage keeps the sites whose login may be used. */
const LOGIN_SITES = 'loginSites'

/** Which browser this is, from the brands it names. Brave and Edge name Chromium as well. */
export function browserName(brands: { brand: string }[] | undefined): BrowserName {
  const names = (brands ?? []).map((entry) => entry.brand)
  if (names.includes('Brave')) return 'brave'
  if (names.includes('Microsoft Edge')) return 'edge'
  if (names.includes('Google Chrome')) return 'chrome'
  return 'other'
}

const timers = {
  setTimeout: (cb: () => void, ms: number): unknown => setTimeout(cb, ms),
  clearTimeout: (timer: unknown): void => clearTimeout(timer as ReturnType<typeof setTimeout>)
}

/** A tab as the browser describes it. It names no address it does not let the extension see. */
function tabInfo(id: number, tab: chrome.tabs.Tab): TabInfo {
  return { id, url: tab.url ?? null, title: tab.title ?? '' }
}

/**
 * Connects the browser's events to the link and to the two flows. The worker calls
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
    onApp: (message) => {
      flow.app(message)
      video.app(message)
    },
    onChange: () => {
      flow.linkChanged()
      video.linkChanged()
      showMenu()
    },
    ...timers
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
    ...timers
  })

  const tabMedia = createTabMedia({
    get: async (key) => (await api.storage.session.get(key))[key],
    set: (key, value) => api.storage.session.set({ [key]: value }),
    remove: (key) => api.storage.session.remove(key)
  })

  const video: VideoFlow = createVideoFlow({
    link,
    media: tabMedia,
    cookiesFor: (address) => api.cookies.getAll({ url: address }),
    loginSites,
    userAgent,
    ...timers,
    // No worker reaches the number the next one starts at: it asks less than once a millisecond.
    firstAskId: Date.now()
  })

  /** "Download later" can be chosen only while the app is there to take it. */
  function showMenu(): void {
    // Fails while the entry does not exist yet, before the extension is installed: no matter.
    api.contextMenus.update(MENU_ID, { enabled: link.status() === 'connected' }, ignoreError)
  }

  /**
   * Keeps the extension's script in web pages out of the storage the list of logins is in, which
   * it may read and write otherwise: a page that got hold of that script could switch a login on.
   */
  async function closeLoginStorage(): Promise<void> {
    try {
      await api.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
    } catch {
      // This browser does not do it for this storage: it stays open, as it was.
    }
  }

  /** The sites whose login the owner lets the video engine use. */
  async function loginSites(): Promise<string[]> {
    const kept = (await api.storage.local.get(LOGIN_SITES))[LOGIN_SITES]
    return Array.isArray(kept) ? kept : []
  }

  /** Whether a site is on that list. on: puts it there or takes it off first. */
  async function login(host: string, on: unknown): Promise<{ on: boolean }> {
    const site = siteName(host)
    if (site === null) return { on: false }
    let sites = await loginSites()
    if (typeof on === 'boolean') {
      sites = sites.filter((other) => other !== site)
      if (on) sites.push(site)
      await api.storage.local.set({ [LOGIN_SITES]: sites })
    }
    return { on: sites.includes(site) }
  }

  /** Over once it is known whether the app is there. The message can be what woke the worker up. */
  function appKnown(): Promise<void> {
    link.ensure()
    return link.ready(READY_MS)
  }

  function pick(m: Fields, by: number | 'popup'): Promise<unknown> | null {
    const { askId, choice } = m
    if (typeof askId !== 'number' || typeof choice !== 'number') return null
    return appKnown().then(() => video.pick(askId, choice, by))
  }

  /** The answer to one of the extension's own pages. null: there is none. */
  function askedByOwnPage(m: Fields): Promise<unknown> | null {
    const { host, tabId } = m
    switch (m.type) {
      case 'status':
        return appKnown().then(() => ({
          status: link.status(),
          rules: link.rules(),
          video: link.video()
        }))
      case 'site':
        if (typeof host === 'string' && typeof m.capture === 'boolean') {
          link.send({ type: 'site', host, capture: m.capture })
        }
        return null
      case 'login':
        return typeof host === 'string' ? login(host, m.on) : null
      case 'video-find':
        if (typeof tabId !== 'number') return null
        return appKnown()
          .then(() => api.tabs.get(tabId))
          .catch(() => ({})) // The tab has gone.
          .then((tab) => video.find(tabInfo(tabId, tab), 'popup'))
      case 'video-pick':
        return pick(m, 'popup')
      default:
        return null
    }
  }

  /**
   * The answer to the extension's script in a web page. null: there is none. Which tab and
   * frame it is about is the browser's word, never the message's: a page may have written it.
   */
  function askedInPage(m: Fields, sender: chrome.runtime.MessageSender): Promise<unknown> | null {
    const { tab, frameId, url: frameUrl = null } = sender
    const tabId = tab?.id
    if (!tab || typeof tabId !== 'number' || typeof frameId !== 'number') return null
    switch (m.type) {
      case 'video-here':
        return video.here(tabInfo(tabId, tab), frameId, frameUrl, appKnown())
      case 'video-protected':
        if (typeof m.on === 'boolean') void tabMedia.protectedPlayer(tabId, frameId, m.on)
        return null
      case 'video-ask': {
        const src = webAddress(m.src)
        const player = m.player === 'several' ? 'several' : 'one'
        const from = { frameId, frameUrl, src, player } as const
        return appKnown().then(() => video.find(tabInfo(tabId, tab), from))
      }
      case 'video-pick':
        return pick(m, tabId)
      default:
        return null
    }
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
    // The extension's script inside a web page is not one of the extension's own pages: a page
    // that got hold of that script must not read or change the app's rules or the logins. An
    // own page is known by its address, also when it is open in a tab like a web page.
    const own = sender.url?.startsWith(ownPages) ?? false
    const answer = own ? askedByOwnPage(m) : askedInPage(m, sender)
    if (answer === null) return false
    answer
      .catch(() => undefined)
      .then(sendResponse)
      // Whoever asked has gone meanwhile: no matter.
      .catch(() => undefined)
    // true: the answer comes later.
    return true
  })

  api.webRequest.onResponseStarted.addListener(
    (details) => void tabMedia.seen(details.tabId, details.frameId, details.initiator, details),
    { urls: ['http://*/*', 'https://*/*'], types: MEDIA_REQUEST_TYPES },
    ['responseHeaders']
  )

  // An address that is no web address, or too long for the app, is noted as none.
  api.webNavigation.onCommitted.addListener(({ tabId, frameId, url }) => {
    if (frameId === 0) void tabMedia.loaded(tabId, webAddress(url) ?? '')
  })
  const moved = ({ tabId, frameId, url }: chrome.webNavigation.NavigationDetails): void => {
    if (frameId === 0) void tabMedia.moved(tabId, webAddress(url) ?? '')
  }
  api.webNavigation.onHistoryStateUpdated.addListener(moved)
  api.webNavigation.onReferenceFragmentUpdated.addListener(moved)

  api.tabs.onRemoved.addListener((tabId) => void tabMedia.closed(tabId))
  api.tabs.onReplaced.addListener((_added, removed) => void tabMedia.closed(removed))

  void closeLoginStorage()

  // A browser that was closed while the link stood has kept the entry as it was then.
  showMenu()
}
