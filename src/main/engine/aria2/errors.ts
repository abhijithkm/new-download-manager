/** aria2 exit status codes, from its manual, in plain words. */
const REASONS: Record<string, string> = {
  '2': 'Network problem',
  '3': 'File not found on server',
  '6': 'Network problem',
  '8': 'Server does not allow resuming',
  '9': 'Disk full',
  '13': 'A file with this name is already there',
  '19': 'Server name could not be found',
  '22': 'Server gave an unexpected answer',
  '23': 'Server gave an unexpected answer',
  '24': 'Login required',
  '29': 'Server is busy, try later'
}

export function reasonFor(errorCode: string, errorMessage: string): string {
  return REASONS[errorCode] ?? (errorMessage.trim() || 'Download failed')
}
