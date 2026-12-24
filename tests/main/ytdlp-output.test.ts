import {
  createTally,
  hasError,
  isNewer,
  parseProgress,
  reasonFor,
  versionFrom,
  type ProgressLine
} from '../../src/main/engine/ytdlp/output'
import type { SiteCookie } from '../../src/shared/capture'

function line(over: Partial<ProgressLine>): ProgressLine {
  return {
    status: 'downloading',
    formatId: '137',
    doneBytes: null,
    totalBytes: null,
    estimateBytes: null,
    speedBps: null,
    fragmentIndex: null,
    fragmentCount: null,
    ...over
  }
}

describe('parseProgress', () => {
  it('reads a line with a total and a speed', () => {
    expect(parseProgress('dm-progress|downloading|1048576|10485760|NA|524288.5|NA|NA|137')).toEqual(
      {
        status: 'downloading',
        formatId: '137',
        doneBytes: 1048576,
        totalBytes: 10485760,
        estimateBytes: null,
        speedBps: 524289,
        fragmentIndex: null,
        fragmentCount: null
      }
    )
  })

  it('reads an estimate and fragments', () => {
    expect(parseProgress('dm-progress|downloading|2097152|NA|31457280.0|NA|3|12|hls-1080')).toEqual(
      {
        status: 'downloading',
        formatId: 'hls-1080',
        doneBytes: 2097152,
        totalBytes: null,
        estimateBytes: 31457280,
        speedBps: null,
        fragmentIndex: 3,
        fragmentCount: 12
      }
    )
  })

  it('reads a finished line', () => {
    expect(parseProgress('dm-progress|finished|NA|5242880|NA|NA|NA|NA|140')).toMatchObject({
      status: 'finished',
      doneBytes: null,
      totalBytes: 5242880,
      formatId: '140'
    })
  })

  it('keeps a bar inside the format id', () => {
    expect(parseProgress('dm-progress|downloading|NA|NA|NA|NA|NA|NA|a|b')?.formatId).toBe('a|b')
  })

  it.each(['-5', 'None', 'abc'])('takes %s in a number field as unknown', (text) => {
    expect(
      parseProgress(`dm-progress|downloading|${text}|NA|NA|NA|NA|NA|137`)?.doneBytes
    ).toBeNull()
  })

  it.each(['[download] Destination: x', '', 'dm-progress|downloading|1'])(
    'is null for %j',
    (text) => {
      expect(parseProgress(text)).toBeNull()
    }
  )
})

describe('createTally', () => {
  it('adds up two parts, picture and sound', () => {
    const tally = createTally(2)
    expect(tally.add(line({ doneBytes: 100, totalBytes: 1000 }))).toEqual({
      doneBytes: 100,
      totalBytes: null
    })
    expect(tally.add(line({ status: 'finished', totalBytes: 1000 }))).toEqual({
      doneBytes: 1000,
      totalBytes: null
    })
    expect(tally.add(line({ formatId: '140', doneBytes: 50, totalBytes: 200 }))).toEqual({
      doneBytes: 1050,
      totalBytes: 1200
    })
    expect(tally.add(line({ formatId: '140', status: 'finished', totalBytes: 200 }))).toEqual({
      doneBytes: 1200,
      totalBytes: 1200
    })
  })

  it('uses the estimate and never lets the total fall below the count', () => {
    const tally = createTally(1)
    expect(tally.add(line({ doneBytes: 300, estimateBytes: 900 }))).toEqual({
      doneBytes: 300,
      totalBytes: 900
    })
    expect(tally.add(line({ doneBytes: 950, estimateBytes: 900 }))).toEqual({
      doneBytes: 950,
      totalBytes: 950
    })
  })

  it('never lets a count go down', () => {
    const tally = createTally(1)
    tally.add(line({ doneBytes: 500 }))
    expect(tally.add(line({ doneBytes: 400 })).doneBytes).toBe(500)
  })

  it('knows nothing when nothing is known', () => {
    expect(createTally(1).add(line({}))).toEqual({ doneBytes: 0, totalBytes: null })
  })

  it('starts a new part after a finished line when every id is NA', () => {
    const tally = createTally(2)
    tally.add(line({ formatId: 'NA', status: 'finished', totalBytes: 1000 }))
    expect(tally.add(line({ formatId: 'NA', doneBytes: 10, totalBytes: 200 }))).toEqual({
      doneBytes: 1010,
      totalBytes: 1200
    })
  })
})

