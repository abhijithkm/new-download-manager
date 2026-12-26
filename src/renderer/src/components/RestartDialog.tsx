import { Modal } from './Modal'

interface Props {
  fileName: string
  /** true when the download is done: the whole file goes, not a part of one. */
  finished: boolean
  /** A torrent can have several files. Those go, and not whatever else is in its folder. */
  isTorrent: boolean
  onConfirm(): void
  onClose(): void
}

/** Restart deletes what was downloaded, so it asks first. */
export function RestartDialog({
  fileName,
  finished,
  isTorrent,
  onConfirm,
  onClose
}: Props): React.JSX.Element {
  const whole = isTorrent ? `The files of ${fileName} are` : `${fileName} is`
  return (
    <Modal title="Restart this download?" onCancel={onClose}>
      <p className="dialog-text">
        {finished
          ? `${whole} deleted from disk and downloaded again from zero.`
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
