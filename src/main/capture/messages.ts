import {
  siteName,
  type AppMessage,
  type BrowserName,
  type ExtensionMessage
} from '../../shared/capture'

/** One browser on the other end of the link. */
export interface Peer {
  readonly id: number
  browser: BrowserName
  send(message: AppMessage): void
}

const MAX_ADDRESS = 8192
const MAX_FILE_NAME = 512
const MAX_MIME = 200
const MAX_USER_AGENT = 1024
const MAX_COOKIE = 65536
const BROWSERS: readonly string[] = ['chrome', 'edge', 'brave', 'other']

type Fields = Record<string, unknown>

function fieldsOf(raw: unknown): Fields | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Fields) : null
}

/** A whole number from 0 that can be counted exactly, else null. */
function count(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null
}

/** A line break in a cookie or a browser name would start a header of its own in a request. */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/** Text that is short enough and holds no control character, else null. */
function plainText(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || value.length > max || hasControlCharacter(value)) return null
  return value
}

/** An http or https address the way a request carries it, else null. */
function webAddress(value: unknown): string | null {
  const text = plainText(value, MAX_ADDRESS)
  if (text === null) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
}

/**
 * Only what is well formed and inside the limits comes back; anything else is null.
 * Every message from a browser passes here before the app acts on it: what it holds
 * ends up in a request to a server, in a file name and in the settings.
 */
export function parseMessage(raw: unknown): ExtensionMessage | null {
  const m = fieldsOf(raw)
  if (m === null) return null
  switch (m.type) {
    case 'hello': {
      const protocol = count(m.protocol)
      if (protocol === null) return null
      const known = typeof m.browser === 'string' && BROWSERS.includes(m.browser)
      return { type: 'hello', protocol, browser: known ? (m.browser as BrowserName) : 'other' }
    }
    case 'offer': {
      const offerId = count(m.offerId)
      const url = webAddress(m.url)
      const finalUrl = webAddress(m.finalUrl)
      const fileName = plainText(m.fileName, MAX_FILE_NAME)
      const mime = m.mime === null ? null : plainText(m.mime, MAX_MIME)
      const totalBytes = m.totalBytes === null ? null : count(m.totalBytes)
      const cookie = plainText(m.cookie, MAX_COOKIE)
      const userAgent = plainText(m.userAgent, MAX_USER_AGENT)
      if (offerId === null || url === null || finalUrl === null || fileName === null) return null
      if (m.mime !== null && mime === null) return null
      if (m.totalBytes !== null && totalBytes === null) return null
      if (cookie === null || userAgent === null) return null
      return {
        type: 'offer',
        offerId,
        url,
        finalUrl,
        fileName,
        mime: mime === null ? null : mime.toLowerCase(),
        totalBytes,
        // A page that is not a web address is no page: the download itself is still good.
        referrer: webAddress(m.referrer),
        cookie,
        userAgent
      }
    }
    case 'withdraw': {
      const offerId = count(m.offerId)
      return offerId === null ? null : { type: 'withdraw', offerId }
    }
    case 'later': {
      const url = webAddress(m.url)
      const cookie = plainText(m.cookie, MAX_COOKIE)
      const userAgent = plainText(m.userAgent, MAX_USER_AGENT)
      if (url === null || cookie === null || userAgent === null) return null
      return { type: 'later', url, referrer: webAddress(m.referrer), cookie, userAgent }
    }
    case 'site': {
      const host = typeof m.host === 'string' ? siteName(m.host) : null
      if (host === null || typeof m.capture !== 'boolean') return null
      return { type: 'site', host, capture: m.capture }
    }
    default:
      return null
  }
}

/**
 * The id of an offer, also of one parseMessage refuses. The browser holds a download
 * back while it waits for an answer, so a refused offer is answered too.
 */
export function offerIdOf(raw: unknown): number | null {
  const m = fieldsOf(raw)
  return m !== null && m.type === 'offer' ? count(m.offerId) : null
}
