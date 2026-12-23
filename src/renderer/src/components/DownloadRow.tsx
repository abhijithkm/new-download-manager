import {
  AppWindow,
  Archive,
  Ellipsis,
  File,
  FileText,
  Film,
  Magnet,
  Music,
  type LucideIcon
} from 'lucide-react'
import type { Category, DownloadRow as RowData, DownloadStatus } from '../../../shared/types'
import { factsLine, percent, waitsForLater } from '../lib/format'

/** A plain click, a Ctrl-click, or a Shift-click. */
export type SelectHow = 'single' | 'toggle' | 'range'

const ICONS: Record<Category, LucideIcon> = {
  video: Film,
  music: Music,
  documents: FileText,
  programs: AppWindow,
  archives: Archive,
  torrents: Magnet,
  other: File
}

const PILL_TEXT: Record<Exclude<DownloadStatus, 'running'>, string> = {
  queued: 'Queued',
  paused: 'Paused',
  done: 'Done',
  failed: 'Failed'
}

interface Props {
  row: RowData
  selected: boolean
  /** Whether the schedule is switched on: it decides what a "Download later" row waits for. */
  scheduleOn: boolean
  onSelect(how: SelectHow): void
  onOpen(): void
  /** Asks for the row menu at a point in the window. */
  onMenu(x: number, y: number): void
}

export function DownloadRow({
  row,
  selected,
  scheduleOn,
  onSelect,
  onOpen,
  onMenu
}: Props): React.JSX.Element {
  const Icon = ICONS[row.category]
  const done = percent(row)
  const showBar = done !== null && (row.status === 'running' || row.status === 'paused')
  const waiting = waitsForLater(row)
  const pill = waiting
    ? 'Later'
    : row.status === 'running'
      ? done === null
        ? 'Running'
        : `${done}%`
      : PILL_TEXT[row.status]

  return (
    <li role="none" className={`row ${row.status}${selected ? ' selected' : ''}`}>
      <div
        role="option"
        aria-selected={selected}
        tabIndex={0}
        data-row-id={row.id}
        className="row-main"
        onClick={(e) =>
          onSelect(e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single')
        }
        onDoubleClick={onOpen}
        onContextMenu={(e) => {
          e.preventDefault()
          if (!selected) onSelect('single')
          // Opened from the keyboard there is no pointer position: use the row's own.
          const box = e.currentTarget.getBoundingClientRect()
          onMenu(e.clientX || box.left + 56, e.clientY || box.bottom - 8)
        }}
      >
        <span className={`icon-tile tile-${row.category}`} aria-hidden="true">
          <Icon size={18} />
        </span>
        <div className="row-text">
          <div className="row-name" title={row.fileName}>
            {row.fileName}
          </div>
          <div className="row-facts">{factsLine(row, scheduleOn)}</div>
          {row.note && <div className="row-note">{row.note}</div>}
          {showBar && (
            <div
              role="progressbar"
              aria-label={`${row.fileName} progress`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={done}
              className={`progress ${row.status}`}
            >
              <div className="progress-fill" style={{ width: `${done}%` }} />
            </div>
          )}
        </div>
        <span className={`pill pill-${waiting ? 'later' : row.status}`}>{pill}</span>
      </div>
      <button
        type="button"
        className="icon-button"
        aria-label="More"
        aria-haspopup="menu"
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          onMenu(box.right, box.bottom + 4)
        }}
      >
        <Ellipsis size={18} aria-hidden="true" />
      </button>
    </li>
  )
}
