import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { CHANNELS, type Api } from '../shared/api'

// This preload runs sandboxed, so it may require nothing but 'electron'.
// The import above is bundled into this file when the app is built.

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: Api = {
  listDownloads: () => ipcRenderer.invoke(CHANNELS.list),
  downloadDetails: (id) => ipcRenderer.invoke(CHANNELS.details, id),
  folderInfo: (folder, category) => ipcRenderer.invoke(CHANNELS.folderInfo, folder, category),
  addUrl: (url, later, folder) => ipcRenderer.invoke(CHANNELS.add, url, later === true, folder),
  addVideo: (offerId, format, later, folder) =>
    ipcRenderer.invoke(CHANNELS.addVideo, offerId, format, later === true, folder),
  addTorrent: (offerId, files, later, folder) =>
    ipcRenderer.invoke(CHANNELS.addTorrent, offerId, files, later === true, folder),
  pickTorrent: () => ipcRenderer.invoke(CHANNELS.pickTorrent),
  stopTorrentLook: () => ipcRenderer.invoke(CHANNELS.stopTorrentLook),
  outsideTorrent: () => ipcRenderer.invoke(CHANNELS.outsideTorrent),
  outsideTorrentShown: () => ipcRenderer.invoke(CHANNELS.outsideTorrentShown),
  pause: (ids) => ipcRenderer.invoke(CHANNELS.pause, ids),
  resume: (ids) => ipcRenderer.invoke(CHANNELS.resume, ids),
  setLater: (ids, later) => ipcRenderer.invoke(CHANNELS.setLater, ids, later),
  retry: (ids) => ipcRenderer.invoke(CHANNELS.retry, ids),
  restart: (ids) => ipcRenderer.invoke(CHANNELS.restart, ids),
  remove: (ids, deleteFiles) => ipcRenderer.invoke(CHANNELS.remove, ids, deleteFiles),
  clearFinished: () => ipcRenderer.invoke(CHANNELS.clearFinished),
  openFile: (id) => ipcRenderer.invoke(CHANNELS.openFile, id),
  showInFolder: (id) => ipcRenderer.invoke(CHANNELS.showInFolder, id),
  openSourcePage: (id) => ipcRenderer.invoke(CHANNELS.openSourcePage, id),
  engineStatus: () => ipcRenderer.invoke(CHANNELS.engineStatus),
  getSettings: () => ipcRenderer.invoke(CHANNELS.getSettings),
  updateSettings: (patch) => ipcRenderer.invoke(CHANNELS.updateSettings, patch),
  pickFolder: () => ipcRenderer.invoke(CHANNELS.pickFolder),
  updateStatus: () => ipcRenderer.invoke(CHANNELS.updateStatus),
  checkForUpdates: () => ipcRenderer.invoke(CHANNELS.checkForUpdates),
  downloadUpdate: () => ipcRenderer.invoke(CHANNELS.downloadUpdate),
  installUpdate: () => ipcRenderer.invoke(CHANNELS.installUpdate),
  cancelShutdown: () => ipcRenderer.invoke(CHANNELS.cancelShutdown),
  showTestNotification: () => ipcRenderer.invoke(CHANNELS.testNotification),
  openNotificationSettings: () => ipcRenderer.invoke(CHANNELS.notificationSettings),
  browserLinkStatus: () => ipcRenderer.invoke(CHANNELS.linkStatus),
  repairBrowserLink: () => ipcRenderer.invoke(CHANNELS.repairLink),
  showExtensionFolder: () => ipcRenderer.invoke(CHANNELS.showExtensionFolder),
  videoEngineStatus: () => ipcRenderer.invoke(CHANNELS.videoStatus),
  updateVideoEngine: () => ipcRenderer.invoke(CHANNELS.videoUpdate),
  torrentLinkStatus: () => ipcRenderer.invoke(CHANNELS.torrentLinks),
  onDownloadsChanged: (cb) => subscribe(CHANNELS.changed, cb),
  onEngineStatus: (cb) => subscribe(CHANNELS.engineChanged, cb),
  onSettingsChanged: (cb) => subscribe(CHANNELS.settingsChanged, cb),
  onUpdateStatus: (cb) => subscribe(CHANNELS.updateChanged, cb),
  onShutdownCountdown: (cb) => subscribe(CHANNELS.shutdownCountdown, cb),
  onBrowserLinkStatus: (cb) => subscribe(CHANNELS.linkChanged, cb),
  onVideoEngineStatus: (cb) => subscribe(CHANNELS.videoChanged, cb),
  onOutsideTorrent: (cb) => subscribe(CHANNELS.outsideArrived, cb)
}

// The window gets exactly this API and nothing else.
contextBridge.exposeInMainWorld('api', api)
