import { everyFolder, treeOf, type FolderNode } from '../../src/renderer/src/lib/fileTree'

const file = (n: number, path: string, bytes = 1): { n: number; path: string; bytes: number } => ({
  n,
  path,
  bytes
})

/** The tree in short: a folder as [name, bytes, numbers, what is in it], a file as its name. */
type Short = string | [string, number, number[], Short[]]
function short(nodes: ReturnType<typeof treeOf>): Short[] {
  return nodes.map((node) =>
    node.kind === 'file' ? node.name : [node.name, node.bytes, node.numbers, short(node.inside)]
  )
}

it('puts files into their folders, in the order of the torrent', () => {
  const tree = treeOf([
    file(1, 'readme.txt', 5),
    file(3, 'Films/a.mkv', 10),
    file(4, 'Films/Extra/b.mkv', 20),
    file(6, 'c.txt'),
    file(7, 'Films/d.mkv', 40)
  ])
  expect(short(tree)).toEqual([
    'readme.txt',
    ['Films', 70, [3, 4, 7], ['a.mkv', ['Extra', 20, [4], ['b.mkv']], 'd.mkv']],
    'c.txt'
  ])
})

it('tells apart what only looks the same', () => {
  const tree = treeOf([
    file(1, 'a/x'),
    file(2, 'A/x'),
    file(3, 'a'),
    file(4, 'a/x'),
    file(5, '__proto__/x'),
    file(6, 'b/a/x')
  ])
  expect(short(tree)).toEqual([
    ['a', 2, [1, 4], ['x', 'x']],
    ['A', 1, [2], ['x']],
    'a',
    ['__proto__', 1, [5], ['x']],
    ['b', 1, [6], [['a', 1, [6], ['x']]]]
  ])
  const keys = everyFolder(tree).map((folder: FolderNode) => folder.key)
  expect(new Set(keys).size).toBe(5)
})

it('is quick for the biggest torrent there can be', () => {
  const files = Array.from({ length: 5000 }, (_, n) => file(n + 1, `${'d/'.repeat(100)}${n}`))
  const from = performance.now()
  expect(everyFolder(treeOf(files))).toHaveLength(100)
  expect(performance.now() - from).toBeLessThan(1000)
})
