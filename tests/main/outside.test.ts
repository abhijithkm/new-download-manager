import { addressFrom, startsHidden, windowAction } from '../../src/main/shell/outside'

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
