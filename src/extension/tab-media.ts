import { mediaIn, mediaKey, type MediaFound, type ResponseLike } from './media'

/** One stream or file a tab has been answered. */
export interface MediaNote extends MediaFound {
  frameId: number
  /** The origin that asked for it, when that is a web origin. */
  initiator: string | null
  /**
   * How many of the tab's changes came before it was last seen. Where only the part after the "?"
   * changes from one video to the next, one with a lower number is likely another video's.
   */
  after: number
}

/** What is known about one tab. */
export interface TabState {
  /** The tab's address as last seen. */
  address: string | null
  /** How often the address changed on this page in a way that can mean another video. */
  changes: number
  /** The streams among them stand in the order of their numbers, the lowest first. */
  notes: MediaNote[]
  /** Frames that hold a player, by frame number, with their addresses. */
  players: Record<string, string>
  /** Frames whose player shows protected video. */
  protectedFrames: number[]
}

/** Where the notes are kept: the browser's session storage. */
export interface TabStore {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
}

/** The worker's memory of the media in each tab. No call rejects. */
export interface TabMedia {
  /** A response in a tab. */
  seen(
    tabId: number,
    frameId: number,
    initiator: string | undefined,
    response: ResponseLike
  ): Promise<void>
  /** A new page was loaded in the tab. */
  loaded(tabId: number, address: string): Promise<void>
  /** The tab's address changed without a load. */
  moved(tabId: number, address: string): Promise<void>
  closed(tabId: number): Promise<void>
  /** A frame says it holds a player. */
  player(tabId: number, frameId: number, address: string | null): Promise<void>
  protectedPlayer(tabId: number, frameId: number, on: boolean): Promise<void>
  /** A copy of what is known about the tab. */
  read(tabId: number): Promise<TabState>
}

export const MAX_STREAMS = 8
export const MAX_FILES = 12
export const MAX_PLAYERS = 10

const WEB = /^https?:\/\//

