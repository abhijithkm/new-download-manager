import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { TriangleAlert, X } from 'lucide-react'
import { categoryFor } from '../../shared/categories'
import {
  CATEGORY_LABELS,
  type DownloadRow as RowData,
  type EngineStatus,
  type OutsideTorrent,
  type Settings,
  type UpdateStatus
} from '../../shared/types'
import { AddUrlDialog } from './components/AddUrlDialog'
import { CategoryNav, type CategoryFilter } from './components/CategoryNav'
import { DeleteDialog } from './components/DeleteDialog'
import { DetailsPanel } from './components/DetailsPanel'
import { DownloadList, type RowAction } from './components/DownloadList'
import type { SelectHow } from './components/DownloadRow'
import { Header } from './components/Header'
import { RestartDialog } from './components/RestartDialog'
import { SettingsScreen } from './components/SettingsScreen'
import { ShutdownDialog } from './components/ShutdownDialog'
import { SummaryTiles } from './components/SummaryTiles'
import { Toolbar } from './components/Toolbar'
import { reasonOf } from './lib/reason'
import type { SectionId } from './lib/settingsWords'
import { countByCategory, summarize } from './lib/summary'
import { useLiveStatus } from './lib/useLiveStatus'

const NO_ROWS: RowData[] = []
const NO_SELECTION: ReadonlySet<number> = new Set()

