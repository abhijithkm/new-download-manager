/** What takes a click in a page. A frame counts as one: what is in it cannot be seen from here. */
const CONTROLS = [
  ':any-link',
  'iframe',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role^="menuitem"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[contenteditable]:not([contenteditable="false"])'
].join()

/**
 * The points of the button that are looked at: its corners, its middle, and two more beside
 * that, so that a small control does not fit between them. The corners are taken 1 px
 * inside: a box ends before its right and its bottom edge.
 */
function pointsOf({ left, top, width, height }: DOMRect): [number, number][] {
  const right = left + width - 1
  const bottom = top + height - 1
  const middle = top + height / 2
  return [
    [left + 1, top + 1],
    [right, top + 1],
    [left + 1, bottom],
    [right, bottom],
    [left + width / 4, middle],
    [left + width / 2, middle],
    [left + (width * 3) / 4, middle]
  ]
}

/**
 * What a click at a point of the window meets, leaving our own element out; undefined
 * outside the window. The document names a web component as one thing: what it is made of
 * is asked of the component.
 */
function hitAt(doc: Document, x: number, y: number, own: Element): Element | undefined {
  let hit = doc.elementsFromPoint(x, y).find((element) => element !== own)
  for (;;) {
    const root = hit?.shadowRoot
    const inner = root?.elementsFromPoint(x, y).find((element) => element.getRootNode() === root)
    if (inner === undefined) return hit
    hit = inner
  }
}

/** What holds an element, as it is on the screen: also a part of a web component it was put into. */
function holderOf(element: Element): Element | null {
  const root = element.getRootNode()
  return (
    element.assignedSlot ?? element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
  )
}

/** Whether an element lies over more than half of a box. */
function coversMost(element: Element, box: DOMRect): boolean {
  const own = element.getBoundingClientRect()
  const width = Math.min(own.right, box.right) - Math.max(own.left, box.left)
  const height = Math.min(own.bottom, box.bottom) - Math.max(own.top, box.top)
  return width > 0 && height > 0 && width * height > (box.width * box.height) / 2
}

/**
 * Whether a click on an element of the page is for a control in the player or over it. What
 * holds the player itself, or lies over most of it, is none: every place is under such a one.
 */
function isForControl(hit: Element, player: HTMLVideoElement, playerBox: DOMRect): boolean {
  for (let at: Element | null = hit; at !== null; at = holderOf(at)) {
    if (at.contains(player) || coversMost(at, playerBox)) return false
    if (at.matches(CONTROLS)) return true
  }
  return false
}

/**
 * Whether the button can be at a place over a player: all of it is in the window, and no
 * control of the page is under it. own is our own element, which may be there already.
 */
export function isFree(button: DOMRect, player: HTMLVideoElement, own: Element): boolean {
  const playerBox = player.getBoundingClientRect()
  return pointsOf(button).every(([x, y]) => {
    const hit = hitAt(player.ownerDocument, x, y, own)
    return hit !== undefined && !isForControl(hit, player, playerBox)
  })
}
