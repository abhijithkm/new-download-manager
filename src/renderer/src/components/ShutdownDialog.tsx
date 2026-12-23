import { Modal } from './Modal'

interface Props {
  secondsLeft: number
  /** Stops the countdown. The option in Settings stays on. */
  onCancel(): void
}

/** "Shut down when done" is about to fire. Every way out of this dialog cancels the shut-down. */
export function ShutdownDialog({ secondsLeft, onCancel }: Props): React.JSX.Element {
  return (
    <Modal title="Downloads are done" onCancel={onCancel}>
      {/* A timer is not read out each second by a screen reader. */}
      <p className="dialog-text countdown" role="timer">
        Windows shuts down in {secondsLeft} {secondsLeft === 1 ? 'second' : 'seconds'}
      </p>
      <p className="dialog-text">
        Cancel keeps the PC on. &quot;Shut down when done&quot; stays switched on in Settings.
      </p>
      <div className="dialog-actions">
        <button type="button" className="button strong" autoFocus onClick={onCancel}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}
