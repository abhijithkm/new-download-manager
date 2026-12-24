import { useEffect, useId, useRef, useState } from 'react'
import type { AddResult, VideoOffer } from '../../../shared/types'
import { choiceLine } from '../lib/format'
import { focusUnlessCovered } from '../lib/openDialogs'
import { Modal } from './Modal'

interface Props {
  /** The schedule's hours (HH:MM) when the schedule is on, else null. */
  schedule: { start: string; stop: string } | null
  onAdd(url: string, later: boolean): Promise<AddResult>
  /** Adds the quality chosen from an offer. */
  onAddVideo(offerId: number, format: string, later: boolean): Promise<AddResult>
  onClose(): void
}

export function AddUrlDialog({ schedule, onAdd, onAddVideo, onClose }: Props): React.JSX.Element {
  const fieldId = useId()
  const messageId = useId()
  const laterHintId = useId()
  const [url, setUrl] = useState('')
  const [later, setLater] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Set when the address offered a video: the dialog is then on its second step.
  const [offer, setOffer] = useState<VideoOffer | null>(null)
  const [chosen, setChosen] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  const chosenRadio = useRef<HTMLInputElement>(null)

  // The second step opens with the keyboard on the quality chosen first.
  useEffect(() => {
    if (offer) focusUnlessCovered(chosenRadio.current)
  }, [offer])

  // After a refusal the keyboard is where the owner can change something: the address, or the quality.
  useEffect(() => {
    if (message !== null) focusUnlessCovered((offer ? chosenRadio : field).current)
  }, [message, offer])

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage(null)
    let result: AddResult
    try {
      result = await onAdd(url, later)
    } catch {
      result = { ok: false, message: 'Could not add the download' }
    }
    if (result.ok) {
      onClose()
      return
    }
    if (result.video) {
      setOffer(result.video)
      setChosen(result.video.preferred)
      setBusy(false)
      return
    }
    // The dialog stays open, with the reason under the field.
    setMessage(result.message)
    setBusy(false)
  }

  async function download(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (busy || !offer) return
    setBusy(true)
    setMessage(null)
    let result: AddResult
    try {
      result = await onAddVideo(offer.id, offer.choices[chosen].format, later)
    } catch {
      result = { ok: false, message: 'Could not add the download' }
    }
    if (result.ok) {
      onClose()
      return
    }
    // The list stays, with the reason under it.
    setMessage(result.message)
    setBusy(false)
  }

  function back(): void {
    if (busy) return
    setOffer(null)
    setMessage(null)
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

  if (offer) {
    return (
      <Modal title="Add a download" onCancel={onClose}>
        <form onSubmit={download}>
          <p className="video-title" title={offer.title}>
            {offer.title}
          </p>
          <div role="radiogroup" aria-label="Quality" className="quality-list">
            {offer.choices.map((choice, index) => (
              <label key={choice.format} className="check quality-row">
                <input
                  ref={index === chosen ? chosenRadio : undefined}
                  type="radio"
                  name="quality"
                  checked={index === chosen}
                  onChange={() => setChosen(index)}
                />
                {choiceLine(choice)}
              </label>
            ))}
          </div>
          {message && (
            <p role="alert" className="field-error">
              {message}
            </p>
          )}
          {laterTick}
          <div className="dialog-actions">
            {/* Not "disabled" while busy: a disabled button drops the keyboard out of the dialog. */}
            <button type="button" className="button" onClick={back} aria-disabled={busy}>
              Back
            </button>
            <button type="submit" className="button strong" aria-disabled={busy}>
              Download
            </button>
          </div>
        </form>
      </Modal>
    )
  }

  return (
    <Modal title="Add a download" onCancel={onClose}>
      <form onSubmit={submit}>
        <label className="field-label" htmlFor={fieldId}>
          Web address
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
          aria-invalid={message !== null}
          aria-describedby={message ? messageId : undefined}
        />
        {message && (
          <p id={messageId} role="alert" className="field-error">
            {message}
          </p>
        )}
        {laterTick}
        {busy && (
          <p role="status" className="check-hint dialog-status">
            Checking the address…
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          {/* Not "disabled" while busy: a disabled button drops the keyboard out of the dialog. */}
          <button type="submit" className="button strong" aria-disabled={busy}>
            Add
          </button>
        </div>
      </form>
    </Modal>
  )
}
