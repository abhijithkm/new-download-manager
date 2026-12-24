import type { Overlay } from '../../src/extension/page/overlay'
import { createOverlay } from '../../src/extension/page/overlay'
import { isPlayer, playerAt } from '../../src/extension/page/players'
import { startVideoButton } from '../../src/extension/page/video-button'

// The overlay's root is closed, so a test cannot find it in the page either: every
// overlay the script makes is noted here.
const overlays = vi.hoisted(() => [] as Overlay[])

vi.mock('../../src/extension/page/overlay', async (original) => {
  const real = await original<typeof import('../../src/extension/page/overlay')>()
  return {
    ...real,
    createOverlay: (doc: Document): Overlay => {
      const made = real.createOverlay(doc)
      overlays.push(made)
      return made
    }
  }
})

type Message = { type: string } & Record<string, unknown>
type Replies = Record<string, (message: Message) => unknown>

const DOWNLOAD = 'Download video'
const PROTECTED = "Protected video, can't download"
const NO_ANSWER = 'Download Manager did not answer'
const SRC = 'https://a.test/clip.mp4'
const CHOICES = {
  ok: true,
  askId: 3,
  title: 'My clip',
  lines: ['1080p · MP4', '720p · MP4'],
  preferred: 1
}

const YES: Replies = { 'video-here': () => ({ button: true }) }

/** Everything the script listens to, so that one test's script is not still there in the next. */
let listening: { target: EventTarget; args: Parameters<EventTarget['addEventListener']> }[] = []

beforeEach(() => {
  vi.useFakeTimers()
  for (const target of [document, window]) {
    const add = target.addEventListener.bind(target)
    vi.spyOn(target, 'addEventListener').mockImplementation(
      (...args: Parameters<EventTarget['addEventListener']>) => {
        listening.push({ target, args })
        add(...args)
      }
    )
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  for (const { target, args } of listening) target.removeEventListener(...args)
  listening = []
  for (const made of overlays) made.root.host.remove()
  overlays.length = 0
  document.body.replaceChildren()
})

/** Starts the script and notes what it sends. A type without a reply is answered with nothing. */
function start(
  replies: Replies = YES,
  options: Parameters<typeof startVideoButton>[2] = { trusted: () => true }
): Message[] {
  const sent: Message[] = []
  startVideoButton(
    window,
    {
      send: (message) => {
        const m = message as Message
        sent.push(m)
        // Not caught: a reply that throws is a send that throws.
        const answer = replies[m.type]?.(m)
        return Promise.resolve(answer)
      }
    },
    options
  )
  return sent
}

interface Look {
  left?: number
  top?: number
  width?: number
  height?: number
  readyState?: number
  currentSrc?: string
  srcObject?: unknown
}

function boxOf({ left = 100, top = 100, width = 640, height = 360 }: Look): DOMRect {
  return new DOMRect(left, top, width, height)
}

function addVideo(look: Look = {}): HTMLVideoElement {
  const video = document.createElement('video')
  const give = (name: string, value: unknown): void => {
    Object.defineProperty(video, name, { value, writable: true })
  }
  give('getBoundingClientRect', () => boxOf(look))
  give('readyState', look.readyState ?? 1)
  give('currentSrc', look.currentSrc ?? SRC)
  give('srcObject', look.srcObject ?? null)
  document.body.append(video)
  return video
}

function fire(video: HTMLVideoElement, type: string): void {
  video.dispatchEvent(new Event(type))
}

/** A video whose first data has arrived. The script must be running already. */
function loadVideo(look: Look = {}): HTMLVideoElement {
  const video = addVideo(look)
  fire(video, 'loadedmetadata')
  return video
}

function pointer(type: string, x: number, y: number, on: EventTarget = document.body): void {
  on.dispatchEvent(
    new MouseEvent(type, { bubbles: true, composed: true, clientX: x, clientY: y, button: 0 })
  )
}

/** Lets time pass, and every answer arrive that came until then. */
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

async function moveTo(x: number, y: number, on?: EventTarget): Promise<void> {
  pointer('pointermove', x, y, on)
  // The pointer is looked at every 100 ms at most.
  await pass(100)
}

const root = (): ShadowRoot => overlays[0].root
const host = (): HTMLElement => root().host as HTMLElement
const button = (): HTMLButtonElement => root().querySelector('button')!
const rows = (): HTMLButtonElement[] => [...root().querySelectorAll('button')].slice(1)
const note = (): string | null => root().querySelector('[role="status"]')?.textContent ?? null
const listOpen = (): boolean => note() !== null || rows().length > 0

function shown(): boolean {
  if (overlays.length === 0) return false
  return host().isConnected && host().style.display !== 'none'
}

function click(on: HTMLElement): void {
  on.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true }))
}

