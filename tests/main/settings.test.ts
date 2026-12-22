import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createSettings,
  defaultSettings,
  type SettingsService
} from '../../src/main/settings/settings'
import { openStore, type Store } from '../../src/main/store/store'
import type { Settings } from '../../src/shared/types'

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
    autoUpdate: true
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
      'an unknown window choice',
      { whenDownloadStarts: 'hide' },
      'Choose show window, minimized or minimize to system tray'
    ],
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
    ['rules for the Other category', { categoryRules: { other: ['bin'] } }, 'Invalid settings']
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
})
