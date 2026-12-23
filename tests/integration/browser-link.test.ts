import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFrameReader, decodeFrame, encodeFrame } from '../../src/main/capture/frames'
import { createBrowserLink, type BrowserLink } from '../../src/main/capture/link'
import type { Peer } from '../../src/main/capture/messages'
import { EXTENSION_ORIGIN, MAX_FRAME_BYTES } from '../../src/shared/capture'

const HELLO = { type: 'hello', protocol: 1, browser: 'edge' }

interface Client {
  socket: Socket
  /** Every frame the app has sent to this client, decoded. */
  frames: unknown[]
  closed: boolean
  send(message: unknown): void
  bytes(chunk: Buffer): void
}

interface Rig {
  link: BrowserLink
  linkFile: string
  /** What the link file holds. */
  written(): { pipe: string; token: string }
  messages: { peer: Peer; raw: unknown }[]
  gone: Peer[]
  changes: number
  /** Set: the rest of the app fails at the next message it is handed. */
  failing: boolean
  /** A local process opens the pipe. It has said nothing yet. */
  client(): Promise<Client>
  /** A relay that says what it should, for the extension. */
  relay(): Promise<Client>
}

/** Waits for what happens on the other side of a pipe, for two seconds at most. */
async function until(what: () => boolean): Promise<void> {
  const end = Date.now() + 2000
  while (!what()) {
    if (Date.now() > end) throw new Error('waited two seconds for nothing')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

let folder: string
let open: { link: BrowserLink; sockets: Socket[] }[] = []

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dm-link-'))
})

afterEach(async () => {
  for (const one of open) {
    for (const socket of one.sockets) socket.destroy()
    await one.link.stop()
  }
  open = []
  rmSync(folder, { recursive: true, force: true })
})

async function rig(linkFile = join(folder, 'link.json')): Promise<Rig> {
  const sockets: Socket[] = []
  const r: Rig = {
    link: undefined as unknown as BrowserLink,
    linkFile,
    written: () => JSON.parse(readFileSync(linkFile, 'utf8')),
    messages: [],
    gone: [],
    changes: 0,
    failing: false,
    client: () =>
      new Promise((resolve, reject) => {
        const socket = connect(r.written().pipe)
        sockets.push(socket)
        const c: Client = {
          socket,
          frames: [],
          closed: false,
          send: (message) => void socket.write(encodeFrame(message)),
          bytes: (chunk) => void socket.write(chunk)
        }
        const read = createFrameReader(
          (payload) => c.frames.push(decodeFrame(payload)),
          () => socket.destroy()
        )
        socket.on('data', read)
        // The app closing a pipe can show as an error on this side; "closed" is what is asked.
        socket.on('error', () => {})
        socket.on('close', () => (c.closed = true))
        socket.once('connect', () => resolve(c))
        socket.once('error', reject)
      }),
    relay: async () => {
      const c = await r.client()
      c.send({ type: 'link', token: r.written().token, origin: EXTENSION_ORIGIN })
      return c
    }
  }
  r.link = createBrowserLink({
    linkFile,
    onMessage: (peer, raw) => {
      if (r.failing) throw new Error('the app could not take this')
      r.messages.push({ peer, raw })
    },
    onGone: (peer) => void r.gone.push(peer),
    helloMs: 50
  })
  r.link.onChange(() => r.changes++)
  open.push({ link: r.link, sockets })
  await r.link.start()
  return r
}

describe('start() and stop()', () => {
  it('opens a pipe with a name nobody can guess and writes it down with a token', async () => {
    const r = await rig()
    const { pipe, token } = r.written()
    expect(pipe).toMatch(/^\\\\\.\\pipe\\download-manager-[0-9a-f]{32}$/)
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(Object.keys(r.written()).sort()).toEqual(['pipe', 'token'])
  })

  it('makes the folder of the link file when it is not there', async () => {
    const r = await rig(join(folder, 'browser-link', 'link.json'))
    expect(r.written().pipe).toContain('download-manager-')
  })

  it('uses another pipe and another token every time', async () => {
    const a = await rig(join(folder, 'a.json'))
    const b = await rig(join(folder, 'b.json'))
    expect(a.written().pipe).not.toBe(b.written().pipe)
    expect(a.written().token).not.toBe(b.written().token)
  })

  it('stop() removes the link file and closes every connection', async () => {
    const r = await rig()
    const linked = await r.relay()
    linked.send(HELLO)
    const silent = await r.client()
    await until(() => r.link.peers().length === 1)
    const pipe = r.written().pipe
    await r.link.stop()
    expect(existsSync(r.linkFile)).toBe(false)
    await until(() => linked.closed && silent.closed)
    expect(r.link.peers()).toEqual([])
    // The pipe itself is gone too: nobody can open it any more.
    const late = connect(pipe)
    const refused = await new Promise<boolean>((resolve) => {
      late.once('error', () => resolve(true))
      late.once('connect', () => resolve(false))
    })
    late.destroy()
    expect(refused).toBe(true)
  })

  it('stop() says nothing more to the rest of the app', async () => {
    const r = await rig()
    const linked = await r.relay()
    await until(() => r.link.peers().length === 1)
    const before = r.changes
    await r.link.stop()
    await until(() => linked.closed)
    await pause(30)
    expect(r.gone).toEqual([])
    expect(r.changes).toBe(before)
  })

  it('stop() before start() is harmless', async () => {
    const link = createBrowserLink({
      linkFile: join(folder, 'never.json'),
      onMessage: () => {},
      onGone: () => {}
    })
    await expect(link.stop()).resolves.toBeUndefined()
  })
})

