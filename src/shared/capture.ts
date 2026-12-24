/**
 * What the app, the relay and the browser extension agree on: who they are,
 * which downloads the app takes, and the messages they send each other.
 * Nothing from Node or Electron in here: the extension bundles this file too.
 */

/** The native messaging host's name. The registry keys and the host's manifest carry it. */
export const HOST_NAME = 'com.abhijithkm.download_manager'

/**
 * The extension's public key. A browser works the extension's ID out from it,
 * so the ID is the same in every browser and on every computer. The private
 * half was thrown away: an unpacked extension never needs it.
 */
export const EXTENSION_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAoTc9NYoJ52vCyfkWXo7wA40vfiSlDiah0R/R+sgb9Uz00u/5qnwmhwgz58C7ejJa/bw8d9qLYt2+zRHj2sGiX0VlPd5ld+OjNkIfBexocc2uAfP73Y8NvO/rGOiRQUkehBrxrhnBZMRzxFuD9KQvGSSZENRRuw1bYczTTeHhGg2lB0dYIkzo/OjblCLErfXEXx9Ar9ATW2kofwhFq3hmXVC3coZSfFumiPMd724qEh+DKQpNzX/xkcm2o/8DRgXiA0H9+D5aahr60ul09GhX/e8OFhpYlQ8tG8UGhNjfBtAfLZ9kVfmQyuTQirr/7jF1VQPD+pSwCEIbp051TYo8PQIDAQAB'

export const EXTENSION_ID = 'ghojaedineiebemlgnahefejjongcfkc'

/** What the browser hands the relay as its first argument. Nothing else is let in. */
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}/`

/** The extension and the app update at different moments; this number tells them apart. */
export const PROTOCOL = 1

/** The largest message a browser takes from a native messaging host. */
export const MAX_FRAME_BYTES = 1048576

/** How long the extension waits for the app's answer before the browser keeps a download. */
export const OFFER_ANSWER_MS = 8000

/** How long the app's own first request for a captured download may take. */
export const CAPTURE_PROBE_MS = 6000

/** How long a click with Alt held counts for the download that follows it. */
export const ALT_WINDOW_MS = 5000

/** A download that started longer ago than this is not a new one. */
export const NEW_DOWNLOAD_MS = 30000

/** How long a browser waits for the list after it asked about a tab's video. */
export const VIDEO_ANSWER_MS = 90000

/** How long it waits to hear that a chosen row was added. */
export const VIDEO_ADD_MS = 20000

export type BrowserName = 'chrome' | 'edge' | 'brave' | 'other'
/** The browsers the app registers itself with. */
export type LinkedBrowser = Exclude<BrowserName, 'other'>
/** In the order they are written to the registry and shown in Settings. */
export const LINKED_BROWSERS: LinkedBrowser[] = ['chrome', 'edge', 'brave']
export const BROWSER_LABELS: Record<LinkedBrowser, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  brave: 'Brave'
}

/** The part of Settings that decides whether a download is captured. */
export interface CaptureRules {
  capture: boolean
  /** File endings in lower case, without the dot. */
  blockedTypes: string[]
  /** Files smaller than this stay with the browser. null: no smallest size. */
  minBytes: number | null
  /** Site names in lower case. */
  offSites: string[]
}

export type Why = 'capture-off' | 'address' | 'blocked-type' | 'too-small' | 'site-off'

/** What a rule is asked about. */
export interface Subject {
  url: string
  fileName: string
  /** null while the size is not known. */
  totalBytes: number | null
  /** The page the download came from, if the browser said so. */
  sourcePage: string | null
}

/** 'Report.PDF' gives 'pdf'; no ending gives ''. */
export function endingOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
}

/** Lower-case host of an http or https address, else null. */
export function siteOf(address: string | null): string | null {
  if (!address) return null
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return url.hostname.toLowerCase() || null
}

const STARTS_WITH_A_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
/** One part of a site's name. Some hosts have a "_" in theirs, anywhere in it. */
const HOST_LABEL = '[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?'
const SITE_NAME = new RegExp(`^(?=.{1,253}$)${HOST_LABEL}(?:\\.${HOST_LABEL})*$`)

/**
 * A site name as typed: trimmed, lower-cased, an address cut down to its
 * host. null when it is not one.
 */
export function siteName(text: string): string | null {
  const typed = text.trim()
  if (typed === '' || /\s/.test(typed)) return null
  const host = siteOf(STARTS_WITH_A_SCHEME.test(typed) ? typed : `http://${typed}`)
  return host !== null && SITE_NAME.test(host) ? host : null
}

