/** Waits for what happens on the other side of a pipe or in another process, for two seconds at most. */
export async function until(what: () => boolean): Promise<void> {
  const end = Date.now() + 2000
  while (!what()) {
    if (Date.now() > end) throw new Error('waited two seconds for nothing')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
