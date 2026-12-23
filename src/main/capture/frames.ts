import { MAX_FRAME_BYTES } from '../../shared/capture'

/**
 * The framing of native messaging, used on the local pipe too: a 4-byte
 * length, lowest byte first, then that many bytes of UTF-8 JSON. Because both
 * sides of the relay speak it, the relay passes whole frames without reading them.
 */

/** 4-byte little-endian length, then the payload. */
export function frameOf(payload: Buffer): Buffer {
  const head = Buffer.alloc(4)
  head.writeUInt32LE(payload.length, 0)
  return Buffer.concat([head, payload])
}

export function encodeFrame(message: unknown): Buffer {
  return frameOf(Buffer.from(JSON.stringify(message), 'utf8'))
}

/** undefined when the payload is not JSON. */
export function decodeFrame(payload: Buffer): unknown {
  try {
    return JSON.parse(payload.toString('utf8'))
  } catch {
    return undefined
  }
}

/**
 * Feed it chunks; it hands over whole payloads. A frame that says it is
 * bigger than maxBytes is never waited for: onTooBig is called once, and
 * after that nothing more is handed over.
 */
export function createFrameReader(
  onPayload: (payload: Buffer) => void,
  onTooBig: () => void,
  maxBytes: number = MAX_FRAME_BYTES
): (chunk: Buffer) => void {
  let pending: Buffer = Buffer.alloc(0)
  let stopped = false
  return (chunk) => {
    if (stopped) return
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk])
    while (pending.length >= 4) {
      const length = pending.readUInt32LE(0)
      if (length > maxBytes) {
        stopped = true
        pending = Buffer.alloc(0)
        onTooBig()
        return
      }
      if (pending.length < 4 + length) return
      const payload = pending.subarray(4, 4 + length)
      pending = pending.subarray(4 + length)
      onPayload(payload)
    }
  }
}
