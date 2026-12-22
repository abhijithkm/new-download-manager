import type { DownloadRow, Settings } from '../../shared/types'

export interface ShutdownWatch {
  /** Give it every new list of downloads. */
  rowsChanged(rows: DownloadRow[]): void
  /** Stops a countdown. The option stays on. */
  cancel(): void
  /** null when no countdown is running. */
  secondsLeft(): number | null
  /** For quitting: ends everything without shutting down. */
  stop(): void
}

const COUNTDOWN_SECONDS = 60

/**
 * Whether there is still work: something running or in the queue, or, while
 * the schedule is on, a "Download later" item waiting for its window.
 */
export function isBusy(rows: DownloadRow[], scheduleOn: boolean): boolean {
  return rows.some(
    (row) =>
      row.status === 'running' ||
      row.status === 'queued' ||
      (scheduleOn && row.later && row.status === 'paused')
  )
}

/**
 * "Shut down when done". A countdown starts when work that was there has
 * ended while the option is on. It never starts because the option was
 * switched on with nothing to do. At zero the option is switched off and
 * shutDown is called, once.
 */
export function createShutdownWatch(deps: {
  settings: () => Settings
  switchOff(): void
  shutDown(): void
  onCountdown(secondsLeft: number | null): void
  seconds?: number
}): ShutdownWatch {
  const total = deps.seconds ?? COUNTDOWN_SECONDS
  let before: DownloadRow[] = []
  let left: number | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  function end(): void {
    if (timer) clearInterval(timer)
    timer = null
    if (left === null) return
    left = null
    deps.onCountdown(null)
  }

  function tick(): void {
    if (left === null) return
    const settings = deps.settings()
    // A setting changed under the countdown: the option went off, or the
    // schedule came on and "Download later" items now count as waiting.
    if (!settings.shutdownWhenDone || isBusy(before, settings.scheduleOn)) return end()
    left -= 1
    if (left > 0) return deps.onCountdown(left)
    end()
    deps.switchOff()
    deps.shutDown()
  }

  return {
    rowsChanged(rows) {
      const settings = deps.settings()
      // Both lists are judged by today's schedule setting, so changing that
      // setting never looks like work that finished.
      const workEnded = isBusy(before, settings.scheduleOn)
      before = rows
      if (isBusy(rows, settings.scheduleOn)) return end()
      if (!workEnded || !settings.shutdownWhenDone || left !== null) return
      left = total
      deps.onCountdown(left)
      timer = setInterval(tick, 1000)
    },

    cancel: end,

    secondsLeft: () => left,

    stop() {
      if (timer) clearInterval(timer)
      timer = null
      left = null
    }
  }
}
