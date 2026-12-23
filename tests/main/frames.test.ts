import { MAX_FRAME_BYTES } from '../../src/shared/capture'
import { createFrameReader, decodeFrame, encodeFrame, frameOf } from '../../src/main/capture/frames'

interface Reading {
  feed(chunk: Buffer): void
  messages: unknown[]
  tooBig: number
}

function reading(maxBytes?: number): Reading {
  const state: Reading = {
    messages: [],
    tooBig: 0,
    feed: createFrameReader(
      (payload) => state.messages.push(decodeFrame(payload)),
      () => state.tooBig++,
      maxBytes
    )
  }
  return state
}

it('puts the length in front as four bytes, lowest first', () => {
  const want = Buffer.concat([Buffer.from([7, 0, 0, 0]), Buffer.from('{"a":1}')])
  expect(encodeFrame({ a: 1 })).toEqual(want)
})

it('frames bytes as they are', () => {
  expect(frameOf(Buffer.from('ab'))).toEqual(Buffer.from([2, 0, 0, 0, 0x61, 0x62]))
})

it('hands over a payload once, however small the pieces it arrives in', () => {
  const r = reading()
  for (const byte of encodeFrame({ a: 1 })) r.feed(Buffer.from([byte]))
  expect(r.messages).toEqual([{ a: 1 }])
})

it('hands over two frames that arrive in one piece', () => {
  const r = reading()
  r.feed(Buffer.concat([encodeFrame({ a: 1 }), encodeFrame({ b: 2 })]))
  expect(r.messages).toEqual([{ a: 1 }, { b: 2 }])
})

it('hands over a frame that ends in the middle of a piece, and the next one after it', () => {
  const r = reading()
  const both = Buffer.concat([encodeFrame({ a: 1 }), encodeFrame({ b: 2 })])
  r.feed(both.subarray(0, 14))
  expect(r.messages).toEqual([{ a: 1 }])
  r.feed(both.subarray(14))
  expect(r.messages).toEqual([{ a: 1 }, { b: 2 }])
})

it('keeps text outside ASCII as it was', () => {
  const r = reading()
  r.feed(encodeFrame({ t: 'é中' }))
  expect(r.messages).toEqual([{ t: 'é中' }])
})

it('stops for good at a frame that says it is bigger than allowed', () => {
  const r = reading()
  const head = Buffer.alloc(4)
  head.writeUInt32LE(MAX_FRAME_BYTES + 1, 0)
  r.feed(head)
  r.feed(encodeFrame({ a: 1 }))
  expect(r.tooBig).toBe(1)
  expect(r.messages).toEqual([])
})

it('takes a frame of exactly the allowed size', () => {
  const r = reading(7)
  r.feed(encodeFrame({ a: 1 }))
  expect(r.messages).toEqual([{ a: 1 }])
  expect(r.tooBig).toBe(0)
})

it('gives undefined for a payload that is not JSON', () => {
  expect(decodeFrame(Buffer.from('nope'))).toBeUndefined()
})
