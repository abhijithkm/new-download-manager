import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAria2Engine } from '../../src/main/engine/aria2/engine'
import {
  controlFileFor,
  type Engine,
  type EngineEvent,
  type EngineJobSpec
} from '../../src/main/engine/engine'
import type { EngineStatus } from '../../src/shared/types'
import { startRangeServer, type RangeServer, type RouteSpec } from '../helpers/range-server'

const ARIA2 = 'resources/bin/aria2c.exe'
const MB = 1024 * 1024

type EventOf<T extends EngineEvent['type']> = Extract<EngineEvent, { type: T }>

interface Collected {
  all<T extends EngineEvent['type']>(type: T): EventOf<T>[]
  waitFor<T extends EngineEvent['type']>(type: T, jobId?: string): Promise<EventOf<T>>
  waitForStatus(status: EngineStatus): Promise<void>
}

function collect(engine: Engine): Collected {
  const seen: EngineEvent[] = []
  engine.on((e) => seen.push(e))
  return {
    all<T extends EngineEvent['type']>(type: T): EventOf<T>[] {
      return seen.filter((e): e is EventOf<T> => e.type === type)
    },
    waitFor<T extends EngineEvent['type']>(type: T, jobId?: string): Promise<EventOf<T>> {
      return vi.waitFor(
        () => {
          const hit = seen.find(
            (e): e is EventOf<T> =>
              e.type === type && (jobId === undefined || ('jobId' in e && e.jobId === jobId))
          )
          if (!hit) throw new Error(`no "${type}" event yet`)
          return hit
        },
        { timeout: 25000, interval: 50 }
      )
    },
    waitForStatus(status: EngineStatus): Promise<void> {
      return vi.waitFor(
        () => {
          if (!seen.some((e) => e.type === 'status' && e.status === status)) {
            throw new Error(`no "${status}" status yet`)
          }
        },
        { timeout: 15000, interval: 50 }
      )
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe.skipIf(!existsSync(ARIA2))('with aria2c.exe present', () => {
  let folder: string
  let engine: ReturnType<typeof createAria2Engine>
  let events: Collected
  const servers: RangeServer[] = []

  async function serve(routes: Record<string, RouteSpec>): Promise<RangeServer> {
    const s = await startRangeServer(routes)
    servers.push(s)
    return s
  }

  function spec(url: string, name: string): EngineJobSpec {
    return { url, folder, fileName: name, connections: 4, headers: {}, continuePartial: false }
  }

  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), 'dm-engine-'))
    engine = createAria2Engine(ARIA2)
    await engine.init()
    events = collect(engine)
  })

  afterEach(async () => {
    await engine.dispose()
    await Promise.all(servers.splice(0).map((s) => s.close()))
    rmSync(folder, { recursive: true, force: true })
  })

  it('is ready after init', () => {
    expect(engine.status()).toBe('ready')
    expect(engine.kind).toBe('aria2')
  })

  it('downloads over several connections and the bytes match', async () => {
    const body = randomBytes(8 * MB)
    const s = await serve({ '/f.bin': { body, throttleBps: 4_000_000 } })
    const id = await engine.start(spec(s.url('/f.bin'), 'f.bin'))
    const done = await events.waitFor('done', id)
    expect(readFileSync(done.filePath).equals(body)).toBe(true)
    expect(new Set(s.requests('/f.bin').map((r) => r.range)).size).toBeGreaterThan(1)
    expect(events.all('progress').some((p) => p.connections > 1)).toBe(true)
    expect(engine.has(id)).toBe(false)
  })

  it('sends the given request headers', async () => {
    const s = await serve({ '/h.bin': { body: randomBytes(1024) } })
    const id = await engine.start({
      ...spec(s.url('/h.bin'), 'h.bin'),
      headers: { Referer: 'https://page.example/', Cookie: 'a=1' }
    })
    await events.waitFor('done', id)
    expect(s.requests('/h.bin')[0].headers).toMatchObject({
      referer: 'https://page.example/',
      cookie: 'a=1'
    })
  })

  it('pause stops progress and resume finishes the file', async () => {
    const body = randomBytes(6 * MB)
    const s = await serve({ '/p.bin': { body, throttleBps: 1_000_000 } })
    const id = await engine.start(spec(s.url('/p.bin'), 'p.bin'))
    await events.waitFor('progress', id)
    await engine.pause(id)
    const before = statSync(join(folder, 'p.bin')).size
    await sleep(1500)
    expect(statSync(join(folder, 'p.bin')).size).toBe(before)
    await engine.resume(id)
    expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
  })

  it('continues a partial file after the engine is replaced', async () => {
    const body = randomBytes(6 * MB)
    const s = await serve({ '/c.bin': { body, throttleBps: 1_000_000 } })
    await engine.start(spec(s.url('/c.bin'), 'c.bin'))
    await vi.waitFor(() => expect(events.all('progress').at(-1)!.doneBytes).toBeGreaterThan(MB), {
      timeout: 15000,
      interval: 50
    })
    await engine.dispose()
    expect(existsSync(controlFileFor(join(folder, 'c.bin')))).toBe(true)

    engine = createAria2Engine(ARIA2)
    await engine.init()
    events = collect(engine)
    const id = await engine.start({ ...spec(s.url('/c.bin'), 'c.bin'), continuePartial: true })
    expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
    const sent = s.requests('/c.bin').reduce((n, r) => n + r.bytesSent, 0)
    expect(sent).toBeLessThan(body.length * 1.5)
  })

  it('completes on one connection when the server has no ranges', async () => {
    const body = randomBytes(2 * MB)
    const s = await serve({ '/n.bin': { body, ranges: false } })
    const id = await engine.start(spec(s.url('/n.bin'), 'n.bin'))
    expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
    expect(events.all('progress').every((p) => p.connections <= 1)).toBe(true)
  })

  // Review Focus 2
  it('completes when the server sends no size', async () => {
    const body = randomBytes(2 * MB)
    const s = await serve({
      '/u.bin': { body, ranges: false, sendLength: false, throttleBps: 1_000_000 }
    })
    const id = await engine.start(spec(s.url('/u.bin'), 'u.bin'))
    expect(readFileSync((await events.waitFor('done', id)).filePath).equals(body)).toBe(true)
    const progress = events.all('progress')
    expect(progress.every((p) => p.totalBytes === null)).toBe(true)
    expect(progress.at(-1)!.doneBytes).toBe(body.length)
  })

  it('does not touch a file that is already under the name', async () => {
    const theirs = randomBytes(2200)
    writeFileSync(join(folder, 'own.bin'), theirs)
    const s = await serve({ '/own.bin': { body: randomBytes(200 * 1024) } })
    const id = await engine.start(spec(s.url('/own.bin'), 'own.bin'))
    expect((await events.waitFor('failed', id)).reason).toBe(
      'A file with this name is already there'
    )
    expect(readFileSync(join(folder, 'own.bin')).equals(theirs)).toBe(true)
  })

  it('fails with a plain reason on 404', async () => {
    const s = await serve({ '/missing': { body: Buffer.alloc(0), status: 404 } })
    const id = await engine.start(spec(s.url('/missing'), 'm.bin'))
    expect((await events.waitFor('failed', id)).reason).toBe('File not found on server')
    expect(engine.has(id)).toBe(false)
  })

  it('cancel forgets the job and leaves the partial file', async () => {
    const s = await serve({ '/k.bin': { body: randomBytes(6 * MB), throttleBps: 1_000_000 } })
    const id = await engine.start(spec(s.url('/k.bin'), 'k.bin'))
    await events.waitFor('progress', id)
    await engine.cancel(id)
    expect(engine.has(id)).toBe(false)
    expect(existsSync(join(folder, 'k.bin'))).toBe(true)
  })

  it('cancel has let go of the partial file by the time it returns', async () => {
    const s = await serve({ '/d.bin': { body: randomBytes(6 * MB), throttleBps: 1_000_000 } })
    const id = await engine.start(spec(s.url('/d.bin'), 'd.bin'))
    await events.waitFor('progress', id)
    await engine.cancel(id)
    const size = statSync(join(folder, 'd.bin')).size
    await sleep(1000)
    expect(statSync(join(folder, 'd.bin')).size).toBe(size)
    expect(() => rmSync(join(folder, 'd.bin'))).not.toThrow()
  })

  it('holds downloads to the speed limit, and lets go when it is lifted', async () => {
    const s = await serve({
      '/slow.bin': { body: randomBytes(384 * 1024) },
      '/fast.bin': { body: randomBytes(384 * 1024) }
    })
    await engine.setSpeedLimit(64 * 1024)
    const limited = Date.now()
    await events.waitFor('done', await engine.start(spec(s.url('/slow.bin'), 'slow.bin')))
    expect(Date.now() - limited).toBeGreaterThan(3000)

    await engine.setSpeedLimit(null)
    const free = Date.now()
    await events.waitFor('done', await engine.start(spec(s.url('/fast.bin'), 'fast.bin')))
    expect(Date.now() - free).toBeLessThan(3000)
  })

  it('applies the speed limit again after a crash', async () => {
    await engine.setSpeedLimit(64 * 1024)
    process.kill(engine.pid()!)
    await events.waitFor('restarted')
    const s = await serve({ '/after.bin': { body: randomBytes(384 * 1024) } })
    const started = Date.now()
    await events.waitFor('done', await engine.start(spec(s.url('/after.bin'), 'after.bin')))
    expect(Date.now() - started).toBeGreaterThan(3000)
  })

  it('restarts after a crash and announces it', async () => {
    process.kill(engine.pid()!)
    await events.waitForStatus('restarting')
    await events.waitForStatus('ready')
    await events.waitFor('restarted')
    expect(engine.status()).toBe('ready')
  })
})

// Review Focus 5
it('reports down, without throwing, when the program is missing', async () => {
  const e = createAria2Engine('C:\\nope\\aria2c.exe')
  const seen: EngineEvent[] = []
  e.on((event) => seen.push(event))
  await e.init()
  expect(e.status()).toBe('down')
  expect(seen).toContainEqual({ type: 'status', status: 'down' })
  await expect(
    e.start({
      url: 'http://127.0.0.1/x',
      folder: 'C:\\dl',
      fileName: 'x',
      connections: 1,
      headers: {}
    })
  ).rejects.toThrow('Download engine is not running')
})

it('names the control file aria2 keeps next to a partial file', () => {
  expect(controlFileFor('C:\\dl\\a.zip')).toBe('C:\\dl\\a.zip.aria2')
})
