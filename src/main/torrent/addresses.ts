import { isIPv4 } from 'node:net'

const MAX_ADDRESS = 2048
/**
 * An address written so plainly that aria2 reads the same host in it as new URL does. Of
 * http://a.example\@192.168.1.1/ new URL names a.example, and aria2 asks 192.168.1.1.
 */
const PLAIN = /^(https?|udp):\/\/([A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(:\d+)?([/?].*)?$/
/** A name on the internet has a dot and ends in letters, or in xn-- for those of other scripts. */
const NAME_WITH_ENDING = /\.([a-z]+|xn--[^.]*)$/
/**
 * What names in a home or an office end in. Nobody has such a name on the internet, but for
 * fritz.box: at home that is a router, whoever holds the name outside.
 */
const HOME_ENDINGS = [
  '.localhost',
  '.local',
  '.localdomain',
  '.lan',
  '.home',
  '.home.arpa',
  '.internal',
  '.intranet',
  '.corp',
  '.cpe',
  '.ip',
  '.router',
  '.gateway',
  '.fritz.box'
]

/** The host an address leads to, as new URL writes it. null: it is not written plainly. */
function hostOf(address: string): string | null {
  if (address.length > MAX_ADDRESS || !PLAIN.test(address)) return null
  try {
    // Only of a web address does new URL know that 0x7f.1 is 127.0.0.1.
    return new URL(address.replace(/^udp/, 'http')).hostname
  } catch {
    return null
  }
}

/** Not this PC, not a home network, and not one that is kept for a special use. */
function isPublicIPv4(host: string): boolean {
  const [a, b, c] = host.split('.').map(Number)
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false
  if (a === 100) return b < 64 || b > 127
  if (a === 169) return b !== 254
  if (a === 172) return b < 16 || b > 31
  if (a === 192) return b !== 168 && !(b === 0 && c === 0)
  if (a === 198) return b !== 18 && b !== 19
  return true
}

/**
 * In 2000::/3, which is all that has been given out for the internet, and not in 2002::/16 or
 * 2001::/32: the addresses of these two tunnels hold an IPv4 address, which can be one at home.
 */
function isPublicIPv6(host: string): boolean {
  const [first, second] = host.slice(1).split(':')
  // new URL leaves out the longest row of zeros, so after 2001 a zero can be missing.
  if (first === '2002' || (first === '2001' && (second === '0' || second === ''))) return false
  const start = parseInt(first, 16)
  return start >= 0x2000 && start <= 0x3fff
}

function isPublicName(host: string): boolean {
  const name = host.replace(/\.$/, '')
  // With a full stop in front, home.arpa itself counts as one of the names at home too.
  return NAME_WITH_ENDING.test(name) && !HOME_ENDINGS.some((end) => `.${name}`.endsWith(end))
}

/**
 * Whether an address out of a torrent or a link may be asked: as it is written, it is not at
 * this PC and not in the home network. Only the written address is judged. A public name can
 * still stand for an address at home, and a server that is asked can still send aria2 on to one.
 */
export function isPublic(address: string): boolean {
  const host = hostOf(address)
  if (host === null) return false
  if (host.startsWith('[')) return isPublicIPv6(host)
  return isIPv4(host) ? isPublicIPv4(host) : isPublicName(host)
}

/** Only 127.0.0.1. For tests and rehearsals, which ask nobody else. */
export function isThisPc(address: string): boolean {
  return !address.startsWith('https') && hostOf(address) === '127.0.0.1'
}
