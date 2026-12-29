import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { DownloadRow as RowData } from '../../../shared/types'
import { DownloadRow, type SelectHow } from './DownloadRow'
import { TickBox, type TickState } from './TickBox'

/** later: mark it "Download later". now: start a marked one now, or let a running one go on past the stop time. */
export type RowAction =
  'details' | 'show' | 'source' | 'copy' | 'restart' | 'retry' | 'later' | 'now'

interface Props {
  /** The rows to show, already narrowed to the chosen category. */
  rows: RowData[]
  selected: ReadonlySet<number>
  /** Whether the schedule is switched on in Settings. */
  scheduleOn: boolean
  /** Shown when there are no rows. */
  empty: { title: string; line?: string }
  onSelect(id: number, how: SelectHow): void
  onSelectAll(): void
  onClearSelection(): void
  onOpen(row: RowData): void
  /** The Delete key was pressed on a row. */
  onDelete(): void
  onMenuAction(action: RowAction, row: RowData): void
}

interface MenuAt {
  rowId: number
  x: number
  y: number
}

export function DownloadList(props: Props): React.JSX.Element {
  const { rows, selected, empty, onSelect, onSelectAll, onClearSelection, onOpen, onDelete } = props
  const listRef = useRef<HTMLUListElement>(null)
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const menuRow = menu ? rows.find((row) => row.id === menu.rowId) : undefined

  function onKeyDown(e: React.KeyboardEvent<HTMLUListElement>): void {
    const focused = (e.target as HTMLElement).closest<HTMLElement>('[data-row-id]')
    if (!focused) return
    const index = rows.findIndex((row) => row.id === Number(focused.dataset.rowId))
    if (index === -1) return
    const row = rows[index]

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const next = rows[index + (e.key === 'ArrowDown' ? 1 : -1)]
      if (!next) return
      e.preventDefault()
      onSelect(next.id, e.shiftKey ? 'range' : 'single')
      listRef.current?.querySelector<HTMLElement>(`[data-row-id="${next.id}"]`)?.focus()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      onOpen(row)
    } else if (e.key === ' ') {
      e.preventDefault()
      onSelect(row.id, e.ctrlKey ? 'toggle' : 'single')
    } else if (e.key === 'Delete') {
      e.preventDefault()
      onDelete()
    } else if (e.key.toLowerCase() === 'a' && e.ctrlKey) {
      e.preventDefault()
      onSelectAll()
    }
  }

  // Of the rows shown only: a selected row that is gone, or that the category hides, is not counted.
  const chosen = rows.filter((row) => selected.has(row.id)).length
  const state: TickState = chosen === 0 ? 'none' : chosen === rows.length ? 'all' : 'some'
  const countId = useId()

  return (
    <>
      {rows.length > 0 && (
        <div className="list-head">
          <label className="list-all">
            {/* The name stays "Select all": the text beside the box says how many are selected. */}
            <TickBox
              className="pick"
              state={state}
              label="Select all"
              describedBy={chosen > 0 ? countId : undefined}
              onChange={(on) => (on ? onSelectAll() : onClearSelection())}
            />
            <span id={countId}>{chosen === 0 ? 'Select all' : `${chosen} selected`}</span>
          </label>
        </div>
      )}
      <div
        className="list-scroll"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClearSelection()
        }}
      >
        {rows.length === 0 ? (
          <div className="empty">
            <p className="empty-title">{empty.title}</p>
            {empty.line && <p>{empty.line}</p>}
          </div>
        ) : (
          <ul
            ref={listRef}
            className="rows"
            role="listbox"
            aria-label="Downloads"
            aria-multiselectable="true"
            onKeyDown={onKeyDown}
          >
            {rows.map((row) => (
              <DownloadRow
                key={row.id}
                row={row}
                selected={selected.has(row.id)}
                scheduleOn={props.scheduleOn}
                onSelect={(how) => onSelect(row.id, how)}
                onOpen={() => onOpen(row)}
                onMenu={(x, y) => setMenu({ rowId: row.id, x, y })}
              />
            ))}
          </ul>
        )}
        {menu && menuRow && (
          <RowMenu
            row={menuRow}
            x={menu.x}
            y={menu.y}
            onClose={closeMenu}
            onAction={(action) => {
              closeMenu()
              props.onMenuAction(action, menuRow)
            }}
          />
        )}
      </div>
    </>
  )
}

interface MenuProps {
  row: RowData
  x: number
  y: number
  onAction(action: RowAction): void
  onClose(): void
}

function RowMenu({ row, x, y, onAction, onClose }: MenuProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x, top: y })
  // Read before the menu takes the keyboard.
  const [opener] = useState(() => document.activeElement)

  // A failed row that is marked has Retry; its mark matters again once it runs.
  const canStartNow = row.later && row.status !== 'done' && row.status !== 'failed'
  const canMarkLater = !row.later && row.status !== 'done'
  const items: { action: RowAction; label: string }[] = [
    ...(row.status === 'failed' ? [{ action: 'retry' as const, label: 'Retry' }] : []),
    ...(canStartNow ? [{ action: 'now' as const, label: 'Download now' }] : []),
    ...(canMarkLater ? [{ action: 'later' as const, label: 'Download later' }] : []),
    { action: 'details', label: 'Details' },
    { action: 'show', label: 'Show in folder' },
    // Only a download a browser handed over knows the page it came from.
    ...(row.sourcePage !== null ? [{ action: 'source' as const, label: 'Open source page' }] : []),
    { action: 'copy', label: 'Copy address' },
    { action: 'restart', label: 'Restart' }
  ]

  // Keep the menu inside the window, and put the keyboard in it.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const box = el.getBoundingClientRect()
    setAt({
      left: Math.max(8, Math.min(x, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - box.height - 8))
    })
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [x, y])

  // Give the keyboard back to where it was when the menu goes away.
  useEffect(() => {
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [opener])

  useEffect(() => {
    function onPointerDown(e: MouseEvent): void {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    e.stopPropagation()
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const now = buttons.indexOf(document.activeElement as HTMLElement)
    const step = e.key === 'ArrowDown' ? 1 : -1
    buttons[(now + step + buttons.length) % buttons.length]?.focus()
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${row.fileName}`}
      className="menu"
      style={at}
      onKeyDown={onKeyDown}
    >
      {items.map(({ action, label }) => (
        <button
          type="button"
          role="menuitem"
          className="menu-item"
          key={action}
          onClick={() => onAction(action)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
