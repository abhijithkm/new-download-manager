import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Copies every file under from into to, sub-folders too. A file that is already the
 * same is left alone, so a browser that has the folder loaded sees no change where
 * there is none. What only the target has stays.
 *
 * The packed app keeps the extension inside its archive, where a browser cannot load
 * it from; this puts it in a real folder.
 */
export async function syncExtension(from: string, to: string): Promise<void> {
  // Read first: a missing source makes no target.
  const names = await readdir(from)
  await mkdir(to, { recursive: true })
  for (const name of names) {
    const source = join(from, name)
    const target = join(to, name)
    if ((await stat(source)).isDirectory()) {
      await syncExtension(source, target)
      continue
    }
    const wanted = await readFile(source)
    const have = await readFile(target).catch(() => null)
    if (have === null || !have.equals(wanted)) await writeFile(target, wanted)
  }
}
