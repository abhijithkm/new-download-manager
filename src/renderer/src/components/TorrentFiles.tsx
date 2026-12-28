import {
  memo,
  useCallback,
  useDeferredValue,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { ChevronRight } from 'lucide-react'
import { SEPARATOR } from '../../../shared/format'
import { linesOf, treeOf, type FolderNode, type TorrentFile } from '../lib/fileTree'
import { formatBytes } from '../lib/format'

/** With more files than this the folders are shut at first. */
const MOST_FILES_OPEN = 100

interface TorrentFilesProps {
  files: TorrentFile[]
  /** The numbers of the ticked ones. */
  ticked: ReadonlySet<number>
  /** Gets the tick box "All files". */
  allBox: React.RefObject<HTMLInputElement | null>
  /** Ticks these files, or takes their ticks away. */
  onTick(numbers: number[], on: boolean): void
}

/**
 * A torrent's files in their folders with a tick box each, one for all of them, a field that finds
 * some of them, and a line that counts the ticked ones.
 */
export function TorrentFiles({
  files,
  ticked,
  allBox,
  onTick
}: TorrentFilesProps): React.JSX.Element {
  const listId = useId()
  const list = useRef<HTMLDivElement>(null)
  const [sought, setSought] = useState('')
  /** The folders that are not as they were at first. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(() => new Set())
  const tree = useMemo(() => treeOf(files), [files])
  // A list of thousands comes a moment after the letters, and does not hold them up.
  const text = useDeferredValue(sought.trim().toLowerCase())
  const found = useMemo(
    () => (text === '' ? files : files.filter((file) => file.path.toLowerCase().includes(text))),
    [files, text]
  )
  const chosen = files.filter((file) => ticked.has(file.n))
  const bytes = chosen.reduce((sum, file) => sum + file.bytes, 0)
  const lines =
    text === ''
      ? linesOf(tree, (key) => turned.has(key) !== files.length <= MOST_FILES_OPEN)
      : found.map((file) => ({ node: { kind: 'file' as const, name: file.path, file }, depth: 0 }))

  // How high the list is at first. It does not get lower than that, see theme.css.
  useLayoutEffect(() => {
    list.current?.style.setProperty('--opened', `${list.current.offsetHeight}px`)
  }, [])

  const turn = useCallback((key: string): void => {
    setTurned((now) => {
      const next = new Set(now)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }, [])

  return (
    <>
      <div className="files">
        <div className="files-head">
          <label className="check">
            <TickBox
              ref={allBox}
              state={stateOf(found, ticked)}
              onChange={(on) =>
                onTick(
                  found.map((file) => file.n),
                  on
                )
              }
            />
            {text === '' ? 'All files' : `All ${found.length} found`}
          </label>
          <input
            type="search"
            className="field"
            aria-label="Find a file"
            placeholder="Find a file"
            spellCheck={false}
            value={sought}
            onChange={(e) => setSought(e.target.value)}
            onKeyDown={(e) => {
              // Escape closes the dialog, and all the ticks go with it: here it only empties the field.
              if (e.key !== 'Escape' || sought === '') return
              e.preventDefault()
              e.stopPropagation()
              setSought('')
            }}
          />
        </div>
        <div ref={list} role="group" aria-label="Files" className="file-list">
          {lines.map(({ node, depth }) =>
            node.kind === 'folder' ? (
              <FolderRow
                key={`folder ${node.key}`}
                folder={node}
                depth={depth}
                isOpen={turned.has(node.key) !== files.length <= MOST_FILES_OPEN}
                state={stateOf(node.numbers, ticked)}
                onTick={onTick}
                onTurn={turn}
              />
            ) : (
              <FileRow
                key={node.file.n}
                file={node.file}
                name={node.name}
                depth={depth}
                sizeId={`${listId}-${node.file.n}`}
                ticked={ticked.has(node.file.n)}
                onTick={onTick}
              />
            )
          )}
          {lines.length === 0 && <p className="files-none">No file has this in its path.</p>}
        </div>
      </div>
      <p className="files-count">
        {`${chosen.length} of ${files.length} files${SEPARATOR}${formatBytes(bytes)}`}
      </p>
    </>
  )
}

/** How many of some files are ticked. */
type TickState = 'none' | 'some' | 'all'

function stateOf(of: (number | TorrentFile)[], ticked: ReadonlySet<number>): TickState {
  let count = 0
  for (const one of of) if (ticked.has(typeof one === 'number' ? one : one.n)) count++
  if (count === 0) return 'none'
  return count === of.length ? 'all' : 'some'
}

interface TickBoxProps {
  ref?: React.RefObject<HTMLInputElement | null>
  state: TickState
  label?: string
  describedBy?: string
  onChange(on: boolean): void
}

/** A tick box for several files. It is mixed while only some of them are ticked. */
function TickBox({ ref, state, label, describedBy, onChange }: TickBoxProps): React.JSX.Element {
  const own = useRef<HTMLInputElement>(null)
  const box = ref ?? own

  // "Mixed" is no attribute: it is set on the box itself. A click takes it away, so it is set
  // again after every change.
  useLayoutEffect(() => {
    if (box.current) box.current.indeterminate = state === 'some'
  })

  return (
    <input
      ref={box}
      type="checkbox"
      aria-label={label}
      aria-describedby={describedBy}
      checked={state === 'all'}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

/** Deeper folders than this stand no further to the right: their names need the room. */
const MOST_STEPS = 6

function indent(depth: number): React.CSSProperties {
  return { '--depth': Math.min(depth, MOST_STEPS) } as React.CSSProperties
}

interface FolderRowProps {
  folder: FolderNode
  depth: number
  isOpen: boolean
  state: TickState
  onTick(numbers: number[], on: boolean): void
  onTurn(key: string): void
}

const FolderRow = memo(function FolderRow({
  folder,
  depth,
  isOpen,
  state,
  onTick,
  onTurn
}: FolderRowProps): React.JSX.Element {
  const sizeId = useId()
  return (
    <div className="check file-row" style={indent(depth)}>
      <TickBox
        state={state}
        label={`All in ${folder.key}`}
        describedBy={sizeId}
        onChange={(on) => onTick(folder.numbers, on)}
      />
      <button
        type="button"
        className="folder-name"
        aria-expanded={isOpen}
        title={folder.key}
        onClick={() => onTurn(folder.key)}
      >
        <ChevronRight size={16} aria-hidden="true" />
        <span>{folder.name}</span>
      </button>
      <span id={sizeId} className="file-size">
        {formatBytes(folder.bytes)}
      </span>
    </div>
  )
})

interface FileRowProps {
  file: TorrentFile
  /** What the row shows of its path. */
  name: string
  depth: number
  sizeId: string
  ticked: boolean
  onTick(numbers: number[], on: boolean): void
}

/** One file. A list can hold thousands, so a tick draws only its own row again. */
const FileRow = memo(function FileRow({
  file,
  name,
  depth,
  sizeId,
  ticked,
  onTick
}: FileRowProps): React.JSX.Element {
  return (
    <label className="check file-row" style={indent(depth)}>
      <input
        type="checkbox"
        aria-label={file.path}
        aria-describedby={sizeId}
        checked={ticked}
        onChange={(e) => onTick([file.n], e.target.checked)}
      />
      <span className="file-path" title={file.path}>
        {name}
      </span>
      <span id={sizeId} className="file-size">
        {formatBytes(file.bytes)}
      </span>
    </label>
  )
})
