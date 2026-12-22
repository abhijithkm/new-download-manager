import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, type Store } from '../../src/main/store/store'
import type { Settings } from '../../src/shared/types'
import { sample } from '../helpers/sample'

const defaults: Settings = { connectionsPerDownload: 8, maxSimultaneous: 3, baseFolder: 'C:\\dl' }

let dir: string
let file: string
let store: Store

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dm-store-'))
  file = join(dir, 'downloads.db')
  store = openStore(file, defaults)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

it('assigns ids and queue positions in insert order', () => {
  const a = store.insertDownload(sample({ fileName: 'a' }))
  const b = store.insertDownload(sample({ fileName: 'b' }))
  expect([a.queuePosition, b.queuePosition]).toEqual([1, 2])
  expect(store.listDownloads().map((r) => r.fileName)).toEqual(['a', 'b'])
})

it('keeps changes after closing and reopening', () => {
  const a = store.insertDownload(sample({ headers: { Referer: 'https://x/' }, resumable: true }))
  store.updateDownload(a.id, { status: 'paused', doneBytes: 500, note: 'n' })
  store.close()
  store = openStore(file, defaults)
  expect(store.getDownload(a.id)).toMatchObject({
    status: 'paused',
    doneBytes: 500,
    note: 'n',
    resumable: true,
    headers: { Referer: 'https://x/' }
  })
})

it('returns the whole record, with empty fields as null', () => {
  const a = store.insertDownload(sample({ totalBytes: null, resumable: false }))
  expect(a).toEqual({
    ...sample({ totalBytes: null, resumable: false }),
    id: a.id,
    queuePosition: 1
  })
})

it('updateDownload returns the changed record and refuses an unknown id', () => {
  const a = store.insertDownload(sample())
  expect(store.updateDownload(a.id, { engineJobId: 'job-1' }).engineJobId).toBe('job-1')
  expect(() => store.updateDownload(999, { status: 'done' })).toThrow('Download 999 not found')
})

it('deleteDownloads removes the rows named', () => {
  const a = store.insertDownload(sample({ fileName: 'a' }))
  store.insertDownload(sample({ fileName: 'b' }))
  const c = store.insertDownload(sample({ fileName: 'c' }))
  store.deleteDownloads([a.id, c.id])
  expect(store.listDownloads().map((r) => r.fileName)).toEqual(['b'])
})

it('deleteFinished removes only done rows', () => {
  store.insertDownload(sample({ status: 'done' }))
  store.insertDownload(sample({ status: 'failed' }))
  store.insertDownload(sample({ status: 'queued' }))
  expect(store.deleteFinished()).toBe(1)
  expect(store.listDownloads().map((r) => r.status)).toEqual(['failed', 'queued'])
})

it('returns defaults until a setting is set, then the stored value', () => {
  expect(store.getSetting('maxSimultaneous')).toBe(3)
  store.setSetting('maxSimultaneous', 5)
  store.close()
  store = openStore(file, defaults)
  expect(store.getSetting('maxSimultaneous')).toBe(5)
})

it('getDownload returns undefined for an unknown id', () => {
  expect(store.getDownload(999)).toBeUndefined()
})
