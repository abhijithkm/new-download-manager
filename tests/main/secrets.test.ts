import { createSecrets, type Protection } from '../../src/main/capture/secrets'

const COOKIE = 'sid=abc123; theme=dark; name=Zoë €5'
const KEY = 0x5a

function scramble(bytes: Buffer): Buffer {
  return Buffer.from(bytes.map((byte) => byte ^ KEY))
}

/** Stands in for Windows data protection: what it seals, only it can read again. */
function protection(available = true): Protection & { encrypted: string[] } {
  const p = {
    encrypted: [] as string[],
    available: () => available,
    encrypt: (plain: string): Buffer => {
      p.encrypted.push(plain)
      return Buffer.concat([Buffer.from('v10'), scramble(Buffer.from(plain, 'utf8'))])
    },
    decrypt: (sealed: Buffer): string => {
      if (!available) throw new Error('Encryption is not available')
      if (sealed.subarray(0, 3).toString() !== 'v10') throw new Error('Not sealed here')
      return scramble(sealed.subarray(3)).toString('utf8')
    }
  }
  return p
}

describe('with data protection', () => {
  it('seals a cookie into text that starts with dp1: and shows nothing of it', () => {
    const sealed = createSecrets(protection()).seal(COOKIE)
    expect(sealed).toMatch(/^dp1:[A-Za-z0-9+/]+=*$/)
    expect(sealed).not.toContain('abc123')
    expect(Buffer.from(sealed.slice(4), 'base64').toString('latin1')).not.toContain('abc123')
  })

  it('opens what it sealed, letter for letter', () => {
    const secrets = createSecrets(protection())
    expect(secrets.open(secrets.seal(COOKIE))).toBe(COOKIE)
    expect(secrets.open(secrets.seal(''))).toBe('')
  })

  it('cannot open what was sealed somewhere else', () => {
    const elsewhere = 'dp1:' + Buffer.from('v11 from another computer').toString('base64')
    expect(createSecrets(protection()).open(elsewhere)).toBeNull()
  })

  it('cannot open a seal that is damaged', () => {
    const secrets = createSecrets(protection())
    expect(secrets.open('dp1:')).toBeNull()
    expect(secrets.open('dp1:!!not base64!!')).toBeNull()
  })

  it('gives back text that was stored as it is, before data protection was there', () => {
    expect(createSecrets(protection()).open(COOKIE)).toBe(COOKIE)
  })

  it('does not store a cookie in the open when sealing fails: the failure is the answer', () => {
    const p = protection()
    p.encrypt = () => {
      throw new Error('Error while encrypting the text')
    }
    expect(() => createSecrets(p).seal(COOKIE)).toThrow('Error while encrypting the text')
  })
})

describe('without data protection', () => {
  it('stores the text as it is, and reads it as it is', () => {
    const p = protection(false)
    const secrets = createSecrets(p)
    expect(secrets.seal(COOKIE)).toBe(COOKIE)
    expect(secrets.open(COOKIE)).toBe(COOKIE)
    expect(p.encrypted).toEqual([])
  })

  it('cannot open what was sealed while it was there', () => {
    const sealed = createSecrets(protection()).seal(COOKIE)
    expect(createSecrets(protection(false)).open(sealed)).toBeNull()
  })
})
