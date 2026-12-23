import { createScheduler, isOpen } from '../../src/main/schedule/schedule'
import { createShutdownWatch, isBusy, shutDownNow } from '../../src/main/schedule/shutdown'
import { defaultSettings } from '../../src/main/settings/settings'
import type { DownloadRow, Settings } from '../../src/shared/types'
import { row } from '../helpers/row'

const SUN = 0
const MON = 1
const FRI = 5
const SAT = 6

/** Local time on a weekday of one fixed week. Day 7 is the Sunday after it. */
function at(day: number, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number)
  const date = new Date(2026, 11, 20 + day, hours, minutes)
  if (date.getDay() !== day % 7) throw new Error('the test calendar is wrong')
  return date
}

function settingsWith(over: Partial<Settings>): Settings {
  return { ...defaultSettings('C:\\dl'), ...over }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('isOpen', () => {
  const weekNights = settingsWith({
    scheduleOn: true,
    scheduleDays: [1, 2, 3, 4, 5],
    scheduleStart: '01:00',
    scheduleStop: '07:00'
  })

  it.each<[number, string, boolean]>([
    [MON, '00:59', false],
    [MON, '01:00', true],
    [MON, '06:59', true],
    [MON, '07:00', false],
    [FRI, '03:00', true],
    [SAT, '03:00', false],
    [SUN, '03:00', false]
  ])('01:00 to 07:00 on weekdays, day %i at %s: %j', (day, time, open) => {
    expect(isOpen(weekNights, at(day, time))).toBe(open)
  })

  const fridayNight = settingsWith({
    scheduleOn: true,
    scheduleDays: [FRI],
    scheduleStart: '23:00',
    scheduleStop: '06:00'
  })

  it.each<[number, string, boolean]>([
    [FRI, '22:59', false],
    [FRI, '23:00', true],
    [FRI, '23:30', true],
    [SAT, '00:00', true],
    [SAT, '05:59', true],
    [SAT, '06:00', false],
    [SAT, '23:30', false],
    // Friday's early hours belong to Thursday's window, and Thursday is not picked.
    [FRI, '03:00', false]
  ])('23:00 to 06:00 on Friday only, day %i at %s: %j', (day, time, open) => {
    expect(isOpen(fridayNight, at(day, time))).toBe(open)
  })

  it('carries a Saturday night window into Sunday', () => {
    const saturdayNight = settingsWith({
      scheduleOn: true,
      scheduleDays: [SAT],
      scheduleStart: '22:00',
      scheduleStop: '02:00'
    })
    expect(isOpen(saturdayNight, at(7, '01:00'))).toBe(true)
    expect(isOpen(saturdayNight, at(7, '02:00'))).toBe(false)
  })

  it('is never open while the schedule is off', () => {
    expect(isOpen({ ...weekNights, scheduleOn: false }, at(MON, '03:00'))).toBe(false)
  })
})

describe('scheduler', () => {
  function rig(start: Date): {
    onOpen: ReturnType<typeof vi.fn>
    onClose: ReturnType<typeof vi.fn>
    scheduler: ReturnType<typeof createScheduler>
    clock(next: Date): void
    change(patch: Partial<Settings>): void
  } {
    let now = start
    let settings = settingsWith({
      scheduleOn: true,
      scheduleDays: [MON],
      scheduleStart: '01:00',
      scheduleStop: '07:00'
    })
    const onOpen = vi.fn()
    const onClose = vi.fn()
    const scheduler = createScheduler({
      settings: () => settings,
      now: () => now,
      onOpen,
      onClose
    })
    return {
      onOpen,
      onClose,
      scheduler,
      clock: (next) => void (now = next),
      change: (patch) => void (settings = { ...settings, ...patch })
    }
  }

  it('does nothing until it is asked to check', () => {
    const r = rig(at(MON, '03:00'))
    expect(r.onOpen).not.toHaveBeenCalled()
    expect(r.scheduler.isOpen()).toBe(false)
    r.scheduler.stop()
  })

  it('says the window is open when the first check falls inside it', () => {
    const r = rig(at(MON, '03:00'))
    r.scheduler.check()
    expect(r.onOpen).toHaveBeenCalledTimes(1)
    expect(r.scheduler.isOpen()).toBe(true)
    r.scheduler.stop()
  })

  it('opens once at the start time and closes once at the stop time, checking by itself', () => {
    const r = rig(at(MON, '00:59'))
    r.scheduler.check()
    vi.advanceTimersByTime(60_000)
    expect(r.onOpen).not.toHaveBeenCalled()

    r.clock(at(MON, '01:00'))
    vi.advanceTimersByTime(20_000)
    r.clock(at(MON, '04:00'))
    vi.advanceTimersByTime(60_000)
    expect(r.onOpen).toHaveBeenCalledTimes(1)
    expect(r.onClose).not.toHaveBeenCalled()

    r.clock(at(MON, '07:00'))
    vi.advanceTimersByTime(20_000)
    vi.advanceTimersByTime(60_000)
    expect(r.onClose).toHaveBeenCalledTimes(1)
    expect(r.onOpen).toHaveBeenCalledTimes(1)
    r.scheduler.stop()
  })

  it('pauses nothing when the schedule is switched off inside the window', () => {
    const r = rig(at(MON, '03:00'))
    r.scheduler.check()
    r.change({ scheduleOn: false })
    r.scheduler.check()
    expect(r.onClose).not.toHaveBeenCalled()
    expect(r.scheduler.isOpen()).toBe(false)

    r.change({ scheduleOn: true })
    r.scheduler.check()
    expect(r.onOpen).toHaveBeenCalledTimes(2)
    r.scheduler.stop()
  })

  it('closes when today is taken out of the days while the schedule stays on', () => {
    const r = rig(at(MON, '03:00'))
    r.scheduler.check()
    r.change({ scheduleDays: [FRI] })
    r.scheduler.check()
    expect(r.onClose).toHaveBeenCalledTimes(1)
    r.scheduler.stop()
  })

  it('checks no more after stop', () => {
    const r = rig(at(MON, '00:30'))
    r.scheduler.stop()
    r.clock(at(MON, '03:00'))
    vi.advanceTimersByTime(120_000)
    expect(r.onOpen).not.toHaveBeenCalled()
  })
})

describe('isBusy', () => {
  it.each<[string, Partial<DownloadRow>, boolean, boolean]>([
    ['a running download', { status: 'running' }, false, true],
    ['a download in the queue', { status: 'queued' }, false, true],
    ['a paused download', { status: 'paused' }, true, false],
    ['a failed download', { status: 'failed' }, true, false],
    ['a finished download', { status: 'done' }, true, false],
    [
      'a waiting "later" download with the schedule on',
      { status: 'paused', later: true },
      true,
      true
    ],
    [
      'a waiting "later" download with the schedule off',
      { status: 'paused', later: true },
      false,
      false
    ]
  ])('%s', (_name, over, scheduleOn, busy) => {
    expect(isBusy([row({ status: 'done' }), row(over)], scheduleOn)).toBe(busy)
  })

  it('an empty list is not busy', () => {
    expect(isBusy([], true)).toBe(false)
  })
})

describe('shutting Windows down', () => {
  function rig(refusal: Error | null): { calls: string[]; go(): void } {
    const calls: string[] = []
    return {
      calls,
      go: () =>
        shutDownNow({
          run: (done) => {
            calls.push('run')
            done(refusal)
          },
          holdUpdate: () => calls.push('holdUpdate'),
          quit: () => calls.push('quit')
        })
    }
  }

  it('holds a ready update back before the app quits: its installer must not run while Windows closes', () => {
    const r = rig(null)
    r.go()
    expect(r.calls).toEqual(['run', 'holdUpdate', 'quit'])
  })

  it('neither quits nor holds anything when Windows refuses the command', () => {
    const r = rig(new Error('Access is denied.'))
    r.go()
    expect(r.calls).toEqual(['run'])
  })
})

describe('shut down when done', () => {
  const running = [row({ status: 'running' })]
  const finished = [row({ status: 'done' })]

  function rig(over: Partial<Settings> = {}): {
    watch: ReturnType<typeof createShutdownWatch>
    seen: (number | null)[]
    shutDown: ReturnType<typeof vi.fn>
    switchOff: ReturnType<typeof vi.fn>
    change(patch: Partial<Settings>): void
  } {
    let settings = settingsWith({ shutdownWhenDone: true, ...over })
    const seen: (number | null)[] = []
    const shutDown = vi.fn()
    const switchOff = vi.fn(() => {
      settings = { ...settings, shutdownWhenDone: false }
    })
    const watch = createShutdownWatch({
      settings: () => settings,
      switchOff,
      shutDown,
      onCountdown: (secondsLeft) => seen.push(secondsLeft)
    })
    return {
      watch,
      seen,
      shutDown,
      switchOff,
      change: (patch) => void (settings = { ...settings, ...patch })
    }
  }

  it('counts 60 seconds after work finished, then switches itself off and shuts down once', () => {
    const r = rig()
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    expect(r.seen).toEqual([60])
    expect(r.watch.secondsLeft()).toBe(60)

    vi.advanceTimersByTime(2000)
    expect(r.seen).toEqual([60, 59, 58])
    vi.advanceTimersByTime(57_000)
    expect(r.watch.secondsLeft()).toBe(1)
    expect(r.shutDown).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1000)
    expect(r.switchOff).toHaveBeenCalledTimes(1)
    expect(r.shutDown).toHaveBeenCalledTimes(1)
    expect(r.watch.secondsLeft()).toBeNull()
    expect(r.seen.at(-1)).toBeNull()

    vi.advanceTimersByTime(300_000)
    r.watch.rowsChanged(finished)
    expect(r.shutDown).toHaveBeenCalledTimes(1)
  })

  it('Cancel stops the countdown, shuts nothing down and leaves the option on', () => {
    const r = rig()
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    vi.advanceTimersByTime(10_000)
    r.watch.cancel()
    expect(r.watch.secondsLeft()).toBeNull()
    expect(r.seen.at(-1)).toBeNull()
    r.watch.rowsChanged(finished)
    vi.advanceTimersByTime(300_000)
    expect(r.shutDown).not.toHaveBeenCalled()
    expect(r.switchOff).not.toHaveBeenCalled()
  })

  it('counts again after a cancel once more work has finished', () => {
    const r = rig()
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    r.watch.cancel()
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    expect(r.watch.secondsLeft()).toBe(60)
    r.watch.stop()
  })

  it('new work arriving during the countdown stops it', () => {
    const r = rig()
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    vi.advanceTimersByTime(5000)
    r.watch.rowsChanged([...finished, row({ id: 2, status: 'queued' })])
    expect(r.watch.secondsLeft()).toBeNull()
    vi.advanceTimersByTime(300_000)
    expect(r.shutDown).not.toHaveBeenCalled()
  })

  it('never counts when there was nothing to do from the start', () => {
    const r = rig()
    r.watch.rowsChanged(finished)
    r.watch.rowsChanged([])
    vi.advanceTimersByTime(300_000)
    expect(r.seen).toEqual([])
    expect(r.shutDown).not.toHaveBeenCalled()
  })

  it('never counts when the option is switched on with nothing to do', () => {
    const r = rig({ shutdownWhenDone: false })
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    r.change({ shutdownWhenDone: true })
    r.watch.rowsChanged(finished)
    vi.advanceTimersByTime(300_000)
    expect(r.seen).toEqual([])
    expect(r.shutDown).not.toHaveBeenCalled()
  })

  it('counts when the option is switched on while work is still running', () => {
    const r = rig({ shutdownWhenDone: false })
    r.watch.rowsChanged(running)
    r.change({ shutdownWhenDone: true })
    r.watch.rowsChanged(finished)
    expect(r.watch.secondsLeft()).toBe(60)
    r.watch.stop()
  })

  it('switching the option off during the countdown stops it', () => {
    const r = rig()
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    r.change({ shutdownWhenDone: false })
    vi.advanceTimersByTime(300_000)
    expect(r.watch.secondsLeft()).toBeNull()
    expect(r.shutDown).not.toHaveBeenCalled()
  })

  // Review Focus: "Download later" rows still waiting for tonight's window.
  it('does not count while a "later" download waits for the schedule', () => {
    const r = rig({ scheduleOn: true })
    r.watch.rowsChanged(running)
    r.watch.rowsChanged([...finished, row({ id: 2, status: 'paused', later: true })])
    vi.advanceTimersByTime(300_000)
    expect(r.seen).toEqual([])
    expect(r.shutDown).not.toHaveBeenCalled()
  })

  it('counts when "later" downloads wait but the schedule is off', () => {
    const r = rig({ scheduleOn: false })
    r.watch.rowsChanged(running)
    r.watch.rowsChanged([...finished, row({ id: 2, status: 'paused', later: true })])
    expect(r.watch.secondsLeft()).toBe(60)
    r.watch.stop()
  })

  // Nothing finished: the owner changed a setting. A later change of the list must not count either.
  it('switching the schedule off while "later" downloads wait starts no countdown', () => {
    const r = rig({ scheduleOn: true })
    const waiting = [...finished, row({ id: 2, status: 'paused', later: true })]
    r.watch.rowsChanged(waiting)
    r.change({ scheduleOn: false })
    r.watch.rowsChanged(waiting)
    r.watch.rowsChanged(finished)
    vi.advanceTimersByTime(300_000)
    expect(r.seen).toEqual([])
    expect(r.shutDown).not.toHaveBeenCalled()
  })

  it('switching the schedule on during the countdown, with "later" downloads waiting, stops it', () => {
    const r = rig({ scheduleOn: false })
    r.watch.rowsChanged(running)
    r.watch.rowsChanged([...finished, row({ id: 2, status: 'paused', later: true })])
    expect(r.watch.secondsLeft()).toBe(60)
    r.change({ scheduleOn: true })
    vi.advanceTimersByTime(300_000)
    expect(r.watch.secondsLeft()).toBeNull()
    expect(r.shutDown).not.toHaveBeenCalled()
  })

  it('stop ends a countdown without shutting down', () => {
    const r = rig()
    r.watch.rowsChanged(running)
    r.watch.rowsChanged(finished)
    r.watch.stop()
    vi.advanceTimersByTime(300_000)
    expect(r.shutDown).not.toHaveBeenCalled()
  })
})
