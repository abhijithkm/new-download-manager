import type { CaptureRules } from '../shared/capture'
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
}

const STATUS: Record<LinkStatus, string> = {
  connected: 'Connected to Download Manager',
  'app-not-running': 'Download Manager is not running. The browser downloads files itself.',
  'not-linked': 'Not linked to Download Manager. Open its Settings and click "Repair browser link".'
}

/** site: the site of the tab the popup was opened on. */
export function popupView(
  status: LinkStatus,
  rules: CaptureRules | null,
  site: string | null
): PopupView {
  const connected = status === 'connected' && rules !== null
  return {
    status: STATUS[status],
    note: connected && !rules.capture ? "Capture is switched off in the app's Settings." : null,
    switchLabel: site === null ? null : `Capture downloads from ${site}`,
    // The list of sites is the app's: without the app there is nothing to switch.
    switchOn: connected && site !== null && !rules.offSites.includes(site),
    switchEnabled: connected && site !== null
  }
}
