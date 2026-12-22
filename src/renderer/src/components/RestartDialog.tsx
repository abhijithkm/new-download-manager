import { Modal } from './Modal'

interface Props {
  fileName: string
  /** true when the download is done: the whole file goes, not a part of one. */
  finished: boolean
  onConfirm(): void
  onClose(): void
}

/** Restart deletes what was downloaded, so it asks first. */
export function RestartDialog({
  fileName,
  finished,
  onConfirm,
  onClose
}: Props): React.JSX.Element {
  return (
    <Modal title="Restart this download?" onCancel={onClose}>
      <p className="dialog-text">
        {finished
          ? `${fileName} is deleted from disk and downloaded again from zero.`
          : `The part of ${fileName} downloaded so far is deleted and the download starts again from zero.`}
      </p>
      <div className="dialog-actions">
        <button type="button" className="button" autoFocus onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button danger" onClick={onConfirm}>
          Restart
        </button>
      </div>
    </Modal>
  )
}
