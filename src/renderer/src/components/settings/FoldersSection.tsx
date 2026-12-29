import { useId } from 'react'
import { CATEGORY_LABELS, type Category, type Settings } from '../../../../shared/types'
import { CATEGORY_ICONS } from '../../lib/categoryIcons'
import { endingsFrom } from '../../lib/typed'
import { SavedInput, SwitchLine } from './controls'
import { Section, type SectionState } from './Section'

const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[]

/** The name of the unfinished folder when none is chosen: the same as the main process uses. */
const UNFINISHED_NAME = 'Unfinished'

function folderIn(baseFolder: string, name: string): string {
  return `${baseFolder.replace(/[\\/]+$/, '')}\\${name}`
}

function usualFolder(baseFolder: string, category: Category): string {
  return folderIn(baseFolder, CATEGORY_LABELS[category])
}

interface Props extends SectionState {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

export function FoldersSection({ settings, onChange, ...state }: Props): React.JSX.Element {
  const baseId = useId()
  const hintId = useId()
  const unfinishedId = useId()
  const unfinishedHintId = useId()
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

      <SwitchLine
        label="Keep unfinished downloads in their own folder"
        hint="A download is written in a folder of its own and moves to its place when it is whole. Torrents seed from their own files and videos have a hidden folder of their own, so neither is moved."
        checked={settings.unfinishedOn}
        onSave={(unfinishedOn) => onChange({ unfinishedOn })}
      />
      {/* Locked while the switch above is off: the folder keeps what it was set to. */}
      <fieldset className="section-body" disabled={!settings.unfinishedOn}>
        <div className="main-folder">
          <label className="line-name" htmlFor={unfinishedId}>
            Unfinished folder
          </label>
          <SavedInput
            id={unfinishedId}
            describedBy={unfinishedHintId}
            value={settings.unfinishedFolder}
            placeholder={folderIn(settings.baseFolder, UNFINISHED_NAME)}
            browse="Browse for Unfinished folder"
            onSave={(unfinishedFolder) => onChange({ unfinishedFolder })}
          />
          <p id={unfinishedHintId} className="line-hint">
            On the same drive as the download folder a move is at once. On another drive the file is
            copied first. A download that has begun carries on where it began.
          </p>
        </div>
      </fieldset>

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
