// What is typed into a field of Settings, as the value to save. Whether the value is a good one,
// the main process decides.

/** Nothing typed is no number: the main process refuses it with the reason. */
export function numberFrom(text: string): number {
  return text.trim() === '' ? Number.NaN : Number(text)
}

/** "PDF, .zip" as ['pdf', 'zip']. */
export function endingsFrom(text: string): string[] {
  const endings = text
    .split(/[\s,;]+/)
    .map((part) => part.replace(/^\.+/, '').toLowerCase())
    .filter((ending) => ending !== '')
  return [...new Set(endings)]
}

/** "a.test, b.test" as ['a.test', 'b.test']. */
export function sitesFrom(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter((site) => site !== ''))]
}
