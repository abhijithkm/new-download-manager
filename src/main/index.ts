import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  safeStorage,
  shell,
  Tray,
  type OpenDialogOptions
} from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import icon from '../../resources/icon.png?asset'
import { CHANNELS } from '../shared/api'
import { APP_NAME } from '../shared/name'
import type { OutsideTorrent } from '../shared/types'
import { syncExtension } from './capture/extension-files'
import { createBrowserLink } from './capture/link'
import { createRegistration, createRelayHold } from './capture/register'
import { createSecrets } from './capture/secrets'
import { createCapture } from './capture/service'
import { dataFolder, LIST_FILE, removeOldUpdates } from './data-folder'
import { createDetails } from './downloads/details'
import { createDownloadManager } from './downloads/manager'
import { createAria2Engine } from './engine/aria2/engine'
import { VERSION_ARGS } from './engine/ytdlp/args'
import { createYtdlpEngine } from './engine/ytdlp/engine'
import { versionFrom } from './engine/ytdlp/output'
import { collect, endTree, imageOf, startTool } from './engine/ytdlp/process'
import { folderFor } from './files/categories'
import { createFolderInfo, kindOf, makeFolder } from './files/folder'
import { markFromInternet } from './files/internet-mark'
import { prune } from './files/prune'
import { moveFile, removeWorkFolder, unfinishedRoot } from './files/unfinished'
import { registerIpc } from './ipc'
import { registerLinkIpc } from './ipc-link'
import { registerSettingsIpc } from './ipc-settings'
import { registerVideoIpc } from './ipc-video'
import { fetchSmall, probeUrl } from './net/probe'
import { createScheduler } from './schedule/schedule'
import { createShutdownWatch, shutDownNow } from './schedule/shutdown'
import { applySettings } from './settings/apply'
import { createSettings, defaultSettings } from './settings/settings'
import { paintWindow, windowLook } from './shell/chrome'
import {
  announceOutside,
  createOutsideAdd,
  handoverFrom,
  onScreenOrTaskbar,
  opensWindow,
  sendToTaskbar,
  type Handover
} from './shell/outside'
import { createNotices, outsideKind, type Note } from './shell/notices'
import { createReg } from './shell/reg'
import { openStore } from './store/store'
import { isPublic, isThisPc } from './torrent/addresses'
import { createTorrentLinks } from './torrent/links'
import { createTorrentService } from './torrent/service'
import { createWaitingTorrents } from './torrent/waiting'
import { createUpdater, type UpdateBackend } from './updates/updater'
import { createVideoService } from './video/service'
import { createTabSearch } from './video/tab'
import { createVideoTool, workingExe } from './video/tool'

/** The same id the installer gives the Start menu shortcut. Windows shows notifications only when they match. */
const APP_ID = 'com.abhijithkm.download-manager'
/** How Windows starts the app at sign-in: in the tray, without a window. */
const LOGIN_ARGS = ['--hidden']
/** How long reg.exe gets. It answers in a fraction of a second, or something is wrong. */
const REG_MS = 5000
/** An installer that started ends the app within seconds. An app that still runs after this long was not replaced. */
const INSTALL_HOLD_MS = 60_000
/** How long yt-dlp --version may take, and how much it may write. */
const VERSION_TIMEOUT_MS = 30_000
const VERSION_MAX_BYTES = 1_048_576
/** The weekly check of the video engine is first looked at this long after the start... */
const FIRST_VIDEO_CHECK_MS = 60_000
/** ...and then this often. */
const VIDEO_CHECK_EVERY_MS = 6 * 60 * 60 * 1000

