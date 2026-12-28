import { ArrowDown, ArrowUp, ClipboardPaste, Copy, Plus, Save, Trash2, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { commandActionTitles, normalizeWorkflow, workflowActionIds, workflowLimit, workflowStepLimit, workflowTextLimit, type CommandWorkflow, type WorkflowActionId, type WorkflowStep } from '@/shared/contracts/commandPalette'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { randomUuid } from '@/shared/utils/uuid'
import { runCommandWorkflow, WorkflowStepError } from './commandWorkflow'
import './commandWorkflow.css'

const labels = {
  'zh-CN': {
    title: '处理组合', new: '新建组合', name: '组合名称', select: '已保存的组合', choose: '选择已保存组合',
    input: '输入文本', output: '结果预览', paste: '粘贴文本', step: '处理步骤', add: '添加步骤', remove: '移除步骤',
    up: '上移', down: '下移', save: '保存组合', delete: '删除组合', confirmDelete: '确认删除此组合？', cancel: '取消',
    run: '运行并预览', copy: '复制结果', copied: '已复制', saved: '组合已保存', failed: '操作失败，请检查输入和规则。',
    pointer: 'JSON Pointer（例如 /data/id）', 'json-pointer': '提取 JSON 字段', trim: '去除首尾空白', lowercase: '转小写', uppercase: '转大写',
    private: '只保存组合名称和步骤，输入与结果不会保存到历史。处理完成后需主动复制。',
    errorStep: '处理失败，步骤', invalid: '请输入有效名称和处理步骤。', limit: '最多 30 个组合，每个最多 8 步。'
  }, 'en-US': {
    title: 'Workflows', new: 'New workflow', name: 'Workflow name', select: 'Saved workflows', choose: 'Choose saved workflow',
    input: 'Input text', output: 'Result preview', paste: 'Paste text', step: 'Processing steps', add: 'Add step', remove: 'Remove step',
    up: 'Move up', down: 'Move down', save: 'Save workflow', delete: 'Delete workflow', confirmDelete: 'Delete this workflow?', cancel: 'Cancel',
    run: 'Run and preview', copy: 'Copy result', copied: 'Copied', saved: 'Workflow saved', failed: 'Operation failed. Check the input and steps.',
    pointer: 'JSON Pointer (e.g. /data/id)', 'json-pointer': 'Extract JSON field', trim: 'Trim whitespace', lowercase: 'Lowercase', uppercase: 'Uppercase',
    private: 'Only the name and steps are saved. Inputs and results are not saved in history. Copy the result explicitly.',
    errorStep: 'Processing failed at step', invalid: 'Enter a valid name and steps.', limit: 'Up to 30 workflows, 8 steps each.'
  }, 'ja-JP': {
    title: '処理ワークフロー', new: '新規ワークフロー', name: 'ワークフロー名', select: '保存済みワークフロー', choose: '保存済みの選択',
    input: '入力テキスト', output: '結果プレビュー', paste: 'テキストを貼り付け', step: '処理ステップ', add: 'ステップを追加', remove: 'ステップを削除',
    up: '上へ', down: '下へ', save: 'ワークフローを保存', delete: 'ワークフローを削除', confirmDelete: 'このワークフローを削除しますか？', cancel: 'キャンセル',
    run: '実行してプレビュー', copy: '結果をコピー', copied: 'コピーしました', saved: '保存しました', failed: '操作に失敗しました。入力とステップを確認してください。',
    pointer: 'JSON Pointer（例 /data/id）', 'json-pointer': 'JSON フィールドを抽出', trim: '前後の空白を削除', lowercase: '小文字に変換', uppercase: '大文字に変換',
    private: '名前とステップのみ保存します。入力・結果は履歴に保存されません。結果のコピーは明示的に行います。',
    errorStep: '処理に失敗したステップ', invalid: '有効な名前とステップを入力してください。', limit: '最大30件、各8ステップまで。'
  }
} as const

export function useWorkflowTitle() { return labels[useI18n().language].title }
function fresh(): CommandWorkflow { return { id: randomUuid(), name: '', steps: [{ actionId: 'json-format' }] } }

export function CommandWorkflowPanel({ workflows }: { workflows: CommandWorkflow[] }) {
  const { language, t } = useI18n()
  const l = labels[language]
  const [recipe, setRecipe] = useState<CommandWorkflow>(() => fresh())
  const [input, setInput] = useState('')
  const [output, setOutput] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const generation = useRef(0)
  const active = useRef(true)
  const running = useRef(false)
  useEffect(() => { active.current = true; return () => { active.current = false; generation.current++ } }, [])
  const existing = workflows.some(item => item.id === recipe.id)
  const normalize = () => normalizeWorkflow(recipe)
  const canRun = !busy && input.length <= workflowTextLimit && normalize() !== null
  function invalidate() { generation.current++; running.current = false; setBusy(false); setOutput(null); setNotice(''); setError(''); setDeleting(false) }
  function edit(next: CommandWorkflow) { invalidate(); setRecipe(next) }
  function updateStep(index: number, step: WorkflowStep) { edit({ ...recipe, steps: recipe.steps.map((old, i) => i === index ? step : old) }) }
  function move(index: number, offset: number) {
    const steps = [...recipe.steps], target = index + offset
    if (target < 0 || target >= steps.length) return
    ;[steps[index], steps[target]] = [steps[target], steps[index]]
    edit({ ...recipe, steps })
  }
  function actionLabel(id: WorkflowActionId): string {
    if (id === 'json-pointer' || id === 'trim' || id === 'lowercase' || id === 'uppercase') return l[id]
    return t(commandActionTitles[id])
  }
  async function preview() {
    if (!canRun || running.current) return
    const selected = normalize()
    if (!selected) return
    const token = ++generation.current
    running.current = true; setBusy(true); setOutput(null); setNotice(''); setError('')
    try {
      const result = await runCommandWorkflow(selected, input, { t, zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }, () => token !== generation.current || !active.current)
      if (token === generation.current && active.current) setOutput(result)
    } catch (reason) {
      if (token === generation.current && active.current) setError(reason instanceof WorkflowStepError ? `${l.errorStep} ${reason.step}. ${l.failed}` : l.failed)
    } finally {
      if (token === generation.current && active.current) { running.current = false; setBusy(false) }
    }
  }
  async function save() {
    const selected = normalize()
    if (!selected) { setError(l.invalid); return }
    if (!existing && workflows.length >= workflowLimit) { setError(l.limit); return }
    setError('')
    try { await window.mootool.updateCommandPalette({ type: 'workflow-save', workflow: selected }); if (active.current) setNotice(l.saved) }
    catch { if (active.current) setError(l.failed) }
  }
  async function removeWorkflow() {
    try {
      await window.mootool.updateCommandPalette({ type: 'workflow-delete', id: recipe.id })
      if (active.current) { edit(fresh()); setInput('') }
    } catch { if (active.current) setError(l.failed) }
  }
  async function paste() {
    try {
      const clipboard = await window.mootool.readCommandClipboard()
      if (!active.current) return
      if (clipboard.text.length > workflowTextLimit) { setError(t('app.command.tooLarge')); return }
      invalidate(); setInput(clipboard.text)
    } catch { if (active.current) setError(t('app.command.clipboardFailed')) }
  }
  async function copy() {
    if (output === null) return
    try { await navigator.clipboard.writeText(output); if (active.current) setNotice(l.copied) }
    catch { if (active.current) setError(t('app.command.copyFailed')) }
  }

  return <div className="command-workflow">
    <p className="command-workflow__hint">{l.private} {l.limit}</p>
    <div className="command-workflow__row">
      <label className="command-workflow__field"><span>{l.select}</span>
        <select aria-label={l.select} value={existing ? recipe.id : ''} onChange={e => {
          const item = workflows.find(workflow => workflow.id === e.target.value)
          edit(item ? structuredClone(item) : fresh()); setInput('')
        }}><option value="">{l.choose}</option>{workflows.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select>
      </label>
      <button className="dialog-button" onClick={() => { edit(fresh()); setInput('') }} type="button"><Plus size={14} />{l.new}</button>
    </div>
    <label className="command-workflow__field"><span>{l.name}</span><input aria-label={l.name} maxLength={80} value={recipe.name} onChange={e => edit({ ...recipe, name: e.target.value })} /></label>
    <ol className="command-workflow__steps" aria-label={l.step}>
      {recipe.steps.map((step, index) => <li key={index}>
        <div className="command-workflow__row">
          <span>{index + 1}.</span>
          <select aria-label={`${l.step} ${index + 1}`} value={step.actionId} onChange={e => {
            const actionId = e.target.value as WorkflowActionId
            updateStep(index, actionId === 'json-pointer' ? { actionId, pointer: '/data/id' } : { actionId })
          }}>{workflowActionIds.map(id => <option key={id} value={id}>{actionLabel(id)}</option>)}</select>
          <button className="icon-button" type="button" aria-label={`${l.up} ${index + 1}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
          <button className="icon-button" type="button" aria-label={`${l.down} ${index + 1}`} disabled={index === recipe.steps.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
          <button className="icon-button" type="button" aria-label={`${l.remove} ${index + 1}`} disabled={recipe.steps.length <= 1} onClick={() => edit({ ...recipe, steps: recipe.steps.filter((_, i) => i !== index) })}><Trash2 size={14} /></button>
        </div>
        {step.actionId === 'json-pointer' && <input aria-label={`${l.pointer} ${index + 1}`} value={step.pointer ?? ''} maxLength={512} placeholder="/data/id" onChange={e => updateStep(index, { ...step, pointer: e.target.value })} />}
      </li>)}
    </ol>
    <div className="command-workflow__row command-workflow__actions">
      <button type="button" className="dialog-button" disabled={recipe.steps.length >= workflowStepLimit} onClick={() => edit({ ...recipe, steps: [...recipe.steps, { actionId: 'trim' }] })}><Plus size={14} />{l.add}</button>
      <button type="button" className="dialog-button" disabled={!normalize() || (!existing && workflows.length >= workflowLimit)} onClick={() => void save()}><Save size={14} />{l.save}</button>
      {existing && (deleting ? <><span>{l.confirmDelete}</span><button className="dialog-button dialog-button--danger" type="button" onClick={() => void removeWorkflow()}>{l.delete}</button><button type="button" className="dialog-button" onClick={() => setDeleting(false)}>{l.cancel}</button></> : <button className="dialog-button" type="button" onClick={() => setDeleting(true)}><Trash2 size={14} />{l.delete}</button>)}
    </div>
    <div className="command-workflow__io">
      <label className="command-workflow__field"><span>{l.input}</span><textarea value={input} spellCheck={false} maxLength={workflowTextLimit} aria-label={l.input} onChange={e => { invalidate(); setInput(e.target.value) }} /></label>
      <label className="command-workflow__field"><span>{l.output}</span><textarea readOnly value={output ?? ''} spellCheck={false} aria-label={l.output} /></label>
    </div>
    <div className="command-workflow__row command-workflow__actions">
      <button className="dialog-button" type="button" onClick={() => void paste()}><ClipboardPaste size={14} />{l.paste}</button>
      <button className="dialog-button dialog-button--primary" type="button" disabled={!canRun} onClick={() => void preview()}><WandSparkles size={14} />{busy ? t('common.loading') : l.run}</button>
      <button className="dialog-button" type="button" disabled={output === null || busy} onClick={() => void copy()}><Copy size={14} />{l.copy}</button>
      <span role="status">{notice}</span>
    </div>
    {error && <p role="alert" className="command-palette__error">{error}</p>}
  </div>
}
