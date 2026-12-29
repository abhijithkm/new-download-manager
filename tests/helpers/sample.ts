import type { NewDownload } from '../../src/shared/types'

/** A queued aria2 download with everything else empty or zero. */
export function sample(over: Partial<NewDownload> = {}): NewDownload {
  return {
    url: 'https://h/a.zip',
    fileName: 'a.zip',
    folder: 'C:\\dl',
    category: 'archives',
    totalBytes: 1000,
    doneBytes: 0,
    status: 'queued',
    engine: 'aria2',
    engineJobId: null,
    resumable: null,
    validator: null,
    note: null,
    error: null,
    headers: {},
    later: false,
    sourcePage: null,
    captured: false,
    mimeType: null,
    videoFormat: null,
    torrentHash: null,
    torrentFiles: null,
    torrentStarted: false,
    workFolder: null,
    addedAt: '2026-12-22T00:00:00.000Z',
    finishedAt: null,
    ...over
  }
}
