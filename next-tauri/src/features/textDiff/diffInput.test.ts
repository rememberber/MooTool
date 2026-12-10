import { describe, expect, it } from 'vitest'
import { prepareDiffInput } from './diffInput'

describe('text diff input', () => {
  it('sorts whole lines without dropping duplicates or a final line break', () => {
    const text = 'b\r\na\r\nc\r\na\r\n'
    expect(prepareDiffInput(text, 'ascending', false)).toBe('a\r\na\r\nb\r\nc\r\n')
    expect(prepareDiffInput(text, 'descending', true)).toBe('c\r\nb\r\na\r\na\r\n')
  })

  it('sorts nested keys while preserving array order and JSON literal tokens', () => {
    const text = '[{"z":9007199254740993,"2":1e400,"10":-0,"a":{"z":"\\u0041","a":1,"a":2}},3,1]'
    expect(prepareDiffInput(text, 'ascending', false))
      .toBe('[{"10":-0,"2":1e400,"a":{"a":1,"a":2,"z":"\\u0041"},"z":9007199254740993},3,1]')
    expect(prepareDiffInput(text, 'descending', false))
      .toBe('[{"z":9007199254740993,"a":{"z":"\\u0041","a":1,"a":2},"2":1e400,"10":-0},3,1]')
  })

  it('formats JSON with or without sorting and leaves other text alone when only formatting', () => {
    const text = ' {"z":9007199254740993, "a":[2,1]} \n'
    expect(prepareDiffInput(text, null, true)).toBe('{\n  "z": 9007199254740993,\n  "a": [\n    2,\n    1\n  ]\n}')
    expect(prepareDiffInput(text, 'ascending', true)).toBe('{\n  "a": [\n    2,\n    1\n  ],\n  "z": 9007199254740993\n}')
    expect(prepareDiffInput(text, null, false)).toBe(text)
    expect(prepareDiffInput('{"z":2,}', null, true)).toBe('{"z":2,}')
    expect(prepareDiffInput('b\na', null, true)).toBe('b\na')
  })
})
