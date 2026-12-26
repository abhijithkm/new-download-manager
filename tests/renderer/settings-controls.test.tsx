import { act, render, screen } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { useState } from 'react'
import {
  NumberLine,
  SavedInput,
  SwitchLine,
  TagsLine
} from '../../src/renderer/src/components/settings/controls'
import { ReopenSection } from '../../src/renderer/src/lib/useSaving'
import { endingsFrom } from '../../src/renderer/src/lib/typed'

/** A main process that answers only when the test says so, one question after the other. */
interface Slow<T> {
  /** What it was asked to save, in order. */
  asked: T[]
  /** Answers the oldest open question: takes the value, or refuses it with a reason. */
  answer(reason?: string): Promise<void>
}
type Child<T> = (saved: T, save: (next: T) => Promise<void>) => React.JSX.Element

function slow<T>(first: T): Slow<T> & { Host: React.FC<{ children: Child<T> }> } {
  const asked: T[] = []
  const open: ((reason?: string) => void)[] = []
  function Host({ children }: { children: Child<T> }): React.JSX.Element {
    const [saved, setSaved] = useState(first)
    return children(saved, (next) => {
      asked.push(next)
      return new Promise((resolve, reject) => {
        open.push((reason) => {
          if (reason) reject(new Error(reason))
          else {
            setSaved(next)
            resolve()
          }
        })
      })
    })
  }
  return { asked, answer: (reason) => act(async () => open.shift()?.(reason)), Host }
}

let user: UserEvent

beforeEach(() => {
  user = userEvent.setup()
})

describe('a number with minus and plus', () => {
  const field = (): HTMLElement => screen.getByLabelText('Downloads at the same time')
  const more = (): HTMLElement =>
    screen.getByRole('button', { name: 'More downloads at the same time' })
  const fewer = (): HTMLElement =>
    screen.getByRole('button', { name: 'Fewer downloads at the same time' })

  function show(first = 3): Slow<number> {
    const { Host, ...rest } = slow(first)
    render(
      <Host>
        {(value, onSave) => (
          <NumberLine
            label="Downloads at the same time"
            hint="From 1 to 10."
            min={1}
            max={10}
            value={value}
            onSave={onSave}
          />
        )}
      </Host>
    )
    return rest
  }

  it('counts every quick click, also while the last number is still being saved', async () => {
    const { asked, answer } = show()
    await user.click(more())
    await user.click(more())
    expect(asked).toEqual([4, 5])
    // The first answer says 4. The field stays at 5, or a third click would go back to 5.
    await answer()
    expect(field()).toHaveValue(5)
    await user.click(more())
    expect(asked).toEqual([4, 5, 6])
    await answer()
    await answer()
    expect(field()).toHaveValue(6)
  })

  it('goes back to the saved number when it is clicked up and down before the first answer', async () => {
    const { asked, answer } = show()
    await user.click(more())
    await user.click(fewer())
    expect(asked).toEqual([4, 3])
    await answer()
    await answer()
    expect(field()).toHaveValue(3)
  })

  it('stops at the smallest and the largest number, and the button keeps the keyboard', async () => {
    const { asked, answer } = show(9)
    expect(more()).not.toHaveAttribute('aria-disabled', 'true')
    more().focus()
    await user.keyboard('{Enter}')
    await answer()
    expect(more()).toHaveAttribute('aria-disabled', 'true')
    expect(more()).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(asked).toEqual([10])
  })

  it('counts from what was typed, and from the saved number when nothing is there', async () => {
    const { asked, answer } = show()
    await user.clear(field())
    await user.type(field(), '7')
    await user.click(more())
    expect(asked).toEqual([7, 8])
    await answer()
    await answer()
    await user.clear(field())
    await user.click(fewer())
    // Leaving the empty field asks to save it, and the main process refuses that.
    await answer('Downloads at the same time must be a whole number from 1 to 10')
    await answer()
    expect(asked.slice(2)).toEqual([Number.NaN, 7])
    expect(field()).toHaveValue(7)
  })

  it('goes back and says why when the number is refused', async () => {
    const { answer } = show()
    await user.clear(field())
    await user.type(field(), '99{Enter}')
    await answer('Downloads at the same time must be a whole number from 1 to 10')
    expect(field()).toHaveValue(3)
    expect(field()).toBeInvalid()
    expect(field()).toHaveAccessibleDescription(
      'From 1 to 10. Downloads at the same time must be a whole number from 1 to 10'
    )
  })
})

describe('a field that is typed in', () => {
  it('keeps what is typed while the text before it is still being saved', async () => {
    const { Host, asked, answer } = slow('D:\\a')
    render(
      <Host>{(value, onSave) => <SavedInput label="Folder" value={value} onSave={onSave} />}</Host>
    )
    const field = screen.getByLabelText('Folder')
    await user.type(field, 'b{Enter}c')
    await answer()
    expect(field).toHaveValue('D:\\abc')
    await user.tab()
    expect(asked).toEqual(['D:\\ab', 'D:\\abc'])
  })

  it('brings its section back when the text is refused', async () => {
    const { Host, answer } = slow('a')
    const reopen = vi.fn()
    render(
      <ReopenSection value={reopen}>
        <Host>{(value, onSave) => <SavedInput label="Name" value={value} onSave={onSave} />}</Host>
      </ReopenSection>
    )
    await user.type(screen.getByLabelText('Name'), 'b{Enter}')
    expect(reopen).not.toHaveBeenCalled()
    await answer('Not like that')
    expect(reopen).toHaveBeenCalledTimes(1)
  })
})

