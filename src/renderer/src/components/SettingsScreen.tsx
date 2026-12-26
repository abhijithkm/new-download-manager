import { useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  CalendarClock,
  Download,
  Film,
  FolderTree,
  Gauge,
  Globe,
  Magnet,
  Palette,
  Puzzle,
  RefreshCw,
  type LucideIcon
} from 'lucide-react'
import { BROWSER_LABELS, LINKED_BROWSERS } from '../../../shared/capture'
import {
  CATEGORY_LABELS,
  VIDEO_QUALITIES,
  type Category,
  type Settings,
  type StartBehaviour,
  type Theme,
  type UpdateStatus,
  type VideoEngineStatus,
  type VideoQuality
} from '../../../shared/types'
import { reasonOf } from '../lib/reason'
import { useLiveStatus } from '../lib/useLiveStatus'
import { Modal } from './Modal'

interface Props {
  settings: Settings
  update: UpdateStatus
  /** How many downloads are running: "Restart and update" pauses them. */
  active: number
  /** Saves the given settings. Rejects with the reason when a value is refused. */
  onChange(patch: Partial<Settings>): Promise<void>
  /** Told when the question "Restart and update?" opens, and when it has gone. */
  onQuestion(open: boolean): void
  onBack(): void
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[]

/** Monday first. The number is the day as the settings store it: 0 is Sunday. */
const DAYS: { day: number; short: string; name: string }[] = [
  { day: 1, short: 'Mon', name: 'Monday' },
  { day: 2, short: 'Tue', name: 'Tuesday' },
  { day: 3, short: 'Wed', name: 'Wednesday' },
  { day: 4, short: 'Thu', name: 'Thursday' },
  { day: 5, short: 'Fri', name: 'Friday' },
  { day: 6, short: 'Sat', name: 'Saturday' },
  { day: 0, short: 'Sun', name: 'Sunday' }
]

const THEME_CHOICES: { value: Theme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]

const START_CHOICES: { value: StartBehaviour; label: string }[] = [
  { value: 'show', label: 'Show window' },
  { value: 'minimized', label: 'Minimized' },
  { value: 'tray', label: 'Minimize to system tray' }
]

const QUALITY_LABELS: Record<VideoQuality, string> = {
  best: 'Best available',
  '2160p': '2160p (4K)',
  '1440p': '1440p',
  '1080p': '1080p',
  '720p': '720p',
  '480p': '480p',
  '360p': '360p'
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
]

/** The day of an ISO time in the PC's local time, in English: "20 December 2026". */
function dayInWords(iso: string): string {
  const time = new Date(iso)
  return `${time.getDate()} ${MONTHS[time.getMonth()]} ${time.getFullYear()}`
}

/** What was typed, as a number. Nothing typed is no number: the main process refuses it with the reason. */
function numberFrom(text: string): number {
  return text.trim() === '' ? Number.NaN : Number(text)
}

/** "PDF, .zip" as ['pdf', 'zip']. */
function endingsFrom(text: string): string[] {
  const endings = text
    .split(/[\s,;]+/)
    .map((part) => part.replace(/^\.+/, '').toLowerCase())
    .filter((ending) => ending !== '')
  return [...new Set(endings)]
}

/** "a.test, b.test" as ['a.test', 'b.test']. Whether each is a site name, the main process decides. */
function sitesFrom(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter((site) => site !== ''))]
}

function usualFolder(baseFolder: string, category: Category): string {
  return `${baseFolder.replace(/[\\/]+$/, '')}\\${CATEGORY_LABELS[category]}`
}

// ---- Parts of a setting -----------------------------------------------------

interface SavedInputProps {
  id?: string
  /** For a field with no visible label of its own. */
  label?: string
  /** Ids of the hints that describe the field. */
  describedBy?: string
  /** The saved value, as the field shows it. */
  value: string
  type?: 'text' | 'number' | 'time'
  size?: 'short' | 'wide'
  placeholder?: string
  min?: number
  max?: number
  /** Adds a Browse button with this name. The folder picked is saved at once. */
  browse?: string
  onSave(text: string): Promise<void>
}

