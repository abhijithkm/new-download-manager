import type { StartTool, ToolRun } from '../../src/main/engine/ytdlp/process'

/** One program a test pretends to run. Nothing is started. */
export interface FakeRun {
  exe: string
  args: string[]
  env: NodeJS.ProcessEnv
  pid: number
  /** Hands a line to the run's listeners as the program's output, also after it ended. */
  out(line: string): void
  /** The same, as the program's error output. */
  err(line: string): void
  /** Ends the program with this exit code. Only the first end counts. */
  end(code: number | null): void
  /** Whether stop() was called while it still ran. */
  stopped: boolean
}

/** A StartTool that starts nothing. Process numbers count up from 5001. */
export function createFakeTools(): {
  start: StartTool
  runs: FakeRun[]
  /** The next run no earlier call returned, waiting for it to start if need be. */
  next(): Promise<FakeRun>
} {
  const runs: FakeRun[] = []
  const waiting: Array<(run: FakeRun) => void> = []
  let handed = 0
  let nextPid = 5001

  const start: StartTool = (exe, args, env) => {
    const callbacks: Array<(from: 'out' | 'err', line: string) => void> = []
    let finished = false
    let settle: (code: number | null) => void = () => {}
    const ended = new Promise<number | null>((resolve) => {
      settle = resolve
    })
    const fake: FakeRun = {
      exe,
      args: [...args],
      env: { ...env },
      pid: nextPid++,
      stopped: false,
      out(line): void {
        for (const cb of callbacks) cb('out', line)
      },
      err(line): void {
        for (const cb of callbacks) cb('err', line)
      },
      end(code): void {
        if (finished) return
        finished = true
        settle(code)
      }
    }
    const run: ToolRun = {
      pid: fake.pid,
      onLine(cb): void {
        callbacks.push(cb)
      },
      ended,
      async stop(): Promise<void> {
        if (finished) return
        fake.stopped = true
        fake.end(null)
        await ended
      }
    }
    runs.push(fake)
    const waiter = waiting.shift()
    if (waiter) {
      handed++
      waiter(fake)
    }
    return run
  }

  return {
    start,
    runs,
    next(): Promise<FakeRun> {
      if (handed < runs.length) return Promise.resolve(runs[handed++])
      return new Promise((resolve) => waiting.push(resolve))
    }
  }
}
