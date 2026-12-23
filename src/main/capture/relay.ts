import { readFile } from 'node:fs/promises'
import { connect, type Socket } from 'node:net'
import { EXTENSION_ORIGIN, type LinkHello, type RelayMessage } from '../../shared/capture'
import { createFrameReader, encodeFrame, frameOf } from './frames'

/**
 * The relay is the small program a browser starts for the extension. It stands
 * between the browser (its standard input and output) and the running app (the
 * pipe named in the link file) and passes whole frames both ways. It is the app's
 * own exe running as plain Node, so nothing here may need Electron.
 */
export interface RelayIo {
  /** From the browser. */
  input: NodeJS.ReadableStream
  /** To the browser. Only frames may ever be written here. */
  output: NodeJS.WritableStream
  /** The extension the browser started the relay for. */
  origin: string | undefined
  linkFile: string
  /** How long to wait before looking for the app again. */
  retryMs?: number
  exit(code: number): void
}

const RETRY_MS = 2000
/** The app's own pipes and tokens. The relay opens nothing else, whatever the link file says. */
const APP_PIPE = /^\\\\\.\\pipe\\download-manager-[0-9a-f]{32}$/
const TOKEN = /^[0-9a-f]{64}$/

/** What the launcher and the browser hand the relay on its command line. */
export function relayArgs(argv: string[]): { origin: string | undefined; linkFile: string } {
  const link = argv.find((arg) => arg.startsWith('--link='))
  return {
    origin: argv.find((arg) => arg.startsWith('chrome-extension://')),
    linkFile: link === undefined ? '' : link.slice('--link='.length)
  }
}

/** Where the app listens, or null while there is no link file an app of this kind wrote. */
async function readLink(linkFile: string): Promise<{ pipe: string; token: string } | null> {
  try {
    const link: unknown = JSON.parse(await readFile(linkFile, 'utf8'))
    if (typeof link !== 'object' || link === null) return null
    const { pipe, token } = link as Record<string, unknown>
    if (typeof pipe !== 'string' || typeof token !== 'string') return null
    return APP_PIPE.test(pipe) && TOKEN.test(token) ? { pipe, token } : null
  } catch {
    return null
  }
}

export function runRelay(io: RelayIo): void {
  // Only the extension may talk to the app. Anything else gets no answer at all.
  if (io.origin !== EXTENSION_ORIGIN || io.linkFile === '') return io.exit(1)
  const origin = io.origin
  const retryMs = io.retryMs ?? RETRY_MS
  /** The pipe to the app, once it is open. */
  let app: Socket | null = null
  /** The pipe being opened or open, to close it when the relay leaves. */
  let current: Socket | null = null
  /** What the browser was told last. */
  let told: boolean | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let left = false

  function leave(code: number): void {
    if (left) return
    left = true
    clearTimeout(timer)
    current?.destroy()
    io.exit(code)
  }

  function tell(running: boolean): void {
    if (left || told === running) return
    told = running
    const message: RelayMessage = { type: 'app', running }
    io.output.write(encodeFrame(message))
  }

  function away(): void {
    if (left) return
    tell(false)
    timer = setTimeout(look, retryMs)
  }

  /** Looks for the app. Its end, however it comes, is away(), which looks again later. */
  function look(): void {
    void readLink(io.linkFile).then((link) => {
      if (left) return
      if (link === null) return away()
      const socket = connect(link.pipe)
      current = socket
      socket.once('connect', () => {
        const hello: LinkHello = { type: 'link', token: link.token, origin }
        socket.write(encodeFrame(hello))
        app = socket
        tell(true)
      })
      socket.on(
        'data',
        createFrameReader(
          (payload) => {
            if (!left) io.output.write(frameOf(payload))
          },
          // More than a browser takes: the app's side is closed and looked for again.
          () => socket.destroy()
        )
      )
      // A pipe that is not there, or that breaks: "close" follows.
      socket.on('error', () => {})
      socket.on('close', () => {
        if (app === socket) app = null
        if (current === socket) current = null
        away()
      })
    })
  }

  const fromBrowser = createFrameReader(
    (payload) => {
      // While the app is away the browser keeps its downloads: nothing is kept for later.
      if (app !== null && !left) app.write(frameOf(payload))
    },
    () => leave(1)
  )
  io.input.on('data', (chunk: Buffer | string) => {
    fromBrowser(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  })
  // The browser closed its side, or went away: there is nobody left to relay for.
  io.input.on('end', () => leave(0))
  io.input.on('close', () => leave(0))
  io.input.on('error', () => leave(0))
  io.output.on('error', () => leave(0))

  look()
}