describe('a relay with the right token and origin', () => {
  it('becomes a peer, named by what its browser says first', async () => {
    const r = await rig()
    const c = await r.relay()
    await until(() => r.link.peers().length === 1)
    expect(r.link.peers()[0].browser).toBe('other')
    expect(r.changes).toBe(1)
    c.send(HELLO)
    await until(() => r.messages.length === 1)
    expect(r.messages[0].raw).toEqual(HELLO)
    expect(r.messages[0].peer).toBe(r.link.peers()[0])
    expect(r.link.peers().map((peer) => peer.browser)).toEqual(['edge'])
    expect(r.changes).toBe(2)
  })

  it('is told what the app sends its peer, one frame for one message', async () => {
    const r = await rig()
    const c = await r.relay()
    await until(() => r.link.peers().length === 1)
    r.link.peers()[0].send({ type: 'accepted', offerId: 3 })
    await until(() => c.frames.length === 1)
    await pause(20)
    expect(c.frames).toEqual([{ type: 'accepted', offerId: 3 }])
  })

  it('may send its first frame and the hello in one piece', async () => {
    const r = await rig()
    const c = await r.client()
    c.bytes(
      Buffer.concat([
        encodeFrame({ type: 'link', token: r.written().token, origin: EXTENSION_ORIGIN }),
        encodeFrame(HELLO)
      ])
    )
    await until(() => r.messages.length === 1)
    expect(r.messages[0].raw).toEqual(HELLO)
    expect(r.link.peers().map((peer) => peer.browser)).toEqual(['edge'])
  })

  it('stays after the time a first frame may take', async () => {
    const r = await rig()
    const c = await r.relay()
    await until(() => r.link.peers().length === 1)
    await pause(120)
    expect(c.closed).toBe(false)
    expect(r.link.peers()).toHaveLength(1)
  })

  it('has everything from its browser passed on as it came', async () => {
    const r = await rig()
    const c = await r.relay()
    const offer = { type: 'offer', offerId: 1, cookie: 'a\r\nb', extra: [1, 2] }
    c.send(offer)
    c.send({ type: 'no such thing' })
    c.send('text')
    await until(() => r.messages.length === 3)
    expect(r.messages.map((m) => m.raw)).toEqual([offer, { type: 'no such thing' }, 'text'])
    // Only a hello names the browser, and only with a name the app knows.
    c.send({ type: 'offer', browser: 'chrome' })
    c.send({ type: 'hello', protocol: 1, browser: 'firefox' })
    await until(() => r.messages.length === 5)
    expect(r.link.peers()[0].browser).toBe('other')
    expect(r.changes).toBe(1)
  })

  it('has a frame that is not JSON dropped, and what follows still arrives', async () => {
    const r = await rig()
    const c = await r.relay()
    const junk = Buffer.from('nope')
    const head = Buffer.alloc(4)
    head.writeUInt32LE(junk.length, 0)
    c.bytes(Buffer.concat([head, junk]))
    c.send(HELLO)
    await until(() => r.messages.length === 1)
    expect(r.messages[0].raw).toEqual(HELLO)
    expect(c.closed).toBe(false)
  })

  it('is closed at a frame bigger than a browser may send', async () => {
    const r = await rig()
    const c = await r.relay()
    await until(() => r.link.peers().length === 1)
    const head = Buffer.alloc(4)
    head.writeUInt32LE(MAX_FRAME_BYTES + 1, 0)
    c.bytes(head)
    await until(() => c.closed)
    await until(() => r.gone.length === 1)
    expect(r.link.peers()).toEqual([])
    expect(r.messages).toEqual([])
  })

  it('is closed when the app fails at what it sent, and the app goes on', async () => {
    const r = await rig()
    const c = await r.relay()
    await until(() => r.link.peers().length === 1)
    r.failing = true
    c.send(HELLO)
    await until(() => c.closed)
    await until(() => r.gone.length === 1)
    r.failing = false
    // The next relay finds the app as it was.
    const next = await r.relay()
    next.send(HELLO)
    await until(() => r.messages.length === 1)
    expect(r.link.peers()).toHaveLength(1)
  })

  it('that goes away is reported, and is no peer any more', async () => {
    const r = await rig()
    const c = await r.relay()
    await until(() => r.link.peers().length === 1)
    const peer = r.link.peers()[0]
    c.socket.destroy()
    await until(() => r.gone.length === 1)
    expect(r.gone[0]).toBe(peer)
    expect(r.link.peers()).toEqual([])
    expect(r.changes).toBe(2)
  })

  it('cannot be told anything once it is gone, and that is no error', async () => {
    const r = await rig()
    const c = await r.relay()
    await until(() => r.link.peers().length === 1)
    const peer = r.link.peers()[0]
    c.socket.destroy()
    await until(() => r.gone.length === 1)
    expect(() => peer.send({ type: 'accepted', offerId: 3 })).not.toThrow()
  })

  it('next to another one: two peers with their own ids, each told its own', async () => {
    const r = await rig()
    const a = await r.relay()
    await until(() => r.link.peers().length === 1)
    const b = await r.relay()
    await until(() => r.link.peers().length === 2)
    const [first, second] = r.link.peers()
    expect(first.id).not.toBe(second.id)
    second.send({ type: 'declined', offerId: 9 })
    await until(() => b.frames.length === 1)
    await pause(20)
    expect(a.frames).toEqual([])
    b.send(HELLO)
    await until(() => r.messages.length === 1)
    expect(r.messages[0].peer).toBe(second)
    expect(first.browser).toBe('other')
  })
})

