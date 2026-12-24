/** Starting a program without a shell, reading it line by line, and ending it with everything it started. */
import { execFile, spawn } from 'node:child_process'
import { win32 } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

export interface ToolRun {
  /** null when the program could not be started. */
  pid: number | null
  /**
   * Whole lines as UTF-8, without their line ends. A last line without a line end is handed over when the program ends.
   * A line longer than 52428800 characters arrives in pieces of that length.
   */
  onLine(cb: (from: 'out' | 'err', line: string) => void): void
  /** The exit code; null when it was ended or never started. Resolves after the last line was handed over. Never rejects. */
  ended: Promise<number | null>
  /** Ends the program and everything it started. Resolves when it is gone. */
  stop(): Promise<void>
}

export type StartTool = (exe: string, args: string[], env: NodeJS.ProcessEnv) => ToolRun

const GONE_WAIT_MS = 5000
/** taskkill and tasklist answer at once, or not at all. */
const WINDOWS_PROGRAM_MS = 5000
/** The plan's cap on an answer from yt-dlp. An unfinished line is never held longer than this. */
const MAX_LINE_CHARS = 52428800

/** Cuts a stream into lines; a UTF-8 character split between two chunks stays whole. */
function lineReader(emit: (line: string) => void): { write(chunk: Buffer): void; flush(): void } {
  const decoder = new StringDecoder('utf8')
  let pending = ''
  // Hands over a line, in pieces when it is longer than the cap.
  const hand = (line: string): void => {
    let rest = line
    while (rest.length > MAX_LINE_CHARS) {
      emit(rest.slice(0, MAX_LINE_CHARS))
      rest = rest.slice(MAX_LINE_CHARS)
    }
    emit(rest.endsWith('\r') ? rest.slice(0, -1) : rest)
  }
  return {
    write(chunk: Buffer): void {
      const text = decoder.write(chunk)
      let from = 0
      for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', from)) {
        const line = pending + text.slice(from, at)
        pending = ''
        hand(line)
        from = at + 1
      }
      pending += text.slice(from)
      // A line that has not ended must not grow past the cap.
      while (pending.length >= MAX_LINE_CHARS) {
        emit(pending.slice(0, MAX_LINE_CHARS))
        pending = pending.slice(MAX_LINE_CHARS)
      }
    },
    flush(): void {
      pending += decoder.end()
      if (pending !== '') hand(pending)
      pending = ''
    }
  }
}

/** No shell, no window, arguments as given. */
export const startTool: StartTool = (exe, args, env) => {
  const callbacks: Array<(from: 'out' | 'err', line: string) => void> = []
  const handOver = (from: 'out' | 'err') => (line: string) => {
    for (const cb of callbacks) cb(from, line)
  }
  const out = lineReader(handOver('out'))
  const err = lineReader(handOver('err'))
  let stopped = false
  let finished = false
  let settle: (code: number | null) => void = () => {}
  const ended = new Promise<number | null>((resolve) => {
    settle = resolve
  })

  const child = spawn(exe, args, { env, shell: false, windowsHide: true })
  const pid = child.pid ?? null
  child.stdout?.on('data', (chunk: Buffer) => out.write(chunk))
  child.stderr?.on('data', (chunk: Buffer) => err.write(chunk))
  const finish = (code: number | null): void => {
    if (finished) return
    finished = true
    out.flush()
    err.flush()
    settle(stopped ? null : code)
  }
  child.on('error', () => finish(null))
  child.on('close', (code) => finish(code))

  return {
    pid,
    onLine(cb): void {
      callbacks.push(cb)
    },
    ended,
    async stop(): Promise<void> {
      if (pid === null || finished) return
      stopped = true
      await endTree(pid)
      await Promise.race([ended, new Promise<void>((r) => setTimeout(r, GONE_WAIT_MS))])
    }
  }
}

export interface Collected {
  code: number | null
  out: string
  err: string
  timedOut: boolean
  tooBig: boolean
}

/** Waits for a run to end and keeps what it wrote. Stops it when it takes too long or writes too much. */
export function collect(
  run: ToolRun,
  limits: { timeoutMs: number; maxBytes: number }
): Promise<Collected> {
  const result: Collected = { code: null, out: '', err: '', timedOut: false, tooBig: false }
  const out: string[] = []
  const err: string[] = []
  let bytes = 0
  run.onLine((from, line) => {
    if (result.tooBig) return
    bytes += Buffer.byteLength(line) + 1
    if (bytes > limits.maxBytes) {
      result.tooBig = true
      void run.stop()
      return
    }
    ;(from === 'out' ? out : err).push(line)
  })
  const timer = setTimeout(() => {
    result.timedOut = true
    void run.stop()
  }, limits.timeoutMs)
  return run.ended.then((code) => {
    clearTimeout(timer)
    result.code = code
    result.out = out.map((l) => l + '\n').join('')
    result.err = err.map((l) => l + '\n').join('')
    return result
  })
}

/** A program that comes with Windows, by its full path: no other file of that name is ever run. */
function windowsProgram(name: string): string {
  return win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', name)
}

/** taskkill /pid <pid> /t /f. Never rejects. */
export function endTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    execFile(
      windowsProgram('taskkill.exe'),
      ['/pid', String(pid), '/t', '/f'],
      { windowsHide: true, timeout: WINDOWS_PROGRAM_MS },
      () => resolve()
    )
  })
}

/** The program a process number belongs to now, in small letters ("yt-dlp.exe"), or null. Read from tasklist. */
export function imageOf(pid: number): Promise<string | null> {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid < 0) return resolve(null)
    execFile(
      windowsProgram('tasklist.exe'),
      ['/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh'],
      { windowsHide: true, timeout: WINDOWS_PROGRAM_MS },
      (error, stdout) => {
        const match = error ? null : /^"([^"]+)","(\d+)"/m.exec(stdout)
        resolve(match && Number(match[2]) === pid ? match[1].toLowerCase() : null)
      }
    )
  })
}
