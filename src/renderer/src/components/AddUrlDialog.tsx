import { useId, useState } from 'react'
import type { AddResult } from '../../../shared/types'
import { Modal } from './Modal'

interface Props {
  /** The schedule's hours (HH:MM) when the schedule is on, else null. */
  schedule: { start: string; stop: string } | null
  onAdd(url: string, later: boolean): Promise<AddResult>
  onClose(): void
}

export function AddUrlDialog({ schedule, onAdd, onClose }: Props): React.JSX.Element {
  const fieldId = useId()
  const messageId = useId()
  const laterHintId = useId()
  const [url, setUrl] = useState('')
  const [later, setLater] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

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
    // The dialog stays open, with the reason under the field.
    setMessage(result.message)
    setBusy(false)
  }

  return (
    <Modal title="Add a download" onCancel={onClose}>
      <form onSubmit={submit}>
        <label className="field-label" htmlFor={fieldId}>
          Web address
        </label>
        <input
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
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button strong" disabled={busy}>
            Add
          </button>
        </div>
      </form>
    </Modal>
  )
}
