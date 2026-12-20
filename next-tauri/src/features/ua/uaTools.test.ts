import { describe, expect, it } from 'vitest'
import { parseUserAgent, restoreUserAgent, uaPresets, UaToolError } from './uaTools'

describe('User-Agent analyzer', () => {
  it('parses desktop browser, engine and OS without a CPU field', () => {
    const result = parseUserAgent(uaPresets[0][1])
    expect(result).toMatchObject({
      browser: 'Chrome',
      engine: 'Blink',
      os: 'Windows',
      deviceType: 'desktop',
      mobile: false,
      bot: false
    })
    expect(result).not.toHaveProperty('cpu')
  })

  it('matches Electron browser and OS labels without rewriting saved history', () => {
    const mac = uaPresets[1][1]
    const android = uaPresets[4][1]
    expect(parseUserAgent(mac)).toMatchObject({ browser: 'Chrome', os: 'macOS' })
    expect(parseUserAgent(android)).toMatchObject({ browser: 'Mobile Chrome', os: 'Android' })
    expect(parseUserAgent(android.replace(' Mobile', '')).browser).toBe('Chrome')
    expect(parseUserAgent('Mozilla/5.0 (Android 10; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0').browser).toBe('Mobile Firefox')
    const previous = { ...parseUserAgent(mac), os: 'Mac OS' }
    expect(restoreUserAgent(mac, JSON.stringify(previous))).toEqual(previous)
    expect(restoreUserAgent(mac, '')).toMatchObject({ os: 'macOS' })
  })

  it('detects mobile devices and bots', () => {
    expect(parseUserAgent(uaPresets[3][1])).toMatchObject({
      browser: 'Mobile Safari',
      os: 'iOS',
      deviceType: 'mobile',
      mobile: true
    })
    expect(parseUserAgent('Mozilla/5.0 Googlebot/2.1').bot).toBe(true)
  })

  it('leaves unrecognized clients as Unknown', () => {
    expect(parseUserAgent(uaPresets[5][1])).toMatchObject({
      browser: 'Unknown',
      browserVersion: 'Unknown',
      deviceType: 'desktop',
      bot: false
    })
  })

  it('rejects empty input', () => {
    expect(() => parseUserAgent('')).toThrowError(
      expect.objectContaining<Partial<UaToolError>>({ code: 'empty' })
    )
  })

  it('uses complete saved results even when the current parser returns different fields', () => {
    const source = uaPresets[0][1]
    const saved = { ...parseUserAgent(source), browser: 'Archived browser' }
    expect(restoreUserAgent(source, JSON.stringify(saved))).toEqual(saved)
  })

  it('falls back to the original user agent when historical output is unusable', () => {
    const source = uaPresets[3][1]
    expect(restoreUserAgent(source, '{"browser":{"name":"invalid"}}')).toEqual(parseUserAgent(source))
    expect(restoreUserAgent(source, '{')).toEqual(parseUserAgent(source))
    expect(restoreUserAgent(' ', 'null')).toBeNull()
  })
})
