import { describe, expect, it } from 'vitest'
import { defaultCommandPaletteState, normalizeCommandPaletteState, updateCommandPaletteState, type CommandWorkflow } from '@/shared/contracts/commandPalette'
import { extractJsonPointer, runCommandWorkflow, WorkflowStepError } from './commandWorkflow'
const context = { t: (key: string) => key, zone: 'UTC' }
const recipe: CommandWorkflow = { id: 'test-recipe', name: 'Format + extract + encode', steps: [
  { actionId: 'json-format' }, { actionId: 'json-pointer', pointer: '/data/id' }, { actionId: 'base64-encode' }
] }
describe('saved processing combinations', () => {
  it('persists only allowlisted metadata and preserves other settings', () => {
    const state = updateCommandPaletteState(defaultCommandPaletteState, { type: 'workflow-save', workflow: {
      ...recipe, input: 'secret input', output: 'secret output', steps: recipe.steps.map(step => ({ ...step, output: 'secret intermediate' }))
    } })
    expect(state.workflows).toEqual([recipe])
    expect(JSON.stringify(state)).not.toContain('secret')
    expect(normalizeCommandPaletteState(JSON.parse(JSON.stringify(state)))).toEqual(state)
    expect(updateCommandPaletteState(state, { type: 'workflow-delete', id: recipe.id })).toEqual(defaultCommandPaletteState)
  })
  it('rejects shell and invalid pointer syntax, bounds and empty recipes', () => {
    for (const steps of [[{ actionId: 'shell' }], [{ actionId: 'json-pointer', pointer: 'unsafe' }], [{ actionId: 'json-pointer', pointer: '/a~2' }], [], Array(9).fill({ actionId: 'trim' })]) {
      expect(() => updateCommandPaletteState(defaultCommandPaletteState, { type: 'workflow-save', workflow: { ...recipe, steps } })).toThrow()
    }
  })
  it('keeps large integer tokens exactly and supports escaped pointers', async () => {
    const input = '{"data":{"id":12345678901234567890},"a/b":{"~name":[true]}}'
    expect(extractJsonPointer(input, '/a~1b/~0name/0', context.t)).toBe('true')
    expect(await runCommandWorkflow(recipe, input, context)).toBe(Buffer.from('12345678901234567890').toString('base64'))
    expect(() => extractJsonPointer(input, '/a~1b/~0name/01', context.t)).toThrow()
    expect(() => extractJsonPointer('{"a":1,"a":2}', '/a', context.t)).toThrow()
  })
  it('stops on incorrect input, oversized data and cancellation without returning a partial result', async () => {
    await expect(runCommandWorkflow(recipe, '{"data":{}}', context)).rejects.toMatchObject({ step: 2 })
    await expect(runCommandWorkflow(recipe, 'x'.repeat(100001), context)).rejects.toThrow()
    await expect(runCommandWorkflow(recipe, '{}', context, () => true)).rejects.toBeInstanceOf(WorkflowStepError)
  })
})
