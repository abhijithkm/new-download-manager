import { programOf } from '../../src/main/engine/aria2/peers'

/** As aria2 passes a peer's id on: every byte that is no letter or number is percent-encoded. */
function id(start: string): string {
  return `${encodeURIComponent(start).replaceAll('-', '%2D')}%08F%E8%18%B5%CE%CB%AE2%AD%01%02`
}

describe('programOf', () => {
  it.each([
    ['-qB5110-', 'qBittorrent 5.1.1'],
    ['-qB4500-', 'qBittorrent 4.5'],
    ['-qB51A0-', 'qBittorrent 5.1.10'],
    ['-UT3550-', 'µTorrent 3.5.5'],
    ['-DE2110-', 'Deluge 2.1.1'],
    ['-LT2090-', 'libtorrent 2.0.9'],
    ['-TR2940-', 'Transmission 2.94'],
    ['-TR3000-', 'Transmission 3.00'],
    ['-TR4060-', 'Transmission 4.0.6'],
    ['A2-1-37-0-', 'aria2 1.37.0']
  ])('reads %s as %s', (start, name) => {
    expect(programOf(id(start))).toBe(name)
  })

  it('gives the name alone where the numbers follow no known rule', () => {
    expect(programOf(id('-FD51W-!'))).toBe('Free Download Manager')
    expect(programOf(id('-qB5-!0-'))).toBe('qBittorrent')
  })

  it.each(['', '%', '%zz', '-ZZ1000-', 'M7-9-2--', '<b>hello</b>', 'A2-', '-__proto__-'])(
    'knows nothing of %j',
    (peerId) => {
      expect(programOf(peerId)).toBeNull()
    }
  )
})
