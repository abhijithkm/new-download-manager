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
/** A release's tag: the version with a v in front. */
const TAG = /^v(\d+\.\d+\.\d+)$/
/** A file's checksum as GitHub gives it. */
const DIGEST = /^sha256:([0-9a-f]{64})$/i
/** A time as GitHub writes it: 2026-12-24T14:26:39Z. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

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
  const tag = answer.tag_name
  const version = typeof tag === 'string' ? TAG.exec(tag)?.[1] : undefined
  if (version === undefined) {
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
  let sha256 = null
  if (file.digest !== undefined && file.digest !== null) {
    const hex = typeof file.digest === 'string' ? DIGEST.exec(file.digest)?.[1] : undefined
    if (hex === undefined) {
      throw new Error(`The checksum of ${fileName} is not a SHA-256: ${shown(file.digest)}`)
    }
    sha256 = hex.toLowerCase()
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
