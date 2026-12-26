import { useId } from 'react'
import { CATEGORY_LABELS, type Category, type Settings } from '../../../../shared/types'
import { CATEGORY_ICONS } from '../../lib/categoryIcons'
import { endingsFrom } from '../../lib/typed'
import { SavedInput } from './controls'
import { Section, type SectionState } from './Section'

const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[]

function usualFolder(baseFolder: string, category: Category): string {
  return `${baseFolder.replace(/[\\/]+$/, '')}\\${CATEGORY_LABELS[category]}`
}

interface Props extends SectionState {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

export function FoldersSection({ settings, onChange, ...state }: Props): React.JSX.Element {
  const baseId = useId()
  const hintId = useId()
  return (
    <Section title="Folders" {...state}>
      <div className="main-folder">
        <label className="line-name" htmlFor={baseId}>
          Download folder
        </label>
        <SavedInput
          id={baseId}
          describedBy={hintId}
          value={settings.baseFolder}
          browse="Browse for Download folder"
          onSave={(baseFolder) => onChange({ baseFolder })}
        />
        <p id={hintId} className="line-hint">
          Each kind of file gets its own folder inside this one, unless it has a folder of its own
          under Folders by type.
        </p>
      </div>

      <h3>Folders by type</h3>
      <p className="section-text">
        A download goes into the folder of its kind. A file whose ending is in no list counts as
        Other.
      </p>
      <div className="kinds">
        <div className="kinds-head" aria-hidden="true">
          <span>Kind</span>
          <span>File endings</span>
          <span>Folder</span>
        </div>
        {CATEGORIES.map((category) => {
          const label = CATEGORY_LABELS[category]
          const Icon = CATEGORY_ICONS[category]
          return (
            <div className="kind" key={category}>
              <span className="kind-name">
                <span className={`icon-tile small tile-${category}`} aria-hidden="true">
                  <Icon size={15} />
                </span>
                {label}
              </span>
              {category === 'other' ? (
                <span className="kind-rest">Everything else</span>
              ) : (
                <SavedInput
                  label={`${label} file endings`}
                  value={settings.categoryRules[category].join(', ')}
                  onSave={(text) =>
                    onChange({
                      categoryRules: { ...settings.categoryRules, [category]: endingsFrom(text) }
                    })
                  }
                />
              )}
              <SavedInput
                label={`${label} folder`}
                placeholder={usualFolder(settings.baseFolder, category)}
                value={settings.categoryFolders[category]}
                browse={`Browse for ${label} folder`}
                onSave={(text) =>
                  onChange({ categoryFolders: { ...settings.categoryFolders, [category]: text } })
                }
              />
            </div>
          )
        })}
      </div>
    </Section>
  )
}
