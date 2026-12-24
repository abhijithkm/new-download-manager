import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// The script in a page is one plain script: a browser loads it without imports. What the
// bundler puts into it must be its own, and nothing else may share a file with it, or the
// bundler makes a common file that the script would have to import.

const extension = resolve('src/extension')
const page = join(extension, 'page')

const sourcesIn = (folder: string): string[] =>
  readdirSync(folder)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts'))
    .map((name) => join(folder, name))

/** What a source text imports or passes on, without what is there for the type check only. */
function importsIn(text: string): string[] {
  const named = text.matchAll(/^(?:import|export)\s(?!type\s)[^'"]*?\bfrom\s*['"]([^'"]+)['"]/gm)
  const bare = text.matchAll(/\bimport\s*\(?\s*['"]([^'"]+)['"]/g)
  return [...named, ...bare].map((match) => match[1])
}

const importsOf = (file: string): string[] => importsIn(readFileSync(file, 'utf8'))

it('knows an import when it reads one', () => {
  const text = [
    "import { a } from './a'",
    "import type { B } from './b'",
    "import { c, type C } from './c'",
    'import {',
    '  d',
    "} from './d'",
    "export { e } from './e'",
    "import './f'",
    "void import('./g')"
  ].join('\n')
  expect(importsIn(text)).toEqual(['./a', './c', './d', './e', './f', './g'])
})

it('builds the script in a page from its own files only', () => {
  const files = [join(extension, 'content.ts'), ...sourcesIn(page)]
  expect(importsOf(files[0])).toEqual(['./page/video-button'])
  for (const file of files) {
    for (const from of importsOf(file)) {
      const target = resolve(dirname(file), `${from}.ts`)
      expect(dirname(target), `${file} imports ${from}`).toBe(page)
      expect(existsSync(target), `${file} imports ${from}`).toBe(true)
    }
  }
})

it('shares none of them with the rest of the extension', () => {
  const others = sourcesIn(extension).filter((file) => !file.endsWith('content.ts'))
  expect(others.length).toBeGreaterThan(5)
  for (const file of others) {
    const shared = importsOf(file).filter((from) => from.startsWith('./page/'))
    expect(shared, file).toEqual([])
  }
})
