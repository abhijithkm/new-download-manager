import { createTorrentLinks, type TorrentLinks } from '../../src/main/torrent/links'
import type { LinkOwner, TorrentLinkStatus } from '../../src/shared/types'

// No test here asks or writes the real registry: a registry in a map plays reg.exe.

const EXE = 'C:\\Apps\\dm\\download-manager.exe'
const COMMAND = '"C:\\Apps\\dm\\download-manager.exe" -- "%1"'
/** From before the app was moved. */
const OLD_COMMAND = '"C:\\Old\\download-manager.exe" -- "%1"'
/** Another program's. It ends just as the app's does: only the name of the exe tells them apart. */
const OTHER_COMMAND = '"C:\\Other\\other.exe" -- "%1"'

const CLASSES = 'HKCU\\Software\\Classes'
const MACHINE = 'HKLM\\Software\\Classes'
const MAGNET = `${CLASSES}\\magnet`
const DOT_TORRENT = `${CLASSES}\\.torrent`
const MAGNET_CHOICE =
  'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\magnet\\UserChoice'
const TORRENT_CHOICE =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.torrent\\UserChoice'
const REGISTERED = 'HKCU\\Software\\RegisteredApplications'
/** Another program's, however much it reads like the app's. */
const LIKE_NAME = 'HKCU\\Software\\DownloadManager'

const OURS: TorrentLinkStatus = { magnet: 'this app', file: 'this app' }
const NOBODYS: TorrentLinkStatus = { magnet: 'nobody', file: 'nobody' }
const UNKNOWN: TorrentLinkStatus = { magnet: 'unknown', file: 'unknown' }

// ---- A registry in a map, and a reg.exe over it ------------------------------

type Value = [type: string, data: string]
/** The values of keys, by the key's whole path. '' is a key's own value. A text alone is a REG_SZ. */
type Keys = Record<string, Record<string, string | Value>>

interface Answer {
  ok: boolean
  out: string
  ran: boolean
}

/** A key or a value that is not there. The reason goes to the other output of reg.exe. */
const NOT_THERE: Answer = { ok: false, out: '', ran: true }
/** reg.exe could not be started, or was ended for taking too long. */
const NOT_RUN: Answer = { ok: false, out: '', ran: false }
const DONE: Answer = { ok: true, out: 'The operation completed successfully.\r\n', ran: true }

/** What reg.exe calls a key's own value, and one that is not there, in the language of Windows. */
const ENGLISH = { own: '(Default)', notSet: '(value not set)' }
const GERMAN = { own: '(Standard)', notSet: '(Wert nicht festgelegt)' }

const ROOTS: Record<string, string> = {
  HKCU: 'HKEY_CURRENT_USER',
  HKLM: 'HKEY_LOCAL_MACHINE',
  HKCR: 'HKEY_CLASSES_ROOT'
}

interface Registry {
  /** Does what reg.exe does with these arguments. */
  run(args: string[]): Answer
  /** Every key with its values, to compare two registries. */
  all(): Record<string, Record<string, Value>>
}

function registry(start: Keys, words = ENGLISH): Registry {
  const keys = new Map<string, Map<string, Value>>()

  /** Makes a key, with the keys above it, and gives its values. */
  function make(path: string): Map<string, Value> {
    const parts = path.split('\\')
    let values = new Map<string, Value>()
    for (let n = 2; n <= parts.length; n++) {
      const part = parts.slice(0, n).join('\\')
      values = keys.get(part) ?? new Map<string, Value>()
      keys.set(part, values)
    }
    return values
  }

  /** The places a path stands for. HKCR is the user's classes laid over the machine's. */
  function places(path: string): string[] {
    if (!path.startsWith('HKCR\\')) return [path]
    return [MACHINE, CLASSES].map((tree) => path.replace('HKCR', tree))
  }

  function printed(path: string, values: [string, Value][], below: string[] = []): Answer {
    const full = path.replace(/^HK\w+/, (root) => ROOTS[root])
    const lines = values.map(
      ([name, [type, data]]) => `    ${name || words.own}    ${type}    ${data}\r\n`
    )
    const block = lines.length > 0 ? `${full}\r\n${lines.join('')}\r\n` : ''
    const keysBelow = below.map((name) => `${full}\\${name}\r\n`)
    return { ok: true, out: `\r\n${block}${keysBelow.join('')}`, ran: true }
  }

  function query(path: string, name: string | undefined): Answer {
    const there = places(path).filter((place) => keys.has(place))
    if (there.length === 0) return NOT_THERE
    const values = new Map(there.flatMap((place) => [...(keys.get(place) ?? [])]))
    if (name === undefined) {
      const below = there.flatMap((place) =>
        [...keys.keys()]
          .filter((key) => key.startsWith(`${place}\\`))
          .map((key) => key.slice(place.length + 1).split('\\')[0])
      )
      return printed(path, [...values], [...new Set(below)])
    }
    const none: Value | undefined = name === '' ? ['REG_SZ', words.notSet] : undefined
    const value = values.get(name) ?? none
    return value ? printed(path, [[name, value]]) : NOT_THERE
  }

  function add(path: string, name: string, what: string[]): Answer {
    const [t, type, d, data, ...more] = what
    if (t !== '/t' || d !== '/d' || more.length > 0) throw new Error('not how reg add is asked')
    make(path).set(name, [type, data])
    return DONE
  }

  function remove(path: string, name: string | undefined): Answer {
    const values = keys.get(path)
    if (!values) return NOT_THERE
    if (name !== undefined) return values.delete(name) ? DONE : NOT_THERE
    for (const key of [...keys.keys()]) {
      if (key === path || key.startsWith(`${path}\\`)) keys.delete(key)
    }
    return DONE
  }

  for (const [path, values] of Object.entries(start)) {
    const made = make(path)
    for (const [name, value] of Object.entries(values)) {
      made.set(name, typeof value === 'string' ? ['REG_SZ', value] : value)
    }
  }

  return {
    run([verb, path, ...rest]) {
      // "HKCR\" and "HKCR\\shell" are invalid names to reg.exe, and read just like "not there".
      if (path.split('\\').includes('')) throw new Error('that is no name of a key')
      // Without /f reg.exe asks "are you sure" and waits for ever. HKCR is only ever read.
      if (verb !== 'query' && rest.pop() !== '/f') throw new Error('it would ask, and wait')
      if (verb !== 'query' && !path.startsWith('HKCU\\')) throw new Error("not the user's own")
      // The value that is meant. undefined: the key as a whole.
      const name = rest[0] === '/ve' ? '' : rest[0] === '/v' ? rest[1] : undefined
      const more = name === undefined ? rest : rest.slice(name === '' ? 1 : 2)
      if (verb === 'add' && name !== undefined) return add(path, name, more)
      // A line reg.exe cannot read is an error of the app, and reads just like "not there".
      if (more.length > 0) throw new Error('reg.exe cannot read this line')
      if (verb === 'query') return query(path, name)
      if (verb === 'delete') return remove(path, name)
      throw new Error('reg.exe cannot read this line')
    },
    all: () => Object.fromEntries([...keys].map(([path, v]) => [path, Object.fromEntries(v)]))
  }
}

