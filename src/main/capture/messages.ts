import {
  siteName,
  siteOf,
  type AppMessage,
  type BrowserName,
  type ExtensionMessage,
  type SiteCookie,
  type SniffedMedia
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
const MAX_TITLE = 300
const MAX_PAGES = 2
const MAX_MEDIA = 20
const MAX_SITE_COOKIES = 300
/** Of a site's cookie: its name and its value, each. */
const MAX_COOKIE_TEXT = 4096
const MAX_COOKIE_PATH = 1024
/** With "_": the names of some hosts hold one. */
const COOKIE_DOMAIN = /^[a-z0-9._-]{1,253}$/
const BROWSERS: readonly string[] = ['chrome', 'edge', 'brave', 'other']

type Fields = Record<string, unknown>
type VideoMessage = Extract<ExtensionMessage, { type: 'video' }>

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

/** An http or https address the way a request carries it, else null. It can be longer that way. */
function webAddress(value: unknown): string | null {
  const text = plainText(value, MAX_ADDRESS)
  if (text === null) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return url.href.length <= MAX_ADDRESS ? url.href : null
}

/** A list of at most max entries, each as check gives it back. null when check refuses one. */
function listOf<T>(value: unknown, max: number, check: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > max) return null
  const checked: T[] = []
  for (const entry of value) {
    const one = check(entry)
    if (one === null) return null
    checked.push(one)
  }
  return checked
}

function sniffedMedia(raw: unknown): SniffedMedia | null {
  const m = fieldsOf(raw)
  if (m === null || (m.kind !== 'stream' && m.kind !== 'file')) return null
  const url = webAddress(m.url)
  const mime = m.mime === null ? null : plainText(m.mime, MAX_MIME)
  const totalBytes = m.totalBytes === null ? null : count(m.totalBytes)
  const from = m.from === null ? null : webAddress(m.from)
  if (url === null) return null
  if (m.mime !== null && mime === null) return null
  if (m.totalBytes !== null && totalBytes === null) return null
  if (m.from !== null && from === null) return null
  return { kind: m.kind, url, mime: mime === null ? null : mime.toLowerCase(), totalBytes, from }
}

/** Whether a browser would send a cookie of this domain to this host. */
function reaches(host: string, domain: string, hostOnly: boolean): boolean {
  if (hostOnly) return host === domain
  // A dot inside: a cookie for everything under "com" is no site's cookie.
  return /[^.]\.[^.]/.test(domain) && (host === domain || host.endsWith(`.${domain}`))
}

/**
 * A cookie that one of these hosts would get, else null. It ends up as a line in a file
 * whose fields are parted by tabs: a control character in it could write a line of its own.
 */
function siteCookie(raw: unknown, hosts: string[]): SiteCookie | null {
  const m = fieldsOf(raw)
  if (m === null) return null
  const { hostOnly, secure, httpOnly } = m
  if (typeof hostOnly !== 'boolean') return null
  if (typeof secure !== 'boolean' || typeof httpOnly !== 'boolean') return null
  if (typeof m.domain !== 'string') return null
  const domain = m.domain.replace(/^\./, '').toLowerCase()
  if (!COOKIE_DOMAIN.test(domain)) return null
  if (!hosts.some((host) => reaches(host, domain, hostOnly))) return null
  const path = plainText(m.path, MAX_COOKIE_PATH)
  const name = plainText(m.name, MAX_COOKIE_TEXT)
  const value = plainText(m.value, MAX_COOKIE_TEXT)
  const expires = typeof m.expires === 'number' ? count(Math.floor(m.expires)) : null
  if (path === null || !path.startsWith('/')) return null
  if (name === null || name === '' || value === null) return null
  if (m.expires !== null && expires === null) return null
  return { domain, hostOnly, path, secure, httpOnly, expires, name, value }
}

/** A question about a tab's video. Only a cookie may be left out of it; the rest is right or refused. */
function videoMessage(m: Fields): VideoMessage | null {
  const askId = count(m.askId)
  const tab = webAddress(m.tab)
  const title = plainText(m.title, MAX_TITLE)
  const pages = listOf(m.pages, MAX_PAGES, webAddress)
  const media = listOf(m.media, MAX_MEDIA, sniffedMedia)
  const here = m.here === null ? null : count(m.here)
  const userAgent = plainText(m.userAgent, MAX_USER_AGENT)
  if (askId === null || tab === null || title === null || userAgent === null) return null
  if (pages === null || pages.length === 0 || new Set(pages).size < pages.length) return null
  if (media === null) return null
  if (m.here !== null && (here === null || here >= media.length)) return null
  const { player } = m
  if (player !== null && player !== 'one' && player !== 'several') return null
  let login: SiteCookie[] | null = null
  if (m.login !== null) {
    if (!Array.isArray(m.login) || m.login.length > MAX_SITE_COOKIES) return null
    const hosts = [tab, ...pages].flatMap((address) => siteOf(address) ?? [])
    login = m.login.flatMap((entry) => siteCookie(entry, hosts) ?? [])
  }
  return { type: 'video', askId, tab, title, pages, media, here, player, userAgent, login }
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
    case 'video':
      return videoMessage(m)
    case 'videoPick': {
      const askId = count(m.askId)
      const choice = count(m.choice)
      const cookie = plainText(m.cookie, MAX_COOKIE)
      if (askId === null || choice === null || cookie === null) return null
      return { type: 'videoPick', askId, choice, cookie }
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

/**
 * The address in a "Download later", also in one parseMessage refuses: '' when there is none to
 * read. The owner chose it by hand, so a refused one is not passed over without a word.
 */
export function laterAddressOf(raw: unknown): string | null {
  const m = fieldsOf(raw)
  if (m === null || m.type !== 'later') return null
  return typeof m.url === 'string' ? m.url : ''
}

/**
 * What a message about a tab's video was about, also one parseMessage refuses. The
 * browser waits for an answer to it, so a refused one is answered too.
 */
export function askOf(raw: unknown): { type: 'video' | 'videoPick'; askId: number } | null {
  const m = fieldsOf(raw)
  if (m === null || (m.type !== 'video' && m.type !== 'videoPick')) return null
  const askId = count(m.askId)
  return askId === null ? null : { type: m.type, askId }
}
