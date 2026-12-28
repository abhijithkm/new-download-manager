import {
  formatWhen,
  choiceLine,
  factsLine,
  formatBytes,
  formatEta,
  formatSpeed,
  percent
} from '../../src/renderer/src/lib/format'
import { row } from '../helpers/row'

const MB = 1048576

const HD = { format: '137', height: null, totalBytes: null, approximate: false }

it.each([
  [null, 'Unknown size'],
  [0, '0 B'],
  [900, '900 B'],
  [2048, '2 KB'],
  [5 * MB, '5.0 MB'],
  [85 * MB, '85 MB'],
  [780140544, '744 MB'],
  [1288490189, '1.2 GB']
])('formatBytes(%j) is %j', (n, s) => expect(formatBytes(n)).toBe(s))

it.each([
  [1023, '1023 B'],
  [1024, '1 KB'],
  [MB - 1, '1.0 MB'],
  [9.96 * MB, '10 MB'],
  [1023.9 * MB, '1.0 GB'],
  [5 * 1024 * MB, '5.0 GB']
])('formatBytes(%j) never shows 1024 of a unit: %j', (n, s) => expect(formatBytes(n)).toBe(s))

it.each([
  [0, '0 KB/s'],
  [512000, '500 KB/s'],
  [8808038, '8.4 MB/s'],
  [MB - 1, '1.0 MB/s']
])('formatSpeed(%i) is %s', (n, s) => expect(formatSpeed(n)).toBe(s))

it.each([
  [0, 8808038 * 52, 8808038, '52 s left'],
  [0, MB * 1680, MB, '28 min left'],
  [0, MB * 4320, MB, '1 h 12 min left'],
  [0, 1000, 0, null],
  [0, null, 500, null]
])('formatEta', (d, t, s, want) => expect(formatEta(d, t, s)).toBe(want))

it.each([
  [0, 59, 1, '59 s left'],
  [0, 60, 1, '1 min left'],
  [0, 61, 1, '2 min left'],
  [0, 3600, 1, '1 h 0 min left'],
  [0, 1001, 1000, '2 s left'],
  [1000, 1000, 50, null],
  [1200, 1000, 50, null]
])('formatEta at the edges', (d, t, s, want) => expect(formatEta(d, t, s)).toBe(want))

it('writes the facts line for each state', () => {
  const base = { doneBytes: 780140544, totalBytes: 1288490189, speedBps: 8808038, connections: 8 }
  expect(factsLine(row({ ...base, status: 'running' }))).toBe(
    '744 MB of 1.2 GB · 8.4 MB/s · 58 s left · 8 connections'
  )
  expect(factsLine(row({ ...base, status: 'paused', speedBps: 0 }))).toBe(
    '744 MB of 1.2 GB · paused'
  )
  expect(factsLine(row({ totalBytes: 85 * MB, doneBytes: 0, status: 'queued' }))).toBe(
    '85 MB · waiting in queue'
  )
  expect(factsLine(row({ totalBytes: 64 * MB, status: 'done', folder: 'D:\\dl\\Music' }))).toBe(
    '64 MB · saved to Music'
  )
  expect(factsLine(row({ status: 'failed', error: 'Network problem' }))).toBe('Network problem')
})

// Review Focus 2
it('handles unknown size while running', () => {
  const r = row({
    status: 'running',
    totalBytes: null,
    doneBytes: 12 * MB,
    speedBps: 2202010,
    connections: 1
  })
  expect(factsLine(r)).toBe('12 MB · 2.1 MB/s · 1 connection')
  expect(percent(r)).toBeNull()
})

it('writes the facts line for the less common states', () => {
  expect(
    factsLine(row({ status: 'running', totalBytes: 100 * MB, doneBytes: 50 * MB, connections: 4 }))
  ).toBe('50 MB of 100 MB · 0 KB/s · 4 connections')
  expect(factsLine(row({ status: 'queued', totalBytes: 100 * MB, doneBytes: 50 * MB }))).toBe(
    '50 MB of 100 MB · waiting in queue'
  )
  expect(factsLine(row({ status: 'queued', totalBytes: null }))).toBe(
    'Unknown size · waiting in queue'
  )
  expect(factsLine(row({ status: 'paused', totalBytes: null, doneBytes: 12 * MB }))).toBe(
    '12 MB · paused'
  )
  expect(
    factsLine(row({ status: 'done', totalBytes: null, doneBytes: 12 * MB, folder: 'E:\\' }))
  ).toBe('12 MB · saved to E:')
  expect(factsLine(row({ status: 'failed', error: null }))).toBe('Download failed')
})

