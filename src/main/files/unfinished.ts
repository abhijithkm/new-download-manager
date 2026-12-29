import { constants, existsSync } from 'node:fs'
import { copyFile, rename, rm, stat } from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Settings } from '../../shared/types'

/** The folder of the unfinished downloads when the owner named none, under the download folder. */
export const UNFINISHED_NAME = 'Unfinished'

/** The end of a name that a file has while it is copied to its place. */
const COPYING = '.otter-part'

/** What the name of a folder that this app made for one download looks like: its number, a tag. */
const OWN_FOLDER = /^\d+-[0-9a-f]{8}$/

/**
 * Where unfinished downloads are written. null: the owner switched it off, and a file is
 * written at its place.
 */
export function unfinishedRoot(
  settings: Pick<Settings, 'unfinishedOn' | 'unfinishedFolder' | 'baseFolder'>
): string | null {
  if (!settings.unfinishedOn) return null
  return settings.unfinishedFolder !== ''
    ? settings.unfinishedFolder
    : path.join(settings.baseFolder, UNFINISHED_NAME)
}

/** The folder of one download inside the unfinished folder: its number and a tag of its own. */
export function workFolderIn(root: string, id: number, tag: string): string {
  return path.join(root, `${id}-${tag}`)
}

/**
 * Whether a folder is one this app made for a download. A folder is only ever removed with
 * what is in it when it looks like that: a path that was changed on the way must not take
 * another folder with it.
 */
export function isWorkFolder(folder: string): boolean {
  return OWN_FOLDER.test(path.basename(folder))
}

/** Removes a folder that was made for a download, with what stands in it. Any other stays. */
export async function removeWorkFolder(folder: string): Promise<void> {
  if (!isWorkFolder(folder)) return
  await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

/** The few things a move asks of the disk. */
export interface MoveOps {
  rename(from: string, to: string): Promise<void>
  copy(from: string, to: string): Promise<void>
  size(file: string): Promise<number>
  remove(file: string): Promise<void>
  exists(file: string): boolean
}

const disk: MoveOps = {
  rename,
  // Never over a file that is there.
  copy: (from, to) => copyFile(from, to, constants.COPYFILE_EXCL),
  size: async (file) => (await stat(file)).size,
  remove: (file) => rm(file, { force: true }),
  exists: existsSync
}

/** The code Windows gave, also when the error is one made of it, as the one that makes a folder. */
function codeOf(err: unknown): string | undefined {
  const own = (err as NodeJS.ErrnoException).code
  if (own !== undefined) return own
  const cause = (err as { cause?: unknown }).cause
  return cause === undefined || cause === null ? undefined : codeOf(cause)
}

/** What Windows says of a file that a program holds for a moment, a virus scanner for one. */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES'])
/** How often, and how far apart, a held file is tried: about three seconds in all. */
const HELD_TRIES = 30
const HELD_WAIT_MS = 100

/** Does something with a file, and tries again while Windows says that a program holds it. */
async function whenFree<T>(work: () => Promise<T>, waitMs: number): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await work()
    } catch (err) {
      if (tries === HELD_TRIES || !HELD.has(codeOf(err) ?? '')) throw err
      await sleep(waitMs, undefined, { ref: false })
    }
  }
}

/**
 * Moves a finished file to its place, and never over a file that is there. On the same drive
 * that is a rename. To another drive the file is copied under a name that is not its own, the
 * size is looked at, and only then does the copy take the file's name: what stands under the
 * name is whole or not there at all. The file goes from where it was last. A file that a
 * program holds for a moment, as a virus scanner holds a new one, is waited for.
 */
export async function moveFile(
  from: string,
  to: string,
  ops: MoveOps = disk,
  waitMs: number = HELD_WAIT_MS
): Promise<void> {
  const taken = (): Error => Object.assign(new Error('A file is there'), { code: 'EEXIST' })
  // A rename replaces a file on Windows, so the name is looked at before every try: a file that
  // turns up while a held file is waited for is not gone over.
  const renameTo = (source: string): Promise<void> => {
    if (ops.exists(to)) throw taken()
    return ops.rename(source, to)
  }
  if (ops.exists(to)) throw taken()
  try {
    await whenFree(async () => renameTo(from), waitMs)
    return
  } catch (err) {
    if (codeOf(err) !== 'EXDEV') throw err
  }
  const partial = to + COPYING
  // What an earlier copy that was cut off left.
  await ops.remove(partial)
  try {
    await whenFree(() => ops.copy(from, partial), waitMs)
    if ((await ops.size(partial)) !== (await ops.size(from))) {
      throw Object.assign(new Error('The copy is short'), { code: 'ESHORT' })
    }
    // The copy took a while: look again before every try of the rename.
    await whenFree(async () => renameTo(partial), waitMs)
  } catch (err) {
    await ops.remove(partial).catch(() => {})
    throw err
  }
  // The file is in its place. A source that cannot be removed now goes with its folder later.
  await ops.remove(from).catch(() => {})
}

/** Why a file could not be moved, for the owner, without a path. */
export function whyNotMoved(err: unknown): string {
  switch (codeOf(err)) {
    case 'ENOSPC':
      return 'there is not enough space'
    case 'EACCES':
    case 'EPERM':
      return 'access is denied'
    case 'EBUSY':
      return 'the file is in use'
    case 'ENOENT':
    case 'ENOTDIR':
      return 'the folder or its drive is not there'
    case 'EEXIST':
      return 'a file with that name is there'
    case 'ESHORT':
      return 'the copy came out short'
    default:
      return 'Windows did not allow it'
  }
}
