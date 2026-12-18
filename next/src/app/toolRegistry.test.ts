import { describe, expect, it } from 'vitest'
import { isToolDestination } from '@/shared/contracts/app'
import { messages, type MessageKey } from '@/shared/i18n/messages'
import { searchTools, toolGroups, toolIds, toolRegistry } from './toolRegistry'

const t = (key: MessageKey) => messages['zh-CN'][key]

describe('toolRegistry', () => {
  it('contains the home entry and every registered tool exactly once', () => {
    expect(toolRegistry).toHaveLength(toolIds.length)
    expect(new Set(toolRegistry.map((tool) => tool.id)).size).toBe(toolIds.length)
    expect(toolRegistry.map((tool) => tool.id)).toEqual(toolIds)
  })

  it('places all tools into the six built-in groups', () => {
    const groupedToolIds = toolGroups.flatMap((group) => group.toolIds)
    expect(toolGroups).toHaveLength(6)
    expect(groupedToolIds).toHaveLength(toolIds.length - 1)
    expect(new Set(groupedToolIds)).toEqual(new Set(toolIds.filter((id) => id !== 'mootool')))
  })

  it('ranks exact titles and IDs ahead of matches in other tool keywords', () => {
    for (const query of ['java', 'json', 'pdf']) {
      expect(searchTools(query, t)[0].tool.id).toBe(query)
    }
    expect(searchTools('格式化', t)[0].tool.id).toBe('reformat')
  })

  it('matches image operations by name', () => {
    for (const query of ['OCR', '截图', '识别文字', 'resize', '调整尺寸', '水印', '贴图', 'SVG']) {
      expect(searchTools(query, t)[0].tool.id).toBe('image')
    }
  })

  it('routes encoding and digest searches to supported destinations only', () => {
    for (const [query, tool, destination] of [
      ['base64', 'crypto', 'Base64'], ['Base32', 'crypto', 'Base32'], ['md5', 'crypto', 'MD5'],
      [' SHA256 ', 'crypto', 'SHA-256'], ['sha-1', 'crypto', 'SHA-1'], ['ASCII', 'encode', 'ascii'],
      ['url', 'encode', 'url'], ['Unicode', 'encode', 'unicode']
    ] as const) {
      expect(searchTools(query, t)[0]).toMatchObject({ tool: { id: tool }, destination })
      expect(isToolDestination(tool, destination)).toBe(true)
    }
    expect(searchTools('base64', t).map(match => match.tool.id)).toEqual(['crypto'])
    expect(isToolDestination('encode', 'Base64')).toBe(false)
    expect(isToolDestination('image', 'url')).toBe(false)
  })
})
