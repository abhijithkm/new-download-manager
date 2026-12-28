import type { Overlay } from '../../src/extension/page/overlay'
import { createOverlay, PLACES } from '../../src/extension/page/overlay'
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
      layOut(made)
      overlays.push(made)
      return made
    }
  }
})

/** jsdom has no layout: the button is 130 by 30, at the place its overlay was given. */
function layOut({ root }: Overlay): void {
  const { style } = root.host as HTMLElement
  root.querySelector('button')!.getBoundingClientRect = () => {
    const left = style.left.endsWith('px')
      ? parseFloat(style.left)
      : window.innerWidth - parseFloat(style.right) - 130
    return new DOMRect(left, parseFloat(style.top), 130, 30)
  }
}

type Message = { type: string } & Record<string, unknown>
type Replies = Record<string, (message: Message) => unknown>

const DOWNLOAD = 'Download video'
const PROTECTED = "Protected video, can't download"
const NO_ANSWER = 'Otter Download Manager did not answer'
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

/** What a test put over the videos of the page, the topmost last. */
let things: Element[] = []

/** Where such a thing takes the pointer, when that is not its own box: a ::before or ::after reaches further. */
const reaches = new WeakMap<Element, DOMRect>()

/** jsdom has no elementsFromPoint. As the browser's: the topmost first, and nothing outside the window. */
function elementsAt(x: number, y: number): Element[] {
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return []
  const under = (element: Element): boolean => {
    const box = reaches.get(element) ?? element.getBoundingClientRect()
    return x >= box.left && x < box.right && y >= box.top && y < box.bottom
  }
  const own = shown() && under(button()) ? [host()] : []
  const videos = [...document.querySelectorAll('video')].reverse()
  const page = [document.body, document.documentElement]
  return [...own, ...things.toReversed().filter(under), ...videos.filter(under), ...page]
}

