import { useState } from 'react'
import { Modal } from './Modal'

interface Props {
  /** How many downloads are about to be deleted. */
  count: number
  onConfirm(deleteFiles: boolean): void
  onClose(): void
}

export function DeleteDialog({ count, onConfirm, onClose }: Props): React.JSX.Element {
  const [deleteFiles, setDeleteFiles] = useState(false)
  const title = count === 1 ? 'Delete 1 download?' : `Delete ${count} downloads?`

  return (
    <Modal title={title} onCancel={onClose}>
      <p className="dialog-text">
        {count === 1
          ? 'It is removed from the list. Its file stays on disk unless you tick the box.'
          : 'They are removed from the list. Their files stay on disk unless you tick the box.'}
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={deleteFiles}
          onChange={(e) => setDeleteFiles(e.target.checked)}
        />
        Also delete the file from disk
      </label>
      <div className="dialog-actions">
        <button type="button" className="button" autoFocus onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button danger" onClick={() => onConfirm(deleteFiles)}>
          Delete
        </button>
      </div>
    </Modal>
  )
}