const typesOf = (sent: Message[]): string[] => sent.map((message) => message.type)
const count = (sent: Message[], type: string): number =>
  typesOf(sent).filter((sentType) => sentType === type).length

/** The script, one player and the button over it. */
async function showButton(
  replies: Replies = {},
  look: Look = {},
  options?: Parameters<typeof startVideoButton>[2]
): Promise<{ sent: Message[]; video: HTMLVideoElement }> {
  const sent = start({ ...YES, ...replies }, options)
  const video = loadVideo(look)
  await moveTo(200, 200)
  expect(shown()).toBe(true)
  return { sent, video }
}

/** The same, and the button clicked. */
async function openList(replies: Replies, look: Look = {}): Promise<Message[]> {
  const { sent } = await showButton(replies, look)
  click(button())
  await pass(0)
  return sent
}

describe('which video gets the button', () => {
  it.each<[string, Look, boolean]>([
    ['one of the smallest size', { width: 200, height: 120 }, true],
    ['one that is too narrow', { width: 199, height: 360 }, false],
    ['one that is too low', { width: 640, height: 119 }, false],
    ['one that has loaded nothing', { readyState: 0 }, false],
    ['one that plays a file of the page', { srcObject: {} }, true]
  ])('%s', (_, look, expected) => {
    expect(isPlayer(addVideo(look))).toBe(expected)
  })

  it('not one that shows a camera or a call', () => {
    class MediaStream {}
    vi.stubGlobal('MediaStream', MediaStream)
    expect(isPlayer(addVideo({ srcObject: new MediaStream() }))).toBe(false)
  })

  it('finds the player under a point, the smallest one of several', () => {
    const big = addVideo()
    const small = addVideo({ left: 400, top: 200, width: 240, height: 135 })
    expect(playerAt([big, small], 450, 250)).toBe(small)
    expect(playerAt([small, big], 450, 250)).toBe(small)
    expect(playerAt([big, small], 150, 150)).toBe(big)
    expect(playerAt([big, small], 10, 10)).toBeNull()
    expect(playerAt([], 150, 150)).toBeNull()
  })
})

describe('the overlay', () => {
  const box = boxOf({})

  it('goes no nearer to the edge of the window than 8 px', () => {
    const overlay = createOverlay(document)
    overlay.showAt(new DOMRect(-200, -300, 1500, 900))
    expect(host().style.top).toBe('8px')
    expect(host().style.right).toBe('8px')
  })

  it('comes back when the page threw its element out', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box)
    host().remove()
    overlay.showAt(box)
    expect(host().parentNode).toBe(document.documentElement)
  })

  it('cannot be hidden or moved by a style sheet of the page', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box)
    for (const name of ['display', 'position', 'top', 'right', 'z-index']) {
      expect(host().style.getPropertyPriority(name)).toBe('important')
    }
    expect(host().style.position).toBe('fixed')
    expect(host().style.zIndex).toBe('2147483647')
  })

  it('has its style from a style sheet made in script, which no page can refuse', () => {
    createOverlay(document)
    expect(root().adoptedStyleSheets).toHaveLength(1)
    expect(root().adoptedStyleSheets[0].cssRules.length).toBeGreaterThan(5)
    expect(root().querySelector('style')).toBeNull()
  })

  it('has its style where the browser cannot make a style sheet in script', () => {
    vi.stubGlobal('CSSStyleSheet', undefined)
    createOverlay(document)
    expect(root().querySelector('style')?.textContent).toContain('button')
  })

  it.each(['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup'])(
    'keeps a %s from the page',
    (type) => {
      const overlay = createOverlay(document)
      overlay.showAt(box)
      const heard = vi.fn()
      document.addEventListener(type, heard)
      pointer(type, 700, 120, button())
      expect(heard).not.toHaveBeenCalled()
      pointer(type, 700, 120)
      expect(heard).toHaveBeenCalledTimes(1)
    }
  )

  // What a press does by itself is to take the focus: Space would then press the button.
  const pressTakesFocus = (on: EventTarget): boolean =>
    on.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true })
    )

  it('leaves the keyboard to the player when it is pressed', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box)
    overlay.setList({ title: 'My clip', lines: ['720p'], preferred: 0 })
    expect(pressTakesFocus(button())).toBe(false)
    expect(pressTakesFocus(rows()[0])).toBe(false)
    expect(pressTakesFocus(document.body)).toBe(true)
  })

  it('does so also while the button is switched off, and hears no press itself', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box)
    overlay.setButton(PROTECTED, false)
    const holder = button().parentElement!
    expect(getComputedStyle(button()).pointerEvents).toBe('none')
    expect(getComputedStyle(holder).pointerEvents).toBe('auto')
    expect(pressTakesFocus(holder)).toBe(false)
    overlay.setButton(DOWNLOAD, true)
    expect(getComputedStyle(button()).pointerEvents).toBe('auto')
  })

  it('knows its own events', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box)
    const owned: boolean[] = []
    document.addEventListener('pointermove', (event) => owned.push(overlay.owns(event)), true)
    pointer('pointermove', 700, 120, button())
    pointer('pointermove', 700, 120)
    expect(owned).toEqual([true, false])
  })
})

