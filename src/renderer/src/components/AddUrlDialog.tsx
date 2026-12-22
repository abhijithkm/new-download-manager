import { useId, useState } from 'react'
import type { AddResult } from '../../../shared/types'
import { Modal } from './Modal'

interface Props {
  onAdd(url: string): Promise<AddResult>
  onClose(): void
}

export function AddUrlDialog({ onAdd, onClose }: Props): React.JSX.Element {
  const fieldId = useId()
  const messageId = useId()
  const [url, setUrl] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage(null)
    let result: AddResult
    try {
      result = await onAdd(url)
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
