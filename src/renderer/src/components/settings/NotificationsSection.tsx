import { useId, useState } from 'react'
import type { Settings } from '../../../../shared/types'
import { reasonOf } from '../../lib/reason'
import { Line, SectionSwitch, SwitchLine } from './controls'
import { Section, type SectionState } from './Section'

interface Props extends SectionState {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

/** When Windows tells the user something, and how. */
export function NotificationsSection({ settings, onChange, ...state }: Props): React.JSX.Element {
  const nameId = useId()
  const hintId = useId()
  const errorId = useId()
  /** Why the test, or the Windows settings, did not open. */
  const [problem, setProblem] = useState<string | null>(null)

  function run(work: () => Promise<void>): void {
    setProblem(null)
    work().catch((err: unknown) => setProblem(reasonOf(err)))
  }

  return (
    <Section
      title="Notifications"
      toggle={
        <SectionSwitch
          label="Show notifications"
          hint="Off: the app never shows one."
          checked={settings.notifyOn}
          onSave={(on) => onChange({ notifyOn: on })}
        />
      }
      {...state}
    >
      {/* Disabled as a whole while the switch above is off: the switches below keep what they were. */}
      <fieldset className="section-body" disabled={!settings.notifyOn}>
        <h3>Tell me when</h3>
        <SwitchLine
          label="A download finishes"
          hint="Click one to see its file in its folder. Not shown while the app's window is in front."
          checked={settings.notifyDone}
          onSave={(on) => onChange({ notifyDone: on })}
        />
        <SwitchLine
          label="A download fails"
          hint="Says why. Click it to open the app. Not shown while the app's window is in front."
          checked={settings.notifyFailed}
          onSave={(on) => onChange({ notifyFailed: on })}
        />
        <SwitchLine
          label="A download starts from the browser"
          hint='Only when "When a download starts" in App keeps the window in the background.'
          checked={settings.notifyStarted}
          onSave={(on) => onChange({ notifyStarted: on })}
        />
        <SwitchLine
          label="A link or torrent could not be added"
          checked={settings.notifyRefused}
          onSave={(on) => onChange({ notifyRefused: on })}
        />
        <SwitchLine
          label="A new version is ready"
          checked={settings.notifyUpdate}
          onSave={(on) => onChange({ notifyUpdate: on })}
        />

        <h3>How</h3>
        <SwitchLine
          label="Play a sound"
          checked={settings.notifySound}
          onSave={(on) => onChange({ notifySound: on })}
        />
        <Line
          name={
            <span id={nameId} className="line-name">
              Not seeing any?
            </span>
          }
          hint="Windows can block them too."
          hintId={hintId}
          error={problem}
          errorId={errorId}
        >
          <div
            className="line-actions"
            role="group"
            aria-labelledby={nameId}
            aria-describedby={problem ? `${hintId} ${errorId}` : hintId}
          >
            <button
              type="button"
              className="button"
              onClick={() => run(() => window.api.showTestNotification())}
            >
              Show a test
            </button>
            <button
              type="button"
              className="button"
              onClick={() => run(() => window.api.openNotificationSettings())}
            >
              Windows settings
            </button>
          </div>
        </Line>
      </fieldset>
    </Section>
  )
}
