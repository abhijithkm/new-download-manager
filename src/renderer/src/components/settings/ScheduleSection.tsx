import { useId } from 'react'
import type { Settings } from '../../../../shared/types'
import { useField } from '../../lib/useSaving'
import { DAY_MINUTES, hoursOf, WEEK } from '../../lib/week'
import { Refusal, SectionSwitch, ShortField } from './controls'
import { Section, type SectionState } from './Section'

const percentOfDay = (minutes: number): string => `${(minutes / DAY_MINUTES) * 100}%`

interface ChangeProps {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

/** A row for each day: its tick box, and the hours in which the schedule runs. */
function Week({ settings, onChange }: ChangeProps): React.JSX.Element {
  const errorId = useId()
  /** The days as one text: so a day counts from the last one while that is still being saved. */
  const field = useField(settings.scheduleDays.join(' '), (text) =>
    onChange({ scheduleDays: daysFrom(text) })
  )
  const days = daysFrom(field.text)

  function toggle(day: number): void {
    const next = days.includes(day) ? days.filter((other) => other !== day) : [...days, day]
    void field.save(next.sort((a, b) => a - b).join(' '))
  }

  return (
    <div className={settings.scheduleOn ? 'week' : 'week off'}>
      <div role="group" aria-label="Days" aria-describedby={field.error ? errorId : undefined}>
        {WEEK.map(({ day, short, name }) => (
          <div className="night" key={day}>
            <label className="day">
              <input
                type="checkbox"
                aria-label={name}
                checked={days.includes(day)}
                onChange={() => toggle(day)}
              />
              <span aria-hidden="true">{short}</span>
            </label>
            <div className="hours" aria-hidden="true">
              {hoursOf(day, days, settings.scheduleStart, settings.scheduleStop).map((hours) => (
                <span
                  key={hours.from}
                  className="stretch"
                  style={{
                    left: percentOfDay(hours.from),
                    right: percentOfDay(DAY_MINUTES - hours.to)
                  }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="scale" aria-hidden="true">
        {['00:00', '06:00', '12:00', '18:00', '24:00'].map((time) => (
          <span key={time}>{time}</span>
        ))}
      </div>
      <Refusal id={errorId} error={field.error} />
    </div>
  )
}

function daysFrom(text: string): number[] {
  return text === '' ? [] : text.split(' ').map(Number)
}

/** When the downloads marked "Download later" run. It can be set while it is switched off. */
export function ScheduleSection({
  settings,
  onChange,
  ...state
}: ChangeProps & SectionState): React.JSX.Element {
  const { scheduleStart: start, scheduleStop: stop } = settings
  // A stop at midnight ends the day of the start.
  const pastMidnight = stop < start && stop !== '00:00'
  return (
    <Section
      title="Schedule"
      toggle={
        <SectionSwitch
          label="Use the schedule"
          hint={[
            'For downloads marked "Download later". Every other download starts right away.',
            'Marked downloads start at the start time and pause at the stop time. The app must be running.'
          ]}
          checked={settings.scheduleOn}
          onSave={(on) => onChange({ scheduleOn: on })}
        />
      }
      {...state}
    >
      <Week settings={settings} onChange={onChange} />
      <div className="times">
        <ShortField
          label="Start time"
          type="time"
          value={start}
          onSave={(text) => onChange({ scheduleStart: text })}
        />
        <ShortField
          label="Stop time"
          hint={
            pastMidnight
              ? 'Earlier than the start time, so the schedule runs past midnight into the next day.'
              : undefined
          }
          type="time"
          value={stop}
          onSave={(text) => onChange({ scheduleStop: text })}
        />
      </div>
    </Section>
  )
}
