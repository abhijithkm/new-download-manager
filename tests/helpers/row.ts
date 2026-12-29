import type { DownloadRow } from '../../src/shared/types'

/** A DownloadRow for tests: queued, 1000 bytes, everything else empty or zero. */
export function row(over: Partial<DownloadRow> = {}): DownloadRow {
  return {
    id: 1,
    url: '',
    fileName: '',
    folder: '',
    category: 'other',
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
    queuePosition: 0,
    addedAt: '',
    finishedAt: null,
    speedBps: 0,
    connections: 0,
    ...over
  }
}
