import { defaultSettings } from '../../src/main/settings/settings'
import {
  appWords,
  browserWords,
  daysInWords,
  limitInWords,
  notificationWords,
  scheduleWords,
  shutdownWords,
  speedWords,
  torrentWords,
  videoWords
} from '../../src/renderer/src/lib/settingsWords'
import { hoursOf } from '../../src/renderer/src/lib/week'
import type { BrowserLinkStatus, LinkOwner, Settings, UpdateStatus } from '../../src/shared/types'

const SAVED = defaultSettings('C:\\Users\\me\\Downloads')

/** A link with these browsers connected. */
function link(...connected: string[]): BrowserLinkStatus {
  const one = (name: string): { registered: boolean; connected: boolean } => ({
    registered: true,
    connected: connected.includes(name)
  })
  return {
    browsers: { chrome: one('chrome'), edge: one('edge'), brave: one('brave') },
    extensionFolder: 'C:\\extension'
  }
}

describe('what the list in Settings says', () => {
  it.each<[string | null, boolean, BrowserLinkStatus | null]>([
    ['Capture is off', false, link('chrome')],
    ['Capture is off', false, null],
    [null, true, null],
    ['No browser connected', true, link()],
    ['Chrome connected', true, link('chrome')],
    ['Edge and Brave connected', true, link('brave', 'edge')],
    ['3 browsers connected', true, link('chrome', 'edge', 'brave')]
  ])('of the browsers: %s', (words, captureOn, status) => {
    expect(browserWords(captureOn, status)).toBe(words)
  })

  it('of the video quality', () => {
    expect(videoWords('best')).toBe('Best available')
    expect(videoWords('1080p')).toBe('Up to 1080p')
    expect(videoWords('2160p')).toBe('Up to 2160p')
  })

  // Windows decides who opens them, so the switch alone does not make it true.
  it.each<[string, boolean, LinkOwner]>([
    ['Opens magnet links', true, 'this app'],
    ['Does not open magnet links', true, 'another program'],
    ['Does not open magnet links', true, 'nobody'],
    ['Does not open magnet links', false, 'nobody'],
    ['On', true, 'unknown'],
    ['Off', false, 'unknown']
  ])('of torrents: %s (switch %s, magnet links: %s)', (words, on, magnet) => {
    expect(torrentWords(on, { magnet, file: 'nobody' })).toBe(words)
  })

  it('of torrents nothing, until it is known who has the links', () => {
    expect(torrentWords(true, null)).toBeNull()
  })

  it.each<[string, number[]]>([
    ['Every day', [0, 1, 2, 3, 4, 5, 6]],
    ['Mon–Fri', [1, 2, 3, 4, 5]],
    ['Sat, Sun', [0, 6]],
    ['Fri–Sun', [0, 5, 6]],
    ['Mon, Wed, Sat', [1, 3, 6]],
    ['Mon–Wed, Fri', [1, 2, 3, 5]],
    ['Mon, Sun', [0, 1]],
    ['No day', []]
  ])('of days: %s', (words, days) => {
    expect(daysInWords(days)).toBe(words)
  })

  it('of the schedule', () => {
    expect(scheduleWords(SAVED)).toBe('Off')
    const on = { ...SAVED, scheduleOn: true, scheduleStart: '23:00', scheduleStop: '07:00' }
    expect(scheduleWords({ ...on, scheduleDays: [1, 2, 3, 4, 5] })).toBe('Mon–Fri, 23:00 to 07:00')
    expect(scheduleWords(on)).toBe('Every day, 23:00 to 07:00')
  })

  it.each<[string, number]>([
    ['1 KB/s', 1],
    ['1023 KB/s', 1023],
    ['1 MB/s', 1024],
    ['1.5 MB/s', 1536],
    // Not rounded to "2 MB/s": it is not that.
    ['2000 KB/s', 2000],
    ['5 MB/s', 5120],
    ['100 MB/s', 102400]
  ])('of a speed: %s', (words, kbps) => {
    expect(limitInWords(kbps)).toBe(words)
  })

  it('of the speed', () => {
    expect(speedWords(SAVED)).toBe('3 at once, no limit')
    expect(speedWords({ ...SAVED, speedLimitOn: true, maxSimultaneous: 1 })).toBe(
      '1 at once, limit 1 MB/s'
    )
  })

  it('of shutting down', () => {
    expect(shutdownWords(false)).toBe('PC stays on')
    expect(shutdownWords(true)).toBe('When downloads are done')
  })

  describe('of notifications', () => {
    const KINDS = [
      'notifyDone',
      'notifyFailed',
      'notifyStarted',
      'notifyRefused',
      'notifyUpdate'
    ] as const
    const ON = {
      notifyOn: true,
      notifyDone: true,
      notifyFailed: true,
      notifyStarted: true,
      notifyRefused: true,
      notifyUpdate: true
    }
    const NONE = {
      ...ON,
      notifyDone: false,
      notifyFailed: false,
      notifyStarted: false,
      notifyRefused: false,
      notifyUpdate: false
    }

    it.each<[string, Parameters<typeof notificationWords>[0]]>([
      ['Off', { ...ON, notifyOn: false }],
      // Off says it all: what was chosen below it does not matter.
      ['Off', { ...NONE, notifyOn: false }],
      ['On', ON],
      ['Nothing chosen', NONE],
      ['4 of 5 kinds on', { ...ON, notifyDone: false }],
      ['3 of 5 kinds on', { ...ON, notifyDone: false, notifyUpdate: false }],
      ['2 of 5 kinds on', { ...NONE, notifyFailed: true, notifyRefused: true }],
      ['1 of 5 kinds on', { ...NONE, notifyStarted: true }]
    ])('%s', (words, settings) => {
      expect(notificationWords(settings)).toBe(words)
    })

    it.each(KINDS)('counts %s as one of the five kinds', (kind) => {
      expect(notificationWords({ ...ON, [kind]: false })).toBe('4 of 5 kinds on')
      expect(notificationWords({ ...NONE, [kind]: true })).toBe('1 of 5 kinds on')
    })

    it('does not count the sound as a kind', () => {
      const quiet: Settings = { ...SAVED, ...ON, notifySound: false }
      const loud: Settings = { ...SAVED, ...NONE, notifySound: true }
      expect(notificationWords(quiet)).toBe('On')
      expect(notificationWords(loud)).toBe('Nothing chosen')
    })
  })

  it('of the app: a version that waits comes before the theme', () => {
    const update: UpdateStatus = {
      state: 'idle',
      currentVersion: '0.6.0',
      newVersion: null,
      percent: null,
      message: null,
      checkedAt: null
    }
    expect(appWords('system', update)).toBe('System theme, version 0.6.0')
    expect(appWords('dark', update)).toBe('Dark theme, version 0.6.0')
    const newer = { ...update, newVersion: '0.7.0' }
    expect(appWords('light', { ...newer, state: 'available' })).toBe('Version 0.7.0 is available')
    expect(appWords('light', { ...newer, state: 'ready' })).toBe('Version 0.7.0 is ready')
    expect(appWords('light', { ...newer, state: 'downloading' })).toBe('Light theme, version 0.6.0')
  })
})

