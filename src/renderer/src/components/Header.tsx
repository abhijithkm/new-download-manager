import { ArrowLeft, Plus, Settings as SettingsIcon } from 'lucide-react'
import icon from '../../../../build/icon.svg'
import { APP_NAME } from '../../../shared/name'

interface Props {
  /** How many downloads are running. */
  active: number
  /** Short notes on what is switched on, such as "limit on". */
  tags: string[]
  /** false until the settings have arrived. */
  settingsReady: boolean
  /** Whether Settings is open. Then the header names it, and leads back. */
  inSettings: boolean
  onAdd(): void
  onSettings(): void
  onBack(): void
}

export function Header({
  active,
  tags,
  settingsReady,
  inSettings,
  onAdd,
  onSettings,
  onBack
}: Props): React.JSX.Element {
  /** The way in and the way back are one button. The second click of a double click is not for it. */
  function change(e: React.MouseEvent): void {
    if (e.detail > 1) return
    if (inSettings) onBack()
    else onSettings()
  }

  return (
    <header className="header">
      <img className="app-icon" src={icon} alt="" width="46" height="46" draggable={false} />
      <div>
        <h1>{inSettings ? 'Settings' : APP_NAME}</h1>
        <div className="status-row">
          <p className="status-line">
            {inSettings ? 'Changes are saved at once' : active > 0 ? `${active} active` : 'Idle'}
          </p>
          {!inSettings && tags.length > 0 && (
            <ul className="tags" aria-label="Switched on">
              {tags.map((tag) => (
                <li className="tag" key={tag}>
                  {tag}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="header-actions">
        <button type="button" className="button" disabled={!settingsReady} onClick={change}>
          {inSettings ? (
            <ArrowLeft size={16} aria-hidden="true" />
          ) : (
            <SettingsIcon size={16} aria-hidden="true" />
          )}
          {inSettings ? 'Downloads' : 'Settings'}
        </button>
        <button type="button" className="button primary" onClick={onAdd}>
          <Plus size={16} aria-hidden="true" />
          Add URL
        </button>
      </div>
    </header>
  )
}
