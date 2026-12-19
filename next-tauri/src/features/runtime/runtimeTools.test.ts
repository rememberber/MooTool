import { describe, expect, it } from 'vitest'
import { formatRuntimeSource, parseRuntimeArguments, validateRuntimeInput } from './runtimeTools'

describe('runtime arguments', () => {
  it('counts source in UTF-8 bytes and arguments and directories in UTF-16 units', () => {
    const source = '中'.repeat(349_525) + 'a'
    expect(() => validateRuntimeInput(source, '😀'.repeat(500))).not.toThrow()
    expect(() => validateRuntimeInput(source + 'b', '')).toThrow('RUNTIME_TOOL_codeLimit')
    expect(() => validateRuntimeInput('', '😀'.repeat(501))).toThrow('RUNTIME_TOOL_directoryLimit')
    expect(() => validateRuntimeInput('', 'a\0b')).toThrow('RUNTIME_TOOL_directoryLimit')
    expect(parseRuntimeArguments('😀'.repeat(500))).toHaveLength(1)
    expect(() => parseRuntimeArguments('😀'.repeat(501))).toThrow('RUNTIME_TOOL_argumentLimit')
    expect(() => parseRuntimeArguments('a\0b')).toThrow('RUNTIME_TOOL_argumentLimit')
  })

  it('parses quoted and escaped arguments without a shell', () => {
    expect(parseRuntimeArguments(`--name "Moo Tool" '中文 参数' escaped\\ value`))
      .toEqual(['--name', 'Moo Tool', '中文 参数', 'escaped value'])
  })

  it('rejects unclosed quotes and oversized argument lists', () => {
    expect(() => parseRuntimeArguments('"open')).toThrow('RUNTIME_TOOL_unclosedArguments')
    expect(() => parseRuntimeArguments('arg '.repeat(41))).toThrow('RUNTIME_TOOL_argumentLimit')
    expect(() => parseRuntimeArguments('a'.repeat(1001))).toThrow('RUNTIME_TOOL_argumentLimit')
  })
})

describe('runtime formatting', () => {
  it.each(['python', 'groovy'] as const)('preserves blank lines in %s multiline strings', async (runtime) => {
    const source = 'text = """one  \r\n\r\n\r\ntwo"""\r\n\tprint(text)  \r\n'
    expect(await formatRuntimeSource(source, runtime)).toBe('text = """one\n\n\ntwo"""\n    print(text)')
  })

  it('formats Node.js with single quotes and LF endings', async () => {
    expect(await formatRuntimeSource('const x={a:"moo"};\r\nconsole.log(x);', 'node'))
      .toBe("const x = { a: 'moo' }\nconsole.log(x)")
  })
})
