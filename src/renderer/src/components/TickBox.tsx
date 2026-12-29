import { useLayoutEffect, useRef } from 'react'

/** How many of some things are ticked. */
export type TickState = 'none' | 'some' | 'all'

interface Props {
  ref?: React.RefObject<HTMLInputElement | null>
  state: TickState
  label?: string
  describedBy?: string
  className?: string
  onChange(on: boolean): void
}

/** A tick box for several things. It is mixed while only some of them are ticked. */
export function TickBox({
  ref,
  state,
  label,
  describedBy,
  className,
  onChange
}: Props): React.JSX.Element {
  const own = useRef<HTMLInputElement>(null)
  const box = ref ?? own

  // "Mixed" is no attribute: it is set on the box itself. A click takes it away, so it is set
  // again after every change.
  useLayoutEffect(() => {
    if (box.current) box.current.indeterminate = state === 'some'
  })

  return (
    <input
      ref={box}
      type="checkbox"
      className={className}
      aria-label={label}
      aria-describedby={describedBy}
      checked={state === 'all'}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}
