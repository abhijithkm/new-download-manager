import type { Settings } from '../../shared/types'

type ScheduleSettings = Pick<
  Settings,
  'scheduleOn' | 'scheduleDays' | 'scheduleStart' | 'scheduleStop'
>

export interface Scheduler {
  /** What the last check found. */
  isOpen(): boolean
  /** Looks at the clock and the settings now, and reports a change. */
  check(): void
  stop(): void
}

const CHECK_EVERY_MS = 20_000

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}

/**
 * Whether "Download later" items may run at this moment, in local time. A
 * stop time earlier than the start time means the window runs past midnight;
 * it belongs to the day it starts on.
 */
export function isOpen(settings: ScheduleSettings, now: Date): boolean {
  if (!settings.scheduleOn) return false
  const start = minutesOf(settings.scheduleStart)
  const stop = minutesOf(settings.scheduleStop)
  const minute = now.getHours() * 60 + now.getMinutes()
  const today = now.getDay()
  const picked = (day: number): boolean => settings.scheduleDays.includes(day)
  if (start < stop) return picked(today) && minute >= start && minute < stop
  return (picked(today) && minute >= start) || (picked((today + 6) % 7) && minute < stop)
}

/**
 * Watches the clock. onOpen is called when the window opens, onClose when it
 * closes while the schedule is still on: switching the schedule off pauses
 * nothing. Nothing is reported before the first check().
 */
export function createScheduler(deps: {
  settings: () => Settings
  now: () => Date
  onOpen(): void
  onClose(): void
  everyMs?: number
}): Scheduler {
  let open = false

  function check(): void {
    const settings = deps.settings()
    const next = isOpen(settings, deps.now())
    if (next === open) return
    open = next
    if (next) deps.onOpen()
    else if (settings.scheduleOn) deps.onClose()
  }

  const timer = setInterval(check, deps.everyMs ?? CHECK_EVERY_MS)
  timer.unref?.()

  return {
    isOpen: () => open,
    check,
    stop: () => clearInterval(timer)
  }
}