it('counts the peers of a running torrent, and says when it looks for them', () => {
  const base = {
    status: 'running' as const,
    doneBytes: 12 * MB,
    totalBytes: 58 * MB,
    speedBps: 6.4 * MB,
    connections: 14
  }
  const torrent = { ...base, torrentHash: 'a'.repeat(40) }
  expect(factsLine(row(torrent))).toBe('12 MB of 58 MB · 6.4 MB/s · 8 s left · 14 peers')
  expect(factsLine(row({ ...torrent, connections: 1 }))).toMatch(/ · 1 peer$/)
  expect(factsLine(row({ ...torrent, speedBps: 0, connections: 0 }))).toBe(
    '12 MB of 58 MB · looking for peers'
  )
  // Somebody is there, and nothing comes yet: that is no search.
  expect(factsLine(row({ ...torrent, speedBps: 0, connections: 3 }))).toBe(
    '12 MB of 58 MB · 0 KB/s · 3 peers'
  )
  expect(factsLine(row({ ...torrent, status: 'paused', speedBps: 0, connections: 0 }))).toBe(
    '12 MB of 58 MB · paused'
  )
  expect(factsLine(row({ ...base, connections: 8 }))).toMatch(/ · 8 connections$/)
})

it('says what a waiting "Download later" row waits for', () => {
  const waiting = row({ status: 'paused', later: true, totalBytes: 85 * MB, doneBytes: 0 })
  expect(factsLine(waiting, true)).toBe('85 MB · waits for the schedule')
  expect(factsLine(waiting, false)).toBe('85 MB · waits until you resume it')
  expect(factsLine(waiting)).toBe('85 MB · waits until you resume it')
  expect(factsLine({ ...waiting, doneBytes: 40 * MB }, true)).toBe(
    '40 MB of 85 MB · waits for the schedule'
  )
  // The mark changes nothing about how other states read.
  expect(factsLine(row({ status: 'queued', later: true, totalBytes: 85 * MB }), true)).toBe(
    '85 MB · waiting in queue'
  )
})

it('gives the percentage as a whole number that reaches 100 only at the end', () => {
  expect(percent(row({ totalBytes: 1000, doneBytes: 0 }))).toBe(0)
  expect(percent(row({ totalBytes: 1000, doneBytes: 625 }))).toBe(62)
  expect(percent(row({ totalBytes: 1000, doneBytes: 999 }))).toBe(99)
  expect(percent(row({ totalBytes: 1000, doneBytes: 1000 }))).toBe(100)
  expect(percent(row({ totalBytes: 1000, doneBytes: 1200 }))).toBe(100)
  expect(percent(row({ totalBytes: 0, doneBytes: 0 }))).toBe(100)
})

describe('choiceLine', () => {
  it('names the quality, the container and the size', () => {
    expect(choiceLine({ ...HD, label: '1080p60', totalBytes: 61000000, approximate: false })).toBe(
      '1080p60 · MP4 · 58 MB'
    )
  })

  it('says "about" for an estimate', () => {
    expect(choiceLine({ ...HD, label: '360p', totalBytes: 5242880, approximate: true })).toBe(
      '360p · MP4 · about 5.0 MB'
    )
  })

  it('leaves the size out when it is not known', () => {
    expect(choiceLine({ ...HD, label: '2160p', totalBytes: null })).toBe('2160p · MP4')
  })
})

it('writes a moment as the owner would say it', () => {
  const now = new Date(2026, 11, 28, 12, 0)
  const at = (...when: [number, number, number, number, number]): string =>
    new Date(...when).toISOString()
  expect(formatWhen(at(2026, 11, 28, 4, 9), now)).toBe('Today, 04:09')
  expect(formatWhen(at(2026, 11, 27, 23, 59), now)).toBe('Yesterday, 23:59')
  expect(formatWhen(at(2026, 11, 26, 0, 5), now)).toBe('26 December, 00:05')
  expect(formatWhen(at(2025, 0, 3, 18, 30), now)).toBe('3 January 2025, 18:30')
  // The first of a month: yesterday is in another one.
  expect(formatWhen(at(2026, 1, 28, 9, 0), new Date(2026, 2, 1, 8, 0))).toBe('Yesterday, 09:00')
  expect(formatWhen('', now)).toBeNull()
})
