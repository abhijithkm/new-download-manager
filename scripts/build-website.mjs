// Builds the landing page: copies website/ into a folder and fills the facts of the newest
// release into its index.html, so that the version, the size, the day and the checksum are
// never typed in by hand.
//
//   node scripts/build-website.mjs [--out <folder>] [--release <file.json>]
//
// Plain Node, no packages. Tested by tests/main/website-build.test.ts.
//
// Plain JavaScript: a function's return type cannot be written down here.
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository: the folder above scripts/. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/** Folders of the repository that are never the output folder, and nothing inside them is. */
const KEPT = ['website', 'src', 'out', 'scripts', 'tests', 'node_modules', '.git']
/** The file a build leaves in its output folder. By it the next build knows the folder again. */
const MARKER = '.built-by-build-website'
const MARKER_TEXT =
  'Made by scripts/build-website.mjs. The next build deletes everything in this folder.\n'

const REPOSITORY = 'abhijithkm/new-download-manager'
/** Every file of a release is below this address. */
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download/`
const MB = 1024 * 1024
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
const VERSION = /^\d+\.\d+\.\d+$/
/** A SHA-256 as the page shows it. */
const HEX = /^[0-9a-f]{64}$/
/** A time as GitHub writes it: 2026-12-24T14:26:39Z. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

/** Where a download link leads in the page's source: to whatever release is the newest. */
const LATEST = `https://github.com/${REPOSITORY}/releases/latest`
/** The places the build writes a fact into, by the name of their marker. */
const PLACES = ['version', 'size', 'date', 'sha256', 'file']
/**
 * A page in pieces: a comment, or a script, style, textarea or title with all of its text
 * (nothing in those is a tag), or an end tag, or a start tag with its attributes.
 */
