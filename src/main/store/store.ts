import { DatabaseSync } from 'node:sqlite'
import type { DownloadRecord, NewDownload, Settings } from '../../shared/types'

export interface Store {
  /** queuePosition is set to the highest one in use plus 1. */
  insertDownload(d: NewDownload): DownloadRecord
  updateDownload(id: number, patch: Partial<Omit<DownloadRecord, 'id'>>): DownloadRecord
  getDownload(id: number): DownloadRecord | undefined
  /** By queuePosition, ascending. */
  listDownloads(): DownloadRecord[]
  deleteDownloads(ids: number[]): void
  /** Removes rows with status 'done' and returns how many. */
  deleteFinished(): number
  getSetting<K extends keyof Settings>(key: K): Settings[K]
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void
  close(): void
}

type Field = keyof Omit<DownloadRecord, 'id'>
type SqlValue = string | number | null

/** Record field to column name. Column names in SQL come only from here. */
const COLUMNS: Record<Field, string> = {
  url: 'url',
  fileName: 'file_name',
  folder: 'folder',
  category: 'category',
  totalBytes: 'total_bytes',
  doneBytes: 'done_bytes',
  status: 'status',
  engine: 'engine',
  engineJobId: 'engine_job_id',
  resumable: 'resumable',
  validator: 'validator',
  note: 'note',
  error: 'error',
  headers: 'headers',
  later: 'later',
  sourcePage: 'source_page',
  captured: 'captured',
  mimeType: 'mime_type',
  videoFormat: 'video_format',
  torrentHash: 'torrent_hash',
  torrentFiles: 'torrent_files',
  torrentStarted: 'torrent_started',
  workFolder: 'work_folder',
  queuePosition: 'queue_position',
  addedAt: 'added_at',
  finishedAt: 'finished_at'
}
const FIELDS = Object.keys(COLUMNS) as Field[]
const INSERT_FIELDS = FIELDS.filter((f) => f !== 'queuePosition')

const SCHEMA = `
  create table if not exists downloads (
    id integer primary key autoincrement,
    url text not null,
    file_name text not null,
    folder text not null,
    category text not null,
    total_bytes integer,
    done_bytes integer not null,
    status text not null,
    engine text not null,
    engine_job_id text,
    resumable integer,
    validator text,
    note text,
    error text,
    headers text not null,
    queue_position integer not null,
    added_at text not null,
    finished_at text,
    later integer not null default 0,
    source_page text,
    captured integer not null default 0,
    mime_type text,
    video_format text,
    torrent_hash text,
    torrent_files text,
    torrent_started integer not null default 0,
    work_folder text
  );
  create table if not exists settings (
    key text primary key,
    value text not null
  );
`
/**
 * Columns that came after version 0.1.0, each with what adds it to an older table. An
 * older version of the app does not name them when it adds a row, so each has a default.
 */
const LATER_COLUMNS: Record<string, string> = {
  later: 'alter table downloads add column later integer not null default 0',
  source_page: 'alter table downloads add column source_page text',
  captured: 'alter table downloads add column captured integer not null default 0',
  mime_type: 'alter table downloads add column mime_type text',
  video_format: 'alter table downloads add column video_format text',
  torrent_hash: 'alter table downloads add column torrent_hash text',
  torrent_files: 'alter table downloads add column torrent_files text',
  torrent_started: 'alter table downloads add column torrent_started integer not null default 0',
  work_folder: 'alter table downloads add column work_folder text'
}
/**
 * 1: version 0.1.0. 2: the "later" column. 3: what browser capture keeps about a
 * download: the "source_page", "captured" and "mime_type" columns. 4: the "video_format"
 * column, the quality a video download was asked for. 5: which torrent a download is, the
 * files chosen from it, and whether it was ever started: the "torrent_hash",
 * "torrent_files" and "torrent_started" columns. 6: where an unfinished download is written, the
 * "work_folder" column.
 */
const SCHEMA_VERSION = 6
/** Fields kept as 0 or 1. */
const YES_OR_NO: ReadonlySet<Field> = new Set<Field>(['later', 'captured', 'torrentStarted'])

function toSql(field: Field, value: unknown): SqlValue {
  if (field === 'headers') return JSON.stringify(value ?? {})
  if (field === 'resumable') return value == null ? null : value ? 1 : 0
  if (YES_OR_NO.has(field)) return value ? 1 : 0
  return (value ?? null) as SqlValue
}

