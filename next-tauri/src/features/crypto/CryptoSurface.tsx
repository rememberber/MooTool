import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import { ArrowLeft, ArrowRight, Copy, FileSearch, History, KeyRound, Play, RefreshCw, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey, type MessageValues } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { fileDigestApi } from '../../platform/api/fileDigestApi'
import { CodeEditor } from '../../shared/CodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { ResizableThreeColumns } from '../../shared/ResizableThreeColumns'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useSettings } from '../settings/SettingsProvider'
import { hashText, CryptoToolError, type HashAlgorithm } from './cryptoTools'
import {
  asymmetricAlgorithms,
  asymmetricDecrypt,
  asymmetricEncrypt,
  baseAlgorithms,
  decodeBase,
  encodeBase,
  generateAsymmetricKeyPair,
  privateEncrypt,
  publicDecrypt,
  randomDigits,
  randomPassword,
  randomString,
  randomUuid,
  signContent,
  symmetricAlgorithms,
  symmetricDecrypt,
  symmetricEncrypt,
  verifySignature,
  type AsymmetricAlgorithm,
  type BaseAlgorithm,
  type SymmetricAlgorithm
} from './electronCrypto'
import { cryptoMessages } from './cryptoMessages'
import './cryptoWorkspace.css'

const tabs = ['symmetric', 'asymmetric', 'digest', 'base', 'random'] as const
type CryptoTab = typeof tabs[number]
type PairTab = 'symmetric' | 'asymmetric' | 'base'
type CryptoPair = { plain: string; cipher: string }
type RandomKind = 'uuid' | 'digits' | 'string' | 'password'
type CryptoMessageKey = LocalizedMessageKey<typeof cryptoMessages>
type CryptoNotice = { key: CryptoMessageKey; values?: MessageValues } | { raw: string }

const digestNames = {
  md5: 'MD5', sha1: 'SHA-1', sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512', sm3: 'SM3'
} satisfies Record<HashAlgorithm, string>

const javaCryptoOperations = new Map<string, readonly [CryptoTab, string]>([
  ['SymEncrypt', ['symmetric', 'encrypt']], ['SymDecrypt', ['symmetric', 'decrypt']],
  ['AsymEncryptPub', ['asymmetric', 'publicEncrypt']], ['AsymDecryptPri', ['asymmetric', 'privateDecrypt']],
  ['DigestText', ['digest', 'text']],
  ['Base64Encode', ['base', 'encode']], ['Base64Decode', ['base', 'decode']],
  ['RandomUuid', ['random', 'uuid']], ['RandomNum', ['random', 'digits']],
  ['RandomString', ['random', 'string']], ['RandomPassword', ['random', 'password']]
])

const reversedActions = ['decrypt', 'privateDecrypt', 'publicDecrypt', 'decode'] as const
const legacyReversedLabels = new Set<string>(
  Object.values(cryptoMessages).flatMap((messages) =>
    reversedActions.map((action) => messages[`action.${action}`]).concat(messages['operation.decode'])
  )
)

function isPairTab(value: unknown): value is PairTab {
  return value === 'symmetric' || value === 'asymmetric' || value === 'base'
}

function isReverse(operation: unknown): boolean {
  return reversedActions.some((action) => action === operation)
}

function clampRandomLength(length: number): number {
  return Math.min(4096, Math.max(1, Math.round(length) || 1))
}

function recordedRandomKind(value: unknown): RandomKind | undefined {
  if (value === 'alphanumeric') return 'string'
  return value === 'uuid' || value === 'digits' || value === 'string' || value === 'password' ? value : undefined
}

