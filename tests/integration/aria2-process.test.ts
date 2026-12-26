import { existsSync } from 'node:fs'
import {
  argumentsFor,
  createAria2Process,
  type Aria2Process
} from '../../src/main/engine/aria2/process'
import { connectAria2Rpc } from '../../src/main/engine/aria2/rpc'

const ARIA2 = 'resources/bin/aria2c.exe'

describe.skipIf(!existsSync(ARIA2))('with aria2c.exe present', () => {
  const started: Aria2Process[] = []

  function create(): Aria2Process {
    const p = createAria2Process(ARIA2)
    started.push(p)
    return p
  }

  afterEach(async () => {
    await Promise.all(started.splice(0).map((p) => p.stop()))
  })

  it('starts and answers getVersion', async () => {
    const p = create()
    const ep = await p.start()
    const rpc = await connectAria2Rpc(ep)
    const v = await rpc.call<{ version: string }>('aria2.getVersion')
    expect(v.version).toMatch(/^1\./)
    rpc.close()
    await p.stop()
  })

  it('follows neither metalink nor torrent answers, and continues a file only when a job asks', async () => {
    const p = create()
    const rpc = await connectAria2Rpc(await p.start())
    const options = await rpc.call<Record<string, string>>('aria2.getGlobalOption')
    expect(options).toMatchObject({
      'follow-metalink': 'false',
      'follow-torrent': 'false',
      continue: 'false'
    })
    rpc.close()
  })

  it('uses a different secret each start and refuses a wrong one', async () => {
    const p = create()
    const a = await p.start()
    await p.stop()
    const b = await p.start()
    expect(b.secret).not.toBe(a.secret)
    expect(b.secret).toMatch(/^[0-9a-f]{32}$/)
    const bad = await connectAria2Rpc({ port: b.port, secret: 'wrong' })
    await expect(bad.call('aria2.getVersion')).rejects.toThrow(/Unauthorized/)
    bad.close()
    await p.stop()
  })

  it('stop ends the process and reports an expected exit', async () => {
    const p = create()
    const seen: boolean[] = []
    p.onExit((u) => seen.push(u))
    await p.start()
    const pid = p.pid()!
    await p.stop()
    expect(() => process.kill(pid, 0)).toThrow()
    expect(seen).toEqual([false])
    expect(p.pid()).toBeNull()
  })

  it('reports an unexpected exit when the process is killed', async () => {
    const p = create()
    const seen: boolean[] = []
    p.onExit((u) => seen.push(u))
    await p.start()
    process.kill(p.pid()!)
    await vi.waitFor(() => expect(seen).toEqual([true]))
  })

  it('gives an aria2 that is kept on this computer a port of its own, another at each start', async () => {
    const p = createAria2Process(ARIA2, { folder: 'C:\\nope', onlyThisComputer: true })
    started.push(p)
    async function listenPort(): Promise<string> {
      const rpc = await connectAria2Rpc(await p.start())
      const options = await rpc.call<Record<string, string>>('aria2.getGlobalOption')
      rpc.close()
      return options['listen-port']
    }
    const first = await listenPort()
    await p.stop()
    // Without one aria2 takes its port from a range, and two of them can have the same.
    expect(first).toMatch(/^\d+$/)
    expect(await listenPort()).not.toBe(first)
  })
})

describe('what aria2 is started with', () => {
  /** What it is told about torrents whatever the app gives it. */
  const ALWAYS = [
    '--rpc-max-request-size=32M',
    '--rpc-save-upload-metadata=false',
    '--seed-time=0',
    '--bt-remove-unselected-file=true',
    '--bt-enable-lpd=false',
    '--enable-dht6=false'
  ]

  /** The arguments that begin with one of these. */
  function those(args: string[], ...names: string[]): string[] {
    return args.filter((arg) => names.some((name) => arg.startsWith(`--${name}`)))
  }

  it('looks for nobody when it has no folder for torrents', () => {
    const args = argumentsFor(1, 's')
    expect(args).toEqual(expect.arrayContaining([...ALWAYS, '--bt-stop-timeout=1800']))
    expect(those(args, 'enable-dht=', 'dht-', 'interface', 'listen-port')).toEqual([
      '--enable-dht=false'
    ])
  })

  it('stays on this computer when it is told to', () => {
    const args = argumentsFor(1, 's', {
      folder: 'C:\\t',
      onlyThisComputer: true,
      stopAfterSeconds: 3
    })
    expect(args).toEqual(expect.arrayContaining([...ALWAYS, '--bt-stop-timeout=3']))
    expect(args).not.toContain('--bt-stop-timeout=1800')
    expect(those(args, 'enable-dht=', 'dht-', 'interface', 'listen-port').sort()).toEqual([
      '--enable-dht=false',
      '--interface=127.0.0.1'
    ])
  })

  it('asks others who has a torrent, and keeps what it learns of them', () => {
    const args = argumentsFor(1, 's', { folder: 'C:\\t' })
    expect(args).toEqual(expect.arrayContaining([...ALWAYS, '--bt-stop-timeout=1800']))
    expect(those(args, 'enable-dht=', 'dht-', 'interface', 'listen-port').sort()).toEqual([
      '--dht-entry-point=router.bittorrent.com:6881',
      '--dht-file-path=C:\\t\\dht.dat',
      '--enable-dht=true'
    ])
    expect(argumentsFor(1, 's', { folder: 'C:\\t', listenPort: 50123 })).toContain(
      '--listen-port=50123'
    )
  })

  it('sends as fast as the line goes, and is otherwise started as before', () => {
    for (const args of [argumentsFor(7, 'word'), argumentsFor(7, 'word', { folder: 'C:\\t' })]) {
      expect(args.filter((arg) => /upload-limit|seed-ratio/.test(arg))).toEqual([])
      expect(args).toEqual(
        expect.arrayContaining([
          '--rpc-listen-port=7',
          '--rpc-secret=word',
          '--continue=false',
          '--allow-overwrite=false',
          '--follow-torrent=false'
        ])
      )
      expect(new Set(args.map((arg) => arg.split('=')[0])).size).toBe(args.length)
    }
  })
})

// Review Focus 5
it('rejects clearly when the program is missing', async () => {
  await expect(createAria2Process('C:\\nope\\aria2c.exe').start()).rejects.toThrow(
    'aria2c.exe not found'
  )
})
