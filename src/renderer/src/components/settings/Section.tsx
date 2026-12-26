import { useId } from 'react'
import { ReopenSection } from '../../lib/useSaving'

export interface SectionState {
  open: boolean
  /** Opens this section again: a value typed in it was refused after it had been left. */
  onReopen(): void
}

interface Props extends SectionState {
  title: string
  lead?: string
  /** The switch of the whole section. It stands beside the title. */
  toggle?: React.ReactNode
  children: React.ReactNode
}

/**
 * One section of Settings. The closed ones stay in the page, out of sight: what
 * is typed there, and why something was refused, is there on the way back.
 */
export function Section({
  title,
  lead,
  toggle,
  open,
  onReopen,
  children
}: Props): React.JSX.Element {
  const headingId = useId()
  return (
    <ReopenSection value={onReopen}>
      <section className="card section" aria-labelledby={headingId} hidden={!open}>
        <div className="section-head">
          <h2 id={headingId}>{title}</h2>
          {toggle}
          {lead && <p className="section-lead">{lead}</p>}
        </div>
        {children}
      </section>
    </ReopenSection>
  )
}