/** One set of keys laid over another. */
function plus(...parts: Keys[]): Keys {
  const sum: Keys = {}
  for (const part of parts) {
    for (const [path, values] of Object.entries(part)) sum[path] = { ...sum[path], ...values }
  }
  return sum
}

// ---- What the app may write, to the letter ------------------------------------

const MAGNET_CLASS = `${CLASSES}\\Abhijithkm.DownloadManager.magnet`
const TORRENT_CLASS = `${CLASSES}\\Abhijithkm.DownloadManager.torrent`
const CAPABILITIES = 'HKCU\\Software\\Abhijithkm\\DownloadManager\\Capabilities'

/** The choice: what makes Windows offer the app under "Default apps". It takes nothing from anybody. */
function choice(command = COMMAND): Keys {
  return {
    [MAGNET_CLASS]: { '': 'URL:Magnet link', 'URL Protocol': '' },
    [`${MAGNET_CLASS}\\shell\\open\\command`]: { '': command },
    [TORRENT_CLASS]: { '': 'Torrent file' },
    [`${TORRENT_CLASS}\\shell\\open\\command`]: { '': command },
    [CAPABILITIES]: {
      ApplicationName: 'Otter Download Manager',
      ApplicationDescription: 'Downloads files, videos and torrents'
    },
    [`${CAPABILITIES}\\URLAssociations`]: { magnet: 'Abhijithkm.DownloadManager.magnet' },
    [`${CAPABILITIES}\\FileAssociations`]: { '.torrent': 'Abhijithkm.DownloadManager.torrent' },
    [REGISTERED]: {
      'Abhijithkm.DownloadManager': 'Software\\Abhijithkm\\DownloadManager\\Capabilities'
    }
  }
}

/** The two links, for what nobody has. */
function magnetLink(command = COMMAND): Keys {
  return {
    [MAGNET]: { '': 'URL:Magnet link', 'URL Protocol': '' },
    [`${MAGNET}\\shell\\open\\command`]: { '': command }
  }
}
const TORRENT_LINK: Keys = { [DOT_TORRENT]: { '': 'Abhijithkm.DownloadManager.torrent' } }

/** How many values that is: ten of the choice, three of the magnet link, one of the other. */
const CHOICE_WRITES = 10
const ALL_WRITES = 14

const MAY_WRITE = plus(choice(), magnetLink(), TORRENT_LINK)
const MAY_DELETE = [
  ['delete', MAGNET, '/f'],
  ['delete', DOT_TORRENT, '/ve', '/f'],
  ['delete', MAGNET_CLASS, '/f'],
  ['delete', TORRENT_CLASS, '/f'],
  ['delete', 'HKCU\\Software\\Abhijithkm\\DownloadManager', '/f'],
  ['delete', REGISTERED, '/v', 'Abhijithkm.DownloadManager', '/f']
]

// ---- The links over such a registry -------------------------------------------

interface Rig {
  links: TorrentLinks
  registry: Registry
  /** The arguments of every call of reg. */
  calls: string[][]
}

let rigs: Rig[] = []
/** What the registry in the map would not do, because reg.exe would not either. */
let refused: string[] = []

function rig(
  start: Keys | Registry,
  over: {
    exe?: string
    readOnly?: boolean
    /** What reg answers instead of the registry. undefined: what the registry answers. */
    answer?(args: string[]): Answer | undefined
  } = {}
): Rig {
  const within = typeof start.run === 'function' ? (start as Registry) : registry(start as Keys)
  const calls: string[][] = []
  const links = createTorrentLinks({
    exe: over.exe ?? EXE,
    readOnly: over.readOnly ?? false,
    reg: async (args) => {
      calls.push(args)
      const given = over.answer?.(args)
      if (given) return given
      try {
        return within.run(args)
      } catch (err) {
        refused.push(`reg ${args.join(' ')}: ${String(err)}`)
        throw err
      }
    }
  })
  const made = { links, registry: within, calls }
  rigs.push(made)
  return made
}

