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

/** The codes that tell what went wrong with a server, or on the way to it. */
const OF_A_SERVER = new Set(['2', '3', '6', '8', '19', '21', '22', '23', '24', '29'])

/**
 * Whether aria2 stopped a torrent because no byte of it came for too long. It says so with 7
 * and no message. A torrent can name servers too: aria2 then reports what one of them did
 * wrong instead, and "No URI available." once none is left to ask.
 */
export function isUnshared(errorCode: string, errorMessage: string): boolean {
  if (errorCode === '7') return errorMessage === ''
  return OF_A_SERVER.has(errorCode) || errorMessage === 'No URI available.'
}
