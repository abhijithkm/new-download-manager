/** The text yt-dlp reads a browser's login from. A pure function; the engine writes and deletes the file. */
import type { SiteCookie } from '../../../shared/capture'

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
 * The text of a cookie file as yt-dlp reads it (the Netscape format). A browser sends a cookie in
 * another script as UTF-8. yt-dlp sends one byte for each character, and fails for a character that
 * is more: so each of those bytes is a character here.
 */
export function cookieFileText(cookies: SiteCookie[]): string {
  const lines = [FIRST_LINE, ...cookies.filter(fits).map(lineFor)]
  return Buffer.from(lines.map((line) => line + '\n').join(''), 'utf8').toString('latin1')
}
