import { registerLinkIpc } from '../../src/main/ipc-link'
import { CHANNELS } from '../../src/shared/api'
import type { BrowserName, LinkedBrowser } from '../../src/shared/capture'

type Handler = (event: unknown, ...args: unknown[]) => unknown

const FOLDER = 'C:\\Users\\me\\AppData\\Roaming\\otter-download-manager\\extension'

interface Rig {
  /** The browsers linked right now, by the name each gave. */
  browsers: BrowserName[]
  registered: Record<LinkedBrowser, boolean>
  /** Set: reading the registry fails with this. */
  registryFails: string | null
  /** How often the registry was read. */
  reads: number
  repair: ReturnType<typeof vi.fn>
  showFolder: ReturnType<typeof vi.fn>
  send: ReturnType<typeof vi.fn>
  /** What the window gets when it asks on this channel. */
  ask(channel: string, ...args: unknown[]): Promise<unknown>
  /** The channels something answers on. */
  channels(): string[]
  /** A browser came, went, or said which one it is. */
  change(): void
  listeners(): number
  /** Makes the registry slow: its answers wait until the function this gives is called. */
  hold(): () => void
}

function rig(): Rig {
  const handlers = new Map<string, Handler>()
  const changed = new Set<() => void>()
  let gate: Promise<void> = Promise.resolve()
  const r: Rig = {
    browsers: [],
    registered: { chrome: false, edge: false, brave: false },
    registryFails: null,
    reads: 0,
    repair: vi.fn(async () => {}),
    showFolder: vi.fn(),
    send: vi.fn(),
    ask: async (channel, ...args) => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`nothing answers ${channel}`)
      return handler({}, ...args)
    },
    channels: () => [...handlers.keys()],
    change: () => changed.forEach((cb) => cb()),
    listeners: () => changed.size,
    hold: () => {
      let release = (): void => undefined
      gate = new Promise<void>((resolve) => {
        release = resolve
      })
      return () => {
        gate = Promise.resolve()
        release()
      }
    }
  }
  registerLinkIpc({
    ipcMain: {
      handle: (channel: string, handler: Handler): void => {
        if (handlers.has(channel)) throw new Error(`${channel} registered twice`)
        handlers.set(channel, handler)
      }
    },
    link: {
      peers: () => r.browsers.map((browser, id) => ({ id, browser, send: () => undefined })),
      onChange: (cb) => {
        changed.add(cb)
        return () => void changed.delete(cb)
      }
    },
    registration: {
      registered: async () => {
        r.reads++
        if (r.registryFails !== null) throw new Error(r.registryFails)
        // What the registry held when it was asked: a slow answer is an old one.
        const seen = { ...r.registered }
        await gate
        return seen
      },
      repair: r.repair
    },
    extensionFolder: FOLDER,
    showFolder: r.showFolder,
    send: r.send
  })
  return r
}

