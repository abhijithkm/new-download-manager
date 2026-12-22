import { ListX, Pause, Play, Trash2 } from 'lucide-react'

interface Props {
  hasSelection: boolean
  hasFinished: boolean
  onResume(): void
  onPause(): void
  onDelete(): void
  onClearFinished(): void
}

export function Toolbar(props: Props): React.JSX.Element {
  const { hasSelection, hasFinished, onResume, onPause, onDelete, onClearFinished } = props
  return (
    <div className="toolbar" role="toolbar" aria-label="Download actions">
      <button type="button" className="button" disabled={!hasSelection} onClick={onResume}>
        <Play size={15} aria-hidden="true" />
        Resume
      </button>
      <button type="button" className="button" disabled={!hasSelection} onClick={onPause}>
        <Pause size={15} aria-hidden="true" />
        Pause
      </button>
      <button type="button" className="button" disabled={!hasSelection} onClick={onDelete}>
        <Trash2 size={15} aria-hidden="true" />
        Delete
      </button>
      <span className="spacer" />
      <button type="button" className="button" disabled={!hasFinished} onClick={onClearFinished}>
        <ListX size={15} aria-hidden="true" />
        Clear finished
      </button>
    </div>
  )
}
