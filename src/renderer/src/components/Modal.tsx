import { useEffect, useId, useRef, useState } from 'react'

interface Props {
  title: string
  /** Escape, or a click outside the dialog. */
  onCancel(): void
  children: React.ReactNode
}

/** The frame shared by the dialogs: a dimmed page, a titled card, the keyboard kept inside. */
export function Modal({ title, onCancel, children }: Props): React.JSX.Element {
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)
  // Read before the dialog takes the keyboard, so it can be given back afterwards.
  const [opener] = useState(() => document.activeElement)

  useEffect(() => {
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [opener])

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    // A group of radio buttons is one stop: the checked one is the only one Tab reaches.
    const stops = ref.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled):not([type="radio"]), input[type="radio"]:checked:not(:disabled)'
    )
    if (!stops || stops.length === 0) return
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
        className="card dialog"
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </div>
  )
}
