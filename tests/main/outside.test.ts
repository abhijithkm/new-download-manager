import {
  addressFrom,
  onScreenOrTaskbar,
  sendToTaskbar,
  startsHidden,
  windowAction
} from '../../src/main/shell/outside'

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

describe('addressFrom', () => {
  it('finds the web address among the arguments', () => {
    expect(addressFrom(['app.exe', '--flag', 'https://a.example/f.zip'])).toBe(
      'https://a.example/f.zip'
    )
  })

  it.each(['http://a.example/f.zip', 'HTTPS://A.example/f.zip', 'ftp://a.example/pub/f.iso'])(
    'accepts %s',
    (address) => {
      expect(addressFrom(['app.exe', address])).toBe(address)
    }
  )

  it.each([
    'file:///c:/x',
    'javascript:1',
    'magnet:?xt=urn:btih:abc',
    'C:\\Users\\me\\file.zip',
    '--url=https://a.example/f.zip',
    'https://',
    ''
  ])('does not take %j', (argument) => {
    expect(addressFrom(['app.exe', argument])).toBeNull()
  })

  it('takes the first of several', () => {
    expect(addressFrom(['app.exe', 'https://a.example/1', 'https://a.example/2'])).toBe(
      'https://a.example/1'
    )
  })

  it('skips the program itself, even when it looks like an address', () => {
    expect(addressFrom(['https://a.example/not-an-argument'])).toBeNull()
    expect(addressFrom([])).toBeNull()
  })

  it('does not take an address too long to be one', () => {
    expect(addressFrom(['app.exe', `https://a.example/${'x'.repeat(9000)}`])).toBeNull()
  })
})

describe('startsHidden', () => {
  it('is true only with --hidden', () => {
    expect(startsHidden(['app.exe', '--hidden'])).toBe(true)
    expect(startsHidden(['app.exe'])).toBe(false)
    expect(startsHidden(['app.exe', '--hidden-thing', 'hidden'])).toBe(false)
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
