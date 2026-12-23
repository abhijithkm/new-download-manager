import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { createFrameReader, decodeFrame, encodeFrame } from '../../src/main/capture/frames'
import { createBrowserLink, type BrowserLink } from '../../src/main/capture/link'
import type { Peer } from '../../src/main/capture/messages'
import { relayArgs, runRelay } from '../../src/main/capture/relay'
import { EXTENSION_ORIGIN, MAX_FRAME_BYTES } from '../../src/shared/capture'
import { pause, until } from '../helpers/wait'

const RUNNING = { type: 'app', running: true }
const AWAY = { type: 'app', running: false }
const HELLO = { type: 'hello', protocol: 1, browser: 'edge' }
const APP_PIPE = '\\\\.\\pipe\\download-manager-'
const TOKEN = 'ab'.repeat(32)

/** The app's side: a real link. It writes the link file when it starts. */
interface App {
  link: BrowserLink
  messages: unknown[]
  gone: Peer[]
}

/** The browser's side of a relay it has started. */
interface Browser {
  /** What the relay wrote for the browser, frame by frame. */
  frames: unknown[]
  /** How many bytes the relay wrote. */
  written: number
  /** What the relay left with. */
  exits: number[]
  send(message: unknown): void
  bytes(chunk: Buffer): void
  /** The browser closes its side. */
  end(): void
}

/** Something on a pipe that is not the app. */
interface FakeApp {
  /** The payload of every frame each connection sent, in the order the connections came. */
  heard: Buffer[][]
}

let folder: string
let linkFile: string
let cleanup: (() => void | Promise<void>)[] = []

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dm-relay-'))
  linkFile = join(folder, 'link.json')
})

afterEach(async () => {
  for (const undo of cleanup.reverse()) await undo()
  cleanup = []
  rmSync(folder, { recursive: true, force: true })
})

function app(): App {
  const a: App = { link: undefined as unknown as BrowserLink, messages: [], gone: [] }
  a.link = createBrowserLink({
    linkFile,
    onMessage: (_peer, raw) => void a.messages.push(raw),
    onGone: (peer) => void a.gone.push(peer)
  })
  cleanup.push(() => a.link.stop())
  return a
}

function browser(over: { origin?: string | undefined; linkFile?: string } = {}): Browser {
  const input = new PassThrough()
  const output = new PassThrough()
  const b: Browser = {
    frames: [],
    written: 0,
    exits: [],
    send: (message) => void input.write(encodeFrame(message)),
    bytes: (chunk) => void input.write(chunk),
    end: () => void input.end()
  }
  const read = createFrameReader(
    (payload) => b.frames.push(decodeFrame(payload)),
    () => b.frames.push('a frame bigger than a browser takes')
  )
  output.on('data', (chunk: Buffer) => {
    b.written += chunk.length
    read(chunk)
  })
  runRelay({
    input,
    output,
    origin: 'origin' in over ? over.origin : EXTENSION_ORIGIN,
    linkFile: over.linkFile ?? linkFile,
    retryMs: 20,
    exit: (code) => void b.exits.push(code)
  })
  cleanup.push(() => void input.end())
  return b
}

/** Listens on a pipe. heardFirst is called when a connection's first frame has arrived. */
async function fakeApp(
  pipe: string,
  heardFirst?: (socket: Socket, connection: number) => void
): Promise<FakeApp> {
  const fake: FakeApp = { heard: [] }
  const sockets: Socket[] = []
  const server = createServer((socket) => {
    const payloads: Buffer[] = []
    const connection = fake.heard.push(payloads)
    sockets.push(socket)
    socket.on(
      'data',
      createFrameReader(
        (payload) => {
          payloads.push(Buffer.from(payload))
          if (payloads.length === 1) heardFirst?.(socket, connection)
        },
        () => socket.destroy()
      )
    )
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => server.listen(pipe, resolve))
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      })
  )
  return fake
}

function tooBig(): Buffer {
  const head = Buffer.alloc(4)
  head.writeUInt32LE(MAX_FRAME_BYTES + 1, 0)
  return head
}

