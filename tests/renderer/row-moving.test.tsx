import { screen, within } from '@testing-library/react'
import { MOVING_NOTE } from '../../src/shared/types'
import { factsLine, isMoving } from '../../src/renderer/src/lib/format'
import { row } from '../helpers/row'
import { renderApp } from './render-app'

// A download that is whole, in the folder of unfinished downloads, on its way to its place: its
// row is at 100 % and says where the file goes, in place of the speed and the connections.

const MOVING = {
  status: 'running' as const,
  doneBytes: 1000,
  totalBytes: 1000,
  speedBps: 0,
  connections: 0,
  folder: 'D:\\Downloads\\Archives',
  note: `${MOVING_NOTE}D:\\Downloads\\Archives`
}

describe('a row whose file is on its way to its place', () => {
  it('is known by the note the manager gives it, and only while it runs', () => {
    expect(isMoving(row(MOVING))).toBe(true)
    expect(isMoving(row({ ...MOVING, status: 'failed' }))).toBe(false)
    expect(isMoving(row({ ...MOVING, status: 'done' }))).toBe(false)
    expect(isMoving(row({ ...MOVING, note: null }))).toBe(false)
    expect(isMoving(row({ ...MOVING, note: 'File changed on server, restarted from zero' }))).toBe(
      false
    )
  })

  it('says where the file goes in its line, with no speed and no connections', () => {
    expect(factsLine(row(MOVING))).toBe('1000 B · moving to Archives')
  })

  it('says it in the list once, and not again in a note under the line', async () => {
    renderApp([row({ ...MOVING, id: 1, fileName: 'a.zip' })])
    const item = (await screen.findByText('a.zip')).closest('li') as HTMLElement
    expect(within(item).getByText(/moving to Archives/)).toBeTruthy()
    expect(within(item).queryByText(/Moving to D:/)).toBeNull()
    expect(within(item).queryByText(/connections/)).toBeNull()
  })

  it('shows another note as it always did', async () => {
    renderApp([row({ id: 1, fileName: 'a.zip', status: 'paused', note: 'File changed on server' })])
    const item = (await screen.findByText('a.zip')).closest('li') as HTMLElement
    expect(within(item).getByText('File changed on server')).toBeTruthy()
  })
})