function toRecord(row: Record<string, unknown>): DownloadRecord {
  const record: Record<string, unknown> = { id: Number(row.id) }
  for (const field of FIELDS) {
    const value = row[COLUMNS[field]]
    if (field === 'headers') record[field] = JSON.parse(String(value))
    else if (field === 'resumable') record[field] = value == null ? null : Number(value) === 1
    else if (YES_OR_NO.has(field)) record[field] = Number(value) === 1
    else record[field] = value ?? null
  }
  return record as unknown as DownloadRecord
}

/**
 * Makes the tables, and brings a database of an older version up to date.
 * What is missing is read from the table itself, not from the version number:
 * version 0.1.0 writes 1 over that number every time it opens the file, also
 * after a newer version has added its columns. All of it happens in one step,
 * so a start that dies half-way leaves the file as it was.
 */
function upgrade(db: DatabaseSync): void {
  db.exec('begin immediate')
  try {
    db.exec(SCHEMA)
    const columns = db.prepare('pragma table_info(downloads)').all() as { name: string }[]
    const present = new Set(columns.map((column) => column.name))
    for (const [name, add] of Object.entries(LATER_COLUMNS)) {
      if (!present.has(name)) db.exec(add)
    }
    // Before the "captured" column was there, a download was from a browser if it had a page.
    if (!present.has('captured')) {
      db.exec('update downloads set captured = 1 where source_page is not null')
    }
    const found = db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (Number(found.user_version) < SCHEMA_VERSION) {
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    }
    db.exec('commit')
  } catch (err) {
    db.exec('rollback')
    throw err
  }
}

export function openStore(dbPath: string, defaults: Settings): Store {
  const db = new DatabaseSync(dbPath)
  let open = true
  db.exec('PRAGMA journal_mode = WAL')
  try {
    upgrade(db)
  } catch (err) {
    db.close()
    throw err
  }

  const insertColumns = INSERT_FIELDS.map((f) => COLUMNS[f]).join(', ')
  const insertMarks = INSERT_FIELDS.map(() => '?').join(', ')
  const insert = db.prepare(
    `insert into downloads (${insertColumns}, queue_position)
     values (${insertMarks}, (select coalesce(max(queue_position), 0) + 1 from downloads))`
  )
  const selectOne = db.prepare('select * from downloads where id = ?')
  const selectAll = db.prepare('select * from downloads order by queue_position asc, id asc')
  const deleteOne = db.prepare('delete from downloads where id = ?')
  const deleteDone = db.prepare("delete from downloads where status = 'done'")
  const selectSetting = db.prepare('select value from settings where key = ?')
  const upsertSetting = db.prepare(
    'insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value'
  )

  function getDownload(id: number): DownloadRecord | undefined {
    const row = selectOne.get(id) as Record<string, unknown> | undefined
    return row ? toRecord(row) : undefined
  }

  return {
    insertDownload(d) {
      const result = insert.run(...INSERT_FIELDS.map((f) => toSql(f, d[f as keyof NewDownload])))
      return getDownload(Number(result.lastInsertRowid))!
    },

    updateDownload(id, patch) {
      const fields = FIELDS.filter((f) => patch[f] !== undefined)
      if (fields.length > 0) {
        const assignments = fields.map((f) => `${COLUMNS[f]} = ?`).join(', ')
        db.prepare(`update downloads set ${assignments} where id = ?`).run(
          ...fields.map((f) => toSql(f, patch[f])),
          id
        )
      }
      const record = getDownload(id)
      if (!record) throw new Error(`Download ${id} not found`)
      return record
    },

    getDownload,

    listDownloads() {
      return (selectAll.all() as Record<string, unknown>[]).map(toRecord)
    },

    deleteDownloads(ids) {
      db.exec('begin')
      try {
        for (const id of ids) deleteOne.run(id)
        db.exec('commit')
      } catch (err) {
        db.exec('rollback')
        throw err
      }
    },

    deleteFinished() {
      return Number(deleteDone.run().changes)
    },

    getSetting(key) {
      const row = selectSetting.get(key) as { value: string } | undefined
      return row ? JSON.parse(row.value) : defaults[key]
    },

    setSetting(key, value) {
      upsertSetting.run(key, JSON.stringify(value))
    },

    close() {
      if (!open) return
      open = false
      db.close()
    }
  }
}
