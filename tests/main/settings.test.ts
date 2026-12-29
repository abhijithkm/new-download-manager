import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  captureRules,
  createSettings,
  defaultSettings,
  type SettingsService
} from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import type { Settings, Theme } from '../../src/shared/types'

const DOWNLOADS = 'C:\\Users\\me\\Downloads'

let dir: string
let file: string
let store: Store
let settings: SettingsService

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dm-settings-'))
  file = join(dir, 'downloads.db')
  store = openStore(file, defaultSettings(DOWNLOADS))
  settings = createSettings(store)
})

afterEach(() => {
  store.close()
  rmSync(dir, { recursive: true, force: true })
})

it('starts with the defaults', () => {
  const now = settings.get()
  expect(now).toMatchObject({
    theme: 'system',
    connectionsPerDownload: 8,
    maxSimultaneous: 3,
    baseFolder: DOWNLOADS,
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
    autoUpdate: true,
    captureOn: true,
    captureMinSizeOn: false,
    captureMinSizeKb: 1024,
    captureOffSites: [],
    videoQuality: '1080p',
    openTorrentLinks: true,
    notifyOn: true,
    notifyDone: true,
    notifyFailed: true,
    notifyStarted: true,
    notifyRefused: true,
    notifyUpdate: true,
    notifySound: true,
    unfinishedOn: true,
    unfinishedFolder: ''
  })
  expect(now.categoryRules.video).toContain('mp4')
  expect(now.categoryFolders).toEqual({
    video: '',
    music: '',
    documents: '',
    programs: '',
    archives: '',
    torrents: '',
    other: ''
  })
})

it('saves a change, keeps it after a restart and names the keys that changed', () => {
  const seen: (keyof Settings)[][] = []
  settings.onChange((_now, changed) => seen.push(changed))
  expect(settings.update({ maxSimultaneous: 5, speedLimitOn: true }).maxSimultaneous).toBe(5)
  expect(seen).toEqual([['maxSimultaneous', 'speedLimitOn']])
  store.close()
  store = openStore(file, defaultSettings(DOWNLOADS))
  expect(createSettings(store).get()).toMatchObject({ maxSimultaneous: 5, speedLimitOn: true })
})

it('gives a database from before capture the capture defaults, and keeps what it had', () => {
  settings.update({ maxSimultaneous: 5 })
  store.close()
  store = openStore(file, defaultSettings(DOWNLOADS))
  expect(createSettings(store).get()).toMatchObject({
    maxSimultaneous: 5,
    captureOn: true,
    captureMinSizeOn: false,
    captureMinSizeKb: 1024,
    captureOffSites: [],
    videoQuality: '1080p'
  })
})

describe('the theme', () => {
  /** What the database holds for it, as text: null when it has no such line. */
  function stored(): string | null {
    const db = new DatabaseSync(file)
    const row = db.prepare("select value from settings where key = 'theme'").get()
    db.close()
    return row === undefined ? null : String(row.value)
  }

  function reopenedWith(value: string): SettingsService {
    store.close()
    const db = new DatabaseSync(file)
    db.prepare("insert or replace into settings (key, value) values ('theme', ?)").run(value)
    db.close()
    store = openStore(file, defaultSettings(DOWNLOADS))
    return createSettings(store)
  }

  it.each<Theme>(['light', 'dark', 'system'])('%s is saved, and kept after a restart', (theme) => {
    // Something else first: saving what is saved already would show nothing.
    settings.update({ theme: theme === 'light' ? 'dark' : 'light' })
    expect(settings.update({ theme }).theme).toBe(theme)
    store.close()
    store = openStore(file, defaultSettings(DOWNLOADS))
    expect(createSettings(store).get().theme).toBe(theme)
  })

  it('follows Windows in a database from before there were themes', () => {
    settings.update({ maxSimultaneous: 5 })
    expect(stored()).toBeNull()
    store.close()
    store = openStore(file, defaultSettings(DOWNLOADS))
    expect(createSettings(store).get()).toMatchObject({ maxSimultaneous: 5, theme: 'system' })
  })

  it.each(['"blue"', '"Dark"', '""', 'null', '1', '["dark"]'])(
    'follows Windows when the database holds %s for it, and can be chosen again',
    (value) => {
      const again = reopenedWith(value)
      expect(again.get().theme).toBe('system')
      expect(again.update({ maxSimultaneous: 4 }).theme).toBe('system')
      expect(again.update({ theme: 'dark' }).theme).toBe('dark')
    }
  )
})