/**
 * A field that saves when it is left or Enter is pressed. A refused value
 * shows its reason under the field, and the field goes back to what is saved.
 */
function SavedInput(props: SavedInputProps): React.JSX.Element {
  const { value, type = 'text', size = 'wide', onSave } = props
  const errorId = useId()
  const [draft, setDraft] = useState(value)
  const [shown, setShown] = useState<string | null>(value)
  const [error, setError] = useState<string | null>(null)
  /** The text being saved right now, so Enter followed by leaving the field saves once. */
  const sending = useRef<string | null>(null)

  // A newly saved value, from this field or from anywhere else, replaces what the field shows.
  if (shown !== value) {
    setShown(value)
    setDraft(value)
  }

  async function save(text: string): Promise<void> {
    if (text === value || text === sending.current) return
    sending.current = text
    try {
      await onSave(text)
      setError(null)
      // Show what was saved: it may be tidier than what was typed.
      setShown(null)
    } catch (err) {
      setError(reasonOf(err))
      setDraft(value)
    } finally {
      sending.current = null
    }
  }

  async function browse(): Promise<void> {
    try {
      const folder = await window.api.pickFolder()
      if (folder !== null) await save(folder)
    } catch (err) {
      setError(reasonOf(err))
    }
  }

  const described = [props.describedBy, error ? errorId : undefined].filter(Boolean).join(' ')

  return (
    <div className="control">
      <div className="control-line">
        <input
          id={props.id}
          className={`field ${size}`}
          type={type}
          aria-label={props.label}
          aria-describedby={described || undefined}
          aria-invalid={error !== null}
          spellCheck={false}
          autoComplete="off"
          placeholder={props.placeholder}
          min={props.min}
          max={props.max}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save(draft)
          }}
        />
        {props.browse && (
          <button
            type="button"
            className="button"
            aria-label={props.browse}
            onClick={() => void browse()}
          >
            Browse
          </button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  )
}

interface FieldProps extends Omit<SavedInputProps, 'id' | 'label' | 'describedBy'> {
  label: string
  hint?: string
}

/** A labelled field on its own line: the label and its hint on the left, the field on the right. */
function Field({ label, hint, ...input }: FieldProps): React.JSX.Element {
  const id = useId()
  const hintId = useId()
  return (
    <div className="setting">
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>
          {label}
        </label>
        {hint && (
          <p id={hintId} className="setting-hint">
            {hint}
          </p>
        )}
      </div>
      <SavedInput id={id} describedBy={hint ? hintId : undefined} {...input} />
    </div>
  )
}

interface TickProps {
  label: string
  /** One paragraph, or several. */
  hint?: string | string[]
  checked: boolean
  onSave(checked: boolean): Promise<void>
}

