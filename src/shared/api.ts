import type { AddResult, DownloadRow, EngineStatus } from './types'

/** Everything the window can ask the main process for. Exposed as window.api. */
export interface Api {
  listDownloads(): Promise<DownloadRow[]>
  addUrl(url: string): Promise<AddResult>
  pause(ids: number[]): Promise<void>
  resume(ids: number[]): Promise<void>
  retry(ids: number[]): Promise<void>
  restart(ids: number[]): Promise<void>
  remove(ids: number[], deleteFiles: boolean): Promise<void>
  clearFinished(): Promise<number>
  openFile(id: number): Promise<void>
  showInFolder(id: number): Promise<void>
  engineStatus(): Promise<EngineStatus>
  /** Both return a function that stops the updates. */
  onDownloadsChanged(cb: (rows: DownloadRow[]) => void): () => void
  onEngineStatus(cb: (s: EngineStatus) => void): () => void
}

export const CHANNELS = {
  list: 'downloads:list',
  add: 'downloads:add',
  pause: 'downloads:pause',
  resume: 'downloads:resume',
  retry: 'downloads:retry',
  restart: 'downloads:restart',
  remove: 'downloads:remove',
  clearFinished: 'downloads:clearFinished',
  openFile: 'downloads:openFile',
  showInFolder: 'downloads:showInFolder',
  engineStatus: 'engine:status',
  /** Main to window: the whole list after a change. */
  changed: 'downloads:changed',
  /** Main to window: the engine's new status. */
  engineChanged: 'engine:changed'
} as const
