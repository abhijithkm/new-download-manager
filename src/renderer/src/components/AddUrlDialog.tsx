import { memo, useCallback, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { SEPARATOR } from '../../../shared/format'
import type { AddResult, OutsideTorrent, TorrentOffer, VideoOffer } from '../../../shared/types'
import { choiceLine, formatBytes } from '../lib/format'
import { focusUnlessCovered } from '../lib/openDialogs'
import { Modal } from './Modal'

interface Props {
  /** The schedule's hours (HH:MM) when the schedule is on, else null. */
  schedule: { start: string; stop: string } | null
  /** A torrent that arrived from outside the window: the dialog opens with it. */
  start?: OutsideTorrent
  onAdd(url: string, later: boolean): Promise<AddResult>
  /** Adds the quality chosen from an offer. */
  onAddVideo(offerId: number, format: string, later: boolean): Promise<AddResult>
  /** Adds the files chosen from a torrent's offer. */
  onAddTorrent(offerId: number, files: number[], later: boolean): Promise<AddResult>
  /** Lets the owner pick a torrent file. null when none was picked. */
  onPickTorrent(): Promise<AddResult | null>
  /** Ends the search for a magnet link's torrent. */
  onStopLook(): void
  onClose(): void
}

/** What the dialog waits for: word about an address, a magnet link's torrent, or another answer. */
type Waiting = 'address' | 'magnet' | 'other'

/** Why the last request came to nothing. Each refusal is a new one, also with the same words. */
interface Refusal {
  text: string
  /** The address or the magnet link in the field is what was refused. */
  ofAddress: boolean
}

function isMagnet(text: string): boolean {
  return /^magnet:/i.test(text.trim())
}

function numbersOf(torrent: TorrentOffer | null): ReadonlySet<number> {
  return new Set(torrent?.files.map((file) => file.n))
}

export function AddUrlDialog({
  schedule,
  start,
  onAdd,
  onAddVideo,
  onAddTorrent,
  onPickTorrent,
  onStopLook,
  onClose
}: Props): React.JSX.Element {
  const startOffer = start && 'offer' in start ? start.offer : null
  const startLink = start && 'magnet' in start ? start.magnet : null
  const fieldId = useId()
  const messageId = useId()
  const laterHintId = useId()
  const [url, setUrl] = useState(startLink ?? '')
  const [later, setLater] = useState(false)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [waiting, setWaiting] = useState<Waiting | null>(startLink === null ? null : 'magnet')
  // Set when the address offered a video: the dialog is then on its second step.
  const [offer, setOffer] = useState<VideoOffer | null>(null)
  const [chosen, setChosen] = useState(0)
  // Set when there is a torrent to choose files from: the dialog is then on its third step.
  const [torrent, setTorrent] = useState<TorrentOffer | null>(startOffer)
  /** The numbers of the ticked files. */
  const [ticked, setTicked] = useState(() => numbersOf(startOffer))
  const field = useRef<HTMLInputElement>(null)
  /** Where the keyboard starts in a later step: the chosen quality, or the box for all files. */
  const firstChoice = useRef<HTMLInputElement>(null)
  /** False once the dialog has gone. An answer that comes after that is not for the next one. */
  const here = useRef(false)
  const startLinkAdded = useRef(false)
  const step = offer ?? torrent

  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  // A later step opens with the keyboard on its first choice.
  useEffect(() => {
    if (step) focusUnlessCovered(firstChoice.current)
  }, [step])

  // "All files" is mixed while some are ticked. That is no attribute: it is set on the box itself.
  useEffect(() => {
    if (!torrent || !firstChoice.current) return
    firstChoice.current.indeterminate = ticked.size > 0 && ticked.size < torrent.files.length
  }, [torrent, ticked])

  // After a refusal the keyboard is where the owner can change something: the address or the choice.
  useEffect(() => {
    if (refusal) focusUnlessCovered((step ? firstChoice : field).current)
  }, [refusal, step])

  /** Sends a request, waits for the answer and does what it says. */
  async function follow(what: Waiting, request: () => Promise<AddResult | null>): Promise<void> {
    setWaiting(what)
    setRefusal(null)
    let result: AddResult | null
    try {
      result = await request()
    } catch {
      result = { ok: false, message: 'Could not add the download' }
    }
    if (!here.current) return
    if (result?.ok) return onClose()
    setWaiting(null)
    // No torrent file was picked: the dialog stays on the address.
    if (result === null) return
    if (result.video) {
      setOffer(result.video)
      setChosen(result.video.preferred)
    } else if (result.torrent) {
      setTorrent(result.torrent)
      setTicked(numbersOf(result.torrent))
    } else {
      // The dialog stays open on its step, with the reason under the field or the list.
      setRefusal({ text: result.message, ofAddress: what !== 'other' })
    }
  }

  const addStartLink = useEffectEvent((): void => {
    if (startLink !== null) void follow('magnet', () => onAdd(startLink, false))
  })

  // A magnet link from outside is added at once. Strict mode runs this twice, and it is added once.
  useEffect(() => {
    if (startLinkAdded.current) return
    startLinkAdded.current = true
    addStartLink()
  }, [])

  function submit(e: React.FormEvent): void {
    e.preventDefault()
    if (waiting) return
    void follow(isMagnet(url) ? 'magnet' : 'address', () => onAdd(url, later))
  }

  function pickTorrent(): void {
    if (waiting) return
    void follow('other', onPickTorrent)
  }

  function downloadVideo(e: React.FormEvent): void {
    e.preventDefault()
    if (waiting || !offer) return
    void follow('other', () => onAddVideo(offer.id, offer.choices[chosen].format, later))
  }

  function downloadFiles(): void {
    if (waiting || !torrent) return
    const files = torrent.files.filter((file) => ticked.has(file.n)).map((file) => file.n)
    if (files.length === 0) {
      setRefusal({ text: 'Choose at least one file', ofAddress: false })
      return
    }
    void follow('other', () => onAddTorrent(torrent.id, files, later))
  }

  function back(): void {
    if (waiting) return
    setOffer(null)
    setTorrent(null)
    setRefusal(null)
  }

  /** Cancel, Escape and a click outside. A search has nobody left who waits for it. */
  function leave(): void {
    if (waiting === 'magnet') onStopLook()
    onClose()
  }

  const tick = useCallback((n: number): void => {
    setTicked((now) => {
      const next = new Set(now)
      if (!next.delete(n)) next.add(n)
      return next
    })
    // What was said about the last choice does not hold for this one.
    setRefusal(null)
  }, [])

  function tickAll(all: boolean): void {
    setTicked(numbersOf(all ? torrent : null))
    setRefusal(null)
  }

  const laterTick = (
    <>
      <label className="check dialog-check">
        <input
          type="checkbox"
          checked={later}
          onChange={(e) => setLater(e.target.checked)}
          aria-describedby={laterHintId}
        />
        Download later
      </label>
      <p id={laterHintId} className="check-hint">
        {schedule
          ? `It runs in the hours of the schedule, from ${schedule.start} to ${schedule.stop}.`
          : 'The schedule is off, so it waits until you resume it.'}
      </p>
    </>
  )

  if (step) {
    const title = offer ? offer.title : torrent?.name
    return (
      <Modal title="Add a download" onCancel={leave}>
        {/* Enter on a tick box sends a form. A torrent starts only when Download itself is pressed:
            its dialog can open by itself, and get an Enter that was meant for something else. */}
        <form onSubmit={offer ? downloadVideo : (e) => e.preventDefault()}>
          <p className="offer-title" title={title}>
            {title}
          </p>
          {offer && (
            <div role="radiogroup" aria-label="Quality" className="quality-list">
              {offer.choices.map((choice, index) => (
                <label key={choice.format} className="check quality-row">
                  <input
                    ref={index === chosen ? firstChoice : undefined}
                    type="radio"
                    name="quality"
                    checked={index === chosen}
                    onChange={() => setChosen(index)}
                  />
                  {choiceLine(choice)}
                </label>
              ))}
            </div>
          )}
          {torrent && (
            <TorrentFiles
              files={torrent.files}
              ticked={ticked}
              allBox={firstChoice}
              onTick={tick}
              onTickAll={tickAll}
            />
          )}
          {refusal && (
            <p role="alert" className="field-error">
              {refusal.text}
            </p>
          )}
          {laterTick}
          <div className="dialog-actions">
            {/* Not "disabled" while busy: a disabled button drops the keyboard out of the dialog. */}
            <button
              type="button"
              className="button"
              onClick={back}
              aria-disabled={waiting !== null}
            >
              Back
            </button>
            <button
              type={offer ? 'submit' : 'button'}
              className="button strong"
              onClick={offer ? undefined : downloadFiles}
              aria-disabled={waiting !== null}
            >
              Download
            </button>
          </div>
        </form>
      </Modal>
    )
  }

  return (
    <Modal title="Add a download" onCancel={leave}>
      <form onSubmit={submit}>
        <label className="field-label" htmlFor={fieldId}>
          Web address or magnet link
        </label>
        <input
          ref={field}
          id={fieldId}
          className="field"
          type="text"
          inputMode="url"
          autoFocus
          spellCheck={false}
          autoComplete="off"
          placeholder="https://example.com/file.zip"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={refusal?.ofAddress ?? false}
          aria-describedby={refusal ? messageId : undefined}
        />
        {refusal && (
          <p id={messageId} role="alert" className="field-error">
            {refusal.text}
          </p>
        )}
        {/* Not "disabled" while busy: a disabled button drops the keyboard out of the dialog. */}
        <button
          type="button"
          className="button open-torrent"
          onClick={pickTorrent}
          aria-disabled={waiting !== null}
        >
          Open a .torrent file
        </button>
        {laterTick}
        {(waiting === 'address' || waiting === 'magnet') && (
          <p role="status" className="check-hint dialog-status">
            {waiting === 'magnet' ? 'Looking for the torrent…' : 'Checking the address…'}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={leave}>
            Cancel
          </button>
          <button type="submit" className="button strong" aria-disabled={waiting !== null}>
            Add
          </button>
        </div>
      </form>
    </Modal>
  )
}

type TorrentFile = TorrentOffer['files'][number]

interface TorrentFilesProps {
  files: TorrentFile[]
  /** The numbers of the ticked ones. */
  ticked: ReadonlySet<number>
  /** Gets the tick box "All files". */
  allBox: React.RefObject<HTMLInputElement | null>
  onTick(n: number): void
  onTickAll(all: boolean): void
}

/** A torrent's files with a tick box each, one for all of them, and a line that counts them. */
function TorrentFiles({
  files,
  ticked,
  allBox,
  onTick,
  onTickAll
}: TorrentFilesProps): React.JSX.Element {
  const listId = useId()
  const chosen = files.filter((file) => ticked.has(file.n))
  const bytes = chosen.reduce((sum, file) => sum + file.bytes, 0)

  return (
    <>
      <div className="files">
        <label className="check file-row all-files">
          <input
            ref={allBox}
            type="checkbox"
            checked={chosen.length === files.length}
            onChange={(e) => onTickAll(e.target.checked)}
          />
          All files
        </label>
        <div role="group" aria-label="Files" className="file-list">
          {files.map((file) => (
            <FileRow
              key={file.n}
              file={file}
              sizeId={`${listId}-${file.n}`}
              ticked={ticked.has(file.n)}
              onTick={onTick}
            />
          ))}
        </div>
      </div>
      <p className="files-count">
        {`${chosen.length} of ${files.length} files${SEPARATOR}${formatBytes(bytes)}`}
      </p>
    </>
  )
}

interface FileRowProps {
  file: TorrentFile
  sizeId: string
  ticked: boolean
  onTick(n: number): void
}

/** One file. A list can hold thousands, so a tick draws only its own row again. */
const FileRow = memo(function FileRow({
  file,
  sizeId,
  ticked,
  onTick
}: FileRowProps): React.JSX.Element {
  return (
    <label className="check file-row">
      <input
        type="checkbox"
        aria-label={file.path}
        aria-describedby={sizeId}
        checked={ticked}
        onChange={() => onTick(file.n)}
      />
      <span className="file-path" title={file.path}>
        {file.path}
      </span>
      <span id={sizeId} className="file-size">
        {formatBytes(file.bytes)}
      </span>
    </label>
  )
})
