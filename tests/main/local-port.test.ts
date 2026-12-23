import { EventEmitter } from 'node:events'
import { createServer } from 'node:net'
import { listenLocal, REFUSED_PORTS, type Listening } from '../helpers/local-port'

/** A stand-in server that listens on the next port it is given, one per listen call. */
function fakeServer(ports: number[]): {
  server: Listening
  listen: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
} {
  const emitter = new EventEmitter()
  let current = 0
  const queue = [...ports]
  const listen = vi.fn(() => {
    current = queue.shift() ?? 0
    setImmediate(() => emitter.emit('listening'))
    return emitter
  })
  const close = vi.fn((done?: () => void) => {
    done?.()
    return emitter
  })
  const server = Object.assign(emitter, {
    listen,
    close,
    address: () => ({ address: '127.0.0.1', family: 'IPv4', port: current })
  }) as unknown as Listening
  return { server, listen, close }
}

describe('REFUSED_PORTS', () => {
  it('holds the 82 ports the Fetch standard refuses', () => {
    expect(REFUSED_PORTS.size).toBe(82)
    for (const port of [1720, 5060, 5061, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697]) {
      expect(REFUSED_PORTS.has(port)).toBe(true)
    }
    for (const port of [2049, 6000, 10080]) expect(REFUSED_PORTS.has(port)).toBe(true)
    for (const port of [80, 443, 8080, 49152]) expect(REFUSED_PORTS.has(port)).toBe(false)
  })

  it("is this runtime's own list: fetch refuses every one before it connects", async () => {
    for (const port of REFUSED_PORTS) {
      const failure = await fetch(`http://127.0.0.1:${port}/`).then(
        () => null,
        (error: unknown) => error
      )
      expect(failure, `port ${port}`).toBeInstanceOf(TypeError)
      expect((failure as { cause?: { message?: string } }).cause?.message, `port ${port}`).toBe(
        'bad port'
      )
    }
  })
})

describe('listenLocal', () => {
  it('listens again for as long as the port is one fetch refuses', async () => {
    const { server, listen, close } = fakeServer([6667, 5060, 40123])
    expect(await listenLocal(server)).toBe(40123)
    expect(listen).toHaveBeenCalledTimes(3)
    for (const call of listen.mock.calls) expect(call).toEqual([0, '127.0.0.1'])
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('answers the port a real server listens on', async () => {
    const server = createServer()
    try {
      const port = await listenLocal(server)
      expect(REFUSED_PORTS.has(port)).toBe(false)
      expect(server.address()).toMatchObject({ address: '127.0.0.1', port })
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('rejects when listening fails', async () => {
    const fail = new Error('listen EADDRINUSE')
    const emitter = new EventEmitter()
    const server = Object.assign(emitter, {
      listen: () => {
        setImmediate(() => emitter.emit('error', fail))
        return emitter
      },
      close: vi.fn(),
      address: () => null
    }) as unknown as Listening
    await expect(listenLocal(server)).rejects.toBe(fail)
  })
})
