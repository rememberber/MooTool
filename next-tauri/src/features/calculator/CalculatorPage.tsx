import { ArrowDown, ArrowUp, Equal, History, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import {
  CalculatorToolError,
  type CalculatorToolErrorCode,
  combination,
  convertBase,
  evaluateExpression,
  greatestCommonDivisor,
  hexFloatToDecimal,
  leastCommonMultiple,
  permutation
} from './calculator'
import { calculatorMessages } from './calculatorMessages'
import { normalizeCalculatorDraft, readCalculatorDraft, type CalculatorDraft } from './calculatorDraft'
import { readStoredToolDraft, writeStoredToolDraft } from '../toolDraft'
import { useToast } from '../../shared/ToastProvider'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { localDataApi } from '../../platform/api/localDataApi'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useOperationHistory } from '../history/useOperationHistory'
import { calculationDraftPatch, type Calculation } from './calculatorHistory'

export interface CalculatorErrorState { code?: CalculatorToolErrorCode; raw?: string; values?: Record<string, string | number> }

export interface CalculatorSessionState extends CalculatorDraft {
  error: CalculatorErrorState | null
}

type ExpressionSelection = Pick<HTMLInputElement, 'value' | 'selectionStart' | 'selectionEnd' | 'selectionDirection'>

function useExpressionInput(enabled: boolean) {
  const ref = useRef<HTMLInputElement>(null)
  const selection = useRef<ExpressionSelection | null>(null)

  useEffect(() => {
    const input = ref.current
    if (!enabled || !input) return
    const remember = () => {
      const { value, selectionStart, selectionEnd, selectionDirection } = input
      selection.current = document.activeElement === input
        ? { value, selectionStart, selectionEnd, selectionDirection }
        : null
    }
    // A click or keystroke before the activation frame takes precedence.
    const cancel = () => { selection.current = null }
    window.addEventListener('blur', remember)
    input.addEventListener('pointerdown', cancel)
    input.addEventListener('keydown', cancel)
    return () => {
      cancel()
      window.removeEventListener('blur', remember)
      input.removeEventListener('pointerdown', cancel)
      input.removeEventListener('keydown', cancel)
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    let frame = 0
    const restore = () => {
      if (!document.hasFocus()) return
      const input = ref.current
      const saved = selection.current
      selection.current = null
      if (!input?.getClientRects().length || !saved || input.value !== saved.value) return
      if (document.activeElement !== document.body && document.activeElement !== input) return
      input.focus({ preventScroll: true })
      input.setSelectionRange(saved.selectionStart, saved.selectionEnd, saved.selectionDirection ?? undefined)
    }
    const activate = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(restore)
    }
    window.addEventListener('focus', activate)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('focus', activate)
    }
  }, [enabled])

  return ref
}

