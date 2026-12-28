import { stat, statfs } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { Category, FolderInfo } from '../../shared/types'
import { isNotThere } from './patiently'

const MAX_FOLDER_LENGTH = 240
/** A drive path such as C:\Downloads, or a network share such as \\server\share. */
const FULL_PATH = /^([a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/
// eslint-disable-next-line no-control-regex -- control characters are exactly what must be kept out of a path
const NOT_IN_A_PATH = /[<>"|?*\u0000-\u001f]/

const NOT_FULL = 'Enter a full folder path, for example C:\\Downloads'
const NO_DRIVE = 'This drive cannot be reached'
const FILE_IN_THE_WAY = 'There is a file with this name'

/** A folder somebody typed or picked, as a full path. Throws an Error for the owner. */
export function fullFolder(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  const isFull = text.length <= MAX_FOLDER_LENGTH && FULL_PATH.test(text)
  // The colon after the drive letter is the only one a path may have.
  if (!isFull || NOT_IN_A_PATH.test(text) || text.indexOf(':', 2) >= 0) throw new Error(NOT_FULL)
  return path.resolve(text)
}

/** The folder itself or, while it is not there, the nearest one above it. null: not even a drive. */
async function nearest(folder: string): Promise<{ at: string; isFile: boolean } | null> {
  for (let at = folder; ; at = path.dirname(at)) {
    try {
      return { at, isFile: !(await stat(at)).isDirectory() }
    } catch (err) {
      // One that is there and may not be looked at has its free space all the same.
      if (!isNotThere(err)) return { at, isFile: false }
      if (path.dirname(at) === at) return null
    }
  }
}

/**
 * What there is to say of the folder a download is to go to, before it is there. Without a
 * folder it is the one the category has. Never rejects.
 */
export function createFolderInfo(
  ownFolder: (category: Category) => string
): (folder: string | null, category: Category) => Promise<FolderInfo> {
  return async (given, category) => {
    let folder: string
    try {
      folder = given === null ? ownFolder(category) : fullFolder(given)
    } catch (err) {
      return { folder: given ?? '', freeBytes: null, problem: (err as Error).message }
    }
    const found = await nearest(folder)
    if (found === null) return { folder, freeBytes: null, problem: NO_DRIVE }
    if (found.isFile) return { folder, freeBytes: null, problem: FILE_IN_THE_WAY }
    const drive = await statfs(found.at).catch(() => null)
    return { folder, freeBytes: drive && drive.bavail * drive.bsize, problem: null }
  }
}
