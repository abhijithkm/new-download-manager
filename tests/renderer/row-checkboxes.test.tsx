import { fireEvent, screen, within } from '@testing-library/react'
import userEvent, { type UserEvent } from '@testing-library/user-event'
import { row } from '../helpers/row'
import { renderApp } from './render-app'

// Rows are chosen by clicking them. Each row also has a tick box, and over the list stands a box
// for all of them. The box of a row is for the mouse: the row, which is the option of the list,
// says what is chosen to a screen reader, and the keyboard goes on using the row.

let user: UserEvent

beforeEach(() => {
  user = userEvent.setup()
})

const FOUR = [
  row({ id: 1, fileName: 'a.zip', status: 'running' }),
  row({ id: 2, fileName: 'b.zip', status: 'running' }),
  row({ id: 3, fileName: 'c.zip', status: 'running' }),
  row({ id: 4, fileName: 'd.zip', status: 'running' })
]

/** The row that a file name is in. */
function rowOf(name: string): HTMLElement {
  const found = screen.getByText(name).closest('li')
  if (!found) throw new Error(`no row for ${name}`)
  return found
}

/** The tick box of a row. It is hidden from a screen reader, so it is asked for as hidden. */
function boxOf(name: string): HTMLInputElement {
  return within(rowOf(name)).getByRole<HTMLInputElement>('checkbox', { hidden: true })
}

function optionOf(name: string): HTMLElement {
  return within(rowOf(name)).getByRole('option')
}

/** Which of these rows have their box ticked, in the order given. */
function ticked(...names: string[]): boolean[] {
  return names.map((name) => boxOf(name).checked)
}

function selectAll(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select all' })
}

/** Holds a key down while something is clicked. */
async function clickWith(key: 'Shift' | 'Control', target: HTMLElement): Promise<void> {
  await user.keyboard(`{${key}>}`)
  await user.click(target)
  await user.keyboard(`{/${key}}`)
}

