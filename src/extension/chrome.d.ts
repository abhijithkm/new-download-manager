/**
 * The browser calls this extension uses, declared by hand: only these, and of each
 * only what is used. No types package is added for them.
 */
declare namespace chrome {
  interface Event<Listener> {
    addListener(listener: Listener): void
  }

  namespace runtime {
    interface Port {
      postMessage(message: unknown): void
      disconnect(): void
      onMessage: Event<(message: unknown) => void>
      onDisconnect: Event<() => void>
    }

    interface MessageSender {
      /** The extension that sent the message. */
      id?: string
      /** The address of the page or frame that sent it. The browser sets it, not the page. */
      url?: string
      /** The tab that page is in. Not there for the popup. */
      tab?: tabs.Tab
      /** Which frame of the tab it is: 0 is the page itself. */
      frameId?: number
    }

    /** This extension's own ID. */
    const id: string
    /** The manifest the browser has loaded, which is not always the one in the folder. */
    function getManifest(): { version: string }
    /** Loads the extension anew from its folder. The popup closes with it. */
    function reload(): void
    /** Set only while a callback runs that an error belongs to. */
    const lastError: { message?: string } | undefined

    function connectNative(application: string): Port
    function sendMessage(message: unknown): Promise<unknown>

    const onStartup: Event<() => void>
    const onInstalled: Event<() => void>
    /** A listener that answers later returns true. */
    const onMessage: Event<
      (
        message: unknown,
        sender: MessageSender,
        sendResponse: (response?: unknown) => void
      ) => boolean | void
    >
  }

  namespace downloads {
    interface DownloadItem {
      id: number
      url: string
      finalUrl: string
      /** The name the browser suggests, with folders below the download folder. */
      filename: string
      mime: string
      /** -1 while it is not known. */
      totalBytes: number
      referrer: string
      state: string
      danger: string
      incognito: boolean
      /** ISO 8601. */
      startTime: string
      byExtensionId?: string
    }

    interface FilenameSuggestion {
      filename: string
      conflictAction?: 'uniquify' | 'overwrite' | 'prompt'
    }

    function cancel(downloadId: number): Promise<void>
    function erase(query: { id: number }): Promise<number[]>

    /** A listener that calls suggest later returns true. */
    const onDeterminingFilename: Event<
      (item: DownloadItem, suggest: (suggestion?: FilenameSuggestion) => void) => boolean | void
    >
  }

  namespace cookies {
    interface Cookie {
      name: string
      value: string
      /** With a dot in front, unless only this very host gets it. */
      domain: string
      hostOnly: boolean
      path: string
      secure: boolean
      httpOnly: boolean
      /** It goes when the browser closes, and has no expirationDate. */
      session: boolean
      /** Seconds since 1970, with a fraction. */
      expirationDate?: number
    }

    function getAll(details: { url: string }): Promise<Cookie[]>
  }

  namespace contextMenus {
    interface OnClickData {
      menuItemId: string | number
      linkUrl?: string
      pageUrl?: string
    }

    function create(
      properties: { id: string; title: string; contexts: string[]; enabled?: boolean },
      callback?: () => void
    ): void
    function update(id: string, properties: { enabled?: boolean }, callback?: () => void): void

    const onClicked: Event<(info: OnClickData) => void>
  }

  namespace tabs {
    interface Tab {
      id?: number
      url?: string
      title?: string
    }

    function query(query: { active: boolean; currentWindow: boolean }): Promise<Tab[]>
    /** Rejects when there is no such tab. */
    function get(tabId: number): Promise<Tab>

    const onRemoved: Event<(tabId: number) => void>
    const onReplaced: Event<(addedTabId: number, removedTabId: number) => void>
    /** url is there when the address changed, and the extension may see it. */
    const onUpdated: Event<(tabId: number, change: { url?: string }) => void>
  }

  namespace webRequest {
    interface ResponseDetails {
      /** -1 for a request of no tab. */
      tabId: number
      frameId: number
      /** The origin that asked. */
      initiator?: string
      url: string
      type: string
      statusCode: number
      /** Only with the extra 'responseHeaders'. */
      responseHeaders?: { name: string; value?: string }[]
    }

    const onResponseStarted: {
      addListener(
        listener: (details: ResponseDetails) => void,
        filter: { urls: string[]; types: string[] },
        extras: string[]
      ): void
    }
  }

  namespace webNavigation {
    interface NavigationDetails {
      tabId: number
      /** 0 is the page itself. */
      frameId: number
      url: string
    }

    const onCommitted: Event<(details: NavigationDetails) => void>
    const onHistoryStateUpdated: Event<(details: NavigationDetails) => void>
    const onReferenceFragmentUpdated: Event<(details: NavigationDetails) => void>
  }

  namespace storage {
    interface StorageArea {
      /** An object with the key in it, when something is kept under it. */
      get(key: string): Promise<Record<string, unknown>>
      set(items: Record<string, unknown>): Promise<void>
      remove(key: string): Promise<void>
      /** Who may use this storage: with this level no content script. Not every browser has it. */
      setAccessLevel?(options: { accessLevel: 'TRUSTED_CONTEXTS' }): Promise<void>
    }

    /** Outlives the worker, and goes when the browser closes. */
    const session: StorageArea
    const local: StorageArea
  }
}

/** Which browser this is. Chromium browsers have it; the TypeScript library does not know it. */
interface NavigatorUAData {
  readonly brands: { brand: string; version: string }[]
}

interface Navigator {
  readonly userAgentData?: NavigatorUAData
}

/** The version a file was built with. vite.extension.config.ts puts it in, as in the manifest. */
declare const __EXTENSION_VERSION__: string