/** Lets everything that can run now run: what waits on a held registry stays waiting. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

it('names its channels', () => {
  expect([
    CHANNELS.linkStatus,
    CHANNELS.repairLink,
    CHANNELS.showExtensionFolder,
    CHANNELS.linkChanged
  ]).toEqual(['link:status', 'link:repair', 'link:showFolder', 'link:changed'])
})

it('answers on every link request channel and on no other', () => {
  const requests = Object.values(CHANNELS).filter(
    (channel) => channel.startsWith('link:') && channel !== CHANNELS.linkChanged
  )
  expect(rig().channels().sort()).toEqual(requests.sort())
})

describe('link:status', () => {
  it('says for each browser whether it is registered and whether it is connected', async () => {
    const r = rig()
    r.registered = { chrome: true, edge: true, brave: false }
    r.browsers = ['edge']
    expect(await r.ask('link:status')).toEqual({
      browsers: {
        chrome: { registered: true, connected: false },
        edge: { registered: true, connected: true },
        brave: { registered: false, connected: false }
      },
      extensionFolder: FOLDER
    })
  })

  it('counts a browser that did not say which one it is for none of the three', async () => {
    const r = rig()
    r.browsers = ['other']
    const status = (await r.ask('link:status')) as { browsers: Record<string, unknown> }
    expect(Object.keys(status.browsers)).toEqual(['chrome', 'edge', 'brave'])
    expect(Object.values(status.browsers)).toEqual([
      { registered: false, connected: false },
      { registered: false, connected: false },
      { registered: false, connected: false }
    ])
  })

  it('takes a browser that is linked twice, from two profiles, for connected', async () => {
    const r = rig()
    r.browsers = ['brave', 'brave', 'chrome']
    expect(await r.ask('link:status')).toMatchObject({
      browsers: {
        chrome: { connected: true },
        edge: { connected: false },
        brave: { connected: true }
      }
    })
  })

  it('takes nothing from the window', async () => {
    const r = rig()
    expect(await r.ask('link:status', { extensionFolder: 'C:\\Windows' })).toMatchObject({
      extensionFolder: FOLDER
    })
  })
})

describe('link:repair', () => {
  it('repairs first, then answers where the link stands now', async () => {
    const r = rig()
    r.repair.mockImplementation(async () => {
      r.registered = { chrome: true, edge: true, brave: true }
    })
    expect(await r.ask('link:repair')).toEqual({
      browsers: {
        chrome: { registered: true, connected: false },
        edge: { registered: true, connected: false },
        brave: { registered: true, connected: false }
      },
      extensionFolder: FOLDER
    })
    expect(r.repair).toHaveBeenCalledTimes(1)
    expect(r.repair).toHaveBeenCalledWith()
  })

  it('fails with the reason when the repair fails', async () => {
    const r = rig()
    r.repair.mockRejectedValue(new Error('Could not write the browser link for Edge'))
    await expect(r.ask('link:repair')).rejects.toThrow('Could not write the browser link for Edge')
  })

  it('still answers the next question after a repair that failed', async () => {
    const r = rig()
    r.repair.mockRejectedValue(new Error('Could not write the browser link for Edge'))
    await r.ask('link:repair').catch(() => undefined)
    await expect(r.ask('link:status')).resolves.toMatchObject({ extensionFolder: FOLDER })
  })

  it('lets a read that is under way finish first, so nothing older arrives after its answer', async () => {
    const r = rig()
    const release = r.hold()
    r.change()
    await flush()
    const repaired = r.ask('link:repair')
    await flush()
    expect(r.repair).not.toHaveBeenCalled()
    expect(r.send).not.toHaveBeenCalled()
    release()
    await repaired
    expect(r.send).toHaveBeenCalledTimes(1)
    expect(r.repair).toHaveBeenCalledTimes(1)
    expect(r.send.mock.invocationCallOrder[0]).toBeLessThan(r.repair.mock.invocationCallOrder[0])
  })
})

describe('link:showFolder', () => {
  it('opens the extension folder, whatever the window names', async () => {
    const r = rig()
    // What the opener answers with is not the window's business.
    r.showFolder.mockReturnValue('C:\\secret')
    expect(await r.ask('link:showFolder', 'C:\\Windows')).toBeUndefined()
    expect(r.showFolder.mock.calls).toEqual([[FOLDER]])
  })

  it('fails with the reason when the folder cannot be opened', async () => {
    const r = rig()
    r.showFolder.mockRejectedValue(new Error('Could not open the extension folder'))
    await expect(r.ask('link:showFolder')).rejects.toThrow('Could not open the extension folder')
  })
})

describe('a change in the link', () => {
  it('tells the window where the link stands now', async () => {
    const r = rig()
    expect(r.listeners()).toBe(1)
    r.registered = { chrome: false, edge: true, brave: false }
    r.browsers = ['edge']
    r.change()
    await flush()
    expect(r.send.mock.calls).toEqual([
      [
        'link:changed',
        {
          browsers: {
            chrome: { registered: false, connected: false },
            edge: { registered: true, connected: true },
            brave: { registered: false, connected: false }
          },
          extensionFolder: FOLDER
        }
      ]
    ])
  })

  it('tells of the browsers that are there when the registry has been read, not before', async () => {
    const r = rig()
    r.browsers = ['edge']
    r.change()
    // Gone again while the registry was being read.
    r.browsers = []
    await flush()
    expect(r.send.mock.calls[0][1]).toMatchObject({ browsers: { edge: { connected: false } } })
  })

  it('reads the registry once for a burst of changes, and tells of the browsers as they end up', async () => {
    const r = rig()
    r.browsers = ['edge']
    r.change()
    r.browsers = ['edge', 'chrome']
    r.change()
    r.browsers = ['chrome']
    r.change()
    await flush()
    expect(r.reads).toBe(1)
    expect(r.send).toHaveBeenCalledTimes(1)
    expect(r.send.mock.calls[0][1]).toMatchObject({
      browsers: { chrome: { connected: true }, edge: { connected: false } }
    })
  })

  it('reads again for a change that comes after a burst has been told', async () => {
    const r = rig()
    r.change()
    r.change()
    await flush()
    r.browsers = ['brave']
    r.change()
    await flush()
    expect(r.send).toHaveBeenCalledTimes(2)
    expect(r.send.mock.calls[1][1]).toMatchObject({ browsers: { brave: { connected: true } } })
  })

  it('goes on telling after the window could not be told', async () => {
    const r = rig()
    r.send.mockImplementationOnce(() => {
      throw new Error('Object has been destroyed')
    })
    r.change()
    await flush()
    r.change()
    await flush()
    expect(r.send).toHaveBeenCalledTimes(2)
  })

  it('tells nothing, and breaks nothing, when the registry cannot be read', async () => {
    const r = rig()
    r.registryFails = 'reg.exe did not start'
    r.change()
    await flush()
    expect(r.send).not.toHaveBeenCalled()
    await expect(r.ask('link:status')).rejects.toThrow('reg.exe did not start')
  })
})
