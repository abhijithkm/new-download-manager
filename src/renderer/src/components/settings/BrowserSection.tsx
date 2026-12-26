import { useState } from 'react'
import { BROWSER_LABELS, LINKED_BROWSERS } from '../../../../shared/capture'
import type { BrowserLinkStatus, Settings } from '../../../../shared/types'
import { reasonOf } from '../../lib/reason'
import { endingsFrom, numberFrom, sitesFrom } from '../../lib/typed'
import { SectionSwitch, ShortField, SwitchLine, TagsLine } from './controls'
import { Section, type SectionState } from './Section'

/** The word for where one browser's link stands, and the class that colours it. */
function linkWord(browser: { registered: boolean; connected: boolean }): {
  word: string
  tone: string
} {
  if (browser.connected) return { word: 'Connected', tone: 'connected' }
  return browser.registered
    ? { word: 'Not connected', tone: 'waiting' }
    : { word: 'Not linked', tone: 'missing' }
}

interface Props extends SectionState {
  settings: Settings
  /** null until the main process has said where the link stands. */
  link: BrowserLinkStatus | null
  onLink(link: BrowserLinkStatus): void
  onChange(patch: Partial<Settings>): Promise<void>
}

/** What the app takes over from the browsers, and whether they are linked to it. */
export function BrowserSection({
  settings,
  link,
  onLink,
  onChange,
  ...state
}: Props): React.JSX.Element {
  const [repairing, setRepairing] = useState(false)
  const [repaired, setRepaired] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  function repair(): void {
    setRepairing(true)
    setRepaired(false)
    setProblem(null)
    window.api
      .repairBrowserLink()
      .then(
        (now) => {
          onLink(now)
          setRepaired(true)
        },
        (err: unknown) => {
          setProblem(reasonOf(err))
          // A repair that failed for one browser may have worked for the others.
          window.api.browserLinkStatus().then(onLink, () => {})
        }
      )
      .finally(() => setRepairing(false))
  }

  function showFolder(): void {
    setProblem(null)
    window.api.showExtensionFolder().catch((err: unknown) => setProblem(reasonOf(err)))
  }

  return (
    <Section
      title="Browser"
      toggle={
        <SectionSwitch
          label="Capture downloads from the browser"
          hint="When this is off, the browser downloads everything itself."
          checked={settings.captureOn}
          onSave={(on) => onChange({ captureOn: on })}
        />
      }
      {...state}
    >
      {link && (
        <ul className="browsers" aria-label="Browsers">
          {LINKED_BROWSERS.map((browser) => {
            const { word, tone } = linkWord(link.browsers[browser])
            return (
              <li key={browser}>
                <span>{BROWSER_LABELS[browser]}</span>{' '}
                <span className={`pill link-word ${tone}`}>{word}</span>
              </li>
            )
          })}
        </ul>
      )}

      <h3>Stays in the browser</h3>
      <TagsLine
        label="Blocked file types"
        hint="File endings separated by commas, for example pdf, txt. The browser keeps these files."
        placeholder="pdf, txt"
        values={settings.blockedTypes}
        parse={endingsFrom}
        onSave={(blockedTypes) => onChange({ blockedTypes })}
      />
      <SwitchLine
        label="Leave small files to the browser"
        checked={settings.captureMinSizeOn}
        onSave={(on) => onChange({ captureMinSizeOn: on })}
      >
        <ShortField
          label="Smaller than (KB)"
          hint="1024 KB is 1 MB. A file whose size the browser does not know is captured."
          type="number"
          min={1}
          max={1000000}
          value={String(settings.captureMinSizeKb)}
          onSave={(text) => onChange({ captureMinSizeKb: numberFrom(text) })}
        />
      </SwitchLine>
      <TagsLine
        label="Sites where capture is off"
        hint="Site names separated by commas. The extension's button in the browser adds the site you are on."
        placeholder="example.com"
        values={settings.captureOffSites}
        parse={sitesFrom}
        onSave={(captureOffSites) => onChange({ captureOffSites })}
      />

      <h3>Extension</h3>
      <p className="section-text">
        The browser extension hands downloads to this app. Load it once in each browser: open the
        browser&apos;s Extensions page, switch on Developer mode, choose Load unpacked and pick the
        extension folder.
      </p>
      {link && (
        <p className="section-text">
          Extension folder: <span className="path">{link.extensionFolder}</span>
        </p>
      )}
      <div className="section-actions">
        <button type="button" className="button" onClick={showFolder}>
          Show extension folder
        </button>
        <button type="button" className="button" disabled={repairing} onClick={repair}>
          Repair browser link
        </button>
      </div>
      {repaired && (
        <p className="section-note" role="status">
          Browser link repaired. Restart the browser if it still says Not connected.
        </p>
      )}
      {problem && (
        <p role="alert" className="field-error">
          {problem}
        </p>
      )}
    </Section>
  )
}
