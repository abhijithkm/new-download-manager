import { useId, useRef, useState } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import type { Theme } from '../../../../shared/types'
import { reasonOf } from '../../lib/reason'
import { THEMES } from '../../lib/settingsWords'
import { numberFrom } from '../../lib/typed'
import { useField, useSaving } from '../../lib/useSaving'

// ---- What every setting has --------------------------------------------------

interface Description {
  hintId: string
  errorId: string
  /** For the control: its hint, and the reason of a refusal while there is one. */
  describedBy: string | undefined
}

function useDescription(hint: string | string[] | undefined, error: string | null): Description {
  const hintId = useId()
  const errorId = useId()
  const ids = [hint && hint.length > 0 ? hintId : null, error ? errorId : null]
  return { hintId, errorId, describedBy: ids.filter(Boolean).join(' ') || undefined }
}

/** Why a value was refused. */
export function Refusal({
  id,
  error
}: {
  id: string
  error: string | null
}): React.JSX.Element | null {
  return error === null ? null : (
    <p id={id} role="alert" className="field-error">
      {error}
    </p>
  )
}

interface LineProps extends Omit<Description, 'describedBy'> {
  /** The name, tied to its control by whoever draws the line. */
  name: React.ReactNode
  /** One paragraph, or several. */
  hint?: string | string[]
  error: string | null
  /** What stands under the line and belongs to it. */
  below?: React.ReactNode
  children: React.ReactNode
}

/** One setting: its name and hint on the left, its control on the right. */
export function Line({
  name,
  hint,
  hintId,
  error,
  errorId,
  below,
  children
}: LineProps): React.JSX.Element {
  const hints = [hint ?? []].flat()
  return (
    <div className="line">
      <div className="line-text">
        {name}
        {hints.length > 0 && (
          <div id={hintId}>
            {hints.map((text) => (
              <p className="line-hint" key={text}>
                {text}
              </p>
            ))}
          </div>
        )}
      </div>
      {children}
      {(below || error) && (
        <div className="line-below">
          {below}
          <Refusal id={errorId} error={error} />
        </div>
      )}
    </div>
  )
}

// ---- Switches ------------------------------------------------------------------

interface SwitchProps {
  label: string
  /** One paragraph, or several. */
  hint?: string | string[]
  checked: boolean
  onSave(checked: boolean): Promise<void>
}

interface BoxProps {
  id: string
  checked: boolean
  describedBy: string | undefined
  onChange(checked: boolean): void
}

