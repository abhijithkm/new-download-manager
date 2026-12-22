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
  addUrl: (url) => ipcRenderer.invoke(CHANNELS.add, url),
  pause: (ids) => ipcRenderer.invoke(CHANNELS.pause, ids),
  resume: (ids) => ipcRenderer.invoke(CHANNELS.resume, ids),
  retry: (ids) => ipcRenderer.invoke(CHANNELS.retry, ids),
  restart: (ids) => ipcRenderer.invoke(CHANNELS.restart, ids),
  remove: (ids, deleteFiles) => ipcRenderer.invoke(CHANNELS.remove, ids, deleteFiles),
  clearFinished: () => ipcRenderer.invoke(CHANNELS.clearFinished),
  openFile: (id) => ipcRenderer.invoke(CHANNELS.openFile, id),
  showInFolder: (id) => ipcRenderer.invoke(CHANNELS.showInFolder, id),
  engineStatus: () => ipcRenderer.invoke(CHANNELS.engineStatus),
  onDownloadsChanged: (cb) => subscribe(CHANNELS.changed, cb),
  onEngineStatus: (cb) => subscribe(CHANNELS.engineChanged, cb)
}

// The window gets exactly this API and nothing else.
contextBridge.exposeInMainWorld('api', api)
