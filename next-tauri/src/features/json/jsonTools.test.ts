import { describe, expect, it } from 'vitest'
import {
  analyzeJson,
  contentFingerprint,
  escapeJavaString,
  escapeJsonString,
  findDuplicateJsonKeys,
  formatJson,
  javaBeanToJson,
  jsonToJavaBean,
  jsonToXml,
  listJsonPaths,
  minifyJson,
  queryJsonPath,
  swapJsonKeysAndValues,
  unescapeJsonString,
  unescapeJsonText,
  validateJson,
  xmlToJson
} from './jsonTools'

describe('Tauri JSON tools', () => {
  it('formats, sorts and minifies JSON without changing its value', () => {
    const input = '{"z":1,"nested":{"b":2,"a":1}}'
    const formatted = formatJson(input, { indent: 2, sortKeys: true })

    expect(formatted).toBe('{\n  "nested": {\n    "a": 1,\n    "b": 2\n  },\n  "z": 1\n}')
    expect(minifyJson(formatted)).toBe('{"nested":{"a":1,"b":2},"z":1}')
  })

  it('preserves numeric and string tokens, key order and explicitly allowed duplicates', () => {
    const source = String.raw`{"10":9007199254740993,"2":[0.1234567890123456789,1e400,-0,"\u0041"]}`
    expect(minifyJson(formatJson(source, { indent: 2, sortKeys: false }))).toBe(source)
    const duplicates = String.raw`{"x":[{"a":1,"\u0061":2}]}`
    expect(() => minifyJson(duplicates)).toThrow('JSON_TOOL_duplicateKeys')
    expect(findDuplicateJsonKeys(duplicates)).toEqual(['$.x[0].a'])
    expect(formatJson(duplicates, { indent: 0, sortKeys: true, checkDuplicateKeys: false })).toBe(duplicates)
    expect(() => minifyJson('{"a":1,}')).toThrow()
  })

  it('validates input and reports structural metrics', () => {
    expect(validateJson('').kind).toBe('idle')
    expect(validateJson('{"items":[1,2]}')).toMatchObject({ kind: 'valid', rootType: 'Object' })
    expect(validateJson('"moo"')).toMatchObject({ kind: 'valid', rootType: 'string' })
    expect(validateJson('12')).toMatchObject({ kind: 'valid', rootType: 'number' })
    expect(validateJson('true')).toMatchObject({ kind: 'valid', rootType: 'boolean' })
    expect(validateJson('null')).toMatchObject({ kind: 'valid', rootType: 'object' })
    expect(validateJson('[1]')).toMatchObject({ kind: 'valid', rootType: 'Array' })
    const invalid = validateJson('{')
    expect(invalid.kind).toBe('error')
    if (invalid.kind === 'error') {
      let engine = ''
      try { JSON.parse('{') } catch (cause) { engine = cause instanceof Error ? cause.message : '' }
      expect(invalid.cause).toBeInstanceOf(SyntaxError)
      expect(invalid.cause instanceof Error ? invalid.cause.message : '').toBe(engine)
    }
    expect(analyzeJson('{"items":[1,2]}')).toEqual({
      rootType: 'Object',
      nodes: 4,
      keys: 1,
      maxDepth: 2,
      bytes: 15
    })
  })

  it('queries JSONPath and escapes string content', () => {
    const input = '{"store":{"items":[{"name":"MooTool"},{"name":"Tauri"}]}}'
    expect(queryJsonPath(input, '$.store.items[1].name')).toBe('"Tauri"')
    expect(unescapeJsonString(escapeJsonString('你好\nTauri'))).toBe('你好\nTauri')
  })

  it('creates a stable compact fingerprint for session tracking', () => {
    expect(contentFingerprint('same')).toBe(contentFingerprint('same'))
    expect(contentFingerprint('same')).not.toBe(contentFingerprint('different'))
  })

  it('swaps scalar object keys and values without silently losing duplicates', () => {
    expect(swapJsonKeysAndValues('{"one":1,"two":2}')).toBe('{\n  "1": "one",\n  "2": "two"\n}')
    expect(JSON.parse(swapJsonKeysAndValues('{"one":1,"uno":1}'))).toEqual({ 1: 'uno' })
    expect(JSON.parse(swapJsonKeysAndValues('{"nested":{"first":"one"},"items":[1]}'))).toEqual({ nested: { one: 'first' }, '[1]': 'items' })
    expect(queryJsonPath('{"name":"Moo"}', '$.missing')).toBe('undefined')
    expect(() => xmlToJson('  ')).toThrow('JSON_TOOL_emptyXml')
  })

  it('converts JSON values to escaped XML', () => {
    expect(jsonToXml('{"message":"A & B","items":[1,2]}')).toContain('<message>A &amp; B</message>')
    expect(jsonToXml('{"items":[1,2]}')).toContain('<items>1</items>\n  <items>2</items>')
    expect(JSON.parse(xmlToJson('<tool><name>MooTool</name><enabled>true</enabled></tool>')))
      .toEqual({ tool: { name: 'MooTool', enabled: true } })
  })

  it('detects duplicate keys without losing their JSON paths', () => {
    expect(findDuplicateJsonKeys('{"a":1,"A":2,"child":{"x":1,"x":2}}', true)).toEqual(['$.A', '$.child.x'])
    expect(() => formatJson('{"x":1,"x":2}', { indent: 2, sortKeys: false, checkDuplicateKeys: true })).toThrow('JSON_TOOL_duplicateKeys')
  })

  it('converts JSON and JavaBean field skeletons in both directions', () => {
    const java = jsonToJavaBean('{"user":{"name":"Moo"},"items":[{"id":1}],"active":true}', 'Payload')
    expect(java).toContain('public class Payload')
    expect(java).toContain('private User user;')
    expect(java).toContain('private List<Item> items;')
    expect(jsonToJavaBean('{"class":"demo"}', 'Payload')).toContain('private String class;')
    expect(javaBeanToJson('class User { private String name; private long id; private boolean active; }')).toBe('{\n  "name": "",\n  "id": 0,\n  "active": false\n}')
  })

  it.each([
    '{"name":"MooTool","items":[1,2]}',
    '{\n  "name": "MooTool"\n}',
    '引号 "quoted"，路径 C:\\Users\\bob\\',
    'literal \\n and \\u0041; actual \n\r\t\b\f',
    '\\" and \\\\"',
    ''
  ])('restores escaped text exactly: %j', (input) => {
    expect(unescapeJsonText(escapeJavaString(input))).toBe(input)
  })

  it('unescapes text with bare quotes and JSON escape sequences', () => {
    expect(unescapeJsonText('"hello"\\n\\u4e2d\\/')).toBe('"hello"\n中/')
    expect(() => unescapeJsonText('\\x')).toThrow()
    expect(() => unescapeJsonText('trailing\\')).toThrow()
  })

  it('resolves literal picker paths with punctuation and operator-like property names', () => {
    for (const key of ['user.id', 'tags[0]', 'a"b', "O'Neil", '', '*', 'a\\b', '@test', 'x;y', '__proto__']) {
      const input = JSON.stringify({ items: [{ [key]: 'chosen', other: false }] })
      const entry = listJsonPaths(input).find((item) => item.value === 'chosen')!
      expect(queryJsonPath(input, entry.path)).toBe('"chosen"')
    }
    expect(queryJsonPath('null', '$')).toBe('null')
    expect(queryJsonPath('{}', '$.constructor')).toBe('undefined')
  })

  it('keeps JSONPath expressions working alongside picker paths', () => {
    const input = '{"items":[{"n":2},{"n":3},{"n":4}]}'
    expect(JSON.parse(queryJsonPath(input, '$.items[*].n'))).toEqual([2, 3, 4])
    expect(JSON.parse(queryJsonPath(input, '$.items[?(@.n > 2)].n'))).toEqual([3, 4])
    expect(JSON.parse(queryJsonPath(input, '$..n'))).toEqual([2, 3, 4])
  })

  it('lists selectable JSONPath entries for nested values', () => {
    expect(listJsonPaths('{"users":[{"name":"Moo"}]}').map((entry) => entry.path)).toEqual(['$', '$.users', '$.users[0]', '$.users[0].name'])
  })
})
