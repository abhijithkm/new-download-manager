/** The plain reason inside an error, without what Electron puts in front of one from the main process. */
export function reasonOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return (
    text.replace(/^Error invoking remote method '[^']*': /, '').replace(/^Error: /, '') ||
    'Something went wrong'
  )
}