const isWrite = (args: string[]): boolean => args[0] !== 'query'

/** The calls that write or delete the key, or something below it. */
function writesUnder(r: Rig, key: string): string[][] {
  return r.calls.filter((args) => isWrite(args) && `${args[1]}\\`.startsWith(`${key}\\`))
}

const NOTHING: Keys = { [CLASSES]: {} }

beforeEach(() => {
  rigs = []
  refused = []
})

// Whatever a test of this file is about: no call names the key with the like name, and
// nothing is written or deleted but what the app may.
afterEach(() => {
  expect(refused).toEqual([])
  for (const args of rigs.flatMap((r) => r.calls)) {
    expect(`${args[1]}\\`.toLowerCase()).not.toContain(`${LIKE_NAME}\\`.toLowerCase())
    if (args[0] === 'delete') expect(MAY_DELETE).toContainEqual(args)
    if (args[0] === 'add') {
      const [, path, which, name] = args
      expect(Object.keys(MAY_WRITE[path] ?? {})).toContain(which === '/ve' ? '' : name)
    }
  }
})

describe('takes what nobody has', () => {
  it.each<[string, Keys]>([
    ['from a registry that holds only the key of the classes', {}],
    ['with a .torrent key that is there with nothing in it', { [DOT_TORRENT]: {} }],
    ['with a .torrent key whose own value is set and empty', { [DOT_TORRENT]: { '': '' } }],
    [
      "with the owner's choices set and empty",
      { [MAGNET_CHOICE]: { ProgId: '' }, [TORRENT_CHOICE]: { ProgId: '' } }
    ],
    [
      'with the names of programs that are gone',
      {
        [MAGNET_CHOICE]: { ProgId: 'Gone.Magnet' },
        [TORRENT_CHOICE]: { ProgId: 'Gone.Torrent' },
        [`${MACHINE}\\.torrent`]: { '': 'Gone.Torrent' },
        [`${MACHINE}\\.torrent\\OpenWithProgids`]: { 'Gone.Torrent': '' }
      }
    ],
    [
      "with a name of a program that is gone in the user's own .torrent key",
      { [DOT_TORRENT]: { '': 'Gone.Torrent' } }
    ]
  ])('%s', async (_name, there) => {
    const start = plus(NOTHING, there)
    const r = rig(start)
    expect(await r.links.status()).toEqual(NOBODYS)
    expect(await r.links.apply(true)).toEqual(OURS)
    expect(r.registry.all()).toEqual(
      registry(plus(start, choice(), magnetLink(), TORRENT_LINK)).all()
    )
  })

  it('writes each value once, and the way reg.exe wants it', async () => {
    const r = rig(NOTHING)
    await r.links.apply(true)
    const writes = r.calls.filter(isWrite)
    expect(writes).toHaveLength(ALL_WRITES)
    expect(writes).toContainEqual(
      ['add', MAGNET, '/v', 'URL Protocol', '/t', 'REG_SZ', '/d', '', '/f'] // empty, and there
    )
    expect(writes).toContainEqual([
      'add',
      DOT_TORRENT,
      '/ve',
      '/t',
      'REG_SZ',
      '/d',
      'Abhijithkm.DownloadManager.torrent',
      '/f'
    ])
  })

  it('asks who has the links before it writes anything', async () => {
    const r = rig(NOTHING)
    await r.links.apply(true)
    const asked = r.calls.slice(0, r.calls.findIndex(isWrite)).map((args) => args[1])
    expect(asked[0]).toBe(CLASSES)
    expect(asked).toEqual(
      expect.arrayContaining([
        MAGNET_CHOICE,
        'HKCR\\magnet',
        TORRENT_CHOICE,
        'HKCR\\.torrent',
        'HKCR\\.torrent\\OpenWithProgids'
      ])
    )
  })

  it('writes nothing the second time', async () => {
    const r = rig(NOTHING)
    await r.links.apply(true)
    const again = rig(r.registry)
    expect(await again.links.apply(true)).toEqual(OURS)
    expect(again.calls.filter(isWrite)).toEqual([])
  })
})