describe('showing the button', () => {
  it('puts it in the top right corner of the player under the pointer', async () => {
    await showButton()
    expect(button().textContent).toBe(DOWNLOAD)
    expect(button().disabled).toBe(false)
    expect(host().tagName).toBe('DIV')
    expect(host().parentNode).toBe(document.documentElement)
    expect(host().style.top).toBe('108px')
    expect(host().style.right).toBe('292px')
    expect(host().shadowRoot).toBeNull()
  })

  it.each<[string, () => unknown]>([
    ['says no', () => ({ button: false })],
    ['answers something else', () => ({ button: 'yes' })],
    ['answers nothing', () => undefined],
    ['cannot be reached', () => Promise.reject(new Error('gone'))],
    [
      'is gone after a reload of the extension',
      () => {
        throw new Error('Extension context invalidated.')
      }
    ]
  ])('shows nothing when the worker %s', async (_, reply) => {
    const sent = start({ 'video-here': reply })
    loadVideo()
    await moveTo(200, 200)
    expect(shown()).toBe(false)
    // Without the pointer moving nobody is asked again.
    const before = sent.length
    await pass(20000)
    expect(sent.length).toBe(before)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('takes it away when the worker says no later on', async () => {
    let allowed = true
    await showButton({ 'video-here': () => ({ button: allowed }) })
    allowed = false
    await pass(5000)
    await moveTo(210, 210)
    expect(shown()).toBe(false)
  })

  it.each<[string, () => Look]>([
    ['too small', () => ({ width: 100, height: 80 })],
    ['not loaded', () => ({ readyState: 0 })],
    [
      'a camera',
      () => {
        class MediaStream {}
        vi.stubGlobal('MediaStream', MediaStream)
        return { srcObject: new MediaStream() }
      }
    ]
  ])('says nothing to the worker about a video that is %s', async (_, look) => {
    const sent = start()
    loadVideo(look())
    await moveTo(110, 110)
    expect(sent).toEqual([])
    expect(overlays).toEqual([])
  })

  it('costs nothing in a page without a video', async () => {
    const sent = start()
    await moveTo(200, 200)
    expect(sent).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('tells the worker once that the document has a player', async () => {
    const sent = start()
    loadVideo()
    expect(sent).toEqual([{ type: 'video-here' }])
    await pass(6000)
    loadVideo({ left: 0, top: 500 })
    expect(sent).toEqual([{ type: 'video-here' }])
    expect(shown()).toBe(false)
  })

  it('tells it also when a video becomes a player later', async () => {
    const sent = start()
    const video = loadVideo({ width: 100, height: 80 })
    await moveTo(10, 10)
    expect(sent).toEqual([])
    video.getBoundingClientRect = () => boxOf({})
    await moveTo(11, 10)
    expect(sent).toEqual([{ type: 'video-here' }])
    expect(shown()).toBe(false)
  })

  it('asks the worker again when its answer is 5 seconds old', async () => {
    const { sent } = await showButton()
    expect(count(sent, 'video-here')).toBe(1)
    await moveTo(10, 10)
    await pass(2700)
    await moveTo(200, 200)
    expect(count(sent, 'video-here')).toBe(1)
    await pass(5000)
    await moveTo(210, 210)
    expect(count(sent, 'video-here')).toBe(2)
  })

  it('does not come back on an old yes before the worker said it again', async () => {
    let answer: () => unknown = () => ({ button: true })
    await showButton({ 'video-here': () => answer() })
    await moveTo(10, 10)
    await pass(5000)
    expect(shown()).toBe(false)
    let say: (value: unknown) => void = () => undefined
    answer = () => new Promise((resolve) => (say = resolve))
    await moveTo(200, 200)
    expect(shown()).toBe(false)
    say({ button: true })
    await pass(0)
    expect(shown()).toBe(true)
  })

  it('leaves alone a video it has heard nothing of', async () => {
    start()
    loadVideo({ left: 0, top: 500 })
    addVideo()
    await moveTo(200, 200)
    expect(shown()).toBe(false)
  })

  it('does not ask twice while the first answer is on its way', async () => {
    const sent = start({ 'video-here': () => new Promise(() => undefined) })
    loadVideo()
    for (let i = 0; i < 10; i++) await moveTo(200 + i, 200)
    expect(count(sent, 'video-here')).toBe(1)
    // An answer that never comes does not end it for good.
    await pass(5000)
    await moveTo(220, 200)
    expect(count(sent, 'video-here')).toBe(2)
  })

  it('does not show it when the pointer left before the answer came', async () => {
    let answer: (value: unknown) => void = () => undefined
    start({ 'video-here': () => new Promise((resolve) => (answer = resolve)) })
    loadVideo()
    await moveTo(200, 200)
    await moveTo(10, 10)
    answer({ button: true })
    await pass(0)
    expect(shown()).toBe(false)
  })

  it('looks at where the pointer stopped, also when it moved faster than it is looked at', async () => {
    start()
    loadVideo()
    await pass(0)
    pointer('pointermove', 10, 10)
    pointer('pointermove', 200, 200)
    expect(shown()).toBe(false)
    await pass(100)
    expect(shown()).toBe(true)
  })

  it('follows the player when the page scrolls or the window changes', async () => {
    const { video } = await showButton()
    video.getBoundingClientRect = () => boxOf({ top: 60 })
    document.dispatchEvent(new Event('scroll'))
    expect(host().style.top).toBe('68px')
    video.getBoundingClientRect = () => boxOf({ left: 60 })
    window.dispatchEvent(new Event('resize'))
    expect(host().style.right).toBe('332px')
  })

  it('goes over to the player the pointer is on', async () => {
    await showButton()
    loadVideo({ left: 400, top: 200, width: 240, height: 135 })
    await moveTo(450, 250)
    expect(host().style.top).toBe('208px')
    expect(overlays).toHaveLength(1)
  })

  it('stays away from a document that is no web page', async () => {
    const doc = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>',
      'image/svg+xml'
    )
    startVideoButton({ document: doc, addEventListener: () => undefined } as unknown as Window, {
      send: () => Promise.resolve({ button: true })
    })
    const video = loadVideo()
    doc.documentElement.firstElementChild!.append(video)
    fire(video, 'loadedmetadata')
    await pass(0)
    video.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 200, clientY: 200 })
    )
    await pass(100)
    expect(overlays).toEqual([])
    expect(doc.documentElement.childElementCount).toBe(1)
  })
})

