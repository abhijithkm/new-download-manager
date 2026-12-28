import type { PeerDetails } from '../../../shared/types'

/** A peer as aria2.getPeers gives it. */
export interface Aria2Peer {
  ip: string
  peerId: string
  /** One bit for each piece, as hex. */
  bitfield: string
  downloadSpeed: string
  uploadSpeed: string
  /** "true" or "false". */
  seeder: string
}

/**
 * The programs a peer's id can name, by the two letters most of them begin it with: -qB5110-.
 * How the four signs after them are read: each one a number of its own, or as Transmission wrote
 * them up to version 3. Without a rule only the name is told.
 */
const PROGRAMS = new Map<string, { name: string; numbered?: true }>([
  ['AZ', { name: 'Vuze' }],
  ['BC', { name: 'BitComet' }],
  ['BI', { name: 'BiglyBT' }],
  ['BT', { name: 'BitTorrent', numbered: true }],
  ['DE', { name: 'Deluge', numbered: true }],
  ['FD', { name: 'Free Download Manager' }],
  ['KT', { name: 'KTorrent' }],
  ['LT', { name: 'libtorrent', numbered: true }],
  ['PI', { name: 'PicoTorrent' }],
  ['TL', { name: 'Tribler' }],
  ['TR', { name: 'Transmission', numbered: true }],
  ['UM', { name: 'µTorrent', numbered: true }],
  ['UT', { name: 'µTorrent', numbered: true }],
  ['UW', { name: 'µTorrent Web', numbered: true }],
  ['WD', { name: 'WebTorrent' }],
  ['WW', { name: 'WebTorrent' }],
  ['XL', { name: 'Xunlei' }],
  ['lt', { name: 'rTorrent' }],
  ['qB', { name: 'qBittorrent', numbered: true }]
])

const USUAL_ID = /^-([A-Za-z]{2})([0-9A-Za-z]{4})?/
const ARIA2_ID = /^A2-(\d{1,3}-\d{1,3}-\d{1,3})-/

/** "5110" is 5.1.1, and "51A0" 5.1.10. The first two numbers always stand. */
function versionOf(signs: string): string {
  const [first, second, third, fourth] = [...signs].map((sign) => parseInt(sign, 36))
  const rest = fourth > 0 ? [third, fourth] : third > 0 ? [third] : []
  return [first, second, ...rest].join('.')
}

/**
 * The program a peer runs, by the start of its id. The peer writes that itself, and may write
 * anything: only a program known here is named, and nothing of the id is passed on as it is.
 */
export function programOf(peerId: string): string | null {
  // Only the start is needed, which is all letters, numbers and dashes.
  const start = peerId.slice(0, 60).replaceAll('%2D', '-')
  const aria2 = ARIA2_ID.exec(start)
  if (aria2) return `aria2 ${aria2[1].replaceAll('-', '.')}`
  const [, letters, signs] = USUAL_ID.exec(start) ?? []
  const program = PROGRAMS.get(letters)
  if (!program) return null
  if (!program.numbered || signs === undefined) return program.name
  if (letters === 'TR' && signs[0] < '4') {
    return `${program.name} ${signs[0]}.${signs.slice(1, 3)}`
  }
  return `${program.name} ${versionOf(signs)}`
}

/** How many bits are set. */
function countBits(bits: Uint8Array): number {
  let count = 0
  for (let byte of bits) for (; byte > 0; byte &= byte - 1) count++
  return count
}

/** pieces: how many the torrent has. */
export function peerDetails(peer: Aria2Peer, pieces: number): PeerDetails {
  const has = pieces === 0 ? 0 : countBits(Buffer.from(peer.bitfield, 'hex')) / pieces
  return {
    address: peer.ip,
    program: programOf(peer.peerId),
    // Rounded down, so that 100 is said of those only that have everything.
    has: peer.seeder === 'true' ? 100 : Math.min(100, Math.floor(has * 100)),
    downBps: Number(peer.downloadSpeed),
    upBps: Number(peer.uploadSpeed)
  }
}
