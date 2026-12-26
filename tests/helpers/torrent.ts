import { createHash } from 'node:crypto'

export type Value = Buffer | string | number | Value[] | { [key: string]: Value }

export function bencode(value: Value): Buffer {
  if (Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${value.length}:`), value])
  if (typeof value === 'string') return bencode(Buffer.from(value))
  if (typeof value === 'number') return Buffer.from(`i${value}e`)
  if (Array.isArray(value)) {
    return Buffer.concat([Buffer.from('l'), ...value.map(bencode), Buffer.from('e')])
  }
  const keys = Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  const pairs = keys.flatMap((key) => [bencode(key), bencode(value[key])])
  return Buffer.concat([Buffer.from('d'), ...pairs, Buffer.from('e')])
}

export interface MadeTorrent {
  bytes: Buffer
  hash: string
}

/**
 * One Buffer makes a torrent of one file. info and fileKeys add keys, or put others in
 * their place: a wrong 'piece length' goes in through info, not through pieceBytes.
 */
export function makeTorrent(
  name: string,
  files: Buffer | { parts: string[]; data: Buffer }[],
  options: {
    announce?: string
    pieceBytes?: number
    info?: { [key: string]: Value }
    fileKeys?: { [key: string]: Value }[]
    /** Keys beside the info part. */
    top?: { [key: string]: Value }
  } = {}
): MadeTorrent {
  const all = Buffer.isBuffer(files) ? files : Buffer.concat(files.map((file) => file.data))
  const size = options.pieceBytes ?? 65536
  const pieces: Buffer[] = []
  for (let at = 0; at < all.length; at += size) {
    pieces.push(
      createHash('sha1')
        .update(all.subarray(at, at + size))
        .digest()
    )
  }
  const list = Buffer.isBuffer(files)
    ? { length: all.length }
    : {
        files: files.map((file, at) => ({
          length: file.data.length,
          path: file.parts,
          ...options.fileKeys?.[at]
        }))
      }
  const info = {
    name,
    'piece length': size,
    pieces: Buffer.concat(pieces),
    ...list,
    ...options.info
  }
  const announce = options.announce === undefined ? {} : { announce: options.announce }
  return {
    bytes: bencode({ ...announce, ...options.top, info }),
    hash: createHash('sha1').update(bencode(info)).digest('hex')
  }
}
