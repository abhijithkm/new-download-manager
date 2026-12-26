import type { Settings } from '../../../../shared/types'
import { SwitchLine } from './controls'
import { Section, type SectionState } from './Section'

interface Props extends SectionState {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

export function ShutdownSection({ settings, onChange, ...state }: Props): React.JSX.Element {
  return (
    <Section title="Shut down" {...state}>
      <SwitchLine
        label="Shut down Windows when downloads are done"
        hint="Counts down 60 seconds first, with a Cancel button. Switches itself off after it has shut the PC down."
        checked={settings.shutdownWhenDone}
        onSave={(on) => onChange({ shutdownWhenDone: on })}
      />
    </Section>
  )
}
