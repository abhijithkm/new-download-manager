import { useState } from 'react'
import { Modal } from './Modal'

interface Props {
  /** How many downloads are about to be deleted. */
  count: number
  /** One of them is a torrent, which can have several files. */
  hasTorrent: boolean
  onConfirm(deleteFiles: boolean): void
  onClose(): void
}

export function DeleteDialog({ count, hasTorrent, onConfirm, onClose }: Props): React.JSX.Element {
  const [deleteFiles, setDeleteFiles] = useState(false)
  const title = count === 1 ? 'Delete 1 download?' : `Delete ${count} downloads?`

  return (
    <Modal title={title} onCancel={onClose}>
      <p className="dialog-text">
        {count > 1
          ? 'They are removed from the list. Their files stay on disk unless you tick the box.'
          : hasTorrent
            ? 'It is removed from the list. Its files stay on disk unless you tick the box.'
            : 'It is removed from the list. Its file stays on disk unless you tick the box.'}
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={deleteFiles}
          onChange={(e) => setDeleteFiles(e.target.checked)}
        />
        {hasTorrent ? 'Also delete the files from disk' : 'Also delete the file from disk'}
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
