import { isPublic, isThisPc } from '../../src/main/torrent/addresses'

/** Each of these is this PC, and is what isThisPc is for. */
const THIS_PC = [
  'http://127.0.0.1:80/announce',
  'http://127.0.0.1/a',
  'http://0x7f.1/a',
  'udp://0x7f.1:80'
]

const PUBLIC = [
  'http://tracker.example.org:6969/announce',
  'https://a.example/x?key=1',
  'udp://a.example:1337/announce',
  'http://93.184.216.34/a',
  'http://[2606:4700:4700::1111]/a',
  'udp://[2606:4700:4700::1111]:80',
  'http://a.example',
  'http://a.example?key=1',
  'http://a.example./',
  'http://A.Example/',
  'http://a_b.example/',
  'http://a.xn--p1ai/',
  // What only looks like a name at home.
  'http://lan.example/',
  'http://mylan.example/',
  'http://a.notlocal/',
  'http://a.box/',
  'http://notfritz.box/',
  'http://router.example/',
  // The last public address before each network that is not, and the first behind it.
  'http://1.0.0.0/',
  'http://9.255.255.255/',
  'http://11.0.0.0/',
  'http://100.63.255.255/',
  'http://100.128.0.0/',
  'http://126.255.255.255/',
  'http://128.0.0.0/',
  'http://169.253.255.255/',
  'http://169.255.0.0/',
  'http://172.15.255.255/',
  'http://172.32.0.0/',
  'http://191.255.255.255/',
  'http://192.0.1.0/',
  'http://192.167.255.255/',
  'http://192.169.0.0/',
  'http://198.17.255.255/',
  'http://198.20.0.0/',
  'http://223.255.255.255/',
  'http://[2000::]/',
  'http://[3fff:ffff::1]/',
  // The neighbours of the two tunnels below.
  'http://[2001:1::1]/',
  'http://[2001:db8::1]/',
  'http://[2001:4860:4860::8888]/',
  'http://[2003::1]/'
]

const NOT_PUBLIC = [
  'http://192.168.1.1/cgi-bin/admin?reboot=1',
  'http://10.0.0.1/',
  'http://172.16.0.1/',
  'http://100.64.0.1/',
  'http://169.254.169.254/',
  'http://0.0.0.0/',
  'http://224.0.0.1/',
  'http://[::1]/',
  'http://[::ffff:192.168.1.1]/',
  'http://[fd00::1]/',
  'http://[fe80::1]/',
  'http://localhost/',
  'http://router/',
  'http://nas.local/',
  'http://nas.lan./',
  'http://a.home.arpa/',
  'ftp://a.example/',
  'file:///C:/x',
  'http://user:word@a.example/',
  // Of these new URL names a.example, and aria2 asks 192.168.1.1.
  'http://a.example\\@192.168.1.1/',
  'http://a.example:?@192.168.1.1/',
  'udp://a.example:#@192.168.1.1:80',
  'http://router.hgu_lan/',
  'not an address',
  '',
  // Both ends of each network.
  'http://0.255.255.255/',
  'http://10.255.255.255/',
  'http://100.127.255.255/',
  'https://127.0.0.1/',
  'http://127.255.255.255/',
  'http://169.254.255.255/',
  'http://172.31.255.255/',
  'http://192.0.0.0/',
  'http://192.0.0.255/',
  'http://192.168.255.255/',
  'http://198.18.0.0/',
  'http://198.19.255.255/',
  'http://224.0.0.0/',
  'http://255.255.255.255/',
  'http://[::]/',
  'http://[1fff:ffff::1]/',
  'http://[4000::1]/',
  // Two kinds of tunnel: such an address holds an older one inside, which can be one at home.
  'http://[2002:c0a8:101::1]/',
  'udp://[2002:C0A8:0101::1]:80',
  'http://[2001::1]/',
  'http://[2001:0:c0a8:101::1]/',
  'http://[2001:0000:0000:1:2:3:4:5]/',
  // The same address at home, written in other ways.
  'http://192.168.257/',
  'http://3232235777/',
  'http://0300.0250.1.1/',
  'udp://0xc0a80101:80',
  'http://192.168.1.1./',
  // The other endings that a home or an office uses.
  'http://a.localhost/',
  'http://a.localdomain/',
  'http://a.home/',
  'http://home.arpa/',
  'http://a.internal/',
  'http://a.intranet/',
  'http://A.CORP/',
  // Names that routers give themselves.
  'http://o2.box.cpe/',
  'http://homerouter.cpe/',
  'http://speedport.ip/',
  'udp://my.router:80/',
  'http://my.gateway/',
  'http://fritz.box/',
  'http://nas.fritz.box./',
  'http://a.example../',
  'http://a.b1/',
  // Not written plainly.
  'HTTP://a.example/',
  ' http://a.example/',
  'http://a.example/\n',
  'http://a.example:/',
  'http://a.example:99999/',
  'http://a.example#x',
  'http:a.example/',
  'http:///a.example/',
  'http://b\u00fccher.example/',
  'http://a%2eexample/',
  'http://xn--/',
  'http://1.2.3.4.5/'
]

it.each(PUBLIC)('may ask %s', (address) => expect(isPublic(address)).toBe(true))

it.each([...THIS_PC, ...NOT_PUBLIC])('may not ask %j', (address) => {
  expect(isPublic(address)).toBe(false)
})

it('may ask an address of 2048 characters, and none that is longer', () => {
  const longest = 'http://a.example/'.padEnd(2048, 'x')
  expect(isPublic(longest)).toBe(true)
  expect(isPublic(`${longest}x`)).toBe(false)
})

it.each(THIS_PC)('knows this PC in %s', (address) => expect(isThisPc(address)).toBe(true))

it.each([...PUBLIC, ...NOT_PUBLIC])('does not take %j for this PC', (address) => {
  expect(isThisPc(address)).toBe(false)
})

it('takes an address of more than 2048 characters for no address of this PC either', () => {
  expect(isThisPc('http://127.0.0.1/'.padEnd(2049, 'x'))).toBe(false)
})
