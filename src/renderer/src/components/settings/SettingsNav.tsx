import { useId } from 'react'
import {
  AppWindow,
  Bell,
  CalendarClock,
  Film,
  FolderTree,
  Gauge,
  Globe,
  Magnet,
  Power,
  type LucideIcon
} from 'lucide-react'
import type { SectionId } from '../../lib/settingsWords'

interface Entry {
  id: SectionId
  name: string
  icon: LucideIcon
  tone: string
}

/** The sections in the order of a download, each under the step it is about. */
const STEPS: { step: string; entries: Entry[] }[] = [
  {
    step: 'Catch',
    entries: [
      { id: 'browser', name: 'Browser', icon: Globe, tone: 'tone-rose' },
      { id: 'video', name: 'Video', icon: Film, tone: 'tone-purple' },
      { id: 'torrents', name: 'Torrents', icon: Magnet, tone: 'tone-green' }
    ]
  },
  {
    step: 'Start',
    entries: [{ id: 'schedule', name: 'Schedule', icon: CalendarClock, tone: 'tone-purple' }]
  },
  { step: 'Fetch', entries: [{ id: 'speed', name: 'Speed', icon: Gauge, tone: 'tone-orange' }] },
  {
    step: 'Save',
    entries: [{ id: 'folders', name: 'Folders', icon: FolderTree, tone: 'tone-teal' }]
  },
  {
    step: 'Finish',
    entries: [{ id: 'shutdown', name: 'Shut down', icon: Power, tone: 'tone-rose' }]
  }
]

/**
 * Not steps of a download: they stand apart, at the end, in one group. The line through the steps
 * ends at the second to last child of the list (theme.css), which must stay the last step.
 */
const APART: Entry[] = [
  { id: 'notifications', name: 'Notifications', icon: Bell, tone: 'tone-orange' },
  { id: 'app', name: 'App', icon: AppWindow, tone: 'tone-blue' }
]

interface Props {
  /** How each section is set now. null: not known yet. */
  words: Record<SectionId, string | null>
  open: SectionId
  onOpen(id: SectionId): void
}

/** The list of sections. The line through it is the way of a download. */
export function SettingsNav({ words, open, onOpen }: Props): React.JSX.Element {
  const base = useId()

  const button = ({ id, name, icon: Icon, tone }: Entry): React.JSX.Element => (
    <button
      type="button"
      key={id}
      className="entry"
      aria-current={id === open ? 'true' : undefined}
      onClick={() => onOpen(id)}
    >
      <span className={`icon-tile ${tone}`} aria-hidden="true">
        <Icon size={18} />
      </span>
      <span className="entry-text">
        <span className="entry-name">{name}</span>{' '}
        <span className="entry-words" title={words[id] ?? undefined}>
          {words[id]}
        </span>
      </span>
    </button>
  )

  return (
    <nav className="card sections" aria-label="Settings">
      {STEPS.map(({ step, entries }) => (
        <div className="step" key={step} role="group" aria-labelledby={`${base}-${step}`}>
          <p className="step-name" id={`${base}-${step}`}>
            {step}
          </p>
          {entries.map(button)}
        </div>
      ))}
      <div className="step apart">{APART.map(button)}</div>
    </nav>
  )
}
