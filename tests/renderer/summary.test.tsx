import { countByCategory, summarize } from '../../src/renderer/src/lib/summary'
import { row } from '../helpers/row'

it('summarizes', () => {
  const now = new Date(2026, 11, 22, 15, 0)
  const rows = [
    row({ status: 'running', speedBps: 100 }),
    row({ status: 'running', speedBps: 50 }),
    row({ status: 'queued' }),
    row({ status: 'done', finishedAt: new Date(2026, 11, 22, 9, 0).toISOString() }),
    row({ status: 'done', finishedAt: new Date(2026, 11, 21, 23, 0).toISOString() })
  ]
  expect(summarize(rows, now)).toEqual({ speedBps: 150, active: 2, queued: 1, doneToday: 1 })
})

it('summarizes an empty list as all zero', () => {
  expect(summarize([], new Date())).toEqual({ speedBps: 0, active: 0, queued: 0, doneToday: 0 })
})

it('counts today by the local date, from midnight to midnight', () => {
  const now = new Date(2026, 11, 22, 0, 30)
  const rows = [
    row({ status: 'done', finishedAt: new Date(2026, 11, 22, 0, 0).toISOString() }),
    row({ status: 'done', finishedAt: new Date(2026, 11, 21, 23, 59).toISOString() }),
    row({ status: 'done', finishedAt: new Date(2026, 11, 22, 23, 59).toISOString() }),
    row({ status: 'done', finishedAt: null }),
    row({ status: 'failed', finishedAt: new Date(2026, 11, 22, 0, 10).toISOString() })
  ]
  expect(summarize(rows, now).doneToday).toBe(2)
})

it('leaves paused and failed rows out of active and queued', () => {
  const rows = [row({ status: 'paused', speedBps: 9 }), row({ status: 'failed' })]
  expect(summarize(rows, new Date())).toMatchObject({ speedBps: 0, active: 0, queued: 0 })
})

it('counts by category', () => {
  expect(
    countByCategory([
      row({ category: 'video' }),
      row({ category: 'video' }),
      row({ category: 'other' })
    ])
  ).toMatchObject({ all: 3, video: 2, music: 0, other: 1 })
})

it('counts every category, with zero for the empty ones', () => {
  expect(countByCategory([])).toEqual({
    all: 0,
    video: 0,
    music: 0,
    documents: 0,
    programs: 0,
    archives: 0,
    torrents: 0,
    other: 0
  })
})