describe('takes nothing from another program', () => {
  const otherClass = (name: string): Keys => ({
    [`${MACHINE}\\${name}`]: { '': 'Something of another program' },
    [`${MACHINE}\\${name}\\shell\\open\\command`]: { '': OTHER_COMMAND }
  })

  it.each<[string, keyof TorrentLinkStatus, Keys]>([
    [
      'a command under magnet',
      'magnet',
      {
        [`${MACHINE}\\magnet`]: { '': 'URL:Magnet', 'URL Protocol': '' },
        [`${MACHINE}\\magnet\\shell\\open\\command`]: { '': OTHER_COMMAND }
      }
    ],
    [
      'a command under magnet with the name of a folder left open',
      'magnet',
      {
        [`${MAGNET}\\shell\\open\\command`]: {
          '': ['REG_EXPAND_SZ', '"%ProgramFiles%\\Other\\other.exe" "%1"']
        }
      }
    ],
    [
      'a command under magnet that has no value of its own',
      'magnet',
      { [`${MAGNET}\\shell\\open\\command`]: { DelegateExecute: '{0-1-2-3-4}' } }
    ],
    [
      'a Store app: URL Protocol under magnet, and no command',
      'magnet',
      { [MAGNET]: { 'URL Protocol': '', '': 'URL:magnet' } }
    ],
    [
      'the program the owner chose for magnet links',
      'magnet',
      plus(otherClass('Other.Magnet'), { [MAGNET_CHOICE]: { ProgId: 'Other.Magnet' } })
    ],
    [
      'the Store app the owner chose for magnet links: a class without a command',
      'magnet',
      { [MAGNET_CHOICE]: { ProgId: 'AppX0123' }, [`${CLASSES}\\AppX0123\\Application`]: {} }
    ],
    [
      "the program the owner chose for magnet links, while the app's own key is there",
      'magnet',
      plus(otherClass('Other.Magnet'), magnetLink(), {
        [MAGNET_CHOICE]: { ProgId: 'Other.Magnet' }
      })
    ],
    [
      "the same, while the app's own key still names an older place",
      'magnet',
      plus(otherClass('Other.Magnet'), magnetLink(OLD_COMMAND), {
        [MAGNET_CHOICE]: { ProgId: 'Other.Magnet' }
      })
    ],
    [
      'the class .torrent names',
      'file',
      plus(otherClass('Other.Torrent'), { [`${MACHINE}\\.torrent`]: { '': 'Other.Torrent' } })
    ],
    [
      'the program the owner chose for torrent files',
      'file',
      plus(otherClass('Other.Torrent'), { [TORRENT_CHOICE]: { ProgId: 'Other.Torrent' } })
    ],
    [
      'a class that is only among the others of .torrent',
      'file',
      plus(otherClass('Other.Torrent'), {
        [`${MACHINE}\\.torrent\\OpenWithProgids`]: { 'Other.Torrent': '' }
      })
    ],
    [
      'the same on a line of the type REG_NONE, after a name that is gone',
      'file',
      plus(otherClass('Other.Torrent'), {
        [`${DOT_TORRENT}\\OpenWithProgids`]: {
          'Gone.Torrent': '',
          'Other.Torrent': ['REG_NONE', '']
        }
      })
    ]
  ])('%s', async (_name, link, theirs) => {
    const start = plus(NOTHING, theirs)
    const r = rig(start)
    expect(await r.links.status()).toEqual({ ...NOBODYS, [link]: 'another program' })
    expect(await r.links.apply(true)).toEqual({ ...OURS, [link]: 'another program' })
    const taken = link === 'magnet' ? TORRENT_LINK : magnetLink()
    expect(r.registry.all()).toEqual(registry(plus(start, choice(), taken)).all())
    expect(writesUnder(r, link === 'magnet' ? MAGNET : DOT_TORRENT)).toEqual([])
  })
})

describe('writes nothing when it could not find out', () => {
  it.each<[string, (args: string[]) => Answer | undefined]>([
    ['reg.exe never runs', () => NOT_RUN],
    [
      'the first question is answered with no',
      ([, key]) => (key === CLASSES ? NOT_THERE : undefined)
    ],
    ['the first question does not run', ([, key]) => (key === CLASSES ? NOT_RUN : undefined)]
  ])('anything at all: %s', async (_name, answer) => {
    const r = rig(NOTHING, { answer })
    expect(await r.links.status()).toEqual(UNKNOWN)
    expect(await r.links.apply(true)).toEqual(UNKNOWN)
    expect(r.calls.filter(isWrite)).toEqual([])
  })

  const UNREADABLE: Answer = { ok: true, out: '\r\nnothing like a value\r\n', ran: true }
  const CHOSEN = {
    magnet: { [MAGNET_CHOICE]: { ProgId: 'Gone.Magnet' } },
    file: { [TORRENT_CHOICE]: { ProgId: 'Gone.Torrent' } }
  }
  it.each<[string, keyof TorrentLinkStatus, string, Answer, Keys?]>([
    ["magnet's command", 'magnet', 'HKCR\\magnet\\shell\\open\\command', NOT_RUN],
    [
      "magnet's command, answered without a line it can read",
      'magnet',
      'HKCR\\magnet\\shell\\open\\command',
      UNREADABLE
    ],
    ['how magnet is registered', 'magnet', 'HKCR\\magnet', NOT_RUN],
    ["the owner's choice for magnet links", 'magnet', MAGNET_CHOICE, NOT_RUN],
    ['the class of that choice', 'magnet', 'HKCR\\Gone.Magnet', NOT_RUN, CHOSEN.magnet],
    ["the owner's choice for torrent files", 'file', TORRENT_CHOICE, NOT_RUN],
    ['the class of that choice', 'file', 'HKCR\\Gone.Torrent', NOT_RUN, CHOSEN.file],
    ['the class .torrent names', 'file', 'HKCR\\.torrent', NOT_RUN],
    ['the other classes of .torrent', 'file', 'HKCR\\.torrent\\OpenWithProgids', NOT_RUN]
  ])('for one link: %s', async (_name, link, key, given, there = {}) => {
    const start = plus(NOTHING, there)
    const r = rig(start, { answer: (args) => (args[1] === key ? given : undefined) })
    expect(await r.links.apply(true)).toEqual({ ...OURS, [link]: 'unknown' })
    const taken = link === 'magnet' ? TORRENT_LINK : magnetLink()
    expect(r.registry.all()).toEqual(registry(plus(start, choice(), taken)).all())
  })

  it('and never rejects, not even when reg.exe cannot be asked', async () => {
    const links = createTorrentLinks({
      exe: EXE,
      readOnly: false,
      reg: () => Promise.reject(new Error('spawn reg.exe ENOENT'))
    })
    expect(await links.status()).toEqual(UNKNOWN)
    expect(await links.apply(true)).toEqual(UNKNOWN)
    expect(await links.apply(false)).toEqual(UNKNOWN)
  })
})

