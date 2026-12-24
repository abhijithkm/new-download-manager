/** Sizes and qualities in words. The window and the list a browser shows use the same ones. */
import type { VideoChoice } from './types'

export const KB = 1024
export const MB = KB * 1024
const GB = MB * 1024
/** Stands between the parts of a line. */
export const SEPARATOR = ' · '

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

/** One row of the quality list: "1080p60 · MP4 · 58 MB", or "about" an estimated size. */
export function choiceLine(choice: VideoChoice): string {
  const parts = [choice.label, 'MP4']
  if (choice.totalBytes !== null) {
    parts.push(`${choice.approximate ? 'about ' : ''}${formatBytes(choice.totalBytes)}`)
  }
  return parts.join(SEPARATOR)
}
