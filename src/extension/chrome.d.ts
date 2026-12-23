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
    }

    /** This extension's own ID. */
    const id: string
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
      path: string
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
      url?: string
    }

    function query(query: { active: boolean; currentWindow: boolean }): Promise<Tab[]>
  }
}

/** Which browser this is. Chromium browsers have it; the TypeScript library does not know it. */
interface NavigatorUAData {
  readonly brands: { brand: string; version: string }[]
}

interface Navigator {
  readonly userAgentData?: NavigatorUAData
}
