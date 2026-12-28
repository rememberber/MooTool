import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'

async function openPrivacy(page: Page) {
  await page.locator('.sidebar-settings-button').click()
  await page.locator('.settings-nav__item').filter({ hasText: '数据与备份' }).click()
  return page.getByRole('switch', { name: '私密模式', exact: true })
}

async function openTool(page: Page, name: string) {
  await page.locator('.tool-button').filter({ hasText: name }).click()
}

test('private mode skips automatic history and draft writes; environment reveal and export are scoped', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mootool-privacy-e2e-'))
  const marker = 'SYNTHETIC_MOOTOOL_PRIVACY_VALUE'
  const launch = () => electron.launch({
    args: ['.', `--user-data-dir=${directory}`],
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0', HOME: directory, USERPROFILE: directory, MOOTOOL_PRIVACY_TEST_KEY: marker }
  })
  let app = await launch()
  try {
    let page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await page.evaluate(() => window.mootool.updateSettings({ general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' } }))
    await expect(page.locator('.sidebar-private-toggle')).toHaveCount(0)
    let toggle = await openPrivacy(page)
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    const explanation = page.locator('.privacy-settings-explanation')
    await expect(explanation).toContainText('首次安装默认关闭')
    await expect(explanation).toContainText('不会加密现有文件或数据库')
    await expect(explanation).toContainText('工作流规则（不含输入/输出）')
    await expect(explanation).toContainText('不会追溯保存')
    await expect(page.locator('.privacy-settings-explanation')).toHaveCount(1)
    if (process.env.MOOTOOL_PRIVACY_SCREENSHOT_DIR) {
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.isVisible())?.setSize(1400, 1000))
      await page.screenshot({ path: join(process.env.MOOTOOL_PRIVACY_SCREENSHOT_DIR, 'mootool-electron-privacy-settings.png') })
    }
    await page.evaluate(async () => {
      await window.mootool.saveHistory({ funcType: 'privacyTest', inputText: 'previous synthetic', outputText: 'old' })
      await window.mootool.saveToolDraft('regex', JSON.stringify({ pattern: 'previous' }))
    })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(true)
    // A new process reads the persisted opt-in; default-off must not reset an existing choice.
    await app.close()
    app = await launch()
    page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await expect(page.locator('.sidebar-private-toggle')).toHaveCount(0)
    toggle = await openPrivacy(page)
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.evaluate(async () => {
      await window.mootool.saveHistory({ funcType: 'privacyTest', inputText: 'private synthetic', outputText: 'new' })
      await window.mootool.saveToolDraft('regex', JSON.stringify({ pattern: 'private-direct' }))
    })
    expect(await page.evaluate(async () => (await window.mootool.listHistory({ funcType: 'privacyTest' })).map(row => row.inputText))).toEqual(['previous synthetic'])
    expect(await page.evaluate(() => window.mootool.getToolDraft('regex'))).toContain('previous')

    await openTool(page, '正则')
    await page.locator('#regex-expression').fill('SYNTHETIC_PRIVATE_DRAFT')
    await expect.poll(() => page.locator('#regex-expression').inputValue()).toBe('SYNTHETIC_PRIVATE_DRAFT')
    expect((await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))) ?? '').not.toContain('SYNTHETIC_PRIVATE_DRAFT')
    expect((await page.evaluate(() => window.mootool.getToolDraft('regex'))) ?? '').not.toContain('SYNTHETIC_PRIVATE_DRAFT')
    // Execute a synthetic regex through the actual tool, not just its history IPC.
    await page.locator('#regex-expression').press('Enter')
    await expect(page.locator('.result-status')).toContainText('匹配', { timeout: 10_000 })
    expect((await page.evaluate(() => window.mootool.listHistory({ funcType: 'regex' }))).some(row => row.inputText.includes('SYNTHETIC_PRIVATE_DRAFT'))).toBe(false)
    toggle = await openPrivacy(page)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(false)
    expect((await page.evaluate(() => window.mootool.getToolDraft('regex'))) ?? '').not.toContain('SYNTHETIC_PRIVATE_DRAFT')
    await openTool(page, '正则')
    await page.locator('#regex-expression').fill('SYNTHETIC_PUBLIC_DRAFT')
    await expect.poll(() => page.evaluate(() => window.mootool.getToolDraft('regex'))).toContain('SYNTHETIC_PUBLIC_DRAFT')
    await page.locator('#regex-expression').press('Enter')
    await expect.poll(async () => (await page.evaluate(() => window.mootool.listHistory({ funcType: 'regex' }))).map(row => row.inputText)).toContain('SYNTHETIC_PUBLIC_DRAFT')
    await page.evaluate(() => window.mootool.saveHistory({ funcType: 'crypto', inputText: 'synthetic ciphertext', outputText: 'synthetic password', extraData: 'random|password' }))
    expect(await page.evaluate(() => window.mootool.listHistory({ funcType: 'crypto' }))).toEqual([])

    // Inject only the synthetic marker into this isolated Electron main process,
    // so Windows launchers cannot strip it. Scope-specific IPC remains real.
    await app.evaluate((_, value) => { process.env.MOOTOOL_PRIVACY_TEST_KEY = value }, marker)
    await page.locator('.tool-button').filter({ hasText: '环境变量' }).click()
    await page.getByRole('textbox', { name: '按变量名称搜索' }).fill('MOOTOOL_PRIVACY_TEST_KEY')
    const row = page.locator('.environment-table tbody tr').filter({ hasText: 'MOOTOOL_PRIVACY_TEST_KEY' })
    await expect(row).toHaveCount(1)
    await expect(row).not.toContainText(marker)
    await expect(row.locator('[title]').filter({ hasText: marker })).toHaveCount(0)
    await row.getByRole('button', { name: '显示 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await expect(row).toContainText(marker)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(row).not.toContainText(marker)
    await row.getByRole('button', { name: '显示 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await page.getByRole('textbox', { name: '按变量名称搜索' }).fill('MOOTOOL_PRIVACY_TEST')
    await expect(row).not.toContainText(marker)
    await row.getByRole('button', { name: '显示 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await row.getByRole('button', { name: '隐藏 MOOTOOL_PRIVACY_TEST_KEY' }).click()
    await expect(row).not.toContainText(marker)

    // Only the synthetic filtered row is written, not unrelated environment data.
    const output = join(directory, 'synthetic-redacted.txt')
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }) }, output)
    await page.getByRole('button', { name: '脱敏导出' }).click()
    await expect.poll(() => readFile(output, 'utf8').catch(() => '')).toBe('MOOTOOL_PRIVACY_TEST_KEY=[REDACTED]')
    await page.getByRole('button', { name: '导出原值…', exact: true }).click()
    const confirmation = page.getByRole('dialog')
    await expect(confirmation).toContainText('1 个值')
    await confirmation.getByRole('button', { name: '取消' }).click()
    expect(await readFile(output, 'utf8')).not.toContain(marker)
  } finally {
    await app.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('pending/rejected disable and failed settings hydration do not permit automatic local drafts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mootool-privacy-failure-e2e-'))
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${directory}`], cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0', HOME: directory, USERPROFILE: directory }
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await page.evaluate(() => window.mootool.updateSettings({ general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' } }))
    const toggle = await openPrivacy(page)
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(true)
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('settings:get')
      ipcMain.handle('settings:get', () => { throw new Error('synthetic settings read failure') })
      ipcMain.removeHandler('settings:update')
      ipcMain.handle('settings:update', async () => {
        await new Promise(resolve => setTimeout(resolve, 1500))
        throw new Error('synthetic settings update failure')
      })
    })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await openTool(page, '正则')
    await page.locator('#regex-expression').fill('SYNTHETIC_PENDING_DISABLE')
    expect(await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))).toBeNull()
    await page.waitForTimeout(1700)
    await page.locator('#regex-expression').fill('SYNTHETIC_FAILED_DISABLE')
    expect(await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))).toBeNull()
    await openPrivacy(page)
    await expect(page.locator('.settings-loading')).toBeVisible()
    await expect(toggle).toHaveCount(0)
    await page.reload()
    await page.locator('.tool-button').first().waitFor()
    await expect(page.locator('.sidebar-private-toggle')).toHaveCount(0)
    await openTool(page, '正则')
    await page.locator('#regex-expression').fill('SYNTHETIC_UNHYDRATED')
    expect(await page.evaluate(() => localStorage.getItem('mootool.regex.draft'))).toBeNull()
  } finally {
    await app.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('private mode preserves explicit workflow/wordbook saves and suppresses HTTP/translation history while network tools still work', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mootool-privacy-network-e2e-'))
  let requests = 0
  const server = createServer((_req, res) => {
    requests++
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ synthetic: true }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  const origin = `http://127.0.0.1:${address.port}`
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${directory}`], cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '0', HOME: directory, USERPROFILE: directory }
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await page.evaluate(() => window.mootool.updateSettings({ general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' } }))
    await openTool(page, 'HTTP 请求')
    await page.getByTestId('http-url').fill(origin + '/synthetic')
    await page.getByTestId('http-send').click()
    await expect(page.getByTestId('http-response')).toContainText('synthetic')
    await expect.poll(() => page.evaluate(async () => (await window.mootool.listHttpHistory()).length)).toBe(1)
    let toggle = await openPrivacy(page)
    await toggle.click()
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(true)
    // Inspect localized detail text on actual settings page, including the default and network limits.
    await page.evaluate(() => window.mootool.updateSettings({ general: { language: 'en-US' } }))
    await expect(page.getByRole('switch', { name: 'Private mode' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('.privacy-settings-explanation')).toContainText('not incognito browsing or encryption')
    await page.evaluate(() => window.mootool.updateSettings({ general: { language: 'ja-JP' } }))
    await expect(page.getByRole('switch', { name: 'プライベートモード' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('.privacy-settings-explanation')).toContainText('匿名ブラウジングや暗号化ではありません')
    await page.evaluate(() => window.mootool.updateSettings({ general: { language: 'zh-CN' } }))
    await expect(page.getByRole('switch', { name: '私密模式' })).toHaveAttribute('aria-checked', 'true')
    // Explicit wordbook and recipe metadata saves remain available while automatic history is off.
    const result = await page.evaluate(async () => {
      const translation = { sourceText: 'synthetic private phrase', targetText: 'synthetic result', sourceLang: 'en', targetLang: 'zh-CN', translatorType: 'google' as const }
      const history = await window.mootool.saveTranslationHistory(translation)
      const word = await window.mootool.saveTranslationWord({ sourceText: 'fixture saved word', targetText: 'fixture saved translation', sourceLang: 'en', targetLang: 'zh-CN', remark: '' })
      const workflow = await window.mootool.updateCommandPalette({ type: 'workflow-save', workflow: { id: 'privacy-fixture', name: 'Synthetic recipe', steps: [{ actionId: 'trim' }] } })
      return { history, word, workflow, histories: await window.mootool.listTranslationHistory() }
    })
    expect(result.history).toBeNull()
    expect(result.histories).toEqual([])
    expect(result.word.sourceText).toBe('fixture saved word')
    expect(result.workflow.workflows?.some(recipe => recipe.id === 'privacy-fixture')).toBe(true)
    await openTool(page, 'HTTP 请求')
    await expect(page.getByLabel('私密请求（不记录历史）')).toBeChecked()
    await expect(page.getByLabel('私密请求（不记录历史）')).toBeDisabled()
    await page.getByTestId('http-url').fill(origin + '/synthetic-private')
    await page.getByTestId('http-send').click()
    await expect.poll(() => requests).toBe(2)
    await expect(page.getByTestId('http-response')).toContainText('synthetic')
    expect(await page.evaluate(async () => (await window.mootool.listHttpHistory()).length)).toBe(1)
    toggle = await openPrivacy(page)
    await toggle.click()
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(false)
    await openTool(page, 'HTTP 请求')
    await expect(page.getByLabel('私密请求（不记录历史）')).not.toBeChecked()
    await expect(page.getByLabel('私密请求（不记录历史）')).toBeEnabled()
    await page.getByTestId('http-url').fill(origin + '/synthetic-public')
    await page.getByTestId('http-send').click()
    await expect.poll(() => requests).toBe(3)
    await expect.poll(() => page.evaluate(async () => (await window.mootool.listHttpHistory()).length)).toBe(2)
  } finally {
    await app.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(directory, { recursive: true, force: true })
  }
})

test('Settings privacy remains reachable above a native tool view and protects that renderer’s drafts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mootool-privacy-native-view-'))
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${directory}`], cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'test', MOOTOOL_TOOL_VIEWS: '1', HOME: directory, USERPROFILE: directory }
  })
  try {
    const page = await app.firstWindow()
    await page.locator('.tool-button').first().waitFor()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1080, 720))
    await page.evaluate(() => window.mootool.updateSettings({
      general: { autoCheckUpdates: false, autoDownloadUpdates: false, legacyMigrationHintDismissed: true, language: 'zh-CN' },
      appearance: { theme: 'dark' }
    }))
    await openTool(page, '正则')
    const nativeView = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().find(contents => {
      if (!contents.getURL()) return false
      const url = new URL(contents.getURL())
      return url.searchParams.get('window') === 'tool' && url.searchParams.get('toolId') === 'regex'
    })?.id)
    await expect.poll(nativeView).toBeTruthy()
    const id = (await nativeView())!
    await expect.poll(() => app.evaluate(async ({ webContents }, viewId) =>
      webContents.fromId(viewId)?.executeJavaScript("Boolean(document.querySelector('#regex-expression'))"), id)).toBe(true)
    await page.getByRole('button', { name: '收起导航栏' }).click()
    await expect(page.locator('.sidebar-private-toggle')).toHaveCount(0)
    let toggle = await openPrivacy(page)
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(page.locator('.privacy-settings-explanation')).toBeVisible()
    expect(await page.locator('.privacy-settings-explanation').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    await toggle.click()
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(true)
    await page.getByRole('button', { name: '返回工作区' }).click()
    const fill = (value: string) => app.evaluate(async ({ webContents }, args) => {
      await webContents.fromId(args.id)?.executeJavaScript(`(() => {
        const input = document.querySelector('#regex-expression')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(args.value)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
    }, { id, value })
    await fill('SYNTHETIC_NATIVE_PRIVATE')
    await expect.poll(() => app.evaluate(async ({ webContents }, viewId) =>
      webContents.fromId(viewId)?.executeJavaScript("document.querySelector('#regex-expression').value"), id)).toBe('SYNTHETIC_NATIVE_PRIVATE')
    expect(await app.evaluate(async ({ webContents }, viewId) =>
      webContents.fromId(viewId)?.executeJavaScript("localStorage.getItem('mootool.regex.draft') || ''"), id)).not.toContain('SYNTHETIC_NATIVE_PRIVATE')
    expect((await page.evaluate(() => window.mootool.getToolDraft('regex'))) ?? '').not.toContain('SYNTHETIC_NATIVE_PRIVATE')
    toggle = await openPrivacy(page)
    await toggle.click()
    await expect.poll(() => page.evaluate(async () => (await window.mootool.getSettings()).privacy.privateMode)).toBe(false)
    expect((await page.evaluate(() => window.mootool.getToolDraft('regex'))) ?? '').not.toContain('SYNTHETIC_NATIVE_PRIVATE')
    await page.getByRole('button', { name: '返回工作区' }).click()
    await fill('SYNTHETIC_NATIVE_PUBLIC')
    await expect.poll(() => page.evaluate(() => window.mootool.getToolDraft('regex'))).toContain('SYNTHETIC_NATIVE_PUBLIC')
  } finally {
    await app.close()
    await rm(directory, { recursive: true, force: true })
  }
})
