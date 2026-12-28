import { describe, expect, it } from 'vitest'
import { selectIdleToolEvictions } from './toolViewCache'

describe('clean idle renderer selection', () => {
  it('ignores the designated residents and selects oldest over soft cap', () => {
    expect(selectIdleToolEvictions([
      { toolId: 'json', idleSince: 0 }, { toolId: 'quickNote', idleSince: 0 },
      { toolId: 'calculator', idleSince: 900 }, { toolId: 'cron', idleSince: 500 },
      { toolId: 'encode', idleSince: 750 }, { toolId: 'uaParse', idleSince: 850 }
    ], 1000)).toEqual(['cron'])
  })
  it('releases clean expired regardless of warm cache size', () => {
    expect(selectIdleToolEvictions([
      { toolId: 'json', idleSince: 0 },
      { toolId: 'calculator', idleSince: 0 },
      { toolId: 'cron', idleSince: 120_000 },
    ], 121_000)).toEqual(['calculator'])
  })
})