describe('knows itself by its command', () => {
  it.each(['torrent_auto_file', 'Applications\\download-manager.exe'])(
    'in the class %s, which Windows made: it has the files, and the class is left alone',
    async (name) => {
      const start = plus(NOTHING, {
        [TORRENT_CHOICE]: { ProgId: name },
        [`${CLASSES}\\${name}\\shell\\open\\command`]: { '': '"C:\\a\\download-manager.exe" "%1"' }
      })
      const r = rig(start)
      expect((await r.links.status()).file).toBe('this app')
      expect((await r.links.apply(true)).file).toBe('this app')
      expect(writesUnder(r, DOT_TORRENT)).toEqual([])
      expect((await r.links.apply(false)).file).toBe('this app')
      expect(writesUnder(r, `${CLASSES}\\${name}`)).toEqual([])
      expect(r.registry.all()).toMatchObject(registry(start).all())
    }
  )

  it('among the other classes of .torrent, where it is no other program', async () => {
    const start = plus(NOTHING, choice(), {
      [`${DOT_TORRENT}\\OpenWithProgids`]: {
        'Abhijithkm.DownloadManager.torrent': '',
        torrent_auto_file: ['REG_NONE', '']
      },
      [`${CLASSES}\\torrent_auto_file\\shell\\open\\command`]: { '': COMMAND }
    })
    const r = rig(start)
    expect((await r.links.status()).file).toBe('nobody')
    expect((await r.links.apply(true)).file).toBe('this app')
  })

  // The owner chose the app in Windows, and the key all programs share is still another one's.
  it.each<[string, Keys[string]]>([
    ['whole', { '': 'URL:Magnet', 'URL Protocol': '' }],
    ['without its other values', {}]
  ])("in the owner's choice, and leaves the key under magnet, %s, alone", async (_name, values) => {
    const start = plus(NOTHING, choice(), {
      [MAGNET_CHOICE]: { ProgId: 'Abhijithkm.DownloadManager.magnet' },
      [MAGNET]: values,
      [`${MAGNET}\\shell\\open\\command`]: { '': OTHER_COMMAND }
    })
    const r = rig(start)
    expect(await r.links.apply(true)).toEqual(OURS)
    expect(writesUnder(r, MAGNET)).toEqual([])
    // Without the app's class the choice names nothing, and the key counts again.
    expect((await r.links.apply(false)).magnet).toBe('another program')
    expect(writesUnder(r, MAGNET)).toEqual([])
  })

  it.each<[string, LinkOwner]>([
    ['"C:\\OLD PLACE\\Download-Manager.EXE" "%1"', 'this app'],
    ['"C:\\Old\\download-manager.exe"', 'this app'],
    ['C:\\Apps\\dm\\download-manager.exe "%1"', 'another program'],
    ['"C:\\Other\\not-download-manager.exe" "%1"', 'another program'],
    ['"C:\\Other\\other.exe" "C:\\Apps\\dm\\download-manager.exe"', 'another program'],
    ['"C:\\download-manager.exe\\other.exe" "%1"', 'another program']
  ])('%s is the command of %s', async (command, owner) => {
    const r = rig(plus(NOTHING, magnetLink(command)))
    expect((await r.links.status()).magnet).toBe(owner)
  })
})

// The name of the app's exe is a common one. By it alone a program may count as this app, but the
// key all programs share is only changed or deleted when its command is what the app writes.
describe('leaves the magnet key of another maker alone whose exe has the same name', () => {
  it.each([
    '"C:\\Vendor\\download-manager.exe" "%1"',
    '"C:\\Vendor\\download-manager.exe"',
    '"C:\\Vendor\\download-manager.exe" --open -- "%1"',
    '"C:\\Vendor\\download-manager.exe" -- "%1" --quiet',
    '"C:\\Vendor\\download-manager.exe" --"%1"',
    // At the app's own place too: this is not how the app writes it.
    '"C:\\Apps\\dm\\download-manager.exe" "%1"'
  ])('%s', async (command) => {
    // It lacks "URL Protocol", which the app would add to a key of its own.
    const start = plus(NOTHING, {
      [MAGNET]: { '': 'URL:Vendor', Info: 'theirs' },
      [`${MAGNET}\\DefaultIcon`]: { '': 'C:\\Vendor\\link.ico' },
      [`${MAGNET}\\shell\\open\\command`]: { '': command }
    })
    const r = rig(start)
    expect(await r.links.apply(true)).toEqual(OURS)
    expect(r.registry.all()).toEqual(registry(plus(start, choice(), TORRENT_LINK)).all())
    expect((await r.links.apply(false)).magnet).toBe('this app')
    expect(r.registry.all()).toMatchObject(registry(start).all())
    expect(writesUnder(r, MAGNET)).toEqual([])
  })
})

