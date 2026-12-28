import { win32 } from 'node:path'
import { APP_NAME } from '../../shared/name'
import type { LinkOwner, TorrentLinkStatus } from '../../shared/types'

/**
 * How Windows comes to open magnet links and torrent files with the app. Three things in the
 * registry decide it, and what the app writes of them belongs to the current user:
 *
 * - The choice: classes of the app's own, which Windows offers under "Default apps". It takes
 *   nothing from anybody.
 * - The link: the keys "magnet" and ".torrent", which all programs share. The app writes them
 *   only where it knows that nobody has them.
 * - What the owner picked in Windows. That note is Windows' own: it is read and never written.
 */
export interface TorrentLinks {
  /** Waits for an apply that is running. Never rejects. */
  status(): Promise<TorrentLinkStatus>
  /**
   * on: makes the app a choice for both, and takes what nobody has. off: gives back what is
   * this app's. It never touches what another program has, and takes nothing where it could
   * not find out. Answers with how it stands afterwards. Never rejects. Waits for an apply that
   * is running; the one asked for last is the one that holds.
   */
  apply(on: boolean): Promise<TorrentLinkStatus>
}

export interface TorrentLinksDeps {
  /** The installed app's exe. */
  exe: string
  /** Runs reg.exe with these arguments. ran: false says that its answer means nothing. */
  reg(args: string[]): Promise<{ ok: boolean; out: string; ran: boolean }>
  /** true: nothing is written. A copy under test must not take the links from the installed app. */
  readOnly: boolean
}

const CLASSES = 'HKCU\\Software\\Classes'
/** The app's classes: its own names for a magnet link and for a torrent file. */
const MAGNET_CLASS = 'Abhijithkm.DownloadManager.magnet'
const TORRENT_CLASS = 'Abhijithkm.DownloadManager.torrent'

/** The keys all programs share. */
const MAGNET_LINK = `${CLASSES}\\magnet`
const TORRENT_LINK = `${CLASSES}\\.torrent`

/**
 * Where the app tells Windows about itself. HKCU\Software\DownloadManager, which reads much the
 * same, is another program's key, and so is every other key under HKCU\Software\Abhijithkm.
 */
const APP_KEY = 'HKCU\\Software\\Abhijithkm\\DownloadManager'
const CAPABILITIES = `${APP_KEY}\\Capabilities`
/** Windows' list of the programs that have told it about themselves, one value for each. */
const REGISTERED = 'HKCU\\Software\\RegisteredApplications'
const REGISTERED_NAME = 'Abhijithkm.DownloadManager'
const REGISTERED_PLACE = 'Software\\Abhijithkm\\DownloadManager\\Capabilities'

/** What the owner picked in Windows: a value "ProgId" that names a class. */
const MAGNET_CHOICE =
  'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\magnet\\UserChoice'
const TORRENT_CHOICE =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.torrent\\UserChoice'

/** Below a class: the command that opens it. */
const COMMAND = '\\shell\\open\\command'

/**
 * What the app writes after its own quoted path in such a command. What follows "--" is never
 * read as a switch, whatever a web page put into its link.
 */
const COMMAND_END = ' -- "%1"'

/** A value to write: its key, its name (null is the key's own value) and its text. */
type Entry = [key: string, name: string | null, text: string]

/** How reg.exe is told which value of a key is meant. */
function named(name: string | null): string[] {
  return name === null ? ['/ve'] : ['/v', name]
}

/** The values "reg query" printed, one to a line: "    name    REG_SZ    text". */
function valuesIn(out: string): { name: string; type: string; text: string }[] {
  return out.split(/\r?\n/).flatMap((line) => {
    const found = /^\s+(.+?)\s+(REG_\w+)(?:\s+(.*?))?\s*$/.exec(line)
    return found ? [{ name: found[1], type: found[2], text: found[3] ?? '' }] : []
  })
}

