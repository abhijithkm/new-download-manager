/** The text yt-dlp reads a browser's login from. A pure function; the engine writes and deletes the file. */
import { siteOf, type SiteCookie } from '../../../shared/capture'

const FIRST_LINE = '# Netscape HTTP Cookie File'

function flag(on: boolean): string {
  return on ? 'TRUE' : 'FALSE'
}

/** Seven fields with a tab between them. */
function lineFor(cookie: SiteCookie): string {
  const { domain, hostOnly, path, secure, httpOnly, expires, name, value } = cookie
  return [
    `${httpOnly ? '#HttpOnly_' : ''}${hostOnly ? '' : '.'}${domain}`,
    flag(!hostOnly),
    path,
    flag(secure),
    String(expires ?? 0),
    name,
    value
  ].join('\t')
}

/** Whether every text of a cookie stays inside its field and its line. */
function fits({ domain, path, name, value }: SiteCookie): boolean {
  return ![domain, path, name, value].some((text) => /[\t\r\n]/.test(text))
}

/**
 * The text of a cookie file as yt-dlp reads it (the Netscape format), for a program that is started
 * with this address. null when no cookie is left for it. A browser sends a cookie in another script
 * as UTF-8. yt-dlp sends one byte for each character, and fails for a character that is more: so
 * each of those bytes is a character here.
 *
 * A browser sends a host-only cookie to its host alone. The file says so too, but yt-dlp sends it
 * to every subdomain as well: so it is left out when the address is on one of them.
 */
export function cookieFileText(cookies: SiteCookie[], address: string): string | null {
  const host = siteOf(address) ?? ''
  const isLent = ({ domain, hostOnly }: SiteCookie): boolean =>
    hostOnly && host.endsWith(`.${domain}`)
  const given = cookies.filter((cookie) => fits(cookie) && !isLent(cookie))
  if (given.length === 0) return null
  const lines = [FIRST_LINE, ...given.map(lineFor)]
  return Buffer.from(lines.map((line) => line + '\n').join(''), 'utf8').toString('latin1')
}