it('tells nobody when nothing changed', () => {
  const cb = vi.fn()
  settings.onChange(cb)
  settings.update({ maxSimultaneous: 3, scheduleDays: [0, 1, 2, 3, 4, 5, 6] })
  expect(cb).not.toHaveBeenCalled()
})

it('stops telling a listener that asked to stop', () => {
  const cb = vi.fn()
  const stop = settings.onChange(cb)
  stop()
  settings.update({ maxSimultaneous: 4 })
  expect(cb).not.toHaveBeenCalled()
})

it('hands out copies, so a caller cannot change what is saved', () => {
  settings.get().scheduleDays.push(9)
  settings.get().categoryRules.video.length = 0
  expect(settings.get().scheduleDays).toEqual([0, 1, 2, 3, 4, 5, 6])
  expect(settings.get().categoryRules.video).toContain('mp4')
})

const CONNECTIONS = 'Connections per download must be a whole number from 1 to 16'
const SPEED = 'Speed limit must be a whole number of KB/s from 1 to 1000000'
const TIME = 'Enter the time as HH:MM, for example 07:30'
const DAYS = 'Pick days from Sunday to Saturday, each once'
const ENDING = 'File endings are letters and digits only, for example pdf'
const MIN_SIZE = 'Smallest size must be a whole number of KB from 1 to 1000000'
const QUALITY = 'Choose a quality from the list'
const THEME = 'Choose system, light or dark'
const SITES = 'Site names look like example.com, without http:// or a path'

