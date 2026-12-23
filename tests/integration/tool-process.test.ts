import { collect, imageOf, startTool, type ToolRun } from '../../src/main/engine/ytdlp/process'

type Line = { from: 'out' | 'err'; line: string }

/**
 * Every program this file starts is ended in afterEach, but only while it is
 * still running: stop() does nothing for a run that has ended, so a process
 * number that Windows may have given to another program is never touched.
 * A program that is meant to stay alive ends itself after 60 seconds as a backstop.
 */
const runs: ToolRun[] = []

function run(code: string): ToolRun {
  const r = startTool(process.execPath, ['-e', code], process.env)
  runs.push(r)
  return r
}

function linesOf(r: ToolRun): Line[] {
  const seen: Line[] = []
  r.onLine((from, line) => seen.push({ from, line }))
  return seen
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(test: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms
  while (!test() && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
}

afterEach(async () => {
  await Promise.all(runs.splice(0).map((r) => r.stop()))
})

describe('startTool', () => {
  it('hands over whole lines of both streams and ends with the exit code', async () => {
    const r = run("process.stdout.write('a\\nb\\r\\nc'); process.stderr.write('e1\\n')")
    const seen = linesOf(r)
    expect(await r.ended).toBe(0)
    expect(seen.filter((l) => l.from === 'out').map((l) => l.line)).toEqual(['a', 'b', 'c'])
    expect(seen.filter((l) => l.from === 'err').map((l) => l.line)).toEqual(['e1'])
  })

  it('hands over a line of 3000000 characters whole', async () => {
    const r = run("process.stdout.write('x'.repeat(3000000) + '\\n')")
    const seen = linesOf(r)
    await r.ended
    expect(seen).toHaveLength(1)
    expect(seen[0].line.length).toBe(3000000)
  })

  it('hands over a line that never ends in pieces of at most 52428800 characters', async () => {
    const r = run("process.stdout.write('x'.repeat(60000000)); setTimeout(() => {}, 60000)")
    const first = new Promise<Line>((resolve) => r.onLine((from, line) => resolve({ from, line })))
    const got = await first
    expect(got.from).toBe('out')
    expect(got.line.length).toBe(52428800)
    await r.stop()
  }, 60000)

  it('reports the exit code', async () => {
    expect(await run('process.exit(3)').ended).toBe(3)
  })

  it('gives pid null and an ended of null for a program that cannot start', async () => {
    const r = startTool('C:\\no\\such.exe', [], process.env)
    runs.push(r)
    expect(r.pid).toBeNull()
    expect(await r.ended).toBeNull()
    await r.stop()
  })

  it('ends the program and what it started', async () => {
    const r = run(
      "const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });" +
        'console.log(process.pid + " " + c.pid); setTimeout(() => {}, 60000)'
    )
    const seen = linesOf(r)
    await until(() => seen.length > 0, 10000)
    const [parent, child] = seen[0].line.split(' ').map(Number)
    expect(alive(parent)).toBe(true)
    expect(alive(child)).toBe(true)
    await r.stop()
    await until(() => !alive(parent) && !alive(child), 5000)
    expect(alive(parent)).toBe(false)
    expect(alive(child)).toBe(false)
    expect(await r.ended).toBeNull()
  })
})

describe('collect', () => {
  it('stops a program that takes too long', async () => {
    const r = run('setTimeout(() => {}, 60000)')
    const pid = r.pid as number
    const got = await collect(r, { timeoutMs: 300, maxBytes: 1000 })
    expect(got.timedOut).toBe(true)
    await until(() => !alive(pid), 5000)
    expect(alive(pid)).toBe(false)
  })

  it('stops a program that writes too much', async () => {
    const r = run("process.stdout.write('x'.repeat(10000) + '\\n'); setTimeout(() => {}, 60000)")
    const pid = r.pid as number
    const got = await collect(r, { timeoutMs: 10000, maxBytes: 1000 })
    expect(got.tooBig).toBe(true)
    expect(got.timedOut).toBe(false)
    await until(() => !alive(pid), 5000)
    expect(alive(pid)).toBe(false)
  })

  it('stops a line that never ends for its size, not by waiting it out', async () => {
    const r = run("process.stdout.write('x'.repeat(60000000)); setTimeout(() => {}, 60000)")
    const pid = r.pid as number
    const got = await collect(r, { timeoutMs: 40000, maxBytes: 52428800 })
    expect(got.tooBig).toBe(true)
    expect(got.timedOut).toBe(false)
    await until(() => !alive(pid), 5000)
    expect(alive(pid)).toBe(false)
  }, 60000)

  it('keeps what a program wrote and its exit code', async () => {
    const got = await collect(run("console.log('hi'); console.error('oops'); process.exit(2)"), {
      timeoutMs: 10000,
      maxBytes: 1000
    })
    expect(got).toMatchObject({ code: 2, timedOut: false, tooBig: false })
    expect(got.out.trim()).toBe('hi')
    expect(got.err.trim()).toBe('oops')
  })
})

describe('imageOf', () => {
  it('names the program of a running process', async () => {
    expect(await imageOf(process.pid)).toBe('node.exe')
  })

  it('is null for a program that has ended', async () => {
    const r = run('')
    const pid = r.pid as number
    await r.ended
    expect(await imageOf(pid)).toBeNull()
  })
})
