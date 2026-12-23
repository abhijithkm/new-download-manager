import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'

/** Where a download came from. */
export interface CameFrom {
  /** The address the file was at. */
  url: string
  /** The web page it was started from, when one is known. */
  page: string | null
}

/** Zone 3 is "the internet" to Windows. */
const INTERNET_ZONE = 3

/** An address as it goes into the mark: whole, on one line, without a name and password. */
function plain(address: string | null): string | null {
  if (address === null) return null
  try {
    const url = new URL(address)
    url.username = ''
    url.password = ''
    return url.href
  } catch {
    return null
  }
}

/** The mark's text, line for line as browsers write it. */
export function zoneText(from: CameFrom): string {
  const lines = ['[ZoneTransfer]', `ZoneId=${INTERNET_ZONE}`]
  const page = plain(from.page)
  const url = plain(from.url)
  if (page !== null) lines.push(`ReferrerUrl=${page}`)
  if (url !== null) lines.push(`HostUrl=${url}`)
  return lines.map((line) => line + '\r\n').join('')
}

/**
 * Marks a file as one that came from the internet, as a browser does for every file it
 * saves: Windows then asks before it runs the file, and Office opens it protected.
 *
 * The mark is a second stream of the file, named "Zone.Identifier". Only the Windows
 * file system has such streams: on a memory stick or a network drive of another kind
 * there is nowhere to write it, and that is no error. A file that is not there gets
 * none, because writing to the stream of a missing file would make an empty file.
 */
export async function markFromInternet(
  file: string,
  from: CameFrom,
  io: {
    exists(path: string): boolean
    write(path: string, text: string): Promise<void>
  } = { exists: existsSync, write: writeFile }
): Promise<void> {
  if (!io.exists(file)) return
  try {
    await io.write(`${file}:Zone.Identifier`, zoneText(from))
  } catch {
    // This drive keeps no such stream.
  }
}