// HKCR shows the user's keys laid over the machine's. What the app writes is the user's, so
// what it finds there decides, whatever the machine's keys say.
describe("goes by the user's own keys where the machine's differ", () => {
  const inMachine = (keys: Keys): Keys =>
    Object.fromEntries(
      Object.entries(keys).map(([path, values]) => [path.replace(CLASSES, MACHINE), values])
    )

  it("writes the choice when only the machine's classes are right", async () => {
    const classes = Object.entries(choice()).filter(([path]) => path.startsWith(CLASSES))
    const start = plus(NOTHING, inMachine(Object.fromEntries(classes)), {
      [REGISTERED]: choice()[REGISTERED]
    })
    const r = rig(start)
    await r.links.apply(true)
    expect(r.registry.all()).toEqual(
      registry(plus(start, choice(), magnetLink(), TORRENT_LINK)).all()
    )
  })

  it("mends nothing for a magnet command that is only the machine's", async () => {
    const r = rig(plus(NOTHING, inMachine(magnetLink(OLD_COMMAND))))
    expect((await r.links.apply(true)).magnet).toBe('this app')
    expect(writesUnder(r, MAGNET)).toEqual([])
  })

  it("adds the values its own magnet key lacks, also when the machine's has them", async () => {
    const machine = { [`${MACHINE}\\magnet`]: { '': 'URL:Magnet', 'URL Protocol': '' } }
    const cut = { [`${MAGNET}\\shell\\open\\command`]: { '': COMMAND } }
    const r = rig(plus(NOTHING, choice(), machine, cut))
    await r.links.apply(true)
    expect(r.registry.all()).toEqual(
      registry(plus(NOTHING, choice(), machine, magnetLink(), TORRENT_LINK)).all()
    )
  })

  it("deletes no magnet key for a command that is only the machine's", async () => {
    const start = plus(NOTHING, inMachine(magnetLink()), { [MAGNET]: { Info: 'theirs' } })
    const r = rig(start)
    await r.links.apply(false)
    expect(writesUnder(r, MAGNET)).toEqual([])
    expect(r.registry.all()).toEqual(registry(start).all())
  })

  it("deletes no value of .torrent for one that is only the machine's", async () => {
    const start = plus(NOTHING, inMachine(TORRENT_LINK), { [DOT_TORRENT]: { Info: 'theirs' } })
    const r = rig(start)
    await r.links.apply(false)
    expect(writesUnder(r, DOT_TORRENT)).toEqual([])
    expect(r.registry.all()).toEqual(registry(start).all())
  })
})

describe("gives back only what is the app's", () => {
  /** Other programs' things, as close as can be to everything the app writes. */
  const NEIGHBOURS = plus(NOTHING, {
    [`${DOT_TORRENT}\\OpenWithProgids`]: { 'Gone.Torrent': '' },
    [REGISTERED]: { 'Other Program': 'Software\\Other\\Capabilities' },
    'HKCU\\Software\\Abhijithkm\\Another App': { Width: ['REG_DWORD', '0x320'] },
    [LIKE_NAME]: { Folder: 'D:\\Files' },
    [`${LIKE_NAME}\\Capabilities`]: { ApplicationName: 'Another program' }
  })

  it('and leaves the registry as it was before', async () => {
    const r = rig(NEIGHBOURS)
    expect(await r.links.apply(true)).toEqual(OURS)
    expect(r.registry.all()).toEqual(
      registry(plus(NEIGHBOURS, choice(), magnetLink(), TORRENT_LINK)).all()
    )
    expect(await r.links.apply(false)).toEqual(NOBODYS)
    expect(r.registry.all()).toEqual(registry(NEIGHBOURS).all())
  })

  it('and not what another program took meanwhile', async () => {
    const theirs = plus(NEIGHBOURS, {
      [MAGNET]: { '': 'URL:Magnet', 'URL Protocol': '' },
      [`${MAGNET}\\shell\\open\\command`]: { '': OTHER_COMMAND },
      [DOT_TORRENT]: { '': 'Other.Torrent' },
      [`${CLASSES}\\Other.Torrent\\shell\\open\\command`]: { '': OTHER_COMMAND }
    })
    const r = rig(plus(choice(), theirs))
    expect(await r.links.apply(false)).toEqual({
      magnet: 'another program',
      file: 'another program'
    })
    expect(r.registry.all()).toEqual(registry(theirs).all())
    expect(writesUnder(r, MAGNET)).toEqual([])
    expect(writesUnder(r, DOT_TORRENT)).toEqual([])
  })

  it('also when the owner chose another program in Windows', async () => {
    const theirs = plus(NEIGHBOURS, {
      [MAGNET_CHOICE]: { ProgId: 'Other.Magnet' },
      [`${CLASSES}\\Other.Magnet\\shell\\open\\command`]: { '': OTHER_COMMAND },
      [TORRENT_CHOICE]: { ProgId: 'Other.Torrent' },
      [`${CLASSES}\\Other.Torrent\\shell\\open\\command`]: { '': OTHER_COMMAND }
    })
    const r = rig(plus(theirs, choice(), magnetLink(), TORRENT_LINK))
    expect(await r.links.apply(false)).toEqual({
      magnet: 'another program',
      file: 'another program'
    })
    expect(r.registry.all()).toEqual(registry(theirs).all())
  })

  it('also what an older place of the app wrote', async () => {
    const r = rig(plus(NEIGHBOURS, choice(OLD_COMMAND), magnetLink(OLD_COMMAND), TORRENT_LINK))
    expect(await r.links.apply(false)).toEqual(NOBODYS)
    expect(r.registry.all()).toEqual(registry(NEIGHBOURS).all())
  })

  it.each<[string, (args: string[]) => Answer | undefined]>([
    [
      'the first question',
      ([verb, key]) => (verb === 'query' && key === CLASSES ? NOT_RUN : undefined)
    ],
    [
      'whose the links are',
      ([verb, key]) => (verb === 'query' && key !== CLASSES ? NOT_RUN : undefined)
    ]
  ])('and no link while it cannot find out: %s', async (_name, answer) => {
    const whole = plus(NEIGHBOURS, choice(), magnetLink(), TORRENT_LINK)
    const r = rig(whole, { answer })
    expect(await r.links.apply(false)).toEqual(UNKNOWN)
    expect(r.registry.all()).toEqual(registry(plus(NEIGHBOURS, magnetLink(), TORRENT_LINK)).all())
    // The next time it can, it gives back the rest.
    await rig(r.registry).links.apply(false)
    expect(r.registry.all()).toEqual(registry(NEIGHBOURS).all())
  })
})