/** The switch itself. It always shows what is saved, so a refused one falls back by itself. */
function Box({ id, checked, describedBy, onChange }: BoxProps): React.JSX.Element {
  return (
    <input
      id={id}
      type="checkbox"
      role="switch"
      className="switch"
      checked={checked}
      aria-describedby={describedBy}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

interface SwitchLineProps extends SwitchProps {
  /** What belongs to the setting and counts only while it is on. */
  children?: React.ReactNode
}

export function SwitchLine({
  label,
  hint,
  checked,
  onSave,
  children
}: SwitchLineProps): React.JSX.Element {
  const id = useId()
  const { error, save } = useSaving()
  const { describedBy, ...ids } = useDescription(hint, error)
  return (
    <Line
      name={
        <label className="line-name" htmlFor={id}>
          {label}
        </label>
      }
      hint={hint}
      error={error}
      below={checked && children}
      {...ids}
    >
      <Box
        id={id}
        checked={checked}
        describedBy={describedBy}
        onChange={(on) => void save(() => onSave(on))}
      />
    </Line>
  )
}

/** The switch of a whole section, beside the title. */
export function SectionSwitch({ label, hint, checked, onSave }: SwitchProps): React.JSX.Element {
  const id = useId()
  const { error, save } = useSaving()
  const { hintId, errorId, describedBy } = useDescription(hint, error)
  return (
    <>
      <div className="section-switch">
        <label htmlFor={id}>{label}</label>
        <Box
          id={id}
          checked={checked}
          describedBy={describedBy}
          onChange={(on) => void save(() => onSave(on))}
        />
      </div>
      <div className="section-lead">
        <div id={hintId}>
          {[hint ?? []].flat().map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
        <Refusal id={errorId} error={error} />
      </div>
    </>
  )
}

// ---- Fields that are typed in ----------------------------------------------------

interface SavedInputProps {
  id?: string
  /** The field's name, where no label stands beside it. */
  label?: string
  /** The id of the hint that describes it. */
  describedBy?: string
  /** The saved value, as the field shows it. */
  value: string
  placeholder?: string
  /** Adds a Browse button with this name. The folder picked is saved at once. */
  browse?: string
  onSave(text: string): Promise<void>
}

/** A field that saves when it is left or Enter is pressed. The reason of a refusal stands under it. */
export function SavedInput({
  id,
  label,
  describedBy,
  value,
  placeholder,
  browse,
  onSave
}: SavedInputProps): React.JSX.Element {
  const errorId = useId()
  const field = useField(value, onSave)
  /** Why no folder could be picked. */
  const [problem, setProblem] = useState<string | null>(null)
  const error = field.error ?? problem

  async function pick(): Promise<void> {
    setProblem(null)
    try {
      const folder = await window.api.pickFolder()
      if (folder !== null) await field.save(folder)
    } catch (err) {
      setProblem(reasonOf(err))
    }
  }

  return (
    <div className="control">
      <div className="control-line">
        <input
          id={id}
          className="field"
          type="text"
          aria-label={label}
          aria-describedby={[describedBy, error && errorId].filter(Boolean).join(' ') || undefined}
          aria-invalid={error !== null}
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          value={field.text}
          onChange={(e) => {
            setProblem(null)
            field.edit(e.target.value)
          }}
          onBlur={() => void field.save(field.text)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void field.save(field.text)
          }}
        />
        {browse && (
          <button type="button" className="button" aria-label={browse} onClick={() => void pick()}>
            Browse
          </button>
        )}
      </div>
      <Refusal id={errorId} error={error} />
    </div>
  )
}

interface ShortFieldProps {
  label: string
  /** The hint stands under the field. */
  hint?: string
  type: 'number' | 'time'
  min?: number
  max?: number
  value: string
  /** Values to pick with one click. */
  presets?: { value: string; label: string }[]
  onSave(text: string): Promise<void>
}

/** A short field with its name beside it, as it stands inside a line. */
export function ShortField({
  label,
  hint,
  type,
  min,
  max,
  value,
  presets = [],
  onSave
}: ShortFieldProps): React.JSX.Element {
  const id = useId()
  const field = useField(value, onSave)
  const { hintId, errorId, describedBy } = useDescription(hint, field.error)
  return (
    <div className="short">
      <div className="short-line">
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          className="field"
          type={type}
          min={min}
          max={max}
          autoComplete="off"
          aria-describedby={describedBy}
          aria-invalid={field.error !== null}
          value={field.text}
          onChange={(e) => field.edit(e.target.value)}
          onBlur={() => void field.save(field.text)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void field.save(field.text)
          }}
        />
        {presets.map((preset) => (
          <button
            type="button"
            key={preset.value}
            className="preset"
            aria-pressed={field.text === preset.value}
            onClick={() => void field.save(preset.value)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      {hint && (
        <p id={hintId} className="line-hint">
          {hint}
        </p>
      )}
      <Refusal id={errorId} error={field.error} />
    </div>
  )
}

interface NumberLineProps {
  label: string
  hint: string
  min: number
  max: number
  value: number
  onSave(value: number): Promise<void>
}

/** A number with minus and plus beside it. */
export function NumberLine({
  label,
  hint,
  min,
  max,
  value,
  onSave
}: NumberLineProps): React.JSX.Element {
  const id = useId()
  const field = useField(String(value), (text) => onSave(numberFrom(text)))
  const { describedBy, ...ids } = useDescription(hint, field.error)
  const typed = numberFrom(field.text)
  const now = Number.isFinite(typed) ? typed : value
  const what = label.charAt(0).toLowerCase() + label.slice(1)

  function step(by: number): void {
    const next = Math.min(max, Math.max(min, now + by))
    if (next !== now) void field.save(String(next))
  }

  return (
    <Line
      name={
        <label className="line-name" htmlFor={id}>
          {label}
        </label>
      }
      hint={hint}
      error={field.error}
      {...ids}
    >
      <div className="stepper">
        {/* Not disabled at the end of the range: the button would lose the keyboard. */}
        <button
          type="button"
          aria-label={`Fewer ${what}`}
          aria-disabled={now <= min}
          onClick={() => step(-1)}
        >
          <Minus size={15} aria-hidden="true" />
        </button>
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          autoComplete="off"
          aria-describedby={describedBy}
          aria-invalid={field.error !== null}
          value={field.text}
          onChange={(e) => field.edit(e.target.value)}
          onBlur={() => void field.save(field.text)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void field.save(field.text)
          }}
        />
        <button
          type="button"
          aria-label={`More ${what}`}
          aria-disabled={now >= max}
          onClick={() => step(1)}
        >
          <Plus size={15} aria-hidden="true" />
        </button>
      </div>
    </Line>
  )
}

interface TagsLineProps {
  label: string
  hint: string
  placeholder: string
  /** Words without a space in them. */
  values: string[]
  /** What is typed, as the tags it stands for. */
  parse(text: string): string[]
  onSave(values: string[]): Promise<void>
}

function words(text: string): string[] {
  return text === '' ? [] : text.split(' ')
}

/** A list of words, each with a cross, and a field that adds more. */
export function TagsLine({
  label,
  hint,
  placeholder,
  values,
  parse,
  onSave
}: TagsLineProps): React.JSX.Element {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  /** The list as one text: so a tag counts from the last one while that is still being saved. */
  const list = useField(values.join(' '), (text) => onSave(words(text)))
  const [typed, setTyped] = useState('')
  const { describedBy, ...ids } = useDescription(hint, list.error)
  const tags = words(list.text)

  async function add(): Promise<void> {
    const more = parse(typed)
    setTyped('')
    if (more.length === 0) {
      list.forget()
      return
    }
    if (await list.save([...new Set([...tags, ...more])].join(' '))) return
    // Refused: it goes back into the field, before what has been typed since.
    setTyped((now) => (now === '' ? typed : `${typed}, ${now}`))
  }

  function remove(tag: string): void {
    void list.save(tags.filter((other) => other !== tag).join(' '))
    // The button goes with its tag, and the keyboard would go with the button.
    input.current?.focus()
  }

  return (
    <Line
      name={
        <label className="line-name" htmlFor={id}>
          {label}
        </label>
      }
      hint={hint}
      error={list.error}
      {...ids}
    >
      <div className="tokens">
        <ul>
          {tags.map((tag) => (
            <li className="token" key={tag}>
              <span title={tag}>{tag}</span>
              <button
                type="button"
                aria-label={`Remove ${tag}`}
                // The field keeps the keyboard. Left, it would add what is typed in it, and the
                // cross would move away from the mouse before the button is up again.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => remove(tag)}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        <input
          ref={input}
          id={id}
          className="field"
          type="text"
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          aria-describedby={describedBy}
          aria-invalid={list.error !== null}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => void add()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add()
          }}
        />
      </div>
    </Line>
  )
}

// ---- One of several --------------------------------------------------------------

interface ChoiceLineProps<T extends string> {
  label: string
  hint: string
  value: T
  choices: { value: T; label: string }[]
  onSave(value: T): Promise<void>
}

/** A list box that saves at once. Like a switch it always shows what is saved. */
export function ChoiceLine<T extends string>({
  label,
  hint,
  value,
  choices,
  onSave
}: ChoiceLineProps<T>): React.JSX.Element {
  const id = useId()
  const { error, save } = useSaving()
  const { describedBy, ...ids } = useDescription(hint, error)
  return (
    <Line
      name={
        <label className="line-name" htmlFor={id}>
          {label}
        </label>
      }
      hint={hint}
      error={error}
      {...ids}
    >
      <select
        id={id}
        className="field select"
        aria-describedby={describedBy}
        value={value}
        onChange={(e) => {
          const next = e.target.value as T
          void save(() => onSave(next))
        }}
      >
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </Line>
  )
}

interface ThemeLineProps {
  value: Theme
  onSave(value: Theme): Promise<void>
}

/** The three themes as buttons of which one is down. */
export function ThemeLine({ value, onSave }: ThemeLineProps): React.JSX.Element {
  const nameId = useId()
  const group = useId()
  const { error, save } = useSaving()
  const hint = 'System follows Windows.'
  const { describedBy, ...ids } = useDescription(hint, error)
  return (
    <Line
      name={
        <span id={nameId} className="line-name">
          Theme
        </span>
      }
      hint={hint}
      error={error}
      {...ids}
    >
      <div
        className="segments"
        role="radiogroup"
        aria-labelledby={nameId}
        aria-describedby={describedBy}
      >
        {THEMES.map((theme) => (
          <label className="segment" key={theme.value}>
            <input
              type="radio"
              name={group}
              value={theme.value}
              checked={theme.value === value}
              onChange={() => void save(() => onSave(theme.value))}
            />
            {theme.label}
          </label>
        ))}
      </div>
    </Line>
  )
}