describe('refuses, and saves nothing', () => {
  it.each<[string, unknown, string]>([
    ['connections 0', { connectionsPerDownload: 0 }, CONNECTIONS],
    ['connections 17', { connectionsPerDownload: 17 }, CONNECTIONS],
    ['connections 2.5', { connectionsPerDownload: 2.5 }, CONNECTIONS],
    ['connections as text', { connectionsPerDownload: '8' }, CONNECTIONS],
    [
      'eleven at the same time',
      { maxSimultaneous: 11 },
      'Downloads at the same time must be a whole number from 1 to 10'
    ],
    ['a speed limit of 0', { speedLimitKbps: 0 }, SPEED],
    ['a speed limit that is not a number', { speedLimitKbps: Number.NaN }, SPEED],
    ['an hour that does not exist', { scheduleStart: '25:00' }, TIME],
    ['a time without the leading zero', { scheduleStart: '7:00' }, TIME],
    [
      'a stop time equal to the start',
      { scheduleStop: '01:00' },
      'Start and stop time must be different'
    ],
    [
      'a schedule switched on with no day',
      { scheduleOn: true, scheduleDays: [] },
      'Pick at least one day for the schedule'
    ],
    ['day 7', { scheduleDays: [7] }, DAYS],
    ['a day named twice', { scheduleDays: [1, 1] }, DAYS],
    ['days that are not a list', { scheduleDays: 'monday' }, DAYS],
    [
      'a base folder that is not a full path',
      { baseFolder: 'downloads' },
      'Enter a full folder path, for example C:\\Downloads'
    ],
    [
      'a category folder that is not a full path',
      { categoryFolders: { music: 'Tunes' } },
      'Enter a full folder path, for example C:\\Downloads'
    ],
    [
      'an unfinished folder that is not a full path',
      { unfinishedFolder: 'Unfinished' },
      'Enter a full folder path, for example C:\\Downloads'
    ],
    [
      'an unfinished folder that is not text',
      { unfinishedFolder: 5 },
      'Enter a full folder path, for example C:\\Downloads'
    ],
    [
      'an unfinished folder with a character that no path has',
      { unfinishedFolder: 'D:\\Un<finished' },
      'Enter a full folder path, for example C:\\Downloads'
    ],
    [
      'an unfinished folder with a second colon',
      { unfinishedFolder: 'D:\\Un:finished' },
      'Enter a full folder path, for example C:\\Downloads'
    ],
    ['an unfinished switch that is not on or off', { unfinishedOn: 'yes' }, 'Choose on or off'],
    [
      'an unknown window choice',
      { whenDownloadStarts: 'hide' },
      'Choose show window, minimized or minimize to system tray'
    ],
    ['a fourth theme', { theme: 'blue' }, THEME],
    ['a theme in capitals', { theme: 'Dark' }, THEME],
    ['no theme', { theme: null }, THEME],
    ['a switch that is not on or off', { speedLimitOn: 'yes' }, 'Choose on or off'],
    ['an unknown setting', { colour: 'red' }, 'Unknown setting: colour'],
    ['a patch that is not an object', 'maxSimultaneous=5', 'Invalid settings'],
    ['a list as a patch', [1], 'Invalid settings'],
    [
      'more than 200 blocked endings',
      { blockedTypes: Array.from({ length: 201 }, (_, i) => `t${i}`) },
      'Too many file endings (200 at most)'
    ],
    ['an ending with a slash', { blockedTypes: ['p/df'] }, ENDING],
    ['an ending that is not text', { blockedTypes: [7] }, ENDING],
    [
      'one ending in two categories',
      { categoryRules: { music: ['mp3', 'mp4'] } },
      'mp4 is listed under both Video and Music'
    ],
    ['an unknown category', { categoryRules: { games: ['iso'] } }, 'Invalid settings'],
    ['rules for the Other category', { categoryRules: { other: ['bin'] } }, 'Invalid settings'],
    ['a smallest size of 0', { captureMinSizeKb: 0 }, MIN_SIZE],
    ['a smallest size of 1.5', { captureMinSizeKb: 1.5 }, MIN_SIZE],
    ['a smallest size as text', { captureMinSizeKb: '5' }, MIN_SIZE],
    ['a smallest size of 1000001', { captureMinSizeKb: 1000001 }, MIN_SIZE],
    ['a site name with a space in it', { captureOffSites: ['exa mple.com'] }, SITES],
    ['a site that is not text', { captureOffSites: [5] }, SITES],
    ['sites that are not a list', { captureOffSites: 'example.com' }, SITES],
    [
      'more than 200 sites',
      { captureOffSites: Array.from({ length: 201 }, (_, i) => `s${i}.example`) },
      'Too many sites (200 at most)'
    ],
    ['a quality that is not offered', { videoQuality: '4k' }, QUALITY],
    ['a quality as a number', { videoQuality: 1080 }, QUALITY],
    ['no quality', { videoQuality: null }, QUALITY],
    ['capture that is not on or off', { captureOn: 'yes' }, 'Choose on or off'],
    ['a smallest-size switch that is not on or off', { captureMinSizeOn: 1 }, 'Choose on or off'],
    ['a torrent link switch that is no flag', { openTorrentLinks: 'yes' }, 'Choose on or off']
  ])('%s', (_name, patch, message) => {
    const before = settings.get()
    const cb = vi.fn()
    settings.onChange(cb)
    expect(() => settings.update(patch)).toThrow(message)
    expect(settings.get()).toEqual(before)
    expect(cb).not.toHaveBeenCalled()
  })

  it('a good value sent together with a bad one', () => {
    expect(() => settings.update({ maxSimultaneous: 5, connectionsPerDownload: 99 })).toThrow(
      CONNECTIONS
    )
    expect(settings.get().maxSimultaneous).toBe(3)
  })
})