describe('the hours of a day in the week', () => {
  const MIDNIGHT = 24 * 60

  it('are those of the schedule on a chosen day, and none on another', () => {
    expect(hoursOf(1, [1], '01:00', '07:30')).toEqual([{ from: 60, to: 450 }])
    expect(hoursOf(2, [1], '01:00', '07:30')).toEqual([])
  })

  it('past midnight belong to the day they start on, and are seen on the next one', () => {
    const days = [5, 6]
    // Friday starts, Saturday ends it and starts again, Sunday ends that.
    expect(hoursOf(5, days, '23:00', '07:00')).toEqual([{ from: 23 * 60, to: MIDNIGHT }])
    expect(hoursOf(6, days, '23:00', '07:00')).toEqual([
      { from: 0, to: 420 },
      { from: 23 * 60, to: MIDNIGHT }
    ])
    expect(hoursOf(0, days, '23:00', '07:00')).toEqual([{ from: 0, to: 420 }])
    expect(hoursOf(1, days, '23:00', '07:00')).toEqual([])
  })

  it('that end at midnight leave nothing on the next day', () => {
    expect(hoursOf(1, [1], '22:00', '00:00')).toEqual([{ from: 22 * 60, to: MIDNIGHT }])
    expect(hoursOf(2, [1], '22:00', '00:00')).toEqual([])
  })
})
