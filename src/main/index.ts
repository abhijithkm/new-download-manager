import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray,
  type OpenDialogOptions
} from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import icon from '../../resources/icon.png?asset'
import { CHANNELS } from '../shared/api'
import { createDownloadManager } from './downloads/manager'
import { createAria2Engine } from './engine/aria2/engine'
import { registerIpc } from './ipc'
import { registerSettingsIpc } from './ipc-settings'
import { probeUrl } from './net/probe'
import { createScheduler } from './schedule/schedule'
import { createShutdownWatch } from './schedule/shutdown'
import { applySettings } from './settings/apply'
import { createSettings, defaultSettings } from './settings/settings'
import { TITLE_BAR } from './shell/chrome'
import {
  addressFrom,
  onScreenOrTaskbar,
  sendToTaskbar,
  startsHidden,
  windowAction
} from './shell/outside'
import { openStore } from './store/store'
import { createUpdater, type UpdateBackend } from './updates/updater'

/** The same id the installer gives the Start menu shortcut. Windows shows notifications only when they match. */
const APP_ID = 'com.abhijithkm.download-manager'
/** How Windows starts the app at sign-in: in the tray, without a window. */
const LOGIN_ARGS = ['--hidden']

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
/** The newest notification is kept here, so that its click still works. */
const liveNotes = new Set<Notification>()
/** False until the app's parts are up; a window is not created before that. */
let started = false
/** True once the app is really quitting. Until then closing the window only hides it. */
let quitting = false
/** Takes a web address handed over from outside the window. Set once the app's parts are up. */
let addFromOutside: ((address: string) => void) | null = null
/** Addresses that arrived before that. */
const waitingAddresses: string[] = []

/** Full path of a bundled tool such as aria2c.exe. */
export function toolPath(name: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'bin', name)
    : join(app.getAppPath(), 'resources', 'bin', name)
}

function createWindow(show: boolean): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Download manager',
    icon,
    show: false,
    autoHideMenuBar: true,
    // No Windows title bar: the page reaches the top edge, and Windows draws only
    // its three buttons over it, in the page's colours.
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: TITLE_BAR.color,
      symbolColor: TITLE_BAR.symbolColor,
      height: TITLE_BAR.height
    },
    backgroundColor: TITLE_BAR.color,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = win

  if (show) win.once('ready-to-show', () => win.show())
  // The X button sends the app to the tray. Downloads and the schedule go on.
  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    win.hide()
  })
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
  return win
}

/** The window, made again if it is gone. */
function theWindow(): BrowserWindow {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : createWindow(false)
}

function showWindow(): void {
  if (!started) return
  const win = theWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Makes sure there is a taskbar button, without putting the window on screen. */
function minimizeWindow(): void {
  if (!started) return
  sendToTaskbar(theWindow())
}

/** On screen or on the taskbar. */
function windowIsVisible(): boolean {
  return !!mainWindow && !mainWindow.isDestroyed() && onScreenOrTaskbar(mainWindow)
}

function sendToWindow(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

function createTray(): void {
  // The icon file travels inside the app (see "files" in electron-builder.yml).
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 32, height: 32 }))
  tray.setToolTip('Download manager')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Download manager', click: showWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  )
  tray.on('click', showWindow)
}

function notify(title: string, body: string): void {
  if (!Notification.isSupported()) return
  const note = new Notification({ title, body, icon: nativeImage.createFromPath(icon) })
  note.on('click', showWindow)
  liveNotes.clear()
  liveNotes.add(note)
  note.show()
}

/** Registers or removes the app's start at Windows sign-in. Only the installed app does this. */
function setStartWithWindows(on: boolean): void {
  if (!app.isPackaged) return
  if (app.getLoginItemSettings({ args: LOGIN_ARGS }).openAtLogin === on) return
  app.setLoginItemSettings({ openAtLogin: on, args: LOGIN_ARGS })
}

/** Shuts Windows down now. The app quits only if Windows took the command. */
function shutDownWindows(): void {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'shutdown.exe')
  execFile(exe, ['/s', '/t', '0'], (err) => {
    if (!err) app.quit()
  })
}