describe('tidies what it is given', () => {
  it('file endings lose the dot, spaces, capitals and repeats', () => {
    expect(settings.update({ blockedTypes: ['.PDF', ' pdf ', 'Zip'] }).blockedTypes).toEqual([
      'pdf',
      'zip'
    ])
  })

  it('rules for one category leave the others as they were', () => {
    const now = settings.update({ categoryRules: { music: ['MP3', '.ogg'] } })
    expect(now.categoryRules.music).toEqual(['mp3', 'ogg'])
    expect(now.categoryRules.video).toContain('mp4')
  })

  it('an ending moves when both categories are sent', () => {
    const video = settings.get().categoryRules.video.filter((e) => e !== 'mp4')
    const now = settings.update({ categoryRules: { video, music: ['mp3', 'mp4'] } })
    expect(now.categoryRules.music).toEqual(['mp3', 'mp4'])
    expect(now.categoryRules.video).not.toContain('mp4')
  })

  it('a folder for one category, and an empty one for the default', () => {
    expect(
      settings.update({ categoryFolders: { music: 'D:\\Tunes' } }).categoryFolders
    ).toMatchObject({ music: 'D:\\Tunes', video: '' })
    expect(settings.update({ categoryFolders: { music: '' } }).categoryFolders.music).toBe('')
  })

  it('a schedule that runs past midnight is allowed', () => {
    const now = settings.update({ scheduleOn: true, scheduleStart: '23:00', scheduleStop: '06:00' })
    expect(now).toMatchObject({ scheduleOn: true, scheduleStart: '23:00', scheduleStop: '06:00' })
  })

  it('site names lose spaces, capitals, the rest of an address and repeats', () => {
    const now = settings.update({
      captureOffSites: [' Example.COM ', 'https://Docs.Example.com/page', 'example.com']
    })
    expect(now.captureOffSites).toEqual(['example.com', 'docs.example.com'])
  })

  it('a site name may have an underscore in it', () => {
    const now = settings.update({ captureOffSites: ['My_Site.Video.Test'] })
    expect(now.captureOffSites).toEqual(['my_site.video.test'])
    expect(settings.get().captureOffSites).toEqual(['my_site.video.test'])
  })
})

it.each(['best', '2160p', '1440p', '1080p', '720p', '480p', '360p'] as const)(
  'saves the preferred video quality %s',
  (quality) => {
    expect(settings.update({ videoQuality: quality }).videoQuality).toBe(quality)
    store.close()
    store = openStore(file, defaultSettings(DOWNLOADS))
    expect(createSettings(store).get().videoQuality).toBe(quality)
  }
)

it('saves whether Windows opens magnet links and torrent files with the app', () => {
  expect(settings.update({ openTorrentLinks: false }).openTorrentLinks).toBe(false)
  store.close()
  store = openStore(file, defaultSettings(DOWNLOADS))
  expect(createSettings(store).get().openTorrentLinks).toBe(false)
})

describe('the notification switches', () => {
  const KEYS = [
    'notifyOn',
    'notifyDone',
    'notifyFailed',
    'notifyStarted',
    'notifyRefused',
    'notifyUpdate',
    'notifySound'
  ] as const

  it.each(KEYS)('%s is saved, also over a restart', (key) => {
    expect(settings.update({ [key]: false })[key]).toBe(false)
    store.close()
    store = openStore(file, defaultSettings(DOWNLOADS))
    expect(createSettings(store).get()[key]).toBe(false)
  })

  it.each(KEYS)('%s refuses what is no flag, and keeps what was saved', (key) => {
    for (const value of ['yes', 1, null]) {
      expect(() => settings.update({ [key]: value })).toThrow('Choose on or off')
    }
    expect(settings.get()[key]).toBe(true)
  })

  it('switching one off leaves the others as they were', () => {
    settings.update({ notifyDone: false })
    const now = settings.get()
    expect(KEYS.filter((key) => !now[key])).toEqual(['notifyDone'])
  })
})

