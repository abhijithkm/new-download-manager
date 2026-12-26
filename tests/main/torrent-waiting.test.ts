import { createWaitingTorrents, type WaitingTorrents } from '../../src/main/torrent/waiting'
import type { OutsideTorrent } from '../../src/shared/types'

const MINUTE = 60_000

const magnet = (n: number): OutsideTorrent => ({ magnet: `magnet:?xt=urn:btih:${n}` })
const offer = (id: number): OutsideTorrent => ({
  offer: { id, name: 'Harbour', files: [{ n: 1, path: 'readme.txt', bytes: 1000 }] }
})

let clock: number
let gone: ReturnType<typeof vi.fn<() => void>>
let waiting: WaitingTorrents

beforeEach(() => {
  clock = Date.parse('2026-12-26T10:00:00Z')
  gone = vi.fn()
  waiting = createWaitingTorrents({ now: () => new Date(clock), gone })
})

it('gives the oldest first, and the same one until it was shown', () => {
  expect(waiting.first()).toBeNull()
  waiting.add(magnet(1))
  waiting.add(offer(2))
  expect(waiting.first()).toEqual(magnet(1))
  expect(waiting.first()).toEqual(magnet(1))
  waiting.shown()
  expect(waiting.first()).toEqual(offer(2))
  waiting.shown()
  expect(waiting.first()).toBeNull()
  expect(gone).not.toHaveBeenCalled()
})

it('holds the newest 20', () => {
  for (let n = 1; n <= 20; n++) waiting.add(magnet(n))
  expect(gone).not.toHaveBeenCalled()
  waiting.add(magnet(21))
  expect(gone).toHaveBeenCalledTimes(1)
  const left: (OutsideTorrent | null)[] = []
  for (let n = 1; n <= 20; n++) {
    left.push(waiting.first())
    waiting.shown()
  }
  expect(left).toEqual(Array.from({ length: 20 }, (_, i) => magnet(i + 2)))
  expect(waiting.first()).toBeNull()
})

it('passes over an offer that has waited 31 minutes, and says that it is gone', () => {
  waiting.add(offer(1))
  waiting.add(offer(2))
  clock += 2 * MINUTE
  waiting.add(offer(3))
  clock += 29 * MINUTE
  expect(waiting.first()).toEqual(offer(3))
  expect(gone).toHaveBeenCalledTimes(2)
})

it('gives an offer that has waited 30 minutes, as the service still knows it', () => {
  waiting.add(offer(1))
  clock += 30 * MINUTE
  expect(waiting.first()).toEqual(offer(1))
  expect(gone).not.toHaveBeenCalled()
})

it('holds a magnet link for as long as it takes', () => {
  waiting.add(magnet(1))
  clock += 31 * MINUTE
  expect(waiting.first()).toEqual(magnet(1))
  expect(gone).not.toHaveBeenCalled()
})

it('drops an offer that is out of date before it drops a magnet link to make room', () => {
  waiting.add(magnet(1))
  waiting.add(offer(2))
  for (let n = 3; n <= 20; n++) waiting.add(magnet(n))
  clock += 31 * MINUTE
  waiting.add(magnet(21))
  expect(gone).toHaveBeenCalledTimes(1)
  expect(waiting.first()).toEqual(magnet(1))
})

it('loses no other one when the one given to the window was dropped before it was shown', () => {
  for (let n = 1; n <= 20; n++) waiting.add(magnet(n))
  expect(waiting.first()).toEqual(magnet(1))
  waiting.add(magnet(21))
  waiting.shown()
  expect(waiting.first()).toEqual(magnet(2))
})
