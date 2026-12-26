import { lstat, readdir, rmdir } from 'node:fs/promises'
import { win32 as path } from 'node:path'

/**
 * Removes the empty folders inside a folder, the deepest first, and then the folder itself
 * when it is empty. Never a file, and never a folder with something in it. A folder that is
 * not there is no failure. A link or a junction to a folder is not followed and stays.
 */
export async function prune(folder: string): Promise<void> {
  try {
    // Asked of what stands there itself: a junction is no folder then, but a link.
    if (!(await lstat(folder)).isDirectory()) return
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (!entry.isFile()) await prune(path.join(folder, entry.name))
    }
    // Windows refuses this for a folder with something in it.
    await rmdir(folder)
  } catch {
    // It is not there, it is not empty, or a program holds it open: then it stays.
  }
}
