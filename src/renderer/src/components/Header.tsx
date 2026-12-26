import { ArrowLeft, Plus, Settings as SettingsIcon } from 'lucide-react'

/** The app's mark: two chevrons running down to a line. The app icon (build/icon.svg) shows the same. */
function AppMark(): React.JSX.Element {
  return (
    <svg
      width="26"
      height="26"
      viewBox="192 192 640 640"
      fill="none"
      stroke="currentColor"
      strokeWidth="96"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M336 260l176 176 176-176" opacity="0.6" />
      <path d="M336 444l176 176 176-176" />
      <path d="M320 764h384" />
    </svg>
  )
}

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
      <div className="app-icon" aria-hidden="true">
        <AppMark />
      </div>
      <div>
        <h1>{inSettings ? 'Settings' : 'Download manager'}</h1>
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
