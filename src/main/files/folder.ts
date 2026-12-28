import { mkdir, stat, statfs } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import type { Category, FolderInfo } from '../../shared/types'
import { isNotThere } from './patiently'

const MAX_FOLDER_LENGTH = 240
/** A drive path such as C:\Downloads, or a network share such as \\server\share. */
const FULL_PATH = /^([a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/
// eslint-disable-next-line no-control-regex -- control characters are exactly what must be kept out of a path
const NOT_IN_A_PATH = /[<>"|?*\u0000-\u001f]/
/** Full stops and spaces at the end of a name in a path. */
const LOOSE_END = /[. ]+(?=\\|$)/g

const NOT_FULL = 'Enter a full folder path, for example C:\\Downloads'
const NO_DRIVE = 'This drive cannot be reached'
const FILE_IN_THE_WAY = 'There is a file with this name'
const NOT_MADE = 'Could not make the folder'

/**
 * A folder somebody typed or picked, as a full path. Throws an Error for the owner.
 *
 * "Acme Inc." becomes "Acme Inc": Node makes a folder of the first name, and Windows takes every
 * other program that asks for it to the second.
 */
export function fullFolder(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  const isFull = text.length <= MAX_FOLDER_LENGTH && FULL_PATH.test(text)
  // The colon after the drive letter is the only one a path may have.
  if (!isFull || NOT_IN_A_PATH.test(text) || text.indexOf(':', 2) >= 0) throw new Error(NOT_FULL)
  const folder = path.resolve(text)
  const tidy = folder.replace(LOOSE_END, '')
  // A name of nothing else is no name.
  if (tidy.indexOf('\\\\', 1) >= 0 || (tidy.endsWith('\\') && !folder.endsWith('\\'))) {
    throw new Error(NOT_FULL)
  }
  return tidy
}

/** Whether Windows keeps something from this app that is there. */
function isLocked(err: unknown): boolean {
  return ['EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')
}

/** What is at a path. null: nothing, or nothing that can be looked at. */
export async function kindOf(place: string): Promise<'file' | 'folder' | null> {
  const found = await stat(place).catch(() => null)
  return found && (found.isDirectory() ? 'folder' : 'file')
}

/**
 * What is there of a folder: itself or, while it is not there, the nearest thing above it. null:
 * not even a drive.
 */
async function nearest(
  folder: string
): Promise<{ at: string; is: 'file' | 'folder' | 'locked' } | null> {
  for (let at = folder; ; at = path.dirname(at)) {
    try {
      return { at, is: (await stat(at)).isDirectory() ? 'folder' : 'file' }
    } catch (err) {
      if (isLocked(err)) return { at, is: 'locked' }
      // Of a network share that cannot be reached Windows says all kinds of things.
      if (!isNotThere(err) || path.dirname(at) === at) return null
    }
  }
}

/** Makes a folder, and those above it that are missing. Rejects with an Error for the owner. */
export async function makeFolder(folder: string): Promise<void> {
  try {
    await mkdir(folder, { recursive: true })
  } catch (cause) {
    const found = await nearest(folder)
    // Windows refuses to make the root of a drive also when the drive is there.
    if (found?.is === 'folder' && found.at === folder) return
    const problem = found === null ? NO_DRIVE : found.is === 'file' ? FILE_IN_THE_WAY : NOT_MADE
    throw new Error(problem, { cause })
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
    if (found.is === 'file') return { folder, freeBytes: null, problem: FILE_IN_THE_WAY }
    const drive = await statfs(found.at).catch(() => null)
    return { folder, freeBytes: drive && drive.bavail * drive.bsize, problem: null }
  }
}
