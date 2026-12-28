import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { openDialogs } from '../lib/openDialogs'

interface Props {
  title: string
  /** For a dialog that holds more than a question. */
  wide?: boolean
  /** Escape, or a click outside the dialog. */
  onCancel(): void
  children: React.ReactNode
}

/** The frame shared by the dialogs: a dimmed page, a titled card, the keyboard kept inside. */
export function Modal({ title, wide = false, onCancel, children }: Props): React.JSX.Element {
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)
  // Read before the dialog takes the keyboard, so it can be given back afterwards.
  const [opener] = useState(() => document.activeElement)

  useEffect(() => {
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [opener])

  /** What Tab reaches in the dialog, in order. */
  function stopsInside(): HTMLElement[] {
    // A group of radio buttons is one stop: the checked one is the only one Tab reaches.
    return [
      ...(ref.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled):not([type="radio"]), input[type="radio"]:checked:not(:disabled)'
      ) ?? [])
    ]
  }

  /** Escape and Tab pressed while the keyboard is on the page and not in a dialog. */
  const onKeyOutside = useEffectEvent((e: KeyboardEvent): void => {
    if (e.key !== 'Escape' && e.key !== 'Tab') return
    if (openDialogs.at(-1) !== ref.current) return
    if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return
    // The page behind, and a dialog under this one, do not get the key as well.
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.key === 'Escape') onCancel()
    else stopsInside()[0]?.focus()
  })

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const listener = (e: KeyboardEvent): void => onKeyOutside(e)
    openDialogs.push(dialog)
    document.addEventListener('keydown', listener, true)
    return () => {
      openDialogs.splice(openDialogs.indexOf(dialog), 1)
      document.removeEventListener('keydown', listener, true)
    }
  }, [])

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    const stops = stopsInside()
    if (stops.length === 0) return
    const first = stops[0]
    const last = stops[stops.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`card dialog${wide ? ' wide' : ''}`}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  )
}
