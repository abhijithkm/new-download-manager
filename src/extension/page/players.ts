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
 * Whether the button belongs over a video: it has loaded its first data, is at least
 * 200 by 120 on screen, is not hidden by the page, and does not show a camera or a call.
 */
export function isPlayer(video: HTMLVideoElement): boolean {
  if (video.readyState < 1 || isLive(video)) return false
  const box = video.getBoundingClientRect()
  return box.width >= MIN_WIDTH && box.height >= MIN_HEIGHT && isShown(video)
}

/** The player under a point of the window; the smallest one when several lie there. */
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
    if (size >= smallest || !isPlayer(video)) continue
    found = video
    smallest = size
  }
  return found
}
