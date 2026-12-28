import { describe, expect, it } from 'vitest'
import { normalizeRecipe, updateCommandPaletteState, type RecipeStep } from '../../platform/contracts/commandPalette'
import { runProcessingRecipe, validateProcessingRecipe } from './processingRecipe'

const recipe = (...steps: RecipeStep[]) => ({ id: 'test-recipe', name: 'Test recipe', steps })

describe('bounded declarative processing recipes', () => {
  it('extracts exact JSON values without rounding and supports pointer escapes', () => {
    expect(runProcessingRecipe(recipe({ operation: 'json-path', argument: '$.data[*].id' }, { operation: 'json-minify' }), '{"data":[{"id":900719925474099300},{"id":2}]}')).toBe('[900719925474099300,2]')
    expect(runProcessingRecipe(recipe({ operation: 'json-pointer', argument: '/a~1b/~0x' }), '{"a/b":{"~x":123}}')).toBe('123')
    expect(runProcessingRecipe(recipe({ operation: 'json-path', argument: '$["a.b"]' }), '{"a.b":42}')).toBe('[42]')
    expect(runProcessingRecipe(recipe({ operation: 'json-path', argument: '$["a\\\"b"]' }), '{"a\\\"b":42}')).toBe('[42]')
  })
  it('runs codecs and trim sequentially, without accessing a clipboard', () => {
    expect(runProcessingRecipe(recipe({ operation: 'trim' }, { operation: 'base64-encode' }, { operation: 'base64-decode' }, { operation: 'hex-encode' }, { operation: 'hex-decode' }), '  MooTool  ')).toBe('MooTool')
  })
  it('rejects scripts, unbounded matches, deep input and expansions', () => {
    for (const argument of ['$..id', '$[?(@.value)]', '$[eval()]']) {
      expect(() => validateProcessingRecipe(recipe({ operation: 'json-path', argument }))).toThrow()
    }
    expect(() => runProcessingRecipe(recipe({ operation: 'json-format' }), '['.repeat(49)+'0'+']'.repeat(49))).toThrow('recipe.depth')
    expect(() => runProcessingRecipe(recipe({ operation: 'json-path', argument: '$[*]' }), JSON.stringify(new Array(257).fill(1)))).toThrow('recipe.tooManyResults')
    expect(() => runProcessingRecipe(recipe({ operation: 'base64-encode' }), 'x'.repeat(100_000))).toThrow('recipe.tooLarge')
    expect(() => runProcessingRecipe(recipe({ operation: 'json-pointer', argument: '/missing' }), '{}')).toThrow('recipe.noMatch')
  })
  it('persists only recipe declarations, rejects duplicate names and supports deletion', () => {
    const original = { ...recipe({ operation: 'trim' }), input: 'secret', result: 'private' }
    const clean = normalizeRecipe(original)
    expect(clean).not.toHaveProperty('input')
    expect(clean).not.toHaveProperty('result')
    let state = updateCommandPaletteState({}, { type: 'save-recipe', recipe: clean })
    expect(state.recipes).toEqual([clean])
    expect(() => updateCommandPaletteState(state, { type: 'save-recipe', recipe: { ...clean, id: 'different', name: clean.name.toUpperCase() } })).toThrow()
    expect(() => normalizeRecipe({ ...original, steps: [{ operation: 'exec' }] })).toThrow()
    state = updateCommandPaletteState(state, { type: 'delete-recipe', recipeId: clean.id })
    expect(state.recipes).toBeUndefined()
  })
})
