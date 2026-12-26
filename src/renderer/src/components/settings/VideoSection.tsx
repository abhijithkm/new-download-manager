import { useState } from 'react'
import {
  VIDEO_QUALITIES,
  type Settings,
  type VideoEngineStatus,
  type VideoQuality
} from '../../../../shared/types'
import { reasonOf } from '../../lib/reason'
import { useLiveStatus } from '../../lib/useLiveStatus'
import { ChoiceLine } from './controls'
import { Section, type SectionState } from './Section'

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

interface Props extends SectionState {
  settings: Settings
  onChange(patch: Partial<Settings>): Promise<void>
}

/** The preferred quality, and how the video engine stands. */
export function VideoSection({ settings, onChange, ...state }: Props): React.JSX.Element {
  /** null until the main process has said how the engine stands. */
  const [status] = useLiveStatus(
    () => window.api.videoEngineStatus(),
    (cb) => window.api.onVideoEngineStatus(cb)
  )
  const [result, setResult] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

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
    <Section title="Video" {...state}>
      <ChoiceLine
        label="Preferred quality"
        hint="Chosen first when a video offers several qualities. If a video has no such quality, the next lower one is chosen."
        value={settings.videoQuality}
        choices={VIDEO_QUALITIES.map((value) => ({ value, label: QUALITY_LABELS[value] }))}
        onSave={(videoQuality) => onChange({ videoQuality })}
      />
      <div className="line">
        <div className="line-text">
          {status && (
            <p className="line-name" role="status">
              {engineLine(status)}
            </p>
          )}
          {result && (
            <p className="section-note" role="status">
              {result}
            </p>
          )}
          {problem && (
            <p role="alert" className="field-error">
              {problem}
            </p>
          )}
        </div>
        <button
          type="button"
          className="button"
          disabled={status?.state !== 'ready'}
          onClick={updateEngine}
        >
          Update video engine
        </button>
      </div>
    </Section>
  )
}
