import { createTabMedia, type TabMedia } from '../../src/extension/tab-media'
import {
  createVideoFlow,
  type AskedFrom,
  type VideoFlow,
  type VideoList
} from '../../src/extension/video'
import type { Peer } from '../../src/main/capture/messages'
import { createCapture } from '../../src/main/capture/service'
import type { NewVideo } from '../../src/main/downloads/manager'
import type { Asked } from '../../src/main/engine/ytdlp/engine'
import { defaultSettings } from '../../src/main/settings/settings'
import { createTabSearch } from '../../src/main/video/tab'

export const TAB_ID = 5

/** What was picked: a file has only the address here. */
export type Picked = Pick<NewVideo, 'url'> & Partial<NewVideo>

export interface BothSides {
  media: TabMedia
  /** The browser starts to get a stream for a frame of the tab. */
  stream(url: string, frameId?: number): Promise<void>
  file(url: string, frameId?: number): Promise<void>
  /** Somebody presses the button of a player, or opens the popup. */
  find(from: AskedFrom, title?: string): Promise<VideoList>
  /** Picks the row that is chosen first, and says which address is downloaded. */
  pick(list: VideoList, by?: 'popup'): Promise<string>
  picked: Picked[]
  /** The addresses the engine was asked about. */
  asked: string[]
}

function asJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * The extension's worker and the app, joined the way a browser joins them: what one side sends
 * reaches the other as JSON. Made up is only the browser itself; ask is the video engine's.
 */
export function joinSides(
  address: string,
  ask: (url: string, extra?: { headers?: Record<string, string> }) => Promise<Asked>
): BothSides {
  const asked: string[] = []
  const picked: Picked[] = []
  let tabUrl = address
  let flow: VideoFlow | null = null

  const search = createTabSearch({
    up: async () => {},
    ask: (url, extra) => {
      asked.push(url)
      return ask(url, extra)
    },
    quality: () => 'best'
  })
  const peer: Peer = { id: 1, browser: 'chrome', send: (message) => flow?.app(asJson(message)) }
  const capture = createCapture({
    settings: () => defaultSettings('C:\\Downloads'),
    updateSettings: () => {},
    onSettingsChange: () => () => {},
    peers: () => [peer],
    addCaptured: async ({ url }) => {
      picked.push({ url })
      return { ok: true, id: 1 }
    },
    drop: async () => {},
    engineUp: () => true,
    stopCountdown: () => {},
    announce: () => {},
    refused: () => {},
    video: {
      find: search.find,
      addVideo: async (video) => {
        picked.push(video)
        return { ok: true, id: 2 }
      }
    }
  })

  const kept = new Map<string, unknown>()
  const media = createTabMedia({
    get: async (key) => kept.get(key),
    set: async (key, value) => void kept.set(key, asJson(value)),
    remove: async (key) => void kept.delete(key)
  })
  flow = createVideoFlow({
    link: {
      status: () => 'connected',
      rules: () => ({ capture: true, blockedTypes: [], minBytes: null, offSites: [] }),
      video: () => true,
      send: (message) => {
        capture.message(peer, asJson(message))
        return true
      }
    },
    media,
    cookiesFor: async () => [],
    loginSites: async () => [],
    userAgent: 'UA 1',
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout)
  })
  const { find, pick } = flow

  const seen = (url: string, frameId: number, type: string, mime: string): Promise<void> =>
    media.seen(TAB_ID, frameId, undefined, {
      url,
      type,
      statusCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: mime }]
    })
  return {
    media: {
      ...media,
      moved: (tabId, to) => {
        tabUrl = to
        return media.moved(tabId, to)
      }
    },
    stream: (url, frameId = 0) => seen(url, frameId, 'xmlhttprequest', 'application/x-mpegurl'),
    file: (url, frameId = 0) => seen(url, frameId, 'media', 'video/mp4'),
    find: (from, title = 'The page') => find({ id: TAB_ID, url: tabUrl, title }, from),
    async pick(list, by = TAB_ID) {
      if (!list.ok) throw new Error(`nothing to pick: ${list.message}`)
      const answer = await pick(list.askId, list.preferred, by)
      if (!answer.ok) throw new Error(`not picked: ${answer.message}`)
      return picked.at(-1)?.url ?? 'nothing'
    },
    picked,
    asked
  }
}
