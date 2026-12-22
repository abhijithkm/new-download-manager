import { Activity, CircleCheck, Gauge, Hourglass, type LucideIcon } from 'lucide-react'
import { formatSpeed } from '../lib/format'
import type { Summary } from '../lib/summary'

interface Tile {
  testId: string
  label: string
  value: string
  icon: LucideIcon
  tone: string
}

export function SummaryTiles({ summary }: { summary: Summary }): React.JSX.Element {
  const tiles: Tile[] = [
    {
      testId: 'tile-speed',
      label: 'Speed now',
      value: formatSpeed(summary.speedBps),
      icon: Gauge,
      tone: 'tone-blue'
    },
    {
      testId: 'tile-active',
      label: 'Active',
      value: String(summary.active),
      icon: Activity,
      tone: 'tone-teal'
    },
    {
      testId: 'tile-queued',
      label: 'Queued',
      value: String(summary.queued),
      icon: Hourglass,
      tone: 'tone-orange'
    },
    {
      testId: 'tile-done',
      label: 'Done today',
      value: String(summary.doneToday),
      icon: CircleCheck,
      tone: 'tone-green'
    }
  ]

  return (
    <section className="tiles" aria-label="Summary">
      {tiles.map(({ testId, label, value, icon: Icon, tone }) => (
        <div className="card tile" data-testid={testId} key={testId}>
          <span className={`icon-tile ${tone}`} aria-hidden="true">
            <Icon size={20} />
          </span>
          <div>
            <div className="tile-value">{value}</div>
            <div className="tile-label">{label}</div>
          </div>
        </div>
      ))}
    </section>
  )
}
