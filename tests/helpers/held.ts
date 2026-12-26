import { constants } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'

/**
 * Holds a file as a program does that lets nobody else near it, until the handle is closed. The
 * number is Node's own flag for that on Windows (UV_FS_O_EXLOCK), which it does not name.
 */
export function holdFile(file: string): Promise<FileHandle> {
  return open(file, constants.O_RDWR | 0x10000000)
}
