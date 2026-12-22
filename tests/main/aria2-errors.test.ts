import { reasonFor } from '../../src/main/engine/aria2/errors'

it.each([
  ['3', '', 'File not found on server'],
  ['2', '', 'Network problem'],
  ['6', '', 'Network problem'],
  ['9', '', 'Disk full'],
  ['19', '', 'Server name could not be found'],
  ['24', '', 'Login required'],
  ['8', '', 'Server does not allow resuming'],
  ['22', '', 'Server gave an unexpected answer'],
  ['23', '', 'Server gave an unexpected answer'],
  ['29', '', 'Server is busy, try later'],
  ['13', '', 'A file with this name is already there'],
  ['1', 'something odd', 'something odd'],
  ['1', '', 'Download failed']
])('reasonFor(%s) is %s', (c, m, want) => expect(reasonFor(c, m)).toBe(want))
