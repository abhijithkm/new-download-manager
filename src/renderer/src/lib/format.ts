import { formatBytes, KB, MB, SEPARATOR } from '../../../shared/format'
import { MOVING_NOTE, type DownloadRow } from '../../../shared/types'

export { choiceLine, formatBytes } from '../../../shared/format'

export function formatSpeed(bps: number): string {
  const kb = Math.round(Math.max(0, bps) / KB)
  return kb < 1024 ? `${kb} KB/s` : `${(bps / MB).toFixed(1)} MB/s`
}

/** null when it cannot be known: no size, no speed, or nothing left. */
export function formatEta(
  doneBytes: number,
  totalBytes: number | null,
  speedBps: number
): string | null {
  if (totalBytes === null || speedBps <= 0) return null
  const left = totalBytes - doneBytes
  if (left <= 0) return null
  const seconds = Math.ceil(left / speedBps)
  if (seconds < 60) return `${seconds} s left`
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return `${minutes} min left`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min left`
}

/** How much of it is there, 0 to 100. Rounded down, so 100 shows only at the end. */
export function share(doneBytes: number, totalBytes: number): number {
  if (totalBytes <= 0) return 100
  return Math.min(100, Math.max(0, Math.floor((doneBytes / totalBytes) * 100)))
}

/** share, of a download. null when its size is unknown. */
export function percent(row: DownloadRow): number | null {
  return row.totalBytes === null ? null : share(row.doneBytes, row.totalBytes)
}

/** "Today, 04:09", "Yesterday, 23:59", "26 December, 00:05". null for what is no moment. */
export function formatWhen(moment: string, now: Date): string | null {
  const when = new Date(moment)
  if (Number.isNaN(when.getTime())) return null
  const time = when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (when.toDateString() === now.toDateString()) return `Today, ${time}`
  if (when.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`
  const year = when.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return `${when.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year })}, ${time}`
}

/** "2.6 GB of 6.9 GB" */
export function received(row: DownloadRow): string {
  if (row.totalBytes === null) return formatBytes(row.doneBytes > 0 ? row.doneBytes : null)
  return `${formatBytes(row.doneBytes)} of ${formatBytes(row.totalBytes)}`
}

/** True for a "Download later" row that has not started: it waits for the schedule or for a resume. */
export function waitsForLater(row: DownloadRow): boolean {
  return row.later && row.status === 'paused'
}

/** The last parts of a folder's path: "Downloads\\Torrents". A drive is its own name. */
export function folderTail(folder: string, parts = 2): string {
  const all = folder.split(/[\\/]/).filter((part) => part !== '')
  return all.slice(-parts).join('\\')
}

/**
 * Whether the whole file of a row is on its way from the folder of unfinished downloads to its
 * place. The row is at 100 % and nothing loads: its line says where the file goes.
 */
export function isMoving(row: DownloadRow): boolean {
  return row.status === 'running' && row.note !== null && row.note.startsWith(MOVING_NOTE)
}

/** The grey line under a row's name. scheduleOn: whether the schedule is switched on in Settings. */
export function factsLine(row: DownloadRow, scheduleOn = false): string {
  if (isMoving(row)) {
    return (
      formatBytes(row.totalBytes ?? row.doneBytes) +
      SEPARATOR +
      `moving to ${folderTail(row.folder, 1)}`
    )
  }
  if (waitsForLater(row)) {
    const size = row.doneBytes > 0 ? received(row) : formatBytes(row.totalBytes)
    return size + SEPARATOR + (scheduleOn ? 'waits for the schedule' : 'waits until you resume it')
  }
  switch (row.status) {
    case 'running': {
      // A torrent is loaded from peers: its connections are counted as those.
      const isTorrent = row.torrentHash !== null
      if (isTorrent && row.speedBps === 0 && row.connections === 0) {
        return received(row) + SEPARATOR + 'looking for peers'
      }
      const parts = [received(row), formatSpeed(row.speedBps)]
      const eta = formatEta(row.doneBytes, row.totalBytes, row.speedBps)
      if (eta) parts.push(eta)
      const kind = isTorrent ? 'peer' : 'connection'
      parts.push(row.connections === 1 ? `1 ${kind}` : `${row.connections} ${kind}s`)
      return parts.join(SEPARATOR)
    }
    case 'paused':
      return received(row) + SEPARATOR + 'paused'
    case 'queued': {
      const size = row.doneBytes > 0 ? received(row) : formatBytes(row.totalBytes)
      return size + SEPARATOR + 'waiting in queue'
    }
    case 'done':
      return (
        formatBytes(row.totalBytes ?? row.doneBytes) +
        SEPARATOR +
        `saved to ${folderTail(row.folder, 1)}`
      )
    case 'failed':
      return row.error ?? 'Download failed'
  }
}
