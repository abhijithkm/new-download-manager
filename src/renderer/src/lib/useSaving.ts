import { createContext, useContext, useRef, useState } from 'react'
import { reasonOf } from './reason'

/**
 * Opens the section a setting is in. A value can be refused after the user has
 * gone on to another section, and the reason has to be seen.
 */
export const ReopenSection = createContext<() => void>(() => {})

interface Saving {
  /** Why the last value was refused. It stays until a value is saved. */
  error: string | null
  /** Runs one request to save. Gives false when it was refused. */
  save(work: () => Promise<void>): Promise<boolean>
  /** Takes the reason away: what was refused is gone. */
  forget(): void
}

export function useSaving(): Saving {
  const reopen = useContext(ReopenSection)
  const [error, setError] = useState<string | null>(null)

  async function save(work: () => Promise<void>): Promise<boolean> {
    try {
      await work()
      setError(null)
      return true
    } catch (err) {
      setError(reasonOf(err))
      reopen()
      return false
    }
  }

  return { error, save, forget: () => setError(null) }
}

interface Field {
  /** What the field shows: what is typed or on its way, else what is saved. */
  text: string
  edit(text: string): void
  /** Saves the text, unless it is saved or on its way already. Gives false when it was refused. */
  save(text: string): Promise<boolean>
  error: string | null
  forget(): void
}

/**
 * A value that is changed step by step and saved in between. Each step counts
 * from the last one, also while that one is still being saved. A refused value
 * goes back to what is saved.
 */
export function useField(value: string, onSave: (text: string) => Promise<void>): Field {
  const saving = useSaving()
  /** null while the field shows what is saved. */
  const [draft, setDraft] = useState<string | null>(null)
  /** The last text that is being saved right now. */
  const sending = useRef<{ text: string } | null>(null)

  async function save(text: string): Promise<boolean> {
    if (text === (sending.current?.text ?? value)) {
      if (!sending.current) setDraft(null)
      return true
    }
    const job = { text }
    sending.current = job
    setDraft(text)
    const saved = await saving.save(() => onSave(text))
    if (sending.current === job) {
      sending.current = null
      // What has been typed since stays.
      setDraft((now) => (now === text ? null : now))
    }
    return saved
  }

  return { text: draft ?? value, edit: setDraft, save, error: saving.error, forget: saving.forget }
}