describe('hiding the button', () => {
  it('goes 800 ms after the pointer left the player', async () => {
    await showButton()
    pointer('pointermove', 10, 10)
    await pass(799)
    expect(shown()).toBe(true)
    await pass(1)
    expect(shown()).toBe(false)
  })

  it('counts from the first moment away, not from the last move', async () => {
    await showButton()
    for (let i = 0; i < 7; i++) await moveTo(10 + i, 10)
    expect(shown()).toBe(true)
    await moveTo(20, 10)
    await moveTo(21, 10)
    expect(shown()).toBe(false)
  })

  it('stays when the pointer comes back, or goes onto the button', async () => {
    await showButton()
    await moveTo(10, 10)
    await moveTo(200, 200)
    await pass(2000)
    expect(shown()).toBe(true)
    await moveTo(10, 10)
    await moveTo(10, 10, button())
    await pass(2000)
    expect(shown()).toBe(true)
  })

  it('goes when the pointer left the window from the player', async () => {
    await showButton()
    pointer('pointerout', 200, 200)
    await pass(900)
    expect(shown()).toBe(false)
  })

  it('goes when the pointer went from the player onto a frame beside it', async () => {
    await showButton()
    // No pointermove: the frame has those for itself.
    pointer('pointerover', 800, 200)
    await pass(900)
    expect(shown()).toBe(false)
  })

  it('goes when the page scrolled the player away from the pointer', async () => {
    const { video } = await showButton()
    video.getBoundingClientRect = () => boxOf({ top: 500 })
    document.dispatchEvent(new Event('scroll'))
    await pass(900)
    expect(shown()).toBe(false)
  })

  it('goes at once when the player is gone from the page', async () => {
    const { video } = await showButton()
    video.remove()
    await moveTo(201, 201)
    expect(shown()).toBe(false)
  })
})