beforeEach(() => {
  things = []
  document.elementsFromPoint = elementsAt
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
  /** What the browser says when it is asked. Left out, it cannot be asked: jsdom has no such thing. */
  visible?: boolean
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
  if (look.visible !== undefined) give('checkVisibility', () => look.visible)
  document.body.append(video)
  return video
}

/** Puts an element over the videos: over the top right place, when nothing else is said. */
function put(html: string, look: Look = {}): HTMLElement {
  const holder = document.createElement('div')
  holder.innerHTML = html
  const element = holder.firstElementChild as HTMLElement
  const box = boxOf({ left: 700, top: 100, width: 40, height: 40, ...look })
  element.getBoundingClientRect = () => box
  document.body.append(element)
  things.push(element)
  return element
}

/** Takes such an element away again. */
function take(element: Element): void {
  element.remove()
  things = things.filter((thing) => thing !== element)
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

/** Where the button is: its edge of the player, and how far down in the window. */
function spot(): string | null {
  if (!shown()) return null
  const { left, right, top } = host().style
  // The edge that does not count is off, or both would stretch the element.
  expect([left, right].filter((value) => value === 'auto')).toHaveLength(1)
  return `${left === 'auto' ? 'right' : 'left'} ${top}`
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

  it.each([true, false])('one the page shows, as the browser says: %s', (visible) => {
    const video = addVideo()
    const checkVisibility = vi.fn(() => visible)
    video.checkVisibility = checkVisibility
    expect(playerAt([video], 200, 200)).toBe(visible ? video : null)
    // A hidden one is a player all the same: the page can draw its picture on a canvas.
    expect(isPlayer(video)).toBe(true)
    expect(checkVisibility).toHaveBeenCalledWith({
      opacityProperty: true,
      visibilityProperty: true
    })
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

  it('has four places, 8 px inside the player or a third of its height down', () => {
    const overlay = createOverlay(document)
    const spots = PLACES.map((place) => {
      overlay.showAt(box, place)
      const { left, right, top } = host().style
      return { left, right, top }
    })
    expect(spots).toEqual([
      { left: 'auto', right: '292px', top: '108px' },
      { left: '108px', right: 'auto', top: '108px' },
      { left: 'auto', right: '292px', top: '220px' },
      { left: '108px', right: 'auto', top: '220px' }
    ])
  })

  it('goes no nearer to the edge of the window than 8 px', () => {
    const overlay = createOverlay(document)
    const wide = new DOMRect(-200, -300, 1500, 900)
    overlay.showAt(wide, PLACES[0])
    expect(host().style.top).toBe('8px')
    expect(host().style.right).toBe('8px')
    overlay.showAt(wide, PLACES[3])
    expect(host().style.top).toBe('8px')
    expect(host().style.left).toBe('8px')
  })

  it("opens its list under the button's outer edge, in the room the window has there", () => {
    const overlay = createOverlay(document)
    overlay.setList({ title: 'My clip', lines: ['720p'], preferred: 0 })
    const frame = button().parentElement!.parentElement!
    const list = frame.lastElementChild!
    const layoutAt = (index: number): string[] => {
      overlay.showAt(box, PLACES[index])
      const { alignItems, maxHeight } = frame.style
      // What the height of the window is made less by.
      const [less] = /[\d.]+px/.exec(maxHeight)!
      return [alignItems, frame.style.getPropertyValue('--room'), less]
    }
    // The window is 1024 wide; 8 px stay free at its other edge.
    expect(layoutAt(0)).toEqual(['flex-end', '724px', '116px'])
    expect(layoutAt(1)).toEqual(['flex-start', '908px', '116px'])
    expect(layoutAt(2)).toEqual(['flex-end', '724px', '228px'])
    expect(layoutAt(3)).toEqual(['flex-start', '908px', '228px'])
    expect(getComputedStyle(list).overflowY).toBe('auto')
  })

  it('comes back when the page threw its element out', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box, PLACES[0])
    host().remove()
    overlay.showAt(box, PLACES[0])
    expect(host().parentNode).toBe(document.documentElement)
  })

  it('cannot be hidden or moved by a style sheet of the page', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box, PLACES[0])
    for (const name of ['display', 'position', 'top', 'right', 'left', 'z-index']) {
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
      overlay.showAt(box, PLACES[0])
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
    overlay.showAt(box, PLACES[0])
    overlay.setList({ title: 'My clip', lines: ['720p'], preferred: 0 })
    expect(pressTakesFocus(button())).toBe(false)
    expect(pressTakesFocus(rows()[0])).toBe(false)
    expect(pressTakesFocus(document.body)).toBe(true)
  })

  it('does so also while the button is switched off, and hears no press itself', () => {
    const overlay = createOverlay(document)
    overlay.showAt(box, PLACES[0])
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
    overlay.showAt(box, PLACES[0])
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

  it('tells the worker of a video the page hides, and shows no button over it', async () => {
    const sent = start()
    loadVideo({ visible: false })
    expect(sent).toEqual([{ type: 'video-here' }])
    await moveTo(200, 200)
    await pass(6000)
    await moveTo(210, 210)
    expect(sent).toEqual([{ type: 'video-here' }])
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

describe("keeping off the page's own controls", () => {
  const TOP_RIGHT = 'right 108px'
  const TOP_LEFT = 'left 108px'
  const THIRD_RIGHT = 'right 220px'
  const THIRD_LEFT = 'left 220px'
  /** Over each of the four places, in their order. */
  const OVER: Look[] = [{}, { left: 100 }, { left: 700, top: 210 }, { left: 100, top: 210 }]

  /** The script and a player with the pointer on it, whether a button shows or not. */
  async function hover(look: Look = {}): Promise<HTMLVideoElement> {
    start()
    const video = loadVideo(look)
    await moveTo(400, 300)
    return video
  }

  it.each([
    '<a href="/login">Sign in</a>',
    '<svg><a href="/login"></a></svg>',
    '<button>Sign in</button>',
    '<input>',
    '<select></select>',
    '<textarea></textarea>',
    '<label>Dark</label>',
    '<summary>More</summary>',
    '<div role="button"></div>',
    '<div role="link"></div>',
    '<div role="menuitem"></div>',
    '<div role="tab"></div>',
    '<div role="checkbox"></div>',
    '<div role="switch"></div>',
    '<div contenteditable></div>',
    '<iframe></iframe>',
    '<a href="/login"><b><i>Sign in</i></b></a>'
  ])('leaves its first place to %s', async (html) => {
    const outer = put(html)
    // The browser names the innermost element.
    let inner: Element = outer
    while (inner.firstElementChild) inner = inner.firstElementChild
    const box = outer.getBoundingClientRect()
    inner.getBoundingClientRect = () => box
    things = [inner]
    await hover()
    expect(spot()).toBe(TOP_LEFT)
  })

  it.each([
    '<div>Words</div>',
    '<a>No address</a>',
    '<div role="img"></div>',
    '<div contenteditable="false"></div>'
  ])('does not mind %s', async (html) => {
    put(html)
    await hover()
    expect(spot()).toBe(TOP_RIGHT)
  })

  it('sees a small control between its corners', async () => {
    put('<button></button>', { left: 692, top: 112, width: 24, height: 24 })
    await hover()
    expect(spot()).toBe(TOP_LEFT)
  })

  it('sees a control inside a web component, and one that holds what is put into it', async () => {
    const component = put('<site-menu><span>Sign in</span></site-menu>')
    const inside = component.attachShadow({ mode: 'open' })
    inside.innerHTML = '<nav><button><slot></slot></button></nav>'
    inside.elementsFromPoint = () => [component, inside.querySelector('button')!, component]
    await hover()
    expect(spot()).toBe(TOP_LEFT)
    things = [component.firstElementChild!]
    things[0].getBoundingClientRect = () => component.getBoundingClientRect()
    await moveTo(10, 10)
    await pass(1000)
    expect(spot()).toBeNull()
    await moveTo(400, 300)
    expect(spot()).toBe(TOP_LEFT)
  })

  it('sees that a web component is a control itself, whatever it is made of', async () => {
    const component = put('<site-button role="button"></site-button>')
    const inside = component.attachShadow({ mode: 'open' })
    inside.innerHTML = '<span>Sign in</span>'
    inside.elementsFromPoint = () => [inside.firstElementChild!, component]
    await hover()
    expect(spot()).toBe(TOP_LEFT)
  })

  it('does not mind a link that lies under the player, where no click reaches it', async () => {
    const video = await hover()
    const link = put('<a href="/more">More</a>')
    document.elementsFromPoint = () => [video, link, document.body, document.documentElement]
    await moveTo(401, 300)
    expect(spot()).toBe(TOP_RIGHT)
  })

  it('does not mind a link around the whole player', async () => {
    const link = put('<a href="/film"></a>', { left: 100, top: 100, width: 640, height: 20 })
    const badge = put('<span>4K</span>')
    link.append(badge)
    // The picture lies over its own link, and the badge over the picture.
    things = [badge]
    start()
    const video = addVideo()
    link.append(video)
    fire(video, 'loadedmetadata')
    await moveTo(400, 300)
    expect(spot()).toBe(TOP_RIGHT)
    // Nor when the picture itself, by which the link has every click, is under something else.
    put('<iframe></iframe>', { left: 100, top: 150, width: 640, height: 310 })
    await moveTo(401, 300)
    expect(spot()).toBe(TOP_RIGHT)
  })

  it('does not mind a sheet that catches every click on the player', async () => {
    const sheet = put('<div role="button"></div>', { left: 100, top: 120, width: 640, height: 200 })
    await hover()
    expect(spot()).toBe(TOP_RIGHT)
    // What the browser names can be inside a link that has no size of its own.
    take(sheet)
    const link = put('<a href="/film"><div></div></a>', { width: 0, height: 0 })
    link.firstElementChild!.getBoundingClientRect = () => boxOf({})
    things = [link.firstElementChild!]
    await moveTo(401, 300)
    expect(spot()).toBe(TOP_RIGHT)
    // Another control over the sheet is one all the same.
    put('<button>Cast</button>')
    await moveTo(402, 300)
    expect(spot()).toBe(TOP_LEFT)
  })

  it('does not mind a frame over the whole player, as adverts use, but a small one on it', async () => {
    put('<iframe></iframe>', { left: 100, top: 100, width: 640, height: 360 })
    await hover()
    expect(spot()).toBe(TOP_RIGHT)
    put('<iframe></iframe>')
    await moveTo(401, 300)
    expect(spot()).toBe(TOP_LEFT)
  })

  it('minds a frame over less than half of the player, however many clicks it catches', async () => {
    put('<iframe></iframe>', { left: 100, top: 100, width: 640, height: 170 })
    await hover()
    expect(shown()).toBe(false)
  })

  it('does mind a title bar along the whole top edge', async () => {
    put('<a href="/film"></a>', { left: 100, top: 100, width: 640, height: 44 })
    await hover()
    expect(spot()).toBe(THIRD_RIGHT)
  })

  it.each([
    ['a link with ::after', '<a href="/film">Film</a>', { left: 110, top: 470, width: 80 }],
    ['a play button with ::before', '<button>Play</button>', { left: 400, top: 260 }]
  ])('does not mind a sheet that is only a part of %s', async (_, html, look) => {
    // Its own box is small, and all that the browser tells the size of.
    reaches.set(put(html, look), boxOf({}))
    await hover()
    expect(spot()).toBe(TOP_RIGHT)
    put('<button>Cast</button>')
    await moveTo(401, 300)
    expect(spot()).toBe(TOP_LEFT)
  })

  it.each([2, 3])('does not mind a sheet of %d controls side by side', async (parts) => {
    const width = 640 / parts
    for (let i = 0; i < parts; i++) {
      const part = put('<button><i></i></button>', { left: 100 + i * width, width, height: 360 })
      // The browser names the sign in it.
      const sign = part.firstElementChild!
      sign.getBoundingClientRect = () => part.getBoundingClientRect()
      things[i] = sign
    }
    await hover()
    expect(spot()).toBe(TOP_RIGHT)
    put('<button>Cast</button>')
    await moveTo(401, 300)
    expect(spot()).toBe(TOP_LEFT)
  })

  it('takes a control for a sheet from a third of the player on', async () => {
    // Nine points are looked at, three by three. This one lies over two of them.
    const bar = put('<button></button>', { left: 340, top: 100, width: 400, height: 100 })
    await hover()
    expect(spot()).toBe(TOP_LEFT)
    take(bar)
    put('<button></button>', { left: 100, top: 100, width: 640, height: 100 })
    await moveTo(10, 10)
    await pass(1000)
    await moveTo(400, 300)
    expect(spot()).toBe(TOP_RIGHT)
  })

  it.each<[string, Look, [number, number], string]>([
    ['below it', { top: 600, height: 600 }, [400, 700], 'right 608px'],
    ['above it', { top: -240, height: 600 }, [400, 300], 'right 8px'],
    ['right of it', { left: 640 }, [800, 300], TOP_RIGHT],
    ['left of it', { left: -250 }, [300, 300], TOP_RIGHT]
  ])('knows a sheet also when much of the player is outside the window, %s', async (...row) => {
    const [, look, at, expected] = row
    // It takes three of the nine points, all along the direction in which the player goes on.
    const along = look.left === undefined ? { left: 452, width: 288 } : { height: 162 }
    put('<button></button>', { left: 100, top: 100, width: 640, height: 360, ...look, ...along })
    await hover(look)
    await moveTo(...at)
    expect(spot()).toBe(expected)
  })

  it('looks for a sheet only when a control is in the way, and once in a look', async () => {
    const look = vi.fn(elementsAt)
    document.elementsFromPoint = look
    /** The middle of the player is one of the nine points, and in none of the places. */
    const middle = (): number => look.mock.calls.filter(([x, y]) => x === 420 && y === 280).length
    await hover()
    expect(spot()).toBe(TOP_RIGHT)
    expect(middle()).toBe(0)
    for (const over of OVER) put('<button></button>', over)
    await moveTo(401, 300)
    expect(shown()).toBe(false)
    expect(middle()).toBe(1)
  })

  it.each([
    [650, 120, TOP_LEFT],
    // 8 px beside the button, and a little more.
    [594, 146, TOP_LEFT],
    [593, 120, TOP_RIGHT],
    [650, 147, TOP_RIGHT]
  ])('does not appear under the pointer: at %d, %d', async (x, y, expected) => {
    start()
    loadVideo()
    await moveTo(x, y)
    expect(spot()).toBe(expected)
  })

  it('does not appear under it in another place or on another player either', async () => {
    await hover()
    put('<button></button>')
    await moveTo(120, 120)
    expect(spot()).toBe(THIRD_RIGHT)
    loadVideo({ left: 400, top: 300, width: 240, height: 135 })
    await moveTo(600, 315)
    expect(spot()).toBe('left 308px')
  })

  it('stays when the pointer comes to it, and when its list closes under the pointer', async () => {
    await showButton({ 'video-ask': () => CHOICES })
    await moveTo(735, 120)
    expect(spot()).toBe(TOP_RIGHT)
    await moveTo(700, 120, button())
    click(button())
    await pass(200)
    expect(rows()).toHaveLength(2)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await pass(200)
    expect(listOpen()).toBe(false)
    expect(spot()).toBe(TOP_RIGHT)
  })

  it('takes the first free place', async () => {
    const seen: (string | null)[] = []
    await hover()
    for (const over of OVER) {
      seen.push(spot())
      put('<button></button>', over)
      await moveTo(400 + seen.length, 300)
    }
    expect(seen).toEqual([TOP_RIGHT, TOP_LEFT, THIRD_RIGHT, THIRD_LEFT])
    expect(spot()).toBeNull()
  })

  it('shows as soon as a place is free again', async () => {
    const taken = OVER.map((over) => put('<button></button>', over))
    await hover()
    expect(shown()).toBe(false)
    take(taken[2])
    await moveTo(401, 300)
    expect(spot()).toBe(THIRD_RIGHT)
  })

  it('stays where it is as long as that place is free', async () => {
    const link = put('<a href="/login">Sign in</a>')
    await hover()
    take(link)
    await moveTo(401, 300)
    expect(spot()).toBe(TOP_LEFT)
    put('<button></button>', { left: 100 })
    await moveTo(402, 300)
    expect(spot()).toBe(TOP_RIGHT)
  })

  it('begins with the first place when it comes again, and on another player', async () => {
    const link = put('<a href="/login">Sign in</a>')
    await hover()
    take(link)
    loadVideo({ left: 100, top: 500, width: 320, height: 180 })
    await moveTo(200, 550)
    expect(spot()).toBe('right 508px')
    await moveTo(10, 10)
    await pass(1000)
    expect(shown()).toBe(false)
    await moveTo(400, 300)
    expect(spot()).toBe(TOP_RIGHT)
  })

  it('takes no place outside the window', async () => {
    // A third of its height down is below the window, which is 768 high.
    for (const over of OVER.slice(0, 2)) put('<button></button>', { ...over, top: 600 })
    await hover({ top: 600, height: 600 })
    await moveTo(400, 700)
    expect(shown()).toBe(false)
    things = []
    await moveTo(401, 700)
    expect(spot()).toBe('right 608px')
  })

  it('stays under the pointer that is on it', async () => {
    await hover()
    put('<button></button>')
    await moveTo(700, 120, button())
    await moveTo(701, 120, button())
    expect(spot()).toBe(TOP_RIGHT)
    await moveTo(400, 300)
    expect(spot()).toBe(TOP_LEFT)
  })

  it('keeps its place while its list is open, and leaves when that closed', async () => {
    const link = put('<a href="/login">Sign in</a>')
    const { video } = await showButton({ 'video-ask': () => CHOICES })
    click(button())
    await pass(0)
    take(link)
    put('<button></button>', { left: 100 })
    await moveTo(400, 300)
    expect(spot()).toBe(TOP_LEFT)
    // It goes with its player all the same.
    video.getBoundingClientRect = () => boxOf({ left: 90, top: 90 })
    document.dispatchEvent(new Event('scroll'))
    await pass(200)
    expect(spot()).toBe('left 98px')
    expect(rows()).toHaveLength(2)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(spot()).toBe('right 98px')
  })

  it('looks every 100 ms at most', async () => {
    const looks = new Set<number>()
    document.elementsFromPoint = (x, y) => {
      looks.add(performance.now())
      return elementsAt(x, y)
    }
    // The answers come between two looks, and each brings one of its own.
    start({
      'video-here': () => new Promise((done) => setTimeout(done, 30, { button: true }))
    })
    loadVideo()
    for (let i = 0; i < 1200; i++) {
      pointer('pointermove', 400 + (i % 9), 300)
      await pass(10)
    }
    // And a single move, with the answer after it.
    await pass(6000)
    pointer('pointermove', 400, 300)
    await pass(1000)
    const times = [...looks]
    const gaps = times.slice(1).map((time, index) => time - times[index])
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(100)
    // Nor is one left out: 12 seconds of moving about, and two answers that shift the rhythm.
    expect(times.length).toBeGreaterThan(115)
  })

  it('does not look while the pointer is on no player, on the button, or a list is open', async () => {
    const look = vi.fn(elementsAt)
    document.elementsFromPoint = look
    await showButton({ 'video-ask': () => CHOICES })
    expect(look).toHaveBeenCalled()
    look.mockClear()
    await moveTo(700, 120, button())
    click(button())
    await pass(200)
    await moveTo(400, 300)
    await moveTo(10, 10)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    for (let i = 0; i < 12; i++) await moveTo(10 + i, 10)
    expect(shown()).toBe(false)
    expect(look).not.toHaveBeenCalled()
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
    expect(sent.at(-1)).toEqual({ type: 'video-ask', src, player: 'one' })
  })

  const FED = { currentSrc: 'blob:https://a.test/1' }
  const BELOW: Look = { left: 0, top: 5000, currentSrc: 'blob:https://a.test/2' }

  it.each<[string, Look, Look, string]>([
    ['two fed by a script', FED, BELOW, 'several'],
    ['two of which the other has no address yet', FED, { ...BELOW, currentSrc: '' }, 'several'],
    ['one that plays a file, and one fed by a script', {}, BELOW, 'one'],
    ['one fed by a script, and one that plays a file', FED, { ...BELOW, currentSrc: SRC }, 'one'],
    ['one and a preview too small for a player', FED, { ...BELOW, width: 180, height: 100 }, 'one'],
    ['one and an advert of a quarter of it', FED, { ...BELOW, width: 320, height: 180 }, 'one'],
    ['one and one just under half of it', FED, { ...BELOW, width: 319 }, 'one'],
    ['two, the other half as large', FED, { ...BELOW, width: 320 }, 'several'],
    ['two, the clicked one the small one', { ...FED, width: 320, height: 180 }, BELOW, 'several'],
    ['one and a video without data', FED, { ...BELOW, readyState: 0 }, 'one']
  ])(
    'says whether the clicked player is one of several: %s',
    async (_name, look, other, player) => {
      const { sent } = await showButton({ 'video-ask': () => new Promise(() => undefined) }, look)
      loadVideo(other)
      click(button())
      expect(sent.at(-1)).toMatchObject({ type: 'video-ask', player })
    }
  )

  it('counts the players that are there at the press', async () => {
    const { sent } = await showButton({ 'video-ask': () => CHOICES }, FED)
    const other = loadVideo(BELOW)
    click(button())
    await pass(0)
    other.remove()
    click(button())
    const asks = sent.filter(({ type }) => type === 'video-ask')
    expect(asks.map(({ player }) => player)).toEqual(['several', 'one'])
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