/** A tick box that saves at once. It always shows what is saved, so a refused tick falls back by itself. */
function Tick({ label, hint, checked, onSave }: TickProps): React.JSX.Element {
  const hintId = useId()
  const errorId = useId()
  const [error, setError] = useState<string | null>(null)
  const hints = [hint ?? []].flat()
  const described = [hints.length > 0 ? hintId : undefined, error ? errorId : undefined]
    .filter(Boolean)
    .join(' ')

  function change(next: boolean): void {
    onSave(next).then(
      () => setError(null),
      (err: unknown) => setError(reasonOf(err))
    )
  }

  return (
    <div className="setting tick">
      <label className="check">
        <input
          type="checkbox"
          checked={checked}
          aria-describedby={described || undefined}
          onChange={(e) => change(e.target.checked)}
        />
        {label}
      </label>
      {hints.length > 0 && (
        <div id={hintId}>
          {hints.map((text) => (
            <p className="setting-hint" key={text}>
              {text}
            </p>
          ))}
        </div>
      )}
      {error && (
        <p id={errorId} role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  )
}

interface ChoiceProps<T extends string> {
  label: string
  hint: string
  value: T
  choices: { value: T; label: string }[]
  onSave(value: T): Promise<void>
}

/** A list box that saves at once. Like a tick box it always shows what is saved. */
function Choice<T extends string>({
  label,
  hint,
  value,
  choices,
  onSave
}: ChoiceProps<T>): React.JSX.Element {
  const id = useId()
  const hintId = useId()
  const errorId = useId()
  const [error, setError] = useState<string | null>(null)

  function change(next: T): void {
    onSave(next).then(
      () => setError(null),
      (err: unknown) => setError(reasonOf(err))
    )
  }

  return (
    <div className="setting">
      <div className="setting-text">
        <label className="setting-label" htmlFor={id}>
          {label}
        </label>
        <p id={hintId} className="setting-hint">
          {hint}
        </p>
      </div>
      <div className="control">
        <select
          id={id}
          className="field select"
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          value={value}
          onChange={(e) => change(e.target.value as T)}
        >
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
        {error && (
          <p id={errorId} role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

interface GroupProps {
  title: string
  lead?: string
  icon: LucideIcon
  tone: string
  children: React.ReactNode
}

function Group({ title, lead, icon: Icon, tone, children }: GroupProps): React.JSX.Element {
  const headingId = useId()
  return (
    <section className="card group" aria-labelledby={headingId}>
      <div className="group-head">
        <span className={`icon-tile ${tone}`} aria-hidden="true">
          <Icon size={18} />
        </span>
        <div>
          <h3 id={headingId}>{title}</h3>
          {lead && <p className="group-lead">{lead}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

// ---- Groups with more to them than a list of fields ------------------------

interface DaysProps {
  days: number[]
  onSave(days: number[]): Promise<void>
}

function Days({ days, onSave }: DaysProps): React.JSX.Element {
  const labelId = useId()
  const [error, setError] = useState<string | null>(null)

  function toggle(day: number, on: boolean): void {
    const next = on ? [...days, day] : days.filter((d) => d !== day)
    onSave([...new Set(next)].sort((a, b) => a - b)).then(
      () => setError(null),
      (err: unknown) => setError(reasonOf(err))
    )
  }

  return (
    <div className="setting">
      <div className="setting-text">
        <span id={labelId} className="setting-label">
          Days
        </span>
      </div>
      <div className="control">
        <div className="days" role="group" aria-labelledby={labelId}>
          {DAYS.map(({ day, short, name }) => (
            <label className="day" key={day}>
              <input
                type="checkbox"
                aria-label={name}
                checked={days.includes(day)}
                onChange={(e) => toggle(day, e.target.checked)}
              />
              <span aria-hidden="true">{short}</span>
            </label>
          ))}
        </div>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

/** One line for what the updater knows. */
function updateLine(update: UpdateStatus, automatic: boolean): string {
  const installed = `Version ${update.currentVersion} is installed.`
  switch (update.state) {
    case 'off':
      return `Version ${update.currentVersion}. ${update.message ?? 'Updates work in the installed app'}.`
    case 'idle':
      return update.checkedAt ? `${installed} No newer version found.` : installed
    case 'checking':
      return `${installed} Checking for a newer version…`
    case 'available':
      return `Version ${update.newVersion} is available. ${installed}`
    case 'downloading':
      return `Downloading version ${update.newVersion}: ${update.percent ?? 0}%`
    case 'ready':
      return automatic
        ? `Version ${update.newVersion} is ready. It is installed when you quit the app, or right away with "Restart and update".`
        : `Version ${update.newVersion} is ready. "Restart and update" installs it.`
    case 'failed':
      return `${installed} ${update.message ?? 'Could not check for updates'}.`
  }
}

interface UpdatesProps {
  update: UpdateStatus
  automatic: boolean
  active: number
  onAutomatic(on: boolean): Promise<void>
  onQuestion(open: boolean): void
}

function Updates({
  update,
  automatic,
  active,
  onAutomatic,
  onQuestion
}: UpdatesProps): React.JSX.Element {
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const busy = ['off', 'checking', 'downloading', 'ready'].includes(update.state)

  // The question has also gone when the screen is left with it. A layout effect tells it before
  // anything else can happen, so no other dialog opens in between.
  useLayoutEffect(() => {
    if (!asking) return
    onQuestion(true)
    return () => onQuestion(false)
  }, [asking, onQuestion])

  function run(work: () => Promise<void>): void {
    setProblem(null)
    work().catch((err: unknown) => setProblem(reasonOf(err)))
  }

  function install(): void {
    setAsking(false)
    run(() => window.api.installUpdate())
  }

  return (
    <Group
      title="Updates"
      lead="New versions come from the app's releases on GitHub."
      icon={RefreshCw}
      tone="tone-green"
    >
      <p className="update-line" role="status">
        {updateLine(update, automatic)}
      </p>
      {update.state === 'downloading' && (
        <div
          role="progressbar"
          aria-label="Update download"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={update.percent ?? 0}
          className="progress running update-progress"
        >
          <div className="progress-fill" style={{ width: `${update.percent ?? 0}%` }} />
        </div>
      )}
      {problem && (
        <p role="alert" className="field-error">
          {problem}
        </p>
      )}
      <div className="group-actions">
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => run(() => window.api.checkForUpdates())}
        >
          Check now
        </button>
        {update.state === 'available' && (
          <button
            type="button"
            className="button strong"
            onClick={() => run(() => window.api.downloadUpdate())}
          >
            Download
          </button>
        )}
        {update.state === 'ready' && (
          <button
            type="button"
            className="button strong"
            onClick={() => (active > 0 ? setAsking(true) : install())}
          >
            Restart and update
          </button>
        )}
      </div>
      <Tick
        label="Update automatically"
        hint="Checks now and then, downloads a new version in the background and installs it when you quit the app. It never restarts the app by itself."
        checked={automatic}
        onSave={onAutomatic}
      />
      {asking && (
        <Modal title="Restart and update?" onCancel={() => setAsking(false)}>
          <p className="dialog-text">
            {active === 1
              ? '1 download is running. It pauses now and continues after the restart.'
              : `${active} downloads are running. They pause now and continue after the restart.`}
          </p>
          <div className="dialog-actions">
            <button type="button" className="button" autoFocus onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button type="button" className="button strong" onClick={install}>
              Restart and update
            </button>
          </div>
        </Modal>
      )}
    </Group>
  )
}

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

/** Asks where the link stands when the screen opens, and listens while it is open. */
function BrowserLink(): React.JSX.Element {
  /** null until the main process has said where the link stands. */
  const [status, setStatus] = useLiveStatus(
    () => window.api.browserLinkStatus(),
    (cb) => window.api.onBrowserLinkStatus(cb)
  )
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
          setStatus(now)
          setRepaired(true)
        },
        (err: unknown) => {
          setProblem(reasonOf(err))
          // A repair that failed for one browser may have worked for the others.
          window.api.browserLinkStatus().then(setStatus, () => {})
        }
      )
      .finally(() => setRepairing(false))
  }

  function showFolder(): void {
    setProblem(null)
    window.api.showExtensionFolder().catch((err: unknown) => setProblem(reasonOf(err)))
  }

  return (
    <Group
      title="Browser link"
      lead="The browser extension hands downloads to this app. Load it once in each browser: open the browser's Extensions page, switch on Developer mode, choose Load unpacked and pick the extension folder."
      icon={Puzzle}
      tone="tone-blue"
    >
      {status && (
        <>
          <ul className="link-lines" aria-label="Browsers">
            {LINKED_BROWSERS.map((browser) => {
              const { word, tone } = linkWord(status.browsers[browser])
              return (
                <li className="link-line" key={browser}>
                  <span className="link-browser">{BROWSER_LABELS[browser]}</span>{' '}
                  <span className={`pill link-word ${tone}`}>{word}</span>
                </li>
              )
            })}
          </ul>
          <p className="link-folder">
            Extension folder: <span>{status.extensionFolder}</span>
          </p>
        </>
      )}
      <div className="group-actions">
        <button type="button" className="button" disabled={repairing} onClick={repair}>
          Repair browser link
        </button>
        <button type="button" className="button" onClick={showFolder}>
          Show extension folder
        </button>
      </div>
      {repaired && (
        <p className="link-note" role="status">
          Browser link repaired. Restart the browser if it still says Not connected.
        </p>
      )}
      {problem && (
        <p role="alert" className="field-error link-problem">
          {problem}
        </p>
      )}
    </Group>
  )
}

/** The line for how the video engine stands. */
function engineLine(status: VideoEngineStatus): string {
  switch (status.state) {
    case 'updating':
      return 'Updating the video engine…'
    case 'down':
      return 'Video engine could not start.'
    case 'ready': {
      const version = `Video engine version ${status.version}.`
      if (status.checkedAt === null || Number.isNaN(new Date(status.checkedAt).getTime())) {
        return version
      }
      return `${version} Last checked on ${dayInWords(status.checkedAt)}.`
    }
  }
}

interface VideoProps {
  quality: VideoQuality
  onSave(patch: Partial<Settings>): Promise<void>
}

/** The preferred quality, and how the video engine stands. Asks when the screen opens and listens while it is open. */
function Video({ quality, onSave }: VideoProps): React.JSX.Element {
  const id = useId()
  const hintId = useId()
  const errorId = useId()
  const [error, setError] = useState<string | null>(null)
  /** null until the main process has said how the engine stands. */
  const [status] = useLiveStatus(
    () => window.api.videoEngineStatus(),
    (cb) => window.api.onVideoEngineStatus(cb)
  )
  const [result, setResult] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  function change(next: VideoQuality): void {
    onSave({ videoQuality: next }).then(
      () => setError(null),
      (err: unknown) => setError(reasonOf(err))
    )
  }

  function updateEngine(): void {
    setResult(null)
    setProblem(null)
    window.api.updateVideoEngine().then(
      (done) =>
        setResult(
          done.updated ? `Video engine updated to ${done.version}.` : 'Video engine is up to date.'
        ),
      (err: unknown) => setProblem(reasonOf(err))
    )
  }

  return (
    <Group title="Video" icon={Film} tone="tone-orange">
      <div className="setting">
        <div className="setting-text">
          <label className="setting-label" htmlFor={id}>
            Preferred quality
          </label>
          <p id={hintId} className="setting-hint">
            Chosen first when a video offers several qualities. If a video has no such quality, the
            next lower one is chosen.
          </p>
        </div>
        <div className="control">
          <select
            id={id}
            className="field select"
            aria-describedby={error ? `${hintId} ${errorId}` : hintId}
            value={quality}
            onChange={(e) => change(e.target.value as VideoQuality)}
          >
            {VIDEO_QUALITIES.map((value) => (
              <option key={value} value={value}>
                {QUALITY_LABELS[value]}
              </option>
            ))}
          </select>
          {error && (
            <p id={errorId} role="alert" className="field-error">
              {error}
            </p>
          )}
        </div>
      </div>
      {status && (
        <p className="update-line" role="status">
          {engineLine(status)}
        </p>
      )}
      {result && (
        <p className="update-line" role="status">
          {result}
        </p>
      )}
      {problem && (
        <p role="alert" className="field-error">
          {problem}
        </p>
      )}
      <div className="group-actions">
        <button
          type="button"
          className="button"
          disabled={status?.state !== 'ready'}
          onClick={updateEngine}
        >
          Update video engine
        </button>
      </div>
    </Group>
  )
}

const WINDOWS_DECIDES = 'Windows decides which: Settings > Apps > Default apps.'

interface TorrentsProps {
  open: boolean
  onSave(patch: Partial<Settings>): Promise<void>
}

/** Whether Windows opens magnet links and torrent files with the app, and which of them it does not open with it. */
function Torrents({ open, onSave }: TorrentsProps): React.JSX.Element {
  /** null until the main process has said who has them. It changes only with the switch. */
  const [owners, setOwners] = useLiveStatus(
    () => window.api.torrentLinkStatus(),
    () => () => {}
  )
  /** How the switch stood when they were asked for. */
  const [askedWhenOn, setAskedWhenOn] = useState(open)

  async function save(on: boolean): Promise<void> {
    await onSave({ openTorrentLinks: on })
    window.api.torrentLinkStatus().then(
      (next) => {
        setOwners(next)
        setAskedWhenOn(on)
      },
      () => {}
    )
  }

  const lines: string[] = []
  if (owners?.magnet === 'another program') {
    lines.push(`Another program opens magnet links on this PC. ${WINDOWS_DECIDES}`)
  }
  if (owners?.file === 'another program') {
    lines.push(`Another program opens .torrent files on this PC. ${WINDOWS_DECIDES}`)
  }
  // With the switch on the app takes what nobody has. Where nobody has it all the same, the
  // registry could not be written.
  if (open && askedWhenOn) {
    const nobodys = [
      ...(owners?.magnet === 'nobody' ? ['magnet links'] : []),
      ...(owners?.file === 'nobody' ? ['.torrent files'] : [])
    ].join(' or ')
    if (nobodys !== '') {
      lines.push(`No program opens ${nobodys} on this PC. To try again, switch this off and on.`)
    }
  }

  return (
    <Group
      title="Torrents"
      lead="While a torrent downloads, parts of it are sent to others, and they can see your internet address. Sending stops when the download is done."
      icon={Magnet}
      tone="tone-green"
    >
      <Tick
        label="Open magnet links and .torrent files with this app"
        hint={lines}
        checked={open}
        onSave={save}
      />
    </Group>
  )
}

// ---- The screen -------------------------------------------------------------

export function SettingsScreen({
  settings,
  update,
  active,
  onChange,
  onQuestion,
  onBack
}: Props): React.JSX.Element {
  const pastMidnight = settings.scheduleStop < settings.scheduleStart

  return (
    <main className="settings" aria-label="Settings">
      <div className="settings-inner">
        <div className="settings-bar">
          <button type="button" className="button" onClick={onBack}>
            <ArrowLeft size={16} aria-hidden="true" />
            Back to downloads
          </button>
          <h2>Settings</h2>
        </div>

        <Group title="Appearance" icon={Palette} tone="tone-purple">
          <Choice
            label="Theme"
            hint="System follows Windows."
            value={settings.theme}
            choices={THEME_CHOICES}
            onSave={(theme) => onChange({ theme })}
          />
        </Group>

        <Group title="Downloads" icon={Download} tone="tone-blue">
          <Field
            label="Connections per download"
            hint="From 1 to 16. Used by downloads that start after the change."
            type="number"
            size="short"
            min={1}
            max={16}
            value={String(settings.connectionsPerDownload)}
            onSave={(text) => onChange({ connectionsPerDownload: numberFrom(text) })}
          />
          <Field
            label="Downloads at the same time"
            hint="From 1 to 10. The others wait in the queue."
            type="number"
            size="short"
            min={1}
            max={10}
            value={String(settings.maxSimultaneous)}
            onSave={(text) => onChange({ maxSimultaneous: numberFrom(text) })}
          />
          <Field
            label="Download folder"
            hint="Each kind of file gets its own folder inside this one, unless it has a folder of its own under Folders by type."
            value={settings.baseFolder}
            browse="Browse for Download folder"
            onSave={(text) => onChange({ baseFolder: text })}
          />
          <Choice
            label="When a download starts"
            hint="For downloads that start from outside this window. In the two quiet modes a Windows notification says that the download started."
            value={settings.whenDownloadStarts}
            choices={START_CHOICES}
            onSave={(value) => onChange({ whenDownloadStarts: value })}
          />
        </Group>

        <Group title="Speed limit" icon={Gauge} tone="tone-orange">
          <Tick
            label="Limit download speed"
            checked={settings.speedLimitOn}
            onSave={(on) => onChange({ speedLimitOn: on })}
          />
          <Field
            label="Speed limit (KB/s)"
            hint="For all file downloads together; each video gets the whole limit. 1024 KB/s is 1 MB/s."
            type="number"
            size="short"
            min={1}
            value={String(settings.speedLimitKbps)}
            onSave={(text) => onChange({ speedLimitKbps: numberFrom(text) })}
          />
        </Group>

        <Group
          title="Schedule"
          lead={'For downloads marked "Download later". Every other download starts right away.'}
          icon={CalendarClock}
          tone="tone-purple"
        >
          <Tick
            label="Use the schedule"
            hint="Marked downloads start at the start time and pause at the stop time. The app must be running."
            checked={settings.scheduleOn}
            onSave={(on) => onChange({ scheduleOn: on })}
          />
          <Days days={settings.scheduleDays} onSave={(days) => onChange({ scheduleDays: days })} />
          <Field
            label="Start time"
            type="time"
            size="short"
            value={settings.scheduleStart}
            onSave={(text) => onChange({ scheduleStart: text })}
          />
          <Field
            label="Stop time"
            hint={
              pastMidnight
                ? 'Earlier than the start time, so the schedule runs past midnight into the next day.'
                : undefined
            }
            type="time"
            size="short"
            value={settings.scheduleStop}
            onSave={(text) => onChange({ scheduleStop: text })}
          />
          <Tick
            label="Shut down Windows when downloads are done"
            hint="Counts down 60 seconds first, with a Cancel button. Switches itself off after it has shut the PC down."
            checked={settings.shutdownWhenDone}
            onSave={(on) => onChange({ shutdownWhenDone: on })}
          />
          <Tick
            label="Start with Windows"
            hint={
              update.state === 'off'
                ? 'Starts in the tray, without a window. Works in the installed app.'
                : 'Starts in the tray, without a window.'
            }
            checked={settings.startWithWindows}
            onSave={(on) => onChange({ startWithWindows: on })}
          />
        </Group>

        <Group title="Capture" icon={Globe} tone="tone-rose">
          <Tick
            label="Capture downloads from the browser"
            hint="When this is off, the browser downloads everything itself."
            checked={settings.captureOn}
            onSave={(on) => onChange({ captureOn: on })}
          />
          <Field
            label="Blocked file types"
            hint="File endings separated by commas, for example pdf, txt. The browser keeps these files."
            placeholder="pdf, txt"
            value={settings.blockedTypes.join(', ')}
            onSave={(text) => onChange({ blockedTypes: endingsFrom(text) })}
          />
          <Tick
            label="Leave small files to the browser"
            checked={settings.captureMinSizeOn}
            onSave={(on) => onChange({ captureMinSizeOn: on })}
          />
          <Field
            label="Smaller than (KB)"
            hint="1024 KB is 1 MB. A file whose size the browser does not know is captured."
            type="number"
            size="short"
            min={1}
            max={1000000}
            value={String(settings.captureMinSizeKb)}
            onSave={(text) => onChange({ captureMinSizeKb: numberFrom(text) })}
          />
          <Field
            label="Sites where capture is off"
            hint="Site names separated by commas. The extension's button in the browser adds the site you are on."
            placeholder="example.com"
            value={settings.captureOffSites.join(', ')}
            onSave={(text) => onChange({ captureOffSites: sitesFrom(text) })}
          />
        </Group>

        <BrowserLink />

        <Video quality={settings.videoQuality} onSave={onChange} />

        <Torrents open={settings.openTorrentLinks} onSave={onChange} />

        <Group
          title="Folders by type"
          lead="A download goes into the folder of its kind. A file whose ending is in no list counts as Other."
          icon={FolderTree}
          tone="tone-teal"
        >
          <div className="kinds">
            <div className="kinds-head" aria-hidden="true">
              <span>Kind</span>
              <span>File endings</span>
              <span>Folder</span>
            </div>
            {CATEGORIES.map((category) => {
              const label = CATEGORY_LABELS[category]
              return (
                <div className="kind" key={category}>
                  <span className="kind-name">{label}</span>
                  {category === 'other' ? (
                    <span className="kind-rest">Everything else</span>
                  ) : (
                    <SavedInput
                      label={`${label} file endings`}
                      value={settings.categoryRules[category].join(', ')}
                      onSave={(text) =>
                        onChange({
                          categoryRules: {
                            ...settings.categoryRules,
                            [category]: endingsFrom(text)
                          }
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
                      onChange({
                        categoryFolders: { ...settings.categoryFolders, [category]: text }
                      })
                    }
                  />
                </div>
              )
            })}
          </div>
        </Group>

        <Updates
          update={update}
          automatic={settings.autoUpdate}
          active={active}
          onAutomatic={(on) => onChange({ autoUpdate: on })}
          onQuestion={onQuestion}
        />
      </div>
    </main>
  )
}
