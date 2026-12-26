import { useState } from 'react'
import type { Settings, TorrentLinkStatus } from '../../../../shared/types'
import { SwitchLine } from './controls'
import { Section, type SectionState } from './Section'

const WINDOWS_DECIDES = 'Windows decides which: Settings > Apps > Default apps.'

interface Props extends SectionState {
  settings: Settings
  /** null until the main process has said who has them. It changes only with the switch. */
  owners: TorrentLinkStatus | null
  onOwners(owners: TorrentLinkStatus): void
  onChange(patch: Partial<Settings>): Promise<void>
}

/** Whether Windows opens magnet links and torrent files with the app, and which of them it does not open with it. */
export function TorrentsSection({
  settings,
  owners,
  onOwners,
  onChange,
  ...state
}: Props): React.JSX.Element {
  const on = settings.openTorrentLinks
  /** How the switch stood when they were asked for. */
  const [askedWhenOn, setAskedWhenOn] = useState(on)

  async function save(next: boolean): Promise<void> {
    await onChange({ openTorrentLinks: next })
    window.api.torrentLinkStatus().then(
      (now) => {
        onOwners(now)
        setAskedWhenOn(next)
      },
      () => {}
    )
  }

  const lines: string[] = []
  if (owners?.magnet === 'another program') {
    lines.push(`Another program opens magnet links on this PC. ${WINDOWS_DECIDES}`)
  }
  if (owners?.file === 'another program') {
    lines.push(`Another program opens .torrent files on this PC. ${WINDOWS_DECIDES}`)
  }
  // With the switch on the app takes what nobody has. Where nobody has it all the same, the
  // registry could not be written.
  if (on && askedWhenOn) {
    const nobodys = [
      ...(owners?.magnet === 'nobody' ? ['magnet links'] : []),
      ...(owners?.file === 'nobody' ? ['.torrent files'] : [])
    ].join(' or ')
    if (nobodys !== '') {
      lines.push(`No program opens ${nobodys} on this PC. To try again, switch this off and on.`)
    }
  }

  return (
    <Section
      title="Torrents"
      lead="While a torrent downloads, parts of it are sent to others, and they can see your internet address. Sending stops when the download is done."
      {...state}
    >
      <SwitchLine
        label="Open magnet links and .torrent files with this app"
        hint={lines}
        checked={on}
        onSave={save}
      />
    </Section>
  )
}
