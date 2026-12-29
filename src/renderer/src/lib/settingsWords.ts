import { BROWSER_LABELS, LINKED_BROWSERS } from '../../../shared/capture'
import type {
  BrowserLinkStatus,
  Settings,
  Theme,
  TorrentLinkStatus,
  UpdateStatus,
  VideoQuality
} from '../../../shared/types'
import { WEEK } from './week'

export type SectionId =
  | 'browser'
  | 'video'
  | 'torrents'
  | 'schedule'
  | 'speed'
  | 'folders'
  | 'shutdown'
  | 'notifications'
  | 'app'

// What the list in Settings says under the name of each section: how it is set now.
// null means that it is not known yet.

export function browserWords(captureOn: boolean, link: BrowserLinkStatus | null): string | null {
  if (!captureOn) return 'Capture is off'
  if (!link) return null
  const connected = LINKED_BROWSERS.filter((name) => link.browsers[name].connected)
  if (connected.length === 0) return 'No browser connected'
  if (connected.length > 2) return `${connected.length} browsers connected`
  return `${connected.map((name) => BROWSER_LABELS[name]).join(' and ')} connected`
}

export function videoWords(quality: VideoQuality): string {
  return quality === 'best' ? 'Best available' : `Up to ${quality}`
}

/** Windows decides who opens magnet links, so the switch alone does not make it true. */
export function torrentWords(on: boolean, owners: TorrentLinkStatus | null): string | null {
  if (!owners) return null
  if (owners.magnet === 'unknown') return on ? 'On' : 'Off'
  return owners.magnet === 'this app' ? 'Opens magnet links' : 'Does not open magnet links'
}

/** "Every day", "Mon–Fri", "Mon, Wed, Sat". Three days or more in a row are one stretch. */
export function daysInWords(days: number[]): string {
  const chosen = WEEK.filter(({ day }) => days.includes(day))
  if (chosen.length === 0) return 'No day'
  if (chosen.length === WEEK.length) return 'Every day'
  const stretches: (typeof WEEK)[] = []
  for (const entry of WEEK) {
    if (!days.includes(entry.day)) stretches.push([])
    else if (stretches.length === 0) stretches.push([entry])
    else stretches[stretches.length - 1].push(entry)
  }
  return stretches
    .flatMap((stretch) =>
      stretch.length > 2
        ? [`${stretch[0].short}–${stretch[stretch.length - 1].short}`]
        : stretch.map(({ short }) => short)
    )
    .join(', ')
}

export function scheduleWords(
  settings: Pick<Settings, 'scheduleOn' | 'scheduleDays' | 'scheduleStart' | 'scheduleStop'>
): string {
  if (!settings.scheduleOn) return 'Off'
  const days = daysInWords(settings.scheduleDays)
  return `${days}, ${settings.scheduleStart} to ${settings.scheduleStop}`
}

/** In MB/s where that is exact to one decimal, else in KB/s as it was typed. */
export function limitInWords(kbps: number): string {
  const tenths = (kbps / 1024) * 10
  return kbps >= 1024 && Number.isInteger(tenths) ? `${tenths / 10} MB/s` : `${kbps} KB/s`
}

export function speedWords(
  settings: Pick<Settings, 'maxSimultaneous' | 'speedLimitOn' | 'speedLimitKbps'>
): string {
  const limit = settings.speedLimitOn
    ? `limit ${limitInWords(settings.speedLimitKbps)}`
    : 'no limit'
  return `${settings.maxSimultaneous} at once, ${limit}`
}

export function shutdownWords(on: boolean): string {
  return on ? 'When downloads are done' : 'PC stays on'
}

/** Off, or how many of the five kinds are on: the switch of the whole thing comes first. */
export function notificationWords(
  settings: Pick<
    Settings,
    'notifyOn' | 'notifyDone' | 'notifyFailed' | 'notifyStarted' | 'notifyRefused' | 'notifyUpdate'
  >
): string {
  if (!settings.notifyOn) return 'Off'
  const on = [
    settings.notifyDone,
    settings.notifyFailed,
    settings.notifyStarted,
    settings.notifyRefused,
    settings.notifyUpdate
  ].filter(Boolean).length
  if (on === 5) return 'On'
  return on === 0 ? 'Nothing chosen' : `${on} of 5 kinds on`
}

export const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]

/** A version that waits for the user comes first: it is the one thing here to act on. */
export function appWords(theme: Theme, update: UpdateStatus): string {
  if (update.state === 'ready') return `Version ${update.newVersion} is ready`
  if (update.state === 'available') return `Version ${update.newVersion} is available`
  const label = THEMES.find(({ value }) => value === theme)?.label
  return `${label} theme, version ${update.currentVersion}`
}
