import { useEffect, useState } from 'react'
import type { DownloadDetails, DownloadRow } from '../../../shared/types'

const ASK_AGAIN_MS = 1000

/**
 * What the main process tells of this row, asked again and again while the window is on screen.
 * Of a finished one it is asked once: nothing changes any more. undefined until there is an
 * answer about this very row. null: the main process knows no such row.
 */
export function useDetails(
  row: Pick<DownloadRow, 'id' | 'status'> | null
): DownloadDetails | null | undefined {
  const [told, setTold] = useState<{ id: number; details: DownloadDetails | null } | null>(null)
  const id = row?.id ?? null
  const isDone = row?.status === 'done'

  useEffect(() => {
    if (id === null) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    async function ask(of: number): Promise<void> {
      if (!document.hidden) {
        try {
          const details = await window.api.downloadDetails(of)
          if (!live) return
          setTold({ id: of, details })
          if (isDone) return
        } catch {
          // What was told last stays, and the next question may be answered.
        }
        if (!live) return
      }
      timer = setTimeout(() => void ask(of), ASK_AGAIN_MS)
    }
    void ask(id)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [id, isDone])

  return told !== null && told.id === id ? told.details : undefined
}
