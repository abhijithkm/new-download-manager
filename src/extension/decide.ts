import {
  ALT_WINDOW_MS,
  NEW_DOWNLOAD_MS,
  ruleAgainst,
  type CaptureRules,
  type Subject,
  type Why
} from '../shared/capture'

/** What the browser says about a download when it asks for its file name. */
export interface DownloadLike {
  id: number
  url: string
  finalUrl: string
  filename: string
  mime: string
  totalBytes: number
  referrer: string
  state: string
  danger: string
  incognito: boolean
  startTime: string
  byExtensionId?: string
}

export type LinkStatus = 'connected' | 'app-not-running' | 'not-linked'

/** A reason of the browser's own to keep a download, before the app's rules are asked. */
export type BrowserWhy =
  | 'app-not-running'
  | 'not-new'
  | 'private-window'
  | 'other-extension'
  | 'flagged'
  | 'web-page'
  | 'alt'

/** A page the browser shows itself, also when a server sends it as a download. */
const WEB_PAGE_TYPES = ['text/html', 'application/xhtml+xml', 'multipart/related']

/** The address is finalUrl, or url when that is empty; the name is the last part of filename; a size below 0 is unknown; an empty referrer is no page. */
export function subjectOf(item: DownloadLike): Subject {
  return {
    url: item.finalUrl || item.url,
    fileName: item.filename.split(/[\\/]/).pop() ?? '',
    totalBytes: item.totalBytes >= 0 ? item.totalBytes : null,
    sourcePage: item.referrer || null
  }
}

/** Why the browser keeps this download, or null to offer it to the app. */
export function decide(
  item: DownloadLike,
  ctx: { status: LinkStatus; rules: CaptureRules | null; altClickAt: number; now: number }
): BrowserWhy | Why | null {
  if (ctx.status !== 'connected' || ctx.rules === null) return 'app-not-running'
  // A start that cannot be read is not taken for new: in doubt the browser keeps a download.
  const age = ctx.now - Date.parse(item.startTime)
  if (item.state !== 'in_progress' || !(age <= NEW_DOWNLOAD_MS)) return 'not-new'
  if (item.incognito) return 'private-window'
  if (item.byExtensionId) return 'other-extension'
  if (item.danger !== 'safe' && item.danger !== 'accepted') return 'flagged'
  if (WEB_PAGE_TYPES.includes(item.mime.split(';')[0].trim().toLowerCase())) return 'web-page'
  if (ctx.now - ctx.altClickAt < ALT_WINDOW_MS) return 'alt'
  return ruleAgainst(subjectOf(item), ctx.rules)
}