// Every other test of this file is held to it as well, by what runs after each.
it('never touches the key another program keeps under a like name', async () => {
  const theirs: Keys = {
    [LIKE_NAME]: { Folder: 'D:\\Files' },
    [`${LIKE_NAME}\\Capabilities\\URLAssociations`]: { magnet: 'Other.Magnet' }
  }
  const r = rig(plus(NOTHING, theirs))
  await r.links.status()
  await r.links.apply(true)
  await r.links.apply(false)
  expect(r.calls.filter(([, key]) => key.startsWith(LIKE_NAME))).toEqual([])
  expect(r.registry.all()).toMatchObject(registry(theirs).all())
})

describe('writes its command again when the exe has moved', () => {
  it('under magnet and under both classes', async () => {
    const r = rig(plus(NOTHING, choice(OLD_COMMAND), magnetLink(OLD_COMMAND), TORRENT_LINK))
    expect(await r.links.status()).toEqual(OURS)
    expect(await r.links.apply(true)).toEqual(OURS)
    expect(r.registry.all()).toEqual(
      registry(plus(NOTHING, choice(), magnetLink(), TORRENT_LINK)).all()
    )
    expect(writesUnder(r, MAGNET)).toHaveLength(1)
  })

  it.each([MAGNET_CLASS, TORRENT_CLASS])('under %s alone', async (name) => {
    const whole = plus(NOTHING, choice(), magnetLink(), TORRENT_LINK)
    const r = rig(plus(whole, { [`${name}\\shell\\open\\command`]: { '': OLD_COMMAND } }))
    await r.links.apply(true)
    expect(r.registry.all()).toEqual(registry(whole).all())
  })

  it('but not for a path that differs only in its capitals', async () => {
    const whole = plus(
      NOTHING,
      choice(COMMAND.toUpperCase()),
      magnetLink(COMMAND.toUpperCase()),
      TORRENT_LINK
    )
    const r = rig(whole)
    await r.links.apply(true)
    expect(r.calls.filter(isWrite)).toEqual([])
  })
})

// Windows shows this name under "Default apps". It was written before the app had its own.
it('tells Windows its new name where the old one stands, and touches no shared key', async () => {
  const whole = plus(NOTHING, choice(), magnetLink(), TORRENT_LINK)
  const r = rig(plus(whole, { [CAPABILITIES]: { ApplicationName: 'Download Manager' } }))
  expect(await r.links.apply(true)).toEqual(OURS)
  expect(r.registry.all()).toEqual(registry(whole).all())
  expect([...writesUnder(r, MAGNET), ...writesUnder(r, DOT_TORRENT)]).toEqual([])
})

it('writes nothing for a copy under test', async () => {
  const empty = rig(NOTHING, { readOnly: true })
  expect(await empty.links.apply(true)).toEqual(NOBODYS)
  const full = rig(plus(NOTHING, choice(), magnetLink(), TORRENT_LINK), { readOnly: true })
  expect(await full.links.apply(false)).toEqual(OURS)
  for (const r of [empty, full]) {
    expect(r.calls.length).toBeGreaterThan(0)
    expect(r.calls.filter(isWrite)).toEqual([])
  }
})

describe('reads a value whatever Windows calls it', () => {
  it.each<[string, LinkOwner]>([
    ['    (Default)    REG_SZ    "C:\\a b\\app.exe" -- "%1"', 'this app'],
    ['    (Standard)    REG_EXPAND_SZ    "C:\\a b\\app.exe" -- "%1"', 'this app'],
    // A command without a value of its own is there all the same, and another program's.
    ['    (Standard)    REG_SZ    (Wert nicht festgelegt)', 'another program'],
    ['    (Default)    REG_SZ    ', 'another program'],
    // This is no answer.
    ['    (Default)    REG_BINARY    0102', 'unknown'],
    ['', 'unknown']
  ])('%j', async (line, owner) => {
    const key = 'HKCR\\magnet\\shell\\open\\command'
    const out = `\r\n${key.replace('HKCR', ROOTS.HKCR)}\r\n${line}\r\n\r\n`
    const r = rig(NOTHING, {
      exe: 'C:\\a b\\app.exe',
      answer: (args) => (args[1] === key ? { ok: true, out, ran: true } : undefined)
    })
    expect((await r.links.status()).magnet).toBe(owner)
  })

  it('also when a German Windows says that a key has none', async () => {
    const start = plus(NOTHING, choice(), {
      // Cut off after its command: it has no value of its own yet.
      [`${MAGNET}\\shell\\open\\command`]: { '': COMMAND },
      [DOT_TORRENT]: {}
    })
    const r = rig(registry(start, GERMAN))
    expect(await r.links.apply(true)).toEqual(OURS)
    expect(r.registry.all()).toEqual(registry(plus(start, magnetLink(), TORRENT_LINK)).all())
    // What stands in brackets was not taken for the name of a class.
    expect(r.calls.filter(([, key]) => key.includes('('))).toEqual([])
  })
})

