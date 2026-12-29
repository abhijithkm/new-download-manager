import { useLayoutEffect, useState } from 'react'
import type { Settings, StartBehaviour, UpdateStatus } from '../../../../shared/types'
import { reasonOf } from '../../lib/reason'
import { Modal } from '../Modal'
import { ChoiceLine, SwitchLine, ThemeLine } from './controls'
import { Section, type SectionState } from './Section'

const START_CHOICES: { value: StartBehaviour; label: string }[] = [
  { value: 'show', label: 'Show window' },
  { value: 'minimized', label: 'Minimized' },
  { value: 'tray', label: 'Minimize to system tray' }
]

/** One line for what the updater knows. */
function updateLine(update: UpdateStatus, automatic: boolean): string {
  const installed = `Version ${update.currentVersion} is installed.`
  switch (update.state) {
    case 'off':
      return `Version ${update.currentVersion}. ${update.message ?? 'Updates work in the installed app'}.`
    case 'idle':
      return update.checkedAt ? `${installed} No newer version found.` : installed
    case 'checking':
      return `${installed} Checking for a newer version…`
    case 'available':
      return `Version ${update.newVersion} is available. ${installed}`
    case 'downloading':
      return `Downloading version ${update.newVersion}: ${update.percent ?? 0}%`
    case 'ready':
      return automatic
        ? `Version ${update.newVersion} is ready. It is installed when you quit the app, or right away with "Restart and update".`
        : `Version ${update.newVersion} is ready. "Restart and update" installs it.`
    case 'failed':
      return `${installed} ${update.message ?? 'Could not check for updates'}.`
  }
}

interface Props extends SectionState {
  settings: Settings
  update: UpdateStatus
  /** How many downloads are running: "Restart and update" pauses them. */
  active: number
  onChange(patch: Partial<Settings>): Promise<void>
  /** Told when the question "Restart and update?" opens, and when it has gone. */
  onQuestion(open: boolean): void
}

/** What is about the app itself and not about a download. */
export function AppSection({
  settings,
  update,
  active,
  onChange,
  onQuestion,
  ...state
}: Props): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const busy = ['off', 'checking', 'downloading', 'ready'].includes(update.state)

  // The question goes with its section. Out of sight it would hold back every other dialog.
  if (asking && !state.open) setAsking(false)

  // It has also gone when the screen is left with it. A layout effect tells it before anything
  // else can happen, so no other dialog opens in between.
  useLayoutEffect(() => {
    if (!asking) return
    onQuestion(true)
    return () => onQuestion(false)
  }, [asking, onQuestion])

  function run(work: () => Promise<void>): void {
    setProblem(null)
    work().catch((err: unknown) => setProblem(reasonOf(err)))
  }

  function install(): void {
    setAsking(false)
    run(() => window.api.installUpdate())
  }

  return (
    <Section title="App" {...state}>
      <ThemeLine value={settings.theme} onSave={(theme) => onChange({ theme })} />
      <ChoiceLine
        label="When a download starts"
        hint="For downloads that start from outside this window. In the two quiet modes a Windows notification says that the download started. Switch these notifications off in Notifications."
        value={settings.whenDownloadStarts}
        choices={START_CHOICES}
        onSave={(whenDownloadStarts) => onChange({ whenDownloadStarts })}
      />
      <SwitchLine
        label="Start with Windows"
        hint={
          update.state === 'off'
            ? 'Starts in the tray, without a window. Works in the installed app.'
            : 'Starts in the tray, without a window.'
        }
        checked={settings.startWithWindows}
        onSave={(on) => onChange({ startWithWindows: on })}
      />

      <h3>Updates</h3>
      <p className="section-text">New versions come from the app&apos;s releases on GitHub.</p>
      <div className="line">
        <div className="line-text">
          <p className="line-name" role="status">
            {updateLine(update, settings.autoUpdate)}
          </p>
          {update.state === 'downloading' && (
            <div
              role="progressbar"
              aria-label="Update download"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={update.percent ?? 0}
              className="progress running"
            >
              <div className="progress-fill" style={{ width: `${update.percent ?? 0}%` }} />
            </div>
          )}
          {problem && (
            <p role="alert" className="field-error">
              {problem}
            </p>
          )}
        </div>
        <div className="line-actions">
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => run(() => window.api.checkForUpdates())}
          >
            Check now
          </button>
          {update.state === 'available' && (
            <button
              type="button"
              className="button strong"
              onClick={() => run(() => window.api.downloadUpdate())}
            >
              Download
            </button>
          )}
          {update.state === 'ready' && (
            <button
              type="button"
              className="button strong"
              onClick={() => (active > 0 ? setAsking(true) : install())}
            >
              Restart and update
            </button>
          )}
        </div>
      </div>
      <SwitchLine
        label="Update automatically"
        hint="Checks now and then, downloads a new version in the background and installs it when you quit the app. It never restarts the app by itself."
        checked={settings.autoUpdate}
        onSave={(on) => onChange({ autoUpdate: on })}
      />

      {asking && (
        <Modal title="Restart and update?" onCancel={() => setAsking(false)}>
          <p className="dialog-text">
            {active === 1
              ? '1 download is running. It pauses now and continues after the restart.'
              : `${active} downloads are running. They pause now and continue after the restart.`}
          </p>
          <div className="dialog-actions">
            <button type="button" className="button" autoFocus onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button type="button" className="button strong" onClick={install}>
              Restart and update
            </button>
          </div>
        </Modal>
      )}
    </Section>
  )
}
