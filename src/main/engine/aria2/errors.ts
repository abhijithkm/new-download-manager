/** aria2 exit status codes, from its manual, in plain words. */
const REASONS: Record<string, string> = {
  '2': 'Network problem',
  '3': 'File not found on server',
  '6': 'Network problem',
  '8': 'Server does not allow resuming',
  '9': 'Disk full',
  '12': 'This torrent is already downloading',
  '13': 'A file with this name is already there',
  '15': 'Could not write the file',
  '16': 'Could not write the file',
  '17': 'Could not write the file',
  '18': 'Could not create the folder',
  '19': 'Server name could not be found',
  '22': 'Server gave an unexpected answer',
  '23': 'Server gave an unexpected answer',
  '24': 'Login required',
  '25': 'This torrent file is damaged',
  '26': 'This torrent file is damaged',
  '27': 'This magnet link cannot be used',
  '29': 'Server is busy, try later',
  '32': 'The file did not pass its check'
}

export function reasonFor(errorCode: string, errorMessage: string): string {
  return REASONS[errorCode] ?? (errorMessage.trim() || 'Download failed')
}

/** A status that says the server itself is in trouble, not that it keeps the file back. */
const SERVER_TROUBLE = /status=5\d\d(?!\d)/

/**
 * Whether the server answered, but not with the file: not found (3), redirects that
 * lead nowhere (23), a login wanted (24), or a status such as 403 or 410 (22). aria2
 * files a 500 under 22 as well, so its message is read for the status.
 */
export function isRefusal(errorCode: string, errorMessage: string): boolean {
  if (errorCode === '3' || errorCode === '23' || errorCode === '24') return true
  return errorCode === '22' && !SERVER_TROUBLE.test(errorMessage)
}