function App(): React.JSX.Element {
  /** null until the first list has arrived. */
  const [rows, setRows] = useState<RowData[] | null>(null)
  const [engineStatus, setEngineStatus] = useState<EngineStatus>('ready')
  /** null until the main process has said how the video engine stands. */
  const [videoEngine] = useLiveStatus(
    () => window.api.videoEngineStatus(),
    (cb) => window.api.onVideoEngineStatus(cb)
  )
  const [filter, setFilter] = useState<CategoryFilter>('all')
  const [selected, setSelected] = useState<ReadonlySet<number>>(NO_SELECTION)
  /** Where a Shift-click range starts. */
  const anchor = useRef<number | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)
  /** The row that was clicked, or reached with the keyboard, last. */
  const [lastChosen, setLastChosen] = useState<number | null>(null)
  /** null while no Add dialog is open. start: the torrent from outside that it opens with. */
  const [adding, setAdding] = useState<{ start?: OutsideTorrent } | null>(null)
  const [deleting, setDeleting] = useState<{ ids: number[]; hasTorrent: boolean } | null>(null)
  const [restarting, setRestarting] = useState<RowData | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /** null until they have arrived. */
  const [settings, setSettings] = useState<Settings | null>(null)
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  const [screen, setScreen] = useState<'downloads' | 'settings'>('downloads')
  /** The section of Settings that is open, or was when Settings was left. */
  const [section, setSection] = useState<SectionId>('browser')
  /** Whether the Settings screen has its question "Restart and update?" open. */
  const [updateQuestion, setUpdateQuestion] = useState(false)
  /** Seconds until "shut down when done" fires, or null. */
  const [countdown, setCountdown] = useState<number | null>(null)

  useEffect(() => {
    const api = window.api
    let live = true
    let settingsPushed = false
    let updatePushed = false
    const offSettings = api.onSettingsChanged((next) => {
      settingsPushed = true
      setSettings(next)
    })
    const offUpdate = api.onUpdateStatus((next) => {
      updatePushed = true
      setUpdate(next)
    })
    const offCountdown = api.onShutdownCountdown(setCountdown)
    api
      .getSettings()
      .then((first) => {
        if (live && !settingsPushed) setSettings(first)
      })
      .catch((err: unknown) => {
        if (live) setNotice(reasonOf(err))
      })
    api
      .updateStatus()
      .then((first) => {
        if (live && !updatePushed) setUpdate(first)
      })
      .catch(() => {})
    return () => {
      live = false
      offSettings()
      offUpdate()
      offCountdown()
    }
  }, [])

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

  // A torrent from outside waits in the main process until no dialog is open. Then it gets an Add
  // dialog of its own, and the next one waits for that to close. Over another dialog it would get
  // a key that was meant for that one, and an Escape would lose the torrent.
  const mustWait =
    adding !== null ||
    deleting !== null ||
    restarting !== null ||
    updateQuestion ||
    countdown !== null
  useEffect(() => {
    if (mustWait) return
    const api = window.api
    let live = true
    function ask(): void {
      api
        .outsideTorrent()
        .then((what) => {
          if (!live || what === null) return
          // The same torrent may be the answer to a second question: it opens one dialog.
          live = false
          setAdding({ start: what })
          return api.outsideTorrentShown()
        })
        .catch(() => {})
    }
    const off = api.onOutsideTorrent(ask)
    ask()
    return () => {
      live = false
      off()
    }
  }, [mustWait])

  const all = rows ?? NO_ROWS
  const visible = useMemo(
    () => (filter === 'all' ? all : all.filter((row) => row.category === filter)),
    [all, filter]
  )
  // A selected row that has gone, or is filtered out, is not acted on.
  const picked = visible.filter((row) => selected.has(row.id))
  const pickedIds = picked.map((row) => row.id)
  /** The one the details are of. */
  const shown = picked.find((row) => row.id === lastChosen) ?? picked.at(-1) ?? null
  const main = useRef<HTMLDivElement>(null)
  const summary = summarize(all, new Date())

  /** Runs a request and shows the reason if it fails. */
  function run(work: () => Promise<unknown>): void {
    work().catch((err: unknown) => setNotice(reasonOf(err)))
  }

  function select(id: number, how: SelectHow): void {
    setLastChosen(id)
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
    if (picked.length === 0) return
    setDeleting({ ids: pickedIds, hasTorrent: picked.some((row) => row.torrentHash !== null) })
  }

  function confirmDelete(deleteFiles: boolean): void {
    const ids = deleting?.ids
    setDeleting(null)
    if (ids) run(() => window.api.remove(ids, deleteFiles))
  }

  function open(row: RowData): void {
    if (row.status === 'done') run(() => window.api.openFile(row.id))
  }

  /** Resolves to whether it was copied. */
  async function copyAddress(row: RowData): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(row.url)
      return true
    } catch {
      setNotice('Could not copy the address')
      return false
    }
  }

  function showDetails(row: RowData): void {
    if (selected.has(row.id)) setLastChosen(row.id)
    else select(row.id, 'single')
    setDetailsOpen(true)
  }

  function closeDetails(): void {
    // The keyboard does not go with the panel: it is given to the row that the panel was of.
    if (document.activeElement?.closest('.details')) {
      main.current?.querySelector<HTMLElement>(`[data-row-id="${shown?.id}"]`)?.focus()
    }
    setDetailsOpen(false)
  }

  function menuAction(action: RowAction, row: RowData): void {
    switch (action) {
      case 'details':
        showDetails(row)
        break
      case 'show':
        run(() => window.api.showInFolder(row.id))
        break
      case 'source':
        run(() => window.api.openSourcePage(row.id))
        break
      case 'copy':
        void copyAddress(row)
        break
      case 'restart':
        // Restart deletes what is on disk, so it asks first when there is something to lose. Of a
        // torrent that has begun there can be more than is counted: aria2 may still check it.
        if (row.status === 'done' || row.doneBytes > 0 || row.torrentStarted) setRestarting(row)
        else run(() => window.api.restart([row.id]))
        break
      case 'retry':
        run(() => window.api.retry([row.id]))
        break
      case 'later':
        run(() => window.api.setLater([row.id], true))
        break
      case 'now':
        // A waiting row starts. One that already runs only loses its mark, so the stop time leaves it alone.
        if (row.status === 'paused') run(() => window.api.resume([row.id]))
        else run(() => window.api.setLater([row.id], false))
        break
    }
  }

  /**
   * Why a value was refused since the last key or mouse button went down. A field is left when the
   * button goes down, and its reason can be there before the button is up: the click must not
   * hide it.
   */
  const justRefused = useRef<string | null>(null)
  function forgetRefusal(): void {
    justRefused.current = null
  }

  /** Saves settings. A refused value rejects with its plain reason, for the field to show. */
  async function saveSettings(patch: Partial<Settings>): Promise<void> {
    try {
      setSettings(await window.api.updateSettings(patch))
    } catch (err) {
      const reason = reasonOf(err)
      if (settingsShown.current) justRefused.current = reason
      // Settings was left before the answer came: there is no field any more to show it.
      else setNotice(reason)
      throw new Error(reason, { cause: err })
    }
  }

  const scheduleOn = settings?.scheduleOn ?? false
  const tags = [
    ...(settings?.speedLimitOn ? ['limit on'] : []),
    ...(scheduleOn ? ['schedule on'] : []),
    ...(update?.state === 'ready' ? ['update ready'] : [])
  ]
  const showSettings = screen === 'settings' && settings !== null && update !== null
  const settingsShown = useRef(false)
  useLayoutEffect(() => {
    settingsShown.current = showSettings
  }, [showSettings])

  function leaveSettings(): void {
    if (justRefused.current !== null) setNotice(justRefused.current)
    setScreen('downloads')
  }

  function openSection(id: SectionId): void {
    if (justRefused.current === null) setSection(id)
  }

  const empty =
    all.length === 0
      ? { title: 'No downloads yet', line: 'Add a web address or magnet link to start one.' }
      : { title: `No downloads in ${filter === 'all' ? 'All' : CATEGORY_LABELS[filter]}` }

  return (
    <div className="app" onPointerDownCapture={forgetRefusal} onKeyDownCapture={forgetRefusal}>
      {/* Stands in for the title bar: drags the window. Windows draws its buttons over the right end. */}
      <div className="titlebar" aria-hidden="true" />
      <Header
        active={summary.active}
        tags={tags}
        settingsReady={settings !== null && update !== null}
        inSettings={showSettings}
        onAdd={() => setAdding({})}
        onSettings={() => setScreen('settings')}
        onBack={leaveSettings}
      />
      {showSettings && (
        <SettingsScreen
          settings={settings}
          update={update}
          active={summary.active}
          section={section}
          onSection={openSection}
          onReopen={setSection}
          onChange={saveSettings}
          onQuestion={setUpdateQuestion}
        />
      )}
      {!showSettings && <SummaryTiles summary={summary} />}
      <div ref={main} className="main" hidden={showSettings}>
        <CategoryNav counts={countByCategory(all)} selected={filter} onSelect={chooseFilter} />
        <div
          className="side"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && detailsOpen) closeDetails()
          }}
        >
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
            {videoEngine?.state === 'down' && (
              <div className="banner" role="alert">
                <TriangleAlert size={18} aria-hidden="true" />
                <span>Video engine could not start</span>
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
                scheduleOn={scheduleOn}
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
          {detailsOpen && (
            <DetailsPanel
              row={shown}
              hidden={showSettings}
              onOpenFolder={(row) => run(() => window.api.showInFolder(row.id))}
              onCopy={copyAddress}
              onClose={closeDetails}
            />
          )}
        </div>
      </div>
      {/* Of two open dialogs the later one here is drawn over the other. Only the countdown opens
          while another one is open, so it comes last. */}
      {deleting && (
        <DeleteDialog
          count={deleting.ids.length}
          hasTorrent={deleting.hasTorrent}
          onConfirm={confirmDelete}
          onClose={() => setDeleting(null)}
        />
      )}
      {restarting && (
        <RestartDialog
          fileName={restarting.fileName}
          finished={restarting.status === 'done'}
          isTorrent={restarting.torrentHash !== null}
          onConfirm={() => {
            const id = restarting.id
            setRestarting(null)
            run(() => window.api.restart([id]))
          }}
          onClose={() => setRestarting(null)}
        />
      )}
      {adding && (
        <AddUrlDialog
          schedule={
            settings?.scheduleOn
              ? { start: settings.scheduleStart, stop: settings.scheduleStop }
              : null
          }
          start={adding.start}
          // A video is saved as an mp4 file, and Settings say what type that is.
          videoCategory={settings ? categoryFor('.mp4', settings.categoryRules) : 'video'}
          onAdd={(...what) => window.api.addUrl(...what)}
          onAddVideo={(...what) => window.api.addVideo(...what)}
          onAddTorrent={(...what) => window.api.addTorrent(...what)}
          onPickTorrent={() => window.api.pickTorrent()}
          onStopLook={() => run(() => window.api.stopTorrentLook())}
          onClose={() => setAdding(null)}
        />
      )}
      {countdown !== null && (
        <ShutdownDialog
          secondsLeft={countdown}
          onCancel={() => run(() => window.api.cancelShutdown())}
        />
      )}
    </div>
  )
}

export default App
