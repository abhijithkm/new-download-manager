import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createAria2Process } from '../../src/main/engine/aria2/process'
import { connectAria2Rpc, type Aria2Rpc } from '../../src/main/engine/aria2/rpc'
import { bencode, makeTorrent, type MadeTorrent } from '../helpers/torrent'
import { pause } from '../helpers/wait'

export const ARIA2 = 'resources/bin/aria2c.exe'

const SEED_WAIT_MS = 10000

/**
 * A tracker on 127.0.0.1. Whoever asks about a torrent hears of everybody who asked before,
 * all at 127.0.0.1.
 */
export async function startTracker(): Promise<{ announce: string; stop(): Promise<void> }> {
  const swarms = new Map<string, Set<number>>()
  const server = createServer((request, answer) => {
    const query = request.url?.split('?')[1] ?? ''
    const value = (key: string): string =>
      new RegExp(`(?:^|&)${key}=([^&]*)`).exec(query)?.[1] ?? ''
    const port = Number(value('port'))
    const swarm = swarms.get(value('info_hash')) ?? new Set<number>()
    swarms.set(value('info_hash'), swarm)
    if (value('event') === 'stopped') swarm.delete(port)
    else swarm.add(port)
    const others = [...swarm].filter((other) => other !== port)
    const peers = Buffer.concat(others.map((p) => Buffer.from([127, 0, 0, 1, p >> 8, p & 255])))
    answer.end(bencode({ interval: 2, 'min interval': 1, peers }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  return {
    announce: `http://127.0.0.1:${port}/announce`,
    stop: () => new Promise((resolve) => server.close(() => resolve()))
  }
}

/** What the seeder makes a torrent of, and shares. */
export interface Shared {
  name: string
  /** One Buffer: a torrent of one file. */
  files: Buffer | { parts: string[]; data: Buffer }[]
  /** How fast it is sent, in aria2's words: 400K. Without it, as fast as it goes. */
  limit?: string
}

export interface Seeder {
  /** The torrents it shares, in the order they were given. */
  torrents: MadeTorrent[]
  stop(): Promise<void>
}

/** Writes the files of a torrent where aria2 looks for them, given this folder. */
async function writeFiles(folder: string, { name, files }: Shared): Promise<void> {
  const all = Buffer.isBuffer(files) ? [{ parts: [], data: files }] : files
  for (const { parts, data } of all) {
    const file = join(folder, name, ...parts)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, data)
  }
}

/** Adds a torrent whose files are all there, and waits until aria2 has checked and shares them. */
async function seed(
  rpc: Aria2Rpc,
  folder: string,
  made: MadeTorrent,
  limit?: string
): Promise<void> {
  const gid = await rpc.call<string>('aria2.addTorrent', made.bytes.toString('base64'), [], {
    dir: folder,
    'seed-time': '999',
    'seed-ratio': '0.0',
    'check-integrity': 'true',
    'allow-overwrite': 'true',
    ...(limit && { 'max-upload-limit': limit })
  })
  const end = Date.now() + SEED_WAIT_MS
  for (;;) {
    const { status, completedLength, totalLength } = await rpc.call<Record<string, string>>(
      'aria2.tellStatus',
      gid,
      ['status', 'completedLength', 'totalLength']
    )
    if (status === 'active' && totalLength !== '0' && completedLength === totalLength) return
    if (Date.now() > end) throw new Error(`the seeder does not share ${made.hash}: ${status}`)
    await pause(20)
  }
}

/** A second aria2 on this computer that has whole torrents and gives them to whoever asks. */
export async function startSeeder(
  tracker: { announce: string },
  torrents: Shared[]
): Promise<Seeder> {
  const folder = await mkdtemp(join(tmpdir(), 'dm-seeder-'))
  const proc = createAria2Process(ARIA2, { folder, onlyThisComputer: true })
  async function stop(): Promise<void> {
    await proc.stop()
    await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  }
  try {
    const made = torrents.map(({ name, files }) =>
      makeTorrent(name, files, { announce: tracker.announce })
    )
    const rpc = await connectAria2Rpc(await proc.start())
    for (const [at, torrent] of torrents.entries()) {
      // A folder for each: two torrents may have files of one name.
      const own = join(folder, String(at))
      await writeFiles(own, torrent)
      await seed(rpc, own, made[at], torrent.limit)
    }
    rpc.close()
    return { torrents: made, stop }
  } catch (err) {
    await stop()
    throw err
  }
}
