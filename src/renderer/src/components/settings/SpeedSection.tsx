import type { Category, Settings } from '../../../../shared/types'
import { CATEGORY_ICONS } from '../../lib/categoryIcons'
import { limitInWords } from '../../lib/settingsWords'
import { numberFrom } from '../../lib/typed'
import { NumberLine, ShortField, SwitchLine } from './controls'
import { Section, type SectionState } from './Section'

const LIMITS = [512, 1024, 2048, 5120].map((kbps) => ({
  value: String(kbps),
  label: limitInWords(kbps)
}))

/** The kinds of file on the drawn downloads, one after the other. */
const DRAWN: Category[] = ['video', 'documents', 'archives', 'music', 'programs']

/** How far a drawn piece has come, in percent: made up, but the same every time. */
function filled(lane: number, piece: number): number {
  return 24 + ((lane * 29 + piece * 53 + piece * piece * 11 + lane * piece * 17) % 72)
}

function Lane({ lane, pieces }: { lane: number; pieces: number }): React.JSX.Element {
  const kind = DRAWN[lane % DRAWN.length]
  const Icon = CATEGORY_ICONS[kind]
  return (
    <div className={pieces === 0 ? 'lane waits' : 'lane'}>
      <span className={`icon-tile small tile-${kind}`}>
        <Icon size={15} />
      </span>
      <div className="pieces">
        {Array.from({ length: pieces }, (_, piece) => (
          <span className="piece" key={piece}>
            <span className="piece-fill" style={{ width: `${filled(lane, piece)}%` }} />
          </span>
        ))}
      </div>
    </div>
  )
}

/** The downloads that run at the same time, each cut into its connections, and one that waits. */
function Drawing({ settings }: { settings: Settings }): React.JSX.Element {
  const { maxSimultaneous: lanes, connectionsPerDownload: pieces } = settings
  const each = `${lanes} ${lanes === 1 ? 'download' : 'downloads'} at once, ${pieces} ${pieces === 1 ? 'connection' : 'connections'} each.`
  const together = settings.speedLimitOn
    ? ` Together they get ${limitInWords(settings.speedLimitKbps)} at most.`
    : ''
  return (
    // With many downloads the bars stand closer, in a drawing of the same height.
    <div className={lanes > 5 ? 'picture close' : 'picture'}>
      <div className="lanes" aria-hidden="true">
        {Array.from({ length: lanes }, (_, lane) => (
          <Lane key={lane} lane={lane} pieces={pieces} />
        ))}
        <Lane lane={lanes} pieces={0} />
      </div>
      <p className="picture-words">
        <strong>{each}</strong> The next one waits.{together}
      </p>
    </div>
  )
}

interface Props extends SectionState {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

export function SpeedSection({ settings, onChange, ...state }: Props): React.JSX.Element {
  return (
    <Section title="Speed" {...state}>
      <Drawing settings={settings} />
      <NumberLine
        label="Downloads at the same time"
        hint="From 1 to 10. The others wait in the queue."
        min={1}
        max={10}
        value={settings.maxSimultaneous}
        onSave={(maxSimultaneous) => onChange({ maxSimultaneous })}
      />
      <NumberLine
        label="Connections per download"
        hint="From 1 to 16. Used by downloads that start after the change."
        min={1}
        max={16}
        value={settings.connectionsPerDownload}
        onSave={(connectionsPerDownload) => onChange({ connectionsPerDownload })}
      />
      <SwitchLine
        label="Limit download speed"
        checked={settings.speedLimitOn}
        onSave={(on) => onChange({ speedLimitOn: on })}
      >
        <ShortField
          label="Speed limit (KB/s)"
          hint="For all file downloads together; each video gets the whole limit. 1024 KB/s is 1 MB/s."
          type="number"
          min={1}
          value={String(settings.speedLimitKbps)}
          presets={LIMITS}
          onSave={(text) => onChange({ speedLimitKbps: numberFrom(text) })}
        />
      </SwitchLine>
    </Section>
  )
}