export function CalculatorPage({ onStateChange }: {
  onStateChange?(state: CalculatorSessionState): void
}) {
  const { t } = useLocalizedMessages(calculatorMessages)
  const toast = useToast()
  const recordOperation = useOperationHistory('calculator')
  const [draft, setDraft] = useState(readCalculatorDraft)
  const [draftReady, setDraftReady] = useState(false)
  const draftRevision = useRef(0)
  const [error, setError] = useState<CalculatorErrorState | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const expressionRef = useExpressionInput(!historyOpen)
  const {
    expression, result, decimal, hex, binary, floatHex, floatDecimal, floatBits, floatByteOrder,
    gcdFirst, gcdSecond, lcmFirst, lcmSecond, permutationN, permutationM, combinationN, combinationM, log
  } = draft
  const floatBitCount = floatBits === '64' ? 64 : 32
  useEffect(() => {
    if (!error) return
    const message = error.code ? t(`error.${error.code}`, error.values) : error.raw || t('error.unknown')
    return toast({ tone: 'error', message })
  }, [error, t, toast])

  useOperationRestore('calculator', (entry) => {
    restoreCalculation(entry.action, entry.inputText, entry.outputText, parseOperationMetadata(entry))
  }, draftReady)

  useEffect(() => {
    let alive = true
    void readStoredToolDraft('calculator').then((raw) => {
      if (!alive || draftRevision.current !== 0 || raw === null) return
      try {
        setDraft(normalizeCalculatorDraft(JSON.parse(raw)))
      } catch {
        // Keep the defaults when the stored document is not JSON.
      }
    }).finally(() => {
      if (alive) setDraftReady(true)
    })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    if (!draftReady) return
    writeStoredToolDraft('calculator', JSON.stringify(draft))
  }, [draft, draftReady])

  useEffect(() => {
    if (draftReady) onStateChange?.({ ...draft, error })
  }, [draft, draftReady, error, onStateChange])

  function setField<K extends keyof CalculatorDraft>(key: K, value: CalculatorDraft[K]): void {
    draftRevision.current += 1
    setDraft((current) => ({ ...current, [key]: value }))
  }

  function restoreCalculation(summary: string, input: string, output: string, metadata: Record<string, unknown>): void {
    draftRevision.current += 1
    setError(null)
    setDraft((current) => ({ ...current, ...calculationDraftPatch(summary, input, output, metadata) }))
  }

  function run(operation: Calculation, summary: string, input: string, calculate: () => string): void {
    draftRevision.current += 1
    try {
      const output = calculate()
      const metadata = operation === 'floatHexToDec' ? { operation, floatBits, floatByteOrder } : { operation }
      setError(null)
      setDraft((current) => ({
        ...current,
        ...calculationDraftPatch(summary, input, output, metadata),
        log: [`${summary}: ${input} = ${output}`, ...current.log].slice(0, 12)
      }))
      void localDataApi.saveFuncHistory({
        funcType: 'calculator', summary, inputText: input, outputText: output, extraData: JSON.stringify(metadata)
      }).catch(() => undefined)
      const preview = [input, output].map((value) => value.length > 80 ? `${value.slice(0, 80)}…` : value).join(' = ')
      recordOperation(summary, preview, 'success', { inputText: input, outputText: output, metadata })
    } catch (cause) {
      setError(cause instanceof CalculatorToolError
        ? { code: cause.code, values: cause.values }
        : { raw: cause instanceof Error ? cause.message : t('error.unknown') })
    }
  }

  function evaluate(): void {
    run('expression', t('history.expression'), expression, () => evaluateExpression(expression))
  }

  return (
    <section className="tool-page p3-tool">
      <h1 className="visually-hidden">{t('title')}</h1>

      <div className="local-tool-shell calculator-workspace">
      <ResizableColumns id="calculator-panels" className="calculator-layout" defaultSizes={[1, 1]} minPaneWidths={[360, 320]}>
        <div className="calculator-controls">
          <section className="calculator-section calculator-arithmetic">
            <div className="embedded-tool-heading">
              <h2>{t('arithmetic.title')}</h2>
              <div className="workspace-drag-zone" data-tauri-drag-region aria-hidden="true" />
              <button className="toolbar-button" type="button" onClick={(event) => {
                event.currentTarget.focus()
                setHistoryOpen(true)
              }}><History size={14} />{t('action.history')}</button>
            </div>
            <div className="calculator-expression-row">
              <input
                ref={expressionRef} id="calculator-expression"
                aria-label={t('expression.label')}
                value={expression}
                onChange={(event) => setField('expression', event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) evaluate() }}
              />
              <button className="primary-command calculator-evaluate-button" type="button" aria-label={t('action.calculate')} onClick={evaluate}>
                <Equal size={16} />
              </button>
            </div>
          </section>

          <section className="calculator-section calculator-base-panel">
            <h2>{t('base.title')}</h2>
            <p className="calculator-hint">{t('base.hint')}</p>
            <div className="calculator-base-grid">
              <label htmlFor="calculator-hex">{t('base.hex')}</label>
              <input id="calculator-hex" value={hex} onChange={(event) => setField('hex', event.target.value)} />
              <div className="calculator-base-actions">
                <button className="panel-command" type="button" aria-label="HEX → DEC" onClick={() => run('hexToDec', 'HEX → DEC', hex, () => convertBase(hex, 16, 10))}><ArrowDown size={15} />{t('action.convert')}</button>
                <button className="panel-command" type="button" aria-label="DEC → HEX" onClick={() => run('decToHex', 'DEC → HEX', decimal, () => convertBase(decimal, 10, 16))}><ArrowUp size={15} />{t('action.convert')}</button>
              </div>
              <label htmlFor="calculator-decimal">{t('base.decimal')}</label>
              <input id="calculator-decimal" value={decimal} onChange={(event) => setField('decimal', event.target.value)} />
              <div className="calculator-base-actions">
                <button className="panel-command" type="button" aria-label="DEC → BIN" onClick={() => run('decToBin', 'DEC → BIN', decimal, () => convertBase(decimal, 10, 2))}><ArrowDown size={15} />{t('action.convert')}</button>
                <button className="panel-command" type="button" aria-label="BIN → DEC" onClick={() => run('binToDec', 'BIN → DEC', binary, () => convertBase(binary, 2, 10))}><ArrowUp size={15} />{t('action.convert')}</button>
              </div>
              <label htmlFor="calculator-binary">{t('base.binary')}</label>
              <input id="calculator-binary" value={binary} onChange={(event) => setField('binary', event.target.value)} />
            </div>
          </section>

          <section className="calculator-section calculator-float-panel">
            <h2>{t('float.title')}</h2>
            <div className="calculator-float-options">
              <label>
                <span>{t('float.format')}</span>
                <select aria-label={t('float.format')} value={floatBits} onChange={(event) => setField('floatBits', event.target.value === '64' ? '64' : '32')}>
                  <option value="32">{t('float.bits32')}</option>
                  <option value="64">{t('float.bits64')}</option>
                </select>
              </label>
              <label>
                <span>{t('float.byteOrder')}</span>
                <select aria-label={t('float.byteOrder')} value={floatByteOrder} onChange={(event) => setField('floatByteOrder', event.target.value === 'little' ? 'little' : 'big')}>
                  <option value="big">{t('float.bigEndian')}</option>
                  <option value="little">{t('float.littleEndian')}</option>
                </select>
              </label>
            </div>
            <p className="calculator-hint" id="calculator-float-hint">{t('float.hint', { digits: floatBitCount / 4 })}</p>
            <div className="calculator-base-grid">
              <label htmlFor="calculator-float-hex">{t('base.hex')}</label>
              <input id="calculator-float-hex" aria-describedby="calculator-float-hint" placeholder={floatBitCount === 32 ? '3F800000' : '3FF0000000000000'} value={floatHex} onChange={(event) => setField('floatHex', event.target.value)} />
              <div className="calculator-base-actions">
                <button className="panel-command" type="button" aria-label="IEEE 754 HEX → DEC" onClick={() => run('floatHexToDec', `IEEE 754 ${floatBitCount} (${floatByteOrder}) HEX → DEC`, floatHex, () => hexFloatToDecimal(floatHex, floatBitCount, floatByteOrder))}><ArrowDown size={15} />{t('action.convert')}</button>
              </div>
              <label htmlFor="calculator-float-decimal">{t('base.decimal')}</label>
              <input id="calculator-float-decimal" value={floatDecimal} readOnly />
            </div>
          </section>

          <IntegerOperation
            title={t('integer.gcd')}
            values={[gcdFirst, gcdSecond]}
            onChange={([first, second]) => { draftRevision.current += 1; setDraft((current) => ({ ...current, gcdFirst: first, gcdSecond: second })) }}
            action={t('integer.calculateGcd')}
            onRun={() => run('gcd', t('integer.gcd'), `${gcdFirst}, ${gcdSecond}`, () => greatestCommonDivisor(gcdFirst, gcdSecond))}
          />
          <IntegerOperation
            title={t('integer.lcm')}
            values={[lcmFirst, lcmSecond]}
            onChange={([first, second]) => { draftRevision.current += 1; setDraft((current) => ({ ...current, lcmFirst: first, lcmSecond: second })) }}
            action={t('integer.calculateLcm')}
            onRun={() => run('lcm', t('integer.lcm'), `${lcmFirst}, ${lcmSecond}`, () => leastCommonMultiple(lcmFirst, lcmSecond))}
          />
          <IntegerOperation
            title={t('integer.permutation')}
            labels={['n', 'm']}
            values={[permutationN, permutationM]}
            onChange={([first, second]) => { draftRevision.current += 1; setDraft((current) => ({ ...current, permutationN: first, permutationM: second })) }}
            action="A(n,m)"
            onRun={() => run('permutation', t('integer.permutation'), `${permutationN}, ${permutationM}`, () => permutation(permutationN, permutationM))}
          />
          <IntegerOperation
            title={t('integer.combination')}
            labels={['n', 'm']}
            values={[combinationN, combinationM]}
            onChange={([first, second]) => { draftRevision.current += 1; setDraft((current) => ({ ...current, combinationN: first, combinationM: second })) }}
            action="C(n,m)"
            onRun={() => run('combination', t('integer.combination'), `${combinationN}, ${combinationM}`, () => combination(combinationN, combinationM))}
          />
        </div>

        <section className="calculator-output-panel">
          <output className="calculator-result" aria-label={t('result.title')}>{result}</output>
          <div className="calculator-log">
            <div className="calculator-log-heading">
              <h2>{t('history.title')}</h2>
              <button className="toolbar-button" type="button" aria-label={t('action.clearHistory')} title={t('action.clearHistory')} disabled={log.length === 0} onClick={() => setField('log', [])}>
                <RotateCcw size={14} />
              </button>
            </div>
            <div className="calculator-log-entries">
              {log.length === 0
                ? <p className="empty-state">{t('history.empty')}</p>
                : log.map((item, index) => <p key={`${index}-${item}`}>{item}</p>)}
            </div>
          </div>
        </section>
      </ResizableColumns>
      </div>
      <FuncHistoryDialog open={historyOpen} funcType="calculator" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        restoreCalculation(record.summary, record.inputText, record.outputText, parseOperationMetadata({ metadataJson: record.extraData ?? '{}' }))
      }} />
    </section>
  )
}

function IntegerOperation({ title, labels, values, onChange, action, onRun }: {
  title: string
  labels?: [string, string]
  values: string[]
  onChange(values: string[]): void
  action: string
  onRun(): void
}) {
  const { t } = useLocalizedMessages(calculatorMessages)
  const resolvedLabels = labels ?? [t('integer.value1'), t('integer.value2')]
  return (
    <section className="calculator-section calculator-operation-panel">
      <h2>{title}</h2>
      <div className="calculator-operation-row">
        {values.map((value, index) => (
          <label className="labeled-input" key={resolvedLabels[index]}>
            <span>{resolvedLabels[index]}</span>
            <input
              value={value}
              onChange={(event) => onChange(values.map((current, itemIndex) => itemIndex === index ? event.target.value : current))}
            />
          </label>
        ))}
        <button className="panel-command" type="button" onClick={onRun}>{action}</button>
      </div>
    </section>
  )
}