const PIECE =
  /<!--[\s\S]*?-->|<(script|style|textarea|title)\b[\s\S]*?<\/\1\s*>|<\/([a-z][^\s/>]*)\s*>|<([a-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

/** A value as it is shown in an error. */
function shown(value) {
  return JSON.stringify(value) ?? String(value)
}

function isSize(value) {
  return Number.isSafeInteger(value) && value > 0
}

/** True for a time that exists: the 30th of February is none, though Date would count on. */
function isTime(value) {
  if (typeof value !== 'string' || !TIME.test(value)) return false
  const time = Date.parse(value)
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19)
}

/**
 * The facts the page shows, from GitHub's answer for the newest release
 * (GET /repos/abhijithkm/new-download-manager/releases/latest). Anything unexpected is an
 * error that says what was wrong: a page with a wrong fact is worse than no new page.
 */
export function releaseFacts(answer) {
  if (answer === null || typeof answer !== 'object' || !Array.isArray(answer.assets)) {
    const said = typeof answer?.message === 'string' ? `: ${answer.message}` : ''
    throw new Error(`The answer is not a release${said}.`)
  }
  // The tag is the version with a v in front.
  const tag = answer.tag_name
  const version = typeof tag === 'string' && tag.startsWith('v') ? tag.slice(1) : ''
  if (!VERSION.test(version)) {
    throw new Error(`The release's tag ${shown(tag)} is not a version such as v1.2.3.`)
  }
  if (answer.draft) throw new Error(`The release ${tag} is a draft.`)
  if (answer.prerelease) throw new Error(`The release ${tag} is a pre-release.`)

  const fileName = `download-manager-${version}-setup.exe`
  const files = answer.assets.filter((file) => file?.name === fileName)
  if (files.length === 0) throw new Error(`The release ${tag} has no file named ${fileName}.`)
  if (files.length > 1) {
    throw new Error(`The release ${tag} has ${files.length} files named ${fileName}.`)
  }
  const [file] = files
  if (file.state !== undefined && file.state !== 'uploaded') {
    throw new Error(`The file ${fileName} is not uploaded completely.`)
  }
  const url = `${DOWNLOADS}${tag}/${fileName}`
  if (file.browser_download_url !== url) {
    throw new Error(`The address of ${fileName} is not ${url}: ${shown(file.browser_download_url)}`)
  }
  if (!isSize(file.size)) {
    throw new Error(`The size of ${fileName} is not a whole positive number: ${shown(file.size)}`)
  }
  // GitHub gives the checksum as "sha256:" and 64 hex characters, and older files have none.
  let sha256 = null
  if (file.digest !== undefined && file.digest !== null) {
    const digest = typeof file.digest === 'string' ? file.digest.toLowerCase() : ''
    sha256 = digest.startsWith('sha256:') ? digest.slice(7) : ''
    if (!HEX.test(sha256)) {
      throw new Error(`The checksum of ${fileName} is not a SHA-256: ${shown(file.digest)}`)
    }
  }
  if (!isTime(answer.published_at)) {
    throw new Error(
      `The release ${tag} does not say when it was published: ${shown(answer.published_at)}`
    )
  }
  return { version, fileName, url, bytes: file.size, sha256, publishedAt: answer.published_at }
}

/** Whole megabytes with 1024 as the base, as the app, Windows and the browsers show a size. */
export function formatSize(bytes) {
  if (!isSize(bytes)) throw new Error(`A size is a whole positive number, not ${shown(bytes)}.`)
  return `${Math.round(bytes / MB)} MB`
}

/** "24 December 2026", from the UTC date: the same day wherever the build runs. */
export function formatDate(iso) {
  if (!isTime(iso)) throw new Error(`${shown(iso)} is not a time such as 2026-12-24T14:26:39Z.`)
  const date = new Date(iso)
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

/**
 * The texts for the page, from facts that are checked once more here: whatever is written
 * into the page is then known to be a version, a size, a day, a checksum, the installer's
 * name and its address, and nothing else.
 */
function textsOf(facts) {
  const { version, fileName, url, bytes, sha256, publishedAt } = Object(facts)
  const right = {
    version: typeof version === 'string' && VERSION.test(version),
    fileName: fileName === `download-manager-${version}-setup.exe`,
    url: url === `${DOWNLOADS}v${version}/${fileName}`,
    bytes: isSize(bytes),
    sha256: sha256 === null || (typeof sha256 === 'string' && HEX.test(sha256)),
    publishedAt: isTime(publishedAt)
  }
  for (const [name, good] of Object.entries(right)) {
    if (!good) {
      throw new Error(
        `The release's facts are not right: ${name} is ${shown(Object(facts)[name])}.`
      )
    }
  }
  return {
    version,
    size: formatSize(bytes),
    date: formatDate(publishedAt),
    sha256,
    file: fileName,
    url,
    day: publishedAt.slice(0, 10)
  }
}

/**
 * A value as text in the page, never as markup. The checked facts hold none of these signs,
 * so this changes nothing today: it is the second lock on the same door.
 */
function asText(value) {
  return String(value).replace(/[&<>"]/g, (sign) => ENTITIES[sign])
}

/** The tags of a page in their order. Each knows where it stands, so that it can be replaced. */
function tagsOf(html) {
  const tags = []
  for (const piece of html.matchAll(PIECE)) {
    const [text, , ended, started, attributes = ''] = piece
    const written = ended ?? started
    if (written === undefined) continue
    tags.push({
      written,
      name: written.toLowerCase(),
      text,
      from: piece.index,
      to: piece.index + text.length,
      end: ended !== undefined,
      attributes: [...attributes.matchAll(ATTRIBUTE)].map(([raw, name, value]) => ({
        raw,
        name: name.toLowerCase(),
        value: value?.replace(/^(["'])([\s\S]*)\1$/, '$2') ?? ''
      }))
    })
  }
  return tags
}

/** The value of a tag's attribute: undefined when the tag has none of that name. */
function attribute(tag, name) {
  return tag.attributes.find((one) => one.name === name)?.value
}

/** The end tag of the element that starts at this place. Elements of its name inside it count. */
function endOf(tags, at) {
  let inside = 0
  for (const tag of tags.slice(at + 1)) {
    if (tag.name !== tags[at].name) continue
    if (!tag.end) inside += 1
    else if (inside === 0) return tag
    else inside -= 1
  }
  return undefined
}

/** A start tag written again: some attributes get a value, those set to null are taken away. */
function rewritten(tag, set) {
  const kept = tag.attributes.filter((one) => !Object.hasOwn(set, one.name)).map((one) => one.raw)
  const added = Object.entries(set)
    .filter(([, value]) => value !== null)
    .map(([name, value]) => `${name}="${asText(value)}"`)
  return `<${[tag.written, ...kept, ...added].join(' ')}>`
}

/**
 * The page with the facts of a release filled in. In the page's source
 *
 *   <a data-release="installer" href=".../releases/latest">   is a download link,
 *   <span data-release="version" hidden></span>               is the place for a fact
 *                                 (version, size, date, sha256 or file), and
 *   <p data-release-shown hidden>                             is text that only makes sense
 *                                                             with the facts.
 *
 * Each link gets the address of the installer itself, each place its text, and what was
 * hidden is shown. Without a checksum its places stay hidden, and so does the text around
 * them. A page the build cannot fill is an error: no download link, a marker it does not
 * know, a place that is not empty. Such a page must not be published by accident.
 */
export function fillRelease(html, facts) {
  const texts = textsOf(facts)
  const tags = tagsOf(html)
  /** What changes in a start tag, by the tag's number. */
  const changes = new Map()
  const change = (at, set) => changes.set(at, { ...changes.get(at), ...set })
  /** The pieces of the page that are replaced. */
  const edits = []
  /** Where the places stand that stay empty, and the texts that may have to stay hidden. */
  const empty = []
  const blocks = []
  let links = 0

  tags.forEach((tag, at) => {
    if (tag.end) return
    const marker = attribute(tag, 'data-release')
    const other = tag.attributes.find(
      ({ name }) =>
        name.startsWith('data-release') && name !== 'data-release' && name !== 'data-release-shown'
    )
    if (other !== undefined) {
      throw new Error(`The page has a marker the build does not know: ${other.name}.`)
    }
    if (marker === 'installer') {
      if (tag.name !== 'a' || attribute(tag, 'href') !== LATEST) {
        throw new Error(
          `A download link must be <a data-release="installer" href="${LATEST}">, not ${tag.text}.`
        )
      }
      change(at, { href: texts.url })
      links += 1
    } else if (PLACES.includes(marker)) {
      const end = tags[at + 1]
      if (!end?.end || end.name !== tag.name || html.slice(tag.to, end.from).trim() !== '') {
        throw new Error(`The place data-release="${marker}" must be an empty element.`)
      }
      if (texts[marker] === null) {
        empty.push(tag.from)
      } else {
        change(at, { hidden: null })
        if (marker === 'date' && tag.name === 'time') change(at, { datetime: texts.day })
        edits.push({ from: tag.to, to: end.from, text: asText(texts[marker]) })
      }
    } else if (marker !== undefined) {
      throw new Error(`The page has a marker the build does not know: data-release="${marker}".`)
    }
    if (attribute(tag, 'data-release-shown') !== undefined) {
      const end = endOf(tags, at)
      if (end === undefined) throw new Error(`The element ${tag.text} does not end.`)
      blocks.push({ at, from: tag.from, to: end.from })
    }
  })
  if (links === 0) {
    throw new Error(`The page has no download link: <a data-release="installer" href="${LATEST}">.`)
  }

  for (const block of blocks) {
    const staysEmpty = empty.some((place) => place >= block.from && place < block.to)
    if (!staysEmpty) change(block.at, { hidden: null })
  }
  for (const [at, set] of changes) {
    edits.push({ from: tags[at].from, to: tags[at].to, text: rewritten(tags[at], set) })
  }
  let filled = ''
  let done = 0
  for (const edit of edits.sort((a, b) => a.from - b.from)) {
    filled += html.slice(done, edit.from) + edit.text
    done = edit.to
  }
  return filled + html.slice(done)
}

/** A folder with every link on the way to it followed, as far as the way exists. */
function real(folder) {
  let there = resolve(folder)
  let rest = ''
  while (!existsSync(there)) {
    const above = dirname(there)
    if (above === there) return resolve(folder)
    rest = join(basename(there), rest)
    there = above
  }
  return join(realpathSync.native(there), rest)
}

/** True when the second folder is the first one or lies inside it. */
function holds(outer, inner) {
  const way = relative(outer, inner)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way))
}

/** True for a folder that a build of the website left: it holds the marker with its text. */
function isOwn(folder) {
  try {
    return readFileSync(join(folder, MARKER), 'utf8') === MARKER_TEXT
  } catch {
    return false
  }
}

/**
 * Why a folder must not be the output folder, or null when it may be.
 *
 * The build empties its output folder, and that is the only place where this script deletes
 * anything. So this is the lock on it: the folder is one that is not there yet, an empty one,
 * or one that an earlier build left. It is never the repository, a folder that holds the
 * repository, the root of a drive, one of the repository's kept folders or a folder inside
 * one, nor a folder with something in it that no build left. This function only reads.
 */
export function refusal(folder, root = ROOT) {
  const target = real(folder)
  const repository = real(root)
  if (target === parse(target).root) return 'it is the root of a drive'
  if (holds(repository, target) && holds(target, repository)) return 'it is the repository itself'
  if (holds(target, repository)) return 'the repository is inside it'
  for (const name of KEPT) {
    if (holds(join(repository, name), target)) {
      return `it is the repository's folder ${name}, or inside it`
    }
  }
  if (!existsSync(target)) return null
  if (!statSync(target).isDirectory()) return 'it is a file'
  if (readdirSync(target).length === 0 || isOwn(target)) return null
  return 'it is not empty and no build of the website left it'
}

/**
 * Makes a folder the empty output folder, with the marker in it. Before anything is deleted
 * the folder is checked, and a folder that is refused is an error: nothing in it is touched.
 * The marker goes last and comes first: a build that is stopped halfway leaves a folder that
 * the next build still knows as its own.
 */
export function emptyOutput(folder, root = ROOT) {
  const why = refusal(folder, root)
  if (why !== null) throw new Error(`The folder ${resolve(folder)} is left alone: ${why}.`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, MARKER), MARKER_TEXT)
  for (const name of readdirSync(folder)) {
    if (name !== MARKER) rmSync(join(folder, name), { recursive: true, force: true })
  }
}
