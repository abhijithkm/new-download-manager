import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaultSettings } from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import { sample } from '../helpers/sample'

const defaults = defaultSettings('C:\\dl')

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

it('keeps the "download later" mark', () => {
  const a = store.insertDownload(sample({ later: true }))
  const b = store.insertDownload(sample())
  expect([a.later, b.later]).toEqual([true, false])
  expect(store.updateDownload(b.id, { later: true }).later).toBe(true)
  store.close()
  store = openStore(file, defaults)
  expect(store.listDownloads().map((r) => r.later)).toEqual([true, true])
})

it('opens again after version 0.1.0 has put its own version number back', () => {
  // Version 0.1.0 writes 1 over the version number every time it opens the file, also when
  // a newer version has added its column already. A start that died between adding the
  // column and writing the number leaves the same file behind.
  store.insertDownload(sample({ fileName: 'kept.zip', later: true }))
  store.close()
  const old = new DatabaseSync(file)
  old.exec('PRAGMA user_version = 1')
  old.close()

  store = openStore(file, defaults)
  expect(store.listDownloads()).toMatchObject([{ fileName: 'kept.zip', later: true }])
  store.close()
  const now = new DatabaseSync(file)
  expect(now.prepare('PRAGMA user_version').get()).toEqual({ user_version: 2 })
  now.close()
  store = openStore(file, defaults)
})

it('opens a database made by version 0.1.0 and keeps its rows', () => {
  store.close()
  const old = join(dir, 'old.db')
  const db = new DatabaseSync(old)
  db.exec(`
    create table downloads (
      id integer primary key autoincrement, url text not null, file_name text not null,
      folder text not null, category text not null, total_bytes integer,
      done_bytes integer not null, status text not null, engine text not null,
      engine_job_id text, resumable integer, validator text, note text, error text,
      headers text not null, queue_position integer not null, added_at text not null,
      finished_at text
    );
    create table settings (key text primary key, value text not null);
    insert into downloads (url, file_name, folder, category, total_bytes, done_bytes, status,
      engine, headers, queue_position, added_at)
      values ('https://h/a.zip', 'a.zip', 'C:\\dl', 'archives', 1000, 400, 'paused', 'aria2',
      '{}', 1, '2026-12-22T00:00:00.000Z');
    insert into settings (key, value) values ('maxSimultaneous', '5');
    PRAGMA user_version = 1;
  `)
  db.close()

  store = openStore(old, defaults)
  expect(store.listDownloads()).toMatchObject([
    { fileName: 'a.zip', status: 'paused', doneBytes: 400, later: false }
  ])
  expect(store.getSetting('maxSimultaneous')).toBe(5)
  // Opening it a second time must not try to add the column again.
  store.close()
  store = openStore(old, defaults)
  expect(store.insertDownload(sample({ later: true })).later).toBe(true)
})
