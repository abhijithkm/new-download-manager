import { registerVideoIpc } from '../../src/main/ipc-video'
import { CHANNELS } from '../../src/shared/api'
import type { VideoEngineStatus, VideoUpdateResult } from '../../src/shared/types'
import { pause } from '../helpers/wait'

type Handler = (event: unknown, ...args: unknown[]) => unknown

const READY: VideoEngineStatus = {
  state: 'ready',
  version: '2026.12.12',
  checkedAt: '2026-12-20T12:00:00.000Z'
}

function rig(): {
  /** Settles when the tool's first start has ended. */
  started: Promise<void>
  status: VideoEngineStatus
  update: ReturnType<typeof vi.fn<() => Promise<VideoUpdateResult>>>
  send: ReturnType<typeof vi.fn>
  ask(channel: string): Promise<unknown>
  channels(): string[]
  say(status: VideoEngineStatus): void
} {
  const handlers = new Map<string, Handler>()
  const listeners = new Set<(status: VideoEngineStatus) => void>()
  const r = {
    started: Promise.resolve(),
    status: READY,
    update: vi.fn<() => Promise<VideoUpdateResult>>(async () => ({
      updated: false,
      version: '2026.12.12'
    })),
    send: vi.fn(),
    ask: async (channel: string): Promise<unknown> => {
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`nothing answers ${channel}`)
      return handler({})
    },
    channels: (): string[] => [...handlers.keys()],
    say: (status: VideoEngineStatus): void => listeners.forEach((cb) => cb(status))
  }
  registerVideoIpc({
    ipcMain: {
      handle: (channel: string, handler: Handler): void => void handlers.set(channel, handler)
    },
    tool: {
      started: () => r.started,
      status: () => r.status,
      update: r.update,
      onStatus: (cb) => {
        listeners.add(cb)
        return () => void listeners.delete(cb)
      }
    },
    send: r.send
  })
  return r
}

it('names its channels', () => {
  expect([CHANNELS.videoStatus, CHANNELS.videoUpdate, CHANNELS.videoChanged]).toEqual([
    'video:status',
    'video:update',
    'video:changed'
  ])
})

it('answers on the two request channels and no other', () => {
  expect(rig().channels().sort()).toEqual(['video:status', 'video:update'])
})

it('video:status answers what the tool says', async () => {
  const r = rig()
  expect(await r.ask('video:status')).toEqual(READY)
  r.status = { state: 'down', version: null, checkedAt: null }
  expect(await r.ask('video:status')).toEqual({ state: 'down', version: null, checkedAt: null })
})

it('video:status answers once the first start has ended, with what holds then', async () => {
  const r = rig()
  let end: () => void = () => {}
  r.started = new Promise((resolve) => (end = resolve))
  r.status = { state: 'down', version: null, checkedAt: null }
  let answered = false
  const answer = r.ask('video:status').finally(() => {
    answered = true
  })
  await pause(20)
  expect(answered).toBe(false)
  r.status = READY
  end()
  expect(await answer).toEqual(READY)
})

it('video:update answers what the update gives', async () => {
  const r = rig()
  r.update.mockResolvedValue({ updated: true, version: '2026.12.20' })
  expect(await r.ask('video:update')).toEqual({ updated: true, version: '2026.12.20' })
  expect(r.update).toHaveBeenCalledTimes(1)
})

it('video:update rejects with the reason, as it is', async () => {
  const r = rig()
  r.update.mockRejectedValue(new Error('Pause the video downloads first'))
  await expect(r.ask('video:update')).rejects.toThrow(/^Pause the video downloads first$/)
})

it('sends a status from the tool on video:changed', () => {
  const r = rig()
  const updating: VideoEngineStatus = { state: 'updating', version: '2026.12.12', checkedAt: null }
  r.say(updating)
  expect(r.send).toHaveBeenCalledTimes(1)
  expect(r.send).toHaveBeenCalledWith('video:changed', updating)
})
