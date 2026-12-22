import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { createDownloadManager } from './downloads/manager'
import { createAria2Engine } from './engine/aria2/engine'
import { registerIpc } from './ipc'
import { probeUrl } from './net/probe'
import { defaultSettings } from './settings/settings'
import { openStore } from './store/store'

let mainWindow: BrowserWindow | null = null

/** Full path of a bundled tool such as aria2c.exe. */
export function toolPath(name: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'bin', name)
    : join(app.getAppPath(), 'resources', 'bin', name)
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Download manager',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = win

  win.on('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  // The window shows only the app's own files: no new windows, no navigating away.
  const devUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!devUrl || new URL(url).origin !== new URL(devUrl).origin) event.preventDefault()
  })

  if (devUrl) {
    win.loadURL(devUrl)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function sendToWindow(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

/** Opens the store, starts the engine and the queue, then shows the window. */
async function startApp(): Promise<void> {
  const store = openStore(
    join(app.getPath('userData'), 'downloads.db'),
    defaultSettings(app.getPath('downloads'))
  )
  const engine = createAria2Engine(toolPath('aria2c.exe'))
  const manager = createDownloadManager({
    store,
    engine,
    probe: probeUrl,
    files: {
      exists: existsSync,
      // Deletes one file. It never removes a folder.
      remove: (path) => rm(path, { force: true }),
      mkdir: async (path) => {
        await mkdir(path, { recursive: true })
      }
    },
    now: () => new Date()
  })
  registerIpc({ ipcMain, manager, engine, shell, send: sendToWindow })

  // Quitting waits for the engine to stop, so partial files are left in a state it can continue from.
  let closing = false
  app.on('before-quit', (event) => {
    if (closing) return
    closing = true
    event.preventDefault()
    void engine
      .dispose()
      .catch(() => {})
      .finally(() => {
        store.close()
        app.quit()
      })
  })

  // Never rejects: an engine that cannot start is shown in the window, which stays usable.
  await engine.init()
  // Rows go back into the queue at once. Waiting for them to start would hold the
  // window back for as long as a server takes to answer.
  void manager.start().catch(() => {})
  createWindow()
}

if (!app.requestSingleInstanceLock()) {
  // Another copy is already running; it brings its window forward.
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  app.whenReady().then(() => {
    electronApp.setAppUserModelId('local.download-manager')

    // F12 opens developer tools while developing.
    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
    })

    startApp().catch((err: unknown) => {
      dialog.showErrorBox(
        'Download manager could not start',
        err instanceof Error ? err.message : String(err)
      )
      app.exit(1)
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