export function CryptoSurface() {
  const { t } = useLocalizedMessages(cryptoMessages)
  const { settings, ready: settingsReady, save: saveSettings } = useSettings()
  const [tab, setTab] = useState<CryptoTab>('symmetric')
  const [stacked, setStacked] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [pairs, setPairs] = useState<Record<PairTab, CryptoPair>>({
    symmetric: { plain: 'MooTool', cipher: '' },
    asymmetric: { plain: 'MooTool', cipher: '' },
    base: { plain: 'MooTool', cipher: '' }
  })
  const [symAlgorithm, setSymAlgorithm] = useState<SymmetricAlgorithm>('AES')
  const [symKey, setSymKey] = useState('1234567890abcdef')
  const [legacyAes, setLegacyAes] = useState(false)
  const [asymAlgorithm, setAsymAlgorithm] = useState<AsymmetricAlgorithm>('RSA')
  const [publicKey, setPublicKey] = useState('')
  const [privateKey, setPrivateKey] = useState('')
  const [rsaBits, setRsaBits] = useState(2048)
  const [asymBusy, setAsymBusy] = useState(false)
  const [hashAlgorithm, setHashAlgorithm] = useState<HashAlgorithm>('sha256')
  const [digestInput, setDigestInput] = useState('MooTool')
  const [digestOutput, setDigestOutput] = useState('')
  const [digestFileName, setDigestFileName] = useState('')
  const digestRequest = useRef(0)
  const [baseAlgorithm, setBaseAlgorithm] = useState<BaseAlgorithm>('Base64')
  const [randomLength, setRandomLength] = useState(settings.tools.randomStringLength)
  const [randomValues, setRandomValues] = useState<Record<RandomKind, string>>({ uuid: '', digits: '', string: '', password: '' })
  const [notice, setNotice] = useState<CryptoNotice>()
  const [failed, setFailed] = useState(false)
  const noticeText = notice ? ('raw' in notice ? notice.raw : t(notice.key, notice.values)) : ''
  const pair = isPairTab(tab) ? pairs[tab] : undefined

  const session = useMemo(() => ({
    digest: JSON.stringify({
      tab,
      stacked,
      plain: pair && contentFingerprint(pair.plain),
      cipher: pair && contentFingerprint(pair.cipher),
      digestInput: tab === 'digest' ? contentFingerprint(digestInput) : undefined,
      digestOutput: tab === 'digest' ? contentFingerprint(digestOutput) : undefined,
      random: tab === 'random' ? Object.values(randomValues).map(contentFingerprint) : undefined
    }),
    summary: t(`tab.${tab}`)
  }), [digestInput, digestOutput, pair, randomValues, stacked, t, tab])
  const { reportError } = useToolSessionReport('crypto', session.digest, session.summary, settingsReady)
  const recordOperation = useOperationHistory('crypto')

  useEffect(() => {
    if (settingsReady) setRandomLength(settings.tools.randomStringLength)
  }, [settings.tools.randomStringLength, settingsReady])

  useOperationRestore('crypto', (entry) => {
    const metadata = parseOperationMetadata(entry)
    const historyTab = metadata.tab
    if (isPairTab(historyTab)) {
      selectTab(historyTab)
      restorePairAlgorithm(historyTab, metadata.algorithm ?? metadata.baseAlgorithm)
      if (entry.inputText || entry.outputText) {
        const operation = metadata.operation ?? metadata.mode
        const reversed = operation === undefined ? legacyReversedLabels.has(entry.action) : isReverse(operation)
        restorePair(historyTab, entry.inputText, entry.outputText, reversed)
      }
    } else if (historyTab === 'digest') {
      const fileName = metadata.operation === 'fileDigest' && typeof metadata.fileName === 'string' ? metadata.fileName : ''
      restoreDigest(entry.inputText, entry.outputText, fileName, metadata.hashAlgorithm)
    } else if (historyTab === 'random') {
      restoreRandom(recordedRandomKind(metadata.randomKind), entry.outputText, metadata.randomLength)
    } else if (historyTab === 'aes' || historyTab === 'rsa' || historyTab === 'compatibility') {
      // Older operations can point to retired panels. Open the corresponding visible panel.
      if (historyTab === 'rsa' || metadata.compatibilityAlgorithm === 'sm2') {
        selectTab('asymmetric')
        setAsymAlgorithm(historyTab === 'rsa' ? 'RSA' : 'SM2')
      } else {
        selectTab('symmetric')
        setSymAlgorithm(metadata.compatibilityAlgorithm === 'des' ? 'DES' : metadata.compatibilityAlgorithm === 'sm4' ? 'SM4' : 'AES')
      }
    }
  })

  function selectTab(next: CryptoTab): void {
    setTab(next)
    setNotice(undefined)
    setFailed(false)
  }

  function updatePair(target: PairTab, field: keyof CryptoPair, value: string): void {
    setPairs((current) => ({ ...current, [target]: { ...current[target], [field]: value } }))
  }

  function restorePair(target: PairTab, inputText: string, outputText: string, reversed: boolean): void {
    setPairs((current) => ({
      ...current,
      [target]: reversed ? { plain: outputText, cipher: inputText } : { plain: inputText, cipher: outputText }
    }))
  }

  function restorePairAlgorithm(target: PairTab, value: unknown): void {
    const name = typeof value === 'string' ? value.toUpperCase() : ''
    if (target === 'symmetric') {
      const algorithm = symmetricAlgorithms.find((item) => item === name)
      if (algorithm) setSymAlgorithm(algorithm)
    } else if (target === 'asymmetric') {
      const algorithm = asymmetricAlgorithms.find((item) => item === name)
      if (algorithm) setAsymAlgorithm(algorithm)
    } else {
      const algorithm = baseAlgorithms.find((item) => item.toUpperCase() === name)
      if (algorithm) setBaseAlgorithm(algorithm)
    }
  }

  function savePairResult(target: PairTab, mode: string, inputText: string, outputText: string, algorithm: string, label: string): void {
    updatePair(target, isReverse(mode) ? 'plain' : 'cipher', outputText)
    const metadata = target === 'base'
      ? { tab: target, mode, baseAlgorithm: algorithm.toLowerCase() }
      : { tab: target, operation: mode, algorithm, sensitive: true }
    recordOperation(label, [algorithm, outputText.length].join(' · '), 'success', { inputText, outputText, metadata })
    rememberCrypto(algorithm + ' ' + label, inputText, outputText, [target, mode].join('|'))
  }

  function runSymmetric(mode: 'encrypt' | 'decrypt'): void {
    const { plain, cipher } = pairs.symmetric
    try {
      const result = mode === 'encrypt'
        ? symmetricEncrypt(symAlgorithm, plain, symKey)
        : symmetricDecrypt(symAlgorithm, cipher, symKey, legacyAes)
      savePairResult('symmetric', mode, mode === 'encrypt' ? plain : cipher, result, symAlgorithm, t(`action.${mode}`))
      succeed(mode === 'encrypt' ? 'notice.symmetricEncrypted' : 'notice.symmetricDecrypted')
    } catch (cause) { fail(cause) }
  }

  function generateAsymKeys(): void {
    setAsymBusy(true)
    window.setTimeout(() => {
      try {
        const pair = generateAsymmetricKeyPair(asymAlgorithm, rsaBits)
        setPublicKey(pair.publicKey)
        setPrivateKey(pair.privateKey)
        succeed('notice.keyPairGenerated')
        recordOperation(t('action.generateKeys'), asymAlgorithm, 'success', { metadata: { tab: 'asymmetric', algorithm: asymAlgorithm, sensitive: true } })
      } catch (cause) { fail(cause) } finally { setAsymBusy(false) }
    }, 0)
  }

  function runAsymmetric(mode: 'publicEncrypt' | 'privateDecrypt' | 'privateEncrypt' | 'publicDecrypt' | 'sign' | 'verify'): void {
    const { plain, cipher } = pairs.asymmetric
    try {
      if (mode === 'verify') {
        const valid = verifySignature(asymAlgorithm, plain, cipher, publicKey)
        setNotice({ key: valid ? 'notice.signatureValid' : 'notice.signatureInvalid' })
        setFailed(!valid)
        recordOperation(t('action.verify'), [asymAlgorithm, valid].join(' · '), valid ? 'success' : 'error', {
          metadata: { tab: 'asymmetric', algorithm: asymAlgorithm, sensitive: true }
        })
        return
      }
      const operations = {
        publicEncrypt: () => asymmetricEncrypt(asymAlgorithm, plain, publicKey),
        privateDecrypt: () => asymmetricDecrypt(asymAlgorithm, cipher, privateKey),
        privateEncrypt: () => privateEncrypt(plain, privateKey),
        publicDecrypt: () => publicDecrypt(cipher, publicKey),
        sign: () => signContent(asymAlgorithm, plain, privateKey, publicKey)
      }
      const result = operations[mode]()
      const reversed = isReverse(mode)
      savePairResult('asymmetric', mode, reversed ? cipher : plain, result, asymAlgorithm, t(`action.${mode}`))
      succeed(mode === 'sign' ? 'notice.signedContent' : reversed ? 'notice.asymmetricDecrypted' : 'notice.asymmetricEncrypted')
    } catch (cause) { fail(cause) }
  }

  function runBase(mode: 'encode' | 'decode'): void {
    const { plain, cipher } = pairs.base
    try {
      const result = mode === 'encode' ? encodeBase(baseAlgorithm, plain) : decodeBase(baseAlgorithm, cipher)
      savePairResult('base', mode, mode === 'encode' ? plain : cipher, result, baseAlgorithm, t(`action.${mode}`))
      succeed(mode === 'encode' ? 'notice.encoded' : 'notice.decoded', { algorithm: baseAlgorithm })
    } catch (cause) { fail(cause) }
  }

  function runDigest(): void {
    digestRequest.current += 1
    try {
      const result = hashText(digestInput, hashAlgorithm)
      setDigestOutput(result)
      setDigestFileName('')
      succeed('notice.digestDone', { algorithm: digestNames[hashAlgorithm] })
      recordOperation(t('operation.digest'), [digestNames[hashAlgorithm], digestInput.length].join(' · '), 'success', {
        inputText: digestInput, outputText: result, metadata: { tab: 'digest', hashAlgorithm }
      })
      rememberCrypto(digestNames[hashAlgorithm] + ' ' + t('history.digest'), digestInput, result, 'digest|text')
    } catch (cause) { fail(cause) }
  }

  async function runFileDigest(): Promise<void> {
    const request = ++digestRequest.current
    try {
      const result = await fileDigestApi.digest(hashAlgorithm)
      if (!result || request !== digestRequest.current) return
      setDigestOutput(result.digest)
      setDigestFileName(result.name)
      succeed('notice.fileDigest', { name: result.name, algorithm: digestNames[hashAlgorithm] })
      recordOperation(t('operation.fileDigest'), [result.name, digestNames[hashAlgorithm], result.digest].join(' · '), 'success', {
        outputText: result.digest, metadata: { tab: 'digest', operation: 'fileDigest', fileName: result.name, hashAlgorithm }
      })
      rememberCrypto(digestNames[hashAlgorithm] + ' ' + t('action.fileDigest'), result.path, result.digest, 'digest|file')
    } catch (cause) {
      if (request === digestRequest.current) fail(cause)
    }
  }

  function restoreDigest(input: string, output: string, fileName: string, algorithm: unknown): void {
    digestRequest.current += 1
    selectTab('digest')
    const restoredAlgorithm = (Object.keys(digestNames) as HashAlgorithm[]).find((key) => key === algorithm || digestNames[key] === algorithm)
    if (restoredAlgorithm) setHashAlgorithm(restoredAlgorithm)
    if (!fileName) setDigestInput(input)
    setDigestFileName(fileName)
    setDigestOutput(output)
  }

  function persistRandomLength(length: number): void {
    setRandomLength(length)
    if (settingsReady && length !== settings.tools.randomStringLength) {
      void saveSettings((current) => ({ ...current, tools: { ...current.tools, randomStringLength: length } }))
    }
  }

  function generateRandomValue(kind: RandomKind): void {
    try {
      const length = clampRandomLength(randomLength)
      const generators = { uuid: randomUuid, digits: randomDigits, string: randomString, password: randomPassword }
      const result = generators[kind](length)
      setRandomValues((current) => ({ ...current, [kind]: result }))
      succeed(kind === 'uuid' ? 'notice.uuid' : 'notice.random')
      recordOperation(t('operation.random'), [kind, result.length].join(' · '), 'success', {
        outputText: result, metadata: { tab: 'random', randomKind: kind, randomLength: length }
      })
      rememberCrypto(t(`random.${kind}`), kind === 'uuid' ? '' : String(length), result, 'random|' + kind)
      persistRandomLength(length)
    } catch (cause) { fail(cause) }
  }

  function restoreRandom(kind: RandomKind | undefined, output: string, length: unknown): void {
    if (!kind) return
    selectTab('random')
    setRandomValues((current) => ({ ...current, [kind]: output }))
    if (kind !== 'uuid' && typeof length === 'number' && Number.isInteger(length) && length > 0) {
      setRandomLength(clampRandomLength(length))
    }
  }

  async function copyText(value: string): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      succeed('action.copied')
    } catch {
      setNotice({ key: 'error.clipboard' })
      setFailed(true)
    }
  }

  function succeed(key: CryptoMessageKey, values?: MessageValues): void {
    setNotice({ key, values })
    setFailed(false)
  }

  function rememberCrypto(summary: string, inputText: string, outputText: string, extraData: string): void {
    void localDataApi.saveFuncHistory({ funcType: 'crypto', summary, inputText, outputText, extraData }).catch(() => undefined)
  }

  function applyCryptoHistory(record: { extraData: string | null; inputText: string; outputText: string; summary: string }): void {
    const [savedTab, savedOperation] = (record.extraData ?? '').split('|')
    const [historyTab, operation] = javaCryptoOperations.get(savedOperation) ?? [savedTab, savedOperation]
    const algorithm = record.summary.trim().split(/\s+/)[0]
    if (isPairTab(historyTab)) {
      selectTab(historyTab)
      restorePairAlgorithm(historyTab, algorithm)
      restorePair(historyTab, record.inputText, record.outputText, isReverse(operation))
    } else if (historyTab === 'digest') {
      const fileName = operation === 'file' ? record.inputText.split(/[\\/]/).filter(Boolean).at(-1) ?? '' : ''
      restoreDigest(record.inputText, record.outputText, fileName, algorithm)
    } else if (historyTab === 'random') {
      restoreRandom(recordedRandomKind(operation), record.outputText, Number(record.inputText))
    }
  }

  function fail(cause: unknown): void {
    setNotice(cause instanceof CryptoToolError ? { key: `error.${cause.code}` } : { raw: cause instanceof Error ? cause.message : String(cause) })
    setFailed(true)
  }

  function renderPairEditor(target: PairTab, field: keyof CryptoPair, label: string) {
    return <CryptoEditorPane label={label} value={pairs[target][field]} onChange={(value) => updatePair(target, field, value)}
      copyLabel={t('action.copy')} onCopy={copyText} />
  }

  return (
    <main className="crypto-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <header className="crypto-tabs">
        <div className="utility-segments" role="tablist">
          {tabs.map((item) => (
            <button className={tab === item ? 'utility-segment utility-segment--active' : 'utility-segment'}
              type="button" role="tab" aria-selected={tab === item} key={item} onClick={() => selectTab(item)}>
              {t(`tab.${item}`)}
            </button>
          ))}
        </div>
        <span className="crypto-tabs__drag" data-tauri-drag-region aria-hidden="true" />
        {isPairTab(tab) && <div className="crypto-tabs__layout"><PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly /></div>}
        <button className="toolbar-button" type="button" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setHistoryOpen(true)
        }}><History size={14} />{t('action.history')}</button>
      </header>
      {noticeText && <p className={failed ? 'crypto-notice crypto-notice--error' : 'crypto-notice'}
        role={failed ? 'alert' : 'status'}>{noticeText}</p>}

      {(tab === 'symmetric' || tab === 'base') && <section className="crypto-panel">
        <div className="crypto-options">
          {tab === 'symmetric' ? <>
            <label>{t('field.compatibilityAlgorithm')}
              <select value={symAlgorithm} onChange={(event) => setSymAlgorithm(event.target.value as SymmetricAlgorithm)}>
                {symmetricAlgorithms.map((algorithm) => <option key={algorithm}>{algorithm}</option>)}
              </select>
            </label>
            <label className="crypto-options__key">{t('field.key')}
              <input value={symKey} spellCheck={false} onChange={(event) => setSymKey(event.target.value)} />
            </label>
            <p className="crypto-hint">{t(symAlgorithm === 'AES' ? 'hint.aesKey' : 'hint.symmetricKey')}</p>
          </> : <label>{t('field.encoding')}
            <select value={baseAlgorithm} onChange={(event) => setBaseAlgorithm(event.target.value as BaseAlgorithm)}>
              {baseAlgorithms.map((algorithm) => <option key={algorithm}>{algorithm}</option>)}
            </select>
          </label>}
        </div>
        {tab === 'symmetric' && symAlgorithm === 'AES' && <label className="crypto-legacy-option">
          <input type="checkbox" checked={legacyAes} onChange={(event) => setLegacyAes(event.target.checked)} />{t('option.legacyAes')}
        </label>}
        <ResizableThreeColumns key={tab} stacked={stacked} id={tab === 'base' ? 'crypto-base' : 'crypto-symmetric'}
          className="crypto-editor-grid" initialLeft={1} initialRight={1} defaultSizes={[1, 0.28, 1]} minLeft={240} minCenter={110} minRight={240}>
          {renderPairEditor(tab, 'plain', t('pane.plainText'))}
          <div className="crypto-actions">
            <button className="primary-button" type="button" onClick={() => tab === 'symmetric' ? runSymmetric('encrypt') : runBase('encode')}>
              <ArrowRight className="pane-direction-arrow" size={14} />{t(tab === 'symmetric' ? 'action.encrypt' : 'action.encode')}
            </button>
            <button className="secondary-button" type="button" onClick={() => tab === 'symmetric' ? runSymmetric('decrypt') : runBase('decode')}>
              <ArrowLeft className="pane-direction-arrow" size={14} />{t(tab === 'symmetric' ? 'action.decrypt' : 'action.decode')}
            </button>
          </div>
          {renderPairEditor(tab, 'cipher', tab === 'symmetric' ? t('pane.cipherText') : baseAlgorithm)}
        </ResizableThreeColumns>
      </section>}

      {tab === 'asymmetric' && <section className="crypto-panel crypto-panel--asymmetric">
        <div className="crypto-options">
          <label>{t('field.compatibilityAlgorithm')}
            <select value={asymAlgorithm} disabled={asymBusy} onChange={(event) => setAsymAlgorithm(event.target.value as AsymmetricAlgorithm)}>
              {asymmetricAlgorithms.map((algorithm) => <option key={algorithm}>{algorithm}</option>)}
            </select>
          </label>
          {asymAlgorithm === 'RSA' && <label>{t('field.keySize')}
            <select value={rsaBits} disabled={asymBusy} onChange={(event) => setRsaBits(Number(event.target.value))}>
              {[2048, 3072, 4096].map((bits) => <option key={bits} value={bits}>{bits}</option>)}
            </select>
          </label>}
          <button className="primary-button" type="button" disabled={asymBusy} onClick={generateAsymKeys}>
            <KeyRound size={14} />{t(asymBusy ? 'action.generating' : 'action.generateKeys')}
          </button>
        </div>
        <ResizableColumns id="crypto-key-pair" stacked={stacked} className="crypto-key-pair" initialPrimary={1}
          defaultSizes={[1, 1]} minPrimary={260} minSecondary={260}>
          <CryptoEditorPane label={t('field.public')} value={publicKey} onChange={setPublicKey} copyLabel={t('action.copy')} onCopy={copyText} />
          <CryptoEditorPane label={t('field.private')} value={privateKey} onChange={setPrivateKey} copyLabel={t('action.copy')} onCopy={copyText} />
        </ResizableColumns>
        <ResizableColumns id="crypto-asymmetric-data" stacked={stacked} className="crypto-data-grid" initialPrimary={1}
          defaultSizes={[1, 1]} minPrimary={260} minSecondary={260}>
          {renderPairEditor('asymmetric', 'plain', t('pane.plainText'))}
          {renderPairEditor('asymmetric', 'cipher', t('pane.cipherOrSignature'))}
        </ResizableColumns>
        <div className="crypto-action-row">
          {(['publicEncrypt', 'privateDecrypt', 'privateEncrypt', 'publicDecrypt', 'sign', 'verify'] as const).map((mode) => (
            <button className="secondary-button" type="button" key={mode} onClick={() => runAsymmetric(mode)}
              disabled={(mode === 'privateEncrypt' || mode === 'publicDecrypt') && asymAlgorithm !== 'RSA'}>
              {mode === 'verify' && <ShieldCheck size={14} />}{t(`action.${mode}`)}
            </button>
          ))}
        </div>
      </section>}

      {tab === 'digest' && <section className="crypto-panel">
        <div className="crypto-options">
          <label>{t('field.digest')}
            <select value={hashAlgorithm} onChange={(event) => {
              digestRequest.current += 1
              setHashAlgorithm(event.target.value as HashAlgorithm)
            }}>
              {Object.entries(digestNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <button className="primary-button" type="button" onClick={runDigest}><Play size={14} />{t('action.textDigest')}</button>
          <button className="secondary-button" type="button" onClick={() => void runFileDigest()}><FileSearch size={14} />{t('action.fileDigest')}</button>
          {digestFileName && <span className="crypto-digest-file" title={digestFileName}>{digestFileName}</span>}
        </div>
        <div className="crypto-digest">
          <CryptoEditorPane label={t('digest.input')} value={digestInput} onChange={setDigestInput} />
          <div className="digest-output">
            <span>{t('digest.result')}</span>
            <output>{digestOutput || '—'}</output>
            <button className="toolbar-button" type="button" aria-label={t('action.copy')} disabled={!digestOutput} onClick={() => void copyText(digestOutput)}><Copy size={14} /></button>
          </div>
        </div>
      </section>}

      {tab === 'random' && <section className="random-generator">
        <label className="random-length">{t('field.length')}<input type="number" min={1} max={4096} value={randomLength}
          onChange={(event) => setRandomLength(Number(event.target.value))} onBlur={() => persistRandomLength(clampRandomLength(randomLength))} /></label>
        {(['uuid', 'digits', 'string', 'password'] as const).map((kind) => (
          <section className="random-row" key={kind}>
            <span>{t(`random.${kind}`)}</span>
            <output>{randomValues[kind] || '—'}</output>
            <button className="toolbar-button" type="button" aria-label={t('action.copy')} disabled={!randomValues[kind]} onClick={() => void copyText(randomValues[kind])}><Copy size={14} /></button>
            <button className="secondary-button" type="button" onClick={() => generateRandomValue(kind)}><RefreshCw size={14} />{t('action.generate')}</button>
          </section>
        ))}
      </section>}

      {reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
      {historyOpen && <FuncHistoryDialog funcType="crypto" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        applyCryptoHistory(record)
        setHistoryOpen(false)
      }} />}
    </main>
  )
}

function CryptoEditorPane({ label, value, onChange, onCopy, copyLabel }: {
  label: string
  value: string
  onChange(value: string): void
  onCopy?(value: string): Promise<void>
  copyLabel?: string
}) {
  return (
    <section className="crypto-editor-pane">
      <header>
        <span>{label}</span>
        {onCopy && <button className="toolbar-button" type="button" aria-label={copyLabel + ' ' + label}
          disabled={!value} onClick={() => void onCopy(value)}><Copy size={14} /></button>}
      </header>
      <CodeEditor ariaLabel={label} value={value} onChange={onChange} className="crypto-code-editor" lineWrapping />
    </section>
  )
}
