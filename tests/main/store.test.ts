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
  expect(now.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 })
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
    { fileName: 'a.zip', status: 'paused', doneBytes: 400, later: false, sourcePage: null }
  ])
  expect(store.getSetting('maxSimultaneous')).toBe(5)
  // Opening it a second time must not try to add the column again.
  store.close()
  store = openStore(old, defaults)
  expect(store.insertDownload(sample({ later: true })).later).toBe(true)
})

it('keeps the page a download came from', () => {
  const a = store.insertDownload(sample({ sourcePage: 'https://page.test/dl' }))
  const b = store.insertDownload(sample())
  expect([a.sourcePage, b.sourcePage]).toEqual(['https://page.test/dl', null])
  expect(store.updateDownload(b.id, { sourcePage: 'https://page.test/b' }).sourcePage).toBe(
    'https://page.test/b'
  )
  store.close()
  store = openStore(file, defaults)
  expect(store.listDownloads().map((r) => r.sourcePage)).toEqual([
    'https://page.test/dl',
    'https://page.test/b'
  ])
})

it('keeps whether a download came from a browser, and the type of its first answer', () => {
  const a = store.insertDownload(sample({ captured: true, mimeType: 'application/zip' }))
  const b = store.insertDownload(sample())
  expect([a.captured, a.mimeType]).toEqual([true, 'application/zip'])
  expect([b.captured, b.mimeType]).toEqual([false, null])
  expect(store.updateDownload(b.id, { mimeType: 'text/csv' }).mimeType).toBe('text/csv')
  store.close()
  store = openStore(file, defaults)
  expect(store.listDownloads().map((r) => [r.captured, r.mimeType])).toEqual([
    [true, 'application/zip'],
    [false, 'text/csv']
  ])
})

