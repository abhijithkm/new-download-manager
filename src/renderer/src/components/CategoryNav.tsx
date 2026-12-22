import {
  AppWindow,
  Archive,
  FileText,
  Film,
  LayoutGrid,
  Magnet,
  Music,
  type LucideIcon
} from 'lucide-react'
import { CATEGORY_LABELS, type Category } from '../../../shared/types'

/** What the list can be narrowed to. Files of no known kind show only under "all". */
export type CategoryFilter = 'all' | Exclude<Category, 'other'>

const ENTRIES: { key: CategoryFilter; icon: LucideIcon }[] = [
  { key: 'all', icon: LayoutGrid },
  { key: 'video', icon: Film },
  { key: 'music', icon: Music },
  { key: 'documents', icon: FileText },
  { key: 'programs', icon: AppWindow },
  { key: 'archives', icon: Archive },
  { key: 'torrents', icon: Magnet }
]

function categoryLabel(key: CategoryFilter): string {
  return key === 'all' ? 'All' : CATEGORY_LABELS[key]
}

interface Props {
  counts: Record<Category | 'all', number>
  selected: CategoryFilter
  onSelect(key: CategoryFilter): void
}

export function CategoryNav({ counts, selected, onSelect }: Props): React.JSX.Element {
  return (
    <nav className="card categories" aria-label="Categories">
      {ENTRIES.map(({ key, icon: Icon }) => (
        <button
          type="button"
          key={key}
          className={key === selected ? 'category selected' : 'category'}
          aria-pressed={key === selected}
          onClick={() => onSelect(key)}
        >
          <span className={`icon-tile small tile-${key}`} aria-hidden="true">
            <Icon size={15} />
          </span>
          <span>{categoryLabel(key)}</span>
          <span className="category-count">{counts[key]}</span>
        </button>
      ))}
    </nav>
  )
}