describe('finishes a choice that was cut off', () => {
  const NAME = 'Abhijithkm.DownloadManager'
  const WHOLE = plus(NOTHING, choice(), magnetLink(), TORRENT_LINK)
  /** Everything is there, from before the exe moved. */
  const MOVED = plus(NOTHING, choice(OLD_COMMAND), magnetLink(OLD_COMMAND), TORRENT_LINK)

  /** Applies over it until that many writes are done. From the next on nothing answers any more. */
  async function cutOff(start: Keys, whole: number): Promise<Registry> {
    let writes = 0
    let gone = false
    const cut = rig(start, {
      answer: (args) => {
        if (isWrite(args) && writes++ === whole) gone = true
        return gone ? NOT_RUN : undefined
      }
    })
    await cut.links.apply(true)
    expect(gone).toBe(true)
    return cut.registry
  }

  it.each(Array.from({ length: ALL_WRITES }, (_, n) => n))('after %i writes', async (whole) => {
    const within = await cutOff(NOTHING, whole)
    // Windows is told of the app only when everything else of the choice is there.
    const left = within.all()
    if (left[REGISTERED]?.[NAME]) expect(left).toMatchObject(registry(choice()).all())
    else expect(whole).toBeLessThan(CHOICE_WRITES)

    expect(await rig(within).links.apply(true)).toEqual(OURS)
    expect(within.all()).toEqual(registry(WHOLE).all())
  })

  // The whole choice again, and the command under magnet.
  it.each(Array.from({ length: CHOICE_WRITES + 1 }, (_, n) => n))(
    'after %i writes, when the exe had moved',
    async (whole) => {
      const within = await cutOff(MOVED, whole)
      expect(await rig(within).links.apply(true)).toEqual(OURS)
      expect(within.all()).toEqual(registry(WHOLE).all())
    }
  )

  it.each([
    `${MAGNET_CLASS}\\shell\\open\\command`,
    `${TORRENT_CLASS}\\shell\\open\\command`,
    CAPABILITIES,
    REGISTERED
  ])('also when it could not find out how the choice stands: %s', async (key) => {
    // Everything is there and right, so each of the four is asked, and only the missing answer
    // makes the app write the choice again.
    const r = rig(WHOLE, {
      answer: (args) => (!isWrite(args) && args[1] === key ? NOT_RUN : undefined)
    })
    await r.links.apply(true)
    expect(r.calls.filter((args) => !isWrite(args) && args[1] === key)).toHaveLength(1)
    const written = r.calls.filter(isWrite).map((args) => args[1])
    expect(written).toHaveLength(CHOICE_WRITES)
    expect(Object.keys(choice())).toEqual(expect.arrayContaining(written))
    expect(r.registry.all()).toEqual(registry(WHOLE).all())
  })

  it("and gives the app's own magnet key its name where that is set and empty", async () => {
    const r = rig(plus(WHOLE, { [MAGNET]: { '': '' } }))
    await r.links.apply(true)
    expect(r.registry.all()).toEqual(registry(WHOLE).all())
  })

  it.each(Array.from({ length: CHOICE_WRITES - 1 }, (_, n) => n))(
    'when only write %i was refused: Windows is not told of the app, and no link leads to it',
    async (which) => {
      let writes = 0
      const r = rig(NOTHING, {
        answer: (args) => (isWrite(args) && writes++ === which ? NOT_THERE : undefined)
      })
      expect(await r.links.apply(true)).toEqual(NOBODYS)
      expect(r.registry.all()[REGISTERED]?.[NAME]).toBeUndefined()
      expect(await r.links.apply(true)).toEqual(OURS)
      expect(r.registry.all()).toEqual(registry(WHOLE).all())
    }
  )
})

describe('one after the other', () => {
  const ALL = plus(NOTHING, choice(), magnetLink(), TORRENT_LINK)

  it('status waits for an apply that runs', async () => {
    const r = rig(NOTHING)
    const applying = r.links.apply(true)
    expect(await r.links.status()).toEqual(OURS)
    expect(await applying).toEqual(OURS)
  })

  it('off, then on without waiting: the whole registration is there', async () => {
    const r = rig(ALL)
    const off = r.links.apply(false)
    expect(await r.links.apply(true)).toEqual(OURS)
    expect(await off).toEqual(NOBODYS)
    expect(r.registry.all()).toMatchObject(registry(ALL).all())
  })

  it('on, then off without waiting: none of it is there', async () => {
    const r = rig(NOTHING)
    const on = r.links.apply(true)
    expect(await r.links.apply(false)).toEqual(NOBODYS)
    expect(await on).toEqual(OURS)
    // Two keys all programs share stay, empty, and so does the one above the app's own.
    expect(r.registry.all()).toEqual(
      registry(
        plus(NOTHING, { [DOT_TORRENT]: {}, [REGISTERED]: {}, 'HKCU\\Software\\Abhijithkm': {} })
      ).all()
    )
  })
})