describe('anything else that opens the pipe', () => {
  const OTHER_ORIGIN = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/'
  const big = Buffer.alloc(4)
  big.writeUInt32LE(MAX_FRAME_BYTES + 1, 0)
  const notJson = Buffer.concat([Buffer.from([4, 0, 0, 0]), Buffer.from('nope')])

  it.each<[string, (token: string) => unknown]>([
    ['a wrong token', () => ({ type: 'link', token: 'f'.repeat(64), origin: EXTENSION_ORIGIN })],
    [
      'a token cut short',
      (token) => ({ type: 'link', token: token.slice(0, 63), origin: EXTENSION_ORIGIN })
    ],
    [
      'a token with something after it',
      (token) => ({ type: 'link', token: token + '0', origin: EXTENSION_ORIGIN })
    ],
    [
      'a token in capitals',
      (token) => ({ type: 'link', token: token.toUpperCase() + 'G', origin: EXTENSION_ORIGIN })
    ],
    ['no token', () => ({ type: 'link', origin: EXTENSION_ORIGIN })],
    ['a token that is not text', () => ({ type: 'link', token: 5, origin: EXTENSION_ORIGIN })],
    [
      'the right token for another extension',
      (token) => ({ type: 'link', token, origin: OTHER_ORIGIN })
    ],
    ['the right token and no origin', (token) => ({ type: 'link', token })],
    [
      'the right token under another type',
      (token) => ({ type: 'hello', token, origin: EXTENSION_ORIGIN })
    ],
    ['a hello where the first frame belongs', () => HELLO],
    ['a list', (token) => [{ type: 'link', token, origin: EXTENSION_ORIGIN }]],
    ['nothing', () => null]
  ])('is closed with %s, and nothing it says is heard', async (_name, first) => {
    const r = await rig()
    const c = await r.client()
    c.bytes(Buffer.concat([encodeFrame(first(r.written().token)), encodeFrame(HELLO)]))
    await until(() => c.closed)
    await pause(20)
    expect(r.messages).toEqual([])
    expect(r.link.peers()).toEqual([])
    expect(r.changes).toBe(0)
    expect(r.gone).toEqual([])
    expect(c.frames).toEqual([])
  })

  it.each<[string, Buffer]>([
    ['a first frame that is not JSON', notJson],
    ['a frame that says it is bigger than a browser may send', big]
  ])('is closed with %s', async (_name, first) => {
    const r = await rig()
    const c = await r.client()
    c.bytes(Buffer.concat([first, encodeFrame(HELLO)]))
    await until(() => c.closed)
    await pause(20)
    expect(r.messages).toEqual([])
    expect(r.link.peers()).toEqual([])
  })

  it.each<[string, Buffer | null]>([
    ['nothing', null],
    ['half a frame', Buffer.from([40, 0])]
  ])('is closed when it sends %s for 50 ms', async (_name, first) => {
    const r = await rig()
    const c = await r.client()
    if (first) c.bytes(first)
    const from = Date.now()
    await until(() => c.closed)
    expect(Date.now() - from).toBeGreaterThanOrEqual(40)
    expect(r.messages).toEqual([])
    expect(r.link.peers()).toEqual([])
  })
})
