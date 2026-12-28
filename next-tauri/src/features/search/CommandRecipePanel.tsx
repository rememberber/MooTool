import { ArrowDown, ArrowUp, Copy, Play, Plus, Save, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { maxRecipeSteps, normalizeRecipe, recipeActions, type ProcessingRecipe, type RecipeAction, type RecipeStep } from '../../platform/contracts/commandPalette'
import { useSettings } from '../settings/SettingsProvider'
import { commandPaletteMessages } from './commandPaletteMessages'
import { maxRecipeText, runProcessingRecipe, validateProcessingRecipe } from './processingRecipe'
import './processingRecipe.css'

export function CommandRecipePanel({ recipe, onDeleted }: { recipe?: ProcessingRecipe; onDeleted(): void }) {
  const { t } = useLocalizedMessages(commandPaletteMessages)
  const { settings, updateCommandPalette } = useSettings()
  const [id] = useState(() => recipe?.id ?? globalThis.crypto.randomUUID())
  const [name, setName] = useState(recipe?.name ?? '')
  const [steps, setSteps] = useState<RecipeStep[]>(recipe?.steps.map(step => ({ ...step })) ?? [{ operation: 'json-format' }])
  const [input, setInput] = useState('')
  const [output, setOutput] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  const saved = settings.commandPalette?.recipes?.some(item => item.id === id) === true
  useEffect(() => {
    alive.current = true
    nameRef.current?.focus()
    return () => { alive.current = false }
  }, [])

  function invalidate(): void { setOutput(null); setError(''); setStatus(''); setConfirmDelete(false) }
  function updateSteps(next: RecipeStep[]): void { invalidate(); setSteps(next) }
  function operationStep(operation: RecipeAction): RecipeStep {
    if (operation === 'json-pointer') return { operation, argument: '' }
    if (operation === 'json-path') return { operation, argument: '$' }
    return { operation }
  }
  function move(index: number, direction: number): void {
    const next = [...steps], target = index + direction
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    updateSteps(next)
  }

  function run(): void {
    invalidate()
    try {
      const definition = normalizeRecipe({ id, name: name.trim() || t('recipe.untitled'), steps })
      const result = runProcessingRecipe(definition, input)
      setOutput(result)
      setStatus(t('recipe.complete'))
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : ''
      const known = ['recipe.tooLarge', 'recipe.selector', 'recipe.depth', 'recipe.noMatch', 'recipe.tooManyResults', 'recipe.invalidUrl'] as const
      const key = known.find(item => item === message)
      setError(key ? t(key) : t('recipe.processingFailed'))
    }
  }
  async function copy(): Promise<void> {
    if (output === null || busy) return
    setBusy(true); setError('')
    try { await clipboardApi.writeText(output); if (alive.current) setStatus(t('copied')) }
    catch { if (alive.current) setError(t('copyFailed')) }
    finally { if (alive.current) setBusy(false) }
  }
  async function save(): Promise<void> {
    setError(''); setStatus(''); setBusy(true)
    try {
      const definition = validateProcessingRecipe(normalizeRecipe({ id, name, steps }))
      await updateCommandPalette({ type: 'save-recipe', recipe: definition })
      if (alive.current) { setName(definition.name); setStatus(t('recipe.saved')) }
    } catch { if (alive.current) setError(t('recipe.saveFailed')) }
    finally { if (alive.current) setBusy(false) }
  }
  async function remove(): Promise<void> {
    if (!confirmDelete) { setConfirmDelete(true); return }
    setBusy(true); setError('')
    try { await updateCommandPalette({ type: 'delete-recipe', recipeId: id }); if (alive.current) onDeleted() }
    catch { if (alive.current) setError(t('preferencesFailed')) }
    finally { if (alive.current) setBusy(false) }
  }

  return <section className="processing-recipe" aria-label={t('recipe.title')}>
    <p className="processing-recipe__hint">{t('recipe.description')}</p>
    <label>{t('recipe.name')}<input ref={nameRef} value={name} maxLength={64} disabled={busy} onChange={event => { setName(event.target.value); setStatus(''); setConfirmDelete(false) }} /></label>
    <ol className="processing-recipe__steps">
      {steps.map((step, index) => <li key={index}>
        <label>{t('recipe.step', { number: index + 1 })}<select value={step.operation} disabled={busy} onChange={event => updateSteps(steps.map((item, row) => row === index ? operationStep(event.target.value as RecipeAction) : item))}>
          {recipeActions.map(operation => <option key={operation} value={operation}>{t(`recipe.operation.${operation}`)}</option>)}
        </select></label>
        {(step.operation === 'json-pointer' || step.operation === 'json-path') && <label>{t('recipe.selectorLabel')}<input value={step.argument ?? ''} maxLength={512} disabled={busy}
          placeholder={step.operation === 'json-pointer' ? '/data/0/id' : '$.data[*].id'} onChange={event => updateSteps(steps.map((item, row) => row === index ? { ...item, argument: event.target.value } : item))} /></label>}
        <div className="processing-recipe__reorder">
          <button type="button" className="icon-ghost" title={t('recipe.up')} aria-label={t('recipe.up')} disabled={busy || index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
          <button type="button" className="icon-ghost" title={t('recipe.down')} aria-label={t('recipe.down')} disabled={busy || index === steps.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
          <button type="button" className="icon-ghost" title={t('recipe.removeStep')} aria-label={t('recipe.removeStep')} disabled={busy || steps.length === 1} onClick={() => updateSteps(steps.filter((_, row) => row !== index))}><X size={14} /></button>
        </div>
      </li>)}
    </ol>
    <button type="button" className="tool-dialog-command" disabled={busy || steps.length >= maxRecipeSteps} onClick={() => updateSteps([...steps, { operation: 'trim' }])}><Plus size={14} />{t('recipe.addStep')}</button>
    {steps.some(step => step.operation === 'json-path') && <p className="processing-recipe__hint">{t('recipe.pathHint')}</p>}
    <label>{t('recipe.input')}<textarea value={input} maxLength={maxRecipeText} rows={4} spellCheck={false} disabled={busy} onChange={event => { invalidate(); setInput(event.target.value) }} /></label>
    <div className="processing-recipe__actions">
      <button type="button" className="primary-button" disabled={busy} onClick={run}><Play size={14} />{t('recipe.run')}</button>
      <button type="button" className="tool-dialog-command" disabled={busy || !name.trim()} onClick={() => void save()}><Save size={14} />{t('recipe.save')}</button>
      {saved && <button type="button" className="tool-dialog-command" disabled={busy} onClick={() => void remove()}><Trash2 size={14} />{t(confirmDelete ? 'recipe.confirmDelete' : 'recipe.delete')}</button>}
      {confirmDelete && <button type="button" className="tool-dialog-command" onClick={() => setConfirmDelete(false)}>{t('recipe.cancelDelete')}</button>}
    </div>
    {output !== null && <><label>{t('preview')}<textarea readOnly value={output} rows={5} spellCheck={false} /></label>
      <button type="button" className="tool-dialog-command" disabled={busy} onClick={() => void copy()}><Copy size={14} />{t('copy')}</button></>}
    {error && <p role="alert" className="command-palette__error">{error}</p>}
    {status && <p role="status">{status}</p>}
  </section>
}
