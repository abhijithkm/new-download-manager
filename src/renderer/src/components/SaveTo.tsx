import { useId, useState } from 'react'
import type { Category } from '../../../shared/types'
import { formatBytes } from '../lib/format'
import { useFolderInfo } from '../lib/useFolderInfo'

interface Props {
  /** What the owner typed or picked. null while that is nothing. */
  folder: string | null
  /** Where this download goes by its type. null while the type is not known. */
  category: Category | null
  /** What the download needs. null when that is not known. */
  needs: number | null
  /** Why nothing could be added: a problem with the folder. */
  refusal: string | null
  /** While an answer is waited for, no folder can be picked. */
  busy: boolean
  fieldRef: React.Ref<HTMLInputElement>
  onChange(folder: string): void
  onPickFailed(err: unknown): void
}

/** The folder for this one download, and what is free there. Settings stay as they are. */
export function SaveTo({
  folder,
  category,
  needs,
  refusal,
  busy,
  fieldRef,
  onChange,
  onPickFailed
}: Props): React.JSX.Element {
  const id = useId()
  const hintId = useId()
  const info = useFolderInfo(folder?.trim() ?? '', category)
  /** Half a path is no mistake: what is wrong with it is said once the field is left. */
  const [typing, setTyping] = useState(false)
  const problem = refusal ?? (typing ? null : (info?.problem ?? null))
  const free = info?.freeBytes ?? null
  const isTooSmall = needs !== null && free !== null && needs > free

  async function pick(): Promise<void> {
    if (busy) return
    try {
      const picked = await window.api.pickFolder()
      if (picked !== null) onChange(picked)
    } catch (err) {
      onPickFailed(err)
    }
  }

  function hint(): string {
    if (free === null) return 'For this download only.'
    if (!isTooSmall) return `For this download only. ${formatBytes(free)} free on this drive.`
    return `This needs ${formatBytes(needs)}, and only ${formatBytes(free)} is free on this drive.`
  }

  return (
    <div className="save-to">
      <label className="field-label" htmlFor={id}>
        Save to
      </label>
      <div className="save-to-line">
        <input
          ref={fieldRef}
          id={id}
          className="field"
          type="text"
          spellCheck={false}
          autoComplete="off"
          placeholder="The folder for its type"
          value={folder ?? (category === null ? '' : (info?.folder ?? ''))}
          onChange={(e) => {
            setTyping(true)
            onChange(e.target.value)
          }}
          onBlur={() => setTyping(false)}
          aria-invalid={problem !== null}
          aria-describedby={hintId}
        />
        {/* Not "disabled" while busy: a disabled button drops the keyboard out of the dialog. */}
        <button type="button" className="button" onClick={() => void pick()} aria-disabled={busy}>
          Browse
        </button>
      </div>
      {/* One line, always there: what is under it does not move when a problem is said. */}
      <p
        id={hintId}
        role={problem === null ? undefined : 'alert'}
        className={problem === null ? (isTooSmall ? 'save-to-low' : undefined) : 'save-to-wrong'}
      >
        {problem ?? hint()}
      </p>
    </div>
  )
}