it('adds what it keeps about a download from a browser to a database that has only its page', () => {
  // A database of this same version, from before those two columns were there. Until
  // then a download was from a browser if it had a page, so that is how its rows are read.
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
      finished_at text, later integer not null default 0, source_page text
    );
    create table settings (key text primary key, value text not null);
    insert into downloads (url, file_name, folder, category, total_bytes, done_bytes, status,
      engine, headers, queue_position, added_at, source_page)
      values ('https://h/a.zip', 'a.zip', 'C:\\dl', 'archives', 1000, 400, 'paused', 'aria2',
      '{}', 1, '2026-12-22T00:00:00.000Z', 'https://page.test/dl'),
      ('https://h/b.zip', 'b.zip', 'C:\\dl', 'archives', 1000, 400, 'paused', 'aria2',
      '{}', 2, '2026-12-22T00:00:00.000Z', null);
    PRAGMA user_version = 3;
  `)
  db.close()

  store = openStore(old, defaults)
  expect(store.listDownloads()).toMatchObject([
    { fileName: 'a.zip', sourcePage: 'https://page.test/dl', captured: true, mimeType: null },
    { fileName: 'b.zip', sourcePage: null, captured: false, mimeType: null }
  ])
  // Opening it a second time must not try to add the columns again, and reads no row anew:
  // one that is marked as added by hand by then stays so, whatever page it has.
  store.updateDownload(store.listDownloads()[0].id, { captured: false })
  store.close()
  store = openStore(old, defaults)
  expect(store.listDownloads()[0]).toMatchObject({ fileName: 'a.zip', captured: false })
  expect(store.insertDownload(sample({ captured: true })).captured).toBe(true)
})

describe('a database made by version 0.2.0', () => {
  /** Its tables: the "later" column is there, the page a download came from is not. */
  const TABLES = `
    create table downloads (
      id integer primary key autoincrement, url text not null, file_name text not null,
      folder text not null, category text not null, total_bytes integer,
      done_bytes integer not null, status text not null, engine text not null,
      engine_job_id text, resumable integer, validator text, note text, error text,
      headers text not null, queue_position integer not null, added_at text not null,
      finished_at text, later integer not null default 0
    );
    create table settings (key text primary key, value text not null);
    PRAGMA user_version = 2;
  `
  /** A row the way that version adds one: it names every column it knows, and no other. */
  const ADD_ROW = `
    insert into downloads (url, file_name, folder, category, total_bytes, done_bytes, status,
      engine, engine_job_id, resumable, validator, note, error, headers, later, added_at,
      finished_at, queue_position)
      values ('https://h/a.zip', ?, 'C:\\dl', 'archives', 1000, 400, 'paused', 'aria2', null,
      1, null, null, null, '{}', 1, '2026-12-22T00:00:00.000Z', null,
      (select coalesce(max(queue_position), 0) + 1 from downloads))
  `
  let old: string

  function asVersion020(work: (db: DatabaseSync) => void): void {
    const db = new DatabaseSync(old)
    try {
      work(db)
    } finally {
      db.close()
    }
  }

  beforeEach(() => {
    store.close()
    old = join(dir, 'old.db')
    asVersion020((db) => {
      db.exec(TABLES)
      db.prepare(ADD_ROW).run('a.zip')
    })
    store = openStore(old, defaults)
  })

  it('opens, keeps its rows and reads them without a source page', () => {
    expect(store.listDownloads()).toMatchObject([
      { fileName: 'a.zip', status: 'paused', doneBytes: 400, later: true, sourcePage: null }
    ])
    store.close()
    asVersion020((db) => {
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 })
    })
    // Opening it a second time must not try to add the column again.
    store = openStore(old, defaults)
    expect(store.insertDownload(sample({ sourcePage: 'https://page.test/' })).sourcePage).toBe(
      'https://page.test/'
    )
  })

  it('reads its rows as downloads added by hand, also one it adds afterwards', () => {
    store.close()
    asVersion020((db) => db.prepare(ADD_ROW).run('b.zip'))
    store = openStore(old, defaults)
    expect(store.listDownloads().map((r) => [r.fileName, r.captured, r.mimeType])).toEqual([
      ['a.zip', false, null],
      ['b.zip', false, null]
    ])
    expect(store.insertDownload(sample({ captured: true, mimeType: 'video/mp4' }))).toMatchObject({
      captured: true,
      mimeType: 'video/mp4'
    })
  })

  it('reads a row that version 0.2.0 adds afterwards without a source page', () => {
    store.close()
    asVersion020((db) => db.prepare(ADD_ROW).run('b.zip'))
    store = openStore(old, defaults)
    expect(store.listDownloads().map((r) => [r.fileName, r.sourcePage])).toEqual([
      ['a.zip', null],
      ['b.zip', null]
    ])
  })
})

it('keeps the video format of a video download, and null for one without', () => {
  const video = store.insertDownload(sample({ engine: 'ytdlp', videoFormat: '137+140' }))
  const plain = store.insertDownload(sample())
  expect([video.videoFormat, plain.videoFormat]).toEqual(['137+140', null])
  store.close()
  store = openStore(file, defaults)
  expect(store.listDownloads().map((r) => [r.engine, r.videoFormat])).toEqual([
    ['ytdlp', '137+140'],
    ['aria2', null]
  ])
})

it("keeps a torrent's hash and its chosen files", () => {
  const hash = 'd25e996ea688498df5ab6958152c1deeb0fc824c'
  const torrent = store.insertDownload(sample({ torrentHash: hash, torrentFiles: '1-3,7' }))
  const plain = store.insertDownload(sample())
  expect([torrent.torrentHash, torrent.torrentFiles]).toEqual([hash, '1-3,7'])
  expect([plain.torrentHash, plain.torrentFiles]).toEqual([null, null])
  store.close()
  store = openStore(file, defaults)
  expect(store.listDownloads().map((r) => [r.torrentHash, r.torrentFiles])).toEqual([
    [hash, '1-3,7'],
    [null, null]
  ])
})

it('keeps whether a job was ever started for a torrent', () => {
  const a = store.insertDownload(sample({ torrentStarted: true }))
  const b = store.insertDownload(sample())
  expect([a.torrentStarted, b.torrentStarted]).toEqual([true, false])
  expect(store.updateDownload(b.id, { torrentStarted: true }).torrentStarted).toBe(true)
  expect(store.updateDownload(a.id, { torrentStarted: false }).torrentStarted).toBe(false)
  store.close()
  store = openStore(file, defaults)
  expect(store.listDownloads().map((r) => r.torrentStarted)).toEqual([false, true])
})

it('a database of version 4 gets the columns for torrents and keeps its rows', () => {
  store.close()
  const old = join(dir, 'before-torrents.db')
  const db = new DatabaseSync(old)
  db.exec(`
    create table downloads (
      id integer primary key autoincrement, url text not null, file_name text not null,
      folder text not null, category text not null, total_bytes integer,
      done_bytes integer not null, status text not null, engine text not null,
      engine_job_id text, resumable integer, validator text, note text, error text,
      headers text not null, queue_position integer not null, added_at text not null,
      finished_at text, later integer not null default 0, source_page text,
      captured integer not null default 0, mime_type text, video_format text
    );
    create table settings (key text primary key, value text not null);
    insert into downloads (url, file_name, folder, category, total_bytes, done_bytes, status,
      engine, headers, queue_position, added_at, video_format)
      values ('https://h/a.zip', 'a.zip', 'C:\\dl', 'archives', 1000, 400, 'paused', 'aria2',
      '{}', 1, '2026-12-22T00:00:00.000Z', null),
      ('https://h/watch', 'v.mp4', 'C:\\dl', 'video', 1000, 1000, 'done', 'ytdlp',
      '{}', 2, '2026-12-22T00:00:00.000Z', '137+140');
    PRAGMA user_version = 4;
  `)
  db.close()

  store = openStore(old, defaults)
  const none = { torrentHash: null, torrentFiles: null, torrentStarted: false }
  expect(store.listDownloads()).toMatchObject([
    { fileName: 'a.zip', status: 'paused', doneBytes: 400, ...none },
    { fileName: 'v.mp4', videoFormat: '137+140', ...none }
  ])
  store.close()
  const now = new DatabaseSync(old)
  expect(now.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 })
  now.close()
  // Opening it a second time must not try to add the columns again.
  store = openStore(old, defaults)
  expect(store.insertDownload(sample({ torrentFiles: '2' })).torrentFiles).toBe('2')
})

it('keeps where an unfinished download is written, and nothing for one that is not', () => {
  const a = store.insertDownload(sample({ workFolder: 'D:\\dl\\Unfinished\\4-0a1b2c3d' }))
  const b = store.insertDownload(sample())
  expect([a.workFolder, b.workFolder]).toEqual(['D:\\dl\\Unfinished\\4-0a1b2c3d', null])
  expect(
    store.updateDownload(b.id, { workFolder: 'D:\\dl\\Unfinished\\5-feedbeef' }).workFolder
  ).toBe('D:\\dl\\Unfinished\\5-feedbeef')
  expect(store.updateDownload(a.id, { workFolder: null }).workFolder).toBeNull()
  store.close()
  store = openStore(file, defaults)
  expect(store.listDownloads().map((r) => r.workFolder)).toEqual([
    null,
    'D:\\dl\\Unfinished\\5-feedbeef'
  ])
})

it('a database of version 5 gets the column for where a download is written and keeps its rows', () => {
  store.close()
  const old = join(dir, 'before-unfinished.db')
  const db = new DatabaseSync(old)
  db.exec(`
    create table downloads (
      id integer primary key autoincrement, url text not null, file_name text not null,
      folder text not null, category text not null, total_bytes integer,
      done_bytes integer not null, status text not null, engine text not null,
      engine_job_id text, resumable integer, validator text, note text, error text,
      headers text not null, queue_position integer not null, added_at text not null,
      finished_at text, later integer not null default 0, source_page text,
      captured integer not null default 0, mime_type text, video_format text,
      torrent_hash text, torrent_files text, torrent_started integer not null default 0
    );
    create table settings (key text primary key, value text not null);
    insert into downloads (url, file_name, folder, category, total_bytes, done_bytes, status,
      engine, headers, queue_position, added_at)
      values ('https://h/a.zip', 'a.zip', 'C:\\dl', 'archives', 1000, 400, 'paused', 'aria2',
      '{}', 1, '2026-12-22T00:00:00.000Z');
    PRAGMA user_version = 5;
  `)
  db.close()

  store = openStore(old, defaults)
  expect(store.listDownloads()).toMatchObject([
    { fileName: 'a.zip', status: 'paused', doneBytes: 400, workFolder: null }
  ])
  store.close()
  const now = new DatabaseSync(old)
  expect(now.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 })
  now.close()
  // Opening it a second time must not try to add the column again.
  store = openStore(old, defaults)
  expect(store.insertDownload(sample({ workFolder: 'D:\\x\\1-abcdef01' })).workFolder).toBe(
    'D:\\x\\1-abcdef01'
  )
})

it('opens a database made by the build before video, keeps its row and says version 6', () => {
  store.close()
  const old = join(dir, 'before-video.db')
  const db = new DatabaseSync(old)
  db.exec(`
    create table downloads (
      id integer primary key autoincrement, url text not null, file_name text not null,
      folder text not null, category text not null, total_bytes integer,
      done_bytes integer not null, status text not null, engine text not null,
      engine_job_id text, resumable integer, validator text, note text, error text,
      headers text not null, queue_position integer not null, added_at text not null,
      finished_at text, later integer not null default 0, source_page text,
      captured integer not null default 0, mime_type text
    );
    create table settings (key text primary key, value text not null);
    insert into downloads (url, file_name, folder, category, total_bytes, done_bytes, status,
      engine, headers, queue_position, added_at)
      values ('https://h/a.zip', 'a.zip', 'C:\\dl', 'archives', 1000, 400, 'paused', 'aria2',
      '{}', 1, '2026-12-22T00:00:00.000Z');
    PRAGMA user_version = 3;
  `)
  db.close()

  store = openStore(old, defaults)
  expect(store.listDownloads()).toMatchObject([{ fileName: 'a.zip', videoFormat: null }])
  store.close()
  const now = new DatabaseSync(old)
  expect(now.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 })
  now.close()
  store = openStore(old, defaults)
})
