import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { EXTENSION_ORIGIN } from '../../shared/capture'
import { createFrameReader, decodeFrame, encodeFrame } from './frames'
import { parseMessage, type Peer } from './messages'

/**
 * The app's end of the browser link: a named pipe on this computer. A browser starts
 * the relay, the relay reads the pipe's name and a token from the link file and
 * connects. Whatever else opens the pipe is closed before anything it says is heard.
 */
export interface BrowserLink {
  /** Opens the pipe, then writes { pipe, token } to the link file. */
  start(): Promise<void>
  peers(): Peer[]
  /** A browser came, went, or said which one it is. */
  onChange(cb: () => void): () => void
  /** Closes every connection and the pipe, and removes the link file. */
  stop(): Promise<void>
}

export interface BrowserLinkDeps {
  /** Where the relay finds the pipe's name and the token. Only this user can read it. */
  linkFile: string
  /** Something a browser sent, as it came: nothing in it has been checked. */
  onMessage(peer: Peer, raw: unknown): void
  onGone(peer: Peer): void
  /** How long a new connection has to say who it is. */
  helloMs?: number
}

const PIPE_PREFIX = '\\\\.\\pipe\\download-manager-'
const HELLO_MS = 5000

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest()
}

export function createBrowserLink(deps: BrowserLinkDeps): BrowserLink {
  const helloMs = deps.helloMs ?? HELLO_MS
  const listeners = new Set<() => void>()
  /** Every open connection, also those that have not said who they are. */
  const sockets = new Set<Socket>()
  const peers = new Map<Socket, Peer>()
  let server: Server | null = null
  let token = ''
  let nextId = 1

  function changed(): void {
    for (const cb of [...listeners]) cb()
  }

  /** Compared in constant time, whatever was sent: how long it takes says nothing about the token. */
  function sameToken(given: unknown): boolean {
    return (
      typeof given === 'string' && token !== '' && timingSafeEqual(digest(given), digest(token))
    )
  }

  /** The relay's first frame: the token from the link file, and the extension its browser started it for. */
  function isLinkHello(message: unknown): boolean {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return false
    const m = message as Record<string, unknown>
    return m.type === 'link' && sameToken(m.token) && m.origin === EXTENSION_ORIGIN
  }

  function accept(socket: Socket): void {
    sockets.add(socket)
    let peer: Peer | null = null
    const tooLate = setTimeout(() => socket.destroy(), helloMs)

    function take(payload: Buffer): void {
      // Frames that arrived together with one that closed the connection are not heard.
      if (socket.destroyed) return
      const message = decodeFrame(payload)
      if (peer === null) {
        if (!isLinkHello(message)) return void socket.destroy()
        clearTimeout(tooLate)
        peer = {
          id: nextId++,
          browser: 'other',
          send: (out) => {
            if (!socket.destroyed) socket.write(encodeFrame(out))
          }
        }
        peers.set(socket, peer)
        changed()
        return
      }
      // Not JSON: there is nothing to pass on.
      if (message === undefined) return
      // The one thing read here: which browser this is, from its hello.
      const isHello =
        typeof message === 'object' &&
        message !== null &&
        (message as { type?: unknown }).type === 'hello'
      const hello = isHello ? parseMessage(message) : null
      if (hello?.type === 'hello' && hello.browser !== peer.browser) {
        peer.browser = hello.browser
        changed()
      }
      try {
        deps.onMessage(peer, message)
      } catch {
        // What the app cannot take ends this connection, never the app. The browser
        // sees the link go and keeps its downloads; the relay connects again.
        socket.destroy()
      }
    }

    socket.on(
      'data',
      createFrameReader(take, () => socket.destroy())
    )
    // A pipe that breaks is a pipe that closed: "close" follows.
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      clearTimeout(tooLate)
      sockets.delete(socket)
      // After stop() the list is empty already, and nothing more is reported.
      const was = peers.get(socket)
      if (!was) return
      peers.delete(socket)
      deps.onGone(was)
      changed()
    })
  }

  return {
    async start() {
      if (server) return
      const pipe = PIPE_PREFIX + randomBytes(16).toString('hex')
      token = randomBytes(32).toString('hex')
      const opened = createServer(accept)
      await new Promise<void>((resolve, reject) => {
        opened.once('error', reject)
        opened.listen(pipe, () => {
          opened.off('error', reject)
          resolve()
        })
      })
      // A connection that fails while it is taken leaves the pipe open for the next one.
      opened.on('error', () => {})
      server = opened
      await mkdir(dirname(deps.linkFile), { recursive: true })
      await writeFile(deps.linkFile, JSON.stringify({ pipe, token }))
    },

    peers: () => [...peers.values()],

    onChange(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },

    async stop() {
      const closing = server
      server = null
      token = ''
      const closed = closing
        ? new Promise<void>((resolve) => closing.close(() => resolve()))
        : Promise.resolve()
      peers.clear()
      for (const socket of sockets) socket.destroy()
      try {
        await rm(deps.linkFile, { force: true })
      } finally {
        await closed
      }
    }
  }
}
