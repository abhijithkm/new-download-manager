import type { Settings, UpdateStatus } from '../../../shared/types'
import {
  appWords,
  browserWords,
  notificationWords,
  scheduleWords,
  shutdownWords,
  speedWords,
  torrentWords,
  videoWords,
  type SectionId
} from '../lib/settingsWords'
import { useLiveStatus } from '../lib/useLiveStatus'
import { AppSection } from './settings/AppSection'
import { BrowserSection } from './settings/BrowserSection'
import { FoldersSection } from './settings/FoldersSection'
import { NotificationsSection } from './settings/NotificationsSection'
import { ScheduleSection } from './settings/ScheduleSection'
import type { SectionState } from './settings/Section'
import { SettingsNav } from './settings/SettingsNav'
import { ShutdownSection } from './settings/ShutdownSection'
import { SpeedSection } from './settings/SpeedSection'
import { TorrentsSection } from './settings/TorrentsSection'
import { VideoSection } from './settings/VideoSection'

interface Props {
  settings: Settings
  update: UpdateStatus
  /** How many downloads are running: "Restart and update" pauses them. */
  active: number
  /** The section that is open. */
  section: SectionId
  onSection(id: SectionId): void
  /** Opens a section again: a value typed in it was refused after it had been left. */
  onReopen(id: SectionId): void
  /** Saves the given settings. Rejects with the reason when a value is refused. */
  onChange(patch: Partial<Settings>): Promise<void>
  /** Told when the question "Restart and update?" opens, and when it has gone. */
  onQuestion(open: boolean): void
}

/** The list of sections with how each is set, and the section that is open. */
export function SettingsScreen({
  settings,
  update,
  active,
  section,
  onSection,
  onReopen,
  onChange,
  onQuestion
}: Props): React.JSX.Element {
  const [link, setLink] = useLiveStatus(
    () => window.api.browserLinkStatus(),
    (cb) => window.api.onBrowserLinkStatus(cb)
  )
  const [owners, setOwners] = useLiveStatus(
    () => window.api.torrentLinkStatus(),
    () => () => {}
  )

  const words: Record<SectionId, string | null> = {
    browser: browserWords(settings.captureOn, link),
    video: videoWords(settings.videoQuality),
    torrents: torrentWords(settings.openTorrentLinks, owners),
    schedule: scheduleWords(settings),
    speed: speedWords(settings),
    folders: settings.baseFolder,
    shutdown: shutdownWords(settings.shutdownWhenDone),
    notifications: notificationWords(settings),
    app: appWords(settings.theme, update)
  }

  function state(id: SectionId): SectionState {
    return { open: id === section, onReopen: () => onReopen(id) }
  }
  const shared = { settings, onChange }

  return (
    <main className="settings" aria-label="Settings">
      <SettingsNav words={words} open={section} onOpen={onSection} />
      <BrowserSection {...shared} {...state('browser')} link={link} onLink={setLink} />
      <VideoSection {...shared} {...state('video')} />
      <TorrentsSection {...shared} {...state('torrents')} owners={owners} onOwners={setOwners} />
      <ScheduleSection {...shared} {...state('schedule')} />
      <SpeedSection {...shared} {...state('speed')} />
      <FoldersSection {...shared} {...state('folders')} />
      <ShutdownSection {...shared} {...state('shutdown')} />
      <NotificationsSection {...shared} {...state('notifications')} />
      <AppSection
        {...shared}
        {...state('app')}
        update={update}
        active={active}
        onQuestion={onQuestion}
      />
    </main>
  )
}
