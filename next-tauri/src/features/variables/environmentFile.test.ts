import { describe, expect, it } from 'vitest'
import { formatEnvironment, mergeProcessEntries, parseEnvironmentContent, updateEnvironmentContent } from './environmentFile'

describe('persistent environment files', () => {
  it('parses and safely updates assignments the same way as Electron', () => {
    const source = `# keep this comment
export JAVA_HOME='/old jdk'
OTHER="value"
`
    const updated = updateEnvironmentContent(source, 'JAVA_HOME', "/opt/jdk's", true)
    expect(updated).toBe(`# keep this comment
export JAVA_HOME='/opt/jdk'\\''s'
OTHER="value"
`)
    expect(parseEnvironmentContent(updated)).toEqual([
      { key: 'JAVA_HOME', value: "/opt/jdk's" },
      { key: 'OTHER', value: 'value' }
    ])
    expect(updateEnvironmentContent(updated, 'JAVA_HOME', undefined, true)).toBe('# keep this comment\nOTHER="value"\n')
    expect(() => updateEnvironmentContent('', 'BAD-NAME', 'x', true)).toThrow('Invalid environment variable name')
    expect(() => updateEnvironmentContent('', 'SAFE', 'one\ntwo', true)).toThrow('Invalid environment variable value')
  })

  it('applies only edited keys, retaining empty values, deletions and system fallbacks', () => {
    const inherited = [{ key: 'KEEP', value: 'inherited' }, { key: 'REMOVED', value: 'old' }]
    const user = [{ key: 'KEEP', value: 'other' }, { key: 'EMPTY', value: '' }]
    const system = [{ key: 'FALLBACK', value: 'system' }, { key: 'EMPTY', value: 'hidden' }]
    expect(mergeProcessEntries(inherited, user, system, ['FALLBACK', 'EMPTY', 'REMOVED'], false)).toEqual([
      { key: 'EMPTY', value: '' }, { key: 'FALLBACK', value: 'system' }, { key: 'KEEP', value: 'inherited' }
    ])
  })

  it('uses case-insensitive environment names only on Windows', () => {
    const inherited = [{ key: 'Path', value: 'before' }]
    const user = [{ key: 'PATH', value: 'user' }]
    const system = [{ key: 'path', value: 'system' }]
    expect(mergeProcessEntries(inherited, user, system, ['Path'], true)).toEqual(user)
    expect(mergeProcessEntries(inherited, [], system, ['PATH'], true)).toEqual(system)
    expect(mergeProcessEntries(inherited, user, system, ['PATH'], false)).toHaveLength(2)
  })

  it('exports the four Electron sections in order', () => {
    expect(formatEnvironment({
      user: [{ key: 'A', value: '1' }],
      system: [],
      environment: [{ key: 'PATH', value: '/bin' }],
      runtime: [{ key: 'process.platform', value: 'darwin' }]
    })).toBe([
      '------------Persistent user environment---------------',
      'A=1',
      '',
      '------------Persistent system environment---------------',
      '',
      '------------Current process environment---------------',
      'PATH=/bin',
      '',
      '------------Electron runtime---------------',
      'process.platform=darwin'
    ].join('\n'))
  })
})
