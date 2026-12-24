import {
  PROTOCOL,
  type AppMessage,
  type BrowserName,
  type CaptureRules,
  type ExtensionMessage,
  type VideoRow
} from '../shared/capture'
import type { LinkStatus } from './decide'

/** The part of a native messaging port the link uses. */
export interface PortLike {
  postMessage(message: unknown): void
  disconnect(): void
  onMessage: { addListener(cb: (message: unknown) => void): void }
  onDisconnect: { addListener(cb: () => void): void }
}

/**
 * The extension's end of the browser link: one port to the relay. The relay says
 * whether the app runs; the app says its rules, and only then the link is connected.
 */
export interface Link {
  /** Opens the port when there is none. */
  ensure(): void
  status(): LinkStatus
  /** The rules of the app, while the link is connected. */
  rules(): CaptureRules | null
  /** The link is connected, and its app can be asked about a tab's video. */
  video(): boolean
  /** false: the link is not connected, and nothing was sent. */
  send(message: ExtensionMessage): boolean
  /** Over once it is known whether the app is there, and after ms at the latest. */
  ready(ms: number): Promise<void>
}

export interface LinkEnv {
  connect(): PortLike
  /** The browser's last error. It can be read only while a listener of the port runs. */
  lastError(): string | undefined
  browser: BrowserName
  /** The app's answer to an offer, or to a question about a tab's video. */
  onApp(message: AppMessage): void
  /** The status or the rules are others now. */
  onChange(): void
  setTimeout(cb: () => void, ms: number): unknown
  clearTimeout(timer: unknown): void
}

const RECONNECT_MS = 5000
const RECONNECT_MAX_MS = 60000
/** What the browser says when no registry entry leads to the relay, or the entry names another extension. */
const NOT_LINKED = /not found|forbidden/i

function texts(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

/** The rules in a "state" of this protocol. null for another protocol or another shape. */
function rulesIn(message: Record<string, unknown>): CaptureRules | null {
  const { protocol, capture, blockedTypes, minBytes, offSites } = message
  if (protocol !== PROTOCOL || typeof capture !== 'boolean') return null
  if (!texts(blockedTypes) || !texts(offSites)) return null
  if (minBytes !== null && typeof minBytes !== 'number') return null
  return { capture, blockedTypes, minBytes, offSites }
}

/** The rows of a video list. null when it is no list, or a row has another shape. */
function rowsIn(value: unknown): VideoRow[] | null {
  if (!Array.isArray(value)) return null
  const rows: VideoRow[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return null
    const { line, media } = entry as Record<string, unknown>
    if (typeof line !== 'string' || (media !== null && typeof media !== 'number')) return null
    rows.push({ line, media })
  }
  return rows
}

/** What the app says about a tab's video. null when a field has another type. */
function videoAnswerIn(m: Record<string, unknown>): AppMessage | null {
  const { askId, message } = m
  if (typeof askId !== 'number') return null
  if (m.type === 'videoOffer') {
    const { title, preferred } = m
    const rows = rowsIn(m.rows)
    if (typeof title !== 'string' || rows === null || typeof preferred !== 'number') return null
    return { type: 'videoOffer', askId, title, rows, preferred }
  }
  if (typeof message !== 'string') return null
  if (m.type === 'videoNone' && typeof m.protected === 'boolean') {
    return { type: 'videoNone', askId, message, protected: m.protected }
  }
  if (m.type === 'videoAdded' && typeof m.ok === 'boolean') {
    return { type: 'videoAdded', askId, ok: m.ok, message }
  }
  return null
}

export function createLink(env: LinkEnv): Link {
  let port: PortLike | null = null
  let status: LinkStatus = 'app-not-running'
  let rules: CaptureRules | null = null
  /** The last "state" said the app has video. It counts only while the link is connected. */
  let video = false
  /** It is known whether the app is there: its rules came, the relay said no, or the port went. */
  let settled = false
  /** Everybody ready() keeps waiting. */
  let waiting: (() => void)[] = []
  let retryMs = RECONNECT_MS
  let retry: unknown = null

  function set(next: LinkStatus, nextRules: CaptureRules | null): void {
    const changed = next !== status || nextRules !== rules
    status = next
    rules = nextRules
    if (changed) env.onChange()
  }

  function settle(): void {
    settled = true
    const go = waiting
    waiting = []
    for (const done of go) done()
  }

  function heard(from: PortLike, message: unknown): void {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return
    const m = message as Record<string, unknown>
    switch (m.type) {
      case 'app':
        // The relay is there and speaks: the next wait starts short again.
        retryMs = RECONNECT_MS
        if (m.running === true) {
          // The app's answer, its rules, is what connects. Until then nothing is known.
          settled = false
          from.postMessage({ type: 'hello', protocol: PROTOCOL, browser: env.browser })
        } else {
          set('app-not-running', null)
          settle()
        }
        return
      case 'state': {
        const told = rulesIn(m)
        // Before set(): whoever hears of the change asks for this too.
        video = m.video === true
        set(told === null ? 'app-not-running' : 'connected', told)
        settle()
        return
      }
      case 'accepted':
      case 'declined':
        if (typeof m.offerId === 'number') env.onApp({ type: m.type, offerId: m.offerId })
        return
      case 'videoOffer':
      case 'videoNone':
      case 'videoAdded': {
        const answer = videoAnswerIn(m)
        if (answer !== null) env.onApp(answer)
        return
      }
      // Anything else is from a newer app: no notice is taken of it.
    }
  }

  /** The port went, or could not be opened. */
  function gone(error: string): void {
    port = null
    const unlinked = NOT_LINKED.test(error)
    set(unlinked ? 'not-linked' : 'app-not-running', null)
    settle()
    // Not linked: only a repair in the app helps, and the next download looks again.
    if (unlinked) return
    retry = env.setTimeout(() => {
      retry = null
      open()
    }, retryMs)
    retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS)
  }

  function open(): void {
    if (port !== null) return
    if (retry !== null) {
      env.clearTimeout(retry)
      retry = null
    }
    let opened: PortLike
    try {
      opened = env.connect()
    } catch (error) {
      return gone(String(error))
    }
    port = opened
    settled = false
    // A port that has gone can still deliver what was on its way: that is not heard.
    opened.onMessage.addListener((message) => {
      if (port === opened) heard(opened, message)
    })
    opened.onDisconnect.addListener(() => {
      if (port === opened) gone(env.lastError() ?? '')
    })
  }

  return {
    ensure: open,
    status: () => status,
    rules: () => rules,
    video: () => status === 'connected' && video,

    send(message) {
      if (status !== 'connected' || port === null) return false
      try {
        port.postMessage(message)
        return true
      } catch {
        // The port has gone and the notice of it has not come yet.
        return false
      }
    },

    ready(ms) {
      // No port and nobody opening one: there is nothing to wait for.
      if (settled || port === null) return Promise.resolve()
      return new Promise((resolve) => {
        let timer: unknown = null
        const done = (): void => {
          env.clearTimeout(timer)
          waiting = waiting.filter((other) => other !== done)
          resolve()
        }
        timer = env.setTimeout(done, ms)
        waiting.push(done)
      })
    }
  }
}