describe('the tick box of a row', () => {
  it('is in every row, and ticked exactly when the row is selected', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, false, false, false])
    await user.click(screen.getByText('b.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, true, false, false])
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false',
      'false'
    ])
  })

  it('stands in the row before its icon, where it can be seen without the pointer over it', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    const first = rowOf('a.zip')
    expect(first.firstElementChild?.contains(boxOf('a.zip'))).toBe(true)
    expect(first.firstElementChild).not.toBe(optionOf('a.zip'))
    // The category tile is in the option, after it.
    expect(first.firstElementChild?.nextElementSibling).toBe(optionOf('a.zip'))
  })

  it('ticks one row on a click, and leaves the ticks of the others', async () => {
    const { api } = renderApp(FOUR)
    await user.click(await screen.findByText('a.zip'))
    await user.click(boxOf('c.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, false, true, false])
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([1, 3])
  })

  it('unticks that row alone on a second click', async () => {
    const { api } = renderApp(FOUR)
    await user.click(await screen.findByText('a.zip'))
    await user.click(boxOf('b.zip'))
    await user.click(boxOf('c.zip'))
    await user.click(boxOf('b.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, false, true, false])
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([1, 3])
  })

  it('extends a range on a Shift-click', async () => {
    const { api } = renderApp(FOUR)
    await user.click(await screen.findByText('b.zip'))
    await clickWith('Shift', boxOf('d.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, true, true, true])
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([2, 3, 4])
  })

  it('starts a range from a ticked box too, upwards as well', async () => {
    renderApp(FOUR)
    await user.click(await screen.findByText('a.zip'))
    await user.click(boxOf('c.zip'))
    await clickWith('Shift', boxOf('a.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, true, true, false])
  })

  it('leaves a click on the row itself as it was: one row, Ctrl for one more, Shift for a range', async () => {
    const { api } = renderApp(FOUR)
    await user.click(await screen.findByText('a.zip'))
    await clickWith('Control', screen.getByText('c.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, false, true, false])
    await user.click(screen.getByText('b.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, true, false, false])
    await clickWith('Shift', screen.getByText('d.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, true, true, true])
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([2, 3, 4])
  })

  it('is cleared by a click on the body of another row, which is then the only one chosen', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    await user.click(boxOf('a.zip'))
    await user.click(boxOf('c.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, false, true, false])
    await user.click(screen.getByText('b.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, true, false, false])
  })

  it('follows a right-click, which chooses the row it opens the menu of', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    fireEvent.contextMenu(optionOf('c.zip'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, false, true, false])
    expect(screen.getByRole('menu')).toBeVisible()
  })

  it('does not open a finished file on a double-click, which ticks and unticks it', async () => {
    const { api } = renderApp([row({ id: 9, fileName: 'done.zip', status: 'done' })])
    await screen.findByText('done.zip')
    await user.dblClick(boxOf('done.zip'))
    expect(api.openFile).not.toHaveBeenCalled()
    expect(boxOf('done.zip').checked).toBe(false)
  })

  it('leaves the More button and its menu as they were', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    await user.click(within(rowOf('b.zip')).getByRole('button', { name: 'More' }))
    expect(screen.getByRole('menu', { name: 'Actions for b.zip' })).toBeVisible()
  })

  it('is out of the way of a screen reader and of the Tab key, which keep the row', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    for (const name of ['a.zip', 'b.zip', 'c.zip', 'd.zip']) {
      const box = boxOf(name)
      expect(box).toHaveAttribute('aria-hidden', 'true')
      expect(box).toHaveAttribute('tabindex', '-1')
      // A control inside an option would be a control inside a list item of a list box.
      expect(optionOf(name).contains(box)).toBe(false)
    }
    // Of the checkboxes a screen reader finds, only the one for all of them is there.
    expect(screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))).toEqual([
      'Select all'
    ])
    // The row still tells what is chosen, and is the only stop of the row for the keyboard.
    await user.click(boxOf('b.zip'))
    expect(optionOf('b.zip')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('listbox', { name: 'Downloads' })).toHaveAttribute(
      'aria-multiselectable',
      'true'
    )
  })

  it('puts the keyboard on its row when it is clicked, so that the keys of the row go on', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    await user.click(boxOf('b.zip'))
    expect(optionOf('b.zip')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, false, true, false])
    expect(optionOf('c.zip')).toHaveFocus()
    await user.click(boxOf('d.zip'))
    await user.keyboard('{Delete}')
    expect(screen.getByText('Delete 2 downloads?')).toBeVisible()
  })

  it('leaves Space, the arrows and Ctrl+A to a row that has the keyboard', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    await user.click(boxOf('a.zip'))
    await user.click(boxOf('b.zip'))
    optionOf('d.zip').focus()
    await user.keyboard(' ')
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, false, false, true])
    await user.keyboard('{ArrowUp}')
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, false, true, false])
    await user.keyboard('{Control>}a{/Control}')
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, true, true, true])
  })

  it('lets the toolbar act on what was ticked', async () => {
    const { api } = renderApp([
      row({ id: 1, fileName: 'a.zip', status: 'paused' }),
      row({ id: 2, fileName: 'b.zip', status: 'failed', error: 'Network problem' }),
      row({ id: 3, fileName: 'c.zip', status: 'running' })
    ])
    await screen.findByText('a.zip')
    for (const name of ['Resume', 'Pause', 'Delete']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    await user.click(boxOf('a.zip'))
    await user.click(boxOf('b.zip'))
    for (const name of ['Resume', 'Pause', 'Delete']) {
      expect(screen.getByRole('button', { name })).toBeEnabled()
    }
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    expect(api.resume).toHaveBeenCalledWith([1])
    expect(api.retry).toHaveBeenCalledWith([2])
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([1, 2])
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete 2 downloads?')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(boxOf('a.zip'))
    await user.click(boxOf('b.zip'))
    for (const name of ['Resume', 'Pause', 'Delete']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
  })
})

describe('the select-all box over the list', () => {
  it('is not there while the list has no rows', async () => {
    renderApp([])
    expect(await screen.findByText('No downloads yet')).toBeVisible()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText('Select all')).toBeNull()
  })

  it('is not there in a category that has nothing in it, and is there again in the next', async () => {
    renderApp([row({ id: 1, fileName: 'movie.mp4', category: 'video' })])
    await screen.findByText('movie.mp4')
    expect(selectAll()).toBeVisible()
    await user.click(screen.getByRole('button', { name: /^Music/ }))
    expect(screen.getByText('No downloads in Music')).toBeVisible()
    expect(screen.queryByRole('checkbox')).toBeNull()
    await user.click(screen.getByRole('button', { name: /^Video/ }))
    expect(selectAll()).toBeVisible()
  })

  it('is there once the first row comes', async () => {
    const { pushRows } = renderApp([])
    await screen.findByText('No downloads yet')
    pushRows([row({ id: 1, fileName: 'a.zip' })])
    expect(selectAll()).toBeVisible()
  })

  it('stands over the rows, outside the list box', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    const list = screen.getByRole('listbox', { name: 'Downloads' })
    expect(list.contains(selectAll())).toBe(false)
    // Before the list in the page, so that Tab reaches it first.
    expect(
      selectAll().compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('says "Select all" while nothing is selected, and how many are selected after', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    expect(screen.getByText('Select all')).toBeVisible()
    expect(screen.queryByText(/selected$/)).toBeNull()
    await user.click(boxOf('a.zip'))
    expect(screen.getByText('1 selected')).toBeVisible()
    expect(screen.queryByText('Select all')).toBeNull()
    await user.click(boxOf('c.zip'))
    expect(screen.getByText('2 selected')).toBeVisible()
    // The range runs from the box that was ticked last.
    await clickWith('Shift', boxOf('a.zip'))
    expect(screen.getByText('3 selected')).toBeVisible()
    await user.click(boxOf('a.zip'))
    await user.click(boxOf('b.zip'))
    await user.click(boxOf('c.zip'))
    expect(screen.getByText('Select all')).toBeVisible()
  })

  it('keeps its name, "Select all", whatever the text beside it says', async () => {
    renderApp(FOUR)
    await user.click(await screen.findByText('a.zip'))
    expect(screen.getByText('1 selected')).toBeVisible()
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toBeVisible()
    // The count is what the box says of itself, once there is one.
    expect(selectAll()).toHaveAccessibleDescription('1 selected')
    await user.click(boxOf('a.zip'))
    expect(selectAll()).toHaveAccessibleDescription('')
  })

  it('is empty while none are selected, half ticked while some are, and ticked while all are', async () => {
    renderApp(FOUR)
    await screen.findByText('a.zip')
    expect(selectAll()).not.toBeChecked()
    expect(selectAll()).not.toBePartiallyChecked()

    await user.click(boxOf('b.zip'))
    expect(selectAll()).toBePartiallyChecked()
    expect(selectAll()).not.toBeChecked()

    await user.click(boxOf('a.zip'))
    await user.click(boxOf('c.zip'))
    expect(selectAll()).toBePartiallyChecked()
    await user.click(boxOf('d.zip'))
    expect(selectAll()).toBeChecked()
    expect(selectAll()).not.toBePartiallyChecked()

    await user.click(boxOf('d.zip'))
    expect(selectAll()).toBePartiallyChecked()
  })

  it('selects every row on a click, from none and from some', async () => {
    const { api } = renderApp(FOUR)
    await screen.findByText('a.zip')
    await user.click(selectAll())
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, true, true, true])
    expect(screen.getByText('4 selected')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([1, 2, 3, 4])

    await user.click(screen.getByText('a.zip'))
    expect(selectAll()).toBePartiallyChecked()
    await user.click(selectAll())
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, true, true, true])
    expect(selectAll()).toBeChecked()
  })

  it('clears the selection on a click while all are selected', async () => {
    const { api } = renderApp(FOUR)
    await screen.findByText('a.zip')
    await user.click(selectAll())
    await user.click(selectAll())
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([false, false, false, false])
    expect(selectAll()).not.toBeChecked()
    expect(screen.getByText('Select all')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled()
    expect(api.pause).not.toHaveBeenCalled()
  })

  it('is clicked as well by its text', async () => {
    renderApp(FOUR)
    await user.click(await screen.findByText('Select all'))
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, true, true, true])
  })

  it('selects only what the category shows, and counts only that', async () => {
    const { api } = renderApp([
      row({ id: 1, fileName: 'movie.mp4', category: 'video', status: 'running' }),
      row({ id: 2, fileName: 'clip.mp4', category: 'video', status: 'running' }),
      row({ id: 3, fileName: 'a.zip', category: 'archives', status: 'running' })
    ])
    await user.click(await screen.findByRole('button', { name: /^Archives/ }))
    await user.click(selectAll())
    expect(screen.getByText('1 selected')).toBeVisible()
    expect(selectAll()).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([3])

    await user.click(screen.getByRole('button', { name: /^Video/ }))
    // A change of category drops the selection, as it did before.
    expect(screen.getByText('Select all')).toBeVisible()
    expect(selectAll()).not.toBeChecked()
    await user.click(selectAll())
    expect(screen.getByText('2 selected')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(api.pause).toHaveBeenLastCalledWith([1, 2])
  })

  it('does not count a selected row that the category no longer shows', async () => {
    const { pushRows } = renderApp([
      row({ id: 1, fileName: 'movie.mp4', category: 'video', status: 'running' }),
      row({ id: 2, fileName: 'clip.mp4', category: 'video', status: 'running' })
    ])
    await user.click(await screen.findByRole('button', { name: /^Video/ }))
    await user.click(boxOf('movie.mp4'))
    expect(screen.getByText('1 selected')).toBeVisible()
    // Its type is changed under the pointer: it stays selected, and is out of Video now.
    pushRows([
      row({ id: 1, fileName: 'movie.mp4', category: 'archives', status: 'running' }),
      row({ id: 2, fileName: 'clip.mp4', category: 'video', status: 'running' })
    ])
    expect(screen.queryByText('movie.mp4')).toBeNull()
    expect(screen.getByText('Select all')).toBeVisible()
    expect(selectAll()).not.toBeChecked()
    expect(selectAll()).not.toBePartiallyChecked()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('never selects a row that the category hides, not even when it comes into view later', async () => {
    const { pushRows } = renderApp([
      row({ id: 1, fileName: 'movie.mp4', category: 'video', status: 'running' }),
      row({ id: 2, fileName: 'a.zip', category: 'archives', status: 'running' }),
      row({ id: 3, fileName: 'b.zip', category: 'archives', status: 'running' })
    ])
    await user.click(await screen.findByRole('button', { name: /^Archives/ }))
    await user.click(selectAll())
    expect(screen.getByText('2 selected')).toBeVisible()
    // The video is now an archive. It was hidden when "Select all" was used.
    pushRows([
      row({ id: 1, fileName: 'movie.mp4', category: 'archives', status: 'running' }),
      row({ id: 2, fileName: 'a.zip', category: 'archives', status: 'running' }),
      row({ id: 3, fileName: 'b.zip', category: 'archives', status: 'running' })
    ])
    expect(ticked('movie.mp4', 'a.zip', 'b.zip')).toEqual([false, true, true])
    expect(screen.getByText('2 selected')).toBeVisible()
    expect(selectAll()).toBePartiallyChecked()
  })

  it('follows Ctrl+A, and rows that go away', async () => {
    const { pushRows } = renderApp(FOUR)
    await user.click(await screen.findByText('a.zip'))
    await user.keyboard('{Control>}a{/Control}')
    expect(screen.getByText('4 selected')).toBeVisible()
    expect(selectAll()).toBeChecked()
    pushRows([FOUR[0], FOUR[1]])
    expect(screen.getByText('2 selected')).toBeVisible()
    expect(selectAll()).toBeChecked()
    pushRows([row({ id: 5, fileName: 'e.zip', status: 'running' })])
    expect(screen.getByText('Select all')).toBeVisible()
    expect(selectAll()).not.toBeChecked()
  })

  it('is reached by Tab after the toolbar and before the rows, and Space turns it', async () => {
    renderApp([
      row({ id: 1, fileName: 'a.zip', status: 'done' }),
      row({ id: 2, fileName: 'b.zip', status: 'done' })
    ])
    await screen.findByText('a.zip')
    screen.getByRole('button', { name: 'Clear finished' }).focus()
    await user.tab()
    expect(selectAll()).toHaveFocus()

    await user.keyboard(' ')
    expect(selectAll()).toBeChecked()
    expect(ticked('a.zip', 'b.zip')).toEqual([true, true])
    expect(screen.getByText('2 selected')).toBeVisible()
    await user.keyboard(' ')
    expect(selectAll()).not.toBeChecked()
    expect(ticked('a.zip', 'b.zip')).toEqual([false, false])

    // The next stop is the first row, and no box of a row is a stop.
    await user.tab()
    expect(optionOf('a.zip')).toHaveFocus()
    await user.tab()
    expect(within(rowOf('a.zip')).getByRole('button', { name: 'More' })).toHaveFocus()
    await user.tab()
    expect(optionOf('b.zip')).toHaveFocus()
  })

  it('turns half ticked into all with Space', async () => {
    renderApp(FOUR)
    await user.click(await screen.findByText('a.zip'))
    selectAll().focus()
    await user.keyboard(' ')
    expect(ticked('a.zip', 'b.zip', 'c.zip', 'd.zip')).toEqual([true, true, true, true])
  })
})
