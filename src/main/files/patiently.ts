import { setTimeout as sleep } from 'node:timers/promises'

/** How often, and how far apart, a file is tried that another program holds. */
const HELD_TRIES = 20
const HELD_WAIT_MS = 50

export function isNotThere(err: unknown): boolean {
  return (err as NodeJS.ErrnoException).code === 'ENOENT'
}

/**
 * Does something with a file, and tries again for a second while that fails: Windows replaces
 * and deletes no file that is being read, by the engine or by a virus scanner, and such a
 * program can keep others from reading it too. Only a file that is not there is not waited for.
 */
export async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await work()
    } catch (err) {
      if (tries === HELD_TRIES || isNotThere(err)) throw err
      await sleep(HELD_WAIT_MS, undefined, { ref: false })
    }
  }
}