describe('unfinished downloads', () => {
  it('start in a folder of their own, the usual one until another is named', () => {
    expect(settings.get()).toMatchObject({ unfinishedOn: true, unfinishedFolder: '' })
  })

  it.each([false, true])('the switch is saved as %s, also over a restart', (on) => {
    // The other way round first, so that a save is a change in both cases.
    settings.update({ unfinishedOn: !on })
    const seen: (keyof Settings)[][] = []
    settings.onChange((_now, changed) => seen.push(changed))
    expect(settings.update({ unfinishedOn: on }).unfinishedOn).toBe(on)
    expect(seen).toEqual([['unfinishedOn']])
    store.close()
    store = openStore(file, defaultSettings(DOWNLOADS))
    expect(createSettings(store).get().unfinishedOn).toBe(on)
  })

  it('the switch refuses what is no flag, and keeps what was saved', () => {
    for (const value of ['yes', 'true', 1, 0, null]) {
      expect(() => settings.update({ unfinishedOn: value })).toThrow('Choose on or off')
    }
    expect(settings.get().unfinishedOn).toBe(true)
  })

  it('a full folder is saved as it is, also over a restart', () => {
    expect(settings.update({ unfinishedFolder: 'E:\\Temp\\Unfinished' }).unfinishedFolder).toBe(
      'E:\\Temp\\Unfinished'
    )
    store.close()
    store = openStore(file, defaultSettings(DOWNLOADS))
    expect(createSettings(store).get().unfinishedFolder).toBe('E:\\Temp\\Unfinished')
  })

  it('a folder on a network share is a full folder too', () => {
    expect(settings.update({ unfinishedFolder: '\\\\nas\\share\\partial' }).unfinishedFolder).toBe(
      '\\\\nas\\share\\partial'
    )
  })

  it('a folder loses the spaces around it', () => {
    expect(settings.update({ unfinishedFolder: ' E:\\Unfinished ' }).unfinishedFolder).toBe(
      'E:\\Unfinished'
    )
  })

  it.each(['', '   '])('an empty folder (%j) is the usual one again', (empty) => {
    settings.update({ unfinishedFolder: 'E:\\Unfinished' })
    expect(settings.update({ unfinishedFolder: empty }).unfinishedFolder).toBe('')
  })

  it('a refused folder changes nothing, not even a switch sent with it', () => {
    expect(() => settings.update({ unfinishedOn: false, unfinishedFolder: 'Unfinished' })).toThrow(
      'Enter a full folder path, for example C:\\Downloads'
    )
    expect(settings.get()).toMatchObject({ unfinishedOn: true, unfinishedFolder: '' })
  })

  it('switching off keeps the folder that was named', () => {
    settings.update({ unfinishedFolder: 'E:\\Unfinished' })
    const now = settings.update({ unfinishedOn: false })
    expect(now).toMatchObject({ unfinishedOn: false, unfinishedFolder: 'E:\\Unfinished' })
  })
})

describe('capture', () => {
  it.each([1, 1000000])('saves a smallest size of %d KB', (kb) => {
    expect(settings.update({ captureMinSizeKb: kb }).captureMinSizeKb).toBe(kb)
  })

  it('saves its two switches', () => {
    const now = settings.update({ captureOn: false, captureMinSizeOn: true })
    expect(now).toMatchObject({ captureOn: false, captureMinSizeOn: true })
  })

  it('has no smallest size in its rules while that switch is off', () => {
    const now = settings.update({ blockedTypes: ['pdf'], captureOffSites: ['example.com'] })
    expect(captureRules(now)).toEqual({
      capture: true,
      blockedTypes: ['pdf'],
      minBytes: null,
      offSites: ['example.com']
    })
  })

  it('gives the smallest size in bytes while that switch is on', () => {
    expect(captureRules(settings.update({ captureMinSizeOn: true })).minBytes).toBe(1048576)
  })

  it('says in its rules when capture is off', () => {
    expect(captureRules(settings.update({ captureOn: false })).capture).toBe(false)
  })
})