describe('a protected video', () => {
  it('switches the button off until the player gets something else', async () => {
    const { sent, video } = await showButton()
    fire(video, 'encrypted')
    fire(video, 'encrypted')
    expect(sent.slice(1)).toEqual([{ type: 'video-protected', on: true }])
    expect(button().textContent).toBe(PROTECTED)
    expect(button().disabled).toBe(true)
    click(button())
    await pass(0)
    expect(sent).toHaveLength(2)
    expect(listOpen()).toBe(false)
    fire(video, 'emptied')
    expect(sent.slice(2)).toEqual([{ type: 'video-protected', on: false }])
    expect(button().textContent).toBe(DOWNLOAD)
    expect(button().disabled).toBe(false)
  })

  it('counts until no player of the page is protected any more', async () => {
    const { sent, video } = await showButton()
    const other = loadVideo({ left: 0, top: 500 })
    fire(video, 'encrypted')
    fire(other, 'encrypted')
    sent.length = 0
    fire(video, 'emptied')
    expect(sent).toEqual([])
    fire(other, 'emptied')
    expect(sent).toEqual([{ type: 'video-protected', on: false }])
  })

  it('is not taken back when it was never said', async () => {
    const { sent, video } = await showButton()
    sent.length = 0
    fire(video, 'emptied')
    video.remove()
    loadVideo()
    await moveTo(201, 201)
    expect(sent).toEqual([])
  })

  // A page that takes its player out unloads it where the document hears nothing of it.
  it('is taken back when the player is gone and another one loads', async () => {
    const { sent, video } = await showButton()
    fire(video, 'encrypted')
    sent.length = 0
    video.remove()
    fire(video, 'emptied')
    expect(sent).toEqual([])
    loadVideo()
    expect(sent).toEqual([{ type: 'video-protected', on: false }])
    loadVideo()
    expect(sent).toHaveLength(1)
  })

  it('is taken back at the next look when the player is gone', async () => {
    const { sent, video } = await showButton()
    fire(video, 'encrypted')
    sent.length = 0
    await moveTo(201, 201)
    expect(sent).toEqual([])
    video.remove()
    await moveTo(202, 202)
    expect(sent).toEqual([{ type: 'video-protected', on: false }])
  })

  it('is not what an event says that the page made itself', async () => {
    let real = false
    const { sent, video } = await showButton({}, {}, { trusted: () => real })
    sent.length = 0
    fire(video, 'encrypted')
    expect(sent).toEqual([])
    expect(button().textContent).toBe(DOWNLOAD)
    real = true
    fire(video, 'encrypted')
    real = false
    fire(video, 'emptied')
    expect(sent).toEqual([{ type: 'video-protected', on: true }])
    expect(button().textContent).toBe(PROTECTED)
  })
})

