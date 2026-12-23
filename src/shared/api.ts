import type {
  AddResult,
  BrowserLinkStatus,
  DownloadRow,
  EngineStatus,
  Settings,
  UpdateStatus,
  VideoEngineStatus,
  VideoUpdateResult
} from './types'

/** Everything the window can ask the main process for. Exposed as window.api. */
export interface Api {
  listDownloads(): Promise<DownloadRow[]>
  /** later: mark it "Download later", so it waits for the schedule. */
  addUrl(url: string, later?: boolean): Promise<AddResult>
  /**
   * Adds the quality chosen from the offer an address gave (VideoOffer.id and one
   * VideoChoice.format). An offer that has gone stale answers with a message.
   */
  addVideo(offerId: number, format: string, later?: boolean): Promise<AddResult>
  pause(ids: number[]): Promise<void>
  resume(ids: number[]): Promise<void>
  /** Sets or takes off the "Download later" mark. */
  setLater(ids: number[], later: boolean): Promise<void>
  retry(ids: number[]): Promise<void>
  restart(ids: number[]): Promise<void>
  remove(ids: number[], deleteFiles: boolean): Promise<void>
  clearFinished(): Promise<number>
  openFile(id: number): Promise<void>
  showInFolder(id: number): Promise<void>
  /** Opens, in the browser, the page a captured download came from. */
  openSourcePage(id: number): Promise<void>
  engineStatus(): Promise<EngineStatus>

  getSettings(): Promise<Settings>
  /** Saves the given settings and answers with all of them. Rejects with the reason when a value is refused. */
  updateSettings(patch: Partial<Settings>): Promise<Settings>
  /** Opens the Windows folder dialog. null when it is closed without a choice. */
  pickFolder(): Promise<string | null>

  updateStatus(): Promise<UpdateStatus>
  checkForUpdates(): Promise<void>
  downloadUpdate(): Promise<void>
  /** Quits, installs the downloaded update and starts the app again. */
  installUpdate(): Promise<void>

  /** Stops the "shut down when done" countdown. */
  cancelShutdown(): Promise<void>

  /** Where the link to each browser stands, and where the extension's files lie. */
  browserLinkStatus(): Promise<BrowserLinkStatus>
  /** Writes the browser link again and answers where it stands then. Rejects with the reason when it could not. */
  repairBrowserLink(): Promise<BrowserLinkStatus>
  /** Opens the extension folder in Explorer. */
  showExtensionFolder(): Promise<void>

  /** How the video engine stands, at once. */
  videoEngineStatus(): Promise<VideoEngineStatus>
  /** Updates the video engine. Rejects with the reason, in plain words, when it could not. */
  updateVideoEngine(): Promise<VideoUpdateResult>

  /** Each returns a function that stops the updates. */
  onDownloadsChanged(cb: (rows: DownloadRow[]) => void): () => void
  onEngineStatus(cb: (s: EngineStatus) => void): () => void
  onSettingsChanged(cb: (settings: Settings) => void): () => void
  onUpdateStatus(cb: (status: UpdateStatus) => void): () => void
  /** Seconds until Windows shuts down, or null when no countdown runs. */
  onShutdownCountdown(cb: (secondsLeft: number | null) => void): () => void
  /** A browser came, went, or said which one it is. */
  onBrowserLinkStatus(cb: (status: BrowserLinkStatus) => void): () => void
  /** The video engine started or finished an update, or went down. */
  onVideoEngineStatus(cb: (status: VideoEngineStatus) => void): () => void
}

export const CHANNELS = {
  list: 'downloads:list',
  add: 'downloads:add',
  addVideo: 'downloads:addVideo',
  pause: 'downloads:pause',
  resume: 'downloads:resume',
  setLater: 'downloads:setLater',
  retry: 'downloads:retry',
  restart: 'downloads:restart',
  remove: 'downloads:remove',
  clearFinished: 'downloads:clearFinished',
  openFile: 'downloads:openFile',
  showInFolder: 'downloads:showInFolder',
  openSourcePage: 'downloads:openSourcePage',
  engineStatus: 'engine:status',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  pickFolder: 'settings:pickFolder',
  updateStatus: 'update:status',
  checkForUpdates: 'update:check',
  downloadUpdate: 'update:download',
  installUpdate: 'update:install',
  cancelShutdown: 'shutdown:cancel',
  linkStatus: 'link:status',
  repairLink: 'link:repair',
  showExtensionFolder: 'link:showFolder',
  videoStatus: 'video:status',
  videoUpdate: 'video:update',
  /** Main to window: the whole list after a change. */
  changed: 'downloads:changed',
  /** Main to window: the engine's new status. */
  engineChanged: 'engine:changed',
  /** Main to window: all settings after a change. */
  settingsChanged: 'settings:changed',
  /** Main to window: the updater's new status. */
  updateChanged: 'update:changed',
  /** Main to window: seconds left before shut-down, or null. */
  shutdownCountdown: 'shutdown:countdown',
  /** Main to window: where the browser link stands after a change. */
  linkChanged: 'link:changed',
  /** Main to window: how the video engine stands after a change. */
  videoChanged: 'video:changed'
} as const
