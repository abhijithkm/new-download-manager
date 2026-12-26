import { isRefusal, isUnshared, reasonFor } from '../../src/main/engine/aria2/errors'

const STATUS = 'The response status is not successful. status='

it.each([
  ['3', ''],
  ['23', ''],
  ['24', ''],
  ['22', `${STATUS}403`],
  ['22', `${STATUS}410`],
  ['22', '']
])('isRefusal(%s, %j): the server answered, but not with the file', (code, message) =>
  expect(isRefusal(code, message)).toBe(true)
)

it.each([
  ['22', `${STATUS}500`],
  ['22', `${STATUS}503`],
  ['22', `${STATUS}599`],
  ['2', ''],
  ['9', ''],
  ['29', ''],
  ['', '']
])('isRefusal(%s, %j): not a refusal', (code, message) =>
  expect(isRefusal(code, message)).toBe(false)
)

/** aria2's last word on a torrent of which nobody gave it a byte, and which names a server. */
const NONE_LEFT = 'No URI available.'

it.each([
  ['7', ''],
  ['1', NONE_LEFT],
  ['3', NONE_LEFT],
  ['8', NONE_LEFT],
  ['22', NONE_LEFT],
  ['24', NONE_LEFT],
  ['29', NONE_LEFT],
  ['3', 'Resource not found'],
  ['22', `${STATUS}500`],
  ['2', 'Timeout.'],
  ['19', ''],
  ['21', '']
])('isUnshared(%s, %j): the torrent got no byte', (code, message) =>
  expect(isUnshared(code, message)).toBe(true)
)

it.each([
  ['7', 'something odd'],
  ['1', 'something odd'],
  ['1', ''],
  ['9', ''],
  ['12', ''],
  ['13', ''],
  ['16', ''],
  ['26', ''],
  ['', '']
])('isUnshared(%s, %j): the torrent ended for another reason', (code, message) =>
  expect(isUnshared(code, message)).toBe(false)
)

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
  ['12', 'InfoHash d25e… is already registered.', 'This torrent is already downloading'],
  ['15', '', 'Could not write the file'],
  ['16', '', 'Could not write the file'],
  ['17', '', 'Could not write the file'],
  ['18', '', 'Could not create the folder'],
  ['25', '', 'This torrent file is damaged'],
  ['26', '', 'This torrent file is damaged'],
  ['27', '', 'This magnet link cannot be used'],
  ['32', '', 'The file did not pass its check'],
  ['1', 'something odd', 'something odd'],
  ['1', '', 'Download failed']
])('reasonFor(%s) is %s', (c, m, want) => expect(reasonFor(c, m)).toBe(want))
