export const commandActionIds = [
  'uuid', 'timestamp', 'json-format', 'json-minify', 'base64-encode', 'base64-decode',
  'url-encode', 'url-decode', 'deduplicate-lines', 'clipboard-text', 'clipboard-html',
  'html-markdown', 'table-json'
] as const

export type CommandActionId = (typeof commandActionIds)[number]
export const recipeActions = ['json-format', 'json-minify', 'json-pointer', 'json-path', 'base64-encode', 'base64-decode', 'url-encode', 'url-decode', 'deduplicate-lines', 'trim', 'hex-encode', 'hex-decode'] as const
export type RecipeAction = (typeof recipeActions)[number]
export type RecipeStep = { operation: RecipeAction; argument?: string }
export type ProcessingRecipe = { id: string; name: string; steps: RecipeStep[] }
export const maxRecipes = 30
export const maxRecipeSteps = 8
export const recipeNameKey = (name: string) => name.trim().normalize('NFC').toLowerCase()

export function normalizeRecipe(value: unknown): ProcessingRecipe {
  if (!value || typeof value !== 'object') throw new Error('Invalid processing recipe')
  const source = value as Record<string, unknown>
  if (typeof source.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(source.id)
    || typeof source.name !== 'string' || !source.name.trim() || source.name.trim().length > 64 || /[\u0000-\u001f\u007f-\u009f]/.test(source.name.trim())
    || !Array.isArray(source.steps) || !source.steps.length || source.steps.length > maxRecipeSteps) throw new Error('Invalid processing recipe')
  const steps: RecipeStep[] = source.steps.map(step => {
    if (!step || typeof step !== 'object' || !recipeActions.includes(step.operation as RecipeAction)) throw new Error('Unsupported processing recipe operation')
    const operation = step.operation as RecipeAction
    if (operation === 'json-path' || operation === 'json-pointer') {
      if (typeof step.argument !== 'string' || step.argument.length > 512 || /[\u0000-\u001f\u007f-\u009f]/.test(step.argument)) throw new Error('Invalid processing selector')
      return { operation, argument: step.argument }
    }
    return { operation }
  })
  return { id: source.id, name: source.name.trim(), steps }
}

export function normalizeRecipes(value: unknown): ProcessingRecipe[] {
  const recipes: ProcessingRecipe[] = []
  if (Array.isArray(value)) for (const item of value.slice(0, maxRecipes)) {
    try {
      const recipe = normalizeRecipe(item)
      if (!recipes.some(existing => existing.id === recipe.id || recipeNameKey(existing.name) === recipeNameKey(recipe.name))) recipes.push(recipe)
    } catch { /* discard invalid persisted declarations; never execute them */ }
  }
  return recipes
}

export type CommandPaletteState = { pinnedActionIds: CommandActionId[]; recentActionIds: CommandActionId[]; recipes?: ProcessingRecipe[] }
export const defaultCommandPaletteState: CommandPaletteState = { pinnedActionIds: [], recentActionIds: [] }
export type CommandPaletteOperation =
  | { type: 'pin'; actionId: CommandActionId; pinned: boolean }
  | { type: 'record'; actionId: CommandActionId }
  | { type: 'clear-recent' }
  | { type: 'save-recipe'; recipe: ProcessingRecipe }
  | { type: 'delete-recipe'; recipeId: string }

export function isCommandActionId(value: unknown): value is CommandActionId {
  return typeof value === 'string' && commandActionIds.includes(value as CommandActionId)
}

export function normalizeCommandPaletteState(value: unknown): CommandPaletteState {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const ids = (input: unknown, limit: number): CommandActionId[] => Array.isArray(input)
    ? [...new Set(input.filter(isCommandActionId))].slice(0, limit)
    : []
  const recipes = normalizeRecipes(source.recipes)
  return {
    ...(recipes.length ? { recipes } : {}),
    pinnedActionIds: ids(source.pinnedActionIds, commandActionIds.length),
    recentActionIds: ids(source.recentActionIds, 5)
  }
}

export function updateCommandPaletteState(value: unknown, operation: CommandPaletteOperation): CommandPaletteState {
  const state = normalizeCommandPaletteState(value)
  if (operation.type === 'clear-recent') return { ...state, recentActionIds: [] }
  if (operation.type === 'delete-recipe') {
    const recipes = (state.recipes ?? []).filter(item => item.id !== operation.recipeId)
    const { recipes: _, ...rest } = state
    return recipes.length ? { ...rest, recipes } : rest
  }
  if (operation.type === 'save-recipe') {
    const recipe = normalizeRecipe(operation.recipe)
    const recipes = [...state.recipes ?? []]
    if (recipes.some(item => item.id !== recipe.id && recipeNameKey(item.name) === recipeNameKey(recipe.name))) throw new Error('Processing recipe name already exists')
    const index = recipes.findIndex(item => item.id === recipe.id)
    if (index >= 0) recipes[index] = recipe
    else if (recipes.length < maxRecipes) recipes.push(recipe)
    else throw new Error('Processing recipe limit reached')
    return { ...state, recipes }
  }
  const actionId = operation.actionId
  if (operation.type === 'record') {
    return { ...state, recentActionIds: [actionId, ...state.recentActionIds.filter((id) => id !== actionId)].slice(0, 5) }
  }
  return {
    ...state,
    pinnedActionIds: operation.pinned
      ? [...new Set([...state.pinnedActionIds, actionId])]
      : state.pinnedActionIds.filter((id) => id !== actionId)
  }
}
