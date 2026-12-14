import { describe, expect, it } from 'vitest'
import { formatRuntimeSource, parseRuntimeArguments } from './runtimeTools'

describe('runtime arguments', () => {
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
