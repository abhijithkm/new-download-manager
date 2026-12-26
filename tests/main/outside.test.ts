import type { AddResult, OutsideTorrent, StartBehaviour } from '../../src/shared/types'
import {
  announceOutside,
  createOutsideAdd,
  handoverFrom,
  onScreenOrTaskbar,
  opensWindow,
  sendToTaskbar,
  startsHidden,
  windowAction,
  type Handover
} from '../../src/main/shell/outside'
import type { TorrentLook } from '../../src/main/torrent/service'

type WindowStart = 'hidden' | 'on screen' | 'minimised'

interface FakeWindow {
  /** How many times the window was put on screen. */
  timesPutOnScreen: number
  hasTaskbarButton(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  minimize(): void
  showInactive(): void
}

/**
 * A window that behaves as Electron's does on Windows, as measured in the running app:
 * minimize() gives a hidden window its taskbar button, a minimised window says that it is not
 * visible, and showInactive() puts a minimised window back on screen.
 */
function fakeWindow(start: WindowStart): FakeWindow {
  let shown = start !== 'hidden'
  let minimised = start === 'minimised'
  const win: FakeWindow = {
    timesPutOnScreen: 0,
    hasTaskbarButton: () => shown,
    isVisible: () => shown && !minimised,
    isMinimized: () => minimised,
    minimize(): void {
      shown = true
      minimised = true
    },
    showInactive(): void {
      shown = true
      minimised = false
      win.timesPutOnScreen++
    }
  }
  return win
}

const H = '0123456789abcdef0123456789abcdef01234567'
const MAGNET = `magnet:?xt=urn:btih:${H}`
const NO_MAGNET = 'This magnet link cannot be used'
const NOT_ON_A_DRIVE = 'This torrent file is not on a drive of this PC'

/** The path of a torrent file, this many characters long. */
function pathOf(length: number): string {
  return `C:\\${'x'.repeat(length - 'C:\\.torrent'.length)}.torrent`
}

describe('handoverFrom', () => {
  it('finds the web address among the arguments', () => {
    expect(handoverFrom(['app.exe', '--flag', 'https://a.example/f.zip'])).toEqual({
      kind: 'address',
      text: 'https://a.example/f.zip'
    })
  })

  it.each(['http://a.example/f.zip', 'HTTPS://A.example/f.zip', 'ftp://a.example/pub/f.iso'])(
    'accepts %s',
    (address) => {
      expect(handoverFrom(['app.exe', address])).toEqual({ kind: 'address', text: address })
    }
  )

  it.each([
    'file:///c:/x',
    'javascript:1',
    'C:\\Users\\me\\file.zip',
    'C:\\a\\x.torrent.exe',
    '--url=https://a.example/f.zip',
    '--hidden',
    'https://',
    ''
  ])('does not take %j', (argument) => {
    expect(handoverFrom(['app.exe', argument])).toBeNull()
    expect(handoverFrom(['app.exe', '--', argument])).toBeNull()
  })

  it.each([
    [['https://a.example/1', 'https://a.example/2'], 'address', 'https://a.example/1'],
    [[MAGNET, 'C:\\a\\x.torrent'], 'magnet', MAGNET],
    [['--flag', 'C:\\a\\x.torrent', MAGNET], 'torrentFile', 'C:\\a\\x.torrent']
  ])('takes the first of several: %j', (args, kind, text) => {
    expect(handoverFrom(['app.exe', ...args])).toEqual({ kind, text })
  })

  it('skips the program itself, even when it looks like an address', () => {
    expect(handoverFrom(['https://a.example/not-an-argument'])).toBeNull()
    expect(handoverFrom([])).toBeNull()
  })

  it('does not take an address too long to be one', () => {
    expect(handoverFrom(['app.exe', `https://a.example/${'x'.repeat(9000)}`])).toBeNull()
  })

  it.each([
    [['--', MAGNET], 'magnet', MAGNET],
    [['--allow-file-access-from-files', '--', MAGNET], 'magnet', MAGNET],
    [['--', `MAGNET:${MAGNET.slice(7)}`], 'magnet', `MAGNET:${MAGNET.slice(7)}`],
    // Its name may end like a file's.
    [['--', `${MAGNET}&dn=x.torrent`], 'magnet', `${MAGNET}&dn=x.torrent`],
    [
      ['--', 'C:\\Users\\a\\Downloads\\x.torrent'],
      'torrentFile',
      'C:\\Users\\a\\Downloads\\x.torrent'
    ],
    [
      ['--', 'C:\\Users\\a\\Downloads\\X.TORRENT'],
      'torrentFile',
      'C:\\Users\\a\\Downloads\\X.TORRENT'
    ],
    [['--', pathOf(260)], 'torrentFile', pathOf(260)],
    [['--', 'https://a.example/x.torrent'], 'address', 'https://a.example/x.torrent']
  ])('takes what stands after a "--": %j', (args, kind, text) => {
    expect(handoverFrom(['app.exe', ...args])).toEqual({ kind, text })
  })

  it.each([
    ['no hash', ['--', 'magnet:?dn=x']],
    ['half a hash', ['--', 'magnet:?xt=urn:btih:abc']],
    ['no "--" before it', ['magnet:?xt=urn:btih:abc']],
    ['a space in it', ['--', `${MAGNET}&dn=a b`]],
    ['a quote in it, which made several of it', ['--', MAGNET, '--hidden', 'y']],
    ['large letters, in pieces', ['--', 'MAGNET:?dn=a', 'https://a.example/f.zip']]
  ])('refuses a magnet link with %s', (_name, args) => {
    expect(handoverFrom(['app.exe', ...args])).toMatchObject({ kind: 'refused', reason: NO_MAGNET })
  })

  it.each([
    '\\\\server\\share\\x.torrent',
    '\\\\?\\C:\\a\\x.torrent',
    'x.torrent',
    'C:x.torrent',
    'C:/a/x.torrent',
    'C:\\a\\x"y.torrent',
    'C:\\a\\b.txt:x.torrent',
    'C:\\a\\x\ny.torrent',
    `\\\\server\\share${pathOf(261).slice(2)}`
  ])('refuses a torrent file at %j', (path) => {
    const refused = { kind: 'refused', text: path, reason: NOT_ON_A_DRIVE }
    expect(handoverFrom(['app.exe', '--', path])).toEqual(refused)
    expect(handoverFrom(['app.exe', path])).toEqual(refused)
  })

  it('says of a path on a drive that is too long just that, and another way', () => {
    expect(handoverFrom(['app.exe', '--', pathOf(261)])).toEqual({
      kind: 'refused',
      text: pathOf(261),
      reason: 'The path of this torrent file is too long. Use Add URL and Open a .torrent file.'
    })
  })

  it.each([
    ['nothing stands after the "--"', ['https://a.example/f.zip', '--']],
    ['more than one path stands after it', ['--', 'C:\\a\\x.torrent', 'y']],
    ['an address is not alone after it', ['--', 'https://a.example/f.zip', MAGNET]]
  ])('finds nothing when %s', (_name, args) => {
    expect(handoverFrom(['app.exe', ...args])).toBeNull()
  })
})

describe('startsHidden', () => {
  it('is true only with --hidden', () => {
    expect(startsHidden(['app.exe', '--hidden'])).toBe(true)
    expect(startsHidden(['app.exe'])).toBe(false)
    expect(startsHidden(['app.exe', '--hidden-thing', 'hidden'])).toBe(false)
  })

  it('looks only at what stands before a "--"', () => {
    expect(startsHidden(['app.exe', '--', 'x', '--hidden'])).toBe(false)
    expect(startsHidden(['app.exe', '--hidden', '--', 'x'])).toBe(true)
  })
})

describe('opensWindow', () => {
  const ADDRESS = 'https://a.example/f.zip'
  it.each([
    ['a plain start', [], false, false, true],
    ['a start by Windows at sign-in', ['--hidden'], false, false, false],
    ['an address handed over', [ADDRESS], true, false, false],
    ['a torrent that waits', [], false, true, true],
    ['a torrent that waits, started by Windows', ['--hidden'], false, true, true],
    ['a torrent that waits beside an address', [ADDRESS], true, true, true]
  ])('%s: %j', (_name, args, handedOver, torrentWaits, opens) => {
    expect(opensWindow(['app.exe', ...args], handedOver, torrentWaits)).toBe(opens)
  })
})

describe('windowAction', () => {
  it.each([
    ['show', false, 'show'],
    ['show', true, 'show'],
    ['minimized', false, 'minimize'],
    ['minimized', true, 'none'],
    ['tray', false, 'none'],
    ['tray', true, 'none']
  ] as const)('%s with the window on screen %j: %s', (behaviour, windowVisible, action) => {
    expect(windowAction(behaviour, windowVisible)).toBe(action)
  })
})

const TORRENT = {
  id: 2,
  name: 'Harbour',
  files: [{ n: 1, path: 'readme.txt', bytes: 1000 }]
}

describe('adding from outside the window', () => {
  interface Rig {
    handOver(handover: Handover | null): void
    /** Hands over an address. */
    add(address: string): void
    /** 'stopCountdown', 'addUrl' and 'fromFile', in the order they happened. */
    order: string[]
    /** What the window did and what the notifications said. */
    seen: string[]
    /** The torrents the window was handed. */
    shown: OutsideTorrent[]
    /** Lets the add go through: until then the server has not answered. */
    answer(): Promise<void>
  }

  function rig(
    over: {
      behaviour?: StartBehaviour
      windowThere?: boolean
      result?: AddResult | Error
      video?: AddResult | Error
      look?: TorrentLook
    } = {}
  ): Rig {
    const order: string[] = []
    const seen: string[] = []
    const shown: OutsideTorrent[] = []
    let release!: () => void
    const answered = new Promise<void>((resolve) => (release = resolve))
    const handOver = createOutsideAdd({
      addUrl: async () => {
        order.push('addUrl')
        await answered
        const result = over.result ?? { ok: true, id: 7 }
        if (result instanceof Error) throw result
        return result
      },
      addVideo: async (offerId, format) => {
        order.push(`addVideo ${offerId} ${format}`)
        const result = over.video ?? { ok: true, id: 7 }
        if (result instanceof Error) throw result
        return result
      },
      stopCountdown: () => order.push('stopCountdown'),
      behaviour: () => over.behaviour ?? 'tray',
      windowOnScreenOrTaskbar: () => over.windowThere ?? false,
      showWindow: () => seen.push('show window'),
      windowToTaskbar: () => seen.push('window to taskbar'),
      fileNameOf: (id) => (id === 7 ? 'a.zip' : undefined),
      notify: (title, body) => seen.push(`${title}: ${body}`),
      torrents: {
        fromFile: async (path) => {
          order.push(`fromFile ${path}`)
          await answered
          return over.look ?? { ok: true, offer: TORRENT }
        },
        show: (what) => shown.push(what)
      }
    })
    return {
      handOver(handover) {
        if (handover === null) throw new Error('nothing was handed over')
        handOver(handover)
      },
      add: (address) => handOver({ kind: 'address', text: address }),
      order,
      seen,
      shown,
      answer: async () => {
        release()
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
  }

  it('stops a shut-down countdown at once, before the server has answered', () => {
    const r = rig()
    r.add('https://h/a.zip')
    expect(r.order).toEqual(['stopCountdown', 'addUrl'])
    expect(r.seen).toEqual([])
  })

  it('"Minimize to system tray" leaves the window alone and says that the download started', async () => {
    const r = rig({ behaviour: 'tray' })
    r.add('https://h/a.zip')
    await r.answer()
    expect(r.seen).toEqual(['Download started: a.zip'])
  })

  it('"Minimized" puts a hidden window on the taskbar and says that the download started', async () => {
    const r = rig({ behaviour: 'minimized' })
    r.add('https://h/a.zip')
    await r.answer()
    expect(r.seen).toEqual(['window to taskbar', 'Download started: a.zip'])
  })

  it('"Minimized" leaves a window alone that is on screen or on the taskbar', async () => {
    const r = rig({ behaviour: 'minimized', windowThere: true })
    r.add('https://h/a.zip')
    await r.answer()
    expect(r.seen).toEqual(['Download started: a.zip'])
  })

  it('"Show window" brings the window forward and sends no notification', async () => {
    const r = rig({ behaviour: 'show' })
    r.add('https://h/a.zip')
    await r.answer()
    expect(r.seen).toEqual(['show window'])
  })

  it('says why a download was refused, and leaves the window alone', async () => {
    const r = rig({ behaviour: 'show', result: { ok: false, message: 'PDF files are blocked' } })
    r.add('https://h/a.pdf')
    await r.answer()
    expect(r.seen).toEqual(['Download not added: PDF files are blocked'])
  })

  describe('an address that offers a video', () => {
    const offer = {
      id: 4,
      title: 'A video',
      choices: [
        { format: '313+140', label: '2160p', height: 2160, totalBytes: null, approximate: false },
        { format: '299+140', label: '1080p60', height: 1080, totalBytes: 61000, approximate: false }
      ],
      preferred: 1
    }
    const choose: AddResult = { ok: false, message: 'Choose a quality', video: offer }

    it('adds the quality that is preferred and says that the download started', async () => {
      const r = rig({ result: choose })
      r.add('https://video.test/watch?v=abc')
      await r.answer()
      expect(r.order).toEqual(['stopCountdown', 'addUrl', 'addVideo 4 299+140'])
      expect(r.seen).toEqual(['Download started: a.zip'])
    })

    it('says why the video was not added', async () => {
      const r = rig({
        result: choose,
        video: { ok: false, message: 'That list is out of date. Add the address again.' }
      })
      r.add('https://video.test/watch?v=abc')
      await r.answer()
      expect(r.seen).toEqual([
        'Download not added: That list is out of date. Add the address again.'
      ])
    })

    it('names the address when adding the video fails altogether', async () => {
      const r = rig({ result: choose, video: new Error('the engine is gone') })
      r.add('https://video.test/watch?v=abc')
      await r.answer()
      expect(r.seen).toEqual(['Download not added: https://video.test/watch?v=abc'])
    })

    it('adds nothing for an offer without choices', async () => {
      const r = rig({
        result: { ok: false, message: 'Choose a quality', video: { ...offer, choices: [] } }
      })
      r.add('https://video.test/watch?v=abc')
      await r.answer()
      expect(r.order).toEqual(['stopCountdown', 'addUrl'])
      expect(r.seen).toEqual(['Download not added: Choose a quality'])
    })

    it('leaves a plain refusal as it was and adds no video', async () => {
      const r = rig({ result: { ok: false, message: 'No video found on this page' } })
      r.add('https://video.test/watch?v=abc')
      await r.answer()
      expect(r.order).toEqual(['stopCountdown', 'addUrl'])
      expect(r.seen).toEqual(['Download not added: No video found on this page'])
    })
  })

  it('names the address when adding fails altogether', async () => {
    const r = rig({ result: new Error('the engine is gone') })
    r.add('https://h/a.zip')
    await r.answer()
    expect(r.seen).toEqual(['Download not added: https://h/a.zip'])
  })

  // The window comes forward on a torrent whatever Settings says: "show" does that by itself.
  it('a magnet link stops the countdown and opens the window on it', async () => {
    const r = rig()
    r.handOver({ kind: 'magnet', text: MAGNET })
    await r.answer()
    expect(r.shown).toEqual([{ magnet: MAGNET }])
    expect(r.order).toEqual(['stopCountdown'])
    expect(r.seen).toEqual([])
  })

  it('a torrent file is read and shown', async () => {
    const r = rig()
    r.handOver({ kind: 'torrentFile', text: 'C:\\a\\x.torrent' })
    expect(r.order).toEqual(['stopCountdown', 'fromFile C:\\a\\x.torrent'])
    expect(r.shown).toEqual([])
    await r.answer()
    expect(r.shown).toEqual([{ offer: TORRENT }])
    expect(r.seen).toEqual([])
  })

  it('says why a torrent file was not opened', async () => {
    const r = rig({ look: { ok: false, message: 'This is not a torrent file' } })
    r.handOver({ kind: 'torrentFile', text: 'C:\\a\\x.torrent' })
    await r.answer()
    expect(r.seen).toEqual(['Download not added: This is not a torrent file'])
    expect(r.shown).toEqual([])
  })

  it.each([
    ['a path on a share', ['\\\\server\\share\\x.torrent'], NOT_ON_A_DRIVE],
    ['a link in pieces', [MAGNET, 'y'], NO_MAGNET]
  ])('says why a handover was refused: %s', async (_name, args, reason) => {
    const r = rig()
    r.handOver(handoverFrom(['app.exe', '--', ...args]))
    await r.answer()
    expect(r.seen).toEqual([`Download not added: ${reason}`])
    // Nothing was read, asked or shown.
    expect(r.order).toEqual(['stopCountdown'])
    expect(r.shown).toEqual([])
  })

  it('shows the files when an address answers with a torrent', async () => {
    const r = rig({ result: { ok: false, message: '', torrent: TORRENT } })
    r.add('https://h/x.torrent')
    await r.answer()
    expect(r.shown).toEqual([{ offer: TORRENT }])
    expect(r.order).toEqual(['stopCountdown', 'addUrl'])
    expect(r.seen).toEqual([])
  })
})

describe('announceOutside', () => {
  function announce(
    behaviour: StartBehaviour,
    over: { windowThere?: boolean; id?: number } = {}
  ): string[] {
    const seen: string[] = []
    announceOutside(
      {
        behaviour: () => behaviour,
        windowOnScreenOrTaskbar: () => over.windowThere ?? false,
        showWindow: () => seen.push('show window'),
        windowToTaskbar: () => seen.push('window to taskbar'),
        fileNameOf: (id) => (id === 7 ? 'a.zip' : undefined),
        notify: (title, body) => seen.push(`${title}: ${body}`)
      },
      over.id ?? 7,
      'https://h/get',
      'Saved for later'
    )
    return seen
  }

  it('"Minimize to system tray" notifies under the given title with the file name of the row', () => {
    expect(announce('tray')).toEqual(['Saved for later: a.zip'])
  })

  it('"Show window" brings the window forward and sends no notification', () => {
    expect(announce('show')).toEqual(['show window'])
  })

  it('"Minimized" puts a hidden window on the taskbar and notifies', () => {
    expect(announce('minimized')).toEqual(['window to taskbar', 'Saved for later: a.zip'])
  })

  it('"Minimized" leaves a window alone that is on screen or on the taskbar', () => {
    expect(announce('minimized', { windowThere: true })).toEqual(['Saved for later: a.zip'])
  })

  it('names what it was given when the row is not in the list', () => {
    expect(announce('tray', { id: 8 })).toEqual(['Saved for later: https://h/get'])
  })
})

describe('sendToTaskbar', () => {
  it('gives a hidden window its taskbar button without ever putting it on screen', () => {
    const win = fakeWindow('hidden')
    sendToTaskbar(win)
    expect(win.hasTaskbarButton()).toBe(true)
    expect(win.isMinimized()).toBe(true)
    expect(win.timesPutOnScreen).toBe(0)
  })

  it('leaves a window alone that is on the taskbar already', () => {
    const win = fakeWindow('minimised')
    sendToTaskbar(win)
    expect(win.isMinimized()).toBe(true)
    expect(win.timesPutOnScreen).toBe(0)
  })
})

describe('onScreenOrTaskbar', () => {
  it.each([
    ['hidden', false],
    ['on screen', true],
    ['minimised', true]
  ] as const)('a window that is %s: %j', (start, expected) => {
    expect(onScreenOrTaskbar(fakeWindow(start))).toBe(expected)
  })
})
