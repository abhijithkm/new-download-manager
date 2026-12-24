/** The smallest video that gets a button, in pixels on screen. Below it are previews and moving pictures. */
const MIN_WIDTH = 200
const MIN_HEIGHT = 120

/** A camera or a call: there is nothing to download. */
function isLive(video: HTMLVideoElement): boolean {
  return typeof MediaStream !== 'undefined' && video.srcObject instanceof MediaStream
}

/** Whether the page lets a video be seen. Where the browser cannot say, it counts as shown. */
function isShown(video: HTMLVideoElement): boolean {
  return video.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true
}

/**
 * Whether a video is one to download: it has loaded its first data, is at least 200 by 120
 * on screen, and does not show a camera or a call. The page may hide it all the same, and
 * draw its picture on a canvas.
 */
export function isPlayer(video: HTMLVideoElement): boolean {
  if (video.readyState < 1 || isLive(video)) return false
  const box = video.getBoundingClientRect()
  return box.width >= MIN_WIDTH && box.height >= MIN_HEIGHT
}

/**
 * The player under a point of the window, which gets the button; the smallest one when
 * several lie there. One that the page hides gets none.
 */
export function playerAt(
  videos: Iterable<HTMLVideoElement>,
  x: number,
  y: number
): HTMLVideoElement | null {
  let found: HTMLVideoElement | null = null
  let smallest = Infinity
  for (const video of videos) {
    const box = video.getBoundingClientRect()
    if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) continue
    const size = box.width * box.height
    if (size >= smallest || !isPlayer(video) || !isShown(video)) continue
    found = video
    smallest = size
  }
  return found
}