describe('a switch', () => {
  it('shows what is saved until the change is', async () => {
    const { Host, asked, answer } = slow(false)
    render(
      <Host>
        {(on, onSave) => <SwitchLine label="Start with Windows" checked={on} onSave={onSave} />}
      </Host>
    )
    const box = screen.getByRole('switch', { name: 'Start with Windows' })
    await user.click(box)
    expect(asked).toEqual([true])
    expect(box).not.toBeChecked()
    await answer()
    expect(box).toBeChecked()
    // The name belongs to it as well: a click there switches.
    await user.click(screen.getByText('Start with Windows'))
    expect(asked).toEqual([true, false])
  })
})

describe('a list of tags', () => {
  const field = (): HTMLElement => screen.getByLabelText('Blocked file types')
  const tags = (): string[] =>
    screen.queryAllByRole('listitem').map((item) => item.textContent ?? '')

  function show(first: string[] = []): Slow<string[]> {
    const { Host, ...rest } = slow(first)
    render(
      <Host>
        {(values, onSave) => (
          <TagsLine
            label="Blocked file types"
            hint="The browser keeps these files."
            placeholder="pdf, txt"
            values={values}
            parse={endingsFrom}
            onSave={onSave}
          />
        )}
      </Host>
    )
    return rest
  }

  it('gets one on Enter, and the field is ready for the next', async () => {
    const { asked, answer } = show(['pdf'])
    await user.type(field(), '.ZIP{Enter}')
    expect(asked).toEqual([['pdf', 'zip']])
    expect(field()).toHaveValue('')
    expect(field()).toHaveFocus()
    await answer()
    expect(tags()).toEqual(['pdf', 'zip'])
  })

  it('gets several from a list with commas, when the field is left', async () => {
    const { asked } = show()
    await user.click(field())
    await user.paste('pdf, txt; pdf')
    expect(asked).toEqual([])
    await user.tab()
    expect(asked).toEqual([['pdf', 'txt']])
  })

  it('loses none when the next one comes while the last is still being saved', async () => {
    const { asked, answer } = show()
    await user.type(field(), 'pdf{Enter}txt{Enter}')
    expect(asked).toEqual([['pdf'], ['pdf', 'txt']])
    await answer()
    await answer()
    expect(tags()).toEqual(['pdf', 'txt'])
  })

  it('asks for nothing when the tag is there already', async () => {
    const { asked } = show(['pdf'])
    await user.type(field(), 'PDF{Enter}')
    expect(asked).toEqual([])
    expect(field()).toHaveValue('')
  })

  it('can be read whole where there is no room for all of it', () => {
    const name = 'a-very-long-name.of-a-site.example.com'
    show([name])
    expect(screen.getByText(name)).toHaveAttribute('title', name)
  })

  it('loses one by its cross, and the keyboard goes to the field', async () => {
    const { asked, answer } = show(['pdf', 'txt'])
    await user.click(screen.getByRole('button', { name: 'Remove pdf' }))
    expect(asked).toEqual([['txt']])
    await answer()
    expect(tags()).toEqual(['txt'])
    expect(field()).toHaveFocus()
  })

  it('loses one by its cross also while another is being typed, which stays in the field', async () => {
    const { asked, answer } = show(['pdf', 'txt'])
    await user.type(field(), 'zip')
    await user.click(screen.getByRole('button', { name: 'Remove pdf' }))
    expect(asked).toEqual([['txt']])
    expect(field()).toHaveValue('zip')
    expect(field()).toHaveFocus()
    await answer()
    await user.tab()
    expect(asked).toEqual([['txt'], ['txt', 'zip']])
  })

  it('loses the reason with the refused one', async () => {
    const { answer } = show()
    await user.type(field(), 'a/b{Enter}')
    await answer('No')
    expect(screen.getByRole('alert')).toHaveTextContent('No')
    await user.clear(field())
    await user.tab()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(field()).toBeValid()
  })

  it('leaves a refused one in the field, with the reason', async () => {
    const { answer } = show(['pdf'])
    await user.type(field(), 'a/b{Enter}')
    await answer('A file ending has only letters and digits')
    expect(tags()).toEqual(['pdf'])
    expect(field()).toHaveValue('a/b')
    expect(field()).toBeInvalid()
    expect(field()).toHaveAccessibleDescription(
      'The browser keeps these files. A file ending has only letters and digits'
    )
  })

  it('gives everything back that was refused, not only the last', async () => {
    const { answer } = show()
    await user.type(field(), 'a/b{Enter}txt{Enter}')
    // The second list has the bad one in it as well.
    await answer('No')
    await answer('No')
    expect(tags()).toEqual([])
    expect(endingsFrom((field() as HTMLInputElement).value).sort()).toEqual(['a/b', 'txt'])
  })
})
