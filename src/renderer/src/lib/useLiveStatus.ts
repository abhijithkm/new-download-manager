import { useEffect, useState } from 'react'

/**
 * A status the main process keeps: asked once when the screen opens, then
 * listened to while it is open. null until the first word comes. A question
 * that fails leaves it null. Gives the setter too, for asking again later.
 */
export function useLiveStatus<T>(
  ask: () => Promise<T>,
  listen: (cb: (status: T) => void) => () => void
): [T | null, (status: T) => void] {
  const [status, setStatus] = useState<T | null>(null)

  useEffect(() => {
    let live = true
    // What the main process says by itself is newer than its answer to the first question.
    let pushed = false
    const off = listen((next) => {
      pushed = true
      setStatus(next)
    })
    ask()
      .then((first) => {
        if (live && !pushed) setStatus(first)
      })
      .catch(() => {})
    return () => {
      live = false
      off()
    }
    // The two functions only reach window.api, which does not change while the screen is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return [status, setStatus]
}
