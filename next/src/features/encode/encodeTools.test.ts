import { describe, expect, it } from 'vitest'
import { asciiToText, fromUnicode, hexToText, textToAscii, textToHex, toUnicode, urlDecode, urlEncode } from './encodeTools'

describe('encode tools', () => {
  it('round trips Unicode and UTF-8 hex', () => {
    expect(fromUnicode(toUnicode('Moo 工具 🚀'))).toBe('Moo 工具 🚀')
    expect(hexToText(textToHex('你好 Moo'))).toBe('你好 Moo')
  })

  it('round trips URL text in UTF-8 and GB2312', () => {
    expect(urlDecode(urlEncode('你好 a/b', 'utf-8'), 'utf-8')).toBe('你好 a/b')
    expect(urlDecode(urlEncode('编码测试', 'gb2312'), 'gb2312')).toBe('编码测试')
  })

  it('decodes percent escapes without re-encoding adjacent Unicode or decoding twice', () => {
    expect(urlDecode('🚀%20test+%2B%2520%F0%9F%9A%80', 'utf-8')).toBe('🚀 test +%20🚀')
    expect(urlDecode('🚀%D6%D0%CE%C4+%21', 'gb2312')).toBe('🚀中文 !')
  })

  it('converts Unicode code points to and from decimal or hex ASCII lists', () => {
    expect(textToAscii('A中', 'decimal')).toBe('65 20013')
    expect(textToAscii('A中', 'hex')).toBe('41 4E2D')
    expect(asciiToText('65 4E2D')).toBe('A中')
    expect(asciiToText('41 42 43', 'hex')).toBe('ABC')
    expect(asciiToText('65 66 67', 'decimal')).toBe('ABC')
    expect(asciiToText('0x41 0x42 0x43', 'hex')).toBe('ABC')
    expect(asciiToText(textToAscii('ABC中🚀', 'hex'), 'hex')).toBe('ABC中🚀')
    expect(() => asciiToText('41z', 'hex')).toThrow()
  })
})