describe('the list', () => {
  it.each<[string, string | null]>([
    [SRC, SRC],
    ['http://a.test/clip.mp4', 'http://a.test/clip.mp4'],
    ['blob:https://a.test/1', null],
    ['', null]
  ])('asks about the player that plays "%s"', async (currentSrc, src) => {
    const sent = await openList({ 'video-ask': () => new Promise(() => undefined) }, { currentSrc })
    expect(note()).toBe('Looking for video…')
    expect(sent.at(-1)).toEqual({ type: 'video-ask', src })
  })

  it('asks once for two quick clicks', async () => {
    const sent = await openList({ 'video-ask': () => new Promise(() => undefined) })
    click(button())
    expect(count(sent, 'video-ask')).toBe(1)
  })

  it('shows the title and a row for each quality', async () => {
    await openList({ 'video-ask': () => CHOICES })
    expect(root().textContent).toContain('My clip')
    expect(rows().map((row) => row.textContent)).toEqual(CHOICES.lines)
    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true'])
    expect(note()).toBeNull()
  })

  it('shows a title and a line as text, whatever they hold', async () => {
    const markup = '<img src=x onerror=alert(1)>'
    await openList({
      'video-ask': () => ({ ...CHOICES, title: markup, lines: [markup], preferred: 0 })
    })
    expect(root().querySelector('img')).toBeNull()
    expect(rows()[0].textContent).toBe(markup)
    expect(root().textContent).toContain(markup)
  })

  it('hands over the chosen row and closes when the download started', async () => {
    let answer: (value: unknown) => void = () => undefined
    const sent = await openList({
      'video-ask': () => CHOICES,
      'video-pick': () => new Promise((resolve) => (answer = resolve))
    })
    click(rows()[0])
    expect(note()).toBe('Starting…')
    expect(sent.at(-1)).toEqual({ type: 'video-pick', askId: 3, choice: 0 })
    answer({ ok: true, message: 'Download started' })
    await pass(0)
    expect(note()).toBe('Download started')
    await pass(1499)
    expect(note()).toBe('Download started')
    await pass(1)
    expect(listOpen()).toBe(false)
    expect(shown()).toBe(true)
  })

  it('says that the download started also when the answer has no words for it', async () => {
    await openList({ 'video-ask': () => CHOICES, 'video-pick': () => ({ ok: true }) })
    click(rows()[0])
    await pass(0)
    expect(note()).toBe('Download started')
    await pass(1500)
    expect(listOpen()).toBe(false)
  })

  it.each<[string, () => unknown, string]>([
    [
      'the reason it did not start',
      () => ({ ok: false, message: 'Server answered with a different file' }),
      'Server answered with a different file'
    ],
    ['an answer without a reason', () => ({ ok: false }), NO_ANSWER],
    ['no answer', () => undefined, NO_ANSWER],
    ['a worker that is gone', () => Promise.reject(new Error('gone')), NO_ANSWER]
  ])('keeps %s on the screen', async (_, reply, text) => {
    await openList({ 'video-ask': () => CHOICES, 'video-pick': reply })
    click(rows()[1])
    await pass(5000)
    expect(note()).toBe(text)
  })

  it('shows why there is no list, and the hint', async () => {
    const message = 'This video needs a login'
    const hint = 'Switch on "Use my login on this site" in the extension\'s popup and try again.'
    await openList({ 'video-ask': () => ({ ok: false, message, protected: false, hint }) })
    expect(note()).toBe(message)
    expect(root().textContent).toContain(hint)
    expect(button().disabled).toBe(false)
  })

  it('switches the button off when the app says the video is protected', async () => {
    await openList({
      'video-ask': () => ({ ok: false, message: PROTECTED, protected: true, hint: null })
    })
    expect(note()).toBe(PROTECTED)
    expect(button().textContent).toBe(PROTECTED)
    expect(button().disabled).toBe(true)
  })

  it.each<[string, () => unknown]>([
    ['nothing', () => undefined],
    ['a rejection', () => Promise.reject(new Error('gone'))],
    ['a list without its number', () => ({ ...CHOICES, askId: undefined })],
    ['lines that are no text', () => ({ ...CHOICES, lines: ['720p', { markup: true }] })],
    ['a reason that is no text', () => ({ ok: false, message: 7, protected: false, hint: null })]
  ])('says that nobody answered when the answer is %s', async (_, reply) => {
    await openList({ 'video-ask': reply })
    expect(note()).toBe(NO_ANSWER)
    expect(rows()).toEqual([])
  })

  it('can be asked for again after nobody answered', async () => {
    let answer: unknown = undefined
    const sent = await openList({ 'video-ask': () => answer })
    answer = CHOICES
    click(button())
    await pass(0)
    expect(count(sent, 'video-ask')).toBe(2)
    expect(rows()).toHaveLength(2)
  })

  it('closes on Escape and on a press on the page, not on one of its own', async () => {
    await openList({ 'video-ask': () => CHOICES })
    pointer('pointerdown', 700, 150, rows()[0])
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(rows()).toHaveLength(2)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(listOpen()).toBe(false)
    click(button())
    await pass(0)
    expect(rows()).toHaveLength(2)
    pointer('pointerdown', 200, 300)
    expect(listOpen()).toBe(false)
    expect(shown()).toBe(true)
  })

  it('keeps the press of Escape that closed it from the page, and no other', async () => {
    const heard: string[] = []
    // A page listens on the way down or on the way up, to the press or to its end.
    const hear = (event: Event): number => heard.push(event.type)
    const press = (type: string, more: KeyboardEventInit = {}): void => {
      document.body.dispatchEvent(
        new KeyboardEvent(type, { key: 'Escape', bubbles: true, composed: true, ...more })
      )
    }
    await openList({ 'video-ask': () => CHOICES })
    document.addEventListener('keydown', hear, true)
    document.addEventListener('keydown', hear)
    document.addEventListener('keyup', hear)
    press('keydown', { key: 'a' })
    expect(heard).toEqual(['keydown', 'keydown'])
    heard.length = 0
    press('keydown')
    expect(listOpen()).toBe(false)
    press('keydown', { repeat: true })
    press('keyup')
    expect(heard).toEqual([])
    press('keydown')
    press('keyup')
    expect(heard).toEqual(['keydown', 'keydown', 'keyup'])
  })

  it('stays open while the pointer is away', async () => {
    await openList({ 'video-ask': () => CHOICES })
    await moveTo(10, 10)
    await pass(2000)
    expect(shown()).toBe(true)
    expect(rows()).toHaveLength(2)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await pass(800)
    expect(shown()).toBe(false)
  })

  it('leaves the button 800 ms when it closed under the pointer, outside the player', async () => {
    await openList({
      'video-ask': () => CHOICES,
      'video-pick': () => ({ ok: true, message: 'Download started' })
    })
    await moveTo(600, 480, rows()[1])
    click(rows()[1])
    await pass(1500)
    expect(listOpen()).toBe(false)
    await pass(799)
    expect(shown()).toBe(true)
    await pass(1)
    expect(shown()).toBe(false)
  })

  it('takes no notice of an answer that comes after it was closed', async () => {
    const answers: ((value: unknown) => void)[] = []
    await openList({ 'video-ask': () => new Promise((resolve) => answers.push(resolve)) })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    answers[0](CHOICES)
    await pass(0)
    expect(listOpen()).toBe(false)
    click(button())
    await pass(0)
    expect(note()).toBe('Looking for video…')
    answers[1](CHOICES)
    await pass(0)
    expect(rows()).toHaveLength(2)
  })

  it('stays with its player when the pointer goes onto another one', async () => {
    await openList({ 'video-ask': () => CHOICES })
    loadVideo({ left: 100, top: 500, width: 320, height: 180 })
    await moveTo(200, 550)
    expect(host().style.top).toBe('108px')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(host().style.top).toBe('508px')
  })

  it('goes with its player', async () => {
    const { video } = await showButton({ 'video-ask': () => CHOICES })
    click(button())
    await pass(0)
    video.remove()
    await moveTo(201, 201)
    expect(shown()).toBe(false)
    expect(listOpen()).toBe(false)
  })
})

describe("the owner's click", () => {
  it('is the only one that asks for the list', async () => {
    const { sent } = await showButton({ 'video-ask': () => CHOICES }, {}, {})
    click(button())
    await pass(0)
    expect(typesOf(sent)).toEqual(['video-here'])
    expect(listOpen()).toBe(false)
  })

  it('is the only one that starts a download', async () => {
    let owner = true
    const { sent } = await showButton({ 'video-ask': () => CHOICES }, {}, { trusted: () => owner })
    click(button())
    await pass(0)
    owner = false
    click(rows()[0])
    await pass(0)
    expect(count(sent, 'video-pick')).toBe(0)
    expect(rows()).toHaveLength(2)
  })

  it('does not reach the page', async () => {
    await showButton()
    const heard = vi.fn()
    document.addEventListener('click', heard)
    click(button())
    expect(heard).not.toHaveBeenCalled()
  })
})
