import { CATEGORY_LABELS, type DownloadRow, type VideoChoice } from '../../../shared/types'

const KB = 1024
const MB = KB * 1024
const GB = MB * 1024
const SEPARATOR = ' · '

/** 1024-based. The unit is chosen after rounding, so "1024 KB" never shows. */
export function formatBytes(n: number | null): string {
  if (n === null) return 'Unknown size'
  if (n < KB) return `${Math.max(0, Math.round(n))} B`
  if (Math.round(n / KB) < 1024) return `${Math.round(n / KB)} KB`
  const mb = n / MB
  if (mb < 9.95) return `${mb.toFixed(1)} MB`
  if (Math.round(mb) < 1024) return `${Math.round(mb)} MB`
  return `${(n / GB).toFixed(1)} GB`
}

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

/** A whole number, rounded down so 100 shows only at the end. null when the size is unknown. */
export function percent(row: DownloadRow): number | null {
  if (row.totalBytes === null) return null
  if (row.totalBytes <= 0) return 100
  return Math.min(100, Math.max(0, Math.floor((row.doneBytes / row.totalBytes) * 100)))
}

function received(row: DownloadRow): string {
  if (row.totalBytes === null) return formatBytes(row.doneBytes > 0 ? row.doneBytes : null)
  return `${formatBytes(row.doneBytes)} of ${formatBytes(row.totalBytes)}`
}

/** True for a "Download later" row that has not started: it waits for the schedule or for a resume. */
export function waitsForLater(row: DownloadRow): boolean {
  return row.later && row.status === 'paused'
}

/** The grey line under a row's name. scheduleOn: whether the schedule is switched on in Settings. */
export function factsLine(row: DownloadRow, scheduleOn = false): string {
  if (waitsForLater(row)) {
    const size = row.doneBytes > 0 ? received(row) : formatBytes(row.totalBytes)
    return size + SEPARATOR + (scheduleOn ? 'waits for the schedule' : 'waits until you resume it')
  }
  switch (row.status) {
    case 'running': {
      const parts = [received(row), formatSpeed(row.speedBps)]
      const eta = formatEta(row.doneBytes, row.totalBytes, row.speedBps)
      if (eta) parts.push(eta)
      parts.push(row.connections === 1 ? '1 connection' : `${row.connections} connections`)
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
        `saved to ${CATEGORY_LABELS[row.category]}`
      )
    case 'failed':
      return row.error ?? 'Download failed'
  }
}

/** One row of the quality list: "1080p60 · MP4 · 58 MB", or "about" an estimated size. */
export function choiceLine(choice: VideoChoice): string {
  const parts = [choice.label, 'MP4']
  if (choice.totalBytes !== null) {
    parts.push(`${choice.approximate ? 'about ' : ''}${formatBytes(choice.totalBytes)}`)
  }
  return parts.join(SEPARATOR)
}
