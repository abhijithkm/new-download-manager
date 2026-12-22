import { ArrowDownToLine, Plus } from 'lucide-react'

interface Props {
  /** How many downloads are running. */
  active: number
  onAdd(): void
}

export function Header({ active, onAdd }: Props): React.JSX.Element {
  return (
    <header className="header">
      <div className="app-icon" aria-hidden="true">
        <ArrowDownToLine size={22} />
      </div>
      <div>
        <h1>Download manager</h1>
        <p className="status-line">{active > 0 ? `${active} active` : 'Idle'}</p>
      </div>
      <button type="button" className="button primary" onClick={onAdd}>
        <Plus size={16} aria-hidden="true" />
        Add URL
      </button>
    </header>
  )
}
