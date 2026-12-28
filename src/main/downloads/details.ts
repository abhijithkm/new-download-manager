import type { DownloadDetails, DownloadRow } from '../../shared/types'
import type { Engine, JobDetails } from '../engine/engine'

/** One of the files chosen from a torrent. */
export interface TorrentPart {
  /** As the window shows it: "Season 1/e01.mkv" */
  path: string
  bytes: number
  /** Where it begins, counted from the first byte of the torrent. */
  start: number
}

/** The squares the window draws for the pieces: 11 lines of 48. */
const MOST_SQUARES = 528

type Pieces = NonNullable<JobDetails['pieces']>

function isThere({ bits }: Pieces, n: number): boolean {
  return ((bits[n >> 3] >> (7 - (n & 7))) & 1) === 1
}

/** How much of a file is there. A piece can run over the ends of the file. */
function bytesThere(pieces: Pieces, { bytes, start }: TorrentPart): number {
  const end = start + bytes
  let there = 0
  for (let n = Math.floor(start / pieces.bytes); n * pieces.bytes < end; n++) {
    if (!isThere(pieces, n)) continue
    there += Math.min(end, (n + 1) * pieces.bytes) - Math.max(start, n * pieces.bytes)
  }
  return there
}

/** How full a square is, 0 to 100. 0 and 100 are said only where that is the whole truth. */
function fullness(there: number, of: number): number {
  if (there === 0 || there === of) return there === 0 ? 0 : 100
  return Math.min(99, Math.max(1, Math.round((there / of) * 100)))
}

function drawn(pieces: Pieces): DownloadDetails['pieces'] {
  const { count, bytes } = pieces
  const squares = Math.min(count, MOST_SQUARES)
  let have = 0
  const map = Array.from({ length: squares }, (_, at) => {
    const from = Math.floor((at * count) / squares)
    const to = Math.floor(((at + 1) * count) / squares)
    let there = 0
    for (let n = from; n < to; n++) if (isThere(pieces, n)) there++
    have += there
    return fullness(there, to - from)
  })
  return { have, total: count, bytes, map }
}

/**
 * Answers what the window shows of one download, beside what is on its row. null: there is no
 * such row. The window asks again and again while it shows them.
 */
export function createDetails(deps: {
  rows(): DownloadRow[]
  engines: Engine[]
  /** The files chosen from a row's torrent. Rejects when its torrent file cannot be read. */
  contents(row: DownloadRow): Promise<TorrentPart[]>
}): (id: number) => Promise<DownloadDetails | null> {
  /** Those of the torrent that was asked for last: its torrent file can have 16 MB. */
  let last: { of: string; parts: TorrentPart[] } | null = null

  async function partsOf(row: DownloadRow): Promise<TorrentPart[] | null> {
    if (row.torrentHash === null) return null
    const of = `${row.torrentHash} ${row.torrentFiles}`
    if (last?.of === of) return last.parts
    try {
      const parts = await deps.contents(row)
      last = { of, parts }
      return parts
    } catch {
      return null
    }
  }

  return async (id) => {
    const row = deps.rows().find((one) => one.id === id)
    if (!row) return null
    const engine = deps.engines.find((one) => one.kind === row.engine)
    const [now, parts] = await Promise.all([
      row.engineJobId === null ? null : engine?.details(row.engineJobId),
      partsOf(row)
    ])
    const pieces = now?.pieces ?? null
    const files = parts?.map((part) => {
      const doneBytes =
        row.status === 'done' ? part.bytes : pieces === null ? null : bytesThere(pieces, part)
      return { path: part.path, bytes: part.bytes, doneBytes }
    })
    return {
      checking: now?.checking ?? false,
      pieces: pieces && drawn(pieces),
      sent: now?.sent ?? null,
      files: files ?? null,
      peers:
        now?.peers?.toSorted(
          (a, b) => b.downBps - a.downBps || b.has - a.has || b.upBps - a.upBps
        ) ?? null,
      servers: now?.servers ?? null
    }
  }
}
