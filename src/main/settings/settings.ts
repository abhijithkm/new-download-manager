import { win32 as path } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  CATEGORY_LABELS,
  type Category,
  type CategoryRules,
  type Settings,
  type StartBehaviour,
  type Theme,
  VIDEO_QUALITIES
} from '../../shared/types'
import { siteName, type CaptureRules } from '../../shared/capture'
import { DEFAULT_CATEGORY_RULES } from '../files/categories'
import type { Store } from '../store/store'

export interface SettingsService {
  /** A copy: changing it changes nothing that is saved. */
  get(): Settings
  /** Checks the patch, saves what changed and returns the settings after it. Throws on a bad value. */
  update(patch: unknown): Settings
  /** Called after a change with the keys whose value is now different. Returns a function that stops it. */
  onChange(cb: (now: Settings, changed: (keyof Settings)[]) => void): () => void
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[]
const RULE_CATEGORIES = CATEGORIES.filter((c) => c !== 'other') as (keyof CategoryRules)[]
const THEMES: Theme[] = ['system', 'light', 'dark']
const START_BEHAVIOURS: StartBehaviour[] = ['show', 'minimized', 'tray']
const MAX_ENDINGS = 200
const MAX_SITES = 200
const MAX_FOLDER_LENGTH = 240
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const ENDING = /^[a-z0-9]{1,10}$/
/** A drive path such as C:\Downloads, or a network share such as \\server\share. */
const FULL_PATH = /^([a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/
// eslint-disable-next-line no-control-regex -- control characters are exactly what must be kept out of a path
const NOT_IN_A_PATH = /[<>"|?*\u0000-\u001f]/

const INVALID = 'Invalid settings'
const THEME = 'Choose system, light or dark'
const CONNECTIONS = 'Connections per download must be a whole number from 1 to 16'
const SIMULTANEOUS = 'Downloads at the same time must be a whole number from 1 to 10'
const SPEED = 'Speed limit must be a whole number of KB/s from 1 to 1000000'
const TIME_FORMAT = 'Enter the time as HH:MM, for example 07:30'
const DAYS = 'Pick days from Sunday to Saturday, each once'
const FOLDER = 'Enter a full folder path, for example C:\\Downloads'
const WINDOW = 'Choose show window, minimized or minimize to system tray'
const SWITCH = 'Choose on or off'
const ENDINGS = 'File endings are letters and digits only, for example pdf'
const TOO_MANY = `Too many file endings (${MAX_ENDINGS} at most)`
const MIN_SIZE = 'Smallest size must be a whole number of KB from 1 to 1000000'
const SITES = 'Site names look like example.com, without http:// or a path'
const QUALITY = 'Choose a quality from the list'
const TOO_MANY_SITES = `Too many sites (${MAX_SITES} at most)`

export function defaultSettings(downloadsFolder: string): Settings {
  return {
    theme: 'system',
    connectionsPerDownload: 8,
    maxSimultaneous: 3,
    baseFolder: downloadsFolder,
    whenDownloadStarts: 'tray',
    speedLimitOn: false,
    speedLimitKbps: 1024,
    scheduleOn: false,
    scheduleDays: [0, 1, 2, 3, 4, 5, 6],
    scheduleStart: '01:00',
    scheduleStop: '07:00',
    shutdownWhenDone: false,
    startWithWindows: false,
    blockedTypes: [],
    categoryRules: structuredClone(DEFAULT_CATEGORY_RULES),
    categoryFolders: {
      video: '',
      music: '',
      documents: '',
      programs: '',
      archives: '',
      torrents: '',
      other: ''
    },
    autoUpdate: true,
    captureOn: true,
    captureMinSizeOn: false,
    captureMinSizeKb: 1024,
    captureOffSites: [],
    videoQuality: '1080p',
    openTorrentLinks: true
  }
}

/** The part of the settings that decides whether a download from the browser is taken. */
export function captureRules(s: Settings): CaptureRules {
  return {
    capture: s.captureOn,
    blockedTypes: s.blockedTypes,
    minBytes: s.captureMinSizeOn ? s.captureMinSizeKb * 1024 : null,
    offSites: s.captureOffSites
  }
}

const KEYS = Object.keys(defaultSettings('C:\\')) as (keyof Settings)[]

function fail(message: string): never {
  throw new Error(message)
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : fail(INVALID)
}

function whole(value: unknown, min: number, max: number, message: string): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fail(message)
}

function onOrOff(value: unknown): boolean {
  return typeof value === 'boolean' ? value : fail(SWITCH)
}

function time(value: unknown): string {
  return typeof value === 'string' && TIME.test(value) ? value : fail(TIME_FORMAT)
}

function folder(value: unknown, emptyAllowed: boolean): string {
  if (typeof value !== 'string') return fail(FOLDER)
  const text = value.trim()
  if (text === '' && emptyAllowed) return ''
  if (text.length > MAX_FOLDER_LENGTH || !FULL_PATH.test(text)) return fail(FOLDER)
  // The colon after the drive letter is the only one a path may have.
  if (NOT_IN_A_PATH.test(text) || text.indexOf(':', 2) >= 0) return fail(FOLDER)
  return path.resolve(text)
}

function days(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > 7) return fail(DAYS)
  const list = value.map((day) => whole(day, 0, 6, DAYS))
  if (new Set(list).size !== list.length) return fail(DAYS)
  return list.sort((a, b) => a - b)
}

/** Lower case, without the dot, each once. */
function endings(value: unknown): string[] {
  if (!Array.isArray(value)) return fail(ENDINGS)
  if (value.length > MAX_ENDINGS) return fail(TOO_MANY)
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') return fail(ENDINGS)
    const ending = item.trim().replace(/^\./, '').toLowerCase()
    if (!ENDING.test(ending)) return fail(ENDINGS)
    seen.add(ending)
  }
  return [...seen]
}

/** Lower case, the site name alone, each once. */
function sites(value: unknown): string[] {
  if (!Array.isArray(value)) return fail(SITES)
  if (value.length > MAX_SITES) return fail(TOO_MANY_SITES)
  const seen = new Set<string>()
  for (const item of value) {
    const name = typeof item === 'string' ? siteName(item) : null
    if (name === null) return fail(SITES)
    seen.add(name)
  }
  return [...seen]
}

/** The categories named replace their list; the others stay. No ending may sit in two. */
function rules(value: unknown, current: CategoryRules): CategoryRules {
  const given = asObject(value)
  const next = structuredClone(current)
  for (const key of Object.keys(given)) {
    const category = RULE_CATEGORIES.find((c) => c === key) ?? fail(INVALID)
    next[category] = endings(given[key])
  }
  const owner = new Map<string, keyof CategoryRules>()
  for (const category of RULE_CATEGORIES) {
    for (const ending of next[category]) {
      const first = owner.get(ending)
      if (first) {
        fail(
          `${ending} is listed under both ${CATEGORY_LABELS[first]} and ${CATEGORY_LABELS[category]}`
        )
      }
      owner.set(ending, category)
    }
  }
  return next
}

function folders(value: unknown, current: Record<Category, string>): Record<Category, string> {
  const given = asObject(value)
  const next = { ...current }
  for (const key of Object.keys(given)) {
    const category = CATEGORIES.find((c) => c === key) ?? fail(INVALID)
    next[category] = folder(given[key], true)
  }
  return next
}

/**
 * What a patch from the window turns into: only known settings, each of the
 * right kind and inside its limits. Throws with the reason to show otherwise.
 */
export function checkSettings(patch: unknown, current: Settings): Partial<Settings> {
  const given = asObject(patch)
  const out: Partial<Settings> = {}
  for (const key of Object.keys(given)) {
    const value = given[key]
    switch (key) {
      case 'theme':
        out.theme = THEMES.find((t) => t === value) ?? fail(THEME)
        break
      case 'connectionsPerDownload':
        out.connectionsPerDownload = whole(value, 1, 16, CONNECTIONS)
        break
      case 'maxSimultaneous':
        out.maxSimultaneous = whole(value, 1, 10, SIMULTANEOUS)
        break
      case 'baseFolder':
        out.baseFolder = folder(value, false)
        break
      case 'whenDownloadStarts':
        out.whenDownloadStarts = START_BEHAVIOURS.find((b) => b === value) ?? fail(WINDOW)
        break
      case 'speedLimitKbps':
        out.speedLimitKbps = whole(value, 1, 1000000, SPEED)
        break
      case 'scheduleDays':
        out.scheduleDays = days(value)
        break
      case 'scheduleStart':
        out.scheduleStart = time(value)
        break
      case 'scheduleStop':
        out.scheduleStop = time(value)
        break
      case 'speedLimitOn':
      case 'scheduleOn':
      case 'shutdownWhenDone':
      case 'startWithWindows':
      case 'autoUpdate':
      case 'captureOn':
      case 'captureMinSizeOn':
      case 'openTorrentLinks':
        out[key] = onOrOff(value)
        break
      case 'captureMinSizeKb':
        out.captureMinSizeKb = whole(value, 1, 1000000, MIN_SIZE)
        break
      case 'captureOffSites':
        out.captureOffSites = sites(value)
        break
      case 'videoQuality':
        out.videoQuality = VIDEO_QUALITIES.find((q) => q === value) ?? fail(QUALITY)
        break
      case 'blockedTypes':
        out.blockedTypes = endings(value)
        break
      case 'categoryRules':
        out.categoryRules = rules(value, current.categoryRules)
        break
      case 'categoryFolders':
        out.categoryFolders = folders(value, current.categoryFolders)
        break
      default:
        fail(`Unknown setting: ${key.slice(0, 40)}`)
    }
  }
  const after = { ...current, ...out }
  if (after.scheduleStart === after.scheduleStop) fail('Start and stop time must be different')
  if (after.scheduleOn && after.scheduleDays.length === 0) {
    fail('Pick at least one day for the schedule')
  }
  return out
}

export function createSettings(store: Store): SettingsService {
  const listeners = new Set<(now: Settings, changed: (keyof Settings)[]) => void>()

  function get(): Settings {
    const all: Record<string, unknown> = {}
    for (const key of KEYS) all[key] = structuredClone(store.getSetting(key))
    // Electron takes no other word for it: with one the app would not start.
    all.theme = THEMES.find((t) => t === all.theme) ?? 'system'
    return all as unknown as Settings
  }

  return {
    get,

    update(patch) {
      const before = get()
      const checked = checkSettings(patch, before)
      const changed = (Object.keys(checked) as (keyof Settings)[]).filter(
        (key) => !isDeepStrictEqual(checked[key], before[key])
      )
      for (const key of changed) store.setSetting(key, checked[key] as never)
      const now = get()
      if (changed.length > 0) for (const cb of [...listeners]) cb(now, changed)
      return now
    },

    onChange(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}
