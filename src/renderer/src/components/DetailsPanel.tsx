import { memo, useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { DownloadDetails, DownloadRow } from '../../../shared/types'
import {
  folderTail,
  formatBytes,
  formatEta,
  formatSpeed,
  formatWhen,
  received,
  share
} from '../lib/format'
import { useDetails } from '../lib/useDetails'

type TabId = 'overview' | 'files' | 'peers' | 'connections'

const TAB_NAMES: Record<TabId, string> = {
  overview: 'Overview',
  files: 'Files',
  peers: 'Peers',
  connections: 'Connections'
}
/** What stands where there is nothing to say. */
const NOTHING = '–'
const COPIED_MS = 2000

/** Those with something to show. yt-dlp tells of no connections, and a finished one has none. */
function tabsOf(row: DownloadRow): TabId[] {
  const isTorrent = row.torrentHash !== null
  const tabs: TabId[] = isTorrent ? ['overview', 'files'] : ['overview']
  if (row.status === 'done' || row.engine !== 'aria2') return tabs
  return [...tabs, isTorrent ? 'peers' : 'connections']
}

function connectionsOf(details: DownloadDetails | null | undefined): number | undefined {
  return details?.servers?.reduce((sum, server) => sum + server.connections, 0)
}

interface Props {
  /** null while no download is chosen. */
  row: DownloadRow | null
  /** Not on screen now: nothing is asked. */
  hidden: boolean
  onOpenFolder(row: DownloadRow): void
  /** Resolves to whether the address was copied. */
  onCopy(row: DownloadRow): Promise<boolean>
  onClose(): void
}

/** The panel under the list: all there is to know about the download that was clicked last. */
export function DetailsPanel({
  row,
  hidden,
  onOpenFolder,
  onCopy,
  onClose
}: Props): React.JSX.Element {
  const id = useId()
  const details = useDetails(hidden ? null : row)
  const [chosen, setChosen] = useState<TabId>('overview')
  const tabs = row ? tabsOf(row) : []
  // The next torrent opens on its peers again, also after a download that has none.
  const open = tabs.includes(chosen) ? chosen : 'overview'
  const counts: Partial<Record<TabId, number>> = {
    files: details?.files?.length,
    peers: details?.peers?.length,
    connections: connectionsOf(details)
  }

  function onTabKey(e: React.KeyboardEvent<HTMLElement>): void {
    const at = tabs.indexOf(open)
    const next = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    setChosen(tabs[next])
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <section className="card details" aria-label={row ? `Details of ${row.fileName}` : 'Details'}>
      <div className="details-head">
        {row && (
          <div role="tablist" aria-label="Details" className="details-tabs" onKeyDown={onTabKey}>
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`${id}-${tab}`}
                className="details-tab"
                aria-selected={tab === open}
                aria-controls={`${id}-body`}
                tabIndex={tab === open ? 0 : -1}
                onClick={() => setChosen(tab)}
              >
                {TAB_NAMES[tab]}
                {counts[tab] !== undefined && (
                  <>
                    {' '}
                    <span className="details-count">{counts[tab]}</span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="icon-button" aria-label="Close details" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {row ? (
        // It scrolls, so the keyboard has to reach it.
        <div
          key={`${row.id} ${open}`}
          role="tabpanel"
          id={`${id}-body`}
          aria-labelledby={`${id}-${open}`}
          tabIndex={0}
          className="details-body"
        >
          {open === 'overview' && (
            <Overview row={row} details={details} onOpenFolder={onOpenFolder} onCopy={onCopy} />
          )}
          {open === 'files' && <Files row={row} details={details} />}
          {open === 'peers' && <Peers row={row} details={details} />}
          {open === 'connections' && <Connections row={row} details={details} />}
        </div>
      ) : (
        <p className="details-body details-words">Choose a download to see its details</p>
      )}
    </section>
  )
}

interface PartProps {
  row: DownloadRow
  /** undefined until there is an answer about this row. */
  details: DownloadDetails | null | undefined
}

function speedLine(row: DownloadRow): string {
  const eta = formatEta(row.doneBytes, row.totalBytes, row.speedBps)
  return formatSpeed(row.speedBps) + (eta ? `, ${eta}` : '')
}

function sentLine(sent: NonNullable<DownloadDetails['sent']>): string | null {
  if (sent.bytes === 0 && sent.bps === 0) return null
  return formatBytes(sent.bytes) + (sent.bps > 0 ? `, now ${formatSpeed(sent.bps)}` : '')
}

function peersLine(peers: DownloadDetails['peers'] | undefined): string | null {
  if (!peers?.length) return null
  const whole = peers.filter((peer) => peer.has === 100).length
  return `${peers.length} connected, ${whole} ${whole === 1 ? 'has' : 'have'} everything`
}

function serversLine(details: DownloadDetails | null | undefined): string | null {
  const count = connectionsOf(details)
  if (!details?.servers || !count) return null
  const { servers } = details
  return `${count} to ${servers.length === 1 ? servers[0].host : `${servers.length} servers`}`
}

/** The server in a web address. The address itself can hold a login. */
function hostOf(address: string): string | null {
  return URL.parse(address)?.hostname || null
}

function Overview({
  row,
  details,
  onOpenFolder,
  onCopy
}: PartProps & Pick<Props, 'onOpenFolder' | 'onCopy'>): React.JSX.Element {
  const now = new Date()
  const running = row.status === 'running'
  const done = row.status === 'done'
  const lines: [name: string, words: string | null][] = [
    ['Downloaded', done ? formatBytes(row.totalBytes ?? row.doneBytes) : received(row)],
    ['Speed', running ? speedLine(row) : null],
    ['Sent', details?.sent ? sentLine(details.sent) : null],
    ['Peers', running ? peersLine(details?.peers) : null],
    ['Connections', running ? serversLine(details) : null],
    ['Added', formatWhen(row.addedAt, now)],
    ['Finished', row.finishedAt === null ? null : formatWhen(row.finishedAt, now)]
  ]
  return (
    <div className="overview">
      <dl className="facts">
        {lines.map(
          ([name, words]) =>
            words !== null && (
              <Fact key={name} name={name}>
                {words}
              </Fact>
            )
        )}
        <Fact name="Saved in">
          <button type="button" className="text-button" onClick={() => onOpenFolder(row)}>
            Open folder
          </button>
          <span className="fact-rest" title={row.folder}>
            {folderTail(row.folder)}
          </span>
        </Fact>
        <Fact name="Address">
          <CopyButton row={row} onCopy={onCopy} />
          {row.torrentHash === null && <span className="fact-rest">{hostOf(row.url)}</span>}
        </Fact>
      </dl>
      <Pieces row={row} details={details} />
    </div>
  )
}

function Fact({ name, children }: { name: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </>
  )
}

function CopyButton({
  row,
  onCopy
}: Pick<PartProps, 'row'> & Pick<Props, 'onCopy'>): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const here = useRef(false)

  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])

  async function copy(): Promise<void> {
    const done = await onCopy(row)
    if (here.current) setCopied(done)
  }

  const what = row.torrentHash === null ? 'Copy address' : 'Copy magnet link'
  return (
    <button type="button" className="text-button" onClick={() => void copy()}>
      {copied ? 'Copied' : what}
    </button>
  )
}

const CHECKING = 'Checking what is there already.'

/** Why there is no map. null: there is nothing to wait for, or it is there in a moment. */
function whyNoMap({ row, details }: PartProps): string | null {
  if (details === undefined || row.engine !== 'aria2' || row.status === 'done') return null
  if (details?.checking) return `${CHECKING} The map comes after that.`
  if (row.totalBytes === null) return 'Its size is not known, so there is no map.'
  return row.status === 'running' ? null : 'The map of its pieces comes when it runs.'
}

/** The download from its first piece to its last. */
function Pieces(props: PartProps): React.JSX.Element | null {
  const pieces = props.details?.pieces
  if (!pieces) {
    const why = whyNoMap(props)
    return why === null ? null : <p className="details-words">{why}</p>
  }
  const count = `${pieces.have} of ${pieces.total} pieces`
  return (
    <div>
      <div role="img" aria-label={count} className="pieces-map">
        {pieces.map.map((full, at) => (
          <i
            key={at}
            style={full > 0 ? ({ '--full': `${full}%` } as React.CSSProperties) : undefined}
          />
        ))}
      </div>
      <p className="pieces-words">
        {/* Pieces are of even sizes: "8 MB", not "8.0 MB". */}
        <strong>{count}</strong>, {formatBytes(pieces.bytes).replace('.0 ', ' ')} each
      </p>
    </div>
  )
}

/** A share as a bar with its number. null: not known. */
function Share({ percent }: { percent: number | null }): React.JSX.Element | string {
  if (percent === null) return NOTHING
  return (
    <span className="share">
      <span className="share-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </span>
      {percent}%
    </span>
  )
}

interface TableProps {
  className: string
  /** The names of the columns. */
  head: string[]
  children: React.ReactNode
}

function Table({ className, head, children }: TableProps): React.JSX.Element {
  return (
    <table className={`details-table ${className}`}>
      <thead>
        <tr>
          {head.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  )
}

function Words({ children }: { children: string }): React.JSX.Element {
  return <p className="details-words">{children}</p>
}

function Files({ row, details }: PartProps): React.JSX.Element | null {
  if (details === undefined) return null
  const files = details?.files
  if (!files) return <Words>This torrent&apos;s file is missing.</Words>
  const isCounted = files.every((file) => file.doneBytes !== null)
  return (
    <>
      {details.checking && <Words>{CHECKING}</Words>}
      {!isCounted && row.status !== 'running' && (
        <Words>How much of each file is there shows when it runs.</Words>
      )}
      <Table className="files-table" head={['File', 'Done', 'Size']}>
        {/* Two files can be shown with one path: the names a torrent has are cleaned for it. */}
        {files.map((file, at) => (
          <FileLine key={at} {...file} />
        ))}
      </Table>
    </>
  )
}

type FileProps = NonNullable<DownloadDetails['files']>[number]

/** One file. There can be thousands, and each answer draws only those again that have grown. */
const FileLine = memo(function FileLine({ path, bytes, doneBytes }: FileProps): React.JSX.Element {
  return (
    <tr>
      <td title={path}>{path}</td>
      <td>
        <Share percent={doneBytes === null ? null : share(doneBytes, bytes)} />
      </td>
      <td>{formatBytes(bytes)}</td>
    </tr>
  )
})

function speedOr(bps: number): string {
  return bps > 0 ? formatSpeed(bps) : NOTHING
}

function Peers({ row, details }: PartProps): React.JSX.Element | null {
  if (details === undefined) return null
  if (!details?.peers?.length) {
    return (
      <Words>{row.status === 'running' ? 'Looking for peers.' : 'Peers show while it runs.'}</Words>
    )
  }
  return (
    <Table className="peers-table" head={['Address', 'Program', 'Has', 'Gives you', 'Gets']}>
      {/* Two peers can share one address, and nothing else tells them apart. */}
      {details.peers.map((peer, at) => (
        <tr key={at}>
          <td title={peer.address}>{peer.address}</td>
          <td title={peer.program ?? undefined}>{peer.program ?? NOTHING}</td>
          <td>
            <Share percent={peer.has} />
          </td>
          <td>{speedOr(peer.downBps)}</td>
          <td>{speedOr(peer.upBps)}</td>
        </tr>
      ))}
    </Table>
  )
}

function Connections({ row, details }: PartProps): React.JSX.Element | null {
  if (details === undefined) return null
  if (!details?.servers?.length) {
    return (
      <Words>
        {row.status === 'running' ? 'No connection right now.' : 'Connections show while it runs.'}
      </Words>
    )
  }
  return (
    <Table className="servers-table" head={['Server', 'Connections', 'Speed']}>
      {details.servers.map((server) => (
        <tr key={server.host}>
          <td title={server.host}>{server.host}</td>
          <td>{server.connections}</td>
          <td>{speedOr(server.speedBps)}</td>
        </tr>
      ))}
    </Table>
  )
}
