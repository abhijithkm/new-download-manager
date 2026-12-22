import { useEffect, useMemo, useRef, useState } from 'react'
import { TriangleAlert, X } from 'lucide-react'
import { CATEGORY_LABELS, type DownloadRow as RowData, type EngineStatus } from '../../shared/types'
import { AddUrlDialog } from './components/AddUrlDialog'
import { CategoryNav, type CategoryFilter } from './components/CategoryNav'
import { DeleteDialog } from './components/DeleteDialog'
import { DownloadList, type RowAction } from './components/DownloadList'
import type { SelectHow } from './components/DownloadRow'
import { Header } from './components/Header'
import { RestartDialog } from './components/RestartDialog'
import { SummaryTiles } from './components/SummaryTiles'
import { Toolbar } from './components/Toolbar'
import { countByCategory, summarize } from './lib/summary'

const NO_ROWS: RowData[] = []
const NO_SELECTION: ReadonlySet<number> = new Set()

/** The plain reason inside an error that came back from the main process. */
function reasonOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return (
    text.replace(/^Error invoking remote method '[^']*': /, '').replace(/^Error: /, '') ||
    'Something went wrong'
  )
}

function App(): React.JSX.Element {
  /** null until the first list has arrived. */
  const [rows, setRows] = useState<RowData[] | null>(null)
  const [engineStatus, setEngineStatus] = useState<EngineStatus>('ready')
  const [filter, setFilter] = useState<CategoryFilter>('all')
  const [selected, setSelected] = useState<ReadonlySet<number>>(NO_SELECTION)
  /** Where a Shift-click range starts. */
  const anchor = useRef<number | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<number[] | null>(null)
  const [restarting, setRestarting] = useState<RowData | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const api = window.api
    let live = true
    // An update that arrives before the first answer is newer than that answer.
    let rowsPushed = false
    let statusPushed = false
    const offRows = api.onDownloadsChanged((next) => {
      rowsPushed = true
      setRows(next)
    })
    const offStatus = api.onEngineStatus((next) => {
      statusPushed = true
      setEngineStatus(next)
    })
    api
      .listDownloads()
      .then((first) => {
        if (live && !rowsPushed) setRows(first)
      })
      .catch((err: unknown) => {
        if (!live) return
        setRows((now) => now ?? [])
        setNotice(reasonOf(err))
      })
    api
      .engineStatus()
      .then((first) => {
        if (live && !statusPushed) setEngineStatus(first)
      })
      .catch(() => {})
    return () => {
      live = false
      offRows()
      offStatus()
    }
  }, [])

  const all = rows ?? NO_ROWS
  const visible = useMemo(
    () => (filter === 'all' ? all : all.filter((row) => row.category === filter)),
    [all, filter]
  )
  // A selected row that has gone, or is filtered out, is not acted on.
  const picked = visible.filter((row) => selected.has(row.id))
  const pickedIds = picked.map((row) => row.id)
  const summary = summarize(all, new Date())

  /** Runs a request and shows the reason if it fails. */
  function run(work: () => Promise<unknown>): void {
    work().catch((err: unknown) => setNotice(reasonOf(err)))
  }

  function select(id: number, how: SelectHow): void {
    if (how === 'range' && anchor.current !== null) {
      const from = visible.findIndex((row) => row.id === anchor.current)
      const to = visible.findIndex((row) => row.id === id)
      if (from !== -1 && to !== -1) {
        const [first, last] = from < to ? [from, to] : [to, from]
        setSelected(new Set(visible.slice(first, last + 1).map((row) => row.id)))
        return
      }
    }
    if (how === 'toggle') {
      setSelected((now) => {
        const next = new Set(now)
        if (!next.delete(id)) next.add(id)
        return next
      })
    } else {
      setSelected(new Set([id]))
    }
    anchor.current = id
  }

  function clearSelection(): void {
    setSelected(NO_SELECTION)
    anchor.current = null
  }

  function chooseFilter(next: CategoryFilter): void {
    setFilter(next)
    clearSelection()
  }

  function resume(): void {
    const paused = picked.filter((row) => row.status === 'paused').map((row) => row.id)
    const failed = picked.filter((row) => row.status === 'failed').map((row) => row.id)
    if (paused.length > 0) run(() => window.api.resume(paused))
    if (failed.length > 0) run(() => window.api.retry(failed))
  }

  function askToDelete(): void {
    if (pickedIds.length > 0) setDeleting(pickedIds)
  }

  function confirmDelete(deleteFiles: boolean): void {
    const ids = deleting
    setDeleting(null)
    if (ids) run(() => window.api.remove(ids, deleteFiles))
  }

  function open(row: RowData): void {
    if (row.status === 'done') run(() => window.api.openFile(row.id))
  }

  function menuAction(action: RowAction, row: RowData): void {
    switch (action) {
      case 'show':
        run(() => window.api.showInFolder(row.id))
        break
      case 'copy':
        run(async () => {
          try {
            await navigator.clipboard.writeText(row.url)
          } catch {
            throw new Error('Could not copy the address')
          }
        })
        break
      case 'restart':
        // Restart deletes what is on disk, so it asks first when there is something to lose.
        if (row.status === 'done' || row.doneBytes > 0) setRestarting(row)
        else run(() => window.api.restart([row.id]))
        break
      case 'retry':
        run(() => window.api.retry([row.id]))
        break
    }
  }

  const empty =
    all.length === 0
      ? { title: 'No downloads yet', line: 'Add a web address to start one.' }
      : { title: `No downloads in ${filter === 'all' ? 'All' : CATEGORY_LABELS[filter]}` }

  return (
    <div className="app">
      <Header active={summary.active} onAdd={() => setAdding(true)} />
      <SummaryTiles summary={summary} />
      <div className="main">
        <CategoryNav counts={countByCategory(all)} selected={filter} onSelect={chooseFilter} />
        <section className="card list-card" aria-label="Downloads">
          <Toolbar
            hasSelection={pickedIds.length > 0}
            hasFinished={all.some((row) => row.status === 'done')}
            onResume={resume}
            onPause={() => run(() => window.api.pause(pickedIds))}
            onDelete={askToDelete}
            onClearFinished={() => run(() => window.api.clearFinished())}
          />
          {engineStatus === 'down' && (
            <div className="banner" role="alert">
              <TriangleAlert size={18} aria-hidden="true" />
              <span>Download engine could not start</span>
            </div>
          )}
          {notice && (
            <div className="banner" role="alert">
              <TriangleAlert size={18} aria-hidden="true" />
              <span>{notice}</span>
              <button
                type="button"
                className="icon-button"
                aria-label="Dismiss"
                onClick={() => setNotice(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}
          {rows !== null && (
            <DownloadList
              rows={visible}
              selected={selected}
              empty={empty}
              onSelect={select}
              onSelectAll={() => setSelected(new Set(visible.map((row) => row.id)))}
              onClearSelection={clearSelection}
              onOpen={open}
              onDelete={askToDelete}
              onMenuAction={menuAction}
            />
          )}
        </section>
      </div>
      {adding && (
        <AddUrlDialog onAdd={(url) => window.api.addUrl(url)} onClose={() => setAdding(false)} />
      )}
      {deleting && (
        <DeleteDialog
          count={deleting.length}
          onConfirm={confirmDelete}
          onClose={() => setDeleting(null)}
        />
      )}
      {restarting && (
        <RestartDialog
          fileName={restarting.fileName}
          finished={restarting.status === 'done'}
          onConfirm={() => {
            const id = restarting.id
            setRestarting(null)
            run(() => window.api.restart([id]))
          }}
          onClose={() => setRestarting(null)}
        />
      )}
    </div>
  )
}

export default App