describe('a relay started for anything but the extension', () => {
  it.each<[string, string | undefined]>([
    ['nobody', undefined],
    ['another extension', 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/'],
    ['the extension without the stroke at the end', EXTENSION_ORIGIN.slice(0, -1)],
    ['a web page', 'https://example.com/']
  ])('leaves with 1 and writes nothing: %s', async (_name, origin) => {
    const a = app()
    await a.link.start()
    const b = browser({ origin })
    await until(() => b.exits.length === 1)
    await pause(60)
    expect(b.exits).toEqual([1])
    expect(b.written).toBe(0)
    expect(a.link.peers()).toEqual([])
  })

  it('leaves with 1 when nobody told it where the link file is', async () => {
    const b = browser({ linkFile: '' })
    await until(() => b.exits.length === 1)
    expect(b.exits).toEqual([1])
    expect(b.written).toBe(0)
  })
})

describe('a relay started for the extension', () => {
  it('says once that the app is not running while there is no link file', async () => {
    const b = browser()
    await until(() => b.frames.length === 1)
    await pause(100)
    expect(b.frames).toEqual([AWAY])
    expect(b.exits).toEqual([])
  })

  it('says that the app runs as soon as it starts, and passes frames both ways as they are', async () => {
    const b = browser()
    await until(() => b.frames.length === 1)
    const a = app()
    await a.link.start()
    await until(() => b.frames.length === 2)
    expect(b.frames).toEqual([AWAY, RUNNING])
    const offer = {
      type: 'offer',
      offerId: 1,
      fileName: 'é中.zip',
      cookie: 'k=' + 'v'.repeat(60000),
      extra: [1, { a: null }]
    }
    b.send(offer)
    await until(() => a.messages.length === 1)
    expect(a.messages[0]).toEqual(offer)
    a.link.peers()[0].send({ type: 'accepted', offerId: 3 })
    await until(() => b.frames.length === 3)
    expect(b.frames[2]).toEqual({ type: 'accepted', offerId: 3 })
  })

  it('says first thing that the app runs when it runs already', async () => {
    const a = app()
    await a.link.start()
    const b = browser()
    await until(() => b.frames.length === 1)
    await pause(60)
    expect(b.frames).toEqual([RUNNING])
  })

  it('says once that the app stopped, and finds it again under a new pipe and token', async () => {
    const first = app()
    await first.link.start()
    const b = browser()
    await until(() => b.frames.length === 1)
    await first.link.stop()
    await until(() => b.frames.length === 2)
    await pause(80)
    expect(b.frames).toEqual([RUNNING, AWAY])
    const second = app()
    await second.link.start()
    await until(() => b.frames.length === 3)
    expect(b.frames[2]).toEqual(RUNNING)
    b.send(HELLO)
    await until(() => second.messages.length === 1)
    expect(second.messages).toEqual([HELLO])
    expect(first.messages).toEqual([])
  })

  it('drops what the browser sends while the app is away', async () => {
    const b = browser()
    await until(() => b.frames.length === 1)
    b.send({ type: 'offer', offerId: 1 })
    b.send({ type: 'offer', offerId: 2 })
    b.send({ type: 'offer', offerId: 3 })
    await pause(40)
    const a = app()
    await a.link.start()
    await until(() => b.frames.length === 2)
    b.send({ type: 'offer', offerId: 4 })
    await until(() => a.messages.length === 1)
    await pause(40)
    expect(a.messages).toEqual([{ type: 'offer', offerId: 4 }])
  })

  it('passes a frame on that arrives in small pieces', async () => {
    const a = app()
    await a.link.start()
    const b = browser()
    await until(() => b.frames.length === 1)
    for (const byte of encodeFrame(HELLO)) b.bytes(Buffer.from([byte]))
    await until(() => a.messages.length === 1)
    expect(a.messages).toEqual([HELLO])
  })

  it('sends the token and its origin first, then the frames byte for byte', async () => {
    const pipe = APP_PIPE + randomBytes(16).toString('hex')
    const fake = await fakeApp(pipe)
    writeFileSync(linkFile, JSON.stringify({ pipe, token: TOKEN }))
    const b = browser()
    await until(() => b.frames.length === 1)
    // Not the way this app writes JSON: the relay must not read it and write it again.
    const odd = Buffer.from('{ "type" : "x" ,"n":1.0, "t":"\\u00e9"}')
    const head = Buffer.alloc(4)
    head.writeUInt32LE(odd.length, 0)
    b.bytes(Buffer.concat([head, odd]))
    await until(() => fake.heard.length === 1 && fake.heard[0].length === 2)
    expect(JSON.parse(fake.heard[0][0].toString('utf8'))).toEqual({
      type: 'link',
      token: TOKEN,
      origin: EXTENSION_ORIGIN
    })
    expect(fake.heard[0][1].equals(odd)).toBe(true)
  })

  it('takes a link file whose pipe is gone for "not running"', async () => {
    writeFileSync(linkFile, JSON.stringify({ pipe: APP_PIPE + '0'.repeat(32), token: TOKEN }))
    const b = browser()
    await until(() => b.frames.length === 1)
    await pause(80)
    expect(b.frames).toEqual([AWAY])
  })

  it.each<[string, string]>([
    ['nothing', ''],
    ['something that is not JSON', 'nope'],
    ['a list', '[]'],
    ['a pipe that is not text', JSON.stringify({ pipe: 5, token: TOKEN })],
    ['no token', JSON.stringify({ pipe: APP_PIPE + '0'.repeat(32) })],
    [
      'a token that is not 64 hex characters',
      JSON.stringify({ pipe: APP_PIPE + '0'.repeat(32), token: 'x' })
    ]
  ])('takes a link file that holds %s for "not running"', async (_name, text) => {
    writeFileSync(linkFile, text)
    const b = browser()
    await until(() => b.frames.length === 1)
    await pause(60)
    expect(b.frames).toEqual([AWAY])
    expect(b.exits).toEqual([])
  })

  it("never opens a pipe that is not the app's own", async () => {
    const pipe = '\\\\.\\pipe\\dm-test-other-' + randomBytes(16).toString('hex')
    const fake = await fakeApp(pipe)
    writeFileSync(linkFile, JSON.stringify({ pipe, token: TOKEN }))
    const b = browser()
    await until(() => b.frames.length === 1)
    await pause(80)
    expect(fake.heard).toEqual([])
    expect(b.frames).toEqual([AWAY])
  })

  it("closes the app's side at a frame bigger than a browser takes, and connects again", async () => {
    const pipe = APP_PIPE + randomBytes(16).toString('hex')
    const fake = await fakeApp(pipe, (socket, connection) => {
      if (connection === 1) socket.write(tooBig())
    })
    writeFileSync(linkFile, JSON.stringify({ pipe, token: TOKEN }))
    const b = browser()
    await until(() => b.frames.length === 3)
    expect(b.frames).toEqual([RUNNING, AWAY, RUNNING])
    await until(() => fake.heard.length === 2 && fake.heard[1].length === 1)
    expect(JSON.parse(fake.heard[1][0].toString('utf8'))).toMatchObject({
      type: 'link',
      token: TOKEN
    })
    expect(b.exits).toEqual([])
  })

  it('leaves with 0 when the browser closes its side, and the app sees it go', async () => {
    const a = app()
    await a.link.start()
    const b = browser()
    await until(() => a.link.peers().length === 1)
    b.end()
    await until(() => b.exits.length === 1)
    expect(b.exits).toEqual([0])
    await until(() => a.gone.length === 1)
    expect(a.link.peers()).toEqual([])
  })

  it('leaves with 1 at a frame from the browser bigger than it may send', async () => {
    const a = app()
    await a.link.start()
    const b = browser()
    await until(() => a.link.peers().length === 1)
    b.bytes(tooBig())
    await until(() => b.exits.length === 1)
    expect(b.exits).toEqual([1])
    await until(() => a.gone.length === 1)
  })

  it('does nothing more once it has left', async () => {
    const b = browser()
    await until(() => b.frames.length === 1)
    b.end()
    await until(() => b.exits.length === 1)
    const a = app()
    await a.link.start()
    await pause(80)
    expect(a.link.peers()).toEqual([])
    expect(b.frames).toEqual([AWAY])
    expect(b.exits).toEqual([0])
  })
})

describe('relayArgs', () => {
  it('reads the link file and the origin from what the launcher and the browser hand over', () => {
    expect(
      relayArgs([
        'C:\\Apps\\dm\\download-manager.exe',
        'C:\\Apps\\dm\\resources\\app.asar\\out\\main\\native-host.js',
        '--link=C:\\Users\\me\\AppData\\Roaming\\download-manager\\browser-link\\link.json',
        EXTENSION_ORIGIN,
        '--parent-window=0'
      ])
    ).toEqual({
      origin: EXTENSION_ORIGIN,
      linkFile: 'C:\\Users\\me\\AppData\\Roaming\\download-manager\\browser-link\\link.json'
    })
  })

  it('has neither when nothing was handed over', () => {
    expect(relayArgs(['node', 'native-host.js'])).toEqual({ origin: undefined, linkFile: '' })
  })

  it('takes the first origin, the one the browser puts in front', () => {
    expect(
      relayArgs(['exe', 'js', '--link=x', 'chrome-extension://first/', EXTENSION_ORIGIN]).origin
    ).toBe('chrome-extension://first/')
  })

  it('keeps a link path with an equals sign in it whole', () => {
    expect(relayArgs(['exe', 'js', '--link=C:\\a=b\\link.json']).linkFile).toBe(
      'C:\\a=b\\link.json'
    )
  })
})