describe('reasonFor', () => {
  it.each([
    [
      'ERROR: [DRM] The requested site is known to use DRM protection. It will NOT be supported.',
      "Protected video, can't download"
    ],
    ['ERROR: [generic] Unsupported URL: https://example.com/', 'No video found on this page'],
    ['ERROR: [x] 1: No video formats found!', 'No video found on this page'],
    ['ERROR: [x] 1: No media found', 'No video found on this page'],
    [
      'ERROR: [youtube] abc: Requested format is not available. Use --list-formats for a list of available formats',
      'That quality is no longer offered. Remove the download and add it again.'
    ],
    [
      'ERROR: [youtube] abc: The uploader has not made this video available in your country, geo restricted',
      'This video is not available in your country'
    ],
    [
      'ERROR: [youtube] abc: Video unavailable. This video is not available in your country',
      'This video is not available in your country'
    ],
    [
      'ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.',
      'This video needs a login'
    ],
    ['ERROR: [youtube] abc: Private video. Sign in if you have access', 'This video needs a login'],
    ['ERROR: [x] 1: This video is members-only content', 'This video needs a login'],
    ['ERROR: [x] 1: Please log in to continue', 'This video needs a login'],
    [
      'ERROR: [youtube] abc: This live event will begin in 2 hours',
      'Live streams are not supported'
    ],
    ['ERROR: [youtube] abc: Premieres in 3 days', 'Live streams are not supported'],
    ['ERROR: [youtube] abc: This video is live', 'Live streams are not supported'],
    ['ERROR: unable to download video data: HTTP Error 404: Not Found', 'Video not found'],
    [
      'ERROR: unable to download video data: HTTP Error 403: Forbidden',
      'The site refused the download'
    ],
    [
      'ERROR: unable to download video data: HTTP Error 429: Too Many Requests',
      'The site is limiting requests. Try again later.'
    ],
    ['ERROR: [youtube] abc: Video unavailable', 'This video is not available'],
    ['ERROR: [x] 1: This video has been removed by the uploader', 'This video is not available'],
    ['ERROR: [x] 1: The video is no longer available', 'This video is not available'],
    [
      'ERROR: [generic] Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>',
      'Could not reach the site'
    ],
    ['ERROR: [x] 1: The read operation timed out', 'Could not reach the site'],
    ['ERROR: [x] 1: Connection refused', 'Could not reach the site'],
    ['ERROR: [x] 1: Network is unreachable', 'Could not reach the site'],
    ['ERROR: unable to write data: [Errno 28] No space left on device', 'The disk is full'],
    ['ERROR: Postprocessing: ffmpeg not found. Please install', 'Video tools are missing'],
    ['ERROR: ffprobe is not installed', 'Video tools are missing'],
    ['ERROR: Postprocessing: Conversion failed!', 'Could not turn the video into an MP4 file'],
    [
      'ERROR: [x] 1: Unable to extract video data; please report this issue on https://github.com/yt-dlp/yt-dlp/issues',
      'The site\'s video could not be read. Try "Update video engine" in Settings.'
    ],
    [
      'ERROR: [youtube] abc: nsig extraction failed: Some formats may be missing',
      'The site\'s video could not be read. Try "Update video engine" in Settings.'
    ],
    ['error: [x] 1: unsupported url: y', 'Video download failed'],
    // Written by yt-dlp 2026.12.12 on Windows, asked about a server on this PC.
    [
      "ERROR: [generic] watch: Unable to download webpage: HTTPConnection(host='127.0.0.1', port=14641): Failed to establish a new connection: [WinError 10061] No connection could be made because the target machine actively refused it (caused by TransportError(\"HTTPConnection(host='127.0.0.1', port=14641): Failed to establish a new connection: [WinError 10061] No connection could be made because the target machine actively refused it\"))",
      'Could not reach the site'
    ],
    [
      "ERROR: [generic] watch: Unable to download webpage: ('Connection aborted.', ConnectionResetError(10054, 'An existing connection was forcibly closed by the remote host', None, 10054, None)) (caused by TransportError(\"('Connection aborted.', ConnectionResetError(10054, 'An existing connection was forcibly closed by the remote host', None, 10054, None))\"))",
      'Could not reach the site'
    ],
    [
      "ERROR: [generic] watch: Unable to download webpage: ('Connection aborted.', RemoteDisconnected('Remote end closed connection without response')) (caused by TransportError(\"('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))\"))",
      'Could not reach the site'
    ],
    [
      'ERROR: [generic] s401: Unable to download webpage: HTTP Error 401: Unauthorized (caused by <HTTPError 401: Unauthorized>)',
      'This video needs a login'
    ],
    [
      'ERROR: [generic] s410: Unable to download webpage: HTTP Error 410: Gone (caused by <HTTPError 410: Gone>)',
      'Video not found'
    ],
    [
      'ERROR: [generic] s500: Unable to download webpage: HTTP Error 500: Internal Server Error (caused by <HTTPError 500: Internal Server Error>)',
      'The site has a problem. Try again later.'
    ],
    [
      'ERROR: [generic] s502: Unable to download webpage: HTTP Error 502: Bad Gateway (caused by <HTTPError 502: Bad Gateway>)',
      'The site has a problem. Try again later.'
    ],
    [
      'ERROR: [generic] s503: Unable to download webpage: HTTP Error 503: Service Unavailable (caused by <HTTPError 503: Service Unavailable>)',
      'The site has a problem. Try again later.'
    ],
    [
      'ERROR: \r[download] Got error: HTTP Error 403: Forbidden. Giving up after 10 retries',
      'The site refused the download'
    ],
    [
      "ERROR: \r[download] Got error: ('Connection aborted.', RemoteDisconnected('Remote end closed connection without response')). Giving up after 10 retries",
      'Could not reach the site'
    ],
    ['ERROR: fragment 6 not found, unable to continue', 'Could not reach the site'],
    ['ERROR: write to closed file', 'Could not reach the site'],
    [
      'ERROR: Unsupported URL: http://127.0.0.1:14671/drm-free-music',
      'No video found on this page'
    ],
    // Not measured: the words Python has for the same trouble at other moments.
    [
      'ERROR: [x] 1: IncompleteRead(1024 bytes read, 2048 more expected)',
      'Could not reach the site'
    ],
    ['ERROR: [x] 1: [WinError 10051] A socket operation was attempted', 'Could not reach the site'],
    ['ERROR: [x] 1: [WinError 10060] A connection attempt failed', 'Could not reach the site']
  ])('%s', (text, reason) => {
    const failure = reasonFor(text)
    expect(failure.reason).toBe(reason)
    expect(failure.protected).toBe(reason.startsWith('Protected') ? true : undefined)
    // Said of the video itself, whatever the server answered before.
    const certain = [
      "Protected video, can't download",
      'This video needs a login',
      'Live streams are not supported'
    ]
    expect(failure.definite).toBe(certain.includes(reason) ? true : undefined)
  })

  it('takes nothing from an address, and shows it when no rule knows the line', () => {
    expect(
      reasonFor('ERROR: [x] 1: Odd answer from https://a.test/login/drm/http-error-404')
    ).toEqual({ reason: 'Odd answer from https://a.test/login/drm/http-error-404' })
  })

  it('lets the last error line decide and ignores warnings', () => {
    expect(
      reasonFor(
        'ERROR: [x] 1: HTTP Error 404\nWARNING: odd\nERROR: unable to download: HTTP Error 403\nWARNING: later'
      ).reason
    ).toBe('The site refused the download')
  })

  it('says the download failed when there is no error line', () => {
    expect(reasonFor('')).toEqual({ reason: 'Video download failed' })
    expect(reasonFor('WARNING: x').reason).toBe('Video download failed')
  })

  it('gives an unknown error as it is', () => {
    expect(reasonFor('ERROR: [x] 1: Something new happened').reason).toBe('Something new happened')
  })

  it('cuts a long line to 200 characters', () => {
    expect(reasonFor(`ERROR: ${'a'.repeat(500)}`).reason).toBe('a'.repeat(200))
  })

  describe('for a program that had a login', () => {
    const cookie = (name: string, value: string): SiteCookie => ({
      domain: 'video.test',
      hostOnly: true,
      path: '/',
      secure: false,
      httpOnly: false,
      expires: null,
      name,
      value
    })
    const LONG = 'x1'.repeat(150)
    const LOGIN = [cookie('sid', 'a=b'), cookie('token', LONG), cookie('empty', '')]
    const ACCOUNTS = 'This video is only available to accounts of example-site.com'
    const NO_JSON = `Failed to parse JSON (caused by JSONDecodeError("Expecting value in '': line 1 column 1 (char 0)"))`

    // Written by yt-dlp 2026.12.12 about a cookie file it could not read.
    it.each([
      "ERROR: invalid Netscape format cookies file 'C:\\\\d\\\\x.txt': '.video.test\\tFALSE\\t/\\tFALSE\\t0\\tsid\\ta=b'",
      "ERROR: 'C:\\\\d\\\\x.txt' does not look like a Netscape format cookies file",
      'ERROR: Cookies file must be Netscape formatted, not JSON. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp'
    ])('says of a cookie file it cannot read that it could not start: %s', (text) => {
      expect(reasonFor(text)).toEqual({ reason: 'Video engine could not start' })
    })

    it.each([
      ['a short value beside its name', 'Odd header sid=a=b here'],
      // Python writes a tab as \t: a letter stands right before the name and the value.
      [
        'a short value in a quoted line',
        "Odd line '.video.test\\tFALSE\\t/\\tFALSE\\t0\\tsid\\ta=b'"
      ],
      ['a short value as an address has it', 'Odd address https://video.test/?sid=a%3Db'],
      ['a long value alone', `Odd words ${LONG}`],
      ['a long value that is cut off', `${'Odd words '.repeat(15)}${LONG}`]
    ])('never shows %s', (_, words) => {
      expect(reasonFor(`ERROR: [x] 1: ${words}`, LOGIN)).toEqual({
        reason: 'Video download failed'
      })
    })

    it.each([
      [
        'a long value as an address has it',
        'abc/def+gh',
        'Odd https://a.test/?q=abc%2Fdef%2Bgh&b=1'
      ],
      ['one inside an address in an address', 'abc/def+gh', 'Odd ?next=%3Fq%3Dabc%2Fdef%2Bgh%26b'],
      ['a long value with signs of a pattern', 'ab(c[d.*', 'Odd value "ab(c[d.*"'],
      ['a word of eight letters beside its name', 'accounts', `${ACCOUNTS}, key: no`],
      ['a long word with a capital letter', 'Accounts', 'Odd words Accounts'],
      ['a long number', '12345678', 'Odd words 12345678.']
    ])('nor %s', (_, value, words) => {
      expect(reasonFor(`ERROR: [x] 1: ${words}`, [cookie('key', value)])).toEqual({
        reason: 'Video download failed'
      })
    })

    it('nor the value of a cookie without a name', () => {
      expect(reasonFor('ERROR: [x] 1: Odd value ab', [cookie('', 'ab')]).reason).toBe(
        'Video download failed'
      )
    })

    it.each([
      ['a letter', 'id', 'v', ACCOUNTS],
      ['a number', 's', '1', NO_JSON],
      ['a long word', 'consent', 'available', ACCOUNTS],
      ['a short word whose name is a part of another', 'count', 'only', ACCOUNTS],
      ['a part of a longer word', 'key', 'abcd1234', 'Odd words xabcd1234 abcd12345 _abcd1234'],
      ['a part of a word in another script', 'key', 'abcd1234', 'Odd words éabcd1234é'],
      ['a value read as a pattern', 'key', 'abcd.234', 'Odd words abcd1234'],
      ['half a character', 'key', 'abcd1234\ud800', 'Odd words abcd1234']
    ])('still gives the words when a cookie is %s', (_, name, value, words) => {
      expect(reasonFor(`ERROR: [x] 1: ${words}`, [cookie(name, value)]).reason).toBe(words)
    })

    it('still gives an unknown error that holds nothing of the login', () => {
      expect(reasonFor('ERROR: [x] 1: Only a=b members', LOGIN).reason).toBe('Only a=b members')
      expect(reasonFor('ERROR: [x] 1: Your sid is old', LOGIN).reason).toBe('Your sid is old')
    })

    it('still gives a reason of its own words', () => {
      expect(reasonFor('ERROR: [x] 1: HTTP Error 403: sid=a=b', LOGIN).reason).toBe(
        'The site refused the download'
      )
    })
  })

  it('reads lines that end in CR LF', () => {
    expect(reasonFor('ERROR: [x] 1: HTTP Error 404\r\n').reason).toBe('Video not found')
  })
})

describe('hasError', () => {
  it('is true when an ERROR line is there', () => {
    expect(hasError('WARNING: x\nERROR: y')).toBe(true)
  })

  it('is false for warnings only', () => {
    expect(hasError('WARNING: x')).toBe(false)
  })
})

describe('versionFrom', () => {
  it('reads a version', () => {
    expect(versionFrom('2026.12.12\r\n')).toBe('2026.12.12')
    expect(versionFrom('2026.12.12.232901')).toBe('2026.12.12.232901')
  })

  it.each(['yt-dlp: error', ''])('is null for %j', (text) => {
    expect(versionFrom(text)).toBeNull()
  })
})

describe('isNewer', () => {
  it.each([
    ['2026.12.20', '2026.12.12', true],
    ['2026.12.12', '2026.12.12', false],
    ['2026.12.12.1', '2026.12.12', true],
    ['2026.2.1', '2026.12.1', false]
  ])('isNewer(%s, %s) is %s', (a, b, expected) => {
    expect(isNewer(a, b)).toBe(expected)
  })
})
