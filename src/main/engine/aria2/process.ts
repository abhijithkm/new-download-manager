import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { win32 as path } from 'node:path'
import { connectAria2Rpc } from './rpc'

export interface Aria2Endpoint {
  port: number
  secret: string
}

export interface TorrentSetup {
  /**
   * Where aria2 keeps its table of other computers (dht.dat) and saves the torrent files it
   * fetches for magnet links (incoming\<n>).
   */
  folder: string
  /**
   * For tests and rehearsals: every port is opened on 127.0.0.1 only, and nobody outside
   * this computer is asked.
   */
  onlyThisComputer?: boolean
  /** A torrent that gets no byte for this many seconds stops. Without it, 1800. */
  stopAfterSeconds?: number
  /** aria2's port for other computers. Without it aria2 picks one from 6881 to 6999. */
  listenPort?: number
}

export interface Aria2Process {
  /** Resolves once aria2.getVersion answers. */
  start(): Promise<Aria2Endpoint>
  stop(): Promise<void>
  pid(): number | null
  /** Called when a started aria2 ends. unexpected is false after stop(). */
  onExit(cb: (unexpected: boolean) => void): () => void
}

const START_TIMEOUT_MS = 5000
const START_RETRY_MS = 100
const PAUSE_WAIT_MS = 2000
const PAUSE_POLL_MS = 50
const STOP_AFTER_SECONDS = 1800

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Ports nobody listens on, no two of them the same: each is held until all are found. */
async function freePorts(count: number): Promise<number[]> {
  const servers = Array.from({ length: count }, () => createServer().listen(0, '127.0.0.1'))
  await Promise.all(servers.map((server) => once(server, 'listening')))
  const ports = servers.map((server) => (server.address() as AddressInfo).port)
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
  return ports
}

/** Whom aria2 may ask who has a torrent, beside the trackers the torrent names. */
function searchArguments(torrents?: TorrentSetup): string[] {
  if (!torrents) return ['--enable-dht=false']
  if (torrents.onlyThisComputer) return ['--enable-dht=false', '--interface=127.0.0.1']
  return [
    '--enable-dht=true',
    `--dht-file-path=${path.join(torrents.folder, 'dht.dat')}`,
    // A fresh aria2 knows no other computer. This one tells it of the first few.
    '--dht-entry-point=router.bittorrent.com:6881'
  ]
}

/** What aria2 is started with. Without torrents it asks nobody who has one. */
export function argumentsFor(port: number, secret: string, torrents?: TorrentSetup): string[] {
  return [
    '--enable-rpc=true',
    '--rpc-listen-all=false',
    `--rpc-listen-port=${port}`,
    `--rpc-secret=${secret}`,
    `--stop-with-process=${process.pid}`,
    // The app's own queue decides what runs.
    '--max-concurrent-downloads=100',
    // A job continues a file only when it says so: a file that is merely
    // under the same name is never taken over.
    '--continue=false',
    '--auto-file-renaming=false',
    '--allow-overwrite=false',
    // The answer to an address is saved as it is. A metalink or torrent
    // answer must not make aria2 fetch files nobody asked for.
    '--follow-metalink=false',
    '--follow-torrent=false',
    '--file-allocation=none',
    '--auto-save-interval=10',
    '--max-tries=5',
    '--retry-wait=5',
    '--min-split-size=1M',
    // A torrent file of 16 MB fits into one request.
    '--rpc-max-request-size=32M',
    // The app keeps the torrent file itself. aria2 must not put a copy beside the download.
    '--rpc-save-upload-metadata=false',
    // Sending to others stops when the download is done.
    '--seed-time=0',
    // Pieces run over the ends of files: parts of files nobody chose go at the end.
    '--bt-remove-unselected-file=true',
    // Nobody in the home network is told what is downloaded here.
    '--bt-enable-lpd=false',
    '--enable-dht6=false',
    // Else a torrent nobody shares would hold its place in the queue for ever.
    `--bt-stop-timeout=${torrents?.stopAfterSeconds ?? STOP_AFTER_SECONDS}`,
    ...searchArguments(torrents),
    ...(torrents?.listenPort === undefined ? [] : [`--listen-port=${torrents.listenPort}`]),
    '--summary-interval=0',
    '--console-log-level=warn'
  ]
}

async function answersGetVersion(endpoint: Aria2Endpoint): Promise<boolean> {
  try {
    const rpc = await connectAria2Rpc(endpoint)
    try {
      await rpc.call('aria2.getVersion')
      return true
    } finally {
      rpc.close()
    }
  } catch {
    return false
  }
}

/**
 * Pauses every job and waits until none is active. On a pause aria2 flushes
 * the file and writes the control file a later resume continues from. aria2's
 * own shutdown takes about four seconds, so stop() does this and then ends
 * the process instead.
 */
async function pauseEverything(endpoint: Aria2Endpoint): Promise<void> {
  try {
    const rpc = await connectAria2Rpc(endpoint)
    try {
      await rpc.call('aria2.forcePauseAll')
      const deadline = Date.now() + PAUSE_WAIT_MS
      while (Date.now() < deadline) {
        const active = await rpc.call<unknown[]>('aria2.tellActive', ['gid'])
        if (active.length === 0) break
        await sleep(PAUSE_POLL_MS)
      }
    } finally {
      rpc.close()
    }
  } catch {
    // aria2 is not answering; there is nothing left to save.
  }
}

/** Starts, stops and watches one aria2c.exe. Can be started again after it ends. */
export function createAria2Process(exePath: string, torrents?: TorrentSetup): Aria2Process {
  const listeners = new Set<(unexpected: boolean) => void>()
  let child: ChildProcess | null = null
  let endpoint: Aria2Endpoint | null = null
  let stopping = false

  async function start(): Promise<Aria2Endpoint> {
    if (child) throw new Error('aria2 is already running')
    if (!existsSync(exePath)) throw new Error(`aria2c.exe not found at ${exePath}`)

    const [port, listenPort] = await freePorts(2)
    const candidate: Aria2Endpoint = { port, secret: randomBytes(16).toString('hex') }
    // Windows lets two aria2 have one port on 127.0.0.1, and then neither hears of the other.
    const setup =
      torrents?.onlyThisComputer && torrents.listenPort === undefined
        ? { ...torrents, listenPort }
        : torrents
    const proc = spawn(exePath, argumentsFor(candidate.port, candidate.secret, setup), {
      windowsHide: true,
      stdio: 'ignore'
    })
    let exited = false
    let ready = false
    child = proc
    stopping = false

    proc.once('error', () => {})
    proc.once('exit', () => {
      exited = true
      if (child === proc) {
        child = null
        endpoint = null
      }
      // An exit before aria2 ever answered is reported by start() rejecting.
      if (!ready) return
      const unexpected = !stopping
      for (const cb of listeners) cb(unexpected)
    })

    const deadline = Date.now() + START_TIMEOUT_MS
    while (!(await answersGetVersion(candidate))) {
      if (exited) throw new Error('aria2 ended while starting')
      if (Date.now() > deadline) {
        proc.kill()
        throw new Error('aria2 did not answer after starting')
      }
      await sleep(START_RETRY_MS)
    }
    ready = true
    endpoint = candidate
    return candidate
  }

  async function stop(): Promise<void> {
    const proc = child
    const current = endpoint
    if (!proc) return
    stopping = true
    if (current) await pauseEverything(current)
    if (proc.exitCode === null && proc.signalCode === null) {
      const exit = once(proc, 'exit')
      proc.kill()
      await exit
    }
  }

  return {
    start,
    stop,
    pid: () => child?.pid ?? null,
    onExit(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}
