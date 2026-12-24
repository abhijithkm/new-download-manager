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
      ['a long number', '12345678', 'Odd words 12345678.'],
      // No word of a sentence is that long: the session of a site can be.
      [
        '24 small letters',
        'abcdefghijklmnopqrstuvwx',
        'Odd thing at abcdefghijklmnopqrstuvwx here'
      ],
      ['20 small letters', 'abcdefghijklmnopqrst', 'Odd thing at abcdefghijklmnopqrst here']
    ])('nor %s', (_, value, words) => {
      expect(reasonFor(`ERROR: [x] 1: ${words}`, [cookie('key', value)])).toEqual({
        reason: 'Video download failed'
      })
    })

    describe('however it is encoded', () => {
      const TELLING = 'Abcd1234efgh'
      const SIGNS = 'abc/def+gh1=='
      const encoded = (text: string, times: number): string =>
        times === 0 ? text : encoded(encodeURIComponent(text), times - 1)
      const smallHex = (text: string): string => text.replace(/%../g, (code) => code.toLowerCase())
      /** As much of a login as a browser keeps in one cookie. */
      const FULL = JSON.stringify({ key: 'Zq9"/é'.repeat(700) }).slice(0, 4096)

      it.each([
        // Both printed by yt-dlp 2026.12.12 after a redirect to an address it cannot use.
        [
          'in an address in an address in an address',
          TELLING,
          'Failed to parse: http://127.0.0.1:99999/s?next=https%3A%2F%2Fb.test%2Fc%3Fto%3Dhttps%253A%252F%252Fa.test%252Fv%253Fsid%253DAbcd1234efgh%2526b%253D1'
        ],
        [
          'in an address no program opens',
          TELLING,
          "No connection adapters were found for 'app:s?next=https%3A%2F%2Fb.test%2Fc%3Fto%3Dhttps%253A%252F%252Fa.test%252Fv%253Fsid%253DAbcd1234efgh%2526b%253D1'"
        ],
        ['short, encoded twice', 'a1b2c3', `Odd ?n=${encoded('?sid=a1b2c3&b=1', 2)}`],
        ['short, encoded five times', 'a=b', `Odd ?n=${encoded('?sid=a=b&b=1', 5)}`],
        ['a plain word, encoded twice', 'abcdefghij', `Odd ${encoded('?sid=abcdefghij&b=1', 2)}`],
        ['after a sign of JSON', TELLING, `Odd "?sid\\u003d${TELLING}\\u0026b"`],
        ['short, with its name after one', 'ab12', 'Odd "?a=1\\u0026sid=ab12"'],
        ['short, after a form feed of JSON', 'ab12', 'Odd "sid\\fab12"'],
        ['short, after a backspace of JSON', 'ab12', 'Odd "sid\\bab12"'],
        ['short, in JSON that Python quotes', 'ab12', "Odd '\\\\u0026sid\\\\u003dab12'"],
        ['short, after a hard space of Python', 'ab12', "Odd 'sid\\xa0ab12'"],
        ['after a control sign of Python', TELLING, `Odd 'sid\\x1f${TELLING}'`],
        ['with signs JSON has a code for', 'ab"c/d\\e1', 'Odd {"sid":"ab\\"c\\/d\\\\e1"}'],
        ['with both quotation marks', 'ab"c\'d12', "Odd 'ab\"c\\'d12'"],
        ['with small hex letters', SIGNS, `Odd ?sid=${smallHex(encoded(SIGNS, 1))}`],
        ['with small hex letters twice', SIGNS, `Odd ?sid=${smallHex(encoded(SIGNS, 2))}`],
        ['with a slash left as it is', SIGNS, 'Odd ?sid=abc/def%2Bgh1%3D%3D'],
        ['decoded by the site', '%7B%22a%22%3A%22bc%22%7D', 'Odd value {"a":"bc"}'],
        ['with other hex letters than its own', '%7b%22a%22%3a1%7d', 'Odd ?q=%7B%22a%22%3A1%7D'],
        ['short, decoded by the site', 'a%3Db', 'Odd value sid: "a=b"'],
        ['in another script', 'ключ', `Odd ?sid=${smallHex(encoded('ключ', 2))}`],
        ['next to codes that are no text', SIGNS, `Odd %FF${encoded(SIGNS, 1)}%E9%`],
        ['after a folder', 'bcd/ef12345', 'Odd C:\\a\\bcd%2Fef12345'],
        ['joined to a word before it', TELLING, `Odd /user_${TELLING}/`],
        ['joined to a word after it', TELLING, `Odd /${TELLING}_1.m3u8`],
        ['joined to letters and numbers', TELLING, `Odd x${TELLING}5`],
        ['joined to another script', TELLING, `Odd é${TELLING}é`],
        ['of full length', FULL, `Odd ${FULL}`],
        ['of full length, encoded', FULL, `Odd ${smallHex(encoded(FULL, 1))}`],
        ['of full length, decoded by the site', encoded(FULL, 1), `Odd ${FULL}`],
        ['of full length, at the end of what is shown', FULL, `${'Odd '.repeat(48)}${FULL}`],
        [
          'of full length, encoded five times, at the end of what is shown',
          'ю'.repeat(4096),
          `${'Odd '.repeat(48)}${encoded('ю'.repeat(4096), 5)}`
        ],
        // Its 400th character stands inside a code.
        [
          'of full length, in signs',
          `a${encoded('😀'.repeat(200), 2)}`,
          `Odd a${'😀'.repeat(200)}`
        ],
        ['that is one letter many times', 'x'.repeat(300), `Odd ${'x'.repeat(300)}`],
        ['that ends in half a code, before a number', '%2Fabcd123%', 'Odd ?q=%2Fabcd123%41'],
        ['with half a character', 'abcd1234\ud800', 'Odd ?sid=abcd1234%EF%BF%BD'],
        ['with half a character of JSON', 'abcd1234\ud800', 'Odd "abcd1234\\ud800"'],
        ['with half a character and half a code', '\ud800%2Fabcd1%', 'Odd /\ud800%2Fabcd1%41'],
        ['short, after a longer word that holds it', 'ab12', 'Odd sid xab12 ab12'],
        // Printed by yt-dlp 2026.12.12 for a cookie a site had put into an address.
        [
          'with a space for its plus sign',
          'abc/def+gh1==',
          'Failed to parse: http://127.0.0.1:99999/s?sid=abc/def%20gh1%3D%3D'
        ],
        ['with a plus sign for its space', 'abc/def gh1==', 'Odd ?sid=abc/def+gh1=='],
        ['with a code for a space of its own', 'abc/def%20gh1', 'Odd ?sid=abc/def+gh1'],
        ['with a code for a plus sign of its own', 'abc/def%2Bgh1', 'Odd value "abc/def gh1"'],
        ['with a plus sign for a plus sign it has a code for', 'abc%2Fd%2Bgh1', 'Odd abc/d+gh1'],
        ['with a space, encoded twice', SIGNS, `Odd ?n=${encoded('?sid=abc/def gh1==', 2)}`],
        ['whose last plus sign is gone', 'abcd1234+', 'Odd ?sid=abcd1234 '],
        ['short, with a space for its plus sign', 'a+1', 'Odd ?sid=a%201&b'],
        ['of plain words, with a space between them', 'dark+mode', 'Odd ?sid=dark%20mode'],
        [
          'of many plain words',
          'one+two+three+four+five+six+seven',
          'Odd one two three four five six seven'
        ]
      ])('never shows one %s', (_, value, words) => {
        expect(reasonFor(`ERROR: [x] 1: ${words}`, [cookie('sid', value)])).toEqual({
          reason: 'Video download failed'
        })
      })

      it('knows a name with codes too', () => {
        const login = [cookie('user%5Bid%5D', 'ab')]
        for (const words of ['Odd ?user%5Bid%5D=ab', "Odd {'user[id]': 'ab'}"]) {
          expect(reasonFor(`ERROR: [x] 1: ${words}`, login).reason).toBe('Video download failed')
        }
      })

      it('knows a name with a plus sign too', () => {
        for (const words of ['Odd ?user%20id=ab', 'Odd ?user+id=ab', 'Odd "user id": ab']) {
          expect(reasonFor(`ERROR: [x] 1: ${words}`, [cookie('user+id', 'ab')]).reason).toBe(
            'Video download failed'
          )
        }
      })

      it('gives words with broken codes as they are', () => {
        const words =
          'Odd 100% %ZZ %C0%AF %E2%82 %ED%A0%80 %F4%90%80%80 %F8%88 \\u12 \\ud800 \\x4 \\q \ud800 \\'
        expect(reasonFor(`ERROR: [x] 1: ${words}`, LOGIN).reason).toBe(words)
      })

      it('gives words that hold nothing of a long value encoded five times', () => {
        const login = [cookie('sid', encoded('ю'.repeat(100), 5).slice(0, 4096))]
        expect(reasonFor(`ERROR: [x] 1: ${ACCOUNTS}`, login).reason).toBe(ACCOUNTS)
      })

      it('takes no time worth naming for the largest login', () => {
        // Nearly alike, so that no look ends at the first letter.
        const login = Array.from({ length: 300 }, (_, i) =>
          cookie(
            `key${i}`,
            encodeURIComponent(`{"user":"name","n":"${i}"}`.repeat(200)).slice(0, 4096)
          )
        )
        const words = encoded('Odd {"user":"name","m":"/"} ', 2).repeat(80).slice(0, 4000)
        const times = Array.from({ length: 10 }, () => {
          const start = performance.now()
          expect(reasonFor(`ERROR: [x] 1: ${words}`, login).reason).toBe(words.slice(0, 200))
          return performance.now() - start
        })
        // It is a few milliseconds: the best of ten, and some room, for a computer that is busy.
        expect(Math.min(...times)).toBeLessThan(30)
      })

      // Each of these took seconds: the short value, or its name, stands there thousands of times.
      it.each<[string, string, (i: number) => string]>([
        ['a text of the short value alone', '1'.repeat(3900), (i) => `key${i}`],
        ["a text of the cookies' name", `1 ${'a'.repeat(3900)}`, () => 'a'],
        ['the value in many longer words', '1a '.repeat(1300), (i) => `key${i}`]
      ])('nor for many cookies of one short value and %s', (_, text, nameOf) => {
        const login = Array.from({ length: 300 }, (_, i) => cookie(nameOf(i), '1'))
        const words = `${text}${encoded('=', 5)}`
        const times = Array.from({ length: 5 }, () => {
          const start = performance.now()
          expect(reasonFor(`ERROR: [x] 1: ${words}`, login).reason).toBe(words.slice(0, 200))
          return performance.now() - start
        })
        expect(Math.min(...times)).toBeLessThan(60)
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
      ['a short part of a longer word', 'key', 'ab12', 'Odd key xab12 ab123 _ab12 ab12_'],
      [
        'a short part of a word in another script',
        'key',
        'ab12',
        'Odd key éab12 ab12é 𝐀ab12 ab12𝐀'
      ],
      ['a long word joined to another', 'key', 'available', 'Odd key unavailable'],
      ['a short word beside its name in another form', 'key', 'tab', 'Odd C:\\tab \\u002bkey'],
      ['a value read as a pattern', 'key', 'abcd.234', 'Odd words abcd1234'],
      ['a value with a code that is no text', 'key', 'abcd1234%', 'Odd words abcd1234'],
      ['half a character', 'key', 'abcd1234\ud800', 'Odd words abcd1234'],
      ['a word of 19 letters', 'key', 'uncharacteristicall', 'Odd uncharacteristicall words'],
      ['two words of a sentence', 'consent', 'available+to', ACCOUNTS],
      ['the first words of a sentence', 'title', 'This+video', ACCOUNTS],
      ['a word after a plus sign', 'consent', '%2Bavailable', ACCOUNTS],
      ['a short word after many plus signs', 'consent', '+++++++is', ACCOUNTS],
      ['a plus sign', 'key', '+', 'Odd key - (x) - (y)'],
      ['plus signs alone', 'key', '++++++++', 'Odd key   -         (x)'],
      ['empty', 'key', '', 'Odd words key="" key=%22%22']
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