let mainWindow: BrowserWindow | null = null
/** Is the window shown once it is painted for the first time? null: it has been painted. */
let firstPaint: { show: boolean } | null = null
let tray: Tray | null = null
/** The newest notifications are kept here, so that their clicks still work. */
const liveNotes = new Set<Notification>()
const LIVE_NOTES = 8
/** False until the app's parts are up; a window is not created before that. */
let started = false
/** True once the app is really quitting. Until then closing the window only hides it. */
let quitting = false
/** Takes what is handed over from outside the window. Set once the app's parts are up. */
let addFromOutside: ((handover: Handover) => void) | null = null
/** What was handed over before that. */
const waitingHandovers: Handover[] = []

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
    title: APP_NAME,
    icon,
    show: false,
    autoHideMenuBar: true,
    // No Windows title bar: the page reaches the top edge, and Windows draws only
    // its three buttons over it, in the page's colours.
    titleBarStyle: 'hidden',
    ...windowLook(nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow = win

  firstPaint = { show }
  win.once('ready-to-show', () => {
    if (firstPaint?.show) win.show()
    firstPaint = null
  })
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
  // Until it is painted the window is empty: a hidden one comes up as soon as it is.
  if (firstPaint && !windowIsVisible()) {
    firstPaint.show = true
    return
  }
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
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${APP_NAME}`, click: showWindow },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ])
  )
  tray.on('click', showWindow)
}

/**
 * Shows a notification, one turn later. Asked for the first time inside Electron's
 * second-instance event, isSupported() says no, and a turn later it says yes (measured). A
 * promise is not late enough: one that is settled already goes on inside the event.
 */
function showNote({ title, body, silent, onClick }: Note): void {
  setImmediate(() => {
    if (quitting || !Notification.isSupported()) return
    const note = new Notification({ title, body, silent, icon: nativeImage.createFromPath(icon) })
    note.on('click', onClick)
    liveNotes.add(note)
    // Sets keep the order they were filled in.
    for (const old of [...liveNotes].slice(0, -LIVE_NOTES)) liveNotes.delete(old)
    note.show()
  })
}

/** In front: on screen, not minimized, and with the keyboard. The list is in sight then. */
function windowInFront(): boolean {
  return (
    !!mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    !mainWindow.isMinimized() &&
    mainWindow.isFocused()
  )
}

/** Registers or removes the app's start at Windows sign-in. Only the installed app does this. */
function setStartWithWindows(on: boolean): void {
  if (!app.isPackaged) return
  if (app.getLoginItemSettings({ args: LOGIN_ARGS }).openAtLogin === on) return
  app.setLoginItemSettings({ openAtLogin: on, args: LOGIN_ARGS })
}

/** Shuts Windows down now, with an update that is ready held back (see shutDownNow). */
function shutDownWindows(holdUpdate: () => void): void {
  const exe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'shutdown.exe')
  shutDownNow({
    run: (done) => void execFile(exe, ['/s', '/t', '0'], (err) => done(err)),
    holdUpdate,
    quit: () => app.quit()
  })
}

const runReg = createReg(
  join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe'),
  REG_MS
)

/** Opens a Windows dialog over the window. null when it is closed without a choice. */
async function pick(options: OpenDialogOptions): Promise<string | null> {
  const result =
    mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

function pickFolder(): Promise<string | null> {
  return pick({ title: 'Choose a folder', properties: ['openDirectory', 'createDirectory'] })
}

function pickTorrentFile(): Promise<string | null> {
  return pick({
    title: 'Open a .torrent file',
    filters: [{ name: 'Torrent files', extensions: ['torrent'] }],
    properties: ['openFile']
  })
}

/** Opens the store, starts the engine, the queue and everything around them, then the window. */
async function startApp(): Promise<void> {
  const store = openStore(
    join(app.getPath('userData'), LIST_FILE),
    defaultSettings(app.getPath('downloads'))
  )
  const settings = createSettings(store)

  // For tests and rehearsals: torrents then ask nobody outside this computer.
  const torrentsThisPcOnly = process.env['DM_TORRENTS_THIS_PC_ONLY'] === '1'
  const torrentFolder = join(app.getPath('userData'), 'torrents')
  const engine = createAria2Engine(toolPath('aria2c.exe'), {
    torrents: { folder: torrentFolder, onlyThisComputer: torrentsThisPcOnly }
  })
  const torrents = createTorrentService({
    folder: torrentFolder,
    lookUp: (link) => engine.fetchTorrent(link),
    fetch: fetchSmall,
    keep: torrentsThisPcOnly ? isThisPc : isPublic,
    now: () => new Date()
  })

  // The video engine runs its own copy of yt-dlp, kept in its folder with its notes.
  // The bundled exe is only the spare that copy is made from.
  const videoFolder = join(app.getPath('userData'), 'video-engine')
  const videoTemp = join(videoFolder, 'temp')
  const ytdlp = createYtdlpEngine({
    exe: workingExe(videoFolder),
    tools: {
      ffmpegFolder: dirname(toolPath('ffmpeg.exe')),
      deno: toolPath('deno.exe'),
      cacheFolder: join(videoFolder, 'cache')
    },
    dataFolder: videoFolder,
    start: startTool,
    endTree,
    imageOf
  })
  const videoTool = createVideoTool({
    bundledExe: toolPath('yt-dlp.exe'),
    dataFolder: videoFolder,
    engine: ytdlp,
    versionOf: async (exe) => {
      // Like every run of yt-dlp, it unpacks itself into the engine's own temp folder.
      await mkdir(videoTemp, { recursive: true })
      const env = { ...process.env, TEMP: videoTemp, TMP: videoTemp }
      const result = await collect(startTool(exe, VERSION_ARGS, env), {
        timeoutMs: VERSION_TIMEOUT_MS,
        maxBytes: VERSION_MAX_BYTES
      })
      return result.code === 0 ? versionFrom(result.out) : null
    },
    now: () => new Date()
  })
  const videoService = createVideoService({
    // The app may have been started with a page address: its question waits for the engine.
    // One that is down is started again first.
    up: () => videoTool.bringUp(),
    ask: (url) => ytdlp.ask(url),
    quality: () => settings.get().videoQuality,
    now: () => new Date()
  })
  // The same for a browser's tab, with what the browser adds to the question.
  const tabSearch = createTabSearch({
    up: () => videoTool.bringUp(),
    ask: (url, extra) => ytdlp.ask(url, extra),
    quality: () => settings.get().videoQuality
  })

  // "Download later" items start when the schedule's window opens and pause when it closes.
  const scheduler = createScheduler({
    settings: () => settings.get(),
    now: () => new Date(),
    onOpen: () => void manager.startLater().catch(() => {}),
    onClose: () => void manager.pauseLater().catch(() => {})
  })
  const manager = createDownloadManager({
    store,
    engines: [engine, ytdlp],
    probe: probeUrl,
    files: {
      exists: existsSync,
      // Deletes one file. It never removes a folder.
      remove: (path) => rm(path, { force: true }),
      mkdir: makeFolder,
      // A file a browser handed over is marked as the browser would have marked it.
      markFromInternet: (file, from) => markFromInternet(file, from),
      prune,
      // A finished file goes from its folder of the unfinished folder to its place.
      size: (file) => {
        try {
          return statSync(file).size
        } catch {
          return null
        }
      },
      move: moveFile,
      // Only a folder this app made for a download is ever removed with what is in it.
      removeFolder: removeWorkFolder
    },
    unfinishedFolder: () => unfinishedRoot(settings.get()),
    torrents: { layout: (row) => torrents.layout(row) },
    now: () => new Date(),
    scheduleOpen: () => scheduler.isOpen(),
    // A cookie a browser handed over is stored sealed by Windows data protection.
    secrets: createSecrets({
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (sealed) => safeStorage.decryptString(sealed)
    }),
    // A torrent file is read, and its files are offered. A web page or a list of streams is
    // asked about first: it may hold a video.
    offerFor: async (url, first) =>
      (await torrents.offerFor(url, first)) ?? videoService.offerFor(url, first)
  })

  // Only the installed app can update itself.
  const updater = createUpdater({
    backend: app.isPackaged ? (autoUpdater as unknown as UpdateBackend) : null,
    currentVersion: app.getVersion(),
    automatic: settings.get().autoUpdate,
    now: () => new Date(),
    // The installer starts the moment the app is told to restart and update. From then
    // on no browser may bring up a relay, which is the app's own exe.
    beforeInstall: () => relays.hold(INSTALL_HOLD_MS)
  })

  const notices = createNotices({
    settings: () => settings.get(),
    show: showNote,
    windowInFront,
    showWindow,
    showFile: (id) => {
      const row = manager.list().find((other) => other.id === id)
      const file = row ? join(row.folder, row.fileName) : null
      // Windows shows no file that is not there, and says nothing of it.
      if (file !== null && existsSync(file)) shell.showItemInFolder(file)
      else showWindow()
    },
    after: (ms, run) => {
      const timer = setTimeout(run, ms)
      timer.unref()
      return () => clearTimeout(timer)
    }
  })
  // What stands in the list now was told long ago.
  notices.rowsChanged(manager.list())
  manager.onChanged((rows) => notices.rowsChanged(rows))
  updater.onStatus((status) => notices.updateChanged(status))

  let counting = false
  const shutdown = createShutdownWatch({
    settings: () => settings.get(),
    switchOff: () => void settings.update({ shutdownWhenDone: false }),
    shutDown: () => shutDownWindows(() => updater.holdInstall()),
    onCountdown: (secondsLeft) => {
      // The countdown must be seen: its Cancel button is in the window.
      if (secondsLeft !== null && !counting) showWindow()
      counting = secondsLeft !== null
      sendToWindow(CHANNELS.shutdownCountdown, secondsLeft)
    }
  })
  manager.onChanged((rows) => shutdown.rowsChanged(rows))

  // The torrents from outside the window. Each waits here until the window has shown it.
  const waitingTorrents = createWaitingTorrents({
    now: () => new Date(),
    gone: () =>
      notices.say(
        'refused',
        'Download not added',
        'That list is out of date. Add the torrent again.'
      )
  })
  // Only the installed app with its usual profile writes the registry: a copy under
  // test must not take the browsers, magnet links and torrent files away from it.
  const ownsLink = app.isPackaged && usesOwnFolder
  const torrentLinks = createTorrentLinks({
    exe: process.execPath,
    reg: runReg,
    readOnly: !ownsLink
  })

  registerIpc({
    ipcMain,
    manager,
    engine,
    video: videoService,
    torrents,
    pickTorrent: async () => {
      const file = await pickTorrentFile()
      return file === null ? null : torrents.fromFile(file)
    },
    details: createDetails({
      rows: () => manager.list(),
      engines: [engine, ytdlp],
      contents: (row) => torrents.contents(row)
    }),
    folderInfo: createFolderInfo((category) => folderFor(category, settings.get())),
    kindOf,
    outside: waitingTorrents,
    shell,
    send: sendToWindow
  })
  registerSettingsIpc({
    ipcMain,
    settings,
    updater,
    shutdown,
    torrentLinks,
    notices,
    openNotificationSettings: () => shell.openExternal('ms-settings:notifications'),
    pickFolder,
    send: sendToWindow
  })
  registerVideoIpc({ ipcMain, tool: videoTool, send: sendToWindow })
  const stopApplying = applySettings({
    settings,
    engines: [engine, ytdlp],
    manager,
    scheduler,
    updater,
    setStartWithWindows,
    setTorrentLinks: (on) => void torrentLinks.apply(on),
    // The page asks prefers-color-scheme, and that is what this answers.
    setTheme: (theme) => void (nativeTheme.themeSource = theme)
  })
  // After a change in Settings, and with "System" after one in Windows. A window in the tray is
  // told too, for when it comes up.
  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      paintWindow(mainWindow, nativeTheme.shouldUseDarkColors)
    }
  })

  // A download that starts from outside the window: the window does what Settings says.
  const outside = {
    behaviour: () => settings.get().whenDownloadStarts,
    windowOnScreenOrTaskbar: windowIsVisible,
    showWindow,
    windowToTaskbar: minimizeWindow,
    fileNameOf: (id: number) => manager.list().find((row) => row.id === id)?.fileName,
    notify: (title: string, body: string) => notices.say(outsideKind(title), title, body)
  }
  // A torrent from outside waits until the window asks for it, and brings the window forward
  // whatever Settings says. A window that is still loading asks once it is ready.
  const showTorrent = (what: OutsideTorrent): void => {
    waitingTorrents.add(what)
    showWindow()
    sendToWindow(CHANNELS.outsideArrived, null)
  }
  addFromOutside = createOutsideAdd({
    addUrl: (address) => manager.addUrl(address),
    addVideo: async (offerId, format) => {
      const found = videoService.resolve(offerId, format)
      return found.ok ? manager.addVideo(found.video) : { ok: false, message: found.message }
    },
    stopCountdown: () => shutdown.cancel(),
    torrents: { fromFile: (path) => torrents.fromFile(path), show: showTorrent },
    ...outside
  })

  // The browsers. Each one that runs with the extension starts a relay, which finds
  // the app's pipe through the link file. Everything a browser sends goes to "capture".
  const linkFolder = join(app.getPath('userData'), 'browser-link')
  const linkFile = join(linkFolder, 'link.json')
  // While an installer replaces the app's files, the launcher in that folder starts no relay.
  const relays = createRelayHold(linkFolder)
  const extensionFolder = join(app.getPath('userData'), 'extension')
  const link = createBrowserLink({
    linkFile,
    onMessage: (peer, raw) => capture.message(peer, raw),
    onGone: (peer) => capture.gone(peer)
  })
  const capture = createCapture({
    settings: () => settings.get(),
    updateSettings: (patch) => void settings.update(patch),
    onSettingsChange: (cb) => settings.onChange(cb),
    peers: () => link.peers(),
    addCaptured: (d) => manager.addCaptured(d),
    drop: (id) => manager.remove([id], true),
    engineUp: () => engine.status() !== 'down',
    stopCountdown: () => shutdown.cancel(),
    announce: (id, fallbackName, title) => announceOutside(outside, id, fallbackName, title),
    refused: (message) => notices.say('refused', 'Download not added', message),
    video: {
      find: (ask) => tabSearch.find(ask),
      addVideo: (video) => manager.addVideo(video)
    },
    torrent: { fromBrowser: (d) => torrents.fromBrowser(d), show: showTorrent }
  })
  const registration = createRegistration({
    dir: linkFolder,
    // The app's own exe runs the relay, as plain Node (see host.bat).
    exe: process.execPath,
    script: join(__dirname, 'native-host.js'),
    linkFile,
    mkdir: async (path) => {
      await mkdir(path, { recursive: true })
    },
    writeFile: (path, text) => writeFile(path, text),
    reg: runReg,
    readOnly: !ownsLink
  })
  registerLinkIpc({
    ipcMain,
    link,
    registration,
    extensionFolder,
    showFolder: async (path) => {
      // openPath answers with what went wrong, in words meant for developers.
      if ((await shell.openPath(path)) !== '')
        throw new Error('Could not open the extension folder')
    },
    send: sendToWindow
  })

  // The video engine's weekly check, looked at on timers that do not keep the app alive.
  // They are set once the app is up.
  const videoChecks: {
    first?: ReturnType<typeof setTimeout>
    every?: ReturnType<typeof setInterval>
  } = {}

  // Quitting waits for the engines to stop, so partial files are left in a state they can
  // continue from, and for the browsers to hear that the app is gone.
  let closing = false
  app.on('before-quit', (event) => {
    if (closing) return
    closing = true
    event.preventDefault()
    stopApplying()
    scheduler.stop()
    shutdown.stop()
    notices.stop()
    // An update that is ready installs itself once the app has quit.
    if (updater.installsOnQuit()) relays.hold()
    updater.stop()
    capture.stop()
    clearTimeout(videoChecks.first)
    clearInterval(videoChecks.every)
    // Before the engine is disposed: from then on it says "down", like one whose copy does not run.
    videoTool.stop()
    void Promise.allSettled([link.stop(), engine.dispose(), ytdlp.dispose()]).then(() => {
      store.close()
      app.quit()
    })
  })

  // Before the engine is up, and so before the first search: what searches left goes too. A
  // sweep that fails does not keep the app from starting.
  const inUse = store.listDownloads().flatMap((row) => row.torrentHash ?? [])
  await torrents.sweep(inUse).catch(() => {})
  // Never rejects: an engine that cannot start is shown in the window, which stays usable.
  await engine.init()
  // Rows go back into the queue at once. Waiting for them to start would hold the
  // window back for as long as a server takes to answer.
  void manager.start().catch(() => {})
  // The video engine comes up beside the rest: putting its copy in place may take a few
  // seconds, and video rows and questions about an address wait for it while it does.
  // When this start fails, the looks below and the next question try again.
  void videoTool.start()
  videoChecks.first = setTimeout(() => void videoTool.checkIfDue(), FIRST_VIDEO_CHECK_MS).unref()
  videoChecks.every = setInterval(() => void videoTool.checkIfDue(), VIDEO_CHECK_EVERY_MS).unref()

  // The browser link comes up beside everything else: nothing in it may keep the app
  // from starting. The browser needs a real folder to load the extension from, and the
  // packed app keeps its files inside an archive. Whatever update there was is over now
  // that the app runs: the launcher may start relays again.
  relays.release()
  void link.start().catch(() => {})
  void (ownsLink ? registration.repair() : registration.writeFiles()).catch(() => {})
  void syncExtension(join(__dirname, '../extension'), extensionFolder).catch(() => {})
  if (ownsLink) void removeOldUpdates(process.env['LOCALAPPDATA'])

  const first = handoverFrom(process.argv)
  started = true
  createTray()
  createWindow(opensWindow(process.argv, first !== null, waitingTorrents.first() !== null))
  for (const handover of [...(first ? [first] : []), ...waitingHandovers.splice(0)]) {
    addFromOutside(handover)
  }
}

// Before anything asks for the data folder. One named on the command line, as tests and rehearsals
// do, is meant as it is.
const usesOwnFolder = !app.commandLine.hasSwitch('user-data-dir')
if (usesOwnFolder) app.setPath('userData', dataFolder(app.getPath('appData')))

if (!app.requestSingleInstanceLock()) {
  // Another copy is already running. It gets this one's arguments and acts on them.
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const handover = handoverFrom(argv)
    if (!handover) return showWindow()
    if (addFromOutside) addFromOutside(handover)
    else waitingHandovers.push(handover)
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
        `${APP_NAME} could not start`,
        err instanceof Error ? err.message : String(err)
      )
      app.exit(1)
    })
  })

  // The app lives in the tray: it runs on with no window, until "Quit".
  app.on('window-all-closed', () => {})
}
