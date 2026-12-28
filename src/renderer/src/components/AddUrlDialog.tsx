import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import type {
  AddResult,
  Category,
  OutsideTorrent,
  TorrentOffer,
  VideoOffer
} from '../../../shared/types'
import { choiceLine } from '../lib/format'
import { focusUnlessCovered } from '../lib/openDialogs'
import { reasonOf } from '../lib/reason'
import { Modal } from './Modal'
import { SaveTo } from './SaveTo'
import { TorrentFiles } from './TorrentFiles'

interface Props {
  /** The schedule's hours (HH:MM) when the schedule is on, else null. */
  schedule: { start: string; stop: string } | null
  /** A torrent that arrived from outside the window: the dialog opens with it. */
  start?: OutsideTorrent
  /** Where a video goes by its type. */
  videoCategory: Category
  /** folder: chosen for this download alone. Without it the folder for its type. */
  onAdd(url: string, later: boolean, folder?: string): Promise<AddResult>
  /** Adds the quality chosen from an offer. */
  onAddVideo(offerId: number, format: string, later: boolean, folder?: string): Promise<AddResult>
  /** Adds the files chosen from a torrent's offer. */
  onAddTorrent(
    offerId: number,
    files: number[],
    later: boolean,
    folder?: string
  ): Promise<AddResult>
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
  /** What was refused: the address or magnet link in the field, the folder, or something else. */
  of: 'address' | 'folder' | 'other'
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
  videoCategory,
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
  /** The folder typed or picked for this download. null while the field was left as it is. */
  const [folder, setFolder] = useState<string | null>(null)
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
  const folderField = useRef<HTMLInputElement>(null)
  /** Where the keyboard starts in a later step: the chosen quality, or the box for all files. */
  const firstChoice = useRef<HTMLInputElement>(null)
  /** False once the dialog has gone. An answer that comes after that is not for the next one. */
  const here = useRef(false)
  const startLinkAdded = useRef(false)
  const step = offer ?? torrent
  /** Where the download goes by its type. An address says nothing of its type before it is asked. */
  const category = offer ? videoCategory : torrent ? 'torrents' : null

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

  // After a refusal the keyboard is where the owner can change something: the folder, the address
  // or the choice.
  useEffect(() => {
    if (!refusal) return
    const where = refusal.of === 'folder' ? folderField : step ? firstChoice : field
    focusUnlessCovered(where.current)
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
    // The next step names the folder for its type, unless there is another by now.
    if (result.video || result.torrent) setFolder((now) => (now?.trim() ? now : null))
    if (result.video) {
      setOffer(result.video)
      setChosen(result.video.preferred)
    } else if (result.torrent) {
      setTorrent(result.torrent)
      setTicked(numbersOf(result.torrent))
    } else {
      // The dialog stays open on its step, with the reason under the field or the list.
      setRefusal({ text: result.message, of: what === 'other' ? 'other' : 'address' })
    }
  }

  /** Adds something, to the folder in the field when there is one. First that one is looked at. */
  async function addTo(
    what: Waiting,
    add: (folder: string | undefined) => Promise<AddResult>
  ): Promise<void> {
    const given = folder?.trim() || null
    if (given !== null || category !== null) {
      setWaiting(what)
      setRefusal(null)
      const info = await window.api.folderInfo(given, category ?? 'other').catch(() => null)
      if (!here.current) return
      if (info?.problem) {
        setWaiting(null)
        setRefusal({ text: info.problem, of: 'folder' })
        return
      }
    }
    await follow(what, () => add(given ?? undefined))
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
    void addTo(isMagnet(url) ? 'magnet' : 'address', (to) => onAdd(url, later, to))
  }

  function pickTorrent(): void {
    if (waiting) return
    void follow('other', onPickTorrent)
  }

  function downloadVideo(e: React.FormEvent): void {
    e.preventDefault()
    if (waiting || !offer) return
    void addTo('other', (to) => onAddVideo(offer.id, offer.choices[chosen].format, later, to))
  }

  function downloadFiles(): void {
    if (waiting || !torrent) return
    const files = torrent.files.filter((file) => ticked.has(file.n)).map((file) => file.n)
    if (files.length === 0) {
      setRefusal({ text: 'Choose at least one file', of: 'other' })
      return
    }
    void addTo('other', (to) => onAddTorrent(torrent.id, files, later, to))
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

  const tick = useCallback((numbers: number[], on: boolean): void => {
    setTicked((now) => {
      const next = new Set(now)
      for (const n of numbers) {
        if (on) next.add(n)
        else next.delete(n)
      }
      return next
    })
    // What was said about the last choice does not hold for this one.
    setRefusal(null)
  }, [])

  /** What the chosen quality or files need on the disk. null when that is not known. */
  function needed(): number | null {
    if (offer) return offer.choices[chosen].totalBytes
    if (!torrent) return null
    return torrent.files.reduce((sum, file) => sum + (ticked.has(file.n) ? file.bytes : 0), 0)
  }

  const saveTo = (
    <SaveTo
      folder={folder}
      category={category}
      needs={needed()}
      refusal={refusal?.of === 'folder' ? refusal.text : null}
      busy={waiting !== null}
      fieldRef={folderField}
      onChange={(next) => {
        setFolder(next)
        setRefusal((now) => (now?.of === 'folder' ? null : now))
      }}
      onPickFailed={(err) => setRefusal({ text: reasonOf(err), of: 'folder' })}
    />
  )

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
      <Modal title="Add a download" wide onCancel={leave}>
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
          {saveTo}
          {torrent && (
            <TorrentFiles
              key={torrent.id}
              files={torrent.files}
              ticked={ticked}
              allBox={firstChoice}
              onTick={tick}
            />
          )}
          {refusal && refusal.of !== 'folder' && (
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
    <Modal title="Add a download" wide onCancel={leave}>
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
          aria-invalid={refusal?.of === 'address'}
          aria-describedby={refusal && refusal.of !== 'folder' ? messageId : undefined}
        />
        {refusal && refusal.of !== 'folder' && (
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
        {saveTo}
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