/**
 * The first rule that leaves this download to the browser, or null. The
 * extension asks it before it offers a download, and the app asks it again
 * with its own settings before it takes one.
 */
export function ruleAgainst(subject: Subject, rules: CaptureRules): Why | null {
  if (!rules.capture) return 'capture-off'
  const fileSite = siteOf(subject.url)
  if (fileSite === null) return 'address'
  if (rules.blockedTypes.includes(endingOf(subject.fileName))) return 'blocked-type'
  if (
    rules.minBytes !== null &&
    subject.totalBytes !== null &&
    subject.totalBytes < rules.minBytes
  ) {
    return 'too-small'
  }
  // A page that hides where its links lead from is judged by the file's own site.
  if (rules.offSites.includes(siteOf(subject.sourcePage) ?? fileSite)) return 'site-off'
  return null
}

/** A media answer a browser saw in a tab. */
export interface SniffedMedia {
  /** stream: a list of stream pieces (HLS or DASH). file: one whole media file. */
  kind: 'stream' | 'file'
  url: string
  /** In small letters, without parameters. null when the server named none. */
  mime: string | null
  totalBytes: number | null
  /** The page or frame that asked for it. It decides the Referer. */
  from: string | null
}

/** One cookie of a site, as the browser holds it. */
export interface SiteCookie {
  /** In small letters, without a dot in front. */
  domain: string
  /** true: only this very host gets it. */
  hostOnly: boolean
  path: string
  secure: boolean
  httpOnly: boolean
  /** Whole seconds since 1970. null: it goes when the browser closes. */
  expires: number | null
  name: string
  value: string
}

/**
 * What is known of the player whose button was pressed. several: it plays no web address, and
 * its document holds another such player, so nobody can tell whose a stream is. one: any other.
 */
export type ClickedPlayer = 'one' | 'several'

/** One row of the list a browser shows for a tab's video. */
export interface VideoRow {
  /** "1080p · MP4 · 58 MB" */
  line: string
  /** The row's place in the ask's media list when it is a file the browser saw; null for a quality. */
  media: number | null
}

/** From the extension to the app. */
export type ExtensionMessage =
  | { type: 'hello'; protocol: number; browser: BrowserName }
  | {
      type: 'offer'
      offerId: number
      /** The address the download started at. */
      url: string
      /** The address the browser ended up at, after redirects. */
      finalUrl: string
      /** The file name the browser suggests. */
      fileName: string
      mime: string | null
      totalBytes: number | null
      referrer: string | null
      /** The Cookie header for finalUrl. '' when there is none. */
      cookie: string
      userAgent: string
    }
  /** The extension gave up waiting; the browser keeps this download. */
  | { type: 'withdraw'; offerId: number }
  | { type: 'later'; url: string; referrer: string | null; cookie: string; userAgent: string }
  | { type: 'site'; host: string; capture: boolean }
  | {
      type: 'video'
      askId: number
      /** The tab's own address. */
      tab: string
      /** The tab's title. */
      title: string
      /** What to ask the video engine about, the most likely first. */
      pages: string[]
      media: SniffedMedia[]
      /** The place in media of the file or the stream the clicked player plays. */
      here: number | null
      /** null: the popup asks, where no player was clicked. */
      player: ClickedPlayer | null
      userAgent: string
      /** null: the login switch is off for these sites. */
      login: SiteCookie[] | null
    }
  | {
      type: 'videoPick'
      askId: number
      /** The row's place in the list. */
      choice: number
      /** The browser's cookies for the row's file; '' for a quality. */
      cookie: string
    }

/** From the app to the extension. */
export type AppMessage =
  /** video: whether this app can be asked about a tab's video. An older app does not say. */
  | ({ type: 'state'; protocol: number; video: boolean } & CaptureRules)
  | { type: 'accepted'; offerId: number }
  | { type: 'declined'; offerId: number }
  | { type: 'videoOffer'; askId: number; title: string; rows: VideoRow[]; preferred: number }
  | { type: 'videoNone'; askId: number; message: string; protected: boolean }
  | { type: 'videoAdded'; askId: number; ok: boolean; message: string }

/** From the relay to the extension. */
export type RelayMessage = { type: 'app'; running: boolean }

/** The relay's first frame to the app. */
export type LinkHello = { type: 'link'; token: string; origin: string }