async function pickFolder(): Promise<string | null> {
  const options: OpenDialogOptions = {
    title: 'Choose a folder',
    properties: ['openDirectory', 'createDirectory']
  }
  const result =
    mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

/** Opens the store, starts the engine, the queue and everything around them, then the window. */
async function startApp(): Promise<void> {
  const store = openStore(
    join(app.getPath('userData'), 'downloads.db'),
    defaultSettings(app.getPath('downloads'))
  )
  const settings = createSettings(store)
  const engine = createAria2Engine(toolPath('aria2c.exe'))

  // "Download later" items start when the schedule's window opens and pause when it closes.
  const scheduler = createScheduler({
    settings: () => settings.get(),
    now: () => new Date(),
    onOpen: () => void manager.startLater().catch(() => {}),
    onClose: () => void manager.pauseLater().catch(() => {})
  })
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
    now: () => new Date(),
    scheduleOpen: () => scheduler.isOpen()
  })

  // Only the installed app can update itself.
  const updater = createUpdater({
    backend: app.isPackaged ? (autoUpdater as unknown as UpdateBackend) : null,
    currentVersion: app.getVersion(),
    automatic: settings.get().autoUpdate,
    now: () => new Date()
  })

  let counting = false
  const shutdown = createShutdownWatch({
    settings: () => settings.get(),
    switchOff: () => void settings.update({ shutdownWhenDone: false }),
    shutDown: shutDownWindows,
    onCountdown: (secondsLeft) => {
      // The countdown must be seen: its Cancel button is in the window.
      if (secondsLeft !== null && !counting) showWindow()
      counting = secondsLeft !== null
      sendToWindow(CHANNELS.shutdownCountdown, secondsLeft)
    }
  })
  manager.onChanged((rows) => shutdown.rowsChanged(rows))

  registerIpc({ ipcMain, manager, engine, shell, send: sendToWindow })
  registerSettingsIpc({ ipcMain, settings, updater, shutdown, pickFolder, send: sendToWindow })
  const stopApplying = applySettings({
    settings,
    engine,
    manager,
    scheduler,
    updater,
    setStartWithWindows
  })

  // Quitting waits for the engine to stop, so partial files are left in a state it can continue from.
  let closing = false
  app.on('before-quit', (event) => {
    if (closing) return
    closing = true
    event.preventDefault()
    stopApplying()
    scheduler.stop()
    shutdown.stop()
    updater.stop()
    void engine
      .dispose()
      .catch(() => {})
      .finally(() => {
        store.close()
        app.quit()
      })
  })

  // A download that starts from outside the window: the window does what Settings says.
  addFromOutside = (address) => {
    void manager
      .addUrl(address)
      .then((result) => {
        if (!result.ok) return notify('Download not added', result.message)
        const action = windowAction(settings.get().whenDownloadStarts, windowIsVisible())
        if (action === 'show') return showWindow()
        if (action === 'minimize') minimizeWindow()
        const row = manager.list().find((r) => r.id === result.id)
        notify('Download started', row?.fileName ?? address)
      })
      .catch(() => notify('Download not added', address))
  }

  // Never rejects: an engine that cannot start is shown in the window, which stays usable.
  await engine.init()
  // Rows go back into the queue at once. Waiting for them to start would hold the
  // window back for as long as a server takes to answer.
  void manager.start().catch(() => {})

  const first = addressFrom(process.argv)
  started = true
  createTray()
  // Started by Windows at sign-in, or with an address to download: no window by itself.
  createWindow(!startsHidden(process.argv) && !first)
  for (const address of [...(first ? [first] : []), ...waitingAddresses.splice(0)]) {
    addFromOutside(address)
  }
}

if (!app.requestSingleInstanceLock()) {
  // Another copy is already running. It gets this one's arguments and acts on them.
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const address = addressFrom(argv)
    if (!address) return showWindow()
    if (addFromOutside) addFromOutside(address)
    else waitingAddresses.push(address)
  })

  app.on('before-quit', () => {
    quitting = true
  })

  app.whenReady().then(() => {
    electronApp.setAppUserModelId(APP_ID)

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

  // The app lives in the tray: it runs on with no window, until "Quit".
  app.on('window-all-closed', () => {})
}
