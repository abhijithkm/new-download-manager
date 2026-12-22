import type { Category, DownloadRow } from '../../../shared/types'

export interface Summary {
  speedBps: number
  active: number
  queued: number
  doneToday: number
}

function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

/** The four numbers in the summary tiles. "Today" is the local date of `now`. */
export function summarize(rows: DownloadRow[], now: Date): Summary {
  const summary: Summary = { speedBps: 0, active: 0, queued: 0, doneToday: 0 }
  for (const row of rows) {
    if (row.status === 'running') {
      summary.active++
      summary.speedBps += row.speedBps
    } else if (row.status === 'queued') {
      summary.queued++
    } else if (row.status === 'done' && row.finishedAt) {
      if (sameLocalDay(new Date(row.finishedAt), now)) summary.doneToday++
    }
  }
  return summary
}

export function countByCategory(rows: DownloadRow[]): Record<Category | 'all', number> {
  const counts: Record<Category | 'all', number> = {
    all: rows.length,
    video: 0,
    music: 0,
    documents: 0,
    programs: 0,
    archives: 0,
    torrents: 0,
    other: 0
  }
  for (const row of rows) counts[row.category]++
  return counts
}