export function createTorrentLinks(deps: TorrentLinksDeps): TorrentLinks {
  const exeName = win32.basename(deps.exe).toLowerCase()
  const command = `"${deps.exe}"${COMMAND_END}`

  /**
   * What makes a key open magnet links. The command first: cut off before it, the key would
   * look like the one of an app from the Store.
   */
  function magnetKey(key: string): Entry[] {
    return [
      [`${key}${COMMAND}`, null, command],
      [key, null, 'URL:Magnet link'],
      [key, 'URL Protocol', '']
    ]
  }

  const choice: Entry[] = [
    ...magnetKey(`${CLASSES}\\${MAGNET_CLASS}`),
    [`${CLASSES}\\${TORRENT_CLASS}${COMMAND}`, null, command],
    [`${CLASSES}\\${TORRENT_CLASS}`, null, 'Torrent file'],
    [CAPABILITIES, 'ApplicationName', APP_NAME],
    [CAPABILITIES, 'ApplicationDescription', 'Downloads files, videos and torrents'],
    [`${CAPABILITIES}\\URLAssociations`, 'magnet', MAGNET_CLASS],
    [`${CAPABILITIES}\\FileAssociations`, '.torrent', TORRENT_CLASS],
    // Last, so that Windows never lists the app before the rest is there.
    [REGISTERED, REGISTERED_NAME, REGISTERED_PLACE]
  ]

  /** A registry tool that cannot be asked has not run. */
  async function reg(args: string[]): Promise<{ ok: boolean; out: string; ran: boolean }> {
    try {
      return await deps.reg(args)
    } catch {
      return { ok: false, out: '', ran: false }
    }
  }

  // ---- Questions. One that is not answered throws, so that nothing can follow from it. ----

  /** What is printed for a key, or for a value of it. null: it is not there. */
  async function ask(key: string, ...which: string[]): Promise<string | null> {
    const { ok, out, ran } = await reg(['query', key, ...which])
    if (!ran) throw new Error('The registry gave no answer')
    return ok ? out : null
  }

  async function there(key: string, ...which: string[]): Promise<boolean> {
    return (await ask(key, ...which)) !== null
  }

  /** The text of a value. null: there is none. */
  async function read(key: string, name: string | null = null): Promise<string | null> {
    const out = await ask(key, ...named(name))
    if (out === null) return null
    const value = valuesIn(out).find(({ type }) => type === 'REG_SZ' || type === 'REG_EXPAND_SZ')
    if (!value) throw new Error('The registry gave an answer that cannot be read')
    // Brackets around all of it: "value not set", in the language of Windows.
    return value.text === '' || /^\(.*\)$/.test(value.text) ? null : value.text
  }

  /** The first question. Where not even this key is there, no other answer can be trusted. */
  async function answers(): Promise<boolean> {
    const { ok, ran } = await reg(['query', CLASSES, '/ve'])
    return ran && ok
  }

  /**
   * A quoted path to an exe of the app's name, here or at an older place, whatever follows it.
   * Enough to say who has a link, and no more: another maker's exe can have that name too.
   */
  function isOurs(found: string | null): boolean {
    const path = /^"([^"]+)"/.exec(found ?? '')
    return path !== null && win32.basename(path[1]).toLowerCase() === exeName
  }

  /**
   * Such a path, and after it exactly what the app writes. The key all programs share is
   * changed or deleted only for this: a class Windows made or another maker's ends otherwise.
   */
  function isOurWriting(found: string | null): boolean {
    return isOurs(found) && found?.replace(/^"[^"]+"/, '') === COMMAND_END
  }

  /** Windows paths do not tell capitals from small letters. */
  function isRight(found: string | null): boolean {
    return found?.toLowerCase() === command.toLowerCase()
  }

  async function ownerByCommand(name: string): Promise<LinkOwner> {
    return isOurs(await read(`HKCR\\${name}${COMMAND}`)) ? 'this app' : 'another program'
  }

  /** Who a class belongs to. null: it is no key any more, and Windows passes over it too. */
  async function ownerOf(name: string | null): Promise<LinkOwner | null> {
    return name !== null && (await there(`HKCR\\${name}`)) ? ownerByCommand(name) : null
  }

  async function magnetOwner(): Promise<LinkOwner> {
    const picked = await ownerOf(await read(MAGNET_CHOICE, 'ProgId'))
    if (picked) return picked
    // The key of the command is enough: some programs work through another value than its own.
    if (await there(`HKCR\\magnet${COMMAND}`)) return ownerByCommand('magnet')
    // This and no command: that is how Windows registers an app from its Store.
    return (await there('HKCR\\magnet', '/v', 'URL Protocol')) ? 'another program' : 'nobody'
  }

  async function fileOwner(): Promise<LinkOwner> {
    const picked = await ownerOf(await read(TORRENT_CHOICE, 'ProgId'))
    if (picked) return picked
    const usual = await ownerOf(await read('HKCR\\.torrent'))
    if (usual) return usual
    // Without either, Windows opens the files through any class that is named here.
    const others = valuesIn((await ask('HKCR\\.torrent\\OpenWithProgids')) ?? '')
    for (const { name } of others) {
      if ((await ownerOf(name)) === 'another program') return 'another program'
    }
    return 'nobody'
  }

  async function owners(): Promise<TorrentLinkStatus> {
    const unknown = (): LinkOwner => 'unknown'
    return {
      magnet: await magnetOwner().catch(unknown),
      file: await fileOwner().catch(unknown)
    }
  }

  async function status(): Promise<TorrentLinkStatus> {
    return (await answers()) ? owners() : { magnet: 'unknown', file: 'unknown' }
  }

  // ---- Writing -----------------------------------------------------------------

  /** Writes one value after another and ends at the first that fails. true: all are there. */
  async function write(entries: Entry[]): Promise<boolean> {
    for (const [key, name, text] of entries) {
      const done = await reg(['add', key, ...named(name), '/t', 'REG_SZ', '/d', text, '/f'])
      if (!done.ok) return false
    }
    return true
  }

  /**
   * Where the value in Windows' list is there, so is the rest. Only the exe may have moved, and
   * the app had another name before 0.9.0.
   */
  async function choiceStands(): Promise<boolean> {
    for (const name of [MAGNET_CLASS, TORRENT_CLASS]) {
      if (!isRight(await read(`${CLASSES}\\${name}${COMMAND}`))) return false
    }
    if ((await read(CAPABILITIES, 'ApplicationName')) !== APP_NAME) return false
    return (await read(REGISTERED, REGISTERED_NAME)) === REGISTERED_PLACE
  }

  /** The app's own magnet link: a command from an older place, and what a cut-off left out. */
  async function mendMagnetLink(): Promise<void> {
    const found = await read(`${MAGNET_LINK}${COMMAND}`)
    // The app can have the links through the owner's choice, or seem to have them through the
    // name of an exe, while this key is another program's.
    if (!isOurWriting(found)) return
    const [itsCommand, itsName, itsProtocol] = magnetKey(MAGNET_LINK)
    if (!isRight(found)) await write([itsCommand])
    if ((await read(MAGNET_LINK)) === null) await write([itsName])
    if (!(await there(MAGNET_LINK, '/v', 'URL Protocol'))) await write([itsProtocol])
  }

  async function take(): Promise<void> {
    if (!(await answers())) return
    // Asked before anything is written: afterwards the app would see itself.
    const had = await owners()
    const stands = await choiceStands().catch(() => false)
    // Without the choice there is no link either: ".torrent" would name a class that is not there.
    if (!stands && !(await write(choice))) return
    if (had.magnet === 'nobody') await write(magnetKey(MAGNET_LINK))
    if (had.file === 'nobody') await write([[TORRENT_LINK, null, TORRENT_CLASS]])
    if (had.magnet === 'this app') await mendMagnetLink()
  }

  async function giveBack(): Promise<void> {
    // The two shared keys, and only on a clear answer that the app is what stands in them.
    if (await answers()) {
      const magnet = await read(`${MAGNET_LINK}${COMMAND}`).catch(() => null)
      if (isOurWriting(magnet)) await reg(['delete', MAGNET_LINK, '/f'])
      const torrent = await read(TORRENT_LINK).catch(() => null)
      // Its own value and no more: the key can hold other programs' entries.
      if (torrent === TORRENT_CLASS) await reg(['delete', TORRENT_LINK, '/ve', '/f'])
    }
    // The rest is the app's own by its name. Windows' list first, as it was written last.
    await reg(['delete', REGISTERED, '/v', REGISTERED_NAME, '/f'])
    for (const key of [`${CLASSES}\\${MAGNET_CLASS}`, `${CLASSES}\\${TORRENT_CLASS}`, APP_KEY]) {
      await reg(['delete', key, '/f'])
    }
  }

  /** The end of what was asked before. */
  let before: Promise<unknown> = Promise.resolve()

  /** One at a time, in the order asked: no answer is older than one given before it. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = before.then(work)
    before = mine.catch(() => undefined)
    return mine
  }

  return {
    status: () => inTurn(status),

    apply: (on) =>
      inTurn(async () => {
        // A question that was not answered ends it there. The next start of the app goes on.
        if (!deps.readOnly) await (on ? take() : giveBack()).catch(() => undefined)
        return status()
      })
  }
}