function emptyTab(): TabState {
  return { address: null, changes: 0, notes: [], players: {}, protectedFrames: [] }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A tab's state as it was stored: an older version of the extension kept no numbers. */
type StoredState = Omit<TabState, 'changes' | 'notes'> & {
  changes?: number
  notes: Array<Omit<MediaNote, 'after'> & { after?: number }>
}

/** Whether what the store gave has the shape of a tab's state. */
function isStoredState(value: unknown): value is StoredState {
  if (!isObject(value)) return false
  const { address, notes, players, protectedFrames } = value
  return (
    (address === null || typeof address === 'string') &&
    Array.isArray(notes) &&
    notes.every((note) => isObject(note) && typeof note.url === 'string') &&
    isObject(players) &&
    Array.isArray(protectedFrames)
  )
}

/** A tab's state out of what the store gave; an empty one when it is none. */
function tabStateOf(kept: unknown): TabState {
  if (!isStoredState(kept)) return emptyTab()
  const { changes = 0, notes, ...rest } = structuredClone(kept)
  return { ...rest, changes, notes: notes.map((note) => ({ ...note, after: note.after ?? 0 })) }
}

function withoutHash(address: string): string {
  return address.split('#')[0]
}

/** The origin and the path: what makes an address another page without a load. */
function pageOf(address: string): string {
  try {
    const { origin, pathname } = new URL(address)
    return origin + pathname
  } catch {
    return address
  }
}

/**
 * Whether a change of address on the same page can mean another video. After the "#" stands a place
 * in the page as a rule; a page made by a script names there what it shows, as "#/clip/2" or "#!2".
 */
function maybeAnotherVideo(from: string | null, to: string): boolean {
  return from === null || withoutHash(from) !== withoutHash(to) || /^[^#]*#[/!]/.test(to)
}

function sameNote(a: MediaNote, b: MediaNote): boolean {
  return (
    a.kind === b.kind &&
    a.url === b.url &&
    a.mime === b.mime &&
    a.totalBytes === b.totalBytes &&
    a.frameId === b.frameId &&
    a.initiator === b.initiator &&
    a.after === b.after
  )
}

/**
 * The stream that gives its place to a new one: the oldest from before the last change. The first
 * of each number goes only when nothing else is left: the video can still be the same, and then
 * that can be its main list. undefined: none gives way.
 */
function givesWay(streams: MediaNote[], changes: number): MediaNote | undefined {
  const before = streams.filter((note) => note.after < changes)
  const isFirst = (note: MediaNote): boolean =>
    before.find((other) => other.after === note.after) === note
  return before.find((note) => !isFirst(note)) ?? before[0]
}

/** Notes one stream or file with the present number. false: the state is as it was. */
function addNote(state: TabState, seen: Omit<MediaNote, 'after'>): boolean {
  const note: MediaNote = { ...seen, after: state.changes }
  const key = mediaKey(note)
  const at = state.notes.findIndex((other) => mediaKey(other) === key)
  const known = at < 0 ? null : state.notes[at]
  // A stream from before that is seen again takes its turn among the new ones, see below.
  if (known !== null && (known.after === note.after || note.kind === 'file')) {
    if (sameNote(known, note)) return false
    state.notes[at] = note
    return true
  }
  if (known !== null) state.notes.splice(at, 1)
  const ofKind = state.notes.filter((other) => other.kind === note.kind)
  if (ofKind.length >= (note.kind === 'stream' ? MAX_STREAMS : MAX_FILES)) {
    // Of the present streams the first stay: a stream's main list is asked for first. Of the files
    // the newest stay.
    const goes = note.kind === 'stream' ? givesWay(ofKind, state.changes) : ofKind[0]
    if (goes === undefined) return false
    state.notes.splice(state.notes.indexOf(goes), 1)
  }
  state.notes.push(note)
  return true
}

/** Takes on a new address; of the notes only those keep() picks stay. false: nothing differs. */
function startOver(state: TabState, address: string, keep: (note: MediaNote) => boolean): boolean {
  const notes = state.notes.filter(keep).map((note) => ({ ...note, after: 0 }))
  const changed =
    state.address !== address ||
    state.changes > 0 ||
    notes.length !== state.notes.length ||
    Object.keys(state.players).length > 0 ||
    state.protectedFrames.length > 0
  Object.assign(state, { ...emptyTab(), address, notes })
  return changed
}

export function createTabMedia(store: TabStore): TabMedia {
  const tabs = new Map<number, TabState>()
  /** The last call of each tab that is still under way. */
  const queues = new Map<number, Promise<unknown>>()
  const keyOf = (tabId: number): string => `tab:${tabId}`

  /** Runs job after the tab's earlier calls. A job must not reject. */
  function inTurn<T>(tabId: number, job: () => Promise<T>): Promise<T> {
    const result = (queues.get(tabId) ?? Promise.resolve()).then(job)
    queues.set(tabId, result)
    void result.then(() => {
      if (queues.get(tabId) === result) queues.delete(tabId)
    })
    return result
  }

  async function stateOf(tabId: number): Promise<TabState> {
    let state = tabs.get(tabId)
    if (state) return state
    let kept: unknown
    try {
      kept = await store.get(keyOf(tabId))
    } catch {
      // The tab counts as empty.
    }
    state = tabStateOf(kept)
    tabs.set(tabId, state)
    return state
  }

  /** edit changes the tab's state in place and says whether it did; only then is it written. */
  function change(tabId: number, edit: (state: TabState) => boolean): Promise<void> {
    return inTurn(tabId, async () => {
      const state = await stateOf(tabId)
      if (!edit(state)) return
      try {
        await store.set(keyOf(tabId), structuredClone(state))
      } catch {
        // The state stays in memory.
      }
    })
  }

  return {
    seen(tabId, frameId, initiator, response) {
      if (tabId < 0) return Promise.resolve()
      // The worker hears of every answer: one that is no media costs nothing more than this.
      const found = mediaIn(response)
      if (found === null) return Promise.resolve()
      const asker = initiator !== undefined && WEB.test(initiator) ? initiator : null
      return change(tabId, (state) => addNote(state, { ...found, frameId, initiator: asker }))
    },

    loaded(tabId, address) {
      // A tab that shows a video file by itself was answered that file just before.
      return change(tabId, (state) =>
        startOver(state, address, (note) => withoutHash(note.url) === withoutHash(address))
      )
    },

    moved(tabId, address) {
      return change(tabId, (state) => {
        if (state.address !== null && pageOf(state.address) !== pageOf(address)) {
          return startOver(state, address, () => false)
        }
        if (state.address === address) return false
        if (maybeAnotherVideo(state.address, address)) state.changes++
        state.address = address
        return true
      })
    },

    closed(tabId) {
      return inTurn(tabId, async () => {
        // Empty in memory first: should the removal fail, the old notes are not read back.
        tabs.set(tabId, emptyTab())
        try {
          await store.remove(keyOf(tabId))
          tabs.delete(tabId)
        } catch {
          // The empty state stays in memory.
        }
      })
    },

    player(tabId, frameId, address) {
      if (address === null || !WEB.test(address)) return Promise.resolve()
      return change(tabId, (state) => {
        const known = state.players[frameId]
        if (known === address) return false
        if (known === undefined && Object.keys(state.players).length >= MAX_PLAYERS) return false
        state.players[frameId] = address
        return true
      })
    },

    protectedPlayer(tabId, frameId, on) {
      return change(tabId, (state) => {
        if (state.protectedFrames.includes(frameId) === on) return false
        state.protectedFrames = on
          ? [...state.protectedFrames, frameId]
          : state.protectedFrames.filter((other) => other !== frameId)
        return true
      })
    },

    read(tabId) {
      return inTurn(tabId, async () => structuredClone(await stateOf(tabId)))
    }
  }
}
