import type { CaptureRules } from '../shared/capture'
import { APP_NAME } from '../shared/name'
import type { LinkStatus } from './decide'

/** What the popup shows. */
export interface PopupView {
  status: string
  /** A second line, when there is something more to say. */
  note: string | null
  /** null: this tab is no site, and there is no switch. */
  switchLabel: string | null
  switchOn: boolean
  switchEnabled: boolean
  /** Whether the popup has its video part: the app is connected, has video, and the tab is a web page. */
  video: boolean
  loginOn: boolean
  /** A line under the login switch, or null. */
  loginWarning: string | null
}

const STATUS: Record<LinkStatus, string> = {
  connected: `Connected to ${APP_NAME}`,
  'app-not-running': `${APP_NAME} is not running. The browser downloads files itself.`,
  'not-linked': `Not linked to ${APP_NAME}. Open its Settings and click "Repair browser link".`
}

const YOUTUBE = ['youtube.com', 'youtu.be', 'youtube-nocookie.com']
const YOUTUBE_WARNING = 'YouTube can flag an account that is used for downloads like this.'

/** Whether a host is YouTube's: youtube.com, youtu.be, youtube-nocookie.com, or a name that ends in .youtube.com or .youtube-nocookie.com. */
export function isYouTube(host: string): boolean {
  return (
    YOUTUBE.includes(host) ||
    host.endsWith('.youtube.com') ||
    host.endsWith('.youtube-nocookie.com')
  )
}

/**
 * site: the site of the tab the popup was opened on.
 * video.has: the app says it has video. video.login: the tab's site is on the login list.
 */
export function popupView(
  status: LinkStatus,
  rules: CaptureRules | null,
  site: string | null,
  video: { has: boolean; login: boolean }
): PopupView {
  const connected = status === 'connected' && rules !== null
  const hasVideo = connected && video.has && site !== null
  return {
    video: hasVideo,
    loginOn: hasVideo && video.login,
    loginWarning: hasVideo && isYouTube(site) ? YOUTUBE_WARNING : null,
    status: STATUS[status],
    note: connected && !rules.capture ? "Capture is switched off in the app's Settings." : null,
    switchLabel: site === null ? null : `Capture downloads from ${site}`,
    // The list of sites is the app's: without the app there is nothing to switch.
    switchOn: connected && site !== null && !rules.offSites.includes(site),
    switchEnabled: connected && site !== null
  }
}
