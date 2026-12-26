/** The days as Settings shows them: Monday first. 0 is Sunday, as in a Date. */
export const WEEK: { day: number; short: string; name: string }[] = [
  { day: 1, short: 'Mon', name: 'Monday' },
  { day: 2, short: 'Tue', name: 'Tuesday' },
  { day: 3, short: 'Wed', name: 'Wednesday' },
  { day: 4, short: 'Thu', name: 'Thursday' },
  { day: 5, short: 'Fri', name: 'Friday' },
  { day: 6, short: 'Sat', name: 'Saturday' },
  { day: 0, short: 'Sun', name: 'Sunday' }
]

export const DAY_MINUTES = 24 * 60

/** A stretch of one day, in minutes since its midnight. */
export interface Hours {
  from: number
  to: number
}

function minutes(time: string): number {
  const [hours, mins] = time.split(':').map(Number)
  return hours * 60 + mins
}

/**
 * The hours of one day in which the schedule runs. A stop that is not after the
 * start runs past midnight: it belongs to the day it starts on, and its end is
 * seen on the next one. The same rule as in src/main/schedule/schedule.ts.
 */
export function hoursOf(day: number, days: number[], start: string, stop: string): Hours[] {
  const from = minutes(start)
  const to = minutes(stop)
  if (from < to) return days.includes(day) ? [{ from, to }] : []
  const hours: Hours[] = []
  if (to > 0 && days.includes((day + 6) % 7)) hours.push({ from: 0, to })
  if (days.includes(day)) hours.push({ from, to: DAY_MINUTES })
  return hours
}
