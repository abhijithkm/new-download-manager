import { useEffect, useState } from 'react'
import type { Category, FolderInfo } from '../../../shared/types'

const TYPING_MS = 300

/**
 * What the main process says of the folder in the field, a moment after the last key. Without a
 * folder it is asked for the one of this category. null until there is an answer, and for nothing.
 * While somebody types, the last answer stands until the next one comes.
 */
export function useFolderInfo(folder: string, category: Category | null): FolderInfo | null {
  const [told, setTold] = useState<{ of: Category | null; info: FolderInfo | null } | null>(null)
  const isAsked = folder !== '' || category !== null

  useEffect(() => {
    if (!isAsked) return
    let live = true
    const timer = setTimeout(
      () => {
        window.api
          .folderInfo(folder === '' ? null : folder, category ?? 'other')
          .catch(() => null)
          .then((info) => {
            if (live) setTold({ of: folder === '' ? category : null, info })
          })
      },
      folder === '' ? 0 : TYPING_MS
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [folder, category, isAsked])

  // The folder of a category is asked for by its own name only: it shows in the field.
  if (told === null || (folder === '' && (category === null || told.of !== category))) return null
  return told.info
}
